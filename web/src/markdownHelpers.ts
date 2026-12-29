import { bodyRows, isBlockMarkerLine, replaceBlockWithText } from "./docEmbeds";

/* ============================================================================
 * Callouts (> [!note]- Custom Title)
 * ============================================================================ */

export type CalloutTone = "note" | "tip" | "warning" | "danger" | "quote" | "info";
export type CalloutFold = "none" | "open" | "closed";

interface CalloutMeta {
  tone: CalloutTone;
  icon: string;
  defaultTitle: string;
}

interface ParsedCalloutHeader {
  prefix: string;
  rawType: string;
  tone: CalloutTone;
  icon: string;
  title: string;
  fold: CalloutFold;
  /** Offset in characters from line start to end of `[!type][+-]` marker */
  markerEnd: number;
}

export const CALLOUT_HEAD_RE = /^(\s*>\s?)\[!([a-zA-Z0-9_-]+)\]([+-])?(?:\s+(.*))?$/;

function calloutMetaOf(rawType: string): CalloutMeta {
  const low = rawType.trim().toLowerCase();
  const label = low ? low.charAt(0).toUpperCase() + low.slice(1) : "Note";
  if (
    low === "tip" ||
    low === "hint" ||
    low === "important" ||
    low === "success" ||
    low === "check" ||
    low === "done"
  ) {
    return { tone: "tip", icon: "✦", defaultTitle: label };
  }
  if (
    low === "warning" ||
    low === "caution" ||
    low === "attention" ||
    low === "question" ||
    low === "faq"
  ) {
    return { tone: "warning", icon: "▲", defaultTitle: label };
  }
  if (
    low === "danger" ||
    low === "error" ||
    low === "bug" ||
    low === "fail" ||
    low === "failure" ||
    low === "missing"
  ) {
    return { tone: "danger", icon: "✕", defaultTitle: label };
  }
  if (low === "quote" || low === "cite") {
    return { tone: "quote", icon: "❝", defaultTitle: label };
  }
  if (
    low === "info" ||
    low === "abstract" ||
    low === "summary" ||
    low === "tldr" ||
    low === "example"
  ) {
    return { tone: "info", icon: "≡", defaultTitle: label };
  }
  return { tone: "note", icon: "◈", defaultTitle: label };
}

export function parseCalloutHeader(line: string): ParsedCalloutHeader | null {
  const m = line.match(CALLOUT_HEAD_RE);
  if (!m) return null;
  const meta = calloutMetaOf(m[2]);
  const foldChar = m[3] || "";
  const fold: CalloutFold = foldChar === "-" ? "closed" : foldChar === "+" ? "open" : "none";
  const markerEnd = m[1].length + 2 + m[2].length + 1 + foldChar.length;
  return {
    prefix: m[1],
    rawType: m[2],
    tone: meta.tone,
    icon: meta.icon,
    title: (m[4] || "").trim() || meta.defaultTitle,
    fold,
    markerEnd,
  };
}

/** Toggle a callout header line between folded (`-`) and expanded (`+`). */
export function toggleCalloutFoldLine(line: string): string | null {
  const parsed = parseCalloutHeader(line);
  if (!parsed) return null;
  const nextChar = parsed.fold === "closed" ? "+" : "-";
  const rest = line.slice(parsed.markerEnd);
  return `${parsed.prefix}[!${parsed.rawType}]${nextChar}${rest}`;
}

/* ============================================================================
 * Markdown Pipe Tables & Column Alignments
 * ============================================================================ */

export type TableAlign = "left" | "center" | "right";

const MD_TABLE_SEP_RE =
  /^\s*(?:\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?|\|\s*:?-{3,}:?\s*\|)\s*$/;

export function isMarkdownTableSeparator(line: string): boolean {
  return MD_TABLE_SEP_RE.test(line);
}

export function splitMarkdownTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (ch === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function escapeMarkdownTableCell(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/\n/g, "<br>")
    .replace(/\|/g, "\\|")
    .trim();
}

export function serializeMarkdownTable(
  headers: string[],
  alignments: TableAlign[],
  rows: string[][],
): string {
  const colCount = Math.max(1, headers.length);
  const normHeaders = Array.from({ length: colCount }, (_, i) =>
    escapeMarkdownTableCell(headers[i] ?? ""),
  );
  const normAligns: TableAlign[] = Array.from(
    { length: colCount },
    (_, i) => alignments[i] ?? "left",
  );
  const normRows = rows.map((r) =>
    Array.from({ length: colCount }, (_, i) => escapeMarkdownTableCell(r[i] ?? "")),
  );
  const alignToken = (a: TableAlign) =>
    a === "center" ? ":---:" : a === "right" ? "---:" : ":---";
  const formatRow = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const lines = [
    formatRow(normHeaders),
    formatRow(normAligns.map(alignToken)),
    ...normRows.map(formatRow),
  ];
  return lines.join("\n");
}

export interface MarkdownTableData {
  headers: string[];
  alignments: TableAlign[];
  rows: string[][];
}

export type MarkdownTableAction =
  | { kind: "setCell"; row: number; col: number; value: string }
  | { kind: "insertRow"; at: number }
  | { kind: "duplicateRow"; row: number }
  | { kind: "deleteRow"; row: number }
  | { kind: "moveRow"; row: number; delta: -1 | 1 }
  | { kind: "insertCol"; at: number }
  | { kind: "deleteCol"; col: number }
  | { kind: "moveCol"; col: number; delta: -1 | 1 }
  | { kind: "setAlign"; col: number; align: TableAlign };

