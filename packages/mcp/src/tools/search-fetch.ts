import { z } from "zod";
import { errorResult, structuredResult } from "../utils/mcp-result.js";
import {
  AI_READER_HEADER,
  type ToolClient,
  type ToolRegistrar,
} from "./register.js";

const MAX_WORKSPACES = 5;
const MAX_COMMENTS = 50;
const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const str = z.string().trim().min(1);
const searchTypes = [
  "all",
  "tasks",
  "projects",
  "workspaces",
  "comments",
  "activities",
  "documents",
  "messages",
  "people",
  "pull_requests",
  "document_comments",
] as const;

const searchInput = z.object({
  query: str
    .optional()
    .describe(
      'What to look for. A whole sentence is fine. Operators narrow tasks: status:in-progress or status:"In Progress", @name or @me (a workspace member), label:bug, a task key ENG-12 or #12, "a quoted phrase", and dates like yesterday, last 7 days, since 2026-01-01. A status, assigneeId, since or until argument wins over the same operator in the text.',
    ),
  q: str.optional().describe("Alias of query. Send exactly one of the two."),
  type: z.enum(searchTypes).optional().describe("Restrict to one kind."),
  workspaceId: str
    .optional()
    .describe("Default: all your workspaces (up to 5)."),
  projectId: str.optional(),
  limit: z.number().int().min(1).max(50).optional().describe("Default 20."),
  since: str
    .optional()
    .describe("Only results created on or after this ISO date."),
  until: str
    .optional()
    .describe("Only results created on or before this ISO date."),
  assigneeId: str.optional(),
  status: str.optional().describe("A task's column slug."),
  includeArchived: z.boolean().optional(),
});

const resultSchema = z.object({
  id: z.string().describe("Pass to fetch. `<type>:<entityId>`."),
  entityId: z.string(),
  type: z.string(),
  title: z.string(),
  url: z.string().optional(),
  snippet: z.string().optional(),
  matchedIn: z.string().optional(),
  workspaceId: z.string().optional(),
  workspaceName: z.string().optional(),
  projectId: z.string().optional(),
  projectName: z.string().optional(),
  taskId: z.string().optional(),
  taskNumber: z.number().optional(),
  status: z.string().optional(),
  priority: z.string().optional(),
  relevanceScore: z.number().optional(),
  createdAt: z.string().optional(),
});
const searchOutput = z.object({ results: z.array(resultSchema) });

const fetchInput = z.object({
  id: str.describe(
    "An id from search: task:<id>, document:<workspaceId>/<id>, project:<id>, comment:<taskId>/<commentId>, attachment:<taskId>/<assetId>. A bare id is read as a task. Other kinds (messages, people, workspaces) are not fetchable.",
  ),
});
const fetchOutput = z.object({
  id: z.string(),
  title: z.string(),
  text: z.string(),
  url: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()),
});

type ApiResult = Record<string, unknown> & {
  id: string;
  type: string;
  title?: string;
  content?: string;
  snippet?: string;
  taskId?: string;
  documentId?: string;
  relevanceScore?: number;
};
type Rec = Record<string, unknown>;

type Ctx = { client: ToolClient; webBaseUrl?: string };

const enc = encodeURIComponent;
const s = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/** The id fetch accepts for a search result; activities and pull requests open their task, document comments their document. */
function fetchId(r: ApiResult) {
  if (r.type === "comment" && r.taskId) return `comment:${r.taskId}/${r.id}`;
  if ((r.type === "activity" || r.type === "pull_request") && r.taskId)
    return `task:${r.taskId}`;
  const ws = s(r.workspaceId);
  if (r.type === "document_comment" && r.documentId && ws)
    return `document:${ws}/${r.documentId}`;
  if (r.type === "document" && ws) return `document:${ws}/${r.id}`;
  return `${r.type}:${r.id}`;
}

