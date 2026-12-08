import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

type Response = {
  tasks: Array<{ id: string; title: string; assignedAt: string }>;
  total: number;
};

async function listAssigned(workspaceId: string, query = "") {
  const { app } = createApp();
  const response = await app.request(
    `/api/task/assigned?workspaceId=${workspaceId}${query}`,
  );
  expect(response.status).toBe(200);
  return (await response.json()) as Response;
}

async function addTask(
  fixture: Awaited<ReturnType<typeof createProjectFixture>>,
  userId: string,
  title: string,
  number: number,
  createdAt?: Date,
) {
  const [task] = await db
    .insert(schema.taskTable)
    .values({
      projectId: fixture.project.id,
      title,
      status: "to-do",
      columnId: fixture.columns.todo.id,
      userId,
      number,
      ...(createdAt ? { createdAt } : {}),
    })
    .returning();
  return task;
}

describe("API integration: assigned tasks by team", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("limits the list and the total to one team", async () => {
    const member = await createWorkspaceMember();
    const web = await createProjectFixture({
      workspaceId: member.workspace.id,
      slug: "web",
    });
    const api = await createProjectFixture({
      workspaceId: member.workspace.id,
      slug: "api",
    });
    const inWeb = await addTask(web, member.user.id, "Web one", 1);
    await addTask(web, member.user.id, "Web two", 2);
    await addTask(api, member.user.id, "Api one", 1);
    mockAuthenticatedSession(member.user);

    const all = await listAssigned(member.workspace.id);
    expect(all.total).toBe(3);
    const scoped = await listAssigned(
      member.workspace.id,
      `&projectId=${web.project.id}`,
    );
    expect(scoped.total).toBe(2);
    expect(scoped.tasks.map((t) => t.title).sort()).toEqual([
      "Web one",
      "Web two",
    ]);
    expect(scoped.tasks.map((t) => t.id)).toContain(inWeb.id);
    const count = await listAssigned(
      member.workspace.id,
      `&projectId=${api.project.id}&countOnly=true`,
    );
    expect(count).toEqual({ tasks: [], total: 1 });
  });

  it("returns nothing for a team the caller cannot open", async () => {
    const member = await createWorkspaceMember();
    const secret = await createProjectFixture({
      workspaceId: member.workspace.id,
      slug: "secret",
    });
    await addTask(secret, member.user.id, "Hidden", 1);
    await db
      .update(schema.projectTable)
      .set({ isPrivate: true })
      .where(eq(schema.projectTable.id, secret.project.id));
    mockAuthenticatedSession(member.user);

    for (const countOnly of ["false", "true"]) {
      const body = await listAssigned(
        member.workspace.id,
        `&projectId=${secret.project.id}&countOnly=${countOnly}`,
      );
      expect(body).toEqual({ tasks: [], total: 0 });
    }
  });

  it("returns nothing for a team of another workspace", async () => {
    const member = await createWorkspaceMember();
    const stranger = await createWorkspaceMember();
    const foreign = await createProjectFixture({
      workspaceId: stranger.workspace.id,
    });
    await addTask(foreign, stranger.user.id, "Elsewhere", 1);
    mockAuthenticatedSession(member.user);

    const body = await listAssigned(
      member.workspace.id,
      `&projectId=${foreign.project.id}`,
    );
    expect(body).toEqual({ tasks: [], total: 0 });
  });

  it("dates the assignment by the last assignee change, else creation", async () => {
    const member = await createWorkspaceMember();
    const web = await createProjectFixture({
      workspaceId: member.workspace.id,
    });
    const createdAt = new Date("2030-01-01T10:00:00.000Z");
    const reassigned = await addTask(
      web,
      member.user.id,
      "Reassigned",
      1,
      createdAt,
    );
    const fresh = await addTask(
      web,
      member.user.id,
      "Born assigned",
      2,
      createdAt,
    );
    await db.insert(schema.activityTable).values([
      {
        taskId: reassigned.id,
        type: "assignee_changed",
        userId: member.user.id,
        createdAt: new Date("2030-01-02T08:00:00.000Z"),
      },
      {
        taskId: reassigned.id,
        type: "assignee_changed",
        userId: member.user.id,
        createdAt: new Date("2030-01-05T09:30:00.000Z"),
      },
      {
        taskId: reassigned.id,
        type: "comment",
        userId: member.user.id,
        createdAt: new Date("2030-01-09T00:00:00.000Z"),
      },
    ]);
    mockAuthenticatedSession(member.user);

    const body = await listAssigned(member.workspace.id);
    const at = (id: string) => body.tasks.find((t) => t.id === id)?.assignedAt;
    expect(at(reassigned.id)).toBe("2030-01-05T09:30:00.000Z");
    expect(at(fresh.id)).toBe("2030-01-01T10:00:00.000Z");
  });
});
