import {
  createDocument,
  deleteDocument,
  updateDocument,
} from "@/fetchers/document/documents";
import { uploadDocumentFile } from "@/lib/upload-document-file";

/**
 * A file in a folder is a page that holds it: the page is named after the
 * file, lives where the folder lives, and its text is the link to the file.
 * So the file gets a place, sharing, comments and search like any page. A
 * page whose upload fails is taken back, so no empty page is left behind.
 */
export async function uploadToFolder({
  workspaceId,
  folderId,
  file,
}: {
  workspaceId: string;
  folderId?: string;
  file: File;
}) {
  const page = await createDocument({
    workspaceId,
    title: file.name,
    parentDocumentId: folderId,
  });
  try {
    const asset = await uploadDocumentFile({
      workspaceId,
      documentId: page.id,
      file,
    });
    const link = `[${asset.filename}](${asset.url})`;
    return await updateDocument(workspaceId, page.id, {
      content: asset.kind === "image" ? `!${link}` : link,
    });
  } catch (error) {
    await deleteDocument(workspaceId, page.id).catch(() => undefined);
    throw error;
  }
}
