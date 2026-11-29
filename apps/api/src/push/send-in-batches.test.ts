import { describe, expect, it } from "vite-plus/test";
import { sendInBatches } from "./send-in-batches";

describe("sendInBatches", () => {
  it("runs at most the batch size at once and covers every item", async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    const items = Array.from({ length: 45 }, (_, i) => i);
    await sendInBatches(items, 20, async (item) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 2));
      running -= 1;
      done.push(item);
    });
    expect(peak).toBe(20);
    expect(done.sort((a, b) => a - b)).toEqual(items);
  });
});
