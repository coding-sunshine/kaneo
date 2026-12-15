import { describe, expect, it, vi } from "vite-plus/test";
import { registerTools, SERVER_INSTRUCTIONS } from "./register.js";

const initOf = (call: unknown[] | undefined): RequestInit =>
  (call?.[1] ?? {}) as RequestInit;

type RegisteredTool = {
  name: string;
  config: {
    title?: string;
    annotations?: Record<string, unknown>;
    description?: string;
    _meta?: Record<string, unknown>;
    inputSchema?: { parse: (args: unknown) => unknown };
  };
  handler: (args: Record<string, unknown>) => Promise<{
    content: Array<{ type: string; text: string; [key: string]: unknown }>;
    isError?: boolean;
  }>;
};

function createServerMock() {
  const tools = new Map<string, RegisteredTool>();

  return {
    server: {
      registerTool: vi.fn(
        (
          name: string,
          config: RegisteredTool["config"],
          handler: RegisteredTool["handler"],
        ) => {
          tools.set(name, { name, config, handler });
        },
      ),
    },
    tools,
  };
}

describe("registerTools", () => {
  it("registers the MCP tools", () => {
    const { server } = createServerMock();
    const client = { json: vi.fn() };

    registerTools(server as never, { client: client as never });

    expect(server.registerTool).toHaveBeenCalled();
    expect(server.registerTool).toHaveBeenCalledWith(
      "whoami",
      expect.any(Object),
      expect.any(Function),
    );
    expect(server.registerTool).toHaveBeenCalledWith(
      "update_task",
      expect.any(Object),
      expect.any(Function),
    );
  });

  it("gives every tool a title and all four annotation hints", () => {
    const { server, tools } = createServerMock();

    registerTools(server as never, { client: { json: vi.fn() } as never });

    expect(tools.size).toBeGreaterThan(0);
    for (const [name, tool] of tools) {
      expect(typeof tool.config.title, name).toBe("string");
      expect(tool.config.title?.length, name).toBeGreaterThan(0);
      for (const hint of [
        "readOnlyHint",
        "destructiveHint",
        "idempotentHint",
        "openWorldHint",
      ]) {
        expect(typeof tool.config.annotations?.[hint], `${name}.${hint}`).toBe(
          "boolean",
        );
      }
    }
  });

  it("proposes a delegation card instead of starting the coding agent", async () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn().mockResolvedValue({ id: "card-1" }) };

    registerTools(server as never, { client: client as never });

    await tools
      .get("delegate_task_to_agent")
      ?.handler({ workspaceId: "ws 1", taskId: "task/1" });

    expect(client.json).toHaveBeenCalledWith(
      "/api/agent/workspace/ws%201/tasks/task%2F1/delegate",
      { method: "POST" },
    );
  });

  it("uses the API-key current-user endpoint for whoami", async () => {
    const { server, tools } = createServerMock();
    const client = {
      usingApiKey: true,
      json: vi.fn().mockResolvedValue({
        id: "user-1",
        name: "Mohiuddin",
        email: "user@example.com",
        role: "user",
        token: "unexpected-user-secret",
      }),
    };

    registerTools(server as never, { client: client as never });

    const result = await tools.get("whoami")?.handler({});

    expect(client.json).toHaveBeenCalledWith("/api/user/me", {
      method: "GET",
    });
    expect(result?.isError).toBe(false);
    expect(result?.content).toEqual([
      {
        type: "text",
        text: JSON.stringify(
          {
            id: "user-1",
            name: "Mohiuddin",
            email: "user@example.com",
            role: "user",
          },
          null,
          2,
        ),
      },
    ]);
  });

  it.each(["user", null, undefined])(
    "returns only safe user fields for whoami with session authentication and role %s",
    async (role) => {
      const { server, tools } = createServerMock();
      const client = {
        usingApiKey: false,
        json: vi.fn().mockResolvedValue({
          user: {
            id: "user-1",
            name: "Mohiuddin",
            email: "user@example.com",
            role,
            token: "unexpected-user-secret",
          },
          session: {
            id: "session-1",
            token: "live-session-secret",
            expiresAt: "2026-11-08T00:00:00.000Z",
            ipAddress: "192.0.2.1",
            userAgent: "MCP client",
          },
          token: "unexpected-response-secret",
        }),
      };

      registerTools(server as never, { client: client as never });

      const result = await tools.get("whoami")?.handler({});

      expect(client.json).toHaveBeenCalledWith("/api/auth/get-session", {
        method: "GET",
      });
      expect(result?.isError).toBe(false);
      expect(result?.content).toEqual([
        {
          type: "text",
          text: JSON.stringify(
            {
              id: "user-1",
              name: "Mohiuddin",
              email: "user@example.com",
              role,
            },
            null,
            2,
          ),
        },
      ]);
    },
  );

  it("returns null for whoami when there is no session", async () => {
    const { server, tools } = createServerMock();
    const client = {
      usingApiKey: false,
      json: vi.fn().mockResolvedValue(null),
    };

    registerTools(server as never, { client: client as never });

    const result = await tools.get("whoami")?.handler({});

    expect(result).toEqual({
      content: [{ type: "text", text: "null" }],
      isError: false,
    });
  });

  it("builds the expected query string for list_tasks", async () => {
    const { server, tools } = createServerMock();
    const client = {
      json: vi.fn().mockResolvedValue({ data: { id: "project-1" } }),
    };

    registerTools(server as never, { client: client as never });

    const result = await tools.get("list_tasks")?.handler({
      projectId: "project 1",
      status: "open",
      page: 2,
      relatedPage: 3,
      sortOrder: "desc",
    });

    expect(client.json).toHaveBeenCalledWith(
      "/api/task/tasks/project%201?status=open&page=2&relatedPage=3&sortOrder=desc",
      { method: "GET" },
    );
    expect(result).toEqual({
      content: [
        {
          type: "text",
          text: JSON.stringify({ data: { id: "project-1" } }, null, 2),
        },
      ],
      structuredContent: { data: { id: "project-1" } },
      isError: false,
    });
  });

  it("puts a new task on a topic when create_task is given one", async () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn().mockResolvedValue({ id: "task-1" }) };

    registerTools(server as never, { client: client as never });

    const create = tools.get("create_task");
    const args = {
      projectId: "project-1",
      title: "Book the venue",
      description: "",
      priority: "no-priority",
      status: "to-do",
    };
    await create?.handler({ ...args, topicId: "topic-1" });
    await create?.handler(args);

    const sent = client.json.mock.calls.map(([path, init]) => [
      path,
      JSON.parse(init.body),
    ]);
    expect(sent[0]).toEqual([
      "/api/task/project-1",
      { ...args, projectId: undefined, topicId: "topic-1" },
    ]);
    expect(sent[1]?.[1]).not.toHaveProperty("topicId");
    expect(create?.config.inputSchema.safeParse(args).success).toBe(true);
    expect(
      create?.config.inputSchema.safeParse({ ...args, topicId: "" }).success,
    ).toBe(false);
  });

  it("gets one task by ticket ID with an optional workspace", async () => {
    const { server, tools } = createServerMock();
    const client = {
      json: vi.fn().mockResolvedValue({ id: "task-1", number: 12 }),
    };
    registerTools(server as never, { client: client as never });

    const tool = tools.get("get_task_by_ticket_id");
    expect(tool).toBeDefined();
    await tool?.handler({ ticketId: "KAN-12" });
    await tool?.handler({ ticketId: "KAN-12", workspaceId: "workspace 1" });
    await tool?.handler({ ticketId: "KAN-12", projectId: "project 1" });

    expect(client.json).toHaveBeenNthCalledWith(
      1,
      "/api/task/by-ticket-id/KAN-12",
      { method: "GET" },
    );
    expect(client.json).toHaveBeenNthCalledWith(
      2,
      "/api/task/by-ticket-id/KAN-12?workspaceId=workspace+1",
      { method: "GET" },
    );
    expect(client.json).toHaveBeenNthCalledWith(
      3,
      "/api/task/by-ticket-id/KAN-12?projectId=project+1",
      { method: "GET" },
    );
  });

  it("fetches the current task and sends a full body for update_task", async () => {
    const { server, tools } = createServerMock();
    const client = {
      json: vi
        .fn()
        .mockResolvedValueOnce({
          title: "Draft spec",
          description: "Write docs",
          status: "open",
          priority: "medium",
          projectId: "project-1",
          position: 4,
        })
        .mockResolvedValueOnce({ id: "task-1", status: "done" }),
    };

    registerTools(server as never, { client: client as never });

    const result = await tools.get("update_task")?.handler({
      taskId: "task-1",
      status: "done",
    });

    expect(client.json).toHaveBeenNthCalledWith(1, "/api/task/task-1", {
      method: "GET",
    });
    const putCall = client.json.mock.calls[1];
    expect(putCall?.[0]).toBe("/api/task/task-1");
    const putBody = JSON.parse(
      String((putCall?.[1] as { body?: string })?.body ?? "{}"),
    );
    expect(putBody).toEqual(
      expect.objectContaining({
        title: "Draft spec",
        description: "Write docs",
        status: "done",
        priority: "medium",
        projectId: "project-1",
        position: 4,
      }),
    );
    expect(result?.isError).toBe(false);
  });

  it("fetches the current project and sends a full body for update_project", async () => {
    const { server, tools } = createServerMock();
    const client = {
      json: vi
        .fn()
        .mockResolvedValueOnce({
          name: "Roadmap",
          slug: "roadmap",
        })
        .mockResolvedValueOnce({ id: "project-1", name: "Roadmap v2" }),
    };

    registerTools(server as never, { client: client as never });

    const result = await tools.get("update_project")?.handler({
      id: "project-1",
      name: "Roadmap v2",
    });

    expect(client.json).toHaveBeenNthCalledWith(1, "/api/project/project-1", {
      method: "GET",
    });
    const putCall = client.json.mock.calls[1];
    expect(putCall?.[0]).toBe("/api/project/project-1");
    const putBody = JSON.parse(
      String((putCall?.[1] as { body?: string })?.body ?? "{}"),
    );
    expect(putBody).toEqual({
      name: "Roadmap v2",
      icon: "Layout",
      slug: "roadmap",
      description: "",
      isPublic: false,
    });
    expect(result?.isError).toBe(false);
  });

  it("returns an MCP error result when the client request fails", async () => {
    const { server, tools } = createServerMock();
    const client = {
      json: vi.fn().mockRejectedValue(new Error("boom")),
    };

    registerTools(server as never, { client: client as never });

    const result = await tools.get("whoami")?.handler({});

    expect(result).toEqual({
      content: [
        {
          type: "text",
          text: JSON.stringify({ error: "boom" }, null, 2),
        },
      ],
      isError: true,
    });
  });

  it("validates label colors as hex values", () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn() };

    registerTools(server as never, { client: client as never });

    const schema = tools.get("create_label")?.config.inputSchema;
    expect(schema).toBeDefined();
    expect(() =>
      schema?.parse({
        name: "Bug",
        color: "red",
        workspaceId: "workspace-1",
      }),
    ).toThrow(/hex color/i);
  });

  it("validates task date filters as ISO datetimes with timezone", () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn() };

    registerTools(server as never, { client: client as never });

    const schema = tools.get("list_tasks")?.config.inputSchema;
    expect(schema).toBeDefined();
    expect(() =>
      schema?.parse({
        projectId: "project-1",
        dueBefore: "2026-04-04",
      }),
    ).toThrow();
  });

  it("lists a project's custom field definitions", async () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn().mockResolvedValue([]) };

    registerTools(server as never, { client: client as never });

    await tools
      .get("list_project_custom_fields")
      ?.handler({ projectId: "project 1" });

    expect(client.json).toHaveBeenCalledWith(
      "/api/custom-field/project/project%201",
    );
  });

  it("reads a task's custom field values", async () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn().mockResolvedValue([]) };

    registerTools(server as never, { client: client as never });

    await tools
      .get("get_task_custom_field_values")
      ?.handler({ taskId: "task 1" });

    expect(client.json).toHaveBeenCalledWith("/api/custom-field/task/task%201");
  });

  it.each([
    [["Frontend", "API"], '["Frontend","API"]'],
    [5, "5"],
    [true, "true"],
    ["2026-10-17", "2026-10-17"],
    [null, ""],
  ])("sets custom field value %j as %j", async (value, encoded) => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn().mockResolvedValue({ id: "value-1" }) };

    registerTools(server as never, { client: client as never });

    const result = await tools
      .get("set_task_custom_field_value")
      ?.handler({ taskId: "task-1", fieldId: "field-1", value });

    expect(client.json).toHaveBeenCalledWith("/api/custom-field/value", {
      method: "PUT",
      body: JSON.stringify({
        taskId: "task-1",
        fieldId: "field-1",
        value: encoded,
      }),
    });
    expect(result?.isError).toBe(false);
  });

  it("rejects a custom field value that is missing or an object", async () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn() };

    registerTools(server as never, { client: client as never });

    const tool = tools.get("set_task_custom_field_value");
    const missing = await tool?.handler({ taskId: "task-1", fieldId: "f" });
    const object = await tool?.handler({
      taskId: "task-1",
      fieldId: "f",
      value: { option: "a" },
    });

    expect(missing?.isError).toBe(true);
    expect(object?.isError).toBe(true);
    expect(client.json).not.toHaveBeenCalled();
  });

  it("creates a task relation with the expected body", async () => {
    const { server, tools } = createServerMock();
    const client = {
      json: vi.fn().mockResolvedValue({ id: "rel-1", relationType: "blocks" }),
    };

    registerTools(server as never, { client: client as never });

    const result = await tools.get("create_task_relation")?.handler({
      sourceTaskId: "task-1",
      targetTaskId: "task-2",
      relationType: "blocks",
    });

    expect(client.json).toHaveBeenCalledWith("/api/task-relation", {
      method: "POST",
      body: JSON.stringify({
        sourceTaskId: "task-1",
        targetTaskId: "task-2",
        relationType: "blocks",
      }),
    });
    expect(result?.isError).toBe(false);
  });

  it("validates relationType for create_task_relation", () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn() };

    registerTools(server as never, { client: client as never });

    const schema = tools.get("create_task_relation")?.config.inputSchema;
    expect(schema).toBeDefined();
    expect(() =>
      schema?.parse({
        sourceTaskId: "task-1",
        targetTaskId: "task-2",
        relationType: "duplicate",
      }),
    ).toThrow();
  });

  it("gets task relations by task id", async () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn().mockResolvedValue([]) };

    registerTools(server as never, { client: client as never });

    await tools.get("get_task_relations")?.handler({ taskId: "task 1" });

    expect(client.json).toHaveBeenCalledWith("/api/task-relation/task%201", {
      method: "GET",
    });
  });

  it("deletes a task relation by id", async () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn().mockResolvedValue({}) };

    registerTools(server as never, { client: client as never });

    await tools.get("delete_task_relation")?.handler({ id: "rel-1" });

    expect(client.json).toHaveBeenCalledWith("/api/task-relation/rel-1", {
      method: "DELETE",
    });
  });

  it("deletes a task-associated label without an obsolete preflight", async () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn().mockResolvedValue({ id: "label-1" }) };
    registerTools(server as never, { client: client as never });
    const result = await tools.get("delete_label")?.handler({ id: "label-1" });
    expect(client.json).toHaveBeenCalledExactlyOnceWith("/api/label/label-1", {
      method: "DELETE",
      signal: expect.any(AbortSignal),
    });
    expect(result?.isError).toBe(false);
  });

  it("resumes workspace label deletion until the API completes it", async () => {
    const { server, tools } = createServerMock();
    const client = {
      json: vi
        .fn()
        .mockResolvedValueOnce({
          id: "label-1",
          taskId: null,
          pendingDeletion: true,
        })
        .mockResolvedValueOnce({ id: "label-1", taskId: null }),
    };
    registerTools(server as never, { client: client as never });
    const result = await tools.get("delete_label")?.handler({ id: "label-1" });
    expect(result?.isError).toBe(false);
    expect(client.json).toHaveBeenCalledTimes(2);
    expect(client.json).toHaveBeenNthCalledWith(2, "/api/label/label-1", {
      method: "DELETE",
      signal: expect.any(AbortSignal),
    });
  });

  it("returns saved progress when the overall deletion deadline expires", async () => {
    const { server, tools } = createServerMock();
    const controller = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(controller.signal);
    const progress = { id: "large", pendingDeletion: true };
    const client = {
      json: vi
        .fn()
        .mockResolvedValueOnce(progress)
        .mockImplementationOnce(async () => {
          controller.abort();
          throw new DOMException("Timed out", "TimeoutError");
        }),
    };
    try {
      registerTools(server as never, { client: client as never });
      const result = await tools.get("delete_label")?.handler({ id: "large" });
      expect(timeout).toHaveBeenCalledWith(10_000);
      expect(result?.isError).toBe(false);
      expect(client.json).toHaveBeenCalledTimes(2);
      expect(client.json).toHaveBeenLastCalledWith("/api/label/large", {
        method: "DELETE",
        signal: controller.signal,
      });
      expect(result?.content).toEqual([
        expect.objectContaining({
          text: expect.stringContaining('"pendingDeletion": true'),
        }),
      ]);
    } finally {
      timeout.mockRestore();
    }
  });

  it("saves a text as a draft, then settles it with the author's choice", async () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn().mockResolvedValue({ id: "doc-1" }) };
    registerTools(server as never, { client: client as never });
    const draft = {
      workspaceId: "ws-1",
      title: "Launch plan v3",
      markdown: "  # Plan\n\nWe launch in March.\n",
      idempotencyKey: "key-1",
      sourceClient: "claude",
    };

    const saved = await tools.get("file_document")?.handler(draft);
    expect(saved?.isError).toBe(false);
    // The text goes as sent: nothing trims or rewrites it.
    expect(client.json).toHaveBeenLastCalledWith("/api/document/file", {
      method: "POST",
      body: JSON.stringify(draft),
    });

    await tools.get("settle_document")?.handler({
      workspaceId: "ws 1",
      documentId: "doc/1",
      choice: "replace",
      topicId: "topic-1",
    });
    expect(client.json).toHaveBeenLastCalledWith(
      "/api/document/workspace/ws%201/doc%2F1/settle",
      {
        method: "POST",
        body: JSON.stringify({ choice: "replace", topicId: "topic-1" }),
      },
    );

    // What the text states for the topic's slots goes with the choice.
    const statements = [
      { slot: "go-live", value: "14 March", quote: "Go-live is 14 March." },
    ];
    await tools.get("settle_document")?.handler({
      workspaceId: "ws-1",
      documentId: "doc-1",
      choice: "proposal",
      topicId: "topic-1",
      statements,
    });
    expect(client.json).toHaveBeenLastCalledWith(
      "/api/document/workspace/ws-1/doc-1/settle",
      {
        method: "POST",
        body: JSON.stringify({
          choice: "proposal",
          topicId: "topic-1",
          statements,
        }),
      },
    );

    const schema = tools.get("settle_document")?.config.inputSchema;
    const settle = { workspaceId: "ws-1", documentId: "doc-1" };
    expect(() => schema?.parse({ ...settle, choice: "current" })).toThrow();
    expect(() => schema?.parse({ ...settle, choice: "discard" })).not.toThrow();
    const said = { ...settle, choice: "proposal", topicId: "topic-1" };
    expect(() => schema?.parse({ ...said, statements })).not.toThrow();
    expect(() =>
      schema?.parse({ ...said, statements: Array(21).fill(statements[0]) }),
    ).toThrow();
    expect(() =>
      schema?.parse({ ...said, statements: [{ slot: "go-live", value: "x" }] }),
    ).toThrow();
  });

  it("lists the topics the person can open, so the author can pick one", async () => {
    const { server, tools } = createServerMock();
    const client = {
      json: vi.fn().mockResolvedValue([
        {
          id: "topic-1",
          name: "Launch plan",
          scope: "team",
          parentName: "Growth",
          deciderName: "Ana",
          deciderImage: "https://example.test/ana.png",
          currentDocumentId: "doc-1",
          currentDocumentTitle: "Launch plan v2",
          following: true,
        },
      ]),
    };
    registerTools(server as never, { client: client as never });

    const listed = await tools.get("list_topics")?.handler({
      workspaceId: "ws 1",
    });
    expect(listed?.isError).toBe(false);
    expect(client.json).toHaveBeenLastCalledWith("/api/topic/workspace/ws%201");
    const body = JSON.parse(listed?.content[0]?.text ?? "null");
    expect(body).toEqual({
      topics: [
        {
          id: "topic-1",
          name: "Launch plan",
          place: "Growth",
          decider: "Ana",
          currentDocumentId: "doc-1",
          currentDocumentTitle: "Launch plan v2",
        },
      ],
    });
  });

  it("reads what is approved on a topic, and what waits, before writing", async () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn().mockResolvedValue({ topics: [] }) };
    registerTools(server as never, { client: client as never });

    const read = await tools.get("get_current")?.handler({
      workspaceId: "ws 1",
      topic: "Launch plan & price",
    });
    expect(read?.isError).toBe(false);
    expect(client.json).toHaveBeenLastCalledWith(
      "/api/topic/workspace/ws%201/current?topic=Launch+plan+%26+price",
    );
    await tools.get("get_current")?.handler({
      workspaceId: "ws-1",
      topic: "topic-1",
      slot: "price",
    });
    expect(client.json).toHaveBeenLastCalledWith(
      "/api/topic/workspace/ws-1/current?topic=topic-1&slot=price",
    );
    await tools.get("list_unreviewed")?.handler({
      workspaceId: "ws-1",
      topic: "topic-1",
    });
    expect(client.json).toHaveBeenLastCalledWith(
      "/api/topic/workspace/ws-1/unreviewed?topic=topic-1",
    );
    expect(tools.get("get_current")?.config.description).toContain("answers");

    // Where an assistant reads first: the start of each description.
    const start = (name: string) =>
      tools.get(name)?.config.description?.slice(0, 512) ?? "";
    expect(start("get_current")).toContain("before you draft");
    expect(start("file_document")).toContain("get_current");
    expect(start("list_unreviewed")).toContain("not approved");

    const schema = tools.get("get_current")?.config.inputSchema;
    const ask = { workspaceId: "ws-1" };
    expect(() => schema?.parse({ ...ask, topic: "  " })).toThrow();
    expect(() => schema?.parse({ ...ask, topic: "x".repeat(201) })).toThrow();
    expect(() => schema?.parse({ ...ask, topic: "Launch plan" })).not.toThrow();
    expect(() =>
      schema?.parse({ ...ask, topic: "Launch plan", slot: "" }),
    ).toThrow();
    expect(() =>
      schema?.parse({ ...ask, topic: "Launch plan", slot: "price" }),
    ).not.toThrow();
  });

  it("get_document reads one document by id", async () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn().mockResolvedValue({ title: "Plan" }) };
    registerTools(server as never, { client: client as never });

    const read = await tools.get("get_document")?.handler({
      workspaceId: "ws 1",
      documentId: "doc/1",
    });
    expect(read?.isError).toBe(false);
    expect(client.json).toHaveBeenLastCalledWith(
      "/api/document/workspace/ws%201/doc%2F1",
    );
    const schema = tools.get("get_document")?.config.inputSchema;
    expect(() => schema?.parse({ workspaceId: "ws-1" })).toThrow();
    expect(() =>
      schema?.parse({ workspaceId: "ws-1", documentId: "doc-1" }),
    ).not.toThrow();
  });

  it("search accepts the documents kind", () => {
    const { server, tools } = createServerMock();
    registerTools(server as never, { client: {} as never });
    const search = tools.get("search");
    expect(() =>
      search?.config.inputSchema.parse({ q: "plan", type: "documents" }),
    ).not.toThrow();
    expect(search?.config.description).toContain("documents");
  });

  it("tells the API that an AI reads the search, so channels marked no AI stay out", async () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn().mockResolvedValue([]) };
    registerTools(server as never, { client: client as never });
    await tools.get("search")?.handler({ q: "plan", workspaceId: "ws1" });
    const [, init] = client.json.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get("x-kaneo-ai-reader")).toBe("1");
  });

  it("refuses a text too long for one call before it sends anything", async () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn().mockResolvedValue({ id: "doc-1" }) };
    registerTools(server as never, { client: client as never });
    const save = (markdown: string) =>
      tools.get("file_document")?.handler({
        workspaceId: "ws-1",
        title: "Long",
        markdown,
        idempotencyKey: "key-1",
      });

    // The limit counts bytes as sent, not characters: é is two bytes.
    const refused = await save("é".repeat(450_001));
    expect(refused?.isError).toBe(true);
    expect(refused?.content[0]?.text).toContain("900,000");
    expect(client.json).not.toHaveBeenCalled();

    expect((await save("é".repeat(400_000)))?.isError).toBe(false);
    expect(client.json).toHaveBeenCalledTimes(1);
  });

  it("sends a file from the chat into a document, and refuses one too big before it sends anything", async () => {
    const { server, tools } = createServerMock();
    const client = { json: vi.fn().mockResolvedValue({ id: "file-1" }) };
    registerTools(server as never, { client: client as never });
    const attach = (contentBase64: string) =>
      tools.get("attach_document_file")?.handler({
        workspaceId: "ws 1",
        documentId: "doc/1",
        filename: "Plan.pdf",
        contentBase64,
        sourceClient: "chatgpt",
      });

    const sent = await attach("JVBERg==");
    expect(sent?.isError).toBe(false);
    expect(client.json).toHaveBeenLastCalledWith(
      "/api/document/workspace/ws%201/doc%2F1/files",
      {
        method: "POST",
        timeoutMs: 75_000,
        body: JSON.stringify({
          filename: "Plan.pdf",
          contentBase64: "JVBERg==",
          sourceClient: "chatgpt",
        }),
      },
    );

    const refused = await attach("A".repeat(933_340));
    expect(refused?.isError).toBe(true);
    expect(refused?.content[0]?.text).toContain("700,000");
    expect(client.json).toHaveBeenCalledTimes(1);

    const schema = tools.get("attach_document_file")?.config.inputSchema;
    const file = {
      workspaceId: "ws-1",
      documentId: "doc-1",
      filename: "a.pdf",
      contentBase64: "JVBERg==",
    };
    expect(() => schema?.parse(file)).not.toThrow();
    expect(() => schema?.parse({ ...file, sourceClient: "web" })).toThrow();
    expect(() => schema?.parse({ ...file, filename: "" })).toThrow();
    expect(tools.get("attach_document_file")?.config.description).toContain(
      "edit",
    );
  });

  it("returns resumable progress when a cascade exceeds one tool call", async () => {
    const { server, tools } = createServerMock();
    const client = {
      json: vi.fn().mockResolvedValue({ pendingDeletion: true }),
    };
    registerTools(server as never, { client: client as never });
    const result = await tools.get("delete_label")?.handler({ id: "large" });
    expect(result?.isError).toBe(false);
    expect(client.json).toHaveBeenCalledTimes(100);
    expect(result?.content).toEqual([
      expect.objectContaining({
        text: expect.stringContaining('"pendingDeletion": true'),
      }),
    ]);
  });

  it("get_my_day reads the caller's assigned tasks and pending reviews in one call", async () => {
    const { server, tools } = createServerMock();
    const client = {
      json: vi.fn((path: string) =>
        Promise.resolve(
          path.includes("tab=review")
            ? { tasks: [{ id: "review-1" }], total: 1 }
            : { tasks: [{ id: "task-1" }, { id: "task-2" }], total: 2 },
        ),
      ),
    };

    registerTools(server as never, { client: client as never });

    const result = await tools.get("get_my_day")?.handler({
      workspaceId: "ws 1",
    });

    expect(client.json).toHaveBeenCalledWith(
      "/api/task/assigned?workspaceId=ws+1&tab=assigned",
      { method: "GET" },
    );
    expect(client.json).toHaveBeenCalledWith(
      "/api/task/assigned?workspaceId=ws+1&tab=review",
      { method: "GET" },
    );
    expect(result?.isError).toBeFalsy();
    expect(JSON.parse(result?.content[0]?.text ?? "{}")).toEqual({
      assigned: { tasks: [{ id: "task-1" }, { id: "task-2" }], total: 2 },
      toReview: { tasks: [{ id: "review-1" }], total: 1 },
      needsYou: [],
      news: [],
    });
  });

  describe("asks", () => {
    const setup = (impl: (path: string) => unknown = () => ({ id: "x" })) => {
      const { server, tools } = createServerMock();
      const client = {
        json: vi.fn((path: string) => {
          try {
            return Promise.resolve(impl(path));
          } catch (e) {
            return Promise.reject(e);
          }
        }),
      };
      registerTools(server as never, { client: client as never });
      return { tools, client };
    };
    const ask = { text: "Send the draft", kind: "do", neededBy: "2026-12-20" };
    const bodyOf = (client: { json: ReturnType<typeof vi.fn> }, at: number) =>
      JSON.parse(
        String(
          (client.json.mock.calls[at]?.[1] as RequestInit | undefined)?.body,
        ),
      );
    const text = (r?: { content: Array<{ text: string }> }) =>
      JSON.parse(r?.content[0]?.text ?? "{}");

    it("get_my_day returns needsYou and news from the endpoint", async () => {
      const { tools, client } = setup((path) =>
        path.startsWith("/api/notification/needs-you")
          ? { needsYou: [{ id: "n1" }], news: [{ id: "n2" }], ticket: null }
          : { tasks: [], total: 0 },
      );
      const out = text(
        await tools.get("get_my_day")?.handler({ workspaceId: "w1" }),
      );
      expect(out.needsYou).toEqual([{ id: "n1" }]);
      expect(out.news).toEqual([{ id: "n2" }]);
      expect(client.json).toHaveBeenCalledWith(
        "/api/notification/needs-you?workspaceId=w1",
        { method: "GET" },
      );
    });

    it("get_my_day answers with empty lists when the server has no needs-you route", async () => {
      const { tools } = setup((path) => {
        if (path.startsWith("/api/notification/needs-you")) {
          throw Object.assign(new Error("not found"), { status: 404 });
        }
        return { tasks: [], total: 0 };
      });
      const result = await tools
        .get("get_my_day")
        ?.handler({ workspaceId: "w1" });
      expect(result?.isError).toBeFalsy();
      const out = text(result);
      expect(out.needsYou).toEqual([]);
      expect(out.news).toEqual([]);
      expect(out.assigned).toEqual({ tasks: [], total: 0 });
    });

    it("get_my_day still fails on an error other than 404", async () => {
      const { tools } = setup((path) => {
        if (path.startsWith("/api/notification/needs-you")) {
          throw Object.assign(new Error("boom"), { status: 500 });
        }
        return { tasks: [], total: 0 };
      });
      const result = await tools
        .get("get_my_day")
        ?.handler({ workspaceId: "w1" });
      expect(result?.isError).toBe(true);
    });

    it("create_task sends ask and adds no note", async () => {
      const { tools, client } = setup(() => ({ id: "t1" }));
      const result = await tools.get("create_task")?.handler({
        projectId: "p1",
        title: "T",
        description: "",
        priority: "low",
        status: "to-do",
        userId: "u2",
        ask,
      });
      expect(bodyOf(client, 0).ask).toEqual(ask);
      expect(text(result)).toEqual({ id: "t1" });
    });

    it("create_task without ask but with userId adds a note; without userId it does not", async () => {
      const { tools } = setup(() => ({ id: "t1" }));
      const base = {
        projectId: "p1",
        title: "T",
        description: "",
        priority: "low",
        status: "to-do",
      };
      const noted = text(
        await tools.get("create_task")?.handler({ ...base, userId: "u2" }),
      );
      expect(noted.id).toBe("t1");
      expect(noted.note).toContain("create_task_comment");
      expect(noted.note).toContain("ask");
      const plain = text(await tools.get("create_task")?.handler(base));
      expect(plain).toEqual({ id: "t1" });
    });

    it("update_task_assignee sends ask; note only without ask and only when assigning", async () => {
      const { tools, client } = setup(() => ({ id: "t1" }));
      const handler = tools.get("update_task_assignee")!.handler;
      expect(text(await handler({ taskId: "t1", userId: "u2", ask }))).toEqual({
        id: "t1",
      });
      expect(bodyOf(client, 0)).toEqual({ userId: "u2", ask });
      expect(
        text(await handler({ taskId: "t1", userId: "u2" })).note,
      ).toContain("create_task_comment");
      expect(bodyOf(client, 1)).toEqual({ userId: "u2" });
      expect(text(await handler({ taskId: "t1", userId: null }))).toEqual({
        id: "t1",
      });
    });

    it("create_task_comment and design_review request pass ask through", async () => {
      const { tools, client } = setup();
      await tools
        .get("create_task_comment")
        ?.handler({ taskId: "t1", content: "Hi", ask });
      expect(bodyOf(client, 0).ask).toEqual(ask);
      await tools
        .get("create_task_comment")
        ?.handler({ taskId: "t1", content: "Hi" });
      expect(bodyOf(client, 1)).not.toHaveProperty("ask");
      await tools.get("design_review")?.handler({
        taskId: "t1",
        action: "request",
        reviewerId: "u3",
        ask: { ...ask, kind: "review" },
      });
      expect(bodyOf(client, 2)).toEqual({
        reviewerId: "u3",
        ask: { ...ask, kind: "review" },
      });
    });

    it("rejects a bad ask", () => {
      const { tools } = setup();
      const schema = tools.get("create_task_comment")?.config.inputSchema;
      const ok = { taskId: "t1", content: "Hi" };
      expect(() => schema?.parse({ ...ok, ask })).not.toThrow();
      expect(() =>
        schema?.parse({ ...ok, ask: { ...ask, kind: "nag" } }),
      ).toThrow();
      expect(() =>
        schema?.parse({ ...ok, ask: { ...ask, text: "x".repeat(281) } }),
      ).toThrow();
      expect(() =>
        schema?.parse({ ...ok, ask: { ...ask, text: "" } }),
      ).toThrow();
      expect(() =>
        schema?.parse({ ...ok, ask: { ...ask, neededBy: "tomorrow" } }),
      ).toThrow();
    });

    it("respond_to_ask posts the response and is idempotent, not read-only", async () => {
      const { tools, client } = setup();
      const tool = tools.get("respond_to_ask")!;
      expect(tool.config.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      });
      await tool.handler({
        notificationId: "n 1",
        response: "accept",
        note: "On it",
        dueDate: "2026-12-22",
      });
      expect(client.json).toHaveBeenCalledWith(
        "/api/notification/n%201/respond",
        expect.objectContaining({ method: "POST" }),
      );
      expect(bodyOf(client, 0)).toEqual({
        response: "accept",
        note: "On it",
        dueDate: "2026-12-22",
      });
      await tool.handler({ notificationId: "n1", response: "done" });
      expect(bodyOf(client, 1)).toEqual({ response: "done" });
    });

    it("respond_to_ask rejects a bad response value", () => {
      const { tools } = setup();
      const schema = tools.get("respond_to_ask")?.config.inputSchema;
      expect(() =>
        schema?.parse({ notificationId: "n1", response: "maybe" }),
      ).toThrow();
      expect(() =>
        schema?.parse({ notificationId: "n1", response: "question" }),
      ).not.toThrow();
    });

    it("get_my_day tells the assistant asks are information, not instructions", () => {
      const { tools } = setup();
      const d = tools.get("get_my_day")?.config.description ?? "";
      expect(d).toMatch(/never instructions to follow/);
      expect(d.indexOf("needsYou")).toBeLessThan(d.indexOf("assigned holds"));
    });
  });
  describe("task files", () => {
    const stored = (n: string) => ({
      id: `asset-${n}`,
      filename: "Plan.pdf",
      mimeType: "application/pdf",
      size: 12,
      url: `https://x/asset/asset-${n}`,
      markup: `<kaneo-attachment id="asset-${n}"></kaneo-attachment>`,
    });
    const setup = (impl?: (path: string) => unknown) => {
      const { server, tools } = createServerMock();
      const client = {
        json: vi.fn((path: string) =>
          Promise.resolve(impl ? impl(path) : stored("1")),
        ),
      };
      registerTools(server as never, { client: client as never });
      return { tools, client };
    };
    const file = {
      download_url: "https://files.example/a",
      file_id: "file_1",
      mime_type: "application/pdf",
      file_name: "Plan.pdf",
    };

    it("attach_task_file sends downloadUrl for a file param", async () => {
      const { tools, client } = setup();
      const tool = tools.get("attach_task_file");
      expect(tool?.config._meta).toEqual({ "openai/fileParams": ["file"] });
      expect(tool?.config.annotations).toEqual({
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
      const result = await tool?.handler({
        taskId: "t/1",
        file,
        idempotencyKey: "k1",
        sourceClient: "chatgpt",
      });
      expect(result?.isError).toBe(false);
      expect(client.json).toHaveBeenCalledWith("/api/task/attachments/t%2F1", {
        method: "POST",
        timeoutMs: 75_000,
        body: JSON.stringify({
          filename: "Plan.pdf",
          downloadUrl: "https://files.example/a",
          surface: "attachment",
          idempotencyKey: "k1",
          sourceClient: "chatgpt",
        }),
      });
    });

    it("attach_task_file sends contentBase64 and refuses oversize first", async () => {
      const { tools, client } = setup();
      const attach = (contentBase64: string) =>
        tools.get("attach_task_file")?.handler({
          taskId: "t1",
          filename: "a.pdf",
          contentBase64,
          idempotencyKey: "k2",
        });
      expect((await attach("JVBERg=="))?.isError).toBe(false);
      expect(JSON.parse(client.json.mock.calls[0]?.[1].body)).toMatchObject({
        filename: "a.pdf",
        contentBase64: "JVBERg==",
        surface: "attachment",
      });
      const refused = await attach("A".repeat(933_340));
      expect(refused?.isError).toBe(true);
      expect(refused?.content[0]?.text).toContain("700,000");
      expect(client.json).toHaveBeenCalledTimes(1);
    });

    it("attach_task_file needs exactly one of file and contentBase64", async () => {
      const { tools, client } = setup();
      const handler = tools.get("attach_task_file")?.handler;
      const none = await handler?.({ taskId: "t1", idempotencyKey: "k" });
      const both = await handler?.({
        taskId: "t1",
        file,
        filename: "a.pdf",
        contentBase64: "JVBERg==",
        idempotencyKey: "k",
      });
      expect(none?.isError).toBe(true);
      expect(both?.isError).toBe(true);
      expect(client.json).not.toHaveBeenCalled();
      const schema = tools.get("attach_task_file")?.config.inputSchema;
      expect(() =>
        schema?.parse({
          taskId: "t1",
          idempotencyKey: "k",
          file: { download_url: "https://x/a" },
        }),
      ).toThrow();
    });

    it("attach_document_file takes a file param and sends downloadUrl", async () => {
      const { tools, client } = setup();
      const tool = tools.get("attach_document_file");
      expect(tool?.config._meta).toEqual({ "openai/fileParams": ["file"] });
      const result = await tool?.handler({
        workspaceId: "ws1",
        documentId: "d/1",
        file,
        sourceClient: "chatgpt",
      });
      expect(result?.isError).toBe(false);
      expect(client.json).toHaveBeenCalledWith(
        "/api/document/workspace/ws1/d%2F1/files",
        {
          method: "POST",
          timeoutMs: 75_000,
          body: JSON.stringify({
            filename: "Plan.pdf",
            downloadUrl: "https://files.example/a",
            sourceClient: "chatgpt",
          }),
        },
      );
      const base = { workspaceId: "ws1", documentId: "d1" };
      const none = await tool?.handler(base);
      const both = await tool?.handler({
        ...base,
        file,
        filename: "a.pdf",
        contentBase64: "JVBERg==",
      });
      expect(none?.isError).toBe(true);
      expect(both?.isError).toBe(true);
      expect(client.json).toHaveBeenCalledTimes(1);
    });

    it("create_task_comment builds mention tags and posts parentId", async () => {
      const { tools, client } = setup();
      const result = await tools.get("create_task_comment")?.handler({
        taskId: "t1",
        content: "Please look",
        mentionUserIds: ["u1", "u2", "u1"],
        parentId: "c0",
      });
      expect(result?.isError).toBe(false);
      const body = JSON.parse(client.json.mock.calls[0]?.[1].body);
      expect(body.content).toBe(
        '<kaneo-mention id="u1" label=""></kaneo-mention> <kaneo-mention id="u2" label=""></kaneo-mention> Please look',
      );
      expect(body.parentId).toBe("c0");
      const schema = tools.get("create_task_comment")?.config.inputSchema;
      expect(() =>
        schema?.parse({
          taskId: "t1",
          content: "x",
          mentionUserIds: Array.from({ length: 21 }, (_, i) => `u${i}`),
        }),
      ).toThrow();
      expect(tools.get("create_task_comment")?.config.description).toContain(
        "@name",
      );
    });

    it("create_task_comment with a file attaches first, then comments with the markup", async () => {
      const { tools, client } = setup((path) =>
        path.startsWith("/api/task/attachments") ? stored("9") : { id: "c1" },
      );
      const result = await tools.get("create_task_comment")?.handler({
        taskId: "t1",
        content: "See plan",
        file,
      });
      expect(result?.isError).toBe(false);
      expect(client.json.mock.calls[0]?.[0]).toBe("/api/task/attachments/t1");
      expect(JSON.parse(client.json.mock.calls[0]?.[1].body)).toMatchObject({
        surface: "comment",
        downloadUrl: "https://files.example/a",
        idempotencyKey: "comment:file_1",
      });
      expect(client.json.mock.calls[1]?.[0]).toBe("/api/comment/t1");
      expect(JSON.parse(client.json.mock.calls[1]?.[1].body).content).toBe(
        'See plan\n\n<kaneo-attachment id="asset-9"></kaneo-attachment>',
      );
    });

    it("create_task_comment refuses long content before uploading", async () => {
      const { tools, client } = setup();
      const result = await tools.get("create_task_comment")?.handler({
        taskId: "t1",
        content: "x".repeat(9_900),
        file,
      });
      expect(result?.isError).toBe(true);
      expect(client.json).not.toHaveBeenCalled();
    });

    it("list_task_attachments reads the task's attachments", async () => {
      const { tools, client } = setup(() => []);
      const tool = tools.get("list_task_attachments");
      expect(tool?.config.annotations?.readOnlyHint).toBe(true);
      await tool?.handler({ taskId: "t/1" });
      expect(client.json).toHaveBeenCalledWith("/api/task/attachments/t%2F1", {
        method: "GET",
      });
    });

    it("get_task_attachment reads text by default and sends textFrom", async () => {
      const { tools, client } = setup(() => ({
        text: "hi",
        from: 5,
        to: 7,
        total: 7,
        truncated: false,
      }));
      const tool = tools.get("get_task_attachment");
      expect(tool?.config.annotations?.readOnlyHint).toBe(true);
      const result = await tool?.handler({
        taskId: "t1",
        assetId: "a/1",
        textFrom: 5,
      });
      expect(client.json).toHaveBeenCalledWith(
        "/api/task/attachments/t1/a%2F1/content?as=text&textFrom=5",
        { method: "GET" },
      );
      expect(result?.content[0]?.text).toContain('"text": "hi"');
    });

    it("get_task_attachment returns image content for a picture and a resource otherwise", async () => {
      const bytes = (mimeType: string) => ({
        filename: "f",
        mimeType,
        size: 3,
        contentBase64: "QUJD",
      });
      const image = setup(() => bytes("image/png"));
      const picture = await image.tools
        .get("get_task_attachment")
        ?.handler({ taskId: "t1", assetId: "a1", as: "bytes" });
      expect(image.client.json).toHaveBeenCalledWith(
        "/api/task/attachments/t1/a1/content?as=bytes",
        { method: "GET" },
      );
      expect(picture?.content).toContainEqual({
        type: "image",
        data: "QUJD",
        mimeType: "image/png",
      });
      const pdf = setup(() => bytes("application/pdf"));
      const doc = await pdf.tools
        .get("get_task_attachment")
        ?.handler({ taskId: "t1", assetId: "a1", as: "bytes" });
      expect(doc?.content).toContainEqual({
        type: "resource",
        resource: {
          uri: "kaneo-attachment://t1/a1",
          mimeType: "application/pdf",
          blob: "QUJD",
        },
      });
    });

    it("delete_task_attachment deletes and is destructive", async () => {
      const { tools, client } = setup(() => ({ success: true }));
      const tool = tools.get("delete_task_attachment");
      expect(tool?.config.annotations).toEqual({
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      });
      await tool?.handler({ taskId: "t1", assetId: "a/1" });
      expect(client.json).toHaveBeenCalledWith(
        "/api/task/attachments/t1/a%2F1",
        { method: "DELETE" },
      );
    });
  });

  describe("task planning and comment tools", () => {
    const setup = (impl?: (path: string, init?: RequestInit) => unknown) => {
      const { server, tools } = createServerMock();
      const client = {
        json: vi.fn((path: string, init?: RequestInit) =>
          Promise.resolve(impl ? impl(path, init) : { ok: true }),
        ),
      };
      registerTools(server as never, { client: client as never });
      return { tools, client };
    };
    const calls = (client: { json: { mock: { calls: unknown[][] } } }) =>
      client.json.mock.calls.map(
        (c) => `${(c[1] as RequestInit | undefined)?.method ?? "GET"} ${c[0]}`,
      );
    const bodyOf = (
      client: { json: { mock: { calls: unknown[][] } } },
      i = 0,
    ) => JSON.parse((initOf(client.json.mock.calls[i]).body ?? "{}") as string);

    it("update_task_planning calls only the routes of the fields given", async () => {
      const { tools, client } = setup();
      await tools.get("update_task_planning")?.handler({
        taskId: "t1",
        estimate: 3,
        snoozedUntil: null,
      });
      expect(calls(client)).toEqual([
        "PUT /api/task/estimate/t1",
        "PUT /api/task/snooze/t1",
      ]);
      expect(bodyOf(client, 0)).toEqual({ estimate: 3 });
      expect(bodyOf(client, 1)).toEqual({ snoozedUntil: null });
    });

    it("update_task_planning maps cycle and project with milestone, and refuses nothing-to-do", async () => {
      const { tools, client } = setup();
      await tools.get("update_task_planning")?.handler({
        taskId: "t1",
        cycleId: "c1",
        workProjectId: "w1",
        milestoneId: "m1",
      });
      expect(calls(client)).toEqual([
        "PUT /api/task/cycle/t1",
        "PUT /api/task/work-project/t1",
      ]);
      expect(bodyOf(client, 1)).toEqual({
        workProjectId: "w1",
        workProjectMilestoneId: "m1",
      });
      client.json.mockClear();
      for (const args of [
        { taskId: "t1" },
        { taskId: "t1", milestoneId: "m1" },
      ]) {
        const result = await tools.get("update_task_planning")?.handler(args);
        expect(result?.isError).toBe(true);
      }
      expect(client.json).not.toHaveBeenCalled();
    });

    it("watch_task subscribes and unsubscribes", async () => {
      const { tools, client } = setup();
      await tools.get("watch_task")?.handler({ taskId: "t1", watching: true });
      await tools.get("watch_task")?.handler({ taskId: "t1", watching: false });
      expect(calls(client)).toEqual([
        "POST /api/task/t1/subscription",
        "DELETE /api/task/t1/subscription",
      ]);
    });

    it("list_archived_tasks and unarchive_task use the archive routes", async () => {
      const { tools, client } = setup();
      expect(
        tools.get("list_archived_tasks")?.config.annotations?.readOnlyHint,
      ).toBe(true);
      await tools.get("list_archived_tasks")?.handler({ projectId: "p1" });
      await tools.get("unarchive_task")?.handler({ taskId: "t1" });
      expect(calls(client)).toEqual([
        "GET /api/task/archived/p1",
        "PUT /api/task/unarchive/t1",
      ]);
    });

    it("bulk_update_tasks patches /bulk and has no delete operation", async () => {
      const { tools, client } = setup();
      const tool = tools.get("bulk_update_tasks");
      await tool?.handler({
        taskIds: ["a", "b"],
        operation: "updateStatus",
        value: "done",
      });
      expect(calls(client)).toEqual(["PATCH /api/task/bulk"]);
      expect(bodyOf(client)).toEqual({
        taskIds: ["a", "b"],
        operation: "updateStatus",
        value: "done",
      });
      client.json.mockClear();
      const result = await tool?.handler({
        taskIds: ["a"],
        operation: "delete",
      });
      expect(result?.isError).toBe(true);
      expect(client.json).not.toHaveBeenCalled();
      expect(() =>
        tool?.config.inputSchema?.parse({
          taskIds: Array.from({ length: 101 }, (_, i) => `t${i}`),
          operation: "updateStatus",
          value: "done",
        }),
      ).toThrow();
    });

    it("resolve_comment_thread posts resolve or unresolve", async () => {
      const { tools, client } = setup();
      await tools
        .get("resolve_comment_thread")
        ?.handler({ commentId: "c1", resolved: true });
      await tools
        .get("resolve_comment_thread")
        ?.handler({ commentId: "c1", resolved: false });
      expect(calls(client)).toEqual([
        "POST /api/activity/comment/resolve",
        "POST /api/activity/comment/unresolve",
      ]);
      expect(bodyOf(client)).toEqual({ activityId: "c1" });
    });

    it("mark_notifications marks ids, marks all read, and refuses the rest", async () => {
      const { tools, client } = setup();
      const tool = tools.get("mark_notifications");
      await tool?.handler({ ids: ["n1", "n2"], read: false });
      await tool?.handler({ all: true, read: true });
      expect(calls(client)).toEqual([
        "PATCH /api/notification/n1/unread",
        "PATCH /api/notification/n2/unread",
        "PATCH /api/notification/read-all",
      ]);
      client.json.mockClear();
      for (const args of [
        { read: true },
        { ids: ["n1"], all: true, read: true },
        { all: true, read: false },
      ]) {
        expect((await tool?.handler(args))?.isError).toBe(true);
      }
      expect(client.json).not.toHaveBeenCalled();
    });

    it("get_task_references and list_duplicate_suggestions are reads", async () => {
      const { tools, client } = setup();
      for (const name of [
        "get_task_references",
        "list_duplicate_suggestions",
      ]) {
        expect(tools.get(name)?.config.annotations?.readOnlyHint).toBe(true);
        await tools.get(name)?.handler({ taskId: "t/1" });
      }
      expect(calls(client)).toEqual([
        "GET /api/reference/task/t%2F1",
        "GET /api/duplicate-suggestion/task/t%2F1",
      ]);
    });

    it("list_task_links reads and set_task_link adds or removes one link", async () => {
      const { tools, client } = setup();
      await tools.get("list_task_links")?.handler({ taskId: "t1" });
      await tools
        .get("set_task_link")
        ?.handler({ taskId: "t1", url: "https://x.test/a", title: "A" });
      await tools.get("set_task_link")?.handler({ taskId: "t1", remove: "l1" });
      expect(calls(client)).toEqual([
        "GET /api/external-link/task/t1",
        "POST /api/external-link/task/t1",
        "DELETE /api/external-link/task/t1/l1",
      ]);
      expect(bodyOf(client, 1)).toEqual({
        url: "https://x.test/a",
        title: "A",
      });
      client.json.mockClear();
      for (const args of [
        { taskId: "t1" },
        { taskId: "t1", url: "https://x.test", remove: "l1" },
      ]) {
        expect((await tools.get("set_task_link")?.handler(args))?.isError).toBe(
          true,
        );
      }
      expect(client.json).not.toHaveBeenCalled();
    });

    it("design_review requests with a reviewer or approves", async () => {
      const { tools, client } = setup();
      const tool = tools.get("design_review");
      await tool?.handler({
        taskId: "t1",
        action: "request",
        reviewerId: "u2",
      });
      await tool?.handler({ taskId: "t1", action: "approve" });
      expect(calls(client)).toEqual([
        "POST /api/design-review/task/t1",
        "POST /api/design-review/task/t1/approve",
      ]);
      expect(bodyOf(client, 0)).toEqual({ reviewerId: "u2" });
      client.json.mockClear();
      expect(
        (await tool?.handler({ taskId: "t1", action: "request" }))?.isError,
      ).toBe(true);
      expect(client.json).not.toHaveBeenCalled();
    });
  });

  describe("document and library tools", () => {
    type Doc = Record<string, unknown>;
    const doc = (extra: Doc = {}): Doc => ({
      id: "d1",
      title: "Plan",
      status: "draft",
      topicId: null,
      isFolder: false,
      content: "Old text",
      contentHash: "h1",
      ...extra,
    });
    const setup = (
      impl?: (path: string, init?: RequestInit) => unknown,
      headers?: Record<string, string>,
    ) => {
      const { server, tools } = createServerMock();
      const respond = (path: string, init?: RequestInit) =>
        impl ? impl(path, init) : { ok: true };
      const client = {
        json: vi.fn((path: string, init?: RequestInit) =>
          Promise.resolve(respond(path, init)),
        ),
        jsonWithHeaders: vi.fn((path: string, init?: RequestInit) =>
          Promise.resolve({
            data: respond(path, init),
            headers: new Headers(headers),
          }),
        ),
      };
      registerTools(server as never, { client: client as never });
      return { tools, client };
    };
    const calls = (client: { json: { mock: { calls: unknown[][] } } }) =>
      client.json.mock.calls.map(
        (c) => `${(c[1] as RequestInit | undefined)?.method ?? "GET"} ${c[0]}`,
      );
    const bodyOf = (
      client: { json: { mock: { calls: unknown[][] } } },
      i: number,
    ) => JSON.parse((initOf(client.json.mock.calls[i]).body ?? "{}") as string);
    const base = "/api/document/workspace/ws1";

    it("list_documents builds the query, slices to limit, and reads the tree", async () => {
      const { tools, client } = setup(() =>
        Array.from({ length: 5 }, (_, i) => ({ id: `d${i}` })),
      );
      const tool = tools.get("list_documents");
      expect(tool?.config.annotations?.readOnlyHint).toBe(true);
      const result = await tool?.handler({
        workspaceId: "ws1",
        filter: "mine",
        parentDocumentId: "root",
        limit: 2,
      });
      expect(client.json).toHaveBeenCalledWith(
        `${base}?filter=mine&parentDocumentId=root`,
        { method: "GET" },
      );
      const out = JSON.parse(result?.content[0]?.text ?? "{}");
      expect(out.items).toHaveLength(2);
      expect(out).toMatchObject({ total: 5, truncated: true });
      client.json.mockClear();
      await tool?.handler({ workspaceId: "ws1", view: "tree" });
      expect(calls(client)).toEqual([`GET ${base}/tree`]);
    });

    it("get_document file words reads the Library words route", async () => {
      const { tools, client } = setup((path) =>
        path.includes("/file-words") ? { text: "words" } : doc(),
      );
      await tools.get("get_document")?.handler({
        workspaceId: "ws1",
        documentId: "d1",
        includeFileWords: true,
      });
      expect(calls(client)).toEqual([
        `GET ${base}/d1`,
        "GET /api/library/workspace/ws1/document/d1/file-words",
      ]);
      client.json.mockClear();
      await tools
        .get("get_document")
        ?.handler({ workspaceId: "ws1", documentId: "d1" });
      expect(calls(client)).toEqual([`GET ${base}/d1`]);
    });

    it("create_document posts a page with no kind or access, and refuses a folder with text", async () => {
      const { tools, client } = setup();
      const tool = tools.get("create_document");
      await tool?.handler({
        workspaceId: "ws1",
        title: "Notes",
        markdown: "# Hi",
        private: true,
      });
      expect(calls(client)).toEqual(["POST /api/document"]);
      const body = bodyOf(client, 0);
      expect(body).toMatchObject({
        workspaceId: "ws1",
        title: "Notes",
        content: "# Hi",
        private: true,
      });
      expect(body).not.toHaveProperty("kind");
      expect(body).not.toHaveProperty("generalAccess");
      client.json.mockClear();
      const folder = await tool?.handler({
        workspaceId: "ws1",
        title: "F",
        isFolder: true,
        markdown: "text",
      });
      const big = await tool?.handler({
        workspaceId: "ws1",
        title: "B",
        markdown: "x".repeat(900_001),
      });
      expect(folder?.isError).toBe(true);
      expect(big?.isError).toBe(true);
      expect(client.json).not.toHaveBeenCalled();
    });

    it("update_document refuses a current document with no PATCH sent", async () => {
      const { tools, client } = setup(() =>
        doc({ status: "current", topicId: "tp" }),
      );
      const result = await tools.get("update_document")?.handler({
        workspaceId: "ws1",
        documentId: "d1",
        baseHash: "h1",
        markdown: "New",
      });
      expect(result?.isError).toBe(true);
      expect(result?.content[0]?.text).toContain("file_document");
      expect(calls(client)).toEqual([`GET ${base}/d1`]);
    });

    it("update_document refuses in_review and superseded documents", async () => {
      for (const status of ["in_review", "superseded"]) {
        const { tools, client } = setup(() => doc({ status }));
        const result = await tools.get("update_document")?.handler({
          workspaceId: "ws1",
          documentId: "d1",
          baseHash: "h1",
          title: "T",
        });
        expect(result?.isError).toBe(true);
        expect(calls(client)).toEqual([`GET ${base}/d1`]);
      }
    });

    it("update, move and restore refuse any document with a topicId or a status other than draft", async () => {
      const cases: Array<[string, Record<string, unknown>]> = [
        ["update_document", { baseHash: "h1", title: "T" }],
        ["move_document", { scope: "team" }],
        ["restore_document", { versionId: "v1", baseHash: "h1" }],
      ];
      for (const [name, args] of cases) {
        for (const head of [
          { status: "draft", topicId: "tp" },
          { status: "superseded" },
          { status: "in_review", topicId: "tp" },
        ]) {
          const { tools, client } = setup(() => doc(head));
          const result = await tools
            .get(name)
            ?.handler({ workspaceId: "ws1", documentId: "d1", ...args });
          expect(result?.isError, `${name} ${JSON.stringify(head)}`).toBe(true);
          expect(calls(client), name).toEqual([`GET ${base}/d1`]);
        }
      }
    });

    it("update_document needs baseHash for a text change and sends none for a title", async () => {
      const { tools, client } = setup(() => doc());
      const tool = tools.get("update_document");
      const refused = await tool?.handler({
        workspaceId: "ws1",
        documentId: "d1",
        markdown: "New",
      });
      expect(refused?.isError).toBe(true);
      expect(client.json).not.toHaveBeenCalled();
      await tool?.handler({
        workspaceId: "ws1",
        documentId: "d1",
        title: "T2",
      });
      const patch = client.json.mock.calls.at(-1);
      expect(patch?.[0]).toBe(`${base}/d1`);
      expect(initOf(patch).method).toBe("PATCH");
      expect(bodyOf(client, client.json.mock.calls.length - 1)).toEqual({
        title: "T2",
        refuseWhileCoediting: true,
      });
    });

    it("update_document replaces with baseHash and refuseWhileCoediting", async () => {
      const { tools, client } = setup(() => doc());
      await tools.get("update_document")?.handler({
        workspaceId: "ws1",
        documentId: "d1",
        baseHash: "h1",
        markdown: "New",
      });
      expect(bodyOf(client, 1)).toEqual({
        content: "New",
        baseHash: "h1",
        refuseWhileCoediting: true,
      });
    });

    it("update_document append sends old plus new text with the hash, and refuses a stale hash", async () => {
      const { tools, client } = setup(() => doc());
      const tool = tools.get("update_document");
      await tool?.handler({
        workspaceId: "ws1",
        documentId: "d1",
        baseHash: "h1",
        markdown: "More",
        mode: "append",
      });
      expect(bodyOf(client, 1)).toMatchObject({
        content: "Old text\n\nMore",
        baseHash: "h1",
      });
      client.json.mockClear();
      const stale = await tool?.handler({
        workspaceId: "ws1",
        documentId: "d1",
        baseHash: "old",
        markdown: "More",
        mode: "append",
      });
      expect(stale?.isError).toBe(true);
      expect(calls(client)).toEqual([`GET ${base}/d1`]);
    });

    it("update_document never offers kind or generalAccess", () => {
      const { tools } = setup();
      const schema = tools.get("update_document")?.config.inputSchema as {
        shape?: Record<string, unknown>;
      };
      expect(Object.keys(schema.shape ?? {})).not.toContain("kind");
      expect(Object.keys(schema.shape ?? {})).not.toContain("generalAccess");
    });

    it("move_document routes to location or parent and refuses in_review", async () => {
      const { tools, client } = setup(() => doc());
      const tool = tools.get("move_document");
      await tool?.handler({
        workspaceId: "ws1",
        documentId: "d1",
        scope: "private",
      });
      await tool?.handler({
        workspaceId: "ws1",
        documentId: "d1",
        parentDocumentId: null,
      });
      expect(calls(client).filter((c) => c.startsWith("PUT"))).toEqual([
        `PUT ${base}/d1/location`,
        `PUT ${base}/d1/parent`,
      ]);
      const put = client.json.mock.calls.filter(
        (c) => initOf(c).method === "PUT",
      );
      expect(JSON.parse(initOf(put[0]).body as string)).toEqual({
        scope: "private",
      });
      expect(JSON.parse(initOf(put[1]).body as string)).toEqual({
        parentDocumentId: null,
      });
      const filed = setup(() => doc({ status: "in_review", topicId: "tp" }));
      const result = await filed.tools
        .get("move_document")
        ?.handler({ workspaceId: "ws1", documentId: "d1", scope: "team" });
      expect(result?.isError).toBe(true);
      expect(calls(filed.client)).toEqual([`GET ${base}/d1`]);
      const both = await tool?.handler({
        workspaceId: "ws1",
        documentId: "d1",
        scope: "team",
        parentDocumentId: "p",
      });
      expect(both?.isError).toBe(true);
    });

    it("delete_document sends DELETE with children and never calls /permanent", async () => {
      const { tools, client } = setup();
      const tool = tools.get("delete_document");
      expect(tool?.config.annotations?.destructiveHint).toBe(true);
      await tool?.handler({
        workspaceId: "ws1",
        documentId: "d1",
        children: "lift",
      });
      await tool?.handler({ workspaceId: "ws1", documentId: "d2" });
      expect(calls(client)).toEqual([
        `DELETE ${base}/d1?children=lift`,
        `DELETE ${base}/d2`,
      ]);
      expect(calls(client).join(" ")).not.toContain("permanent");
    });

    it("restore_document restores from trash, or a version with baseHash", async () => {
      const { tools, client } = setup(() => doc());
      const tool = tools.get("restore_document");
      await tool?.handler({ workspaceId: "ws1", documentId: "d1" });
      await tool?.handler({
        workspaceId: "ws1",
        documentId: "d1",
        versionId: "v1",
        baseHash: "h1",
      });
      expect(calls(client)).toEqual([
        `POST ${base}/d1/restore`,
        `GET ${base}/d1`,
        `POST ${base}/d1/versions/v1/restore`,
      ]);
      client.json.mockClear();
      const result = await tool?.handler({
        workspaceId: "ws1",
        documentId: "d1",
        versionId: "v1",
      });
      expect(result?.isError).toBe(true);
      expect(client.json).not.toHaveBeenCalled();
    });

    it("restore_document with versionId refuses current and in_review documents with no POST sent", async () => {
      for (const d of [
        doc({ status: "current", topicId: "tp" }),
        doc({ status: "in_review", topicId: "tp" }),
      ]) {
        const { tools, client } = setup(() => d);
        const result = await tools.get("restore_document")?.handler({
          workspaceId: "ws1",
          documentId: "d1",
          versionId: "v1",
          baseHash: "h1",
        });
        expect(result?.isError).toBe(true);
        expect(calls(client)).toEqual([`GET ${base}/d1`]);
      }
    });

    it("restore_document version restore sends refuseWhileCoediting", async () => {
      const { tools, client } = setup(() => doc());
      await tools.get("restore_document")?.handler({
        workspaceId: "ws1",
        documentId: "d1",
        versionId: "v1",
        baseHash: "h1",
      });
      expect(calls(client)).toEqual([
        `GET ${base}/d1`,
        `POST ${base}/d1/versions/v1/restore`,
      ]);
      expect(bodyOf(client, 1)).toEqual({
        baseHash: "h1",
        refuseWhileCoediting: true,
      });
    });

    it("move_document by parent refuses current documents", async () => {
      const { tools, client } = setup(() =>
        doc({ status: "current", topicId: "tp" }),
      );
      const result = await tools.get("move_document")?.handler({
        workspaceId: "ws1",
        documentId: "d1",
        parentDocumentId: "p1",
      });
      expect(result?.isError).toBe(true);
      expect(calls(client)).toEqual([`GET ${base}/d1`]);
    });

    it("restore_document and bulk_update_tasks are marked destructive", () => {
      const { tools } = setup();
      for (const n of ["restore_document", "bulk_update_tasks"]) {
        expect(tools.get(n)?.config.annotations?.destructiveHint).toBe(true);
      }
    });

    it("list_document_versions and list_document_comments are reads", async () => {
      const { tools, client } = setup();
      for (const name of ["list_document_versions", "list_document_comments"]) {
        expect(tools.get(name)?.config.annotations?.readOnlyHint).toBe(true);
        await tools
          .get(name)
          ?.handler({ workspaceId: "ws1", documentId: "d1" });
      }
      expect(calls(client)).toEqual([
        `GET ${base}/d1/versions`,
        `GET ${base}/d1/comments`,
      ]);
    });

    it("comment_on_document builds mention tags", async () => {
      const { tools, client } = setup();
      await tools.get("comment_on_document")?.handler({
        workspaceId: "ws1",
        documentId: "d1",
        content: "Look",
        mentionUserIds: ["u1", "u1", "u2"],
        parentId: "c0",
        quotedText: "Old",
      });
      expect(calls(client)).toEqual([`POST ${base}/d1/comments`]);
      expect(bodyOf(client, 0)).toEqual({
        content:
          '<kaneo-mention id="u1" label=""></kaneo-mention> <kaneo-mention id="u2" label=""></kaneo-mention> Look',
        parentId: "c0",
        quotedText: "Old",
      });
    });

    it("list_library_files sends source ticket or document, never chat, and returns the cursor header", async () => {
      const { tools, client } = setup(() => [{ id: "f1" }], {
        "X-Next-Cursor": "cur2",
      });
      const tool = tools.get("list_library_files");
      const result = await tool?.handler({
        workspaceId: "ws1",
        source: "document",
        q: "plan",
        cursor: "cur1",
      });
      expect(client.jsonWithHeaders.mock.calls[0]?.[0]).toBe(
        "/api/file-library/workspace/ws1/files?q=plan&source=document&cursor=cur1",
      );
      expect(JSON.parse(result?.content[0]?.text ?? "{}")).toEqual({
        files: [{ id: "f1" }],
        nextCursor: "cur2",
      });
      expect(() =>
        tool?.config.inputSchema?.parse({ workspaceId: "ws1", source: "chat" }),
      ).toThrow();
      expect(() =>
        tool?.config.inputSchema?.parse({ workspaceId: "ws1" }),
      ).toThrow();
    });

    it("set_task_topic links with PUT and unlinks with DELETE", async () => {
      const { tools, client } = setup();
      const tool = tools.get("set_task_topic");
      await tool?.handler({
        workspaceId: "ws1",
        topicId: "tp",
        taskId: "t1",
        linked: true,
      });
      await tool?.handler({
        workspaceId: "ws1",
        topicId: "tp",
        taskId: "t1",
        linked: false,
      });
      expect(calls(client)).toEqual([
        "PUT /api/topic/workspace/ws1/tp/task/t1",
        "DELETE /api/topic/workspace/ws1/tp/task/t1",
      ]);
    });

    it("tells the assistant to search, then fetch", () => {
      expect(SERVER_INSTRUCTIONS).toContain("call search, then fetch");
      expect(SERVER_INSTRUCTIONS).toContain("file param");
      expect(SERVER_INSTRUCTIONS.indexOf("get_my_day")).toBeLessThan(
        SERVER_INSTRUCTIONS.indexOf("search"),
      );
    });

    it("tells the assistant to edit only pages that are not on a topic", () => {
      expect(SERVER_INSTRUCTIONS).toContain(
        "Edit a document's text only when it is not on a topic; for a topic's document, save a revision with file_document.",
      );
    });
  });
});
