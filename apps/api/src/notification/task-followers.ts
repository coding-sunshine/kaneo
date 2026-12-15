import { eq } from "drizzle-orm";
import db from "../database";
import { taskSubscriberTable } from "../database/schema";

export async function taskFollowerIds(taskId: string) {
  const rows = await db
    .select({ userId: taskSubscriberTable.userId })
    .from(taskSubscriberTable)
    .where(eq(taskSubscriberTable.taskId, taskId));
  return rows.map((row) => row.userId);
}
