import { withVerifiedStorageObject } from "../storage/cleanup-queue";
import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { requireEntitlement } from "../billing/require-entitlement-middleware";
import db from "../database";
import {
  assetTable,
  projectTable,
  taskTable,
  workspaceTable,
} from "../database/schema";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import {
  assertTaskImageKeyMatchesContext,
  createTaskImageUploadUrl,
  InvalidUploadedAssetError,
  isImageContentType,
  validateTaskAssetUploadInput,
  verifyTaskAssetUpload,
} from "../storage/s3";
import { normalizeApiServerUrl } from "../utils/openapi-spec";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import {
  validateAndParseDate,
  validateDateRange,
} from "../utils/validate-dates";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import bulkUpdateTasks from "./controllers/bulk-update-tasks";
import createTask from "./controllers/create-task";
import deleteTask from "./controllers/delete-task";
import duplicateTask from "./controllers/duplicate-task";
import exportTasks from "./controllers/export-tasks";
import getAssignedTasks from "./controllers/get-assigned-tasks";
import getDoneTasks from "./controllers/get-done-tasks";
import getTaskByTicketId from "./controllers/get-task-by-ticket-id";
import getTaskStatusSpans from "./controllers/get-task-status-spans";
import getTriageCounts from "./controllers/get-triage-counts";
import getTask from "./controllers/get-task";
import getTasks from "./controllers/get-tasks";
import importTasks from "./controllers/import-tasks";
import moveTask from "./controllers/move-task";
import reorderTasks from "./controllers/reorder-tasks";
import {
  stageTaskAssetUpload,
  finalizeStagedTaskAsset,
} from "./controllers/stage-task-asset";
import {
  requireBulkTaskEntitlement,
  requireBulkTaskPermission,
  requireTaskAssigneePermission,
  requireTaskRecurrencePermission,
} from "./controllers/require-task-permission";
import updateTask from "./controllers/update-task";
import updateTaskAssignee from "./controllers/update-task-assignee";
import updateTaskDescription from "./controllers/update-task-description";
import updateTaskDueDate from "./controllers/update-task-due-date";
import updateTaskEstimate from "./controllers/update-task-estimate";
import updateTaskPriority from "./controllers/update-task-priority";
import updateTaskRecurrence from "./controllers/update-task-recurrence";
import {
  getTaskAttachmentContentRoute,
  handleGetTaskAttachmentContent,
} from "./attachment-content-routes";
import {
  deleteTaskAttachment,
  listTaskAttachments,
} from "./controllers/task-attachments";
import { listArchivedTasks, unarchiveTask } from "./controllers/task-archive";
import attachmentUploadRoutes from "./attachment-upload-routes";
import updateTaskSnooze from "./controllers/update-task-snooze";
import { updateTaskCycleBody } from "../cycle/schema";
import updateTaskCycle from "./controllers/update-task-cycle";
import updateTaskWorkProject from "./controllers/update-task-work-project";
import { setSubscription } from "./controllers/task-subscribers";
import updateTaskStatus from "./controllers/update-task-status";
import updateTaskTitle from "./controllers/update-task-title";
import {
  getDeferredDescriptionMatches,
  getDescriptionPage,
} from "./description-pages";
import "./recurrence/subscribe";
import {
  archivedTasksSchema,
  assignedTasksSchema,
  boardSchema,
  bulkResultSchema,
  descriptionMatchesSchema,
  descriptionPageSchema,
  doneTasksSchema,
  finalizedAssetSchema,
  imageUploadSchema,
  moveTaskResultSchema,
  taskAttachmentsSchema,
  taskByTicketIdSchema,
  taskExportSchema,
  taskImportResultSchema,
  taskSchema,
  taskStatusSpansSchema,
  taskWithAssigneeSchema,
  triageCountsSchema,
} from "./response";
import {
  assignedTasksQuery,
  attachmentParam,
  bulkUpdateBody,
  createTaskBody,
  descriptionMatchesQuery,
  descriptionPageQuery,
  doneTasksQuery,
  duplicateTaskBody,
  finalizeImageUploadBody,
  imageUploadBody,
  stagedImageUploadBody,
  finalizeStagedImageUploadBody,
  importTasksBody,
  listTasksQuery,
  moveTaskBody,
  projectIdParam,
  reorderTasksBody,
  taskParam,
  ticketIdParam,
  ticketIdQuery,
  triageCountsQuery,
  updateAssigneeBody,
  updateDescriptionBody,
  updateDueDateBody,
  updateEstimateBody,
  updatePriorityBody,
  updateRecurrenceBody,
  updateSnoozeBody,
  updateWorkProjectBody,
  updateStatusBody,
  updateTaskBody,
  updateTitleBody,
} from "./schema";

const listAssignedTasksRoute = createRoute({
  method: "get",
  operationId: "listAssignedTasks",
  path: "/assigned",
  tags: ["Tasks"],
  summary: "List my tasks",
  description:
    "Get the open tasks of the caller (assigned to them by default; set tab=created or tab=subscribed for tasks they created or follow) across a workspace's active projects. Completed and archived tasks are excluded. Ordered by due date (undated last), then priority. At most 100 tasks are returned; total counts all of them. Set countOnly=true to return just that total without loading task rows or labels. Set projectId to limit the list and the total to one team; a team the caller cannot open gives an empty list. Each task carries assignedAt, when it was last assigned.",
  middleware: [
    workspaceAccess.fromQuery(),
    requireWorkspacePermission({ project: ["read"], task: ["read"] }),
  ] as const,
  request: { query: assignedTasksQuery },
  responses: {
    200: jsonResponse("Open tasks assigned to the caller", assignedTasksSchema),
    400: errorResponse("Invalid workspace ID or query parameters"),
    403: errorResponse("Missing project:read or task:read permission"),
    404: errorResponse("Workspace not found"),
  },
});

