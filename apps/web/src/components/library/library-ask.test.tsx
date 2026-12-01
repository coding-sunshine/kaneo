import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { LibraryAsk } from "./library-ask";

const mocks = vi.hoisted(() => ({
  askLibrary: vi.fn(),
  summarizeFolder: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("@/fetchers/library/library", () => ({
  askLibrary: mocks.askLibrary,
  summarizeFolder: mocks.summarizeFolder,
}));
vi.mock("@/components/home/catch-up/catch-up-source-chip", () => ({
  CatchUpSourceChip: ({ source }: { source: { title?: string } }) => (
    <span data-testid="chip">{source.title}</span>
  ),
}));

const ASK = "navigation:documents.library.ask";
const SUMMARY = "navigation:documents.library.summary";
const cite = (id: string, title: string) => ({
  kind: "document",
  id,
  title,
  restricted: false,
});
const result = (id: string, title: string, snippet: string) => ({
  id,
  snippet,
  citation: cite(id, title),
});

const show = (props: { folderId?: string; folderName?: string } = {}) => {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <LibraryAsk workspaceId="ws-1" {...props} />
    </QueryClientProvider>,
  );
};
const type = (value: string) =>
  fireEvent.change(screen.getByRole("textbox"), { target: { value } });
const askButton = () =>
  screen.getByRole("button", { name: `${ASK}.ask` }) as HTMLButtonElement;
const ask = (value = "What is the plan?") => {
  type(value);
  fireEvent.click(askButton());
};

describe("LibraryAsk", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("disables Ask under three characters", () => {
    show();
    expect(askButton().disabled).toBe(true);
    type("ab");
    expect(askButton().disabled).toBe(true);
    type("abc");
    expect(askButton().disabled).toBe(false);
  });

  it("asks with the workspace, the trimmed question and the folder", async () => {
    mocks.askLibrary.mockResolvedValue({
      answer: "Ship it.",
      sources: [cite("d1", "Roadmap")],
      results: [result("d1", "Roadmap", "snip")],
    });
    show({ folderId: "folder-1", folderName: "Plans" });
    ask("  What is the plan?  ");
    await waitFor(() =>
      expect(mocks.askLibrary).toHaveBeenCalledWith(
        "ws-1",
        "What is the plan?",
        "folder-1",
      ),
    );
    expect(await screen.findByText("Ship it.")).toBeTruthy();
    expect(screen.getByText("Roadmap")).toBeTruthy();
    expect(screen.getByText(`${ASK}.sources`)).toBeTruthy();
  });

  it("passes no folder at the top of the Library", async () => {
    mocks.askLibrary.mockResolvedValue({
      answer: "A",
      sources: [],
      results: [],
    });
    show();
    ask();
    await waitFor(() =>
      expect(mocks.askLibrary).toHaveBeenCalledWith(
        "ws-1",
        "What is the plan?",
        undefined,
      ),
    );
  });

  it("lists results the answer did not cite under Also found", async () => {
    mocks.askLibrary.mockResolvedValue({
      answer: "Ship it.",
      sources: [cite("d1", "Roadmap")],
      results: [
        result("d1", "Roadmap", "cited snippet"),
        result("d2", "Budget", "other snippet"),
      ],
    });
    show();
    ask();
    const list = await screen.findByRole("list", {
      name: `${ASK}.alsoFound`,
    });
    expect(within(list).getByText("Budget")).toBeTruthy();
    expect(within(list).getByText("other snippet")).toBeTruthy();
    expect(within(list).queryByText("Roadmap")).toBeNull();
  });

  it("says there is no answer when results exist but no answer", async () => {
    mocks.askLibrary.mockResolvedValue({
      answer: null,
      sources: [],
      results: [result("d2", "Budget", "other snippet")],
    });
    show();
    ask();
    expect(await screen.findByText(`${ASK}.noAnswer`)).toBeTruthy();
  });

  it("says there is no match when nothing was found", async () => {
    mocks.askLibrary.mockResolvedValue({
      answer: null,
      sources: [],
      results: [],
    });
    show();
    ask();
    expect(await screen.findByText(`${ASK}.noMatch`)).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("summarizes the open folder and shows the counts", async () => {
    mocks.summarizeFolder.mockResolvedValue({
      summary: "Mostly pricing work.",
      sources: [cite("d1", "Roadmap")],
      pages: 3,
      files: 2,
      changedThisWeek: 1,
    });
    show({ folderId: "folder-1", folderName: "Plans" });
    fireEvent.click(screen.getByRole("button", { name: `${SUMMARY}.button` }));
    await waitFor(() =>
      expect(mocks.summarizeFolder).toHaveBeenCalledWith("ws-1", "folder-1"),
    );
    expect(await screen.findByText("Mostly pricing work.")).toBeTruthy();
    expect(
      screen.getByText(
        `${SUMMARY}.pages {"count":3} · ${SUMMARY}.files {"count":2} · ${SUMMARY}.changed {"count":1}`,
      ),
    ).toBeTruthy();
    expect(mocks.askLibrary).not.toHaveBeenCalled();
  });

  it("offers no Summarize button at the top", () => {
    show();
    expect(
      screen.queryByRole("button", { name: `${SUMMARY}.button` }),
    ).toBeNull();
  });

  it("shows a fetcher error in an alert", async () => {
    mocks.askLibrary.mockRejectedValue(new Error("Model unavailable"));
    show();
    ask();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Model unavailable");
  });
});
