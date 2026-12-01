import { Folder, FolderPlus, Library } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { useMoveDocumentPage } from "@/hooks/mutations/document/use-document-mutations";
import { usePageTree } from "@/hooks/queries/document/use-documents";
import { toast } from "@/lib/toast";
import { folderChoices } from "./folder-choices";
import { NewFolderDialog } from "./new-folder-dialog";

const TOP = "";

type MoveToFolderDialogProps = {
  workspaceId: string;
  /** One row, or every picked row: they move together. */
  rows: { id: string; title: string }[];
  /** Where they sit now: chosen at the start, and not a move. */
  currentParentId: string | null;
  onClose: () => void;
  /** Called once every row has moved. */
  onMoved?: () => void;
};

/**
 * Picks the folder a page or folder moves into. The way to move without
 * dragging, and the only one with a keyboard.
 */
export function MoveToFolderDialog({
  workspaceId,
  rows,
  currentParentId,
  onClose,
  onMoved,
}: MoveToFolderDialogProps) {
  const { t } = useTranslation();
  const labelId = useId();
  const { data: pages = [] } = usePageTree(workspaceId);
  const move = useMoveDocumentPage(workspaceId);
  const choices = folderChoices(
    pages,
    rows.map((row) => row.id),
  );
  const here = choices.some((choice) => choice.id === currentParentId)
    ? (currentParentId ?? TOP)
    : TOP;
  // Null until the person picks: the folders may load after the dialog
  // opens, and until then the place it sits in is not known.
  const [picked, setPicked] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const target = picked ?? here;
  const top = t("navigation:documents.library.top");

  // One after another, so a refusal names its row and the rest still move.
  const submit = async () => {
    const refused: string[] = [];
    for (const row of rows) {
      try {
        await move.mutateAsync({
          id: row.id,
          parentDocumentId: target || null,
        });
      } catch {
        refused.push(row.title || t("navigation:documents.untitled"));
      }
    }
    if (refused.length) {
      toast.error(
        t("navigation:documents.library.notMoved", {
          names: refused.join(", "),
        }),
      );
    }
    if (refused.length < rows.length) {
      toast.success(
        t("navigation:documents.library.moved", {
          folder: choices.find((choice) => choice.id === target)?.title || top,
        }),
      );
      onMoved?.();
    }
    onClose();
  };

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle id={labelId}>
              {rows.length === 1
                ? t("navigation:documents.library.moveTitle", {
                    title: rows[0]?.title || t("navigation:documents.untitled"),
                  })
                : t("navigation:documents.library.moveMany", {
                    count: rows.length,
                  })}
            </DialogTitle>
            <DialogDescription>
              {t("navigation:documents.library.moveHint")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <RadioGroup
              aria-labelledby={labelId}
              value={target}
              onValueChange={(value) => setPicked(String(value))}
              className="max-h-72 gap-0.5 overflow-y-auto"
            >
              <Label className="min-h-9 rounded-md px-2 hover:bg-accent/50">
                <Radio value={TOP} />
                <Library aria-hidden className="size-4 text-muted-foreground" />
                {top}
              </Label>
              {choices.map((choice) => (
                <Label
                  key={choice.id}
                  className="min-h-9 rounded-md px-2 hover:bg-accent/50"
                  style={{ paddingInlineStart: 8 + (choice.depth + 1) * 16 }}
                >
                  <Radio value={choice.id} />
                  <Folder
                    aria-hidden
                    className="size-4 text-muted-foreground"
                  />
                  <span className="min-w-0 truncate">
                    {choice.title || t("navigation:documents.untitled")}
                  </span>
                  {choice.id === here && (
                    <span className="ms-auto shrink-0 text-muted-foreground text-xs">
                      {t("navigation:documents.library.current")}
                    </span>
                  )}
                </Label>
              ))}
            </RadioGroup>
            {choices.length === 0 && (
              <div className="flex items-center gap-2 px-2 pt-2">
                <p className="text-muted-foreground text-xs">
                  {t("navigation:documents.library.noFolders")}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="ms-auto shrink-0"
                  onClick={() => setMaking(true)}
                >
                  <FolderPlus aria-hidden />
                  {t("navigation:documents.library.newFolder")}
                </Button>
              </div>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              size="sm"
              disabled={target === here || move.isPending}
              onClick={submit}
            >
              {t("navigation:documents.library.moveHere")}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
      {making && (
        <NewFolderDialog
          workspaceId={workspaceId}
          onClose={() => setMaking(false)}
        />
      )}
    </>
  );
}
