// Pure, zero-React-Native-dependency Markdown helper module for Trackr Mobile.
// Shared by Quick Switcher, Bookmark Folders, Canvas Editor, Templates, Periodic Notes,
// Note Composer, and Smart Mobile Editor transforms.

import { pad2, slugifyHeading } from "./types";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ParsedWikilinkTarget {
  page: string;
  subpath: string;
  alias: string;
  isBlock: boolean;
}

export interface UnresolvedLinkEntry {
  title: string;
  count: number;
  sources: string[];
}

export interface TemplatePrompt {
  key: string;
  label: string;
  defaultValue: string;
}

export interface TagTreeNode {
  name: string;
  fullTag: string;
  count: number;
  totalCount: number;
  children: TagTreeNode[];
}

export interface NoteHeadingItem {
  level: number;
  text: string;
  lineIndex: number;
  slug: string;
}

export interface NoteBlockItem {
  id: string;
  text: string;
  lineIndex: number;
}

export interface NodeLikeForLinks {
  id: string | number;
  title: string;
  body?: string;
  body_md?: string;
  props?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

const IGNORED_LINK_EXT_RE =
  /\.(base|canvas|png|jpe?g|gif|webp|svg|pdf|mp3|wav|ogg|m4a|mp4|webm|mov|zip|csv|json)$/i;

function stripWrappingQuotes(s: string): string {
  const trimmed = s.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function getNodeBody(node: { body?: string; body_md?: string }): string {
  return typeof node.body === "string"
    ? node.body
    : typeof node.body_md === "string"
      ? node.body_md
      : "";
}

/**
 * Splits a Markdown document into segments annotated with whether each segment
 * lies inside a fenced code block (``` or ~~~) or inline code span (`...`).
 */
interface CodeAwareSegment {
  text: string;
  isCode: boolean;
}

function splitCodeAwareSegments(markdown: string): CodeAwareSegment[] {
  const out: CodeAwareSegment[] = [];
  if (!markdown) return out;

  // Step 1: split line-by-line to isolate fenced code blocks.
  const lines = markdown.split("\n");
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let proseBuf: string[] = [];
  let codeBuf: string[] = [];

  const flushProse = () => {
    if (proseBuf.length === 0) return;
    const chunk = proseBuf.join("\n");
    proseBuf = [];
    // Split inline code spans inside non-fenced prose.
    let i = 0;
    let plainStart = 0;
    while (i < chunk.length) {
      if (chunk[i] === "`") {
        let tickCount = 0;
        while (i + tickCount < chunk.length && chunk[i + tickCount] === "`") {
          tickCount += 1;
        }
        const closeDelim = "`".repeat(tickCount);
        let searchFrom = i + tickCount;
        let closeIdx = -1;
        while (searchFrom < chunk.length) {
          const found = chunk.indexOf(closeDelim, searchFrom);
          if (found < 0) break;
          // Ensure exact run length of backticks
          const beforeOk = found === 0 || chunk[found - 1] !== "`";
          const afterOk =
            found + tickCount >= chunk.length || chunk[found + tickCount] !== "`";
          if (beforeOk && afterOk) {
            closeIdx = found;
            break;
          }
          searchFrom = found + 1;
        }
        if (closeIdx >= 0) {
          if (i > plainStart) {
            out.push({ text: chunk.slice(plainStart, i), isCode: false });
          }
          out.push({
            text: chunk.slice(i, closeIdx + tickCount),
            isCode: true,
          });
          i = closeIdx + tickCount;
          plainStart = i;
          continue;
        }
        i += tickCount;
        continue;
      }
      i += 1;
    }
    if (plainStart < chunk.length) {
      out.push({ text: chunk.slice(plainStart), isCode: false });
    }
  };

  const flushCode = () => {
    if (codeBuf.length === 0) return;
    out.push({ text: codeBuf.join("\n"), isCode: true });
    codeBuf = [];
  };

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const trimmed = line.trim();
    if (!inFence) {
      const openMatch = trimmed.match(/^(`{3,}|~{3,})/);
      if (openMatch) {
        if (proseBuf.length > 0) {
          // Keep newline separator before fence
          proseBuf.push("");
          flushProse();
        }
        inFence = true;
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        codeBuf.push(line);
        continue;
      }
      proseBuf.push(line);
    } else {
      codeBuf.push(line);
      const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(trimmed)) {
        if (idx < lines.length - 1) {
          codeBuf.push("");
        }
        flushCode();
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
    }
  }
  flushProse();
  flushCode();
  return out;
}

// ---------------------------------------------------------------------------
// 1. Alias Parsing
// ---------------------------------------------------------------------------

/** Parse aliases from a single property value (array, JSON array, YAML list/bracket, or CSV). */
export function parseAliasesFromValue(raw: unknown): string[] {
  const candidates: string[] = [];
  if (raw === null || raw === undefined) return [];

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string" || typeof item === "number") {
        const cleaned = stripWrappingQuotes(String(item));
        if (cleaned) candidates.push(cleaned);
      }
    }
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];

    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      let parsedJson = false;
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) {
          parsedJson = true;
          for (const v of parsed) {
            if (typeof v === "string" || typeof v === "number") {
              const cleaned = stripWrappingQuotes(String(v));
              if (cleaned) candidates.push(cleaned);
            }
          }
        }
      } catch {
        // Fall through to YAML bracket list parsing
      }
      if (!parsedJson) {
        const inner = trimmed.slice(1, -1);
        for (const part of inner.split(",")) {
          const cleaned = stripWrappingQuotes(part);
          if (cleaned) candidates.push(cleaned);
        }
      }
    } else if (/^\s*-\s+/m.test(trimmed)) {
      for (const line of trimmed.split(/\r?\n/)) {
        const cleaned = stripWrappingQuotes(line.replace(/^\s*-\s+/, ""));
        if (cleaned) candidates.push(cleaned);
      }
    } else {
      for (const part of trimmed.split(",")) {
        const cleaned = stripWrappingQuotes(part);
        if (cleaned) candidates.push(cleaned);
      }
    }
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const alias of candidates) {
    const key = alias.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(alias);
    }
  }
  return out;
}

/**
 * Parse note aliases from `props` (`props.aliases` and/or `props.alias`).
 * Handles arrays, comma-separated strings, JSON/YAML bracket lists, and YAML dash lists.
 * Trims and deduplicates case-insensitively.
 */
export function parseAliases(props: Record<string, unknown> | undefined): string[] {
  if (!props) return [];
  const combined = [
    ...parseAliasesFromValue(props.aliases),
    ...parseAliasesFromValue(props.alias),
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const alias of combined) {
    const key = alias.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(alias);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 2. Wikilink Parsing, Headings/Blocks, Subpath Extraction, Unresolved & Rename
// ---------------------------------------------------------------------------

/**
 * Cleanly splits a wikilink target (`Page#Heading|Alias`, `Page#^block`, `#Heading`,
 * `[[Page#Heading|Alias]]`, `![[Page#^blk]]`, etc.) into `{ page, subpath, alias, isBlock }`.
 * Creating a missing note must ALWAYS use `page`, never `"Page#Heading"`.
 */
export function parseWikilinkTarget(raw: string): ParsedWikilinkTarget {
  let inner = (raw ?? "").trim();
  if (inner.startsWith("![[")) inner = inner.slice(3);
  else if (inner.startsWith("[[")) inner = inner.slice(2);
  if (inner.endsWith("]]")) inner = inner.slice(0, -2);
  inner = inner.trim();

  const pipeIdx = inner.indexOf("|");
  const targetPart = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
  const alias = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : "";

  const hashIdx = targetPart.indexOf("#");
  if (hashIdx < 0) {
    return {
      page: targetPart,
      subpath: "",
      alias,
      isBlock: false,
    };
  }

  const page = targetPart.slice(0, hashIdx).trim();
  const rawSub = targetPart.slice(hashIdx + 1).trim();
  const isBlock = rawSub.startsWith("^");
  const subpath = rawSub ? `#${rawSub}` : "";

  return {
    page,
    subpath,
    alias,
    isBlock,
  };
}

/** Extract all H1–H6 headings from Markdown, skipping fenced code blocks. */
export function extractNoteHeadings(body: string): NoteHeadingItem[] {
  const lines = (body || "").split(/\r?\n/);
  const out: NoteHeadingItem[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!inFence) {
      const fm = trimmed.match(/^(`{3,}|~{3,})/);
      if (fm) {
        inFence = true;
        fenceChar = fm[1][0];
        fenceLen = fm[1].length;
        continue;
      }
    } else {
      if (new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`).test(trimmed)) {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }

    const hm = lines[i].match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (hm) {
      const text = hm[2].trim();
      if (text) {
        out.push({
          level: hm[1].length,
          text,
          lineIndex: i,
          slug: slugifyHeading(text),
        });
      }
    }
  }
  return out;
}

/** Extract all block IDs (`... ^block-id`) from Markdown, skipping fenced code blocks. */
export function extractNoteBlocks(body: string): NoteBlockItem[] {
  const lines = (body || "").split(/\r?\n/);
  const out: NoteBlockItem[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!inFence) {
      const fm = trimmed.match(/^(`{3,}|~{3,})/);
      if (fm) {
        inFence = true;
        fenceChar = fm[1][0];
        fenceLen = fm[1].length;
        continue;
      }
    } else {
      if (new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`).test(trimmed)) {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }

    const bm = lines[i].match(/^(.*?)\s+\^([a-zA-Z0-9_-]+)\s*$/);
    if (bm) {
      out.push({
        id: bm[2],
        text: bm[1].trim() || `^${bm[2]}`,
        lineIndex: i,
      });
    }
  }
  return out;
}

/**
 * Extract a `#Heading` section or `#^blockid` block from Markdown.
 * Returns the full document if `subpath` is empty or does not match.
 */
export function extractMarkdownSubpath(md: string, subpath?: string): string {
  const raw = md ?? "";
  if (!subpath || !raw.trim()) return raw;
  const cleanSub = subpath.replace(/^#/, "").trim();
  if (!cleanSub) return raw;

  const lines = raw.split(/\r?\n/);

  // Block ID extraction: `#^blockid`
  if (cleanSub.startsWith("^")) {
    const blockId = cleanSub.slice(1).trim().toLowerCase();
    if (!blockId) return raw;
    const blocks = extractNoteBlocks(raw);
    const hit = blocks.find((b) => b.id.toLowerCase() === blockId);
    if (!hit) return raw;

    // Collect contiguous non-blank lines belonging to the block
    let start = hit.lineIndex;
    const hitLine = lines[hit.lineIndex];
    const isListItem = /^\s*(?:[-*+]|\d+[.)])\s+/.test(hitLine);
    let end = hit.lineIndex + 1;
    if (isListItem) {
      const baseIndent = hitLine.match(/^(\s*)/)?.[1].length ?? 0;
      while (end < lines.length) {
        const nextLine = lines[end];
        if (!nextLine.trim()) break;
        const nextIndent = nextLine.match(/^(\s*)/)?.[1].length ?? 0;
        if (nextIndent <= baseIndent) break;
        end += 1;
      }
    } else {
      while (start > 0 && lines[start - 1].trim() !== "" && !/^#{1,6}\s+/.test(lines[start - 1])) {
        start -= 1;
      }
      while (
        end < lines.length &&
        lines[end].trim() !== "" &&
        !/^#{1,6}\s+/.test(lines[end])
      ) {
        end += 1;
      }
    }
    return lines
      .slice(start, end)
      .join("\n")
      .replace(/\s+\^[a-zA-Z0-9_-]+\s*$/m, "")
      .trim();
  }

  // Heading extraction: `#Heading`
  const target = cleanSub.replace(/^#+\s*/, "").trim().toLowerCase();
  const targetSlug = slugifyHeading(target);
  const headings = extractNoteHeadings(raw);
  const hit = headings.find(
    (h) => h.text.toLowerCase() === target || h.slug === targetSlug,
  );
  if (!hit) return raw;

  const nextSameOrHigher = headings.find(
    (h) => h.lineIndex > hit.lineIndex && h.level <= hit.level,
  );
  const endLine = nextSameOrHigher ? nextSameOrHigher.lineIndex : lines.length;
  return lines.slice(hit.lineIndex, endLine).join("\n").trim();
}

const nodeLinksCache = new WeakMap<
  NodeLikeForLinks,
  { body: string; links: Array<{ page: string; key: string }> }
>();
const unresolvedLinksArrayCache = new WeakMap<
  ReadonlyArray<NodeLikeForLinks>,
  UnresolvedLinkEntry[]
>();

function extractNodeWikilinkTargets(n: NodeLikeForLinks): Array<{ page: string; key: string }> {
  const body = getNodeBody(n);
  if (!body || !body.includes("[[")) return [];
  const cached = nodeLinksCache.get(n);
  if (cached && cached.body === body) {
    return cached.links;
  }
  const links: Array<{ page: string; key: string }> = [];
  const linkRe = /!?\[\[([^\[\]\n]+)\]\]/g;
  const segments = splitCodeAwareSegments(body);
  for (const seg of segments) {
    if (seg.isCode || !seg.text.includes("[[")) continue;
    linkRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = linkRe.exec(seg.text)) !== null) {
      const parsed = parseWikilinkTarget(m[1]);
      const page = parsed.page.trim();
      if (!page || IGNORED_LINK_EXT_RE.test(page)) continue;
      links.push({ page, key: page.toLowerCase() });
    }
  }
  nodeLinksCache.set(n, { body, links });
  return links;
}

/**
 * Extract unresolved / phantom `[[links]]` referenced across `nodes` that do not
 * resolve to any existing node title or alias. Skips fenced and inline code.
 * Uses per-node WeakMap caching so unchanged notes skip code-aware scanning.
 */
export function extractUnresolvedLinks(
  nodes: ReadonlyArray<NodeLikeForLinks>,
): UnresolvedLinkEntry[] {
  const cachedResult = unresolvedLinksArrayCache.get(nodes);
  if (cachedResult) return cachedResult;

  const resolved = new Set<string>();
  for (const n of nodes) {
    const normTitle = (n.title || "").trim().toLowerCase();
    if (normTitle) resolved.add(normTitle);
    for (const alias of parseAliases(n.props)) {
      resolved.add(alias.toLowerCase());
    }
  }

  const byKey = new Map<string, { title: string; count: number; sources: Set<string> }>();

  for (const n of nodes) {
    const links = extractNodeWikilinkTargets(n);
    if (links.length === 0) continue;
    const sourceLabel = (n.title || "").trim() || String(n.id);
    for (const { page, key } of links) {
      if (resolved.has(key)) continue;
      let entry = byKey.get(key);
      if (!entry) {
        entry = { title: page, count: 0, sources: new Set() };
        byKey.set(key, entry);
      }
      entry.count += 1;
      entry.sources.add(sourceLabel);
    }
  }

  const result = Array.from(byKey.values())
    .map((e) => ({
      title: e.title,
      count: e.count,
      sources: Array.from(e.sources),
    }))
    .sort((a, b) => b.count - a.count || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));

  unresolvedLinksArrayCache.set(nodes, result);
  return result;
}

/**
 * Rewrite incoming wikilinks (`[[Old]]`, `[[Old|Display]]`, `[[Old#Heading]]`,
 * `[[Old#Heading|Display]]`, `[[Old#^block]]`, `![[Old]]`, `![[Old#Heading]]`)
 * case-insensitively while skipping fenced code blocks and inline code spans.
 */
export function rewriteIncomingWikilinks(
  body: string,
  oldTitle: string,
  newTitle: string,
): { body: string; changed: boolean } {
  const cleanOld = (oldTitle || "").trim();
  const cleanNew = (newTitle || "").trim();
  if (!body || !cleanOld || !cleanNew || cleanOld === cleanNew) {
    return { body, changed: false };
  }
  if (!body.includes("[[")) {
    return { body, changed: false };
  }

  const targetLower = cleanOld.toLowerCase();
  const linkRe = /(!?)\[\[([^\[\]\n]+)\]\]/g;
  let changed = false;

  const segments = splitCodeAwareSegments(body);
  const rebuilt = segments
    .map((seg) => {
      if (seg.isCode || !seg.text.includes("[[")) return seg.text;
      return seg.text.replace(linkRe, (full, bang: string, inner: string) => {
        const pipeIdx = inner.indexOf("|");
        const targetPart = pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner;
        const aliasSuffix = pipeIdx >= 0 ? inner.slice(pipeIdx) : "";

        const hashIdx = targetPart.indexOf("#");
        const pagePart = hashIdx >= 0 ? targetPart.slice(0, hashIdx) : targetPart;
        const hashSuffix = hashIdx >= 0 ? targetPart.slice(hashIdx) : "";

        if (pagePart.trim().toLowerCase() !== targetLower) {
          return full;
        }
        changed = true;
        return `${bang}[[${cleanNew}${hashSuffix}${aliasSuffix}]]`;
      });
    })
    .join("");

  return { body: changed ? rebuilt : body, changed };
}

// ---------------------------------------------------------------------------
// 3. Template Expansion & Frontmatter Merging
// ---------------------------------------------------------------------------

const MONTHS_FULL = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const DAYS_FULL = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const DAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function formatDateWithPattern(date: Date, pattern: string): string {
  const year = date.getFullYear();
  const month = date.getMonth();
  const day = date.getDate();
  const weekday = date.getDay();
  const hours24 = date.getHours();
  const hours12 = hours24 % 12 || 12;
  const minutes = date.getMinutes();
  const seconds = date.getSeconds();

  const tokenRe = /YYYY|YY|MMMM|MMM|MM|M|dddd|ddd|DD|D|HH|H|hh|h|mm|m|ss|s|A|a/g;
  return pattern.replace(tokenRe, (tok) => {
    switch (tok) {
      case "YYYY":
        return String(year);
      case "YY":
        return String(year).slice(-2);
      case "MMMM":
        return MONTHS_FULL[month];
      case "MMM":
        return MONTHS_SHORT[month];
      case "MM":
        return pad2(month + 1);
      case "M":
        return String(month + 1);
      case "dddd":
        return DAYS_FULL[weekday];
      case "ddd":
        return DAYS_SHORT[weekday];
      case "DD":
        return pad2(day);
      case "D":
        return String(day);
      case "HH":
        return pad2(hours24);
      case "H":
        return String(hours24);
      case "hh":
        return pad2(hours12);
      case "h":
        return String(hours12);
      case "mm":
        return pad2(minutes);
      case "m":
        return String(minutes);
      case "ss":
        return pad2(seconds);
      case "s":
        return String(seconds);
      case "A":
        return hours24 >= 12 ? "PM" : "AM";
      case "a":
        return hours24 >= 12 ? "pm" : "am";
      default:
        return tok;
    }
  });
}

const PROMPT_TOKEN_RE = /\{\{\s*prompt\s*:\s*([^}|]+?)(?:\|([^}]*))?\s*\}\}/gi;

/**
 * Extracts `{{prompt:Label}}` or `{{prompt:Label|default}}` tokens from a template
 * WITHOUT colliding with `{{date:FORMAT}}`, `{{time:FORMAT}}`, `{{yesterday:FORMAT}}`,
 * or `{{tomorrow:FORMAT}}`.
 */
export function extractTemplatePrompts(template: string): TemplatePrompt[] {
  if (!template || !template.includes("{{")) return [];
  const seen = new Map<string, TemplatePrompt>();
  PROMPT_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PROMPT_TOKEN_RE.exec(template)) !== null) {
    const label = m[1].trim();
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    const defaultValue = (m[2] ?? "").trim();
    seen.set(key, { key, label, defaultValue });
  }
  return Array.from(seen.values());
}