export function mutateMarkdownTable(
  table: MarkdownTableData,
  action: MarkdownTableAction,
): MarkdownTableData {
  const colCount = Math.max(1, table.headers.length);
  const headers = Array.from({ length: colCount }, (_, i) => table.headers[i] ?? "");
  const alignments: TableAlign[] = Array.from(
    { length: colCount },
    (_, i) => table.alignments[i] ?? "left",
  );
  const rows = table.rows.map((r) => Array.from({ length: colCount }, (_, i) => r[i] ?? ""));

  switch (action.kind) {
    case "setCell": {
      if (action.col < 0 || action.col >= colCount) return { headers, alignments, rows };
      if (action.row === -1) {
        headers[action.col] = action.value;
      } else if (action.row >= 0 && action.row < rows.length) {
        rows[action.row][action.col] = action.value;
      }
      return { headers, alignments, rows };
    }
    case "insertRow": {
      const idx = Math.max(0, Math.min(rows.length, action.at));
      rows.splice(idx, 0, Array.from({ length: colCount }, () => ""));
      return { headers, alignments, rows };
    }
    case "duplicateRow": {
      if (action.row < 0 || action.row >= rows.length) return { headers, alignments, rows };
      rows.splice(action.row + 1, 0, [...rows[action.row]]);
      return { headers, alignments, rows };
    }
    case "deleteRow": {
      if (rows.length <= 1 || action.row < 0 || action.row >= rows.length) {
        return { headers, alignments, rows };
      }
      rows.splice(action.row, 1);
      return { headers, alignments, rows };
    }
    case "moveRow": {
      const next = action.row + action.delta;
      if (action.row < 0 || action.row >= rows.length || next < 0 || next >= rows.length) {
        return { headers, alignments, rows };
      }
      const [moved] = rows.splice(action.row, 1);
      rows.splice(next, 0, moved);
      return { headers, alignments, rows };
    }
    case "insertCol": {
      const idx = Math.max(0, Math.min(colCount, action.at));
      headers.splice(idx, 0, "");
      alignments.splice(idx, 0, "left");
      for (const r of rows) r.splice(idx, 0, "");
      return { headers, alignments, rows };
    }
    case "deleteCol": {
      if (colCount <= 1 || action.col < 0 || action.col >= colCount) {
        return { headers, alignments, rows };
      }
      headers.splice(action.col, 1);
      alignments.splice(action.col, 1);
      for (const r of rows) r.splice(action.col, 1);
      return { headers, alignments, rows };
    }
    case "moveCol": {
      const next = action.col + action.delta;
      if (action.col < 0 || action.col >= colCount || next < 0 || next >= colCount) {
        return { headers, alignments, rows };
      }
      const [mh] = headers.splice(action.col, 1);
      headers.splice(next, 0, mh);
      const [ma] = alignments.splice(action.col, 1);
      alignments.splice(next, 0, ma);
      for (const r of rows) {
        const [mc] = r.splice(action.col, 1);
        r.splice(next, 0, mc);
      }
      return { headers, alignments, rows };
    }
    case "setAlign": {
      if (action.col >= 0 && action.col < colCount) {
        alignments[action.col] = action.align;
      }
      return { headers, alignments, rows };
    }
  }
}

export function parseTableAlignments(sepLine: string, colCount?: number): TableAlign[] {
  const cells = splitMarkdownTableRow(sepLine);
  const aligns: TableAlign[] = cells.map((cell) => {
    const t = cell.trim();
    const left = t.startsWith(":");
    const right = t.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    return "left";
  });
  if (colCount !== undefined) {
    while (aligns.length < colCount) aligns.push("left");
    return aligns.slice(0, colCount);
  }
  return aligns;
}

/* ============================================================================
 * Headings, Slugs, Outline & Wikilink #Heading Refs
 * ============================================================================ */

interface HeadingItem {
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

export const BLOCK_ID_TAIL_RE = /(?:^|\s)\^([A-Za-z0-9][A-Za-z0-9_-]{1,31})\s*$/;

export interface DocumentBlockRef {
  id: string;
  lineIdx: number;
  preview: string;
}

/** Collect all `^block-id` anchors in a markdown document (for `[[Page#^` autocomplete). */
export function extractDocumentBlockIds(md: string): DocumentBlockRef[] {
  const lines = md.split(/\r?\n/);
  const out: DocumentBlockRef[] = [];
  let inCode = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const m = lines[i].match(BLOCK_ID_TAIL_RE);
    if (!m) continue;
    const id = m[1];
    const clean = lines[i].replace(BLOCK_ID_TAIL_RE, "").replace(/^#+\s+/, "").trim();
    const preview = clean || (i > 0 ? lines[i - 1].trim() : "") || `^${id}`;
    out.push({ id, lineIdx: i, preview: preview.slice(0, 90) });
  }
  return out;
}

/** Extract the block matching `^blockId` (paragraph / list / callout / line) for `![[Page#^id]]`. */
export function extractBlockById(md: string, blockId: string): {
  text: string;
  startLine: number;
  endLine: number;
} | null {
  const want = blockId.trim().toLowerCase();
  if (!want) return null;
  const lines = md.split(/\r?\n/);
  let inCode = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const m = lines[i].match(BLOCK_ID_TAIL_RE);
    if (!m || m[1].toLowerCase() !== want) continue;
    // If the line ONLY contains `^id`, treat the contiguous non-blank block immediately above it as the target.
    const strippedLine = lines[i].replace(BLOCK_ID_TAIL_RE, "");
    if (!strippedLine.trim() && i > 0) {
      let start = i - 1;
      while (start > 0 && lines[start - 1].trim() !== "") start--;
      return {
        text: lines.slice(start, i).join("\n"),
        startLine: start,
        endLine: i,
      };
    }
    return {
      text: strippedLine,
      startLine: i,
      endLine: i,
    };
  }
  return null;
}

