import { describe, expect, it, vi } from "vite-plus/test";
import { registerFavoriteTools } from "./favorites.js";

type Handler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ text: string }>;
  structuredContent?: any;
  isError?: boolean;
}>;

function setup(handler: (path: string, init?: any) => unknown) {
  const tools = new Map<string, { config: any; handler: Handler }>();
  const server = {
    registerTool: (name: string, config: any, h: Handler) =>
      tools.set(name, { config, handler: h }),
  };
  const json = vi.fn(async (path: string, init?: any) => handler(path, init));
  registerFavoriteTools(server as never, { client: { json } as never });
  return { tools, json };
}

describe("favorite tools", () => {
  it("registers list_favorites read-only and set_favorite idempotent", () => {
    const { tools } = setup(() => []);
    expect([...tools.keys()].sort()).toEqual([
      "list_favorites",
      "set_favorite",
    ]);
    expect(tools.get("list_favorites")!.config.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(tools.get("set_favorite")!.config.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  });

  it("list_favorites wraps the array as items", async () => {
    const { tools, json } = setup(() => [
      { id: "f1", type: "project", targetId: "p1" },
      { id: "f2", type: "pullRequest", targetId: "o/r#1" },
    ]);
    const r = await tools
      .get("list_favorites")!
      .handler({ workspaceId: "w 1" });
    expect(json.mock.calls[0][0]).toBe("/api/favorite/workspace/w%201");
    expect(r.structuredContent.items).toHaveLength(2);
  });

  it("set_favorite true sends PUT with a body", async () => {
    const { tools, json } = setup(() => ({}));
    const r = await tools.get("set_favorite")!.handler({
      workspaceId: "w1",
      type: "view",
      targetId: "v1",
      favorite: true,
    });
    const [path, init] = json.mock.calls[0];
    expect(path).toBe("/api/favorite/workspace/w1");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ type: "view", targetId: "v1" });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ favorite: true });
  });

  it("set_favorite false sends DELETE with type and targetId in the query", async () => {
    const { tools, json } = setup(() => ({}));
    await tools.get("set_favorite")!.handler({
      workspaceId: "w1",
      type: "document",
      targetId: "d 1",
      favorite: false,
    });
    const [path, init] = json.mock.calls[0];
    expect(init.method).toBe("DELETE");
    expect(path).toBe("/api/favorite/workspace/w1?type=document&targetId=d+1");
  });

  it("rejects UI-internal types and empty ids without calling the API", async () => {
    const { tools, json } = setup(() => ({}));
    for (const args of [
      { workspaceId: "w1", type: "pullRequest", targetId: "x", favorite: true },
      { workspaceId: "w1", type: "documentPin", targetId: "x", favorite: true },
      { workspaceId: "w1", type: "view", targetId: "", favorite: true },
    ]) {
      const r = await tools.get("set_favorite")!.handler(args);
      expect(r.isError).toBe(true);
    }
    expect(json).not.toHaveBeenCalled();
  });

  it("reports API failures as errors", async () => {
    const { tools } = setup(() => {
      throw new Error("403 nope");
    });
    const r = await tools.get("list_favorites")!.handler({ workspaceId: "w1" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("403 nope");
  });
});
