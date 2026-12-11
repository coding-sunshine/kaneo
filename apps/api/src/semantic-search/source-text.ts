import { sql } from "drizzle-orm";
import {
  activityTable,
  assetTable,
  chatMessageTable,
  documentCommentTable,
  documentTable,
  fileTextTable,
  taskTable,
} from "../database/schema";
import { MAX_SOURCE_CHARS } from "./text-parts";

// The text embedded for each kind of source, and its md5 to tell when the
// source changed. A message or a ticket is cut to what one embedding call
// takes; a document or a file is embedded in parts (`textParts`), up to
// `MAX_SOURCE_CHARS`.
const MAX = sql.raw("8000");
const LONG = sql.raw(String(MAX_SOURCE_CHARS));
export const messageText = sql<string>`left(${chatMessageTable.body}, ${MAX})`;
export const commentText = sql<string>`left(${activityTable.content}, ${MAX})`;
export const documentCommentText = sql<string>`left(${documentCommentTable.content}, ${MAX})`;
export const taskText = sql<string>`left(${taskTable.title} || E'\\n' || coalesce(${taskTable.description}, ''), ${MAX})`;
export const documentText = sql<string>`left(${documentTable.title} || E'\\n' || ${documentTable.content}, ${LONG})`;
export const fileWords = sql<string>`left(${assetTable.filename} || E'\\n' || ${fileTextTable.text}, ${LONG})`;
export const md5 = (text: typeof messageText) => sql<string>`md5(${text})`;
