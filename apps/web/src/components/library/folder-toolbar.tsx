import { FilePlus2, FolderPlus, Upload } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { type LibraryView, ViewToggle } from "./view-toggle";

type FolderToolbarProps = {
  canAdd: boolean;
  uploading: number;
  creating: boolean;
  view: LibraryView;
  onView: (view: LibraryView) => void;
  onNewFolder: () => void;
  onNewPage: () => void;
  onUpload: (files: File[]) => void;
};

/** What can be added to the open folder, and how its rows are laid out. */
export function FolderToolbar({
  canAdd,
  uploading,
  creating,
  view,
  onView,
  onNewFolder,
  onNewPage,
  onUpload,
}: FolderToolbarProps) {
  const { t } = useTranslation();
  const picker = useRef<HTMLInputElement>(null);
  return (
    <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1.5">
      {canAdd && (
        <>
          <Button variant="outline" size="sm" onClick={onNewFolder}>
            <FolderPlus aria-hidden />
            {t("navigation:documents.library.newFolder")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={uploading > 0}
            aria-label={t("navigation:documents.library.uploadFiles")}
            onClick={() => picker.current?.click()}
          >
            <Upload aria-hidden />
            {uploading > 0
              ? t("navigation:documents.library.uploading", {
                  count: uploading,
                })
              : t("navigation:documents.library.upload")}
          </Button>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              onUpload([...(event.target.files ?? [])]);
              event.target.value = "";
            }}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={creating}
            onClick={onNewPage}
          >
            <FilePlus2 aria-hidden />
            {t("navigation:documents.library.newPage")}
          </Button>
        </>
      )}
      <ViewToggle view={view} onChange={onView} />
    </div>
  );
}
