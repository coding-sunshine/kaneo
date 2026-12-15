import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import {
  activityTable,
  projectTable,
  taskTable,
  userTable,
} from "../../database/schema";
import { publishEvent } from "../../events";
import { loadActor } from "../../notification/actor";
import createNotification from "../../notification/controllers/create-notification";
import { deleteOrphanedAssets } from "../../storage/cleanup-assets";
import { mentionsDocument } from "../../task-document/find-links";
import {
  mayReference,
  syncTaskCommentReferences,
} from "../../reference/sync-references";
import { syncTaskCommentLinks } from "../../task-document/sync-links";
import { parseMentionIds } from "../../utils/parse-mentions";

async function updateComment(userId: string, id: string, content: string) {
  const [existing] = await db
    .select({
      id: activityTable.id,
      content: activityTable.content,
      taskId: activityTable.taskId,
    })
    .from(activityTable)
    .where(
      and(
        eq(activityTable.id, id),
        eq(activityTable.userId, userId),
        eq(activityTable.type, "comment"),
      ),
    )
    .limit(1);

  if (!existing) {
    throw new HTTPException(404, {
      message: "Comment not found or you are not the author",
    });
  }

  const [updated] = await db
    .update(activityTable)
    .set({ content })
    .where(
      and(
        eq(activityTable.id, id),
        eq(activityTable.userId, userId),
        eq(activityTable.type, "comment"),
      ),
    )
    .returning();

  if (!updated) {
    throw new HTTPException(404, {
      message: "Comment not found or you are not the author",
    });
  }

  if (mentionsDocument(existing.content) || mentionsDocument(content))
    await syncTaskCommentLinks(db, updated.taskId, userId);
  if (mayReference(existing.content) || mayReference(content))
    await syncTaskCommentReferences(db, updated.taskId);

  const [task] = await db
    .select({
      projectId: taskTable.projectId,
      title: taskTable.title,
      workspaceId: projectTable.workspaceId,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(taskTable.projectId, projectTable.id))
    .where(eq(taskTable.id, updated.taskId))
    .limit(1);

  if (task) {
    await publishEvent("comment.updated", {
      ...updated,
      projectId: task.projectId,
      userId,
    });
  }

  const previousMentions = new Set(parseMentionIds(existing.content));
  const addedMentions = parseMentionIds(content).filter(
    (mentionedId) =>
      mentionedId !== userId && !previousMentions.has(mentionedId),
  );
  if (task && addedMentions.length) {
    const recipients = await db
      .select({ id: userTable.id })
      .from(userTable)
      .where(inArray(userTable.id, addedMentions));
    const recipientIds = new Set(recipients.map((recipient) => recipient.id));
    const [user] = await db
      .select({ name: userTable.name })
      .from(userTable)
      .where(eq(userTable.id, userId))
      .limit(1);
    for (const mentionedId of addedMentions) {
      if (!recipientIds.has(mentionedId)) continue;
      await createNotification({
        userId: mentionedId,
        type: "task_mention",
        eventData: {
          taskTitle: task.title,
          mentionerName: user?.name ?? null,
          projectId: task.projectId,
          workspaceId: task.workspaceId,
          ...(await loadActor(userId)),
        },
        resourceId: updated.taskId,
        resourceType: "task",
      });
    }
  }

  deleteOrphanedAssets(existing.content, content, {
    taskId: existing.taskId,
  }).catch(() => {});

  return updated;
}

export default updateComment;
