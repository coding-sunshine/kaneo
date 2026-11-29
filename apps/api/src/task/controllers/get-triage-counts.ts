import { and, count, eq, isNull, lte, or, sql } from "drizzle-orm";
import db from "../../database";
import { columnTable, projectTable, taskTable } from "../../database/schema";
import { projectAccessCondition } from "../../project-access/project-access-condition";

// The board's triage rule (web lib/status-category triageTasks): unarchived
// tasks in the team's "triage" column, less those snoozed into the future.
// Teams the caller cannot open and teams with nothing to triage are left out.
async function getTriageCounts(workspaceId: string, userId: string) {
  const counts = await db
    .select({ projectId: taskTable.projectId, count: count() })
    .from(taskTable)
    .innerJoin(projectTable, eq(taskTable.projectId, projectTable.id))
    .where(
      and(
        eq(projectTable.workspaceId, workspaceId),
        eq(taskTable.status, "triage"),
        isNull(taskTable.archivedAt),
        or(
          isNull(taskTable.snoozedUntil),
          lte(taskTable.snoozedUntil, sql`now()`),
        ),
        sql`exists (select 1 from ${columnTable} where ${columnTable.projectId} = ${taskTable.projectId} and ${columnTable.slug} = 'triage')`,
        projectAccessCondition(userId, projectTable.id),
      ),
    )
    .groupBy(taskTable.projectId);

  return { counts };
}

export default getTriageCounts;
