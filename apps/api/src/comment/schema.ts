import { askSchema } from "../notification/needs-you";
import { commentParentId } from "../activity/schema";
import { z } from "../openapi";

export const taskIdParam = z.object({ taskId: z.string() });

export const commentParam = z.object({ id: z.string() });

export const createCommentBody = z.object({
  content: z.string().min(1).max(10_000),
  parentId: commentParentId,
  ask: askSchema.optional().openapi({
    description:
      "What you want from the people mentioned, or from the assignee when nobody is mentioned.",
  }),
  // Both or neither: a name without a source would render as an unattributed
  // impersonation of a real account.
  externalUserName: z.string().max(120).optional().openapi({
    description:
      "Attribution for an imported comment. Requires workspace:manage_settings and externalSource; otherwise ignored.",
  }),
  externalSource: z
    .enum(["planka", "trello", "jira", "plane", "linear", "kaneo"])
    .optional()
    .openapi({
      description:
        "The tool the comment was imported from. Supplying external attribution requires workspace:manage_settings.",
    }),
});

export const updateCommentBody = z.object({
  content: z.string().min(1).max(10_000),
});
