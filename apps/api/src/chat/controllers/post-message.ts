import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { chatMessageTable, chatThreadReplyTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { assertCanPostMessage } from "../post-message-limit";
import { assertCanBroadcast } from "../mentions/assert-can-broadcast";
import { syncMessageReferences } from "../mentions/sync-message-references";
import { withMentions } from "../mentions/with-mentions";
import { findThreadRoot } from "./find-thread-root";
import { loadChannel } from "./load-channel";
import { deleteDraft } from "./save-draft";
import { selectMessages } from "./select-messages";

// Postgres foreign_key_violation, possibly wrapped by the driver layer.
function isForeignKeyViolation(error: unknown): boolean {
  const { code, cause } = (error ?? {}) as { code?: string; cause?: unknown };
  return (
    code === "23503" || (cause !== undefined && isForeignKeyViolation(cause))
  );
}

export async function postMessage(
  workspaceId: string,
  channelId: string,
  userId: string,
  body: string,
  replyTo?: string,
) {
  await loadChannel(workspaceId, channelId, userId, "post");
  await assertCanBroadcast(channelId, userId, body);
  assertCanPostMessage(userId, channelId);
  const parentId = replyTo
    ? await findThreadRoot(channelId, replyTo)
    : undefined;
  const created = await db
    .transaction(async (tx) => {
      const [row] = await tx
        .insert(chatMessageTable)
        .values({ channelId, userId, body })
        .returning({ id: chatMessageTable.id });
      if (row && parentId)
        await tx
          .insert(chatThreadReplyTable)
          .values({ messageId: row.id, parentId });
      if (row) await syncMessageReferences(tx, workspaceId, row.id, body);
      return row;
    })
    // The parent was deleted after it was found: the reply has nothing to go under.
    .catch((error) => {
      if (parentId && isForeignKeyViolation(error))
        throw new HTTPException(404, { message: "Message not found" });
      throw error;
    });
  const [message] = await selectMessages().where(
    eq(chatMessageTable.id, created?.id ?? ""),
  );
  if (!message) throw new Error("Message insert returned no row");
  // A reply comes from the thread's own box, not the channel draft.
  if (!parentId) await deleteDraft(channelId, userId);
  // Realtime delivery only says the channel changed; readers refetch.
  await publishEvent("chat.message_created", {
    workspaceId,
    channelId,
    messageId: message.id,
    userId,
    parentId: parentId ?? null,
  });
  const [withCards] = await withMentions(workspaceId, userId, [
    { ...message, reactions: [], files: [] },
  ]);
  return withCards as NonNullable<typeof withCards>;
}
