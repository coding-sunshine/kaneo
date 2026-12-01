import { createFileRoute } from "@tanstack/react-router";
import { documentTabFromSlug } from "@/components/documents/document-tab";
import { DocumentsPage } from "@/components/documents/documents-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/documents/$tab",
)({
  component: RouteComponent,
  // The folder open on the Folders tab, and the file its preview shows.
  validateSearch: (
    search: Record<string, unknown>,
  ): { folder?: string; preview?: string } => ({
    ...(typeof search.folder === "string" && search.folder
      ? { folder: search.folder }
      : {}),
    ...(typeof search.preview === "string" && search.preview
      ? { preview: search.preview }
      : {}),
  }),
});

function RouteComponent() {
  const { workspaceId, tab } = Route.useParams();
  const { folder, preview } = Route.useSearch();
  return (
    <DocumentsPage
      workspaceId={workspaceId}
      filter={documentTabFromSlug(tab)}
      folderId={folder}
      previewId={preview}
    />
  );
}
