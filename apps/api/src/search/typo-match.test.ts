import { describe, expect, it } from "vite-plus/test";
import { similarKeys, withinOneEdit } from "./typo-match";

describe("withinOneEdit", () => {
  it("accepts one substitution, insertion, deletion or swap", () => {
    expect(withinOneEdit("DEP", "DEB")).toBe(true);
    expect(withinOneEdit("DEP", "DE")).toBe(true);
    expect(withinOneEdit("DE", "DEP")).toBe(true);
    expect(withinOneEdit("DEP", "EDP")).toBe(true);
  });
  it("rejects equal strings and anything two edits away", () => {
    expect(withinOneEdit("DEP", "DEP")).toBe(false);
    expect(withinOneEdit("DEP", "XYP")).toBe(false);
    expect(withinOneEdit("DEP", "DEPLOY")).toBe(false);
  });
});

describe("similarKeys", () => {
  it("returns other project keys one edit away, case-insensitively", () => {
    expect(similarKeys("dpe", ["DEP", "WEB", "DPEX"])).toEqual(["DEP", "DPEX"]);
  });
  it("returns nothing for a one-letter key (every key would be close)", () => {
    expect(similarKeys("a", ["B", "C"])).toEqual([]);
  });
});
