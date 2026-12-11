import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import mcpRoutes, { mcpWellKnownRoutes } from "../../apps/api/src/mcp";
import { createModernMcpHandler } from "../../apps/api/src/mcp/modern";
import {
  readOnlyRegistrar,
  WRITE_PROMPTS,
} from "../../apps/api/src/mcp/read-only";

const authMocks = vi.hoisted(() => ({
  getSession: vi.fn(async () => ({
    user: { id: "test-user" },
    session: {},
  })),
}));

vi.mock("../../apps/api/src/auth", () => ({
  auth: { api: { getSession: authMocks.getSession } },
}));

const protocolVersion = "2026-07-28";

type Tool = { name: string; annotations?: { readOnlyHint?: boolean } };
type RpcBody = {
  result?: { tools?: Tool[]; prompts?: Array<{ name: string }> };
  error?: { message?: string };
};

async function rpcBody(response: Response): Promise<RpcBody> {
  const text = await response.text();
  const data = text
    .split("\n")
    .find((line) => line.startsWith("data: "))
    ?.slice(6);
  return JSON.parse(data ?? text) as RpcBody;
}

function modernRequest(
  path: string,
  method: string,
  id: number,
  params: Record<string, unknown> = {},
): Request {
  return new Request(`http://mcp.test${path}`, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      authorization: "Bearer test-token",
      "content-type": "application/json",
      "mcp-method": method,
      "mcp-protocol-version": protocolVersion,
      ...(method === "tools/call" ? { "mcp-name": String(params.name) } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": protocolVersion,
          "io.modelcontextprotocol/clientInfo": {
            name: "kaneo-readonly-test",
            version: "1.0.0",
          },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}

function legacyRequest(
  path: string,
  method: string,
  params: Record<string, unknown> = {},
): Request {
  return new Request(`http://mcp.test${path}`, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      authorization: "Bearer test-token",
      "content-type": "application/json",
      "mcp-session-id": "missing-session",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function expectOnlyReadOnly(tools: Tool[] | undefined) {
  expect(tools?.length).toBeGreaterThan(0);
  for (const tool of tools ?? []) {
    expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
  }
}

describe("read-only MCP endpoint", () => {
  it("lists only read-only tools on the modern path", async () => {
    const response = await mcpRoutes.request(
      modernRequest("/mcp/readonly", "tools/list", 1),
    );
    const names = (await rpcBody(response)).result?.tools ?? [];

    expect(response.status).toBe(200);
    expectOnlyReadOnly(names);
    expect(names.map((t) => t.name)).toContain("get_task");
    expect(names.map((t) => t.name)).not.toContain("create_task");
  });

  it("lists only read-only tools on the legacy path", async () => {
    const response = await mcpRoutes.request(
      legacyRequest("/mcp/readonly", "tools/list"),
    );
    const tools = (await rpcBody(response)).result?.tools;

    expect(response.status).toBe(200);
    expectOnlyReadOnly(tools);
    expect(tools?.map((t) => t.name)).not.toContain("delete_task");
  });

  it("keeps write tools on the full endpoint", async () => {
    const response = await mcpRoutes.request(
      modernRequest("/mcp", "tools/list", 1),
    );
    const names = ((await rpcBody(response)).result?.tools ?? []).map(
      (t) => t.name,
    );

    expect(names).toContain("create_task");
  });

  it("refuses a write tool call as an unknown tool", async () => {
    const apiFetch = vi.fn();
    vi.stubGlobal("fetch", apiFetch);

    const modern = await mcpRoutes.request(
      modernRequest("/mcp/readonly", "tools/call", 1, {
        name: "create_task",
        arguments: { title: "x" },
      }),
    );
    const modernBody = await rpcBody(modern);
    expect(JSON.stringify(modernBody)).toMatch(/not found|unknown/i);

    const legacy = await mcpRoutes.request(
      legacyRequest("/mcp/readonly", "tools/call", {
        name: "create_task",
        arguments: { title: "x" },
      }),
    );
    expect(JSON.stringify(await rpcBody(legacy))).toMatch(/not found|unknown/i);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("hides write prompts but not other prompts", async () => {
    const handler = createModernMcpHandler("test-token", "http://api.test", {
      readOnly: true,
    });
    const body = await rpcBody(
      await handler.fetch(modernRequest("/mcp", "prompts/list", 1)),
    );
    const names = (body.result?.prompts ?? []).map((p) => p.name);
    for (const name of WRITE_PROMPTS) expect(names).not.toContain(name);
    expect(WRITE_PROMPTS.has("conversation_to_tickets")).toBe(true);
  });

  it("registrar passes read tools, resources and safe prompts only", () => {
    const inner = {
      registerTool: vi.fn(),
      registerPrompt: vi.fn(),
      registerResource: vi.fn(),
    };
    const registrar = readOnlyRegistrar(inner);
    const schema = {} as never;
    const base = { description: "d", inputSchema: schema };
    const cb = async () => ({ content: [] });

    registrar.registerTool(
      "r",
      { ...base, annotations: { readOnlyHint: true } },
      cb,
    );
    registrar.registerTool(
      "w",
      { ...base, annotations: { readOnlyHint: false } },
      cb,
    );
    registrar.registerTool("none", base, cb);
    registrar.registerPrompt?.("conversation_to_tickets", {} as never, cb);
    registrar.registerPrompt?.("standup", {} as never, cb);
    registrar.registerResource?.("res", "kaneo://x", {} as never, cb as never);

    expect(inner.registerTool.mock.calls.map((c) => c[0])).toEqual(["r"]);
    expect(inner.registerPrompt.mock.calls.map((c) => c[0])).toEqual([
      "standup",
    ]);
    expect(inner.registerResource).toHaveBeenCalledTimes(1);
  });

  it("points the 401 at the read-only protected-resource metadata", async () => {
    const response = await mcpRoutes.request("/mcp/readonly", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate") ?? "").toContain(
      "/.well-known/oauth-protected-resource/api/mcp/readonly",
    );
  });

  it("serves the read-only well-known document from both routers", async () => {
    const path = "/.well-known/oauth-protected-resource/api/mcp/readonly";
    const fromMcp = await mcpRoutes.request(path);
    const fromWellKnown =
      await mcpWellKnownRoutes("https://kaneo.test").request(path);

    expect(((await fromMcp.json()) as { resource: string }).resource).toMatch(
      /\/api\/mcp\/readonly$/,
    );
    expect(await fromWellKnown.json()).toEqual({
      resource: "https://kaneo.test/api/mcp/readonly",
      authorization_servers: ["https://kaneo.test/api"],
    });
  });
});
