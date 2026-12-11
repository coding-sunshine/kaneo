import {
  and,
  desc,
  eq,
  ilike,
  isNull,
  notInArray,
  type SQL,
  sql,
} from "drizzle-orm";
import db from "../../database";
import {
  documentCommentTable,
  documentTable,
  userTable,
} from "../../database/schema";
import { documentVisibility } from "../../document/visibility";
import { createdInRange, type SearchFilters } from "../filters";
import { buildFtsQuery } from "../fts";
import { englishBodyVector } from "../fts-english";
import { escapeLikePattern } from "../like-pattern";
import type { SearchResult } from "../search-result";

// Comments left on documents the searcher can open. Whole words are matched
// with the stemmed index first; a substring pass fills what is left, so a
// word that is only half typed still finds its comment (queries under 3
// characters only).
export async function searchDocumentComments(params: {
  query: string;
  userId: string;
  workspaceId: string;
  limit: number;
  filters?: SearchFilters;
}): Promise<SearchResult[]> {
  const { query, userId, workspaceId, limit, filters = {} } = params;
  const vector = englishBodyVector(documentCommentTable.content);
  const tsquery = sql`websearch_to_tsquery('english', ${query})`;

  const select = (relevance: SQL<number>, match: SQL, room: number) =>
    db
      .select({
        id: documentCommentTable.id,
        content: documentCommentTable.content,
        documentId: documentTable.id,
        documentTitle: documentTable.title,
        userId: documentCommentTable.userId,
        userName: userTable.name,
        createdAt: documentCommentTable.createdAt,
        relevanceScore: relevance.as("relevanceScore"),
      })
      .from(documentCommentTable)
      .innerJoin(
        documentTable,
        eq(documentTable.id, documentCommentTable.documentId),
      )
      .leftJoin(userTable, eq(userTable.id, documentCommentTable.userId))
      .where(
        and(
          eq(documentTable.workspaceId, workspaceId),
          isNull(documentTable.deletedAt),
          eq(documentTable.isFolder, false),
          documentVisibility(userId, {
            id: documentTable.id,
            workspaceId: documentTable.workspaceId,
            creatorId: documentTable.creatorId,
            scope: documentTable.scope,
            projectId: documentTable.projectId,
            workProjectId: documentTable.workProjectId,
            taskId: documentTable.taskId,
          }),
          createdInRange(documentCommentTable.createdAt, filters),
          match,
        ),
      )
      .orderBy(desc(relevance), desc(documentCommentTable.createdAt))
      .limit(room);

  const whole = await select(
    sql<number>`2 + ts_rank(${vector}, ${tsquery}, 32)`,
    sql`${vector} @@ ${tsquery}`,
    limit,
  );
  // The substring pass scans every comment of the workspace; a query the
  // stemmed index can serve does not need it.
  const stemmable = buildFtsQuery(query) !== null;
  const rows =
    whole.length >= limit || stemmable
      ? whole
      : [
          ...whole,
          ...(await select(
            sql<number>`1`,
            and(
              ilike(
                documentCommentTable.content,
                `%${escapeLikePattern(query.trim())}%`,
              ),
              notInArray(
                documentCommentTable.id,
                whole.length ? whole.map((r) => r.id) : [""],
              ),
            ) as SQL,
            limit - whole.length,
          )),
        ];

  return rows.map((row) => ({
    id: row.id,
    type: "document_comment",
    title: row.documentTitle,
    content: row.content,
    documentId: row.documentId,
    workspaceId,
    userId: row.userId ?? undefined,
    userName: row.userName ?? undefined,
    createdAt: row.createdAt,
    relevanceScore: row.relevanceScore,
  }));
}
