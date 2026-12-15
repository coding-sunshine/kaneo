import { beforeEach, describe, expect, it } from "vite-plus/test";
import {
  isBackedOff,
  recordFailure,
  recordSuccess,
  resetAskEmailBackoff,
} from "./ask-email-backoff";

const now = new Date("2026-01-05T10:00:00.000Z");
const later = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

describe("ask email backoff", () => {
  beforeEach(resetAskEmailBackoff);

  it("waits 5, then 15, then 60 minutes, and stays at 60", () => {
    for (const wait of [5, 15, 60, 60]) {
      recordFailure("a", now);
      expect(isBackedOff("a", later(wait - 1))).toBe(true);
      expect(isBackedOff("a", later(wait))).toBe(false);
    }
  });

  it("is per person and resets on success", () => {
    recordFailure("a", now);
    recordFailure("a", now);
    expect(isBackedOff("b", now)).toBe(false);
    recordSuccess("a");
    expect(isBackedOff("a", now)).toBe(false);
    recordFailure("a", now);
    expect(isBackedOff("a", later(5))).toBe(false);
  });
});
