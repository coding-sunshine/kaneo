import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { FilingProposalRow } from "./filing-proposal-row";
import type { Proposed } from "./use-filing-proposals";

const mocks = vi.hoisted(() => ({
  updateDocument: vi.fn(),
  moveDocumentPage: vi.fn(),
  fileDocumentOnTopic: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("@/fetchers/document/documents", () => ({
  updateDocument: mocks.updateDocument,
  moveDocumentPage: mocks.moveDocumentPage,
}));
vi.mock("@/fetchers/topic/topics", () => ({
  fileDocumentOnTopic: mocks.fileDocumentOnTopic,
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const KEY = "navigation:documents.library.filing";
const full: Proposed["proposal"] = {
  title: "Pricing memo",
  folder: { id: "folder-1", title: "Finance" },
  topic: { id: "topic-1", name: "Pricing" },
} as never;

const show = (proposal: Partial<Proposed["proposal"]> = {}) => {
  const onSettled = vi.fn();
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ul>
        <FilingProposalRow
          workspaceId="ws-1"
          page={{ id: "doc-1", title: "Untitled" }}
          proposal={{ ...full, ...proposal } as never}
          onSettled={onSettled}
        />
      </ul>
    </QueryClientProvider>,
  );
  return onSettled;
};
const box = (name: string) =>
  screen.getByRole("checkbox", { name: new RegExp(`${KEY}\\.${name}`) });
const checked = (name: string) =>
  box(name).getAttribute("aria-checked") === "true" ||
  (box(name) as HTMLInputElement).checked === true;
const button = (name: string) =>
  screen.getByRole("button", { name: `${KEY}.${name}` }) as HTMLButtonElement;

describe("FilingProposalRow", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("ticks title and folder but not the topic by default", () => {
    show();
    expect(checked("rename")).toBe(true);
    expect(checked("move")).toBe(true);
    expect(checked("topic")).toBe(false);
  });

  it("applies the title and the folder, not the topic, by default", async () => {
    mocks.updateDocument.mockResolvedValue({});
    mocks.moveDocumentPage.mockResolvedValue({});
    const onSettled = show();
    fireEvent.click(button("apply"));
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
    expect(mocks.updateDocument).toHaveBeenCalledWith("ws-1", "doc-1", {
      title: "Pricing memo",
    });
    expect(mocks.moveDocumentPage).toHaveBeenCalledWith(
      "ws-1",
      "doc-1",
      "folder-1",
    );
    expect(mocks.fileDocumentOnTopic).not.toHaveBeenCalled();
  });

  it("files on the topic once it is ticked", async () => {
    mocks.updateDocument.mockResolvedValue({});
    mocks.moveDocumentPage.mockResolvedValue({});
    mocks.fileDocumentOnTopic.mockResolvedValue({});
    const onSettled = show();
    fireEvent.click(box("topic"));
    fireEvent.click(button("apply"));
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
    expect(mocks.fileDocumentOnTopic).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      id: "topic-1",
      documentId: "doc-1",
    });
  });

  it("dismisses without calling any fetcher", () => {
    const onSettled = show();
    fireEvent.click(button("dismiss"));
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(mocks.updateDocument).not.toHaveBeenCalled();
    expect(mocks.moveDocumentPage).not.toHaveBeenCalled();
    expect(mocks.fileDocumentOnTopic).not.toHaveBeenCalled();
  });

  it("disables Apply when nothing is ticked", () => {
    show();
    fireEvent.click(box("rename"));
    fireEvent.click(box("move"));
    expect(button("apply").disabled).toBe(true);
  });

  it("renders no checkbox for a field the model left empty", () => {
    show({ title: null, topic: null });
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.queryByRole("checkbox", { name: /rename/ })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /topic/ })).toBeNull();
  });

  it("does not settle when a step fails", async () => {
    mocks.updateDocument.mockRejectedValue(new Error("nope"));
    const onSettled = show();
    fireEvent.click(button("apply"));
    await waitFor(() => expect(mocks.updateDocument).toHaveBeenCalled());
    expect(onSettled).not.toHaveBeenCalled();
    expect(mocks.moveDocumentPage).not.toHaveBeenCalled();
  });
});
