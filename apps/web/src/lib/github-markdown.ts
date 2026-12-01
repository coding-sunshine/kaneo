// GitHub-flavored extras the ProseMirror Markdown parser shows as literal text.

const ALERT_LABELS: Record<string, string> = {
  NOTE: "Note",
  TIP: "Tip",
  IMPORTANT: "Important",
  WARNING: "Warning",
  CAUTION: "Caution",
};

const EMOJI: Record<string, string> = {
  "+1": "👍",
  "-1": "👎",
  art: "🎨",
  boom: "💥",
  bug: "🐛",
  bulb: "💡",
  construction: "🚧",
  eyes: "👀",
  fire: "🔥",
  heart: "❤️",
  heavy_check_mark: "✔️",
  information_source: "ℹ️",
  lock: "🔒",
  memo: "📝",
  package: "📦",
  pencil2: "✏️",
  recycle: "♻️",
  robot: "🤖",
  rocket: "🚀",
  sparkles: "✨",
  star: "⭐",
  tada: "🎉",
  thumbsdown: "👎",
  thumbsup: "👍",
  warning: "⚠️",
  white_check_mark: "✅",
  wrench: "🔧",
  x: "❌",
  zap: "⚡",
};

function replaceEmoji(text: string) {
  // Leave inline code spans as written.
  return text
    .split(/(`+[^`]*`+)/)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part.replace(
            /:([a-z0-9_+-]+):/g,
            (match, name: string) => EMOJI[name] ?? match,
          ),
    )
    .join("");
}

/** Turns `> [!NOTE]` alerts into a bold label and `:robot:` shortcodes into emoji, outside code. */
export function githubMarkdownExtras(markdown: string) {
  let fence: string | null = null;
  return markdown
    .split("\n")
    .map((line) => {
      const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (fence) {
        if (fenceMatch && fenceMatch[1].startsWith(fence)) fence = null;
        return line;
      }
      if (fenceMatch) {
        fence = fenceMatch[1];
        return line;
      }
      const alert =
        /^(\s*>\s*)\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.exec(line);
      if (alert) {
        return `${alert[1]}**${ALERT_LABELS[alert[2].toUpperCase()]}**`;
      }
      return replaceEmoji(line);
    })
    .join("\n");
}
