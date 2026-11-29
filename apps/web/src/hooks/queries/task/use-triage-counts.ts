import { useQuery } from "@tanstack/react-query";
import getTriageCounts from "@/fetchers/task/get-triage-counts";

export const triageCountsKey = (workspaceId: string) => [
  "triage-counts",
  workspaceId,
];

/** Per-team triage counts for the sidebar, in one call for the workspace. */
export function useTriageCount(workspaceId: string, projectId: string) {
  return useQuery({
    queryKey: triageCountsKey(workspaceId),
    queryFn: () => getTriageCounts(workspaceId),
    enabled: !!workspaceId,
    // Other teams have no open socket here; focus is how their counts refresh.
    refetchOnWindowFocus: true,
    select: (data) =>
      data.counts.find((row) => row.projectId === projectId)?.count ?? 0,
  });
}
