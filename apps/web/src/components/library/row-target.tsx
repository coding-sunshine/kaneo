import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { DocumentSummary } from "@/fetchers/document/documents";
import { FolderLink } from "./folder-link";

type RowTargetProps = {
  workspaceId: string;
  row: DocumentSummary;
  className?: string;
  onPreview: (row: DocumentSummary) => void;
  children: ReactNode;
};

/**
 * What a row opens: a folder opens in the Library, a file in the preview,
 * a page in the editor.
 */
export function RowTarget({
  workspaceId,
  row,
  className,
  onPreview,
  children,
}: RowTargetProps) {
  if (row.isFolder) {
    return (
      <FolderLink
        workspaceId={workspaceId}
        folderId={row.id}
        className={className}
      >
        {children}
      </FolderLink>
    );
  }
  if (row.file) {
    return (
      <button
        type="button"
        className={className}
        onClick={() => onPreview(row)}
      >
        {children}
      </button>
    );
  }
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/document/$documentId"
      params={{ workspaceId, documentId: row.id }}
      className={className}
    >
      {children}
    </Link>
  );
}
