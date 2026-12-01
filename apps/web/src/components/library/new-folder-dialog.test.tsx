import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { NewFolderDialog } from "./new-folder-dialog";

const mocks = vi.hoisted(() => ({ createDocument: vi.fn() }));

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
  createDocument: mocks.createDocument,
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const show = (parentId?: string, onClose = vi.fn()) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NewFolderDialog workspaceId="w1" parentId={parentId} onClose={onClose} />
    </QueryClientProvider>,
  );
const name = () => screen.getByRole("textbox", { name: "Folder name" });
const create = () => screen.getByRole("button", { name: "Create folder" });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("NewFolderDialog", () => {
  it("keeps Create disabled until a name is typed", () => {
    show();
    expect((create() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(name(), { target: { value: "   " } });
    expect((create() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(name(), { target: { value: "Specs" } });
    expect((create() as HTMLButtonElement).disabled).toBe(false);
  });

  it("creates a folder with the trimmed name inside the given parent", async () => {
    mocks.createDocument.mockResolvedValue({ id: "f2" });
    const onClose = vi.fn();
    show("parent-1", onClose);
    fireEvent.change(name(), { target: { value: "  Specs  " } });
    fireEvent.click(create());
    await waitFor(() =>
      expect(mocks.createDocument).toHaveBeenCalledWith({
        workspaceId: "w1",
        title: "Specs",
        isFolder: true,
        parentDocumentId: "parent-1",
      }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("offers the private box only at the top, and sends private when ticked", async () => {
    mocks.createDocument.mockResolvedValue({ id: "f3" });
    show();
    const box = screen.getByRole("checkbox", {
      name: "Only I can see this folder",
    });
    fireEvent.change(name(), { target: { value: "Mine" } });
    fireEvent.click(box);
    fireEvent.click(create());
    await waitFor(() => expect(mocks.createDocument).toHaveBeenCalledTimes(1));
    const sent = mocks.createDocument.mock.calls[0][0];
    expect(sent).toMatchObject({
      title: "Mine",
      isFolder: true,
      private: true,
    });
    expect(sent.parentDocumentId).toBeUndefined();
  });

  it("does not send private unless the box is ticked", async () => {
    mocks.createDocument.mockResolvedValue({ id: "f4" });
    show();
    fireEvent.change(name(), { target: { value: "Shared" } });
    fireEvent.click(create());
    await waitFor(() => expect(mocks.createDocument).toHaveBeenCalledTimes(1));
    expect(mocks.createDocument.mock.calls[0][0]).not.toHaveProperty("private");
  });

  it("hides the private box inside a folder", () => {
    show("parent-1");
    expect(
      screen.queryByRole("checkbox", { name: "Only I can see this folder" }),
    ).toBeNull();
  });
});
