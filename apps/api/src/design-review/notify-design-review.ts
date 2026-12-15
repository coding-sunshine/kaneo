import { eq } from "drizzle-orm";
import db from "../database";
import { projectTable, taskTable } from "../database/schema";
import { loadActor } from "../notification/actor";
import createNotification from "../notification/controllers/create-notification";
import type { Ask } from "../notification/needs-you";

/** One alert about a design review, never to the person who caused it. */
export async function notifyDesignReview(
  type: "design_review_requested" | "design_review_approved",
  {
    taskId,
    recipientId,
    actorId,
    ask,
  }: { taskId: string; recipientId: string; actorId: string; ask?: Ask },
) {
  if (recipientId === actorId) return;
  const [task] = await db
    .select({
      title: taskTable.title,
      projectId: taskTable.projectId,
      workspaceId: projectTable.workspaceId,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!task) return;
  await createNotification({
    userId: recipientId,
    type,
    eventData: {
      taskTitle: task.title,
      projectId: task.projectId,
      workspaceId: task.workspaceId,
      ...(await loadActor(actorId)),
      ...(ask ? { ask } : {}),
    },
    resourceId: taskId,
    resourceType: "task",
  });
}
