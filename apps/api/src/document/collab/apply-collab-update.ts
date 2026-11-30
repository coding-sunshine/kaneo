import { eq } from "drizzle-orm";
import * as Y from "yjs";
import db from "../../database";
import { documentCollabStateTable } from "../../database/schema";
import { ApiError } from "../../errors/api-error";
import { loadDocument } from "../controllers/load-document";
import { tellReaders } from "../reader-hint";
import { assertCoeditingOn } from "./coediting-config";
import { COMPACT_EVERY, compactState, maxStateBytes } from "./collab-limits";
import { readUpdate, toBase64 } from "./yjs-update";

// Updates merged since the last compaction, per document, on this instance.
// Lost on restart, which only delays a compaction: the size cap compacts too.
const sinceCompaction = new Map<string, number>();
const TRACK_AT_MOST = 10_000;

// Merged into the stored state under a row lock, so concurrent updates from
// several editors all land; Yjs makes the order irrelevant.
export async function applyCollabUpdate(
  workspaceId: string,
  documentId: string,
  userId: string,
  body: { update: string },
) {
  assertCoeditingOn();
  await loadDocument(workspaceId, documentId, userId, { need: "edit" });
  const update = readUpdate(body.update);
  const merged = (sinceCompaction.get(documentId) ?? 0) + 1;
  const compacted = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ state: documentCollabStateTable.state })
      .from(documentCollabStateTable)
      .where(eq(documentCollabStateTable.documentId, documentId))
      .for("update");
    if (!row) {
      throw new ApiError(409, {
        code: "COEDIT_NOT_SEEDED",
        message: "This document has no co-editing state yet: seed it first",
      });
    }
    const max = maxStateBytes();
    let state = Y.mergeUpdates([row.state, update]);
    const compact = merged >= COMPACT_EVERY || state.length > max;
    if (compact) state = compactState(state);
    if (state.length > max) {
      throw new ApiError(413, {
        code: "COEDIT_TOO_LARGE",
        message: `This change would make the document's live state larger than ${max} bytes. Remove content, or split the document.`,
      });
    }
    await tx
      .update(documentCollabStateTable)
      .set({ state: Buffer.from(state), updatedAt: new Date() })
      .where(eq(documentCollabStateTable.documentId, documentId));
    return compact;
  });
  if (compacted) sinceCompaction.delete(documentId);
  else {
    if (sinceCompaction.size >= TRACK_AT_MOST) sinceCompaction.clear();
    sinceCompaction.set(documentId, merged);
  }
  // The sender's other tabs need it too; Yjs ignores what a doc already has.
  await tellReaders({
    workspaceId,
    documentId,
    message: {
      type: "DOCUMENT_COLLAB_UPDATE",
      workspaceId,
      documentId,
      update: toBase64(update),
    },
  });
  return { applied: true };
}