function parseYamlScalar(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    return inner
      .split(",")
      .map((s) => stripWrappingQuotes(s))
      .filter((s) => s.length > 0);
  }
  return stripWrappingQuotes(trimmed);
}

function splitTemplateFrontmatter(raw: string): {
  props: Record<string, unknown>;
  body: string;
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    return { props: {}, body: raw };
  }

  const yamlBlock = match[1];
  const body = raw.slice(match[0].length);
  const props: Record<string, unknown> = {};
  const lines = yamlBlock.split(/\r?\n/);

  let currentArrayKey: string | null = null;
  let currentArray: unknown[] = [];

  const commitArray = () => {
    if (currentArrayKey !== null) {
      props[currentArrayKey] = currentArray;
      currentArrayKey = null;
      currentArray = [];
    }
  };

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const listMatch = line.match(/^\s+-\s+(.*)$/);
    if (listMatch && currentArrayKey !== null) {
      currentArray.push(parseYamlScalar(listMatch[1]));
      continue;
    }

    commitArray();
    const kvMatch = line.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
    if (!kvMatch) continue;
    const key = kvMatch[1].trim();
    const valStr = kvMatch[2].trim();
    if (!valStr) {
      currentArrayKey = key;
      currentArray = [];
    } else {
      props[key] = parseYamlScalar(valStr);
    }
  }
  commitArray();

  return { props, body };
}

