import { getStatusLabel } from "@/lib/i18n/domain";
import type { Notification } from "@/types/notification";

export function getEventDataRecord(
  eventData: unknown,
): Record<string, unknown> | null {
  if (!eventData || typeof eventData !== "object" || Array.isArray(eventData)) {
    return null;
  }

  return eventData as Record<string, unknown>;
}

function getReminderLeadTime(
  eventData: Record<string, unknown>,
  t: (key: string, options?: Record<string, unknown>) => string,
) {
  const minutes = Number(eventData.leadTimeMinutes ?? 1440);
  if (minutes % 1440 === 0) {
    return t("notifications:reminderLeadTime.days", {
      count: minutes / 1440,
    });
  }
  if (minutes % 60 === 0) {
    return t("notifications:reminderLeadTime.hours", {
      count: minutes / 60,
    });
  }
  return t("notifications:reminderLeadTime.minutes", { count: minutes });
}

// The names a document notification carries, with a word for a missing one.
function documentValues(
  eventData: Record<string, unknown>,
  t: (key: string, options?: Record<string, unknown>) => string,
) {
  return {
    ...eventData,
    actorName: eventData.actorName || t("common:people.someone"),
    documentTitle:
      eventData.documentTitle || t("navigation:documents.untitled"),
    // Left out for someone who cannot open the topic's place.
    topicName: eventData.topicName || t("notifications:privateTopic"),
  };
}

// The names and the changed fields a "needs you" row carries.
function needsYouValues(
  eventData: Record<string, unknown>,
  t: (key: string, options?: Record<string, unknown>) => string,
) {
  const fields = Array.isArray(eventData.fields) ? eventData.fields : [];
  return {
    ...eventData,
    actorName: eventData.actorName || t("common:people.someone"),
    response:
      typeof eventData.response === "string"
        ? t(`notifications:responseLabels.${eventData.response}`, {
            defaultValue: eventData.response,
          })
        : "",
    detail: eventData.commentPreview || eventData.taskTitle || "",
    fields: fields
      .map((field) =>
        t(`notifications:fieldLabels.${String(field)}`, {
          defaultValue: String(field),
        }),
      )
      .join(", "),
  };
}

/** What the sender asked for, with the date it is needed by, when the row has one. */
export function getNotificationAsk(
  notification: Notification,
  t: (key: string, options?: Record<string, unknown>) => string,
) {
  const ask = getEventDataRecord(notification.eventData)?.ask;
  if (!ask || typeof ask !== "object") return null;
  const { text, neededBy } = ask as { text?: unknown; neededBy?: unknown };
  if (typeof text !== "string" || !text.trim()) return null;
  return typeof neededBy === "string" && neededBy
    ? `${text} (${t("notifications:needsYou.neededBy", { date: neededBy })})`
    : text;
}

export function getNotificationTitle(
  notification: Notification,
  t: (key: string, options?: Record<string, unknown>) => string,
) {
  const eventData = getEventDataRecord(notification.eventData);
  if (eventData) {
    switch (notification.type) {
      case "task_created":
        return t("notifications:events.task_created.title", {
          ...eventData,
          defaultValue: notification.title ?? notification.type,
        });
      case "workspace_created":
        return t("notifications:events.workspace_created.title", {
          ...eventData,
          defaultValue: notification.title ?? notification.type,
        });
      case "task_status_changed":
        return t("notifications:events.task_status_changed.title", {
          ...eventData,
          defaultValue: notification.title ?? notification.type,
        });
      case "task_assignee_changed":
        return t("notifications:events.task_assignee_changed.title", {
          ...eventData,
          defaultValue: notification.title ?? notification.type,
        });
      case "time_entry_created":
        return t("notifications:events.time_entry_created.title", {
          ...eventData,
          defaultValue: notification.title ?? notification.type,
        });
      case "task_mention":
        return t("notifications:events.task_mention.title", {
          ...eventData,
          defaultValue: notification.title ?? notification.type,
        });
      case "task_comment":
        return t("notifications:events.task_comment.title", {
          ...eventData,
          defaultValue: notification.title ?? notification.type,
        });
      case "due_date_reminder":
        return t("notifications:events.due_date_reminder.title", {
          ...eventData,
          defaultValue: notification.title ?? notification.type,
        });
      case "sla_warning":
      case "sla_breach":
      case "stale_items":
      case "weekly_digest":
        return t(`notifications:events.${notification.type}.title`, {
          ...eventData,
          defaultValue: notification.title ?? notification.type,
        });
      case "task_overdue":
        return t("notifications:events.task_overdue.title", {
          ...eventData,
          defaultValue: notification.title ?? notification.type,
        });
      case "team_issue_added":
      case "team_issue_closed":
      case "team_issue_triage":
        return t(`notifications:events.${notification.type}.title`, {
          ...eventData,
          newStatus: getStatusLabel(String(eventData.newStatus ?? "")),
          defaultValue: notification.title ?? notification.type,
        });
      case "document_mention":
      case "document_comment":
      case "document_proposed":
      case "document_current":
      case "document_decision":
      case "document_question":
      case "document_inbox_waiting":
        return t(`notifications:events.${notification.type}.title`, {
          ...documentValues(eventData, t),
          defaultValue: notification.title ?? notification.type,
        });
      case "task_updated":
      case "design_review_requested":
      case "design_review_approved":
      case "ask_answered":
        return t(`notifications:events.${notification.type}.title`, {
          ...needsYouValues(eventData, t),
          defaultValue: notification.title ?? notification.type,
        });
      case "chat_mention":
        return t("notifications:events.chat_mention.title", {
          actorName: eventData.actorName || t("common:people.someone"),
          channelName: eventData.channelName ?? "",
          defaultValue: notification.title ?? notification.type,
        });
      case "daily_brief":
        return t("notifications:events.daily_brief.title", {
          defaultValue: notification.title ?? notification.type,
        });
      case "chat_direct_message":
        return t("notifications:events.chat_direct_message.title", {
          actorName: eventData.actorName || t("common:people.someone"),
          defaultValue: notification.title ?? notification.type,
        });
      case "chat_reminder":
        return t("notifications:events.chat_reminder.title", {
          defaultValue: notification.title ?? notification.type,
        });
      case "document_replaced": {
        // One notification covers every open issue of the person that links
        // to the replaced document. It names the first and counts the rest.
        const count = Number(eventData.taskCount) || 1;
        return t("notifications:events.document_replaced.title", {
          ...documentValues(eventData, t),
          issueKey: `${eventData.projectSlug}-${eventData.taskNumber}`,
          count,
          more: count - 1,
          defaultValue: notification.title ?? notification.type,
        });
      }
      default:
        break;
    }
  }

  return notification.title ?? notification.type;
}

