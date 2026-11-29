import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { callTool, model, reply } from "./helpers/agent-model";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import { addWorkspaceMember } from "./helpers/project-access/add-workspace-member";
import { restrictToProjects } from "./helpers/project-access/restrict-to-projects";

vi.mock("../../apps/api/src/agent/openrouter", async (original) => ({
  ...(await original<object>()),
  createCompletion: vi.fn(async (messages: never) => {
    model.seen.push(messages);
    const next = model.queue.shift();
    if (!next) throw new Error("no scripted reply");
    return next;
  }),
}));

type User = typeof schema.userTable.$inferSelect;
type Task = typeof schema.taskTable.$inferSelect;

const json = (method: string, body?: unknown) => ({
  method,
  headers: { "content-type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

const SECRET_TITLE = "Secret acquisition plan";
const OPEN_TITLE = "Search ships to everyone";

describe("API integration: digest writes ticket references, not titles", () => {
  const { app } = createApp();
  let owner: User;
  let member: User;
  let ws: string;
  let workProjectId: string;
  let open: Task;
  let secret: Task;

  const as = (user: User) => {
    mockAuthenticatedSession(user);
    return app;
  };

  beforeEach(async () => {
    await resetTestDatabase();
    process.env.OPENROUTER_API_KEY = "test-key";
    model.queue.length = 0;
    model.seen.length = 0;
    const seeded = await createWorkspaceMember({ role: "owner" });
    owner = seeded.user;
    ws = seeded.workspace.id;
    member = await addWorkspaceMember(ws, "member");
    const web = await createProjectFixture({ workspaceId: ws, slug: "web" });
    const teamX = await createProjectFixture({ workspaceId: ws, slug: "x" });
    await restrictToProjects(ws, member.id, [web.project.id]);
    const ticket = async (
      team: Awaited<ReturnType<typeof createProjectFixture>>,
      number: number,
      title: string,
    ) => {
      const [row] = await db
        .insert(schema.taskTable)
        .values({
          projectId: team.project.id,
          title,
          number,
          status: team.columns.todo.slug,
          columnId: team.columns.todo.id,
        })
        .returning();
      if (!row) throw new Error("task not created");
      return row;
    };
    open = await ticket(web, 3, OPEN_TITLE);
    secret = await ticket(teamX, 7, SECRET_TITLE);
    const [project] = await db
      .insert(schema.workProjectTable)
      .values({ workspaceId: ws, name: "Company" })
      .returning();
    workProjectId = project?.id ?? "";
  });

  async function postDigest() {
    const created = await as(owner).request(
      "/api/loop",
      json("POST", {
        workspaceId: ws,
        name: "Weekly digest",
        instructions: "Write the weekly digest for the Company project.",
        frequency: "weekly",
        actions: ["draft_weekly_digest"],
      }),
    );
    expect(created.status, await created.clone().text()).toBe(200);
    const loop = await created.json();
    model.queue.push(
      callTool("draft_weekly_digest", {
        workProjectId,
        shipped: [{ taskId: open.id, note: "Live for all teams" }],
        // The model echoing a title in its note must not carry it either.
        atRisk: [{ taskId: secret.id, note: `${SECRET_TITLE} stalled` }],
        needsDecision: [],
        blocked: [],
        reason: "The weekly digest",
      }),
      reply("Drafted the digest for you to accept."),
    );
    const run = await as(owner).request(
      `/api/loop/workspace/${ws}/${loop.id}/run`,
      json("POST"),
    );
    expect(run.status, await run.clone().text()).toBe(200);
    expect((await run.json()).status).toBe("succeeded");
    const drafts = await as(owner).request(
      `/api/agent/workspace/${ws}/proposals/drafts`,
    );
    const [draft] = (await drafts.json()) as { id: string }[];
    const accepted = await as(owner).request(
      `/api/agent/workspace/${ws}/proposals/${draft?.id}/accept`,
      json("POST"),
    );
    expect(accepted.status, await accepted.clone().text()).toBe(200);
  }

  it("shows a member without access to team X no title from team X", async () => {
    await postDigest();
    const res = await as(member).request(
      `/api/work-project/${workProjectId}/update`,
    );
    expect(res.status, await res.clone().text()).toBe(200);
    const updates = (await res.json()) as { body: string }[];
    expect(updates).toHaveLength(1);
    const body = updates[0]?.body ?? "";
    expect(body).not.toContain(SECRET_TITLE);
    expect(body).not.toContain(OPEN_TITLE);
    expect(body).toContain(`issue-key="WEB-3" task-id="${open.id}"`);
    expect(body).toContain(`issue-key="X-7" task-id="${secret.id}"`);
    // The reader resolves a title only for tickets they can open.
    const denied = await as(member).request(`/api/task/${secret.id}`);
    expect(denied.status).not.toBe(200);
    const allowed = await as(member).request(`/api/task/${open.id}`);
    expect((await allowed.json()).title).toBe(OPEN_TITLE);
  });
});
