import { z } from "zod";
import type { ToolClient } from "./registrar.js";

const ASK_DESCRIPTION =
  "Fill this when you hand work to someone other than the person you act for. text: what is needed, in one sentence (1 to 280 characters). kind: do, decide, review or answer. neededBy: a date (YYYY-MM-DD) only when the person gave one; never invent a date.";

/** What is needed from the person who receives the work; the API turns it into a notification. */
export const askSchema = z
  .object({
    text: z.string().trim().min(1).max(280),
    kind: z.enum(["do", "decide", "review", "answer"]),
    neededBy: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .optional()
  .describe(ASK_DESCRIPTION);

export const RESPONSES = ["accept", "done", "question", "decline"] as const;

/**
 * Adds a note to an object result when work was given to a user without an ask.
 * Other results (arrays, strings, null) pass through unchanged.
 */
export function withMissingAskNote(
  result: unknown,
  given: { userId?: string | null; ask?: unknown },
): unknown {
  if (!given.userId || given.ask !== undefined) return result;
  if (result === null || typeof result !== "object" || Array.isArray(result)) {
    return result;
  }
  return {
    ...result,
    note: "If the assignee is someone other than the person you act for: they were assigned without being told what is needed. Check with the user what is needed, then send it with create_task_comment and ask.",
  };
}

type NeedsYou = { needsYou: unknown[]; news: unknown[]; ticket: unknown };

/** Reads the asks addressed to the caller. An older server without the route gives empty lists. */
export async function readNeedsYou(
  client: ToolClient,
  workspaceId: string,
): Promise<Pick<NeedsYou, "needsYou" | "news">> {
  try {
    const data = await client.json<Partial<NeedsYou> | null>(
      `/api/notification/needs-you?${new URLSearchParams({ workspaceId }).toString()}`,
      { method: "GET" },
    );
    return {
      needsYou: Array.isArray(data?.needsYou) ? data.needsYou : [],
      news: Array.isArray(data?.news) ? data.news : [],
    };
  } catch (e) {
    if ((e as { status?: number }).status === 404) {
      return { needsYou: [], news: [] };
    }
    throw e;
  }
}
