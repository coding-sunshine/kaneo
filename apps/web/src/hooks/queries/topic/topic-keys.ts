import { documentsKey } from "@/hooks/queries/document/document-keys";

/**
 * Topics sit under the documents prefix: a decision changes a topic and the
 * documents on it together, so one invalidation refreshes both.
 */
export const topicsKey = (workspaceId: string) => [
  ...documentsKey(workspaceId),
  "topics",
];
