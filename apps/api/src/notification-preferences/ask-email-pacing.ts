export const ASK_EMAIL_GAP_MS = 60 * 60_000;
/** A pressing item skips the hourly gap only if its resource was not emailed within this window. */
export const PRESSING_REPEAT_MS = 24 * 60 * 60_000;

export type PacedItem = {
  priority: string | null;
  dueDate: Date | null;
  neededBy: string | null;
  resourceId?: string | null;
};

/** The calendar date of `date` in `timeZone`, as `YYYY-MM-DD`. Unknown zones fall back to UTC. */
export function localDate(date: Date, timeZone: string | null) {
  const format = (zone: string) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  try {
    return format(timeZone || "UTC");
  } catch {
    return format("UTC");
  }
}

/** Urgent, or due today or earlier in the person's time zone. */
export function isPressing(
  item: PacedItem,
  now: Date,
  timeZone: string | null,
) {
  if (item.priority === "urgent") return true;
  const today = localDate(now, timeZone);
  if (item.neededBy && item.neededBy <= today) return true;
  return Boolean(item.dueDate && localDate(item.dueDate, timeZone) <= today);
}

/**
 * At most one email an hour, unless something waiting is pressing and its
 * resource was not already emailed to this person (`recentlyEmailed` holds the ids that were).
 */
export function mayEmailNow(
  items: PacedItem[],
  lastEmailedAt: Date | null,
  now: Date,
  timeZone: string | null,
  recentlyEmailed: ReadonlySet<string> = new Set(),
) {
  if (
    !lastEmailedAt ||
    now.getTime() - lastEmailedAt.getTime() >= ASK_EMAIL_GAP_MS
  )
    return true;
  return items.some(
    (item) =>
      isPressing(item, now, timeZone) &&
      !(item.resourceId && recentlyEmailed.has(item.resourceId)),
  );
}
