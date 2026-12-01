import { Ellipsis, Link2, Star } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useCopyDocumentLink } from "@/components/documents/use-copy-document-link";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import type { DocumentSummary } from "@/fetchers/document/documents";
import { useFavorite } from "@/hooks/queries/favorite/use-favorites";
import { cn } from "@/lib/cn";

export type RowAction = "rename" | "move" | "delete";

type RowMenuProps = {
  workspaceId: string;
  row: DocumentSummary;
  title: string;
  className?: string;
  onAction: (action: RowAction, row: DocumentSummary) => void;
};

/** Rename, move, copy link, favorite and delete for one row: the way to do each without dragging. */
export function RowMenu({
  workspaceId,
  row,
  title,
  className,
  onAction,
}: RowMenuProps) {
  const { t } = useTranslation();
  const copyLink = useCopyDocumentLink(workspaceId, row.id);
  const favorite = useFavorite(workspaceId, {
    type: "document",
    targetId: row.id,
  });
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
        <MenuItem onClick={copyLink}>
          <Link2 aria-hidden />
          {t("navigation:documents.copyLink")}
        </MenuItem>
        <MenuItem onClick={favorite.toggle}>
          <Star aria-hidden />
          {favorite.isFavorite
            ? t("navigation:documents.unfavorite")
            : t("navigation:documents.favorite")}
        </MenuItem>
        <MenuItem variant="destructive" onClick={() => onAction("delete", row)}>
          {t("navigation:documents.library.delete")}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