function mapResult(r: ApiResult) {
  const entityId = r.id;
  const id = fetchId(r);
  const text = r.snippet ?? r.content;
  const out: Rec = {
    id,
    entityId,
    type: r.type,
    title: s(r.title) ?? (text ? text.slice(0, 80) : r.type),
  };
  for (const k of [
    "url",
    "snippet",
    "matchedIn",
    "workspaceId",
    "workspaceName",
    "projectId",
    "projectName",
    "taskId",
    "status",
    "priority",
    "createdAt",
  ]) {
    const v = s(r[k]);
    if (v) out[k] = v;
  }
  if (typeof r.taskNumber === "number") out.taskNumber = r.taskNumber;
  if (typeof r.relevanceScore === "number")
    out.relevanceScore = r.relevanceScore;
  return out;
}

async function pickWorkspaces(client: ToolClient, given?: string) {
  if (given) return [given];
  const list = await client.json<Array<{ id: string }>>(
    "/api/auth/organization/list",
    { method: "GET" },
  );
  return (Array.isArray(list) ? list : [])
    .map((w) => w.id)
    .slice(0, MAX_WORKSPACES);
}

async function searchOne(
  client: ToolClient,
  q: string,
  workspaceId: string,
  a: z.output<typeof searchInput>,
) {
  const qs = new URLSearchParams({ q, workspaceId, meaning: "1" });
  if (a.type) qs.set("type", a.type);
  if (a.projectId) qs.set("projectId", a.projectId);
  if (a.limit !== undefined) qs.set("limit", String(a.limit));
  for (const k of ["since", "until", "assigneeId", "status"] as const) {
    if (a[k]) qs.set(k, a[k]);
  }
  if (a.includeArchived !== undefined)
    qs.set("includeArchived", String(a.includeArchived));
  const data = await client.json<{ results?: ApiResult[] }>(
    `/api/search?${qs}`,
    { headers: { [AI_READER_HEADER]: "1" } },
  );
  return data.results ?? [];
}

/** Scores differ per workspace and per ranker, so merge by rank: first of each, then second of each. */
function interleave<T>(batches: T[][]): T[] {
  if (batches.length === 1) return batches[0] ?? [];
  const out: T[] = [];
  const longest = Math.max(0, ...batches.map((b) => b.length));
  for (let i = 0; i < longest; i++)
    for (const b of batches) if (i < b.length) out.push(b[i] as T);
  return out;
}

async function runSearch(client: ToolClient, a: z.output<typeof searchInput>) {
  if (a.query && a.q && a.query !== a.q)
    return errorResult("Send either query or q, not both.");
  const q = a.query ?? a.q;
  if (!q) return errorResult("query is required: say what to look for.");
  try {
    const workspaces = await pickWorkspaces(client, a.workspaceId);
    if (workspaces.length === 0)
      return errorResult("You have no workspace to search.");
    const settled = await Promise.allSettled(
      workspaces.map((w) => searchOne(client, q, w, a)),
    );
    const batches = settled.flatMap((r) =>
      r.status === "fulfilled" ? [r.value] : [],
    );
    if (batches.length === 0) {
      const failed = settled.find((r) => r.status === "rejected");
      throw failed?.status === "rejected"
        ? failed.reason
        : new Error("Search failed.");
    }
    const merged = interleave(batches).slice(0, a.limit ?? 20);
    return structuredResult({ results: merged.map(mapResult) });
  } catch (e) {
    return errorResult(e instanceof Error ? e.message : String(e));
  }
}

/** The web page of a record, built like the API's search results; none without a web base. */
function webUrl(
  base: string | undefined,
  workspaceId: string | undefined,
  path: string,
) {
  return base && workspaceId
    ? `${base}/dashboard/workspace/${enc(workspaceId)}${path}`
    : undefined;
}

const line = (label: string, v: unknown) =>
  v === null || v === undefined || v === "" ? [] : [`${label}: ${v}`];

