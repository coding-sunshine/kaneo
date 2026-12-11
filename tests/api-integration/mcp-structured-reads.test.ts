import { registerTools } from "../../packages/mcp/dist/tools/register.js";
import type { z } from "zod";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { resetTestDatabase } from "./helpers/database";
import { buildDocumentWorld } from "./helpers/document-access/build-document-world";

type Result = {
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  content: Array<{ text: string }>;
};
type Tool = {
  outputSchema?: z.ZodObject;
  handler: (args: Record<string, unknown>) => Promise<Result>;
};

beforeEach(resetTestDatabase);

// The real tools, wired to the real app: each read goes through the API with
// a signed-in owner, and the answer must satisfy the tool's outputSchema.
async function toolsFor(world: Awaited<ReturnType<typeof buildDocumentWorld>>) {
  const call = world.as(world.owner);
  const tools = new Map<string, Tool>();
  registerTools(
    {
      registerTool: (
        name: string,
        config: { outputSchema?: z.ZodObject },
        handler: Tool["handler"],
      ) => {
        tools.set(name, { outputSchema: config.outputSchema, handler });
      },
    } as never,
    {
      client: {
        json: async (path: string) => {
          const response = await call(path.replace(/^\/api/, ""));
          if (!response.ok)
            throw new Error(`${path} answered ${response.status}`);
          return response.json();
        },
      } as never,
    },
  );
  return tools;
}

describe("structured reads against the real API", () => {
  it("every read answers in the shape its outputSchema names", async () => {
    const world = await buildDocumentWorld();
    const tools = await toolsFor(world);
    const cases: Array<[string, Record<string, unknown>]> = [
      ["get_task", { taskId: world.alphaTask.id }],
      ["list_tasks", { projectId: world.alpha.id }],
      ["get_my_day", { workspaceId: world.ws }],
      ["get_project", { id: world.alpha.id }],
      ["list_projects", { workspaceId: world.ws }],
      [
        "get_document",
        { workspaceId: world.ws, documentId: world.docs.workspace },
      ],
    ];
    for (const [name, args] of cases) {
      const tool = tools.get(name);
      expect(tool?.outputSchema, name).toBeDefined();
      const result = await tool!.handler(args);
      expect(result.isError, `${name}: ${result.content[0]?.text}`).toBe(false);
      const parsed = tool!.outputSchema!.safeParse(result.structuredContent);
      expect(parsed.success, name).toBe(true);
    }
  });

  it("list_projects text is still the array, structuredContent wraps it", async () => {
    const world = await buildDocumentWorld();
    const result = await (
      await toolsFor(world)
    )
      .get("list_projects")!
      .handler({ workspaceId: world.ws });
    const text = JSON.parse(result.content[0]?.text ?? "");
    expect(Array.isArray(text)).toBe(true);
    expect(text.length).toBeGreaterThan(0);
    expect(result.structuredContent).toEqual({ items: text });
  });

  it("get_task carries the seeded task in structuredContent", async () => {
    const world = await buildDocumentWorld();
    const result = await (
      await toolsFor(world)
    )
      .get("get_task")!
      .handler({ taskId: world.alphaTask.id });
    expect(result.structuredContent).toMatchObject({
      id: world.alphaTask.id,
      title: "Alpha issue",
    });
  });
});