const listDoneTasksRoute = createRoute({
  method: "get",
  operationId: "listDoneTasks",
  path: "/done",
  tags: ["Tasks"],
  summary: "List tasks I completed",
  description:
    "Get the tasks the caller moved into a completed status at or after `since`, across the workspace projects they can open, newest first. A task counts for whoever completed it, not its assignee, and leaves the list when reopened. At most 50 tasks are returned.",
  middleware: [
    workspaceAccess.fromQuery(),
    requireWorkspacePermission({ project: ["read"], task: ["read"] }),
  ] as const,
  request: { query: doneTasksQuery },
  responses: {
    200: jsonResponse("Tasks the caller completed", doneTasksSchema),
    400: errorResponse("Invalid workspace ID or since timestamp"),
    403: errorResponse("Missing project:read or task:read permission"),
    404: errorResponse("Workspace not found"),
  },
});

const listTriageCountsRoute = createRoute({
  method: "get",
  operationId: "listTriageCounts",
  path: "/triage-counts",
  tags: ["Tasks"],
  summary: "Count tasks waiting in triage",
  description:
    "Get, for each team in the workspace the caller can open, how many tasks wait in its Triage column, not counting archived tasks or tasks snoozed until later. Teams with none, and teams the caller cannot open, are left out.",
  middleware: [
    workspaceAccess.fromQuery(),
    requireWorkspacePermission({ project: ["read"], task: ["read"] }),
  ] as const,
  request: { query: triageCountsQuery },
  responses: {
    200: jsonResponse("Triage counts per team", triageCountsSchema),
    400: errorResponse("Invalid workspace ID"),
    403: errorResponse("Missing project:read or task:read permission"),
    404: errorResponse("Workspace not found"),
  },
});

const listTasksRoute = createRoute({
  method: "get",
  operationId: "listTasks",
  path: "/tasks/{projectId}",
  tags: ["Tasks"],
  summary: "List tasks",
  description:
    "Get a project's board: its columns, each with the tasks in it, plus the archived and planned buckets. Responses always contain at most 100 tasks (50 by default). Continue through pagination.totalPages for the whole board, and for each task page follow relatedPage through pagination.relatedTotalPages for all labels, links and column metadata. Filters and sorting apply before pagination. Descriptions larger than 64 KiB are omitted with descriptionDeferred=true; read the task detail or description pages for full text.",
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ project: ["read"], task: ["read"] }),
  ] as const,
  request: { params: projectIdParam, query: listTasksQuery },
  responses: {
    200: jsonResponse("The project board", boardSchema),
    503: errorResponse("Task list request timed out"),
    403: errorResponse("No access to the project, or missing read permission"),
    404: errorResponse("Project not found"),
  },
});

const bulkUpdateTasksRoute = createRoute({
  method: "patch",
  operationId: "bulkUpdateTasks",
  path: "/bulk",
  tags: ["Tasks"],
  summary: "Bulk update tasks",
  description:
    "Apply one operation to many tasks at once. Every task must be in the same workspace.",
  middleware: [
    workspaceAccess.fromTasks(),
    requireBulkTaskPermission,
    requireBulkTaskEntitlement,
  ] as const,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: bulkUpdateBody } },
    },
  },
  responses: {
    200: jsonResponse("Bulk operation result", bulkResultSchema),
    400: errorResponse(
      "Invalid body, or the tasks span more than one workspace",
    ),
    403: errorResponse(
      "No access to the project, or missing the permission the operation needs",
    ),
    404: errorResponse("No tasks found"),
    409: errorResponse("Tasks changed projects; retry the operation"),
  },
});

const stagedUploadRoute = createRoute({
  method: "post",
  operationId: "stageTaskAssetUpload",
  path: "/draft-upload/{projectId}",
  tags: ["Tasks"],
  summary: "Stage a task attachment",
  description:
    "Upload an attachment before submitting a task. Staged assets are private to the uploader and expire after 24 hours.",
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ task: ["create"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: projectIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: stagedImageUploadBody } },
    },
  },
  responses: {
    200: jsonResponse("Presigned upload", imageUploadSchema),
    400: errorResponse("Invalid upload"),
    403: errorResponse("Missing task:create permission"),
    404: errorResponse("Project not found"),
    503: errorResponse("Storage unavailable"),
  },
});
const finalizeStagedUploadRoute = createRoute({
  method: "post",
  operationId: "finalizeStagedTaskAsset",
  path: "/draft-upload/{projectId}/finalize",
  tags: ["Tasks"],
  summary: "Finalize a staged task attachment",
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ task: ["create"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: projectIdParam,
    body: {
      required: true,
      content: {
        "application/json": { schema: finalizeStagedImageUploadBody },
      },
    },
  },
  responses: {
    200: jsonResponse("Staged attachment", finalizedAssetSchema),
    400: errorResponse("Invalid upload"),
    403: errorResponse("Missing task:create permission"),
    404: errorResponse("Project not found"),
    409: errorResponse("Upload already attached"),
    503: errorResponse("Storage unavailable"),
  },
});

const reorderTasksRoute = createRoute({
  method: "post",
  operationId: "reorderTasks",
  path: "/reorder",
  tags: ["Tasks"],
  summary: "Reorder or move cards",
  description:
    "Atomically update positions and optional column status for cards in one project. Other task fields are preserved.",
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ task: ["update"] }),
    requireEntitlement,
  ] as const,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: reorderTasksBody } },
    },
  },
  responses: {
    200: jsonResponse(
      "Updated card positions and statuses",
      z
        .object({ id: z.string(), position: z.number(), status: z.string() })
        .array(),
    ),
    400: errorResponse("Invalid positions or column"),
    403: errorResponse("Missing task:update permission"),
    404: errorResponse(
      "Project not found, or tasks do not belong to the project",
    ),
    409: errorResponse(
      "Board changed or task moved; refresh before reordering",
    ),
  },
});
const createTaskRoute = createRoute({
  method: "post",
  operationId: "createTask",
  path: "/{projectId}",
  tags: ["Tasks"],
  summary: "Create task",
  description:
    "Add a task to a project. It is placed in the column named by `status`.",
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ task: ["create"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: projectIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: createTaskBody } },
    },
  },
  responses: {
    200: jsonResponse("The created task", taskSchema),
    400: errorResponse(
      "Invalid body, a repeating task in a final column, or a source comment or message you cannot read",
    ),
    403: errorResponse(
      "No access to the project, or missing task:create permission",
    ),
    404: errorResponse(
      "Project not found, or a topic that does not exist or that you cannot open",
    ),
  },
});

