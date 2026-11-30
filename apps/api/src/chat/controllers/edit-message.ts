import { eq } from "drizzle-orm";
import db from "../../database";
import { chatMessageTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { assertCanBroadcast } from "../mentions/assert-can-broadcast";
import { syncMessageReferences } from "../mentions/sync-message-references";
import { loadMessage, loadOwnMessage } from "./load-message";

export async function editMessage(
  workspaceId: string,
  channelId: string,
  messageId: string,
  userId: string,
  body: string,
) {
  const previous = await loadOwnMessage(
    workspaceId,
    channelId,
    messageId,
    userId,
    "post",
  );
  await assertCanBroadcast(channelId, userId, body);
  await db.transaction(async (tx) => {
    await tx
      .update(chatMessageTable)
      .set({ body, editedAt: new Date() })
      .where(eq(chatMessageTable.id, messageId));
    await syncMessageReferences(tx, workspaceId, messageId, body);
  });
  await publishEvent("chat.message_updated", {
    workspaceId,
    channelId,
    messageId,
  });
  await publishEvent("chat.message_edited", {
    workspaceId,
    channelId,
    messageId,
    userId,
    previousBody: previous.body,
  });
  return loadMessage(workspaceId, channelId, messageId, userId, "read");
}
