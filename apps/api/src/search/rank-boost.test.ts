import { describe, expect, it } from "vite-plus/test";
import { boostRanked } from "./rank-boost";
import type { SearchResult } from "./search-result";

const now = new Date("2026-12-11T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
const row = (
  id: string,
  extra: Partial<SearchResult> & Record<string, unknown> = {},
): SearchResult =>
  ({
    id,
    type: "task",
    title: id,
    createdAt: daysAgo(3650),
    relevanceScore: 1,
    ...extra,
  }) as SearchResult;
const score = (rows: SearchResult[], id: string) =>
  rows.find((r) => r.id === id)?.relevanceScore as number;

describe("boostRanked", () => {
  it("lifts an open task over a completed one with the same score", () => {
    const out = boostRanked(
      [row("done", { completedAt: daysAgo(1) }), row("open")],
      { userId: "u", now },
    );
    expect(out.map((r) => r.id)).toEqual(["open", "done"]);
    expect(score(out, "open")).toBeCloseTo(1.15, 5);
    expect(score(out, "done")).toBeCloseTo(1, 5);
  });

  it("treats canceled and archived tasks as closed", () => {
    const out = boostRanked(
      [
        row("c", { canceledAt: daysAgo(1) }),
        row("a", { archivedAt: daysAgo(1) }),
      ],
      { userId: "u", now },
    );
    expect(score(out, "c")).toBeCloseTo(1, 5);
    expect(score(out, "a")).toBeCloseTo(1, 5);
  });

  it("adds a recency factor of 1 + 0.1 * exp(-age/30)", () => {
    const out = boostRanked(
      [row("new", { createdAt: now, type: "document" })],
      {
        userId: "u",
        now,
      },
    );
    expect(score(out, "new")).toBeCloseTo(1.1, 5);
    const old = boostRanked(
      [row("m", { createdAt: daysAgo(30), type: "document" })],
      { userId: "u", now },
    );
    expect(score(old, "m")).toBeCloseTo(1 + 0.1 * Math.exp(-1), 5);
  });

  it("uses a future date as age zero", () => {
    const out = boostRanked(
      [row("f", { createdAt: daysAgo(-5), type: "document" })],
      { userId: "u", now },
    );
    expect(score(out, "f")).toBeCloseTo(1.1, 5);
  });

  it("boosts tasks assigned to the searcher by 1.10", () => {
    const out = boostRanked([row("mine", { userId: "me", completedAt: now })], {
      userId: "me",
      now,
    });
    expect(score(out, "mine")).toBeCloseTo(1.1, 5);
    const other = boostRanked([row("x", { userId: "you", completedAt: now })], {
      userId: "me",
      now,
    });
    expect(score(other, "x")).toBeCloseTo(1, 5);
  });

  it("keeps an exact ticket hit first however the others score", () => {
    const out = boostRanked(
      [
        row("big", { relevanceScore: 9.5 }),
        row("ticket", { relevanceScore: 10, completedAt: now }),
      ],
      { userId: "u", now },
    );
    expect(out[0]?.id).toBe("ticket");
  });

  it("sorts stably on ties and does not mutate the input", () => {
    const input = [row("a"), row("b"), row("c")];
    const copy = [...input];
    const out = boostRanked(input, { userId: "u", now });
    expect(out.map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(input).toEqual(copy);
    expect(input[0]?.relevanceScore).toBe(1);
  });

  it("does not apply task boosts to other kinds", () => {
    const out = boostRanked(
      [row("p", { type: "project", userId: "me", createdAt: daysAgo(3650) })],
      { userId: "me", now },
    );
    expect(score(out, "p")).toBeCloseTo(1, 5);
  });
});
