import {
  McpServer,
  ResourceTemplate,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import { SERVER_INSTRUCTIONS } from "@kaneo/mcp/tools";
import { readOnlyRegistrar } from "./read-only";
import { registerMcpTools, toMcpToolRegistrar } from "./tools";
import { MCP_MAX_TOOL_INPUT_ELEMENTS } from "./request-bounds";
import { registerLegacyMcpEvents } from "./events/register";

export function createMcpServerForUser(
  token: string,
  internalApiUrl: string,
  opts: { readOnly?: boolean; userId?: string } = {},
): McpServer {
  const server = new McpServer(
    { name: "kaneo-mcp", version: "1.0.0" },
    {
      instructions: SERVER_INSTRUCTIONS,
      maxToolInputElements: MCP_MAX_TOOL_INPUT_ELEMENTS,
    },
  );
  const registrar = toMcpToolRegistrar(server, { ResourceTemplate });
  registerMcpTools(
    opts.readOnly ? readOnlyRegistrar(registrar) : registrar,
    internalApiUrl,
    token,
  );
  if (opts.userId) registerLegacyMcpEvents(server.server, opts.userId);
  return server;
}
