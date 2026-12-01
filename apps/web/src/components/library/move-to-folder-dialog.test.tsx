import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { MoveToFolderDialog } from "./move-to-folder-dialog";

const mocks = vi.hoisted(() => ({
  getDocumentPageTree: vi.fn(),
  moveDocumentPage: vi.fn(),
}));

vi.mock("react-i18next", async () => {
  const en = (await import("../../../../../i18n/en-US.json")).default as Record<
    string,
    unknown
  >;
  const t = (key: string, values?: Record<string, unknown>) => {
    const [ns, path] = key.split(":");
    let found: unknown = en[ns];
    for (const part of (path ?? "").split(".")) {
      found = (found as Record<string, unknown> | undefined)?.[part];
    }
    return typeof found === "string"
      ? found.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values?.[name]))
      : key;
  };
  return {
    useTranslation: () => ({ t }),
    initReactI18next: { type: "3rdParty", init: () => {} },
  };
});
vi.mock("@/fetchers/document/documents", () => ({
  getDocumentPageTree: mocks.getDocumentPageTree,
  moveDocumentPage: mocks.moveDocumentPage,
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const row = (
  id: string,
  title: string,
  parentDocumentId: string | null,
  isFolder: boolean,
) => ({ id, title, icon: null, parentDocumentId, isFolder });

// Library > Specs > Drafts, Library > Plans, and a page "Notes" at the top.
const TREE = [
  row("specs", "Specs", null, true),
  row("drafts", "Drafts", "specs", true),
  row("plans", "Plans", null, true),
  row("notes", "Notes", null, false),
];

const show = (
  id: string,
  title: string,
  currentParentId: string | null,
  onMoved?: () => void,
) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MoveToFolderDialog
        workspaceId="w1"
        rows={[{ id, title }]}
        currentParentId={currentParentId}
        onClose={vi.fn()}
        onMoved={onMoved}
      />
    </QueryClientProvider>,
  );
const radios = () =>
  screen
    .getAllByRole("radio")
    .map((radio) => radio.closest("label")?.textContent);
const moveHere = () =>
  screen.getByRole("button", { name: "Move here" }) as HTMLButtonElement;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("MoveToFolderDialog", () => {
  it("lists Library and the folders, not the pages", async () => {
    mocks.getDocumentPageTree.mockResolvedValue(TREE);
    show("notes", "Notes", null);
    await screen.findByRole("radio", { name: "Specs" });
    expect(radios()).toEqual(["Library", "Specs", "Drafts", "Plans"]);
    expect(screen.queryByRole("radio", { name: "Notes" })).toBeNull();
  });

  it("leaves out the moving folder and the folders under it", async () => {
    mocks.getDocumentPageTree.mockResolvedValue(TREE);
    show("specs", "Specs", null);
    await screen.findByRole("radio", { name: /^Plans/ });
    expect(radios()).toEqual(["Library", "Plans"]);
  });

  it("starts on the current parent and cannot move until another is picked", async () => {
    mocks.getDocumentPageTree.mockResolvedValue(TREE);
    show("notes", "Notes", "plans");
    const plans = await screen.findByRole("radio", { name: /^Plans/ });
    expect(plans.getAttribute("aria-checked")).toBe("true");
    expect(moveHere().disabled).toBe(true);

    fireEvent.click(screen.getByRole("radio", { name: "Specs" }));
    expect(moveHere().disabled).toBe(false);
    fireEvent.click(screen.getByRole("radio", { name: /^Plans/ }));
    expect(moveHere().disabled).toBe(true);
  });

  it("moves into the picked folder", async () => {
    mocks.getDocumentPageTree.mockResolvedValue(TREE);
    mocks.moveDocumentPage.mockResolvedValue({ id: "notes" });
    show("notes", "Notes", null);
    fireEvent.click(await screen.findByRole("radio", { name: "Drafts" }));
    fireEvent.click(moveHere());
    await waitFor(() =>
      expect(mocks.moveDocumentPage).toHaveBeenCalledWith(
        "w1",
        "notes",
        "drafts",
      ),
    );
  });

  it("sends null when Library is picked", async () => {
    mocks.getDocumentPageTree.mockResolvedValue(TREE);
    mocks.moveDocumentPage.mockResolvedValue({ id: "notes" });
    show("notes", "Notes", "plans");
    await screen.findByRole("radio", { name: /^Plans/ });
    fireEvent.click(screen.getByRole("radio", { name: "Library" }));
    fireEvent.click(moveHere());
    await waitFor(() =>
      expect(mocks.moveDocumentPage).toHaveBeenCalledWith("w1", "notes", null),
    );
  });

  it("says so when there are no folders", async () => {
    mocks.getDocumentPageTree.mockResolvedValue([
      row("n", "Notes", null, false),
    ]);
    show("n", "Notes", null);
    expect(
      await screen.findByText("No folders yet. Make one first."),
    ).toBeTruthy();
  });
});
