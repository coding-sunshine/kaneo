import { useQuery } from "@tanstack/react-query";
import useAuth from "@/components/providers/auth-provider/hooks/use-auth";
import getActiveWorkspaceUsers from "@/fetchers/workspace-user/get-active-workspace-users";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";

// Reads the caller's row from the workspace member list that
// useGetActiveWorkspaceUsers caches, so a page holding both fetches it once.
export const useGetActiveWorkspaceUser = () => {
  const { user } = useAuth();
  const { data: workspace } = useActiveWorkspace();
  const workspaceId = workspace?.id;

  return useQuery({
    queryKey: ["active-workspace-users", workspaceId],
    enabled: !!workspaceId && !!user?.id,
    queryFn: () =>
      getActiveWorkspaceUsers({ workspaceId: workspaceId as string }),
    select: (data) =>
      ("members" in data ? data.members : []).find(
        (member) => member.userId === user?.id,
      ) ?? null,
  });
};
