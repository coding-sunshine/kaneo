const WEEK = 7 * 24 * 3600 * 1000;

// Monday 00:00 UTC, the same week boundary as Postgres date_trunc('week').
function mondayOf(d: Date) {
  const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return day - ((d.getUTCDay() + 6) % 7) * 24 * 3600 * 1000;
}

/** The last `weeks` week starts, oldest first, the current week last. */
export function weekStarts(now: Date, weeks: number) {
  const current = mondayOf(now);
  return Array.from(
    { length: weeks },
    (_, i) => new Date(current - (weeks - 1 - i) * WEEK),
  );
}

export function fillThroughput(
  starts: Date[],
  rows: { weekStart: Date; completed: number }[],
) {
  const byWeek = new Map(rows.map((r) => [r.weekStart.getTime(), r.completed]));
  return starts.map((weekStart) => ({
    weekStart,
    completed: byWeek.get(weekStart.getTime()) ?? 0,
  }));
}
