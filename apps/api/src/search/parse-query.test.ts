import { describe, expect, it } from "vite-plus/test";
import { parseSearchQuery } from "./parse-query";

const now = new Date("2026-12-11T15:30:00.000Z"); // Friday
const iso = (d: Date | undefined) => d?.toISOString().slice(0, 10);

describe("parseSearchQuery", () => {
  it("returns plain text untouched", () => {
    expect(parseSearchQuery("login bug", now)).toEqual({
      text: "login bug",
      phrases: [],
      assignees: [],
      labels: [],
    });
  });

  it("handles empty and whitespace input", () => {
    expect(parseSearchQuery("   ", now).text).toBe("");
    expect(parseSearchQuery("", now).text).toBe("");
  });

  it("reads status, bare and quoted", () => {
    expect(parseSearchQuery("status:in-review crash", now)).toMatchObject({
      status: "in-review",
      text: "crash",
    });
    expect(parseSearchQuery('status:"in review" crash', now)).toMatchObject({
      status: "in review",
      text: "crash",
    });
    expect(parseSearchQuery("STATUS:Done", now).status).toBe("Done");
  });

  it("reads assignees and lowercases @me", () => {
    const q = parseSearchQuery("@ada @ME fix", now);
    expect(q.assignees).toEqual(["ada", "me"]);
    expect(q.text).toBe("fix");
  });

  it("keeps a lone @ and emails in text", () => {
    expect(parseSearchQuery("@ ada@x.com", now).text).toBe("@ ada@x.com");
  });

  it("reads labels, bare and quoted, several", () => {
    const q = parseSearchQuery('label:bug label:"tech debt" api', now);
    expect(q.labels).toEqual(["bug", "tech debt"]);
    expect(q.text).toBe("api");
  });

  it("reads ticket ids", () => {
    expect(parseSearchQuery("#123", now)).toMatchObject({
      ticket: { number: 123 },
      text: "",
    });
    expect(parseSearchQuery("DEMO-123 crash", now)).toMatchObject({
      ticket: { key: "DEMO", number: 123 },
      text: "crash",
    });
    expect(parseSearchQuery("demo-7", now).ticket).toEqual({
      key: "DEMO",
      number: 7,
    });
  });

  it("does not treat #word or single-letter keys as tickets", () => {
    expect(parseSearchQuery("#abc a-1", now)).toMatchObject({
      text: "#abc a-1",
    });
    expect(parseSearchQuery("#abc a-1", now).ticket).toBeUndefined();
  });

  it("keeps quoted phrases in phrases and in text", () => {
    const q = parseSearchQuery('"exact phrase" other', now);
    expect(q.phrases).toEqual(["exact phrase"]);
    expect(q.text).toBe("exact phrase other");
  });

  it("does not read operators inside quotes", () => {
    const q = parseSearchQuery('"status:done @ada"', now);
    expect(q.status).toBeUndefined();
    expect(q.assignees).toEqual([]);
    expect(q.text).toBe("status:done @ada");
  });

  it("reads dates against a fixed now", () => {
    const q = parseSearchQuery("crash last week", now);
    expect(q.text).toBe("crash");
    expect(iso(q.since)).toBe("2026-11-30");
    expect(iso(q.until)).toBe("2026-12-07");
    expect(iso(parseSearchQuery("since monday", now).since)).toBe("2026-12-07");
    expect(iso(parseSearchQuery("before friday", now).until)).toBe(
      "2026-12-11",
    );
    expect(iso(parseSearchQuery("today", now).since)).toBe("2026-12-11");
    expect(iso(parseSearchQuery("last 7 days", now).since)).toBe("2026-12-04");
    expect(iso(parseSearchQuery("since 2026-12-01", now).since)).toBe(
      "2026-12-01",
    );
  });

  it("combines since and before", () => {
    const q = parseSearchQuery("since 2026-12-01 before 2026-12-05 bug", now);
    expect(iso(q.since)).toBe("2026-12-01");
    expect(iso(q.until)).toBe("2026-12-05");
    expect(q.text).toBe("bug");
  });

  it("leaves unknown operators and bad dates in text", () => {
    expect(parseSearchQuery("foo:bar since nonsense", now).text).toBe(
      "foo:bar since nonsense",
    );
  });

  it("combines every operator", () => {
    const q = parseSearchQuery(
      'status:done @me label:"tech debt" DEMO-4 "null pointer" crash since monday',
      now,
    );
    expect(q).toMatchObject({
      status: "done",
      assignees: ["me"],
      labels: ["tech debt"],
      ticket: { key: "DEMO", number: 4 },
      phrases: ["null pointer"],
      text: "null pointer crash",
    });
    expect(iso(q.since)).toBe("2026-12-07");
  });

  it("survives malformed input", () => {
    const q = parseSearchQuery('status: label:"open @', now);
    expect(q.text).toBe("status: @");
    expect(q.labels).toEqual(["open"]);
    expect(parseSearchQuery('"unterminated phrase', now)).toMatchObject({
      text: "unterminated phrase",
      phrases: [],
    });
    expect(parseSearchQuery('""', now).text).toBe("");
    expect(parseSearchQuery("status:", now).status).toBeUndefined();
  });
});
