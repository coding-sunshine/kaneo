import { type SQLWrapper, sql } from "drizzle-orm";
import db from "../database";

// Typo tolerance for task titles and ticket keys. Title typos use pg_trgm
// word similarity through `<%`, which the trigram index on task.title serves.
// 0.45 rather than the default 0.6: a transposed long word ("onbaording") scores 0.47.
// `word_similarity` rather than whole-string `similarity`: a short typo scored
// against a long title would otherwise never pass.
export const TYPO_SIMILARITY = 0.45;

// Typo hits sit below every full-text hit: any-word fill scores are at least
// 1/16, so title typos stay at or under 0.05 and key typos at 0.04.
export const TYPO_KEY_SCORE = 0.04;
const TYPO_TITLE_WEIGHT = 0.05;

let trgmKnown: { present: boolean; at: number } | null = null;
const ABSENT_RECHECK_MS = 60_000;

/** pg_trgm is installed and the title index exists; the migration skips both where the role cannot create the extension. */
export async function hasTrgm(): Promise<boolean> {
  if (
    trgmKnown &&
    (trgmKnown.present || Date.now() - trgmKnown.at < ABSENT_RECHECK_MS)
  )
    return trgmKnown.present;
  const { rows } = await db.execute<{ present: boolean }>(
    sql`select (exists (select 1 from pg_extension where extname = 'pg_trgm') and exists (select 1 from pg_indexes where indexname = 'task_title_trgm_idx')) as present`,
  );
  trgmKnown = { present: Boolean(rows[0]?.present), at: Date.now() };
  return trgmKnown.present;
}

/** Title is close to the query; run it inside `withTypoThreshold`. */
export const typoTitleMatch = (title: SQLWrapper, query: string) =>
  sql<boolean>`${query} <% ${title}`;

export const typoTitleScore = (title: SQLWrapper, query: string) =>
  sql<number>`word_similarity(${query}, ${title}) * ${TYPO_TITLE_WEIGHT}`;

type Executor = Pick<typeof db, "select" | "execute">;

/** Runs `fn` with the word-similarity threshold set for this query only. */
export function withTypoThreshold<T>(fn: (tx: Executor) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('pg_trgm.word_similarity_threshold', ${String(TYPO_SIMILARITY)}, true)`,
    );
    return fn(tx);
  });
}

/** One substitution, insertion, deletion or adjacent swap apart; equal is not. */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) {
    return (
      a.slice(i + 1) === b.slice(i + 1) ||
      (a[i] === b[i + 1] &&
        a[i + 1] === b[i] &&
        a.slice(i + 2) === b.slice(i + 2))
    );
  }
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  return long.slice(i + 1) === short.slice(i);
}

/** Project keys one edit from the typed key. A one-letter key is skipped: every key is close to it. */
export function similarKeys(typed: string, keys: string[]): string[] {
  const t = typed.toLowerCase();
  if (t.length < 2) return [];
  return keys.filter((k) => withinOneEdit(t, k.toLowerCase()));
}
