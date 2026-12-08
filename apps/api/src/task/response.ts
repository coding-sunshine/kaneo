import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { taskRecurrenceSchema } from "./recurrence/schema";

const priorityDescription = "One of: no-priority, low, medium, high, urgent.";
const estimateField = z.number().nullable().optional().openapi({
  description:
    "Points on the team's estimate scale (see the project's estimateOptions). Null when unestimated.",
});

export const taskSchema = z
  .object({
    id: z.string(),
    projectId: z.string(),
    position: z.number().nullable().openapi({
      description: "Order within its column, ascending.",
    }),
    number: z.number().nullable().openapi({
      description: "Per-project counter shown as {projectSlug}-{number}.",
    }),
    userId: z
      .string()
      .nullable()
      .openapi({ description: "The assignee, if any." }),
    title: z.string(),
    description: z.string().nullable(),
    descriptionDeferred: z.boolean().optional().openapi({
      description:
        "True when the list omits a large description; load the task detail or description pages to read it. Do not replace stored text with this null summary.",
    }),
    status: z.string().openapi({
      description: "The slug of the column the task sits in.",
    }),
    priority: z.string().openapi({ description: priorityDescription }),
    estimate: estimateField,
    startDate: nullableResponseTimestamp,
    dueDate: nullableResponseTimestamp,
    recurrence: z.union([taskRecurrenceSchema, z.null()]).optional(),
    archivedAt: nullableResponseTimestamp.optional(),
    completedAt: nullableResponseTimestamp.optional().openapi({
      description:
        "When the task entered a completed status; null unless completed.",
    }),
    createdAt: responseTimestamp,
    creatorId: z.string().nullable().optional().openapi({
      description: "The user who created the task, if known.",
    }),
    workProjectId: z.string().nullable().optional(),
    workProjectMilestoneId: z.string().nullable().optional(),
    cycleId: z.string().nullable().optional(),
    snoozedUntil: nullableResponseTimestamp.optional().openapi({
      description:
        "Triage snooze: the task resurfaces in triage after this time.",
    }),
    slaDueAt: nullableResponseTimestamp.optional().openapi({
      description:
        "The task's SLA deadline; null when the team's SLA rules do not apply.",
    }),
    customFields: z
      .array(z.object({ fieldId: z.string(), value: z.string() }))
      .optional(),
  })
  .openapi("Task");

export const taskWithAssigneeSchema = taskSchema
  .extend({
    workspaceId: z.string().optional().openapi({
      description:
        "The workspace currently owning the task's project. Included in the detail view; omitted from the compact board view.",
    }),
    columnId: z.string().nullable().openapi({
      description:
        "The referenced workflow column; null for virtual statuses and legacy tasks without a column reference.",
    }),
    isSubtask: z.boolean().optional(),
    subtaskCounts: z
      .object({ completed: z.number(), total: z.number() })
      .optional(),
    parentSubtaskCounts: z
      .array(
        z.object({
          taskId: z.string(),
          completed: z.number(),
          total: z.number(),
        }),
      )
      .optional(),
    assigneeName: z.string().nullable(),
    assigneeId: z.string().nullable(),
    isSubscribed: z.boolean().optional().openapi({
      description: "Whether the caller follows the task. Detail view only.",
    }),
    statusSince: nullableResponseTimestamp.optional().openapi({
      description:
        "When the task entered its current status: its latest status change, or its creation if it never moved. Board view only.",
    }),
    canceledAt: nullableResponseTimestamp.optional().openapi({
      description:
        "When the task entered a canceled status; null unless canceled. Detail view only.",
    }),
  })
  .openapi("TaskWithAssignee");

export const taskByTicketIdSchema = taskWithAssigneeSchema
  .extend({
    workspaceId: z.string().openapi({
      description: "The workspace that owns the task's project.",
    }),
  })
  .openapi("TaskByTicketId");

const taskLabelSchema = z
  .object({ id: z.string(), name: z.string(), color: z.string() })
  .openapi("TaskLabel");

