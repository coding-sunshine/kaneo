import type { EvalCaseFile } from "./types";

const operators: EvalCaseFile = {
  feature: "operators",
  live: true,
  minRecallAt5: 1,
  minMrr: 1,
  cases: [
    { query: "status:done mobile app", as: "owner", expect: ["mobileSplash"] },
    { query: "@me mobile app", as: "owner", expect: ["mobileCrash"] },
    { query: '"mobile app crash"', as: "owner", expect: ["mobileCrash"] },
    { query: "#4", as: "owner", expect: ["deployPipeline"] },
    { query: "ENG-1", as: "owner", expect: ["invoiceExport"] },
    { query: "status:in-progress", as: "owner", expect: ["mobileCrash"] },
    {
      query: "@olive checkout",
      as: "owner",
      expect: [],
    },
    {
      query: "status:to-do secret roadmap",
      as: "restricted",
      expect: ["publicRoadmap"],
      mustNotInclude: ["secretRoadmap", "docTeamSecret"],
    },
  ],
};

export default operators;
