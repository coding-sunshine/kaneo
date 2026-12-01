import { citationSchema } from "../agent/citation-schema";
import { messageCitationSchema } from "../catch-up/schema";
import { z } from "../openapi";

export const workspaceParam = z.object({ workspaceId: z.string().min(1) });
export const folderParam = workspaceParam.extend({
  folderId: z.string().min(1),
});
export const documentParam = workspaceParam.extend({
  documentId: z.string().min(1),
});

export const askBody = z.object({
  question: z.string().trim().min(3).max(500),
  folderId: z.string().min(1).optional().openapi({
    description: "Ask only about the pages and files under this folder.",
  }),
});

// The answer step is shared with search by meaning, which also cites chat
// messages; the Library never returns one.
const sourceSchema = z.union([messageCitationSchema, citationSchema]);

export const askSchema = z
  .object({
    by: z.enum(["meaning", "words"]).openapi({
      description:
        "How the pages were found: by meaning when the workspace turned search by meaning on, otherwise by the words of the question.",
    }),
    answer: z.string().nullable().openapi({
      description:
        "An answer from the matches, or null when nothing matched or no chat model is set up.",
    }),
    sources: z.array(sourceSchema),
    results: z.array(
      z.object({
        kind: z.enum(["message", "task", "document"]),
        id: z.string(),
        snippet: z.string(),
        citation: sourceSchema,
      }),
    ),
  })
  .openapi("LibraryAnswer");

export const folderSummarySchema = z
  .object({
    summary: z.string().nullable().openapi({
      description:
        "What the folder holds and what changed this week. Null for an empty folder or when no chat model is set up.",
    }),
    sources: z.array(citationSchema),
    pages: z.number().int(),
    files: z.number().int(),
    changedThisWeek: z.number().int(),
  })
  .openapi("LibraryFolderSummary");

const choice = z.object({ id: z.string(), title: z.string() });

export const filingProposalSchema = z
  .object({
    title: z.string().nullable().openapi({
      description: "A better title, or null to keep the one it has.",
    }),
    folder: choice.nullable().openapi({
      description:
        "A folder you can open that fits it, named by its path. Null when none fits or it is there already.",
    }),
    topic: z.object({ id: z.string(), name: z.string() }).nullable().openapi({
      description: "A topic you can open that it is about, or null.",
    }),
  })
  .openapi("LibraryFilingProposal");

export const fileWordsSchema = z
  .object({
    status: z
      .enum(["read", "empty", "unsupported", "too_large", "unparsed", "none"])
      .openapi({
        description:
          "`read` when the file's words are in `text`. `none` when the page holds no file.",
      }),
    text: z.string(),
    truncated: z.boolean().openapi({
      description: "The file has more words than are returned.",
    }),
  })
  .openapi("LibraryFileWords");
