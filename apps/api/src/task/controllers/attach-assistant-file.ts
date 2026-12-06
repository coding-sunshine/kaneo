import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { assetTable, projectTable, taskTable } from "../../database/schema";
import { documentFileLine } from "../../document/controllers/file-line";
import { documentFileContentType } from "../../document/file-types";
import { MAX_CHAT_FILE_BYTES } from "../../document/schema";
import { publishEvent } from "../../events";
import { destinationFetch } from "../../import/destination-fetch";
import { createGuardedFetch } from "../../import/guarded-fetch";
import { queueStorageCleanup } from "../../storage/cleanup-queue";
import {
  assertStorageConfigured,
  isImageContentType,
  putTaskFile,
  taskFileObjectKey,
  validateTaskAssetUploadInput,
} from "../../storage/s3";
import {
  Base64FileError,
  decodeBase64File,
} from "../../utils/decode-base64-file";

// An assistant sends bytes in the call (base64, up to the chat file cap) or
// names an https URL the API downloads: 25 MB inside a minute.
const MAX_DOWNLOAD_BYTES = 25_000_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const notConfigured = "File uploads are not configured on this instance.";

export type AssistantFileBody = {
  filename: string;
  contentBase64?: string;
  downloadUrl?: string;
  surface: "attachment" | "comment";
  idempotencyKey: string;
  // Accepted so the assistant can name itself; the asset table has no column
  // for it yet, so it is not recorded.
  sourceClient?: "claude" | "chatgpt";
};

type StoredAsset = typeof assetTable.$inferSelect;

function decode(contentBase64: string) {
  try {
    return decodeBase64File(contentBase64, {
      maxBytes: MAX_CHAT_FILE_BYTES,
      label: "A file sent from an assistant",
    });
  } catch (error) {
    if (error instanceof Base64FileError) {
      throw new HTTPException(error.kind === "oversize" ? 413 : 400, {
        message: error.message,
      });
    }
    throw error;
  }
}

class PlainHttpError extends Error {}

// The guarded fetch follows redirects itself and allows plain http, so every
// hop is checked here, just before it is sent.
const httpsOnlyFetch: typeof destinationFetch = (input, init) => {
  if (new URL(String(input)).protocol !== "https:") {
    throw new PlainHttpError("The download left https.");
  }
  return destinationFetch(input, init);
};

