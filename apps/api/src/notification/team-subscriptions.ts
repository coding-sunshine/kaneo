import { and, eq, or } from "drizzle-orm";
import db from "../database";
import {
  columnTable,
  projectMemberPreferenceTable,
  projectTable,
  taskTable,
} from "../database/schema";
import { subscribeToEvent } from "../events";
import createNotification from "./controllers/create-notification";

export type TeamEvent = "issue_added" | "issue_closed" | "issue_triage";

const FLAG = {
  issue_added: projectMemberPreferenceTable.notifyIssueAdded,
  issue_closed: projectMemberPreferenceTable.notifyIssueClosed,
  issue_triage: projectMemberPreferenceTable.notifyIssueTriage,
} as const;

/** Who subscribed to which of these events on a team, skipping `skipUserIds`. */
export async function teamAlertRecipients(
  projectId: string,
  events: TeamEvent[],
  skipUserIds: Array<string | null | undefined>,
) {
  if (events.length === 0) return [];
  const rows = await db
    .select({
      userId: projectMemberPreferenceTable.userId,
      issueAdded: projectMemberPreferenceTable.notifyIssueAdded,
      issueClosed: projectMemberPreferenceTable.notifyIssueClosed,
      issueTriage: projectMemberPreferenceTable.notifyIssueTriage,
      teamName: projectTable.name,
      workspaceId: projectTable.workspaceId,
    })
    .from(projectMemberPreferenceTable)
    .innerJoin(
      projectTable,
      eq(projectTable.id, projectMemberPreferenceTable.projectId),
    )
    .where(
      and(
        eq(projectMemberPreferenceTable.projectId, projectId),
        or(...events.map((event) => eq(FLAG[event], true))),
      ),
    );
  const skip = new Set(skipUserIds.filter(Boolean));
  const recipients: Array<{
    userId: string;
    teamName: string;
    workspaceId: string;
    event: TeamEvent;
  }> = [];
  for (const row of rows) {
    if (skip.has(row.userId)) continue;
    const subscribed = {
      issue_added: row.issueAdded,
      issue_closed: row.issueClosed,
      issue_triage: row.issueTriage,
    };
    // The most specific event wins: an issue created in triage is a triage row.
    const event = [...events]
      .reverse()
      .find((candidate) => subscribed[candidate]);
    if (event) recipients.push({ ...row, event });
  }
  return recipients;
}

/**
 * Linear's team "Subscribe" menu: one inbox row per subscriber and event.
 * People the event already notifies (the actor, the assignee) are skipped so
 * nobody gets the same change twice; project access is enforced on insert.
 */
export async function notifyTeamSubscribers(input: {
  projectId: string;
  taskId: string;
  title: string;
  events: TeamEvent[];
  skipUserIds: Array<string | null | undefined>;
  newStatus?: string;
}) {
  for (const row of await teamAlertRecipients(
    input.projectId,
    input.events,
    input.skipUserIds,
  ))
    await createNotification({
      userId: row.userId,
      type: `team_${row.event}`,
      eventData: {
        taskTitle: input.title,
        teamName: row.teamName,
        projectId: input.projectId,
        workspaceId: row.workspaceId,
        ...(input.newStatus ? { newStatus: input.newStatus } : {}),
      },
      resourceId: input.taskId,
      resourceType: "task",
    });
}

const CANCELED = ["canceled", "cancelled"];

async function isClosedStatus(projectId: string, status: string) {
  if (CANCELED.includes(status)) return true;
  const [column] = await db
    .select({ isFinal: columnTable.isFinal })
    .from(columnTable)
    .where(
      and(eq(columnTable.projectId, projectId), eq(columnTable.slug, status)),
    )
    .limit(1);
  return column?.isFinal ?? false;
}

subscribeToEvent<{
  taskId: string;
  projectId: string;
  title: string;
  status?: string;
  userId?: string;
  currentUserId?: string;
  source?: string;
}>("task.created", async (data) => {
  // Bulk imports publish per task; subscribers aren't told about each one.
  if (data.source || !data.projectId) return;
  await notifyTeamSubscribers({
    projectId: data.projectId,
    taskId: data.taskId,
    title: data.title,
    events:
      data.status === "triage"
        ? ["issue_added", "issue_triage"]
        : ["issue_added"],
    skipUserIds: [data.currentUserId, data.userId],
  });
});

/** The team events a move from one status to another raises. */
export async function teamStatusEvents(
  projectId: string,
  oldStatus: string,
  newStatus: string,
) {
  const events: TeamEvent[] = [];
  if (newStatus === "triage" && oldStatus !== "triage")
    events.push("issue_triage");
  else if (
    (await isClosedStatus(projectId, newStatus)) &&
    !(await isClosedStatus(projectId, oldStatus))
  )
    events.push("issue_closed");
  return events;
}

subscribeToEvent<{
  taskId: string;
  projectId?: string;
  title: string;
  oldStatus: string;
  newStatus: string;
  userId?: string | null;
  assigneeId?: string | null;
}>("task.status_changed", async (data) => {
  if (!data.projectId) return;
  await notifyTeamSubscribers({
    projectId: data.projectId,
    taskId: data.taskId,
    title: data.title,
    events: await teamStatusEvents(
      data.projectId,
      data.oldStatus,
      data.newStatus,
    ),
    skipUserIds: [data.userId, data.assigneeId],
    newStatus: data.newStatus,
  });
});

subscribeToEvent<{
  taskId: string;
  userId?: string;
  fromProjectId: string;
  toProjectId: string;
  newStatus: string;
}>("task.moved", async (data) => {
  // Moving an issue into a team adds it to that team.
  if (data.fromProjectId === data.toProjectId) return;
  const [task] = await db
    .select({ title: taskTable.title, assigneeId: taskTable.userId })
    .from(taskTable)
    .where(eq(taskTable.id, data.taskId))
    .limit(1);
  if (!task) return;
  await notifyTeamSubscribers({
    projectId: data.toProjectId,
    taskId: data.taskId,
    title: task.title,
    events:
      data.newStatus === "triage"
        ? ["issue_added", "issue_triage"]
        : ["issue_added"],
    skipUserIds: [data.userId, task.assigneeId],
  });
});
