import { describe, expect, it } from "vite-plus/test";
import { tidySnippet } from "./snippet";

describe("tidySnippet", () => {
  it("strips markup and collapses whitespace", () => {
    expect(tidySnippet("<p>Ship  the\n<b>login</b> fix</p>")).toBe(
      "Ship the login fix",
    );
  });

  it("caps long text near 200 characters", () => {
    const out = tidySnippet("word ".repeat(100));
    expect(out?.length).toBeLessThanOrEqual(200);
    expect(out?.endsWith("…")).toBe(true);
  });

  it("is undefined for empty text", () => {
    expect(tidySnippet("  ")).toBeUndefined();
    expect(tidySnippet(null)).toBeUndefined();
  });
});
