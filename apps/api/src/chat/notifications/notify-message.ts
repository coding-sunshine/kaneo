import { findChatAlertRecipients } from "./alert-recipients";
import { alertRow, announceRows, insertAlertRows } from "./insert-alert-rows";
import { loadAlertMessage, type MessageRef } from "./load-alert-message";
import { findNotifiable } from "./notifiable";
import { writeDirectRows } from "./write-direct-rows";

/**
 * A new message reaches the Inbox of everyone else in a direct message and of
 * each person it mentions in a channel, never for a plain channel message.
 * Only people who can read the channel and have not muted it get a row. A
 * mention gets one row per message; direct messages from one sender share an
 * unread row. The query count does not grow with the number of recipients.
 */
export async function notifyChatMessage(ref: MessageRef) {
  const message = await loadAlertMessage(ref);
  if (!message) return;

  const recipients = await findNotifiable(
    ref.workspaceId,
    await findChatAlertRecipients({
      channelId: ref.channelId,
      authorId: ref.userId,
      body: message.body,
      isDirect: message.isDirect,
    }),
  );
  if (recipients.length === 0) return;

  const rows =
    message.isDirect && message.authorId
      ? await writeDirectRows(
          { ...ref, authorId: message.authorId },
          recipients,
          message.eventData,
        )
      : await insertAlertRows(
          recipients.map((id) =>
            alertRow(id, message.type, ref.messageId, message.eventData),
          ),
        );
  await announceRows(rows);
}
