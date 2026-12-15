import { sendNotificationEmail } from "@kaneo/email";
import { and, eq, gt, inArray, isNull, max, or, sql } from "drizzle-orm";
import db from "../database";
import {
  columnTable,
  documentTable,
  notificationTable,
  projectTable,
  taskTable,
  userNotificationPreferenceTable,
  userProfileTable,
  userTable,
  workspaceTable,
} from "../database/schema";
import {
  askEmailContent,
  type AskEmailItem,
} from "../notification-preferences/ask-email-content";
import {
  mayEmailNow,
  PRESSING_REPEAT_MS,
  type PacedItem,
} from "../notification-preferences/ask-email-pacing";
import {
  findPeopleWithWaitingAsks,
  findWaitingAsks,
  type WaitingAsk,
} from "../notification-preferences/find-waiting-asks";
import { isWithinNotificationSchedule } from "../notification-preferences/schedule";
import { askEmailsEnabled } from "../notification/needs-you";
import { canReceiveResourceNotification } from "../notification/resource-access";
import { getClientUrl } from "../utils/client-url";
import { isBackedOff, recordFailure, recordSuccess } from "./ask-email-backoff";

const ASSIGNMENT_TYPES = ["task_created", "task_assignee_changed"];

/**
 * One grouped email per person about alerts that need them and that they have
 * not seen. Rows are claimed with an UPDATE first, so of two runs that see the
 * same rows one sends; a failed send gives the claim back.
 */
export async function sendAskEmails(
  now = new Date(),
): Promise<{ degraded: boolean }> {
  if (!askEmailsEnabled()) return { degraded: false };
  let degraded = false;
  const held = (
    await db
      .select()
      .from(userNotificationPreferenceTable)
      .where(eq(userNotificationPreferenceTable.scheduleEnabled, true))
  )
    .filter((preference) => !isWithinNotificationSchedule(preference, now))
    .map((preference) => preference.userId);
  for (const userId of await findPeopleWithWaitingAsks(now, held)) {
    if (isBackedOff(userId, now)) continue;
    try {
      // Read just before sending, so the rows are as fresh as they can be.
      await emailUser(userId, await findWaitingAsks(now, userId), now);
    } catch (error) {
      recordFailure(userId, now);
      degraded = true;
      console.error("Failed to email waiting alerts", { userId, error });
    }
  }
  return { degraded };
}

type Resolved = { row: WaitingAsk; item: AskEmailItem; paced: PacedItem };

async function resolveRows(userId: string, rows: WaitingAsk[]) {
  const taskIds = rows
    .filter((row) => row.resourceType === "task" && row.resourceId)
    .map((row) => row.resourceId as string);
  const documentIds = rows
    .filter((row) => row.resourceType === "document" && row.resourceId)
    .map((row) => row.resourceId as string);
  const tasks = new Map(
    (taskIds.length
      ? await db
          .select({
            id: taskTable.id,
            number: taskTable.number,
            title: taskTable.title,
            priority: taskTable.priority,
            dueDate: taskTable.dueDate,
            assigneeId: taskTable.userId,
            archivedAt: taskTable.archivedAt,
            canceledAt: taskTable.canceledAt,
            completedAt: taskTable.completedAt,
            projectId: projectTable.id,
            projectSlug: projectTable.slug,
            workspaceId: workspaceTable.id,
            workspaceName: workspaceTable.name,
            finished: sql<boolean>`coalesce(${columnTable.isFinal}, false)`,
          })
          .from(taskTable)
          .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
          .innerJoin(
            workspaceTable,
            eq(workspaceTable.id, projectTable.workspaceId),
          )
          .leftJoin(
            columnTable,
            or(
              eq(columnTable.id, taskTable.columnId),
              and(
                isNull(taskTable.columnId),
                eq(columnTable.projectId, taskTable.projectId),
                eq(columnTable.slug, taskTable.status),
              ),
            ),
          )
          .where(inArray(taskTable.id, taskIds))
      : []
    ).map((task) => [task.id, task]),
  );
  const documents = new Map(
    (documentIds.length
      ? await db
          .select({
            id: documentTable.id,
            title: documentTable.title,
            workspaceId: workspaceTable.id,
            workspaceName: workspaceTable.name,
          })
          .from(documentTable)
          .innerJoin(
            workspaceTable,
            eq(workspaceTable.id, documentTable.workspaceId),
          )
          .where(inArray(documentTable.id, documentIds))
      : []
    ).map((document) => [document.id, document]),
  );

  const clientUrl = getClientUrl();
  const resolved: Resolved[] = [];
  for (const row of rows) {
    if (
      !(await canReceiveResourceNotification(
        userId,
        row.resourceId,
        row.resourceType,
      ))
    )
      continue;
    const data = (row.eventData ?? {}) as {
      ask?: { text?: string; neededBy?: string };
      actorName?: string;
      mentionerName?: string;
    };
    const base = {
      type: row.type,
      actorName: data.actorName ?? data.mentionerName ?? null,
      askText: data.ask?.text ?? null,
      neededBy: data.ask?.neededBy ?? null,
    };
    const task = row.resourceId ? tasks.get(row.resourceId) : undefined;
    if (row.resourceType === "task") {
      if (
        !task ||
        task.finished ||
        task.completedAt ||
        task.canceledAt ||
        task.archivedAt
      )
        continue;
      if (ASSIGNMENT_TYPES.includes(row.type) && task.assigneeId !== userId)
        continue;
      resolved.push({
        row,
        item: {
          ...base,
          href: `${clientUrl}/dashboard/workspace/${task.workspaceId}/project/${task.projectId}/task/${task.id}`,
          ticket: `${task.projectSlug.toUpperCase()}-${task.number}`,
          title: task.title,
          workspaceName: task.workspaceName,
        },
        paced: {
          priority: task.priority,
          dueDate: task.dueDate,
          neededBy: base.neededBy,
          resourceId: task.id,
        },
      });
      continue;
    }
    const document = row.resourceId ? documents.get(row.resourceId) : undefined;
    if (!document) continue;
    resolved.push({
      row,
      item: {
        ...base,
        href: `${clientUrl}/dashboard/workspace/${document.workspaceId}/document/${document.id}`,
        title: document.title || "Untitled",
        workspaceName: document.workspaceName,
      },
      paced: {
        priority: null,
        dueDate: null,
        neededBy: base.neededBy,
        resourceId: document.id,
      },
    });
  }
  return resolved;
}

