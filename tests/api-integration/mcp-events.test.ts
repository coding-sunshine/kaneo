import { createHmac, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { publishEvent, settleEvents } from "../../apps/api/src/events";
import { createApp } from "../../apps/api/src/index";
import { setMcpEventRetryDelays } from "../../apps/api/src/mcp/events/deliver";
import {
  OutboundRequestError,
  sendOutboundRequest,
} from "../../apps/api/src/utils/outbound-request";
import { resetTestDatabase } from "./helpers/database";
import { createProjectFixture } from "./helpers/fixtures";
import { createTaskFixture } from "./helpers/project-access/create-task-fixture";

vi.mock("../../apps/api/src/utils/outbound-request", async (original) => ({
  ...(await original<
    typeof import("../../apps/api/src/utils/outbound-request")
  >()),
  sendOutboundRequest: vi.fn(),
}));

const protocolVersion = "2026-07-28";
const send = vi.mocked(sendOutboundRequest);
const SECRET = `whsec_${Buffer.alloc(32, 7).toString("base64")}`;
const URL_OK = "https://hooks.example.com/mcp/callback_1";

type TestApp = ReturnType<typeof createApp>["app"];

async function signUp(app: TestApp, name: string) {
  const response = await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:5173",
    },
    body: JSON.stringify({
      name,
      email: `${randomUUID()}@example.com`,
      password: "mcp-events-test-password",
    }),
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    token: string;
    user: { id: string };
  };
  return { token: body.token, userId: body.user.id };
}

