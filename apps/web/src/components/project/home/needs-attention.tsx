import { useTranslation } from "react-i18next";
import { AttentionGroup } from "@/components/project/home/attention-group";
import useGetAssignedTasks from "@/hooks/queries/task/use-get-assigned-tasks";

type NeedsAttentionProps = { workspaceId: string; projectId: string };

/** This team's tasks assigned to me and waiting on my review, in server order. */
export function NeedsAttention({
  workspaceId,
  projectId,
}: NeedsAttentionProps) {
  const { t } = useTranslation();
  const assigned = useGetAssignedTasks(
    workspaceId,
    false,
    "assigned",
    projectId,
  );
  const review = useGetAssignedTasks(workspaceId, false, "review", projectId);

  const groups = [
    { key: "assigned", query: assigned },
    { key: "review", query: review },
  ].filter(({ query }) => (query.data?.tasks.length ?? 0) > 0);

  const loading = assigned.isLoading || review.isLoading;
  const failed = assigned.isError || review.isError;
  if (loading && groups.length === 0) return null;

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {t("navigation:teamHome.attention.title")}
      </h2>
      {groups.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          {t(
            failed
              ? "navigation:teamHome.attention.error"
              : "navigation:teamHome.attention.empty",
          )}
        </p>
      ) : (
        groups.map(({ key, query }) => (
          <AttentionGroup
            key={key}
            workspaceId={workspaceId}
            title={t(`navigation:teamHome.attention.${key}`)}
            tasks={query.data?.tasks ?? []}
            showReview={key === "review"}
          />
        ))
      )}
    </section>
  );
}
