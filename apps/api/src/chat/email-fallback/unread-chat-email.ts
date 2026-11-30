import { commentPreview } from "../../utils/comment-preview";
import type { DirectRun } from "./find-unread-chat";

const MAX_LINES = 10;

type Line = {
  messageId: string;
  channelId: string;
  workspaceId: string;
  channelName: string;
  isDirect: boolean;
  authorName: string | null;
  body: string;
  run?: DirectRun | null;
};

/**
 * The email for unread chat: one line per message, oldest first, and a link
 * that opens the newest one. A row for a run of direct messages lists the
 * run's newest few and counts the rest.
 */
export function unreadChatEmail(rows: Line[], clientUrl: string) {
  const newest = rows.at(-1);
  const lines = rows.flatMap((row) =>
    row.run?.messages.length
      ? row.run.messages.map((message) => ({ ...row, ...message }))
      : [row],
  );
  const total = rows.reduce(
    (sum, row) => sum + (row.run?.messages.length ? row.run.total : 1),
    0,
  );
  const shown = lines.slice(-MAX_LINES).map((line) => {
    const where = line.isDirect ? "a direct message" : `#${line.channelName}`;
    return `${line.authorName ?? "Someone"} in ${where}: ${commentPreview(line.body)}`;
  });
  const hidden = total - shown.length;
  return {
    title:
      total === 1
        ? "You have an unread message"
        : `You have ${total} unread messages`,
    message: [...shown, ...(hidden > 0 ? [`and ${hidden} more`] : [])].join(
      "\n",
    ),
    actionUrl: newest
      ? `${clientUrl}/dashboard/workspace/${newest.workspaceId}/channels/${newest.channelId}?messageId=${newest.messageId}`
      : null,
  };
}
