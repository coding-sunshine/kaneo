import { createRequire } from "node:module";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { AuthService } from "./auth/auth-service.js";
import { KaneoClient } from "./kaneo/client.js";
import { registerTools, SERVER_INSTRUCTIONS } from "./tools/register.js";
import { normalizeBaseUrl } from "./utils/normalize-base-url.js";

const require = createRequire(import.meta.url);
const { version: packageVersion } = require("../package.json") as {
  version: string;
};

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
  registerTools(server, { client, webBaseUrl });
  return server;
}
