import { AI_READER_HEADER } from "@kaneo/mcp/tools";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import globalSearch from "./controllers/global-search";
import { requireSearchPermission } from "./require-search-permission";
import { searchResponseSchema } from "./response";
import { searchQuery } from "./schema";

const globalSearchRoute = createRoute({
  method: "get",
  operationId: "globalSearch",
  path: "/",
  tags: ["Search"],
  summary: "Global search",
  description:
    'Search across tasks, projects, workspaces, comments, activities, documents, chat messages, people, linked pull requests and document comments in one workspace. Messages come only from channels and direct messages the caller can read, archived channels included. Results are ranked by relevance and returned as a single flat list, each entry tagged with its `type`, with a short `snippet` around the match and an absolute `url` into the web app. Tasks also match on the words of their attached files (`matchedIn: "file"`). Filter by creation date with `since` and `until`, and tasks by `assigneeId`, `status` and `includeArchived`. The query text takes operators too (`status:`, `@name`, `label:`, `ENG-12`, "phrases", dates); the `parsed` field of the response shows how it was read. Open and recent tasks, and the caller\'s own, rank higher; when an admin turned on reranking, a model reorders the top results.',
  middleware: [workspaceAccess.fromQuery(), requireSearchPermission] as const,
  request: { query: searchQuery },
  responses: {
    200: jsonResponse("Ranked search results", searchResponseSchema),
    400: errorResponse(
      "Invalid query, or workspace ID could not be determined",
    ),
    403: errorResponse("Missing read permission for the requested search type"),
    404: errorResponse("Workspace not found"),
  },
});

const search = apiRouter().openapi(globalSearchRoute, async (c) => {
  const {
    q,
    type,
    workspaceId,
    projectId,
    limit,
    userEmail,
    meaning,
    ...filters
  } = c.req.valid("query");

  return c.json(
    await globalSearch({
      query: q,
      userId: c.get("userId"),
      userEmail,
      type,
      workspaceId,
      projectId,
      limit,
      meaning,
      // The search page asks for meaning; keystroke lookups stay model-free.
      rerank: meaning,
      ...filters,
      // An AI reading for someone never sees channels marked no AI.
      forAi: c.req.header(AI_READER_HEADER) === "1",
    }),
    200,
  );
});

export default search;
