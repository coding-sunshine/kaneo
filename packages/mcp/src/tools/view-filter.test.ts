import { describe, expect, it } from "vite-plus/test";
import {
  type ViewTask,
  blockedTaskIds,
  filterTasks,
  parseViewFilters,
} from "./view-filter.js";

// Wednesday 2026-12-09, local time. Weeks start on Sunday, the web default.
const today = new Date(2026, 11, 9, 12);
const day = (d: number, h = 9) => new Date(2026, 11, d, h).toISOString();

const task = (id: string, extra: Partial<ViewTask> = {}): ViewTask => ({
  id,
  title: id,
  status: "todo",
  priority: "medium",
  userId: null,
  dueDate: null,
  cycleId: null,
  labels: [],
  ...extra,
});

const run = (
  raw: unknown,
  tasks: ViewTask[],
  blocked: ReadonlySet<string> = new Set(),
) => {
  const parsed = parseViewFilters(raw);
  return {
    ...parsed,
    ids: filterTasks(tasks, parsed.filters, {
      today,
      blockedTaskIds: blocked,
    }).map((t) => t.id),
  };
};

describe("parseViewFilters", () => {
  it("lists applied and ignored keys, never dropping one silently", () => {
    const r = parseViewFilters({
      status: ["todo"],
      estimate: ["3"],
      statusAge: ["todo:3"],
      createdAt: ["olderThan:5"],
      startDate: ["noDate"],
      workProject: ["p1"],
      customFields: { size: ["L"] },
      matchAny: true,
    });
    expect(r.applied).toEqual(["status"]);
    expect(r.ignored.sort()).toEqual(
      [
        "createdAt",
        "customFields",
        "estimate",
        "startDate",
        "statusAge",
        "workProject",
      ].sort(),
    );
  });

  it("tolerates junk and empty arrays", () => {
    expect(parseViewFilters("junk").applied).toEqual([]);
    expect(parseViewFilters({ status: [], priority: null }).applied).toEqual(
      [],
    );
    expect(parseViewFilters({ workable: "yes" }).applied).toEqual([]);
  });

  it("keeps booleans only when true", () => {
    expect(parseViewFilters({ workable: true, blocked: true }).applied).toEqual(
      ["workable", "blocked"],
    );
  });
});

describe("filterTasks", () => {
  it("matches status, priority, assignee, cycle and labels (all must pass)", () => {
    const tasks = [
      task("a", { status: "todo", priority: "high", userId: "u1" }),
      task("b", { status: "done", priority: "high", userId: "u1" }),
      task("c", {
        status: "todo",
        priority: "low",
        userId: "u1",
        cycleId: "c1",
      }),
      task("d", { labels: [{ id: "l1", name: "bug" }] }),
    ];
    expect(run({ status: ["todo"], priority: ["high"] }, tasks).ids).toEqual([
      "a",
    ]);
    expect(run({ assignee: ["u1"] }, tasks).ids).toEqual(["a", "b", "c"]);
    expect(run({ cycle: ["c1"] }, tasks).ids).toEqual(["c"]);
    expect(run({ labels: ["l1"] }, tasks).ids).toEqual(["d"]);
  });

  it("negates a subject", () => {
    const tasks = [
      task("a", { status: "todo" }),
      task("b", { status: "done" }),
    ];
    expect(run({ status: ["done"], negated: ["status"] }, tasks).ids).toEqual([
      "a",
    ]);
  });

  it("matchAny passes a task that meets one active filter", () => {
    const tasks = [
      task("a", { status: "todo", priority: "low" }),
      task("b", { status: "done", priority: "high" }),
      task("c", { status: "done", priority: "low" }),
    ];
    expect(
      run({ status: ["todo"], priority: ["high"], matchAny: true }, tasks).ids,
    ).toEqual(["a", "b"]);
    expect(run({ status: ["todo"], priority: ["high"] }, tasks).ids).toEqual(
      [],
    );
  });

  it("ignored keys do not count as active filters under matchAny", () => {
    const tasks = [task("a"), task("b", { status: "done" })];
    expect(
      run({ status: ["done"], estimate: ["3"], matchAny: true }, tasks).ids,
    ).toEqual(["b"]);
  });

  it("returns everything when nothing is applied", () => {
    expect(run({ estimate: ["3"] }, [task("a"), task("b")]).ids).toEqual([
      "a",
      "b",
    ]);
  });

  describe("dueDate", () => {
    const tasks = [
      task("none"),
      task("past", { dueDate: day(1) }),
      task("today", { dueDate: day(9, 18) }),
      task("thisweek", { dueDate: day(12) }),
      task("nextweek", { dueDate: day(16) }),
      task("later", { dueDate: day(28) }),
    ];
    it("dueThisWeek and dueNextWeek use Sunday-start weeks", () => {
      expect(run({ dueDate: ["dueThisWeek"] }, tasks).ids).toEqual([
        "today",
        "thisweek",
      ]);
      expect(run({ dueDate: ["dueNextWeek"] }, tasks).ids).toEqual([
        "nextweek",
      ]);
    });
    it("noDueDate matches only tasks without one", () => {
      expect(run({ dueDate: ["noDueDate"] }, tasks).ids).toEqual(["none"]);
    });
    it("a task without a date never matches a positive date filter", () => {
      expect(run({ dueDate: ["dueThisWeek"] }, [task("none")]).ids).toEqual([]);
    });
    it("a negated date filter does not match a task without a date", () => {
      expect(
        run({ dueDate: ["dueThisWeek"], negated: ["dueDate"] }, [task("none")])
          .ids,
      ).toEqual([]);
    });
    it("overdue, today, week", () => {
      expect(run({ dueDate: ["overdue"] }, tasks).ids).toEqual(["past"]);
      expect(run({ dueDate: ["today"] }, tasks).ids).toEqual(["today"]);
      expect(run({ dueDate: ["week"] }, tasks).ids).toEqual([
        "today",
        "thisweek",
      ]);
    });
    it("date conditions", () => {
      expect(run({ dueDate: ["exact:2026-12-12"] }, tasks).ids).toEqual([
        "thisweek",
      ]);
      expect(
        run({ dueDate: ["range:2026-12-09:2026-12-16"] }, tasks).ids,
      ).toEqual(["today", "thisweek", "nextweek"]);
      expect(run({ dueDate: ["before:2026-12-09"] }, tasks).ids).toEqual([
        "past",
      ]);
      expect(run({ dueDate: ["after:2026-12-16"] }, tasks).ids).toEqual([
        "later",
      ]);
    });
  });

  it("workable hides blocked tasks, blocked keeps only them", () => {
    const tasks = [task("a"), task("b")];
    const blocked = new Set(["b"]);
    expect(run({ workable: true }, tasks, blocked).ids).toEqual(["a"]);
    expect(run({ blocked: true }, tasks, blocked).ids).toEqual(["b"]);
  });
});

describe("blockedTaskIds", () => {
  it("a task is blocked only by an open blocker", () => {
    const set = blockedTaskIds(new Set(["open1", "x"]), [
      { sourceTaskId: "open1", targetTaskId: "x", relationType: "blocks" },
      { sourceTaskId: "closed", targetTaskId: "y", relationType: "blocks" },
      { sourceTaskId: "open1", targetTaskId: "z", relationType: "related" },
      { sourceTaskId: "open1", targetTaskId: "open1", relationType: "blocks" },
    ]);
    expect([...set]).toEqual(["x"]);
  });
});