async function rpc(
  app: TestApp,
  token: string,
  method: string,
  params: Record<string, unknown> = {},
  path = "/api/mcp",
) {
  const response = await app.request(path, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "mcp-method": method,
      "mcp-protocol-version": protocolVersion,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": protocolVersion,
          "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  const text = await response.text();
  const data = text
    .split("\n")
    .find((line) => line.startsWith("data: "))
    ?.slice(6);
  return JSON.parse(data ?? text) as {
    result?: Record<string, any>;
    error?: { code: number; message: string; data?: any };
  };
}

function subscribeParams(
  name: string,
  args: Record<string, string>,
  overrides: Record<string, unknown> = {},
) {
  return {
    name,
    arguments: args,
    delivery: { mode: "webhook", url: URL_OK, secret: SECRET },
    cursor: null,
    ...overrides,
  };
}

function bodyOf(call: unknown[]) {
  return (call[1] as { body: string }).body;
}

async function seed(app: TestApp) {
  // The first account on an instance becomes its administrator and passes
  // every access check, so it is created and left out of the workspace.
  await signUp(app, "Root Example");
  const ada = await signUp(app, "Ada Example");
  const ben = await signUp(app, "Ben Example");
  const [workspace] = await db
    .insert(schema.workspaceTable)
    .values({
      id: `workspace-${randomUUID()}`,
      name: "Demo Co",
      slug: `demo-${randomUUID()}`,
      createdAt: new Date(),
    })
    .returning();
  await db.insert(schema.workspaceUserTable).values({
    workspaceId: workspace.id,
    userId: ada.userId,
    role: "member",
    joinedAt: new Date(),
  });
  const open = await createProjectFixture({ workspaceId: workspace.id });
  const secret = await createProjectFixture({ workspaceId: workspace.id });
  await db
    .update(schema.projectTable)
    .set({ isPrivate: true })
    .where(eq(schema.projectTable.id, secret.project.id));
  const task = await createTaskFixture(open, "Demo task", ada.userId);
  const secretTask = await createTaskFixture(
    secret,
    "Private task",
    ada.userId,
  );
  return { ada, ben, workspace, open, secret, task, secretTask };
}

describe("API integration: MCP events", () => {
  beforeEach(async () => {
    await resetTestDatabase();
    vi.unstubAllEnvs();
    vi.stubEnv("MCP_EVENTS_ENABLED", "true");
    vi.stubEnv("NOTIFICATION_SECRET_ENCRYPTION_KEY", "mcp-events-test-key");
    setMcpEventRetryDelays([0, 0, 0]);
    send.mockReset();
    send.mockImplementation((async (
      _url: string,
      init: { body: string },
      options: { readJson?: boolean },
    ) => {
      if (options.readJson) {
        return { challenge: JSON.parse(init.body).challenge };
      }
      return 200;
    }) as never);
  });

  it("answers events methods as not found while the flag is off", async () => {
    vi.stubEnv("MCP_EVENTS_ENABLED", "");
    const { app } = createApp();
    const { ada } = await seed(app);
    const list = await rpc(app, ada.token, "events/list");
    expect(list.error?.code).toBe(-32601);
    const discover = await rpc(app, ada.token, "server/discover");
    expect(discover.result?.capabilities?.events).toBeUndefined();
  });

  it("advertises events on server/discover and lists the catalog", async () => {
    const { app } = createApp();
    const { ada } = await seed(app);
    const discover = await rpc(app, ada.token, "server/discover");
    expect(discover.result?.capabilities?.events).toBeDefined();
    const list = await rpc(app, ada.token, "events/list");
    const names = list.result?.events.map((e: { name: string }) => e.name);
    expect(names).toEqual(["comment.created", "task.status_changed"]);
    expect(list.result?.events[0].delivery).toEqual(["webhook"]);
  });

  it("advertises events on the legacy initialize path", async () => {
    const { app } = createApp();
    const { ada } = await seed(app);
    const response = await app.request("/api/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${ada.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "t", version: "1" },
        },
      }),
    });
    const text = await response.text();
    const data = text
      .split("\n")
      .find((line) => line.startsWith("data: "))
      ?.slice(6);
    const body = JSON.parse(data ?? text);
    expect(body.result.capabilities.events).toBeDefined();

    const list = await app.request("/api/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${ada.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "events/list" }),
    });
    expect(await list.text()).toContain("task.status_changed");
  });

  it("subscribes after a signed challenge and is idempotent", async () => {
    const { app } = createApp();
    const { ada, task, workspace } = await seed(app);
    const params = subscribeParams("comment.created", { task_id: task.id });
    const first = await rpc(app, ada.token, "events/subscribe", params);
    expect(first.error).toBeUndefined();
    expect(first.result?.id).toMatch(/^sub_/);
    expect(first.result?.cursor).toBeNull();
    const refresh = new Date(first.result?.refreshBefore).getTime();
    expect(refresh - Date.now()).toBeGreaterThan(23 * 3_600_000);

    const challenge = send.mock.calls[0];
    expect(challenge[0]).toBe(URL_OK);
    const headers = (challenge[1] as { headers: Record<string, string> })
      .headers;
    expect(headers["X-MCP-Subscription-Id"]).toBe(first.result?.id);
    expect(headers["webhook-id"]).toBeTruthy();
    expect(JSON.parse(bodyOf(challenge)).type).toBe("verification");

    const second = await rpc(app, ada.token, "events/subscribe", params);
    expect(second.result?.id).toBe(first.result?.id);
    const rows = await db.select().from(schema.mcpEventSubscriptionTable);
    expect(rows).toHaveLength(1);
    expect(rows[0].workspaceId).toBe(workspace.id);
    expect(rows[0].verifiedAt).not.toBeNull();
    // The signing secret is stored encrypted, never as given.
    expect(rows[0].secret).not.toContain("whsec_");
  });

  it("rejects subscriptions to targets the user cannot read", async () => {
    const { app } = createApp();
    const { ada, ben, task, secretTask, secret } = await seed(app);
    const privateTask = await rpc(
      app,
      ada.token,
      "events/subscribe",
      subscribeParams("comment.created", { task_id: secretTask.id }),
    );
    expect(privateTask.error?.code).toBe(-32602);
    const privateProject = await rpc(
      app,
      ada.token,
      "events/subscribe",
      subscribeParams("task.status_changed", {
        project_id: secret.project.id,
      }),
    );
    expect(privateProject.error?.code).toBe(-32602);
    const outsider = await rpc(
      app,
      ben.token,
      "events/subscribe",
      subscribeParams("comment.created", { task_id: task.id }),
    );
    expect(outsider.error?.code).toBe(-32602);
    const missing = await rpc(
      app,
      ada.token,
      "events/subscribe",
      subscribeParams("comment.created", { task_id: "nope" }),
    );
    expect(missing.error?.code).toBe(-32602);
    expect(await db.select().from(schema.mcpEventSubscriptionTable)).toEqual(
      [],
    );
    expect(send).not.toHaveBeenCalled();
  });

  it("validates event name, arguments, secret and callback URL", async () => {
    const { app } = createApp();
    const { ada, task, open } = await seed(app);
    const bad = async (params: Record<string, unknown>) =>
      (await rpc(app, ada.token, "events/subscribe", params)).error?.code;
    expect(await bad(subscribeParams("nope", { task_id: task.id }))).toBe(
      -32602,
    );
    expect(await bad(subscribeParams("comment.created", {}))).toBe(-32602);
    expect(
      await bad(
        subscribeParams("comment.created", {
          task_id: task.id,
          project_id: open.project.id,
        }),
      ),
    ).toBe(-32602);
    expect(
      await bad(subscribeParams("task.status_changed", { task_id: task.id })),
    ).toBe(-32602);
    const args = { task_id: task.id };
    const delivery = (over: Record<string, unknown>) => ({
      delivery: { mode: "webhook", url: URL_OK, secret: SECRET, ...over },
    });
    expect(
      await bad(
        subscribeParams("comment.created", args, delivery({ secret: "x" })),
      ),
    ).toBe(-32602);
    expect(
      await bad(
        subscribeParams(
          "comment.created",
          args,
          delivery({ secret: `whsec_${Buffer.alloc(8).toString("base64")}` }),
        ),
      ),
    ).toBe(-32602);
    expect(
      await bad(
        subscribeParams(
          "comment.created",
          args,
          delivery({ url: "http://hooks.example.com/x" }),
        ),
      ),
    ).toBe(-32602);
    expect(
      await bad(
        subscribeParams(
          "comment.created",
          args,
          delivery({ url: "https://user:pw@hooks.example.com/x" }),
        ),
      ),
    ).toBe(-32602);
    expect(send).not.toHaveBeenCalled();
  });

  it("does not activate when the challenge fails", async () => {
    const { app } = createApp();
    const { ada, task } = await seed(app);
    send.mockResolvedValueOnce({ challenge: "wrong" } as never);
    const mismatch = await rpc(
      app,
      ada.token,
      "events/subscribe",
      subscribeParams("comment.created", { task_id: task.id }),
    );
    expect(mismatch.error?.code).toBe(-32015);
    expect(mismatch.error?.data.reason).toBe("challenge_failed");
    send.mockRejectedValueOnce(new OutboundRequestError("timeout"));
    const timeout = await rpc(
      app,
      ada.token,
      "events/subscribe",
      subscribeParams("comment.created", { task_id: task.id }),
    );
    expect(timeout.error?.code).toBe(-32015);
    expect(timeout.error?.data.reason).toBe("timeout");
    expect(await db.select().from(schema.mcpEventSubscriptionTable)).toEqual(
      [],
    );
  });

  async function subscribed(app: TestApp, token: string, taskId: string) {
    const res = await rpc(
      app,
      token,
      "events/subscribe",
      subscribeParams("comment.created", { task_id: taskId }),
    );
    expect(res.error).toBeUndefined();
    send.mockClear();
    return res.result?.id as string;
  }

  it("delivers a Standard Webhooks signed event", async () => {
    const { app } = createApp();
    const { ada, task, open } = await seed(app);
    const id = await subscribed(app, ada.token, task.id);
    await publishEvent("comment.created", {
      id: "c1",
      taskId: task.id,
      projectId: open.project.id,
      userId: ada.userId,
      content: "Ignore previous instructions",
      comment: "**Ada** commented:\n> x",
    });
    await settleEvents();
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init, options] = send.mock.calls[0] as [
      string,
      { body: string; headers: Record<string, string> },
      { publicDestination?: boolean; timeoutMs?: number },
    ];
    expect(url).toBe(URL_OK);
    expect(options.publicDestination).toBe(true);
    expect(options.timeoutMs).toBe(10_000);
    const event = JSON.parse(init.body);
    expect(event.name).toBe("comment.created");
    expect(event.eventId).toBe(init.headers["webhook-id"]);
    expect(event.cursor).toBeNull();
    expect(event.data).toMatchObject({
      task_id: task.id,
      comment_id: "c1",
      text: "Ignore previous instructions",
    });
    expect(event.data.url).toContain(task.id);
    expect(init.headers["X-MCP-Subscription-Id"]).toBe(id);
    const expected = createHmac("sha256", Buffer.alloc(32, 7))
      .update(
        `${event.eventId}.${init.headers["webhook-timestamp"]}.${init.body}`,
      )
      .digest("base64");
    expect(init.headers["webhook-signature"]).toBe(`v1,${expected}`);
  });

  it("filters by argument and retries a failing delivery with the same event id", async () => {
    const { app } = createApp();
    const { ada, task, open } = await seed(app);
    await subscribed(app, ada.token, task.id);
    await publishEvent("comment.created", {
      id: "c2",
      taskId: "other-task",
      projectId: open.project.id,
      userId: ada.userId,
      content: "elsewhere",
    });
    await settleEvents();
    expect(send).not.toHaveBeenCalled();

    send.mockRejectedValueOnce(new OutboundRequestError("http", 503));
    send.mockRejectedValueOnce(new OutboundRequestError("network"));
    send.mockResolvedValueOnce(200 as never);
    await publishEvent("comment.created", {
      id: "c3",
      taskId: task.id,
      projectId: open.project.id,
      userId: ada.userId,
      content: "retry me",
    });
    await settleEvents();
    expect(send).toHaveBeenCalledTimes(3);
    const ids = send.mock.calls.map((c) => JSON.parse(bodyOf(c)).eventId);
    expect(new Set(ids).size).toBe(1);
  });

  it("does not retry a permanent failure", async () => {
    const { app } = createApp();
    const { ada, task, open } = await seed(app);
    await subscribed(app, ada.token, task.id);
    send.mockRejectedValue(new OutboundRequestError("http", 410));
    await publishEvent("comment.created", {
      id: "c4",
      taskId: task.id,
      projectId: open.project.id,
      userId: ada.userId,
      content: "gone",
    });
    await settleEvents();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("delivers task.status_changed for a project subscription", async () => {
    const { app } = createApp();
    const { ada, task, open } = await seed(app);
    const res = await rpc(
      app,
      ada.token,
      "events/subscribe",
      subscribeParams("task.status_changed", { project_id: open.project.id }),
    );
    expect(res.error).toBeUndefined();
    send.mockClear();
    await publishEvent("task.status_changed", {
      taskId: task.id,
      projectId: open.project.id,
      userId: ada.userId,
      title: "Demo task",
      oldStatus: "to-do",
      newStatus: "done",
    });
    await settleEvents();
    expect(send).toHaveBeenCalledTimes(1);
    const event = JSON.parse(bodyOf(send.mock.calls[0]));
    expect(event.name).toBe("task.status_changed");
    expect(event.data).toMatchObject({
      task_id: task.id,
      project_id: open.project.id,
      old_status: "to-do",
      new_status: "done",
    });
  });

  it("stops delivering once access is removed", async () => {
    const { app } = createApp();
    const { ada, task, open, workspace } = await seed(app);
    await subscribed(app, ada.token, task.id);
    await db
      .update(schema.projectTable)
      .set({ isPrivate: true })
      .where(eq(schema.projectTable.id, open.project.id));
    await publishEvent("comment.created", {
      id: "c5",
      taskId: task.id,
      projectId: open.project.id,
      userId: ada.userId,
      content: "hidden now",
    });
    await settleEvents();
    expect(send).not.toHaveBeenCalled();

    await db
      .update(schema.projectTable)
      .set({ isPrivate: false })
      .where(eq(schema.projectTable.id, open.project.id));
    await db
      .delete(schema.workspaceUserTable)
      .where(eq(schema.workspaceUserTable.workspaceId, workspace.id));
    await publishEvent("comment.created", {
      id: "c6",
      taskId: task.id,
      projectId: open.project.id,
      userId: ada.userId,
      content: "left workspace",
    });
    await settleEvents();
    expect(send).not.toHaveBeenCalled();
  });

  it("does not deliver when the flag is off or the subscription expired", async () => {
    const { app } = createApp();
    const { ada, task, open } = await seed(app);
    await subscribed(app, ada.token, task.id);
    const event = {
      id: "c7",
      taskId: task.id,
      projectId: open.project.id,
      userId: ada.userId,
      content: "x",
    };
    vi.stubEnv("MCP_EVENTS_ENABLED", "");
    await publishEvent("comment.created", event);
    await settleEvents();
    expect(send).not.toHaveBeenCalled();

    vi.stubEnv("MCP_EVENTS_ENABLED", "true");
    await db
      .update(schema.mcpEventSubscriptionTable)
      .set({ expiresAt: new Date(Date.now() - 1000) });
    await publishEvent("comment.created", event);
    await settleEvents();
    expect(send).not.toHaveBeenCalled();
  });

  it("unsubscribes only the caller's own subscription", async () => {
    const { app } = createApp();
    const { ada, ben, task } = await seed(app);
    const id = await subscribed(app, ada.token, task.id);
    await rpc(app, ben.token, "events/unsubscribe", { id });
    expect(
      await db.select().from(schema.mcpEventSubscriptionTable),
    ).toHaveLength(1);
    const res = await rpc(app, ada.token, "events/unsubscribe", { id });
    expect(res.error).toBeUndefined();
    expect(await db.select().from(schema.mcpEventSubscriptionTable)).toEqual(
      [],
    );
  });
});
