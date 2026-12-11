import type { SearchResult } from "./search-result";
import { tidySnippet } from "./snippet";

/** Reciprocal rank fusion constant. */
export const RRF_K = 60;
/** The query embedding may take this long before keyword results stand alone. */
export const EMBED_TIMEOUT_MS = 3000;
/** A single word never embeds: every new short query would spend the daily AI budget. */
const MIN_WORDS = 2;
/** A query of fewer words than this joins in at `SHORT_QUERY_WEIGHT`. */
const FULL_WEIGHT_WORDS = 3;
const SHORT_QUERY_WEIGHT = 0.5;

export type MeaningKind = "task" | "document" | "comment" | "document_comment";
export type MeaningHit = { kind: MeaningKind; id: string; text: string };

export type MeaningDeps = {
  /** Server has an embedding key, the workspace turned it on, and text may go out. */
  allowed: (workspaceId: string) => Promise<boolean>;
  embed: (texts: string[]) => Promise<number[][]>;
  /** The sources closest in meaning that the reader may open. */
  findChunks: (
    reader: { userId: string; workspaceId: string; mayReadTasks: boolean },
    vector: number[],
    kinds: MeaningKind[],
  ) => Promise<(MeaningHit | { kind: "message"; id: string; text: string })[]>;
  /** Rows for these hits, only those the reader can open and the filters allow. */
  load: (hits: MeaningHit[]) => Promise<SearchResult[]>;
};

const keyOf = (r: Pick<SearchResult, "type" | "id">) => `${r.type}:${r.id}`;

/**
 * Merges two ranked lists by reciprocal rank fusion. An item in both keeps its
 * keyword row; one found only by meaning is marked `matchedIn: "meaning"`.
 * `relevanceScore` becomes the fused score. `meaningWeight` scales what the
 * meaning list adds (a short query trusts it less).
 */
export function fuseRanked(
  keyword: SearchResult[],
  meaning: (SearchResult & { meaningText?: string })[],
  meaningWeight = 1,
): SearchResult[] {
  const fused = new Map<string, { row: SearchResult; score: number }>();
  const add = (row: SearchResult, rank: number, weight = 1) => {
    const key = keyOf(row);
    const part = weight / (RRF_K + rank);
    const held = fused.get(key);
    if (held) held.score += part;
    else fused.set(key, { row, score: part });
  };
  keyword.forEach((row, i) => add(row, i + 1));
  meaning.forEach(({ meaningText, ...row }, i) => {
    if (fused.has(keyOf(row))) return add(row, i + 1, meaningWeight);
    const snippet = tidySnippet(meaningText);
    add(
      { ...row, matchedIn: "meaning", ...(snippet ? { snippet } : {}) },
      i + 1,
      meaningWeight,
    );
  });
  return [...fused.values()]
    .map(({ row, score }, order) => ({ row, score, order }))
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map(({ row, score }) => ({ ...row, relevanceScore: score }));
}

const wordCount = (query: string) => query.split(/\s+/).filter(Boolean).length;

const withTimeout = <T>(work: Promise<T>, ms: number) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timed out after ${ms}ms`)),
      ms,
    );
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });

/**
 * Adds what is close in meaning to the keyword results. A query of 1-2 words
 * joins in at half weight, 3 or more at full weight. Setting off, an empty
 * query, or any failure returns `keyword` unchanged.
 */
export async function addMeaning(
  keyword: SearchResult[],
  input: {
    query: string;
    userId: string;
    workspaceId: string;
    kinds: MeaningKind[];
  },
  deps: MeaningDeps,
): Promise<SearchResult[]> {
  const words = wordCount(input.query);
  if (words < MIN_WORDS || input.kinds.length === 0) return keyword;
  try {
    if (!(await deps.allowed(input.workspaceId))) return keyword;
    const [vector] = await withTimeout(
      deps.embed([input.query]),
      EMBED_TIMEOUT_MS,
    );
    if (!vector) return keyword;
    const found = await deps.findChunks(
      {
        userId: input.userId,
        workspaceId: input.workspaceId,
        mayReadTasks: true,
      },
      vector,
      input.kinds,
    );
    const hits = found.filter(
      (hit): hit is MeaningHit =>
        hit.kind !== "message" && input.kinds.includes(hit.kind),
    );
    if (hits.length === 0) return keyword;
    const rows = await deps.load(hits);
    const textOf = new Map(hits.map((h) => [`${h.kind}:${h.id}`, h.text]));
    // Meaning order, and only what the reader can open after all.
    const rank = new Map(hits.map((h, i) => [`${h.kind}:${h.id}`, i]));
    const meaning = rows
      .filter((row) => rank.has(keyOf(row)))
      .sort((a, b) => (rank.get(keyOf(a)) ?? 0) - (rank.get(keyOf(b)) ?? 0))
      .map((row) => ({ ...row, meaningText: textOf.get(keyOf(row)) }));
    return meaning.length
      ? fuseRanked(
          keyword,
          meaning,
          words < FULL_WEIGHT_WORDS ? SHORT_QUERY_WEIGHT : 1,
        )
      : keyword;
  } catch (error) {
    console.warn(
      "Search by meaning failed; returning keyword results only:",
      error instanceof Error ? error.message : error,
    );
    return keyword;
  }
}
