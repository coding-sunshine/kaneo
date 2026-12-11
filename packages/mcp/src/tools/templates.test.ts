import { describe, expect, it, vi } from "vite-plus/test";
import { registerTemplateTools } from "./templates.js";

type Handler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ text: string }>;
  structuredContent?: any;
  isError?: boolean;
}>;

type Call = { path: string; method: string; body?: any };

function setup(routes: Record<string, (call: Call) => unknown>) {
  const tools = new Map<string, { config: any; handler: Handler }>();
  const server = {
    registerTool: (name: string, config: any, handler: Handler) =>
      tools.set(name, { config, handler }),
  };
  const calls: Call[] = [];
  const json = vi.fn(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const call: Call = {
      path,
      method,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const key = Object.keys(routes).find((k) => `${method} ${path}` === k);
    if (!key) throw new Error(`404 ${method} ${path}`);
    return routes[key]!(call);
  });
  registerTemplateTools(server as never, { client: { json } as never });
  return { tools, calls };
}

const tpl = {
  id: "tpl1",
  projectId: "p1",
  name: "Bug",
  title: "Bug: ",
  description: "Steps",
  columnId: "c2",
  priority: "high",
  assigneeId: "u9",
  labels: [
    { name: "bug", color: "#f00" },
    { name: "ghost", color: "#000" },
  ],
};
const columns = [
  { id: "c1", slug: "todo" },
  { id: "c2", slug: "doing" },
];
const labels = [
  { id: "l1", name: "bug", taskId: null, projectId: null },
  { id: "l0", name: "bug", taskId: "other", projectId: null },
];

describe("template tools", () => {
  it("has all four annotations and bounds on every tool", () => {
    const { tools } = setup({});
    expect(tools.size).toBe(4);
    for (const { config } of tools.values()) {
      expect(Object.keys(config.annotations).sort()).toEqual([
        "destructiveHint",
        "idempotentHint",
        "openWorldHint",
        "readOnlyHint",
      ]);
    }
    expect(
      tools.get("list_issue_templates")!.config.annotations.readOnlyHint,
    ).toBe(true);
    expect(
      tools.get("create_task_from_template")!.config.annotations.readOnlyHint,
    ).toBe(false);
  });

  it("lists issue and document templates", async () => {
    const { tools } = setup({
      "GET /api/issue-template/project/p1": () => [tpl],
      "GET /api/document-template/workspace/w1": () => [
        { id: "d1", name: "N" },
      ],
    });
    const a = await tools
      .get("list_issue_templates")!
      .handler({ projectId: "p1" });
    expect(a.structuredContent.items[0].id).toBe("tpl1");
    const b = await tools
      .get("list_document_templates")!
      .handler({ workspaceId: "w1" });
    expect(b.structuredContent.items[0].id).toBe("d1");
  });

  it("creates a task from a template, args override, reports skipped labels", async () => {
    const { tools, calls } = setup({
      "GET /api/issue-template/project/p1": () => [tpl],
      "GET /api/column/p1": () => columns,
      "GET /api/project/p1": () => ({ workspaceId: "w1" }),
      "GET /api/label/workspace/w1": () => labels,
      "POST /api/task/p1": () => ({ id: "t1", number: 5 }),
      "PUT /api/label/l1/task": () => ({}),
    });
    const r = await tools.get("create_task_from_template")!.handler({
      projectId: "p1",
      templateId: "tpl1",
      title: "Crash",
      priority: "urgent",
    });
    expect(r.isError).toBeFalsy();
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({
      title: "Crash",
      description: "Steps",
      priority: "urgent",
      status: "doing",
      userId: "u9",
    });
    expect(
      calls.some(
        (c) => c.path === "/api/label/l1/task" && c.body.taskId === "t1",
      ),
    ).toBe(true);
    expect(calls.some((c) => c.path === "/api/label/l0/task")).toBe(false);
    expect(r.structuredContent.skippedLabels).toEqual(["ghost"]);
    expect(r.structuredContent.attachedLabels).toEqual(["bug"]);
    expect(r.structuredContent.task.id).toBe("t1");
  });

  it("uses first column and no-priority when the template sets none", async () => {
    const bare = {
      ...tpl,
      columnId: null,
      priority: "",
      assigneeId: null,
      labels: [],
      title: "T",
    };
    const { tools, calls } = setup({
      "GET /api/issue-template/project/p1": () => [bare],
      "GET /api/column/p1": () => columns,
      "POST /api/task/p1": () => ({ id: "t1" }),
    });
    await tools
      .get("create_task_from_template")!
      .handler({ projectId: "p1", templateId: "tpl1" });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body.status).toBe("todo");
    expect(post.body.priority).toBe("no-priority");
    expect(post.body.userId).toBeUndefined();
  });

  it("errors on unknown template and creates nothing", async () => {
    const { tools, calls } = setup({
      "GET /api/issue-template/project/p1": () => [tpl],
    });
    const r = await tools
      .get("create_task_from_template")!
      .handler({ projectId: "p1", templateId: "nope" });
    expect(r.isError).toBe(true);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("errors when no title comes from args or template", async () => {
    const { tools, calls } = setup({
      "GET /api/issue-template/project/p1": () => [{ ...tpl, title: "" }],
    });
    const r = await tools
      .get("create_task_from_template")!
      .handler({ projectId: "p1", templateId: "tpl1" });
    expect(r.isError).toBe(true);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("reports API refusal (assignee left the workspace)", async () => {
    const { tools } = setup({
      "GET /api/issue-template/project/p1": () => [{ ...tpl, labels: [] }],
      "GET /api/column/p1": () => columns,
      "POST /api/task/p1": () => {
        throw new Error("Assignee is not a member");
      },
    });
    const r = await tools
      .get("create_task_from_template")!
      .handler({ projectId: "p1", templateId: "tpl1" });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toContain("not a member");
  });

  it("creates a document from a template", async () => {
    const { tools, calls } = setup({
      "GET /api/document-template/workspace/w1": () => [
        { id: "d1", title: "Notes", content: "<p>x</p>" },
      ],
      "POST /api/document": () => ({ id: "doc1" }),
    });
    const r = await tools.get("create_document_from_template")!.handler({
      workspaceId: "w1",
      templateId: "d1",
      projectId: "p1",
    });
    expect(r.isError).toBeFalsy();
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({
      workspaceId: "w1",
      title: "Notes",
      content: "<p>x</p>",
      projectId: "p1",
    });
    expect(r.structuredContent.document.id).toBe("doc1");
  });
});
