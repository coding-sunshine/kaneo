import { and, eq, isNull } from "drizzle-orm";
import db from "../../database";
import {
  assetTable,
  taskStatementTable,
  taskTopicTable,
  topicSlotTable,
  topicTable,
} from "../../database/schema";
import { loadTask } from "../../document/controllers/share-with-task";
import { topicAccess } from "../../document/visibility";

// What one issue says about topics, for a person who can open the issue. A
// fact for a topic they cannot open gives no row, so neither its name nor its
// value reaches them. Dismissed facts are left out.
export async function listTaskFacts(
  workspaceId: string,
  taskId: string,
  userId: string,
) {
  await loadTask(workspaceId, taskId, userId);
  const rows = await db
    .select({
      id: taskStatementTable.id,
      slot: topicSlotTable.key,
      slotName: topicSlotTable.name,
      value: taskStatementTable.value,
      quote: taskStatementTable.quote,
      topicId: topicTable.id,
      topicName: topicTable.name,
      fileId: assetTable.id,
      filename: assetTable.filename,
      linkedTopic: taskTopicTable.topicId,
    })
    .from(taskStatementTable)
    .innerJoin(topicSlotTable, eq(topicSlotTable.id, taskStatementTable.slotId))
    .innerJoin(topicTable, eq(topicTable.id, topicSlotTable.topicId))
    .leftJoin(assetTable, eq(assetTable.id, taskStatementTable.assetId))
    .leftJoin(
      taskTopicTable,
      and(
        eq(taskTopicTable.taskId, taskStatementTable.taskId),
        eq(taskTopicTable.topicId, topicTable.id),
      ),
    )
    .where(
      and(
        eq(taskStatementTable.taskId, taskId),
        isNull(taskStatementTable.dismissedAt),
        eq(topicTable.workspaceId, workspaceId),
        topicAccess(userId, topicTable.id),
      ),
    )
    .orderBy(
      topicTable.name,
      topicTable.id,
      topicSlotTable.key,
      taskStatementTable.id,
    );
  return {
    facts: rows.map((row) => ({
      id: row.id,
      slot: row.slot,
      slotName: row.slotName,
      value: row.value,
      quote: row.quote,
      topic: { id: row.topicId, name: row.topicName },
      file:
        row.fileId && row.filename
          ? { id: row.fileId, filename: row.filename }
          : null,
      onTopic: row.linkedTopic !== null,
    })),
  };
}
