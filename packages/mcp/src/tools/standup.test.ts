import { describe, expect, it, vi } from "vite-plus/test";
import { registerStandupTools } from "./standup.js";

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
  registerStandupTools(server as never, { client: { json } as never });
  return { tools, json };
}

describe("registration", () => {
  it("registers three tools with all four annotations", () => {
    const { tools } = setup(() => ({}));
    expect([...tools.keys()].sort()).toEqual([
      "catch_up",
      "get_daily_brief",
      "get_standup",
    ]);
    for (const { config } of tools.values()) {
      expect(Object.keys(config.annotations).sort()).toEqual([
        "destructiveHint",
        "idempotentHint",
        "openWorldHint",
        "readOnlyHint",
      ]);
    }
    const c = tools.get("catch_up")!.config.annotations;
    expect(c).toMatchObject({
      readOnlyHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(tools.get("catch_up")!.config.description).toMatch(/budget/i);
  });
});

describe("get_standup", () => {
  it("defaults to days=1 and returns the draft", async () => {
    const draft = { did: [], doing: [], blocked: [] };
    const { tools, json } = setup(() => draft);
    const r = await tools.get("get_standup")!.handler({ workspaceId: "ws1" });
    expect(json.mock.calls[0][0]).toBe(
      "/api/standup/workspace/ws1/draft?days=1",
    );
    expect(r.structuredContent).toEqual(draft);
  });

  it("sends days=7 and rejects other values", async () => {
    const { tools, json } = setup(() => ({}));
    await tools.get("get_standup")!.handler({ workspaceId: "ws1", days: 7 });
    expect(json.mock.calls[0][0]).toContain("days=7");
    const bad = await tools
      .get("get_standup")!
      .handler({ workspaceId: "ws1", days: 3 });
    expect(bad.isError).toBe(true);
  });

  it("turns an API failure into an error result", async () => {
    const { tools } = setup(() => {
      throw new Error("403 forbidden");
    });
    const r = await tools.get("get_standup")!.handler({ workspaceId: "ws1" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("403");
  });
});

describe("catch_up", () => {
  it("posts hours with a 60s timeout, default 24", async () => {
    const { tools, json } = setup(() => ({ summary: "x" }));
    const r = await tools.get("catch_up")!.handler({ workspaceId: "ws1" });
    const [path, init] = json.mock.calls[0];
    expect(path).toBe("/api/catch-up/workspace/ws1");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ hours: 24 });
    expect(init.timeoutMs).toBe(60_000);
    expect(r.structuredContent).toEqual({ summary: "x" });
  });

  it("bounds hours to 1..168", async () => {
    const { tools } = setup(() => ({}));
    for (const hours of [0, 169, 1.5]) {
      const r = await tools
        .get("catch_up")!
        .handler({ workspaceId: "w", hours });
      expect(r.isError).toBe(true);
    }
  });

  it("reports a 429 as a plain error", async () => {
    const { tools } = setup(() => {
      throw new Error("429 AI budget used up");
    });
    const r = await tools.get("catch_up")!.handler({ workspaceId: "ws1" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("429");
  });
});

describe("get_daily_brief", () => {
  it("reads the given briefId without listing notifications", async () => {
    const { tools, json } = setup(() => ({ dueToday: [] }));
    const r = await tools
      .get("get_daily_brief")!
      .handler({ workspaceId: "ws1", briefId: "b1" });
    expect(json).toHaveBeenCalledTimes(1);
    expect(json.mock.calls[0][0]).toBe(
      "/api/daily-brief/workspace/ws1/briefs/b1",
    );
    expect(r.structuredContent).toEqual({ brief: { dueToday: [] } });
  });

  it("takes the newest daily_brief notification for this workspace", async () => {
    const { tools, json } = setup((path) =>
      path.startsWith("/api/notification")
        ? [
            { type: "task_assigned", eventData: { briefId: "no" } },
            {
              type: "daily_brief",
              eventData: { workspaceId: "other", briefId: "wrong" },
            },
            {
              type: "daily_brief",
              eventData: { workspaceId: "ws1", briefId: "newest" },
            },
            {
              type: "daily_brief",
              eventData: { workspaceId: "ws1", briefId: "older" },
            },
          ]
        : { dueToday: [1] },
    );
    const r = await tools
      .get("get_daily_brief")!
      .handler({ workspaceId: "ws1" });
    expect(json.mock.calls[0][0]).toBe("/api/notification?workspaceId=ws1");
    expect(json.mock.calls[1][0]).toBe(
      "/api/daily-brief/workspace/ws1/briefs/newest",
    );
    expect(r.structuredContent).toEqual({ brief: { dueToday: [1] } });
  });

  it("says so when there is no brief", async () => {
    const { tools, json } = setup(() => [
      { type: "task_assigned", eventData: {} },
    ]);
    const r = await tools
      .get("get_daily_brief")!
      .handler({ workspaceId: "ws1" });
    expect(json).toHaveBeenCalledTimes(1);
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual({
      brief: null,
      reason: "no brief yet; turn it on in Settings",
    });
  });

  it("encodes ids in the path", async () => {
    const { tools, json } = setup(() => ({}));
    await tools
      .get("get_daily_brief")!
      .handler({ workspaceId: "w/1", briefId: "b 1" });
    expect(json.mock.calls[0][0]).toBe(
      "/api/daily-brief/workspace/w%2F1/briefs/b%201",
    );
  });
});
