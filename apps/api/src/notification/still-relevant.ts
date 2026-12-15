import { and, eq, exists, isNull, notExists, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import db from "../database";
import { columnTable, notificationTable, taskTable } from "../database/schema";

/**
 * For a notification query: a row about a task counts only while the task is
 * open (not archived, canceled, completed or in a final column), and, for
 * assignments, still belongs to the person. Other rows pass.
 */
export function stillRelevantCondition() {
  const task = alias(taskTable, "relevant_task");
  const finalColumn = alias(columnTable, "relevant_column");
  return or(
    sql`${notificationTable.resourceType} is distinct from 'task'`,
    exists(
      db
        .select({ one: sql`1` })
        .from(task)
        .where(
          and(
            eq(task.id, notificationTable.resourceId),
            isNull(task.archivedAt),
            isNull(task.canceledAt),
            isNull(task.completedAt),
            or(
              sql`${notificationTable.type} not in ('task_created', 'task_assignee_changed')`,
              eq(task.userId, notificationTable.userId),
            ),
            notExists(
              db
                .select({ one: sql`1` })
                .from(finalColumn)
                .where(
                  and(
                    eq(finalColumn.isFinal, true),
                    or(
                      eq(finalColumn.id, task.columnId),
                      and(
                        isNull(task.columnId),
                        eq(finalColumn.projectId, task.projectId),
                        eq(finalColumn.slug, task.status),
                      ),
                    ),
                  ),
                ),
            ),
          ),
        ),
    ),
  );
}
