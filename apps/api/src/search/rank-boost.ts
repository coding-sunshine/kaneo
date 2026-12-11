import type { SearchResult } from "./search-result";

/** Fields a task row may carry that the boost reads. All optional. */
export type BoostableResult = SearchResult & {
  completedAt?: Date | null;
  canceledAt?: Date | null;
};

/** The short-id lookup scores its hit 10; nothing else reaches this. */
export const TICKET_PIN_SCORE = 10;
const OPEN_BOOST = 1.15;
const MINE_BOOST = 1.1;
const RECENCY_WEIGHT = 0.1;
const RECENCY_DAYS = 30;
const DAY_MS = 86_400_000;

const isOpenTask = (r: BoostableResult) =>
  r.type === "task" && !r.completedAt && !r.canceledAt && !r.archivedAt;

/**
 * Multiplies `relevanceScore`: open task x1.15, recency 1 + 0.1 * exp(-age/30)
 * on the creation date, task assigned to the searcher x1.10. An exact
 * ticket-id hit stays first. Stable; returns new rows.
 */
export function boostRanked<T extends BoostableResult>(
  results: T[],
  { userId, now }: { userId: string; now: Date },
): T[] {
  return results
    .map((row, order) => {
      const ageDays = Math.max(
        0,
        (now.getTime() - new Date(row.createdAt).getTime()) / DAY_MS,
      );
      let score =
        row.relevanceScore *
        (1 + RECENCY_WEIGHT * Math.exp(-ageDays / RECENCY_DAYS));
      if (isOpenTask(row)) score *= OPEN_BOOST;
      if (row.type === "task" && row.userId === userId) score *= MINE_BOOST;
      const pinned =
        row.type === "task" && row.relevanceScore >= TICKET_PIN_SCORE;
      return { row: { ...row, relevanceScore: score }, order, pinned };
    })
    .sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        b.row.relevanceScore - a.row.relevanceScore ||
        a.order - b.order,
    )
    .map(({ row }) => row);
}
