import { useDraggable, useDroppable } from "@dnd-kit/core";
import { useTranslation } from "react-i18next";
import { DocumentAccessLabel } from "@/components/documents/document-access-label";
import type { DocumentSummary } from "@/fetchers/document/documents";
import { cn } from "@/lib/cn";
import { formatDateShort, formatDateTime } from "@/lib/format";
import { formatFileSize } from "@/lib/upload-task-image";
import { RowIcon } from "./file-icon";
import { type RowAction, RowMenu } from "./row-menu";
import { RowSelect } from "./row-select";
import { RowTarget } from "./row-target";

/**
 * Pick box, name, who can open it, last change, options: the Documents
 * table's columns (`TABLE_COLUMNS`) with the box and the menu added.
 */
export const FOLDER_COLUMNS =
  "grid-cols-[1.25rem_minmax(0,1fr)_2.5rem] items-center gap-3 @2xl:grid-cols-[1.25rem_minmax(0,1fr)_minmax(0,16rem)_8rem_2rem]";

/**
 * A cell only the wide layout has. The list's own width decides, not the
 * screen's: an open preview leaves the list as narrow as a phone.
 */
export const WIDE_ONLY = "hidden @2xl:block";

export type ItemProps = {
  workspaceId: string;
  row: DocumentSummary;
  selected: boolean;
  /** The row the preview shows. */
  previewed: boolean;
  onSelect: (row: DocumentSummary, selected: boolean) => void;
  onPreview: (row: DocumentSummary) => void;
  onAction: (action: RowAction, row: DocumentSummary) => void;
};

// The name covers the whole row, as in the Documents table; the pick box and
// the menu sit above it.
const nameTarget =
  "flex h-full min-w-0 items-center gap-2.5 rounded-md text-start outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring";

/**
 * One folder, page or file. It drags onto a folder to move there; the options
 * menu does the same without a pointer.
 */
export function FolderRow({
  workspaceId,
  row,
  selected,
  previewed,
  onSelect,
  onPreview,
  onAction,
}: ItemProps) {
  const { t } = useTranslation();
  const drag = useDraggable({ id: row.id, disabled: !row.canEdit });
  const drop = useDroppable({ id: row.id, disabled: !row.isFolder });
  const title = row.title || t("navigation:documents.untitled");
  const kind = row.isFolder ? "folder" : row.file ? "file" : "page";
  return (
    <li
      ref={(element) => {
        drag.setNodeRef(element);
        drop.setNodeRef(element);
      }}
      {...drag.listeners}
      className={cn(
        "relative grid",
        FOLDER_COLUMNS,
        "h-11 rounded-md ps-2.5 pe-2 text-[13px] transition-colors duration-150 hover:bg-accent/50 sm:h-10",
        (selected || previewed) && "bg-accent/70 hover:bg-accent/70",
        drop.isOver && !drag.isDragging && "bg-accent ring-1 ring-ring",
        drag.isDragging && "opacity-40",
      )}
    >
      {row.canEdit ? (
        <RowSelect
          title={title}
          checked={selected}
          onChange={(next) => onSelect(row, next)}
        />
      ) : (
        <span aria-hidden />
      )}
      <RowTarget
        workspaceId={workspaceId}
        row={row}
        className={nameTarget}
        onPreview={onPreview}
      >
        <RowIcon row={row} />
        <span className="truncate">{title}</span>
        <span className="sr-only">
          {t(`navigation:documents.library.${kind}`)}
        </span>
        {row.file && (
          <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
            {formatFileSize(row.file.size)}
          </span>
        )}
      </RowTarget>
      <span className={cn(WIDE_ONLY, "min-w-0 overflow-hidden")}>
        <span className="sr-only">
          {t("navigation:documents.library.visibilityIs")}{" "}
        </span>
        <DocumentAccessLabel
          scope={row.scope}
          parentName={row.parentName}
          className="max-w-full text-[13px] text-foreground/80"
        />
      </span>
      <time
        dateTime={String(row.updatedAt)}
        title={formatDateTime(row.updatedAt)}
        className={cn(WIDE_ONLY, "truncate text-muted-foreground")}
      >
        {t("navigation:documents.editedOn", {
          date: formatDateShort(row.updatedAt),
        })}
      </time>
      {row.canEdit ? (
        <RowMenu
          workspaceId={workspaceId}
          row={row}
          title={title}
          onAction={onAction}
        />
      ) : (
        <span aria-hidden />
      )}
    </li>
  );
}
