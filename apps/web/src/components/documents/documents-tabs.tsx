import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { GROUPS } from "@/components/library/library-rail";
import { ShortcutTooltipLabel } from "@/components/shortcuts/shortcut-tooltip-label";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { useShortcut } from "@/lib/shortcuts/use-shortcut";
import { DOCUMENT_TABS, type DocumentTabKey } from "./document-tab";

// The strip has the Library rail's order, so a phone and a desktop agree.
const STRIP = GROUPS.flatMap((group) =>
  group.views.flatMap((view) =>
    DOCUMENT_TABS.filter((tab) => tab.filter === view),
  ),
);

type DocumentsTabsProps = {
  workspaceId: string;
  value: DocumentTabKey;
};

/** One pill per Documents tab; 1 to 7 switch them. */
export function DocumentsTabs({ workspaceId, value }: DocumentsTabsProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const list = useRef<HTMLDivElement>(null);
  // On a phone the strip scrolls sideways, so the selected tab can be out of sight.
  useEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [value]);
  const open = (slug: string | null) =>
    slug
      ? navigate({
          to: "/dashboard/workspace/$workspaceId/documents/$tab",
          params: { workspaceId, tab: slug },
        })
      : navigate({
          to: "/dashboard/workspace/$workspaceId/documents",
          params: { workspaceId },
        });

  useShortcut("documentsRecent", () => open(DOCUMENT_TABS[0].slug));
  useShortcut("documentsMine", () => open(DOCUMENT_TABS[1].slug));
  useShortcut("documentsShared", () => open(DOCUMENT_TABS[2].slug));
  useShortcut("documentsUnfiled", () => open(DOCUMENT_TABS[3].slug));
  useShortcut("documentsInbox", () => open(DOCUMENT_TABS[4].slug));
  useShortcut("documentsIssueFiles", () => open(DOCUMENT_TABS[5].slug));
  useShortcut("documentsNeedsReview", () => open(DOCUMENT_TABS[6].slug));

  return (
    <div ref={list} role="tablist" className="inline-flex items-center gap-1.5">
      {STRIP.map((tab) => {
        const name = t(`navigation:documents.tabs.${tab.filter}`);
        return (
          <Tooltip key={tab.filter}>
            <TooltipTrigger
              render={
                <Button
                  role="tab"
                  aria-selected={value === tab.filter}
                  variant="outline"
                  size="xs"
                  onClick={() => open(tab.slug)}
                  className={cn(
                    "rounded-full",
                    value === tab.filter
                      ? "bg-accent text-foreground"
                      : "text-muted-foreground",
                  )}
                />
              }
            >
              {name}
            </TooltipTrigger>
            <TooltipContent className="max-w-72">
              {tab.shortcut ? (
                <ShortcutTooltipLabel
                  label={t("navigation:documents.viewTab", { name })}
                  shortcutId={tab.shortcut}
                />
              ) : (
                t("navigation:documents.viewTab", { name })
              )}
              <p className="mt-1 text-muted-foreground">
                {t(`navigation:documents.tabHints.${tab.filter}`)}
              </p>
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
