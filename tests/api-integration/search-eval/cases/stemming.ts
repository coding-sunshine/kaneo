import type { EvalCaseFile } from "./types";

// English stemming (`search-stem-typo`).
const stemming: EvalCaseFile = {
  feature: "stemming",
  live: true,
  minRecallAt5: 1,
  minMrr: 0.9,
  cases: [
    { query: "deploying pipelines", as: "owner", expect: ["deployPipeline"] },
    { query: "migrate table", as: "owner", expect: ["migrationPlan"] },
    { query: "crashing checkout", as: "owner", expect: ["checkoutBug"] },
    { query: "charges", as: "owner", expect: ["billingIssue"] },
    { query: "exports", as: "owner", expect: ["invoiceExport"] },
  ],
};

export default stemming;