export function generateBlockId(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

export const TEXT_COLOR_NAMES = [
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
] as const;

export type TextColorName = (typeof TEXT_COLOR_NAMES)[number];

export function isTextColorName(v: string): v is TextColorName {
  return (TEXT_COLOR_NAMES as readonly string[]).includes(v);
}

export function stripInlineColorMarkup(text: string): string {
  return text
    .replace(/\{c:(?:gray|brown|orange|yellow|green|blue|purple|pink|red)\}([\s\S]*?)\{\/c\}/g, "$1")
    .replace(/\{bg:(?:gray|brown|orange|yellow|green|blue|purple|pink|red)\}([\s\S]*?)\{\/bg\}/g, "$1");
}

/**
 * Follow a wikilink click. A same-page ref (`[[#Heading]]`, `![[#Heading]]`) jumps to the
 * heading; anything else opens the target page.
 */
export function followWikilink(
  target: string,
  inNewTab: boolean,
  open: ((target: string, inNewTab?: boolean) => void) | undefined,
  jump: ((heading: string) => void) | undefined,
): void {
  const ref = parseWikilinkRef(target);
  if (!ref.page && ref.heading) jump?.(ref.heading);
  else open?.(target, inNewTab);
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

/** Extract the markdown slice under a matching heading (used for `![[Page#Heading]]`). */
export function extractHeadingSection(md: string, headingQuery: string): string {
  const wantSlug = slugifyHeading(headingQuery);
  const wantLow = headingQuery.trim().toLowerCase();
  if (!wantSlug && !wantLow) return md;
  const lines = md.split(/\r?\n/);
  let inCode = false;
  let startIdx = -1;
  let startLevel = 7;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const m = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (!m) continue;
    const lvl = m[1].length;
    const txt = m[2].trim();
    if (startIdx < 0) {
      if (slugifyHeading(txt) === wantSlug || txt.toLowerCase() === wantLow) {
        startIdx = i + 1;
        startLevel = lvl;
      }
    } else if (lvl <= startLevel) {
      return lines.slice(startIdx, i).join("\n").trim();
    }
  }
  if (startIdx >= 0) return lines.slice(startIdx).join("\n").trim();
  return md;
}

/* ============================================================================
 * Footnotes ([^id]: definition)
 * ============================================================================ */

export interface FootnoteDef {
  id: string;
  text: string;
  lineIdx: number;
}

export const FOOTNOTE_DEF_RE = /^\[\^([A-Za-z0-9_-]+)\]:\s*(.*)$/;

export function extractFootnoteDefs(md: string): Map<string, FootnoteDef> {
  const map = new Map<string, FootnoteDef>();
  const lines = md.split(/\r?\n/);
  let inCode = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const m = lines[i].match(FOOTNOTE_DEF_RE);
    if (m) {
      map.set(m[1], { id: m[1], text: m[2].trim(), lineIdx: i });
    }
  }
  return map;
}

/* ============================================================================
 * Lightweight Code Syntax Highlighter (zero dependencies)
 * ============================================================================ */

type CodeTokenKind = "plain" | "kw" | "str" | "num" | "comment" | "type" | "fn";

interface CodeToken {
  kind: CodeTokenKind;
  text: string;
  from: number;
  to: number;
}

const CODE_KEYWORDS = new Set([
  "function",
  "fn",
  "def",
  "pub",
  "const",
  "let",
  "var",
  "mut",
  "return",
  "if",
  "else",
  "elif",
  "for",
  "while",
  "loop",
  "in",
  "of",
  "match",
  "switch",
  "case",
  "break",
  "continue",
  "import",
  "export",
  "from",
  "as",
  "struct",
  "enum",
  "class",
  "interface",
  "type",
  "impl",
  "trait",
  "async",
  "await",
  "try",
  "catch",
  "throw",
  "finally",
  "new",
  "true",
  "false",
  "null",
  "nil",
  "none",
  "None",
  "True",
  "False",
  "undefined",
  "self",
  "this",
  "super",
  "void",
  "select",
  "SELECT",
  "FROM",
  "WHERE",
  "INSERT",
  "INTO",
  "UPDATE",
  "DELETE",
  "CREATE",
  "TABLE",
  "AND",
  "OR",
  "NOT",
  "ORDER",
  "BY",
  "LIMIT",
  "JOIN",
  "LEFT",
  "ON",
  "GROUP",
  "AS",
  "defer",
  "go",
  "chan",
  "package",
  "use",
  "mod",
  "where",
]);

const CODE_TYPES = new Set([
  "string",
  "number",
  "boolean",
  "int",
  "i8",
  "i16",
  "i32",
  "i64",
  "u8",
  "u16",
  "u32",
  "u64",
  "f32",
  "f64",
  "usize",
  "isize",
  "bool",
  "char",
  "str",
  "any",
  "unknown",
  "never",
  "Promise",
  "Array",
  "Map",
  "Set",
  "Record",
  "Option",
  "Result",
  "Vec",
  "String",
]);

const CODE_TOKEN_RE =
  /(\/\/.*$|#[^!{\[].*$|\/\*[\s\S]*?\*\/|--\s.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b0x[0-9a-fA-F_]+\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/gm;

export function highlightCodeLine(line: string, lang = ""): CodeToken[] {
  if (!line) return [];
  const lowLang = lang.trim().toLowerCase();
  const isHashCommentLang =
    lowLang === "py" ||
    lowLang === "python" ||
    lowLang === "sh" ||
    lowLang === "bash" ||
    lowLang === "zsh" ||
    lowLang === "yaml" ||
    lowLang === "yml" ||
    lowLang === "toml" ||
    lowLang === "ruby" ||
    lowLang === "rb";
  const isSqlCommentLang = lowLang === "sql" || lowLang === "lua";

  const out: CodeToken[] = [];
  let last = 0;
  CODE_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CODE_TOKEN_RE.exec(line)) !== null) {
    const raw = m[0];
    const from = m.index;
    const to = from + raw.length;
    if (from > last) {
      out.push({ kind: "plain", text: line.slice(last, from), from: last, to: from });
    }
    let kind: CodeTokenKind = "plain";
    if (
      raw.startsWith("//") ||
      raw.startsWith("/*") ||
      (raw.startsWith("#") && isHashCommentLang) ||
      (raw.startsWith("-- ") && isSqlCommentLang)
    ) {
      kind = "comment";
    } else if (raw.startsWith("#") && !isHashCommentLang) {
      // Not a comment in C/JS/CSS — emit as plain and rewind past '#'
      out.push({ kind: "plain", text: "#", from, to: from + 1 });
      last = from + 1;
      CODE_TOKEN_RE.lastIndex = from + 1;
      continue;
    } else if (raw.startsWith("-- ") && !isSqlCommentLang) {
      out.push({ kind: "plain", text: "--", from, to: from + 2 });
      last = from + 2;
      CODE_TOKEN_RE.lastIndex = from + 2;
      continue;
    } else if (raw.startsWith('"') || raw.startsWith("'") || raw.startsWith("`")) {
      kind = "str";
    } else if (/^(?:0x[0-9a-fA-F_]+|\d)/.test(raw)) {
      kind = "num";
    } else if (CODE_KEYWORDS.has(raw)) {
      kind = "kw";
    } else if (CODE_TYPES.has(raw)) {
      kind = "type";
    } else if (line[to] === "(") {
      kind = "fn";
    }
    out.push({ kind, text: raw, from, to });
    last = to;
  }
  if (last < line.length) {
    out.push({ kind: "plain", text: line.slice(last), from: last, to: line.length });
  }
  return out;
}

