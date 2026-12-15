import { eq } from "drizzle-orm";
import db from "../database";
import { projectTable, taskTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import { loadActor } from "./actor";
import createNotification from "./controllers/create-notification";
import { taskFollowerIds } from "./task-followers";

type ChangeEvent = { taskId: string; userId?: string | null; title: string };

// One unread row per person and task; repeated saves fold into it. Only the
// field name is stored, never the description text.
async function notifyTaskUpdated(data: ChangeEvent, field: string) {
  if (!data.userId) return;
  const [task] = await db
    .select({
      assigneeId: taskTable.userId,
      projectId: taskTable.projectId,
      workspaceId: projectTable.workspaceId,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(eq(taskTable.id, data.taskId))
    .limit(1);
  if (!task) return;
  const recipients = new Set(
    [task.assigneeId, ...(await taskFollowerIds(data.taskId))].filter(
      (id): id is string => !!id && id !== data.userId,
    ),
  );
  if (!recipients.size) return;
  const actor = await loadActor(data.userId);
  for (const userId of recipients)
    await createNotification({
      userId,
      type: "task_updated",
      eventData: {
        taskTitle: data.title,
        fields: [field],
        projectId: task.projectId,
        workspaceId: task.workspaceId,
        ...actor,
      },
      resourceId: data.taskId,
      resourceType: "task",
    });
}

for (const [event, field] of [
  ["task.priority_changed", "priority"],
  ["task.due_date_changed", "dueDate"],
  ["task.description_changed", "description"],
] as const)
  subscribeToEvent<ChangeEvent>(event, (data) =>
    notifyTaskUpdated(data, field),
  );
