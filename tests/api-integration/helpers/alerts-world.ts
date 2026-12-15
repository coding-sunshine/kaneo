import { and, eq } from "drizzle-orm";
import db, { schema } from "../../../apps/api/src/database";
import { taskSubscriberTable } from "../../../apps/api/src/database/schema";
import { createProjectFixture, createWorkspaceMember } from "./fixtures";
import { addWorkspaceMember } from "./project-access/add-workspace-member";

export async function alertsWorld() {
  const actor = await createWorkspaceMember({ userName: "Actor" });
  const workspaceId = actor.workspace.id;
  const fixture = await createProjectFixture({ workspaceId });
  let number = 0;
  const join = (name: string) =>
    addWorkspaceMember(workspaceId).then(async (user) => {
      await db
        .update(schema.userTable)
        .set({ name })
        .where(eq(schema.userTable.id, user.id));
      return { ...user, name };
    });
  async function task(
    input: {
      assigneeId?: string;
      creatorId?: string;
      followers?: string[];
    } = {},
  ) {
    number += 1;
    const [row] = await db
      .insert(schema.taskTable)
      .values({
        projectId: fixture.project.id,
        title: `Task ${number}`,
        status: fixture.columns.todo.slug,
        columnId: fixture.columns.todo.id,
        userId: input.assigneeId ?? null,
        creatorId: input.creatorId ?? null,
        number,
      })
      .returning();
    const followers = input.followers ?? [];
    if (followers.length)
      await db
        .insert(taskSubscriberTable)
        .values(followers.map((userId) => ({ taskId: row.id, userId })));
    return row;
  }
  return { actor, workspaceId, project: fixture.project, join, task };
}

export const rowsFor = (userId: string, type?: string) =>
  db
    .select()
    .from(schema.notificationTable)
    .where(
      and(
        eq(schema.notificationTable.userId, userId),
        type ? eq(schema.notificationTable.type, type) : undefined,
      ),
    );
