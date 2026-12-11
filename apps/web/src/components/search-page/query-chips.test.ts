import { describe, expect, it } from "vite-plus/test";
import { buildQueryChips, removeChipFromQuery } from "./query-chips";

describe("buildQueryChips", () => {
  it("is empty without parsed operators", () => {
    expect(buildQueryChips(undefined)).toEqual([]);
    expect(buildQueryChips({ text: "plain words" })).toEqual([]);
  });

  it("makes one chip per operator", () => {
    const chips = buildQueryChips({
      text: "login",
      status: "done",
      assignees: ["me"],
      labels: ["bug"],
      phrases: ["rate limit"],
      ticket: { key: "DEP", number: 23 },
      since: "2026-12-01T00:00:00.000Z",
    });
    expect(chips.map((c) => [c.kind, c.value])).toEqual([
      ["status", "done"],
      ["assignee", "me"],
      ["label", "bug"],
      ["phrase", "rate limit"],
      ["ticket", "DEP-23"],
      ["since", "2026-12-01"],
    ]);
  });

  it("marks date chips as not removable by text", () => {
    const [since] = buildQueryChips({ since: "2026-12-01T00:00:00.000Z" });
    expect(since.removable).toBe(false);
  });
});

describe("removeChipFromQuery", () => {
  const chip = (kind: string, value: string) =>
    ({ id: `${kind}:${value}`, kind, value, removable: true }) as never;

  it("drops a status operator and keeps the rest", () => {
    expect(
      removeChipFromQuery("login status:done crash", chip("status", "done")),
    ).toBe("login crash");
  });

  it("drops a quoted label and an assignee handle", () => {
    expect(
      removeChipFromQuery(
        'label:"needs review" @ana x',
        chip("label", "needs review"),
      ),
    ).toBe("@ana x");
    expect(removeChipFromQuery("@ana x", chip("assignee", "ana"))).toBe("x");
  });

  it("drops a phrase and a ticket id", () => {
    expect(
      removeChipFromQuery('a "rate limit" b', chip("phrase", "rate limit")),
    ).toBe("a b");
    expect(removeChipFromQuery("DEP-23 login", chip("ticket", "DEP-23"))).toBe(
      "login",
    );
    expect(removeChipFromQuery("#23 login", chip("ticket", "DEP-23"))).toBe(
      "login",
    );
  });

  it("leaves the query alone when the token is not found", () => {
    expect(removeChipFromQuery("nothing here", chip("status", "done"))).toBe(
      "nothing here",
    );
  });
});
