import { type SQLWrapper, sql } from "drizzle-orm";

// English-stemmed twin of fts.ts: the index definitions in schema.ts and the
// stemming queries share these builders so the planner can use the indexes.
// Same `left(.., 100000)` cap as the 'simple' vectors.
const BODY_LIMIT = sql.raw("100000");

const text = (value: SQLWrapper) =>
  sql`to_tsvector('english', left(coalesce(${value}, ''), ${BODY_LIMIT}))`;

export const englishTitleBodyVector = (title: SQLWrapper, body: SQLWrapper) =>
  sql`(setweight(${text(title)}, 'A') || setweight(${text(body)}, 'B'))`;

export const englishBodyVector = text;
