import { sql } from "drizzle-orm";
import { documentTable } from "../database/schema";

/**
 * The document sits in a Library folder. Somebody put it there, so it is
 * sorted: it does not wait in the Inbox and nobody is reminded of it. A page
 * under another page is not sorted by that.
 */
export const inFolder = sql`EXISTS (
  SELECT 1 FROM document AS sorted_into
  WHERE sorted_into.id = ${documentTable.parentDocumentId}
    AND sorted_into.is_folder
    AND sorted_into.deleted_at IS NULL
)`;
