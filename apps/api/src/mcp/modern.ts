import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { SERVER_INSTRUCTIONS } from "@kaneo/mcp/tools";
import { readOnlyRegistrar } from "./read-only";
import { registerMcpTools, toMcpToolRegistrar } from "./tools";
import { registerModernMcpEvents } from "./events/register";
import { MCP_BODY_BYTES, MCP_MAX_TOOL_INPUT_ELEMENTS } from "./request-bounds";

/** Create a stateless MCP 2026 handler with a fresh server per request. */
export function createModernMcpHandler(
  token: string,
  apiUrl: string,
  opts: { readOnly?: boolean; userId?: string } = {},
): ReturnType<typeof createMcpHandler> {
  return createMcpHandler(
    () => {
      const server = new McpServer(
        {
          name: "kaneo-mcp",
          version: "1.0.0",
        },
        {
          instructions: SERVER_INSTRUCTIONS,
          maxToolInputElements: MCP_MAX_TOOL_INPUT_ELEMENTS,
        },
      );
      const registrar = toMcpToolRegistrar(server);
      registerMcpTools(
        opts.readOnly ? readOnlyRegistrar(registrar) : registrar,
        apiUrl,
        token,
      );
      if (opts.userId) registerModernMcpEvents(server, opts.userId);
      return server;
    },
    {
      legacy: "reject",
      maxRequestBodySize: MCP_BODY_BYTES,
    },
  );
}
