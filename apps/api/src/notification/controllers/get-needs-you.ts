import { and, desc, eq, isNull, lte, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import {
  notificationTable,
  projectTable,
  taskTable,
} from "../../database/schema";
import getTaskByTicketId from "../../task/controllers/get-task-by-ticket-id";
import { getTaskIdentifier } from "../../task/get-task-identifier";
import { getClientUrl } from "../../utils/client-url";
import type { PermissionMap } from "../../utils/role-permissions";
import { needsYouCondition } from "../needs-you";
import { stillRelevantCondition } from "../still-relevant";
import { notificationReadAccess } from "../resource-access";
import { notificationWorkspaceFilter } from "../workspace-filter";

const LIMIT = 20;

const text = (value: unknown) => (typeof value === "string" ? value : null);

async function loadTicket(
  ticketId: string,
  userId: string,
  workspaceId: string,
  apiKeyPermissions?: PermissionMap | null,
) {
  try {
    const task = await getTaskByTicketId(
      ticketId,
      userId,
      { workspaceId },
      apiKeyPermissions,
    );
    const [stamp] = await db
      .select({ updatedAt: taskTable.updatedAt })
      .from(taskTable)
      .where(eq(taskTable.id, task.id));
    return {
      id: task.id,
      key: (await getTaskIdentifier(task.id)) ?? ticketId,
      title: task.title,
      status: task.status,
      dueDate: task.dueDate?.toISOString() ?? null,
      description: task.description ?? null,
      updatedAt: (stamp?.updatedAt ?? new Date()).toISOString(),
    };
  } catch (error) {
    // An unreadable or unknown ticket is simply absent.
    if (error instanceof HTTPException) return null;
    throw error;
  }
}

/** Read-only: lists what needs the person and what is news. Marks nothing. */
async function getNeedsYou(
  userId: string,
  workspaceId: string,
  ticketId?: string,
  apiKeyPermissions?: PermissionMap | null,
) {
  const access = await notificationReadAccess(
    userId,
    notificationTable.resourceId,
    notificationTable.resourceType,
    apiKeyPermissions,
    workspaceId,
  );
  const open = and(
    eq(notificationTable.userId, userId),
    eq(notificationTable.isRead, false),
    or(
      isNull(notificationTable.snoozedUntil),
      lte(notificationTable.snoozedUntil, new Date()),
    ),
    notificationWorkspaceFilter(workspaceId),
    access,
  );
  const list = (where: ReturnType<typeof and>) =>
    db
      .select({
        notification: notificationTable,
        taskId: taskTable.id,
        taskTitle: taskTable.title,
        taskNumber: taskTable.number,
        dueDate: taskTable.dueDate,
        projectId: projectTable.id,
        slug: projectTable.slug,
      })
      .from(notificationTable)
      .leftJoin(
        taskTable,
        and(
          eq(notificationTable.resourceId, taskTable.id),
          eq(notificationTable.resourceType, "task"),
        ),
      )
      .leftJoin(projectTable, eq(taskTable.projectId, projectTable.id))
      .where(where)
      .orderBy(desc(notificationTable.createdAt))
      .limit(LIMIT);
  const [needsYou, news, ticket] = await Promise.all([
    list(and(open, needsYouCondition(), stillRelevantCondition())),
    list(
      and(
        open,
        sql`not coalesce(${needsYouCondition()}, false)`,
        sql`${notificationTable.type} not like 'chat\\_%'`,
      ),
    ),
    ticketId
      ? loadTicket(ticketId, userId, workspaceId, apiKeyPermissions)
      : null,
  ]);
  const item = (row: (typeof needsYou)[number]) => {
    const event = (row.notification.eventData ?? {}) as Record<string, unknown>;
    return {
      id: row.notification.id,
      type: row.notification.type,
      taskId: row.taskId,
      ticketKey: row.slug
        ? `${row.slug.toUpperCase()}-${row.taskNumber}`
        : null,
      title: row.taskTitle ?? text(event.taskTitle),
      url: row.taskId
        ? `${getClientUrl()}/dashboard/workspace/${workspaceId}/project/${row.projectId}/task/${row.taskId}`
        : null,
      actorName: text(event.actorName) ?? text(event.mentionerName),
      ask: (event.ask as unknown) ?? null,
      preview: text(event.commentPreview),
      dueDate: row.dueDate?.toISOString() ?? null,
      createdAt: row.notification.createdAt.toISOString(),
    };
  };
  return {
    needsYou: needsYou.map(item),
    news: news.map(item),
    ticket,
  };
}

export default getNeedsYou;
