import { and, asc, eq, isNotNull, isNull, or } from "drizzle-orm";
import db from "../database";
import { assetTable, documentTable, fileTextTable } from "../database/schema";
import { getPrivateObject } from "../storage/s3";
import { notDraft } from "../task/controllers/task-attachments";
import { retryLater } from "./retry-later";
import { fileKind, readFileText } from "./task-file-text";

const PER_TICK = 20;
// A larger file is not read: its words would not fit a search anyway.
export const MAX_READ_BYTES = 25_000_000;
// What is kept of one file's words.
export const MAX_KEPT_CHARS = 1_000_000;

export const fileTextRetry = retryLater(60 * 60_000);

type Asset = {
  id: string;
  workspaceId: string;
  objectKey: string;
  filename: string;
  mimeType: string;
  size: number;
};
export type FileTextStatus =
  | "read"
  | "empty"
  | "unsupported"
  | "too_large"
  | "unparsed";

const assetColumns = {
  id: assetTable.id,
  workspaceId: assetTable.workspaceId,
  objectKey: assetTable.objectKey,
  filename: assetTable.filename,
  mimeType: assetTable.mimeType,
  size: assetTable.size,
};

/**
 * The words of a stored file, read here on the server with no model: plain
 * text, HTML, PDF, Word and archives of those. A picture, and a scan with no
 * text layer, have no words to read this way.
 */
async function wordsOf(
  asset: Asset,
): Promise<{ status: FileTextStatus; text: string }> {
  const kind = fileKind(asset.filename, asset.mimeType);
  if (!kind || kind === "image") return { status: "unsupported", text: "" };
  if (asset.size > MAX_READ_BYTES) return { status: "too_large", text: "" };
  const { body } = await getPrivateObject(asset.objectKey);
  const bytes = new Uint8Array(
    await new Response(body as BodyInit).arrayBuffer(),
  );
  let text: string;
  try {
    text = await readFileText(kind, bytes, asset.filename);
  } catch (error) {
    return {
      status: error instanceof RangeError ? "too_large" : "unparsed",
      text: "",
    };
  }
  // Postgres text takes no NUL character.
  const kept = text.replaceAll("\u0000", "").slice(0, MAX_KEPT_CHARS).trim();
  return { status: kept ? "read" : "empty", text: kept };
}

/** Reads one file and keeps its words. Throws when the store does not answer. */
export async function readAssetText(asset: Asset) {
  const read = await wordsOf(asset);
  const values = { ...read, readAt: new Date() };
  await db
    .insert(fileTextTable)
    .values({ assetId: asset.id, workspaceId: asset.workspaceId, ...values })
    .onConflictDoUpdate({ target: fileTextTable.assetId, set: values });
  return read;
}

/** The kept words of a file, read now when they were not read yet. */
export async function assetText(assetId: string) {
  const [kept] = await db
    .select({ status: fileTextTable.status, text: fileTextTable.text })
    .from(fileTextTable)
    .where(eq(fileTextTable.assetId, assetId));
  if (kept) return kept as { status: FileTextStatus; text: string };
  const [asset] = await db
    .select(assetColumns)
    .from(assetTable)
    .where(eq(assetTable.id, assetId));
  return asset ? readAssetText(asset) : null;
}

/**
 * Reads the words of files that were not read yet, oldest first, a few per
 * run: files on issues and files in documents that are not in the trash. A
 * file whose store does not answer waits an hour. Costs no model call.
 */
export async function readFileTexts(): Promise<{
  read: number;
  degraded: boolean;
}> {
  // A run that outlasts its minute is not joined by the next one: two runs
  // would read the same files and hold twice the memory.
  if (running) return { read: 0, degraded: false };
  running = true;
  try {
    return await readWaitingFiles();
  } finally {
    running = false;
  }
}

let running = false;

async function readWaitingFiles() {
  const waiting = await db
    .select(assetColumns)
    .from(assetTable)
    .leftJoin(fileTextTable, eq(fileTextTable.assetId, assetTable.id))
    .leftJoin(documentTable, eq(documentTable.id, assetTable.documentId))
    .where(
      and(
        isNull(fileTextTable.assetId),
        or(
          and(isNotNull(assetTable.taskId), notDraft),
          and(
            isNotNull(assetTable.documentId),
            isNull(documentTable.deletedAt),
          ),
        ),
      ),
    )
    .orderBy(asc(assetTable.createdAt), asc(assetTable.id))
    // Room for the files that wait after a failure.
    .limit(PER_TICK * 5);
  let read = 0;
  let degraded = false;
  for (const asset of waiting) {
    if (read >= PER_TICK) break;
    if (fileTextRetry.waiting(asset.id)) continue;
    try {
      await readAssetText(asset);
      read += 1;
    } catch (error) {
      fileTextRetry.failed(asset.id);
      degraded = true;
      console.error(`Reading the words of file ${asset.id} failed`, error);
    }
  }
  return { read, degraded };
}
