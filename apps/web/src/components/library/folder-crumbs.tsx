import { useDroppable } from "@dnd-kit/core";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { DocumentPage } from "@/fetchers/document/documents";
import { cn } from "@/lib/cn";
import { FolderLink } from "./folder-link";

type FolderCrumbsProps = {
  workspaceId: string;
  /** The open folder's ancestors, top first, then the folder itself. */
  path: { id: string; title: string }[];
  pages: DocumentPage[];
};

/** The id a crumb answers to as a drop target; `null` is the top. */
export const crumbDropId = (folderId: string | null) =>
  `crumb:${folderId ?? ""}`;

// A row dropped on a crumb moves out to that folder, or to the top.
function CrumbDrop({
  folderId,
  children,
}: {
  folderId: string | null;
  children: ReactNode;
}) {
  const drop = useDroppable({ id: crumbDropId(folderId) });
  return (
    <span
      ref={drop.setNodeRef}
      className={cn("rounded", drop.isOver && "bg-accent ring-1 ring-ring")}
    >
      {children}
    </span>
  );
}

const crumb =
  "max-w-40 truncate rounded px-1 py-0.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

/** Library, then each folder down to the open one. A page on the way opens. */
export function FolderCrumbs({ workspaceId, path, pages }: FolderCrumbsProps) {
  const { t } = useTranslation();
  const folders = new Set(
    pages.filter((page) => page.isFolder).map((page) => page.id),
  );
  const last = path.at(-1);
  return (
    <nav aria-label={t("navigation:documents.library.crumbs")}>
      <ol className="flex min-w-0 items-center gap-0.5 text-[13px]">
        <li>
          {last ? (
            <CrumbDrop folderId={null}>
              <FolderLink workspaceId={workspaceId} className={crumb}>
                {t("navigation:documents.library.top")}
              </FolderLink>
            </CrumbDrop>
          ) : (
            <span aria-current="page" className="px-1 font-medium">
              {t("navigation:documents.library.top")}
            </span>
          )}
        </li>
        {path.map((step) => {
          const title = step.title || t("navigation:documents.untitled");
          return (
            <li key={step.id} className="flex min-w-0 items-center gap-0.5">
              <ChevronRight
                aria-hidden
                className="size-3.5 shrink-0 text-muted-foreground/70"
              />
              {step === last ? (
                <span
                  aria-current="page"
                  className="max-w-56 truncate px-1 font-medium"
                >
                  {title}
                </span>
              ) : folders.has(step.id) ? (
                <CrumbDrop folderId={step.id}>
                  <FolderLink
                    workspaceId={workspaceId}
                    folderId={step.id}
                    className={crumb}
                  >
                    {title}
                  </FolderLink>
                </CrumbDrop>
              ) : (
                <Link
                  to="/dashboard/workspace/$workspaceId/document/$documentId"
                  params={{ workspaceId, documentId: step.id }}
                  className={crumb}
                >
                  {title}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
