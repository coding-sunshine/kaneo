import { createRequire } from "node:module";
import {
  McpServer,
  ResourceTemplate,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import { AuthService } from "./auth/auth-service.js";
import { KaneoClient } from "./kaneo/client.js";
import type { ToolRegistrar } from "./tools/registrar.js";
import { registerTools, SERVER_INSTRUCTIONS } from "./tools/register.js";
import { normalizeBaseUrl } from "./utils/normalize-base-url.js";

const require = createRequire(import.meta.url);
const { version: packageVersion } = require("../package.json") as {
  version: string;
};

/**
 * Adapts the stdio server to the shared registrar: converts schemas to raw
 * shapes, passes prompts and resources through, and lets a tool ask the person
 * inline when the client declared elicitation.
 */
export function toStdioRegistrar(server: McpServer): ToolRegistrar {
  const canElicit = () =>
    Boolean(server.server.getClientCapabilities()?.elicitation);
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
        // biome-ignore lint: the SDK's result type is a subset of ToolResult
        ((args: unknown) =>
          callback(args, {
            canAskInline: canElicit(),
            ...(canElicit() && {
              elicit: async (p) => {
                const r = await server.server.elicitInput({
                  message: p.message,
                  requestedSchema: p.requestedSchema as never,
                });
                return {
                  action: r.action,
                  ...(r.content !== undefined && { content: r.content }),
                };
              },
            }),
          })) as never,
      ),
    registerPrompt: (name, config, callback) =>
      server.registerPrompt(
        name,
        {
          ...(config.title !== undefined && { title: config.title }),
          ...(config.description !== undefined && {
            description: config.description,
          }),
          argsSchema: config.argsSchema.shape as never,
        },
        ((args: unknown) => callback(args)) as never,
      ),
    registerResource: (name, uriOrTemplate, meta, callback) =>
      typeof uriOrTemplate === "string"
        ? server.registerResource(name, uriOrTemplate, meta, (uri) =>
            callback(uri, {}),
          )
        : server.registerResource(
            name,
            new ResourceTemplate(uriOrTemplate.uriTemplate, {
              list: uriOrTemplate.list as never,
            }),
            meta,
            (uri, vars) => callback(uri, vars),
          ),
  };
}

export function createMcpServer(): McpServer {
  const baseUrl = normalizeBaseUrl(
    process.env.KANEO_API_URL || "http://localhost:1337",
  );
  const clientId = process.env.KANEO_MCP_CLIENT_ID || "kaneo-mcp";
  const apiKey = process.env.KANEO_API_KEY || undefined;
  const auth = new AuthService({ baseUrl, clientId, apiKey });
  const client = new KaneoClient({ baseUrl, auth });
  const server = new McpServer(
    { name: "kaneo-mcp", version: packageVersion },
    { instructions: SERVER_INSTRUCTIONS },
  );
  // Our deploy serves the web app and the API from one origin.
  const webBaseUrl = normalizeBaseUrl(process.env.KANEO_CLIENT_URL || baseUrl);
  registerTools(toStdioRegistrar(server), { client, webBaseUrl });
  return server;
}
