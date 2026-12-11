import { createHash } from "node:crypto";
import { z } from "zod";

export const MCP_EVENTS_REFRESH_MS = 24 * 60 * 60 * 1000;

const id = z.string().min(1).max(128);

export const EVENT_ARGUMENTS = {
  "comment.created": z.union([
    z.strictObject({ task_id: id }),
    z.strictObject({ project_id: id }),
  ]),
  "task.status_changed": z.strictObject({ project_id: id }),
} as const;

export type McpEventName = keyof typeof EVENT_ARGUMENTS;

export function isEventName(name: string): name is McpEventName {
  return Object.hasOwn(EVENT_ARGUMENTS, name);
}

const filterSchema = (
  required: string[],
  properties: Record<string, unknown>,
) => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
});

export const EVENT_CATALOG = [
  {
    name: "comment.created",
    description:
      "A comment was added to a task. Subscribe with exactly one of task_id or project_id.",
    delivery: ["webhook"],
    inputSchema: {
      oneOf: [
        filterSchema(["task_id"], {
          task_id: { type: "string", description: "Task to monitor." },
        }),
        filterSchema(["project_id"], {
          project_id: {
            type: "string",
            description: "Project whose tasks to monitor.",
          },
        }),
      ],
    },
    payloadSchema: filterSchema(
      ["task_id", "project_id", "comment_id", "text", "url"],
      {
        task_id: { type: "string" },
        project_id: { type: "string" },
        comment_id: { type: "string" },
        author_id: { type: ["string", "null"] },
        text: { type: "string" },
        url: { type: "string" },
      },
    ),
  },
  {
    name: "task.status_changed",
    description: "A task in the project moved to a different status.",
    delivery: ["webhook"],
    inputSchema: filterSchema(["project_id"], {
      project_id: { type: "string", description: "Project to monitor." },
    }),
    payloadSchema: filterSchema(
      ["task_id", "project_id", "title", "old_status", "new_status", "url"],
      {
        task_id: { type: "string" },
        project_id: { type: "string" },
        title: { type: "string" },
        old_status: { type: "string" },
        new_status: { type: "string" },
        url: { type: "string" },
      },
    ),
  },
] as const;

/** JSON with sorted keys, so key order never changes a subscription id. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`,
      )
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function subscriptionId(
  userId: string,
  url: string,
  eventName: string,
  args: Record<string, string>,
): string {
  const hash = createHash("sha256")
    .update(canonicalJson([userId, url, eventName, args]))
    .digest("hex");
  return `sub_${hash.slice(0, 32)}`;
}
