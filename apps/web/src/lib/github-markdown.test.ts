import { describe, expect, it } from "vite-plus/test";
import { githubMarkdownExtras } from "./github-markdown";

describe("githubMarkdownExtras", () => {
  it("turns a GitHub alert marker into a bold label", () => {
    expect(githubMarkdownExtras("> [!NOTE]\n> Read this first")).toBe(
      "> **Note**\n> Read this first",
    );
    expect(githubMarkdownExtras(">[!warning]")).toBe(">**Warning**");
  });

  it("replaces known shortcodes and keeps unknown ones", () => {
    expect(githubMarkdownExtras(":robot: Generated :not_an_emoji:")).toBe(
      "🤖 Generated :not_an_emoji:",
    );
  });

  it("leaves code fences and inline code untouched", () => {
    const fenced = "```\n> [!NOTE]\n:robot:\n```";
    expect(githubMarkdownExtras(fenced)).toBe(fenced);
    expect(githubMarkdownExtras("run `:x:` then :x:")).toBe(
      "run `:x:` then ❌",
    );
  });

  it("keeps times and ratios with colons as they are", () => {
    expect(githubMarkdownExtras("at 10:30:00 ratio 1:2")).toBe(
      "at 10:30:00 ratio 1:2",
    );
  });
});
