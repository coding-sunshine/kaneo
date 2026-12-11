import { textResult } from "../utils/mcp-result.js";
import type {
  ElicitOutcome,
  ToolCallContext,
  ToolClient,
  ToolResult,
  withArgValidation,
} from "./registrar.js";

/**
 * True deletes only. Asking is a courtesy to the person, not an authorization
 * check: a client can call the tool without answering, so no `requestState`.
 */
export const CONFIRM_TOOLS: ReadonlySet<string> = new Set([
  "delete_task",
  "delete_label",
  "delete_task_attachment",
  "delete_task_comment",
  "delete_document",
]);

const WHAT: Record<string, [noun: string, idKey: string]> = {
  delete_task: ["task", "taskId"],
  delete_label: ["label", "id"],
  delete_task_attachment: ["attachment", "assetId"],
  delete_task_comment: ["comment", "commentId"],
  delete_document: ["document", "documentId"],
};

const MAX_PROJECT_CHOICES = 25;
const MAX_WORKSPACES = 5;

/** A hand-built 2026-07-28 `input_required` result, so no server 2.x import. */
function askInline(key: string, message: string, schema: object): ToolResult {
  return {
    resultType: "input_required",
    inputRequests: {
      [key]: {
        method: "elicitation/create",
        params: { mode: "form", message, requestedSchema: schema },
      },
    },
  };
}

/** The accepted form content of an answer, from either an elicit outcome or an inputResponse. */
function accepted(answer: unknown): Record<string, unknown> | undefined {
  const a = answer as Partial<ElicitOutcome> | undefined;
  if (a?.action !== "accept") return undefined;
  return a.content;
}

const confirmSchema = {
  type: "object",
  properties: { confirm: { type: "boolean", title: "Yes, delete it" } },
  required: ["confirm"],
};

function describeTarget(name: string, args: unknown): string {
  const [noun, idKey] = WHAT[name] ?? ["item", "id"];
  const id = (args as Record<string, unknown> | null)?.[idKey];
  return typeof id === "string" ? `${noun} ${id}` : `this ${noun}`;
}

const NOT_DELETED = "Not deleted: the deletion was not confirmed.";

type RegisterTool = ReturnType<typeof withArgValidation>;

/**
 * Wraps the local `registerTool` so each tool in CONFIRM_TOOLS asks first:
 * answered inline (2026-07-28), asked now (stdio), or run as before when the
 * client cannot ask (its own destructive-tool approval still applies).
 */
export function withConfirm(register: RegisterTool): RegisterTool {
  return ((name: string, config: never, callback: never) => {
    if (!CONFIRM_TOOLS.has(name)) return register(name, config, callback);
    const cb = callback as (
      a: unknown,
      c?: ToolCallContext,
    ) => Promise<ToolResult>;
    return register(name, config, (async (
      args: unknown,
      call?: ToolCallContext,
    ) => {
      const message = `Delete ${describeTarget(name, args)}?`;
      const answered = call?.inputResponses?.confirm;
      if (answered !== undefined) {
        return accepted(answered)?.confirm === true
          ? cb(args, call)
          : textResult(NOT_DELETED);
      }
      if (call?.elicit) {
        let out: unknown;
        try {
          out = await call.elicit({
            message,
            requestedSchema: confirmSchema,
          });
        } catch {
          return textResult(NOT_DELETED);
        }
        return accepted(out)?.confirm === true
          ? cb(args, call)
          : textResult(NOT_DELETED);
      }
      if (call?.canAskInline)
        return askInline("confirm", message, confirmSchema);
      return cb(args, call);
    }) as never);
  }) as RegisterTool;
}

type NamedItem = { id?: unknown; name?: unknown };
const asItems = (v: unknown): NamedItem[] => (Array.isArray(v) ? v : []);

async function projectChoices(client: ToolClient) {
  const workspaces = asItems(
    await client.json("/api/auth/organization/list", { method: "GET" }),
  )
    .filter((w) => typeof w.id === "string")
    .slice(0, MAX_WORKSPACES);
  const lists = await Promise.all(
    workspaces.map((w) =>
      client.json(
        `/api/project?workspaceId=${encodeURIComponent(String(w.id))}`,
        { method: "GET" },
      ),
    ),
  );
  const choices: { const: string; title: string }[] = [];
  for (const [i, list] of lists.entries()) {
    for (const p of asItems(list)) {
      if (typeof p.id !== "string") continue;
      const project = typeof p.name === "string" ? p.name : p.id;
      const ws =
        workspaces.length > 1 ? `${String(workspaces[i]?.name)} / ` : "";
      choices.push({ const: p.id, title: `${ws}${project}` });
    }
  }
  return choices.slice(0, MAX_PROJECT_CHOICES);
}

export type ProjectResolution =
  | { projectId: string }
  | { error: string }
  | { result: ToolResult };

/**
 * `create_task` without a projectId: ask the person once. Without a way to
 * ask, it fails the way it always did.
 */
export async function resolveProject(
  client: ToolClient,
  projectId: string | undefined,
  call: ToolCallContext | undefined,
): Promise<ProjectResolution> {
  if (projectId) return { projectId };
  const required = { error: "projectId required" };
  if (!call?.canAskInline && !call?.elicit) return required;
  const answered = call.inputResponses?.project;
  if (answered !== undefined) {
    const id = accepted(answered)?.project;
    return typeof id === "string" && id
      ? { projectId: id }
      : { error: "No project chosen; the task was not created." };
  }
  const choices = await projectChoices(client);
  if (choices.length === 0) return required;
  const schema = {
    type: "object",
    properties: {
      project: { type: "string", title: "Project", oneOf: choices },
    },
    required: ["project"],
  };
  const message = "Which project should the task go in?";
  if (call.elicit) {
    const id = accepted(
      await call.elicit({ message, requestedSchema: schema }),
    )?.project;
    return typeof id === "string" && id
      ? { projectId: id }
      : { error: "No project chosen; the task was not created." };
  }
  return { result: askInline("project", message, schema) };
}
