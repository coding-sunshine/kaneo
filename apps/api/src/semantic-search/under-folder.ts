import { type SQLWrapper, sql } from "drizzle-orm";

/**
 * `id` is a page somewhere under the Library folder: in it, or in a folder
 * or under a page inside it. Trashed pages end the walk. Who may open each
 * page is the caller's check: a folder only groups.
 */
export const underFolder = (id: SQLWrapper, folderId: string) =>
  sql`${id} IN (
    WITH RECURSIVE under(id) AS (
      SELECT held.id FROM document AS held
      WHERE held.parent_document_id = ${folderId}
        AND held.deleted_at IS NULL
      UNION
      SELECT deeper.id FROM document AS deeper
      JOIN under ON deeper.parent_document_id = under.id
      WHERE deeper.deleted_at IS NULL
    )
    SELECT under.id FROM under
  )`;
