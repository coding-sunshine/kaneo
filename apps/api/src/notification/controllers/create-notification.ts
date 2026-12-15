import { createId } from "@paralleldrive/cuid2";
import db from "../../database";
import { notificationTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { deliverNotification } from "../../notification-preferences/delivery";

import { safeOutboundError } from "../../utils/outbound-request";
import { foldNotification } from "../fold-notification";
import { foldFor } from "../folds";
import {
  type Database,
  mayReceive,
  type NotificationInput,
} from "../may-receive";

const toRow = (input: NotificationInput) => ({
  id: createId(),
  userId: input.userId,
  title: input.title ?? null,
  content: input.content ?? null,
  type: input.type || "info",
  eventData: input.eventData ?? null,
  resourceId: input.resourceId || null,
  resourceType: input.resourceType || null,
});

async function insertNotification(
  input: NotificationInput,
  database: Database,
) {
  const [notification] = await database
    .insert(notificationTable)
    .values(toRow(input))
    .returning();
  if (!notification) throw new Error("Failed to create notification");
  return notification;
}

export async function persistNotification(
  input: NotificationInput,
  database: Database = db,
) {
  if (!(await mayReceive(input, database))) return null;
  return insertNotification(input, database);
}

/**
 * Many notifications at once: each recipient passes the same checks as
 * createNotification, then the rows go in with one insert and each is
 * dispatched on its own.
 */
export async function createNotifications(inputs: NotificationInput[]) {
  const allowed: NotificationInput[] = [];
  for (const input of inputs)
    if (await mayReceive(input, db)) allowed.push(input);
  if (allowed.length === 0) return [];
  const notifications = await db
    .insert(notificationTable)
    .values(allowed.map(toRow))
    .returning();
  for (const notification of notifications)
    await dispatchNotification(notification);
  return notifications;
}

export async function dispatchNotification(
  notification: typeof notificationTable.$inferSelect,
) {
  await publishEvent("notification.created", {
    notificationId: notification.id,
    userId: notification.userId,
  });
  void deliverNotification(notification.id).catch((error) => {
    console.error("Failed to deliver notification", {
      notificationId: notification.id,
      error: safeOutboundError(error),
    });
  });
}

async function createNotification(
  data: Parameters<typeof persistNotification>[0],
) {
  const fold = foldFor(data.type);
  if (fold) {
    const result = await foldNotification(data, fold, insertNotification);
    if (!result) return null;
    // Folded into a row the person already has: refresh their client, and
    // deliver it again only when the fold added news (a mention on an assignment).
    if (result.folded && fold.deliver)
      await dispatchNotification(result.notification);
    else if (result.folded)
      await publishEvent("notification.created", {
        notificationId: result.notification.id,
        userId: result.notification.userId,
      });
    else await dispatchNotification(result.notification);
    return result.notification;
  }
  const notification = await persistNotification(data);
  if (notification) await dispatchNotification(notification);
  return notification;
}

export default createNotification;
