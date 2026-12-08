import { describe, expect, it } from "vite-plus/test";
import { systemPrompt } from "./run-agent";

const meter = { userId: "u", purpose: "assistant" } as const;

describe("systemPrompt", () => {
  it("names the team page the user is on", () => {
    const prompt = systemPrompt("ws1", { meter, focusProjectId: "proj_9-x" });
    expect(prompt).toContain(
      'The user is on the page of the team (project) with id proj_9-x. Questions like "my tickets" mean that team unless they name another or ask about the whole workspace.',
    );
  });

  it("says nothing about a team without one", () => {
    expect(systemPrompt("ws1", { meter })).not.toContain("page of the team");
  });
});
