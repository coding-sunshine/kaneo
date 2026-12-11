import { and, desc, eq, ilike, or, type SQL, sql } from "drizzle-orm";
import db from "../../database";
import {
  externalLinkTable,
  projectTable,
  taskTable,
} from "../../database/schema";
import { projectAccessCondition } from "../../project-access/project-access-condition";
import { createdInRange, type SearchFilters } from "../filters";
import { escapeLikePattern } from "../like-pattern";
import type { SearchResult } from "../search-result";

// The GitHub and GitLab importers write `branch`; a hand-made link may carry
// `headRef`. Read as text with a regex so a malformed metadata value never
// fails the whole search the way a ::jsonb cast would.
const branchOf = sql<
  string | null
>`substring(${externalLinkTable.metadata} from '"(?:branch|headRef)"\s*:\s*"([^"]*)"')`;

// Pull and merge requests linked to tasks, matched by title, link or branch.
// A task in a team the searcher cannot open never shows its links.
export async function searchPullRequests(params: {
  query: string;
  userId: string;
  workspaceId: string;
  limit: number;
  filters?: SearchFilters;
}): Promise<SearchResult[]> {
  const { query, userId, workspaceId, limit, filters = {} } = params;
  // Under 3 characters the substring scan over every link matches too much to rank.
  if (query.trim().length < 3) return [];
  const pattern = `%${escapeLikePattern(query.trim())}%`;
  const titleHit = ilike(externalLinkTable.title, pattern);
  const branchHit = sql<boolean>`${branchOf} ilike ${pattern}`;
  const urlHit = ilike(externalLinkTable.url, pattern);
  const score: SQL<number> = sql<number>`CASE WHEN ${titleHit} THEN 3 WHEN ${branchHit} THEN 2 ELSE 1 END`;

  const rows = await db
    .select({
      id: externalLinkTable.id,
      title: externalLinkTable.title,
      url: externalLinkTable.url,
      branch: branchOf,
      createdAt: externalLinkTable.createdAt,
      taskId: taskTable.id,
      taskNumber: taskTable.number,
      projectId: projectTable.id,
      projectName: projectTable.name,
      projectSlug: projectTable.slug,
      relevanceScore: score.as("relevanceScore"),
    })
    .from(externalLinkTable)
    .innerJoin(taskTable, eq(taskTable.id, externalLinkTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(externalLinkTable.resourceType, "pull_request"),
        eq(projectTable.workspaceId, workspaceId),
        projectAccessCondition(userId, projectTable.id),
        createdInRange(externalLinkTable.createdAt, filters),
        or(titleHit, branchHit, urlHit),
      ),
    )
    .orderBy(desc(score), desc(externalLinkTable.createdAt))
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    type: "pull_request",
    title: row.title || row.url,
    description: row.branch ?? undefined,
    content: row.url,
    projectId: row.projectId,
    projectName: row.projectName,
    projectSlug: row.projectSlug,
    workspaceId,
    taskId: row.taskId,
    taskNumber: row.taskNumber ?? undefined,
    createdAt: row.createdAt,
    relevanceScore: row.relevanceScore,
  }));
}
