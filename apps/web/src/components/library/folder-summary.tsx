import { useTranslation } from "react-i18next";
import type { FolderSummary } from "@/fetchers/library/library";
import { LibraryAnswerPanel } from "./library-answer";

type FolderSummaryPanelProps = {
  workspaceId: string;
  folderName: string;
  summary: FolderSummary;
  onClose: () => void;
};

/** What a folder holds and what changed in it this week, with its counts. */
export function FolderSummaryPanel({
  workspaceId,
  folderName,
  summary,
  onClose,
}: FolderSummaryPanelProps) {
  const { t } = useTranslation();
  const key = "navigation:documents.library.summary";
  return (
    <LibraryAnswerPanel
      workspaceId={workspaceId}
      heading={t(`${key}.heading`, { folder: folderName })}
      text={summary.summary}
      empty={t(`${key}.${summary.pages ? "noModel" : "empty"}`)}
      sources={summary.sources}
      onClose={onClose}
    >
      <p className="text-muted-foreground text-xs tabular-nums">
        {[
          t(`${key}.pages`, { count: summary.pages }),
          t(`${key}.files`, { count: summary.files }),
          t(`${key}.changed`, { count: summary.changedThisWeek }),
        ].join(" · ")}
      </p>
    </LibraryAnswerPanel>
  );
}
