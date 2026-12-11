import { z } from "zod";
import { errorResult, structuredResult } from "../utils/mcp-result.js";
import {
  AI_READER_HEADER,
  type ToolClient,
  type ToolRegistrar,
} from "./register.js";

const CATCH_UP_TIMEOUT_MS = 60_000;
const NO_BRIEF = "no brief yet; turn it on in Settings";

const str = z.string().trim().min(1).max(200);
const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const standupInput = z.object({
  workspaceId: str,
  days: z
    .union([z.literal(1), z.literal(7)])
    .optional()
    .describe("1 for a daily standup (default), 7 for a weekly reflection."),
});
const catchUpInput = z.object({
  workspaceId: str,
  hours: z
    .number()
    .int()
    .min(1)
    .max(168)
    .optional()
    .describe("How far back to look, in hours. Default 24, at most a week."),
});
const briefInput = z.object({
  workspaceId: str,
  briefId: str
    .optional()
    .describe(
      "Default: your newest brief. Ids come from daily_brief notifications.",
    ),
});

const looseOut = z.looseObject({});
const briefOut = z.looseObject({
  brief: z.unknown().nullable().optional(),
  reason: z.string().optional(),
});

type Notification = {
  type?: string;
  eventData?: { workspaceId?: unknown; briefId?: unknown } | null;
};

const enc = encodeURIComponent;
const fail = (e: unknown) =>
  errorResult(e instanceof Error ? e.message : String(e));

async function newestBriefId(
  client: ToolClient,
  workspaceId: string,
): Promise<string | null> {
  const rows = await client.json<Notification[]>(
    `/api/notification?workspaceId=${enc(workspaceId)}`,
    { headers: { [AI_READER_HEADER]: "1" } },
  );
  // The API returns newest first.
  for (const n of Array.isArray(rows) ? rows : []) {
    const data = n?.eventData;
    if (
      n?.type === "daily_brief" &&
      data &&
      data.workspaceId === workspaceId &&
      typeof data.briefId === "string" &&
      data.briefId
    )
      return data.briefId;
  }
  return null;
}

export function registerStandupTools(
  server: ToolRegistrar,
  ctx: { client: ToolClient; webBaseUrl?: string },
): void {
  const { client } = ctx;

  server.registerTool(
    "get_standup",
    {
      title: "Draft my standup",
      annotations: readOnly,
      description:
        "A private did / doing / blocked draft from the caller's own tickets: completed in the window, started and open, and open with an open blocker. Nothing is stored or posted. days: 1 (default) or 7.",
      inputSchema: standupInput,
      outputSchema: looseOut,
    },
    async (args) => {
      const parsed = standupInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      const { workspaceId, days = 1 } = parsed.data;
      try {
        return structuredResult(
          await client.json<Record<string, unknown>>(
            `/api/standup/workspace/${enc(workspaceId)}/draft?days=${days}`,
            { headers: { [AI_READER_HEADER]: "1" } },
          ),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "catch_up",
    {
      title: "What did I miss",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      description:
        "A private AI summary of the caller's unread channels, threads and followed tickets over the last N hours (default 24, at most 168). Nothing is stored. It runs a model, so it uses the workspace AI budget and can take up to a minute; it fails when the budget is used up. Call it only when the person asks to catch up.",
      inputSchema: catchUpInput,
      outputSchema: looseOut,
    },
    async (args) => {
      const parsed = catchUpInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      const { workspaceId, hours = 24 } = parsed.data;
      try {
        return structuredResult(
          await client.json<Record<string, unknown>>(
            `/api/catch-up/workspace/${enc(workspaceId)}`,
            {
              method: "POST",
              headers: { [AI_READER_HEADER]: "1" },
              body: JSON.stringify({ hours }),
              timeoutMs: CATCH_UP_TIMEOUT_MS,
            },
          ),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "get_daily_brief",
    {
      title: "Daily brief",
      annotations: readOnly,
      description:
        "The caller's daily brief: tickets due that day, mentions and tickets someone moved. Without briefId it opens the newest one. Returns brief: null when none exists yet.",
      inputSchema: briefInput,
      outputSchema: briefOut,
    },
    async (args) => {
      const parsed = briefInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      const { workspaceId } = parsed.data;
      try {
        const briefId =
          parsed.data.briefId ?? (await newestBriefId(client, workspaceId));
        if (!briefId)
          return structuredResult({ brief: null, reason: NO_BRIEF });
        const brief = await client.json<unknown>(
          `/api/daily-brief/workspace/${enc(workspaceId)}/briefs/${enc(briefId)}`,
          { headers: { [AI_READER_HEADER]: "1" } },
        );
        return structuredResult({ brief });
      } catch (e) {
        return fail(e);
      }
    },
  );
}
