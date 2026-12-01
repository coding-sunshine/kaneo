import { FileText, Folder, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import type { DocumentSummary } from "@/fetchers/document/documents";
import { useRestoreDocument } from "@/hooks/mutations/document/use-document-mutations";
import { toast } from "@/lib/toast";

type TrashListProps = { workspaceId: string; documents: DocumentSummary[] };

/** Deleted documents and folders, each with the button that brings it back. */
export function TrashList({ workspaceId, documents }: TrashListProps) {
  const { t } = useTranslation();
  const restore = useRestoreDocument(workspaceId);
  if (!documents.length) {
    return (
      <Empty className="py-16">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Trash2 aria-hidden />
          </EmptyMedia>
          <EmptyTitle>
            {t("navigation:documents.library.trashEmpty.title")}
          </EmptyTitle>
          <EmptyDescription>
            {t("navigation:documents.library.trashEmpty.hint")}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <div className="flex flex-col px-4 pt-4 pb-16">
      <p className="px-2.5 pb-2 text-muted-foreground text-xs">
        {t("navigation:documents.library.trashHint")}
      </p>
      <ul className="flex flex-col">
        {documents.map((document) => {
          const title = document.title || t("navigation:documents.untitled");
          const Icon = document.isFolder ? Folder : FileText;
          return (
            <li
              key={document.id}
              className="flex h-11 items-center gap-2.5 rounded-md px-2 text-[13px] hover:bg-accent/50 sm:h-10"
            >
              <Icon
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0 flex-1 truncate">{title}</span>
              <Button
                variant="outline"
                size="xs"
                className="max-sm:h-9"
                disabled={
                  restore.isPending && restore.variables === document.id
                }
                aria-label={t("navigation:documents.library.restoreNamed", {
                  title,
                })}
                onClick={() =>
                  restore.mutate(document.id, {
                    onSuccess: () =>
                      toast.success(
                        t("navigation:documents.library.restoredTo"),
                      ),
                    onError: (error) => toast.error(error.message),
                  })
                }
              >
                {t("navigation:documents.library.restore")}
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
