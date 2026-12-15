import { asc, eq, inArray, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import {
  activityTable,
  commentThreadSubscriptionTable,
  projectTable,
  taskTable,
  userTable,
} from "../../database/schema";
import { publishEvent } from "../../events";
import createNotification from "../../notification/controllers/create-notification";
import { commentPreview } from "../../utils/comment-preview";
import { subscribeUsers } from "../../task/controllers/task-subscribers";
import { mentionsDocument } from "../../task-document/find-links";
import {
  mayReference,
  syncTaskCommentReferences,
} from "../../reference/sync-references";
import { syncTaskCommentLinks } from "../../task-document/sync-links";
import { parseMentionIds } from "../../utils/parse-mentions";
import {
  applyThreadOverrides,
  defaultThreadSubscribers,
} from "../thread-subscribers";
import { usersWhoCanOpenTask } from "../mention-access";
import type { Ask } from "../../notification/needs-you";
import { taskFollowerIds } from "../../notification/task-followers";
import { upsertThreadSubscription } from "./set-thread-subscription";

async function fillMentionLabels(taskId: string, content: string) {
  const mentionedIds = await usersWhoCanOpenTask(
    taskId,
    parseMentionIds(content),
  );
  if (!mentionedIds.length) return content;

  const users = await db
    .select({ id: userTable.id, name: userTable.name })
    .from(userTable)
    .where(inArray(userTable.id, mentionedIds));
  const names = new Map(users.map((user) => [user.id, user.name]));
  const escapeAttribute = (value: string) =>
    value.replace(/[&"<>]/g, (character) => {
      switch (character) {
        case "&":
          return "&amp;";
        case '"':
          return "&quot;";
        case "<":
          return "&lt;";
        default:
          return "&gt;";
      }
    });

  return content.replace(
    /<kaneo-mention\b([^>]*)>/gi,
    (tag, attributes: string) => {
      const id = attributes.match(/\bid="([^"]+)"/i)?.[1];
      const name = id ? names.get(id) : undefined;
      if (name === undefined || !/\blabel=""/i.test(attributes)) return tag;
      return tag.replace(/\blabel=""/i, `label="${escapeAttribute(name)}"`);
    },
  );
}

/** Everyone following the thread: defaults plus each user's override. */
async function threadSubscribers(rootId: string, assigneeId: string | null) {
  const [comments, overrides] = await Promise.all([
    db
      .select({ userId: activityTable.userId, content: activityTable.content })
      .from(activityTable)
      .where(
        or(eq(activityTable.id, rootId), eq(activityTable.parentId, rootId)),
      )
      .orderBy(asc(activityTable.createdAt)),
    db
      .select({
        userId: commentThreadSubscriptionTable.userId,
        subscribed: commentThreadSubscriptionTable.subscribed,
      })
      .from(commentThreadSubscriptionTable)
      .where(eq(commentThreadSubscriptionTable.activityId, rootId)),
  ]);
  return {
    subscribers: applyThreadOverrides(
      defaultThreadSubscribers(comments, assigneeId),
      overrides,
    ),
    optedOut: new Set(
      overrides.filter((row) => !row.subscribed).map((row) => row.userId),
    ),
  };
}

/** The top-level comment a reply joins; replies to replies join the same thread. */
async function threadRoot(taskId: string, parentId: string) {
  const [parent] = await db
    .select({
      id: activityTable.id,
      taskId: activityTable.taskId,
      type: activityTable.type,
      parentId: activityTable.parentId,
      userId: activityTable.userId,
    })
    .from(activityTable)
    .where(eq(activityTable.id, parentId))
    .limit(1);

  // Workspace access was checked against taskId, so the parent must be on
  // that task or a reply could attach to another workspace's comment.
  if (!parent || parent.taskId !== taskId || parent.type !== "comment") {
    throw new HTTPException(400, {
      message: "Parent comment not found on this task",
    });
  }
  if (!parent.parentId) return parent;

  const [root] = await db
    .select({ id: activityTable.id, userId: activityTable.userId })
    .from(activityTable)
    .where(eq(activityTable.id, parent.parentId))
    .limit(1);
  return root ?? parent;
}

