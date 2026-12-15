import type { NotificationEmailItem } from "@kaneo/email";

export const MAX_ASK_EMAIL_LINES = 10;

// What happened, so two alerts about one issue read differently.
const REASON: Record<string, string> = {
  task_created: "assigned you",
  task_assignee_changed: "assigned you",
  task_mention: "mentioned you",
  document_mention: "mentioned you",
  design_review_requested: "asked for your review",
  task_comment: "commented",
  ask_answered: "answered you",
};

export type AskEmailItem = {
  type: string;
  href: string;
  ticket?: string;
  title: string;
  workspaceName: string;
  actorName: string | null;
  askText: string | null;
  neededBy: string | null;
};

const oneLine = (text: string) =>
  text.replace(new RegExp("\\s*[\\r\\n\\u2028\\u2029]+\\s*", "g"), " ").trim();
const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

function singleSubject(item: AskEmailItem) {
  const actor = oneLine(item.actorName ?? "") || "Someone";
  if (item.askText) return `${actor} needs you: ${oneLine(item.askText)}`;
  if (item.type === "task_created" || item.type === "task_assignee_changed")
    return `${actor} assigned you: ${oneLine(item.title)}`;
  if (item.type === "ask_answered")
    return `${actor} answered you: ${oneLine(item.title)}`;
  return `${actor} needs you: ${oneLine(item.title)}`;
}

/** Subject, intro, one line per item (at most ten) and the overflow count for the email. */
export function askEmailContent(items: AskEmailItem[]) {
  const [only] = items;
  const workspaces = new Set(items.map((item) => item.workspaceName));
  const where =
    workspaces.size === 1 && only ? ` in ${oneLine(only.workspaceName)}` : "";
  const subject = clip(
    items.length === 1 && only
      ? singleSubject(only)
      : `${items.length} things need you${where}`,
    150,
  );
  const lines: NotificationEmailItem[] = items
    .slice(0, MAX_ASK_EMAIL_LINES)
    .map((item) => ({
      href: item.href,
      ticket: item.ticket,
      title: item.title,
      detail: [
        [item.actorName, REASON[item.type]].filter(Boolean).join(" "),
        item.askText,
        item.neededBy ? `needed by ${item.neededBy}` : null,
      ]
        .filter(Boolean)
        .map((part) => oneLine(String(part)))
        .join(" · "),
    }));
  const hidden = items.length - lines.length;
  return {
    subject,
    message:
      items.length === 1
        ? "This one is waiting for you."
        : "These are waiting for you. You have not seen them yet.",
    items: lines,
    moreText: hidden > 0 ? `and ${hidden} more` : undefined,
  };
}
