import { describe, expect, it } from "vite-plus/test";
import { MAX_INPUT_CHARS, riskPrompt } from "./risk-prompt";

const base = {
  url: "https://github.com/acme/web/pull/1",
  headSha: "a".repeat(40),
  title: "Big change",
  body: "x".repeat(10_000),
  additions: 9_000,
  deletions: 100,
};

describe("riskPrompt", () => {
  it("lists files with their line counts and says how many were left out", () => {
    const text = riskPrompt({
      ...base,
      changedFiles: 80,
      files: [{ path: "src/a.ts", additions: 3, deletions: 1 }],
    });
    expect(text).toContain("src/a.ts +3 -1");
    expect(text).toContain("(79 more files not listed)");
    // The description is cut well before the whole cap.
    expect(text).not.toContain("x".repeat(4_001));
  });

  it("stays within the input cap however long the file list is", () => {
    const files = Array.from({ length: 2_000 }, (_, i) => ({
      path: `packages/very/long/path/to/generated/file-${i}.ts`,
      additions: 10,
      deletions: 0,
    }));
    const text = riskPrompt({ ...base, changedFiles: files.length, files });
    expect(text.length).toBeLessThanOrEqual(MAX_INPUT_CHARS);
    expect(text.endsWith("</pull_request>")).toBe(true);
  });
});
