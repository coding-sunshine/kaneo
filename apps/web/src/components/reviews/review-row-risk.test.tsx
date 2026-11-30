import { render, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import "@/lib/i18n";
import { ReviewRowRisk } from "./review-row-risk";

const aiRisk = {
  level: "medium" as const,
  reason: "Changes how sessions refresh & expire.",
};

describe("ReviewRowRisk", () => {
  it("shows the AI's level with its reason and that AI scored it", async () => {
    const { container } = render(
      <ReviewRowRisk level={null} aiRisk={aiRisk} />,
    );
    // Translations load async; the first render can suspend.
    const chip = await within(container).findByText(
      "Medium risk",
      {},
      { timeout: 10_000 },
    );
    expect(chip.closest("span")?.getAttribute("title")).toBe(
      "Changes how sessions refresh & expire.\nScored by AI",
    );
  });

  it("shows a low AI score too", async () => {
    const { container } = render(
      <ReviewRowRisk aiRisk={{ level: "low", reason: "Docs only." }} />,
    );
    expect(
      await within(container).findByText("Low risk", {}, { timeout: 10_000 }),
    ).toBeVisible();
  });

  it("lets a comment's level win over the AI's score", async () => {
    const { container } = render(<ReviewRowRisk level={4} aiRisk={aiRisk} />);
    const row = within(container);
    expect(
      await row.findByText("Very high risk", {}, { timeout: 10_000 }),
    ).toBeVisible();
    expect(row.queryByText("Medium risk")).toBeNull();
    expect(row.queryByTitle(/Scored by AI/)).toBeNull();
  });
});
