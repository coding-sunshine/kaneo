import { z } from "zod";
import { errorResult } from "../utils/mcp-result.js";
import type { ToolClient, ToolRegistrar } from "./register.js";
import { TASK_CARD_HTML } from "./task-card-html.js";

// Vendor keys, read raw on 2026-12-11 (see task-card-html.ts for the pages):
// `_meta.ui.resourceUri` links the tool to the resource, with
// `_meta["openai/outputTemplate"]` as ChatGPT's compatibility alias; the
// resource mime type is `text/html;profile=mcp-app`.
const CARD_URI = "ui://kaneo/task-card.html";
const MCP_APP_MIME = "text/html;profile=mcp-app";

type Ctx = { client: ToolClient; webBaseUrl?: string; apps?: boolean };
type Rec = Record<string, unknown>;

const enc = encodeURIComponent;
const s = (v: unknown) => (typeof v === "string" && v ? v : null);

const showTaskInput = z.object({
  taskId: z.string().trim().min(1).max(200).describe("A task id."),
});
const showTaskOutput = z.looseObject({
  id: z.string(),
  key: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  status: z.string().nullable().optional(),
  priority: z.string().nullable().optional(),
  assigneeName: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
});

async function showTask(ctx: Ctx, taskId: string) {
  const task = await ctx.client.json<Rec>(`/api/task/${enc(taskId)}`, {
    method: "GET",
  });
  const projectId = s(task.projectId);
  const workspaceId = s(task.workspaceId);
  // The key needs the project's slug; a failed lookup only drops the key.
  const slug = projectId
    ? await ctx.client
        .json<Rec>(`/api/project/${enc(projectId)}`, { method: "GET" })
        .then((p) => s(p.slug))
        .catch(() => null)
    : null;
  const key =
    slug && typeof task.number === "number"
      ? `${slug.toUpperCase()}-${task.number}`
      : null;
  const url =
    ctx.webBaseUrl && workspaceId && projectId
      ? `${ctx.webBaseUrl}/dashboard/workspace/${enc(workspaceId)}/project/${enc(projectId)}/task/${enc(taskId)}`
      : null;
  const card = {
    id: taskId,
    key,
    title: s(task.title),
    status: s(task.status),
    priority: s(task.priority),
    assigneeName: s(task.assigneeName),
    dueDate: s(task.dueDate),
    url,
  };
  const text = [
    `${key ? `${key} ` : ""}${card.title ?? taskId}`,
    ...(
      [
        ["Status", card.status],
        ["Priority", card.priority],
        ["Assignee", card.assigneeName],
        ["Due", card.dueDate],
        ["Link", card.url],
      ] as const
    ).flatMap(([k, v]) => (v ? [`${k}: ${v}`] : [])),
  ].join("\n");
  return { card, text };
}

/** One read-only task card for MCP Apps hosts. Off unless `ctx.apps` is true. */
export function registerWidgetTools(server: ToolRegistrar, ctx: Ctx) {
  if (ctx.apps !== true) return;
  server.registerResource?.(
    "task-card",
    CARD_URI,
    {
      title: "Task card",
      description: "Card shown by show_task.",
      mimeType: MCP_APP_MIME,
    },
    async (uri) => ({
      contents: [
        { uri: uri.href, mimeType: MCP_APP_MIME, text: TASK_CARD_HTML },
      ],
    }),
  );
  server.registerTool(
    "show_task",
    {
      title: "Show task",
      description:
        "Show one task as a card (key, title, status, priority, assignee, due date, link). Use it when the person wants to see a task; use get_task for the full record.",
      inputSchema: showTaskInput,
      outputSchema: showTaskOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: CARD_URI },
        "openai/outputTemplate": CARD_URI,
      },
    },
    async (args) => {
      const parsed = showTaskInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      try {
        const { card, text } = await showTask(ctx, parsed.data.taskId);
        return {
          content: [{ type: "text", text }],
          structuredContent: card,
          isError: false,
        };
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );
}