async function emailUser(userId: string, rows: WaitingAsk[], now: Date) {
  const [user] = await db
    .select({
      email: userTable.email,
      locale: userTable.locale,
      timeZone: userProfileTable.timeZone,
    })
    .from(userTable)
    .leftJoin(userProfileTable, eq(userProfileTable.userId, userTable.id))
    .where(eq(userTable.id, userId));
  if (!user?.email) return;
  const preference = await db.query.userNotificationPreferenceTable.findFirst({
    where: eq(userNotificationPreferenceTable.userId, userId),
  });
  if (preference?.askEmailEnabled === false) return;
  if (preference && !isWithinNotificationSchedule(preference, now)) return;

  const resolved = await resolveRows(userId, rows);
  if (!resolved.length) return;
  const [last] = await db
    .select({ at: max(notificationTable.emailedAt) })
    .from(notificationTable)
    .where(eq(notificationTable.userId, userId));
  const recent = await db
    .selectDistinct({ id: notificationTable.resourceId })
    .from(notificationTable)
    .where(
      and(
        eq(notificationTable.userId, userId),
        gt(
          notificationTable.emailedAt,
          new Date(now.getTime() - PRESSING_REPEAT_MS),
        ),
        inArray(
          notificationTable.resourceId,
          resolved.map((entry) => entry.row.resourceId as string),
        ),
      ),
    );
  if (
    !mayEmailNow(
      resolved.map((entry) => entry.paced),
      last?.at ?? null,
      now,
      user.timeZone,
      new Set(recent.map((entry) => entry.id as string)),
    )
  )
    return;

  const claimed = await db
    .update(notificationTable)
    .set({ emailedAt: now })
    .where(
      and(
        // A row changed since it was read (an ask folded in) waits for the next run.
        // Postgres keeps microseconds, a JS Date milliseconds.
        or(
          ...resolved.map((entry) =>
            and(
              eq(notificationTable.id, entry.row.id),
              sql`date_trunc('milliseconds', ${notificationTable.createdAt}) = ${sql.param(entry.row.createdAt, notificationTable.createdAt)}`,
            ),
          ),
        ),
        isNull(notificationTable.emailedAt),
        isNull(notificationTable.seenAt),
        sql`${notificationTable.isRead} is not true`,
      ),
    )
    .returning({ id: notificationTable.id });
  const mine = new Set(claimed.map((entry) => entry.id));
  const items = resolved.filter((entry) => mine.has(entry.row.id));
  if (!items.length) return;

  const content = askEmailContent(items.map((entry) => entry.item));
  const result = await sendNotificationEmail(user.email, content.subject, {
    title: content.subject,
    message: content.message,
    items: content.items,
    moreText: content.moreText,
    locale: user.locale ?? null,
    settingsUrl: `${getClientUrl()}/dashboard/settings/account/notifications`,
  }).catch((error: unknown) => ({ success: false, error }));
  if (result?.success !== false) {
    recordSuccess(userId);
    return;
  }

  await db
    .update(notificationTable)
    .set({ emailedAt: null })
    .where(
      and(
        inArray(notificationTable.id, [...mine]),
        eq(notificationTable.emailedAt, now),
      ),
    );
  throw new Error("The waiting alerts email was not sent");
}
