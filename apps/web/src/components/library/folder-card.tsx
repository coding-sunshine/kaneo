import { useDraggable, useDroppable } from "@dnd-kit/core";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { formatDateShort } from "@/lib/format";
import { formatFileSize } from "@/lib/upload-task-image";
import { RowIcon } from "./file-icon";
import { previewKind, THUMBNAIL_MAX_BYTES } from "./file-kind";
import type { ItemProps } from "./folder-row";
import { RowMenu } from "./row-menu";
import { RowSelect } from "./row-select";
import { RowTarget } from "./row-target";

/** The same folder, page or file as a list row, as a tile of the grid. */
export function FolderCard({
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
  const thumbnail =
    row.file &&
    previewKind(row.file.mimeType) === "image" &&
    row.file.size <= THUMBNAIL_MAX_BYTES
      ? row.file.url
      : null;
  return (
    <li
      ref={(element) => {
        drag.setNodeRef(element);
        drop.setNodeRef(element);
      }}
      {...drag.listeners}
      className={cn(
        "group/card relative flex flex-col overflow-hidden rounded-lg border border-border bg-card transition-colors duration-150 hover:border-foreground/25",
        (selected || previewed) && "border-ring bg-accent/50",
        drop.isOver && !drag.isDragging && "border-ring bg-accent",
        drag.isDragging && "opacity-40",
      )}
    >
      <div className="flex aspect-[4/3] items-center justify-center bg-muted/40">
        {thumbnail ? (
          <img
            src={thumbnail}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            className="size-full object-cover"
          />
        ) : (
          <RowIcon row={row} className="size-9 stroke-[1.25]" />
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-0.5 px-3 pt-2 pb-2.5">
        <RowTarget
          workspaceId={workspaceId}
          row={row}
          className="min-w-0 truncate text-start font-medium text-[13px] outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring"
          onPreview={onPreview}
        >
          {title}
          <span className="sr-only">
            {t(`navigation:documents.library.${kind}`)}
          </span>
        </RowTarget>
        <span className="truncate text-muted-foreground text-xs">
          {row.file
            ? formatFileSize(row.file.size)
            : t("navigation:documents.editedOn", {
                date: formatDateShort(row.updatedAt),
              })}
        </span>
      </div>
      {row.canEdit && (
        <>
          <RowSelect
            title={title}
            checked={selected}
            onChange={(next) => onSelect(row, next)}
            className={cn(
              "absolute start-2 top-2",
              // Shown on touch, where nothing hovers; otherwise on hover,
              // on focus and while picked.
              !selected &&
                "pointer-fine:opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100 focus-visible:opacity-100",
            )}
          />
          <RowMenu
            workspaceId={workspaceId}
            row={row}
            title={title}
            onAction={onAction}
            className="absolute end-1 top-1 bg-background/80 backdrop-blur-sm"
          />
        </>
      )}
    </li>
  );
}
