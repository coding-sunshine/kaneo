import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { documentsKey } from "@/hooks/queries/document/use-documents";
import { toast } from "@/lib/toast";
import { uploadToFolder } from "./upload-to-folder";

/**
 * Adds files to a folder, one page per file and one after another, so a
 * refusal names its file and the rest still arrive.
 */
export function useFolderUpload(
  workspaceId: string,
  folderId?: string,
  /** Told which pages arrived, once the list shows them. */
  onAdded?: (pages: { id: string; title: string }[]) => void,
) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [uploading, setUploading] = useState(0);

  const upload = async (files: File[]) => {
    if (!files.length) return;
    setUploading(files.length);
    const added: { id: string; title: string }[] = [];
    for (const file of files) {
      try {
        const page = await uploadToFolder({ workspaceId, folderId, file });
        added.push({ id: page.id, title: page.title });
      } catch (error) {
        toast.error(
          t("navigation:documents.library.uploadFailed", {
            name: file.name,
            reason: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    }
    setUploading(0);
    if (!added.length) return;
    toast.success(
      t("navigation:documents.library.uploaded", { count: added.length }),
    );
    await queryClient.invalidateQueries({
      queryKey: [...documentsKey(workspaceId), "list"],
    });
    onAdded?.(added);
  };

  return { uploading, upload };
}
