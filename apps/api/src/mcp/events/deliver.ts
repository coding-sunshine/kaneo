import { randomUUID } from "node:crypto";
import { and, eq, gt, isNotNull } from "drizzle-orm";
import db, { schema } from "../../database";
import { subscribeToEvent } from "../../events";
import {
  OutboundRequestError,
  sendOutboundRequest,
} from "../../utils/outbound-request";
import { getClientUrl } from "../../utils/client-url";
import { decryptSecret } from "../../notification-preferences/secrets";
import { readableTask } from "./access";
import type { McpEventName } from "./catalog";
import { mcpEventsEnabled } from "./flag";
import { webhookHeaders } from "./sign";

// 50,000 characters is at most 200 KB of UTF-8, under the 256 KiB event cap.
const MAX_TEXT_CHARS = 50_000;
const TIMEOUT_MS = 10_000;
let retryDelaysMs = [1_000, 5_000, 30_000];

/** Test hook: waits before retry 1, 2 and 3. */
export function setMcpEventRetryDelays(delays: number[]) {
  retryDelaysMs = delays;
}

type Subscription = typeof schema.mcpEventSubscriptionTable.$inferSelect;

type Occurrence = {
  name: McpEventName;
  workspaceId: string;
  taskId: string;
  projectId: string;
  data: Record<string, unknown>;
};

const wait = (ms: number) =>
  ms > 0
    ? new Promise((resolve) => setTimeout(resolve, ms))
    : Promise.resolve();

function retryable(error: unknown): boolean {
  if (!(error instanceof OutboundRequestError)) return false;
  if (error.reason === "network" || error.reason === "timeout") return true;
  return (
    error.reason === "http" &&
    (error.status === 408 || error.status === 429 || (error.status ?? 0) >= 500)
  );
}

async function post(
  sub: Subscription,
  secret: string,
  body: string,
  id: string,
) {
  await sendOutboundRequest(
    sub.callbackUrl,
    { body, headers: webhookHeaders(secret, sub.id, id, body) },
    { publicDestination: true, readStatus: true, timeoutMs: TIMEOUT_MS },
  );
}

async function deliver(sub: Subscription, occurrence: Occurrence) {
  const secret = decryptSecret(sub.secret);
  if (!secret) return;
  const eventId = `evt_${randomUUID()}`;
  const body = JSON.stringify({
    eventId,
    name: occurrence.name,
    timestamp: new Date().toISOString(),
    data: occurrence.data,
    cursor: null,
  });
  for (let attempt = 0; ; attempt++) {
    try {
      await post(sub, secret, body, eventId);
      return;
    } catch (error) {
      const delay = retryDelaysMs[attempt];
      if (delay === undefined || !retryable(error)) return;
      await wait(delay);
    }
  }
}

async function fanOut(occurrence: Occurrence) {
  if (!mcpEventsEnabled()) return;
  const sub = schema.mcpEventSubscriptionTable;
  const rows = await db
    .select()
    .from(sub)
    .where(
      and(
        eq(sub.workspaceId, occurrence.workspaceId),
        eq(sub.eventName, occurrence.name),
        isNotNull(sub.verifiedAt),
        gt(sub.expiresAt, new Date()),
      ),
    );
  const matching = rows.filter(
    (row) =>
      row.arguments.task_id === occurrence.taskId ||
      row.arguments.project_id === occurrence.projectId,
  );
  await Promise.all(
    matching.map(async (row) => {
      // Access can change after subscribing; check again for every event.
      if (!(await readableTask(row.userId, occurrence.taskId))) return;
      await deliver(row, occurrence).catch((error) =>
        console.error(
          "MCP event delivery failed:",
          error instanceof Error ? error.message : "unknown error",
        ),
      );
    }),
  );
}

function taskUrl(workspaceId: string, projectId: string, taskId: string) {
  return `${getClientUrl()}/dashboard/workspace/${workspaceId}/project/${projectId}/task/${taskId}`;
}

type CommentCreated = {
  id?: string;
  taskId?: string;
  projectId?: string;
  userId?: string | null;
  content?: string | null;
};

type StatusChanged = {
  taskId?: string;
  projectId?: string;
  title?: string;
  oldStatus?: string;
  newStatus?: string;
};

async function workspaceOf(projectId: string) {
  const [row] = await db
    .select({ workspaceId: schema.projectTable.workspaceId })
    .from(schema.projectTable)
    .where(eq(schema.projectTable.id, projectId));
  return row?.workspaceId;
}

subscribeToEvent<CommentCreated>("comment.created", async (e) => {
  if (!mcpEventsEnabled() || !e.id || !e.taskId || !e.projectId) return;
  const workspaceId = await workspaceOf(e.projectId);
  if (!workspaceId) return;
  await fanOut({
    name: "comment.created",
    workspaceId,
    taskId: e.taskId,
    projectId: e.projectId,
    // Comment text is user-authored: it travels as data and nothing else.
    data: {
      task_id: e.taskId,
      project_id: e.projectId,
      comment_id: e.id,
      author_id: e.userId ?? null,
      text: (e.content ?? "").slice(0, MAX_TEXT_CHARS),
      url: taskUrl(workspaceId, e.projectId, e.taskId),
    },
  });
});

subscribeToEvent<StatusChanged>("task.status_changed", async (e) => {
  if (!mcpEventsEnabled() || !e.taskId || !e.projectId) return;
  const workspaceId = await workspaceOf(e.projectId);
  if (!workspaceId) return;
  await fanOut({
    name: "task.status_changed",
    workspaceId,
    taskId: e.taskId,
    projectId: e.projectId,
    data: {
      task_id: e.taskId,
      project_id: e.projectId,
      title: e.title ?? "",
      old_status: e.oldStatus ?? "",
      new_status: e.newStatus ?? "",
      url: taskUrl(workspaceId, e.projectId, e.taskId),
    },
  });
});
