import { describe, expect, it } from "vite-plus/test";
import { matchesLoadedWorkspaces } from "./matches-loaded-workspaces";

describe("matchesLoadedWorkspaces", () => {
  it("matches the same workspaces in any order", () => {
    expect(
      matchesLoadedWorkspaces(["b", "a"], [{ id: "a" }, { id: "b" }]),
    ).toBe(true);
  });

  it.each([
    ["not loaded yet", ["a"], undefined],
    ["a workspace was added", ["a", "b"], [{ id: "a" }]],
    ["a workspace was removed", ["a"], [{ id: "a" }, { id: "b" }]],
    ["a workspace was swapped", ["a", "c"], [{ id: "a" }, { id: "b" }]],
  ])("does not match when %s", (_, snapshot, loaded) => {
    expect(matchesLoadedWorkspaces(snapshot, loaded)).toBe(false);
  });
});
