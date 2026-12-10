import { type SQLWrapper, sql } from "drizzle-orm";
import { bodyVector, type FtsQuery, ftsMatch } from "./fts";

const words = bodyVector(sql`words.text`);

/** A file of this document holds every word of the query. */
export const fileWordsMatch = (documentId: SQLWrapper, query: FtsQuery) =>
  sql<boolean>`EXISTS (
    SELECT 1 FROM asset AS held
    JOIN file_text AS words ON words.asset_id = held.id
    WHERE held.document_id = ${documentId}
      AND words.status = 'read'
      AND ${ftsMatch(words, query).match}
  )`;

/** This file's kept words hold every word of the query. */
export const assetWordsMatch = (assetId: SQLWrapper, query: FtsQuery) =>
  sql<boolean>`EXISTS (
    SELECT 1 FROM file_text AS words
    WHERE words.asset_id = ${assetId}
      AND words.status = 'read'
      AND ${ftsMatch(words, query).match}
  )`;

/** A file attached to this task holds every word of the query. */
export const taskFileWordsMatch = (taskId: SQLWrapper, query: FtsQuery) =>
  sql<boolean>`EXISTS (
    SELECT 1 FROM asset AS held
    JOIN file_text AS words ON words.asset_id = held.id
    WHERE held.task_id = ${taskId}
      AND words.status = 'read'
      AND ${ftsMatch(words, query).match}
  )`;
