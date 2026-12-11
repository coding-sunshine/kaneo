import { describe, expect, it } from "vite-plus/test";
import { buildBurndown } from "./burndown";
import { fillThroughput, weekStarts } from "./weeks";

const d = (s: string) => new Date(`${s}Z`);

describe("buildBurndown", () => {
  const startsAt = d("2026-12-07T00:00:00");
  const endsAt = d("2026-12-21T00:00:00");

  it("buckets completions by UTC day and runs to now while the cycle is open", () => {
    const rows = buildBurndown({
      startsAt,
      endsAt,
      now: d("2026-12-09T15:00:00"),
      tasks: [
        { completedAt: d("2026-12-07T23:59:59") },
        { completedAt: d("2026-12-09T01:00:00") },
        { completedAt: null },
        { completedAt: null },
      ],
    });
    expect(rows).toEqual([
      { date: "2026-12-07", remaining: 3, completed: 1 },
      { date: "2026-12-08", remaining: 3, completed: 1 },
      { date: "2026-12-09", remaining: 2, completed: 2 },
    ]);
  });

  it("stops at endsAt for an ended cycle and counts earlier completions on day one", () => {
    const rows = buildBurndown({
      startsAt,
      endsAt,
      now: d("2027-01-30T00:00:00"),
      tasks: [{ completedAt: d("2026-12-01T00:00:00") }, { completedAt: null }],
    });
    expect(rows).toHaveLength(14);
    expect(rows[0]).toEqual({ date: "2026-12-07", remaining: 1, completed: 1 });
    expect(rows.at(-1)?.date).toBe("2026-12-20");
  });

  it("returns nothing before the cycle starts and handles no tasks", () => {
    expect(
      buildBurndown({
        startsAt,
        endsAt,
        now: d("2026-12-01T00:00:00"),
        tasks: [],
      }),
    ).toEqual([]);
    const empty = buildBurndown({
      startsAt,
      endsAt,
      now: d("2026-12-07T10:00:00"),
      tasks: [],
    });
    expect(empty).toEqual([{ date: "2026-12-07", remaining: 0, completed: 0 }]);
  });
});

describe("weeks", () => {
  it("lists Monday UTC week starts ending with the current week", () => {
    const starts = weekStarts(d("2026-12-11T10:00:00"), 3);
    expect(starts.map((s) => s.toISOString().slice(0, 10))).toEqual([
      "2026-11-23",
      "2026-11-30",
      "2026-12-07",
    ]);
  });

  it("fills weeks without completions with zero", () => {
    const starts = weekStarts(d("2026-12-11T10:00:00"), 3);
    expect(
      fillThroughput(starts, [{ weekStart: starts[1] as Date, completed: 4 }]),
    ).toEqual([
      { weekStart: starts[0], completed: 0 },
      { weekStart: starts[1] as Date, completed: 4 },
      { weekStart: starts[2], completed: 0 },
    ]);
  });
});
