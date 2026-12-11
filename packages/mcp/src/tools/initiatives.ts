import { z } from "zod";
import { errorResult, structuredResult } from "../utils/mcp-result.js";
import { AI_READER_HEADER } from "./ai-reader-header.js";
import { type ToolClient, type ToolRegistrar } from "./register.js";

type Ctx = { client: ToolClient; webBaseUrl?: string };

const UPDATES_SHOWN = 10;
const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const HEALTHS = ["onTrack", "atRisk", "offTrack"] as const;
const id = z.string().trim().min(1).max(200);
const listInput = z.object({ workspaceId: id });
const getInput = z.object({ initiativeId: id });
const updateInput = z.object({
  initiativeId: id,
  body: z.string().max(20_000).optional(),
  health: z
    .enum(HEALTHS)
    .optional()
    .describe(
      "Health to report. Omitted: keeps the initiative's current health (onTrack when it has none).",
    ),
});

const listOutput = z.looseObject({ items: z.array(z.looseObject({})) });
const getOutput = z.looseObject({
  initiative: z.looseObject({}),
  updates: z.array(z.looseObject({})),
});

const fail = (e: unknown, what: string) =>
  errorResult(
    `Could not ${what}: ${e instanceof Error ? e.message : String(e)}`,
  );
const readHeaders = { headers: { [AI_READER_HEADER]: "1" } };

export function registerInitiativeTools(server: ToolRegistrar, ctx: Ctx): void {
  const { client } = ctx;

  server.registerTool(
    "list_initiatives",
    {
      title: "List initiatives",
      annotations: readOnly,
      description:
        "List a workspace's initiatives (goals that group projects) with their rolled-up health and progress.",
      inputSchema: listInput,
      outputSchema: listOutput,
    },
    async (args) => {
      const parsed = listInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      try {
        const items = await client.json<unknown[]>(
          `/api/initiative/workspace/${encodeURIComponent(parsed.data.workspaceId)}`,
          { method: "GET", ...readHeaders },
        );
        return structuredResult({ items });
      } catch (e) {
        return fail(e, "list initiatives");
      }
    },
  );

  server.registerTool(
    "get_initiative",
    {
      title: "Get initiative",
      annotations: readOnly,
      description:
        "Read one initiative with its projects and its latest 10 health updates (newest first).",
      inputSchema: getInput,
      outputSchema: getOutput,
    },
    async (args) => {
      const parsed = getInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      const base = `/api/initiative/${encodeURIComponent(parsed.data.initiativeId)}`;
      try {
        const [initiative, updates] = await Promise.all([
          client.json<Record<string, unknown>>(base, {
            method: "GET",
            ...readHeaders,
          }),
          client.json<unknown[]>(`${base}/update`, {
            method: "GET",
            ...readHeaders,
          }),
        ]);
        return structuredResult({
          initiative,
          updates: updates.slice(0, UPDATES_SHOWN),
        });
      } catch (e) {
        return fail(e, "get the initiative");
      }
    },
  );

  server.registerTool(
    "create_initiative_update",
    {
      title: "Post initiative update",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      description:
        "Post a health update on an initiative. The initiative's health follows its latest update. Each call posts a new update.",
      inputSchema: updateInput,
    },
    async (args) => {
      const parsed = updateInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      const { initiativeId, body, health } = parsed.data;
      const base = `/api/initiative/${encodeURIComponent(initiativeId)}`;
      try {
        let reported = health;
        if (!reported) {
          const current = await client.json<{ health?: string | null }>(base, {
            method: "GET",
          });
          reported = HEALTHS.find((h) => h === current.health) ?? "onTrack";
        }
        const created = await client.json<Record<string, unknown>>(
          `${base}/update`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ health: reported, body: body ?? "" }),
          },
        );
        return structuredResult(created);
      } catch (e) {
        return fail(e, "post the initiative update");
      }
    },
  );
}
