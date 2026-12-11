import {
  and,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  type SQL,
  type SQLWrapper,
  sql,
} from "drizzle-orm";
import { labelTable, taskTable } from "../database/schema";

export type SearchFilters = {
  since?: Date;
  until?: Date;
  assigneeId?: string;
  status?: string;
  /** From `@handle` in the query: the members it named. Empty matches no task. */
  assigneeIds?: string[];
  /** From `status:` in the query: the column slugs it named. Empty matches no task. */
  statuses?: string[];
  /** From `label:` in the query: a task needs every one of these labels. */
  labels?: string[];
  /** Tasks: false leaves archived ones out. Unset keeps them, as before. */
  includeArchived?: boolean;
};

/** Task-only filters narrow a search to tasks: no other type has them. */
export const hasTaskOnlyFilter = (f: SearchFilters) =>
  Boolean(
    f.assigneeId || f.status || f.assigneeIds || f.statuses || f.labels?.length,
  );

export const createdInRange = (
  column: Parameters<typeof gte>[0],
  f: SearchFilters,
) =>
  and(
    f.since ? gte(column, f.since) : undefined,
    f.until ? lte(column, f.until) : undefined,
  );

export const notArchivedTask = (f: SearchFilters): SQLWrapper | undefined =>
  f.includeArchived === false ? isNull(taskTable.archivedAt) : undefined;

const oneOf = (column: Parameters<typeof inArray>[0], values: string[]) =>
  values.length ? inArray(column, values) : sql`false`;

const hasLabel = (name: string): SQL =>
  sql`exists (select 1 from ${labelTable} where ${labelTable.taskId} = ${taskTable.id} and lower(${labelTable.name}) = lower(${name}) and ${labelTable.deletionStartedAt} is null)`;

export const taskFilters = (f: SearchFilters) =>
  and(
    createdInRange(taskTable.createdAt, f),
    f.assigneeId ? eq(taskTable.userId, f.assigneeId) : undefined,
    f.status ? eq(taskTable.status, f.status) : undefined,
    f.assigneeIds ? oneOf(taskTable.userId, f.assigneeIds) : undefined,
    f.statuses ? oneOf(taskTable.status, f.statuses) : undefined,
    ...(f.labels ?? []).map(hasLabel),
    notArchivedTask(f),
  );
