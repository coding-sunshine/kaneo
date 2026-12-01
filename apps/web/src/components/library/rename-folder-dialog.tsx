import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useUpdateDocument } from "@/hooks/mutations/document/use-document-mutations";
import { toast } from "@/lib/toast";

type RenameFolderDialogProps = {
  workspaceId: string;
  id: string;
  title: string;
  onClose: () => void;
};

export function RenameFolderDialog({
  workspaceId,
  id,
  title,
  onClose,
}: RenameFolderDialogProps) {
  const { t } = useTranslation();
  const nameId = useId();
  const update = useUpdateDocument(workspaceId, id);
  const [name, setName] = useState(title);
  const ready = name.trim() && name.trim() !== title && !update.isPending;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (!ready) return;
            update.mutate(
              { title: name.trim() },
              {
                onSuccess: onClose,
                onError: (error) => toast.error(error.message),
              },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {t("navigation:documents.library.renameTitle")}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-1.5">
            <Label htmlFor={nameId}>
              {t("navigation:documents.library.folderName")}
            </Label>
            <Input
              id={nameId}
              autoFocus
              value={name}
              maxLength={200}
              onChange={(event) => setName(event.target.value)}
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" size="sm" disabled={!ready}>
              {t("navigation:documents.library.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
