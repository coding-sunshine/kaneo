import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useNavigate } from "@tanstack/react-router";
import { FolderOpen } from "lucide-react";
import { type DragEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { DeletePageDialog } from "@/components/documents/delete-page-dialog";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import type { DocumentSummary } from "@/fetchers/document/documents";
import {
  useCreateDocument,
  useDeleteDocument,
  useMoveDocumentPage,
} from "@/hooks/mutations/document/use-document-mutations";
import {
  useDocument,
  useDocuments,
  usePageTree,
} from "@/hooks/queries/document/use-documents";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { RowIcon } from "./file-icon";
import { FilingProposals } from "./filing-proposals";
import { crumbDropId, FolderCrumbs } from "./folder-crumbs";
import { FolderItems } from "./folder-items";
import { FolderLink } from "./folder-link";
import { FolderToolbar } from "./folder-toolbar";
import { LibraryAsk } from "./library-ask";
import { MoveToFolderDialog } from "./move-to-folder-dialog";
import { NewFolderDialog } from "./new-folder-dialog";
import { PreviewPane } from "./preview-pane";
import { RenameFolderDialog } from "./rename-folder-dialog";
import type { RowAction } from "./row-menu";
import { useFilingProposals } from "./use-filing-proposals";
import { useFolderUpload } from "./use-folder-upload";
import { usePickedRows } from "./use-picked-rows";
import { useLibraryView } from "./view-toggle";

type FolderBrowserProps = {
  workspaceId: string;
  folderId?: string;
  /** The file shown in the preview, by the id of its row. */
  previewId?: string;
};
type Open =
  | { dialog: "new" }
  | { dialog: "rename" | "delete"; row: DocumentSummary }
  | { dialog: "move"; rows: DocumentSummary[] }
  | null;

/**
 * What sits in one folder of the Library, or at its top: folders first, then
 * pages. A folder only groups, so every row keeps who can open it.
 */
export function FolderBrowser({
  workspaceId,
  folderId,
  previewId,
}: FolderBrowserProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const folder = useDocument(workspaceId, folderId ?? "");
  const rows = useDocuments(workspaceId, {
    parentDocumentId: folderId ?? "root",
  });
  const { data: pages = [] } = usePageTree(workspaceId);
  const create = useCreateDocument(workspaceId);
  const move = useMoveDocumentPage(workspaceId);
  const remove = useDeleteDocument(workspaceId);
  const [open, setOpen] = useState<Open>(null);
  const filing = useFilingProposals(workspaceId);
  const { uploading, upload } = useFolderUpload(
    workspaceId,
    folderId,
    filing.propose,
  );
  const [over, setOver] = useState(false);
  const [view, setView] = useLibraryView();
  const { selected, picked, deleting, select, clear, deletePicked } =
    usePickedRows(workspaceId, rows.data);
  // A short pull before a drag starts, so a click on a row still opens it.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );
  const canAdd =
    !folderId || folder.data?.role === "owner" || folder.data?.role === "edit";

  const [dragged, setDragged] = useState<DocumentSummary | null>(null);
  // A row lands on a folder row, or on a crumb to go out to that folder or
  // to the top. Dropping it where it already sits changes nothing.
  const drop = ({ active, over }: DragEndEvent) => {
    setDragged(null);
    if (!over || over.id === active.id) return;
    const folderRow = rows.data?.find((row) => row.id === over.id);
    const crumb = [null, ...path.map((step) => step.id)].find(
      (id) => crumbDropId(id) === over.id,
    );
    if (!folderRow?.isFolder && crumb === undefined) return;
    const parentDocumentId = folderRow ? folderRow.id : (crumb ?? null);
    if (parentDocumentId === (folderId ?? null)) return;
    const name =
      folderRow?.title ??
      path.find((step) => step.id === parentDocumentId)?.title;
    move.mutate(
      { id: String(active.id), parentDocumentId },
      {
        onSuccess: () =>
          toast.success(
            t("navigation:documents.library.moved", {
              folder:
                parentDocumentId === null
                  ? t("navigation:documents.library.top")
                  : name || t("navigation:documents.untitled"),
            }),
          ),
        onError: (error) => toast.error(error.message),
      },
    );
  };
  // The preview is in the address, so Back closes it and a link opens it.
  const preview = (id?: string) =>
    navigate({
      to: "/dashboard/workspace/$workspaceId/documents/$tab",
      params: { workspaceId, tab: "folders" },
      search: {
        ...(folderId ? { folder: folderId } : {}),
        ...(id ? { preview: id } : {}),
      },
      replace: Boolean(id && previewId),
    });
  // Only files from outside the page: a row dragged onto a folder is a move.
  const carriesFiles = (event: DragEvent) =>
    canAdd && event.dataTransfer.types.includes("Files");
  const act = (action: RowAction, row: DocumentSummary) => {
    // A page with nothing under it goes straight to trash; the API asks for a
    // choice when it holds pages, and the dialog gives it.
    if (action === "delete" && !row.isFolder) {
      remove.mutate(
        { id: row.id },
        {
          onSuccess: () =>
            toast.success(t("navigation:documents.library.deleted")),
          onError: () => setOpen({ dialog: "delete", row }),
        },
      );
      return;
    }
    setOpen(
      action === "move"
        ? { dialog: "move", rows: [row] }
        : { dialog: action, row },
    );
  };
  const newPage = () =>
    create.mutate(
      { parentDocumentId: folderId },
      {
        onSuccess: (document) =>
          navigate({
            to: "/dashboard/workspace/$workspaceId/document/$documentId",
            params: { workspaceId, documentId: document.id },
          }),
        onError: (error) => toast.error(error.message),
      },
    );

  if (folderId && folder.isError) {
    return (
      <div role="alert" className="flex flex-col items-center gap-3 py-16">
        <p className="text-muted-foreground text-sm">
          {t("navigation:documents.library.notFound")}
        </p>
        <Button
          variant="outline"
          size="sm"
          render={<FolderLink workspaceId={workspaceId} />}
        >
          {t("navigation:documents.library.backToTop")}
        </Button>
      </div>
    );
  }

  const path = folder.data
    ? [
        ...folder.data.ancestors,
        { id: folder.data.id, title: folder.data.title },
      ]
    : [];

  const shown = rows.data?.find((row) => row.id === previewId);

  return (
    <DndContext
      sensors={sensors}
      // The pointer picks the target: a row is as wide as the list, so its
      // box overlaps every neighbour and would never land on a crumb.
      collisionDetection={pointerWithin}
      onDragStart={({ active }) =>
        setDragged(rows.data?.find((row) => row.id === active.id) ?? null)
      }
      onDragCancel={() => setDragged(null)}
      onDragEnd={drop}
    >
      <div className="flex min-h-0 flex-1">
        <div
          className={cn(
            "@container relative flex min-w-0 flex-1 flex-col overflow-y-auto px-4 pt-4 pb-16",
            over &&
              "bg-accent/40 outline-2 outline-ring outline-dashed -outline-offset-4",
          )}
          onDragOver={(event) => {
            if (!carriesFiles(event)) return;
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={(event) => {
            if (
              !event.currentTarget.contains(event.relatedTarget as Node | null)
            )
              setOver(false);
          }}
          onDrop={(event) => {
            if (!carriesFiles(event)) return;
            event.preventDefault();
            setOver(false);
            upload([...event.dataTransfer.files]);
          }}
        >
          {over && (
            <p className="pointer-events-none absolute inset-x-0 top-14 z-10 text-center font-medium text-[13px]">
              {t("navigation:documents.library.dropHere")}
            </p>
          )}
          <p role="status" className="sr-only">
            {uploading > 0 &&
              t("navigation:documents.library.uploading", { count: uploading })}
          </p>
          <div className="flex min-h-9 flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1 overflow-x-auto">
              <FolderCrumbs
                workspaceId={workspaceId}
                path={path}
                pages={pages}
              />
            </div>
            <FolderToolbar
              canAdd={canAdd}
              uploading={uploading}
              creating={create.isPending}
              view={view}
              onView={setView}
              onNewFolder={() => setOpen({ dialog: "new" })}
              onNewPage={newPage}
              onUpload={upload}
            />
          </div>
          <LibraryAsk
            // A question asked of one folder does not follow into the next.
            key={folderId ?? "top"}
            workspaceId={workspaceId}
            folderId={folderId}
            folderName={folder.data?.title}
          />
          <FilingProposals
            workspaceId={workspaceId}
            proposals={filing.proposals}
            onSettled={filing.settle}
          />
          {rows.isLoading ? (
            <div className="flex flex-col pt-10">
              <Skeleton className="my-1 h-8 w-full" />
              <Skeleton className="my-1 h-8 w-full" />
              <Skeleton className="my-1 h-8 w-full" />
            </div>
          ) : rows.isError ? (
            <div
              role="alert"
              className="flex flex-col items-center gap-3 py-16"
            >
              <p className="text-muted-foreground text-sm">
                {t("navigation:documents.library.loadFailed")}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => rows.refetch()}
              >
                {t("navigation:documents.library.retry")}
              </Button>
            </div>
          ) : rows.data?.length ? (
            <FolderItems
              workspaceId={workspaceId}
              rows={rows.data}
              view={view}
              selected={selected}
              previewId={shown?.id}
              busy={deleting}
              onSelect={select}
              onPreview={(row) => preview(row.id)}
              onAction={act}
              onMove={() => setOpen({ dialog: "move", rows: picked })}
              onDelete={deletePicked}
            />
          ) : (
            <Empty className="py-16">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FolderOpen aria-hidden />
                </EmptyMedia>
                <EmptyTitle>
                  {t(
                    `navigation:documents.library.empty.${folderId ? "title" : "rootTitle"}`,
                  )}
                </EmptyTitle>
                <EmptyDescription>
                  {t(
                    `navigation:documents.library.empty.${folderId ? "hint" : "rootHint"}`,
                  )}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </div>
        {shown?.file && (
          <PreviewPane
            workspaceId={workspaceId}
            row={{ ...shown, file: shown.file }}
            onClose={() => preview()}
          />
        )}
        {open?.dialog === "new" && (
          <NewFolderDialog
            workspaceId={workspaceId}
            parentId={folderId}
            onClose={() => setOpen(null)}
          />
        )}
        {open?.dialog === "rename" && (
          <RenameFolderDialog
            workspaceId={workspaceId}
            id={open.row.id}
            title={open.row.title}
            onClose={() => setOpen(null)}
          />
        )}
        {open?.dialog === "move" && (
          <MoveToFolderDialog
            workspaceId={workspaceId}
            rows={open.rows}
            currentParentId={folderId ?? null}
            onClose={() => setOpen(null)}
            onMoved={clear}
          />
        )}
        {open?.dialog === "delete" && (
          <DeletePageDialog
            workspaceId={workspaceId}
            id={open.row.id}
            onClose={() => setOpen(null)}
            onDeleted={() => {
              toast.success(t("navigation:documents.library.deleted"));
              setOpen(null);
            }}
          />
        )}
      </div>
      <DragOverlay dropAnimation={null}>
        {dragged && (
          <div className="flex h-8 w-fit max-w-72 items-center gap-2 rounded-md border border-border bg-popover px-2 text-[13px] shadow-md">
            <RowIcon row={dragged} />
            <span className="truncate">
              {dragged.title || t("navigation:documents.untitled")}
            </span>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