export async function fetchTask(ctx: Ctx, taskId: string, highlight?: string) {
  const { client } = ctx;
  const task = await client.json<Rec>(`/api/task/${enc(taskId)}`, {
    method: "GET",
  });
  const [comments, files, relations] = await Promise.all([
    client
      .json<Rec[]>(`/api/comment/${enc(taskId)}`, { method: "GET" })
      .catch(() => []),
    client
      .json<Rec[]>(`/api/task/attachments/${enc(taskId)}`, { method: "GET" })
      .catch(() => []),
    client
      .json<Rec[]>(`/api/task-relation/${enc(taskId)}`, { method: "GET" })
      .catch(() => []),
  ]);
  const title = s(task.title) ?? taskId;
  const parts = [
    `# ${title}`,
    ...line("Status", task.status),
    ...line("Priority", task.priority),
    ...line("Assignee", task.assigneeName),
    ...line("Due", task.dueDate),
    ...line("Description", ""),
    s(task.description) ?? "(no description)",
  ];
  const cs = (Array.isArray(comments) ? comments : []).slice(-MAX_COMMENTS);
  if (cs.length) {
    parts.push("", `## Comments (latest ${cs.length})`);
    for (const c of cs) {
      const who = s((c.user as Rec | undefined)?.name) ?? "someone";
      const mark = highlight && c.id === highlight ? " [MATCHED COMMENT]" : "";
      parts.push(`- ${who} at ${c.createdAt}${mark}: ${c.content}`);
    }
  }
  if (Array.isArray(files) && files.length) {
    parts.push("", "## Attachments");
    for (const f of files)
      parts.push(
        `- ${f.filename} (assetId ${f.id}, fetch attachment:${taskId}/${f.id})`,
      );
  }
  if (Array.isArray(relations) && relations.length) {
    parts.push("", "## Relations");
    for (const r of relations) {
      const other = (
        r.sourceTaskId === taskId ? r.targetTask : r.sourceTask
      ) as Rec | null;
      parts.push(
        `- ${r.relationType} (${r.sourceTaskId === taskId ? "outgoing" : "incoming"}): ${other?.title ?? "?"} [task:${other?.id ?? ""}]`,
      );
    }
  }
  const workspaceId = s(task.workspaceId);
  const projectId = s(task.projectId);
  return {
    id: `task:${taskId}`,
    title,
    text: parts.join("\n"),
    url: projectId
      ? webUrl(
          ctx.webBaseUrl,
          workspaceId,
          `/project/${enc(projectId)}/task/${enc(taskId)}`,
        )
      : undefined,
    metadata: {
      type: "task",
      workspaceId,
      projectId,
      status: s(task.status),
      priority: s(task.priority),
      assignee: s(task.assigneeName),
      dueDate: s(task.dueDate),
      ...(highlight ? { highlightedCommentId: highlight } : {}),
    },
  };
}

