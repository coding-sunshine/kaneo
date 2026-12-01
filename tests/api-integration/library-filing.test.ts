import { randomUUID } from "node:crypto";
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

type Member = DocumentWorld["owner"];
type Proposal = {
  title: string | null;
  folder: { id: string; title: string } | null;
  topic: { id: string; name: string } | null;
};

describe("API integration: proposing where a page belongs", () => {
  let world: DocumentWorld;
  const base = () => `/document/workspace/${world.ws}`;

  const create = async (user: Member, body: Record<string, unknown>) => {
    const response = await world.as(user)(
      "/document",
      json("POST", { workspaceId: world.ws, ...body }),
    );
    expect(response.status, await response.clone().text()).toBe(200);
    return ((await response.json()) as { id: string }).id;
  };
  const putParent = async (id: string, parent: string) => {
    const put = await world.as(world.owner)(
      `${base()}/${id}/parent`,
      json("PUT", { parentDocumentId: parent }),
    );
    expect(put.status).toBe(200);
  };
  const folder = async (title: string, place: Record<string, unknown> = {}) =>
    create(world.owner, { title, isFolder: true, ...place });
  const topic = async (name: string, place: Record<string, unknown> = {}) => {
    const response = await world.as(world.owner)(
      "/topic",
      json("POST", { workspaceId: world.ws, name, ...place }),
    );
    expect(response.status, await response.clone().text()).toBe(200);
    return ((await response.json()) as { id: string }).id;
  };
  const propose = (user: Member, id: string) =>
    world.as(user)(
      `/library/workspace/${world.ws}/document/${id}/filing-proposal`,
      json("POST"),
    );
  const proposal = async (user: Member, id: string) => {
    const response = await propose(user, id);
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()) as Proposal;
  };
  const script = (body: object) =>
    model.queue.push(reply(JSON.stringify(body)));
  const prompt = () => JSON.stringify(model.seen);
  const usage = () =>
    db
      .select()
      .from(aiUsageTable)
      .where(eq(aiUsageTable.purpose, "library-filing"));
  const stored = async (id: string) =>
    (
      await db
        .select({
          title: schema.documentTable.title,
          parentDocumentId: schema.documentTable.parentDocumentId,
          topicId: schema.documentTable.topicId,
          content: schema.documentTable.content,
          updatedAt: schema.documentTable.updatedAt,
        })
        .from(schema.documentTable)
        .where(eq(schema.documentTable.id, id))
    )[0];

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
    model.queue.length = 0;
    model.seen.length = 0;
    world = await buildDocumentWorld();
  });

  it("returns the title, the folder by its path and the topic the model picks, and changes nothing", async () => {
    const parent = await folder("Parent");
    const child = await folder("Child");
    await putParent(child, parent);
    const finance = await topic("Finance");
    const doc = await create(world.owner, {
      title: "scan0042",
      content: "Invoice for the third quarter",
    });
    const before = await stored(doc);
    script({ title: "Q3 invoice", folderId: child, topicId: finance });

    const body = await proposal(world.owner, doc);
    expect(body).toEqual({
      title: "Q3 invoice",
      folder: { id: child, title: "Parent / Child" },
      topic: { id: finance, name: "Finance" },
    });
    expect(prompt()).toContain("Invoice for the third quarter");
    expect(prompt()).toContain("Parent / Child");
    expect(await stored(doc)).toEqual(before);
    const [used, ...more] = await usage();
    expect(more).toEqual([]);
    expect(used).toMatchObject({
      workspaceId: world.ws,
      userId: world.owner.id,
    });
  });

  it("returns null for a folder or topic that was not offered, and does not offer what the caller cannot open", async () => {
    const hiddenFolder = await folder("Beta secrets", {
      projectId: world.beta.id,
    });
    const hiddenTopic = await topic("Beta only topic", {
      projectId: world.beta.id,
    });
    const visible = await folder("Everyone folder");
    const mine = await create(world.limited, {
      title: "Notes",
      content: "Some meeting notes",
    });

    script({ title: "", folderId: hiddenFolder, topicId: hiddenTopic });
    expect(await proposal(world.limited, mine)).toEqual({
      title: null,
      folder: null,
      topic: null,
    });
    expect(prompt()).not.toContain(hiddenFolder);
    expect(prompt()).not.toContain("Beta secrets");
    expect(prompt()).not.toContain(hiddenTopic);
    expect(prompt()).not.toContain("Beta only topic");
    expect(prompt()).toContain(visible);

    script({ title: "Notes", folderId: "made-up", topicId: "also-made-up" });
    expect(await proposal(world.limited, mine)).toEqual({
      title: null,
      folder: null,
      topic: null,
    });

    // The same ids are fine for a member who can open them.
    const theirs = await create(world.open, {
      title: "Open notes",
      content: "Some meeting notes",
    });
    script({ title: "", folderId: hiddenFolder, topicId: hiddenTopic });
    const forOpen = await proposal(world.open, theirs);
    expect(forOpen.folder?.id).toBe(hiddenFolder);
    expect(forOpen.topic?.id).toBe(hiddenTopic);
  });

  it("refuses a member with view access only and one who cannot open the page, without a model call", async () => {
    const readOnly = await create(world.owner, {
      title: "Read only",
      content: "Some words",
    });
    const moved = await world.as(world.owner)(
      `${base()}/${readOnly}/location`,
      json("PUT", { scope: "workspace" }),
    );
    expect(moved.status).toBe(200);
    const view = await world.as(world.owner)(
      `${base()}/${readOnly}`,
      json("PATCH", { generalAccess: "view" }),
    );
    expect(view.status).toBe(200);
    const secret = await create(world.owner, {
      title: "Secret",
      content: "Some secret words",
    });
    script({ title: "X", folderId: null, topicId: null });

    const viewOnly = await propose(world.limited, readOnly);
    expect(viewOnly.status).toBe(403);
    const hidden = await propose(world.limited, secret);
    expect(hidden.status).toBe(404);
    expect(await hidden.text()).not.toContain("secret words");
    expect(model.seen).toEqual([]);
    expect(await usage()).toEqual([]);
  });

  it("proposes from a file's words for a page that holds a file", async () => {
    const doc = await create(world.owner, { title: "upload.txt", content: "" });
    const objectKey = `test/${randomUUID()}`;
    m.files.set(objectKey, "Zeppelin ledger for the hangar");
    await db.insert(schema.assetTable).values({
      workspaceId: world.ws,
      documentId: doc,
      objectKey,
      filename: "ledger.txt",
      mimeType: "text/plain",
      size: 30,
      kind: "file",
    });
    script({ title: "Hangar ledger", folderId: null, topicId: null });

    const body = await proposal(world.owner, doc);
    expect(body.title).toBe("Hangar ledger");
    expect(prompt()).toContain("Zeppelin ledger for the hangar");
  });

  it("returns all nulls without a model call for a page with no text", async () => {
    const doc = await create(world.owner, { title: "Empty", content: "" });
    expect(await proposal(world.owner, doc)).toEqual({
      title: null,
      folder: null,
      topic: null,
    });
    expect(model.seen).toEqual([]);
    expect(await usage()).toEqual([]);
  });
});
