import { assertWithinBudget } from "../agent/budget";
import type { resolveCitations } from "../agent/resolve-citations";
import { embed } from "../assist/embeddings";
import { EmbeddingCapError } from "../semantic-search/embed-budget";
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
  let by: "meaning" | "words" = byMeaning ? "meaning" : "words";
  if (byMeaning) {
    try {
      const [vector] = await embed([question], {
        workspaceId: reader.workspaceId,
        userId: reader.userId,
        purpose: "embedding-query",
      });
      found = vector
        ? await findChunks(reader, vector, { folderId, library: true })
        : [];
    } catch (error) {
      // Over the embedding cap: answer from words only.
      if (!(error instanceof EmbeddingCapError)) throw error;
      found = await keywordChunks(reader, question, { folderId });
      by = "words";
    }
  } else {
    found = await keywordChunks(reader, question, { folderId });
  }
  return {
    by,
    ...(await answerFrom(reader, question, found, "library-ask")),
  };
}
