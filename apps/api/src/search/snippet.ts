import { inArray, type SQLWrapper, sql } from "drizzle-orm";
import db from "../database";
import {
  activityTable,
  assetTable,
  chatMessageTable,
  documentTable,
  fileTextTable,
  projectTable,
  taskTable,
} from "../database/schema";
import { bodyVector, type FtsQuery } from "./fts";
import type { SearchResult } from "./search-result";

const SNIPPET_MAX = 200;

/** Plain one-line text: markup gone, spaces collapsed, capped. */
export function tidySnippet(raw: string | null | undefined) {
  const text = (raw ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return undefined;
  return text.length > SNIPPET_MAX
    ? `${text.slice(0, SNIPPET_MAX - 1).trimEnd()}…`
    : text;
}

// Empty StartSel/StopSel: the headline carries no markup of its own.
const OPTIONS =
  'StartSel="", StopSel="", MaxWords=30, MinWords=12, ShortWord=1';

/**
 * Adds `snippet` to the rows that are about to be returned, so the headline
 * work never runs for the many candidates a search discards. Any word of the
 * query is highlighted, so a sentence query centers on the best-fitting words.
 */
export async function withSnippets(
  results: SearchResult[],
  query: string,
  fts: FtsQuery | null,
): Promise<SearchResult[]> {
  const tsquery = fts
    ? sql`to_tsquery('simple', ${(fts.any ?? fts).prefix})`
    : sql`plainto_tsquery('simple', ${query})`;
  const headline = (source: SQLWrapper) =>
    sql<string>`ts_headline('simple', regexp_replace(left(coalesce(${source}, ''), 100000), '<[^>]*>', ' ', 'g'), ${tsquery}, ${OPTIONS})`;
  // `id` is written with its table: drizzle leaves a column bare in a one-table
  // select, which inside this subquery would mean the asset's own id.
  // The first attached file whose words match, for a hit found through a file.
  const fileHeadline = (owner: "task_id" | "document_id", id: SQLWrapper) =>
    fts
      ? sql<string | null>`(SELECT ${headline(sql`words.text`)}
          FROM ${assetTable} AS held
          JOIN ${fileTextTable} AS words ON words.asset_id = held.id
          WHERE held.${sql.raw(owner)} = ${id} AND words.status = 'read'
            AND ${bodyVector(sql`words.text`)} @@ to_tsquery('simple', ${(fts.any ?? fts).prefix})
          LIMIT 1)`
      : sql<null>`null`;

  // A result found by meaning already carries the text of its best part.
  const ids = (predicate: (r: SearchResult) => boolean) =>
    results
      .filter((r) => r.matchedIn !== "meaning" && predicate(r))
      .map((r) => r.id);
  const found = new Map<string, string | null>();
  const keep = (rows: { id: string; snippet: string | null }[]) => {
    for (const row of rows) found.set(row.id, row.snippet);
  };

  const taskText = ids((r) => r.type === "task" && r.matchedIn !== "file");
  const taskFile = ids((r) => r.type === "task" && r.matchedIn === "file");
  const commentIds = ids((r) => r.type === "comment");
  const documentIds = ids((r) => r.type === "document");
  const messageIds = ids((r) => r.type === "message");
  const projectIds = ids((r) => r.type === "project");

  await Promise.all([
    taskText.length &&
      db
        .select({
          id: taskTable.id,
          snippet: headline(
            sql`coalesce(nullif(${taskTable.description}, ''), ${taskTable.title})`,
          ),
        })
        .from(taskTable)
        .where(inArray(taskTable.id, taskText))
        .then(keep),
    taskFile.length &&
      db
        .select({
          id: taskTable.id,
          snippet: fileHeadline("task_id", sql`${taskTable}."id"`),
        })
        .from(taskTable)
        .where(inArray(taskTable.id, taskFile))
        .then(keep),
    commentIds.length &&
      db
        .select({
          id: activityTable.id,
          snippet: headline(activityTable.content),
        })
        .from(activityTable)
        .where(inArray(activityTable.id, commentIds))
        .then(keep),
    documentIds.length &&
      db
        .select({
          id: documentTable.id,
          // Its own text when that matches, else what a file it holds says.
          snippet: fts
            ? sql<string>`CASE WHEN ${bodyVector(documentTable.content)} @@ to_tsquery('simple', ${(fts.any ?? fts).prefix})
                THEN ${headline(documentTable.content)}
                ELSE coalesce(${fileHeadline("document_id", sql`${documentTable}."id"`)}, ${headline(documentTable.content)}) END`
            : headline(documentTable.content),
        })
        .from(documentTable)
        .where(inArray(documentTable.id, documentIds))
        .then(keep),
    messageIds.length &&
      db
        .select({
          id: chatMessageTable.id,
          snippet: headline(chatMessageTable.body),
        })
        .from(chatMessageTable)
        .where(inArray(chatMessageTable.id, messageIds))
        .then(keep),
    projectIds.length &&
      db
        .select({
          id: projectTable.id,
          snippet: headline(projectTable.description),
        })
        .from(projectTable)
        .where(inArray(projectTable.id, projectIds))
        .then(keep),
  ]);

  return results.map((r) => {
    if (r.matchedIn === "meaning") return r;
    // Activities have a rendered summary, not a stored body.
    const snippet = tidySnippet(
      r.type === "activity" ? r.content : found.get(r.id),
    );
    return snippet ? { ...r, snippet } : r;
  });
}
