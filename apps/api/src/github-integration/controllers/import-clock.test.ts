import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { startedAtOnDbClock } from "./import-clock";

const NODE_NOW = Date.parse("2026-11-29T10:00:00.000Z");
const tx = (dbNowMs: number) =>
  ({
    select: () => ({ from: async () => [{ ms: String(dbNowMs) }] }),
  }) as never;

describe("startedAtOnDbClock", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NODE_NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("does not call a link made 3 s before the run new when the database clock is 5 s ahead", async () => {
    const startedAt = new Date(NODE_NOW).toISOString();
    // Made 3 s before the run began, stamped by a database 5 s ahead.
    const linkCreatedAt = NODE_NOW - 3_000 + 5_000;
    const started = await startedAtOnDbClock(tx(NODE_NOW + 5_000), startedAt);
    expect(linkCreatedAt >= started).toBe(false);
    // The old comparison got this wrong.
    expect(linkCreatedAt >= Date.parse(startedAt)).toBe(true);
  });

  it("still counts a link made after the start as new", async () => {
    const startedAt = new Date(NODE_NOW).toISOString();
    const started = await startedAtOnDbClock(tx(NODE_NOW + 5_000), startedAt);
    expect(NODE_NOW + 5_000 + 1_000 >= started).toBe(true);
  });
});
