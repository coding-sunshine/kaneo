import { and, eq, inArray, sql } from "drizzle-orm";
import db from "../../database";
import { notificationTable } from "../../database/schema";
import { findBroadcastMention } from "../mentions/find-broadcast-mention";
import { findChatAlertRecipients, findNamedIds } from "./alert-recipients";
import { alertRow, announceRows, insertAlertRows } from "./insert-alert-rows";
import { loadAlertMessage, type MessageRef } from "./load-alert-message";
import { findNotifiable } from "./notifiable";

/**
 * An edited message: rows that show it take the new preview, keeping their
 * time and read state. In a channel, people the edit newly names, or everyone
 * an added @channel or @here calls on, get a row if they have none for it.
 * A direct message never gains a row from an edit.
 */
export async function notifyChatEdit(
  ref: MessageRef & { previousBody?: string },
) {
  const message = await loadAlertMessage(ref);
  if (!message) return;

  const refreshed = await db
    .update(notificationTable)
    .set({
      eventData: sql`${notificationTable.eventData} || ${JSON.stringify({
        messagePreview: message.eventData.messagePreview,
      })}::jsonb`,
    })
    .where(
      and(
        eq(notificationTable.resourceType, "chat_message"),
        eq(notificationTable.resourceId, ref.messageId),
        inArray(notificationTable.type, [
          "chat_direct_message",
          "chat_mention",
        ]),
      ),
    )
    .returning({
      id: notificationTable.id,
      userId: notificationTable.userId,
    });

  const added = message.isDirect
    ? []
    : await insertNewMentions(
        ref,
        message,
        ref.previousBody ?? "",
        new Set(refreshed.map((r) => r.userId)),
      );
  await announceRows([...refreshed, ...added]);
}

async function insertNewMentions(
  ref: MessageRef,
  message: NonNullable<Awaited<ReturnType<typeof loadAlertMessage>>>,
  previousBody: string,
  haveRow: Set<string>,
) {
  const broadcastAdded =
    !findBroadcastMention(previousBody) && !!findBroadcastMention(message.body);
  const namedBefore = new Set(findNamedIds(previousBody));
  const newlyNamed = new Set(
    findNamedIds(message.body).filter((id) => !namedBefore.has(id)),
  );
  if (!broadcastAdded && newlyNamed.size === 0) return [];
  const recipients = await findNotifiable(
    ref.workspaceId,
    await findChatAlertRecipients({
      channelId: ref.channelId,
      authorId: message.authorId ?? undefined,
      body: message.body,
      isDirect: false,
    }),
  );
  return insertAlertRows(
    recipients
      .filter(
        (id) => !haveRow.has(id) && (broadcastAdded || newlyNamed.has(id)),
      )
      .map((id) =>
        alertRow(id, "chat_mention", ref.messageId, message.eventData),
      ),
  );
}
