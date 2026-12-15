import type db from "../database";
import { canReceiveResourceNotification } from "./resource-access";

export type NotificationInput = {
  userId: string;
  title?: string | null;
  content?: string | null;
  type?: string;
  eventData?: Record<string, unknown> | null;
  resourceId?: string;
  resourceType?: string;
};
export type Database = Pick<typeof db, "query" | "insert" | "select">;

// Whether the person may see the resource and has not turned this kind off.
// ask_answered has no preference: the asker is waiting on it.
export async function mayReceive(
  { userId, type, resourceId, resourceType }: NotificationInput,
  database: Database,
) {
  if (
    !(await canReceiveResourceNotification(
      userId,
      resourceId,
      resourceType,
      database,
    ))
  ) {
    return false;
  }

  const preferenceKey =
    type === "task_assignee_changed" ||
    type === "task_created" ||
    type === "design_review_requested" ||
    type === "design_review_approved"
      ? "taskAssignmentEnabled"
      : type === "task_comment" ||
          type === "task_mention" ||
          type === "document_comment" ||
          type === "document_mention"
        ? "taskCommentEnabled"
        : type === "task_status_changed" || type === "task_updated"
          ? "taskStatusChangeEnabled"
          : type === "due_date_reminder" || type === "task_overdue"
            ? "dueDateReminderEnabled"
            : type === "document_proposed" ||
                type === "document_current" ||
                type === "document_decision"
              ? "topicUpdatesEnabled"
              : type === "stale_items"
                ? "staleItemsEnabled"
                : null;

  if (preferenceKey) {
    const preference =
      await database.query.userNotificationPreferenceTable.findFirst({
        where: (table, { eq }) => eq(table.userId, userId),
      });

    if (preference?.[preferenceKey] === false) {
      return false;
    }
  }
  return true;
}
