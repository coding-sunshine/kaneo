const DAY = 24 * 3600 * 1000;

const dayStart = (d: Date) =>
  Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

/**
 * One row per UTC day from the cycle start to min(now, end). `tasks` are the
 * issues in the cycle today, so one that joined mid-cycle counts from day one.
 * A task finished before the cycle began counts as completed on day one.
 */
export function buildBurndown({
  startsAt,
  endsAt,
  now,
  tasks,
}: {
  startsAt: Date;
  endsAt: Date;
  now: Date;
  tasks: { completedAt: Date | null }[];
}) {
  const first = dayStart(startsAt);
  const last = Math.min(
    dayStart(now),
    dayStart(new Date(endsAt.getTime() - 1)),
  );
  const done = tasks
    .map((t) => t.completedAt?.getTime())
    .filter((t): t is number => t !== undefined);
  const rows: { date: string; remaining: number; completed: number }[] = [];
  for (let day = first; day <= last; day += DAY) {
    const completed = done.filter((t) => t < day + DAY).length;
    rows.push({
      date: new Date(day).toISOString().slice(0, 10),
      remaining: tasks.length - completed,
      completed,
    });
  }
  return rows;
}
