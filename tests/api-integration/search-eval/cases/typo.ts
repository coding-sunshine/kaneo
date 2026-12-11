import type { EvalCaseFile } from "./types";

// Trigram typo matching (`search-stem-typo`).
const typo: EvalCaseFile = {
  feature: "typo",
  live: true,
  minRecallAt5: 1,
  minMrr: 0.8,
  cases: [
    {
      query: "chekout",
      as: "owner",
      opts: { type: "tasks" },
      expect: ["checkoutBug", "checkoutRedesign"],
    },
    {
      query: "invoce export",
      as: "owner",
      opts: { type: "tasks" },
      expect: ["invoiceExport"],
    },
    {
      query: "onbaording",
      as: "owner",
      opts: { type: "tasks" },
      expect: ["onboardingChecklist"],
    },
    {
      query: "migraton plan",
      as: "owner",
      opts: { type: "tasks" },
      expect: ["migrationPlan"],
    },
    {
      query: "loggin library",
      as: "owner",
      opts: { type: "tasks" },
      expect: ["loggingUpgrade"],
    },
  ],
};

export default typo;
