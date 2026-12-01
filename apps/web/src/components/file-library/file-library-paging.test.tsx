import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { FileLibrary } from "./file-library";

const getFiles = vi.hoisted(() => vi.fn());

vi.mock("@/fetchers/file-library/get-files", () => ({ getFiles }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/file-library/file-library-row", () => ({
  FileLibraryRow: ({ file }: { file: { filename: string } }) => (
    <li>{file.filename}</li>
  ),
}));

const file = (id: string) => ({ id, filename: `${id}.pdf` });

function renderLibrary() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <FileLibrary workspaceId="w1" />
    </QueryClientProvider>,
  );
}

describe("FileLibrary paging", () => {
  afterEach(() => {
    cleanup();
    getFiles.mockReset();
  });

  it("loads the next page with the cursor and appends without duplicates", async () => {
    getFiles
      .mockResolvedValueOnce({
        files: [file("a"), file("b")],
        nextCursor: "c1",
      })
      .mockResolvedValueOnce({
        files: [file("b"), file("c")],
        nextCursor: null,
      });
    renderLibrary();

    const button = await screen.findByRole("button", {
      name: "navigation:files.loadMore",
    });
    fireEvent.click(button);

    expect(await screen.findByText("c.pdf")).toBeTruthy();
    expect(getFiles).toHaveBeenLastCalledWith(
      "w1",
      { q: undefined, source: undefined, images: false },
      "c1",
    );
    expect(screen.getAllByText("b.pdf")).toHaveLength(1);
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("hides Load more when there is no cursor", async () => {
    getFiles.mockResolvedValue({ files: [file("a")], nextCursor: null });
    renderLibrary();

    expect(await screen.findByText("a.pdf")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("starts over from the first page when the search changes", async () => {
    getFiles
      .mockResolvedValueOnce({ files: [file("a")], nextCursor: "c1" })
      .mockResolvedValueOnce({ files: [file("m")], nextCursor: null });
    renderLibrary();
    await screen.findByText("a.pdf");

    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "m" },
    });

    expect(await screen.findByText("m.pdf")).toBeTruthy();
    expect(getFiles).toHaveBeenLastCalledWith(
      "w1",
      { q: "m", source: undefined, images: false },
      undefined,
    );
  });
});
