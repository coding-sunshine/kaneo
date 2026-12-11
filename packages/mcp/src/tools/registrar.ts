import type {
  CallToolResult,
  GetPromptResult,
  ReadResourceResult,
  ToolAnnotations,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { errorResult, structuredResult } from "../utils/mcp-result.js";

export type ToolClient = {
  readonly usingApiKey?: boolean;
  json<T = unknown>(
    path: string,
    init?: RequestInit & { timeoutMs?: number },
  ): Promise<T>;
  // Optional so a small test double can leave it out; the real clients all
  // have it. A tool that needs a response header must check it is there.
  jsonWithHeaders?<T = unknown>(
    path: string,
    init?: RequestInit & { timeoutMs?: number },
  ): Promise<{ data: T; headers: Headers }>;
};

export type ElicitParams = {
  message: string;
  requestedSchema: Record<string, unknown>;
};
export type ElicitOutcome = {
  action: "accept" | "decline" | "cancel";
  content?: Record<string, unknown>;
};

/** What a tool callback learns about the call it is answering. */
export type ToolCallContext = {
  /** Answers a client sent back after an `input_required` result (2026-07-28). */
  inputResponses?: Record<string, unknown>;
  /** Ask the person now, on a transport that can push a request (stdio). */
  elicit?: (params: ElicitParams) => Promise<ElicitOutcome>;
  /** True when the client declared elicitation and this call may ask inline. */
  canAskInline: boolean;
};

/** A finished tool result, or an `inputRequired(...)` result passed through unchanged. */
export type ToolResult =
  | CallToolResult
  | ({ resultType: "input_required" } & Record<string, unknown>);

export type PromptConfig = {
  title?: string;
  description?: string;
  argsSchema: z.ZodObject;
};
export type ResourceMeta = {
  title?: string;
  description?: string;
  mimeType?: string;
  _meta?: Record<string, unknown>;
};

export type ToolRegistrar = {
  registerTool(
    name: string,
    config: {
      title?: string;
      description: string;
      inputSchema: z.ZodObject;
      outputSchema?: z.ZodObject;
      annotations?: ToolAnnotations;
      _meta?: Record<string, unknown>;
    },
    callback: (args: unknown, call?: ToolCallContext) => Promise<ToolResult>,
  ): unknown;
  // The agent's collector leaves these out, so prompts and resources never
  // reach the in-app agent.
  registerPrompt?(
    name: string,
    config: PromptConfig,
    callback: (args: unknown) => Promise<GetPromptResult>,
  ): unknown;
  registerResource?(
    name: string,
    uriOrTemplate:
      | string
      | { uriTemplate: string; list?: () => Promise<{ resources: unknown[] }> },
    meta: ResourceMeta,
    callback: (
      uri: URL,
      variables: Record<string, string | string[]>,
    ) => Promise<ReadResourceResult>,
  ): unknown;
};

/** Like `run` in register.ts, but the result carries `structuredContent`. */
export async function runStructured(
  fn: () => Promise<Record<string, unknown>> | Record<string, unknown>,
): Promise<CallToolResult> {
  try {
    return structuredResult(await fn());
  } catch (e) {
    return errorResult(e instanceof Error ? e.message : String(e));
  }
}

/**
 * The local `registerTool`: validates args with the tool's own schema, then
 * hands the parsed args and the call context to the callback.
 */
export function withArgValidation(server: ToolRegistrar) {
  return <S extends z.ZodObject>(
    name: string,
    config: {
      title?: string;
      description: string;
      inputSchema: S;
      outputSchema?: z.ZodObject;
      annotations?: ToolAnnotations;
      _meta?: Record<string, unknown>;
    },
    callback: (
      args: z.output<S>,
      call?: ToolCallContext,
    ) => Promise<ToolResult>,
  ) =>
    server.registerTool(name, config, async (args, call) => {
      const parsed = config.inputSchema.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      return callback(parsed.data, call);
    });
}
