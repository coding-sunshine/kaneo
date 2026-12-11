import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import { restrictToProjects } from "./helpers/project-access/restrict-to-projects";

type Member = Awaited<ReturnType<typeof createWorkspaceMember>>;
type Hit = { id: string; type: string; title: string };
type Body = {
  results: Hit[];
  parsed?: {
    text: string;
    status?: string;
    labels: string[];
    assignees: { handle: string; resolved: boolean }[];
  };
};

const DAY = 86_400_000;

async function addMember(workspaceId: string, name: string, email: string) {
  const id = `user-${randomUUID()}`;
  await db
    .insert(schema.userTable)
    .values({ id, email, emailVerified: true, name });
  await db.insert(schema.workspaceUserTable).values({
    workspaceId,
    userId: id,
    role: "member",
    joinedAt: new Date(),
  });
  return (
    await db.select().from(schema.userTable).where(eq(schema.userTable.id, id))
  )[0] as Member["user"];
}

describe("search operators", () => {
  const { app } = createApp();
  let owner: Member;
  let rory: Member["user"];
  let outsider: Member["user"];
  let workspaceId: string;
  const task: Record<string, string> = {};

  beforeAll(async () => {
    await resetTestDatabase();
    owner = await createWorkspaceMember({
      role: "owner",
      userName: "Olive Owner",
    });
    workspaceId = owner.workspace.id;
    rory = await addMember(workspaceId, "Rory Restricted", "rory@example.com");
    // Not a member of the workspace.
    outsider = (await createWorkspaceMember({ userName: "Ozzy Outsider" }))
      .user;

    const open = await createProjectFixture({
      workspaceId,
      name: "Open",
      slug: "OPS",
    });
    const secret = await createProjectFixture({
      workspaceId,
      name: "Secret",
      slug: "SEC",
    });
    await db
      .update(schema.projectTable)
      .set({ isPrivate: true })
      .where(eq(schema.projectTable.id, secret.project.id));
    await restrictToProjects(workspaceId, rory.id, [open.project.id]);

    let number = 0;
    const add = async (
      key: string,
      title: string,
      fixture: typeof open,
      extra: Partial<typeof schema.taskTable.$inferInsert> = {},
      column: "todo" | "inProgress" | "done" = "todo",
    ) => {
      const col = fixture.columns[column];
      const [row] = await db
        .insert(schema.taskTable)
        .values({
          projectId: fixture.project.id,
          title,
          number: ++number,
          status: col.slug,
          columnId: col.id,
          ...extra,
        })
        .returning();
      task[key] = (row as { id: string }).id;
    };
    await add(
      "crash",
      "Login crash on mobile",
      open,
      { userId: owner.user.id },
      "inProgress",
    );
    await add(
      "redesign",
      "Login page redesign",
      open,
      { userId: rory.id },
      "done",
    );
    await add("timeout", "Login timeout", open);
    await add("screens", "Screens for the page where you login", open);
    await add("secretLogin", "Login secret plan", secret);
    await add("old", "Login old report", open, {
      createdAt: new Date(Date.now() - 40 * DAY),
    });

    const label = (taskKey: string, name: string) =>
      db.insert(schema.labelTable).values({
        name,
        color: "#ff0000",
        taskId: task[taskKey] as string,
        workspaceId,
      });
    await label("timeout", "bug");
    await label("secretLogin", "bug");
    await label("secretLogin", "hush");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function search(
    user: Member["user"],
    q: string,
    params: Record<string, string> = {},
  ) {
    mockAuthenticatedSession(user);
    const res = await app.request(
      `/api/search?${new URLSearchParams({ q, workspaceId, type: "tasks", ...params })}`,
    );
    expect(res.status, await res.clone().text()).toBe(200);
    return (await res.json()) as Body;
  }
  const ids = (body: Body) => body.results.map((r) => r.id);
  const keysOf = (body: Body) =>
    body.results.map(
      (r) => Object.entries(task).find(([, id]) => id === r.id)?.[0],
    );

  it("status: matches a column slug or its name", async () => {
    const bySlug = await search(owner.user, "login status:in-progress");
    expect(keysOf(bySlug)).toEqual(["crash"]);
    const byName = await search(owner.user, 'login status:"In Progress"');
    expect(keysOf(byName)).toEqual(["crash"]);
    const done = await search(owner.user, "status:done login");
    expect(keysOf(done)).toEqual(["redesign"]);
    expect(done.parsed?.status).toBe("done");
    expect(done.parsed?.text).toBe("login");
  });

  it("status: with no such column finds nothing", async () => {
    const body = await search(owner.user, "login status:nonexistent");
    expect(body.results).toEqual([]);
  });

  it("an explicit status parameter wins over the one in the query", async () => {
    const body = await search(owner.user, "login status:done", {
      status: "in-progress",
    });
    expect(keysOf(body)).toEqual(["crash"]);
  });

  it("@me, @name and @email-prefix pick the assignee", async () => {
    expect(keysOf(await search(owner.user, "@me login"))).toEqual(["crash"]);
    expect(keysOf(await search(owner.user, "@rory login"))).toEqual([
      "redesign",
    ]);
    expect(keysOf(await search(owner.user, "@Restricted login"))).toEqual([
      "redesign",
    ]);
  });

  it("@handle that is no workspace member resolves to nothing, not to everything", async () => {
    const body = await search(owner.user, "@ozzy login");
    expect(body.results).toEqual([]);
    expect(body.parsed?.assignees).toEqual([
      { handle: "ozzy", resolved: false },
    ]);
    expect((await search(owner.user, "@outsider")).results).toEqual([]);
    // The outsider's own account is not searchable by handle for members either.
    expect(outsider.id).toBeTruthy();
  });

  it("label: filters by a task label", async () => {
    expect(keysOf(await search(owner.user, "login label:bug"))).toContain(
      "timeout",
    );
    expect(keysOf(await search(owner.user, "login label:bug"))).not.toContain(
      "crash",
    );
  });

  it("label: on a private team's label stays invisible to someone outside it", async () => {
    const mine = await search(rory, "login label:bug");
    expect(keysOf(mine)).toEqual(["timeout"]);
    const hidden = await search(rory, "login label:hush");
    expect(hidden.results).toEqual([]);
    expect(ids(hidden)).not.toContain(task.secretLogin);
  });

  it("jumps to a ticket by key or by number", async () => {
    const byKey = await search(owner.user, "OPS-3");
    expect(ids(byKey)[0]).toBe(task.timeout);
    const lower = await search(owner.user, "ops-3");
    expect(ids(lower)[0]).toBe(task.timeout);
    const byNumber = await search(owner.user, "#3");
    expect(ids(byNumber)).toContain(task.timeout);
    expect(ids(byNumber)).not.toContain(task.crash);
  });

  it("a quoted phrase must appear in order", async () => {
    const body = await search(owner.user, '"login page"');
    expect(keysOf(body)).toEqual(["redesign"]);
  });

  it("dates in the query narrow by creation date", async () => {
    const week = await search(owner.user, "login last 7 days");
    expect(keysOf(week)).not.toContain("old");
    expect(keysOf(week)).toContain("crash");
    const all = await search(owner.user, "login");
    expect(keysOf(all)).toContain("old");
  });

  it("an operator-only query returns tasks, and `all` does not widen it", async () => {
    mockAuthenticatedSession(owner.user);
    const res = await app.request(
      `/api/search?${new URLSearchParams({ q: "status:done", workspaceId })}`,
    );
    const body = (await res.json()) as Body;
    expect(res.status).toBe(200);
    expect(body.results.length).toBeGreaterThan(0);
    expect(body.results.every((r) => r.type === "task")).toBe(true);
  });

  it("accepts the new source types", async () => {
    for (const type of ["pull_requests", "document_comments"]) {
      mockAuthenticatedSession(rory);
      const res = await app.request(
        `/api/search?${new URLSearchParams({ q: "login", workspaceId, type })}`,
      );
      expect(res.status, await res.clone().text()).toBe(200);
    }
  });

  it("makes no model call while rerank is off", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    const realFetch = globalThis.fetch;
    const fetchSpy = vi.fn(realFetch);
    vi.stubGlobal("fetch", fetchSpy);
    const body = await search(owner.user, "login", { type: "all" });
    expect(body.results.length).toBeGreaterThan(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("never returns the boost fields", async () => {
    const body = await search(owner.user, "login");
    for (const row of body.results) {
      expect(row).not.toHaveProperty("completedAt");
      expect(row).not.toHaveProperty("canceledAt");
    }
  });
});
