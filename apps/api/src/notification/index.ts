import { eq } from "drizzle-orm";
import db from "../database";
import { projectTable, taskTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import clearNotifications from "./controllers/clear-notifications";
import type { Ask } from "./needs-you";
import createNotification from "./controllers/create-notification";
import deleteNotification from "./controllers/delete-notification";
import getNeedsYou from "./controllers/get-needs-you";
import getNotifications from "./controllers/get-notifications";
import markAllNotificationsAsRead from "./controllers/mark-all-notifications-as-read";
import respondToNotification from "./controllers/respond-to-notification";
import snoozeNotification from "./controllers/snooze-notification";
import setNotificationRead from "./controllers/set-notification-read";
import {
  bulkResultSchema,
  needsYouResponseSchema,
  notificationListSchema,
  notificationSchema,
} from "./response";
import {
  createNotificationBody,
  notificationParam,
  needsYouQuery,
  notificationWorkspaceQuery,
  respondBody,
  snoozeNotificationBody,
} from "./schema";
import { loadActor } from "./actor";
import { taskFollowerIds } from "./task-followers";
import "./task-updated";
import { teamAlertRecipients, teamStatusEvents } from "./team-subscriptions";

const listNotificationsRoute = createRoute({
  method: "get",
  operationId: "listNotifications",
  path: "/",
  tags: ["Notifications"],
  summary: "List notifications",
  request: { query: notificationWorkspaceQuery },
  description:
    "Get up to 50 notifications for the current user, read and unread. Resource notifications require current read permission and API key scope. Optionally limit them to one workspace before applying the limit.",
  responses: {
    200: jsonResponse("List of notifications", notificationListSchema),
  },
});

const createNotificationRoute = createRoute({
  method: "post",
  operationId: "createNotification",
  path: "/",
  tags: ["Notifications"],
  summary: "Create notification",
  description:
    "Create a notification for the current user. Most notifications are raised by the server from task and workspace events; this exists for integrations. Returns null when the user has turned off this notification category in their preferences.",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: createNotificationBody } },
    },
  },
  responses: {
    200: jsonResponse(
      "The created notification, or null when the user has muted this notification type",
      notificationSchema.nullable(),
    ),
    400: errorResponse("Invalid request"),
  },
});

const needsYouRoute = createRoute({
  method: "get",
  operationId: "getNeedsYou",
  path: "/needs-you",
  tags: ["Notifications"],
  summary: "What needs you",
  request: { query: needsYouQuery },
  description:
    "Unread, unsnoozed alerts for the current user in one workspace: those that need the person (up to 20, newest first) and other news (up to 20, chat excluded). Pass a ticket key to include that ticket, or null when it is not readable. Read-only: nothing is marked read.",
  responses: { 200: jsonResponse("Alerts and ticket", needsYouResponseSchema) },
});

const respondRoute = createRoute({
  method: "post",
  operationId: "respondToNotification",
  path: "/{id}/respond",
  tags: ["Notifications"],
  summary: "Answer an alert",
  description:
    "Answer the ask on one of the current user's task alerts. Posts the answer as a comment, marks the alert read and tells the person who asked. Needs task update permission; a due date also changes the task. The task status is not changed. Answering again returns the first result.",
  request: {
    params: notificationParam,
    body: {
      required: true,
      content: { "application/json": { schema: respondBody } },
    },
  },
  responses: {
    200: jsonResponse("The answered notification", notificationSchema),
    403: errorResponse("Missing task update permission"),
    404: errorResponse("Notification not found"),
  },
});

const markAsReadRoute = createRoute({
  method: "patch",
  operationId: "markNotificationAsRead",
  path: "/{id}/read",
  tags: ["Notifications"],
  summary: "Mark notification read",
  description:
    "Mark one notification as read. Only the current user's notifications with current resource read permission and API key scope are accessible.",
  request: { params: notificationParam },
  responses: {
    200: jsonResponse("The updated notification", notificationSchema),
    404: errorResponse("Notification not found"),
  },
});

const markAsUnreadRoute = createRoute({
  method: "patch",
  operationId: "markNotificationAsUnread",
  path: "/{id}/unread",
  tags: ["Notifications"],
  summary: "Mark notification unread",
  description:
    "Mark one notification as unread again. Only the current user's notifications with current resource read permission and API key scope are accessible.",
  request: { params: notificationParam },
  responses: {
    200: jsonResponse("The updated notification", notificationSchema),
    404: errorResponse("Notification not found"),
  },
});

