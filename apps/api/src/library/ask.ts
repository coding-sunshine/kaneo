import { assertWithinBudget } from "../agent/budget";
import type { resolveCitations } from "../agent/resolve-citations";
import { embed } from "../assist/embeddings";
import { findChunks } from "../semantic-search/find-chunks";
import { answerFrom, assertFolder } from "../semantic-search/semantic-search";
import { semanticSearchAllowed } from "../semantic-search/workspace-setting";
import { keywordChunks } from "./keyword-chunks";

type Reader = Parameters<typeof resolveCitations>[0];

/**
 * Answers a question from the Library's pages and files the reader can open,
 * with citations; with a folder, from what is under it. Reads by meaning when
 * the workspace turned that on, and by the question's words otherwise, so the
 * bar works either way. `by` says which.
 */
export async function askLibrary(
  reader: Reader,
  question: string,
  folderId?: string,
) {
  if (folderId) await assertFolder(reader, folderId);
  await assertWithinBudget(reader.workspaceId, reader.userId);
  const byMeaning = await semanticSearchAllowed(reader.workspaceId);
  let found: Awaited<ReturnType<typeof findChunks>>;
  if (byMeaning) {
    const [vector] = await embed([question]);
    found = vector
      ? await findChunks(reader, vector, { folderId, library: true })
      : [];
  } else {
    found = await keywordChunks(reader, question, { folderId });
  }
  return {
    by: byMeaning ? ("meaning" as const) : ("words" as const),
    ...(await answerFrom(reader, question, found, "library-ask")),
  };
}
