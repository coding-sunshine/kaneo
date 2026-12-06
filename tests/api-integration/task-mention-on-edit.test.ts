import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

describe("API integration: mentions added by edits", () => {
  beforeEach(resetTestDatabase);

  it("notifies only newly mentioned users on comment and description edits", async () => {
    const author = await createWorkspaceMember();
    const commentMention = await createWorkspaceMember();
    const descriptionMention = await createWorkspaceMember();
    await db.insert(schema.workspaceUserTable).values([
      {
        workspaceId: author.workspace.id,
        userId: commentMention.user.id,
        joinedAt: new Date(),
      },
      {
        workspaceId: author.workspace.id,
        userId: descriptionMention.user.id,
        joinedAt: new Date(),
      },
    ]);
    const { project, columns } = await createProjectFixture({
      workspaceId: author.workspace.id,
    });
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        columnId: columns.todo.id,
        title: "Mention edits",
        status: "to-do",
        priority: "low",
        number: 1,
      })
      .returning();

    mockAuthenticatedSession(author.user);
    const { app } = createApp();
    const send = (path: string, method: string, body: unknown) =>
      app.request(path, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const created = await send("/api/activity/comment", "POST", {
      taskId: task.id,
      comment: "Initial comment",
    });
    expect(created.status).toBe(200);
    const { id: activityId } = await created.json();

    const editedComment = `<kaneo-mention id="${commentMention.user.id}" label=""></kaneo-mention> <kaneo-mention id="${author.user.id}" label=""></kaneo-mention>`;
    const updateComment = () =>
      send("/api/activity/comment", "PUT", {
        activityId,
        comment: editedComment,
      });
    expect((await updateComment()).status).toBe(200);

    const mentionNotifications = (userId?: string) =>
      db
        .select()
        .from(schema.notificationTable)
        .where(
          and(
            eq(schema.notificationTable.type, "task_mention"),
            ...(userId ? [eq(schema.notificationTable.userId, userId)] : []),
          ),
        );
    expect((await mentionNotifications()).map((row) => row.userId)).toEqual([
      commentMention.user.id,
    ]);

    expect((await updateComment()).status).toBe(200);
    expect((await mentionNotifications()).map((row) => row.userId)).toEqual([
      commentMention.user.id,
    ]);

    const description = `<kaneo-mention id="${descriptionMention.user.id}" label=""></kaneo-mention> <kaneo-mention id="${author.user.id}" label=""></kaneo-mention>`;
    const updateDescription = await send(
      `/api/task/description/${task.id}`,
      "PUT",
      { description },
    );
    expect(updateDescription.status).toBe(200);
    expect(
      (await mentionNotifications()).map((row) => row.userId).sort(),
    ).toEqual([commentMention.user.id, descriptionMention.user.id].sort());
  });
});
