// Lightweight leaf helpers split out of `markdownHelpers.ts` so eager boot modules
// (`api/graph.ts`, `Sidebar.tsx`, `PageBody.tsx`, `WikilinkText.tsx`, `app/*`) do not
// pull the 36 KB `markdown-core` chunk into the initial boot bundle.

import { isBlockMarkerLine } from "./docEmbeds";

export interface HeadingItem {
  level: number;
  text: string;
  lineIdx: number; // 0-based
  slug: string;
}

export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, a) => (a || t).trim())
    .replace(/[*_~`]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

/** Slugs for headings in document order, with `-1`, `-2`… on repeats so each is unique. */
export function createHeadingSlugger(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text) => {
    const base = slugifyHeading(text);
    let slug = base;
    let n = seen.get(base) ?? 0;
    while (seen.has(slug)) {
      n += 1;
      slug = `${base}-${n}`;
    }
    seen.set(base, n);
    seen.set(slug, 0);
    return slug;
  };
}

export function parseWikilinkRef(rawTarget: string): {
  page: string;
  heading: string;
  blockId?: string;
} {
  const hashIdx = rawTarget.indexOf("#");
  if (hashIdx < 0) return { page: rawTarget.trim(), heading: "" };
  const page = rawTarget.slice(0, hashIdx).trim();
  const frag = rawTarget.slice(hashIdx + 1).trim();
  if (frag.startsWith("^") && frag.length > 1) {
    return { page, heading: frag, blockId: frag.slice(1).trim() };
  }
  return { page, heading: frag };
}

export function stripInlineColorMarkup(text: string): string {
  return text
    .replace(
      /\{c:(?:gray|brown|orange|yellow|green|blue|purple|pink|red)\}([\s\S]*?)\{\/c\}/g,
      "$1",
    )
    .replace(
      /\{bg:(?:gray|brown|orange|yellow|green|blue|purple|pink|red)\}([\s\S]*?)\{\/bg\}/g,
      "$1",
    );
}

export function extractDocumentHeadingsFromLines(lines: Iterable<string>): HeadingItem[] {
  const out: HeadingItem[] = [];
  const slugOf = createHeadingSlugger();
  let inCode = false;
  let inComment = false;
  let i = 0;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("```")) {
      inCode = !inCode;
      i++;
      continue;
    }
    if (inCode) {
      i++;
      continue;
    }
    if (trimmed === "%%") {
      inComment = !inComment;
      i++;
      continue;
    }
    if (inComment) {
      i++;
      continue;
    }
    if (isBlockMarkerLine(trimmed)) {
      i++;
      continue;
    }
    const m = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (m) {
      const text = m[2].trim();
      out.push({
        level: m[1].length,
        text,
        lineIdx: i,
        slug: slugOf(text),
      });
    }
    i++;
  }
  return out;
}

export function extractDocumentHeadings(md: string): HeadingItem[] {
  return extractDocumentHeadingsFromLines(md.split(/\r?\n/));
}

/** Characters that end or split a `[[wikilink]]` target, so a page title can't use them. */
export function wikilinkUnsafeTitleChars(title: string): string[] {
  return [...new Set(title.match(/[|#[\]]/g) ?? [])];
}

export function swapUploadPlaceholder(
  body: string,
  placeholder: string,
  replacement: string,
): string {
  if (body.includes(placeholder)) return body.replace(placeholder, () => replacement);
  return replacement ? `${body.trimEnd()}\n\n${replacement}\n` : body;
}

/** Fast O(1) predicate for plain select-pill labels that contain no `[[wikilink]]` syntax. */
export function isPlainPillLabel(value: string): boolean {
  return !value || !value.includes("[[");
}
