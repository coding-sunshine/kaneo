import { describe, expect, it } from "vite-plus/test";
import { parseDatePhrase } from "./natural-dates";

// Friday 2026-12-11 15:30 UTC. Weeks start Monday, so this week began 2026-12-07.
const now = new Date("2026-12-11T15:30:00.000Z");
const iso = (d: Date | undefined) => d?.toISOString().slice(0, 10);

function range(phrase: string) {
  const m = parseDatePhrase(phrase.split(" "), now);
  return (
    m && { consumed: m.consumed, since: iso(m.since), until: iso(m.until) }
  );
}

describe("parseDatePhrase", () => {
  it.each([
    ["today", 1, "2026-12-11", "2026-12-12"],
    ["yesterday", 1, "2026-12-10", "2026-12-11"],
    ["last week", 2, "2026-11-30", "2026-12-07"],
    ["this week", 2, "2026-12-07", "2026-12-14"],
    ["since monday", 2, "2026-12-07", undefined],
    ["since friday", 2, "2026-12-11", undefined],
    ["since 2026-12-01", 2, "2026-12-01", undefined],
    ["before friday", 2, undefined, "2026-12-11"],
    ["before 2026-12-05", 2, undefined, "2026-12-05"],
    ["last 7 days", 3, "2026-12-04", undefined],
    ["last 1 day", 3, "2026-12-10", undefined],
  ])("%s", (phrase, consumed, since, until) => {
    expect(range(phrase)).toEqual({ consumed, since, until });
  });

  it("is case-insensitive and only reads the leading words", () => {
    expect(range("Last Week bug")).toMatchObject({ consumed: 2 });
    expect(range("today bug")).toMatchObject({ consumed: 1 });
  });

  it("returns the exact instant for last N days", () => {
    const m = parseDatePhrase(["last", "7", "days"], now);
    expect(m?.since?.toISOString()).toBe("2026-12-04T15:30:00.000Z");
  });

  it("start of the week is Monday when now is a Sunday", () => {
    const sunday = new Date("2026-12-13T10:00:00.000Z");
    const m = parseDatePhrase(["this", "week"], sunday);
    expect(iso(m?.since)).toBe("2026-12-07");
    expect(iso(m?.until)).toBe("2026-12-14");
  });

  it.each([
    "since",
    "since nonsense",
    "since 2026-13-45",
    "before",
    "last",
    "last month",
    "last 0 days",
    "last x days",
    "last 99999 days",
    "this",
    "bug",
    "",
  ])("returns null for %j", (phrase) => {
    expect(parseDatePhrase(phrase.split(" "), now)).toBeNull();
  });
});
