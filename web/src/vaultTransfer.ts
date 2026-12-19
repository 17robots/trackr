// Import parsers: CSV rows and Markdown notes with YAML frontmatter. Writers live in exporting.ts.

import type { PropValue } from "./api";

interface ParsedCsvImport {
  headers: string[];
  rows: { title: string; props: Record<string, PropValue> }[];
}

/** RFC-4180 CSV parser: quoted fields with embedded commas, quotes and newlines. */
export function parseCsvMatrix(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  // A quote opens a quoted field only as the first character of a cell; elsewhere it is text.
  let atCellStart = true;

  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && atCellStart) {
      inQuotes = true;
      atCellStart = false;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
      atCellStart = true;
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
      row.push(cell);
      cell = "";
      atCellStart = true;
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
    } else {
      cell += ch;
      atCellStart = false;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim().length > 0)) rows.push(row);
  return rows;
}

/**
 * Reads an imported text value: only true/false become booleans and only plain
 * decimals become numbers, so "No", "02134" (a zip code) or "1e3" stay text.
 */
export function inferCsvPropValue(raw: string): PropValue {
  const trimmed = raw.trim();
  const low = trimmed.toLowerCase();
  if (low === "true") return true;
  if (low === "false") return false;
  const m = trimmed.match(/^-?(0|[1-9]\d*)(\.\d+)?$/);
  if (m) {
    const n = Number(trimmed);
    if (m[2] !== undefined ? Number.isFinite(n) : Number.isSafeInteger(n)) return n;
  }
  return trimmed;
}

const FORBIDDEN_IMPORT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function parseCsvForCollection(text: string): ParsedCsvImport {
  const matrix = parseCsvMatrix(text);
  if (matrix.length === 0) return { headers: [], rows: [] };
  // Columns keep their positions; a blank header just means that column is skipped.
  const columns = matrix[0].map((h) => h.trim());
  const headers = columns.filter(Boolean);
  if (headers.length === 0) return { headers: [], rows: [] };

  let titleIdx = columns.findIndex((h) => {
    const low = h.toLowerCase();
    return low === "title" || low === "name" || low === "item" || low === "task";
  });
  if (titleIdx < 0) titleIdx = columns.findIndex(Boolean);

  const rows: { title: string; props: Record<string, PropValue> }[] = [];
  for (let r = 1; r < matrix.length; r += 1) {
    const line = matrix[r];
    const title = (line[titleIdx] ?? "").trim();
    if (!title) continue;
    const props: Record<string, PropValue> = {};
    for (let c = 0; c < columns.length; c += 1) {
      if (c === titleIdx || !columns[c] || FORBIDDEN_IMPORT_KEYS.has(columns[c])) continue;
      const val = (line[c] ?? "").trim();
      if (!val) continue;
      props[columns[c]] = inferCsvPropValue(val);
    }
    rows.push({ title, props });
  }
  return { headers, rows };
}

export interface ParsedMarkdownNote {
  title: string;
  models: string[];
  props: Record<string, PropValue>;
  body_md: string;
}

