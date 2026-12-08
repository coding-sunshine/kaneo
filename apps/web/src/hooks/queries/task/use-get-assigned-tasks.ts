import { useQuery } from "@tanstack/react-query";
import getAssignedTasks, {
  type MyTasksTab,
} from "@/fetchers/task/get-assigned-tasks";

function useGetAssignedTasks(
  workspaceId: string | undefined,
  countOnly = false,
  tab: MyTasksTab = "assigned",
  projectId?: string,
) {
  return useQuery({
    queryKey: [
      "assigned-tasks",
      workspaceId,
      projectId ? { countOnly, tab, projectId } : { countOnly, tab },
    ],
    queryFn: () =>
      getAssignedTasks(workspaceId ?? "", countOnly, tab, projectId),
    enabled: Boolean(workspaceId),
    // The app default skips refetching on mount; these lists go stale while
    // the user works elsewhere.
    refetchOnMount: "always",
    // Workspace pages have no project socket; refresh remote edits and activity
    // even when they do not produce a notification. Poll only while visible.
    refetchInterval: 30_000,
    refetchOnWindowFocus: "always",
  });
}

export default useGetAssignedTasks;