async function fetchDocument(ctx: Ctx, ref: string) {
  const { client } = ctx;
  const slash = ref.indexOf("/");
  const explicit = slash > 0 ? ref.slice(0, slash) : undefined;
  const docId = slash > 0 ? ref.slice(slash + 1) : ref;
  const candidates = explicit ? [explicit] : await pickWorkspaces(client);
  let last: unknown = new Error("Document not found.");
  for (const ws of candidates) {
    try {
      const d = await client.json<Rec>(
        `/api/document/workspace/${enc(ws)}/${enc(docId)}`,
      );
      const title = s(d.title) ?? docId;
      return {
        id: `document:${ws}/${docId}`,
        title,
        text: typeof d.content === "string" ? d.content : "",
        url: webUrl(ctx.webBaseUrl, ws, `/document/${enc(docId)}`),
        metadata: {
          type: "document",
          workspaceId: ws,
          status: s(d.status),
          topic: s((d.topic as Rec | undefined)?.title) ?? s(d.topicName),
        },
      };
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

async function fetchProject(ctx: Ctx, id: string) {
  const { client } = ctx;
  const p = await client.json<Rec>(`/api/project/${enc(id)}`);
  const title = s(p.name) ?? id;
  const workspaceId = s(p.workspaceId);
  const parts = [
    `# ${title}`,
    ...line("Key", p.slug),
    ...line("Description", p.description),
  ];
  return {
    id: `project:${id}`,
    title,
    text: parts.join("\n"),
    url: webUrl(ctx.webBaseUrl, workspaceId, `/project/${enc(id)}`),
    metadata: { type: "project", workspaceId, slug: s(p.slug) },
  };
}

async function fetchAttachment(client: ToolClient, ref: string) {
  const slash = ref.indexOf("/");
  if (slash < 1) throw new Error("Use attachment:<taskId>/<assetId>.");
  const taskId = ref.slice(0, slash);
  const assetId = ref.slice(slash + 1);
  const data = await client.json<Rec>(
    `/api/task/attachments/${enc(taskId)}/${enc(assetId)}/content?as=text`,
    { method: "GET" },
  );
  const text = typeof data.text === "string" ? data.text : JSON.stringify(data);
  const files = await client
    .json<Rec[]>(`/api/task/attachments/${enc(taskId)}`, { method: "GET" })
    .catch(() => []);
  const file = Array.isArray(files)
    ? files.find((f) => f.id === assetId)
    : undefined;
  return {
    id: `attachment:${ref}`,
    title: s(file?.filename) ?? assetId,
    text,
    url: s(file?.url),
    metadata: {
      type: "attachment",
      taskId,
      truncated: data.truncated === true,
      to: data.to,
    },
  };
}

async function runFetch(ctx: Ctx, rawId: string) {
  const { client } = ctx;
  const colon = rawId.indexOf(":");
  const kind = colon > 0 ? rawId.slice(0, colon) : "task";
  const ref = colon > 0 ? rawId.slice(colon + 1) : rawId;
  try {
    let out;
    switch (kind) {
      case "task":
        out = await fetchTask(ctx, ref);
        break;
      case "document":
        out = await fetchDocument(ctx, ref);
        break;
      case "project":
        out = await fetchProject(ctx, ref);
        break;
      case "attachment":
        out = await fetchAttachment(client, ref);
        break;
      case "comment": {
        const slash = ref.indexOf("/");
        if (slash < 1)
          return errorResult(
            "A comment is fetched as comment:<taskId>/<commentId>, the id search gives.",
          );
        out = await fetchTask(ctx, ref.slice(0, slash), ref.slice(slash + 1));
        break;
      }
      default:
        return errorResult(
          `Cannot fetch "${kind}" results. Fetch tasks, documents, projects, comments or attachments.`,
        );
    }
    const { url, ...rest } = out;
    return structuredResult({ ...rest, ...(url ? { url } : {}) });
  } catch (e) {
    return errorResult(
      `Could not fetch ${rawId}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

export function registerSearchFetch(server: ToolRegistrar, ctx: Ctx): void {
  const { client } = ctx;
  server.registerTool(
    "search",
    {
      title: "Search",
      annotations: readOnly,
      description:
        "Search tasks, projects, documents, comments, activities, pull requests linked to tasks, document comments, chat messages the caller can read (direct messages only if the caller included them in Settings; channels marked no AI never), files attached to tasks, and workspace members. Ask in plain words or a whole sentence. Each result has an id: pass it to fetch to read the whole thing (fetchable: tasks, documents, projects, comments, attachments; activity and pull request results open their task, document comment results their document; messages, people and workspaces are not fetchable).",
      inputSchema: searchInput,
      outputSchema: searchOutput,
    },
    async (args) => {
      const parsed = searchInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      return runSearch(client, parsed.data);
    },
  );
  server.registerTool(
    "fetch",
    {
      title: "Fetch",
      annotations: readOnly,
      description:
        "Read one thing found by search, by its id: a task (with comments, attachments and relations), document, project, comment or attached file. Returns its text and link.",
      inputSchema: fetchInput,
      outputSchema: fetchOutput,
    },
    async (args) => {
      const parsed = fetchInput.safeParse(args);
      if (!parsed.success) return errorResult(z.prettifyError(parsed.error));
      return runFetch(ctx, parsed.data.id);
    },
  );
}