function unquoteYamlScalar(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    if (s.startsWith('"')) {
      try {
        return JSON.parse(s) as string;
      } catch {
        return s.slice(1, -1);
      }
    }
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

/** Splits `key: value`, where the key may be bare or "double"/'single' quoted. */
function splitYamlKeyValue(line: string): { key: string; value: string } | null {
  const s = line.trim();
  let key: string;
  let rest: string;
  if (s.startsWith('"') || s.startsWith("'")) {
    const q = s[0];
    let i = 1;
    while (i < s.length) {
      if (q === '"' && s[i] === "\\") i += 2;
      else if (q === "'" && s[i] === "'" && s[i + 1] === "'") i += 2;
      else if (s[i] === q) break;
      else i += 1;
    }
    key = unquoteYamlScalar(s.slice(0, i + 1));
    rest = s.slice(i + 1).trimStart();
    if (!rest.startsWith(":")) return null;
    rest = rest.slice(1);
  } else {
    const idx = s.search(/:(\s|$)/);
    if (idx <= 0) return null;
    key = s.slice(0, idx).trim();
    rest = s.slice(idx + 1);
  }
  return key ? { key, value: rest.trim() } : null;
}

/** `[a, "b, c"]` → ["a", "b, c"] */
function parseInlineYamlList(raw: string): string[] {
  const inner = raw.trim().replace(/^\[/, "").replace(/\]$/, "");
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      cur += ch;
      if (ch === "\\" && quote === '"' && i + 1 < inner.length) cur += inner[++i];
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map((x) => unquoteYamlScalar(x)).filter(Boolean);
}

interface FrontmatterEntry {
  key: string;
  value: string;
  list?: string[];
  map?: { key: string; value: string }[];
}

/** The subset of YAML frontmatter Trackr and Obsidian write: scalars, inline and block lists, one nested map. */
export function parseFrontmatterEntries(block: string): FrontmatterEntry[] {
  const entries: FrontmatterEntry[] = [];
  let cur: FrontmatterEntry | null = null;
  for (const line of block.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const indented = /^\s/.test(line);
    if (cur && cur.value === "" && (t === "-" || t.startsWith("- "))) {
      (cur.list ??= []).push(unquoteYamlScalar(t.slice(1)));
      continue;
    }
    if (indented) {
      const kv = cur && cur.value === "" ? splitYamlKeyValue(t) : null;
      if (cur && kv) (cur.map ??= []).push(kv);
      continue;
    }
    const kv = splitYamlKeyValue(t);
    cur = kv ? { key: kv.key, value: kv.value } : null;
    if (cur) entries.push(cur);
  }
  return entries;
}

export function yamlPropValue(entry: { value: string; list?: string[] }): PropValue | null {
  if (entry.list) return entry.list.filter(Boolean).join(", ");
  const raw = entry.value;
  if (!raw) return null;
  if (raw.startsWith("[") && raw.endsWith("]")) return parseInlineYamlList(raw).join(", ");
  if (raw.startsWith('"') || raw.startsWith("'")) return unquoteYamlScalar(raw);
  return inferCsvPropValue(raw.replace(/\s+#.*$/, ""));
}

/**
 * Parses a Markdown document (or multi-note Trackr export bundle) with optional YAML frontmatter.
 * Trackr's own fields are `title`, `kind` and `models`; props are the other top-level keys,
 * plus any under `props:` (where exports put props whose names clash with Trackr's fields).
 */
export function parseMarkdownWithFrontmatter(
  raw: string,
  fallbackFilename?: string,
): ParsedMarkdownNote[] {
  const clean = raw.replace(/^\uFEFF/, "");
  const parts = clean
    .split(/(?=<!--\s*trackr-node-id:\s*\d+\s*-->)/g)
    .map((p) => p.replace(/^<!--\s*trackr-node-id:\s*\d+\s*-->\s*/, ""))
    .filter((p) => p.trim().length > 0);

  const chunks = parts.length > 0 ? parts : [clean];
  const fallbackTitle = (fallbackFilename || "Imported Note")
    .replace(/\.(md|markdown|txt)$/i, "")
    .trim();

  const out: ParsedMarkdownNote[] = [];
  for (const chunk of chunks) {
    let title = "";
    let looseTitle = "";
    let models: string[] = [];
    const props: Record<string, PropValue> = {};
    let body = chunk;

    const fmMatch = chunk.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    if (fmMatch) {
      body = chunk.slice(fmMatch[0].length).replace(/^\r?\n/, "");
      for (const entry of parseFrontmatterEntries(fmMatch[1])) {
        const { key } = entry;
        if (key === "title") {
          title = String(yamlPropValue(entry) ?? "");
        } else if (key === "kind") {
          // Trackr's exports name every page's kind ("page"); it chooses nothing.
        } else if (key === "models") {
          models = entry.list ?? parseInlineYamlList(entry.value);
        } else if (key === "props" && entry.map) {
          for (const sub of entry.map) {
            const v = yamlPropValue(sub);
            if (v !== null && !sub.key.startsWith("_") && !FORBIDDEN_IMPORT_KEYS.has(sub.key)) props[sub.key] = v;
          }
        } else if (!key.startsWith("_") && !FORBIDDEN_IMPORT_KEYS.has(key)) {
          const v = yamlPropValue(entry);
          if (v === null) continue;
          // Notes from elsewhere may spell it "Title"; Trackr's lowercase key wins.
          if (key.toLowerCase() === "title" && !looseTitle) looseTitle = String(v);
          props[key] = v;
        }
      }
      if (!title && looseTitle) {
        title = looseTitle;
        for (const k of Object.keys(props)) if (k.toLowerCase() === "title") delete props[k];
      }
    }

    if (!title) {
      const h1 = body.match(/^\s*#\s+(.+)$/m);
      title = h1 ? h1[1].trim() : fallbackTitle || "Imported Note";
    }
    out.push({ title, models, props, body_md: body.trim() });
  }
  return out;
}
