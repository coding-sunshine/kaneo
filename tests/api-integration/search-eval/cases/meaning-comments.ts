import type { EvalCaseFile } from "./types";

// Comments and document comments found by meaning.
const meaningComments: EvalCaseFile = {
  feature: "meaning-comments",
  live: true,
  minRecallAt5: 1,
  minMrr: 0.5,
  cases: [
    {
      query: "reasons for the outage",
      as: "owner",
      opts: { meaning: true },
      expect: ["commentWentDown"],
    },
    {
      query: "what broke overnight",
      as: "owner",
      opts: { meaning: true },
      expect: ["commentWentDown"],
    },
    {
      query: "layoff numbers confidential sheet",
      as: "restricted",
      opts: { meaning: true },
      expect: [],
      mustNotInclude: ["commentSecret"],
    },
  ],
};

export default meaningComments;
