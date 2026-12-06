import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { requireEntitlement } from "../billing/require-entitlement-middleware";
import { DOCUMENT_SOURCE_CLIENTS } from "../database/schema";
import { MAX_CHAT_FILE_BYTES } from "../document/schema";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { normalizeApiServerUrl } from "../utils/openapi-spec";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { attachAssistantFile } from "./controllers/attach-assistant-file";
import { taskParam } from "./schema";

// The zod bound only stops absurd bodies; the real cap is on the decoded
// bytes, so the route can answer 413 instead of failing validation with 400.
const attachAssistantFileBody = z
  .object({
    filename: z.string().min(1).max(255).openapi({
      description:
        "The file's name. Its extension decides the stored type; a type sent by the caller is never used.",
    }),
    contentBase64: z
      .string()
      .max(1_000_000)
      .optional()
      .openapi({
        description: `The file's bytes, base64 encoded. At most ${MAX_CHAT_FILE_BYTES.toLocaleString("en-US")} bytes before encoding. Send exactly one of contentBase64 and downloadUrl.`,
      }),
    downloadUrl: z.string().url().max(2048).optional().openapi({
      description:
        "An https URL the API downloads the file from: at most 25,000,000 bytes, 60 seconds at most. Send exactly one of contentBase64 and downloadUrl.",
    }),
    surface: z.enum(["attachment", "comment"]).default("attachment").openapi({
      description:
        "Where the file belongs: the task's attachments area, or a comment that quotes it.",
    }),
    idempotencyKey: z.string().min(1).max(200).openapi({
      description:
        "A key the caller makes up once per file. A repeated call with the same key answers with the first file and stores nothing new.",
    }),
    sourceClient: z
      .enum(DOCUMENT_SOURCE_CLIENTS)
      .exclude(["web"])
      .optional()
      .openapi({
        description:
          "The assistant that sends the file. The assistant names itself and nothing checks it.",
      }),
  })
  .refine(
    (body) =>
      (body.contentBase64 === undefined) !== (body.downloadUrl === undefined),
    { message: "Send exactly one of contentBase64 and downloadUrl." },
  );

const assistantFileSchema = z
  .object({
    id: z.string(),
    filename: z.string(),
    mimeType: z.string(),
    size: z.number().int(),
    url: z.string().openapi({
      description:
        "Where the file is read back from. It opens for whoever can open the task.",
    }),
    markup: z.string().openapi({
      description:
        "The line that embeds the file in a comment or description: an image embed for a picture, a file card otherwise.",
    }),
  })
  .openapi("TaskAssistantFile");

// One person may run two uploads at once; the rest are told to retry.
const MAX_ATTACH_IN_FLIGHT = 2;
const attachInFlight = new Map<string, number>();

const attachInFlightCap: MiddlewareHandler<{
  Variables: BaseVariables;
}> = async (c, next) => {
  const userId = c.get("userId");
  const running = attachInFlight.get(userId) ?? 0;
  if (running >= MAX_ATTACH_IN_FLIGHT) {
    void c.req.raw.body?.cancel().catch(() => {});
    throw new HTTPException(429, {
      message: "Two of your uploads are still running. Try again in a moment.",
    });
  }
  attachInFlight.set(userId, running + 1);
  try {
    await next();
  } finally {
    const left = (attachInFlight.get(userId) ?? 1) - 1;
    if (left > 0) {
      attachInFlight.set(userId, left);
    } else {
      attachInFlight.delete(userId);
    }
  }
};

const attachAssistantFileRoute = createRoute({
  method: "post",
  operationId: "attachTaskFileFromAssistant",
  path: "/attachments/{id}",
  tags: ["Tasks"],
  summary: "Attach a file sent by an assistant",
  description:
    "Store a file an assistant sends for a task: base64 bytes up to 700,000 bytes, or an https URL the API downloads (25,000,000 bytes, 60 seconds at most). The filename extension decides the stored type. The same idempotency key answers with the first file instead of storing twice.",
  middleware: [
    // Room for 700,000 bytes of base64 and the other fields. Refused from the
    // declared size, or once a body without one passes it, before parsing.
    bodyLimit({
      maxSize: 1_100_000,
      onError: () => {
        throw new HTTPException(413, {
          message: "The request is over 1.1 MB. Send a downloadUrl instead.",
        });
      },
    }),
    workspaceAccess.fromTask(),
    requireWorkspacePermission({ task: ["update"] }),
    requireEntitlement,
    attachInFlightCap,
  ] as const,
  request: {
    params: taskParam,
    body: {
      required: true,
      content: { "application/json": { schema: attachAssistantFileBody } },
    },
  },
  responses: {
    200: jsonResponse("The stored file", assistantFileSchema),
    400: errorResponse(
      "Invalid base64, an unusable download URL, or not exactly one of contentBase64 and downloadUrl",
    ),
    403: errorResponse(
      "No access to the project, or missing task:update permission",
    ),
    404: errorResponse("Task not found"),
    413: errorResponse("The file is over the size limit"),
    415: errorResponse("This kind of file cannot be attached to a task"),
    429: errorResponse("Too many uploads still running"),
    502: errorResponse("The file could not be downloaded"),
    503: errorResponse("File uploads are not configured on this instance"),
    504: errorResponse("The download took too long"),
  },
});

const attachmentUploadRoutes = apiRouter().openapi(
  attachAssistantFileRoute,
  async (c) => {
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");
    const apiBaseUrl = normalizeApiServerUrl(
      process.env.KANEO_API_URL || new URL(c.req.url).origin,
    );
    return c.json(
      await attachAssistantFile({
        taskId: id,
        userId: c.get("userId"),
        body,
        apiBaseUrl,
      }),
      200,
    );
  },
);

export default attachmentUploadRoutes;
