import { getClientUrl } from "../utils/client-url";
import type { SearchResult } from "./search-result";

/** Where the web app shows this result, or undefined when it has no page. */
export function resultUrl(
  r: Pick<
    SearchResult,
    | "id"
    | "type"
    | "workspaceId"
    | "projectId"
    | "taskId"
    | "channelId"
    | "documentId"
  >,
) {
  if (!r.workspaceId) return undefined;
  const ws = `${getClientUrl()}/dashboard/workspace/${r.workspaceId}`;
  switch (r.type) {
    case "task":
      return r.projectId
        ? `${ws}/project/${r.projectId}/task/${r.id}`
        : undefined;
    case "comment":
    case "activity":
    case "pull_request":
      return r.projectId && r.taskId
        ? `${ws}/project/${r.projectId}/task/${r.taskId}`
        : undefined;
    case "project":
      return `${ws}/project/${r.id}`;
    case "document":
      return `${ws}/document/${r.id}`;
    case "document_comment":
      return r.documentId
        ? `${ws}/document/${r.documentId}#comment-${r.id}`
        : undefined;
    case "message":
      return r.channelId
        ? `${ws}/channels/${r.channelId}?messageId=${r.id}`
        : undefined;
    case "workspace":
      return ws;
    default:
      return undefined;
  }
}

export const withUrls = (results: SearchResult[]): SearchResult[] =>
  results.map((r) => ({ ...r, url: resultUrl(r) }));
