import { subscribeToEvent } from "../events";
import { findDocumentReaders } from "../ws/link-change-recipients";

// Live hints come every 50 ms per editor; who may open the document changes
// rarely. The audience is kept this long, or until an access change drops it.
export const READER_TTL_MS = 5_000;
const KEEP_AT_MOST = 1_000;

type Entry = { workspaceId: string; at: number; userIds: Promise<string[]> };
const cache = new Map<string, Entry>();

/** The members who may open the document, looked up at most once per TTL. */
export function readersOf(workspaceId: string, documentId: string) {
  const now = Date.now();
  const kept = cache.get(documentId);
  if (kept && kept.workspaceId === workspaceId && now - kept.at < READER_TTL_MS)
    return kept.userIds;
  listenForAccessChanges();
  if (cache.size >= KEEP_AT_MOST)
    for (const [id, entry] of cache)
      if (now - entry.at >= READER_TTL_MS) cache.delete(id);
  // Concurrent hints share the one lookup in flight.
  const userIds = findDocumentReaders(workspaceId, [documentId]).then(
    ([readers]) => readers?.userIds ?? [],
  );
  const entry = { workspaceId, at: now, userIds };
  cache.set(documentId, entry);
  userIds.catch(() => {
    if (cache.get(documentId) === entry) cache.delete(documentId);
  });
  return userIds;
}

/** Drops kept audiences: one document's, or every one in a workspace. */
export function forgetReaders(
  target: { documentId: string } | { workspaceId: string },
) {
  if ("documentId" in target) {
    cache.delete(target.documentId);
    return;
  }
  for (const [id, entry] of cache)
    if (entry.workspaceId === target.workspaceId) cache.delete(id);
}

// Access changes that already publish an event drop the kept audiences at
// once (synchronously, before the next hint is delivered). Share and location
// changes publish none: the TTL bounds them. Registered with the first entry,
// since nothing is kept before it.
let listening = false;
function listenForAccessChanges() {
  if (listening) return;
  listening = true;
  for (const event of [
    "project_members.updated",
    "project_access.updated",
    "chat.workspace_access_revoked",
    "workspace.archived",
    "workspace.deleted",
  ])
    subscribeToEvent<{ workspaceId?: string }>(
      event,
      async ({ workspaceId }) => {
        if (workspaceId) forgetReaders({ workspaceId });
      },
    );
  // An issue the document is shared with lets its people view it.
  subscribeToEvent<{ documentIds?: string[] }>(
    "task_document.links_changed",
    async ({ documentIds }) => {
      for (const documentId of documentIds ?? []) forgetReaders({ documentId });
    },
  );
}
