import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { type FilesFilter, getFiles } from "@/fetchers/file-library/get-files";

export const filesKey = (workspaceId: string) => ["file-library", workspaceId];

export function useFiles(workspaceId: string, filter: FilesFilter = {}) {
  return useInfiniteQuery({
    queryKey: [
      ...filesKey(workspaceId),
      filter.q ?? "",
      filter.source ?? "",
      Boolean(filter.images),
    ],
    queryFn: ({ pageParam }) => getFiles(workspaceId, filter, pageParam),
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
