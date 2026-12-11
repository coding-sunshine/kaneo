import { z } from "zod";
import { errorResult, structuredResult } from "../utils/mcp-result.js";
import type { ToolClient, ToolRegistrar } from "./register.js";

type Ctx = { client: ToolClient; webBaseUrl?: string };

const input = z.object({
  commentId: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe("The comment id, as list_task_comments returns it."),
  emoji: z
    .string()
    .min(1)
    .max(64)
    .describe("A native emoji, or a workspace custom emoji as :name:."),
  on: z.boolean().describe("true to add your reaction, false to remove it."),
});
const output = z.looseObject({
  activityId: z.string().optional(),
  emoji: z.string().optional(),
  reacted: z.boolean().optional(),
});

export function registerReactionTools(server: ToolRegistrar, ctx: Ctx): void {
  const { client } = ctx;

  server.registerTool(
    "react_to_comment",
    {
      title: "React to comment",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      description:
        "Add or remove your own emoji reaction on a task comment. on true adds it (repeating is a no-op), on false removes it. Needs permission to update tasks in the comment's team.",
      inputSchema: input,
      outputSchema: output,
    },
    async (args) => {
      const parsed = input.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      const { commentId, emoji, on } = parsed.data;
      try {
        const result = await client.json<Record<string, unknown>>(
          "/api/activity/comment/reaction",
          {
            method: on ? "POST" : "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ activityId: commentId, emoji }),
          },
        );
        return structuredResult(result ?? { reacted: on });
      } catch (e) {
        return errorResult(
          `Could not ${on ? "add" : "remove"} the reaction: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    },
  );
}
