import { type Bullet, readBullets } from "../assist/read-bullets";

/**
 * Reads a skill's answer like `readBullets`, and when the model put prose
 * around the JSON, reads the object between the first `{` and the last `}`.
 * Prose with no JSON cannot be cited, so it stays unreadable (null).
 */
export function readSkillAnswer(
  text: string,
  givenIds: ReadonlySet<string>,
): Bullet[] | null {
  const direct = readBullets(text, givenIds);
  if (direct) return direct;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  return readBullets(text.slice(start, end + 1), givenIds);
}

export const ANSWER_UNREADABLE = "answer_unreadable";
