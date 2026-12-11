import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  EmbeddingCapError,
  embeddingCaps,
  estimateTokens,
  tokensOf,
} from "./embed-budget";

const KEYS = [
  "EMBEDDING_DAILY_TOKEN_CAP",
  "EMBEDDING_WORKSPACE_DAILY_TOKEN_CAP",
  "EMBEDDING_MAX_PARTS_PER_RUN",
];

describe("embedding caps", () => {
  afterEach(() => {
    for (const key of KEYS) delete process.env[key];
  });

  it("uses the defaults when nothing is set", () => {
    expect(embeddingCaps()).toEqual({
      instance: 2_000_000,
      workspace: 500_000,
      partsPerRun: 512,
    });
  });

  it("reads the environment, and 0 is a real value", () => {
    process.env.EMBEDDING_DAILY_TOKEN_CAP = "0";
    process.env.EMBEDDING_WORKSPACE_DAILY_TOKEN_CAP = "1000";
    process.env.EMBEDDING_MAX_PARTS_PER_RUN = "8";
    expect(embeddingCaps()).toEqual({
      instance: 0,
      workspace: 1000,
      partsPerRun: 8,
    });
  });

  it("falls back to the default for garbage or negative values", () => {
    process.env.EMBEDDING_DAILY_TOKEN_CAP = "lots";
    process.env.EMBEDDING_WORKSPACE_DAILY_TOKEN_CAP = "-5";
    expect(embeddingCaps().instance).toBe(2_000_000);
    expect(embeddingCaps().workspace).toBe(500_000);
  });
});

describe("token counts", () => {
  it("estimates ceil(chars / 4) when the response has no usage", () => {
    expect(estimateTokens(["abcde", "ab"])).toBe(2 + 1);
    expect(estimateTokens([])).toBe(0);
  });

  it("takes the provider's count when it gives one", () => {
    expect(tokensOf({ total_tokens: 12, prompt_tokens: 10 }, ["x"])).toBe(12);
    expect(tokensOf({ prompt_tokens: 10 }, ["x"])).toBe(10);
    expect(tokensOf(undefined, ["abcdefgh"])).toBe(2);
  });
});

describe("EmbeddingCapError", () => {
  it("names the scope that stopped the call", () => {
    expect(new EmbeddingCapError("workspace").scope).toBe("workspace");
  });
});
