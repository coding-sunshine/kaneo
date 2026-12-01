import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import getProject from "@/fetchers/project/get-project";
import type getProjects from "@/fetchers/project/get-projects";

type ProjectRef = { id: string; workspaceId: string };

/** The one cache entry for a project, shared by every reader of it. */
export function projectQueryOptions({ id, workspaceId }: ProjectRef) {
  return queryOptions({
    queryKey: ["projects", workspaceId, id],
    queryFn: () => getProject({ id, workspaceId }),
  });
}

function useGetProject({ id, workspaceId }: ProjectRef) {
  const queryClient = useQueryClient();

  return useQuery({
    ...projectQueryOptions({ id, workspaceId }),
    enabled: !!id,
    placeholderData: () =>
      queryClient
        .getQueryData<Awaited<ReturnType<typeof getProjects>>>([
          "projects",
          workspaceId,
        ])
        ?.find((project) => project.id === id),
  });
}

export default useGetProject;
