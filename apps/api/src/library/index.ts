import { readerOf } from "../agent/cite-messages";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { askLibrary } from "./ask";
import { fileWords } from "./file-words";
import { filingProposal } from "./filing-proposal";
import { folderSummary } from "./folder-summary";
import {
  askBody,
  askSchema,
  documentParam,
  fileWordsSchema,
  filingProposalSchema,
  folderParam,
  folderSummarySchema,
  workspaceParam,
} from "./schema";

const tags = ["Library"];
const read = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ task: ["read"] }),
] as const;
const write = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ task: ["update"] }),
] as const;
const noAccess = errorResponse("Missing permission for this workspace");
const overBudget = errorResponse("AI budget used up");

const askRoute = createRoute({
  method: "post",
  operationId: "askLibrary",
  path: "/workspace/{workspaceId}/ask",
  tags,
  summary: "Ask the Library",
  description:
    "Answers a question from the pages and files you can open, with the pages it rests on. With `folderId`, only from what is under that folder. Files are read through their kept words. Uses search by meaning when the workspace turned it on, and the words of the question otherwise. Counts against the AI budget.",
  middleware: [...read] as const,
  request: {
    params: workspaceParam,
    body: {
      content: { "application/json": { schema: askBody } },
      required: true,
    },
  },
  responses: {
    200: jsonResponse("Answer and matches", askSchema),
    403: noAccess,
    404: errorResponse("Folder not found, or you cannot open it"),
    429: overBudget,
  },
});

const summaryRoute = createRoute({
  method: "post",
  operationId: "summarizeLibraryFolder",
  path: "/workspace/{workspaceId}/folder/{folderId}/summary",
  tags,
  summary: "Summarize a folder",
  description:
    "What a Library folder holds and what changed in it in the last seven days, written from the pages and files under it that you can open. Made on request and stored nowhere. Counts against the AI budget.",
  middleware: [...read] as const,
  request: { params: folderParam },
  responses: {
    200: jsonResponse("Summary", folderSummarySchema),
    403: noAccess,
    404: errorResponse("Folder not found, or you cannot open it"),
    429: overBudget,
  },
});

const proposalRoute = createRoute({
  method: "post",
  operationId: "proposeLibraryFiling",
  path: "/workspace/{workspaceId}/document/{documentId}/filing-proposal",
  tags,
  summary: "Propose where a page or file belongs",
  description:
    "Proposes a title, a folder and a topic for a page or an uploaded file, from its text and from the folders and topics you can open. Changes nothing: apply what you accept with the rename, move and file-on-topic routes. For people who can edit the page. Counts against the AI budget.",
  middleware: [...write] as const,
  request: { params: documentParam },
  responses: {
    200: jsonResponse("Proposal", filingProposalSchema),
    403: noAccess,
    404: errorResponse("Page not found, or no AI model is set up"),
    429: overBudget,
  },
});

const wordsRoute = createRoute({
  method: "get",
  operationId: "getLibraryFileWords",
  path: "/workspace/{workspaceId}/document/{documentId}/file-words",
  tags,
  summary: "Words of a page's file",
  description:
    "The words read from the file a page holds, for a preview of a file the browser cannot show, such as a Word file. At most 200,000 characters.",
  middleware: [...read] as const,
  request: { params: documentParam },
  responses: {
    200: jsonResponse("Words", fileWordsSchema),
    403: noAccess,
    404: errorResponse("Page not found"),
  },
});

const library = apiRouter()
  .openapi(askRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { question, folderId } = c.req.valid("json");
    return c.json(
      await askLibrary(await readerOf(c, workspaceId), question, folderId),
      200,
    );
  })
  .openapi(summaryRoute, async (c) => {
    const { workspaceId, folderId } = c.req.valid("param");
    return c.json(
      await folderSummary(await readerOf(c, workspaceId), folderId),
      200,
    );
  })
  .openapi(proposalRoute, async (c) => {
    const { workspaceId, documentId } = c.req.valid("param");
    return c.json(
      await filingProposal(workspaceId, documentId, c.get("userId")),
      200,
    );
  })
  .openapi(wordsRoute, async (c) => {
    const { workspaceId, documentId } = c.req.valid("param");
    return c.json(
      await fileWords(workspaceId, documentId, c.get("userId")),
      200,
    );
  });

export default library;
