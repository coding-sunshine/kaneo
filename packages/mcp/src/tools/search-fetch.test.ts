import { describe, expect, it, vi } from "vite-plus/test";
import { registerSearchFetch } from "./search-fetch.js";

type Handler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ text: string }>;
  structuredContent?: any;
  isError?: boolean;
}>;

function setup(routes: Record<string, unknown>) {
  const tools = new Map<string, { config: any; handler: Handler }>();
  const server = {
    registerTool: (name: string, config: any, handler: Handler) =>
      tools.set(name, { config, handler }),
  };
  const json = vi.fn(async (path: string) => {
    const key = Object.keys(routes).find((k) => path.startsWith(k));
    if (!key) throw new Error(`404 ${path}`);
    return routes[key];
  });
  registerSearchFetch(server as never, {
    client: { json } as never,
    webBaseUrl: "https://work.example.com",
  });
  return { tools, json };
}

const hit = {
  id: "t1",
  type: "task",
  title: "Fix login",
  url: "https://work.example.com/a/b",
  snippet: "login fails",
  relevanceScore: 2,
  workspaceId: "ws1",
};

describe("search", () => {
  it("returns OpenAI-shaped results for query, with one workspace picked", async () => {
    const { tools, json } = setup({
      "/api/auth/organization/list": [{ id: "ws1" }],
      "/api/search": { results: [hit] },
    });
    const r = await tools.get("search")!.handler({ query: "login" });
    expect(r.structuredContent.results[0]).toMatchObject({
      id: "task:t1",
      entityId: "t1",
      title: "Fix login",
      url: "https://work.example.com/a/b",
    });
    expect(JSON.parse(r.content[0].text)).toEqual(r.structuredContent);
    const url = json.mock.calls.find((c) =>
      String(c[0]).startsWith("/api/search"),
    )![0];
    expect(url).toContain("workspaceId=ws1");
    expect(tools.get("search")!.config.outputSchema).toBeDefined();
    expect(tools.get("search")!.config.annotations.readOnlyHint).toBe(true);
  });

  it("still takes q", async () => {
    const { tools } = setup({
      "/api/auth/organization/list": [{ id: "ws1" }],
      "/api/search": { results: [hit] },
    });
    const r = await tools.get("search")!.handler({ q: "login" });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent.results).toHaveLength(1);
  });

  it("errors with neither", async () => {
    const { tools } = setup({});
    const r = await tools.get("search")!.handler({});
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("query");
  });

  it("merges several workspaces by rank, not by score", async () => {
    const { tools } = setup({
      "/api/auth/organization/list": [{ id: "ws1" }, { id: "ws2" }],
      "/api/search?q=x&workspaceId=ws1": {
        results: [{ ...hit, id: "a", relevanceScore: 1 }],
      },
      "/api/search?q=x&workspaceId=ws2": {
        results: [{ ...hit, id: "b", relevanceScore: 5 }],
      },
    });
    const r = await tools.get("search")!.handler({ q: "x" });
    expect(r.structuredContent.results.map((x: any) => x.id)).toEqual([
      "task:a",
      "task:b",
    ]);
  });

  it("keeps the API order for one workspace", async () => {
    const { tools } = setup({
      "/api/search": {
        results: [
          { ...hit, id: "a", relevanceScore: 1 },
          { ...hit, id: "b", relevanceScore: 5 },
        ],
      },
    });
    const r = await tools
      .get("search")!
      .handler({ q: "x", workspaceId: "ws1" });
    expect(r.structuredContent.results.map((x: any) => x.id)).toEqual([
      "task:a",
      "task:b",
    ]);
  });

  it("interleaves by rank across workspaces", async () => {
    const { tools } = setup({
      "/api/auth/organization/list": [{ id: "ws1" }, { id: "ws2" }],
      "/api/search?q=x&workspaceId=ws1": {
        results: [
          { ...hit, id: "a1", relevanceScore: 0.02 },
          { ...hit, id: "a2", relevanceScore: 0.01 },
        ],
      },
      "/api/search?q=x&workspaceId=ws2": {
        results: [{ ...hit, id: "b1", relevanceScore: 5 }],
      },
    });
    const r = await tools.get("search")!.handler({ q: "x" });
    expect(r.structuredContent.results.map((x: any) => x.id)).toEqual([
      "task:a1",
      "task:b1",
      "task:a2",
    ]);
  });

  it("drops a failing workspace and errors only when all fail", async () => {
    const one = setup({
      "/api/auth/organization/list": [{ id: "ws1" }, { id: "ws2" }],
      "/api/search?q=x&workspaceId=ws2": { results: [hit] },
    });
    const ok = await one.tools.get("search")!.handler({ q: "x" });
    expect(ok.isError).toBeFalsy();
    expect(ok.structuredContent.results).toHaveLength(1);
    const none = setup({
      "/api/auth/organization/list": [{ id: "ws1" }, { id: "ws2" }],
    });
    const bad = await none.tools.get("search")!.handler({ q: "x" });
    expect(bad.isError).toBe(true);
  });

  it("sends meaning=1", async () => {
    const { tools, json } = setup({
      "/api/auth/organization/list": [{ id: "ws1" }],
      "/api/search": { results: [] },
    });
    await tools.get("search")!.handler({ q: "x" });
    const url = json.mock.calls.find((c) =>
      String(c[0]).startsWith("/api/search"),
    )![0];
    expect(url).toContain("meaning=1");
  });

  it("gives fetchable ids for documents and activities", async () => {
    const { tools } = setup({
      "/api/auth/organization/list": [{ id: "ws1" }],
      "/api/search": {
        results: [
          { id: "d1", type: "document", title: "Plan", workspaceId: "ws1" },
          { id: "act1", type: "activity", taskId: "t9", title: "moved" },
        ],
      },
    });
    const r = await tools.get("search")!.handler({ q: "x" });
    expect(r.structuredContent.results.map((x: any) => x.id)).toEqual([
      "document:ws1/d1",
      "task:t9",
    ]);
  });

  it("passes the new source types and operators through", async () => {
    const { tools, json } = setup({
      "/api/auth/organization/list": [{ id: "ws1" }],
      "/api/search": { results: [] },
    });
    for (const type of ["pull_requests", "document_comments"]) {
      const r = await tools
        .get("search")!
        .handler({ q: "status:done @me login", type });
      expect(r.isError).toBeFalsy();
    }
    const urls = json.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.startsWith("/api/search"));
    expect(urls[0]).toContain("type=pull_requests");
    expect(urls[1]).toContain("type=document_comments");
    expect(urls[0]).toContain(
      new URLSearchParams({ q: "status:done @me login" }).toString(),
    );
  });

  it("describes the operators in the query", () => {
    const { tools } = setup({});
    const shape = tools.get("search")!.config.inputSchema.shape;
    expect(shape.query.description).toContain("status:");
    expect(shape.query.description).toContain("label:");
  });

  it("opens a pull request's task and a document comment's document", async () => {
    const { tools } = setup({
      "/api/auth/organization/list": [{ id: "ws1" }],
      "/api/search": {
        results: [
          { id: "l1", type: "pull_request", taskId: "t4", title: "Fix" },
          {
            id: "c1",
            type: "document_comment",
            documentId: "d2",
            workspaceId: "ws1",
            title: "Comment on Plan",
          },
        ],
      },
    });
    const r = await tools.get("search")!.handler({ q: "x" });
    expect(r.structuredContent.results.map((x: any) => x.id)).toEqual([
      "task:t4",
      "document:ws1/d2",
    ]);
  });
});

