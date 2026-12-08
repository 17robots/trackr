import type { EditorState } from "@codemirror/state";
import { isImageMime, type Attachment } from "../api";

/** Markdown for an uploaded file: an image embed for images, a link otherwise. */
export function formatAttachmentMarkdown(att: Attachment): string {
  const safeLabel = att.filename.replace(/[\[\]]/g, "");
  return isImageMime(att.mime_type, att.filename)
    ? `![${safeLabel}](${att.url})`
    : `[${safeLabel}](${att.url})`;
}

/** The target of the `[[wikilink]]` under `pos` (brackets count as inside), or null. */
export function findWikilinkAtPos(doc: EditorState["doc"], pos: number): string | null {
  const line = doc.lineAt(pos);
  const offset = pos - line.from;
  const re = /\[\[([^\]|\n]+)(?:\|[^\]\n]+)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line.text)) !== null) {
    if (offset >= m.index && offset <= m.index + m[0].length) {
      return m[1].trim();
    }
  }
  return null;
}
