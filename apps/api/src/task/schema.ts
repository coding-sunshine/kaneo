import { askSchema } from "../notification/needs-you";
import { pagingNumber, z } from "../openapi";
import { MAX_TASK_POSITION } from "./controllers/next-task-position";
import { taskRecurrenceSchema } from "./recurrence/schema";
import { TICKET_ID_PATTERN } from "./ticket-id";
import { VALID_PRIORITIES } from "./validate-task-fields";

export const taskParam = z.object({ id: z.string() });

export const attachmentParam = z.object({
  id: z.string(),
  assetId: z.string(),
});

export const ticketIdParam = z.object({
  ticketId: z
    .string()
    .max(128)
    .refine((value) => TICKET_ID_PATTERN.test(value), "Invalid task ticket ID")
    .openapi({
      description: "Project key and task number, e.g. KAN-12.",
    }),
});

export const ticketIdQuery = z.object({
  workspaceId: z.string().min(1).optional().openapi({
    description: "Select a workspace if the ticket ID exists in more than one.",
  }),
  workspaceSlug: z.string().min(1).max(128).optional().openapi({
    description: "Select a workspace by its slug instead of its ID.",
  }),
  projectId: z.string().min(1).optional().openapi({
    description: "Select a project if the ticket ID exists more than once.",
  }),
});

export const projectIdParam = z.object({ projectId: z.string() });

export const assignedTasksQuery = z.object({
  workspaceId: z.string().min(1),
  tab: z
    .enum(["assigned", "created", "subscribed", "activity", "review"])
    .optional()
    .openapi({
      description:
        "Which of the caller's tasks to list: assigned to them (default), created by them, or followed by them, ones they recently acted on (activity, includes completed), or ones waiting on their design review (review, oldest request first).",
    }),
  countOnly: z.enum(["true", "false"]).optional().openapi({
    description:
      "Return only the total, with an empty tasks array, without loading task rows or labels.",
  }),
  projectId: z.string().min(1).optional().openapi({
    description:
      "Only tasks of this team (project). A team the caller cannot open, or one in another workspace, gives an empty list with total 0.",
  }),
});

export const triageCountsQuery = z.object({
  workspaceId: z.string().min(1),
});

export const doneTasksQuery = z.object({
  workspaceId: z.string().min(1),
  since: z.iso.datetime({ offset: true }).openapi({
    description:
      "Start of the caller's week as an ISO 8601 timestamp; tasks completed at or after it are listed.",
  }),
});

const priority = z.enum(VALID_PRIORITIES);

// Required object of optional filters: a RouteParameter cannot itself be optional.
export const listTasksQuery = z.object({
  status: z.string().optional(),
  priority: z.string().optional(),
  assigneeId: z.string().optional(),
  // Number("abc") is NaN, which used to reach the limit/offset clause unchecked.
  page: pagingNumber(1, 1_000_000).optional(),
  relatedPage: pagingNumber(1, 1_000_000).optional(),
  limit: pagingNumber(1, 100).optional(),
  sortBy: z
    .enum(["createdAt", "priority", "dueDate", "position", "title", "number"])
    .optional(),
  sortOrder: z.enum(["asc", "desc"]).optional(),
  dueBefore: z.string().optional(),
  dueAfter: z.string().optional(),
});

export const bulkUpdateBody = z.object({
  taskIds: z.array(z.string()).min(1),
  operation: z.enum([
    "updateStatus",
    "updatePriority",
    "updateAssignee",
    "delete",
    "addLabel",
    "removeLabel",
    "updateDueDate",
  ]),
  value: z.string().nullable().optional().openapi({
    description:
      "The new value for the chosen operation. Unused by `delete`; null clears an assignee or due date.",
  }),
});

export const createTaskBody = z.object({
  title: z.string(),
  description: z.string(),
  startDate: z.string().optional(),
  dueDate: z.string().optional(),
  priority,
  status: z.string().openapi({ description: "The target column's slug." }),
  userId: z.string().optional().openapi({ description: "Assignee, if any." }),
  ask: askSchema.optional().openapi({
    description:
      "What you want from the assignee, shown in their alert when the assignee changes.",
  }),
  recurrence: taskRecurrenceSchema
    .optional()
    .openapi({ description: "Omit to create a task that does not repeat." }),
  draftAssetIds: z.array(z.string()).max(100).optional(),
  workProjectId: z.string().nullable().optional().openapi({
    description: "Linear-style project the task belongs to.",
  }),
  workProjectMilestoneId: z.string().nullable().optional().openapi({
    description: "Milestone of that project.",
  }),
  cycleId: z.string().nullable().optional().openapi({
    description: "Cycle of the task's team the task belongs to.",
  }),
  sourceCommentId: z.string().optional().openapi({
    description:
      "The comment the task is created from. The comment lists the task under its body.",
  }),
  topicId: z.string().optional().openapi({
    description:
      "A topic you can open. The new task is put on it, and the topic lists the task.",
  }),
  sourceMessage: z
    .object({ channelId: z.string(), messageId: z.string() })
    .optional()
    .openapi({
      description:
        "A chat message you can read that the task is created from. The task's activity links back to it.",
    }),
  customFields: z
    .array(z.object({ fieldId: z.string(), value: z.string() }))
    .optional(),
});