describe("fetch", () => {
  const routes = {
    "/api/task/attachments/t1": [{ id: "a1", filename: "spec.pdf" }],
    "/api/task/t1": {
      id: "t1",
      title: "Fix login",
      description: "The login form hangs",
      status: "todo",
      priority: "high",
      workspaceId: "ws1",
    },
    "/api/comment/t1": [
      {
        id: "c1",
        content: "Seen on Safari",
        createdAt: "x",
        user: { name: "Ann" },
      },
    ],
    "/api/task-relation/t1": [],
  };

  it("reads a task with description and comment", async () => {
    const { tools, json } = setup({
      ...routes,
      "/api/task/t1": { ...routes["/api/task/t1"], projectId: "p1" },
    });
    const r = await tools.get("fetch")!.handler({ id: "task:t1" });
    const out = r.structuredContent;
    expect(
      json.mock.calls.some((c) => String(c[0]).startsWith("/api/search")),
    ).toBe(false);
    expect(out.id).toBe("task:t1");
    expect(out.text).toContain("The login form hangs");
    expect(out.text).toContain("Seen on Safari");
    expect(out.text).toContain("spec.pdf");
    expect(out.url).toBe(
      "https://work.example.com/dashboard/workspace/ws1/project/p1/task/t1",
    );
    expect(out.metadata.workspaceId).toBe("ws1");
  });

  it("reads a raw id as a task", async () => {
    const { tools } = setup(routes);
    const r = await tools.get("fetch")!.handler({ id: "t1" });
    expect(r.structuredContent.title).toBe("Fix login");
  });

  it("marks the matched comment", async () => {
    const { tools } = setup(routes);
    const r = await tools.get("fetch")!.handler({ id: "comment:t1/c1" });
    expect(r.structuredContent.text).toContain("[MATCHED COMMENT]");
    expect(r.structuredContent.metadata.highlightedCommentId).toBe("c1");
  });

  it("reads a document across workspaces", async () => {
    const { tools } = setup({
      "/api/auth/organization/list": [{ id: "ws1" }, { id: "ws2" }],
      "/api/document/workspace/ws2/d1": {
        id: "d1",
        title: "Plan",
        content: "# Plan",
      },
    });
    const r = await tools.get("fetch")!.handler({ id: "document:d1" });
    expect(r.structuredContent).toMatchObject({
      id: "document:ws2/d1",
      title: "Plan",
      text: "# Plan",
      url: "https://work.example.com/dashboard/workspace/ws2/document/d1",
    });
  });

  it("reads document:<ws>/<id> straight from that workspace", async () => {
    const { tools, json } = setup({
      "/api/document/workspace/ws2/d1": {
        id: "d1",
        title: "Plan",
        content: "x",
      },
    });
    const r = await tools.get("fetch")!.handler({ id: "document:ws2/d1" });
    expect(r.structuredContent.id).toBe("document:ws2/d1");
    expect(json).toHaveBeenCalledTimes(1);
  });

  it("errors clearly on a failure", async () => {
    const { tools } = setup({});
    const r = await tools.get("fetch")!.handler({ id: "task:nope" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Could not fetch task:nope");
  });
});
