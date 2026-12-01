import { Ellipsis } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import type { DocumentSummary } from "@/fetchers/document/documents";
import { cn } from "@/lib/cn";

export type RowAction = "rename" | "move" | "delete";

type RowMenuProps = {
  row: DocumentSummary;
  title: string;
  className?: string;
  onAction: (action: RowAction, row: DocumentSummary) => void;
};

/** Rename, move and delete for one row: the way to do each without dragging. */
export function RowMenu({ row, title, className, onAction }: RowMenuProps) {
  const { t } = useTranslation();
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className={cn("relative z-10 max-sm:size-10", className)}
            aria-label={t("navigation:documents.library.rowOptions", { title })}
          />
        }
      >
        <Ellipsis aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-44">
        {row.isFolder && (
          <MenuItem onClick={() => onAction("rename", row)}>
            {t("navigation:documents.library.rename")}
          </MenuItem>
        )}
        <MenuItem onClick={() => onAction("move", row)}>
          {t("navigation:documents.library.moveTo")}
        </MenuItem>
        <MenuItem variant="destructive" onClick={() => onAction("delete", row)}>
          {t("navigation:documents.library.delete")}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
