import { HTTPException } from "hono/http-exception";
import { aiFeatureOn } from "../agent/ai-features/ai-features";
import { assertWithinBudget } from "../agent/budget";
import { answerFrom, type Found } from "../semantic-search/semantic-search";
import globalSearch from "./controllers/global-search";
import type { SearchResult } from "./search-result";

const TOP = 8;
// Enough candidates that some can be dropped (projects, people, ...) and 8 remain.
const CANDIDATES = 24;

type Reader = Parameters<typeof answerFrom>[0];

/** A search hit as the text the model reads; kinds that cannot be cited are left out. */
function toFound(result: SearchResult): Found[number] | null {
  const body = result.snippet ?? result.content ?? result.description ?? "";
  const text = result.title ? `${result.title}\n${body}` : body;
  switch (result.type) {
    case "task":
    case "document":
      return { kind: result.type, id: result.id, text };
    case "comment":
      // `Found` is typed for the default chunk kinds; the answer step and
      // `resolveCitations` handle comments too.
      return {
        kind: "comment",
        id: result.id,
        text,
      } as unknown as Found[number];
    case "message":
      return result.channelId
        ? {
            kind: "message",
            id: result.id,
            text: result.content ?? body,
            channelId: result.channelId,
            channelName: result.title,
          }
        : null;
    default:
      return null;
  }
}

/**
 * Answers a question from the top search results the reader can open. Off
 * unless an admin turned on search answers; the budget is checked before the
 * search embeds the question or the model reads anything.
 */
export async function searchAsk(
  reader: Reader,
  question: string,
  userEmail?: string,
) {
  if (!(await aiFeatureOn(reader.workspaceId, "searchAnswer")))
    throw new HTTPException(403, {
      message: "Search answers are off for this workspace",
    });
  await assertWithinBudget(reader.workspaceId, reader.userId);
  const { results } = await globalSearch({
    query: question,
    userId: reader.userId,
    userEmail,
    workspaceId: reader.workspaceId,
    type: "all",
    limit: CANDIDATES,
    meaning: true,
    // The answer step is the one model call here.
    rerank: false,
    // Channels marked no AI never reach the model.
    forAi: true,
  });
  const found = results
    .flatMap((result) => toFound(result) ?? [])
    .slice(0, TOP);
  return answerFrom(reader, question, found, "search-ask");
}
