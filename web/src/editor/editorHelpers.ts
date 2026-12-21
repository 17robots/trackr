import type { EditorState } from "@codemirror/state";
import { isImageMime, type Attachment } from "../api";
import { stripAllEmbedMarkers } from "../docEmbeds";

export type LinkAtPos =
  | { kind: "wikilink"; target: string }
  | { kind: "url"; url: string };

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

/**
 * Finds a `[[wikilink]]` (including `![[embed]]`), `[label](url)` Markdown link,
 * or bare `https?://` URL at `pos` on its line.
 */
export function findLinkAtPos(doc: EditorState["doc"], pos: number): LinkAtPos | null {
  const wiki = findWikilinkAtPos(doc, pos);
  if (wiki) return { kind: "wikilink", target: wiki };

  const line = doc.lineAt(pos);
  const offset = pos - line.from;
  const text = line.text;

  // Markdown [label](url) links (skip image embeds ![alt](url))
  const mdLinkRe = /(?<!!)\[[^\]\n]*\]\(((?:https?:\/\/|mailto:)[^\s)\n]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = mdLinkRe.exec(text)) !== null) {
    if (offset >= m.index && offset <= m.index + m[0].length) {
      return { kind: "url", url: m[1] };
    }
  }

  // Bare http(s):// URLs
  const bareUrlRe = /https?:\/\/[^\s<>()]+/g;
  while ((m = bareUrlRe.exec(text)) !== null) {
    const raw = m[0].replace(/[.,;:!?'"`]+$/, "");
    if (raw && offset >= m.index && offset <= m.index + raw.length) {
      return { kind: "url", url: raw };
    }
  }
  return null;
}

/** Local wall-clock time as `HH:mm` (24-hour zero-padded). */
export function currentTimeFormatted(now = new Date()): string {
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * Formats a page as clean standalone Markdown for clipboard copy: strips
 * internal Trackr embed directives and prepends `# Title` unless the body
 * already begins with an H1 heading.
 */
export function formatPageMarkdownForCopy(node: { title: string; body_md: string }): string {
  const cleanBody = stripAllEmbedMarkers(node.body_md || "").trim();
  const title = (node.title || "").trim();
  if (!title) return cleanBody;
  if (!cleanBody) return `# ${title}`;
  if (/^#\s+/.test(cleanBody)) return cleanBody;
  return `# ${title}\n\n${cleanBody}`;
}
