import { and, asc, eq, not, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { assetTable, taskTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { queueStorageCleanup } from "../../storage/cleanup-queue";

/** Files shown in a task's attachments area: every non-image file, plus anything uploaded there directly. */
export const isAttachment = or(
  eq(assetTable.kind, "attachment"),
  eq(assetTable.surface, "attachment"),
);
export const notDraft = not(sql`${assetTable.surface} like 'draft%'`);

export async function listTaskAttachments(taskId: string) {
  return db
    .select({
      id: assetTable.id,
      filename: assetTable.filename,
      mimeType: assetTable.mimeType,
      size: assetTable.size,
      kind: assetTable.kind,
      surface: assetTable.surface,
      createdBy: assetTable.createdBy,
      createdAt: assetTable.createdAt,
    })
    .from(assetTable)
    .where(and(eq(assetTable.taskId, taskId), isAttachment, notDraft))
    .orderBy(asc(assetTable.createdAt));
}

export async function deleteTaskAttachment(taskId: string, assetId: string) {
  const deleted = await db.transaction(async (tx) => {
    const [asset] = await tx
      .delete(assetTable)
      .where(
        and(
          eq(assetTable.id, assetId),
          eq(assetTable.taskId, taskId),
          isAttachment,
          notDraft,
        ),
      )
      .returning({ id: assetTable.id, objectKey: assetTable.objectKey });
    if (!asset)
      throw new HTTPException(404, { message: "Attachment not found" });
    await queueStorageCleanup(tx, [asset.objectKey]);
    return { id: asset.id };
  });
  const [task] = await db
    .select({ projectId: taskTable.projectId })
    .from(taskTable)
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (task) {
    await publishEvent("task.updated", { taskId, projectId: task.projectId });
  }
  return deleted;
}
