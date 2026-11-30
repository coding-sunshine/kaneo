import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { getFiles } from "@/fetchers/file-library/get-files";

export const filesKey = (workspaceId: string) => ["file-library", workspaceId];

export function useFiles(workspaceId: string, query: string | undefined) {
  return useInfiniteQuery({
    queryKey: [...filesKey(workspaceId), query ?? ""],
    queryFn: ({ pageParam }) => getFiles(workspaceId, query, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    select: (data) => {
      const seen = new Set<string>();
      return data.pages
        .flatMap((page) => page.files)
        .filter((file) => !seen.has(file.id) && seen.add(file.id));
    },
  });
}
