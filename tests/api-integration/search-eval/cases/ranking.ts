import type { EvalCaseFile } from "./types";

const ranking: EvalCaseFile = {
  feature: "ranking",
  live: true,
  minRecallAt5: 1,
  minMrr: 0.87,
  cases: [
    // An open task outranks a finished one with the same words.
    {
      query: "mobile app",
      as: "owner",
      opts: { type: "tasks" },
      expect: ["mobileCrash"],
    },
    // A task key stays first.
    { query: "ENG-2", as: "owner", expect: ["checkoutBug"] },
    // A title match beats a body-only match.
    {
      query: "checkout",
      as: "owner",
      opts: { type: "tasks" },
      expect: ["checkoutBug"],
    },
    {
      query: "roadmap planning",
      as: "restricted",
      expect: ["publicRoadmap"],
      mustNotInclude: ["secretRoadmap"],
    },
  ],
};

export default ranking;
