import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import {
  fileTextTable,
  semanticChunkTable,
} from "../../apps/api/src/database/schema";
import { readFileTexts } from "../../apps/api/src/scheduler/file-text";
import { indexSemanticChunks } from "../../apps/api/src/semantic-search/index-chunks";
import { resetTestDatabase } from "./helpers/database";
import {
  buildDocumentWorld,
  type DocumentWorld,
  json,
} from "./helpers/document-access/build-document-world";

// The bytes the object store serves, by object key.
const m = vi.hoisted(() => ({
  files: new Map<string, string>(),
  getPrivateObject: vi.fn(),
}));
vi.mock("../../apps/api/src/storage/s3", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPrivateObject: m.getPrivateObject,
}));

// Words map to a dimension, so a text holding "zeppelin" lands on the query.
const DIMENSIONS = ["zeppelin", "budget", "lorem"];
const fakeEmbedding = (text: string) => {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  return DIMENSIONS.map((dim) => words.filter((word) => word === dim).length);
};
const realFetch = globalThis.fetch;

type Member = DocumentWorld["owner"];
type Row = { id: string };

describe("API integration: searching the words inside files", () => {
  let world: DocumentWorld;
  const base = () => `/document/workspace/${world.ws}`;

  const create = async (
    user: Member,
    body: Record<string, unknown>,
  ): Promise<{ id: string }> => {
    const response = await world.as(user)(
      "/document",
      json("POST", { workspaceId: world.ws, ...body }),
    );
    expect(response.status, await response.clone().text()).toBe(200);
    return response.json();
  };
  const share = async (id: string) => {
    const moved = await world.as(world.owner)(
      `${base()}/${id}/location`,
      json("PUT", { scope: "workspace" }),
    );
    expect(moved.status).toBe(200);
  };
  // A page of the owner: private, or shared with everybody.
  const page = async (title: string, content = "", shared = false) => {
    const doc = await create(world.owner, { title, content });
    if (shared) await share(doc.id);
    return doc.id;
  };
  const putFile = (words: string) => {
    const objectKey = `test/${randomUUID()}`;
    m.files.set(objectKey, words);
    return objectKey;
  };
  const attach = async (
    documentId: string,
    words: string,
    extra: Partial<typeof schema.assetTable.$inferInsert> = {},
  ) => {
    const [asset] = await db
      .insert(schema.assetTable)
      .values({
        workspaceId: world.ws,
        documentId,
        objectKey: putFile(words),
        filename: "notes.txt",
        mimeType: "text/plain",
        size: words.length,
        kind: "file",
        ...extra,
      })
      .returning({ id: schema.assetTable.id });
    if (!asset) throw new Error("asset not stored");
    return asset.id;
  };
  const attachToTicket = async (
    taskId: string,
    projectId: string,
    words: string,
  ) => {
    const [asset] = await db
      .insert(schema.assetTable)
      .values({
        workspaceId: world.ws,
        taskId,
        projectId,
        objectKey: putFile(words),
        filename: "ticket-notes.txt",
        mimeType: "text/plain",
        size: words.length,
        kind: "attachment",
        surface: "attachment",
        createdBy: world.owner.id,
      })
      .returning({ id: schema.assetTable.id });
    if (!asset) throw new Error("asset not stored");
    return asset.id;
  };
  const textOf = async (assetId: string) =>
    (
      await db
        .select()
        .from(fileTextTable)
        .where(eq(fileTextTable.assetId, assetId))
    )[0];

  beforeEach(async () => {
    await resetTestDatabase();
    m.files.clear();
    m.getPrivateObject.mockReset();
    m.getPrivateObject.mockImplementation(async (key: string) => {
      const words = m.files.get(key);
      if (words === undefined) throw new Error(`no object ${key}`);
      return {
        body: new TextEncoder().encode(words),
        contentType: "text/plain",
        contentLength: words.length,
      };
    });
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.AI_SELF_HOSTED_URL;
    delete process.env.EMBEDDING_API_KEY;
    world = await buildDocumentWorld();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.EMBEDDING_API_KEY;
    delete process.env.EMBEDDING_API_URL;
  });

  describe("reading the words", () => {
    it("keeps the words of text files, marks the rest, and reads nothing twice", async () => {
      const onPage = await attach(
        await page("With file", "", true),
        "the zeppelin schematics",
      );
      const onTicket = await attachToTicket(
        world.alphaTask.id,
        world.alpha.id,
        "a ticket zeppelin note",
      );
      const picture = await attach(await page("Picture"), "png", {
        filename: "photo.png",
        mimeType: "image/png",
      });
      const huge = await attach(await page("Huge"), "x", { size: 30_000_000 });
      const trashedPage = await page("Trashed");
      const inTrash = await attach(trashedPage, "zeppelin in the trash");
      await db
        .update(schema.documentTable)
        .set({ deletedAt: new Date() })
        .where(eq(schema.documentTable.id, trashedPage));

      const first = await readFileTexts();
      expect(first).toEqual({ read: 4, degraded: false });
      expect(await textOf(onPage)).toMatchObject({
        status: "read",
        text: "the zeppelin schematics",
      });
      expect(await textOf(onTicket)).toMatchObject({
        status: "read",
        text: "a ticket zeppelin note",
      });
      expect(await textOf(picture)).toMatchObject({
        status: "unsupported",
        text: "",
      });
      expect(await textOf(huge)).toMatchObject({
        status: "too_large",
        text: "",
      });
      expect(await textOf(inTrash)).toBeUndefined();

      // Only the two text files were fetched: not the picture, not the big
      // file, not the one in the trash.
      expect(m.getPrivateObject).toHaveBeenCalledTimes(2);
      const fetched = m.getPrivateObject.mock.calls.map(([key]) => key);
      expect(fetched.sort()).toEqual(
        (await db.select().from(schema.assetTable))
          .filter((row) => row.id === onPage || row.id === onTicket)
          .map((row) => row.objectKey)
          .sort(),
      );

      m.getPrivateObject.mockClear();
      expect(await readFileTexts()).toEqual({ read: 0, degraded: false });
      expect(m.getPrivateObject).not.toHaveBeenCalled();
    });
  });

  describe("the words of a page's file", () => {
    const words = (user: Member, id: string) =>
      world.as(user)(
        `/library/workspace/${world.ws}/document/${id}/file-words`,
      );

    it("returns them to a member who can open the page, and 404 to one who cannot", async () => {
      const open = await page("Open file", "", true);
      const secret = await page("Secret file");
      await attach(open, "the zeppelin schematics");
      await attach(secret, "the secret zeppelin plans");
      await readFileTexts();

      const seen = await words(world.limited, open);
      expect(seen.status).toBe(200);
      expect(await seen.json()).toEqual({
        status: "read",
        text: "the zeppelin schematics",
        truncated: false,
      });
      const hidden = await words(world.limited, secret);
      expect(hidden.status).toBe(404);
      expect(await hidden.text()).not.toContain("secret zeppelin");
      expect((await words(world.owner, secret)).status).toBe(200);
    });

    it("reads a file now when it was not read yet", async () => {
      const id = await page("Fresh", "", true);
      await attach(id, "zeppelin on demand");
      const response = await words(world.limited, id);
      expect(await response.json()).toMatchObject({
        status: "read",
        text: "zeppelin on demand",
      });
    });

    it("says none for a page with no file", async () => {
      const id = await page("No file", "plain words", true);
      const response = await words(world.limited, id);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        status: "none",
        text: "",
        truncated: false,
      });
    });
  });

  describe("keyword search", () => {
    it("finds a page by a word only its file holds, for who can open it", async () => {
      const open = await page("Hangar plans", "nothing here", true);
      const secret = await page("Vault plans", "nothing here either");
      await attach(open, "the zeppelin schematics");
      await attach(secret, "the zeppelin vault");
      await readFileTexts();

      const found = async (user: Member) => {
        const response = await world.as(user)(
          `/search?q=zeppelin&workspaceId=${world.ws}&type=documents&limit=50`,
        );
        expect(response.status).toBe(200);
        const { results } = (await response.json()) as { results: Row[] };
        return results.map((result) => result.id);
      };
      const forLimited = await found(world.limited);
      expect(forLimited).toContain(open);
      expect(forLimited).not.toContain(secret);
      const forOwner = await found(world.owner);
      expect(forOwner).toEqual(expect.arrayContaining([open, secret]));
    });
  });

  describe("the file list", () => {
    const files = async (user: Member, query: string) => {
      const response = await world.as(user)(
        `/file-library/workspace/${world.ws}/files?q=${query}`,
      );
      expect(response.status).toBe(200);
      return ((await response.json()) as Row[]).map((file) => file.id);
    };

    it("finds a document file by its words for who can open the document", async () => {
      const openFile = await attach(
        await page("Open", "", true),
        "the zeppelin schematics",
      );
      const secretFile = await attach(
        await page("Secret"),
        "the secret zeppelin plans",
      );
      await readFileTexts();

      const forLimited = await files(world.limited, "zeppelin");
      expect(forLimited).toContain(openFile);
      expect(forLimited).not.toContain(secretFile);
      expect(await files(world.owner, "zeppelin")).toEqual(
        expect.arrayContaining([openFile, secretFile]),
      );
      expect(await files(world.owner, "nomatchword")).toEqual([]);
    });

    it("finds a ticket file by its words for a member of the team only", async () => {
      const inBeta = await attachToTicket(
        world.betaTask.id,
        world.beta.id,
        "beta zeppelin budget",
      );
      const inAlpha = await attachToTicket(
        world.alphaTask.id,
        world.alpha.id,
        "alpha zeppelin budget",
      );
      await readFileTexts();

      const forLimited = await files(world.limited, "zeppelin");
      expect(forLimited).toContain(inAlpha);
      expect(forLimited).not.toContain(inBeta);
      expect(await files(world.open, "zeppelin")).toEqual(
        expect.arrayContaining([inAlpha, inBeta]),
      );
    });
  });

  describe("search by meaning", () => {
    const turnOn = async () => {
      process.env.EMBEDDING_API_KEY = "test-embedding-key";
      process.env.EMBEDDING_API_URL =
        "https://embeddings.example.test/v1/embeddings";
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string | URL, init?: RequestInit) => {
          if (String(url) !== process.env.EMBEDDING_API_URL)
            return realFetch(url, init);
          const { input } = JSON.parse(String(init?.body)) as {
            input: string[];
          };
          return new Response(
            JSON.stringify({
              data: input.map((text, index) => ({
                index,
                embedding: fakeEmbedding(text),
              })),
            }),
          );
        }),
      );
      const response = await world.as(world.owner)(
        `/semantic-search/workspace/${world.ws}/setting`,
        json("PUT", { enabled: true }),
      );
      expect(response.status).toBe(200);
    };
    const indexAll = async () => {
      for (let round = 0; round < 10; round++) {
        if ((await indexSemanticChunks()).indexed === 0) return;
      }
    };
    const chunks = async (column: "documentId" | "assetId", id: string) =>
      (
        await db
          .select()
          .from(semanticChunkTable)
          .where(eq(semanticChunkTable[column], id))
      ).sort((a, b) => a.part - b.part);
    const filler = (chars: number) =>
      "lorem ipsum dolor sit amet "
        .repeat(Math.ceil(chars / 27))
        .slice(0, chars);

    it("embeds a long page in parts, one part for a short page, and drops parts when it shrinks", async () => {
      await turnOn();
      const long = await page("Long page", filler(20_000), true);
      const short = await page("Short page", "a few words", true);
      await indexAll();

      const parts = await chunks("documentId", long);
      expect(parts.map((row) => row.part)).toEqual([0, 1, 2]);
      for (const row of parts) {
        expect(row.text).toBeTruthy();
        expect(row.text?.length).toBeLessThanOrEqual(8000);
      }
      expect(await chunks("documentId", short)).toHaveLength(1);
      expect((await chunks("documentId", short))[0]?.part).toBe(0);

      const edit = await world.as(world.owner)(
        `${base()}/${long}`,
        json("PATCH", { content: "now it is short" }),
      );
      expect(edit.status, await edit.clone().text()).toBe(200);
      await indexAll();
      const after = await chunks("documentId", long);
      expect(after.map((row) => row.part)).toEqual([0]);
      expect(after[0]?.text).toContain("now it is short");
    });

    it("embeds a file's words with the file as the source", async () => {
      await turnOn();
      const id = await page("Has file", "", true);
      const assetId = await attach(id, `${filler(9_000)} zeppelin`);
      await readFileTexts();
      await indexAll();

      const rows = await chunks("assetId", assetId);
      expect(rows.length).toBeGreaterThan(1);
      expect(rows.map((row) => row.part)).toEqual(rows.map((_, at) => at));
      expect(rows.every((row) => row.text)).toBe(true);
      expect(rows.every((row) => row.documentId === null)).toBe(true);
    });

    describe("asking by meaning", () => {
      const ask = (user: Member, body: Record<string, unknown>) =>
        world.as(user)(
          `/semantic-search/workspace/${world.ws}`,
          json("POST", { query: "zeppelin", ...body }),
        );
      const ids = async (response: Response) => {
        expect(response.status, await response.clone().text()).toBe(200);
        const { results } = (await response.json()) as {
          results: { kind: string; id: string }[];
        };
        return results.map((result) => [result.kind, result.id]);
      };

      it("reports a match inside a file as its page, for who can open it", async () => {
        await turnOn();
        const open = await page("Hangar", "", true);
        const secret = await page("Vault");
        await attach(open, "the zeppelin schematics");
        await attach(secret, "the secret zeppelin plans");
        await readFileTexts();
        await indexAll();

        const forLimited = await ids(await ask(world.limited, {}));
        expect(forLimited).toContainEqual(["document", open]);
        expect(forLimited.map(([, id]) => id)).not.toContain(secret);
        const forOwner = (await ids(await ask(world.owner, {}))).map(
          ([, id]) => id,
        );
        expect(forOwner).toEqual(expect.arrayContaining([open, secret]));
      });

      it("keeps to one folder, and refuses a folder the caller cannot open or a page", async () => {
        await turnOn();
        const folder = (
          await create(world.owner, {
            title: "Plans",
            isFolder: true,
          })
        ).id;
        const inside = await page("Inside", "", true);
        const outside = await page("Outside", "", true);
        const put = await world.as(world.owner)(
          `${base()}/${inside}/parent`,
          json("PUT", { parentDocumentId: folder }),
        );
        expect(put.status).toBe(200);
        await attach(inside, "inside zeppelin words");
        await attach(outside, "outside zeppelin words");
        await readFileTexts();
        await indexAll();

        const everywhere = (await ids(await ask(world.limited, {}))).map(
          ([, id]) => id,
        );
        expect(everywhere).toEqual(expect.arrayContaining([inside, outside]));
        const scoped = (
          await ids(await ask(world.limited, { folderId: folder }))
        ).map(([, id]) => id);
        expect(scoped).toContain(inside);
        expect(scoped).not.toContain(outside);

        const hiddenFolder = (
          await create(world.owner, {
            title: "Hidden",
            isFolder: true,
            private: true,
          })
        ).id;
        expect(
          (await ask(world.limited, { folderId: hiddenFolder })).status,
        ).toBe(404);
        expect((await ask(world.limited, { folderId: inside })).status).toBe(
          404,
        );
        expect(
          (await ask(world.owner, { folderId: hiddenFolder })).status,
        ).toBe(200);
      });
    });
  });
});
