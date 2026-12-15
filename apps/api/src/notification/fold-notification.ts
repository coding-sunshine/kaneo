import { and, desc, eq, gt, inArray, isNull, type SQL, sql } from "drizzle-orm";
import db from "../database";
import { notificationTable } from "../database/schema";
import { mayReceive, type NotificationInput } from "./may-receive";

type Row = typeof notificationTable.$inferSelect;

export type Fold = {
  /** Types of an earlier unread row this input may join. */
  types: string[];
  /** Only rows newer than this; omit for any unread row. */
  withinMs?: number;
  /** Skip rows the email path already claimed. */
  notEmailed?: boolean;
  /** Extra condition on the earlier row, for what this input may join. */
  match?: (input: NotificationInput) => SQL;
  /** Deliver the merged row too, as the separate rows would each have been. */
  deliver?: boolean;
  merge: (
    existing: Row,
    input: NotificationInput,
  ) => { type: string; eventData: Record<string, unknown> };
};

/**
 * Add the notification, or fold it into an earlier unread row so the person
 * sees one entry. The advisory lock makes two arrivals for the same person and
 * task take turns instead of both inserting.
 * Returns null when the person may not receive it.
 */
export async function foldNotification(
  input: NotificationInput,
  fold: Fold,
  insert: (
    input: NotificationInput,
    database: Pick<typeof db, "query" | "insert" | "select">,
  ) => Promise<Row>,
) {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`fold:${input.userId}:${input.resourceId}`}))`,
    );
    if (!(await mayReceive(input, tx))) return null;
    const [existing] = await tx
      .select()
      .from(notificationTable)
      .where(
        and(
          eq(notificationTable.userId, input.userId),
          eq(notificationTable.resourceId, input.resourceId ?? ""),
          eq(notificationTable.resourceType, input.resourceType ?? ""),
          inArray(notificationTable.type, fold.types),
          eq(notificationTable.isRead, false),
          fold.notEmailed ? isNull(notificationTable.emailedAt) : undefined,
          fold.match?.(input),
          fold.withinMs
            ? gt(
                notificationTable.createdAt,
                new Date(Date.now() - fold.withinMs),
              )
            : undefined,
        ),
      )
      .orderBy(desc(notificationTable.createdAt))
      .limit(1)
      .for("update");
    if (!existing)
      return { notification: await insert(input, tx), folded: false };
    const merged = fold.merge(existing, input);
    const [notification] = await tx
      .update(notificationTable)
      .set({
        type: merged.type,
        eventData: merged.eventData,
        createdAt: new Date(),
      })
      .where(eq(notificationTable.id, existing.id))
      .returning();
    return { notification: notification ?? existing, folded: true };
  });
}
