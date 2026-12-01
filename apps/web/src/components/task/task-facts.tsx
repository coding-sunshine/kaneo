import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { TaskFact } from "@/fetchers/topic/task-facts";
import { useTaskFacts } from "@/hooks/queries/topic/use-topics";

type TaskFactsProps = { workspaceId: string; taskId: string };

const byTopic = (facts: TaskFact[]) => {
  const groups = new Map<string, TaskFact[]>();
  for (const fact of facts) {
    groups.set(fact.topic.id, [...(groups.get(fact.topic.id) ?? []), fact]);
  }
  return [...groups.values()];
};

/**
 * The facts the AI proposed from this issue, grouped by the topic they are
 * for. Hidden while loading and when there are none.
 */
export function TaskFacts({ workspaceId, taskId }: TaskFactsProps) {
  const { t } = useTranslation();
  const { data, isError } = useTaskFacts(workspaceId, taskId);
  const facts = data?.facts ?? [];
  if (!isError && !facts.length) return null;

  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
        {t("navigation:documents.taskFacts.title")}
      </h2>
      {isError ? (
        <p className="px-2 text-muted-foreground text-xs" role="alert">
          {t("navigation:documents.taskFacts.loadFailed")}
        </p>
      ) : (
        <>
          <p className="px-2 text-muted-foreground text-xs">
            {t("navigation:documents.taskFacts.hint")}
          </p>
          <ul className="flex flex-col gap-3">
            {byTopic(facts).map((group) => {
              const { topic, onTopic } = group[0];
              return (
                <li key={topic.id} className="flex flex-col gap-1 px-2">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                    <Link
                      to="/dashboard/workspace/$workspaceId/topic/$topicId"
                      params={{ workspaceId, topicId: topic.id }}
                      className="min-w-0 truncate font-medium text-[13px] text-info-foreground underline underline-offset-2 outline-none focus-visible:bg-accent"
                    >
                      {topic.name}
                    </Link>
                    <span className="text-muted-foreground text-xs">
                      {onTopic
                        ? t("navigation:documents.taskFacts.onTopic")
                        : t("navigation:documents.taskFacts.notOnTopic")}
                    </span>
                  </div>
                  <ul className="flex flex-col gap-1">
                    {group.map((fact) => (
                      <li
                        key={fact.id}
                        className="min-w-0 break-words text-[13px]"
                      >
                        <span className="font-medium">{fact.slotName}</span>
                        {" = "}
                        <span>{fact.value}</span>
                        <span className="block text-muted-foreground text-xs">
                          <q>{fact.quote}</q>
                          {fact.file && (
                            <>
                              {" "}
                              {t("navigation:documents.taskFacts.inFile", {
                                filename: fact.file.filename,
                              })}
                            </>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
