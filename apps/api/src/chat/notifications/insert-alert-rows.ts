import db from "../../database";
import { notificationTable } from "../../database/schema";
import { publishEvent } from "../../events";

type Database = Pick<typeof db, "insert">;

export function alertRow(
  userId: string,
  type: string,
  messageId: string,
  eventData: Record<string, unknown>,
) {
  return {
    userId,
    type,
    eventData,
    resourceId: messageId,
    resourceType: "chat_message",
  };
}

export function insertAlertRows(
  rows: ReturnType<typeof alertRow>[],
  database: Database = db,
) {
  if (rows.length === 0) return Promise.resolve([]);
  return database
    .insert(notificationTable)
    .values(rows)
    .returning({ id: notificationTable.id, userId: notificationTable.userId });
}

/**
 * Tells each person's open clients to refetch their Inbox. Chat rows skip
 * deliverNotification: it resolves no context for a chat message and stops
 * after two queries per row. Email for unread chat runs from the scheduler.
 */
export async function announceRows(rows: { id: string; userId: string }[]) {
  for (const row of rows)
    await publishEvent("notification.created", {
      notificationId: row.id,
      userId: row.userId,
    });
}
