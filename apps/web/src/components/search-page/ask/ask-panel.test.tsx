import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { HttpError } from "@/lib/http-error";
import { AskPanel } from "./ask-panel";

const ask = vi.fn();
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => (
    <a href="/">{children}</a>
  ),
}));
vi.mock("@/fetchers/search/ask", () => ({
  searchAsk: (...args: unknown[]) => ask(...args),
}));

const renderPanel = (query = "why did we pick the new vendor") =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AskPanel workspaceId="ws1" query={query} />
    </QueryClientProvider>,
  );

const source = {
  kind: "message",
  restricted: false,
  id: "m1",
  channelId: "c1",
  channelName: "general",
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AskPanel", () => {
  it("asks nothing until the button is clicked", () => {
    renderPanel();
    expect(ask).not.toHaveBeenCalled();
  });

  it("disables the button for a question that is too short", () => {
    renderPanel("ab");
    expect(
      screen.getByRole("button", { name: "workspace:search.ask.button" }),
    ).toBeDisabled();
  });

  it("shows the answer with numbered sources", async () => {
    ask.mockResolvedValue({
      answer: "Northwind was chosen.",
      sources: [source],
      results: [
        {
          kind: "message",
          id: "m1",
          snippet: "We chose Northwind",
          citation: source,
        },
      ],
    });
    renderPanel();
    fireEvent.click(
      screen.getByRole("button", { name: "workspace:search.ask.button" }),
    );
    expect(
      await screen.findByText("Northwind was chosen."),
    ).toBeInTheDocument();
    expect(ask).toHaveBeenCalledWith("ws1", "why did we pick the new vendor");
    expect(screen.getByText("1.")).toBeInTheDocument();
    expect(screen.getByText("We chose Northwind")).toBeInTheDocument();
  });

  it("says so when the answer is empty", async () => {
    ask.mockResolvedValue({ answer: null, sources: [], results: [] });
    renderPanel();
    fireEvent.click(
      screen.getByRole("button", { name: "workspace:search.ask.button" }),
    );
    expect(
      await screen.findByText("workspace:search.ask.noAnswer"),
    ).toBeInTheDocument();
  });

  it("explains when an admin has not turned answers on", async () => {
    ask.mockRejectedValue(new HttpError(403, "off"));
    renderPanel();
    fireEvent.click(
      screen.getByRole("button", { name: "workspace:search.ask.button" }),
    );
    expect(
      await screen.findByText("workspace:search.ask.off"),
    ).toBeInTheDocument();
  });

  it("shows the budget message when the budget is used up", async () => {
    ask.mockRejectedValue(new HttpError(429, "budget"));
    renderPanel();
    fireEvent.click(
      screen.getByRole("button", { name: "workspace:search.ask.button" }),
    );
    expect(
      await screen.findByText("workspace:search.ask.budget"),
    ).toBeInTheDocument();
  });

  it("shows other errors as they are", async () => {
    ask.mockRejectedValue(new HttpError(500, "boom"));
    renderPanel();
    fireEvent.click(
      screen.getByRole("button", { name: "workspace:search.ask.button" }),
    );
    expect(await screen.findByText("boom")).toBeInTheDocument();
  });
});
