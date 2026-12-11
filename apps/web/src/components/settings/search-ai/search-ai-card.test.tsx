import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { SearchAiCard } from "./search-ai-card";

const m = vi.hoisted(() => ({
  data: {
    triage: true,
    prSummary: false,
    chatAssistant: false,
    searchRerank: false,
    searchAnswer: true,
  } as Record<string, boolean> | undefined,
  mutate: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/hooks/queries/agent/use-ai-features", () => ({
  useAiFeatures: () => ({ data: m.data }),
}));
vi.mock("@/hooks/mutations/agent/use-set-ai-features", () => ({
  useSetAiFeatures: () => ({ mutate: m.mutate, isPending: false }),
}));

afterEach(() => {
  cleanup();
  m.mutate.mockReset();
});

describe("SearchAiCard", () => {
  it("turns rerank on and keeps every other switch as it is", () => {
    render(<SearchAiCard workspaceId="w1" />);
    fireEvent.click(
      screen.getByRole("switch", { name: "settings:searchAi.searchRerank" }),
    );
    expect(m.mutate).toHaveBeenCalledWith(
      {
        triage: true,
        prSummary: false,
        chatAssistant: false,
        searchRerank: true,
        searchAnswer: true,
      },
      expect.anything(),
    );
  });

  it("turns answers off and shows each switch as the workspace has it", () => {
    render(<SearchAiCard workspaceId="w1" />);
    const answer = screen.getByRole("switch", {
      name: "settings:searchAi.searchAnswer",
    });
    expect(answer.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(answer);
    expect(m.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ searchAnswer: false, searchRerank: false }),
      expect.anything(),
    );
  });

  it("shows nothing until the switches load", () => {
    m.data = undefined;
    const { container } = render(<SearchAiCard workspaceId="w1" />);
    expect(container.textContent).toBe("");
  });
});
