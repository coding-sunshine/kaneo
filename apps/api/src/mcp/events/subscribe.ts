import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import db, { schema } from "../../database";
import {
  decryptSecret,
  encryptSecret,
} from "../../notification-preferences/secrets";
import { readableProject, readableTask } from "./access";
import {
  EVENT_ARGUMENTS,
  EVENT_CATALOG,
  isEventName,
  MCP_EVENTS_REFRESH_MS,
  subscriptionId,
} from "./catalog";
import { EventsRpcError, INVALID_PARAMS } from "./errors";
import { parseWebhookSecret } from "./sign";
import { verifyCallback } from "./verify";

const MAX_SUBSCRIPTIONS_PER_USER = 100;

const subscribeSchema = z.object({
  name: z.string().max(100),
  arguments: z.record(z.string(), z.unknown()).default({}),
  delivery: z.object({
    mode: z.literal("webhook"),
    url: z.string().max(2048),
    secret: z.string().max(256),
  }),
  cursor: z.unknown().optional(),
});

const unsubscribeSchema = z.object({ id: z.string().max(100) });

const invalid = (message: string) =>
  new EventsRpcError(INVALID_PARAMS, message);

function callbackUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw invalid("delivery.url must be an absolute URL");
  }
  if (url.protocol !== "https:" || !url.hostname) {
    throw invalid("delivery.url must use HTTPS");
  }
  if (url.username || url.password || url.hash) {
    throw invalid("delivery.url must not contain credentials or a fragment");
  }
  return url.toString();
}

export function listEvents() {
  return { events: EVENT_CATALOG };
}

export async function subscribeToEvent(userId: string, params: unknown) {
  const parsed = subscribeSchema.safeParse(params);
  if (!parsed.success) throw invalid("Invalid events/subscribe parameters");
  const { name, delivery } = parsed.data;
  if (!isEventName(name)) throw invalid(`Unknown event: ${name}`);
  const args = EVENT_ARGUMENTS[name].safeParse(parsed.data.arguments);
  if (!args.success) throw invalid(`Invalid arguments for ${name}`);
  const filter = args.data as Record<string, string>;
  const url = callbackUrl(delivery.url);
  if (!parseWebhookSecret(delivery.secret)) {
    throw invalid("delivery.secret must be whsec_ plus 24 to 64 base64 bytes");
  }

  // One message for missing and unreadable targets, so ids cannot be probed.
  const target = filter.task_id
    ? await readableTask(userId, filter.task_id)
    : await readableProject(userId, filter.project_id as string);
  if (!target) throw invalid("Event target not found");

  const id = subscriptionId(userId, url, name, filter);
  const sub = schema.mcpEventSubscriptionTable;
  const [existing] = await db.select().from(sub).where(eq(sub.id, id));
  if (!existing) {
    const [counted] = await db
      .select({ total: count() })
      .from(sub)
      .where(eq(sub.userId, userId));
    if ((counted?.total ?? 0) >= MAX_SUBSCRIPTIONS_PER_USER) {
      throw invalid("Too many event subscriptions");
    }
  }
  // A refresh with an unchanged secret was already verified; skip the call.
  const unchanged =
    existing?.verifiedAt && decryptSecret(existing.secret) === delivery.secret;
  if (!unchanged) await verifyCallback(id, url, delivery.secret);

  const now = new Date();
  const expiresAt = new Date(now.getTime() + MCP_EVENTS_REFRESH_MS);
  const values = {
    userId,
    workspaceId: target.workspaceId,
    eventName: name,
    arguments: filter,
    callbackUrl: url,
    secret: encryptSecret(delivery.secret) as string,
    verifiedAt: unchanged ? existing.verifiedAt : now,
    expiresAt,
    updatedAt: now,
  };
  await db
    .insert(sub)
    .values({ id, ...values })
    .onConflictDoUpdate({ target: sub.id, set: values });
  return {
    id,
    refreshBefore: expiresAt.toISOString(),
    cursor: null,
    truncated: false,
  };
}

export async function unsubscribeFromEvent(userId: string, params: unknown) {
  const parsed = unsubscribeSchema.safeParse(params);
  if (!parsed.success) throw invalid("Invalid events/unsubscribe parameters");
  const sub = schema.mcpEventSubscriptionTable;
  await db
    .delete(sub)
    .where(and(eq(sub.id, parsed.data.id), eq(sub.userId, userId)));
  return {};
}
