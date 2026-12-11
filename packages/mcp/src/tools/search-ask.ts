import { z } from "zod";
import { errorResult, structuredResult } from "../utils/mcp-result.js";
import type { ToolClient, ToolRegistrar } from "./register.js";

const askInput = z.object({
  question: z
    .string()
    .trim()
    .min(3)
    .max(512)
    .describe("A question in plain words."),
  workspaceId: z.string().trim().min(1).describe("The workspace to ask in."),
});

const askOutput = z.object({
  answer: z
    .string()
    .nullable()
    .describe(
      "Null when the results do not answer it, or no chat model is set up.",
    ),
  sources: z.array(z.looseObject({})),
  results: z.array(z.looseObject({})),
});

/** `ask`: an answer with citations from the top search results the caller can open. */
export function registerSearchAsk(
  server: ToolRegistrar,
  ctx: { client: ToolClient },
): void {
  server.registerTool(
    "ask",
    {
      title: "Ask",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      description:
        "Ask a question and get a short answer with sources, built from the top search results the caller can open. Uses the workspace's AI budget; an admin must turn on search answers first. Use search to browse results yourself.",
      inputSchema: askInput,
      outputSchema: askOutput,
    },
    async (args) => {
      const parsed = askInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      try {
        const data = await ctx.client.json<z.infer<typeof askOutput>>(
          "/api/search/ask",
          {
            method: "POST",
            body: JSON.stringify(parsed.data),
          },
        );
        return structuredResult(data);
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );
}
