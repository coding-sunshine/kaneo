import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "@/components/ui/sheet";
import type { DocumentSummary } from "@/fetchers/document/documents";
import { useIsMobile } from "@/hooks/use-mobile";
import { FilePreview } from "./file-preview";

type PreviewPaneProps = {
  workspaceId: string;
  row: DocumentSummary & { file: NonNullable<DocumentSummary["file"]> };
  onClose: () => void;
};

/**
 * The preview beside the list. On a wide screen it is part of the page, so
 * the list stays in reach and the next file is one click away; on a phone it
 * covers the list.
 */
export function PreviewPane({ workspaceId, row, onClose }: PreviewPaneProps) {
  const { t } = useTranslation();
  const phone = useIsMobile();
  const body = <FilePreview workspaceId={workspaceId} row={row} />;
  if (phone) {
    return (
      <Sheet open onOpenChange={(open) => !open && onClose()}>
        <SheetPopup side="bottom" className="h-[88dvh]">
          <SheetHeader className="pe-12">
            <SheetTitle className="truncate text-sm">{row.title}</SheetTitle>
          </SheetHeader>
          {body}
        </SheetPopup>
      </Sheet>
    );
  }
  return (
    <aside
      aria-label={t("navigation:documents.library.preview.of", {
        name: row.title,
      })}
      className="flex w-[min(28rem,45%)] shrink-0 flex-col border-border border-s bg-background"
    >
      <div className="flex h-11 shrink-0 items-center gap-2 border-border border-b ps-4 pe-2">
        <h2 className="min-w-0 flex-1 truncate font-medium text-[13px]">
          {row.title}
        </h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("navigation:documents.library.preview.close")}
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </div>
      {body}
    </aside>
  );
}
