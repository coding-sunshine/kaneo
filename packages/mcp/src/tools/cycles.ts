import { z } from "zod";
import { errorResult, structuredResult } from "../utils/mcp-result.js";
import type { ToolClient, ToolRegistrar } from "./register.js";

type Ctx = { client: ToolClient; webBaseUrl?: string };

const MAX_PAGES = 5;
const MAX_TASKS = 100;
const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const id = z.string().trim().min(1).max(200);

const cycleSchema = z.looseObject({
  id: z.string().optional(),
  number: z.number().optional(),
  name: z.string().nullable().optional(),
  startsAt: z.string().nullable().optional(),
  endsAt: z.string().nullable().optional(),
  completedAt: z.string().nullable().optional(),
  progress: z
    .looseObject({
      total: z.number().optional(),
      started: z.number().optional(),
      done: z.number().optional(),
    })
    .optional(),
  summary: z.looseObject({}).nullable().optional(),
});

const listInput = z.object({
  projectId: id.describe("The team (project) id."),
});
const getInput = z.object({ cycleId: id });
const listOutput = z.looseObject({ items: z.array(cycleSchema) });
const currentOutput = z.looseObject({
  cycle: cycleSchema.nullable(),
  tasks: z.array(
    z.looseObject({
      id: z.string().optional(),
      number: z.number().nullable().optional(),
      title: z.string().optional(),
      status: z.string().optional(),
      priority: z.string().nullable().optional(),
      assigneeId: z.string().nullable().optional(),
    }),
  ),
  truncated: z.boolean(),
});

type Cycle = {
  id: string;
  startsAt: string;
  endsAt: string;
  completedAt: string | null;
};
type BoardTask = Record<string, unknown> & { cycleId?: string | null };
type Board = {
  data?: {
    columns?: Array<{ tasks?: BoardTask[] }>;
    plannedTasks?: BoardTask[];
  };
  pagination?: { totalPages?: number };
};

const fail = (e: unknown, what: string) =>
  errorResult(
    `Could not ${what}: ${e instanceof Error ? e.message : String(e)}`,
  );

function isRunning(c: Cycle, now: number): boolean {
  return (
    !c.completedAt &&
    new Date(c.startsAt).getTime() <= now &&
    now < new Date(c.endsAt).getTime()
  );
}

async function currentCycleTasks(
  client: ToolClient,
  projectId: string,
  cycleId: string,
) {
  const tasks: Array<Record<string, unknown>> = [];
  let truncated = false;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await client.json<Board>(
      `/api/task/tasks/${encodeURIComponent(projectId)}?limit=100&page=${page}`,
      { method: "GET" },
    );
    const all = [
      ...(res.data?.columns ?? []).flatMap((col) => col.tasks ?? []),
      ...(res.data?.plannedTasks ?? []),
    ];
    for (const t of all) {
      if (t.cycleId !== cycleId) continue;
      if (tasks.length >= MAX_TASKS) {
        truncated = true;
        break;
      }
      tasks.push({
        id: t.id,
        number: t.number,
        title: t.title,
        status: t.status,
        priority: t.priority,
        assigneeId: t.assigneeId ?? null,
      });
    }
    if (truncated) break;
    if (page >= (res.pagination?.totalPages ?? 1)) return { tasks, truncated };
  }
  // Ran out of pages (or hit the cap) with the board not fully read.
  return { tasks, truncated: true };
}

export function registerCycleTools(server: ToolRegistrar, ctx: Ctx): void {
  const { client } = ctx;

  server.registerTool(
    "list_cycles",
    {
      title: "List cycles",
      annotations: readOnly,
      description:
        "List a team's cycles (sprints): past, current and upcoming, with progress counts and the summary of finished ones. Also brings upcoming cycles up to date, as opening the board does. To add or remove a task, use update_task_planning with cycleId.",
      inputSchema: listInput,
      outputSchema: listOutput,
    },
    async (args) => {
      const parsed = listInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      try {
        const items = await client.json<unknown[]>(
          `/api/cycle/project/${encodeURIComponent(parsed.data.projectId)}`,
          { method: "GET" },
        );
        return structuredResult({ items });
      } catch (e) {
        return fail(e, "list cycles");
      }
    },
  );

  server.registerTool(
    "get_current_cycle",
    {
      title: "Get current cycle",
      annotations: readOnly,
      description:
        "The cycle running now for a team, with its tasks (up to 100; truncated is true when the team has more or the board needed over 5 pages to read). cycle is null when none is running. Also brings upcoming cycles up to date, as opening the board does. To add or remove a task, use update_task_planning with cycleId.",
      inputSchema: listInput,
      outputSchema: currentOutput,
    },
    async (args) => {
      const parsed = listInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      const { projectId } = parsed.data;
      try {
        const cycles = await client.json<Cycle[]>(
          `/api/cycle/project/${encodeURIComponent(projectId)}`,
          { method: "GET" },
        );
        const now = Date.now();
        const current = cycles.find((c) => isRunning(c, now)) ?? null;
        if (!current) {
          return structuredResult({ cycle: null, tasks: [], truncated: false });
        }
        const { tasks, truncated } = await currentCycleTasks(
          client,
          projectId,
          current.id,
        );
        return structuredResult({ cycle: current, tasks, truncated });
      } catch (e) {
        return fail(e, "get the current cycle");
      }
    },
  );

  server.registerTool(
    "get_cycle",
    {
      title: "Get cycle",
      annotations: readOnly,
      description:
        "Read one cycle by id: dates, progress counts and, once finished, its summary. To add or remove a task, use update_task_planning with cycleId.",
      inputSchema: getInput,
      outputSchema: cycleSchema,
    },
    async (args) => {
      const parsed = getInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      try {
        const cycle = await client.json<Record<string, unknown>>(
          `/api/cycle/${encodeURIComponent(parsed.data.cycleId)}`,
          { method: "GET" },
        );
        return structuredResult(cycle);
      } catch (e) {
        return fail(e, "get the cycle");
      }
    },
  );
}
