import { readerOf } from "../agent/cite-messages";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { citationSchema } from "../agent/citation-schema";
import { messageCitationSchema } from "../catch-up/schema";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { searchAsk } from "./ask";

const askBody = z.object({
  workspaceId: z.string().min(1),
  question: z.string().trim().min(3).max(512),
});

const sourceSchema = z.union([messageCitationSchema, citationSchema]);

const askAnswerSchema = z
  .object({
    answer: z.string().nullable().openapi({
      description:
        "An answer from the results, or null when there is none or no chat model.",
    }),
    sources: z.array(sourceSchema),
    results: z.array(
      z.object({
        kind: z.enum(["message", "task", "document", "comment"]),
        id: z.string(),
        snippet: z.string(),
        citation: sourceSchema,
      }),
    ),
  })
  .openapi("SearchAsk");

const askRoute = createRoute({
  method: "post",
  operationId: "searchAsk",
  path: "/",
  tags: ["Search"],
  summary: "Ask a question over search",
  description:
    "Runs search for the question, takes the top 8 results the caller can open and answers from them with citations. Channels marked no AI and direct messages never reach the model. Off until an admin turns on search answers for the workspace; counts against the AI budget. Without a chat model the results come back with a null answer.",
  middleware: [
    workspaceAccess.fromBody(),
    requireWorkspacePermission({ workspace: ["read"] }),
  ] as const,
  request: {
    body: {
      content: { "application/json": { schema: askBody } },
      required: true,
    },
  },
  responses: {
    200: jsonResponse("Answer, sources and results", askAnswerSchema),
    400: errorResponse("Invalid question or workspace"),
    403: errorResponse("Missing permission, or search answers are off"),
    404: errorResponse("Workspace not found"),
    429: errorResponse("AI budget used up"),
  },
});

const searchAskRoutes = apiRouter().openapi(askRoute, async (c) => {
  const { workspaceId, question } = c.req.valid("json");
  return c.json(await searchAsk(await readerOf(c, workspaceId), question), 200);
});

export default searchAskRoutes;
