import { DIGEST_SECTIONS } from "./digest-tool";

/** A ticket by reference only: each reader's view resolves the title. */
export type DigestLine = {
  key: string;
  url: string;
  taskId: string;
  note?: string;
};
export type DigestSections = Record<
  (typeof DIGEST_SECTIONS)[number]["key"],
  DigestLine[]
>;

const attr = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

// The issue link a person gets by pasting a ticket's address, in the inline
// form the editor writes inside a list item.
const issueLink = ({ url, key, taskId }: DigestLine) =>
  `<kaneo-issue-link url="${attr(url)}" issue-key="${attr(key)}" task-id="${attr(taskId)}"></kaneo-issue-link>`;

/**
 * The digest as Markdown: the four headings always, a ticket reference per
 * line. No title is written, so the update never shows one a reader cannot
 * open.
 */
export function digestBody(sections: DigestSections) {
  return DIGEST_SECTIONS.map(({ key, heading }) => {
    const rows = sections[key].map(
      (line) => `- ${issueLink(line)}${line.note ? ` — ${line.note}` : ""}`,
    );
    return [
      `## ${heading}`,
      ...(rows.length ? rows : ["_Nothing this week._"]),
    ].join("\n");
  }).join("\n\n");
}

/** Health follows the worst section: blocked, then at risk. */
export const digestHealth = (sections: DigestSections) =>
  sections.blocked.length
    ? ("offTrack" as const)
    : sections.atRisk.length
      ? ("atRisk" as const)
      : ("onTrack" as const);
