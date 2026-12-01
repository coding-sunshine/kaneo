import { describe, expect, it } from "vite-plus/test";
import { plainTextSnippet, searchResultDetail } from "./search-result-title";

describe("plainTextSnippet", () => {
  it("strips markdown to one plain line", () => {
    expect(
      plainTextSnippet(
        "**Prototype:** [demo](https://x.test/a)\n\n- `item` two",
      ),
    ).toBe("Prototype: demo item two");
  });

  it("returns undefined for empty input", () => {
    expect(plainTextSnippet("  ")).toBeUndefined();
    expect(plainTextSnippet(undefined)).toBeUndefined();
  });
});

describe("searchResultDetail", () => {
  it("uses the content for comments and messages, description otherwise", () => {
    expect(searchResultDetail({ type: "comment", content: "**hi**" })).toBe(
      "hi",
    );
    expect(searchResultDetail({ type: "task", description: "a *b*" })).toBe(
      "a b",
    );
  });
});