const duplicateTaskRoute = createRoute({
  method: "post",
  path: "/duplicate/{id}",
  operationId: "duplicateTask",
  tags: ["Tasks"],
  summary: "Duplicate a task",
  description:
    "Copy a task into the same project and column, including custom fields, labels, description assets and same-workspace parent links. Copying parent links also requires task:update. Comments, time entries and child tasks are not copied.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["create"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: duplicateTaskBody } },
    },
  },
  responses: {
    200: jsonResponse("The duplicated task", taskSchema),
    400: errorResponse("Invalid task fields or request"),
    401: errorResponse("Unauthorized"),
    403: errorResponse(
      "No access to the project, missing task:create, or missing task:update when copying parent links",
    ),
    404: errorResponse("Task or project not found"),
    409: errorResponse("Task column has reached its capacity"),
    503: errorResponse("Unable to copy task attachments"),
  },
});

const getTaskRoute = createRoute({
  method: "get",
  operationId: "getTask",
  path: "/{id}",
  tags: ["Tasks"],
  summary: "Get task",
  description:
    "Get a single task by ID, with its assignee name. The board view omits descriptions above 64 KiB and includes task and same-project parent subtask progress.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["read"] }),
  ] as const,
  request: {
    params: taskParam,
    query: z.object({ view: z.enum(["detail", "board"]).optional() }),
  },
  responses: {
    200: jsonResponse("Task details", taskWithAssigneeSchema),
    403: errorResponse("No access to the project, or missing read permission"),
    404: errorResponse("Task not found"),
  },
});

const getTaskStatusSpansRoute = createRoute({
  method: "get",
  operationId: "getTaskStatusSpans",
  path: "/{id}/status-spans",
  tags: ["Tasks"],
  summary: "Get time in status",
  description:
    "Cumulative time the task has spent in each status, computed from its status-change activity, in order of first entry. The current status includes time up to now.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["read"] }),
  ] as const,
  request: { params: taskParam },
  responses: {
    200: jsonResponse("Time per status", taskStatusSpansSchema),
    403: errorResponse("No access to the project, or missing read permission"),
    404: errorResponse("Task not found"),
  },
});

const getTaskByTicketIdRoute = createRoute({
  method: "get",
  operationId: "getTaskByTicketId",
  path: "/by-ticket-id/{ticketId}",
  tags: ["Tasks"],
  summary: "Get task by ticket ID",
  description:
    "Get a single task by its project key and number, such as KAN-12. Only tasks with current task:read permission and API key scope are considered. A match in an active project takes precedence, then the most recently archived project. If the ticket ID still matches multiple accessible tasks, narrow the lookup to a workspace with workspaceId or workspaceSlug, or to a single project with projectId.",
  request: { params: ticketIdParam, query: ticketIdQuery },
  responses: {
    200: jsonResponse("Task details", taskByTicketIdSchema),
    400: errorResponse("Invalid ticket ID"),
    404: errorResponse("No accessible task has this ticket ID"),
    409: errorResponse("Ticket ID matches multiple accessible tasks"),
  },
});

const moveTaskRoute = createRoute({
  method: "put",
  operationId: "moveTask",
  path: "/move/{id}",
  tags: ["Tasks"],
  summary: "Move task",
  description:
    "Move a task to another project, optionally into a named column. Both projects must be in the same workspace.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["update"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: moveTaskBody } },
    },
  },
  responses: {
    200: jsonResponse(
      "The moved task, with both project ids",
      moveTaskResultSchema,
    ),
    400: errorResponse("Invalid body"),
    403: errorResponse(
      "No access to the project, or missing task:update permission",
    ),
    404: errorResponse(
      "Task or destination project not found, or a destination you cannot open",
    ),
    409: errorResponse("Task or project moved concurrently; retry the move"),
  },
});

const updateTaskRoute = createRoute({
  method: "put",
  operationId: "updateTask",
  path: "/{id}",
  tags: ["Tasks"],
  summary: "Update task",
  description:
    "Replace every field of a task. Use the single-field routes for narrower edits.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["update"] }),
    requireTaskAssigneePermission,
    requireEntitlement,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateTaskBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated task", taskSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse(
      "No access to the project, or missing task:update or task:assign permission",
    ),
    404: errorResponse("Task not found"),
  },
});

const exportTasksRoute = createRoute({
  method: "get",
  operationId: "exportTasks",
  path: "/export/{projectId}",
  tags: ["Tasks"],
  summary: "Export tasks",
  description:
    "Export a project's tasks, with their labels, as a JSON document.",
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ project: ["read"], task: ["read"] }),
  ] as const,
  request: { params: projectIdParam },
  responses: {
    200: jsonResponse("The exported project and tasks", taskExportSchema),
    403: errorResponse("No access to the project, or missing read permission"),
    404: errorResponse("Project not found"),
  },
});