function expandTokensInString(
  src: string,
  opts: { title?: string; now?: Date; promptValues?: Record<string, string> },
): string {
  if (!src || !src.includes("{{")) return src;
  const now = opts.now ?? new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, now.getHours(), now.getMinutes(), now.getSeconds());
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, now.getHours(), now.getMinutes(), now.getSeconds());
  const title = opts.title ?? "";
  const promptValues = opts.promptValues ?? {};

  // Build case-insensitive lookup map for promptValues
  const promptLookup = new Map<string, string>();
  for (const [k, v] of Object.entries(promptValues)) {
    promptLookup.set(k.trim().toLowerCase(), v);
  }

  return src.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (full, expr: string) => {
    const trimmed = expr.trim();
    const lower = trimmed.toLowerCase();

    if (lower === "title") return title;
    if (lower === "date" || lower === "today") return formatDateWithPattern(now, "YYYY-MM-DD");
    if (lower === "time") return formatDateWithPattern(now, "HH:mm");
    if (lower === "yesterday") return formatDateWithPattern(yesterday, "YYYY-MM-DD");
    if (lower === "tomorrow") return formatDateWithPattern(tomorrow, "YYYY-MM-DD");

    const colonIdx = trimmed.indexOf(":");
    if (colonIdx > 0) {
      const kind = trimmed.slice(0, colonIdx).trim().toLowerCase();
      const arg = trimmed.slice(colonIdx + 1).trim();

      if (kind === "date") {
        return arg ? formatDateWithPattern(now, arg) : formatDateWithPattern(now, "YYYY-MM-DD");
      }
      if (kind === "time") {
        return arg ? formatDateWithPattern(now, arg) : formatDateWithPattern(now, "HH:mm");
      }
      if (kind === "yesterday") {
        return arg
          ? formatDateWithPattern(yesterday, arg)
          : formatDateWithPattern(yesterday, "YYYY-MM-DD");
      }
      if (kind === "tomorrow") {
        return arg
          ? formatDateWithPattern(tomorrow, arg)
          : formatDateWithPattern(tomorrow, "YYYY-MM-DD");
      }
      if (kind === "prompt") {
        const pipeIdx = arg.indexOf("|");
        const label = (pipeIdx >= 0 ? arg.slice(0, pipeIdx) : arg).trim();
        const defVal = pipeIdx >= 0 ? arg.slice(pipeIdx + 1).trim() : "";
        const provided = promptLookup.get(label.toLowerCase());
        if (provided !== undefined && provided !== "") return provided;
        return defVal;
      }
    }

    return full;
  });
}

