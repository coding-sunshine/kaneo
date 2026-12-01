import { Link } from "@tanstack/react-router";
import { Download, FileText } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { DocumentSummary } from "@/fetchers/document/documents";
import { formatDateShort } from "@/lib/format";
import { formatFileSize } from "@/lib/upload-task-image";
import { RowIcon } from "./file-icon";
import { previewKind } from "./file-kind";
import { usePdfUrl } from "./use-pdf-url";

type FilePreviewProps = {
  workspaceId: string;
  row: DocumentSummary & { file: NonNullable<DocumentSummary["file"]> };
};

function PdfFrame({ url, name }: { url: string; name: string }) {
  const { t } = useTranslation();
  const pdf = usePdfUrl(url);
  if (pdf.isError) {
    return (
      <p role="alert" className="px-6 text-center text-muted-foreground">
        {t("navigation:documents.library.preview.failed")}
      </p>
    );
  }
  if (!pdf.data) {
    return (
      <span role="status" className="flex items-center gap-2">
        <Spinner />
        {t("navigation:documents.library.preview.loading")}
      </span>
    );
  }
  return (
    <iframe
      src={pdf.data}
      title={t("navigation:documents.library.preview.of", { name })}
      className="size-full border-0 bg-background"
    />
  );
}

/**
 * A file shown where it is listed: an image or a PDF opens here, any other
 * type shows what it is and how to get it.
 */
export function FilePreview({ workspaceId, row }: FilePreviewProps) {
  const { t } = useTranslation();
  const { file } = row;
  const kind = previewKind(file.mimeType);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/40 text-[13px] text-muted-foreground">
        {kind === "image" && (
          <img
            src={file.url}
            alt={file.filename}
            className="max-h-full max-w-full object-contain"
          />
        )}
        {kind === "pdf" && <PdfFrame url={file.url} name={file.filename} />}
        {kind === "none" && (
          <div className="flex flex-col items-center gap-3 px-6 text-center">
            <RowIcon row={row} className="size-10 stroke-[1.25]" />
            <p>{t("navigation:documents.library.preview.none")}</p>
          </div>
        )}
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 border-border border-t px-4 py-3 text-[13px]">
        <dt className="text-muted-foreground">
          {t("navigation:documents.library.preview.size")}
        </dt>
        <dd className="tabular-nums">{formatFileSize(file.size)}</dd>
        <dt className="text-muted-foreground">
          {t("navigation:documents.library.preview.added")}
        </dt>
        <dd className="truncate">
          {formatDateShort(row.createdAt)}
          {row.creatorName ? ` · ${row.creatorName}` : ""}
        </dd>
      </dl>
      <div className="flex flex-wrap gap-2 border-border border-t px-4 py-3">
        <Button
          size="sm"
          // An image is served to show, not to save: it opens in a new tab.
          render={<a href={file.url} target="_blank" rel="noreferrer" />}
        >
          <Download aria-hidden />
          {t("navigation:documents.library.preview.download")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          render={
            <Link
              to="/dashboard/workspace/$workspaceId/document/$documentId"
              params={{ workspaceId, documentId: row.id }}
            />
          }
        >
          <FileText aria-hidden />
          {t("navigation:documents.library.preview.openPage")}
        </Button>
      </div>
    </div>
  );
}
