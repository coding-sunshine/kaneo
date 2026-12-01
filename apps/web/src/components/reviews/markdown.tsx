import CommentEditor from "@/components/activity/comment-editor";
import { githubMarkdownExtras } from "@/lib/github-markdown";

// The same read-only ProseMirror renderer issue comments use; it builds nodes
// from markdown rather than injecting GitHub's text as HTML.
export function Markdown({ value }: { value: string }) {
  return (
    <CommentEditor
      value={githubMarkdownExtras(value)}
      readOnly
      className="kaneo-comment-viewer [&_.kaneo-comment-editor-content_.ProseMirror]:p-0"
    />
  );
}
