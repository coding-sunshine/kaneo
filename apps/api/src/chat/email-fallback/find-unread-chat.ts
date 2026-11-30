import {
  and,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  notExists,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import db from "../../database";
import {
  chatChannelMemberTable,
  chatChannelMuteTable,
  chatChannelTable,
  chatEmailFallbackTable,
  chatMessageTable,
  chatPresenceTable,
  notificationTable,
  userNotificationPreferenceTable,
  userTable,
} from "../../database/schema";

const CHAT_TYPES = ["chat_direct_message", "chat_mention"];
// Long enough to outlast quiet hours over a long weekend, short enough that
// turning this on for an existing instance does not email old history.
const LOOKBACK_MS = 7 * 24 * 60 * 60_000;
export const MIN_EMAIL_GAP_MS = 60 * 60_000;
// Rows read per run, oldest first; the rest wait for the next minute. Rows
// held by quiet hours are left out of the read, so they cannot crowd others out.
export const MAX_ROWS_PER_RUN = 500;
// Messages of one direct message run that an email lists by name.
export const RUN_LINES = 5;

export type DirectRun = {
  total: number;
  messages: { messageId: string; body: string }[];
};

/**
 * For a direct message row, the messages its run counts that are still unread
 * in the channel and newer than the last email: how many, and the newest few,
 * oldest first. The shown message always counts.
 */
function directRun() {
  const run = alias(chatMessageTable, "run_message");
  const member = chatChannelMemberTable;
  return sql<DirectRun | null>`case when ${notificationTable.type} = 'chat_direct_message' then (
    select json_build_object(
      'total', count(*),
      'messages', coalesce(json_agg(json_build_object('messageId', unread.id, 'body', unread.body) order by unread.created_at) filter (where unread.position <= ${RUN_LINES}), '[]')
    )
    from (
      select ${run.id} as id, ${run.body} as body, ${run.createdAt} as created_at,
        row_number() over (order by ${run.createdAt} desc) as position
      from ${chatMessageTable} ${run}
      where ${run.channelId} = ${chatMessageTable.channelId}
        and ${run.userId} = ${chatMessageTable.userId}
        and ${run.createdAt} <= ${chatMessageTable.createdAt}
        and (
          ${run.id} = ${chatMessageTable.id}
          or ${chatEmailFallbackTable.emailedThrough} is null
          or date_trunc('milliseconds', ${run.createdAt}) > ${chatEmailFallbackTable.emailedThrough}
        )
        and not exists (
          select 1 from ${member}
          where ${member.channelId} = ${run.channelId}
            and ${member.userId} = ${notificationTable.userId}
            and ${member.lastReadAt} >= ${run.createdAt}
        )
      order by ${run.createdAt} desc
      limit coalesce((${notificationTable.eventData}->>'count')::int, 1)
    ) unread
  ) end`;
}

/**
 * Inbox rows for direct messages and mentions that are still unread after
 * `settledAt`, for people not seen since then, who turned email on and left
 * chat email on, were not emailed in the last hour, and have not had this row
 * emailed already. Muted channels and messages read in the channel drop out.
 * `heldUserIds` are people in quiet hours right now; their rows are skipped.
 * Read access is checked by the caller, row by row.
 */
export function findUnreadChat(
  now: Date,
  settledAt: Date,
  limit = MAX_ROWS_PER_RUN,
  heldUserIds: string[] = [],
) {
  const author = userTable;
  return db
    .select({
      notificationId: notificationTable.id,
      userId: notificationTable.userId,
      createdAt: notificationTable.createdAt,
      messageId: chatMessageTable.id,
      body: chatMessageTable.body,
      channelId: chatChannelTable.id,
      workspaceId: chatChannelTable.workspaceId,
      channelName: chatChannelTable.name,
      isDirect: sql<boolean>`${chatChannelTable.directKey} is not null`,
      authorName: author.name,
      previousSentAt: chatEmailFallbackTable.lastSentAt,
      previousThrough: chatEmailFallbackTable.emailedThrough,
      run: directRun(),
    })
    .from(notificationTable)
    .innerJoin(
      chatMessageTable,
      eq(chatMessageTable.id, notificationTable.resourceId),
    )
    .innerJoin(
      chatChannelTable,
      eq(chatChannelTable.id, chatMessageTable.channelId),
    )
    .leftJoin(author, eq(author.id, chatMessageTable.userId))
    .leftJoin(
      chatEmailFallbackTable,
      eq(chatEmailFallbackTable.userId, notificationTable.userId),
    )
    .innerJoin(
      userNotificationPreferenceTable,
      eq(userNotificationPreferenceTable.userId, notificationTable.userId),
    )
    .where(
      and(
        heldUserIds.length
          ? notInArray(notificationTable.userId, heldUserIds)
          : undefined,
        inArray(notificationTable.type, CHAT_TYPES),
        eq(notificationTable.resourceType, "chat_message"),
        sql`${notificationTable.isRead} is not true`,
        or(
          isNull(notificationTable.snoozedUntil),
          lte(notificationTable.snoozedUntil, now),
        ),
        lte(notificationTable.createdAt, settledAt),
        gt(notificationTable.createdAt, new Date(now.getTime() - LOOKBACK_MS)),
        eq(userNotificationPreferenceTable.emailEnabled, true),
        eq(userNotificationPreferenceTable.chatEmailEnabled, true),
        or(
          isNull(chatEmailFallbackTable.userId),
          and(
            lte(
              chatEmailFallbackTable.lastSentAt,
              new Date(now.getTime() - MIN_EMAIL_GAP_MS),
            ),
            // emailed_through round-trips through a JS Date (milliseconds),
            // so compare at that precision or the newest emailed row matches.
            sql`date_trunc('milliseconds', ${notificationTable.createdAt}) > ${chatEmailFallbackTable.emailedThrough}`,
          ),
        ),
        notExists(
          db
            .select({ one: sql`1` })
            .from(chatChannelMuteTable)
            .where(
              and(
                eq(chatChannelMuteTable.channelId, chatChannelTable.id),
                eq(chatChannelMuteTable.userId, notificationTable.userId),
              ),
            ),
        ),
        notExists(
          db
            .select({ one: sql`1` })
            .from(chatChannelMemberTable)
            .where(
              and(
                eq(chatChannelMemberTable.channelId, chatChannelTable.id),
                eq(chatChannelMemberTable.userId, notificationTable.userId),
                sql`${chatChannelMemberTable.lastReadAt} >= ${chatMessageTable.createdAt}`,
              ),
            ),
        ),
        notExists(
          db
            .select({ one: sql`1` })
            .from(chatPresenceTable)
            .where(
              and(
                eq(chatPresenceTable.userId, notificationTable.userId),
                gt(chatPresenceTable.lastSeenAt, settledAt),
              ),
            ),
        ),
      ),
    )
    .orderBy(notificationTable.createdAt)
    .limit(limit);
}

export type UnreadChat = Awaited<ReturnType<typeof findUnreadChat>>[number];
