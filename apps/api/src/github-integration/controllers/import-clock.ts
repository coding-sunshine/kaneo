import { sql } from "drizzle-orm";
import type db from "../../database";

type Tx = Pick<typeof db, "select">;

/**
 * The import's start in the database's clock. Link rows are stamped by the
 * database and `startedAt` by this process, so comparing them directly is
 * wrong by however far the two clocks differ.
 */
export async function startedAtOnDbClock(tx: Tx, startedAt: string) {
  const [row] = await tx
    .select({ ms: sql<string>`extract(epoch from now()) * 1000` })
    .from(sql`(select 1) as one`);
  const skew = row ? Number(row.ms) - Date.now() : 0;
  return Date.parse(startedAt) + (Number.isFinite(skew) ? skew : 0);
}