const importTasksRoute = createRoute({
  method: "post",
  operationId: "importTasks",
  path: "/import/{projectId}",
  tags: ["Tasks"],
  summary: "Import tasks",
  description:
    "Import tasks into a project. Each task is reported individually, so a partial import still returns 200.",
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ task: ["create"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: projectIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: importTasksBody } },
    },
  },
  responses: {
    200: jsonResponse("Per-task import outcome", taskImportResultSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse(
      "No access to the project, or missing task:create permission",
    ),
    404: errorResponse("Project not found"),
  },
});

const deleteTaskRoute = createRoute({
  method: "delete",
  operationId: "deleteTask",
  path: "/{id}",
  tags: ["Tasks"],
  summary: "Delete task",
  description:
    "Permanently delete a task and its comments, labels, and time entries.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["delete"] }),
  ] as const,
  request: { params: taskParam },
  responses: {
    200: jsonResponse("The deleted task", taskSchema),
    409: errorResponse("Task changed projects; retry the operation"),
    403: errorResponse(
      "No access to the project, or missing task:delete permission",
    ),
    404: errorResponse("Task not found"),
  },
});

const updateTaskStatusRoute = createRoute({
  method: "put",
  operationId: "updateTaskStatus",
  path: "/status/{id}",
  tags: ["Tasks"],
  summary: "Update task status",
  description: "Move a task to another column in the same project.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["update"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateStatusBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated task", taskSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse(
      "No access to the project, or missing task:update permission",
    ),
    404: errorResponse("Task not found"),
  },
});

const updateTaskPriorityRoute = createRoute({
  method: "put",
  operationId: "updateTaskPriority",
  path: "/priority/{id}",
  tags: ["Tasks"],
  summary: "Update task priority",
  description: "Set a task's priority.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["update"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: updatePriorityBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated task", taskSchema),
    400: errorResponse("Invalid priority"),
    403: errorResponse(
      "No access to the project, or missing task:update permission",
    ),
    404: errorResponse("Task not found"),
  },
});

const updateTaskEstimateRoute = createRoute({
  method: "put",
  operationId: "updateTaskEstimate",
  path: "/estimate/{id}",
  tags: ["Tasks"],
  summary: "Update task estimate",
  description:
    "Set a task's estimate in points on its team's scale, or send null to clear it.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["update"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateEstimateBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated task", taskSchema),
    400: errorResponse("Estimate is not on the team's scale"),
    403: errorResponse(
      "No access to the project, or missing task:update permission",
    ),
    404: errorResponse("Task not found"),
  },
});

const updateTaskAssigneeRoute = createRoute({
  method: "put",
  operationId: "updateTaskAssignee",
  path: "/assignee/{id}",
  tags: ["Tasks"],
  summary: "Update task assignee",
  description:
    "Assign a task to a workspace member, or send null to unassign it.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["assign"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateAssigneeBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated task", taskSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse(
      "No access to the project, or missing task:assign permission",
    ),
    404: errorResponse(
      "Task not found, or assignee is not a member of the workspace",
    ),
    409: errorResponse("The task moved to another team while it was assigned"),
  },
});

const updateTaskSnoozeRoute = createRoute({
  method: "put",
  operationId: "updateTaskSnooze",
  path: "/snooze/{id}",
  tags: ["Tasks"],
  summary: "Snooze a task",
  description:
    "Set the time until which the task is snoozed in triage, or send null to clear the snooze.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["update"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateSnoozeBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated task", taskSchema),
    400: errorResponse("Invalid date"),
    403: errorResponse(
      "No access to the project, or missing task:update permission",
    ),
    404: errorResponse("Task not found"),
  },
});

const updateTaskCycleRoute = createRoute({
  method: "put",
  operationId: "updateTaskCycle",
  path: "/cycle/{id}",
  tags: ["Tasks"],
  summary: "Set a task's cycle",
  description:
    "Put the task in a cycle of its own team, or send null to remove it from its cycle.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["update"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateTaskCycleBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated task", taskSchema),
    403: errorResponse("Missing task:update permission"),
    404: errorResponse("Task or cycle not found"),
  },
});

const updateTaskWorkProjectRoute = createRoute({
  method: "put",
  operationId: "updateTaskWorkProject",
  path: "/work-project/{id}",
  tags: ["Tasks"],
  summary: "Set a task's project and milestone",
  description:
    "Put the task in a Linear-style project of its workspace, optionally in one of its milestones, or send null to remove it from its project.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["update"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateWorkProjectBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated task", taskSchema),
    400: errorResponse("A milestone was given without a project"),
    403: errorResponse(
      "No access to the project, or missing task:update permission",
    ),
    404: errorResponse("Task, project or milestone not found"),
  },
});

const subscriptionResponse = jsonResponse(
  "Subscription state",
  z.object({ isSubscribed: z.boolean() }),
);

const subscribeTaskRoute = createRoute({
  method: "post",
  operationId: "subscribeToTask",
  path: "/{id}/subscription",
  tags: ["Tasks"],
  summary: "Subscribe to a task",
  description:
    "Follow the task as the caller. Creators, assignees and commenters are subscribed automatically.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["read"] }),
  ] as const,
  request: { params: taskParam },
  responses: {
    200: subscriptionResponse,
    403: errorResponse("No access to the project, or missing read permission"),
    404: errorResponse("Task not found"),
  },
});

const unsubscribeTaskRoute = createRoute({
  method: "delete",
  operationId: "unsubscribeFromTask",
  path: "/{id}/subscription",
  tags: ["Tasks"],
  summary: "Unsubscribe from a task",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["read"] }),
  ] as const,
  request: { params: taskParam },
  responses: {
    200: subscriptionResponse,
    403: errorResponse("No access to the project, or missing read permission"),
    404: errorResponse("Task not found"),
  },
});

const updateTaskDueDateRoute = createRoute({
  method: "put",
  operationId: "updateTaskDueDate",
  path: "/due-date/{id}",
  tags: ["Tasks"],
  summary: "Update task due date",
  description: "Set or clear a task's due date.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["update"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateDueDateBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated task", taskSchema),
    400: errorResponse("Invalid date"),
    403: errorResponse(
      "No access to the project, or missing task:update permission",
    ),
    404: errorResponse("Task not found"),
  },
});

