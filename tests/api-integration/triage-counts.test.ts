import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import { restrictToProjects } from "./helpers/project-access/restrict-to-projects";

type Counts = { counts: Array<{ projectId: string; count: number }> };
type Board = {
  data: {
    columns: Array<{
      id: string;
      tasks: Array<{ snoozedUntil: string | null }>;
    }>;
  };
};

async function setup() {
  const member = await createWorkspaceMember();
  const team = async (name: string, withTriage = true) => {
    const fixture = await createProjectFixture({
      workspaceId: member.workspace.id,
      name,
    });
    const [triage] = withTriage
      ? await db
          .insert(schema.columnTable)
          .values({
            projectId: fixture.project.id,
            name: "Triage",
            slug: "triage",
            position: -1,
            isFinal: false,
          })
          .returning()
      : [undefined];
    return { ...fixture, triage };
  };
  let number = 0;
  const task = async (
    projectId: string,
    values: Partial<typeof schema.taskTable.$inferInsert> = {},
  ) => {
    number += 1;
    await db.insert(schema.taskTable).values({
      projectId,
      title: `Task ${number}`,
      status: "triage",
      priority: "low",
      number,
      position: number,
      ...values,
    });
  };
  return { member, team, task };
}

async function counts(
  user: Parameters<typeof mockAuthenticatedSession>[0],
  workspaceId: string,
) {
  mockAuthenticatedSession(user);
  const { app } = createApp();
  return app.request(`/api/task/triage-counts?workspaceId=${workspaceId}`);
}

describe("API integration: triage counts", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("counts each team's triage the way the board shows it", async () => {
    const { member, team, task } = await setup();
    const web = await team("Web");
    const api = await team("Api");
    const noTriage = await team("No triage column", false);
    const hour = 60 * 60 * 1000;

    await task(web.project.id, { columnId: web.triage?.id });
    await task(web.project.id, { columnId: web.triage?.id });
    await task(web.project.id, {
      columnId: web.triage?.id,
      snoozedUntil: new Date(Date.now() - hour),
    });
    await task(web.project.id, {
      columnId: web.triage?.id,
      snoozedUntil: new Date(Date.now() + hour),
    });
    await task(web.project.id, {
      columnId: web.triage?.id,
      archivedAt: new Date(),
    });
    await task(web.project.id, {
      status: "to-do",
      columnId: web.columns.todo.id,
    });
    await task(api.project.id, { columnId: api.triage?.id });
    await task(noTriage.project.id);

    const response = await counts(member.user, member.workspace.id);
    expect(response.status).toBe(200);
    const body = (await response.json()) as Counts;
    expect(
      Object.fromEntries(body.counts.map((c) => [c.projectId, c.count])),
    ).toEqual({ [web.project.id]: 3, [api.project.id]: 1 });

    // Same rule as the web's triageTasks() over the board response.
    const { app } = createApp();
    const boardResponse = await app.request(
      `/api/task/tasks/${web.project.id}?limit=100`,
    );
    const board = (await boardResponse.json()) as Board;
    const fromBoard = board.data.columns
      .filter((column) => column.id === "triage")
      .flatMap((column) => column.tasks)
      .filter(
        (t) => !t.snoozedUntil || new Date(t.snoozedUntil) <= new Date(),
      ).length;
    expect(fromBoard).toBe(3);
  });

  it("leaves out a private team the caller cannot open", async () => {
    const { member, team, task } = await setup();
    const open = await team("Open");
    const secret = await team("Secret");
    await db
      .update(schema.projectTable)
      .set({ isPrivate: true })
      .where(eq(schema.projectTable.id, secret.project.id));
    await task(open.project.id, { columnId: open.triage?.id });
    await task(secret.project.id, { columnId: secret.triage?.id });
    await task(secret.project.id, { columnId: secret.triage?.id });

    const response = await counts(member.user, member.workspace.id);
    expect(response.status).toBe(200);
    expect(((await response.json()) as Counts).counts).toEqual([
      { projectId: open.project.id, count: 1 },
    ]);

    // Granted the team, the same caller sees its count.
    await db.insert(schema.workspaceMemberProjectTable).values({
      workspaceId: member.workspace.id,
      userId: member.user.id,
      projectId: secret.project.id,
    });
    const granted = (await (
      await counts(member.user, member.workspace.id)
    ).json()) as Counts;
    expect(granted.counts).toContainEqual({
      projectId: secret.project.id,
      count: 2,
    });
  });

  it("leaves out teams outside a member's selected teams", async () => {
    const { member, team, task } = await setup();
    const chosen = await team("Chosen");
    const other = await team("Other");
    await task(chosen.project.id, { columnId: chosen.triage?.id });
    await task(other.project.id, { columnId: other.triage?.id });
    await restrictToProjects(member.workspace.id, member.user.id, [
      chosen.project.id,
    ]);

    const body = (await (
      await counts(member.user, member.workspace.id)
    ).json()) as Counts;
    expect(body.counts).toEqual([{ projectId: chosen.project.id, count: 1 }]);
  });

  it("refuses outsiders and anonymous callers", async () => {
    const { member } = await setup();
    const outsider = await createWorkspaceMember();
    expect((await counts(outsider.user, member.workspace.id)).status).toBe(404);

    mockAnonymousSession();
    const { app } = createApp();
    const anonymous = await app.request(
      `/api/task/triage-counts?workspaceId=${member.workspace.id}`,
    );
    expect(anonymous.status).toBe(401);
  });
});
