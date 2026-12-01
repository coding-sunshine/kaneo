import { describe, expect, it } from "vite-plus/test";
import { teamPageTitle } from "./team-page-title";

describe("teamPageTitle", () => {
  it("prefixes the team name", () => {
    expect(teamPageTitle("Engineering", "Cycles")).toBe("Engineering / Cycles");
  });

  it("falls back to the page name while the team loads", () => {
    expect(teamPageTitle(undefined, "Cycles")).toBe("Cycles");
  });
});
