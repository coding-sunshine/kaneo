import { FolderInput, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

type SelectionBarProps = {
  count: number;
  busy: boolean;
  onMove: () => void;
  onDelete: () => void;
  onClear: () => void;
};

/** What to do with the picked rows. It takes the place of the column names. */
export function SelectionBar({
  count,
  busy,
  onMove,
  onDelete,
  onClear,
}: SelectionBarProps) {
  const { t } = useTranslation();
  return (
    <div
      role="toolbar"
      aria-label={t("navigation:documents.library.selection")}
      className="mt-2 flex h-9 items-center gap-1.5 rounded-md bg-accent/60 ps-2.5 pe-1 text-[13px] sm:h-8"
    >
      <span role="status" className="me-auto font-medium tabular-nums">
        {t("navigation:documents.library.selected", { count })}
      </span>
      <Button variant="ghost" size="xs" disabled={busy} onClick={onMove}>
        <FolderInput aria-hidden />
        {t("navigation:documents.library.moveTo")}
      </Button>
      <Button variant="ghost" size="xs" disabled={busy} onClick={onDelete}>
        <Trash2 aria-hidden />
        {t("navigation:documents.library.delete")}
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t("navigation:documents.library.clearSelection")}
        onClick={onClear}
      >
        <X aria-hidden />
      </Button>
    </div>
  );
}
