import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vite-plus/test";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createMcpServer, toStdioRegistrar } from "./server.js";

describe("createMcpServer", () => {
  it("sends instructions that ask for get_current first in the initialize response", async () => {
    const server = createMcpServer();
    const client = new Client({ name: "instructions-test", version: "1.0.0" });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    const instructions = client.getInstructions() ?? "";
    expect(instructions.slice(0, 512)).toMatch(
      /call get_current before you draft or save/i,
    );
    await client.close();
  });

  it("routes a what-is-on-my-plate question to get_my_day", async () => {
    const server = createMcpServer();
    const client = new Client({ name: "my-day-test", version: "1.0.0" });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    expect(client.getInstructions() ?? "").toMatch(
      /on their plate[^.]*get_my_day/i,
    );
    await client.close();
  });

  it("lists a prompt and a resource template registered through toStdioRegistrar", async () => {
    const server = new McpServer({ name: "t", version: "1.0.0" });
    const registrar = toStdioRegistrar(server);
    registrar.registerPrompt?.(
      "standup",
      {
        title: "Standup",
        description: "Draft a standup",
        argsSchema: z.object({ days: z.string() }),
      },
      async (args) => ({
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `days=${(args as { days: string }).days}`,
            },
          },
        ],
      }),
    );
    registrar.registerResource?.(
      "task",
      { uriTemplate: "kaneo://task/{id}" },
      { mimeType: "text/plain" },
      async (uri, vars) => ({
        contents: [{ uri: uri.href, text: `task ${String(vars.id)}` }],
      }),
    );
    const client = new Client({ name: "prompt-test", version: "1.0.0" });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    const prompts = await client.listPrompts();
    expect(prompts.prompts.map((p) => p.name)).toEqual(["standup"]);
    const got = await client.getPrompt({
      name: "standup",
      arguments: { days: "7" },
    });
    expect(got.messages[0]?.content).toMatchObject({ text: "days=7" });
    const templates = await client.listResourceTemplates();
    expect(templates.resourceTemplates[0]?.uriTemplate).toBe(
      "kaneo://task/{id}",
    );
    const read = await client.readResource({ uri: "kaneo://task/9" });
    expect(read.contents[0]).toMatchObject({ text: "task 9" });
    await client.close();
  });
});
