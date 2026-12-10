import { skipToken, useQuery } from "@tanstack/react-query";
import globalSearch from "@/fetchers/search/global-search";

type SearchParams = {
  q: string;
  type?:
    | "all"
    | "tasks"
    | "projects"
    | "workspaces"
    | "comments"
    | "activities"
    | "documents"
    | "messages"
    | "people";
  workspaceId: string | undefined;
  projectId?: string;
  limit?: number;
  /** Also add results close in meaning; only the search page asks. */
  meaning?: boolean;
};

function useGlobalSearch({ workspaceId, ...params }: SearchParams) {
  return useQuery({
    queryKey: ["search", { ...params, workspaceId }],
    queryFn: workspaceId
      ? () => globalSearch({ ...params, workspaceId })
      : skipToken,
    enabled: !!params.q && params.q.length >= 1,
    staleTime: 1000 * 30, // 30 seconds
  });
}

export default useGlobalSearch;
