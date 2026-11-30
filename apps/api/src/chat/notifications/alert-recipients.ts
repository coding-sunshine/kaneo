import { and, eq, inArray } from "drizzle-orm";
import db from "../../database";
import { chatChannelMuteTable } from "../../database/schema";
import { parseMentionIds } from "../../utils/parse-mentions";
import { findChannelReaders } from "../../ws/chat-channel-readers";
import { findUnreadRecipients } from "../../ws/chat-unread-recipients";
import { findBroadcastMention } from "../mentions/find-broadcast-mention";
import { findAway } from "../presence/find-away";

// A body fits about 57 mention tags, so this only bounds hand-built bodies.
const MAX_MENTION_TAGS = 50;

// The people a body names with mention tags, the first 50 of them.
export const findNamedIds = (body: string) =>
  parseMentionIds(body).slice(0, MAX_MENTION_TAGS);

/**
 * Who a new message alerts: everyone else in a direct message, or each person
 * it mentions in a channel, never anyone for a plain channel message.
 * `@channel` calls on every other member and `@here` on those not shown away.
 * Only people who can read the channel and have not muted it count, once each.
 * Past the first 50 people a body names, further tags are ignored.
 */
export async function findChatAlertRecipients(message: {
  channelId: string;
  authorId: string | undefined;
  body: string;
  isDirect: boolean;
}) {
  const { channelId, authorId } = message;
  const candidates = message.isDirect
    ? await findUnreadRecipients(channelId, authorId)
    : [
        ...new Set([
          ...findNamedIds(message.body),
          ...(await findBroadcastRecipients(channelId, authorId, message.body)),
        ]),
      ].filter((id) => id !== authorId);
  if (candidates.length === 0) return [];

  const muted = new Set(
    (
      await db
        .select({ userId: chatChannelMuteTable.userId })
        .from(chatChannelMuteTable)
        .where(
          and(
            eq(chatChannelMuteTable.channelId, channelId),
            inArray(chatChannelMuteTable.userId, candidates),
          ),
        )
    ).map((row) => row.userId),
  );
  const unmuted = candidates.filter((id) => !muted.has(id));
  const access = unmuted.length
    ? await findChannelReaders(channelId, unmuted)
    : null;
  return access ? unmuted.filter((id) => access.readers.has(id)) : [];
}

async function findBroadcastRecipients(
  channelId: string,
  authorId: string | undefined,
  body: string,
) {
  const broadcast = findBroadcastMention(body);
  if (!broadcast) return [];
  const members = await findUnreadRecipients(channelId, authorId);
  if (broadcast === "channel") return members;
  const away = await findAway(members);
  return members.filter((id) => !away.has(id));
}
