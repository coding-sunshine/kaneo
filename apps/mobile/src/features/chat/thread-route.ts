/** Where a message's reply count leads: its thread. Null when it has no replies. */
export function threadRoute(
  message: { id: string; replyCount?: number },
  channelId: string,
  workspaceId: string,
) {
  if (!message.replyCount) return null;
  return {
    pathname: "/chat/thread" as const,
    params: { channelId, workspaceId, messageId: message.id },
  };
}
