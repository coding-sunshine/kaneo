import { Star } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import WorkspaceLayout from "@/components/common/workspace-layout";
import PageTitle from "@/components/page-title";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { TrashList } from "@/components/library/trash-list";
import { useFavorites } from "@/hooks/queries/favorite/use-favorites";
import { useDocuments } from "@/hooks/queries/document/use-documents";
import { FileLibrary } from "@/components/file-library/file-library";
import { FolderBrowser } from "@/components/library/folder-browser";
import { LibraryRail } from "@/components/library/library-rail";
import type {
  DocumentFilter,
  DocumentScope,
} from "@/fetchers/document/documents";
import { cn } from "@/lib/cn";
import { useIssueFiles } from "@/hooks/queries/document/use-issue-files";
import { ChoosePinnedDialog } from "./choose-pinned-dialog";
import type { DocumentTabKey } from "./document-tab";
import { DocumentTable } from "./document-table";
import { DocumentUsageButton } from "./document-usage-button";
import { DocumentsEmpty } from "./documents-empty";
import { DocumentsFilterMenu } from "./documents-filter-menu";
import { DocumentsPageMenu } from "./documents-page-menu";
import { DocumentsTabs } from "./documents-tabs";
import { IssueFileList } from "./issue-file-list";
import { NeedsReviewList } from "./needs-review-list";
import { NewDocumentMenu } from "./new-document-menu";
import { IssueFilesEmpty } from "./issue-files-empty";
import { InboxList } from "./inbox-list";
import { NewDocuments } from "./new-documents";
import { PinnedDocuments } from "./pinned-documents";
import { TopicsStrip } from "./topics-strip";
import { useNewDocument } from "./use-new-document";

type DocumentsPageProps = {
  workspaceId: string;
  filter: DocumentTabKey;
  /** The folder open on the Folders view. */
  folderId?: string;
  /** The file the Folders view previews. */
  previewId?: string;
};

/**
 * The Library: Linear's workspace Documents page, with folders and every file
 * beside it. The views sit in a rail on a wide screen and in a strip of tabs
 * on a narrow one.
 */
export function DocumentsPage({
  workspaceId,
  filter,
  folderId,
  previewId,
}: DocumentsPageProps) {
  const { t } = useTranslation();
  // Two tabs are not documents filters: the documents API rejects them.
  const onFiles = filter === "issueFiles";
  const onReview = filter === "needsReview";
  // The Library's own two views: neither is a documents filter.
  const onLibrary = filter === "folders" || filter === "files";
  const onStarred = filter === "starred";
  // Starred reads every document the person can open, and keeps the starred.
  const docs = useDocuments(
    workspaceId,
    onFiles || onReview || onLibrary || onStarred ? {} : { filter },
    !onFiles && !onReview && !onLibrary,
  );
  const { data: favorites = [] } = useFavorites(workspaceId);
  const starredIds = new Set(
    favorites
      .filter(({ type }) => type === "document" || type === "documentPin")
      .map((favorite) => favorite.targetId),
  );
  const files = useIssueFiles(workspaceId, undefined, onFiles);
  const documents = docs.data;
  const isLoading = onFiles ? files.isLoading : docs.isLoading;
  const { create, isPending } = useNewDocument(workspaceId);
  const [scopes, setScopes] = useState<DocumentScope[]>([]);
  const [choosing, setChoosing] = useState(false);
  // The tabs Linear has a table for; the others keep their own lists.
  const onTrash = filter === "trash";
  const onTable =
    !onFiles && !onReview && !onLibrary && !onTrash && filter !== "inbox";
  const shown = documents?.filter(
    (document) =>
      (!scopes.length || scopes.includes(document.scope)) &&
      (!onStarred || starredIds.has(document.id)),
  );

  return (
    <>
      <PageTitle title={t("navigation:documents.pageTitle")} />
      <WorkspaceLayout
        title={t("navigation:documents.title")}
        crumbs={
          <div className="flex min-w-0 items-center gap-1">
            <h1 className="truncate px-1 font-medium text-[13px]">
              {t("navigation:documents.title")}
            </h1>
            <DocumentsPageMenu onChoosePins={() => setChoosing(true)} />
          </div>
        }
        headerActions={
          <>
            <DocumentUsageButton workspaceId={workspaceId} />
            {filter !== "folders" && (
              <NewDocumentMenu workspaceId={workspaceId} />
            )}
          </>
        }
      >
        <div className="flex h-full min-h-0">
          <div className="hidden lg:flex">
            <LibraryRail workspaceId={workspaceId} value={filter} />
          </div>
          <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
            <div
              className={cn(
                "flex h-11 shrink-0 items-center gap-2 overflow-x-auto border-border/50 border-b px-4",
                // On a wide screen the rail has the views: the bar stays only
                // where it still holds the filter.
                !onTable && "lg:hidden",
              )}
            >
              <div className="lg:hidden">
                <DocumentsTabs workspaceId={workspaceId} value={filter} />
              </div>
              {onTable && (
                <div className="ms-auto shrink-0">
                  <DocumentsFilterMenu value={scopes} onChange={setScopes} />
                </div>
              )}
            </div>
            {!onLibrary && !onTrash && (
              <TopicsStrip workspaceId={workspaceId} />
            )}
            {!onLibrary && !onTrash && (
              <NewDocuments workspaceId={workspaceId} />
            )}
            {filter === "recent" && !isLoading && (
              <PinnedDocuments
                workspaceId={workspaceId}
                documents={documents ?? []}
                onChoose={() => setChoosing(true)}
              />
            )}
            {filter === "folders" ? (
              <FolderBrowser
                workspaceId={workspaceId}
                folderId={folderId}
                previewId={previewId}
              />
            ) : filter === "files" ? (
              <FileLibrary workspaceId={workspaceId} />
            ) : filter === "needsReview" ? (
              <NeedsReviewList workspaceId={workspaceId} />
            ) : isLoading ? (
              <div className="flex flex-col gap-2 p-4">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
              </div>
            ) : filter === "issueFiles" ? (
              files.data?.length ? (
                <IssueFileList workspaceId={workspaceId} files={files.data} />
              ) : (
                <IssueFilesEmpty />
              )
            ) : onTrash ? (
              <TrashList
                workspaceId={workspaceId}
                documents={documents ?? []}
              />
            ) : onStarred && !shown?.length ? (
              <Empty className="py-16">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Star aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>
                    {t("navigation:documents.library.starredEmpty.title")}
                  </EmptyTitle>
                  <EmptyDescription>
                    {t("navigation:documents.library.starredEmpty.hint")}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : !documents?.length ? (
              <DocumentsEmpty
                workspaceId={workspaceId}
                filter={filter as DocumentFilter}
                onCreate={() => create()}
                creating={isPending}
              />
            ) : filter === "inbox" ? (
              <InboxList workspaceId={workspaceId} documents={documents} />
            ) : shown?.length ? (
              <DocumentTable
                // Ticked rows belong to the tab they were ticked on.
                key={filter}
                workspaceId={workspaceId}
                documents={shown}
              />
            ) : (
              <p className="px-4 py-10 text-center text-muted-foreground text-xs">
                {t("navigation:documents.filter.noMatch")}
              </p>
            )}
          </div>
        </div>
        {choosing && (
          <ChoosePinnedDialog
            workspaceId={workspaceId}
            documents={documents ?? []}
            onClose={() => setChoosing(false)}
          />
        )}
      </WorkspaceLayout>
    </>
  );
}
