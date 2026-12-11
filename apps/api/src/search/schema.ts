import { z } from "../openapi";

const OPERATOR_HELP =
  'What to look for. Operators in the text narrow tasks: `status:in-progress` or `status:"In Progress"` (a column slug or name), `@name` or `@me` (a workspace member by name or email start), `label:bug`, a task key `ENG-12` or `#12`, a "quoted phrase" that must appear in order, and dates such as `yesterday`, `last 7 days`, `since 2026-01-01` or `before 2026-02-01`. A `status`, `assigneeId`, `since` or `until` parameter wins over the same operator in the text. With operators and no other words, tasks are listed.';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

// An ISO date or datetime. As an upper bound a bare date means the end of that day.
const dateParam = (name: string, endOfDay = false) =>
  z
    .string()
    .optional()
    .transform((value, ctx) => {
      if (value === undefined) return undefined;
      const time = Date.parse(value);
      if (Number.isNaN(time)) {
        ctx.addIssue({
          code: "custom",
          message: `${name} must be an ISO date`,
        });
        return z.NEVER;
      }
      return new Date(
        endOfDay && DATE_ONLY.test(value) ? time + 86_400_000 - 1 : time,
      );
    });

export const searchQuery = z.object({
  q: z
    .string()
    .min(1, "Query must be at least 1 character")
    .max(512, "Query must not exceed 512 characters")
    .openapi({
      description: OPERATOR_HELP,
    }),
  type: z
    .enum([
      "all",
      "tasks",
      "projects",
      "workspaces",
      "comments",
      "activities",
      "documents",
      "messages",
      "people",
      "pull_requests",
      "document_comments",
    ])
    .optional()
    .default("all"),
  workspaceId: z.string().min(1),
  projectId: z.string().optional(),
  limit: z
    .string()
    .optional()
    .default("20")
    .transform(Number)
    .pipe(
      z
        .number()
        .int("Limit must be an integer")
        .min(1, "Limit must be at least 1")
        .max(50, "Limit must not exceed 50"),
    ),
  userEmail: z.email().optional(),
  since: dateParam("since").openapi({
    description:
      "Only results created at or after this ISO date or datetime. Applies to tasks, projects, comments, activities, documents and messages.",
  }),
  until: dateParam("until", true).openapi({
    description:
      "Only results created at or before this ISO date or datetime. A bare date covers that whole day (UTC).",
  }),
  assigneeId: z.string().min(1).optional().openapi({
    description:
      "Only tasks assigned to this user. With this or `status` set, a search for `all` returns tasks only.",
  }),
  status: z.string().min(1).optional().openapi({
    description:
      "Only tasks in this column, for example `in_progress`. With this or `assigneeId` set, a search for `all` returns tasks only.",
  }),
  includeArchived: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional()
    .openapi({
      description:
        "Archived tasks, and comments on them, are included unless this is `false`.",
    }),
  meaning: z
    .enum(["1", "true", "0", "false"])
    .transform((v) => v === "1" || v === "true")
    .optional()
    .openapi({
      description:
        "Set to `1` or `true` to also add results close in meaning to a sentence query, when the workspace has search by meaning on. Off by default.",
    }),
});
