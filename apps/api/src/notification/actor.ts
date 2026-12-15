import { eq } from "drizzle-orm";
import db from "../database";
import { userTable } from "../database/schema";

/** Who caused a notification, for `eventData`, so a reader can say who asked. */
export async function loadActor(userId: string | null | undefined) {
  if (!userId) return {};
  const [user] = await db
    .select({ name: userTable.name })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  return { actorId: userId, actorName: user?.name ?? null };
}
