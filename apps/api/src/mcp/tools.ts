import { getClientUrl } from "../utils/client-url";
import { registerTools, type ToolRegistrar } from "@kaneo/mcp/tools";
import type { ToolCallContext, ToolResult } from "@kaneo/mcp/tools";
import { ResourceTemplate as ModernResourceTemplate } from "@modelcontextprotocol/server";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";

export type McpToolRegistrar = ToolRegistrar;

/** What the 2026 server hands every callback; the legacy SDK passes none of it. */
type RequestContext = {
  mcpReq?: { inputResponses?: Record<string, unknown> };
};

// Loose on purpose: the 2026 server and the legacy SDK type these differently,
// so the adapter casts to the one shape it calls.
type ShapeToolServer = {
  registerTool: (...args: never[]) => unknown;
  registerPrompt?: (...args: never[]) => unknown;
  registerResource?: (...args: never[]) => unknown;
  /** The underlying protocol server; its capabilities are backfilled per request. */
  server?: {
    getClientCapabilities?(): { elicitation?: unknown } | undefined;
  };
};

type ShapeRegisterTool = (
  name: string,
  config: {
    title?: string;
    description: string;
    inputSchema: z.ZodRawShape;
    outputSchema?: z.ZodRawShape;
    annotations?: ToolAnnotations;
    _meta?: Record<string, unknown>;
  },
  callback: (args: unknown, ctx?: RequestContext) => Promise<ToolResult>,
) => unknown;
type ShapeRegisterPrompt = (
  name: string,
  config: {
    title?: string;
    description?: string;
    argsSchema: z.ZodRawShape;
  },
  callback: (args: unknown, ctx?: RequestContext) => unknown,
) => unknown;
type ShapeRegisterResource = (
  name: string,
  uriOrTemplate: unknown,
  meta: object,
  callback: (...args: never[]) => unknown,
) => unknown;

type TemplateCtor = new (
  uriTemplate: string,
  callbacks: { list: undefined },
) => unknown;

function callContext(
  server: ShapeToolServer,
  ctx: RequestContext | undefined,
): ToolCallContext {
  // Only a 2026 request carries `mcpReq`; the legacy remote cannot ask inline.
  if (!ctx?.mcpReq) return { canAskInline: false };
  return {
    ...(ctx.mcpReq.inputResponses !== undefined && {
      inputResponses: ctx.mcpReq.inputResponses,
    }),
    canAskInline: Boolean(
      server.server?.getClientCapabilities?.()?.elicitation,
    ),
  };
}

export function toMcpToolRegistrar(
  server: ShapeToolServer,
  opts: { ResourceTemplate?: TemplateCtor } = {},
): McpToolRegistrar {
  const Template =
    opts.ResourceTemplate ?? (ModernResourceTemplate as TemplateCtor);
  const registrar: McpToolRegistrar = {
    registerTool: (name, config, callback) =>
      (server.registerTool as ShapeRegisterTool).call(
        server,
        name,
        {
          description: config.description,
          inputSchema: config.inputSchema.shape,
          ...(config.outputSchema !== undefined && {
            outputSchema: config.outputSchema.shape,
          }),
          ...(config.title !== undefined && { title: config.title }),
          ...(config.annotations !== undefined && {
            annotations: config.annotations,
          }),
          ...(config._meta !== undefined && { _meta: config._meta }),
        },
        (args, ctx) => callback(args, callContext(server, ctx)),
      ),
  };
  const registerPrompt = server.registerPrompt as
    | ShapeRegisterPrompt
    | undefined;
  const registerResource = server.registerResource as
    | ShapeRegisterResource
    | undefined;
  if (registerPrompt) {
    // The raw-shape overload: the 2.4 server also takes a Standard Schema.
    registrar.registerPrompt = (name, config, callback) =>
      registerPrompt.call(
        server,
        name,
        {
          ...(config.title !== undefined && { title: config.title }),
          ...(config.description !== undefined && {
            description: config.description,
          }),
          argsSchema: config.argsSchema.shape,
        },
        (args: unknown) => callback(args),
      );
  }
  if (registerResource) {
    registrar.registerResource = (name, uriOrTemplate, meta, callback) => {
      if (typeof uriOrTemplate === "string") {
        // A static resource's callback gets (uri, ctx): no variables.
        return registerResource.call(
          server,
          name,
          uriOrTemplate as never,
          meta,
          ((uri: URL) => callback(uri, {})) as never,
        );
      }
      return registerResource.call(
        server,
        name,
        new Template(uriOrTemplate.uriTemplate, {
          list: uriOrTemplate.list,
        } as never) as never,
        meta,
        ((uri: URL, vars: Record<string, string | string[]>) =>
          callback(uri, vars)) as never,
      );
    };
  }
  return registrar;
}

class ApiClient {
  readonly usingApiKey = false;
  constructor(
    private baseUrl: string,
    private token: string,
  ) {}

  async json<T = unknown>(
    path: string,
    init?: RequestInit & { timeoutMs?: number },
  ): Promise<T> {
    return (await this.jsonWithHeaders<T>(path, init)).data;
  }

  async jsonWithHeaders<T = unknown>(
    path: string,
    options?: RequestInit & { timeoutMs?: number },
  ): Promise<{ data: T; headers: Headers }> {
    const { timeoutMs = 10_000, ...init } = options ?? {};
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.token}`);
    if (init.body != null && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const url = `${this.baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
    const res = await fetch(url, {
      ...init,
      headers,
      signal: init.signal
        ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs),
    });

    const text = await res.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    if (!res.ok) {
      const detail =
        typeof body === "object" && body !== null && "message" in body
          ? (body as { message: string }).message
          : typeof body === "string" && body.length > 0
            ? body.slice(0, 500)
            : `HTTP ${res.status}`;
      throw Object.assign(new Error(`${path}: ${detail}`), {
        status: res.status,
        code:
          typeof body === "object" &&
          body !== null &&
          "code" in body &&
          typeof (body as { code: unknown }).code === "string"
            ? (body as { code: string }).code
            : undefined,
      });
    }
    return { data: body as T, headers: res.headers };
  }
}

export function registerMcpTools(
  server: McpToolRegistrar,
  baseUrl: string,
  token: string,
): void {
  registerTools(server, {
    client: new ApiClient(baseUrl, token),
    webBaseUrl: getClientUrl(),
    apps: process.env.KANEO_MCP_APPS === "1",
  });
}
