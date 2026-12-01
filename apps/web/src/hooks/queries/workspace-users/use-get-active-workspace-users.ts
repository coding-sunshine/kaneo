import { queryOptions, useQuery } from "@tanstack/react-query";
import getActiveWorkspaceUsers from "@/fetchers/workspace-user/get-active-workspace-users";

/** The workspace member list, fetched once for every hook that reads it. */
export function activeWorkspaceUsersQueryOptions(workspaceId: string) {
  return queryOptions({
    queryKey: ["active-workspace-users", workspaceId],
    queryFn: () => getActiveWorkspaceUsers({ workspaceId }),
  });
}

export function useGetActiveWorkspaceUsers(workspaceId: string) {
  return useQuery({
    ...activeWorkspaceUsersQueryOptions(workspaceId),
    enabled: !!workspaceId,
  });
}
