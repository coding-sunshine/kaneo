import {
  and,
  asc,
  eq,
  gte,
  isNotNull,
  isNull,
  lt,
  notInArray,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { cycleTable, taskTable } from "../../database/schema";
import { buildBurndown } from "../burndown";
import { fillThroughput, weekStarts } from "../weeks";

const BURNDOWN_NOTE =
  "Counts the issues in the cycle today; an issue added mid-cycle counts from day one.";

export async function getProjectAnalytics({
  projectId,
  weeks,
  cycleId,
  now = new Date(),
}: {
  projectId: string;
  weeks: number;
  cycleId?: string;
  now?: Date;
}) {
  const starts = weekStarts(now, weeks);
  const windowStart = starts[0] ?? now;
  const inProject = eq(taskTable.projectId, projectId);

  const cycle = cycleId
    ? (
        await db
          .select()
          .from(cycleTable)
          .where(
            and(
              eq(cycleTable.id, cycleId),
              eq(cycleTable.projectId, projectId),
            ),
          )
      )[0]
    : undefined;
  if (cycleId && !cycle) {
    throw new HTTPException(404, { message: "Cycle not found" });
  }

  const overdueWhere = and(
    inProject,
    lt(taskTable.dueDate, now),
    isNull(taskTable.completedAt),
    isNull(taskTable.canceledAt),
    isNull(taskTable.archivedAt),
    notInArray(taskTable.status, ["done", "archived", "canceled"]),
  );
  const completedInWindow = and(
    inProject,
    isNotNull(taskTable.completedAt),
    isNull(taskTable.canceledAt),
    gte(taskTable.completedAt, windowStart),
  );

  const [overdueCount, overdueTasks, throughput, cycleTime, burndownTasks] =
    await Promise.all([
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(taskTable)
        .where(overdueWhere),
      db
        .select({
          id: taskTable.id,
          number: taskTable.number,
          title: taskTable.title,
          dueDate: taskTable.dueDate,
          status: taskTable.status,
          assigneeId: taskTable.userId,
        })
        .from(taskTable)
        .where(overdueWhere)
        .orderBy(asc(taskTable.dueDate))
        .limit(20),
      db
        .select({
          weekStart:
            sql<Date>`date_trunc('week', ${taskTable.completedAt}) at time zone 'UTC'`.mapWith(
              (v) => new Date(v),
            ),
          completed: sql<number>`count(*)::int`,
        })
        .from(taskTable)
        .where(completedInWindow)
        .groupBy(sql`1`),
      db
        .select({
          n: sql<number>`count(*)::int`,
          median: sql<
            number | null
          >`percentile_cont(0.5) within group (order by extract(epoch from ${taskTable.completedAt} - ${taskTable.startedAt}) / 3600)`,
          p75: sql<
            number | null
          >`percentile_cont(0.75) within group (order by extract(epoch from ${taskTable.completedAt} - ${taskTable.startedAt}) / 3600)`,
        })
        .from(taskTable)
        .where(
          and(
            completedInWindow,
            isNotNull(taskTable.startedAt),
            sql`${taskTable.completedAt} >= ${taskTable.startedAt}`,
          ),
        ),
      cycle
        ? db
            .select({ completedAt: taskTable.completedAt })
            .from(taskTable)
            .where(
              and(
                inProject,
                eq(taskTable.cycleId, cycle.id),
                isNull(taskTable.archivedAt),
                notInArray(taskTable.status, ["archived", "canceled"]),
              ),
            )
        : Promise.resolve([]),
    ]);

  const round = (v: number | null | undefined) =>
    v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10;

  return {
    overdue: { count: overdueCount[0]?.count ?? 0, tasks: overdueTasks },
    throughput: fillThroughput(starts, throughput),
    cycleTime: {
      medianHours: round(cycleTime[0]?.median),
      p75Hours: round(cycleTime[0]?.p75),
      n: cycleTime[0]?.n ?? 0,
    },
    burndown: cycle
      ? {
          note: BURNDOWN_NOTE,
          days: buildBurndown({
            startsAt: cycle.startsAt,
            endsAt: cycle.endsAt,
            now,
            tasks: burndownTasks,
          }),
        }
      : null,
  };
}
