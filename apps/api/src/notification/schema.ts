import { z } from "../openapi";

export const notificationWorkspaceQuery = z.object({
  workspaceId: z.string().min(1).optional().openapi({
    description:
      "Limit notifications to resources currently in this workspace, plus user-wide notifications with no resource. Omit to include all workspaces.",
  }),
});

export const notificationParam = z.object({ id: z.string() });

export const createNotificationBody = z.object({
  title: z.string().nullable().optional(),
  message: z.string().nullable().optional().openapi({
    description: "Stored as the notification's content.",
  }),
  type: z.string(),
  eventData: z.record(z.string(), z.unknown()).nullable().optional(),
  relatedEntityId: z.string().optional().openapi({
    description:
      "Stored as resourceId: the task or workspace being pointed at.",
  }),
  relatedEntityType: z.string().optional().openapi({
    description: "Stored as resourceType: `task` or `workspace`.",
  }),
});

export const snoozeNotificationBody = z.object({
  until: z.string().datetime().nullable().openapi({
    description: "ISO time to snooze until, or null to unsnooze.",
  }),
});

export const needsYouQuery = z.object({
  workspaceId: z.string().min(1),
  ticketId: z.string().min(1).optional().openapi({
    description:
      "A ticket key such as ORG-142; adds that ticket to the answer.",
  }),
});

export const respondBody = z.object({
  response: z.enum(["accept", "done", "question", "decline"]),
  note: z.string().max(2000).optional(),
  dueDate: z.iso.date().optional().openapi({
    description: "A new due date for the task. Needs task update permission.",
  }),
});
