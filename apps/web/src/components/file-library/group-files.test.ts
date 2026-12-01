import { describe, expect, it } from "vite-plus/test";
import type { LibraryFile } from "@/fetchers/file-library/get-files";
import { groupFiles } from "./group-files";

const file = (
  id: string,
  source: Partial<LibraryFile["source"]>,
): LibraryFile => ({
  id,
  filename: `${id}.pdf`,
  mimeType: "application/pdf",
  size: 1,
  createdAt: "2026-12-01T00:00:00.000Z",
  url: `/asset/${id}`,
  addedBy: null,
  source: {
    kind: "ticket",
    id: "t1",
    name: "Ticket",
    projectId: null,
    teamName: null,
    number: null,
    messageId: null,
    isDirect: false,
    ...source,
  },
});

describe("groupFiles", () => {
  it("keeps one unlabelled group when no single source is chosen", () => {
    const files = [file("a", {}), file("b", { kind: "chat", id: "c1" })];
    expect(groupFiles(files, undefined, "DM")).toEqual([
      { key: "", label: "", files },
    ]);
    expect(groupFiles([], undefined, "DM")).toEqual([]);
  });

  it("groups ticket files by team and keeps a ticket's files together", () => {
    const eng = { projectId: "p1", teamName: "Engineering" };
    const groups = groupFiles(
      [
        file("a", { ...eng, id: "t1" }),
        file("b", { projectId: "p2", teamName: "Design", id: "t9" }),
        file("c", { ...eng, id: "t2" }),
        file("d", { ...eng, id: "t1" }),
      ],
      "ticket",
      "DM",
    );
    expect(groups.map((group) => group.label)).toEqual([
      "Engineering",
      "Design",
    ]);
    expect(groups[0]?.files.map((item) => item.id)).toEqual(["a", "d", "c"]);
  });

  it("groups chat files by channel and names a direct message", () => {
    const groups = groupFiles(
      [
        file("a", { kind: "chat", id: "c1", name: "general" }),
        file("b", { kind: "chat", id: "c2", name: "", isDirect: true }),
        file("c", { kind: "chat", id: "c1", name: "general" }),
      ],
      "chat",
      "Direct message",
    );
    expect(groups.map((group) => [group.label, group.files.length])).toEqual([
      ["#general", 2],
      ["Direct message", 1],
    ]);
  });
});