async function download(downloadUrl: string) {
  let parsed: URL;
  try {
    parsed = new URL(downloadUrl);
  } catch {
    throw new HTTPException(400, { message: "Enter a valid download URL." });
  }
  // The guarded fetch still allows plain http; an assistant's file may only
  // come over https.
  if (parsed.protocol !== "https:") {
    throw new HTTPException(400, {
      message: "The download URL must use https.",
    });
  }

  const controller = new AbortController();
  const guard = createGuardedFetch("File download", {
    cancelSignal: controller.signal,
    baseFetch: httpsOnlyFetch,
  });
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
    const response = await guard.fetch(parsed.href, {
      signal: controller.signal,
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new HTTPException(502, {
        message: `The download answered with status ${response.status}.`,
      });
    }
    const declared = Number(response.headers.get("content-length"));
    if (declared > MAX_DOWNLOAD_BYTES) {
      void response.body?.cancel().catch(() => {});
      throw new HTTPException(413, {
        message: `A downloaded file can be at most ${MAX_DOWNLOAD_BYTES.toLocaleString("en-US")} bytes.`,
      });
    }
    const reader = response.body?.getReader();
    if (!reader) {
      throw new HTTPException(502, { message: "The download had no body." });
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_DOWNLOAD_BYTES) {
        void reader.cancel().catch(() => {});
        throw new HTTPException(413, {
          message: `A downloaded file can be at most ${MAX_DOWNLOAD_BYTES.toLocaleString("en-US")} bytes.`,
        });
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    if (error instanceof PlainHttpError) {
      throw new HTTPException(400, {
        message: "The download URL must use https, also after a redirect.",
      });
    }
    if (guard.failure()?.kind === "destination") {
      throw new HTTPException(400, {
        message: "That download URL is not allowed.",
      });
    }
    if (controller.signal.aborted) {
      throw new HTTPException(504, { message: "The download took too long." });
    }
    throw new HTTPException(502, {
      message: "The file could not be downloaded.",
    });
  } finally {
    clearTimeout(timer);
  }
}

function responseFor(asset: StoredAsset, apiBaseUrl: string) {
  const url = `${apiBaseUrl}/asset/${asset.id}`;
  return {
    id: asset.id,
    filename: asset.filename,
    mimeType: asset.mimeType,
    size: asset.size,
    url,
    markup: documentFileLine({
      url,
      filename: asset.filename,
      contentType: asset.mimeType,
      size: asset.size,
    }),
  };
}

/**
 * Stores a file an assistant sends for a task. A repeated call with the same
 * idempotency key answers with the file the first call stored.
 */
export async function attachAssistantFile({
  taskId,
  userId,
  body,
  apiBaseUrl,
}: {
  taskId: string;
  userId: string;
  body: AssistantFileBody;
  apiBaseUrl: string;
}) {
  const [task] = await db
    .select({
      id: taskTable.id,
      title: taskTable.title,
      status: taskTable.status,
      projectId: taskTable.projectId,
      workspaceId: projectTable.workspaceId,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(taskTable.projectId, projectTable.id))
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!task) {
    throw new HTTPException(404, { message: "Task not found" });
  }

  const contentType = documentFileContentType(body.filename);
  if (!contentType) {
    throw new HTTPException(415, {
      message: "This kind of file cannot be attached to a task.",
    });
  }

  const context = {
    workspaceId: task.workspaceId,
    projectId: task.projectId,
    taskId: task.id,
    surface: body.surface,
    userId,
    idempotencyKey: body.idempotencyKey,
  };
  const key = taskFileObjectKey({ ...context, filename: body.filename });

  // A retry with a key that stored before finds the first file and is done.
  const [existing] = await db
    .select()
    .from(assetTable)
    .where(eq(assetTable.objectKey, key))
    .limit(1);
  if (existing) {
    return responseFor(existing, apiBaseUrl);
  }

  let bytes: Buffer;
  if (body.contentBase64 !== undefined) {
    bytes = decode(body.contentBase64);
  } else if (body.downloadUrl !== undefined) {
    bytes = await download(body.downloadUrl);
  } else {
    throw new HTTPException(400, {
      message: "Send exactly one of contentBase64 and downloadUrl.",
    });
  }

  try {
    validateTaskAssetUploadInput(contentType, bytes.byteLength);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid file";
    throw new HTTPException(message.startsWith("Upload exceeds") ? 413 : 400, {
      message,
    });
  }

  try {
    assertStorageConfigured();
  } catch (error) {
    console.warn(
      `A file for a task was refused: ${error instanceof Error ? error.message : notConfigured}`,
    );
    throw new HTTPException(503, { message: notConfigured });
  }

  try {
    await putTaskFile({
      ...context,
      filename: body.filename,
      contentType,
      body: bytes,
    });
  } catch {
    throw new HTTPException(503, { message: "The file could not be stored." });
  }

  let asset: StoredAsset;
  try {
    const [inserted] = await db
      .insert(assetTable)
      .values({
        workspaceId: task.workspaceId,
        projectId: task.projectId,
        taskId: task.id,
        objectKey: key,
        filename: body.filename,
        mimeType: contentType,
        size: bytes.byteLength,
        kind: isImageContentType(contentType) ? "image" : "attachment",
        surface: body.surface,
        createdBy: userId,
      })
      .onConflictDoNothing({ target: assetTable.objectKey })
      .returning();
    if (inserted) {
      asset = inserted;
    } else {
      // A same-key call that raced this one made the row first; answer with it.
      const [row] = await db
        .select()
        .from(assetTable)
        .where(eq(assetTable.objectKey, key))
        .limit(1);
      if (!row) throw new Error("The file was not saved");
      return responseFor(row, apiBaseUrl);
    }
  } catch (error) {
    // No row points at the object, so nothing else would ever remove it.
    await queueStorageCleanup(db, [key]);
    throw error;
  }

  await publishEvent("task.updated", {
    taskId: task.id,
    projectId: task.projectId,
    title: task.title,
    status: task.status,
    userId,
  });

  return responseFor(asset, apiBaseUrl);
}
