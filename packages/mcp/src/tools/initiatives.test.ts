import { describe, expect, it, vi } from "vite-plus/test";
import { registerInitiativeTools } from "./initiatives.js";

type Handler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ text: string }>;
  structuredContent?: any;
  isError?: boolean;
}>;

function setup(handler: (path: string, init?: RequestInit) => unknown) {
  const tools = new Map<string, { config: any; handler: Handler }>();
  const server = {
    registerTool: (name: string, config: any, h: Handler) =>
      tools.set(name, { config, handler: h }),
  };
  const json = vi.fn(async (path: string, init?: RequestInit) =>
    handler(path, init),
  );
  registerInitiativeTools(server as never, { client: { json } as never });
  return { tools, json };
}

describe("initiative tools", () => {
  it("registers list/get read-only and the update write, all four annotations", () => {
    const { tools } = setup(() => []);
    expect([...tools.keys()].sort()).toEqual([
      "create_initiative_update",
      "get_initiative",
      "list_initiatives",
    ]);
    expect(tools.get("list_initiatives")?.config.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(tools.get("create_initiative_update")?.config.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
  });

  it("list_initiatives wraps the array", async () => {
    const { tools, json } = setup(() => [{ id: "i1" }]);
    const r = await tools
      .get("list_initiatives")!
      .handler({ workspaceId: "w 1" });
    expect(json.mock.calls[0][0]).toBe("/api/initiative/workspace/w%201");
    expect(r.structuredContent).toEqual({ items: [{ id: "i1" }] });
  });

  it("get_initiative returns the initiative and the last 10 updates", async () => {
    const updates = Array.from({ length: 12 }, (_, i) => ({ id: `u${i}` }));
    const { tools } = setup((p) =>
      p.endsWith("/update") ? updates : { id: "i1", name: "Goal" },
    );
    const r = await tools
      .get("get_initiative")!
      .handler({ initiativeId: "i1" });
    expect(r.structuredContent.initiative.name).toBe("Goal");
    expect(r.structuredContent.updates).toHaveLength(10);
    expect(r.structuredContent.updates[0].id).toBe("u0");
  });

  it("get_initiative reports an API failure as an error result", async () => {
    const { tools } = setup(() => {
      throw new Error("403 forbidden");
    });
    const r = await tools
      .get("get_initiative")!
      .handler({ initiativeId: "i1" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("403 forbidden");
  });

  it("create_initiative_update posts the given health and body", async () => {
    const { tools, json } = setup(() => ({ id: "u1" }));
    const r = await tools
      .get("create_initiative_update")!
      .handler({ initiativeId: "i1", body: "slipping", health: "atRisk" });
    expect(json).toHaveBeenCalledTimes(1);
    const [path, init] = json.mock.calls[0];
    expect(path).toBe("/api/initiative/i1/update");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({
      health: "atRisk",
      body: "slipping",
    });
    expect(r.structuredContent).toEqual({ id: "u1" });
  });

  it("create_initiative_update keeps the current health when none is given", async () => {
    const { tools, json } = setup((p, init) =>
      init?.method === "POST" ? { id: "u2" } : { id: "i1", health: "offTrack" },
    );
    await tools
      .get("create_initiative_update")!
      .handler({ initiativeId: "i1" });
    expect(JSON.parse(json.mock.calls[1][1]?.body as string)).toEqual({
      health: "offTrack",
      body: "",
    });
  });

  it("create_initiative_update falls back to onTrack for an initiative with no update", async () => {
    const { tools, json } = setup((p, init) =>
      init?.method === "POST" ? { id: "u3" } : { id: "i1", health: null },
    );
    await tools
      .get("create_initiative_update")!
      .handler({ initiativeId: "i1" });
    expect(JSON.parse(json.mock.calls[1][1]?.body as string).health).toBe(
      "onTrack",
    );
  });

  it("rejects an oversized body and a bad health without calling the API", async () => {
    const { tools, json } = setup(() => ({}));
    const t = tools.get("create_initiative_update")!;
    expect(
      (await t.handler({ initiativeId: "i1", body: "x".repeat(20_001) }))
        .isError,
    ).toBe(true);
    expect(
      (await t.handler({ initiativeId: "i1", health: "great" })).isError,
    ).toBe(true);
    expect(json).not.toHaveBeenCalled();
  });
});
