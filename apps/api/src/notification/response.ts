import { askSchema } from "./needs-you";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

export const notificationSchema = z
  .object({
    id: z.string(),
    userId: z.string(),
    title: z.string().nullable(),
    content: z.string().nullable().openapi({
      description:
        "Free-text body. Null for generated notifications, whose text the client renders from type and eventData.",
    }),
    type: z.string().openapi({
      description:
        "One of: info, task_created, workspace_created, task_status_changed, task_assignee_changed, time_entry_created, due_date_reminder, task_overdue, task_mention, task_comment, chat_mention, chat_direct_message.",
    }),
    eventData: z.unknown().openapi({
      description:
        "Type-specific payload, e.g. { taskTitle, oldStatus, newStatus, projectId, workspaceId }.",
    }),
    isRead: z.boolean().nullable(),
    snoozedUntil: nullableResponseTimestamp.openapi({
      description:
        "Hidden from the inbox until this time. Null when not snoozed.",
    }),
    resourceId: z.string().nullable().openapi({
      description:
        "The id of the task, workspace, document or chat message the notification points at.",
    }),
    resourceType: z.string().nullable().openapi({
      description:
        "`task`, `workspace`, `document` or `chat_message`. A chat message notification carries its workspaceId, channelId and messageId in eventData.",
    }),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("Notification");

export const notificationListSchema = z.array(notificationSchema);

export const bulkResultSchema = z
  .object({ success: z.boolean() })
  .openapi("NotificationBulkResult");

const needsYouItemSchema = z.object({
  id: z.string(),
  type: z.string(),
  taskId: z.string().nullable(),
  ticketKey: z.string().nullable(),
  title: z.string().nullable(),
  url: z.string().nullable(),
  actorName: z.string().nullable(),
  ask: askSchema.nullable(),
  preview: z.string().nullable(),
  dueDate: z.string().nullable(),
  createdAt: z.string(),
});

export const needsYouResponseSchema = z
  .object({
    needsYou: z.array(needsYouItemSchema),
    news: z.array(needsYouItemSchema),
    ticket: z
      .object({
        id: z.string(),
        key: z.string(),
        title: z.string(),
        status: z.string(),
        dueDate: z.string().nullable(),
        description: z.string().nullable(),
        updatedAt: z.string(),
      })
      .nullable(),
  })
  .openapi("NeedsYou");
