import { DOCUMENT_SCOPES } from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

export const searchResultSchema = z
  .object({
    id: z.string(),
    type: z.enum([
      "task",
      "project",
      "workspace",
      "comment",
      "activity",
      "document",
      "message",
      "person",
      "pull_request",
      "document_comment",
    ]),
    title: z.string().openapi({
      description:
        "What to show for the result. A message's channel name, empty for a direct message; a person's name.",
    }),
    description: z.string().optional(),
    content: z.string().optional().openapi({
      description:
        "Matched body text, for comment, activity and message results. Activities get a rendered summary such as `changed status from Todo to In Progress`.",
    }),
    projectId: z.string().optional(),
    projectName: z.string().optional(),
    projectSlug: z.string().optional(),
    workspaceId: z.string().optional(),
    workspaceName: z.string().optional(),
    userId: z.string().optional(),
    userName: z.string().optional(),
    createdAt: responseTimestamp,
    relevanceScore: z.number().openapi({
      description:
        "Higher is a better match. Results are sorted by score, then by createdAt descending. Among documents, current ones come first.",
    }),
    taskId: z
      .string()
      .optional()
      .openapi({ description: "The task a comment or activity belongs to." }),
    documentId: z.string().optional().openapi({
      description: "The document a document comment belongs to.",
    }),
    taskNumber: z.number().optional(),
    priority: z.string().optional(),
    status: z.string().optional().openapi({
      description:
        "A task's column, or where a document stands: `draft`, `in_review`, `current` or `superseded`.",
    }),
    topicName: z.string().optional().openapi({
      description:
        "The topic a document is filed on. Left out when it has none or the searcher cannot open that topic.",
    }),
    scope: z.enum(DOCUMENT_SCOPES).optional().openapi({
      description:
        "Where a document lives, and so who can open it besides the people it is shared with.",
    }),
    parentName: z.string().nullable().optional().openapi({
      description:
        "A document's team or project name, or its issue key. Null for a private or workspace document, and for a team or issue the searcher cannot enter.",
    }),
    archivedAt: nullableResponseTimestamp.optional(),
    channelId: z
      .string()
      .optional()
      .openapi({ description: "The channel a message was posted in." }),
    isDirect: z.boolean().optional().openapi({
      description: "True when a message is in a direct message.",
    }),
    matchedIn: z.enum(["text", "file", "meaning"]).optional().openapi({
      description:
        "On a task: `file` when it matched only through the words of a file attached to it, `text` when its title or description matched. On a task or document, `meaning` when only search by meaning found it (workspace setting on, query of 3 or more words).",
    }),
    snippet: z.string().optional().openapi({
      description:
        "Short plain text, at most about 200 characters, around the match. Left out when the result has no body text.",
    }),
    url: z.string().optional().openapi({
      description:
        "Absolute link to the result in the web app, built from the instance's client URL. Left out for people.",
    }),
  })
  .openapi("SearchResult");

const parsedSchema = z.object({
  text: z.string().openapi({ description: "The words searched for." }),
  phrases: z.array(z.string()),
  status: z.string().optional(),
  assignees: z.array(
    z.object({
      handle: z.string(),
      resolved: z.boolean().openapi({
        description: "False when no workspace member matches the handle.",
      }),
    }),
  ),
  labels: z.array(z.string()),
  ticket: z.string().optional().openapi({ description: "`ENG-12` or `#12`." }),
  since: z.string().optional(),
  until: z.string().optional(),
});

export const searchResponseSchema = z
  .object({
    results: z.array(searchResultSchema),
    totalCount: z.number().openapi({
      description:
        "Total matches found before the `limit` slice, so a caller can tell that more exist.",
    }),
    searchQuery: z.string().openapi({ description: "The query that was run." }),
    parsed: parsedSchema.openapi({
      description:
        "How the query was read: the words left after operators were taken out, and each operator found, so a UI can show them as chips.",
    }),
  })
  .openapi("SearchResponse");
