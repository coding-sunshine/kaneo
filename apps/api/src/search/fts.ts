import { and, desc, or, type SQL, type SQLWrapper, sql } from "drizzle-orm";

// Postgres full-text search over expression GIN indexes (no stored columns, so
// adding them never rewrites a table). The index expressions in schema.ts and
// the ones in the search queries are built here, so they stay identical, which
// is what lets the planner use the index. `left(.., 100000)` keeps one huge body
// under the 1MB tsvector limit. 'simple' means no stemming or stop words, so a
// prefix like `deplo` matches `deploy` and `deployment` alike.
const BODY_LIMIT = sql.raw("100000");

const text = (value: SQLWrapper) =>
  sql`to_tsvector('simple', left(coalesce(${value}, ''), ${BODY_LIMIT}))`;

// Title weighs more than body: A vs B in ts_rank.
export const titleBodyVector = (title: SQLWrapper, body: SQLWrapper) =>
  sql`(setweight(${text(title)}, 'A') || setweight(${text(body)}, 'B'))`;

export const bodyVector = text;

// `any` is the any-word form of the same words (joined by `|`), set when the
// query has two or more words. It is a valid FtsQuery itself, so `ftsMatch` and
// `fileWordsMatch` accept it unchanged.
export type FtsQuery = {
  word: string;
  prefix: string;
  any?: AnyWordQuery | null;
  /** Quoted phrases from the query; each must appear in order, ANDed in. */
  phrases?: string[];
};
export type AnyWordQuery = FtsQuery & { tokens: string[] };

// Words that match nearly every row; left out of the any-word pass.
const STOP_WORDS = new Set(
  "the and for with that this from are was has have not but you all any can our its into about what when where which who how why show find get give list me my".split(
    " ",
  ),
);

const MAX_PHRASES = 4;

// A query under 3 characters, or one with no word characters, is too short to
// rank; the caller keeps the `ilike` path for those. Tokens only hold letters
// and digits, so quoting them into a tsquery needs no escaping.
export function buildFtsQuery(
  raw: string,
  phrases: string[] = [],
): FtsQuery | null {
  if (raw.trim().length < 3) return null;
  const tokens = raw
    .normalize("NFKC")
    .match(/[\p{L}\p{N}]+/gu)
    ?.slice(0, 16);
  if (!tokens?.length) return null;
  const anyTokens = tokens.filter(
    (t) => t.length >= 3 && !STOP_WORDS.has(t.toLowerCase()),
  );
  const kept = phrases
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(0, MAX_PHRASES);
  return {
    word: tokens.map((t) => `'${t}'`).join(" & "),
    prefix: tokens.map((t) => `'${t}':*`).join(" & "),
    phrases: kept,
    any:
      anyTokens.length > 1
        ? {
            word: anyTokens.map((t) => `'${t}'`).join(" | "),
            prefix: anyTokens.map((t) => `'${t}':*`).join(" | "),
            tokens: anyTokens,
            phrases: kept,
          }
        : null,
  };
}

// match: every word present (prefix allowed), or, when the caller passes the
// english-stemmed vector of the same text, every word present after stemming
// ("attaching" finds "attachment"); quoted phrases must hold in either case.
// score: 3-4 when whole words all match, 1-2 when only as prefixes or stems;
// callers add their own exact-match tier.
export function ftsMatch(
  vector: SQLWrapper,
  q: FtsQuery,
  english?: SQLWrapper,
  // For a partial english index: the condition its WHERE clause holds, so the
  // planner can use it for the stem branch.
  stemGate?: SQL,
) {
  const prefix = sql`to_tsquery('simple', ${q.prefix})`;
  const word = sql`to_tsquery('simple', ${q.word})`;
  const stem = sql`to_tsquery('english', ${q.word})`;
  const phrases = (q.phrases ?? []).map(
    (p) => sql<boolean>`${vector} @@ phraseto_tsquery('simple', ${p})`,
  );
  const words = english
    ? or(sql`${vector} @@ ${prefix}`, and(stemGate, sql`${english} @@ ${stem}`))
    : sql`${vector} @@ ${prefix}`;
  const prefixRank = english
    ? sql`greatest(ts_rank(${vector}, ${prefix}, 32), ts_rank(${english}, ${stem}, 32))`
    : sql`ts_rank(${vector}, ${prefix}, 32)`;
  return {
    match: sql<boolean>`${and(words, ...phrases)}`,
    // ts_rank normalization 32 maps the rank into [0, 1).
    score: (wholeWordBase: number) =>
      sql<number>`CASE WHEN ${vector} @@ ${word} THEN ${wholeWordBase} + ts_rank(${vector}, ${word}, 32) ELSE ${wholeWordBase - 2} + ${prefixRank} END`,
  };
}

// Second pass for a sentence query: any word (prefix or stem) matches. Rows are
// ordered by how many of the words they hold, then ts_rank. `score` is the
// share of words matched, under 1 because the every-word pass found the rest.
export function anyWordMatch(
  vector: SQLWrapper,
  any: AnyWordQuery,
  english?: SQLWrapper,
) {
  const matched = sql<number>`(${sql.join(
    any.tokens.map((t) => {
      const simple = sql`${vector} @@ to_tsquery('simple', ${`'${t}':*`})`;
      return english
        ? sql`(${simple} OR ${english} @@ to_tsquery('english', ${`'${t}'`}))::int`
        : sql`(${simple})::int`;
    }),
    sql` + `,
  )})`;
  return {
    match: ftsMatch(vector, any, english).match,
    score: sql<number>`${matched}::float / ${any.tokens.length}`,
    order: [
      desc(matched),
      desc(sql`ts_rank(${vector}, to_tsquery('simple', ${any.prefix}), 32)`),
    ],
  };
}

// The every-word rows come first, unchanged. Only when they leave room under
// the limit does `second` run, for the rest, skipping the ids already found.
export async function fillWithAnyWord<T extends { id: string }>(
  first: T[],
  limit: number,
  q: FtsQuery | null,
  second: (any: AnyWordQuery, exclude: string[], room: number) => Promise<T[]>,
): Promise<T[]> {
  if (!q?.any || first.length >= limit) return first;
  const more = await second(
    q.any,
    first.map((row) => row.id),
    limit - first.length,
  );
  return [...first, ...more];
}
