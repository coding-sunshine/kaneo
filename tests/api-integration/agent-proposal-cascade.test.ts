import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import {
  topicTable,
  workProjectTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

type Team = Awaited<ReturnType<typeof createProjectFixture>>;

// Same text as the live check in the todo item: a proposal is an orphan when
// its task is gone, or when its project id names no team, work project or topic.
const ORPHAN_PROPOSALS = `select count(*) from agent_proposal ap where (ap.task_id is not null and not exists (select 1 from task t where t.id=ap.task_id)) or not exists (select 1 from project p where p.id=ap.project_id union all select 1 from work_project w where w.id=ap.project_id union all select 1 from topic tp where tp.id=ap.project_id)`;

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
    )
      .map((row) => row.id)
      .sort();

  async function createWorkProject(name: string) {
    const [row] = await db
      .insert(workProjectTable)
      .values({ workspaceId: ws, name })
      .returning();
    if (!row) throw new Error("work project not created");
    return row;
  }

  async function createTopic(
    name: string,
    parent: { projectId: string } | { workProjectId: string } | null,
  ) {
    const scope = !parent
      ? "workspace"
      : "projectId" in parent
        ? "team"
        : "project";
    const [row] = await db
      .insert(topicTable)
      .values({ workspaceId: ws, name, scope, ...parent })
      .returning();
    if (!row) throw new Error("topic not created");
    return row;
  }

  const orphanCount = async () => {
    const result = await db.execute(sql.raw(ORPHAN_PROPOSALS));
    return Number((result.rows[0] as { count: string | number }).count);
  };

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

  it("deletes a work project's proposals and its topics' with the work project", async () => {
    const doomed = await createWorkProject("Doomed");
    const kept = await createWorkProject("Kept");
    const doomedTopic = await createTopic("Pricing", {
      workProjectId: doomed.id,
    });
    const keptTopic = await createTopic("Hiring", { workProjectId: kept.id });
    // A digest or project update keeps the work project's id; a decision
    // keeps its topic's.
    await propose(doomed.id, null);
    await propose(doomedTopic.id, null);
    const survivors = [
      await propose(kept.id, null),
      await propose(keptTopic.id, null),
      await propose(team.project.id, null),
    ];

    const response = await app.request(`/api/work-project/${doomed.id}`, {
      method: "DELETE",
    });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await proposalIds()).toEqual(survivors.map((p) => p.id).sort());
  });

  it("deletes a team's topics' proposals with the team", async () => {
    const otherTeam = await createProjectFixture({
      workspaceId: ws,
      slug: "OTH",
    });
    const doomedTopic = await createTopic("Roadmap", {
      projectId: team.project.id,
    });
    const keptTopic = await createTopic("Oncall", {
      projectId: otherTeam.project.id,
    });
    const workspaceTopic = await createTopic("Values", null);
    await propose(doomedTopic.id, null);
    const survivors = [
      await propose(keptTopic.id, null),
      await propose(workspaceTopic.id, null),
      await propose(otherTeam.project.id, null),
    ];

    const response = await app.request(`/api/project/${team.project.id}`, {
      method: "DELETE",
    });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await proposalIds()).toEqual(survivors.map((p) => p.id).sort());
  });

  it("counts no legitimate proposal as an orphan, and counts a stray one", async () => {
    const work = await createWorkProject("Launch");
    const teamTopic = await createTopic("Roadmap", {
      projectId: team.project.id,
    });
    const workTopic = await createTopic("Pricing", { workProjectId: work.id });
    const workspaceTopic = await createTopic("Values", null);
    const task = await createTask(1);
    await propose(team.project.id, task.id);
    await propose(team.project.id, null);
    await propose(work.id, null);
    await propose(teamTopic.id, null);
    await propose(workTopic.id, null);
    await propose(workspaceTopic.id, null);
    expect(await orphanCount()).toBe(0);

    await propose("no-such-parent", null);
    expect(await orphanCount()).toBe(1);
  });
});
