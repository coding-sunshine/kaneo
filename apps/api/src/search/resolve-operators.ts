import { and, eq, inArray, or, sql } from "drizzle-orm";
import db from "../database";
import {
  columnTable,
  projectTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import type { SearchFilters } from "./filters";
import { escapeLikePattern } from "./like-pattern";
import type { ParsedSearchQuery } from "./parse-query";

/** What the search box string was understood as; shown back as chips. */
export type ParsedEcho = {
  text: string;
  phrases: string[];
  status?: string;
  assignees: { handle: string; resolved: boolean }[];
  labels: string[];
  ticket?: string;
  since?: string;
  until?: string;
};

export const echoOf = (p: ParsedSearchQuery, text: string): ParsedEcho => ({
  text,
  phrases: p.phrases,
  ...(p.status ? { status: p.status } : {}),
  assignees: [],
  labels: p.labels,
  ...(p.ticket
    ? {
        ticket: p.ticket.key
          ? `${p.ticket.key}-${p.ticket.number}`
          : `#${p.ticket.number}`,
      }
    : {}),
  ...(p.since ? { since: p.since.toISOString() } : {}),
  ...(p.until ? { until: p.until.toISOString() } : {}),
});

const slugOf = (value: string) =>
  value.trim().toLowerCase().replace(/\s+/g, "-");

/** The stored status slugs of the columns, in these workspaces, that `value` names. */
async function statusSlugs(workspaceIds: string[], value: string) {
  const rows = await db
    .selectDistinct({ slug: columnTable.slug })
    .from(columnTable)
    .innerJoin(projectTable, eq(columnTable.projectId, projectTable.id))
    .where(
      and(
        inArray(projectTable.workspaceId, workspaceIds),
        or(
          sql`lower(${columnTable.slug}) in (${value.trim().toLowerCase()}, ${slugOf(value)})`,
          sql`lower(${columnTable.name}) = ${value.trim().toLowerCase()}`,
        ),
      ),
    );
  return rows.map((row) => row.slug);
}

/** Members of these workspaces whose name or email starts with `handle`. */
async function memberIds(workspaceIds: string[], handle: string) {
  const prefix = `${escapeLikePattern(handle)}%`;
  const rows = await db
    .selectDistinct({ id: userTable.id })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(workspaceUserTable.userId, userTable.id))
    .where(
      and(
        inArray(workspaceUserTable.workspaceId, workspaceIds),
        or(
          sql`${userTable.name} ilike ${prefix}`,
          sql`${userTable.name} ilike ${`% ${prefix}`}`,
          sql`${userTable.email} ilike ${prefix}`,
        ),
      ),
    );
  return rows.map((row) => row.id);
}

/**
 * Turns the parsed operators into task filters. A filter the caller already
 * set as a request parameter wins over the one typed in the query. A status
 * or handle that names nothing yields an empty list, which matches no task:
 * it never widens the search. Handles resolve to workspace members only.
 */
export async function resolveOperators(
  parsed: ParsedSearchQuery,
  ctx: { userId: string; workspaceIds: string[]; explicit: SearchFilters },
): Promise<{ filters: SearchFilters; assignees: ParsedEcho["assignees"] }> {
  const { explicit, userId, workspaceIds } = ctx;
  const filters: SearchFilters = { ...explicit };
  if (!explicit.since && parsed.since) filters.since = parsed.since;
  if (!explicit.until && parsed.until) filters.until = parsed.until;
  if (parsed.labels.length) filters.labels = parsed.labels;

  if (!explicit.status && parsed.status)
    filters.statuses = await statusSlugs(workspaceIds, parsed.status);

  const assignees: ParsedEcho["assignees"] = [];
  if (!explicit.assigneeId && parsed.assignees.length) {
    const found = new Set<string>();
    for (const handle of parsed.assignees) {
      const ids =
        handle === "me" ? [userId] : await memberIds(workspaceIds, handle);
      assignees.push({ handle, resolved: ids.length > 0 });
      for (const id of ids) found.add(id);
    }
    filters.assigneeIds = [...found];
  }
  return { filters, assignees };
}
