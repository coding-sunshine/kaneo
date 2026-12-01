import { beforeEach, describe, expect, it } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

type AssignedTasksResponse = {
  tasks: Array<{
    id: string;
    links: Array<{ resourceType: string; url: string; title: string | null }>;
  }>;
};

describe("API integration: assigned tasks' code links", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("returns a task's pull requests and branches, and no other link", async () => {
    const member = await createWorkspaceMember();
    const web = await createProjectFixture({
      workspaceId: member.workspace.id,
      slug: "web",
    });
    const base = {
      projectId: web.project.id,
      priority: "medium",
      position: 1,
      status: "to-do",
      columnId: web.columns.todo.id,
      userId: member.user.id,
    };
    const [linked, bare] = await db
      .insert(schema.taskTable)
      .values([
        {
          ...base,
          title: "Linked",
          number: 1,
          dueDate: new Date("2030-01-01"),
        },
        { ...base, title: "Bare", number: 2 },
      ])
      .returning();
    await db.insert(schema.externalLinkTable).values([
      {
        id: "link-1",
        taskId: linked.id,
        resourceType: "branch",
        externalId: "web-1-fix",
        url: "https://example.test/acme/web/tree/web-1-fix",
        title: "web-1-fix",
        metadata: JSON.stringify({ secret: "not returned" }),
      },
      {
        id: "link-2",
        taskId: linked.id,
        resourceType: "pull_request",
        externalId: "7",
        url: "https://example.test/acme/web/pull/7",
        title: "Fix the thing",
      },
      {
        id: "link-3",
        taskId: linked.id,
        resourceType: "issue",
        externalId: "3",
        url: "https://example.test/acme/web/issues/3",
        title: "The thing is broken",
      },
    ]);

    mockAuthenticatedSession(member.user);
    const { app } = createApp();
    const response = await app.request(
      `/api/task/assigned?workspaceId=${member.workspace.id}`,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as AssignedTasksResponse;

    expect(body.tasks.map((task) => task.id)).toEqual([linked.id, bare.id]);
    expect(body.tasks[0].links).toEqual([
      {
        resourceType: "branch",
        url: "https://example.test/acme/web/tree/web-1-fix",
        title: "web-1-fix",
      },
      {
        resourceType: "pull_request",
        url: "https://example.test/acme/web/pull/7",
        title: "Fix the thing",
      },
    ]);
    expect(body.tasks[1].links).toEqual([]);
  });
});
