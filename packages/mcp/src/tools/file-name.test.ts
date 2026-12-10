import { describe, expect, it } from "vite-plus/test";
import { pickFileName } from "./file-name.js";

describe("pickFileName", () => {
  it("adds the mime extension to an extensionless ChatGPT download url", () => {
    const name = pickFileName({
      downloadUrl: "https://files.oaiusercontent.com/file-abc?se=2026-01-01",
      fileId: "file-abc",
      mimeType: "application/pdf",
    });
    expect(name).toBe("file-abc.pdf");
  });

  it("keeps file_name when it has an allowed extension", () => {
    expect(
      pickFileName({
        fileName: "Report.PDF",
        mimeType: "image/png",
        downloadUrl: "https://x.test/a",
      }),
    ).toBe("Report.PDF");
  });

  it("falls back to filename, then the url segment", () => {
    expect(
      pickFileName({ filename: "a.csv", downloadUrl: "https://x.test/b.pdf" }),
    ).toBe("a.csv");
    expect(pickFileName({ downloadUrl: "https://x.test/p/b.png" })).toBe(
      "b.png",
    );
  });

  it("appends the extension to a name that lacks one", () => {
    expect(
      pickFileName({ fileName: "file_abc", mimeType: "application/pdf" }),
    ).toBe("file_abc.pdf");
  });

  it("uses file_id when nothing else names the file", () => {
    expect(pickFileName({ fileId: "file-9", mimeType: "image/jpeg" })).toBe(
      "file-9.jpg",
    );
  });

  it("leaves the name alone for an unknown mime type, and returns undefined with no name", () => {
    expect(pickFileName({ fileName: "x", mimeType: "text/html" })).toBe("x");
    expect(pickFileName({})).toBeUndefined();
  });
});
