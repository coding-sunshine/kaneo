import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  addMeaning,
  fuseRanked,
  type MeaningDeps,
  type MeaningHit,
  RRF_K,
} from "./hybrid";
import type { SearchResult } from "./search-result";

const row = (
  id: string,
  type: SearchResult["type"] = "task",
): SearchResult => ({
  id,
  type,
  title: id,
  createdAt: new Date(0),
  relevanceScore: 1,
});

const input = {
  query: "why did login break",
  userId: "u",
  workspaceId: "w",
  kinds: ["task", "document"] as ("task" | "document")[],
};

const deps = (over: Partial<MeaningDeps> = {}): MeaningDeps => ({
  allowed: vi.fn(async () => true),
  embed: vi.fn(async () => [[1, 0]]),
  findChunks: vi.fn(async () => [
    {
      kind: "task" as const,
      id: "c",
      text: "<p>Login   broke after the deploy</p>",
    },
    { kind: "task" as const, id: "b", text: "other" },
  ]),
  load: vi.fn(async (hits: MeaningHit[]) => hits.map((h) => row(h.id, h.kind))),
  ...over,
});

afterEach(() => vi.restoreAllMocks());

describe("fuseRanked", () => {
  it("orders by summed reciprocal rank and marks meaning-only items", () => {
    const out = fuseRanked(
      [row("a"), row("b")],
      [{ ...row("c"), meaningText: "Login broke" }, row("b")],
    );
    expect(out.map((r) => r.id)).toEqual(["b", "a", "c"]);
    expect(out[0]?.relevanceScore).toBeCloseTo(
      1 / (RRF_K + 2) + 1 / (RRF_K + 2),
    );
    expect(out[0]?.matchedIn).toBeUndefined();
    expect(out[2]).toMatchObject({
      matchedIn: "meaning",
      snippet: "Login broke",
    });
  });
});

describe("addMeaning", () => {
  it("adds a meaning-only hit with a tidy snippet", async () => {
    const out = await addMeaning([row("a")], input, deps());
    expect(out.map((r) => r.id)).toEqual(["a", "c", "b"]);
    expect(out[1]).toMatchObject({
      matchedIn: "meaning",
      snippet: "Login broke after the deploy",
    });
  });

  it("is keyword-only and never embeds when the setting is off", async () => {
    const d = deps({ allowed: vi.fn(async () => false) });
    const keyword = [row("a")];
    expect(await addMeaning(keyword, input, d)).toBe(keyword);
    expect(d.embed).not.toHaveBeenCalled();
  });

  it("is keyword-only for a query of fewer than 3 words", async () => {
    const d = deps();
    const keyword = [row("a")];
    expect(await addMeaning(keyword, { ...input, query: "login bug" }, d)).toBe(
      keyword,
    );
    expect(d.allowed).not.toHaveBeenCalled();
    expect(d.embed).not.toHaveBeenCalled();
  });

  it("is keyword-only and warns when embedding fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const keyword = [row("a")];
    const out = await addMeaning(
      keyword,
      input,
      deps({
        embed: vi.fn(async () => {
          throw new Error("down");
        }),
      }),
    );
    expect(out).toBe(keyword);
    expect(warn).toHaveBeenCalled();
  });

  it("gives up on a slow embedding after the cap", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const keyword = [row("a")];
    const pending = addMeaning(
      keyword,
      input,
      deps({ embed: () => new Promise(() => {}) }),
    );
    await vi.advanceTimersByTimeAsync(3100);
    expect(await pending).toBe(keyword);
    vi.useRealTimers();
  });

  it("drops a hit the reader cannot open", async () => {
    const out = await addMeaning(
      [row("a")],
      input,
      deps({ load: vi.fn(async () => [row("b")]) }),
    );
    expect(out.map((r) => r.id).sort()).toEqual(["a", "b"]);
    expect(out.find((r) => r.id === "c")).toBeUndefined();
  });

  it("ignores message hits and kinds not asked for", async () => {
    const keyword = [row("a")];
    const out = await addMeaning(
      keyword,
      { ...input, kinds: ["document"] },
      deps({
        findChunks: vi.fn(async () => [
          { kind: "message" as const, id: "m", text: "x" },
          { kind: "task" as const, id: "t", text: "x" },
        ]),
      }),
    );
    expect(out).toBe(keyword);
  });
});
