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
import { aiUsageTable } from "../../apps/api/src/database/schema";
import { readFileTexts } from "../../apps/api/src/scheduler/file-text";
import { indexSemanticChunks } from "../../apps/api/src/semantic-search/index-chunks";
import { model, reply } from "./helpers/agent-model";
import { resetTestDatabase } from "./helpers/database";
import {
  buildDocumentWorld,
  type DocumentWorld,
  json,
} from "./helpers/document-access/build-document-world";

const m = vi.hoisted(() => ({
  files: new Map<string, string>(),
  getPrivateObject: vi.fn(),
}));
vi.mock("../../apps/api/src/storage/s3", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPrivateObject: m.getPrivateObject,
}));
vi.mock("../../apps/api/src/agent/openrouter", async (original) => ({
  ...(await original<object>()),
  createCompletion: vi.fn(async (messages: never) => {
    model.seen.push(messages);
    const next = model.queue.shift();
    if (!next) throw new Error("no scripted reply");
    return next;
  }),
}));

const DIMENSIONS = ["zeppelin", "budget", "warehouse"];
const fakeEmbedding = (text: string) => {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  return DIMENSIONS.map((dim) => words.filter((word) => word === dim).length);
};
const realFetch = globalThis.fetch;

type Member = DocumentWorld["owner"];
type Answer = {
  by: string;
  answer: string | null;
  sources: { id: string; restricted?: boolean }[];
  results: { kind: string; id: string; snippet: string }[];
};

