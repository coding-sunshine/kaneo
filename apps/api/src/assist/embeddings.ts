import { recordUsage } from "../agent/usage";
import {
  assertEmbeddingBudget,
  tokensOf,
} from "../semantic-search/embed-budget";

const DEFAULT_URL = "https://api.openai.com/v1/embeddings";
const DEFAULT_MODEL = "text-embedding-3-small";

/** Where embedding requests go. */
export const embeddingUrl = () => process.env.EMBEDDING_API_URL || DEFAULT_URL;

/** Semantic search is on when the server has an embedding key. */
export const isSemanticSearchEnabled = () =>
  Boolean(process.env.EMBEDDING_API_KEY?.trim());

const unit = (vector: number[]) => {
  const length = Math.hypot(...vector);
  return length ? vector.map((value) => value / length) : vector;
};

export type EmbedContext = {
  workspaceId: string;
  userId?: string;
  purpose: "embedding-index" | "embedding-query";
};

/**
 * Embeds texts with the OpenAI-compatible endpoint in EMBEDDING_API_URL, as
 * unit vectors so a dot product is their cosine similarity. The daily caps
 * are checked before the request (EmbeddingCapError, nothing sent) and every
 * request leaves an ai_usage row for the workspace.
 */
export async function embed(
  texts: string[],
  context: EmbedContext,
): Promise<number[][]> {
  if (texts.length === 0) return [];
  await assertEmbeddingBudget(context.workspaceId);
  const model = process.env.EMBEDDING_MODEL || DEFAULT_MODEL;
  const response = await fetch(embeddingUrl(), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.EMBEDDING_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      input: texts,
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok)
    throw new Error(`The embedding request failed (HTTP ${response.status})`);
  const body = (await response.json()) as {
    data?: { index: number; embedding: number[] }[];
    usage?: { total_tokens?: number; prompt_tokens?: number };
  };
  const vectors = [...(body.data ?? [])].sort((a, b) => a.index - b.index);
  if (vectors.length !== texts.length)
    throw new Error("The embedding service returned the wrong count");
  await recordUsage({
    purpose: context.purpose,
    workspaceId: context.workspaceId,
    userId: context.userId,
    model,
    promptTokens: tokensOf(body.usage, texts),
    completionTokens: 0,
    cost: null,
  });
  return vectors.map((row) => unit(row.embedding));
}
