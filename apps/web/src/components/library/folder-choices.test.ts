import { describe, expect, it } from "vite-plus/test";
import type { DocumentPage } from "@/fetchers/document/documents";
import { folderChoices } from "./folder-choices";

const page = (
  id: string,
  parentDocumentId: string | null,
  isFolder = true,
): DocumentPage => ({ id, title: id, icon: null, isFolder, parentDocumentId });

describe("folderChoices", () => {
  const pages = [
    page("a", null),
    page("a1", "a"),
    page("a2", "a1"),
    page("b", null),
    page("doc", "a", false),
    page("inDoc", "doc"),
  ];

  it("lists folders in tree order with their depth, and no pages", () => {
    expect(folderChoices(pages)).toEqual([
      { id: "a", title: "a", depth: 0 },
      { id: "a1", title: "a1", depth: 1 },
      { id: "a2", title: "a2", depth: 2 },
      { id: "b", title: "b", depth: 0 },
      { id: "inDoc", title: "inDoc", depth: 0 },
    ]);
  });

  it("leaves out the folder that moves and every folder under it", () => {
    expect(folderChoices(pages, ["a"]).map((choice) => choice.id)).toEqual([
      "b",
      "inDoc",
    ]);
  });

  it("leaves out each of several moving folders and every folder under them", () => {
    expect(
      folderChoices(pages, ["a1", "b"]).map((choice) => choice.id),
    ).toEqual(["a", "inDoc"]);
  });
});
