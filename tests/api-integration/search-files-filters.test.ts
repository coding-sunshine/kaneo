import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { fileTextTable } from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

type Hit = {
  id: string;
  type: string;
  matchedIn?: string;
  snippet?: string;
  url?: string;
};

async function setup() {
  const member = await createWorkspaceMember();
  const { project } = await createProjectFixture({
    workspaceId: member.workspace.id,
    slug: "FLT",
  });
  const { app } = createApp();
  const search = async (params: Record<string, string>) => {
    mockAuthenticatedSession(member.user);
    const res = await app.request(
      `/api/search?${new URLSearchParams({
        type: "tasks",
        workspaceId: member.workspace.id,
        ...params,
      })}`,
    );
    expect(res.status, await res.clone().text()).toBe(200);
    return (await res.json()).results as Hit[];
  };
  let number = 0;
  const task = async (
    title: string,
    extra: Partial<typeof schema.taskTable.$inferInsert> = {},
  ) =>
    (
      await db
        .insert(schema.taskTable)
        .values({ projectId: project.id, title, number: ++number, ...extra })
        .returning()
    )[0] as typeof schema.taskTable.$inferSelect;
  const attach = async (taskId: string, words: string, status = "read") => {
    const [asset] = await db
      .insert(schema.assetTable)
      .values({
        workspaceId: member.workspace.id,
        projectId: project.id,
        taskId,
        objectKey: `test/${randomUUID()}`,
        filename: "notes.txt",
        mimeType: "text/plain",
        size: words.length,
        kind: "attachment",
        surface: "attachment",
        createdBy: member.user.id,
      })
      .returning({ id: schema.assetTable.id });
    await db.insert(fileTextTable).values({
      assetId: asset?.id as string,
      workspaceId: member.workspace.id,
      status,
      text: words,
    });
  };
  return { member, project, search, task, attach };
}

describe("search: attachment words, filters, snippets and urls", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("finds a task by the words of its attachment, once, and not by an unread file", async () => {
    const { search, task, attach } = await setup();
    const viaFile = await task("Quarterly plan");
    const both = await task("Zeppelin budget", { description: "zeppelin" });
    const unread = await task("Other plan");
    await attach(viaFile.id, "The zeppelin budget was approved in March");
    await attach(both.id, "zeppelin budget notes");
    await attach(unread.id, "zeppelin budget", "unsupported");

    const results = await search({ q: "zeppelin budget" });
    expect(results.map((r) => r.id).sort()).toEqual(
      [viaFile.id, both.id].sort(),
    );
    expect(results.find((r) => r.id === viaFile.id)?.matchedIn).toBe("file");
    expect(results.find((r) => r.id === both.id)?.matchedIn).toBe("text");
  });

  it("lets an attachment that holds only some of the words fill, never outrank or crowd out, every-word hits", async () => {
    const { search, task, attach } = await setup();
    const full = await task("Gantry budget review", { description: "" });
    const partial = await task("Other plan");
    await attach(partial.id, "the gantry crane was ordered");

    expect(
      (await search({ q: "gantry budget", limit: "1" })).map((r) => r.id),
    ).toEqual([full.id]);
    const both = await search({ q: "gantry budget", limit: "5" });
    expect(both.map((r) => r.id)).toEqual([full.id, partial.id]);
    expect(both[1]?.matchedIn).toBe("file");
  });

  it("narrows by since, until, assigneeId, status and includeArchived", async () => {
    const { member, search, task } = await setup();
    const old = await task("Filter probe old", {
      createdAt: new Date("2026-01-10T00:00:00Z"),
    });
    const mine = await task("Filter probe mine", {
      userId: member.user.id,
      status: "in_progress",
    });
    const archived = await task("Filter probe archived", {
      archivedAt: new Date(),
    });
    const ids = async (params: Record<string, string>) =>
      (await search({ q: "filter probe", ...params })).map((r) => r.id).sort();
    const all = [old.id, mine.id, archived.id].sort();

    expect(await ids({})).toEqual(all);
    expect(await ids({ since: "2026-02-01" })).toEqual(
      [mine.id, archived.id].sort(),
    );
    expect(await ids({ until: "2026-01-10" })).toEqual([old.id]);
    expect(await ids({ assigneeId: member.user.id })).toEqual([mine.id]);
    expect(await ids({ status: "in_progress" })).toEqual([mine.id]);
    expect(await ids({ includeArchived: "false" })).toEqual(
      [old.id, mine.id].sort(),
    );
    expect(await ids({ includeArchived: "true" })).toEqual(all);
    // A task-only filter keeps a search for everything to tasks.
    const mixed = await search({
      q: "filter probe",
      type: "all",
      status: "in_progress",
    });
    expect(mixed.map((r) => r.type)).toEqual(["task"]);
  });

  it("rejects a date that is not a date", async () => {
    const { member, task } = await setup();
    await task("Anything");
    const { app } = createApp();
    mockAuthenticatedSession(member.user);
    const res = await app.request(
      `/api/search?${new URLSearchParams({ q: "any", workspaceId: member.workspace.id, since: "soon" })}`,
    );
    expect(res.status).toBe(400);
  });

  it("returns a plain-text snippet around the match, and the task url", async () => {
    process.env.KANEO_CLIENT_URL = "https://work.example.com/";
    const { member, project, search, task, attach } = await setup();
    const filler = "intro words ".repeat(60);
    const t = await task("Release notes", {
      description: `<p>${filler}the <b>zeppelin</b> landed safely</p>`,
    });
    const viaFile = await task("Plain");
    await attach(viaFile.id, `${filler} and then a zeppelin appeared`);

    const hits = await search({ q: "zeppelin" });
    const hit = hits.find((r) => r.id === t.id);
    expect(hit?.snippet).toContain("zeppelin");
    expect(hit?.snippet).not.toMatch(/[<>]/);
    expect(hit?.snippet?.length).toBeLessThanOrEqual(200);
    expect(hit?.url).toBe(
      `https://work.example.com/dashboard/workspace/${member.workspace.id}/project/${project.id}/task/${t.id}`,
    );
    expect(hits.find((r) => r.id === viaFile.id)?.snippet).toContain(
      "zeppelin",
    );
  });

  it("gives a document found through its file the file's words as snippet, and a document url", async () => {
    process.env.KANEO_CLIENT_URL = "https://work.example.com";
    const { member, search } = await setup();
    const [doc] = await db
      .insert(schema.documentTable)
      .values({
        workspaceId: member.workspace.id,
        title: "Handbook",
        content: "<p>nothing relevant</p>",
        scope: "workspace",
      })
      .returning();
    const [asset] = await db
      .insert(schema.assetTable)
      .values({
        workspaceId: member.workspace.id,
        documentId: doc?.id,
        objectKey: `test/${randomUUID()}`,
        filename: "a.txt",
        mimeType: "text/plain",
        size: 5,
        kind: "file",
      })
      .returning({ id: schema.assetTable.id });
    await db.insert(fileTextTable).values({
      assetId: asset?.id as string,
      workspaceId: member.workspace.id,
      status: "read",
      text: "the quokka census results",
    });
    const [hit] = await search({ q: "quokka", type: "documents" });
    expect(hit?.snippet).toContain("quokka");
    expect(hit?.url).toBe(
      `https://work.example.com/dashboard/workspace/${member.workspace.id}/document/${doc?.id}`,
    );
  });
});