const taskExternalLinkSchema = z
  .object({
    id: z.string(),
    taskId: z.string(),
    integrationId: z.string().nullable(),
    resourceType: z.string(),
    externalId: z.string(),
    url: z.string(),
    title: z.string().nullable(),
    metadata: z.record(z.string(), z.unknown()).nullable().openapi({
      description:
        "Provider-specific payload, already parsed from the stored JSON string.",
    }),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("TaskExternalLink");

export const boardTaskSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    number: z.number().nullable(),
    description: z.string().nullable(),
    descriptionDeferred: z.boolean().optional().openapi({
      description:
        "True when the list omits a large description; load the task detail or description pages to read it. Do not replace stored text with this null summary.",
    }),
    status: z.string(),
    priority: z.string().openapi({ description: priorityDescription }),
    estimate: estimateField,
    startDate: nullableResponseTimestamp,
    dueDate: nullableResponseTimestamp,
    recurrence: z.union([taskRecurrenceSchema, z.null()]),
    position: z.number().nullable(),
    createdAt: responseTimestamp,
    creatorId: z.string().nullable(),
    workProjectId: z.string().nullable(),
    workProjectMilestoneId: z.string().nullable(),
    cycleId: z.string().nullable(),
    snoozedUntil: nullableResponseTimestamp,
    startedAt: nullableResponseTimestamp.openapi({
      description:
        "When the task last entered a started status; cleared when it moves back before started.",
    }),
    completedAt: nullableResponseTimestamp.openapi({
      description:
        "When the task entered a completed status; null unless completed.",
    }),
    canceledAt: nullableResponseTimestamp.openapi({
      description:
        "When the task entered a canceled status; null unless canceled.",
    }),
    slaDueAt: nullableResponseTimestamp.openapi({
      description:
        "The task's SLA deadline; null when the team's SLA rules do not apply.",
    }),
    startedTriageAt: nullableResponseTimestamp.openapi({
      description: "When the task most recently entered triage.",
    }),
    triagedAt: nullableResponseTimestamp.openapi({
      description: "When the task last left triage; null while in triage.",
    }),
    statusSince: nullableResponseTimestamp.openapi({
      description:
        "When the task entered its current status: its latest status change, or its creation if it never moved. Null on public boards.",
    }),
    userId: z.string().nullable(),
    assigneeName: z.string().nullable(),
    assigneeId: z.string().nullable(),
    assigneeImage: z.string().nullable(),
    projectId: z.string(),
    isSubtask: z.boolean().optional(),
    subtaskCounts: z
      .object({
        completed: z.number().int().nonnegative(),
        total: z.number().int().nonnegative(),
      })
      .openapi({
        description:
          "Direct subtasks in the workspace; completed means a final column in the child project. Public boards count only children in public projects.",
      }),
    labels: z.array(taskLabelSchema),
    externalLinks: z.array(taskExternalLinkSchema),
  })
  .openapi("BoardTask");

export const boardColumnSchema = z
  .object({
    id: z.string().openapi({ description: "The column slug, same as `slug`." }),
    slug: z.string(),
    name: z.string(),
    icon: z.string().nullable(),
    isFinal: z.boolean(),
    position: z.number().optional(),
    tasks: z.array(boardTaskSchema),
  })
  .openapi("BoardColumn");

