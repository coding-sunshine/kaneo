import { z } from "zod";
import { errorResult, structuredResult } from "../utils/mcp-result.js";
import type { ToolClient, ToolRegistrar } from "./register.js";
import { AI_READER_HEADER } from "./register.js";

type Ctx = { client: ToolClient; webBaseUrl?: string };

const id = z.string().trim().min(1).max(200);

const listInput = z.object({ workspaceId: id });
const setInput = z.object({
  workspaceId: id,
  type: z
    .enum(["project", "view", "document"])
    .describe("project is a team; view is a saved view."),
  targetId: id.describe("The id of the team, saved view or document."),
  favorite: z
    .boolean()
    .describe("true to add the favorite, false to remove it."),
});

const favoriteSchema = z.looseObject({
  id: z.string().optional(),
  type: z.string().optional(),
  targetId: z.string().optional(),
});
const listOutput = z.looseObject({ items: z.array(favoriteSchema) });
const setOutput = z.looseObject({
  type: z.string().optional(),
  targetId: z.string().optional(),
  favorite: z.boolean(),
});

const fail = (e: unknown, what: string) =>
  errorResult(
    `Could not ${what}: ${e instanceof Error ? e.message : String(e)}`,
  );

export function registerFavoriteTools(server: ToolRegistrar, ctx: Ctx): void {
  const { client } = ctx;

  server.registerTool(
    "list_favorites",
    {
      title: "List favorites",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      description:
        "List the signed-in user's favorites in a workspace: teams (type project), saved views, documents, pull requests and documents pinned on the Documents page (documentPin), oldest first. targetId is the id of the thing favorited. To add or remove one, use set_favorite.",
      inputSchema: listInput,
      outputSchema: listOutput,
    },
    async (args) => {
      const parsed = listInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      try {
        const items = await client.json<unknown[]>(
          `/api/favorite/workspace/${encodeURIComponent(parsed.data.workspaceId)}`,
          { method: "GET", headers: { [AI_READER_HEADER]: "1" } },
        );
        return structuredResult({ items });
      } catch (e) {
        return fail(e, "list favorites");
      }
    },
  );

  server.registerTool(
    "set_favorite",
    {
      title: "Set favorite",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      description:
        "Favorite or unfavorite a team, saved view or document for the signed-in user. favorite true adds it, false removes it; repeating either is harmless. Only affects this user's own sidebar.",
      inputSchema: setInput,
      outputSchema: setOutput,
    },
    async (args) => {
      const parsed = setInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      const { workspaceId, type, targetId, favorite } = parsed.data;
      const base = `/api/favorite/workspace/${encodeURIComponent(workspaceId)}`;
      try {
        if (favorite) {
          await client.json(base, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ type, targetId }),
          });
        } else {
          // The API takes the target in the query string on DELETE.
          const qs = new URLSearchParams({ type, targetId }).toString();
          await client.json(`${base}?${qs}`, { method: "DELETE" });
        }
        return structuredResult({ type, targetId, favorite });
      } catch (e) {
        return fail(e, favorite ? "add the favorite" : "remove the favorite");
      }
    },
  );
}
