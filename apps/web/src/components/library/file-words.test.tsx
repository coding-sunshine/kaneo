import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { FileWords } from "./file-words";

const mocks = vi.hoisted(() => ({ getFileWords: vi.fn() }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("@/fetchers/library/library", () => ({
  getFileWords: mocks.getFileWords,
}));

const PREVIEW = "navigation:documents.library.preview";
const row = {
  id: "doc-1",
  isFolder: false,
  file: { name: "brief.docx", mimeType: "application/msword", size: 10 },
} as never;

const show = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <FileWords workspaceId="ws-1" row={row} />
    </QueryClientProvider>,
  );

describe("FileWords", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("shows the words read from the file", async () => {
    mocks.getFileWords.mockResolvedValue({
      status: "read",
      truncated: false,
      text: "Quarterly plan",
    });
    show();
    expect(await screen.findByText("Quarterly plan")).toBeTruthy();
    expect(screen.getByText(`${PREVIEW}.words`)).toBeTruthy();
    expect(screen.queryByText(`${PREVIEW}.wordsCut`)).toBeNull();
    expect(mocks.getFileWords).toHaveBeenCalledWith("ws-1", "doc-1");
  });

  it("says only the first part is shown when truncated", async () => {
    mocks.getFileWords.mockResolvedValue({
      status: "read",
      truncated: true,
      text: "Long text",
    });
    show();
    expect(await screen.findByText("Long text")).toBeTruthy();
    expect(screen.getByText(`${PREVIEW}.wordsCut`)).toBeTruthy();
  });

  it.each(["empty", "unsupported", "unavailable"])(
    "shows the no-preview copy for status %s",
    async (status) => {
      mocks.getFileWords.mockResolvedValue({ status });
      show();
      expect(await screen.findByText(`${PREVIEW}.none`)).toBeTruthy();
    },
  );

  it("shows the no-preview copy when the read fails", async () => {
    mocks.getFileWords.mockRejectedValue(new Error("boom"));
    show();
    expect(await screen.findByText(`${PREVIEW}.none`)).toBeTruthy();
  });
});
