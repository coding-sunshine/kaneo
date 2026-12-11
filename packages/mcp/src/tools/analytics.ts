import { z } from "zod";
import { errorResult, structuredResult } from "../utils/mcp-result.js";
import {
  AI_READER_HEADER,
  type ToolClient,
  type ToolRegistrar,
} from "./register.js";

const str = z.string().trim().min(1).max(200);
const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const analyticsInput = z.object({
  projectId: str,
  weeks: z
    .number()
    .int()
    .min(1)
    .max(26)
    .optional()
    .describe("UTC weeks (Monday start) to cover. Default 8, at most 26."),
  cycleId: str
    .optional()
    .describe("A cycle of this project's team; adds its daily burndown."),
});
const spansInput = z.object({ taskId: str });

const looseOut = z.looseObject({});
const spansOut = z.looseObject({
  items: z
    .array(
      z.looseObject({
        status: z.string().optional(),
        name: z.string().nullable().optional(),
        totalMs: z.number().optional(),
        hours: z.number().optional(),
        current: z.boolean().optional(),
      }),
    )
    .optional(),
});

type Span = {
  status?: string;
  name?: string | null;
  totalMs?: number;
  current?: boolean;
};

const enc = encodeURIComponent;
const fail = (e: unknown) =>
  errorResult(e instanceof Error ? e.message : String(e));

export function registerAnalyticsTools(
  server: ToolRegistrar,
  ctx: { client: ToolClient; webBaseUrl?: string },
): void {
  const { client } = ctx;

  server.registerTool(
    "get_project_analytics",
    {
      title: "Project analytics",
      annotations: readOnly,
      description:
        "Weekly throughput and flow numbers for one project over the last N UTC weeks (default 8), plus a daily burndown when cycleId is given. Read-only.",
      inputSchema: analyticsInput,
      outputSchema: looseOut,
    },
    async (args) => {
      const parsed = analyticsInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      const { projectId, weeks, cycleId } = parsed.data;
      const query = new URLSearchParams();
      if (weeks !== undefined) query.set("weeks", String(weeks));
      if (cycleId) query.set("cycleId", cycleId);
      const qs = query.toString();
      try {
        return structuredResult(
          await client.json<Record<string, unknown>>(
            `/api/analytics/project/${enc(projectId)}${qs ? `?${qs}` : ""}`,
            { headers: { [AI_READER_HEADER]: "1" } },
          ),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "get_task_time_in_status",
    {
      title: "Time a task spent in each status",
      annotations: readOnly,
      description:
        "Cumulative time one task has spent in each status, in order of first entry. The current status counts up to now. Returns {items: [{status, name, totalMs, hours, current}]}.",
      inputSchema: spansInput,
      outputSchema: spansOut,
    },
    async (args) => {
      const parsed = spansInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      try {
        const body = await client.json<{ spans?: Span[] }>(
          `/api/task/${enc(parsed.data.taskId)}/status-spans`,
          { headers: { [AI_READER_HEADER]: "1" } },
        );
        const items = (Array.isArray(body?.spans) ? body.spans : []).map(
          (s) => {
            const totalMs = typeof s.totalMs === "number" ? s.totalMs : 0;
            return {
              status: s.status,
              name: s.name ?? null,
              totalMs,
              hours: Math.round((totalMs / 3_600_000) * 100) / 100,
              current: s.current === true,
            };
          },
        );
        return structuredResult({ items });
      } catch (e) {
        return fail(e);
      }
    },
  );
}