export function getNotificationContent(
  notification: Notification,
  t: (key: string, options?: Record<string, unknown>) => string,
) {
  const eventData = getEventDataRecord(notification.eventData);
  if (eventData) {
    switch (notification.type) {
      case "task_created":
        return t("notifications:events.task_created.content", {
          ...eventData,
          defaultValue: notification.content ?? "",
        });
      case "workspace_created":
        return t("notifications:events.workspace_created.content", {
          ...eventData,
          defaultValue: notification.content ?? "",
        });
      case "task_status_changed":
        return t("notifications:events.task_status_changed.content", {
          ...eventData,
          oldStatus: getStatusLabel(String(eventData.oldStatus ?? "")),
          newStatus: getStatusLabel(String(eventData.newStatus ?? "")),
          defaultValue: notification.content ?? "",
        });
      case "task_assignee_changed":
        return t("notifications:events.task_assignee_changed.content", {
          ...eventData,
          defaultValue: notification.content ?? "",
        });
      case "time_entry_created":
        return eventData.taskTitle
          ? t("notifications:events.time_entry_created.contentWithTask", {
              ...eventData,
              defaultValue: notification.content ?? "",
            })
          : t("notifications:events.time_entry_created.contentWithoutTask", {
              ...eventData,
              defaultValue: notification.content ?? "",
            });
      case "task_mention":
        return t("notifications:events.task_mention.content", {
          ...eventData,
          defaultValue: notification.content ?? "",
        });
      case "task_comment":
        return t("notifications:events.task_comment.content", {
          ...eventData,
          defaultValue: notification.content ?? "",
        });
      case "due_date_reminder":
        return t("notifications:events.due_date_reminder.content", {
          ...eventData,
          leadTime: getReminderLeadTime(eventData, t),
          defaultValue: notification.content ?? "",
        });
      case "sla_warning":
      case "sla_breach":
      case "stale_items":
      case "weekly_digest":
        return t(`notifications:events.${notification.type}.content`, {
          ...eventData,
          defaultValue: notification.content ?? "",
        });
      case "task_overdue":
        return t("notifications:events.task_overdue.content", {
          ...eventData,
          defaultValue: notification.content ?? "",
        });
      case "team_issue_added":
      case "team_issue_closed":
      case "team_issue_triage":
        return t(`notifications:events.${notification.type}.content`, {
          ...eventData,
          newStatus: getStatusLabel(String(eventData.newStatus ?? "")),
          defaultValue: notification.content ?? "",
        });
      case "daily_brief":
        return t("notifications:events.daily_brief.content", {
          dueToday: Number(eventData.dueToday ?? 0),
          mentions: Number(eventData.mentions ?? 0),
          moved: Number(eventData.moved ?? 0),
          defaultValue: notification.content ?? "",
        });
      // The message itself, as the sender wrote it, with markup dropped.
      case "chat_mention":
      case "chat_direct_message":
        return typeof eventData.messagePreview === "string"
          ? eventData.messagePreview
          : (notification.content ?? "");
      // The note the person wrote with /remind, or the message they asked
      // to be reminded about.
      case "chat_reminder":
        if (typeof eventData.note === "string" && eventData.note)
          return eventData.note;
        return typeof eventData.messagePreview === "string"
          ? eventData.messagePreview
          : (notification.content ?? "");
      case "task_updated":
      case "design_review_requested":
      case "design_review_approved":
      case "ask_answered":
        return t(`notifications:events.${notification.type}.content`, {
          ...needsYouValues(eventData, t),
          defaultValue: notification.content ?? "",
        });
      case "document_mention":
      case "document_comment":
      case "document_proposed":
      case "document_current":
      case "document_decision":
      case "document_replaced":
      case "document_question":
      case "document_inbox_waiting":
        return t(`notifications:events.${notification.type}.content`, {
          ...documentValues(eventData, t),
          defaultValue: notification.content ?? "",
        });
      default:
        break;
    }
  }

  return notification.content ?? "";
}
