import type { DocumentPage } from "@/fetchers/document/documents";

export type FolderChoice = { id: string; title: string; depth: number };

/**
 * The folders a row may move into, in tree order with their depth. A folder
 * cannot go into itself or a folder under it, so each of `movingIds` and
 * everything below it is left out.
 */
export function folderChoices(
  pages: DocumentPage[],
  movingIds: readonly string[] = [],
): FolderChoice[] {
  const folders = pages.filter((page) => page.isFolder);
  const ids = new Set(folders.map((folder) => folder.id));
  const under = new Map<string | null, DocumentPage[]>();
  for (const folder of folders) {
    // A folder inside a page, or inside something hidden, lists at the top.
    const parent =
      folder.parentDocumentId && ids.has(folder.parentDocumentId)
        ? folder.parentDocumentId
        : null;
    under.set(parent, [...(under.get(parent) ?? []), folder]);
  }
  const choices: FolderChoice[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const folder of under.get(parent) ?? []) {
      if (movingIds.includes(folder.id)) continue;
      choices.push({ id: folder.id, title: folder.title, depth });
      walk(folder.id, depth + 1);
    }
  };
  walk(null, 0);
  return choices;
}
