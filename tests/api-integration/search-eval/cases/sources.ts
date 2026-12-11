import type { EvalCaseFile } from "./types";

// Pull request links and document comments as search results. "submit handler guard"
// misses its pull request: that search matches the whole phrase, not each word.
const sources: EvalCaseFile = {
  feature: "sources",
  live: true,
  minRecallAt5: 0.8,
  minMrr: 0.8,
  cases: [
    { query: "retry failed payments", as: "owner", expect: ["prPayments"] },
    { query: "feat/payments-retry", as: "owner", expect: ["prPayments"] },
    { query: "bump pino", as: "owner", expect: ["prLogging"] },
    {
      query: "rollback checklist",
      as: "owner",
      expect: ["docCommentRollback"],
    },
    { query: "submit handler guard", as: "restricted", expect: ["prCheckout"] },
  ],
};

export default sources;
