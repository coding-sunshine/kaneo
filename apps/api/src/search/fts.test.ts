import { describe, expect, it } from "vite-plus/test";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { buildFtsQuery, ftsMatch } from "./fts";

describe("buildFtsQuery", () => {
  it("joins every word with & and offers the same words joined by |", () => {
    const q = buildFtsQuery("login bug, mobile");
    expect(q?.prefix).toBe("'login':* & 'bug':* & 'mobile':*");
    expect(q?.any).toEqual({
      word: "'login' | 'bug' | 'mobile'",
      prefix: "'login':* | 'bug':* | 'mobile':*",
      tokens: ["login", "bug", "mobile"],
      phrases: [],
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

describe("buildFtsQuery phrases", () => {
  it("keeps quoted phrases as separate tokens lists, trimmed and capped", () => {
    const q = buildFtsQuery("login bug", ["  rate limit ", "", "x"]);
    expect(q?.phrases).toEqual(["rate limit", "x"]);
    expect(buildFtsQuery("login bug")?.phrases).toEqual([]);
    const many = buildFtsQuery("login", ["a", "b", "c", "d", "e", "f"]);
    expect(many?.phrases).toHaveLength(4);
  });

  it("hands the phrases on to the any-word query", () => {
    const q = buildFtsQuery("login bug mobile", ["rate limit"]);
    expect(q?.any?.phrases).toEqual(["rate limit"]);
  });
});

describe("ftsMatch with an english vector", () => {
  const dialect = new PgDialect();
  const render = (query: ReturnType<typeof sql>) => dialect.sqlToQuery(query);

  it("adds the stemmed whole-word form and each phrase to the match", () => {
    const q = buildFtsQuery("attaching files", ["rate limit"]);
    if (!q) throw new Error("no query");
    const { match } = ftsMatch(sql`v`, q, sql`e`);
    const { sql: text, params } = render(match);
    expect(text).toContain("to_tsquery('simple'");
    expect(text).toContain("to_tsquery('english'");
    expect(text).toContain("phraseto_tsquery('simple'");
    expect(params).toContain("'attaching' & 'files'");
    expect(params).toContain("rate limit");
  });

  it("stays the simple prefix match without an english vector", () => {
    const q = buildFtsQuery("attaching");
    if (!q) throw new Error("no query");
    const { sql: text } = render(ftsMatch(sql`v`, q).match);
    expect(text).not.toContain("english");
  });
});
