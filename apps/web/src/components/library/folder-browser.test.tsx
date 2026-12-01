import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import {
  afterEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vite-plus/test";
import { toast } from "@/lib/toast";
import { FolderBrowser } from "./folder-browser";

const mocks = vi.hoisted(() => ({
  getDocuments: vi.fn(),
  getDocument: vi.fn(),
  getDocumentPageTree: vi.fn(),
  deleteDocument: vi.fn(),
  moveDocumentPage: vi.fn(),
  uploadToFolder: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("react-i18next", async () => {
  const en = (await import("../../../../../i18n/en-US.json")).default as Record<
    string,
    unknown
  >;
  const t = (key: string, values?: Record<string, unknown>) => {
    const [ns, path] = key.split(":");
    const lookup = (name: string) => {
      let found: unknown = en[ns];
      for (const part of name.split(".")) {
        found = (found as Record<string, unknown> | undefined)?.[part];
      }
      return found;
    };
    const plural =
      typeof values?.count === "number"
        ? lookup(`${path}_${values.count === 1 ? "one" : "other"}`)
        : undefined;
    const found = typeof plural === "string" ? plural : lookup(path ?? "");
    return typeof found === "string"
      ? found.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values?.[name]))
      : key;
  };
  return {
    useTranslation: () => ({ t }),
    initReactI18next: { type: "3rdParty", init: () => {} },
  };
});
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mocks.navigate,
  Link: ({
    children,
    to: _to,
    params: _params,
    search: _search,
    ...rest
  }: { children: ReactNode } & Record<string, unknown>) => (
    <a href="/" {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/fetchers/document/documents", () => ({
  getDocuments: mocks.getDocuments,
  getDocument: mocks.getDocument,
  getDocumentPageTree: mocks.getDocumentPageTree,
  createDocument: vi.fn(),
  deleteDocument: mocks.deleteDocument,
  moveDocumentPage: mocks.moveDocumentPage,
  updateDocument: vi.fn(),
}));
vi.mock("./upload-to-folder", () => ({
  uploadToFolder: mocks.uploadToFolder,
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const item = (
  id: string,
  title: string,
  isFolder: boolean,
  canEdit = true,
  file: {
    id: string;
    filename: string;
    mimeType: string;
    size: number;
    url: string;
  } | null = null,
) => ({
  id,
  title,
  isFolder,
  canEdit,
  scope: "workspace",
  parentName: null,
  file,
  createdAt: "2026-10-01T10:00:00.000Z",
  creatorName: "Ada",
  updatedAt: "2026-11-01T10:00:00.000Z",
});
const detail = (role: string) => ({
  id: "f1",
  title: "Specs",
  role,
  ancestors: [],
});

const fileRow = (
  id: string,
  filename: string,
  mimeType: string,
  size = 2048,
  url = `/files/${filename}`,
) =>
  item(id, filename, false, true, {
    id: `a-${id}`,
    filename,
    mimeType,
    size,
    url,
  });

const show = (folderId?: string, previewId?: string) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <FolderBrowser
        workspaceId="w1"
        folderId={folderId}
        previewId={previewId}
      />
    </QueryClientProvider>,
  );
const options = (title: string) =>
  screen.getByRole("button", { name: `Options for ${title}` });
const openOptions = async (title: string) => {
  const button = options(title);
  fireEvent.pointerDown(button);
  fireEvent.mouseDown(button);
  fireEvent.click(button);
  return screen.findByRole("menu");
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("FolderBrowser", () => {
  it("asks for the top of the Library and shows folders and pages by name", async () => {
    mocks.getDocuments.mockResolvedValue([
      item("f1", "Specs", true),
      item("p1", "Roadmap", false),
    ]);
    mocks.getDocumentPageTree.mockResolvedValue([]);
    show();
    expect(await screen.findByText("Specs")).toBeTruthy();
    expect(screen.getByText("Roadmap")).toBeTruthy();
    expect(mocks.getDocuments).toHaveBeenCalledWith("w1", {
      parentDocumentId: "root",
    });
    expect(mocks.getDocument).not.toHaveBeenCalled();
  });

  it("asks for the folder's own rows inside a folder", async () => {
    mocks.getDocument.mockResolvedValue(detail("owner"));
    mocks.getDocuments.mockResolvedValue([item("p1", "Roadmap", false)]);
    mocks.getDocumentPageTree.mockResolvedValue([]);
    show("f1");
    expect(await screen.findByText("Roadmap")).toBeTruthy();
    expect(mocks.getDocuments).toHaveBeenCalledWith("w1", {
      parentDocumentId: "f1",
    });
  });

  it("shows the empty state for an empty folder and for an empty top", async () => {
    mocks.getDocument.mockResolvedValue(detail("owner"));
    mocks.getDocuments.mockResolvedValue([]);
    mocks.getDocumentPageTree.mockResolvedValue([]);
    show("f1");
    expect(await screen.findByText("This folder is empty")).toBeTruthy();
    cleanup();
    show();
    expect(await screen.findByText("Nothing here yet")).toBeTruthy();
  });

  it("gives no options button for a row the reader cannot edit", async () => {
    mocks.getDocuments.mockResolvedValue([
      item("p1", "Locked", false, false),
      item("p2", "Open", false, true),
    ]);
    mocks.getDocumentPageTree.mockResolvedValue([]);
    show();
    await screen.findByText("Locked");
    expect(
      screen.queryByRole("button", { name: "Options for Locked" }),
    ).toBeNull();
    expect(options("Open")).toBeTruthy();
  });

  it("offers Rename, Move to, Copy link, Favorite and Move to trash on a folder", async () => {
    mocks.getDocuments.mockResolvedValue([item("f1", "Specs", true)]);
    mocks.getDocumentPageTree.mockResolvedValue([]);
    show();
    await screen.findByText("Specs");
    const menu = await openOptions("Specs");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((entry) => entry.textContent),
    ).toEqual(["Rename", "Move to…", "Copy link", "Favorite", "Move to trash"]);
  });

  it("offers no Rename on a page", async () => {
    mocks.getDocuments.mockResolvedValue([item("p1", "Roadmap", false)]);
    mocks.getDocumentPageTree.mockResolvedValue([]);
    show();
    await screen.findByText("Roadmap");
    const menu = await openOptions("Roadmap");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((entry) => entry.textContent),
    ).toEqual(["Move to…", "Copy link", "Favorite", "Move to trash"]);
  });

  it("shows New folder and New page to an editor", async () => {
    mocks.getDocument.mockResolvedValue(detail("edit"));
    mocks.getDocuments.mockResolvedValue([]);
    mocks.getDocumentPageTree.mockResolvedValue([]);
    show("f1");
    await screen.findByText("This folder is empty");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "New folder" })).toBeTruthy(),
    );
    expect(screen.getByRole("button", { name: "New page" })).toBeTruthy();
  });

  it("hides New folder and New page when the open folder is view only", async () => {
    mocks.getDocument.mockResolvedValue(detail("view"));
    mocks.getDocuments.mockResolvedValue([item("p1", "Roadmap", false, false)]);
    mocks.getDocumentPageTree.mockResolvedValue([]);
    show("f1");
    await screen.findByText("Roadmap");
    await waitFor(() => expect(mocks.getDocument).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "New folder" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New page" })).toBeNull();
  });

  it("shows the not-found message with a way back when the folder request fails", async () => {
    mocks.getDocument.mockRejectedValue(new Error("not found"));
    mocks.getDocuments.mockResolvedValue([]);
    mocks.getDocumentPageTree.mockResolvedValue([]);
    show("gone");
    expect(
      await screen.findByText(
        "This folder does not exist, or you cannot open it.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to Library" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New folder" })).toBeNull();
  });
});

const dropFiles = (target: HTMLElement, files: File[]) =>
  fireEvent.drop(target, { dataTransfer: { types: ["Files"], files } });
const pdf = (name: string) =>
  new File(["x"], name, { type: "application/pdf" });

describe("FolderBrowser uploads", () => {
  it("adds each dropped file to the folder and says how many arrived", async () => {
    mocks.getDocuments.mockResolvedValue([item("p1", "Roadmap", false)]);
    mocks.getDocumentPageTree.mockResolvedValue([]);
    mocks.uploadToFolder.mockResolvedValue({ id: "n" });
    show();
    const a = pdf("a.pdf");
    dropFiles(await screen.findByText("Roadmap"), [a]);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("1 file added"),
    );
    expect(mocks.uploadToFolder).toHaveBeenCalledWith({
      workspaceId: "w1",
      folderId: undefined,
      file: a,
    });
  });

  it("uploads every dropped file, and names the one that fails", async () => {
    mocks.getDocuments.mockResolvedValue([item("p1", "Roadmap", false)]);
    mocks.getDocumentPageTree.mockResolvedValue([]);
    mocks.uploadToFolder.mockImplementation(
      async ({ file }: { file: File }) => {
        if (file.name === "bad.pdf") throw new Error("too big");
        return { id: "n" };
      },
    );
    show();
    dropFiles(await screen.findByText("Roadmap"), [
      pdf("good.pdf"),
      pdf("bad.pdf"),
    ]);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "bad.pdf was not added: too big",
      ),
    );
    expect(mocks.uploadToFolder).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("1 file added"),
    );
  });

  it("uploads nothing when a viewer drops files", async () => {
    mocks.getDocument.mockResolvedValue(detail("view"));
    mocks.getDocuments.mockResolvedValue([item("p1", "Roadmap", false, false)]);
    mocks.getDocumentPageTree.mockResolvedValue([]);
    show("f1");
    const row = await screen.findByText("Roadmap");
    await waitFor(() => expect(mocks.getDocument).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "New folder" })).toBeNull(),
    );
    dropFiles(row, [pdf("a.pdf")]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.uploadToFolder).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("FolderBrowser files", () => {
  const tree = () => mocks.getDocumentPageTree.mockResolvedValue([]);

  it("shows a file's size and opens its preview through the address", async () => {
    mocks.getDocuments.mockResolvedValue([
      fileRow("p1", "spec.pdf", "application/pdf", 2048),
    ]);
    tree();
    show();
    expect(await screen.findByText("2.0 KB")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^spec\.pdf/ }));
    expect(mocks.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ search: { preview: "p1" } }),
    );
  });

  it("offers the download of the previewed file", async () => {
    mocks.getDocuments.mockResolvedValue([
      fileRow(
        "p1",
        "notes.docx",
        "application/vnd.ms-word",
        10,
        "/files/n.docx",
      ),
    ]);
    tree();
    show(undefined, "p1");
    const pane = await screen.findByRole("complementary", {
      name: "Preview of notes.docx",
    });
    const download = within(pane).getByRole("link", { name: "Download" });
    expect(download.getAttribute("href")).toBe("/files/n.docx");
  });

  it("shows an image in the preview from its url", async () => {
    mocks.getDocuments.mockResolvedValue([
      fileRow("p1", "logo.png", "image/png", 10, "/files/logo.png"),
    ]);
    tree();
    show(undefined, "p1");
    const pane = await screen.findByRole("complementary", {
      name: "Preview of logo.png",
    });
    expect(within(pane).getByRole("img").getAttribute("src")).toBe(
      "/files/logo.png",
    );
  });

  it("says a docx has no preview", async () => {
    mocks.getDocuments.mockResolvedValue([
      fileRow(
        "p1",
        "plan.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ]);
    tree();
    show(undefined, "p1");
    expect(
      await screen.findByText(
        "This type of file has no preview. Download it to open it.",
      ),
    ).toBeTruthy();
  });

  it("fetches a PDF with the session and shows it from a local address", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(4),
    });
    vi.stubGlobal("fetch", fetchMock);
    const create = vi.fn(() => "blob:local-pdf");
    const revoke = vi.fn();
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
    onTestFinished(() => {
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
    });
    mocks.getDocuments.mockResolvedValue([
      fileRow("p1", "spec.pdf", "application/pdf", 10, "/files/spec.pdf"),
    ]);
    tree();
    show(undefined, "p1");
    const frame = await screen.findByTitle("Preview of spec.pdf");
    expect(frame.getAttribute("src")).toBe("blob:local-pdf");
    expect(fetchMock).toHaveBeenCalledWith("/files/spec.pdf", {
      credentials: "include",
    });
  });
});