/**
 * Expands built-in date/time/title/prompt tokens and extracts YAML frontmatter into `props`.
 */
export function expandTemplateContent(
  template: string,
  opts: { title?: string; now?: Date; promptValues?: Record<string, string> } = {},
): { body: string; props: Record<string, unknown> } {
  const { props: rawProps, body: rawBody } = splitTemplateFrontmatter(template || "");
  const expandedProps: Record<string, unknown> = {};

  for (const [key, val] of Object.entries(rawProps)) {
    if (typeof val === "string") {
      expandedProps[key] = expandTokensInString(val, opts);
    } else if (Array.isArray(val)) {
      expandedProps[key] = val.map((item) =>
        typeof item === "string" ? expandTokensInString(item, opts) : item,
      );
    } else {
      expandedProps[key] = val;
    }
  }

  return {
    body: expandTokensInString(rawBody, opts),
    props: expandedProps,
  };
}

function isEmptyPropValue(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v === "string") return v.trim().length === 0;
  if (Array.isArray(v)) return v.length === 0;
  return false;
}

/**
 * Merges incoming template properties into existing note properties:
 * - Unions array values (such as `tags` and `aliases`), deduplicating case-insensitively for strings.
 * - Fills missing or empty keys without clobbering populated existing values.
 */
export function mergeTemplateProperties(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...existing };

  for (const [key, incVal] of Object.entries(incoming)) {
    if (isEmptyPropValue(incVal)) continue;
    const curVal = result[key];

    if (Array.isArray(curVal) && Array.isArray(incVal)) {
      const merged: unknown[] = [...curVal];
      const seenStrings = new Set(
        curVal.filter((v): v is string => typeof v === "string").map((s) => s.toLowerCase()),
      );
      for (const item of incVal) {
        if (typeof item === "string") {
          const lk = item.toLowerCase();
          if (!seenStrings.has(lk)) {
            seenStrings.add(lk);
            merged.push(item);
          }
        } else if (!merged.includes(item)) {
          merged.push(item);
        }
      }
      result[key] = merged;
      continue;
    }

    if (isEmptyPropValue(curVal)) {
      result[key] = Array.isArray(incVal) ? [...incVal] : incVal;
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// 4. Periodic Notes (Daily, Weekly, Monthly)
// ---------------------------------------------------------------------------

/** Format a local Date as `YYYY-MM-DD`. */
export function formatDailyTitle(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Strictly parse a `YYYY-MM-DD` daily note title into a local Date (rejecting invalid calendar dates). */
export function parseDailyTitle(title: string): Date | null {
  const m = (title || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return null;
  }
  return d;
}

/** Return `{ yesterday, tomorrow }` titles for a valid `YYYY-MM-DD` daily title, or `null`. */
export function getAdjacentDailyTitles(
  title: string,
): { yesterday: string; tomorrow: string } | null {
  const d = parseDailyTitle(title);
  if (!d) return null;
  const prev = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  return {
    yesterday: formatDailyTitle(prev),
    tomorrow: formatDailyTitle(next),
  };
}

/** Format a Date as ISO 8601 week title `YYYY-Www` (e.g. `2026-W52`). */
export function formatWeeklyTitle(date: Date): string {
  // Use UTC midnight of local calendar date to avoid DST shifts
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7; // Monday = 1 .. Sunday = 7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum); // Nearest Thursday determines ISO week-year
  const isoYear = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${isoYear}-W${pad2(weekNo)}`;
}

/** Format a Date as `YYYY-MM` (e.g. `2026-12`). */
export function formatMonthlyTitle(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

// ---------------------------------------------------------------------------
// 5. Note Composer (Extract Selection, Extract Heading, Merge Notes)
// ---------------------------------------------------------------------------

/** Extract `[selStart, selEnd)` from `body` and replace it with `[[newNoteTitle]]`. */
export function extractSelectionToNote(
  body: string,
  selStart: number,
  selEnd: number,
  newNoteTitle: string,
): { updatedSourceBody: string; extractedBody: string } {
  const src = body || "";
  const start = Math.max(0, Math.min(src.length, Math.min(selStart, selEnd)));
  const end = Math.max(0, Math.min(src.length, Math.max(selStart, selEnd)));
  const title = (newNoteTitle || "Untitled").trim();
  const extractedBody = src.slice(start, end).trim();
  const updatedSourceBody = `${src.slice(0, start)}[[${title}]]${src.slice(end)}`;
  return { updatedSourceBody, extractedBody };
}

/**
 * Extract the heading section starting at 0-based `headingLineIndex` into a new note,
 * replacing the section in the source body with `[[title]]`.
 */
export function extractHeadingSectionToNote(
  body: string,
  headingLineIndex: number,
  newNoteTitle?: string,
): { updatedSourceBody: string; extractedBody: string; title: string } | null {
  const lines = (body || "").split("\n");
  if (headingLineIndex < 0 || headingLineIndex >= lines.length) return null;
  const headingLine = lines[headingLineIndex];
  const hm = headingLine.match(/^(#{1,6})\s+(.+?)\s*#*$/);
  if (!hm) return null;

  const level = hm[1].length;
  const headingText = hm[2].trim();
  const title = (newNoteTitle?.trim() || headingText).trim();
  if (!title) return null;

  let endLine = lines.length;
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (let i = headingLineIndex + 1; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!inFence) {
      const fm = trimmed.match(/^(`{3,}|~{3,})/);
      if (fm) {
        inFence = true;
        fenceChar = fm[1][0];
        fenceLen = fm[1].length;
        continue;
      }
      const nextH = lines[i].match(/^(#{1,6})\s+/);
      if (nextH && nextH[1].length <= level) {
        endLine = i;
        break;
      }
    } else if (new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`).test(trimmed)) {
      inFence = false;
      fenceChar = "";
      fenceLen = 0;
    }
  }

  const extractedBody = lines
    .slice(headingLineIndex + 1, endLine)
    .join("\n")
    .trim();

  const before = lines.slice(0, headingLineIndex);
  const after = lines.slice(endLine);
  const replacement = after.length > 0 ? [`[[${title}]]`, ""] : [`[[${title}]]`];
  const updatedSourceBody = [...before, ...replacement, ...after]
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");

  return { updatedSourceBody, extractedBody, title };
}

/** Merge `sourceBody` into `targetBody` cleanly under a `## sourceTitle` section header. */
export function mergeNotesContent(
  sourceTitle: string,
  sourceBody: string,
  targetBody: string,
): string {
  const cleanTitle = (sourceTitle || "").trim();
  const cleanSource = (sourceBody || "").trim();
  const cleanTarget = (targetBody || "").trimEnd();

  const parts: string[] = [];
  if (cleanTitle) parts.push(`## ${cleanTitle}`);
  if (cleanSource) parts.push(cleanSource);
  const section = parts.join("\n\n");

  if (!section) return cleanTarget;
  if (!cleanTarget.trim()) return section;
  return `${cleanTarget}\n\n${section}`;
}

// ---------------------------------------------------------------------------
// 6. Smart Mobile Editor Transforms
// ---------------------------------------------------------------------------

/**
 * List continuation on Enter:
 * - Continues `- `, `* `, `+ `, `- [ ] `, `- [x] ` (resetting checked to `[ ]`), and `1. ` (incrementing).
 * - Preserves leading indentation.
 * - Exits the list cleanly if the current line contains ONLY the empty marker.
 * - Returns `null` if the current line is not a list item.
 */
export function continueListOnEnter(
  text: string,
  cursor: number,
): { text: string; cursor: number } | null {
  const pos = Math.max(0, Math.min(text.length, cursor));
  const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
  const lineEndRaw = text.indexOf("\n", pos);
  const lineEnd = lineEndRaw < 0 ? text.length : lineEndRaw;

  const beforeCursor = text.slice(lineStart, pos);
  const afterCursor = text.slice(pos, lineEnd);

  // 1. Task list: `  - [ ] ...` or `  - [x] ...`
  const taskMatch = beforeCursor.match(/^(\s*)([-*+])\s+\[([ xX])\]\s(.*)$/);
  if (taskMatch) {
    const [, indent, bullet, , contentBefore] = taskMatch;
    if (contentBefore.trim() === "" && afterCursor.trim() === "") {
      const nextText = text.slice(0, lineStart) + text.slice(lineEnd);
      return { text: nextText, cursor: lineStart };
    }
    const nextMarker = `\n${indent}${bullet} [ ] `;
    return {
      text: text.slice(0, pos) + nextMarker + text.slice(pos),
      cursor: pos + nextMarker.length,
    };
  }

  // 2. Numbered list: `  1. ...` or `  1) ...`
  const numMatch = beforeCursor.match(/^(\s*)(\d+)([.)])\s(.*)$/);
  if (numMatch) {
    const [, indent, numStr, delim, contentBefore] = numMatch;
    if (contentBefore.trim() === "" && afterCursor.trim() === "") {
      const nextText = text.slice(0, lineStart) + text.slice(lineEnd);
      return { text: nextText, cursor: lineStart };
    }
    const nextNum = Number(numStr) + 1;
    const nextMarker = `\n${indent}${nextNum}${delim} `;
    return {
      text: text.slice(0, pos) + nextMarker + text.slice(pos),
      cursor: pos + nextMarker.length,
    };
  }

  // 3. Unordered bullet list: `  - ...`, `* ...`, `+ ...`
  const bulletMatch = beforeCursor.match(/^(\s*)([-*+])\s(.*)$/);
  if (bulletMatch) {
    const [, indent, bullet, contentBefore] = bulletMatch;
    if (contentBefore.trim() === "" && afterCursor.trim() === "") {
      const nextText = text.slice(0, lineStart) + text.slice(lineEnd);
      return { text: nextText, cursor: lineStart };
    }
    const nextMarker = `\n${indent}${bullet} `;
    return {
      text: text.slice(0, pos) + nextMarker + text.slice(pos),
      cursor: pos + nextMarker.length,
    };
  }

  return null;
}

/**
 * If selection is non-empty and `pastedText` is an `http://` or `https://` URL,
 * wraps the selection as `[selected](url)`. Otherwise returns `null`.
 */
export function applySmartUrlPaste(
  text: string,
  selStart: number,
  selEnd: number,
  pastedText: string,
): { text: string; selStart: number; selEnd: number } | null {
  const start = Math.max(0, Math.min(text.length, Math.min(selStart, selEnd)));
  const end = Math.max(0, Math.min(text.length, Math.max(selStart, selEnd)));
  if (start === end) return null;

  const url = (pastedText || "").trim();
  if (!/^https?:\/\/\S+$/i.test(url)) return null;

  const selected = text.slice(start, end);
  if (!selected.trim()) return null;

  const replacement = `[${selected}](${url})`;
  const nextText = text.slice(0, start) + replacement + text.slice(end);
  const nextPos = start + replacement.length;
  return { text: nextText, selStart: nextPos, selEnd: nextPos };
}

function getSelectedLineRange(
  text: string,
  selStart: number,
  selEnd: number,
): {
  lines: string[];
  lineStarts: number[];
  firstLine: number;
  lastLine: number;
  start: number;
  end: number;
} {
  const start = Math.max(0, Math.min(text.length, Math.min(selStart, selEnd)));
  const end = Math.max(0, Math.min(text.length, Math.max(selStart, selEnd)));
  const lines = text.split("\n");
  const lineStarts: number[] = [];
  let offset = 0;
  for (let i = 0; i < lines.length; i += 1) {
    lineStarts.push(offset);
    offset += lines[i].length + 1;
  }

  let firstLine = 0;
  let lastLine = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const ls = lineStarts[i];
    const le = ls + lines[i].length;
    if (start >= ls && start <= le) firstLine = i;
    if (end >= ls && end <= le) lastLine = i;
  }
  // If multi-line selection ends exactly at start of a subsequent line, don't include that trailing line
  if (end > start && lastLine > firstLine && end === lineStarts[lastLine]) {
    lastLine -= 1;
  }
  return { lines, lineStarts, firstLine, lastLine, start, end };
}

/** Indent or outdent all lines intersecting `[selStart, selEnd]` by 2 spaces (or 1 tab on outdent). */
export function indentLines(
  text: string,
  selStart: number,
  selEnd: number,
  direction: "indent" | "outdent",
): { text: string; selStart: number; selEnd: number } {
  const { lines, lineStarts, firstLine, lastLine, start, end } = getSelectedLineRange(
    text,
    selStart,
    selEnd,
  );
  let startDelta = 0;
  let totalDelta = 0;

  for (let i = firstLine; i <= lastLine; i += 1) {
    if (direction === "indent") {
      lines[i] = `  ${lines[i]}`;
      if (i === firstLine) startDelta = 2;
      totalDelta += 2;
    } else {
      let removed = 0;
      if (lines[i].startsWith("  ")) {
        lines[i] = lines[i].slice(2);
        removed = 2;
      } else if (lines[i].startsWith("\t") || lines[i].startsWith(" ")) {
        lines[i] = lines[i].slice(1);
        removed = 1;
      }
      if (i === firstLine) {
        const colInFirst = start - lineStarts[firstLine];
        startDelta = -Math.min(removed, colInFirst);
      }
      totalDelta -= removed;
    }
  }

  const nextText = lines.join("\n");
  const nextStart = Math.max(0, Math.min(nextText.length, start + startDelta));
  const nextEnd = Math.max(nextStart, Math.min(nextText.length, end + totalDelta));
  return { text: nextText, selStart: nextStart, selEnd: nextEnd };
}

/** Move the selected line(s) up or down by one line, keeping selection intact. */
export function moveLines(
  text: string,
  selStart: number,
  selEnd: number,
  direction: "up" | "down",
): { text: string; selStart: number; selEnd: number } {
  const { lines, firstLine, lastLine, start, end } = getSelectedLineRange(
    text,
    selStart,
    selEnd,
  );

  if (direction === "up") {
    if (firstLine === 0) return { text, selStart: start, selEnd: end };
    const above = lines[firstLine - 1];
    const block = lines.slice(firstLine, lastLine + 1);
    const nextLines = [
      ...lines.slice(0, firstLine - 1),
      ...block,
      above,
      ...lines.slice(lastLine + 1),
    ];
    const delta = -(above.length + 1);
    return {
      text: nextLines.join("\n"),
      selStart: start + delta,
      selEnd: end + delta,
    };
  }

  if (lastLine >= lines.length - 1) return { text, selStart: start, selEnd: end };
  const below = lines[lastLine + 1];
  const block = lines.slice(firstLine, lastLine + 1);
  const nextLines = [
    ...lines.slice(0, firstLine),
    below,
    ...block,
    ...lines.slice(lastLine + 2),
  ];
  const delta = below.length + 1;
  return {
    text: nextLines.join("\n"),
    selStart: start + delta,
    selEnd: end + delta,
  };
}

/** Toggle Markdown checkboxes across all lines intersecting `[selStart, selEnd]`. */
export function toggleCheckboxLines(
  text: string,
  selStart: number,
  selEnd: number,
): { text: string; selStart: number; selEnd: number } {
  const { lines, firstLine, lastLine, start, end } = getSelectedLineRange(
    text,
    selStart,
    selEnd,
  );
  let startDelta = 0;
  let totalDelta = 0;

  for (let i = firstLine; i <= lastLine; i += 1) {
    const orig = lines[i];
    let next = orig;
    if (/^(\s*[-*+]\s+)\[ \](.*)$/.test(orig)) {
      next = orig.replace(/^(\s*[-*+]\s+)\[ \](.*)$/, "$1[x]$2");
    } else if (/^(\s*[-*+]\s+)\[[xX]\](.*)$/.test(orig)) {
      next = orig.replace(/^(\s*[-*+]\s+)\[[xX]\](.*)$/, "$1[ ]$2");
    } else if (/^(\s*)([-*+]\s+)(.*)$/.test(orig)) {
      next = orig.replace(/^(\s*)([-*+]\s+)(.*)$/, "$1$2[ ] $3");
    } else {
      const m = orig.match(/^(\s*)(.*)$/);
      const indent = m?.[1] ?? "";
      const rest = m?.[2] ?? orig;
      next = `${indent}- [ ] ${rest}`;
    }
    const diff = next.length - orig.length;
    if (i === firstLine) startDelta = diff;
    totalDelta += diff;
    lines[i] = next;
  }

  const nextText = lines.join("\n");
  const nextStart = Math.max(0, Math.min(nextText.length, start + startDelta));
  const nextEnd = Math.max(nextStart, Math.min(nextText.length, end + totalDelta));
  return { text: nextText, selStart: nextStart, selEnd: nextEnd };
}

/**
 * Wrap (or toggle-unwrap) the selected text with Markdown delimiters
 * such as `==`, `~~`, `` ` ``, `**`, `_`, etc.
 */
export function wrapSelectionMarkdown(
  text: string,
  selStart: number,
  selEnd: number,
  prefix: string,
  suffix?: string,
): { text: string; selStart: number; selEnd: number } {
  const suf = suffix ?? prefix;
  const start = Math.max(0, Math.min(text.length, Math.min(selStart, selEnd)));
  const end = Math.max(0, Math.min(text.length, Math.max(selStart, selEnd)));
  const selected = text.slice(start, end);

  // Toggle unwrap if immediately surrounded by prefix & suffix
  if (
    start >= prefix.length &&
    text.slice(start - prefix.length, start) === prefix &&
    text.slice(end, end + suf.length) === suf
  ) {
    const nextText =
      text.slice(0, start - prefix.length) +
      selected +
      text.slice(end + suf.length);
    return {
      text: nextText,
      selStart: start - prefix.length,
      selEnd: end - prefix.length,
    };
  }

  const nextText = text.slice(0, start) + prefix + selected + suf + text.slice(end);
  return {
    text: nextText,
    selStart: start + prefix.length,
    selEnd: end + prefix.length,
  };
}

/** Insert a callout block (`> [!type]\n> `) at `cursor`. */
export function insertCalloutAtCursor(
  text: string,
  cursor: number,
  type = "note",
): { text: string; cursor: number } {
  const pos = Math.max(0, Math.min(text.length, cursor));
  const cleanType = (type || "note").trim().toLowerCase() || "note";
  const needsLeadingNewline = pos > 0 && text[pos - 1] !== "\n";
  const lead = needsLeadingNewline ? "\n" : "";
  const block = `${lead}> [!${cleanType}]\n> `;
  const trail = pos < text.length && text[pos] !== "\n" ? "\n" : "";
  const nextText = text.slice(0, pos) + block + trail + text.slice(pos);
  return { text: nextText, cursor: pos + block.length };
}

/**
 * Detects an active `#tag` token right before `cursor` for autocomplete.
 * Ignores Markdown headings (`# Title`), hex colors/mid-word `#`, and spaces.
 */
export function getTagAutocompleteContext(
  text: string,
  cursor: number,
): { query: string; start: number; end: number } | null {
  const pos = Math.max(0, Math.min(text.length, cursor));
  const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
  const lineBefore = text.slice(lineStart, pos);

  const m = lineBefore.match(/(?:^|[\s(])#([a-zA-Z0-9_/-]*)$/);
  if (!m) return null;

  const query = m[1];
  const hashIdx = pos - query.length - 1;
  // Don't treat a second `#` right after another `#` (e.g. `##`) as a tag
  if (hashIdx > lineStart && text[hashIdx - 1] === "#") return null;

  // Don't pop up `#tag` autocomplete for a bare `#` at the start of a line (H1 heading)
  // unless at least 1 valid tag character follows `#` (or `#` is preceded by text + whitespace).
  const beforeHashOnLine = lineBefore.slice(0, hashIdx - lineStart);
  if (beforeHashOnLine.trim().length === 0 && !/^[a-zA-Z0-9_-]/.test(query)) {
    return null;
  }

  return {
    query,
    start: hashIdx,
    end: pos,
  };
}

/**
 * Detects an active `/command` filter token right before `cursor`
 * when `/` is at the start of a line or preceded by whitespace.
 */
export function getSlashFilterContext(
  text: string,
  cursor: number,
): { query: string; start: number; end: number } | null {
  const pos = Math.max(0, Math.min(text.length, cursor));
  const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
  const lineBefore = text.slice(lineStart, pos);

  const m = lineBefore.match(/(?:^|\s)\/([a-zA-Z0-9_-]*)$/);
  if (!m) return null;

  const query = m[1];
  const slashIdx = pos - query.length - 1;
  return {
    query,
    start: slashIdx,
    end: pos,
  };
}

/**
 * Extracts a nested `#parent/child` tag tree across `nodes` (from both Markdown bodies
 * outside code blocks and `props.tags`).
 */
export function extractNestedTagTree(
  nodes: ReadonlyArray<{ body?: string; body_md?: string; props?: Record<string, unknown> }>,
): TagTreeNode[] {
  const tagCounts = new Map<string, number>();
  const tagRe = /(?:^|[\s(])#([a-zA-Z][a-zA-Z0-9_/-]*)/g;

  for (const node of nodes) {
    const nodeTags = new Set<string>();

    // From body (ignoring code blocks and inline code)
    const body = getNodeBody(node);
    if (body && body.includes("#")) {
      const segments = splitCodeAwareSegments(body);
      for (const seg of segments) {
        if (seg.isCode || !seg.text.includes("#")) continue;
        tagRe.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = tagRe.exec(seg.text)) !== null) {
          const clean = m[1].replace(/\/+$/g, "").replace(/^\/+/g, "").toLowerCase();
          if (clean) nodeTags.add(clean);
        }
      }
    }

    // From props.tags
    const rawTags = node.props?.tags;
    for (const t of parseAliasesFromValue(rawTags)) {
      const clean = t.replace(/^#+/, "").replace(/\/+$/g, "").trim().toLowerCase();
      if (clean && /^[a-zA-Z]/.test(clean)) {
        nodeTags.add(clean);
      }
    }

    for (const tag of nodeTags) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }

  interface MutableNode {
    name: string;
    fullTag: string;
    count: number;
    children: Map<string, MutableNode>;
  }

  const roots = new Map<string, MutableNode>();

  for (const [fullTag, count] of tagCounts.entries()) {
    const parts = fullTag.split("/").filter(Boolean);
    if (parts.length === 0) continue;

    let currentMap = roots;
    let accumPath = "";
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      accumPath = accumPath ? `${accumPath}/${part}` : part;
      let existing = currentMap.get(part);
      if (!existing) {
        existing = {
          name: part,
          fullTag: accumPath,
          count: 0,
          children: new Map(),
        };
        currentMap.set(part, existing);
      }
      if (i === parts.length - 1) {
        existing.count += count;
      }
      currentMap = existing.children;
    }
  }

  const finalize = (map: Map<string, MutableNode>): TagTreeNode[] => {
    return Array.from(map.values())
      .map((m) => {
        const children = finalize(m.children);
        const childSum = children.reduce((acc, c) => acc + c.totalCount, 0);
        return {
          name: m.name,
          fullTag: m.fullTag,
          count: m.count,
          totalCount: m.count + childSum,
          children,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  };

  return finalize(roots);
}
