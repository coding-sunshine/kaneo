import { aiFeatureOn } from "../agent/ai-features/ai-features";
import { assertWithinBudget } from "../agent/budget";
import { isAgentEnabled } from "../agent/openrouter";
import { runModel } from "../assist/run-model";
import type { RerankDeps } from "./rerank";

/**
 * The real services behind `rerankTop`. Off unless an admin turned on search
 * reranking for the workspace and the server has a model; nothing is called
 * while off. `runModel` checks the budget again and records the tokens, also
 * for a reply that arrives after `rerankTop` gave up waiting, so the
 * recording step here does nothing.
 */
export async function rerankDeps(
  workspaceId: string,
  userId: string,
): Promise<RerankDeps> {
  const enabled =
    isAgentEnabled() && (await aiFeatureOn(workspaceId, "searchRerank"));
  const meter = { workspaceId, userId, purpose: "search-rerank" };
  return {
    enabled,
    assertBudget: () => assertWithinBudget(workspaceId, userId),
    complete: async ({ system, prompt, signal }) => {
      const done = await runModel(
        meter,
        [
          { role: "system", content: system },
          { role: "user", content: prompt },
        ],
        signal,
      );
      return {
        text: done.content,
        promptTokens: done.promptTokens,
        completionTokens: done.completionTokens,
      };
    },
    recordUsage: async () => {},
  };
}
