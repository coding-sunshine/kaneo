import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import type { DocumentSummary } from "@/fetchers/document/documents";
import { cn } from "@/lib/cn";
import { FolderCard } from "./folder-card";
import {
  FOLDER_COLUMNS,
  FolderRow,
  type ItemProps,
  WIDE_ONLY,
} from "./folder-row";
import { SelectionBar } from "./selection-bar";
import type { LibraryView } from "./view-toggle";

type FolderItemsProps = Pick<
  ItemProps,
  "workspaceId" | "onPreview" | "onAction"
> & {
  rows: DocumentSummary[];
  view: LibraryView;
  selected: ReadonlySet<string>;
  previewId?: string;
  busy: boolean;
  onSelect: (ids: string[], selected: boolean) => void;
  onMove: () => void;
  onDelete: () => void;
};

/** A folder's rows as a list or a grid, with what is picked among them. */
export function FolderItems({
  workspaceId,
  rows,
  view,
  selected,
  previewId,
  busy,
  onSelect,
  onPreview,
  onAction,
  onMove,
  onDelete,
}: FolderItemsProps) {
  const { t } = useTranslation();
  // Only a row the person may change can be picked: move and delete need it.
  const pickable = rows.filter((row) => row.canEdit).map((row) => row.id);
  const picked = pickable.filter((id) => selected.has(id));
  const Item = view === "grid" ? FolderCard : FolderRow;
  return (
    <>
      {picked.length ? (
        <SelectionBar
          count={picked.length}
          busy={busy}
          onMove={onMove}
          onDelete={onDelete}
          onClear={() => onSelect(pickable, false)}
        />
      ) : (
        <div
          className={cn(
            "mt-2 grid h-9 ps-2.5 pe-2 text-muted-foreground text-xs sm:h-8",
            view === "list"
              ? FOLDER_COLUMNS
              : "grid-cols-[1.25rem_minmax(0,1fr)] items-center gap-3",
          )}
        >
          {pickable.length ? (
            <Checkbox
              checked={false}
              onCheckedChange={() => onSelect(pickable, true)}
              aria-label={t("navigation:documents.library.selectAll")}
              className="after:absolute after:-inset-3"
            />
          ) : (
            <span aria-hidden />
          )}
          {view === "list" ? (
            <>
              <span aria-hidden>{t("navigation:documents.columns.name")}</span>
              <span aria-hidden className={WIDE_ONLY}>
                {t("navigation:documents.columns.visibility")}
              </span>
              <span aria-hidden className={WIDE_ONLY}>
                {t("navigation:documents.columns.lastActivity")}
              </span>
            </>
          ) : (
            <span aria-hidden>
              {pickable.length
                ? t("navigation:documents.library.selectAll")
                : null}
            </span>
          )}
        </div>
      )}
      <ul
        className={
          view === "grid"
            ? "grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3 pt-1"
            : "flex flex-col"
        }
      >
        {rows.map((row) => (
          <Item
            key={row.id}
            workspaceId={workspaceId}
            row={row}
            selected={selected.has(row.id)}
            previewed={row.id === previewId}
            onSelect={(target, next) => onSelect([target.id], next)}
            onPreview={onPreview}
            onAction={onAction}
          />
        ))}
      </ul>
    </>
  );
}
