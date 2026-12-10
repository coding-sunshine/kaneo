import { client } from "@kaneo/libs";

import { HttpError } from "@/lib/http-error";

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
  workspaceId: string;
  projectId?: string;
  limit?: number;
  meaning?: boolean;
};

async function globalSearch(params: SearchParams) {
  const { meaning, ...rest } = params;
  const queryParams = {
    ...rest,
    limit: params.limit?.toString(),
    ...(meaning ? { meaning: "1" as const } : {}),
  };

  const response = await client.search.$get({
    query: queryParams,
  });

  if (!response.ok) {
    throw await HttpError.fromResponse(response);
  }

  const data = await response.json();

  return data;
}

export default globalSearch;