export const updateTaskBody = z.object({
  title: z.string(),
  description: z.string().optional().openapi({
    description:
      "Omit to preserve the existing description when updating a list summary.",
  }),
  startDate: z.string().optional(),
  dueDate: z.string().optional(),
  priority,
  status: z.string(),
  projectId: z.string(),
  position: z.number().int().min(0).max(MAX_TASK_POSITION),
  userId: z.string().optional(),
  ask: askSchema.optional().openapi({
    description:
      "What you want from the assignee, shown in their alert when the assignee changes.",
  }),
});

export const moveTaskBody = z.object({
  destinationProjectId: z.string(),
  destinationStatus: z.string().optional().openapi({
    description: "Defaults to the destination project's first column.",
  }),
});

export const importTasksBody = z.object({
  tasks: z.array(
    z.object({
      title: z.string(),
      description: z.string().optional(),
      status: z.string().openapi({
        description:
          "Column slug, current column name, or slugified current name. Unknown values map to planned with a warning; ambiguous names fail the task import.",
      }),
      priority: z.string().optional(),
      startDate: z.string().nullable().optional(),
      dueDate: z.string().nullable().optional(),
      userId: z.string().nullable().optional().openapi({
        description:
          "Assignable user's ID or email address. Emails match case-insensitively. Null, empty, or omitted leaves the task unassigned.",
      }),
    }),
  ),
});

export const updateStatusBody = z.object({ status: z.string() });
export const updatePriorityBody = z.object({ priority });
export const updateEstimateBody = z.object({
  estimate: z.number().int().min(0).nullable().openapi({
    description:
      "Points from the team's estimate scale (see the project's estimateOptions). Null clears it.",
  }),
});
export const updateAssigneeBody = z.object({
  userId: z.string().nullable().openapi({ description: "Null unassigns." }),
  ask: askSchema.optional().openapi({
    description:
      "What you want from the assignee, shown in their alert when the assignee changes.",
  }),
});
export const updateDueDateBody = z.object({ dueDate: z.string().optional() });
export const updateRecurrenceBody = z.object({
  recurrence: z
    .union([taskRecurrenceSchema, z.null()])
    .openapi({ description: "Null stops the task from repeating." }),
});
export const updateWorkProjectBody = z.object({
  workProjectId: z.string().nullable().openapi({
    description:
      "Project to put the task in; null removes it from its project.",
  }),
  workProjectMilestoneId: z.string().nullable().optional().openapi({
    description: "Milestone of that project; omitted or null clears it.",
  }),
});

export const updateSnoozeBody = z.object({
  snoozedUntil: z
    .string()
    .nullable()
    .openapi({ description: "ISO date-time; null clears the snooze." }),
});
export const updateTitleBody = z.object({ title: z.string() });
export const updateDescriptionBody = z.object({ description: z.string() });

const surface = z.enum(["description", "comment", "attachment"]).openapi({
  description: "Where the image is used, which decides how it is scoped.",
});

export const imageUploadBody = z.object({
  filename: z.string(),
  contentType: z.string(),
  size: z.number(),
  surface,
});

export const finalizeImageUploadBody = z.object({
  key: z
    .string()
    .openapi({ description: "The key returned when the URL was issued." }),
  filename: z.string(),
  contentType: z.string(),
  size: z.number(),
  surface,
});

export const descriptionPageQuery = z.object({
  offset: pagingNumber(0, 2_000_000_000, 0),
  version: z
    .string()
    .regex(/^[0-9]{1,10}$/)
    .optional(),
});
export const descriptionMatchesQuery = z.object({
  query: z.string().trim().min(1).max(256),
  after: z.string().min(1).max(128).optional(),
});

export const duplicateTaskBody = z.object({ title: z.string().optional() });

export const stagedImageUploadBody = imageUploadBody.extend({
  surface: z.literal("description"),
});
export const finalizeStagedImageUploadBody = finalizeImageUploadBody.extend({
  surface: z.literal("description"),
});

export const reorderTasksBody = z.object({
  projectId: z.string(),
  expectedTasks: z
    .array(
      z.object({
        id: z.string(),
        position: z.number().int().min(0).max(MAX_TASK_POSITION).nullable(),
        status: z.string(),
      }),
    )
    .optional()
    .describe(
      "Previous complete contents of the affected columns; stale snapshots return 409",
    ),
  tasks: z
    .array(
      z.object({
        id: z.string(),
        position: z.number().int().min(0).max(MAX_TASK_POSITION),
        status: z.string().optional(),
      }),
    )
    .min(1),
});