describe("FolderBrowser selection", () => {
  const pick = (title: string) =>
    fireEvent.click(screen.getByRole("checkbox", { name: `Select ${title}` }));
  const rows = () => {
    mocks.getDocuments.mockResolvedValue([
      item("a", "Alpha", false),
      item("b", "Beta", false),
    ]);
    mocks.getDocumentPageTree.mockResolvedValue([
      {
        id: "plans",
        title: "Plans",
        icon: null,
        parentDocumentId: null,
        isFolder: true,
      },
    ]);
  };

  it("shows how many rows are picked", async () => {
    rows();
    show();
    await screen.findByText("Alpha");
    pick("Alpha");
    pick("Beta");
    const bar = screen.getByRole("toolbar");
    expect(within(bar).getByText("2 selected")).toBeTruthy();
  });

  it("deletes every picked row and names the one that is refused", async () => {
    rows();
    mocks.deleteDocument.mockImplementation(
      async (_workspaceId: string, id: string) => {
        if (id === "b") throw new Error("has pages");
        return { id };
      },
    );
    show();
    await screen.findByText("Alpha");
    pick("Alpha");
    pick("Beta");
    fireEvent.click(screen.getByRole("button", { name: "Move to trash" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining("Not deleted: Beta."),
      ),
    );
    expect(mocks.deleteDocument.mock.calls.map((call) => call[1])).toEqual([
      "a",
      "b",
    ]);
    expect(toast.success).toHaveBeenCalledWith("1 item moved to trash");
  });

  it("moves every picked row into the chosen folder", async () => {
    rows();
    mocks.moveDocumentPage.mockImplementation(
      async (_workspaceId: string, id: string) => ({ id }),
    );
    show();
    await screen.findByText("Alpha");
    pick("Alpha");
    pick("Beta");
    fireEvent.click(screen.getByRole("button", { name: "Move to…" }));
    expect(await screen.findByText("Move 2 items")).toBeTruthy();
    fireEvent.click(await screen.findByRole("radio", { name: "Plans" }));
    fireEvent.click(screen.getByRole("button", { name: "Move here" }));
    await waitFor(() =>
      expect(mocks.moveDocumentPage).toHaveBeenCalledTimes(2),
    );
    expect(mocks.moveDocumentPage).toHaveBeenCalledWith("w1", "a", "plans");
    expect(mocks.moveDocumentPage).toHaveBeenCalledWith("w1", "b", "plans");
  });

  it("gives a row the reader cannot edit no checkbox", async () => {
    mocks.getDocuments.mockResolvedValue([
      item("a", "Alpha", false),
      item("l", "Locked", false, false),
    ]);
    mocks.getDocumentPageTree.mockResolvedValue([]);
    show();
    await screen.findByText("Locked");
    expect(screen.getByRole("checkbox", { name: "Select Alpha" })).toBeTruthy();
    expect(
      screen.queryByRole("checkbox", { name: "Select Locked" }),
    ).toBeNull();
  });
});

describe("FolderBrowser layout", () => {
  it("switches rows to tiles and remembers the choice", async () => {
    mocks.getDocuments.mockResolvedValue([item("a", "Alpha", false)]);
    mocks.getDocumentPageTree.mockResolvedValue([]);
    show();
    await screen.findByText("Alpha");
    // The list has Visibility and Last activity columns, the grid has none.
    expect(screen.getByText("Visibility")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Grid" }));
    await waitFor(() => expect(screen.queryByText("Visibility")).toBeNull());
    expect(screen.getByText("Alpha")).toBeTruthy();
    expect(window.localStorage.getItem("kaneo:library-view")).toBe('"grid"');
    cleanup();
    show();
    await screen.findByText("Alpha");
    expect(screen.queryByText("Visibility")).toBeNull();
  });
});
