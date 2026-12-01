import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Spinner } from "@/components/ui/spinner";
import type { DocumentSummary } from "@/fetchers/document/documents";
import { getFileWords } from "@/fetchers/library/library";
import { RowIcon } from "./file-icon";

type FileWordsProps = {
  workspaceId: string;
  row: Pick<DocumentSummary, "id" | "isFolder" | "file">;
};

/**
 * A file the browser cannot show, such as a Word file, as the words read
 * from it. A file with no words to read says so and offers the download.
 */
export function FileWords({ workspaceId, row }: FileWordsProps) {
  const { t } = useTranslation();
  const words = useQuery({
    queryKey: ["library-file-words", workspaceId, row.id],
    queryFn: () => getFileWords(workspaceId, row.id),
    staleTime: 5 * 60_000,
  });
  if (words.isLoading) {
    return (
      <span role="status" className="flex items-center gap-2">
        <Spinner />
        {t("navigation:documents.library.preview.loading")}
      </span>
    );
  }
  if (words.data?.status !== "read") {
    return (
      <div className="flex flex-col items-center gap-3 px-6 text-center">
        <RowIcon row={row} className="size-10 stroke-[1.25]" />
        <p>{t("navigation:documents.library.preview.none")}</p>
      </div>
    );
  }
  return (
    <div className="size-full self-stretch overflow-auto bg-background px-5 py-4 text-start">
      <p className="mb-3 text-muted-foreground text-xs">
        {t(
          `navigation:documents.library.preview.${words.data.truncated ? "wordsCut" : "words"}`,
        )}
      </p>
      <p className="whitespace-pre-wrap break-words text-[13px] text-foreground leading-relaxed">
        {words.data.text}
      </p>
    </div>
  );
}
