import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { resetTestDatabase } from "./helpers/database";
import {
  buildDocumentWorld,
  json,
} from "./helpers/document-access/build-document-world";

type Saved = { content: string; contentHash: string };

async function setup() {
  const world = await buildDocumentWorld();
  const id = world.docs.workspace;
  const path = `/document/workspace/${world.ws}/${id}`;
  const call = world.as(world.owner);
  const opened = (await (await call(path)).json()) as Saved;
  return { world, id, path, call, opened };
}

const stored = async (id: string) => {
  const [row] = await db
    .select({ content: schema.documentTable.content })
    .from(schema.documentTable)
    .where(eq(schema.documentTable.id, id));
  return row?.content;
};

const collabTouchedAt = (id: string, at: Date) =>
  db
    .insert(schema.documentCollabStateTable)
    .values({
      documentId: id,
      state: Buffer.from([0]),
      seededHash: "",
      updatedAt: at,
    })
    .onConflictDoUpdate({
      target: schema.documentCollabStateTable.documentId,
      set: { updatedAt: at },
    });

beforeEach(async () => {
  await resetTestDatabase();
});

describe("API integration: refuseWhileCoediting", () => {
  it("refuses with COEDITING_ACTIVE while the collab state is fresh", async () => {
    const { id, path, call } = await setup();
    const before = await stored(id);
    await collabTouchedAt(id, new Date(Date.now() - 10_000));
    const res = await call(
      path,
      json("PATCH", { content: "<p>agent</p>", refuseWhileCoediting: true }),
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe(
      "COEDITING_ACTIVE",
    );
    expect(await stored(id)).toBe(before);
  });

  it("allows the write once the collab state is 120 s old", async () => {
    const { id, path, call } = await setup();
    await collabTouchedAt(id, new Date(Date.now() - 121_000));
    const res = await call(
      path,
      json("PATCH", { content: "<p>agent</p>", refuseWhileCoediting: true }),
    );
    expect(res.status).toBe(200);
    expect(await stored(id)).toBe("<p>agent</p>");
  });

  it("allows the write when the document has no collab state", async () => {
    const { id, path, call } = await setup();
    const res = await call(
      path,
      json("PATCH", { content: "<p>agent</p>", refuseWhileCoediting: true }),
    );
    expect(res.status).toBe(200);
    expect(await stored(id)).toBe("<p>agent</p>");
  });

  it("behaves as before when the flag is absent", async () => {
    const { id, path, call } = await setup();
    await collabTouchedAt(id, new Date());
    const res = await call(path, json("PATCH", { content: "<p>human</p>" }));
    expect(res.status).toBe(200);
    expect(await stored(id)).toBe("<p>human</p>");
  });
});

describe("API integration: restore with baseHash", () => {
  async function withHistory() {
    const s = await setup();
    // Same-author edits fold into one entry, so the old text is seeded.
    const [old] = await db
      .insert(schema.documentVersionTable)
      .values({
        documentId: s.id,
        title: "Old",
        content: "<p>one</p>",
        authorId: s.world.owner.userId,
      })
      .returning();
    const two = (await (
      await s.call(s.path, json("PATCH", { content: "<p>two</p>" }))
    ).json()) as Saved;
    return { ...s, two, restore: `${s.path}/versions/${old.id}/restore` };
  }

  it("refuses a stale baseHash with DOCUMENT_CHANGED", async () => {
    const { id, call, restore, opened } = await withHistory();
    const res = await call(
      restore,
      json("POST", { baseHash: opened.contentHash }),
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe(
      "DOCUMENT_CHANGED",
    );
    expect(await stored(id)).toBe("<p>two</p>");
  });

  it("restores when baseHash is the current hash", async () => {
    const { id, call, restore, two } = await withHistory();
    const res = await call(
      restore,
      json("POST", { baseHash: two.contentHash }),
    );
    expect(res.status).toBe(200);
    expect(await stored(id)).toBe("<p>one</p>");
  });

  it("restores as before without a body", async () => {
    const { id, call, restore } = await withHistory();
    const res = await call(restore, { method: "POST" });
    expect(res.status).toBe(200);
    expect(await stored(id)).toBe("<p>one</p>");
  });

  it("refuses with COEDITING_ACTIVE when refuseWhileCoediting is set and someone edits live", async () => {
    const { id, call, restore, two } = await withHistory();
    await collabTouchedAt(id, new Date(Date.now() - 10_000));
    const res = await call(
      restore,
      json("POST", {
        baseHash: two.contentHash,
        refuseWhileCoediting: true,
      }),
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe(
      "COEDITING_ACTIVE",
    );
    expect(await stored(id)).toBe("<p>two</p>");
  });
});
