import { Search } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FileLibraryRow } from "@/components/file-library/file-library-row";
import { groupFiles } from "@/components/file-library/group-files";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import type { FileSource } from "@/fetchers/file-library/get-files";
import { cn } from "@/lib/cn";
import { Input } from "@/components/ui/input";
import { useFiles } from "@/hooks/queries/file-library/use-files";
import { useDebouncedValue } from "@/hooks/use-debounced-value";

const SOURCES = ["all", "ticket", "chat", "document"] as const;

/**
 * Every file the viewer can open in the workspace, newest first. One source
 * at a time groups them: ticket files by team, chat files by channel.
 */
export function FileLibrary({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search.trim(), 250) || undefined;
  const [source, setSource] = useState<FileSource>();
  const [images, setImages] = useState(false);
  // Pasted pictures are a ticket's: the box means nothing on chat or documents.
  const takesImages = !source || source === "ticket";
  const {
    data: files = [],
    isLoading,
    isError,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useFiles(workspaceId, {
    q: query,
    source,
    images: images && takesImages,
  });
  const groups = groupFiles(files, source, t("navigation:files.directMessage"));

  const status = isError
    ? t("navigation:files.loadFailed")
    : isLoading
      ? t("navigation:files.loading")
      : files.length === 0
        ? query
          ? t("navigation:files.noMatches", { query })
          : t("navigation:files.empty")
        : null;

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2 border-border/60 border-b px-4 py-2">
        <Search
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <Input
          type="search"
          unstyled
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t("navigation:files.searchPlaceholder")}
          aria-label={t("navigation:files.search")}
          className="flex-1 text-sm"
        />
      </div>
      <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1.5 border-border/60 border-b px-4 py-1.5">
        <div
          role="radiogroup"
          aria-label={t("navigation:files.sourceFilter")}
          className="flex flex-wrap items-center gap-1.5"
        >
          {SOURCES.map((option) => {
            const checked = (source ?? "all") === option;
            return (
              <Button
                key={option}
                role="radio"
                aria-checked={checked}
                variant="outline"
                size="xs"
                onClick={() => setSource(option === "all" ? undefined : option)}
                className={cn(
                  "rounded-full",
                  checked
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground",
                )}
              >
                {t(`navigation:files.sources.${option}`)}
              </Button>
            );
          })}
        </div>
        {takesImages && (
          <Label
            title={t("navigation:files.imagesHint")}
            className="ms-auto text-[13px] text-muted-foreground"
          >
            <Checkbox
              checked={images}
              onCheckedChange={(checked) => setImages(checked === true)}
            />
            {t("navigation:files.images")}
          </Label>
        )}
      </div>
      {status ? (
        <p
          role={isError ? "alert" : "status"}
          className="py-16 text-center text-sm text-muted-foreground"
        >
          {status}
        </p>
      ) : (
        groups.map((group) => (
          <section key={group.key} aria-label={group.label || undefined}>
            {group.label && (
              <h2 className="mx-4 mt-2 flex h-9 items-center rounded-md bg-muted/60 px-2.5 font-medium text-[13px]">
                {group.label}
              </h2>
            )}
            <ul
              aria-label={group.label || t("navigation:files.title")}
              className="flex flex-col"
            >
              {group.files.map((file) => (
                <FileLibraryRow
                  key={file.id}
                  workspaceId={workspaceId}
                  file={file}
                />
              ))}
            </ul>
          </section>
        ))
      )}
      {hasNextPage && !isError ? (
        <div className="flex justify-center py-4">
          <Button
            variant="outline"
            size="sm"
            disabled={isFetchingNextPage}
            onClick={() => fetchNextPage()}
          >
            {isFetchingNextPage
              ? t("navigation:files.loadingMore")
              : t("navigation:files.loadMore")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
