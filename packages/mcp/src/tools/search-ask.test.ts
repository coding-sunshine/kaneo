import { describe, expect, it, vi } from "vite-plus/test";
import { registerSearchAsk } from "./search-ask.js";

type Handler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ text: string }>;
  structuredContent?: any;
  isError?: boolean;
}>;

function setup(respond: (path: string, init?: any) => unknown) {
  const tools = new Map<string, { config: any; handler: Handler }>();
  const server = {
    registerTool: (name: string, config: any, handler: Handler) =>
      tools.set(name, { config, handler }),
  };
  const json = vi.fn(async (path: string, init?: any) => respond(path, init));
  registerSearchAsk(server as never, { client: { json } as never });
  return { tools, json };
}

describe("ask", () => {
  it("is read-only and posts the question", async () => {
    const { tools, json } = setup(() => ({
      answer: "March.",
      sources: [{ kind: "task", id: "t1", title: "Plan" }],
      results: [{ kind: "task", id: "t1", snippet: "plan", citation: {} }],
    }));
    const tool = tools.get("ask")!;
    expect(tool.config.annotations.readOnlyHint).toBe(true);
    const r = await tool.handler({
      question: "when is it",
      workspaceId: "ws1",
    });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent.answer).toBe("March.");
    const [path, init] = json.mock.calls[0]!;
    expect(path).toBe("/api/search/ask");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      workspaceId: "ws1",
      question: "when is it",
    });
  });

  it("passes on the server's refusal as an error", async () => {
    const { tools } = setup(() => {
      throw new Error("Search answers are off for this workspace");
    });
    const r = await tools
      .get("ask")!
      .handler({ question: "when is it", workspaceId: "ws1" });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toContain("Search answers are off");
  });

  it("returns a null answer when there is none", async () => {
    const { tools } = setup(() => ({ answer: null, sources: [], results: [] }));
    const r = await tools
      .get("ask")!
      .handler({ question: "when is it", workspaceId: "ws1" });
    expect(r.structuredContent.answer).toBeNull();
  });
});