/* ============================================================================
 * Inline Markdown Tokenizer (Extended + GFM Syntax)
 * ============================================================================ */

export type InlineToken =
  | { kind: "text"; text: string }
  | { kind: "comment"; text: string }
  | { kind: "color"; color: TextColorName; text: string }
  | { kind: "bg"; color: TextColorName; text: string }
  | { kind: "bolditalic"; text: string }
  | { kind: "bold"; text: string }
  | { kind: "italic"; text: string }
  | { kind: "strike"; text: string }
  | { kind: "highlight"; text: string }
  | { kind: "code"; text: string }
  | { kind: "math"; expr: string }
  | { kind: "footnote"; id: string }
  | { kind: "transclusion"; target: string; alias: string }
  | { kind: "image"; alt: string; src: string }
  | { kind: "link"; label: string; href: string }
  | { kind: "wikilink"; target: string; label: string }
  | { kind: "autolink"; href: string }
  | { kind: "date"; iso: string }
  | { kind: "tag"; tag: string };

/** Parses image width syntax `![caption|320](url)` or `![|320](url)`. */
export function parseImageAltWidth(rawAlt: string): { alt: string; width: number | null } {
  const m = rawAlt.match(/^(.*?)\|(\d{2,4})(?:x\d{2,4})?$/);
  if (!m) return { alt: rawAlt, width: null };
  const n = Number(m[2]);
  if (!Number.isFinite(n) || n < 60 || n > 1600) {
    return { alt: rawAlt, width: null };
  }
  return { alt: m[1].trim(), width: Math.round(n) };
}

/** Formats an ISO `YYYY-MM-DD` date as a live relative label and urgency tone. */
export function formatRelativeDateChip(
  iso: string,
  now: Date = new Date(),
): { label: string; tone: "past" | "today" | "soon" | "future" } {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return { label: iso, tone: "future" };
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const target = new Date(y, mo - 1, d);
  if (target.getFullYear() !== y || target.getMonth() !== mo - 1 || target.getDate() !== d) {
    return { label: iso, tone: "future" };
  }
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((target.getTime() - today.getTime()) / 86400000);
  if (diffDays === 0) return { label: "Today", tone: "today" };
  if (diffDays === 1) return { label: "Tomorrow", tone: "soon" };
  if (diffDays === -1) return { label: "Yesterday", tone: "past" };
  if (diffDays > 1 && diffDays <= 7) return { label: `In ${diffDays} days`, tone: "soon" };
  if (diffDays < -1 && diffDays >= -7) return { label: `${Math.abs(diffDays)} days ago`, tone: "past" };
  const sameYear = y === today.getFullYear();
  const formatted = target.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  return { label: formatted, tone: diffDays < 0 ? "past" : "future" };
}

/**
 * Shared regex for non-overlapping inline tokens across both Live Preview and Reading Mode.
 * Order matters: longer delimiters (`***`, `___`, `![[`) before shorter ones (`**`, `*`, `[[`).
 */
export const INLINE_TOKEN_RE =
  /(%%[^%\n]+%%|\{c:(?:gray|brown|orange|yellow|green|blue|purple|pink|red)\}[^\n{}]+\{\/c\}|\{bg:(?:gray|brown|orange|yellow|green|blue|purple|pink|red)\}[^\n{}]+\{\/bg\}|!\[\[[^\]]+\]\]|\[\[[^\]]+\]\]|`[^`\n]+`|\$(?!\$)(?!\s)[^$\n]+?(?<!\s)\$|\[\^[A-Za-z0-9_-]+\]|\*\*\*[^*\n]+\*\*\*|___[^_\n]+___|\*\*[^*\n]+\*\*|(?<![A-Za-z0-9_])__[^_\n]+__(?![A-Za-z0-9_])|~~[^~\n]+~~|==[^=\n]+==|\*(?!\*)[^*\n]+\*|(?<![A-Za-z0-9_])_(?!_)[^_\n]+_(?![A-Za-z0-9_])|!\[[^\]\n]*\]\([^)\n]+\)|\[[^\]\n]+\]\([^)\n]+\)|https?:\/\/[^\s<>()]+|(?<![A-Za-z0-9_.-])@\d{4}-\d{2}-\d{2}\b|(?<![A-Za-z0-9_/#])#[A-Za-z][A-Za-z0-9_/-]*)/g;

export function trimAutoLinkTrailing(url: string): { href: string; trailing: string } {
  let end = url.length;
  while (end > 0) {
    const ch = url[end - 1];
    if (ch === "." || ch === "," || ch === ";" || ch === ":" || ch === "!" || ch === "?" || ch === "]") {
      end--;
    } else {
      break;
    }
  }
  return { href: url.slice(0, end), trailing: url.slice(end) };
}

export function tokenizeInline(text: string): InlineToken[] {
  const out: InlineToken[] = [];
  INLINE_TOKEN_RE.lastIndex = 0;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = INLINE_TOKEN_RE.exec(text)) !== null) {
    if (m.index > last) {
      out.push({ kind: "text", text: text.slice(last, m.index) });
    }
    const raw = m[0];
    if (raw.startsWith("%%") && raw.endsWith("%%")) {
      out.push({ kind: "comment", text: raw.slice(2, -2) });
    } else if (raw.startsWith("{c:") && raw.endsWith("{/c}")) {
      const close = raw.indexOf("}");
      const color = raw.slice(3, close);
      if (isTextColorName(color)) {
        out.push({ kind: "color", color, text: raw.slice(close + 1, -4) });
      } else {
        out.push({ kind: "text", text: raw });
      }
    } else if (raw.startsWith("{bg:") && raw.endsWith("{/bg}")) {
      const close = raw.indexOf("}");
      const color = raw.slice(4, close);
      if (isTextColorName(color)) {
        out.push({ kind: "bg", color, text: raw.slice(close + 1, -5) });
      } else {
        out.push({ kind: "text", text: raw });
      }
    } else if (raw.startsWith("![[")) {
      const inner = raw.slice(3, -2);
      const pipe = inner.indexOf("|");
      const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
      const alias = (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim();
      out.push({ kind: "transclusion", target, alias: alias || target });
    } else if (raw.startsWith("[[")) {
      const inner = raw.slice(2, -2);
      const pipe = inner.indexOf("|");
      const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
      const label = (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim();
      out.push({ kind: "wikilink", target, label: label || target });
    } else if (raw.startsWith("`")) {
      out.push({ kind: "code", text: raw.slice(1, -1) });
    } else if (raw.startsWith("$") && raw.endsWith("$")) {
      out.push({ kind: "math", expr: raw.slice(1, -1) });
    } else if (raw.startsWith("[^") && raw.endsWith("]")) {
      out.push({ kind: "footnote", id: raw.slice(2, -1) });
    } else if (
      (raw.startsWith("***") && raw.endsWith("***")) ||
      (raw.startsWith("___") && raw.endsWith("___"))
    ) {
      out.push({ kind: "bolditalic", text: raw.slice(3, -3) });
    } else if (
      (raw.startsWith("**") && raw.endsWith("**")) ||
      (raw.startsWith("__") && raw.endsWith("__"))
    ) {
      out.push({ kind: "bold", text: raw.slice(2, -2) });
    } else if (raw.startsWith("~~")) {
      out.push({ kind: "strike", text: raw.slice(2, -2) });
    } else if (raw.startsWith("==")) {
      out.push({ kind: "highlight", text: raw.slice(2, -2) });
    } else if (
      (raw.startsWith("*") && raw.endsWith("*")) ||
      (raw.startsWith("_") && raw.endsWith("_"))
    ) {
      out.push({ kind: "italic", text: raw.slice(1, -1) });
    } else if (raw.startsWith("![")) {
      const mid = raw.indexOf("](");
      out.push({
        kind: "image",
        alt: raw.slice(2, mid),
        src: raw.slice(mid + 2, -1),
      });
    } else if (raw.startsWith("[")) {
      const mid = raw.indexOf("](");
      out.push({
        kind: "link",
        label: raw.slice(1, mid),
        href: raw.slice(mid + 2, -1),
      });
    } else if (raw.startsWith("http://") || raw.startsWith("https://")) {
      const { href, trailing } = trimAutoLinkTrailing(raw);
      out.push({ kind: "autolink", href });
      if (trailing) out.push({ kind: "text", text: trailing });
    } else if (raw.startsWith("@") && /^@\d{4}-\d{2}-\d{2}$/.test(raw)) {
      out.push({ kind: "date", iso: raw.slice(1) });
    } else if (raw.startsWith("#")) {
      out.push({ kind: "tag", tag: raw.slice(1) });
    } else {
      out.push({ kind: "text", text: raw });
    }
    last = m.index + raw.length;
  }
  if (last < text.length) {
    out.push({ kind: "text", text: text.slice(last) });
  }
  return out;
}

