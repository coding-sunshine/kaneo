import { describe, expect, it } from "vite-plus/test";
import { structuredResult } from "./mcp-result.js";

describe("structuredResult", () => {
  it("mirrors structuredContent in the text block", () => {
    const data = { items: [{ id: "a", n: 1 }], total: 1 };
    const result = structuredResult(data);
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toEqual(data);
    const block = result.content[0] as { type: string; text: string };
    expect(block.type).toBe("text");
    expect(JSON.parse(block.text)).toEqual(result.structuredContent);
  });
});
