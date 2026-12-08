// Portable CSV & Markdown+Frontmatter import/export utilities for Trackr collections and vaults.

import type { PropValue, TrackrNode } from "./api";

export interface ParsedCsvImport {
  headers: string[];
  rows: { title: string; props: Record<string, PropValue> }[];
}

/** RFC-4180 compliant CSV parser supporting quoted fields, embedded commas, and newlines. */
export function parseCsvMatrix(text: string): string[][] {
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

function escapeCsvCell(val: string): string {
  if (/[",\r\n]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export function exportNodesToCsv(nodes: TrackrNode[], columns: string[]): string {
  const cleanCols = columns.filter((c) => c && c !== "container" && !c.startsWith("_"));
  const headerLine = ["Title", ...cleanCols].map(escapeCsvCell).join(",");
  const lines = [headerLine];
  for (const n of nodes) {
    const row = [
      n.title,
      ...cleanCols.map((col) => {
        const v = n.props[col];
        if (v === undefined || v === null) return "";
        return String(v);
      }),
    ];
    lines.push(row.map(escapeCsvCell).join(","));
  }
  return lines.join("\n");
}

export function nodeToMarkdownWithFrontmatter(node: TrackrNode): string {
  const fmLines: string[] = ["---"];
  fmLines.push(`title: ${JSON.stringify(node.title)}`);
  fmLines.push(`kind: ${node.kind}`);
  if (node.models.length > 0) {
    fmLines.push(`models: [${node.models.map((m) => JSON.stringify(m)).join(", ")}]`);
  }
  for (const [k, v] of Object.entries(node.props)) {
    if (k.startsWith("_")) continue;
    if (typeof v === "boolean" || typeof v === "number") {
      fmLines.push(`${k}: ${v}`);
    } else {
      fmLines.push(`${k}: ${JSON.stringify(String(v))}`);
    }
  }
  fmLines.push("---");
  const body = (node.body_md || "").trim();
  return body ? `${fmLines.join("\n")}\n\n${body}\n` : `${fmLines.join("\n")}\n`;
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

export function triggerTextDownload(filename: string, content: string, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- Zero-dependency PKZIP (Store) Full Markdown Vault Export ---

let crcTable: Uint32Array | null = null;
function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable;
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  crcTable = tbl;
  return tbl;
}

function crc32(bytes: Uint8Array): number {
  const tbl = getCrcTable();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = tbl[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntryInput {
  path: string;
  content: string | Uint8Array;
}

export function buildZipArchive(entries: ZipEntryInput[]): Uint8Array {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.path.replace(/^\/+/, ""));
    const dataBytes =
      typeof entry.content === "string" ? enc.encode(entry.content) : entry.content;
    const sum = crc32(dataBytes);

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Store (no compression)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, sum, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory header signature
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, sum, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);

    localParts.push(lh, dataBytes);
    centralParts.push(ch);
    offset += lh.length + dataBytes.length;
  }

  let centralSize = 0;
  for (const cp of centralParts) centralSize += cp.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

function sanitizeZipSegment(raw: string): string {
  const clean = raw
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .slice(0, 80);
  return clean || "Untitled";
}

export function buildMarkdownVaultZip(
  nodes: TrackrNode[],
  workspaceName = "Trackr Vault",
): { filename: string; bytes: Uint8Array; fileCount: number } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const rootSlug = sanitizeZipSegment(workspaceName);
  const usedPaths = new Set<string>();
  const entries: ZipEntryInput[] = [];

  const folderTrailFor = (node: TrackrNode): string[] => {
    const parts: string[] = [];
    const visited = new Set<number>([node.id]);
    let pid = node.parent_id;
    let guard = 0;
    while (pid !== null && guard < 12) {
      if (visited.has(pid)) break;
      visited.add(pid);
      const parent = byId.get(pid);
      if (!parent) break;
      parts.unshift(sanitizeZipSegment(parent.title));
      pid = parent.parent_id;
      guard++;
    }
    return parts;
  };

  for (const n of nodes) {
    if (n.props?._trashed || n.props?._page_template || n.props?._collection_template) continue;
    const trail = folderTrailFor(n);
    const baseName = sanitizeZipSegment(n.title);
    const dir = trail.length > 0 ? `${rootSlug}/${trail.join("/")}` : rootSlug;
    let candidate =
      n.kind === "container" ? `${dir}/${baseName}/${baseName}.md` : `${dir}/${baseName}.md`;
    let suffix = 2;
    while (usedPaths.has(candidate.toLowerCase())) {
      candidate =
        n.kind === "container"
          ? `${dir}/${baseName}/${baseName}-${suffix}.md`
          : `${dir}/${baseName}-${suffix}.md`;
      suffix++;
    }
    usedPaths.add(candidate.toLowerCase());
    // Strip internal :::trackr-embed N::: markers for clean portable Obsidian/Markdown output
    const cleanNode: TrackrNode = {
      ...n,
      body_md: (n.body_md || "").replace(/^\s*:::trackr-embed\s+\d+:::\s*$/gm, "").trim(),
    };
    entries.push({
      path: candidate,
      content: nodeToMarkdownWithFrontmatter(cleanNode),
    });
  }

  const today = new Date().toISOString().slice(0, 10);
  return {
    filename: `${rootSlug.toLowerCase().replace(/\s+/g, "-")}-${today}.zip`,
    bytes: buildZipArchive(entries),
    fileCount: entries.length,
  };
}

export function downloadMarkdownVaultZip(nodes: TrackrNode[], workspaceName = "Trackr Vault"): number {
  const { filename, bytes, fileCount } = buildMarkdownVaultZip(nodes, workspaceName);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return fileCount;
}
