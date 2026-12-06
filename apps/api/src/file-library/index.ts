import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { apiBaseUrl } from "../utils/api-base-url";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { listFiles } from "./controllers/list-files";
import { fileListSchema, listFilesQuery, workspaceIdParam } from "./schema";

const listFilesRoute = createRoute({
  method: "get",
  operationId: "listLibraryFiles",
  path: "/workspace/{workspaceId}/files",
  tags: ["Files"],
  summary: "List files",
  description:
    "Files uploaded in the workspace that you can open, newest first: ticket attachments in teams you can enter, files of documents you can open, and files sent in channels and direct messages you can read. Each comes with who added it and where. Pictures pasted into a ticket's text and uploads not yet saved are left out. At most 200 per page; when more match, the response carries an X-Next-Cursor header, and sending it as the cursor query returns the next page.",
  middleware: [
    workspaceAccess.fromParam(),
    // Ticket and document files need issue read access, chat files the
    // workspace read access every chat route asks for.
    requireWorkspacePermission({ task: ["read"], workspace: ["read"] }),
  ] as const,
  request: { params: workspaceIdParam, query: listFilesQuery },
  responses: {
    200: {
      ...jsonResponse("Files", fileListSchema),
      headers: z.object({
        "X-Next-Cursor": z.string().optional().openapi({
          description:
            "Present when more files match: pass it as the cursor query for the next page.",
        }),
      }),
    },
    400: errorResponse("The cursor is not valid"),
    403: errorResponse("Missing permission for this workspace"),
    404: errorResponse("Workspace not found"),
  },
});

const fileLibrary = apiRouter().openapi(listFilesRoute, async (c) => {
  const { workspaceId } = c.req.valid("param");
  const { q, cursor, source, images } = c.req.valid("query");
  const { files, nextCursor } = await listFiles(
    workspaceId,
    c.get("userId"),
    q,
    cursor,
    apiBaseUrl(c.req.url),
    {
      source,
      images: images === "true",
      skipChat: Boolean(
        (c.get("session") as { mcpScope?: string | null } | null)?.mcpScope,
      ),
    },
  );
  return c.json(
    files,
    200,
    nextCursor ? { "X-Next-Cursor": nextCursor } : undefined,
  );
});

export default fileLibrary;