describe("API integration: asking the Library", () => {
  let world: DocumentWorld;
  const base = () => `/document/workspace/${world.ws}`;

  const create = async (body: Record<string, unknown>) => {
    const response = await world.as(world.owner)(
      "/document",
      json("POST", { workspaceId: world.ws, ...body }),
    );
    expect(response.status, await response.clone().text()).toBe(200);
    return ((await response.json()) as { id: string }).id;
  };
  const page = async (
    title: string,
    content: string,
    opts: { shared?: boolean; parent?: string } = {},
  ) => {
    const id = await create({ title, content });
    if (opts.shared) {
      const moved = await world.as(world.owner)(
        `${base()}/${id}/location`,
        json("PUT", { scope: "workspace" }),
      );
      expect(moved.status).toBe(200);
    }
    if (opts.parent) {
      const put = await world.as(world.owner)(
        `${base()}/${id}/parent`,
        json("PUT", { parentDocumentId: opts.parent }),
      );
      expect(put.status).toBe(200);
    }
    return id;
  };
  const folder = async (title: string, parent?: string, priv = false) => {
    const id = await create({
      title,
      isFolder: true,
      private: priv || undefined,
    });
    if (parent) {
      const put = await world.as(world.owner)(
        `${base()}/${id}/parent`,
        json("PUT", { parentDocumentId: parent }),
      );
      expect(put.status).toBe(200);
    }
    return id;
  };
  const attach = async (documentId: string, words: string) => {
    const objectKey = `test/${randomUUID()}`;
    m.files.set(objectKey, words);
    await db.insert(schema.assetTable).values({
      workspaceId: world.ws,
      documentId,
      objectKey,
      filename: "notes.txt",
      mimeType: "text/plain",
      size: words.length,
      kind: "file",
    });
  };
  const ask = (user: Member, body: Record<string, unknown>) =>
    world.as(user)(`/library/workspace/${world.ws}/ask`, json("POST", body));
  const answer = async (user: Member, body: Record<string, unknown>) => {
    const response = await ask(user, body);
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()) as Answer;
  };
  const prompt = () => JSON.stringify(model.seen);
  const usage = (purpose: string) =>
    db.select().from(aiUsageTable).where(eq(aiUsageTable.purpose, purpose));
  const script = (answerText: string, sources: string[]) =>
    model.queue.push(reply(JSON.stringify({ answer: answerText, sources })));

  beforeEach(async () => {
    await resetTestDatabase();
    m.files.clear();
    m.getPrivateObject.mockReset();
    m.getPrivateObject.mockImplementation(async (key: string) => {
      const words = m.files.get(key) ?? "";
      return {
        body: new TextEncoder().encode(words),
        contentType: "text/plain",
        contentLength: words.length,
      };
    });
    process.env.OPENROUTER_API_KEY = "test-key";
    delete process.env.EMBEDDING_API_KEY;
    model.queue.length = 0;
    model.seen.length = 0;
    world = await buildDocumentWorld();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.EMBEDDING_API_KEY;
    delete process.env.EMBEDDING_API_URL;
  });

  describe("by the words of the question", () => {
    it("answers from a page the caller can open and never shows one they cannot", async () => {
      const open = await page(
        "Budget memo",
        "The warehouse relocation is approved.",
        {
          shared: true,
        },
      );
      const secret = await page(
        "Secret memo",
        "The warehouse relocation hides a secretive layoff plan.",
      );
      script("It is approved.", [open, secret, "made-up"]);

      const body = await answer(world.limited, {
        question: "warehouse relocation?",
      });
      expect(body.by).toBe("words");
      expect(body.answer).toBe("It is approved.");
      expect(body.results.map((r) => [r.kind, r.id])).toEqual([
        ["document", open],
      ]);
      expect(body.sources.map((s) => s.id)).toEqual([open]);
      expect(model.seen).toHaveLength(1);
      expect(prompt()).toContain("warehouse relocation is approved");
      expect(prompt()).not.toContain("secretive layoff");
      expect(prompt()).not.toContain(secret);
      expect(JSON.stringify(body)).not.toContain("secretive");
      expect(JSON.stringify(body)).not.toContain(secret);

      // The owner can open both pages.
      script("Both.", []);
      const forOwner = await answer(world.owner, {
        question: "warehouse relocation?",
      });
      expect(forOwner.results.map((r) => r.id).sort()).toEqual(
        [open, secret].sort(),
      );
    });

    it("finds a file by its kept words and reports it as its page", async () => {
      const holder = await page("lease.txt", "", { shared: true });
      const hiddenHolder = await page("vault.txt", "");
      await attach(holder, "The zeppelin hangar rent is due monthly.");
      await attach(hiddenHolder, "The zeppelin vault key is hidden.");
      await readFileTexts();
      script("Monthly.", [holder]);

      const body = await answer(world.limited, {
        question: "zeppelin hangar rent",
      });
      expect(body.results.map((r) => [r.kind, r.id])).toEqual([
        ["document", holder],
      ]);
      expect(body.sources.map((s) => s.id)).toEqual([holder]);
      expect(prompt()).toContain("rent is due monthly");
      expect(prompt()).not.toContain("vault key");
    });

    it("uses only the pages under a folder, sub-folders included", async () => {
      const top = await folder("Finance");
      const sub = await folder("Reports", top);
      const inTop = await page("Top page", "zeppelin budget at the top", {
        shared: true,
        parent: top,
      });
      const inSub = await page(
        "Sub page",
        "zeppelin budget in the sub folder",
        {
          shared: true,
          parent: sub,
        },
      );
      const outside = await page("Outside", "zeppelin budget elsewhere", {
        shared: true,
      });
      script("Found.", [inTop, inSub, outside]);

      const body = await answer(world.limited, {
        question: "zeppelin budget",
        folderId: top,
      });
      expect(body.results.map((r) => r.id).sort()).toEqual(
        [inTop, inSub].sort(),
      );
      expect(body.sources.map((s) => s.id).sort()).toEqual(
        [inTop, inSub].sort(),
      );
      expect(prompt()).not.toContain("budget elsewhere");
    });

    it("gives 404 and calls no model for a folder the caller cannot open or a page", async () => {
      const hidden = await folder("Hidden", undefined, true);
      const inside = await page("Inside", "zeppelin budget", {
        shared: true,
        parent: hidden,
      });
      const shared = await page("Shared page", "zeppelin budget", {
        shared: true,
      });
      for (const folderId of [hidden, shared, "no-such-folder"]) {
        const response = await ask(world.limited, {
          question: "zeppelin budget",
          folderId,
        });
        expect({ folderId, status: response.status }).toEqual({
          folderId,
          status: 404,
        });
      }
      expect(model.seen).toEqual([]);
      expect(await usage("library-ask")).toEqual([]);
      // The page inside the hidden folder is still open to the caller.
      script("ok", [inside]);
      const body = await answer(world.limited, { question: "zeppelin budget" });
      expect(body.results.map((r) => r.id)).toContain(inside);
    });

    it("answers null and calls no model when nothing matches", async () => {
      await page("Budget memo", "The warehouse relocation.", { shared: true });
      const body = await answer(world.limited, {
        question: "xylophone quartet",
      });
      expect(body).toMatchObject({
        by: "words",
        answer: null,
        sources: [],
        results: [],
      });
      expect(model.seen).toEqual([]);
      expect(await usage("library-ask")).toEqual([]);
    });
  });

  describe("by meaning", () => {
    it("says meaning when the workspace turned it on, and still hides what the caller cannot open", async () => {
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
      const on = await world.as(world.owner)(
        `/semantic-search/workspace/${world.ws}/setting`,
        json("PUT", { enabled: true }),
      );
      expect(on.status).toBe(200);
      const open = await page("Open", "the zeppelin budget", { shared: true });
      const secret = await page("Secret", "the zeppelin budget in secret");
      for (let round = 0; round < 10; round++)
        if ((await indexSemanticChunks()).indexed === 0) break;
      script("Meaning answer.", [open, secret]);

      const body = await answer(world.limited, { question: "zeppelin budget" });
      expect(body.by).toBe("meaning");
      expect(body.answer).toBe("Meaning answer.");
      expect(body.results.map((r) => r.id)).toEqual([open]);
      expect(body.sources.map((s) => s.id)).toEqual([open]);
      expect(prompt()).not.toContain("in secret");
    });
  });

  it("records one library-ask usage row per answered question", async () => {
    const open = await page("Budget memo", "The warehouse relocation.", {
      shared: true,
    });
    script("Yes.", [open]);
    await answer(world.limited, { question: "warehouse relocation" });
    // A question that matches nothing is not answered and not counted.
    await answer(world.limited, { question: "xylophone quartet" });

    const rows = await usage("library-ask");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      workspaceId: world.ws,
      userId: world.limited.id,
    });
  });
});
