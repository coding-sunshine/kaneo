import { useQuery } from "@tanstack/react-query";
import { activeWorkspaceUsersQueryOptions } from "./use-get-active-workspace-users";

type GetWorkspaceUsersRequest = {
  workspaceId?: string;
  limit?: number;
  offset?: number;
  sortBy?: string;
  sortDirection?: "asc" | "desc";
  filterField?: string;
  filterOperator?: "eq" | "ne" | "gt" | "gte" | "lt" | "lte" | "contains";
  filterValue?: string;
};

// The list request never sent the paging, sort or filter fields, so this
// reads the shared member list instead of keying a second copy of it.
function useGetWorkspaceUsers({ workspaceId }: GetWorkspaceUsersRequest) {
  return useQuery({
    ...activeWorkspaceUsersQueryOptions(workspaceId ?? ""),
    enabled: !!workspaceId,
    select: (data) => ("members" in data ? data.members : []),
  });
}

export default useGetWorkspaceUsers;
