import { and, eq } from "drizzle-orm";
import db from "../database";
import { topicTable } from "../database/schema";
import { audienceOf } from "../document/controllers/document-audience";

/** The workspace members who may open a topic: whoever can open its place. */
export async function findTopicReaders(workspaceId: string, topicId: string) {
  const [topic] = await db
    .select({
      scope: topicTable.scope,
      projectId: topicTable.projectId,
      workProjectId: topicTable.workProjectId,
    })
    .from(topicTable)
    .where(
      and(eq(topicTable.id, topicId), eq(topicTable.workspaceId, workspaceId)),
    );
  if (!topic) return [];
  // No document, author or issue to let anyone in: only the place, as
  // topicAccess decides, plus the task:read the topic routes ask for.
  const readers = await audienceOf(workspaceId, {
    ...topic,
    id: null,
    creatorId: null,
    taskId: null,
  });
  return readers.map((reader) => reader.userId);
}
