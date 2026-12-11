import { describe, expect, it, vi } from "vite-plus/test";
import { registerReactionTools } from "./reactions.js";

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
  registerReactionTools(server as never, { client: { json } as never });
  return { tools, json };
}

describe("react_to_comment", () => {
  it("registers with idempotent non-destructive annotations", () => {
    const { tools } = setup(() => ({}));
    expect([...tools.keys()]).toEqual(["react_to_comment"]);
    expect(tools.get("react_to_comment")!.config.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  });

  it("on=true POSTs activityId and emoji", async () => {
    const { tools, json } = setup(() => ({
      activityId: "c1",
      emoji: "👍",
      reacted: true,
    }));
    const r = await tools.get("react_to_comment")!.handler({
      commentId: "c1",
      emoji: "👍",
      on: true,
    });
    const [path, init] = json.mock.calls[0];
    expect(path).toBe("/api/activity/comment/reaction");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ activityId: "c1", emoji: "👍" });
    expect(r.structuredContent).toMatchObject({ reacted: true });
  });

  it("on=false DELETEs with the same body", async () => {
    const { tools, json } = setup(() => ({
      activityId: "c1",
      emoji: ":party:",
      reacted: false,
    }));
    await tools.get("react_to_comment")!.handler({
      commentId: "c1",
      emoji: ":party:",
      on: false,
    });
    const [, init] = json.mock.calls[0];
    expect(init.method).toBe("DELETE");
    expect(JSON.parse(init.body)).toEqual({
      activityId: "c1",
      emoji: ":party:",
    });
  });

  it("rejects bad input without calling the API", async () => {
    const { tools, json } = setup(() => ({}));
    for (const args of [
      { commentId: "c1", emoji: "", on: true },
      { commentId: "c1", emoji: "x".repeat(65), on: true },
      { commentId: "", emoji: "👍", on: true },
      { commentId: "c1", emoji: "👍" },
    ]) {
      const r = await tools.get("react_to_comment")!.handler(args);
      expect(r.isError).toBe(true);
    }
    expect(json).not.toHaveBeenCalled();
  });

  it("reports API failures", async () => {
    const { tools } = setup(() => {
      throw new Error("404 Comment not found");
    });
    const r = await tools.get("react_to_comment")!.handler({
      commentId: "c1",
      emoji: "👍",
      on: true,
    });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Comment not found");
  });
});
