import { isBlockMarkerLine } from "./docEmbeds";
import { slugifyHeading } from "./markdownHelpers";

export interface OutlineHeading {
  level: 1 | 2 | 3 | 4;
  text: string;
  slug: string;
  lineIdx: number;
}

/** Extracts Markdown headings (h1-h4) skipping fenced code blocks, comments, and embed markers. */
export function extractOutlineHeadings(bodyMd: string): OutlineHeading[] {
  if (!bodyMd) return [];
  const lines = bodyMd.split(/\r?\n/);
  const out: OutlineHeading[] = [];
  let inCode = false;
  let inComment = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (trimmed.startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    if (trimmed === "%%") {
      inComment = !inComment;
      continue;
    }
    if (inComment) continue;
    if (isBlockMarkerLine(trimmed)) continue;
    const m = raw.match(/^(#{1,4})\s+(.+?)\s*#*\s*$/);
    if (!m) continue;
    const level = m[1].length as 1 | 2 | 3 | 4;
    const text = m[2]
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
      .replace(/\[\[([^\]]+)\]\]/g, "$1")
      .replace(/[*_`~]/g, "")
      .trim();
    if (!text) continue;
    out.push({
      level,
      text,
      slug: slugifyHeading(text),
      lineIdx: i,
    });
  }
  return out;
}
