import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

// Secrets are never returned: each is a *Configured boolean plus a masked preview.
export const workspaceRuleSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    workspaceName: z.string(),
    isActive: z.boolean().openapi({
      description: "Turn all notifications for this workspace on or off.",
    }),
    emailEnabled: z.boolean(),
    ntfyEnabled: z.boolean(),
    gotifyEnabled: z.boolean(),
    webhookEnabled: z.boolean(),
    projectMode: z.enum(["all", "selected"]).openapi({
      description:
        "`all` notifies for every project in the workspace; `selected` restricts it to selectedProjectIds.",
    }),
    selectedProjectIds: z.array(z.string()),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("NotificationPreferenceWorkspaceRule");

export const notificationPreferenceSchema = z
  .object({
    emailAddress: z.string().nullable(),
    emailEnabled: z.boolean(),
    ntfyEnabled: z.boolean(),
    ntfyConfigured: z.boolean(),
    ntfyServerUrl: z.string().nullable(),
    ntfyTopic: z.string().nullable(),
    ntfyTokenConfigured: z.boolean(),
    maskedNtfyToken: z.string().nullable(),
    gotifyEnabled: z.boolean(),
    gotifyConfigured: z.boolean(),
    gotifyServerUrl: z.string().nullable(),
    gotifyTokenConfigured: z.boolean(),
    maskedGotifyToken: z.string().nullable(),
    webhookEnabled: z.boolean(),
    webhookConfigured: z.boolean(),
    webhookUrl: z.string().nullable(),
    webhookSecretConfigured: z.boolean(),
    maskedWebhookSecret: z.string().nullable(),
    taskAssignmentEnabled: z.boolean(),
    taskCommentEnabled: z.boolean(),
    taskStatusChangeEnabled: z.boolean(),
    dueDateReminderEnabled: z.boolean(),
    dueDateReminderLeadTimeMinutes: z.number().openapi({
      description: "How long before a due date the reminder fires, in minutes.",
    }),
    topicUpdatesEnabled: z.boolean().openapi({
      description:
        "Hear about new proposals, new current documents and approved decisions on followed topics.",
    }),
    staleItemsEnabled: z.boolean().openapi({
      description:
        "A weekly inbox line on weekdays listing your issues that have sat in one started status for over a week.",
    }),
    chatEmailEnabled: z.boolean().openapi({
      description:
        "Only while email is on: one email listing direct messages and mentions you left unread while away, at most one an hour and held through quiet hours.",
    }),
    askEmailEnabled: z.boolean().openapi({
      description:
        "One grouped email about alerts that need you and that you have not seen. On for someone who never saved settings.",
    }),
    askEmailAvailable: z.boolean().openapi({
      description:
        "Whether this instance sends that email (SMTP and ASK_EMAILS are set).",
    }),
    scheduleEnabled: z.boolean(),
    scheduleTimezone: z.string(),
    scheduleDays: z.array(z.number().int()),
    scheduleStart: z.string(),
    scheduleEnd: z.string(),
    workspaces: z.array(workspaceRuleSchema).openapi({
      description:
        "Per-workspace overrides. A workspace with no rule follows the global settings.",
    }),
    createdAt: nullableResponseTimestamp,
    updatedAt: nullableResponseTimestamp,
  })
  .openapi("NotificationPreferences");
