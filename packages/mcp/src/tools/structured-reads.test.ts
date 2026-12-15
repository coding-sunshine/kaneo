import type { z } from "zod";
import { describe, expect, it, vi } from "vite-plus/test";
import { registerTools } from "./register.js";

type Result = {
  content: Array<{ type: string; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};
type Tool = {
  config: { outputSchema?: z.ZodObject };
  handler: (args: Record<string, unknown>) => Promise<Result>;
};

// Each fixture has the shape of the real API answer for that route.
const task = {
  id: "t1",
  projectId: "p1",
  title: "Fix login",
  number: 4,
  status: "to-do",
  priority: "high",
  dueDate: null,
  userId: "u1",
  labels: [],
};
const project = {
  id: "p1",
  workspaceId: "w1",
  name: "Alpha",
  slug: "alpha",
  icon: "Folder",
};
const document = {
  id: "d1",
  workspaceId: "w1",
  title: "Plan",
  status: "approved",
  topicId: null,
  content: "<p>hi</p>",
  contentHash: "abc",
};
const listTasks = {
  data: {
    id: "p1",
    name: "Alpha",
    columns: [{ id: "c1", name: "To do", tasks: [task] }],
    archivedTasks: [],
    plannedTasks: [],
  },
  pagination: {
    total: 1,
    page: 1,
    pageSize: 50,
    totalPages: 1,
    relatedPage: 1,
    relatedPageSize: 100,
    relatedTotalPages: 1,
  },
};
const myDay = {
  needsYou: [{ id: "n1", ask: { text: "Review the plan", kind: "review" } }],
  news: [],
  assigned: {
    tasks: [{ ...task, assignedAt: "2026-12-01T00:00:00Z" }],
    total: 1,
  },
  toReview: { tasks: [], total: 0 },
};

const answers: Record<string, unknown> = {
  "/api/task/t1": task,
  "/api/project/p1": project,
  "/api/project?workspaceId=w1": [project],
  "/api/document/workspace/w1/d1": document,
  "/api/library/workspace/w1/document/d1/file-words": { text: "words" },
};

function setup() {
  const tools = new Map<string, Tool>();
  const server = {
    registerTool: (
      name: string,
      config: Tool["config"],
      handler: Tool["handler"],
    ) => tools.set(name, { config, handler }),
  };
  const client = {
    json: vi.fn(async (path: string) => {
      if (path.startsWith("/api/task/tasks/p1")) return listTasks;
      if (path.startsWith("/api/task/assigned")) {
        return path.includes("tab=review") ? myDay.toReview : myDay.assigned;
      }
      if (path.startsWith("/api/notification/needs-you")) {
        return { needsYou: myDay.needsYou, news: myDay.news, ticket: null };
      }
      if (path in answers) return answers[path];
      throw new Error(`unexpected ${path}`);
    }),
  };
  registerTools(server as never, { client: client as never });
  return tools;
}

const calls: Array<[string, Record<string, unknown>, unknown]> = [
  ["get_task", { taskId: "t1" }, task],
  ["list_tasks", { projectId: "p1" }, listTasks],
  ["get_my_day", { workspaceId: "w1" }, myDay],
  ["get_project", { id: "p1" }, project],
  ["get_document", { workspaceId: "w1", documentId: "d1" }, document],
];

describe("structured reads", () => {
  it.each(calls)(
    "%s has an outputSchema its result satisfies",
    async (name, args, data) => {
      const tool = setup().get(name);
      expect(tool?.config.outputSchema).toBeDefined();
      const result = await tool!.handler(args);
      expect(result.isError).toBe(false);
      const parsed = JSON.parse(result.content[0]?.text ?? "");
      expect(parsed).toEqual(data);
      expect(result.structuredContent).toEqual(parsed);
      expect(
        tool!.config.outputSchema!.safeParse(result.structuredContent).success,
      ).toBe(true);
    },
  );

  it("get_document with includeFileWords keeps the extra field", async () => {
    const tool = setup().get("get_document");
    const result = await tool!.handler({
      workspaceId: "w1",
      documentId: "d1",
      includeFileWords: true,
    });
    expect(result.structuredContent?.fileWords).toBeDefined();
  });

  it("list_projects keeps the array as text and wraps it as items", async () => {
    const tool = setup().get("list_projects");
    expect(tool?.config.outputSchema).toBeDefined();
    const result = await tool!.handler({ workspaceId: "w1" });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual([project]);
    expect(result.structuredContent).toEqual({ items: [project] });
    expect(
      tool!.config.outputSchema!.safeParse(result.structuredContent).success,
    ).toBe(true);
  });

  it("the schemas accept an answer that leaves optional fields out", () => {
    const tools = setup();
    for (const name of [
      "get_task",
      "get_project",
      "get_document",
      "get_my_day",
      "list_tasks",
    ]) {
      expect(
        tools.get(name)!.config.outputSchema!.safeParse({}).success,
        name,
      ).toBe(true);
    }
  });

  it("a failed read stays an error result", async () => {
    const tool = setup().get("get_task");
    const result = await tool!.handler({ taskId: "nope" });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
  });
});
