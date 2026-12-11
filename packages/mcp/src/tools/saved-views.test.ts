import { describe, expect, it, vi } from "vite-plus/test";
import { registerSavedViewTools } from "./saved-views.js";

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
  registerSavedViewTools(server as never, { client: { json } as never });
  return { tools, json };
}

const t = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: id,
  status: "todo",
  priority: "low",
  userId: null,
  assigneeId: null,
  dueDate: null,
  cycleId: null,
  labels: [],
  ...extra,
});
const board = (tasks: unknown[], totalPages = 1, planned: unknown[] = []) => ({
  data: {
    columns: [
      { id: "todo", isFinal: false, tasks },
      { id: "done", isFinal: true, tasks: [] },
    ],
    plannedTasks: planned,
  },
  pagination: { totalPages },
});
const view = (filters: unknown, projectId: string | null = "p1") => ({
  id: "v1",
  name: "My view",
  projectId,
  filters,
});

describe("saved view tools", () => {
  it("registers two read-only tools with all four annotations", () => {
    const { tools } = setup(() => []);
    expect([...tools.keys()].sort()).toEqual([
      "list_saved_views",
      "run_saved_view",
    ]);
    for (const tool of tools.values()) {
      expect(tool.config.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
    }
  });

  it("list_saved_views wraps the array", async () => {
    const { tools, json } = setup(() => [{ id: "v1" }]);
    const r = await tools
      .get("list_saved_views")!
      .handler({ workspaceId: "w1" });
    expect(json.mock.calls[0][0]).toBe("/api/view/workspace/w1");
    expect(r.structuredContent).toEqual({ items: [{ id: "v1" }] });
  });

  it("run_saved_view filters the board and reports applied and ignored keys", async () => {
    const { tools } = setup((p) =>
      p.startsWith("/api/view/")
        ? view({ priority: ["high"], estimate: ["3"] })
        : board([t("a", { priority: "high" }), t("b")]),
    );
    const r = await tools
      .get("run_saved_view")!
      .handler({ workspaceId: "w1", viewId: "v1" });
    expect(r.structuredContent.view).toEqual({ id: "v1", name: "My view" });
    expect(r.structuredContent.tasks.map((x: any) => x.id)).toEqual(["a"]);
    expect(r.structuredContent.appliedFilters).toEqual(["priority"]);
    expect(r.structuredContent.ignoredFilters).toEqual(["estimate"]);
    expect(r.structuredContent.truncated).toBe(false);
  });

  it("matches the assignee through assigneeId when userId is absent", async () => {
    const { tools } = setup((p) =>
      p.startsWith("/api/view/")
        ? view({ assignee: ["u1"] })
        : board([
            t("a", { userId: undefined, assigneeId: "u1" }),
            t("b", { userId: "u2" }),
          ]),
    );
    const r = await tools
      .get("run_saved_view")!
      .handler({ workspaceId: "w1", viewId: "v1" });
    expect(r.structuredContent.tasks.map((x: any) => x.id)).toEqual(["a"]);
  });

  it("workspace views return no tasks and say to run per team", async () => {
    const { tools, json } = setup(() => view({ status: ["todo"] }, null));
    const r = await tools
      .get("run_saved_view")!
      .handler({ workspaceId: "w1", viewId: "v1" });
    expect(r.structuredContent.tasks).toEqual([]);
    expect(r.structuredContent.ignoredFilters).toContain(
      "workspace view: run per team",
    );
    expect(json).toHaveBeenCalledTimes(1);
  });

  it("blocked filter uses open blockers from the project's relations", async () => {
    const { tools } = setup((p) => {
      if (p.startsWith("/api/view/")) return view({ blocked: true });
      if (p.startsWith("/api/task-relation/"))
        return [
          { sourceTaskId: "a", targetTaskId: "b", relationType: "blocks" },
          { sourceTaskId: "gone", targetTaskId: "c", relationType: "blocks" },
        ];
      return board([t("a"), t("b"), t("c")]);
    });
    const r = await tools
      .get("run_saved_view")!
      .handler({ workspaceId: "w1", viewId: "v1" });
    expect(r.structuredContent.tasks.map((x: any) => x.id)).toEqual(["b"]);
  });

  it("marks truncated when the board has more than 5 pages", async () => {
    const { tools, json } = setup((p) =>
      p.startsWith("/api/view/") ? view({}) : board([t("a")], 9),
    );
    const r = await tools
      .get("run_saved_view")!
      .handler({ workspaceId: "w1", viewId: "v1" });
    expect(r.structuredContent.truncated).toBe(true);
    expect(json).toHaveBeenCalledTimes(1 + 5);
  });

  it("pages matching tasks 50 at a time", async () => {
    const many = Array.from({ length: 60 }, (_, i) => t(`t${i}`));
    const { tools } = setup((p) =>
      p.startsWith("/api/view/") ? view({}) : board(many),
    );
    const run = tools.get("run_saved_view")!;
    const p1 = await run.handler({ workspaceId: "w1", viewId: "v1" });
    expect(p1.structuredContent.tasks).toHaveLength(50);
    expect(p1.structuredContent.truncated).toBe(true);
    const p2 = await run.handler({ workspaceId: "w1", viewId: "v1", page: 2 });
    expect(p2.structuredContent.tasks).toHaveLength(10);
    expect(p2.structuredContent.truncated).toBe(false);
  });

  it("turns an API error into an error result", async () => {
    const { tools } = setup(() => {
      throw new Error("404 not found");
    });
    const r = await tools
      .get("run_saved_view")!
      .handler({ workspaceId: "w1", viewId: "nope" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("404 not found");
  });
});
