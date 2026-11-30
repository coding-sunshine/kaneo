import { and, eq, sql } from "drizzle-orm";
import db from "../../database";
import {
  chatChannelTable,
  chatMessageTable,
  userTable,
} from "../../database/schema";
import { commentPreview } from "../../utils/comment-preview";

export type MessageRef = {
  workspaceId: string;
  channelId: string;
  messageId: string;
  userId?: string;
};

// The message an Inbox row points at, with what the row shows of it.
export async function loadAlertMessage({
  workspaceId,
  channelId,
  messageId,
}: MessageRef) {
  const [message] = await db
    .select({
      body: chatMessageTable.body,
      authorId: chatMessageTable.userId,
      channelName: chatChannelTable.name,
      isDirect: sql<boolean>`${chatChannelTable.directKey} is not null`,
      authorName: userTable.name,
    })
    .from(chatMessageTable)
    .innerJoin(chatChannelTable, eq(chatChannelTable.id, channelId))
    .leftJoin(userTable, eq(userTable.id, chatMessageTable.userId))
    .where(
      and(
        eq(chatMessageTable.id, messageId),
        eq(chatMessageTable.channelId, channelId),
        eq(chatChannelTable.workspaceId, workspaceId),
      ),
    );
  if (!message) return null;
  return {
    ...message,
    type: message.isDirect ? "chat_direct_message" : "chat_mention",
    eventData: {
      workspaceId,
      channelId,
      messageId,
      channelName: message.isDirect ? null : message.channelName,
      actorName: message.authorName ?? null,
      messagePreview: commentPreview(message.body),
    },
  };
}