/* ============================================================================
 * Block-Level Markdown Parser (Reading Mode + Transclusion Preview)
 * ============================================================================ */

type MdBlock =
  | { kind: "heading"; level: number; text: string; slug: string; lineIdx: number }
  | { kind: "task"; lineIdx: number; checked: boolean; text: string; indent: number }
  | { kind: "bullet"; text: string; indent: number }
  | { kind: "ordered"; num: string; text: string; indent: number }
  | { kind: "callout"; tone: CalloutTone; icon: string; title: string; fold: CalloutFold; lineIdx: number; lines: string[] }
  | { kind: "toggle"; summary: string; open: boolean; body: string }
  | { kind: "toc" }
  | { kind: "quote"; text: string }
  | { kind: "table"; headers: string[]; alignments: TableAlign[]; rows: string[][] }
  | { kind: "math"; expr: string }
  | { kind: "transclusion"; target: string; alias: string }
  | { kind: "code"; lang: string; code: string }
  | { kind: "embed"; blockId: number }
  | { kind: "footnotes"; defs: FootnoteDef[] }
  | { kind: "hr" }
  | { kind: "para"; text: string };

export function listIndentLevel(leadingWhitespace: string): number {
  let spaces = 0;
  for (const ch of leadingWhitespace) {
    spaces += ch === "\t" ? 2 : 1;
  }
  return Math.min(6, Math.floor(spaces / 2));
}

