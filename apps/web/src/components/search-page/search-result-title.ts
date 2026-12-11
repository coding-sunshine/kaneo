type TitledResult = { type: string; title: string; isDirect?: boolean };

/** A message is titled by its channel; a direct message has no name. */
export function searchResultTitle(item: TitledResult, directMessage: string) {
  if (item.type !== "message") return item.title;
  return item.isDirect ? directMessage : `#${item.title}`;
}

/** Markdown to one line of plain text, for snippets. */
export function plainTextSnippet(markdown: string | undefined) {
  if (!markdown) return undefined;
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/(\*\*|__|~~|[*_`])/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text || undefined;
}

/** The line under the title: what the message or comment said, or the description. */
export function searchResultDetail(item: {
  type: string;
  content?: string;
  description?: string;
}) {
  const raw =
    item.type === "message" ||
    item.type === "comment" ||
    item.type === "document_comment"
      ? item.content
      : item.description;
  return plainTextSnippet(raw);
}
