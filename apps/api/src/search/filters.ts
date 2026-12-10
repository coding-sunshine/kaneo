import { and, eq, gte, isNull, lte, type SQLWrapper } from "drizzle-orm";
import { taskTable } from "../database/schema";

export type SearchFilters = {
  since?: Date;
  until?: Date;
  assigneeId?: string;
  status?: string;
  /** Tasks: false leaves archived ones out. Unset keeps them, as before. */
  includeArchived?: boolean;
};

/** Task-only filters narrow a search to tasks: no other type has them. */
export const hasTaskOnlyFilter = (f: SearchFilters) =>
  Boolean(f.assigneeId || f.status);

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

export const taskFilters = (f: SearchFilters) =>
  and(
    createdInRange(taskTable.createdAt, f),
    f.assigneeId ? eq(taskTable.userId, f.assigneeId) : undefined,
    f.status ? eq(taskTable.status, f.status) : undefined,
    notArchivedTask(f),
  );
