import { and, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import createComment from "../../activity/controllers/create-comment";
import db from "../../database";
import {
  notificationTable,
  projectTable,
  taskTable,
} from "../../database/schema";
import { requireWorkspaceEntitlement } from "../../billing/controllers/require-entitlement";
import { commentPreview } from "../../utils/comment-preview";
import type { PermissionMap } from "../../utils/role-permissions";
import { validateAndParseDate } from "../../utils/validate-dates";
import { workspacePermissionGrants } from "../../utils/workspace-permission-grants";
import updateTaskDueDate from "../../task/controllers/update-task-due-date";
import { loadActor } from "../actor";
import { notificationReadAccess } from "../resource-access";
import createNotification from "./create-notification";

export type AskResponse = "accept" | "done" | "question" | "decline";

const LABEL: Record<AskResponse, string> = {
  accept: "Accepted",
  done: "Done",
  question: "Question",
  decline: "Declined",
};

const data = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

async function findOwnTaskRow(
  id: string,
  userId: string,
  apiKeyPermissions?: PermissionMap | null,
) {
  const access = await notificationReadAccess(
    userId,
    notificationTable.resourceId,
    notificationTable.resourceType,
    apiKeyPermissions,
  );
  const [row] = await db
    .select()
    .from(notificationTable)
    .where(
      and(
        eq(notificationTable.id, id),
        eq(notificationTable.userId, userId),
        eq(notificationTable.resourceType, "task"),
        access,
      ),
    )
    .limit(1);
  if (!row?.resourceId)
    throw new HTTPException(404, { message: "Notification not found" });
  return { ...row, resourceId: row.resourceId };
}

async function assertMayComment(
  userId: string,
  taskId: string,
  apiKeyPermissions?: PermissionMap | null,
) {
  const [project] = await db
    .select({ workspaceId: projectTable.workspaceId })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!project)
    throw new HTTPException(404, { message: "Notification not found" });
  const grants = await workspacePermissionGrants(userId, {
    apiKeyPermissions,
    workspaceIds: [project.workspaceId],
  });
  // Posting a comment and changing the due date both need task:update.
  if (!grants.allows(project.workspaceId, { task: ["update"] }))
    throw new HTTPException(403, { message: "Insufficient permissions" });
  return project.workspaceId;
}

/**
 * Answer an alert's ask: post the answer as a comment, close the alert and
 * tell the person who asked. Answering twice returns the first result.
 */
async function respondToNotification({
  id,
  userId,
  response,
  note,
  dueDate,
  apiKeyPermissions,
}: {
  id: string;
  userId: string;
  response: AskResponse;
  note?: string;
  dueDate?: string;
  apiKeyPermissions?: PermissionMap | null;
}) {
  const row = await findOwnTaskRow(id, userId, apiKeyPermissions);
  const parsedDueDate = dueDate
    ? validateAndParseDate(dueDate, "dueDate")
    : undefined;
  if (data(row.eventData).answered) return row;
  const workspaceId = await assertMayComment(
    userId,
    row.resourceId,
    apiKeyPermissions,
  );
  // As PUT /task/due-date/{id}: changing the task needs an active plan.
  if (parsedDueDate) await requireWorkspaceEntitlement(workspaceId);

  // One caller wins the claim; a concurrent or later call gets the stored row.
  const [claimed] = await db
    .update(notificationTable)
    .set({
      isRead: true,
      seenAt: sql`coalesce(${notificationTable.seenAt}, now())`,
      eventData: sql`coalesce(${notificationTable.eventData}, '{}'::jsonb) || ${JSON.stringify({ answered: { response } })}::jsonb`,
    })
    .where(
      and(
        eq(notificationTable.id, id),
        eq(notificationTable.userId, userId),
        sql`${notificationTable.eventData}->'answered' is null`,
      ),
    )
    .returning();
  if (!claimed) return findOwnTaskRow(id, userId, apiKeyPermissions);

  const original = data(row.eventData);
  const text = note?.trim();
  const askerId =
    typeof original.actorId === "string" ? original.actorId : null;
  let commentId: string | undefined;
  try {
    if (parsedDueDate)
      await updateTaskDueDate({
        id: row.resourceId,
        dueDate: parsedDueDate,
        currentUserId: userId,
      });
    await createComment(
      row.resourceId,
      userId,
      `${LABEL[response]}${text ? `: ${text}` : "."}`,
      undefined,
      undefined,
      {
        skipNotifyUserIds: askerId ? [askerId] : [],
        onInserted: (comment) => {
          commentId = comment.id;
        },
      },
    );
  } catch (error) {
    // A retry must not post the comment twice, so only undo the claim when
    // there is no comment.
    if (!commentId) {
      await db
        .update(notificationTable)
        .set({
          isRead: row.isRead,
          eventData: sql`${notificationTable.eventData} - 'answered'`,
        })
        .where(eq(notificationTable.id, id));
      throw error;
    }
    console.error("Failed to finish an answer's comment", {
      notificationId: id,
      commentId,
      error,
    });
  }
  const [answered] = await db
    .update(notificationTable)
    .set({
      eventData: sql`${notificationTable.eventData} || ${JSON.stringify({ answered: { response, commentId } })}::jsonb`,
    })
    .where(eq(notificationTable.id, id))
    .returning();
  if (askerId && askerId !== userId)
    await createNotification({
      userId: askerId,
      type: "ask_answered",
      eventData: {
        taskTitle: original.taskTitle ?? null,
        projectId: original.projectId ?? null,
        workspaceId: original.workspaceId ?? null,
        response,
        // "Accepted" and "Done" are news; these two wait on the asker.
        ...(response === "question" || response === "decline"
          ? { needsYou: true }
          : {}),
        commentPreview: text ? commentPreview(text) : null,
        ...(await loadActor(userId)),
      },
      resourceId: row.resourceId,
      resourceType: "task",
    });
  return answered ?? claimed;
}

export default respondToNotification;
