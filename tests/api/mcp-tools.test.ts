import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { buildAgentTools } from "../../apps/api/src/agent/tools";
import {
  type McpToolRegistrar,
  registerMcpTools,
} from "../../apps/api/src/mcp/tools";

type ToolCallback = (args: unknown) => Promise<{
  content: Array<{ text: string }>;
  isError?: boolean;
}>;

function collectTools() {
  const tools = new Map<string, ToolCallback>();
  const registrar: McpToolRegistrar = {
    registerTool: (name, _config, callback) => tools.set(name, callback),
  };
  registerMcpTools(registrar, "http://api.test", "test-token");
  return tools;
}

const tools = collectTools();

function call(name: string, args: unknown = {}) {
  const tool = tools.get(name);
  if (!tool) throw new Error(`Tool ${name} is not registered`);
  return tool(args);
}

let apiFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  apiFetch = vi.fn(async () => Response.json({ ok: true }));
  vi.stubGlobal("fetch", apiFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function lastRequest() {
  const [input, init] = apiFetch.mock.calls.at(-1) as [
    RequestInfo | URL,
    RequestInit | undefined,
  ];
  return {
    url: String(input),
    method: init?.method ?? "GET",
    body: init?.body ? JSON.parse(String(init.body)) : undefined,
    auth: new Headers(init?.headers).get("authorization"),
  };
}

describe("MCP tool catalog", () => {
  it("resolves workspace members", async () => {
    await call("list_workspace_members", { workspaceId: "ws 1" });

    const request = lastRequest();
    expect(request.url).toBe("http://api.test/api/workspace/ws%201/members");
    expect(request.auth).toBe("Bearer test-token");
  });

  it("passes only the search filters that were supplied", async () => {
    await call("search", { q: "login bug", workspaceId: "ws1" });
    expect(lastRequest().url).toBe(
      "http://api.test/api/search?q=login+bug&workspaceId=ws1&meaning=1",
    );

    await call("search", {
      q: "login bug",
      type: "tasks",
      workspaceId: "ws1",
      projectId: "p1",
      limit: 5,
    });
    const url = new URL(lastRequest().url);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: "login bug",
      type: "tasks",
      workspaceId: "ws1",
      projectId: "p1",
      limit: "5",
      meaning: "1",
    });
  });

  it("rejects a search limit above the API maximum", async () => {
    const result = await call("search", { q: "x", limit: 500 });

    expect(result.isError).toBe(true);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("lists the columns whose slugs are valid task statuses", async () => {
    await call("list_project_columns", { projectId: "p1" });

    expect(lastRequest().url).toBe("http://api.test/api/column/p1");
  });

  it("reads custom field definitions and task values", async () => {
    await call("list_project_custom_fields", { projectId: "p1" });
    expect(lastRequest().url).toBe(
      "http://api.test/api/custom-field/project/p1",
    );

    await call("get_task_custom_field_values", { taskId: "t1" });
    expect(lastRequest().url).toBe("http://api.test/api/custom-field/task/t1");
  });

  it("sets a multiselect custom field value and clears it", async () => {
    await call("set_task_custom_field_value", {
      taskId: "t1",
      fieldId: "f1",
      value: ["Frontend", "API"],
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/custom-field/value",
      method: "PUT",
      body: { taskId: "t1", fieldId: "f1", value: '["Frontend","API"]' },
    });

    await call("set_task_custom_field_value", {
      taskId: "t1",
      fieldId: "f1",
      value: null,
    });
    expect(lastRequest().body).toEqual({
      taskId: "t1",
      fieldId: "f1",
      value: "",
    });
  });

  it("deletes a task", async () => {
    await call("delete_task", { taskId: "t1" });

    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/task/t1",
      method: "DELETE",
    });
  });

  it("duplicates a task and only sends a title when one is given", async () => {
    await call("duplicate_task", { taskId: "t 1" });

    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/task/duplicate/t%201",
      method: "POST",
      body: {},
    });

    await call("duplicate_task", { taskId: "t1", title: "Checklist (copy)" });
    expect(lastRequest().body).toEqual({ title: "Checklist (copy)" });
  });

  it("assigns and unassigns a task", async () => {
    await call("update_task_assignee", { taskId: "t1", userId: "u1" });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/task/assignee/t1",
      method: "PUT",
      body: { userId: "u1" },
    });

    await call("update_task_assignee", { taskId: "t1", userId: null });
    expect(lastRequest().body).toEqual({ userId: null });
  });

  it("rejects an empty assignee id rather than sending it", async () => {
    const result = await call("update_task_assignee", {
      taskId: "t1",
      userId: "",
    });

    expect(result.isError).toBe(true);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("sets and clears a due date", async () => {
    await call("update_task_due_date", {
      taskId: "t1",
      dueDate: "2026-09-01T10:00:00Z",
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/task/due-date/t1",
      method: "PUT",
      body: { dueDate: "2026-09-01T10:00:00Z" },
    });

    await call("update_task_due_date", { taskId: "t1" });
    expect(lastRequest().body).toEqual({});
  });

  it("rejects a due date that is not an ISO date-time", async () => {
    const result = await call("update_task_due_date", {
      taskId: "t1",
      dueDate: "next tuesday",
    });

    expect(result.isError).toBe(true);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("sets and stops a task's recurrence", async () => {
    await call("update_task_recurrence", {
      taskId: "t1",
      frequency: "weekly",
      interval: 2,
      weekdays: [1, 5],
      timeZone: "Europe/Madrid",
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/task/recurrence/t1",
      method: "PUT",
      body: {
        recurrence: {
          frequency: "weekly",
          interval: 2,
          weekdays: [1, 5],
          timeZone: "Europe/Madrid",
        },
      },
    });

    await call("update_task_recurrence", {
      taskId: "t1",
      frequency: "daily",
      timeZone: "Asia/Tokyo",
    });
    expect(lastRequest().body).toEqual({
      recurrence: { frequency: "daily", interval: 1, timeZone: "Asia/Tokyo" },
    });

    const requests = apiFetch.mock.calls.length;
    const missingZone = await call("update_task_recurrence", {
      taskId: "t1",
      frequency: "daily",
    });
    expect(missingZone.isError).toBe(true);
    expect(apiFetch.mock.calls.length).toBe(requests);

    await call("update_task_recurrence", { taskId: "t1" });
    expect(lastRequest().body).toEqual({ recurrence: null });
  });

  it("reads time entries for a task and by id", async () => {
    await call("list_task_time_entries", { taskId: "t1" });
    expect(lastRequest().url).toBe("http://api.test/api/time-entry/task/t1");

    await call("get_time_entry", { id: "te1" });
    expect(lastRequest().url).toBe("http://api.test/api/time-entry/te1");
  });

  it("creates a running time entry when endTime is omitted", async () => {
    await call("create_time_entry", {
      taskId: "t1",
      startTime: "2026-08-10T09:00:00Z",
    });

    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/time-entry",
      method: "POST",
      body: { taskId: "t1", startTime: "2026-08-10T09:00:00Z" },
    });
    expect(lastRequest().body).not.toHaveProperty("endTime");
  });

  it("updates a time entry", async () => {
    await call("update_time_entry", {
      id: "te1",
      startTime: "2026-08-10T09:00:00Z",
      endTime: "2026-08-10T10:30:00Z",
      description: "pairing",
    });

    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/time-entry/te1",
      method: "PUT",
      body: {
        startTime: "2026-08-10T09:00:00Z",
        endTime: "2026-08-10T10:30:00Z",
        description: "pairing",
      },
    });
  });

  it("reads task activity and notifications", async () => {
    await call("list_task_activity", { taskId: "t1" });
    expect(lastRequest().url).toBe("http://api.test/api/activity/t1");

    await call("list_notifications");
    expect(lastRequest().url).toBe("http://api.test/api/notification");
  });

  it("saves a draft from chat and settles it", async () => {
    const draft = {
      workspaceId: "ws1",
      title: "Launch plan v3",
      markdown: "# Plan",
      idempotencyKey: "key-1",
      sourceClient: "chatgpt",
    };
    await call("file_document", draft);
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/document/file",
      method: "POST",
      body: draft,
      auth: "Bearer test-token",
    });

    await call("settle_document", {
      workspaceId: "ws1",
      documentId: "d1",
      choice: "proposal",
      topicId: "t1",
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/document/workspace/ws1/d1/settle",
      method: "POST",
      body: { choice: "proposal", topicId: "t1" },
    });
  });

  it("keeps saving documents out of the tracker's own assistant", async () => {
    // The catalog has both tools, so their absence below is the filter's work.
    expect(tools.has("file_document")).toBe(true);
    expect(tools.has("settle_document")).toBe(true);

    const agent = buildAgentTools({ json: async <T>() => ({}) as T });
    const offered = agent.definitions.map((tool) => tool.function.name);
    expect(offered).toContain("create_task");
    expect(offered).not.toContain("file_document");
    expect(offered).not.toContain("settle_document");
    expect(await agent.call("file_document", "{}")).toContain("Unknown tool");
    expect(await agent.call("settle_document", "{}")).toContain("Unknown tool");
  });

  it("cuts a long approved text in get_current for the assistant, says so, and reads on from where it stopped", async () => {
    const approved = `${"Launch detail. ".repeat(2_000)}The end.`;
    const asked: string[] = [];
    const agent = buildAgentTools({
      json: async <T>(path: string) => {
        asked.push(path);
        return {
          topics: [
            {
              id: "t1",
              name: "Launch plan",
              current: { id: "d1", title: "Plan", text: approved },
            },
          ],
        } as T;
      },
    });
    type Read = {
      topics: { current: { text: string; textCut?: string } }[];
    };
    const read = async (args: Record<string, unknown>) => {
      const answer = await agent.call(
        "get_current",
        JSON.stringify({ workspaceId: "w1", topic: "t1", ...args }),
      );
      expect(answer.length).toBeLessThanOrEqual(20_000);
      return (JSON.parse(answer) as Read).topics[0]!.current;
    };

    const first = await read({});
    expect(approved.startsWith(first.text)).toBe(true);
    expect(first.text.length).toBeLessThan(approved.length);
    expect(first.textCut).toContain(`${approved.length} characters`);
    const next = Number(/textFrom: (\d+)/.exec(first.textCut ?? "")?.[1]);
    expect(next).toBe(first.text.length);

    const rest = await read({ textFrom: next });
    expect(first.text + rest.text).toBe(approved);
    expect(rest.textCut).toBeUndefined();
    expect(asked).toHaveLength(2);
  });

  it("reads a topic before writing, as the signed-in person", async () => {
    await call("get_current", { workspaceId: "w1", topic: "launch plan" });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/topic/workspace/w1/current?topic=launch+plan",
      method: "GET",
      auth: "Bearer test-token",
    });

    await call("list_unreviewed", { workspaceId: "w1", topic: "t1" });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/topic/workspace/w1/unreviewed?topic=t1",
      method: "GET",
      auth: "Bearer test-token",
    });

    // The tracker's own assistant gets both reads through its name filter.
    const asked: string[] = [];
    const agent = buildAgentTools({
      json: async <T>(path: string) => {
        asked.push(path);
        return { topics: [] } as T;
      },
    });
    const offered = agent.definitions.map((tool) => tool.function.name);
    expect(offered).toEqual(
      expect.arrayContaining(["get_current", "list_unreviewed"]),
    );
    expect(
      await agent.call(
        "get_current",
        JSON.stringify({ workspaceId: "w1", topic: "launch plan" }),
      ),
    ).toContain("topics");
    expect(asked).toEqual([
      "/api/topic/workspace/w1/current?topic=launch+plan",
    ]);
  });

  it("surfaces an API failure as a tool error", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({ message: "Task not found" }, { status: 404 }),
    );

    const result = await call("delete_task", { taskId: "missing" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Task not found");
  });
});
