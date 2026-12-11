/** Who runs the query: the workspace owner, or a member limited to the public team. */
export type EvalReader = "owner" | "restricted";

export type EvalOptions = {
  /** Search `type`; defaults to all. */
  type?: string;
  /** Send `meaning=1`. */
  meaning?: boolean;
  /** Send the AI reader header, as the MCP server does. */
  forAi?: boolean;
  /** Any further query parameters. */
  params?: Record<string, string>;
};

export type EvalCase = {
  query: string;
  as: EvalReader;
  opts?: EvalOptions;
  /** Fixture keys that should rank high. */
  expect: string[];
  /** Fixture keys that must never appear, whether the feature is live or not. */
  mustNotInclude?: string[];
};

export type EvalCaseFile = {
  feature: string;
  /** Not live: the numbers are reported, only `mustNotInclude` is asserted. */
  live: boolean;
  minRecallAt5: number;
  minMrr: number;
  cases: EvalCase[];
};
