import { and, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import db from "../../database";
import { chatMessageTable, notificationTable } from "../../database/schema";
import { alertRow, insertAlertRows } from "./insert-alert-rows";

/**
 * A run of direct messages from one sender keeps one unread Inbox row per
 * recipient: the row shows the latest message, counts the run and moves up to
 * the latest time. Anyone without such a row, read or snoozed ones aside,
 * gets a new one. Matching by the shown message's sender keeps rows from
 * different people in a group apart. Where older rows hold one message each,
 * only the newest takes the run.
 */
export function writeDirectRows(
  message: { channelId: string; messageId: string; authorId: string },
  recipients: string[],
  eventData: Record<string, unknown>,
) {
  return db.transaction(async (tx) => {
    // Two messages of one conversation can be handled at once; without the
    // lock both would miss the other's row and insert.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`chat-inbox:${message.channelId}`}))`,
    );
    const latest = alias(chatMessageTable, "latest_message");
    const newest = tx
      .selectDistinctOn([notificationTable.userId], {
        id: notificationTable.id,
      })
      .from(notificationTable)
      .innerJoin(latest, eq(latest.id, notificationTable.resourceId))
      .where(
        and(
          eq(latest.channelId, message.channelId),
          eq(latest.userId, message.authorId),
          inArray(notificationTable.userId, recipients),
          eq(notificationTable.type, "chat_direct_message"),
          eq(notificationTable.resourceType, "chat_message"),
          sql`${notificationTable.isRead} is not true`,
          or(
            isNull(notificationTable.snoozedUntil),
            lte(notificationTable.snoozedUntil, sql`now()`),
          ),
        ),
      )
      .orderBy(notificationTable.userId, desc(latest.createdAt));
    const shown = alias(chatMessageTable, "shown_message");
    // Handlers can finish out of order: an older message only adds to the count.
    const newer = sql`${shown.createdAt} <= (select created_at from chat_message where id = ${message.messageId})`;
    const updated = await tx
      .update(notificationTable)
      .set({
        eventData: sql`(case when ${newer} then ${notificationTable.eventData} || ${JSON.stringify(eventData)}::jsonb else ${notificationTable.eventData} end) || jsonb_build_object('count', coalesce((${notificationTable.eventData}->>'count')::int, 1) + 1)`,
        resourceId: sql`case when ${newer} then ${message.messageId} else ${notificationTable.resourceId} end`,
        createdAt: sql`case when ${newer} then now() else ${notificationTable.createdAt} end`,
      })
      .from(shown)
      .where(
        and(
          eq(shown.id, notificationTable.resourceId),
          inArray(notificationTable.id, newest),
        ),
      )
      .returning({
        id: notificationTable.id,
        userId: notificationTable.userId,
      });
    const covered = new Set(updated.map((row) => row.userId));
    const inserted = await insertAlertRows(
      recipients
        .filter((id) => !covered.has(id))
        .map((id) =>
          alertRow(id, "chat_direct_message", message.messageId, {
            ...eventData,
            count: 1,
          }),
        ),
      tx,
    );
    return [...updated, ...inserted];
  });
}