const updateTaskRecurrenceRoute = createRoute({
  method: "put",
  operationId: "updateTaskRecurrence",
  path: "/recurrence/{id}",
  tags: ["Tasks"],
  summary: "Update task recurrence",
  description:
    "Make a task repeat, or stop it repeating. Setting a rule requires task:update and task:create; clearing it requires task:update. When a repeating task moves into a final column, the next task is created in the project's first open column with its dates moved forward one interval from the completed task's due date, and the rule moves to that new task. A completed task cannot start repeating: reopen it, or set the rule on its next task.",
  middleware: [
    workspaceAccess.fromTask(),
    requireTaskRecurrencePermission,
    requireEntitlement,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateRecurrenceBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated task", taskSchema),
    400: errorResponse("Invalid recurrence rule"),
    403: errorResponse(
      "No access to the project, missing task:update, or missing task:create when setting a rule",
    ),
    404: errorResponse("Task not found"),
    409: errorResponse(
      "The task is completed and no longer holds a rule; reopen it first",
    ),
  },
});

const updateTaskTitleRoute = createRoute({
  method: "put",
  operationId: "updateTaskTitle",
  path: "/title/{id}",
  tags: ["Tasks"],
  summary: "Update task title",
  description: "Rename a task.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["update"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateTitleBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated task", taskSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse(
      "No access to the project, or missing task:update permission",
    ),
    404: errorResponse("Task not found"),
  },
});

const createTaskImageUploadRoute = createRoute({
  method: "put",
  operationId: "createTaskImageUpload",
  path: "/image-upload/{id}",
  tags: ["Tasks"],
  summary: "Create image upload URL",
  description:
    "Get a presigned URL for uploading an image used in a task description or comment. PUT the bytes to it, then call the finalize route.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["update"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: imageUploadBody } },
    },
  },
  responses: {
    200: jsonResponse("The presigned upload", imageUploadSchema),
    400: errorResponse("Unsupported content type, or the file is too large"),
    403: errorResponse(
      "No access to the project, or missing task:update permission",
    ),
    404: errorResponse("Task not found"),
    503: errorResponse("Image uploads are not configured on this instance"),
  },
});

const finalizeTaskImageUploadRoute = createRoute({
  method: "post",
  operationId: "finalizeTaskImageUpload",
  path: "/image-upload/{id}/finalize",
  tags: ["Tasks"],
  summary: "Finalize image upload",
  description:
    "Record an uploaded image as a private asset and return the URL to reference it by.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["update"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: finalizeImageUploadBody } },
    },
  },
  responses: {
    200: jsonResponse("The stored asset", finalizedAssetSchema),
    400: errorResponse(
      "Invalid upload, or the key does not belong to this task",
    ),
    403: errorResponse(
      "No access to the project, or missing task:update permission",
    ),
    404: errorResponse("Task not found"),
  },
});

const listTaskAttachmentsRoute = createRoute({
  method: "get",
  operationId: "listTaskAttachments",
  path: "/attachments/{id}",
  tags: ["Tasks"],
  summary: "List task attachments",
  description:
    "List the files attached to a task: non-image files from the description or comments, and anything uploaded straight to the attachments area.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["read"] }),
  ] as const,
  request: { params: taskParam },
  responses: {
    200: jsonResponse("The task's attachments", taskAttachmentsSchema),
    403: errorResponse("No access to the project, or missing read permission"),
    404: errorResponse("Task not found"),
  },
});

const deleteTaskAttachmentRoute = createRoute({
  method: "delete",
  operationId: "deleteTaskAttachment",
  path: "/attachments/{id}/{assetId}",
  tags: ["Tasks"],
  summary: "Delete task attachment",
  description:
    "Delete an attached file and queue its stored object for removal.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["update"] }),
    requireEntitlement,
  ] as const,
  request: { params: attachmentParam },
  responses: {
    200: jsonResponse("The deleted attachment", z.object({ id: z.string() })),
    403: errorResponse(
      "No access to the project, or missing task:update permission",
    ),
    404: errorResponse("Attachment not found"),
  },
});

const listArchivedTasksRoute = createRoute({
  method: "get",
  operationId: "listArchivedTasks",
  path: "/archived/{projectId}",
  tags: ["Tasks"],
  summary: "List archived tasks",
  description:
    "A project's archived tasks (up to 500, newest archive first). Archived tasks are hidden from every other list and keep their real status.",
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ task: ["read"] }),
  ] as const,
  request: { params: projectIdParam },
  responses: {
    200: jsonResponse("The archived tasks", archivedTasksSchema),
    403: errorResponse("No access to the project, or missing read permission"),
  },
});

const unarchiveTaskRoute = createRoute({
  method: "put",
  operationId: "unarchiveTask",
  path: "/unarchive/{id}",
  tags: ["Tasks"],
  summary: "Restore an archived task",
  description: "Clear the archive flag so the task shows in lists again.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["update"] }),
    requireEntitlement,
  ] as const,
  request: { params: taskParam },
  responses: {
    200: jsonResponse("The restored task", z.object({ id: z.string() })),
    403: errorResponse(
      "No access to the project, or missing task:update permission",
    ),
    404: errorResponse("Archived task not found"),
  },
});

const updateTaskDescriptionRoute = createRoute({
  method: "put",
  operationId: "updateTaskDescription",
  path: "/description/{id}",
  tags: ["Tasks"],
  summary: "Update task description",
  description: "Replace a task's description.",
  middleware: [
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["update"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateDescriptionBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated task", taskSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse(
      "No access to the project, or missing task:update permission",
    ),
    404: errorResponse("Task not found"),
  },
});

