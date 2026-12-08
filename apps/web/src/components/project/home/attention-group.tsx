import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AssignedTaskRow } from "@/components/my-work/assigned-task-row";
import type { AssignedTask } from "@/fetchers/task/get-assigned-tasks";

const COLLAPSED_ROWS = 8;

type AttentionGroupProps = {
  workspaceId: string;
  title: string;
  tasks: AssignedTask[];
  showReview: boolean;
};

/** One titled list on the team home; long lists open in place. */
export function AttentionGroup({
  workspaceId,
  title,
  tasks,
  showReview,
}: AttentionGroupProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? tasks : tasks.slice(0, COLLAPSED_ROWS);

  return (
    <div className="flex flex-col">
      <h3 className="px-1 pb-1 text-[13px] font-medium">{title}</h3>
      {visible.map((task) => (
        <AssignedTaskRow
          key={task.id}
          task={task}
          workspaceId={workspaceId}
          showReview={showReview}
        />
      ))}
      {tasks.length > COLLAPSED_ROWS ? (
        <button
          type="button"
          aria-expanded={expanded}
          className="self-start px-1 pt-2 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded
            ? t("navigation:teamHome.attention.showFewer")
            : t("navigation:teamHome.attention.showAll", {
                count: tasks.length,
              })}
        </button>
      ) : null}
    </div>
  );
}
