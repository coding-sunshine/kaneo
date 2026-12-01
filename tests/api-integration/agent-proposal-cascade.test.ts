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

type Team = Awaited<ReturnType<typeof createProjectFixture>>;

describe("API integration: agent proposals go with their task and team", () => {
  const { app } = createApp();
  let ownerId: string;
  let ws: string;
  let team: Team;

  beforeEach(async () => {
    await resetTestDatabase();
    const member = await createWorkspaceMember({ role: "owner" });
    ownerId = member.user.id;
    ws = member.workspace.id;
    team = await createProjectFixture({ workspaceId: ws, slug: "KAN" });
    mockAuthenticatedSession(member.user);
  });

  async function createTask(number: number) {
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: team.project.id,
        number,
        title: `Task ${number}`,
        status: "to-do",
        columnId: team.columns.todo.id,
        priority: "medium",
        userId: ownerId,
      })
      .returning();
    if (!task) throw new Error("task not created");
    return task;
  }

  async function propose(projectId: string, taskId: string | null) {
    const [row] = await db
      .insert(schema.agentProposalTable)
      .values({
        workspaceId: ws,
        userId: ownerId,
        toolCallId: crypto.randomUUID(),
        tool: "change_task",
        arguments: {},
        taskId,
        projectId,
        prompt: "",
        toolCalls: [],
        sources: [],
        diff: [],
        reason: "",
      })
      .returning();
    if (!row) throw new Error("proposal not created");
    return row;
  }

  const proposalIds = async () =>
    (
      await db
        .select({ id: schema.agentProposalTable.id })
        .from(schema.agentProposalTable)
    ).map((row) => row.id);

  it("deletes a task's proposals with the task", async () => {
    const doomed = await createTask(1);
    const kept = await createTask(2);
    await propose(team.project.id, doomed.id);
    const other = await propose(team.project.id, kept.id);

    const response = await app.request(`/api/task/${doomed.id}`, {
      method: "DELETE",
    });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await proposalIds()).toEqual([other.id]);
  });

  it("deletes a team's proposals, with and without a task, with the team", async () => {
    const task = await createTask(1);
    await propose(team.project.id, task.id);
    await propose(team.project.id, null);
    // A project update or decision keeps a work project's or topic's id in the
    // team column; deleting a team must not touch it.
    const elsewhere = await propose("work-project-or-topic-id", null);

    const response = await app.request(`/api/project/${team.project.id}`, {
      method: "DELETE",
    });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await proposalIds()).toEqual([elsewhere.id]);
    expect(
      await db
        .select()
        .from(schema.taskTable)
        .where(eq(schema.taskTable.id, task.id)),
    ).toEqual([]);
  });
});
