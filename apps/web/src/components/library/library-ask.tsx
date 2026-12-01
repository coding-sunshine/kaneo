import { useMutation } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { CatchUpSourceChip } from "@/components/home/catch-up/catch-up-source-chip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { askLibrary, summarizeFolder } from "@/fetchers/library/library";
import { FolderSummaryPanel } from "./folder-summary";
import { LibraryAnswerPanel } from "./library-answer";

type LibraryAskProps = {
  workspaceId: string;
  folderId?: string;
  /** The open folder's name; without one the whole Library is asked. */
  folderName?: string;
};

/**
 * The question bar: an answer from the pages and files of the open folder,
 * or of the whole Library at its top, with the pages it rests on. In a
 * folder it also sums the folder up.
 */
export function LibraryAsk({
  workspaceId,
  folderId,
  folderName,
}: LibraryAskProps) {
  const { t } = useTranslation();
  const inputId = useId();
  const [question, setQuestion] = useState("");
  const ask = useMutation({
    mutationFn: (asked: string) => askLibrary(workspaceId, asked, folderId),
  });
  const summary = useMutation({
    mutationFn: (id: string) => summarizeFolder(workspaceId, id),
  });
  const name = folderName || t("navigation:documents.untitled");
  const label = folderId
    ? t("navigation:documents.library.ask.inFolder", {
        folder: name,
      })
    : t("navigation:documents.library.ask.everywhere");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const asked = question.trim();
    if (asked.length < 3) return;
    summary.reset();
    ask.mutate(asked);
  };
  const cited = new Set(
    ask.data?.sources.flatMap((source) =>
      source.restricted ? [] : [source.id],
    ),
  );
  // The matches the answer did not name: still worth a look.
  const others = (ask.data?.results ?? []).filter(
    (result) => !cited.has(result.id),
  );

  return (
    <div className="mt-3">
      <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
        <label htmlFor={inputId} className="sr-only">
          {label}
        </label>
        <div className="relative min-w-48 flex-1">
          <Sparkles
            aria-hidden
            className="pointer-events-none absolute start-2.5 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id={inputId}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder={label}
            maxLength={500}
            className="*:ps-8"
          />
        </div>
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={question.trim().length < 3 || ask.isPending}
        >
          {ask.isPending
            ? t("navigation:documents.library.ask.asking")
            : t("navigation:documents.library.ask.ask")}
        </Button>
        {folderId && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={summary.isPending}
            onClick={() => {
              ask.reset();
              summary.mutate(folderId);
            }}
          >
            {summary.isPending
              ? t("navigation:documents.library.summary.summarizing")
              : t("navigation:documents.library.summary.button")}
          </Button>
        )}
      </form>
      {(ask.error ?? summary.error) && (
        <p role="alert" className="mt-2 text-destructive text-xs">
          {(ask.error ?? summary.error)?.message}
        </p>
      )}
      {summary.data && (
        <FolderSummaryPanel
          workspaceId={workspaceId}
          folderName={name}
          summary={summary.data}
          onClose={() => summary.reset()}
        />
      )}
      {ask.data && (
        <LibraryAnswerPanel
          workspaceId={workspaceId}
          heading={ask.variables ?? ""}
          text={ask.data.answer}
          empty={t(
            `navigation:documents.library.ask.${ask.data.results.length ? "noAnswer" : "noMatch"}`,
          )}
          sources={ask.data.sources}
          onClose={() => ask.reset()}
        >
          {others.length > 0 && (
            <p className="text-muted-foreground text-xs">
              {t("navigation:documents.library.ask.alsoFound")}
            </p>
          )}
          {others.length > 0 && (
            <ul
              aria-label={t("navigation:documents.library.ask.alsoFound")}
              className="flex flex-col gap-1.5"
            >
              {others.map((result) => (
                <li key={result.id} className="flex items-start gap-2">
                  <CatchUpSourceChip
                    workspaceId={workspaceId}
                    source={result.citation}
                  />
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {result.snippet}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </LibraryAnswerPanel>
      )}
    </div>
  );
}
