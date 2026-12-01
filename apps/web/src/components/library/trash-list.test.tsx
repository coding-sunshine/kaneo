import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { DocumentSummary } from "@/fetchers/document/documents";
import { TrashList } from "./trash-list";

const mocks = vi.hoisted(() => ({ restoreDocument: vi.fn() }));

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
  restoreDocument: mocks.restoreDocument,
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const doc = (id: string, title: string, isFolder = false) =>
  ({
    id,
    title,
    isFolder,
    updatedAt: "2026-11-01T10:00:00.000Z",
  }) as unknown as DocumentSummary;

const show = (documents: DocumentSummary[]) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TrashList workspaceId="w1" documents={documents} />
    </QueryClientProvider>,
  );

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("TrashList", () => {
  it("shows the empty state when nothing is deleted", () => {
    show([]);
    expect(screen.getByText("Trash is empty")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("lists each deleted page and folder with its own Restore button", () => {
    show([doc("d1", "Old plan"), doc("f1", "Old folder", true)]);
    expect(screen.getByText("Old plan")).toBeTruthy();
    expect(screen.getByText("Old folder")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(
      screen.getByRole("button", { name: "Restore Old plan" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Restore Old folder" }),
    ).toBeTruthy();
  });

  it("restores the document whose button was clicked", async () => {
    mocks.restoreDocument.mockResolvedValue({ id: "f1" });
    show([doc("d1", "Old plan"), doc("f1", "Old folder", true)]);
    fireEvent.click(screen.getByRole("button", { name: "Restore Old folder" }));
    await waitFor(() =>
      expect(mocks.restoreDocument).toHaveBeenCalledWith("w1", "f1"),
    );
    expect(mocks.restoreDocument).toHaveBeenCalledTimes(1);
  });

  it("names an untitled document Untitled", () => {
    show([doc("d2", "")]);
    expect(
      screen.getByRole("button", { name: "Restore Untitled" }),
    ).toBeTruthy();
  });
});
