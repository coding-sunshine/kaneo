import { z } from "zod";
import { errorResult, structuredResult } from "../utils/mcp-result.js";
import {
  AI_READER_HEADER,
  type ToolClient,
  type ToolRegistrar,
} from "./register.js";

type Ctx = { client: ToolClient; webBaseUrl?: string };
type Rec = Record<string, unknown>;

const enc = encodeURIComponent;
const str = z.string().trim().min(1).max(200);
const isoDate = z.string().datetime({ offset: true });
const priority = z.enum(["no-priority", "low", "medium", "high", "urgent"]);

const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;
const write = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

const looseOut = z.looseObject({});
const listOut = z.looseObject({ items: z.array(z.unknown()).optional() });

const listIssueIn = z.object({ projectId: str });
const listDocIn = z.object({ workspaceId: str });
const taskIn = z.object({
  projectId: str,
  templateId: str,
  title: z.string().trim().min(1).max(500).optional(),
  description: z.string().max(200_000).optional(),
  assigneeId: str.optional(),
  priority: priority.optional(),
  dueDate: isoDate.optional(),
});
const docIn = z.object({
  workspaceId: str,
  templateId: str,
  title: z.string().trim().min(1).max(500).optional(),
  private: z.boolean().optional(),
  projectId: str.optional(),
  workProjectId: str.optional(),
  taskId: str.optional(),
  parentDocumentId: str.optional(),
  icon: z.string().max(100).optional(),
});

const asList = (v: unknown): Rec[] => (Array.isArray(v) ? (v as Rec[]) : []);
const text = (v: unknown) => (typeof v === "string" ? v : "");
const fail = (e: unknown) =>
  errorResult(e instanceof Error ? e.message : String(e));

const get = <T>(client: ToolClient, path: string) =>
  client.json<T>(path, { method: "GET", headers: { [AI_READER_HEADER]: "1" } });