export function parseMarkdownBlocks(md: string): MdBlock[] {
  const lines = md.split(/\r?\n/);
  const blocks: MdBlock[] = [];
  const footnotes: FootnoteDef[] = [];
  const slugOf = createHeadingSlugger();
  // A row of blocks (its text cells too) is one embed, named by its lead block.
  const rowAt = new Map(bodyRows(lines.join("\n")).map((r) => [r.line, r]));
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    const row = rowAt.get(i);
    if (row) {
      blocks.push({ kind: "embed", blockId: row.lead });
      i = row.end + 1;
      continue;
    }

    // Fenced code blocks
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        buf.push(lines[i]);
        i++;
      }
      i++;
      blocks.push({ kind: "code", lang, code: buf.join("\n") });
      continue;
    }

    // Multi-line Markdown comment block (%% ... %%)
    if (trimmed === "%%") {
      i++;
      while (i < lines.length && lines[i].trim() !== "%%") {
        i++;
      }
      i++;
      continue;
    }

    // Pure single-line comment (%% ... %%)
    if (/^%%.*%%$/.test(trimmed)) {
      i++;
      continue;
    }

    // Inline Table of Contents marker (`[[_TOC_]]` or `[TOC]`)
    if (/^(?:\[\[_TOC_\]\]|\[TOC\])$/i.test(trimmed)) {
      blocks.push({ kind: "toc" });
      i++;
      continue;
    }

    // Lightweight Toggle (`<details [open]><summary>...</summary>...</details>`)
    if (/^<details(?:\s+open)?>/i.test(trimmed)) {
      const open = /\bopen\b/i.test(trimmed);
      let summary = "Toggle";
      const bodyLines: string[] = [];
      const inlineSum = trimmed.match(/<summary>([\s\S]*?)<\/summary>/i);
      if (inlineSum) {
        summary = inlineSum[1].trim() || "Toggle";
      }
      if (/<\/details>\s*$/i.test(trimmed)) {
        const inner = trimmed
          .replace(/^<details[^>]*>/i, "")
          .replace(/<summary>[\s\S]*?<\/summary>/i, "")
          .replace(/<\/details>\s*$/i, "")
          .trim();
        if (inner) bodyLines.push(inner);
        blocks.push({ kind: "toggle", summary, open, body: bodyLines.join("\n") });
        i++;
        continue;
      }
      i++;
      while (i < lines.length && !/^<\/details>\s*$/i.test(lines[i].trim())) {
        const cur = lines[i].trim();
        const sm = cur.match(/^<summary>([\s\S]*?)<\/summary>$/i);
        if (sm && bodyLines.length === 0) {
          summary = sm[1].trim() || "Toggle";
        } else {
          bodyLines.push(lines[i]);
        }
        i++;
      }
      if (i < lines.length) i++; // skip `</details>`
      blocks.push({ kind: "toggle", summary, open, body: bodyLines.join("\n").trim() });
      continue;
    }

    // Block math ($$...$$ single-line or multi-line)
    if (trimmed.startsWith("$$")) {
      if (trimmed.length > 4 && trimmed.endsWith("$$")) {
        blocks.push({ kind: "math", expr: trimmed.slice(2, -2).trim() });
        i++;
        continue;
      }
      const buf: string[] = [];
      const firstRest = trimmed.slice(2).trim();
      if (firstRest) buf.push(firstRest);
      i++;
      while (i < lines.length && !lines[i].trim().endsWith("$$")) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) {
        const endLine = lines[i].trim();
        const beforeClose = endLine.slice(0, -2).trim();
        if (beforeClose) buf.push(beforeClose);
        i++;
      }
      blocks.push({ kind: "math", expr: buf.join("\n").trim() });
      continue;
    }

    if (!trimmed) {
      i++;
      continue;
    }

    if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed) || /^___+$/.test(trimmed)) {
      blocks.push({ kind: "hr" });
      i++;
      continue;
    }

    // Footnote definition ([^id]: text) — collected into clean Footnotes section at bottom
    const fnDefMatch = line.match(FOOTNOTE_DEF_RE);
    if (fnDefMatch) {
      footnotes.push({ id: fnDefMatch[1], text: fnDefMatch[2].trim(), lineIdx: i });
      i++;
      continue;
    }

    // Standalone note transclusion (![[Page]] or ![[Page#Heading|Alias]])
    const transMatch = trimmed.match(/^!\[\[([^\]]+)\]\]$/);
    if (transMatch) {
      const inner = transMatch[1];
      const pipe = inner.indexOf("|");
      const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
      const alias = (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim();
      blocks.push({ kind: "transclusion", target, alias: alias || target });
      i++;
      continue;
    }

    // Markdown table (header row + separator row + contiguous pipe rows)
    if (line.includes("|") && i + 1 < lines.length && isMarkdownTableSeparator(lines[i + 1])) {
      const headers = splitMarkdownTableRow(line);
      const alignments = parseTableAlignments(lines[i + 1], headers.length);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().includes("|")) {
        const row = splitMarkdownTableRow(lines[i]);
        while (row.length < headers.length) row.push("");
        rows.push(row.slice(0, headers.length));
        i++;
      }
      blocks.push({ kind: "table", headers, alignments, rows });
      continue;
    }

    // Headings (# through ######)
    const hMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (hMatch) {
      blocks.push({
        kind: "heading",
        level: hMatch[1].length,
        text: hMatch[2],
        slug: slugOf(hMatch[2]),
        lineIdx: i,
      });
      i++;
      continue;
    }

    // Task list (- [ ] / - [x]) with nesting
    const taskMatch = line.match(/^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/);
    if (taskMatch) {
      blocks.push({
        kind: "task",
        lineIdx: i,
        checked: taskMatch[2].toLowerCase() === "x",
        text: taskMatch[3],
        indent: listIndentLevel(taskMatch[1]),
      });
      i++;
      continue;
    }

    // Bullet list (- / * / +) with nesting
    const bulletMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
    if (bulletMatch) {
      blocks.push({
        kind: "bullet",
        text: bulletMatch[2],
        indent: listIndentLevel(bulletMatch[1]),
      });
      i++;
      continue;
    }

    // Ordered list (1. ) with nesting
    const orderedMatch = line.match(/^(\s*)(\d+)\.\s+(.*)$/);
    if (orderedMatch) {
      blocks.push({
        kind: "ordered",
        num: orderedMatch[2],
        text: orderedMatch[3],
        indent: listIndentLevel(orderedMatch[1]),
      });
      i++;
      continue;
    }

    // Markdown callout (> [!type][+-] optional title)
    const calloutParsed = parseCalloutHeader(line);
    if (calloutParsed) {
      const startLineIdx = i;
      const bodyLines: string[] = [];
      i++;
      while (i < lines.length) {
        const nextLine = lines[i];
        if (CALLOUT_HEAD_RE.test(nextLine)) break;
        const cont = nextLine.match(/^\s*>\s?(.*)$/);
        if (!cont) break;
        bodyLines.push(cont[1]);
        i++;
      }
      blocks.push({
        kind: "callout",
        tone: calloutParsed.tone,
        icon: calloutParsed.icon,
        title: calloutParsed.title,
        fold: calloutParsed.fold,
        lineIdx: startLineIdx,
        lines: bodyLines,
      });
      continue;
    }

    const quoteMatch = line.match(/^\s*>\s?(.*)$/);
    if (quoteMatch) {
      blocks.push({ kind: "quote", text: quoteMatch[1] });
      i++;
      continue;
    }

    blocks.push({ kind: "para", text: line });
    i++;
  }

  if (footnotes.length > 0) {
    blocks.push({ kind: "footnotes", defs: footnotes });
  }

  return blocks;
}


/* ============================================================================
 * Editor Micro-Ergonomics (Smart URL Paste & Selection Auto-Wrap)
 * ============================================================================ */

const SELECTION_WRAP_PAIRS: Record<string, [string, string]> = {
  "*": ["*", "*"],
  _: ["_", "_"],
  "`": ["`", "`"],
  '"': ['"', '"'],
  "'": ["'", "'"],
  "~": ["~", "~"],
  "=": ["=", "="],
  "(": ["(", ")"],
  "[": ["[", "]"],
  "{": ["{", "}"],
};

