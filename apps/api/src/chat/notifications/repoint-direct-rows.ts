import { inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type db from "../../database";
import {
  chatChannelMemberTable,
  chatMessageTable,
  notificationTable,
} from "../../database/schema";
import { commentPreview } from "../../utils/comment-preview";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Before messages are deleted: an unread direct message row whose run holds
 * one of them counts the run without them, and a row that shows one moves to
 * the newest message of its run left that the recipient has not read in the
 * channel. With none left, the row goes.
 * Returns the rows it changed or removed, to announce once committed.
 */
export async function repointDirectRows(
  tx: Transaction,
  channelId: string,
  messageIds: string[],
) {
  // The same lock writeDirectRows takes, so a message arriving meanwhile
  // finds the row where this leaves it.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`chat-inbox:${channelId}`}))`,
  );
  const n = notificationTable;
  const shown = alias(chatMessageTable, "shown_message");
  const kept = alias(chatMessageTable, "kept_message");
  const member = chatChannelMemberTable;
  // The run is the newest `count` unread messages of the sender up to the shown one.
  const { rows } = await tx.execute<{
    id: string;
    userId: string;
    nextId: string | null;
    nextBody: string | null;
    remaining: number | null;
  }>(sql`
    select ${n.id} as "id", ${n.userId} as "userId", run.next_id as "nextId",
      run.next_body as "nextBody", run.remaining::int as "remaining"
    from ${n}
    join ${chatMessageTable} ${shown} on ${shown.id} = ${n.resourceId}
    cross join lateral (
      select
        count(*) filter (where not r.gone) as remaining,
        coalesce(bool_or(r.gone), false) as hit,
        (array_agg(r.id order by r.created_at desc) filter (where not r.gone))[1] as next_id,
        (array_agg(r.body order by r.created_at desc) filter (where not r.gone))[1] as next_body
      from (
        select ${kept.id} as id, ${kept.body} as body, ${kept.createdAt} as created_at,
          ${inArray(kept.id, messageIds)} as gone
        from ${chatMessageTable} ${kept}
        where ${kept.channelId} = ${shown.channelId}
          and ${kept.userId} = ${shown.userId}
          and ${kept.createdAt} <= ${shown.createdAt}
          and not exists (
            select 1 from ${member}
            where ${member.channelId} = ${kept.channelId}
              and ${member.userId} = ${n.userId}
              and ${member.lastReadAt} >= ${kept.createdAt}
          )
        order by ${kept.createdAt} desc
        limit greatest(coalesce((${n.eventData}->>'count')::int, 1), 1)
      ) r
    ) run
    where ${shown.channelId} = ${channelId}
      and run.hit
      and ${n.type} = 'chat_direct_message'
      and ${n.resourceType} = 'chat_message'
      and ${n.isRead} is not true
  `);
  if (rows.length === 0) return [];

  const gone = rows.filter((row) => !row.nextId).map((row) => row.id);
  if (gone.length) await tx.delete(n).where(inArray(n.id, gone));

  // Recipients of one conversation mostly land on the same message.
  const moves = new Map<string, typeof rows>();
  for (const row of rows.filter((row) => row.nextId)) {
    const key = `${row.nextId}:${row.remaining}`;
    moves.set(key, [...(moves.get(key) ?? []), row]);
  }
  for (const group of moves.values()) {
    const [{ nextId, nextBody, remaining }] = group as [(typeof rows)[number]];
    await tx
      .update(n)
      .set({
        resourceId: nextId as string,
        eventData: sql`${n.eventData} || ${JSON.stringify({
          messageId: nextId,
          messagePreview: commentPreview(nextBody ?? ""),
          count: remaining,
        })}::jsonb`,
      })
      .where(
        inArray(
          n.id,
          group.map((row) => row.id),
        ),
      );
  }
  return rows.map(({ id, userId }) => ({ id, userId }));
}
