import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vite-plus/test";
import "@/lib/i18n";
import { getApiUrl } from "@/fetchers/get-api-url";
import { PlanMyDayCard } from "./plan-my-day-card";

afterEach(cleanup);

describe("PlanMyDayCard", () => {
  it("shows the address to connect Claude to and the question to ask", () => {
    render(<PlanMyDayCard />);

    expect(
      screen.getByRole("heading", { name: "Plan your day with Claude" }),
    ).toBeTruthy();
    expect(screen.getByText(getApiUrl("mcp"))).toBeTruthy();
    expect(screen.getByText(/What is on my plate today\?/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy address" })).toBeTruthy();
  });
});