/**
 * When text is selected and a single-line http(s) URL is pasted over it,
 * convert it into a clean Markdown link `[selectedText](url)`.
 */
export function formatSmartUrlPaste(selectedText: string, pastedText: string): string | null {
  const sel = selectedText;
  const url = pastedText.trim();
  if (!sel || !url) return null;
  if (/[\r\n]/.test(sel) || /[\r\n\s]/.test(url)) return null;
  if (!/^https?:\/\/[^\s<>]+$/i.test(url)) return null;
  if (/^https?:\/\//i.test(sel.trim())) return null;
  return `[${sel}](${url})`;
}

/**
 * Wraps a non-empty selection with matching delimiter pairs (e.g. `*`, `[`, `(`, `` ` ``).
 * Keeps the inner text selected so pressing `[` twice wraps into `[[word]]` and `*` twice wraps into `**word**`.
 */
export function computeSelectionWrap(
  selectedText: string,
  from: number,
  to: number,
  key: string,
): { insert: string; nextFrom: number; nextTo: number } | null {
  if (from >= to || !selectedText) return null;
  const pair = SELECTION_WRAP_PAIRS[key];
  if (!pair) return null;
  const [open, close] = pair;
  return {
    insert: `${open}${selectedText}${close}`,
    nextFrom: from + open.length,
    nextTo: to + open.length,
  };
}


/* ============================================================================
 * Vault-Wide Wikilink Refactoring & In-Page Find/Replace Helpers
 * ============================================================================ */

/**
 * Puts `text` where a block was: in place of its marker line when it was alone in
 * its row, else just below its row (which keeps the other blocks). Appended when
 * the body never names the block.
 */
export function replaceEmbedMarkerWithText(body: string, blockId: number, text: string): string {
  return replaceBlockWithText(body, blockId, text);
}

/** Characters that end or split a `[[wikilink]]` target, so a page title can't use them. */
export function wikilinkUnsafeTitleChars(title: string): string[] {
  return [...new Set(title.match(/[|#[\]]/g) ?? [])];
}

/**
 * Rewrites `[[OldTitle]]`, `[[OldTitle#Heading]]`, `[[OldTitle|Alias]]`,
 * `[[OldTitle#Heading|Alias]]`, and `![[OldTitle...]]` transclusions to `newTitle`,
 * preserving headings, aliases, and transclusion `!` while skipping fenced code blocks.
 */
export function rewriteWikilinksInMarkdown(
  md: string,
  oldTitle: string,
  newTitle: string,
): { next: string; count: number } {
  const oldNorm = oldTitle.trim().toLowerCase();
  const cleanNew = newTitle.trim();
  if (!md || !oldNorm || !cleanNew || oldNorm === cleanNew.toLowerCase()) {
    return { next: md, count: 0 };
  }

  let count = 0;
  let inFence = false;
  let fenceChar = "";
  const lines = md.split("\n");
  const out = lines.map((line) => {
    const trimmed = line.trim();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceChar = fenceMatch[1][0];
      } else if (trimmed.startsWith(fenceChar.repeat(3))) {
        inFence = false;
        fenceChar = "";
      }
      return line;
    }
    if (inFence || !line.includes("[[")) return line;

    return line.replace(/(!?)\[\[([^\[\]\r\n]+)\]\]/g, (full, bang: string, inner: string) => {
      const pipeIdx = inner.indexOf("|");
      const refPart = pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner;
      const aliasPart = pipeIdx >= 0 ? inner.slice(pipeIdx) : "";
      const hashIdx = refPart.indexOf("#");
      const pagePart = hashIdx >= 0 ? refPart.slice(0, hashIdx) : refPart;
      const headingPart = hashIdx >= 0 ? refPart.slice(hashIdx) : "";

      if (pagePart.trim().toLowerCase() !== oldNorm) return full;
      count++;
      return `${bang}[[${cleanNew}${headingPart}${aliasPart}]]`;
    });
  });

  return { next: count > 0 ? out.join("\n") : md, count };
}

/**
 * Finds all non-overlapping literal occurrences of `query` in `text`.
 */
export function findAllMatchesInText(
  text: string,
  query: string,
  caseSensitive = false,
): { from: number; to: number }[] {
  if (!query || !text) return [];
  const out: { from: number; to: number }[] = [];
  if (caseSensitive) {
    let pos = 0;
    while (pos <= text.length - query.length) {
      const idx = text.indexOf(query, pos);
      if (idx < 0) break;
      out.push({ from: idx, to: idx + query.length });
      pos = idx + query.length;
      if (out.length >= 2000) break;
    }
    return out;
  }
  // Match on the original text: lowercasing first can change lengths (`İ` becomes two
  // code units) and shift every later match.
  const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"), "giu");
  for (const m of text.matchAll(re)) {
    out.push({ from: m.index, to: m.index + m[0].length });
    if (out.length >= 2000) break;
  }
  return out;
}

/** Puts a finished upload's link where its placeholder was, or at the end when the placeholder is gone. */
export function swapUploadPlaceholder(body: string, placeholder: string, replacement: string): string {
  if (body.includes(placeholder)) return body.replace(placeholder, () => replacement);
  return replacement ? `${body.trimEnd()}\n\n${replacement}\n` : body;
}

/* ============================================================================
 * Checklist Quick Actions (Sort open first, Clear completed)
 * ============================================================================ */

const CHECKLIST_LINE_RE = /^([ \t]*)([-*])\s+\[([ xX])\]\s*/;

interface ChecklistGroupItem {
  checked: boolean;
  lines: string[];
}

function isFencedCodeToggle(line: string): boolean {
  return /^\s*(?:`{3,}|~{3,})/.test(line);
}

/**
 * Sorts each contiguous block of same-indentation checklist items so unchecked
 * (`- [ ]`) items appear before completed (`- [x]`) items, preserving relative
 * order and keeping any nested sub-lines attached to their parent item.
 */
export function sortChecklistLinesUncheckedFirst(md: string): string {
  if (!md) return md;
  const lines = md.split(/\r?\n/);
  const out: string[] = [];
  let inCode = false;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (isFencedCodeToggle(line)) {
      inCode = !inCode;
      out.push(line);
      i++;
      continue;
    }
    const m = !inCode ? line.match(CHECKLIST_LINE_RE) : null;
    if (!m) {
      out.push(line);
      i++;
      continue;
    }

    const baseIndent = m[1].length;
    const items: ChecklistGroupItem[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      if (isFencedCodeToggle(cur)) break;
      const cm = cur.match(CHECKLIST_LINE_RE);
      if (!cm || cm[1].length !== baseIndent) break;
      const itemLines = [cur];
      const checked = cm[3].toLowerCase() === "x";
      i++;
      // Attach any immediately following deeper-indented sub-lines (nested tasks, notes)
      while (i < lines.length) {
        const sub = lines[i];
        if (!sub.trim()) break;
        const subIndent = sub.match(/^([ \t]*)/)?.[1].length ?? 0;
        if (subIndent > baseIndent) {
          itemLines.push(sub);
          i++;
        } else {
          break;
        }
      }
      items.push({ checked, lines: itemLines });
    }

    const open = items.filter((it) => !it.checked);
    const done = items.filter((it) => it.checked);
    for (const it of [...open, ...done]) {
      out.push(...it.lines);
    }
  }
  return out.join("\n");
}

/**
 * Removes all completed checklist items (`- [x]` / `* [X]`) and their nested
 * deeper-indented sub-lines, skipping fenced code blocks.
 */
export function clearCompletedChecklistLines(md: string): string {
  if (!md) return md;
  const lines = md.split(/\r?\n/);
  const out: string[] = [];
  let inCode = false;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (isFencedCodeToggle(line)) {
      inCode = !inCode;
      out.push(line);
      i++;
      continue;
    }
    const m = !inCode ? line.match(CHECKLIST_LINE_RE) : null;
    if (m && m[3].toLowerCase() === "x") {
      const baseIndent = m[1].length;
      i++;
      while (i < lines.length) {
        const sub = lines[i];
        if (!sub.trim()) break;
        const subIndent = sub.match(/^([ \t]*)/)?.[1].length ?? 0;
        if (subIndent > baseIndent) {
          i++;
        } else {
          break;
        }
      }
      continue;
    }
    out.push(line);
    i++;
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
}


/**
 * Toggles a Markdown checklist checkbox (`- [ ]` <-> `- [x]`) at `lineIdx`.
 * Returns the original string unchanged when `lineIdx` is out of range or not a task line.
 */
export function toggleMarkdownTaskLine(md: string, lineIdx: number): string {
  const lines = (md || "").split(/\r?\n/);
  if (lineIdx < 0 || lineIdx >= lines.length) return md;
  const line = lines[lineIdx];
  if (!/\[([ xX])\]/.test(line)) return md;
  lines[lineIdx] = line.replace(/\[([ xX])\]/, (_, c: string) =>
    c.toLowerCase() === "x" ? "[ ]" : "[x]",
  );
  return lines.join("\n");
}

/**
 * Extracts a clean plain-text excerpt from Markdown body text, stripping embed
 * markers, headings, images, links, and formatting noise.
 */
export function extractPlainMarkdownExcerpt(md: string | undefined, maxChars = 150): string {
  if (!md) return "";
  const cleaned = md
    .replace(/:::trackr-(?:embed|row)\s+[^:]*:::/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s*/gm, "")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

/** Fast O(1) predicate for plain select-pill labels that contain no `[[wikilink]]` syntax. */
export function isPlainPillLabel(value: string): boolean {
  return !value || !value.includes("[[");
}

const CHECKLIST_STATS_CACHE_MAX_ENTRIES = 128;
const CHECKLIST_STATS_CACHE_MAX_CHARS = 512 * 1024;
const CHECKLIST_STATS_MAX_CACHED_DOC_CHARS = 64 * 1024;
const checklistStatsCache = new Map<string, { done: number; total: number }>();
let checklistStatsCacheChars = 0;
let lastLargeChecklistText: string | null = null;
let lastLargeChecklistStats: { done: number; total: number } | null = null;

/** Internal/test inspection helper for the byte-capped checklist stats cache. */
export function getChecklistStatsCacheUsage(): { entries: number; chars: number } {
  return { entries: checklistStatsCache.size, chars: checklistStatsCacheChars };
}

/** Clears cached checklist stats (e.g., on workspace switch or tests). */
export function clearChecklistStatsCache(): void {
  checklistStatsCache.clear();
  checklistStatsCacheChars = 0;
  lastLargeChecklistText = null;
  lastLargeChecklistStats = null;
}

/** Counts completed and total markdown checklist items, memoized in a byte-capped LRU. */
export function checklistStatsOf(md: string): { done: number; total: number } {
  if (!md) return { done: 0, total: 0 };
  if (md.length > CHECKLIST_STATS_MAX_CACHED_DOC_CHARS) {
    if (md === lastLargeChecklistText && lastLargeChecklistStats) {
      return lastLargeChecklistStats;
    }
  } else {
    const cached = checklistStatsCache.get(md);
    if (cached) {
      // Refresh LRU recency.
      checklistStatsCache.delete(md);
      checklistStatsCache.set(md, cached);
      return cached;
    }
  }
  let done = 0;
  let total = 0;
  for (const line of md.split(/\r?\n/)) {
    const m = line.match(/^\s*[-*]\s+\[([ xX])\]\s*/);
    if (m) {
      total += 1;
      if (m[1].toLowerCase() === "x") done += 1;
    }
  }
  const result = { done, total };
  if (md.length > CHECKLIST_STATS_MAX_CACHED_DOC_CHARS) {
    lastLargeChecklistText = md;
    lastLargeChecklistStats = result;
    return result;
  }
  while (
    checklistStatsCache.size >= CHECKLIST_STATS_CACHE_MAX_ENTRIES ||
    checklistStatsCacheChars + md.length > CHECKLIST_STATS_CACHE_MAX_CHARS
  ) {
    const oldest = checklistStatsCache.keys().next().value;
    if (oldest === undefined) break;
    checklistStatsCache.delete(oldest);
    checklistStatsCacheChars -= oldest.length;
  }
  checklistStatsCache.set(md, result);
  checklistStatsCacheChars += md.length;
  return result;
}
