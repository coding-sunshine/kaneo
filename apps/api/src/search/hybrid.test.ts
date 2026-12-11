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

  it("runs meaning for a short query at half weight", async () => {
    const d = deps();
    const keyword = [row("a"), row("b")];
    const out = await addMeaning(keyword, { ...input, query: "login bug" }, d);
    expect(d.embed).toHaveBeenCalledTimes(1);
    // b is in both lists (keyword rank 2, meaning rank 2): half the meaning part.
    expect(out.find((r) => r.id === "b")?.relevanceScore).toBeCloseTo(
      1 / (RRF_K + 2) + 0.5 / (RRF_K + 2),
    );
    expect(out.find((r) => r.id === "c")?.relevanceScore).toBeCloseTo(
      0.5 / (RRF_K + 1),
    );
    const full = await addMeaning(keyword, input, deps());
    expect(full.find((r) => r.id === "b")?.relevanceScore).toBeCloseTo(
      2 / (RRF_K + 2),
    );
  });

  it("stays keyword-only and never embeds for a single word", async () => {
    const d = deps();
    const keyword = [row("a")];
    expect(await addMeaning(keyword, { ...input, query: "login" }, d)).toBe(
      keyword,
    );
    expect(d.embed).not.toHaveBeenCalled();
  });

  it("stays keyword-only for an empty query", async () => {
    const d = deps();
    const keyword = [row("a")];
    expect(await addMeaning(keyword, { ...input, query: "  " }, d)).toBe(
      keyword,
    );
    expect(d.allowed).not.toHaveBeenCalled();
  });

  it("hands the kinds asked for to findChunks and keeps comment hits", async () => {
    const d = deps({
      findChunks: vi.fn(async () => [
        { kind: "comment" as const, id: "k", text: "went down" },
        { kind: "document_comment" as const, id: "dc", text: "rollback" },
      ]),
    });
    const out = await addMeaning(
      [row("a")],
      { ...input, kinds: ["task", "comment", "document_comment"] },
      d,
    );
    expect(d.findChunks).toHaveBeenCalledWith(
      expect.anything(),
      [1, 0],
      ["task", "comment", "document_comment"],
    );
    expect(out.map((r) => `${r.type}:${r.id}`)).toEqual([
      "task:a",
      "comment:k",
      "document_comment:dc",
    ]);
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
