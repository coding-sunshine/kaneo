import { eq } from "drizzle-orm";
import db, { schema } from "../../database";
import { canReceiveResourceNotification } from "../../notification/resource-access";
import { canAccessProject } from "../../project-access/can-access-project";

export type EventTarget = { workspaceId: string; projectId: string };

/** The task's workspace and project when `userId` can read it, else null. */
export async function readableTask(
  userId: string,
  taskId: string,
): Promise<EventTarget | null> {
  const [row] = await db
    .select({
      projectId: schema.projectTable.id,
      workspaceId: schema.projectTable.workspaceId,
    })
    .from(schema.taskTable)
    .innerJoin(
      schema.projectTable,
      eq(schema.taskTable.projectId, schema.projectTable.id),
    )
    .where(eq(schema.taskTable.id, taskId));
  if (!row) return null;
  return (await canReceiveResourceNotification(userId, taskId, "task"))
    ? row
    : null;
}

/** The project's workspace when `userId` can read it, else null. */
export async function readableProject(
  userId: string,
  projectId: string,
): Promise<EventTarget | null> {
  const [row] = await db
    .select({ workspaceId: schema.projectTable.workspaceId })
    .from(schema.projectTable)
    .where(eq(schema.projectTable.id, projectId));
  if (!row) return null;
  const readable =
    (await canReceiveResourceNotification(
      userId,
      row.workspaceId,
      "workspace",
    )) && (await canAccessProject(userId, projectId));
  return readable ? { workspaceId: row.workspaceId, projectId } : null;
}
