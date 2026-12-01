import type { TopicTaskStatement } from "@/fetchers/topic/task-statements";
import { issueKey } from "./issue-key";

export type IndexedFact = {
  fact: TopicTaskStatement;
  key: string;
  text: string;
};

// Lowercased once per fact, so typing in the filter only compares strings.
export const indexFacts = (facts: TopicTaskStatement[]): IndexedFact[] =>
  facts.map((fact) => {
    const key = issueKey(fact.task).toLowerCase();
    return {
      fact,
      key,
      text: [key, fact.task.title, fact.slotName, fact.value]
        .join("\n")
        .toLowerCase(),
    };
  });

// A query shaped like an issue key (ENG-97) means that issue only, so ENG-970
// does not match. Anything else matches the key, title, slot name or value.
const keyShape = /^[a-z][a-z0-9]*-\d+$/;

export function matchFacts(facts: IndexedFact[], query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return facts.map((row) => row.fact);
  const keyOnly = keyShape.test(q);
  return facts
    .filter((row) => (keyOnly ? row.key === q : row.text.includes(q)))
    .map((row) => row.fact);
}
