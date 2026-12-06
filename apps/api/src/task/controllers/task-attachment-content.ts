import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { assetTable, taskTable } from "../../database/schema";
import { hideClosedTeams } from "../../project-access/hide-closed-teams";
import { assetText } from "../../scheduler/file-text";
import { getPrivateObject } from "../../storage/s3";
import { notDraft } from "./task-attachments";

export const ATTACHMENT_TEXT_WINDOW = 100_000;
export const ATTACHMENT_BYTE_CAP = 700_000;

/**
 * fromTask() refuses a closed team with 403, which confirms the task is there.
 * Answer 404 first, the same as a task that does not exist.
 */
export async function hideTaskIfClosed(taskId: string, userId: string) {
  const [task] = await db
    .select({ projectId: taskTable.projectId })
    .from(taskTable)
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!task) return;
  await hideClosedTeams(
    userId,
    task.projectId,
    () => new HTTPException(404, { message: "Task not found" }),
  );
}

export function attachmentTextWindow(text: string, textFrom = 0) {
  const from = textFrom;
  const slice = text.slice(from, from + ATTACHMENT_TEXT_WINDOW);
  const to = from + slice.length;
  return {
    text: slice,
    from,
    to,
    total: text.length,
    truncated: to < text.length,
  };
}

export async function getTaskAttachmentContent(
  taskId: string,
  assetId: string,
  query: { as: "text" | "bytes"; textFrom?: number },
) {
  const [asset] = await db
    .select({
      filename: assetTable.filename,
      mimeType: assetTable.mimeType,
      size: assetTable.size,
      objectKey: assetTable.objectKey,
    })
    .from(assetTable)
    .where(
      and(eq(assetTable.id, assetId), eq(assetTable.taskId, taskId), notDraft),
    )
    .limit(1);
  if (!asset) {
    throw new HTTPException(404, { message: "Attachment not found" });
  }

  if (query.as === "bytes") {
    if (asset.size > ATTACHMENT_BYTE_CAP) {
      throw new HTTPException(413, {
        message: "Attachment is too large to return as bytes",
      });
    }
    const stored = await getPrivateObject(asset.objectKey);
    const bytes = Buffer.from(
      await new Response(stored.body as BodyInit).arrayBuffer(),
    );
    return {
      filename: asset.filename,
      mimeType: asset.mimeType,
      size: asset.size,
      contentBase64: bytes.toString("base64"),
    };
  }

  const kept = await assetText(assetId);
  return attachmentTextWindow(kept?.text ?? "", query.textFrom ?? 0);
}
