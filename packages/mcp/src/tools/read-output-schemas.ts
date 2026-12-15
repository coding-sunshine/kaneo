import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { errorResult } from "../utils/mcp-result.js";

// Loose on purpose: a field the API sometimes leaves out must not turn into an
// SDK output-validation error for every client. Only the keys a client is most
// likely to read are named, all optional.
const str = z.string().nullish();
const num = z.number().nullish();
const list = z.array(z.unknown()).nullish();

export const taskOutputSchema = z.looseObject({
  id: str,
  projectId: str,
  title: str,
  number: num,
  status: str,
  priority: str,
  dueDate: str,
  userId: str,
  labels: list,
});

export const listTasksOutputSchema = z.looseObject({
  data: z
    .looseObject({
      id: str,
      name: str,
      columns: list,
      archivedTasks: list,
      plannedTasks: list,
    })
    .nullish(),
  pagination: z
    .looseObject({
      total: num,
      page: num,
      pageSize: num,
      totalPages: num,
      relatedPage: num,
      relatedPageSize: num,
      relatedTotalPages: num,
    })
    .nullish(),
});

const taskBucket = z.looseObject({ tasks: list, total: num });

export const myDayOutputSchema = z.looseObject({
  needsYou: list,
  news: list,
  assigned: taskBucket.nullish(),
  toReview: taskBucket.nullish(),
});

export const projectOutputSchema = z.looseObject({
  id: str,
  workspaceId: str,
  name: str,
  slug: str,
  icon: str,
});

// list_projects answers with an array, so structuredContent wraps it.
export const listProjectsOutputSchema = z.looseObject({ items: list });

export const documentOutputSchema = z.looseObject({
  id: str,
  workspaceId: str,
  title: str,
  status: str,
  topicId: str,
  content: str,
  contentHash: str,
});

/**
 * Like `structuredResult`, but the text part is `text`, not the JSON of
 * `data`. Keeps a tool's text unchanged while `structuredContent` is added.
 */
export function structuredResultWithText(
  data: Record<string, unknown>,
  text: string,
): CallToolResult {
  return {
    content: [{ type: "text", text }],
    structuredContent: data,
    isError: false,
  };
}

/**
 * Runs a read and answers with the same pretty-printed text as `run`, plus
 * `structuredContent`. `wrap` shapes it when the API answers with an array.
 */
export async function runRead(
  fn: () => Promise<unknown> | unknown,
  wrap: (data: unknown) => Record<string, unknown> = (d) =>
    d as Record<string, unknown>,
): Promise<CallToolResult> {
  try {
    const data = await fn();
    const text =
      typeof data === "string" ? data : (JSON.stringify(data, null, 2) ?? "");
    const structured = wrap(data);
    // structuredContent must be an object; anything else keeps the old text.
    if (
      structured === null ||
      typeof structured !== "object" ||
      Array.isArray(structured)
    ) {
      return errorResult("The server returned an unexpected response shape.");
    }
    return structuredResultWithText(structured, text);
  } catch (e) {
    return errorResult(e instanceof Error ? e.message : String(e));
  }
}
