import type { EvalCaseFile } from "./types";

// What search does today: every-word, prefix, any-word fill, short ids, files.
const core: EvalCaseFile = {
  feature: "core",
  live: true,
  minRecallAt5: 1,
  minMrr: 0.94,
  cases: [
    { query: "invoice export", as: "owner", expect: ["invoiceExport"] },
    {
      query: "checkout",
      as: "owner",
      expect: ["checkoutBug", "checkoutRedesign"],
    },
    { query: "deplo", as: "owner", expect: ["deployPipeline"] },
    { query: "ENG-3", as: "owner", expect: ["checkoutRedesign"] },
    { query: "onboarding handbook", as: "owner", expect: ["docOnboarding"] },
    { query: "rollback plan", as: "owner", expect: ["commentRollback"] },
    { query: "standup moved", as: "owner", expect: ["msgStandup"] },
    {
      query: "warranty clause",
      as: "owner",
      expect: ["contractReview"],
    },
    {
      query: "secret roadmap",
      as: "restricted",
      expect: ["publicRoadmap"],
      mustNotInclude: [
        "secretRoadmap",
        "docTeamSecret",
        "docPrivate",
        "commentSecret",
      ],
    },
    {
      query: "contract renewal negotiation",
      as: "owner",
      opts: { forAi: true },
      expect: [],
      mustNotInclude: ["msgNoAi"],
    },
  ],
};

export default core;
