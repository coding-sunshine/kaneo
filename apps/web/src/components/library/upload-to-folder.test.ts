import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { uploadToFolder } from "./upload-to-folder";

const mocks = vi.hoisted(() => ({
  createDocument: vi.fn(),
  deleteDocument: vi.fn(),
  updateDocument: vi.fn(),
  uploadDocumentFile: vi.fn(),
}));

vi.mock("@/fetchers/document/documents", () => ({
  createDocument: mocks.createDocument,
  deleteDocument: mocks.deleteDocument,
  updateDocument: mocks.updateDocument,
}));
vi.mock("@/lib/upload-document-file", () => ({
  uploadDocumentFile: mocks.uploadDocumentFile,
}));

const file = (name: string, type: string) => new File(["data"], name, { type });

afterEach(() => vi.clearAllMocks());

describe("uploadToFolder", () => {
  it("makes a page named after the file in the folder and links the file in it", async () => {
    mocks.createDocument.mockResolvedValue({ id: "p1" });
    mocks.uploadDocumentFile.mockResolvedValue({
      filename: "plan.pdf",
      url: "/files/plan.pdf",
      kind: "file",
    });
    mocks.updateDocument.mockResolvedValue({ id: "p1" });
    const upload = file("plan.pdf", "application/pdf");

    await uploadToFolder({ workspaceId: "w1", folderId: "f1", file: upload });

    expect(mocks.createDocument).toHaveBeenCalledWith({
      workspaceId: "w1",
      title: "plan.pdf",
      parentDocumentId: "f1",
    });
    expect(mocks.uploadDocumentFile).toHaveBeenCalledWith({
      workspaceId: "w1",
      documentId: "p1",
      file: upload,
    });
    expect(mocks.updateDocument).toHaveBeenCalledWith("w1", "p1", {
      content: "[plan.pdf](/files/plan.pdf)",
    });
    expect(mocks.deleteDocument).not.toHaveBeenCalled();
  });

  it("embeds an image instead of linking it", async () => {
    mocks.createDocument.mockResolvedValue({ id: "p1" });
    mocks.uploadDocumentFile.mockResolvedValue({
      filename: "logo.png",
      url: "/files/logo.png",
      kind: "image",
    });
    mocks.updateDocument.mockResolvedValue({ id: "p1" });

    await uploadToFolder({
      workspaceId: "w1",
      file: file("logo.png", "image/png"),
    });

    expect(mocks.createDocument).toHaveBeenCalledWith(
      expect.objectContaining({ parentDocumentId: undefined }),
    );
    expect(mocks.updateDocument).toHaveBeenCalledWith("w1", "p1", {
      content: "![logo.png](/files/logo.png)",
    });
  });

  it("takes back the page it made and rethrows when the upload fails", async () => {
    mocks.createDocument.mockResolvedValue({ id: "p1" });
    mocks.uploadDocumentFile.mockRejectedValue(new Error("too big"));
    mocks.deleteDocument.mockResolvedValue(undefined);

    await expect(
      uploadToFolder({ workspaceId: "w1", file: file("a.pdf", "x") }),
    ).rejects.toThrow("too big");

    expect(mocks.deleteDocument).toHaveBeenCalledWith("w1", "p1");
    expect(mocks.updateDocument).not.toHaveBeenCalled();
  });

  it("still reports the upload error when taking the page back also fails", async () => {
    mocks.createDocument.mockResolvedValue({ id: "p1" });
    mocks.uploadDocumentFile.mockRejectedValue(new Error("too big"));
    mocks.deleteDocument.mockRejectedValue(new Error("gone"));

    await expect(
      uploadToFolder({ workspaceId: "w1", file: file("a.pdf", "x") }),
    ).rejects.toThrow("too big");
  });
});