const snoozeRoute = createRoute({
  method: "patch",
  operationId: "snoozeNotification",
  path: "/{id}/snooze",
  tags: ["Notifications"],
  summary: "Snooze notification",
  description:
    "Hide one notification from the inbox until the given time, or pass null to unsnooze it.",
  request: {
    params: notificationParam,
    body: {
      required: true,
      content: { "application/json": { schema: snoozeNotificationBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated notification", notificationSchema),
    404: errorResponse("Notification not found"),
  },
});

const markAllAsReadRoute = createRoute({
  method: "patch",
  operationId: "markAllNotificationsAsRead",
  path: "/read-all",
  tags: ["Notifications"],
  summary: "Mark all read",
  request: { query: notificationWorkspaceQuery },
  description:
    "Mark accessible notifications for the current user as read, optionally limited to one workspace. Resource notifications require current read permission and API key scope.",
  responses: {
    200: jsonResponse("All notifications marked as read", bulkResultSchema),
  },
});

const clearAllRoute = createRoute({
  method: "delete",
  operationId: "clearAllNotifications",
  path: "/clear-all",
  tags: ["Notifications"],
  summary: "Clear all",
  request: { query: notificationWorkspaceQuery },
  description:
    "Permanently delete accessible notifications for the current user, optionally limited to one workspace. Resource notifications require current read permission and API key scope. This cannot be undone.",
  responses: {
    200: jsonResponse("All notifications cleared", bulkResultSchema),
  },
});

const clearReadRoute = createRoute({
  method: "delete",
  operationId: "clearReadNotifications",
  path: "/clear-read",
  tags: ["Notifications"],
  summary: "Clear read notifications",
  request: { query: notificationWorkspaceQuery },
  description:
    "Permanently delete the current user's accessible read notifications, optionally limited to one workspace. Resource notifications require current read permission and API key scope. Unread notifications are kept. This cannot be undone.",
  responses: {
    200: jsonResponse("Read notifications cleared", bulkResultSchema),
  },
});

const deleteNotificationRoute = createRoute({
  method: "delete",
  operationId: "deleteNotification",
  path: "/{id}",
  tags: ["Notifications"],
  summary: "Delete notification",
  description:
    "Permanently delete one notification. Only the current user's notifications with current resource read permission and API key scope are accessible. Other notifications are not found.",
  request: { params: notificationParam },
  responses: {
    200: jsonResponse("Notification deleted", bulkResultSchema),
    404: errorResponse("Notification not found"),
  },
});

const notification = apiRouter()
  .openapi(listNotificationsRoute, async (c) =>
    c.json(
      await getNotifications(
        c.get("userId"),
        c.req.valid("query").workspaceId,
        c.get("apiKey")?.permissions,
      ),
      200,
    ),
  )
  .openapi(needsYouRoute, async (c) => {
    const { workspaceId, ticketId } = c.req.valid("query");
    return c.json(
      await getNeedsYou(
        c.get("userId"),
        workspaceId,
        ticketId,
        c.get("apiKey")?.permissions,
      ),
      200,
    );
  })
  .openapi(createNotificationRoute, async (c) => {
    const {
      title,
      message,
      type,
      eventData,
      relatedEntityId,
      relatedEntityType,
    } = c.req.valid("json");
    return c.json(
      await createNotification({
        userId: c.get("userId"),
        title,
        content: message,
        type,
        eventData,
        resourceId: relatedEntityId,
        resourceType: relatedEntityType,
      }),
      200,
    );
  })
  .openapi(markAsReadRoute, async (c) =>
    c.json(
      await setNotificationRead(
        c.req.valid("param").id,
        c.get("userId"),
        true,
        c.get("apiKey")?.permissions,
      ),
      200,
    ),
  )
  .openapi(markAsUnreadRoute, async (c) =>
    c.json(
      await setNotificationRead(
        c.req.valid("param").id,
        c.get("userId"),
        false,
        c.get("apiKey")?.permissions,
      ),
      200,
    ),
  )
  .openapi(respondRoute, async (c) =>
    c.json(
      await respondToNotification({
        id: c.req.valid("param").id,
        userId: c.get("userId"),
        ...c.req.valid("json"),
        apiKeyPermissions: c.get("apiKey")?.permissions,
      }),
      200,
    ),
  )
  .openapi(snoozeRoute, async (c) => {
    const { until } = c.req.valid("json");
    return c.json(
      await snoozeNotification(
        c.req.valid("param").id,
        c.get("userId"),
        until ? new Date(until) : null,
        c.get("apiKey")?.permissions,
      ),
      200,
    );
  })
  .openapi(markAllAsReadRoute, async (c) =>
    c.json(
      await markAllNotificationsAsRead(
        c.get("userId"),
        c.req.valid("query").workspaceId,
        c.get("apiKey")?.permissions,
      ),
      200,
    ),
  )
  .openapi(clearAllRoute, async (c) =>
    c.json(
      await clearNotifications(
        c.get("userId"),
        c.req.valid("query").workspaceId,
        false,
        c.get("apiKey")?.permissions,
      ),
      200,
    ),
  )
  .openapi(clearReadRoute, async (c) =>
    c.json(
      await clearNotifications(
        c.get("userId"),
        c.req.valid("query").workspaceId,
        true,
        c.get("apiKey")?.permissions,
      ),
      200,
    ),
  )
  .openapi(deleteNotificationRoute, async (c) =>
    c.json(
      await deleteNotification(
        c.req.valid("param").id,
        c.get("userId"),
        c.get("apiKey")?.permissions,
      ),
      200,
    ),
  );

subscribeToEvent<{
  taskId: string;
  userId: string;
  currentUserId?: string;
  title: string;
  projectId: string;
  ask?: Ask;
}>("task.created", async (data) => {
  if (data.userId && data.userId !== data.currentUserId) {
    const [project] = await db
      .select({ workspaceId: projectTable.workspaceId })
      .from(projectTable)
      .where(eq(projectTable.id, data.projectId))
      .limit(1);

    await createNotification({
      userId: data.userId,
      type: "task_created",
      eventData: {
        taskTitle: data.title,
        projectId: data.projectId,
        workspaceId: project?.workspaceId ?? null,
        ...(await loadActor(data.currentUserId)),
        ...(data.ask ? { ask: data.ask } : {}),
      },
      resourceId: data.taskId,
      resourceType: "task",
    });
  }
});

subscribeToEvent<{
  workspaceId: string;
  workspaceName: string;
  ownerEmail: string;
  ownerId?: string;
}>("workspace.created", async (data) => {
  if (data.ownerId) {
    await createNotification({
      userId: data.ownerId,
      type: "workspace_created",
      eventData: {
        workspaceName: data.workspaceName,
      },
      resourceId: data.workspaceId,
      resourceType: "workspace",
    });
  }
});

subscribeToEvent<{
  taskId: string;
  userId: string;
  oldStatus: string;
  newStatus: string;
  title: string;
  assigneeId?: string;
}>("task.status_changed", async (data) => {
  const [task] = await db
    .select({ projectId: taskTable.projectId })
    .from(taskTable)
    .where(eq(taskTable.id, data.taskId))
    .limit(1);
  // A follower the team alert already reaches does not get a second row.
  const teamIds = new Set(
    task
      ? (
          await teamAlertRecipients(
            task.projectId,
            await teamStatusEvents(
              task.projectId,
              data.oldStatus,
              data.newStatus,
            ),
            [data.userId, data.assigneeId],
          )
        ).map((recipient) => recipient.userId)
      : [],
  );
  const followers = (await taskFollowerIds(data.taskId)).filter(
    (id) => !teamIds.has(id),
  );
  const recipients = new Set(
    [data.assigneeId, ...followers].filter(
      (id): id is string => !!id && id !== data.userId,
    ),
  );
  if (recipients.size) {
    const actor = await loadActor(data.userId);
    const [project] = task
      ? await db
          .select({ workspaceId: projectTable.workspaceId })
          .from(projectTable)
          .where(eq(projectTable.id, task.projectId))
          .limit(1)
      : [];

    for (const recipientId of recipients)
      await createNotification({
        userId: recipientId,
        type: "task_status_changed",
        eventData: {
          taskTitle: data.title,
          oldStatus: data.oldStatus,
          newStatus: data.newStatus,
          projectId: task?.projectId ?? null,
          workspaceId: project?.workspaceId ?? null,
          ...actor,
          // Followers get no immediate email; the assignee does.
          ...(recipientId === data.assigneeId ? {} : { following: true }),
        },
        resourceId: data.taskId,
        resourceType: "task",
      });
  }
});

subscribeToEvent<{
  taskId: string;
  userId?: string;
  oldAssignee: string | null;
  newAssignee: string;
  newAssigneeId: string;
  title: string;
  ask?: Ask;
}>("task.assignee_changed", async (data) => {
  if (data.newAssigneeId && data.newAssigneeId !== data.userId) {
    const [task] = await db
      .select({ projectId: taskTable.projectId })
      .from(taskTable)
      .where(eq(taskTable.id, data.taskId))
      .limit(1);

    const [project] = task
      ? await db
          .select({ workspaceId: projectTable.workspaceId })
          .from(projectTable)
          .where(eq(projectTable.id, task.projectId))
          .limit(1)
      : [];

    await createNotification({
      userId: data.newAssigneeId,
      type: "task_assignee_changed",
      eventData: {
        taskTitle: data.title,
        projectId: task?.projectId ?? null,
        workspaceId: project?.workspaceId ?? null,
        ...(await loadActor(data.userId)),
        ...(data.ask ? { ask: data.ask } : {}),
      },
      resourceId: data.taskId,
      resourceType: "task",
    });
  }
});

subscribeToEvent<{
  timeEntryId: string;
  taskId: string;
  userId: string;
  taskOwnerId?: string;
  taskTitle?: string;
}>("time-entry.created", async (data) => {
  if (data.taskOwnerId && data.taskOwnerId !== data.userId) {
    const [task] = await db
      .select({ projectId: taskTable.projectId })
      .from(taskTable)
      .where(eq(taskTable.id, data.taskId))
      .limit(1);

    const [project] = task
      ? await db
          .select({ workspaceId: projectTable.workspaceId })
          .from(projectTable)
          .where(eq(projectTable.id, task.projectId))
          .limit(1)
      : [];

    await createNotification({
      userId: data.taskOwnerId,
      type: "time_entry_created",
      eventData: {
        taskTitle: data.taskTitle ?? null,
        projectId: task?.projectId ?? null,
        workspaceId: project?.workspaceId ?? null,
      },
      resourceId: data.taskId,
      resourceType: "task",
    });
  }
});

export default notification;
