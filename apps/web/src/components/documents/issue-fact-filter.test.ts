import { describe, expect, it } from "vite-plus/test";
import type { TopicTaskStatement } from "@/fetchers/topic/task-statements";
import { indexFacts, matchFacts } from "./issue-fact-filter";

const fact = (
  id: string,
  number: number | null,
  over: Partial<TopicTaskStatement> = {},
): TopicTaskStatement => ({
  id,
  slot: "s1",
  slotName: "Owner",
  value: "Darryl",
  quote: "Darryl owns it",
  task: {
    id: `t-${id}`,
    title: `Issue ${id}`,
    number,
    projectId: "p1",
    projectSlug: "eng",
  },
  file: null,
  onTopic: false,
  dismissed: false,
  ...over,
});

const facts = indexFacts([
  fact("a", 97),
  fact("b", 970, { slotName: "Venue", value: "Harbour Hall" }),
  fact("c", 9, { task: { ...fact("c", 9).task, title: "Budget review" } }),
  fact("d", null, { slotName: "Deadline", value: "5 March" }),
]);
const ids = (query: string) => matchFacts(facts, query).map((row) => row.id);

describe("matchFacts", () => {
  it("keeps every fact for an empty or blank query", () => {
    expect(ids("")).toEqual(["a", "b", "c", "d"]);
    expect(ids("   ")).toEqual(["a", "b", "c", "d"]);
  });

  it("matches an issue key exactly, so ENG-97 leaves out ENG-970 and ENG-9", () => {
    expect(ids("ENG-97")).toEqual(["a"]);
    expect(ids("eng-97")).toEqual(["a"]);
    expect(ids(" ENG-970 ")).toEqual(["b"]);
    expect(ids("ENG-9")).toEqual(["c"]);
  });

  it("matches title, slot name and value case-insensitively", () => {
    expect(ids("budget")).toEqual(["c"]);
    expect(ids("VENUE")).toEqual(["b"]);
    expect(ids("harbour")).toEqual(["b"]);
    expect(ids("darryl")).toEqual(["a", "c"]);
    expect(ids("eng")).toEqual(["a", "b", "c", "d"]);
    expect(ids("nothing like this")).toEqual([]);
  });
});