async function createComment(
  taskId: string,
  userId: string,
  content: string,
  external?: { userName: string; source: string },
  parentId?: string,
  options: {
    ask?: Ask;
    skipNotifyUserIds?: string[];
    /** Called as soon as the comment exists, before any alert goes out. */
    onInserted?: (activity: typeof activityTable.$inferSelect) => void;
  } = {},
) {
  const parent = parentId ? await threadRoot(taskId, parentId) : null;
  const labeledContent = await fillMentionLabels(taskId, content);

  const [activity] = await db
    .insert(activityTable)
    .values({
      taskId,
      type: "comment",
      userId,
      content: labeledContent,
      parentId: parent?.id ?? null,
      ...(external
        ? {
            externalUserName: external.userName,
            externalSource: external.source,
          }
        : {}),
    })
    .returning();

  if (!activity) {
    throw new HTTPException(500, {
      message: "Failed to create activity",
    });
  }

  options.onInserted?.(activity);
  if (!external) await subscribeUsers(db, taskId, [userId]);
  if (mentionsDocument(labeledContent))
    await syncTaskCommentLinks(db, taskId, userId);
  if (mayReference(labeledContent)) await syncTaskCommentReferences(db, taskId);

  const [user] = await db
    .select({ name: userTable.name })
    .from(userTable)
    .where(eq(userTable.id, userId));

  const [task] = await db
    .select({
      assigneeId: taskTable.userId,
      creatorId: taskTable.creatorId,
      projectId: taskTable.projectId,
      title: taskTable.title,
      workspaceId: projectTable.workspaceId,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(taskTable.projectId, projectTable.id))
    .where(eq(taskTable.id, taskId));

  if (task) {
    await publishEvent("comment.created", {
      ...activity,
      comment: `**${user?.name}** commented:\n> ${labeledContent}`,
      projectId: task.projectId,
    });
  }

  // Notify any workspace members @mentioned in the comment (not the author).
  const skipped = new Set([userId, ...(options.skipNotifyUserIds ?? [])]);
  const actor = { actorId: userId, actorName: user?.name ?? null };
  const mentioned = parseMentionIds(labeledContent).filter(
    (id) => !skipped.has(id),
  );
  // Ignore ids with no user (stale or forged markup); both notifications and
  // thread subscriptions reference the user table.
  const mentionedIds = mentioned.length
    ? await usersWhoCanOpenTask(
        taskId,
        (
          await db
            .select({ id: userTable.id })
            .from(userTable)
            .where(inArray(userTable.id, mentioned))
        ).map((row) => row.id),
      )
    : [];
  for (const mentionedId of mentionedIds) {
    await createNotification({
      userId: mentionedId,
      type: "task_mention",
      eventData: {
        taskTitle: task?.title ?? null,
        mentionerName: user?.name ?? null,
        commentPreview: commentPreview(labeledContent),
        projectId: task?.projectId ?? null,
        workspaceId: task?.workspaceId ?? null,
        ...actor,
        ...(options.ask ? { ask: options.ask } : {}),
      },
      resourceId: taskId,
      resourceType: "task",
    });
  }

  // A mention in a thread subscribes you to it, even if you had opted out.
  if (parent) {
    for (const mentionedId of mentionedIds) {
      await upsertThreadSubscription(parent.id, mentionedId, true);
    }
  }

  // Needs-you: the assignee, the creator and the thread's followers. Every
  // other follower of the task gets a plain comment row. One row per person.
  const thread = parent
    ? await threadSubscribers(parent.id, task?.assigneeId ?? null)
    : null;
  // The assignee, or a thread's subscribers. Everyone else only follows the
  // task or created it, and gets no immediate email.
  const alerted = thread
    ? thread.subscribers
    : new Set(task?.assigneeId ? [task.assigneeId] : []);
  const needsYouIds = new Set<string>(thread?.subscribers ?? []);
  if (task?.assigneeId) needsYouIds.add(task.assigneeId);
  if (task?.creatorId && !thread?.optedOut.has(task.creatorId))
    needsYouIds.add(task.creatorId);
  for (const id of thread?.optedOut ?? []) needsYouIds.delete(id);
  const others = task ? await taskFollowerIds(taskId) : [];
  // Someone who muted this thread stays out of it, followers included.
  const taken = new Set([
    ...skipped,
    ...mentionedIds,
    ...(thread?.optedOut ?? []),
  ]);
  const recipients = [...new Set([...needsYouIds, ...others])].filter(
    (id) => !taken.has(id),
  );
  // An ask with nobody mentioned goes to the assignee, unless they wrote it.
  const askTarget =
    options.ask && mentionedIds.length === 0 && task?.assigneeId !== userId
      ? task?.assigneeId
      : null;
  for (const recipientId of task ? recipients : []) {
    await createNotification({
      userId: recipientId,
      type: "task_comment",
      eventData: {
        taskTitle: task?.title ?? null,
        commenterName: user?.name ?? null,
        commentPreview: commentPreview(labeledContent),
        projectId: task?.projectId ?? null,
        workspaceId: task?.workspaceId ?? null,
        ...actor,
        ...(needsYouIds.has(recipientId) ? { needsYou: true } : {}),
        ...(alerted.has(recipientId) ? {} : { following: true }),
        ...(recipientId === askTarget && options.ask
          ? { ask: options.ask }
          : {}),
      },
      resourceId: taskId,
      resourceType: "task",
    });
  }

  return activity;
}

export default createComment;
