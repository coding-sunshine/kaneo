import { client } from "@kaneo/libs";
import { HttpError } from "@/lib/http-error";

const library = client.library.workspace[":workspaceId"];

/** An answer from the Library's pages and files; with a folder, from it. */
export async function askLibrary(
  workspaceId: string,
  question: string,
  folderId?: string,
) {
  const response = await library.ask.$post({
    param: { workspaceId },
    json: { question, ...(folderId ? { folderId } : {}) },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export type LibraryAnswer = Awaited<ReturnType<typeof askLibrary>>;

export async function summarizeFolder(workspaceId: string, folderId: string) {
  const response = await library.folder[":folderId"].summary.$post({
    param: { workspaceId, folderId },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export type FolderSummary = Awaited<ReturnType<typeof summarizeFolder>>;

const page = library.document[":documentId"];

/** A title, a folder and a topic proposed for a page. Changes nothing. */
export async function proposeFiling(workspaceId: string, documentId: string) {
  const response = await page["filing-proposal"].$post({
    param: { workspaceId, documentId },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export type FilingProposal = Awaited<ReturnType<typeof proposeFiling>>;

/** The words read from the file a page holds. */
export async function getFileWords(workspaceId: string, documentId: string) {
  const response = await page["file-words"].$get({
    param: { workspaceId, documentId },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}