export const boardSchema = z
  .object({
    data: z
      .object({
        id: z.string(),
        name: z.string(),
        slug: z.string(),
        icon: z.string().nullable(),
        description: z.string().nullable(),
        descriptionDeferred: z.boolean().optional().openapi({
          description:
            "True when a project description above 64 KiB is omitted; use project detail or public project description pages for full text.",
        }),
        isPublic: z.boolean().nullable(),
        includeSubtasks: z.boolean().optional(),
        workspaceId: z.string(),
        backgroundVersion: z.string().nullable(),
        columns: z.array(boardColumnSchema),
        archivedTasks: z.array(boardTaskSchema),
        plannedTasks: z.array(boardTaskSchema),
      })
      .openapi("Board"),
    pagination: z
      .object({
        total: z.number(),
        page: z.number(),
        pageSize: z.number(),
        totalPages: z.number(),
        relatedPage: z.number(),
        relatedPageSize: z.number(),
        relatedTotalPages: z.number(),
        relatedRevision: z.string().optional().openapi({
          description:
            "Public board labels and external links revision for this task page. Restart pagination if it changes during related-page continuations.",
        }),
        revision: z.string().optional().openapi({
          description:
            "Public board content, membership and ordering revision, including related records and visible subtask progress. Restart pagination if it changes between task or related pages.",
        }),
      })
      .openapi({
        description:
          "Always paginated: 50 tasks by default, at most 100 per page. Continue through totalPages to retrieve all tasks. For each task page, follow relatedPage through relatedTotalPages to retrieve all labels, external links and columns (100 related rows per kind per request, plus up to 100 columns needed to represent the tasks).",
      })
      .openapi("BoardPagination"),
  })
  .openapi("BoardResponse");

export const bulkResultSchema = z
  .object({ success: z.boolean(), updatedCount: z.number() })
  .openapi("BulkTaskResult");

export const moveTaskResultSchema = z
  .object({
    task: taskSchema,
    sourceProjectId: z.string(),
    destinationProjectId: z.string(),
  })
  .openapi("MoveTaskResult");

export const taskExportSchema = z
  .object({
    project: z
      .object({
        name: z.string(),
        slug: z.string(),
        description: z.string().nullable(),
        exportedAt: z.string().openapi({ format: "date-time" }),
      })
      .openapi("TaskExportProject"),
    tasks: z.array(
      z
        .object({
          title: z.string(),
          description: z.string(),
          status: z.string(),
          priority: z.string(),
          dueDate: z.string().nullable().openapi({ format: "date-time" }),
          startDate: z.string().nullable().openapi({ format: "date-time" }),
          userId: z.string().nullable(),
          labels: z
            .array(
              z
                .object({ name: z.string(), color: z.string() })
                .openapi("ExportedTaskLabel"),
            )
            .openapi({
              description: "Label names and colors, without their ids.",
            }),
        })
        .openapi("ExportedTask"),
    ),
  })
  .openapi("TaskExport");

export const taskImportResultSchema = z
  .object({
    results: z
      .object({
        total: z.number(),
        successful: z.number(),
        failed: z.number(),
        tasks: z.array(z.unknown()).openapi({
          description: "Per-task outcome, each carrying a success flag.",
        }),
      })
      .openapi("TaskImportSummary"),
  })
  .openapi("TaskImportResult");

export const imageUploadSchema = z
  .object({
    key: z.string().openapi({
      description: "Object key to send back to the finalize route.",
    }),
    uploadUrl: z.string().openapi({
      description: "Presigned URL to PUT the image bytes to.",
    }),
    headers: z.record(z.string(), z.string()).openapi({
      description:
        "Headers that must accompany the upload request, including Content-Type.",
    }),
  })
  .openapi("TaskImageUpload");

export const finalizedAssetSchema = z
  .object({
    id: z.string(),
    url: z.string().openapi({
      description: "Where the stored image can be read back from.",
    }),
  })
  .openapi("TaskImageAsset");

export const descriptionPageSchema = z
  .object({
    content: z.string(),
    version: z.string(),
    nextOffset: z.number().nullable(),
  })
  .openapi("TaskDescriptionPage");
export const descriptionMatchesSchema = z
  .object({ ids: z.array(z.string()), nextCursor: z.string().nullable() })
  .openapi("TaskDescriptionMatches");

