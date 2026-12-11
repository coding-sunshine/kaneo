import { Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CatchUpSourceChip } from "@/components/home/catch-up/catch-up-source-chip";
import { Button } from "@/components/ui/button";
import useSearchAsk from "@/hooks/queries/search/use-search-ask";
import { HttpError } from "@/lib/http-error";

/** Answers the question in the search box from the top results, only when asked. */
export function AskPanel({
  workspaceId,
  query,
}: {
  workspaceId: string;
  query: string;
}) {
  const { t } = useTranslation();
  const ask = useSearchAsk(workspaceId);
  const status = ask.error instanceof HttpError ? ask.error.status : undefined;

  return (
    <section
      aria-label={t("workspace:search.ask.title")}
      className="flex flex-col gap-3 rounded-md border border-border/70 bg-muted/20 p-3 text-sm"
    >
      <Button
        size="sm"
        variant="outline"
        className="self-start"
        disabled={query.trim().length < 3 || ask.isPending}
        onClick={() => ask.mutate(query)}
      >
        <Sparkles />
        {ask.isPending
          ? t("workspace:search.ask.running")
          : t("workspace:search.ask.button")}
      </Button>
      {status === 403 ? (
        <p role="status" className="text-muted-foreground">
          {t("workspace:search.ask.off")}
        </p>
      ) : status === 429 ? (
        <p role="status" className="text-muted-foreground">
          {t("workspace:search.ask.budget")}
        </p>
      ) : ask.isError ? (
        <p role="alert" className="text-destructive">
          {ask.error.message}
        </p>
      ) : null}
      {ask.data && (
        <>
          <p className="whitespace-pre-wrap">
            {ask.data.answer ?? t("workspace:search.ask.noAnswer")}
          </p>
          {ask.data.sources.length > 0 && (
            <ol
              aria-label={t("workspace:search.ask.sources")}
              className="flex flex-col gap-1"
            >
              {ask.data.sources.map((source, index) => (
                <li
                  key={
                    source.restricted
                      ? `r-${index}`
                      : `${source.kind}-${source.id}`
                  }
                  className="flex items-center gap-2"
                >
                  <span className="text-xs text-muted-foreground">
                    {index + 1}.
                  </span>
                  <CatchUpSourceChip
                    workspaceId={workspaceId}
                    source={source}
                  />
                </li>
              ))}
            </ol>
          )}
          {ask.data.results.length > 0 && (
            <ul
              aria-label={t("workspace:search.ask.matches")}
              className="flex flex-col gap-1.5"
            >
              {ask.data.results.map((result) => (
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
        </>
      )}
    </section>
  );
}
