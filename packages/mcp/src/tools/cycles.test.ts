import { describe, expect, it, vi } from "vite-plus/test";
import { registerCycleTools } from "./cycles.js";

type Handler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ text: string }>;
  structuredContent?: any;
  isError?: boolean;
}>;

function setup(handler: (path: string) => unknown) {
  const tools = new Map<string, { config: any; handler: Handler }>();
  const server = {
    registerTool: (name: string, config: any, h: Handler) =>
      tools.set(name, { config, handler: h }),
  };
  const json = vi.fn(async (path: string) => handler(path));
  registerCycleTools(server as never, { client: { json } as never });
  return { tools, json };
}

const day = 86_400_000;
const iso = (offset: number) =>
  new Date(Date.now() + offset * day).toISOString();
const cycle = (id: string, s: number, e: number, completed = false) => ({
  id,
  projectId: "p1",
  number: 1,
  name: null,
  startsAt: iso(s),
  endsAt: iso(e),
  completedAt: completed ? iso(e) : null,
  progress: { total: 2, started: 1, done: 0 },
  summary: null,
});
const task = (id: string, cycleId: string | null, status = "todo") => ({
  id,
  number: Number(id.slice(1)),
  title: `Task ${id}`,
  status,
  priority: "high",
  assigneeId: null,
  cycleId,
});
const board = (cols: unknown[], totalPages = 1, planned: unknown[] = []) => ({
  data: { columns: cols, archivedTasks: [], plannedTasks: planned },
  pagination: { page: 1, totalPages },
});

describe("cycle tools", () => {
  it("registers three read-only tools with all four annotations", () => {
    const { tools } = setup(() => []);
    expect([...tools.keys()].sort()).toEqual([
      "get_current_cycle",
      "get_cycle",
      "list_cycles",
    ]);
    for (const t of tools.values()) {
      expect(t.config.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
      expect(t.config.outputSchema).toBeDefined();
    }
  });

  it("list_cycles wraps the array as items", async () => {
    const { tools, json } = setup(() => [cycle("c1", -3, 4)]);
    const r = await tools.get("list_cycles")!.handler({ projectId: "p1" });
    expect(json.mock.calls[0][0]).toBe("/api/cycle/project/p1");
    expect(r.structuredContent.items).toHaveLength(1);
    expect(r.structuredContent.items[0].id).toBe("c1");
  });

  it("get_cycle reads one cycle and rejects empty input", async () => {
    const { tools, json } = setup(() => cycle("c1", -3, 4));
    const r = await tools.get("get_cycle")!.handler({ cycleId: "c1" });
    expect(json.mock.calls[0][0]).toBe("/api/cycle/c1");
    expect(r.structuredContent.id).toBe("c1");
    const bad = await tools.get("get_cycle")!.handler({ cycleId: "" });
    expect(bad.isError).toBe(true);
  });

  it("get_current_cycle picks the running cycle and filters its tasks", async () => {
    const { tools } = setup((path) =>
      path.startsWith("/api/cycle/project/")
        ? [
            cycle("old", -20, -10, true),
            cycle("now", -2, 5),
            cycle("next", 5, 12),
          ]
        : board(
            [
              { tasks: [task("t1", "now"), task("t2", "next")] },
              { tasks: [task("t3", "now", "done"), task("t4", null)] },
            ],
            1,
            [task("t5", "now", "planned")],
          ),
    );
    const r = await tools
      .get("get_current_cycle")!
      .handler({ projectId: "p1" });
    expect(r.structuredContent.cycle.id).toBe("now");
    expect(r.structuredContent.tasks.map((t: any) => t.id)).toEqual([
      "t1",
      "t3",
      "t5",
    ]);
    expect(r.structuredContent.tasks[0]).toEqual({
      id: "t1",
      number: 1,
      title: "Task t1",
      status: "todo",
      priority: "high",
      assigneeId: null,
    });
    expect(r.structuredContent.truncated).toBe(false);
  });

  it("get_current_cycle returns cycle null and skips tasks when none runs", async () => {
    const { tools, json } = setup(() => [cycle("next", 5, 12)]);
    const r = await tools
      .get("get_current_cycle")!
      .handler({ projectId: "p1" });
    expect(r.structuredContent).toEqual({
      cycle: null,
      tasks: [],
      truncated: false,
    });
    expect(json).toHaveBeenCalledTimes(1);
  });

  it("get_current_cycle stops at 5 pages and flags truncated", async () => {
    let pages = 0;
    const { tools } = setup((path) => {
      if (path.startsWith("/api/cycle/project/")) return [cycle("now", -1, 5)];
      pages++;
      return board([{ tasks: [task(`t${pages}`, "now")] }], 9);
    });
    const r = await tools
      .get("get_current_cycle")!
      .handler({ projectId: "p1" });
    expect(pages).toBe(5);
    expect(r.structuredContent.tasks).toHaveLength(5);
    expect(r.structuredContent.truncated).toBe(true);
  });

  it("get_current_cycle caps tasks at 100 and flags truncated", async () => {
    const many = Array.from({ length: 120 }, (_, i) => task(`t${i}`, "now"));
    const { tools } = setup((path) =>
      path.startsWith("/api/cycle/project/")
        ? [cycle("now", -1, 5)]
        : board([{ tasks: many }]),
    );
    const r = await tools
      .get("get_current_cycle")!
      .handler({ projectId: "p1" });
    expect(r.structuredContent.tasks).toHaveLength(100);
    expect(r.structuredContent.truncated).toBe(true);
  });

  it("returns an error result when the API fails", async () => {
    const { tools } = setup(() => {
      throw new Error("403 no access");
    });
    const r = await tools.get("list_cycles")!.handler({ projectId: "p1" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("403 no access");
  });
});
