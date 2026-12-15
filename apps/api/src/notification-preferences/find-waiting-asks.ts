import {
  and,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import db from "../database";
import {
  notificationTable,
  userNotificationPreferenceTable,
  userTable,
} from "../database/schema";
import { needsYouCondition } from "../notification/needs-you";
import { stillRelevantCondition } from "../notification/still-relevant";

const DAY_MS = 24 * 60 * 60_000;
export const NEW_ROW_WAIT_MS = 5 * 60_000;
export const DELIVERED_ROW_WAIT_MS = 2 * 60 * 60_000;
// Rows read per person, oldest first.
export const MAX_WAITING_ROWS = 500;

/**
 * Alerts that need a person and that they have not seen, read or been emailed
 * about: 5 minutes old, or 2 hours after a live channel took them. Someone with
 * no preference row counts as on. A person with a delivery schedule gets a
 * 7 day look back so rows held by quiet hours still go out when it opens.
 * Rows about finished or reassigned work are left out. Access is checked by the caller.
 */
function waitingCondition(now: Date, heldUserIds: string[]) {
  const preference = userNotificationPreferenceTable;
  const ago = (ms: number) => new Date(now.getTime() - ms);
  return and(
    heldUserIds.length
      ? notInArray(notificationTable.userId, heldUserIds)
      : undefined,
    needsYouCondition(),
    stillRelevantCondition(),
    inArray(notificationTable.resourceType, ["task", "document"]),
    sql`${notificationTable.isRead} is not true`,
    isNull(notificationTable.seenAt),
    isNull(notificationTable.emailedAt),
    or(
      isNull(notificationTable.snoozedUntil),
      lte(notificationTable.snoozedUntil, now),
    ),
    or(
      gt(notificationTable.createdAt, ago(DAY_MS)),
      and(
        eq(preference.scheduleEnabled, true),
        gt(notificationTable.createdAt, ago(7 * DAY_MS)),
      ),
    ),
    or(
      and(
        isNull(notificationTable.deliveredAt),
        lte(notificationTable.createdAt, ago(NEW_ROW_WAIT_MS)),
      ),
      lte(notificationTable.deliveredAt, ago(DELIVERED_ROW_WAIT_MS)),
    ),
    sql`${userTable.email} is not null`,
    sql`coalesce(${preference.askEmailEnabled}, true)`,
  );
}

/** The people with something waiting. `heldUserIds` are in quiet hours right now. */
export async function findPeopleWithWaitingAsks(
  now: Date,
  heldUserIds: string[] = [],
) {
  const rows = await db
    .selectDistinct({ userId: notificationTable.userId })
    .from(notificationTable)
    .innerJoin(userTable, eq(userTable.id, notificationTable.userId))
    .leftJoin(
      userNotificationPreferenceTable,
      eq(userNotificationPreferenceTable.userId, notificationTable.userId),
    )
    .where(waitingCondition(now, heldUserIds));
  return rows.map((row) => row.userId);
}

/** One person's waiting rows, oldest first. Their unreadable rows cannot crowd out anyone else. */
export function findWaitingAsks(
  now: Date,
  userId: string,
  limit = MAX_WAITING_ROWS,
) {
  return db
    .select({
      id: notificationTable.id,
      userId: notificationTable.userId,
      type: notificationTable.type,
      eventData: notificationTable.eventData,
      resourceId: notificationTable.resourceId,
      resourceType: notificationTable.resourceType,
      createdAt: notificationTable.createdAt,
    })
    .from(notificationTable)
    .innerJoin(userTable, eq(userTable.id, notificationTable.userId))
    .leftJoin(
      userNotificationPreferenceTable,
      eq(userNotificationPreferenceTable.userId, notificationTable.userId),
    )
    .where(and(eq(notificationTable.userId, userId), waitingCondition(now, [])))
    .orderBy(notificationTable.createdAt)
    .limit(limit);
}

export type WaitingAsk = Awaited<ReturnType<typeof findWaitingAsks>>[number];
