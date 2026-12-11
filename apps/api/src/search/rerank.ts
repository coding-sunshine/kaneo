import type { SearchResult } from "./search-result";

export const RERANK_TOP = 30;
const SNIPPET_CHARS = 300;
const DEFAULT_TIMEOUT_MS = 2500;

export type RerankCompletion = {
  text: string;
  promptTokens: number;
  completionTokens: number;
};

export type RerankDeps = {
  enabled: boolean;
  /** Throws when the caller may not spend more. */
  assertBudget: () => Promise<void>;
  complete: (input: {
    system: string;
    prompt: string;
    signal: AbortSignal;
  }) => Promise<RerankCompletion>;
  recordUsage: (usage: {
    promptTokens: number;
    completionTokens: number;
  }) => Promise<void>;
  timeoutMs?: number;
};

const SYSTEM =
  'Rank search results by how well they answer the query. Reply with JSON only: {"ids":["<id>", ...]} best first. Use only ids from the list.';

const clip = (text: string | undefined) =>
  (text ?? "").replace(/\s+/g, " ").trim().slice(0, SNIPPET_CHARS);

function parseIds(text: string): string[] | null {
  const body = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  try {
    const parsed: unknown = JSON.parse(body);
    const ids = (parsed as { ids?: unknown } | null)?.ids;
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string"))
      return null;
    return ids;
  } catch {
    return null;
  }
}

// Logs carry the reason only: no query, titles or model output.
const warn = (reason: string) =>
  console.warn(`[search] rerank skipped: ${reason}`);

/**
 * Asks a model to reorder the top 30 results. Ids it returns that were not
 * sent are dropped; sent ids it left out keep their order after the returned
 * ones. Disabled, over budget, slow or unparseable: `results` comes back as is.
 */
export async function rerankTop(
  results: SearchResult[],
  query: string,
  deps: RerankDeps,
): Promise<SearchResult[]> {
  if (!deps.enabled || results.length < 2) return results;
  const head = results.slice(0, RERANK_TOP);
  const tail = results.slice(RERANK_TOP);
  const controller = new AbortController();
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await deps.assertBudget();
    const prompt = JSON.stringify({
      query,
      results: head.map((r) => ({
        id: r.id,
        title: r.title,
        snippet: clip(r.snippet ?? r.description ?? r.content),
      })),
    });
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("timeout"));
      }, timeoutMs);
    });
    const done = await Promise.race([
      deps.complete({ system: SYSTEM, prompt, signal: controller.signal }),
      timeout,
    ]);
    await deps
      .recordUsage({
        promptTokens: done.promptTokens,
        completionTokens: done.completionTokens,
      })
      .catch(() => warn("usage not recorded"));
    const ordered = parseIds(done.text);
    if (!ordered) {
      warn("unreadable output");
      return results;
    }
    const byId = new Map(head.map((r) => [r.id, r]));
    const picked: SearchResult[] = [];
    for (const id of ordered) {
      const hit = byId.get(id);
      if (!hit) continue;
      byId.delete(id);
      picked.push(hit);
    }
    const rest = head.filter((r) => byId.has(r.id));
    return [...picked, ...rest, ...tail];
  } catch (error) {
    warn(
      error instanceof Error && error.message === "timeout"
        ? "timeout"
        : "error",
    );
    return results;
  } finally {
    clearTimeout(timer);
  }
}
