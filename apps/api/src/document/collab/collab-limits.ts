import * as Y from "yjs";

// The stored state is rewritten as one full encode of the merged document
// every this many updates, which drops what deleted text still held.
export const COMPACT_EVERY = 100;

const MAX_BYTES_ENV = "DOCUMENT_COEDITING_MAX_BYTES";
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

/** The largest state a document may store. Read per call so tests can lower it. */
export function maxStateBytes() {
  const set = Number(process.env[MAX_BYTES_ENV]);
  return Number.isInteger(set) && set > 0 ? set : DEFAULT_MAX_BYTES;
}

/**
 * The state as one full encode: deleted text is garbage-collected. Updates
 * still waiting for an earlier one are kept in it.
 */
export function compactState(state: Uint8Array) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  const compacted = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return compacted;
}
