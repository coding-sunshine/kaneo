import { beforeEach, describe, expect, it } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

describe("API integration: comment mention labels", () => {
  beforeEach(resetTestDatabase);

  it("fills empty labels for real users and leaves unknown mention ids unchanged", async () => {
    const author = await createWorkspaceMember();
    const mentioned = await createWorkspaceMember({ userName: "Ada Lovelace" });
    await db.insert(schema.workspaceUserTable).values({
      workspaceId: author.workspace.id,
      userId: mentioned.user.id,
      joinedAt: new Date(),
    });
    const { project, columns } = await createProjectFixture({
      workspaceId: author.workspace.id,
    });
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        columnId: columns.todo.id,
        title: "Mention labels",
        status: "to-do",
        priority: "low",
        number: 1,
      })
      .returning();

    mockAuthenticatedSession(author.user);
    const { app } = createApp();
    const content = [
      `<kaneo-mention id="${mentioned.user.id}" label=""></kaneo-mention>`,
      '<kaneo-mention id="missing-user" label=""></kaneo-mention>',
    ].join(" ");
    const response = await app.request("/api/activity/comment", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ taskId: task.id, comment: content }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      content: [
        `<kaneo-mention id="${mentioned.user.id}" label="Ada Lovelace"></kaneo-mention>`,
        '<kaneo-mention id="missing-user" label=""></kaneo-mention>',
      ].join(" "),
    });
  });
});
