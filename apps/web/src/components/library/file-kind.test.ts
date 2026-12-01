import { describe, expect, it } from "vite-plus/test";
import { previewKind } from "./file-kind";

describe("previewKind", () => {
  it("shows png and jpeg as images", () => {
    expect(previewKind("image/png")).toBe("image");
    expect(previewKind("image/jpeg")).toBe("image");
  });

  it("ignores a parameter and the case of the type", () => {
    expect(previewKind("image/jpeg; charset=binary")).toBe("image");
    expect(previewKind("IMAGE/PNG")).toBe("image");
  });

  it("opens a pdf in the viewer", () => {
    expect(previewKind("application/pdf")).toBe("pdf");
  });

  it("never previews svg, which the API serves as a download", () => {
    expect(previewKind("image/svg+xml")).toBe("none");
  });

  it("has no preview for office documents", () => {
    expect(
      previewKind(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ).toBe("none");
  });
});
