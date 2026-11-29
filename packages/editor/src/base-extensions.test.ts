import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createBaseExtensions } from "./base-extensions";
import { KaneoMention } from "./kaneo-mention";

const MARKDOWN = [
  "# Release notes",
  "",
  'Ping <kaneo-mention id="user-1" label="Ada"></kaneo-mention> about this.',
  "",
  "",
  '<kaneo-attachment url="https://kaneo.app/files/report.pdf" filename="report.pdf" mime-type="application/pdf" size="2048" />',
  "",
  "",
  "Related work:",
  "",
  "",
  '<kaneo-issue-link url="https://kaneo.app/dashboard/workspace/w1/project/p1/task/t1" issue-key="KAN-1" task-id="t1" />',
  "",
  "",
  "The plan:",
  "",
  "",
  '<kaneo-document-link url="https://kaneo.app/dashboard/workspace/w1/document/d1" />',
  "",
  "",
  "Demo:",
  "",
  "",
  '<kaneo-embed url="https://www.youtube.com/watch?v=abc123" mode="embed" />',
  "",
  "",
  '<img src="https://kaneo.app/diagram.png" alt="Diagram" width="320" />',
  "",
  "- [ ] Draft",
  "- [x] Review",
  "",
  "",
  "| Name  | Status |",
  "| ----- | ------ |",
  "| Board | Done   |",
  "",
].join("\n");

let editor: Editor | null = null;

function createEditor() {
  editor = new Editor({
    extensions: createBaseExtensions({
      placeholder: "Write something",
      extra: [KaneoMention],
    }),
  });
  return editor;
}

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("createBaseExtensions", () => {
  it("round-trips Kaneo markdown without changes", () => {
    const instance = createEditor();
    instance.commands.setContent(MARKDOWN, { contentType: "markdown" });

    expect(
      instance
        .getJSON()
        .content?.map((node) => node.content?.[0]?.type ?? node.type),
    ).toEqual([
      "text",
      "text",
      "attachmentCard",
      "text",
      "kaneoIssueLink",
      "text",
      "kaneoDocumentLink",
      "text",
      "embedBlock",
      "image",
      "taskItem",
      "tableRow",
    ]);
    expect(instance.getMarkdown()).toBe(MARKDOWN);
  });

  it("serializes custom node attributes into markdown", () => {
    const instance = createEditor();
    instance.commands.setContent({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "attachmentCard",
              attrs: {
                url: "https://kaneo.app/files/report.pdf",
                filename: "report.pdf",
                mimeType: "application/pdf",
                size: 2048,
              },
            },
          ],
        },
        {
          type: "paragraph",
          content: [
            {
              type: "kaneoIssueLink",
              attrs: {
                url: "https://kaneo.app/task/t1",
                issueKey: "KAN-1",
                taskId: "t1",
              },
            },
          ],
        },
        {
          type: "paragraph",
          content: [
            {
              type: "kaneoDocumentLink",
              attrs: {
                url: 'https://kaneo.app/workspace/w1/document/d1?a="b"',
              },
            },
            { type: "kaneoDocumentLink", attrs: { url: "" } },
          ],
        },
      ],
    });

    expect(instance.getMarkdown()).toBe(
      [
        "",
        '<kaneo-attachment url="https://kaneo.app/files/report.pdf" filename="report.pdf" mime-type="application/pdf" size="2048" />',
        "",
        "",
        "",
        '<kaneo-issue-link url="https://kaneo.app/task/t1" issue-key="KAN-1" task-id="t1" />',
        "",
        "",
        "",
        '<kaneo-document-link url="https://kaneo.app/workspace/w1/document/d1?a=&quot;b&quot;" />',
        "",
      ].join("\n"),
    );
  });

  it("reads an issue link inside a list item, with or without a note after it", () => {
    const link = (id: string, key: string) =>
      `<kaneo-issue-link url="https://kaneo.app/dashboard/workspace/w1/project/p1/task/${id}" issue-key="${key}" task-id="${id}"></kaneo-issue-link>`;
    const instance = createEditor();
    instance.commands.setContent(
      [
        "## Shipped",
        `- ${link("t1", "WEB-3")} — Live for all teams`,
        `- ${link("t2", "X-7")}`,
      ].join("\n"),
      { contentType: "markdown" },
    );

    const links: Record<string, unknown>[] = [];
    instance.state.doc.descendants((node) => {
      if (node.type.name === "kaneoIssueLink") links.push(node.attrs);
    });
    expect(links).toEqual([
      {
        url: "https://kaneo.app/dashboard/workspace/w1/project/p1/task/t1",
        issueKey: "WEB-3",
        taskId: "t1",
      },
      {
        url: "https://kaneo.app/dashboard/workspace/w1/project/p1/task/t2",
        issueKey: "X-7",
        taskId: "t2",
      },
    ]);
    expect(instance.getText()).toContain("Live for all teams");
  });
});
