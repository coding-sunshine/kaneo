import { describe, expect, it } from "vite-plus/test";
import { MAX_PARTS, PART_CHARS, textParts } from "./text-parts";

describe("textParts", () => {
  it("keeps a short text as one part, unchanged", () => {
    expect(textParts("Title\nBody")).toEqual(["Title\nBody"]);
  });

  it("gives no part for a text with no words", () => {
    expect(textParts("  \n ")).toEqual([]);
  });

  it("cuts a long text at a paragraph break and loses none of it", () => {
    const first = "a".repeat(PART_CHARS - 100);
    const second = "b".repeat(500);
    const parts = textParts(`${first}\n\n${second}`);
    expect(parts).toEqual([first, second]);
  });

  it("cuts at the size when the text has no break", () => {
    const parts = textParts("x".repeat(PART_CHARS * 2 + 10));
    expect(parts.map((part) => part.length)).toEqual([
      PART_CHARS,
      PART_CHARS,
      10,
    ]);
  });

  it("stops at the last part and leaves the rest out", () => {
    const parts = textParts("y".repeat(PART_CHARS * (MAX_PARTS + 3)));
    expect(parts).toHaveLength(MAX_PARTS);
    expect(parts.every((part) => part.length === PART_CHARS)).toBe(true);
  });
});