const descriptionPageRoute = createRoute({
  method: "get",
  operationId: "getTaskDescriptionPage",
  path: "/{id}/description",
  tags: ["Tasks"],
  summary: "Read a description page",
  middleware: [
    workspaceAccess.fromTaskId("id"),
    requireWorkspacePermission({ task: ["read"] }),
  ] as const,
  request: { params: taskParam, query: descriptionPageQuery },
  responses: {
    200: jsonResponse("Description page", descriptionPageSchema),
    400: errorResponse("Invalid offset or version"),
    403: errorResponse("No access to the project, or missing read permission"),
    404: errorResponse("Task not found"),
    409: errorResponse("Description changed; reload from offset zero"),
    503: errorResponse("Description request timed out"),
  },
});
const descriptionMatchesRoute = createRoute({
  method: "get",
  operationId: "findDeferredTaskDescriptions",
  path: "/description-matches/{projectId}",
  tags: ["Tasks"],
  summary: "Search descriptions omitted from task lists",
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ task: ["read"] }),
  ] as const,
  request: { params: projectIdParam, query: descriptionMatchesQuery },
  responses: {
    200: jsonResponse("Matching task IDs", descriptionMatchesSchema),
    400: errorResponse("Invalid search query or cursor"),
    403: errorResponse("No access to the project, or missing read permission"),
    503: errorResponse("Description search timed out"),
    404: errorResponse("Project not found"),
  },
});

