import { File, FileImage, FileText, Folder } from "lucide-react";
import type { DocumentSummary } from "@/fetchers/document/documents";
import { cn } from "@/lib/cn";
import { previewKind } from "./file-kind";

type RowIconProps = {
  row: Pick<DocumentSummary, "isFolder" | "file">;
  className?: string;
};

/** Folder, page or the kind of file a row holds. */
export function RowIcon({ row, className }: RowIconProps) {
  const size = cn("size-4 shrink-0 text-muted-foreground", className);
  if (row.isFolder) {
    return (
      <Folder aria-hidden className={cn(size, "fill-muted-foreground/15")} />
    );
  }
  if (!row.file) return <FileText aria-hidden className={size} />;
  return previewKind(row.file.mimeType) === "image" ? (
    <FileImage aria-hidden className={size} />
  ) : (
    <File aria-hidden className={size} />
  );
}
