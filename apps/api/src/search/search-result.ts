import type { DocumentScope } from "../database/schema";

export type SearchResult = {
  id: string;
  type:
    | "task"
    | "project"
    | "workspace"
    | "comment"
    | "activity"
    | "document"
    | "message"
    | "person"
    | "pull_request"
    | "document_comment";
  title: string;
  description?: string;
  content?: string;
  projectId?: string;
  projectName?: string;
  workspaceId?: string;
  workspaceName?: string;
  userId?: string;
  userName?: string;
  createdAt: Date;
  relevanceScore: number;
  taskId?: string;
  documentId?: string;
  taskNumber?: number;
  projectSlug?: string;
  priority?: string;
  status?: string;
  topicName?: string;
  scope?: DocumentScope;
  parentName?: string | null;
  archivedAt?: Date | null;
  channelId?: string;
  isDirect?: boolean;
  /** `file`: matched only through the words of an attachment; `meaning`: found by search by meaning only. */
  matchedIn?: "text" | "file" | "meaning";
  /** Short plain text around the match. */
  snippet?: string;
  /** Absolute link to the result in the web app. */
  url?: string;
};
