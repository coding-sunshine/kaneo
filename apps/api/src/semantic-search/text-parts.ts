/** How much of one source is embedded, and in parts of what size. */
export const PART_CHARS = 8000;
export const MAX_PARTS = 10;
export const MAX_SOURCE_CHARS = PART_CHARS * MAX_PARTS;

/**
 * A long text as the parts that are embedded one by one. A part ends at the
 * last paragraph break, line break or space in its second half, so a sentence
 * is rarely cut; a text with none is cut at the size. Text past the last part
 * is left out.
 */
export function textParts(text: string): string[] {
  const parts: string[] = [];
  let rest = text.slice(0, MAX_SOURCE_CHARS);
  while (rest.length > PART_CHARS && parts.length < MAX_PARTS - 1) {
    const window = rest.slice(0, PART_CHARS);
    const half = PART_CHARS / 2;
    const breaks = [
      window.lastIndexOf("\n\n"),
      window.lastIndexOf("\n"),
      window.lastIndexOf(" "),
    ];
    const at = breaks.find((index) => index >= half) ?? PART_CHARS;
    parts.push(rest.slice(0, at));
    rest = rest.slice(at).trimStart();
  }
  if (/\S/.test(rest)) parts.push(rest.slice(0, PART_CHARS));
  return parts;
}
