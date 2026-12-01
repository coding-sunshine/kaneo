import { asc, eq } from "drizzle-orm";
import db from "../database";
import { assetTable } from "../database/schema";
import { loadDocument } from "../document/controllers/load-document";
import { assetText } from "../scheduler/file-text";

// What a preview shows of a long file.
const MAX_SHOWN = 200_000;

/**
 * The words of the file a page holds, for a preview of a file the browser
 * cannot show, such as a Word file. Read now when they were not read yet.
 * Who may open the page may read them.
 */
export async function fileWords(
  workspaceId: string,
  documentId: string,
  userId: string,
) {
  await loadDocument(workspaceId, documentId, userId);
  const [file] = await db
    .select({ id: assetTable.id })
    .from(assetTable)
    .where(eq(assetTable.documentId, documentId))
    .orderBy(asc(assetTable.createdAt))
    .limit(1);
  const kept = file ? await assetText(file.id) : null;
  if (!kept) return { status: "none" as const, text: "", truncated: false };
  return {
    status: kept.status,
    text: kept.text.slice(0, MAX_SHOWN),
    truncated: kept.text.length > MAX_SHOWN,
  };
}
