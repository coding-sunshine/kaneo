import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { searchDocumentComments } from "../../apps/api/src/search/controllers/search-document-comments";
import { searchPullRequests } from "../../apps/api/src/search/controllers/search-pull-requests";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

async function setup() {
  const owner = await createWorkspaceMember({ role: "owner" });
  const ws = owner.workspace.id;
  const outsiderId = `user-${randomUUID()}`;
  await db.insert(schema.userTable).values({
    id: outsiderId,
    email: `${outsiderId}@example.com`,
    emailVerified: true,
    name: "Outsider",
  });
  await db.insert(schema.workspaceUserTable).values({
    workspaceId: ws,
    userId: outsiderId,
    role: "member",
    joinedAt: new Date(),
  });
  const open = await createProjectFixture({ workspaceId: ws, name: "Open" });
  const secret = await createProjectFixture({
    workspaceId: ws,
    name: "Secret",
  });
  await db
    .update(schema.projectTable)
    .set({ isPrivate: true })
    .where(eq(schema.projectTable.id, secret.project.id));

  let number = 0;
  const pr = async (
    fixture: typeof open,
    title: string,
    extra: Partial<typeof schema.externalLinkTable.$inferInsert> = {},
  ) => {
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: fixture.project.id,
        title: `Task for ${title}`,
        number: ++number,
        status: "to-do",
        columnId: fixture.columns.todo.id,
      })
      .returning();
    const [link] = await db
      .insert(schema.externalLinkTable)
      .values({
        taskId: task.id,
        resourceType: "pull_request",
        externalId: String(number),
        url: `https://git.example.test/acme/app/pull/${number}`,
        title,
        ...extra,
      })
      .returning();
    return { task, link };
  };
  const doc = async (
    title: string,
    extra: Partial<typeof schema.documentTable.$inferInsert> = {},
  ) =>
    (
      await db
        .insert(schema.documentTable)
        .values({
          workspaceId: ws,
          title,
          content: "body",
          scope: "workspace",
          creatorId: owner.user.id,
          ...extra,
        })
        .returning()
    )[0];
  const comment = (documentId: string, content: string) =>
    db
      .insert(schema.documentCommentTable)
      .values({ documentId, userId: owner.user.id, content })
      .returning();
  return { owner, outsiderId, ws, open, secret, pr, doc, comment };
}

const base = (s: Awaited<ReturnType<typeof setup>>, userId: string) => ({
  userId,
  workspaceId: s.ws,
  limit: 10,
});

describe("search: pull requests and document comments", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("finds a pull request by title, url and branch", async () => {
    const s = await setup();
    const { task, link } = await s.pr(s.open, "Fix flaky checkout", {
      metadata: JSON.stringify({ state: "open", branch: "feat/zebra-cache" }),
    });
    const uid = s.owner.user.id;
    for (const q of ["flaky checkout", "pull/1", "zebra-cache"]) {
      const hits = await searchPullRequests({ ...base(s, uid), query: q });
      expect(
        hits.map((h) => h.id),
        q,
      ).toEqual([link.id]);
    }
    const [hit] = await searchPullRequests({ ...base(s, uid), query: "flaky" });
    expect(hit).toMatchObject({
      type: "pull_request",
      taskId: task.id,
      projectId: s.open.project.id,
      workspaceId: s.ws,
      title: "Fix flaky checkout",
    });
  });

  it("finds a pull request by the headRef key and ignores other link types", async () => {
    const s = await setup();
    const { link } = await s.pr(s.open, "Cleanup", {
      metadata: JSON.stringify({ headRef: "chore/otter" }),
    });
    await s.pr(s.open, "otter docs", { resourceType: "url" });
    const hits = await searchPullRequests({
      ...base(s, s.owner.user.id),
      query: "otter",
    });
    expect(hits.map((h) => h.id)).toEqual([link.id]);
  });

  it("treats % and _ in the query as plain text", async () => {
    const s = await setup();
    await s.pr(s.open, "Plain title");
    const hits = await searchPullRequests({
      ...base(s, s.owner.user.id),
      query: "%",
    });
    expect(hits).toEqual([]);
  });

  it("hides a private team's pull request from an outsider", async () => {
    const s = await setup();
    const { link } = await s.pr(s.secret, "Rotate vault keys");
    const seen = await searchPullRequests({
      ...base(s, s.owner.user.id),
      query: "vault",
    });
    expect(seen.map((h) => h.id)).toEqual([link.id]);
    const hidden = await searchPullRequests({
      ...base(s, s.outsiderId),
      query: "vault",
    });
    expect(hidden).toEqual([]);
  });

  it("finds a document comment and links it to its document", async () => {
    const s = await setup();
    const d = await s.doc("Launch plan");
    const [c] = await s.comment(d.id, "Please double check the pricing table");
    const hits = await searchDocumentComments({
      ...base(s, s.outsiderId),
      query: "pricing",
    });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      id: c.id,
      type: "document_comment",
      documentId: d.id,
      workspaceId: s.ws,
      title: "Launch plan",
    });
    expect(hits[0].content).toContain("pricing table");
  });

  it("hides comments of a private document, a deleted one and a folder", async () => {
    const s = await setup();
    const priv = await s.doc("Salary notes", { scope: "private" });
    const gone = await s.doc("Old plan", { deletedAt: new Date() });
    const folder = await s.doc("Plans folder", { isFolder: true, content: "" });
    for (const d of [priv, gone, folder])
      await s.comment(d.id, "mentions the walrus budget");
    const owned = await searchDocumentComments({
      ...base(s, s.owner.user.id),
      query: "walrus",
    });
    expect(owned.map((h) => h.documentId)).toEqual([priv.id]);
    const outsider = await searchDocumentComments({
      ...base(s, s.outsiderId),
      query: "walrus",
    });
    expect(outsider).toEqual([]);
  });

  it("stays inside the asked workspace", async () => {
    const s = await setup();
    const other = await createWorkspaceMember({ role: "owner" });
    const d = await db
      .insert(schema.documentTable)
      .values({
        workspaceId: other.workspace.id,
        title: "Elsewhere",
        content: "",
        scope: "workspace",
        creatorId: other.user.id,
      })
      .returning();
    await db.insert(schema.documentCommentTable).values({
      documentId: d[0].id,
      userId: other.user.id,
      content: "pelican",
    });
    const hits = await searchDocumentComments({
      ...base(s, s.owner.user.id),
      query: "pelican",
    });
    expect(hits).toEqual([]);
  });
});
