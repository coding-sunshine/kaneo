import { describe, expect, it, vi } from "vite-plus/test";
import { type RerankDeps, rerankTop } from "./rerank";
import type { SearchResult } from "./search-result";

const row = (id: string, title = `title ${id}`): SearchResult => ({
  id,
  type: "task",
  title,
  description: "d".repeat(500),
  createdAt: new Date("2026-01-01"),
  relevanceScore: 1,
});
const rows = (n: number) => Array.from({ length: n }, (_, i) => row(`t${i}`));
const ids = (r: SearchResult[]) => r.map((x) => x.id);

const deps = (over: Partial<RerankDeps> = {}): RerankDeps => ({
  enabled: true,
  assertBudget: vi.fn(async () => {}),
  complete: vi.fn(async () => ({
    text: JSON.stringify({ ids: [] }),
    promptTokens: 10,
    completionTokens: 5,
  })),
  recordUsage: vi.fn(async () => {}),
  ...over,
});
const reply = (order: unknown) => ({
  text: typeof order === "string" ? order : JSON.stringify({ ids: order }),
  promptTokens: 100,
  completionTokens: 20,
});

describe("rerankTop", () => {
  it("orders by the model, then keeps the rest in keyword order", async () => {
    const d = deps({ complete: vi.fn(async () => reply(["t2", "t0"])) });
    const out = await rerankTop(rows(4), "q", d);
    expect(ids(out)).toEqual(["t2", "t0", "t1", "t3"]);
    expect(d.recordUsage).toHaveBeenCalledTimes(1);
    expect(d.assertBudget).toHaveBeenCalledTimes(1);
  });

  it("sends only the top 30 with title and a 300 char snippet", async () => {
    const complete = vi.fn(async () => reply([]));
    await rerankTop(rows(40), "find me", deps({ complete }));
    const arg = JSON.stringify((complete.mock.calls[0] as unknown[])[0]);
    expect(arg).toContain("t29");
    expect(arg).not.toContain("t30");
    expect(arg).toContain("find me");
    expect(arg).not.toContain("d".repeat(301));
  });

  it("leaves results past the top 30 after the reranked ones", async () => {
    const d = deps({ complete: vi.fn(async () => reply(["t5"])) });
    const out = await rerankTop(rows(35), "q", d);
    expect(out[0]?.id).toBe("t5");
    expect(ids(out).slice(-5)).toEqual(["t30", "t31", "t32", "t33", "t34"]);
    expect(out).toHaveLength(35);
  });

  it("ignores unknown ids and never adds a row it was not given", async () => {
    const d = deps({
      complete: vi.fn(async () => reply(["secret", "t1", "t1", "t0"])),
    });
    const out = await rerankTop(rows(3), "q", d);
    expect(ids(out)).toEqual(["t1", "t0", "t2"]);
  });

  it("returns the input on timeout", async () => {
    const input = rows(3);
    const d = deps({
      timeoutMs: 20,
      complete: vi.fn(() => new Promise<never>(() => {})),
    });
    const out = await rerankTop(input, "q", d);
    expect(out).toBe(input);
    expect(d.recordUsage).not.toHaveBeenCalled();
  });

  it("returns the input when the budget check throws, without calling the model", async () => {
    const input = rows(3);
    const d = deps({
      assertBudget: vi.fn(async () => {
        throw new Error("over budget");
      }),
    });
    expect(await rerankTop(input, "q", d)).toBe(input);
    expect(d.complete).not.toHaveBeenCalled();
  });

  it("returns the input when disabled", async () => {
    const input = rows(3);
    const d = deps({ enabled: false });
    expect(await rerankTop(input, "q", d)).toBe(input);
    expect(d.complete).not.toHaveBeenCalled();
    expect(d.assertBudget).not.toHaveBeenCalled();
  });

  it.each([
    "not json",
    "{}",
    JSON.stringify({ ids: "t1" }),
    JSON.stringify({ ids: [1, null] }),
    "null",
  ])("returns the input on garbage output %s", async (text) => {
    const input = rows(3);
    const d = deps({ complete: vi.fn(async () => reply(text)) });
    expect(ids(await rerankTop(input, "q", d))).toEqual(ids(input));
  });

  it("accepts output wrapped in a code fence", async () => {
    const d = deps({
      complete: vi.fn(async () => reply('```json\n{"ids":["t1"]}\n```')),
    });
    expect(ids(await rerankTop(rows(2), "q", d))).toEqual(["t1", "t0"]);
  });

  it("returns the input when the model call throws, and logs no content", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const input = rows(2);
    const d = deps({
      complete: vi.fn(async () => {
        throw new Error("boom secret-query");
      }),
    });
    expect(await rerankTop(input, "secret-query", d)).toBe(input);
    const logged = JSON.stringify(warn.mock.calls);
    expect(warn).toHaveBeenCalled();
    expect(logged).not.toContain("secret-query");
    expect(logged).not.toContain("title t0");
    warn.mockRestore();
  });

  it("returns the input for fewer than two results without a call", async () => {
    const d = deps();
    const input = rows(1);
    expect(await rerankTop(input, "q", d)).toBe(input);
    expect(d.complete).not.toHaveBeenCalled();
  });
});
