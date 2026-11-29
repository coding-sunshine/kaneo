import { useQuery } from "@tanstack/react-query";
import getProjects from "@/fetchers/project/get-projects";

function useGetProjects(
  {
    workspaceId,
    includeArchived = false,
    enabled = true,
  }: { workspaceId: string; includeArchived?: boolean; enabled?: boolean },
  refreshWhileVisible = false,
) {
  return useQuery({
    queryFn: () =>
      getProjects(
        includeArchived
          ? { workspaceId, includeArchived: "true" }
          : { workspaceId },
      ),
    queryKey: includeArchived
      ? ["projects", workspaceId, "including-archived"]
      : ["projects", workspaceId],
    enabled: enabled && !!workspaceId,
    // Views that learn the workspace id after Home loaded the list (sidebar,
    // shortcuts, favorites) reuse it instead of asking again.
    staleTime: 5_000,
    // Home and the sidebar show statistics without a project socket.
    ...(refreshWhileVisible
      ? {
          refetchInterval: 30_000,
          refetchOnWindowFocus: "always" as const,
          // A view that mounts refreshes a list older than the stale time.
          refetchOnMount: true,
        }
      : {}),
  });
}

export default useGetProjects;
