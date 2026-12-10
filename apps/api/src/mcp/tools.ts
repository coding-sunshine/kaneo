import { getClientUrl } from "../utils/client-url";
import { registerTools, type ToolRegistrar } from "@kaneo/mcp/tools";
import type {
  CallToolResult,
  ToolAnnotations,
} from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";

export type McpToolRegistrar = ToolRegistrar;

type ShapeToolServer = {
  registerTool(
    name: string,
    config: {
      title?: string;
      description: string;
      inputSchema: z.ZodRawShape;
      outputSchema?: z.ZodRawShape;
      annotations?: ToolAnnotations;
      _meta?: Record<string, unknown>;
    },
    callback: (args: unknown) => Promise<CallToolResult>,
  ): unknown;
};

export function toMcpToolRegistrar(server: ShapeToolServer): McpToolRegistrar {
  return {
    registerTool: (name, config, callback) =>
      server.registerTool(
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
        (args) => callback(args),
      ),
  };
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
  });
}
