import { describe, expect, it } from "vite-plus/test";
import { documentFileContentType } from "./file-types";

describe("documentFileContentType", () => {
  it("stores HTML as plain text so it is never rendered", () => {
    expect(documentFileContentType("page.html")).toBe("text/plain");
    expect(documentFileContentType("PAGE.HTM")).toBe("text/plain");
  });

  it("accepts ZIP and still refuses SVG and other archives", () => {
    expect(documentFileContentType("files.zip")).toBe("application/zip");
    expect(documentFileContentType("logo.svg")).toBeNull();
    expect(documentFileContentType("files.7z")).toBeNull();
  });
});
