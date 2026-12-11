import { type ToolClient, type ToolRegistrar } from "./register.js";
import { fetchTask } from "./search-fetch.js";

const MAX_TICKET = 128;
const MAX_LISTED = 50;
const TICKET = /^[^\s/\\?#]+-\d+$/;

type Ctx = { client: ToolClient; webBaseUrl?: string };
type Rec = Record<string, unknown>;

const text = (uri: string, body: string, mimeType: string) => ({
  contents: [{ uri, mimeType, text: body }],
});

async function readTask(
  ctx: Ctx,
  uri: URL,
  raw: string | string[] | undefined,
) {
  const value = Array.isArray(raw) ? raw[0] : raw;
  let ticket = "";
  try {
    ticket = decodeURIComponent(value ?? "").trim();
  } catch {
    // falls through to the format check
  }
  if (!ticket || ticket.length > MAX_TICKET || !TICKET.test(ticket))
    return text(
      uri.href,
      "Error: the ticket must look like KAN-12 (at most 128 characters).",
      "text/plain",
    );
  try {
    const task = await ctx.client.json<Rec>(
      `/api/task/by-ticket-id/${encodeURIComponent(ticket)}`,
      { method: "GET" },
    );
    const out = await fetchTask(ctx, String(task.id));
    return text(uri.href, out.text, "text/markdown");
  } catch (e) {
    return text(
      uri.href,
      `Error: ${e instanceof Error ? e.message : String(e)}`,
      "text/plain",
    );
  }
}

/** The caller's open assigned tasks in their first workspace, for `@` completion. */
async function listAssigned(client: ToolClient) {
  try {
    const orgs = await client.json<Array<{ id: string }>>(
      "/api/auth/organization/list",
      { method: "GET" },
    );
    const workspaceId = Array.isArray(orgs) ? orgs[0]?.id : undefined;
    if (!workspaceId) return { resources: [] };
    const data = await client.json<{ tasks?: Rec[] }>(
      `/api/task/assigned?${new URLSearchParams({ workspaceId, tab: "assigned" })}`,
      { method: "GET" },
    );
    const resources = (data.tasks ?? []).flatMap((t) => {
      if (typeof t.projectSlug !== "string" || typeof t.number !== "number")
        return [];
      const ticket = `${t.projectSlug.toUpperCase()}-${t.number}`;
      return [
        {
          uri: `kaneo://task/${ticket}`,
          name: `${ticket} ${String(t.title ?? "")}`.trim(),
          mimeType: "text/markdown",
        },
      ];
    });
    return { resources: resources.slice(0, MAX_LISTED) };
  } catch {
    return { resources: [] };
  }
}

export function registerResourceTemplates(
  server: ToolRegistrar,
  ctx: Ctx,
): void {
  // `list` is read by the adapter in server.ts / tools.ts when it forwards the
  // template to the SDK; adapters that ignore it still serve reads.
  const template = {
    uriTemplate: "kaneo://task/{ticket}",
    list: () => listAssigned(ctx.client),
  };
  server.registerResource?.(
    "task",
    template,
    {
      title: "Task by ticket",
      description:
        "A task by its ticket, for example kaneo://task/KAN-12: details and latest comments as markdown.",
      mimeType: "text/markdown",
    },
    (uri, vars) => readTask(ctx, uri, vars.ticket),
  );
}
