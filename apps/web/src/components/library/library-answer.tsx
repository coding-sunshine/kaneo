import { X } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CatchUpSourceChip } from "@/components/home/catch-up/catch-up-source-chip";
import { Button } from "@/components/ui/button";
import type { LibraryAnswer } from "@/fetchers/library/library";

type LibraryAnswerPanelProps = {
  workspaceId: string;
  /** What was asked for, shown above the text. */
  heading: string;
  text: string | null;
  /** Said when there is no text. */
  empty: string;
  sources: LibraryAnswer["sources"];
  onClose: () => void;
  children?: ReactNode;
};

/** What the model wrote, with the pages it rests on as links. */
export function LibraryAnswerPanel({
  workspaceId,
  heading,
  text,
  empty,
  sources,
  onClose,
  children,
}: LibraryAnswerPanelProps) {
  const { t } = useTranslation();
  return (
    <section
      aria-label={heading}
      className="relative mt-3 flex flex-col gap-2.5 rounded-lg border border-border bg-muted/30 py-3 ps-4 pe-10 text-[13px]"
    >
      <h3 className="font-medium text-muted-foreground text-xs">{heading}</h3>
      <p className="max-w-[70ch] whitespace-pre-wrap leading-relaxed">
        {text ?? empty}
      </p>
      {sources.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground text-xs">
            {t("navigation:documents.library.ask.sources")}
          </span>
          {sources.map((source, index) => (
            <CatchUpSourceChip
              key={
                source.restricted ? `r-${index}` : `${source.kind}-${source.id}`
              }
              workspaceId={workspaceId}
              source={source}
            />
          ))}
        </div>
      )}
      {children}
      <p className="text-muted-foreground text-xs">
        {t("navigation:documents.library.ask.madeByAi")}
      </p>
      <Button
        variant="ghost"
        size="icon-sm"
        className="absolute end-1.5 top-1.5"
        aria-label={t("navigation:documents.library.ask.close")}
        onClick={onClose}
      >
        <X aria-hidden />
      </Button>
    </section>
  );
}
