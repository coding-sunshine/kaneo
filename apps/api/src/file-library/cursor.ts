import { HTTPException } from "hono/http-exception";

export type FileCursor = { at: Date; id: string };

/** Where a page ended: the time to the millisecond, then the id. */
export const encodeCursor = ({ at, id }: FileCursor) => `${at.getTime()}_${id}`;

export function decodeCursor(cursor: string): FileCursor {
  const match = /^(\d{1,15})_([A-Za-z0-9]+)$/.exec(cursor);
  const at = match ? new Date(Number(match[1])) : null;
  if (!match?.[2] || !at || Number.isNaN(at.getTime())) {
    throw new HTTPException(400, { message: "The cursor is not valid." });
  }
  return { at, id: match[2] };
}