export const assignedTasksSchema = z
  .object({
    tasks: z.array(
      z
        .object({
          id: z.string(),
          projectId: z.string(),
          number: z.number().nullable(),
          title: z.string(),
          status: z.string().openapi({
            description: "The slug of the column the task sits in.",
          }),
          statusName: z.string().nullable().openapi({
            description:
              "The column's display name. Null for tasks outside a column, such as planned ones.",
          }),
          statusIcon: z.string().nullable(),
          priority: z.string().openapi({ description: priorityDescription }),
          dueDate: nullableResponseTimestamp,
          position: z.number().nullable().openapi({
            description: "The task's manual position in its column.",
          }),
          inCycle: z.boolean().openapi({
            description: "Whether the task is in its team's running cycle.",
          }),
          assignedAt: responseTimestamp.openapi({
            description:
              "When the task was last assigned: its newest assignee change, or its creation when it was created already assigned.",
          }),
          lastActivityAt: nullableResponseTimestamp.openapi({
            description:
              "The caller's latest activity on the task. Set on the activity tab only.",
          }),
          lastActivityType: z.string().nullable(),
          reviewRequestedAt: nullableResponseTimestamp.openapi({
            description:
              "When the caller was asked to review the task's design. Set on the review tab only.",
          }),
          reviewSlaDueAt: nullableResponseTimestamp.openapi({
            description:
              "When the caller's design review is due: two days after the request. Set on the review tab only.",
          }),
          workProjectId: z.string().nullable(),
          workProjectMilestoneId: z.string().nullable(),
          projectName: z.string(),
          projectSlug: z.string(),
          projectIcon: z.string().nullable(),
          labels: z.array(taskLabelSchema),
          links: z
            .array(
              z.object({
                resourceType: z.string().openapi({
                  description: "pull_request or branch.",
                }),
                url: z.string(),
                title: z.string().nullable(),
              }),
            )
            .openapi({
              description:
                "The pull requests and branches linked to the task. Its other links are left out.",
            }),
          blockedBy: z.array(z.string()).openapi({
            description:
              "Open tasks that block this one, as keys such as ENG-12. Blockers in teams you cannot open are left out.",
          }),
          hasHiddenBlocker: z.boolean().openapi({
            description:
              "Whether an open task in a team you cannot open blocks this one. It says nothing about how many.",
          }),
        })
        .openapi("AssignedTask"),
    ),
    total: z.number().openapi({
      description:
        "All open tasks assigned to the caller, including any beyond the first 100 returned.",
    }),
  })
  .openapi("AssignedTasks");

export const triageCountsSchema = z
  .object({
    counts: z.array(
      z
        .object({
          projectId: z.string(),
          count: z.number().int().openapi({
            description:
              "Unsnoozed, unarchived tasks in the team's Triage column.",
          }),
        })
        .openapi("TriageCount"),
    ),
  })
  .openapi("TriageCounts");

export const doneTasksSchema = z
  .object({
    tasks: z.array(
      z
        .object({
          id: z.string(),
          projectId: z.string(),
          number: z.number().nullable(),
          title: z.string(),
          completedAt: nullableResponseTimestamp,
          projectName: z.string(),
          projectSlug: z.string(),
          projectIcon: z.string().nullable(),
        })
        .openapi("DoneTask"),
    ),
  })
  .openapi("DoneTasks");

export const archivedTasksSchema = z.array(
  z.object({
    id: z.string(),
    number: z.number().nullable(),
    title: z.string(),
    status: z.string(),
    priority: z.string(),
    userId: z.string().nullable(),
    archivedAt: nullableResponseTimestamp,
  }),
);

export const taskAttachmentsSchema = z.array(
  z.object({
    id: z.string(),
    url: z.string(),
    filename: z.string(),
    mimeType: z.string(),
    size: z.number(),
    kind: z.string(),
    surface: z.string(),
    createdBy: z.string().nullable(),
    createdAt: z.coerce.date(),
  }),
);

export const taskStatusSpansSchema = z
  .object({
    spans: z.array(
      z
        .object({
          status: z.string().openapi({
            description:
              "Status slug as recorded when the task held it. A renamed or removed column keeps its old slug.",
          }),
          name: z.string().nullable().openapi({
            description:
              "Current name of the project column with this slug; null when no single column matches.",
          }),
          totalMs: z.number().openapi({
            description: "Total milliseconds spent in this status.",
          }),
          current: z.boolean().openapi({
            description: "True for the task's current status.",
          }),
        })
        .openapi("TaskStatusSpan"),
    ),
  })
  .openapi("TaskStatusSpans");
