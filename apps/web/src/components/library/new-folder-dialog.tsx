import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCreateDocument } from "@/hooks/mutations/document/use-document-mutations";
import { toast } from "@/lib/toast";

type NewFolderDialogProps = {
  workspaceId: string;
  /** The folder it is made in. At the top it is the workspace's, or private. */
  parentId?: string;
  onClose: () => void;
};

/** Names a new folder. Inside another one it lives where that one lives. */
export function NewFolderDialog({
  workspaceId,
  parentId,
  onClose,
}: NewFolderDialogProps) {
  const { t } = useTranslation();
  const nameId = useId();
  const create = useCreateDocument(workspaceId);
  const [name, setName] = useState("");
  const [keepPrivate, setKeepPrivate] = useState(false);
  const ready = name.trim() && !create.isPending;

  const submit = () =>
    create.mutate(
      {
        title: name.trim(),
        isFolder: true,
        parentDocumentId: parentId,
        ...(!parentId && keepPrivate && { private: true }),
      },
      {
        onSuccess: () => {
          toast.success(t("navigation:documents.library.created"));
          onClose();
        },
        onError: (error) => toast.error(error.message),
      },
    );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {t("navigation:documents.library.newFolder")}
            </DialogTitle>
            <DialogDescription>
              {t("navigation:documents.library.newFolderHint")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={nameId}>
                {t("navigation:documents.library.folderName")}
              </Label>
              <Input
                id={nameId}
                autoFocus
                value={name}
                maxLength={200}
                placeholder={t(
                  "navigation:documents.library.folderNamePlaceholder",
                )}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            {!parentId && (
              <Label>
                <Checkbox
                  checked={keepPrivate}
                  onCheckedChange={(checked) =>
                    setKeepPrivate(checked === true)
                  }
                />
                {t("navigation:documents.library.keepPrivate")}
              </Label>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" size="sm" disabled={!ready}>
              {t("navigation:documents.library.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