const task = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(descriptionPageRoute, async (c) =>
    c.json(
      await getDescriptionPage(c.req.valid("param").id, c.req.valid("query")),
      200,
    ),
  )
  .openapi(descriptionMatchesRoute, async (c) => {
    const { query, after } = c.req.valid("query");
    return c.json(
      await getDeferredDescriptionMatches(
        c.req.valid("param").projectId,
        query,
        after,
      ),
      200,
    );
  })
  // Registered ahead of the `/{id}` routes, which would otherwise claim it.
  .openapi(listAssignedTasksRoute, async (c) => {
    const { workspaceId, countOnly, tab, projectId } = c.req.valid("query");
    return c.json(
      await getAssignedTasks(
        workspaceId,
        c.get("userId"),
        countOnly === "true",
        tab,
        projectId,
      ),
      200,
    );
  })
  .openapi(listDoneTasksRoute, async (c) => {
    const { workspaceId, since } = c.req.valid("query");
    return c.json(
      await getDoneTasks(workspaceId, c.get("userId"), new Date(since)),
      200,
    );
  })
  .openapi(listTriageCountsRoute, async (c) => {
    const { workspaceId } = c.req.valid("query");
    return c.json(await getTriageCounts(workspaceId, c.get("userId")), 200);
  })
  .openapi(listTasksRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    const filters = c.req.valid("query") || {};

    const tasks = await getTasks(projectId, filters, c.get("userId"));

    return c.json(tasks, 200);
  })
  .openapi(bulkUpdateTasksRoute, async (c) => {
    const { taskIds, operation, value } = c.req.valid("json");
    const userId = c.get("userId");

    if (!userId) {
      throw new HTTPException(401, { message: "Unauthorized" });
    }

    if (
      operation !== "delete" &&
      operation !== "updateDueDate" &&
      value === undefined
    ) {
      throw new HTTPException(400, {
        message: "Value is required for this operation",
      });
    }

    const result = await bulkUpdateTasks({
      taskIds,
      operation,
      value,
      userId,
    });

    return c.json(result, 200);
  })
  .openapi(stagedUploadRoute, async (c) =>
    c.json(
      await stageTaskAssetUpload(
        c.req.valid("param").projectId,
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(finalizeStagedUploadRoute, async (c) => {
    const asset = await finalizeStagedTaskAsset(
      c.req.valid("param").projectId,
      c.get("userId"),
      c.req.valid("json"),
    );
    const base = normalizeApiServerUrl(
      process.env.KANEO_API_URL || new URL(c.req.url).origin,
    );
    return c.json({ id: asset.id, url: `${base}/asset/${asset.id}` }, 200);
  })
  .openapi(reorderTasksRoute, async (c) => {
    const { projectId, tasks, expectedTasks } = c.req.valid("json");
    return c.json(
      await reorderTasks(projectId, tasks, c.get("userId"), expectedTasks),
      200,
    );
  })
  .openapi(createTaskRoute, async (c) => {
    const { projectId } = c.req.param();
    const {
      title,
      description,
      startDate,
      dueDate,
      priority,
      status,
      userId,
      recurrence,
      customFields,
      draftAssetIds,
    } = c.req.valid("json");

    const parsedStartDate =
      startDate !== undefined
        ? validateAndParseDate(startDate, "startDate")
        : undefined;
    const parsedDueDate =
      dueDate !== undefined
        ? validateAndParseDate(dueDate, "dueDate")
        : undefined;

    validateDateRange(parsedStartDate, parsedDueDate);

    const task = await createTask({
      projectId,
      currentUserId: c.get("userId"),
      userId: userId,
      title,
      description,
      startDate: parsedStartDate,
      dueDate: parsedDueDate,
      priority,
      status,
      recurrence,
      customFields,
      draftAssetIds,
      workProjectId: c.req.valid("json").workProjectId,
      workProjectMilestoneId: c.req.valid("json").workProjectMilestoneId,
      cycleId: c.req.valid("json").cycleId,
      sourceCommentId: c.req.valid("json").sourceCommentId,
      sourceMessage: c.req.valid("json").sourceMessage,
      topicId: c.req.valid("json").topicId,
      ask: c.req.valid("json").ask,
    });

    return c.json(task, 200);
  })
  .openapi(duplicateTaskRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { title } = c.req.valid("json");
    return c.json(
      await duplicateTask({
        taskId: id,
        title,
        currentUserId: c.get("userId"),
        canUpdateTasks: await hasWorkspacePermission(c, { task: ["update"] }),
      }),
      200,
    );
  })
  .openapi(getTaskByTicketIdRoute, async (c) => {
    const { ticketId } = c.req.valid("param");
    return c.json(
      await getTaskByTicketId(
        ticketId,
        c.get("userId"),
        c.req.valid("query"),
        c.get("apiKey")?.permissions,
      ),
      200,
    );
  })
  .openapi(getTaskRoute, async (c) => {
    const { id } = c.req.valid("param");

    const task = await getTask(
      id,
      c.req.valid("query").view === "board",
      c.get("userId"),
    );

    return c.json(task, 200);
  })
  .openapi(getTaskStatusSpansRoute, async (c) => {
    const { id } = c.req.valid("param");
    return c.json(await getTaskStatusSpans(id), 200);
  })
  .openapi(moveTaskRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { destinationProjectId, destinationStatus } = c.req.valid("json");
    const currentUserId = c.get("userId");

    const result = await moveTask({
      taskId: id,
      destinationProjectId,
      destinationStatus,
      currentUserId,
    });

    return c.json(result, 200);
  })
  .openapi(updateTaskRoute, async (c) => {
    const { id } = c.req.valid("param");
    const {
      title,
      description,
      startDate,
      dueDate,
      priority,
      status,
      projectId,
      position,
      userId,
      ask,
    } = c.req.valid("json");

    const currentUserId = c.get("userId");

    const parsedStartDate =
      startDate !== undefined
        ? validateAndParseDate(startDate, "startDate")
        : undefined;
    const parsedDueDate =
      dueDate !== undefined
        ? validateAndParseDate(dueDate, "dueDate")
        : undefined;

    validateDateRange(parsedStartDate, parsedDueDate);

    const task = await updateTask(
      id,
      title,
      status,
      parsedStartDate,
      parsedDueDate,
      projectId,
      description,
      priority,
      position,
      userId,
      currentUserId,
      ask,
    );

    return c.json(task, 200);
  })
  .openapi(exportTasksRoute, async (c) => {
    const { projectId } = c.req.valid("param");

    const exportData = await exportTasks(projectId);

    return c.json(exportData, 200);
  })
  .openapi(importTasksRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    const { tasks } = c.req.valid("json");
    const currentUserId = c.get("userId");

    const result = await importTasks(projectId, tasks, currentUserId);

    return c.json(result, 200);
  })
  .openapi(deleteTaskRoute, async (c) => {
    const { id } = c.req.valid("param");

    const currentUserId = c.get("userId");
    const task = await deleteTask(id, currentUserId);

    return c.json(task, 200);
  })
  .openapi(updateTaskStatusRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { status } = c.req.valid("json");
    const currentUserId = c.get("userId");

    const task = await updateTaskStatus({ id, status, currentUserId });

    return c.json(task, 200);
  })
  .openapi(updateTaskPriorityRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { priority } = c.req.valid("json");
    const currentUserId = c.get("userId");

    const task = await updateTaskPriority({ id, priority, currentUserId });

    return c.json(task, 200);
  })
  .openapi(updateTaskEstimateRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { estimate } = c.req.valid("json");

    const task = await updateTaskEstimate({ id, estimate });

    return c.json(task, 200);
  })
  .openapi(updateTaskAssigneeRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { userId, ask } = c.req.valid("json");
    const currentUserId = c.get("userId");

    const task = await updateTaskAssignee({ id, userId, currentUserId, ask });

    return c.json(task, 200);
  })
  .openapi(updateTaskSnoozeRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { snoozedUntil } = c.req.valid("json");
    const task = await updateTaskSnooze({
      id,
      snoozedUntil: snoozedUntil
        ? validateAndParseDate(snoozedUntil, "snoozedUntil")
        : null,
    });
    return c.json(task, 200);
  })
  .openapi(updateTaskCycleRoute, async (c) =>
    c.json(
      await updateTaskCycle({
        id: c.req.valid("param").id,
        cycleId: c.req.valid("json").cycleId,
        currentUserId: c.get("userId"),
      }),
      200,
    ),
  )
  .openapi(updateTaskWorkProjectRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { workProjectId, workProjectMilestoneId } = c.req.valid("json");
    return c.json(
      await updateTaskWorkProject({
        id,
        workProjectId,
        workProjectMilestoneId: workProjectMilestoneId ?? null,
        currentUserId: c.get("userId"),
      }),
      200,
    );
  })
  .openapi(subscribeTaskRoute, async (c) => {
    await setSubscription(c.req.valid("param").id, c.get("userId"), true);
    return c.json({ isSubscribed: true }, 200);
  })
  .openapi(unsubscribeTaskRoute, async (c) => {
    await setSubscription(c.req.valid("param").id, c.get("userId"), false);
    return c.json({ isSubscribed: false }, 200);
  })
  .openapi(updateTaskDueDateRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { dueDate = null } = c.req.valid("json");
    const currentUserId = c.get("userId");

    const task = await updateTaskDueDate({
      id,
      dueDate: dueDate ? validateAndParseDate(dueDate, "dueDate") : null,
      currentUserId,
    });

    return c.json(task, 200);
  })
  .openapi(updateTaskRecurrenceRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { recurrence } = c.req.valid("json");
    const currentUserId = c.get("userId");

    const task = await updateTaskRecurrence({ id, recurrence, currentUserId });

    return c.json(task, 200);
  })
  .openapi(updateTaskTitleRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { title } = c.req.valid("json");
    const currentUserId = c.get("userId");

    const task = await updateTaskTitle({ id, title, currentUserId });

    return c.json(task, 200);
  })
  .openapi(createTaskImageUploadRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { filename, contentType, size, surface } = c.req.valid("json");

    try {
      validateTaskAssetUploadInput(contentType, size);
    } catch (error) {
      throw new HTTPException(400, {
        message:
          error instanceof Error
            ? error.message
            : "Invalid image upload request",
      });
    }

    const [taskContext] = await db
      .select({
        taskId: taskTable.id,
        projectId: taskTable.projectId,
        workspaceId: workspaceTable.id,
      })
      .from(taskTable)
      .innerJoin(projectTable, eq(taskTable.projectId, projectTable.id))
      .innerJoin(
        workspaceTable,
        eq(projectTable.workspaceId, workspaceTable.id),
      )
      .where(eq(taskTable.id, id))
      .limit(1);

    if (!taskContext) {
      throw new HTTPException(404, { message: "Task not found" });
    }

    try {
      const upload = await createTaskImageUploadUrl({
        workspaceId: taskContext.workspaceId,
        projectId: taskContext.projectId,
        taskId: taskContext.taskId,
        surface,
        filename,
        contentType,
        size,
      });

      return c.json(upload, 200);
    } catch (error) {
      throw new HTTPException(503, {
        message:
          error instanceof Error
            ? error.message
            : "Image uploads are not configured",
      });
    }
  })
  .openapi(finalizeTaskImageUploadRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { key, filename, contentType, size, surface } = c.req.valid("json");
    const userId = c.get("userId");

    try {
      validateTaskAssetUploadInput(contentType, size);
    } catch (error) {
      throw new HTTPException(400, {
        message:
          error instanceof Error
            ? error.message
            : "Invalid image upload request",
      });
    }

    const [taskContext] = await db
      .select({
        taskId: taskTable.id,
        projectId: taskTable.projectId,
        workspaceId: workspaceTable.id,
      })
      .from(taskTable)
      .innerJoin(projectTable, eq(taskTable.projectId, projectTable.id))
      .innerJoin(
        workspaceTable,
        eq(projectTable.workspaceId, workspaceTable.id),
      )
      .where(eq(taskTable.id, id))
      .limit(1);

    if (!taskContext) {
      throw new HTTPException(404, { message: "Task not found" });
    }

    const normalizedKey = key.trim();
    if (
      !assertTaskImageKeyMatchesContext(normalizedKey, {
        workspaceId: taskContext.workspaceId,
        projectId: taskContext.projectId,
        taskId: taskContext.taskId,
        surface,
      })
    ) {
      throw new HTTPException(400, {
        message: "Image upload key does not match the task context.",
      });
    }

    const asset = await withVerifiedStorageObject(
      normalizedKey,
      async () => {
        try {
          return await verifyTaskAssetUpload(normalizedKey, {
            size,
            contentType,
          });
        } catch (error) {
          throw new HTTPException(
            error instanceof InvalidUploadedAssetError ? 400 : 503,
            {
              message:
                error instanceof InvalidUploadedAssetError
                  ? error.message
                  : "Unable to verify uploaded object.",
            },
          );
        }
      },
      async (db, uploaded) => {
        const [existingAsset] = await db
          .select({ id: assetTable.id })
          .from(assetTable)
          .where(eq(assetTable.objectKey, normalizedKey))
          .limit(1);

        const [saved] = existingAsset
          ? await db
              .update(assetTable)
              .set({
                workspaceId: taskContext.workspaceId,
                projectId: taskContext.projectId,
                taskId: taskContext.taskId,
                filename,
                mimeType: uploaded.contentType,
                size: uploaded.size,
                kind: isImageContentType(uploaded.contentType)
                  ? "image"
                  : "attachment",
                surface,
                createdBy: userId || null,
              })
              .where(eq(assetTable.id, existingAsset.id))
              .returning({
                id: assetTable.id,
              })
          : await db
              .insert(assetTable)
              .values({
                workspaceId: taskContext.workspaceId,
                projectId: taskContext.projectId,
                taskId: taskContext.taskId,
                objectKey: normalizedKey,
                filename,
                mimeType: uploaded.contentType,
                size: uploaded.size,
                kind: isImageContentType(uploaded.contentType)
                  ? "image"
                  : "attachment",
                surface,
                createdBy: userId || null,
              })
              .returning({
                id: assetTable.id,
              });

        return saved;
      },
    );

    if (!asset) {
      throw new HTTPException(500, {
        message: "Failed to save asset",
      });
    }

    const apiBaseUrl = normalizeApiServerUrl(
      process.env.KANEO_API_URL || new URL(c.req.url).origin,
    );
    return c.json(
      {
        id: asset.id,
        url: `${apiBaseUrl}/asset/${asset.id}`,
      },
      200,
    );
  })
  .openapi(listTaskAttachmentsRoute, async (c) => {
    const { id } = c.req.valid("param");
    const apiBaseUrl = normalizeApiServerUrl(
      process.env.KANEO_API_URL || new URL(c.req.url).origin,
    );
    const rows = await listTaskAttachments(id);
    return c.json(
      rows.map((row) => ({ ...row, url: `${apiBaseUrl}/asset/${row.id}` })),
      200,
    );
  })
  .openapi(deleteTaskAttachmentRoute, async (c) => {
    const { id, assetId } = c.req.valid("param");
    return c.json(await deleteTaskAttachment(id, assetId), 200);
  })
  .openapi(listArchivedTasksRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    return c.json(await listArchivedTasks(projectId), 200);
  })
  .openapi(unarchiveTaskRoute, async (c) => {
    const { id } = c.req.valid("param");
    return c.json(await unarchiveTask(id), 200);
  })
  .openapi(updateTaskDescriptionRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { description } = c.req.valid("json");
    const currentUserId = c.get("userId");

    const task = await updateTaskDescription({
      id,
      description,
      currentUserId,
    });

    return c.json(task, 200);
  })
  .route("/", attachmentUploadRoutes);

task.openapi(getTaskAttachmentContentRoute, handleGetTaskAttachmentContent);

export default task;
