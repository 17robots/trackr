// Import parsers: CSV rows and Markdown notes with YAML frontmatter. Writers live in exporting.ts.

import type { PropValue } from "./api";

interface ParsedCsvImport {
  headers: string[];
  rows: { title: string; props: Record<string, PropValue> }[];
}

/** RFC-4180 compliant CSV parser supporting quoted fields, embedded commas, and newlines. */
function parseCsvMatrix(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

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
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
      row.push(cell);
      cell = "";
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim().length > 0)) rows.push(row);
  return rows;
}

export function inferCsvPropValue(raw: string): PropValue {
  const trimmed = raw.trim();
  const low = trimmed.toLowerCase();
  if (low === "true" || low === "yes") return true;
  if (low === "false" || low === "no") return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  return trimmed;
}

export function parseCsvForCollection(text: string): ParsedCsvImport {
  const matrix = parseCsvMatrix(text);
  if (matrix.length === 0) return { headers: [], rows: [] };
  const headers = matrix[0].map((h) => h.trim()).filter(Boolean);
  if (headers.length === 0) return { headers: [], rows: [] };

  let titleIdx = headers.findIndex((h) => {
    const low = h.toLowerCase();
    return low === "title" || low === "name" || low === "item" || low === "task";
  });
  if (titleIdx < 0) titleIdx = 0;

  const rows: { title: string; props: Record<string, PropValue> }[] = [];
  for (let r = 1; r < matrix.length; r += 1) {
    const line = matrix[r];
    const title = (line[titleIdx] ?? "").trim();
    if (!title) continue;
    const props: Record<string, PropValue> = {};
    for (let c = 0; c < headers.length; c += 1) {
      if (c === titleIdx) continue;
      const val = (line[c] ?? "").trim();
      if (!val) continue;
      props[headers[c]] = inferCsvPropValue(val);
    }
    rows.push({ title, props });
  }
  return { headers, rows };
}

export interface ParsedMarkdownNote {
  title: string;
  kind: "doc" | "item";
  models: string[];
  props: Record<string, PropValue>;
  body_md: string;
}

function unquoteYamlScalar(raw: string): string {
  const s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    try {
      if (s.startsWith('"')) return JSON.parse(s);
    } catch {
      // fall through
    }
    return s.slice(1, -1);
  }
  return s;
}

/**
 * Parses a Markdown document (or multi-note Trackr export bundle) with optional YAML frontmatter.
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
    let kind: "doc" | "item" = "item";
    let models: string[] = [];
    const props: Record<string, PropValue> = {};
    let body = chunk;

    const fmMatch = chunk.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    if (fmMatch) {
      const fmBlock = fmMatch[1];
      body = chunk.slice(fmMatch[0].length).replace(/^\r?\n/, "");
      for (const line of fmBlock.split(/\r?\n/)) {
        const kv = line.match(/^\s*([A-Za-z0-9_\- ]+)\s*:\s*(.*)\s*$/);
        if (!kv) continue;
        const key = kv[1].trim();
        const valRaw = kv[2].trim();
        if (!key || !valRaw) continue;
        const lowKey = key.toLowerCase();
        if (lowKey === "title") {
          title = unquoteYamlScalar(valRaw);
        } else if (lowKey === "kind") {
          const k = unquoteYamlScalar(valRaw).toLowerCase();
          kind = k === "doc" ? "doc" : "item";
        } else if (lowKey === "models") {
          const inner = valRaw.replace(/^\[/, "").replace(/\]$/, "");
          models = inner
            .split(",")
            .map((s) => unquoteYamlScalar(s))
            .filter(Boolean);
        } else if (!key.startsWith("_")) {
          const unq = unquoteYamlScalar(valRaw);
          props[key] = valRaw.startsWith('"') || valRaw.startsWith("'") ? unq : inferCsvPropValue(unq);
        }
      }
    }

    if (!title) {
      const h1 = body.match(/^\s*#\s+(.+)$/m);
      title = h1 ? h1[1].trim() : fallbackTitle || "Imported Note";
    }
    out.push({ title, kind, models, props, body_md: body.trim() });
  }
  return out;
}