async function createTask(ctx: Ctx, a: z.output<typeof taskIn>) {
  const { client } = ctx;
  const templates = asList(
    await get(client, `/api/issue-template/project/${enc(a.projectId)}`),
  );
  const tpl = templates.find((t) => t.id === a.templateId);
  if (!tpl)
    throw new Error(
      `No issue template ${a.templateId} in this project. Nothing was created.`,
    );
  const title = a.title ?? text(tpl.title);
  if (!title.trim())
    throw new Error(
      "The template has no default title: pass title. Nothing was created.",
    );
  const columns = asList(await get(client, `/api/column/${enc(a.projectId)}`));
  const column =
    columns.find((c) => c.id === tpl.columnId) ?? columns[0] ?? undefined;
  if (!column)
    throw new Error("The project has no columns. Nothing was created.");
  const body: Rec = {
    title,
    description: a.description ?? text(tpl.description),
    priority: a.priority ?? (text(tpl.priority) || "no-priority"),
    status: column.slug,
  };
  const assignee = a.assigneeId ?? (text(tpl.assigneeId) || undefined);
  if (assignee) body.userId = assignee;
  if (a.dueDate) body.dueDate = a.dueDate;

  const wanted = asList(tpl.labels)
    .map((l) => text(l.name))
    .filter(Boolean);
  let pool: Rec[] = [];
  if (wanted.length > 0) {
    const project = await get<Rec>(client, `/api/project/${enc(a.projectId)}`);
    pool = asList(
      await get(
        client,
        `/api/label/workspace/${enc(text(project.workspaceId))}`,
      ),
    );
  }
  const found = new Map<string, string>();
  const skippedLabels: string[] = [];
  for (const name of wanted) {
    const hits = pool.filter(
      (l) =>
        text(l.name).toLowerCase() === name.toLowerCase() &&
        (!l.projectId || l.projectId === a.projectId),
    );
    const pick = hits.find((l) => !l.taskId) ?? hits[0];
    if (pick) found.set(name, text(pick.id));
    else skippedLabels.push(name);
  }

  const task = await client.json<Rec>(`/api/task/${enc(a.projectId)}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  const attachedLabels: string[] = [];
  const failedLabels: string[] = [];
  for (const [name, labelId] of found) {
    try {
      await client.json(`/api/label/${enc(labelId)}/task`, {
        method: "PUT",
        body: JSON.stringify({ taskId: task.id }),
      });
      attachedLabels.push(name);
    } catch {
      failedLabels.push(name);
    }
  }
  return structuredResult({
    task,
    attachedLabels,
    skippedLabels,
    ...(failedLabels.length > 0 ? { failedLabels } : {}),
  });
}

async function createDocument(ctx: Ctx, a: z.output<typeof docIn>) {
  const { client } = ctx;
  const templates = asList(
    await get(client, `/api/document-template/workspace/${enc(a.workspaceId)}`),
  );
  const tpl = templates.find((t) => t.id === a.templateId);
  if (!tpl)
    throw new Error(
      `No document template ${a.templateId} in this workspace. Nothing was created.`,
    );
  const { templateId: _t, title, ...place } = a;
  const document = await client.json<Rec>("/api/document", {
    method: "POST",
    body: JSON.stringify({
      ...place,
      title: title ?? text(tpl.title),
      content: text(tpl.content),
    }),
  });
  return structuredResult({ document });
}

export function registerTemplateTools(server: ToolRegistrar, ctx: Ctx): void {
  const { client } = ctx;
  server.registerTool(
    "list_issue_templates",
    {
      title: "List issue templates",
      annotations: readOnly,
      description:
        "List a project's issue templates (name, default title, description, status column, priority, assignee, labels). Pass a template's id to create_task_from_template.",
      inputSchema: listIssueIn,
      outputSchema: listOut,
    },
    async (args) => {
      const p = listIssueIn.safeParse(args);
      if (!p.success) return errorResult(z.prettifyError(p.error));
      try {
        const items = asList(
          await get(
            client,
            `/api/issue-template/project/${enc(p.data.projectId)}`,
          ),
        );
        return structuredResult({ items });
      } catch (e) {
        return fail(e);
      }
    },
  );
  server.registerTool(
    "list_document_templates",
    {
      title: "List document templates",
      annotations: readOnly,
      description:
        "List a workspace's saved document templates. Pass a template's id to create_document_from_template.",
      inputSchema: listDocIn,
      outputSchema: listOut,
    },
    async (args) => {
      const p = listDocIn.safeParse(args);
      if (!p.success) return errorResult(z.prettifyError(p.error));
      try {
        const items = asList(
          await get(
            client,
            `/api/document-template/workspace/${enc(p.data.workspaceId)}`,
          ),
        );
        return structuredResult({ items });
      } catch (e) {
        return fail(e);
      }
    },
  );
  server.registerTool(
    "create_task_from_template",
    {
      title: "Create task from template",
      annotations: write,
      description:
        "Create a task from a project's issue template. The template fills title, description, status, priority, assignee and labels; any argument you pass overrides it. Labels are matched by name and attached; a label that does not exist is listed in skippedLabels, never created.",
      inputSchema: taskIn,
      outputSchema: looseOut,
    },
    async (args) => {
      const p = taskIn.safeParse(args);
      if (!p.success) return errorResult(z.prettifyError(p.error));
      try {
        return await createTask(ctx, p.data);
      } catch (e) {
        return fail(e);
      }
    },
  );
  server.registerTool(
    "create_document_from_template",
    {
      title: "Create document from template",
      annotations: write,
      description:
        "Create a page from a workspace document template. Pass title to rename it. With no place given the page is private to the person; give projectId, workProjectId or taskId to put it in a shared place, or parentDocumentId to put it under a page.",
      inputSchema: docIn,
      outputSchema: looseOut,
    },
    async (args) => {
      const p = docIn.safeParse(args);
      if (!p.success) return errorResult(z.prettifyError(p.error));
      try {
        return await createDocument(ctx, p.data);
      } catch (e) {
        return fail(e);
      }
    },
  );
}
