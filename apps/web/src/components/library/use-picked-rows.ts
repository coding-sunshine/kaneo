import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { DocumentSummary } from "@/fetchers/document/documents";
import { useDeleteDocument } from "@/hooks/mutations/document/use-document-mutations";
import { toast } from "@/lib/toast";

/**
 * The rows picked in the open folder, and deleting them together. Only a row
 * the person may change counts: move and delete both need that.
 */
export function usePickedRows(
  workspaceId: string,
  rows: DocumentSummary[] | undefined,
) {
  const { t } = useTranslation();
  const remove = useDeleteDocument(workspaceId);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const picked = (rows ?? []).filter(
    (row) => row.canEdit && selected.has(row.id),
  );

  const select = (ids: string[], on: boolean) =>
    setSelected((before) => {
      const next = new Set(before);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const clear = () => setSelected(new Set());

  // One after another. A page or folder with pages under it needs a choice
  // the person makes from its own menu: it stays, and is named.
  const deletePicked = async () => {
    setDeleting(true);
    const kept: string[] = [];
    for (const row of picked) {
      try {
        await remove.mutateAsync({ id: row.id });
      } catch {
        kept.push(row.title || t("navigation:documents.untitled"));
      }
    }
    setDeleting(false);
    clear();
    if (kept.length < picked.length) {
      toast.success(
        t("navigation:documents.library.deletedCount", {
          count: picked.length - kept.length,
        }),
      );
    }
    if (kept.length) {
      toast.error(
        t("navigation:documents.library.notDeleted", {
          names: kept.join(", "),
        }),
      );
    }
  };

  return { selected, picked, deleting, select, clear, deletePicked };
}
