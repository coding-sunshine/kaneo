import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { AgentFieldDiff } from "./agent-field-diff";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/activity/comment-editor", () => ({
  default: ({ value, readOnly }: { value: string; readOnly?: boolean }) => (
    <div data-testid="markdown" data-readonly={readOnly}>
      {value}
    </div>
  ),
}));

afterEach(cleanup);

describe("AgentFieldDiff", () => {
  it("shows a drafted project update as markdown with its health label", () => {
    render(
      <AgentFieldDiff
        diff={[
          { field: "health", from: null, to: "atRisk" },
          { field: "update", from: null, to: "## Week of\n**QAT-1**" },
        ]}
      />,
    );
    expect(
      screen.getByText("workspace:workProject.health.atRisk"),
    ).toBeTruthy();
    expect(screen.queryByText("atRisk")).toBeNull();
    const body = screen.getByTestId("markdown");
    expect(body.textContent).toBe("## Week of\n**QAT-1**");
    expect(body.dataset.readonly).toBe("true");
    expect(screen.queryByText("navigation:agent.proposal.empty")).toBeNull();
  });

  it("keeps None for an empty value on other fields", () => {
    render(
      <AgentFieldDiff diff={[{ field: "priority", from: null, to: "high" }]} />,
    );
    expect(screen.getByText("navigation:agent.proposal.empty")).toBeTruthy();
    expect(screen.getByText("high")).toBeTruthy();
  });
});
