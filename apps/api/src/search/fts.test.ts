import { describe, expect, it } from "vite-plus/test";
import { buildFtsQuery } from "./fts";

describe("buildFtsQuery", () => {
  it("joins every word with & and offers the same words joined by |", () => {
    const q = buildFtsQuery("login bug, mobile");
    expect(q?.prefix).toBe("'login':* & 'bug':* & 'mobile':*");
    expect(q?.any).toEqual({
      word: "'login' | 'bug' | 'mobile'",
      prefix: "'login':* | 'bug':* | 'mobile':*",
      tokens: ["login", "bug", "mobile"],
    });
  });

  it("has no any-word query for a single word or a too-short query", () => {
    expect(buildFtsQuery("login")?.any).toBeNull();
    expect(buildFtsQuery("ab")).toBeNull();
  });

  it("keeps short and stop words out of the any-word query only", () => {
    const q = buildFtsQuery("find a bug");
    expect(q?.prefix).toBe("'find':* & 'a':* & 'bug':*");
    expect(q?.any).toBeNull();
    const two = buildFtsQuery("find a login bug");
    expect(two?.any?.tokens).toEqual(["login", "bug"]);
    expect(two?.any?.prefix).not.toContain("'a'");
  });
});
