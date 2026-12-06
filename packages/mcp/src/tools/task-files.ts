import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { ToolClient } from "./register.js";

// The hosted endpoint refuses a request over 1 MiB; the API holds the same
// 700,000-byte file limit.
export const MAX_FILE_BYTES = 700_000;
const MAX_FILE_BASE64 = Math.ceil(MAX_FILE_BYTES / 3) * 4;
export const MAX_COMMENT_CHARS = 10_000;
// A downloadUrl file can be 25 MB; the API allows its download 60 seconds, and
// the client waits longer so the API's own answer arrives first.
const DOWNLOAD_TIMEOUT_MS = 75_000;

/** The shape ChatGPT fills in for a tool listed in `openai/fileParams`. */
export const fileParamSchema = z.object({
  download_url: z.string().url().describe("Where the file can be downloaded"),
  file_id: z.string().min(1).describe("The platform's id for the file"),
  mime_type: z.string().optional().describe("The file's type, if known"),
  file_name: z.string().optional().describe("The file's name, if known"),
});
export type FileParam = z.infer<typeof fileParamSchema>;

export const sourceClientSchema = z
  .enum(["claude", "chatgpt"])
  .optional()
  .describe("The assistant you are, if it is one of these");

export const FILE_PARAMS_META = { "openai/fileParams": ["file"] };

type Source = {
  file?: FileParam;
  filename?: string;
  contentBase64?: string;
};

function nameFromUrl(url: string) {
  const last = new URL(url).pathname.split("/").filter(Boolean).pop();
  return last ? decodeURIComponent(last) : undefined;
}

/** Checks what the person sent and returns the body fields for the API. */
function fileFields({ file, filename, contentBase64 }: Source) {
  if ((file === undefined) === (contentBase64 === undefined)) {
    throw new Error(
      "Send exactly one of file and contentBase64. Nothing was stored.",
    );
  }
  if (contentBase64 !== undefined) {
    if (!filename) {
      throw new Error("Send filename with contentBase64. Nothing was stored.");
    }
    if (contentBase64.length > MAX_FILE_BASE64) {
      throw new Error(
        `The file is too large. One call can send at most ${MAX_FILE_BYTES.toLocaleString("en-US")} bytes. Nothing was stored.`,
      );
    }
    return { filename, contentBase64 };
  }
  const name =
    file?.file_name ?? filename ?? nameFromUrl(file?.download_url ?? "");
  if (!name) {
    throw new Error("The file has no name: send filename. Nothing was stored.");
  }
  return { filename: name, downloadUrl: file?.download_url };
}

export type StoredTaskFile = { markup: string } & Record<string, unknown>;

export async function attachTaskFile(
  client: ToolClient,
  args: Source & {
    taskId: string;
    surface: "attachment" | "comment";
    idempotencyKey: string;
    sourceClient?: string;
  },
) {
  const fields = fileFields(args);
  return client.json<StoredTaskFile>(
    `/api/task/attachments/${encodeURIComponent(args.taskId)}`,
    {
      method: "POST",
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      body: JSON.stringify({
        ...fields,
        surface: args.surface,
        idempotencyKey: args.idempotencyKey,
        sourceClient: args.sourceClient,
      }),
    },
  );
}

/** Checks a comment's file before anything is uploaded. */
export function checkCommentFile(args: Source) {
  fileFields(args);
}

export function mentionTags(userIds: readonly string[] | undefined) {
  return [...new Set(userIds ?? [])]
    .map((id) => `<kaneo-mention id="${id}" label=""></kaneo-mention>`)
    .join(" ");
}

/** A picture goes back as image content, any other file as a resource blob. */
export function attachmentBytesResult(
  taskId: string,
  assetId: string,
  data: {
    filename: string;
    mimeType: string;
    size: number;
    contentBase64: string;
  },
): CallToolResult {
  const note = {
    type: "text" as const,
    text: JSON.stringify({
      filename: data.filename,
      mimeType: data.mimeType,
      size: data.size,
    }),
  };
  if (data.mimeType.startsWith("image/")) {
    return {
      content: [
        note,
        { type: "image", data: data.contentBase64, mimeType: data.mimeType },
      ],
      isError: false,
    };
  }
  return {
    content: [
      note,
      {
        type: "resource",
        resource: {
          uri: `kaneo-attachment://${taskId}/${assetId}`,
          mimeType: data.mimeType,
          blob: data.contentBase64,
        },
      },
    ],
    isError: false,
  };
}
