import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { aiUsageTable } from "../../apps/api/src/database/schema";
import { model, reply } from "./helpers/agent-model";
import { resetTestDatabase } from "./helpers/database";
import {
  buildDocumentWorld,
  type DocumentWorld,
  json,
} from "./helpers/document-access/build-document-world";

vi.mock("../../apps/api/src/agent/openrouter", async (original) => ({
  ...(await original<object>()),
  createCompletion: vi.fn(async (messages: never) => {
    model.seen.push(messages);
    const next = model.queue.shift();
    if (!next) throw new Error("no scripted reply");
    return next;
  }),
}));

type Member = DocumentWorld["owner"];
type Summary = {
  summary: string | null;
  sources: { id: string }[];
  pages: number;
  files: number;
  changedThisWeek: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

describe("API integration: summarizing a Library folder", () => {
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
  const put = async (id: string, parent: string) => {
    const moved = await world.as(world.owner)(
      `${base()}/${id}/parent`,
      json("PUT", { parentDocumentId: parent }),
    );
    expect(moved.status).toBe(200);
  };
  const folder = async (title: string, parent?: string, priv = false) => {
    const id = await create({
      title,
      isFolder: true,
      private: priv || undefined,
    });
    if (parent) await put(id, parent);
    return id;
  };
  // A page of the owner in a folder: private, or open to everybody.
  const page = async (
    title: string,
    parent: string,
    opts: { shared?: boolean; file?: boolean } = {},
  ) => {
    const id = await create({ title, content: `${title} body text` });
    if (opts.shared) {
      const moved = await world.as(world.owner)(
        `${base()}/${id}/location`,
        json("PUT", { scope: "workspace" }),
      );
      expect(moved.status).toBe(200);
    }
    await put(id, parent);
    if (opts.file)
      await db.insert(schema.assetTable).values({
        workspaceId: world.ws,
        documentId: id,
        objectKey: `test/${id}`,
        filename: "f.pdf",
        mimeType: "application/pdf",
        size: 3,
        kind: "file",
      });
    return id;
  };
  const summarize = (user: Member, id: string) =>
    world.as(user)(
      `/library/workspace/${world.ws}/folder/${id}/summary`,
      json("POST"),
    );
  const summary = async (user: Member, id: string) => {
    const response = await summarize(user, id);
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()) as Summary;
  };
  const prompt = () => JSON.stringify(model.seen);
  const usage = () =>
    db
      .select()
      .from(aiUsageTable)
      .where(eq(aiUsageTable.purpose, "library-folder-summary"));

  beforeEach(async () => {
    await resetTestDatabase();
    process.env.OPENROUTER_API_KEY = "test-key";
    model.queue.length = 0;
    model.seen.length = 0;
    world = await buildDocumentWorld();
  });

  describe("a folder with pages the caller can and cannot open", () => {
    let top: string;
    let ids: Record<string, string>;

    beforeEach(async () => {
      top = await folder("Roadmaps");
      const sub = await folder("Archive", top);
      ids = {
        plain: await page("Alpha roadmap", top, { shared: true }),
        old: await page("Bravo roadmap", top, { shared: true }),
        withFile: await page("Charlie contract", top, {
          shared: true,
          file: true,
        }),
        deep: await page("Delta roadmap", sub, { shared: true }),
        secret: await page("Echo layoffs", top),
        secretFile: await page("Foxtrot salaries", sub, { file: true }),
      };
      await db
        .update(schema.documentTable)
        .set({ updatedAt: new Date(Date.now() - 10 * DAY_MS) })
        .where(eq(schema.documentTable.id, ids.old as string));
    });

    it("gives the model only the pages the caller can open, and cites only those", async () => {
      model.queue.push(
        reply(
          JSON.stringify({
            answer: "Roadmaps and a contract.",
            sources: [ids.plain, ids.secret, "made-up"],
          }),
        ),
      );
      const body = await summary(world.limited, top);
      expect(body.summary).toBe("Roadmaps and a contract.");
      expect(body.sources.map((s) => s.id)).toEqual([ids.plain]);
      expect(model.seen).toHaveLength(1);
      for (const title of [
        "Alpha roadmap",
        "Bravo roadmap",
        "Charlie contract",
        "Delta roadmap",
      ])
        expect(prompt()).toContain(title);
      for (const hidden of ["Echo layoffs", "Foxtrot salaries"])
        expect(prompt()).not.toContain(hidden);
      expect(prompt()).not.toContain(ids.secret);
      expect(prompt()).not.toContain(ids.secretFile);
      expect(JSON.stringify(body)).not.toContain("Echo");
    });

    it("counts only what the caller can open", async () => {
      model.queue.push(reply(JSON.stringify({ answer: "x", sources: [] })));
      expect(await summary(world.limited, top)).toMatchObject({
        pages: 3,
        files: 1,
        changedThisWeek: 3,
      });
      model.queue.push(reply(JSON.stringify({ answer: "x", sources: [] })));
      expect(await summary(world.owner, top)).toMatchObject({
        pages: 4,
        files: 2,
        changedThisWeek: 5,
      });
    });

    it("records one library-folder-summary usage row", async () => {
      model.queue.push(reply(JSON.stringify({ answer: "x", sources: [] })));
      await summary(world.limited, top);
      const [row, ...more] = await usage();
      expect(more).toEqual([]);
      expect(row).toMatchObject({
        workspaceId: world.ws,
        userId: world.limited.id,
      });
    });
  });

  describe("folders that give nothing", () => {
    it("returns no summary and calls no model for an empty folder", async () => {
      const empty = await folder("Empty");
      expect(await summary(world.limited, empty)).toEqual({
        summary: null,
        sources: [],
        pages: 0,
        files: 0,
        changedThisWeek: 0,
      });
      // A folder holding only what the caller cannot open is empty to them.
      const mixed = await folder("Mixed");
      await page("Private thing", mixed);
      expect(await summary(world.limited, mixed)).toMatchObject({
        summary: null,
        pages: 0,
      });
      expect(model.seen).toEqual([]);
      expect(await usage()).toEqual([]);
    });

    it("gives 404 and calls no model for a folder the caller cannot open, a page or an unknown id", async () => {
      const hidden = await folder("Hidden", undefined, true);
      await page("Inside hidden", hidden, { shared: true });
      const shared = await page("Just a page", await folder("Other"), {
        shared: true,
      });
      for (const id of [hidden, shared, "no-such-folder"]) {
        const response = await summarize(world.limited, id);
        expect({ id, status: response.status }).toEqual({ id, status: 404 });
      }
      expect(model.seen).toEqual([]);
      expect(await usage()).toEqual([]);
    });
  });
});
