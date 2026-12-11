import { describe, expect, it, vi } from "vite-plus/test";
import { registerAnalyticsTools } from "./analytics.js";

type Handler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ text: string }>;
  structuredContent?: any;
  isError?: boolean;
}>;

function setup(
  respond: (path: string, init?: any) => unknown | Promise<unknown>,
) {
  const tools = new Map<string, { config: any; handler: Handler }>();
  const server = {
    registerTool: (name: string, config: any, handler: Handler) =>
      tools.set(name, { config, handler }),
  };
  const json = vi.fn(async (path: string, init?: any) => respond(path, init));
  registerAnalyticsTools(server as never, { client: { json } as never });
  return { tools, json };
}

describe("registration", () => {
  it("registers two read-only tools with all four annotations", () => {
    const { tools } = setup(() => ({}));
    expect([...tools.keys()].sort()).toEqual([
      "get_project_analytics",
      "get_task_time_in_status",
    ]);
    for (const { config } of tools.values()) {
      expect(config.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
    }
  });
});

describe("get_project_analytics", () => {
  it("calls the route with the AI reader header and returns the body", async () => {
    const body = { weeks: [], burndown: null };
    const { tools, json } = setup(() => body);
    const r = await tools.get("get_project_analytics")!.handler({
      projectId: "p 1",
    });
    expect(json.mock.calls[0][0]).toBe("/api/analytics/project/p%201");
    expect(json.mock.calls[0][1].headers).toBeDefined();
    expect(r.structuredContent).toEqual(body);
  });

  it("sends weeks and cycleId", async () => {
    const { tools, json } = setup(() => ({}));
    await tools.get("get_project_analytics")!.handler({
      projectId: "p1",
      weeks: 12,
      cycleId: "c1",
    });
    expect(json.mock.calls[0][0]).toBe(
      "/api/analytics/project/p1?weeks=12&cycleId=c1",
    );
  });

  it("rejects out-of-range weeks without calling the API", async () => {
    const { tools, json } = setup(() => ({}));
    for (const weeks of [0, 27, 1.5]) {
      const r = await tools.get("get_project_analytics")!.handler({
        projectId: "p1",
        weeks,
      });
      expect(r.isError).toBe(true);
    }
    expect(json).not.toHaveBeenCalled();
  });

  it("returns an error result when the API fails", async () => {
    const { tools } = setup(() => {
      throw new Error("403 forbidden");
    });
    const r = await tools.get("get_project_analytics")!.handler({
      projectId: "p1",
    });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("403");
  });
});

describe("get_task_time_in_status", () => {
  it("maps spans to items with hours", async () => {
    const { tools, json } = setup(() => ({
      spans: [
        { status: "todo", name: "To do", totalMs: 7_200_000, current: false },
        { status: "doing", name: null, totalMs: 1_800_000, current: true },
      ],
    }));
    const r = await tools.get("get_task_time_in_status")!.handler({
      taskId: "t1",
    });
    expect(json.mock.calls[0][0]).toBe("/api/task/t1/status-spans");
    expect(r.structuredContent).toEqual({
      items: [
        {
          status: "todo",
          name: "To do",
          totalMs: 7_200_000,
          hours: 2,
          current: false,
        },
        {
          status: "doing",
          name: null,
          totalMs: 1_800_000,
          hours: 0.5,
          current: true,
        },
      ],
    });
  });

  it("returns an empty list when there are no spans", async () => {
    const { tools } = setup(() => ({}));
    const r = await tools.get("get_task_time_in_status")!.handler({
      taskId: "t1",
    });
    expect(r.structuredContent).toEqual({ items: [] });
  });

  it("rejects a missing taskId", async () => {
    const { tools, json } = setup(() => ({}));
    const r = await tools.get("get_task_time_in_status")!.handler({});
    expect(r.isError).toBe(true);
    expect(json).not.toHaveBeenCalled();
  });
});
