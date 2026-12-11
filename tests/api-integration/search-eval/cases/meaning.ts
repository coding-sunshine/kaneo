import type { EvalCaseFile } from "./types";

// Search by meaning on tasks and documents, short and long queries, with mocked concept vectors. Live.
const meaning: EvalCaseFile = {
  feature: "meaning",
  live: true,
  minRecallAt5: 1,
  minMrr: 0.8,
  cases: [
    {
      query: "what caused the outage",
      as: "owner",
      opts: { meaning: true },
      expect: ["outageReport", "docPostmortem"],
    },
    {
      query: "customer was charged twice",
      as: "owner",
      opts: { meaning: true },
      expect: ["billingIssue"],
    },
    {
      query: "who are we recruiting",
      as: "owner",
      opts: { meaning: true },
      expect: ["docRecruiting"],
    },
    {
      query: "payment problem for a customer",
      as: "owner",
      opts: { meaning: true },
      expect: ["billingIssue"],
    },
    {
      // One word: meaning joins in at half weight.
      query: "outage",
      as: "owner",
      opts: { meaning: true },
      expect: ["outageReport", "docPostmortem"],
    },
    {
      query: "why the site broke",
      as: "restricted",
      opts: { meaning: true },
      expect: ["outageReport"],
      mustNotInclude: ["docPrivate", "docTeamSecret", "secretRoadmap"],
    },
  ],
};

export default meaning;
