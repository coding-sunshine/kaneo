import { describe, expect, it } from "vite-plus/test";
import { type AskEmailItem, askEmailContent } from "./ask-email-content";

const item = (over: Partial<AskEmailItem> = {}): AskEmailItem => ({
  type: "task_created",
  href: "https://kaneo.example/t/1",
  ticket: "KAN-1",
  title: "Fix login",
  workspaceName: "Acme",
  actorName: "Sam",
  askText: null,
  neededBy: null,
  ...over,
});

describe("askEmailContent", () => {
  it("names the ask for one item", () => {
    expect(
      askEmailContent([item({ askText: "Approve the copy" })]).subject,
    ).toBe("Sam needs you: Approve the copy");
  });

  it("says who assigned it when there is no ask", () => {
    expect(askEmailContent([item()]).subject).toBe(
      "Sam assigned you: Fix login",
    );
  });

  it("says what happened on each line, so two alerts on one issue differ", () => {
    const { items } = askEmailContent([
      item({ type: "task_comment" }),
      item({ type: "ask_answered" }),
      item({ type: "task_mention", actorName: null }),
    ]);
    expect(items.map((line) => line.detail)).toEqual([
      "Sam commented",
      "Sam answered you",
      "mentioned you",
    ]);
  });

  it("strips line breaks from the subject", () => {
    const { subject } = askEmailContent([
      item({
        askText: "Approve\r\nBcc: x@example.com\nnow",
        actorName: "Sam\n",
      }),
    ]);
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject).toBe("Sam needs you: Approve Bcc: x@example.com now");
  });

  it("groups many items, lists ten and counts the rest", () => {
    const many = Array.from({ length: 13 }, (_, index) =>
      item({
        href: `https://kaneo.example/t/${index}`,
        neededBy: "2026-03-12",
      }),
    );
    const content = askEmailContent(many);
    expect(content.subject).toBe("13 things need you in Acme");
    expect(content.items).toHaveLength(10);
    expect(content.moreText).toBe("and 3 more");
    expect(content.items[0]?.detail).toContain("needed by 2026-03-12");
  });
});
