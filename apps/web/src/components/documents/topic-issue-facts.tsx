import { Search } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTopicTaskStatements } from "@/hooks/queries/topic/use-topics";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { indexFacts, matchFacts } from "./issue-fact-filter";
import { TopicIssueFactRow } from "./topic-issue-fact-row";
import { TopicSection } from "./topic-section";

type TopicIssueFactsProps = { workspaceId: string; topicId: string };

/** Facts the server found in the topic's issues; nothing at all when there are none. */
export function TopicIssueFacts({
  workspaceId,
  topicId,
}: TopicIssueFactsProps) {
  const { t } = useTranslation();
  const { data } = useTopicTaskStatements(workspaceId, topicId);
  const { canUpdateTasks } = useWorkspacePermission();
  const [showDismissed, setShowDismissed] = useState(false);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const statements = data?.statements ?? [];
  const indexed = useMemo(() => indexFacts(data?.statements ?? []), [data]);
  const { open, dismissed } = useMemo(() => {
    const shown = matchFacts(indexed, deferredQuery);
    return {
      open: shown.filter((fact) => !fact.dismissed),
      dismissed: shown.filter((fact) => fact.dismissed),
    };
  }, [indexed, deferredQuery]);
  if (!statements.length) return null;
  const canEdit = canUpdateTasks();
  const row = (fact: (typeof statements)[number]) => (
    <TopicIssueFactRow
      key={fact.id}
      workspaceId={workspaceId}
      topicId={topicId}
      fact={fact}
      canEdit={canEdit}
    />
  );
  return (
    <TopicSection
      id="topic-issue-facts"
      title={t("navigation:documents.issueFacts.title")}
    >
      <p className="px-4 text-muted-foreground text-xs">
        {t("navigation:documents.issueFacts.hint")}
      </p>
      <div className="relative mx-4 sm:w-80">
        <Search
          aria-hidden="true"
          className="-translate-y-1/2 absolute top-1/2 left-2.5 size-3.5 text-muted-foreground"
        />
        <Input
          type="search"
          size="sm"
          className="pl-8"
          aria-label={t("navigation:documents.issueFacts.filterLabel")}
          placeholder={t("navigation:documents.issueFacts.filterPlaceholder")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {open.length === 0 && dismissed.length === 0 && (
        <p className="px-4 text-muted-foreground text-xs" role="status">
          {t("navigation:documents.issueFacts.noMatches")}
        </p>
      )}
      {open.length > 0 && (
        <ul className="flex flex-col px-2">{open.map(row)}</ul>
      )}
      {dismissed.length > 0 && (
        <>
          <Button
            size="xs"
            variant="ghost"
            className="ml-2 self-start"
            aria-expanded={showDismissed}
            onClick={() => setShowDismissed(!showDismissed)}
          >
            {showDismissed
              ? t("navigation:documents.issueFacts.hideDismissed")
              : t("navigation:documents.issueFacts.showDismissed", {
                  count: dismissed.length,
                })}
          </Button>
          {showDismissed && (
            <ul className="flex flex-col px-2 text-muted-foreground">
              {dismissed.map(row)}
            </ul>
          )}
        </>
      )}
    </TopicSection>
  );
}
