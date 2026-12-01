import { and, desc, eq, isNull, sql } from "drizzle-orm";
import db from "../database";
import { assetTable, documentTable, fileTextTable } from "../database/schema";
import { documentVisibility } from "../document/visibility";
import { bodyVector, titleBodyVector } from "../search/fts";
import { underFolder } from "../semantic-search/under-folder";

const MAX_RESULTS = 8;
// A passage around the matched words, not the start of the text.
const PASSAGE = sql.raw(
  `'MaxFragments=3, MaxWords=120, MinWords=40, StartSel="", StopSel="", FragmentDelimiter=" … "'`,
);
const HEAD = sql.raw("100000");

/**
 * The question's words as a tsquery that matches a text holding any of them;
 * the rank puts texts holding more of them first. Null when the question has
 * no word of three letters or more.
 */
export function anyWordQuery(question: string) {
  const words = [
    ...new Set(
      (question
        .normalize("NFKC")
        .toLowerCase()
        .match(/[\p{L}\p{N}]{3,}/gu) ?? []) as string[],
    ),
  ].slice(0, 16);
  return words.length ? words.map((word) => `'${word}'`).join(" | ") : null;
}

/**
 * The pages and files that hold words of the question, among the documents
 * the reader can open: what the Library's question bar reads when search by
 * meaning is off. A file's match is reported as its document. With a folder,
 * only what is under it.
 */
export async function keywordChunks(
  reader: { userId: string; workspaceId: string; mayReadTasks: boolean },
  question: string,
  scope: { folderId?: string } = {},
) {
  const words = anyWordQuery(question);
  if (!words || !reader.mayReadTasks) return [];
  const query = sql`to_tsquery('simple', ${words})`;
  const open = and(
    eq(documentTable.workspaceId, reader.workspaceId),
    isNull(documentTable.deletedAt),
    eq(documentTable.isFolder, false),
    documentVisibility(reader.userId, documentTable),
    scope.folderId ? underFolder(documentTable.id, scope.folderId) : undefined,
  );
  const pageVector = titleBodyVector(
    documentTable.title,
    documentTable.content,
  );
  const fileVector = bodyVector(fileTextTable.text);
  const [pages, files] = await Promise.all([
    db
      .select({
        id: documentTable.id,
        title: documentTable.title,
        passage: sql<string>`ts_headline('simple', left(${documentTable.content}, ${HEAD}), ${query}, ${PASSAGE})`,
        rank: sql<number>`ts_rank(${pageVector}, ${query}, 32)`.mapWith(Number),
      })
      .from(documentTable)
      .where(and(open, sql`${pageVector} @@ ${query}`))
      .orderBy(desc(sql`ts_rank(${pageVector}, ${query}, 32)`))
      .limit(MAX_RESULTS),
    db
      .select({
        id: documentTable.id,
        title: assetTable.filename,
        passage: sql<string>`ts_headline('simple', left(${fileTextTable.text}, ${HEAD}), ${query}, ${PASSAGE})`,
        rank: sql<number>`ts_rank(${fileVector}, ${query}, 32)`.mapWith(Number),
      })
      .from(fileTextTable)
      .innerJoin(assetTable, eq(assetTable.id, fileTextTable.assetId))
      .innerJoin(documentTable, eq(documentTable.id, assetTable.documentId))
      .where(
        and(
          open,
          eq(fileTextTable.status, "read"),
          sql`${fileVector} @@ ${query}`,
        ),
      )
      .orderBy(desc(sql`ts_rank(${fileVector}, ${query}, 32)`))
      .limit(MAX_RESULTS),
  ]);
  const seen = new Set<string>();
  return [
    ...pages.map((row) => ({ ...row, text: `${row.title}\n${row.passage}` })),
    ...files.map((row) => ({
      ...row,
      text: `File ${row.title}:\n${row.passage}`,
    })),
  ]
    .sort((a, b) => b.rank - a.rank)
    .filter((row) => !seen.has(row.id) && seen.add(row.id))
    .slice(0, MAX_RESULTS)
    .map((row) => ({ kind: "document" as const, id: row.id, text: row.text }));
}
