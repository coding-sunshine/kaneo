import { describe, expect, it, vi } from "vite-plus/test";
import { createQueryVectorCache } from "./query-vector-cache";

describe("query vector cache", () => {
  it("embeds a query once and serves the vector again", async () => {
    const cache = createQueryVectorCache();
    const embed = vi.fn(async () => [1, 2]);
    expect(await cache.get("w", "Login  bug", embed)).toEqual([1, 2]);
    expect(await cache.get("w", "login bug", embed)).toEqual([1, 2]);
    expect(embed).toHaveBeenCalledTimes(1);
  });

  it("keeps workspaces apart", async () => {
    const cache = createQueryVectorCache();
    const embed = vi.fn(async () => [1]);
    await cache.get("a", "q", embed);
    await cache.get("b", "q", embed);
    expect(embed).toHaveBeenCalledTimes(2);
  });

  it("does not keep a failure", async () => {
    const cache = createQueryVectorCache();
    const embed = vi
      .fn<() => Promise<number[]>>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce([3]);
    await expect(cache.get("w", "q", embed)).rejects.toThrow("down");
    expect(await cache.get("w", "q", embed)).toEqual([3]);
  });

  it("evicts the least recently used entry past its size", async () => {
    const cache = createQueryVectorCache({ max: 2 });
    const embed = vi.fn(async () => [1]);
    await cache.get("w", "a", embed);
    await cache.get("w", "b", embed);
    await cache.get("w", "a", embed); // a is now newest
    await cache.get("w", "c", embed); // evicts b
    embed.mockClear();
    await cache.get("w", "a", embed);
    expect(embed).not.toHaveBeenCalled();
    await cache.get("w", "b", embed);
    expect(embed).toHaveBeenCalledTimes(1);
  });

  it("expires an entry after its time to live", async () => {
    vi.useFakeTimers();
    const cache = createQueryVectorCache({ ttlMs: 1000 });
    const embed = vi.fn(async () => [1]);
    await cache.get("w", "q", embed);
    vi.advanceTimersByTime(1500);
    await cache.get("w", "q", embed);
    expect(embed).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("shares one request between two callers at once", async () => {
    const cache = createQueryVectorCache();
    const embed = vi.fn(async () => [1]);
    await Promise.all([cache.get("w", "q", embed), cache.get("w", "q", embed)]);
    expect(embed).toHaveBeenCalledTimes(1);
  });
});
