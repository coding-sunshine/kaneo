import type {
  FileSource,
  LibraryFile,
} from "@/fetchers/file-library/get-files";

export type FileGroup = { key: string; label: string; files: LibraryFile[] };

/**
 * Ticket files by team, with a team's files kept together ticket by ticket;
 * chat files by channel. Groups and tickets keep the order their newest file
 * gives them. Any other list is one group with no label.
 */
export function groupFiles(
  files: LibraryFile[],
  source: FileSource | undefined,
  directMessage: string,
): FileGroup[] {
  if (source !== "ticket" && source !== "chat") {
    return files.length ? [{ key: "", label: "", files }] : [];
  }
  const groups = new Map<string, FileGroup>();
  for (const file of files) {
    const { source: from } = file;
    const key = source === "ticket" ? (from.projectId ?? "") : from.id;
    const label =
      source === "ticket"
        ? (from.teamName ?? "")
        : from.isDirect
          ? directMessage
          : `#${from.name}`;
    const group = groups.get(key) ?? { key, label, files: [] };
    group.files.push(file);
    groups.set(key, group);
  }
  if (source === "ticket") {
    for (const group of groups.values()) {
      const order = [...new Set(group.files.map((file) => file.source.id))];
      group.files.sort(
        (a, b) => order.indexOf(a.source.id) - order.indexOf(b.source.id),
      );
    }
  }
  return [...groups.values()];
}
