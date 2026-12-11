import { z } from "zod";
import { errorResult, structuredResult } from "../utils/mcp-result.js";
import { AI_READER_HEADER } from "./ai-reader-header.js";
import { type ToolClient, type ToolRegistrar } from "./register.js";
import {
  type TaskRelation,
  type ViewTask,
  blockedTaskIds,
  filterTasks,
  parseViewFilters,
} from "./view-filter.js";

type Ctx = { client: ToolClient; webBaseUrl?: string };

const MAX_BOARD_PAGES = 5;
const PAGE_SIZE = 50;
const WORKSPACE_VIEW_NOTE = "workspace view: run per team";
const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const id = z.string().trim().min(1).max(200);
const listInput = z.object({ workspaceId: id });
const runInput = z.object({
  workspaceId: id,
  viewId: id,
  page: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe(`Page of matching tasks, ${PAGE_SIZE} per page. Default 1.`),
});

const listOutput = z.looseObject({ items: z.array(z.looseObject({})) });
const runOutput = z.looseObject({
  view: z.looseObject({ id: z.string(), name: z.string().optional() }),
  tasks: z.array(z.looseObject({})),
  appliedFilters: z.array(z.string()),
  ignoredFilters: z.array(z.string()),
  truncated: z.boolean(),
});

type SavedView = {
  id: string;
  name: string;
  projectId: string | null;
  filters?: Record<string, unknown>;
};
type BoardTask = ViewTask & Record<string, unknown>;
type Board = {
  data?: {
    columns?: Array<{
      id: string;
      slug?: string;
      isFinal?: boolean;
      tasks?: BoardTask[];
    }>;
    plannedTasks?: BoardTask[];
  };
  pagination?: { totalPages?: number };
};

const CLOSED_SLUGS = new Set(["done", "canceled", "cancelled", "archived"]);

const fail = (e: unknown, what: string) =>
  errorResult(
    `Could not ${what}: ${e instanceof Error ? e.message : String(e)}`,
  );
const readInit = { method: "GET", headers: { [AI_READER_HEADER]: "1" } };

async function readBoard(client: ToolClient, projectId: string) {
  const tasks: BoardTask[] = [];
  const openIds = new Set<string>();
  let complete = false;
  for (let page = 1; page <= MAX_BOARD_PAGES; page++) {
    const res = await client.json<Board>(
      `/api/task/tasks/${encodeURIComponent(projectId)}?limit=100&page=${page}`,
      readInit,
    );
    for (const col of res.data?.columns ?? []) {
      const closed = col.isFinal || CLOSED_SLUGS.has(col.slug ?? col.id);
      for (const t of col.tasks ?? []) {
        tasks.push(t);
        if (!closed) openIds.add(t.id);
      }
    }
    for (const t of res.data?.plannedTasks ?? []) {
      tasks.push(t);
      openIds.add(t.id);
    }
    if (page >= (res.pagination?.totalPages ?? 1)) {
      complete = true;
      break;
    }
  }
  return { tasks, openIds, complete };
}

export function registerSavedViewTools(server: ToolRegistrar, ctx: Ctx): void {
  const { client } = ctx;

  server.registerTool(
    "list_saved_views",
    {
      title: "List saved views",
      annotations: readOnly,
      description:
        "List the saved views (named filters) you can see in a workspace: yours and the shared ones, per team or workspace-wide. Run one with run_saved_view.",
      inputSchema: listInput,
      outputSchema: listOutput,
    },
    async (args) => {
      const parsed = listInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      try {
        const items = await client.json<unknown[]>(
          `/api/view/workspace/${encodeURIComponent(parsed.data.workspaceId)}`,
          readInit,
        );
        return structuredResult({ items });
      } catch (e) {
        return fail(e, "list saved views");
      }
    },
  );

  server.registerTool(
    "run_saved_view",
    {
      title: "Run saved view",
      annotations: readOnly,
      description:
        "Run a saved view: read the team's board and keep the tasks that match the view's filters (status, priority, assignee, labels, cycle, dueDate, workable, blocked, negation, match-any). Filters this tool cannot apply (custom fields, estimate, status age, created date, start date, work project) are listed in ignoredFilters, never dropped silently, so the result can be broader than the view in the app. Reads up to 5 board pages; truncated is true when more exist. A workspace-wide view returns no tasks: run it per team.",
      inputSchema: runInput,
      outputSchema: runOutput,
    },
    async (args) => {
      const parsed = runInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      const { workspaceId, viewId, page = 1 } = parsed.data;
      try {
        const view = await client.json<SavedView>(
          `/api/view/workspace/${encodeURIComponent(workspaceId)}/${encodeURIComponent(viewId)}`,
          readInit,
        );
        const { filters, applied, ignored } = parseViewFilters(view.filters);
        const header = { id: view.id, name: view.name };
        if (!view.projectId) {
          return structuredResult({
            view: header,
            tasks: [],
            appliedFilters: applied,
            ignoredFilters: [...ignored, WORKSPACE_VIEW_NOTE],
            truncated: false,
          });
        }
        const board = await readBoard(client, view.projectId);
        let blocked: Set<string> | undefined;
        if (filters.workable || filters.blocked) {
          const relations = await client.json<TaskRelation[]>(
            `/api/task-relation/project/${encodeURIComponent(view.projectId)}`,
            readInit,
          );
          blocked = blockedTaskIds(board.openIds, relations);
        }
        const matches = filterTasks(
          board.tasks.map((t) => ({
            ...t,
            userId: t.userId ?? (t.assigneeId as string | null | undefined),
          })),
          filters,
          { today: new Date(), blockedTaskIds: blocked },
        );
        const start = (page - 1) * PAGE_SIZE;
        const tasks = matches.slice(start, start + PAGE_SIZE);
        return structuredResult({
          view: header,
          tasks,
          appliedFilters: applied,
          ignoredFilters: ignored,
          truncated: !board.complete || matches.length > start + PAGE_SIZE,
        });
      } catch (e) {
        return fail(e, "run the saved view");
      }
    },
  );
}
