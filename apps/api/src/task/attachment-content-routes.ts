import type { RouteHandler } from "@hono/zod-openapi";
import type { Context, Next } from "hono";
import {
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  pagingNumber,
  z,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  getTaskAttachmentContent,
  hideTaskIfClosed,
} from "./controllers/task-attachment-content";
import { attachmentParam } from "./schema";

const textSchema = z
  .object({
    text: z.string(),
    from: z.number().int(),
    to: z.number().int(),
    total: z.number().int(),
    truncated: z.boolean(),
  })
  .openapi("TaskAttachmentText");

const bytesSchema = z
  .object({
    filename: z.string(),
    mimeType: z.string(),
    size: z.number().int(),
    contentBase64: z.string(),
  })
  .openapi("TaskAttachmentBytes");

async function hideClosedTask(c: Context, next: Next) {
  const userId = c.get("userId");
  const taskId = c.req.param("id");
  if (typeof userId === "string" && userId && taskId) {
    await hideTaskIfClosed(taskId, userId);
  }
  await next();
}

export const getTaskAttachmentContentRoute = createRoute({
  method: "get",
  operationId: "getTaskAttachmentContent",
  path: "/attachments/{id}/{assetId}/content",
  tags: ["Tasks"],
  summary: "Read a task attachment",
  description:
    "Read one non-draft file on a task, including pictures. as=text returns 100,000 characters of the file's words, starting at textFrom. as=bytes returns the file as base64 when it is at most 700,000 bytes.",
  middleware: [
    hideClosedTask,
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["read"] }),
  ] as const,
  request: {
    params: attachmentParam,
    query: z.object({
      as: z.enum(["text", "bytes"]).openapi({
        description:
          "text returns a window of the file's words. bytes returns the file itself.",
      }),
      textFrom: pagingNumber(0, 2_000_000).optional().openapi({
        description:
          "Character offset when as=text. The answer holds the next 100,000 characters.",
      }),
    }),
  },
  responses: {
    200: jsonResponse(
      "The file's words, or its bytes",
      z.union([textSchema, bytesSchema]),
    ),
    403: errorResponse("No access to the project, or missing read permission"),
    404: errorResponse("Task or attachment not found"),
    413: errorResponse("Attachment is too large to return as bytes"),
  },
});

export const handleGetTaskAttachmentContent: RouteHandler<
  typeof getTaskAttachmentContentRoute,
  { Variables: BaseVariables & { workspaceId: string } }
> = async (c) => {
  const { id, assetId } = c.req.valid("param");
  const query = c.req.valid("query");
  return c.json(await getTaskAttachmentContent(id, assetId, query), 200);
};
