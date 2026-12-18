// Exact body_md row and embed parser for Trackr Mobile.
// Ported directly from web/src/docEmbeds.ts.

import { isVisiblePageBlock, parseFlatDcf, type PageBlock } from "./types";

const EMBED_RE = /^:::trackr-embed\s+(\d+):::$/;
const ROW_OPEN = ":::trackr-row";
const TEXT_TOKEN = "text";
const TEXT_SEPARATOR = ":::trackr-text:::";
const ROW_CLOSE = ":::";
const MAX_COLUMNS = 4;

export interface RowText {
  text: string;
}

export type RowItem = number | RowText;

export interface RowColumn {
  w: number;
  items: RowItem[];
}

export type BlockRow = RowColumn[];

export function isTextItem(item: RowItem): item is RowText {
  return typeof item !== "number";
}

export function rowBlockIds(row: BlockRow): number[] {
  return row.flatMap((c) => c.items.filter((x): x is number => typeof x === "number"));
}

function rowHasBlock(row: BlockRow): boolean {
  return row.some((c) => c.items.some((x) => typeof x === "number"));
}

function rowTexts(row: BlockRow): RowText[] {
  return row.flatMap((c) => c.items.filter(isTextItem));
}

export function evenWidths(count: number): number[] {
  if (count <= 1) return [12];
  if (count === 2) return [6, 6];
  if (count === 3) return [4, 4, 4];
  return [3, 3, 3, 3];
}

interface RowHeader {
  row: BlockRow;
  open: boolean;
}

function parseHeader(text: string): RowHeader | null {
  const t = text.trim();
  const em = t.match(EMBED_RE);
  if (em) return { row: [{ w: 12, items: [Number(em[1])] }], open: false };
  if (!t.startsWith(ROW_OPEN)) return null;
  let rest = t.slice(ROW_OPEN.length);
  if (/^\w/.test(rest)) return null;
  const closed = rest.endsWith(":::");
  if (closed) rest = rest.slice(0, -3);
  const row: BlockRow = [];
  for (const tok of rest.trim().split(/\s+/).filter(Boolean)) {
    const colon = tok.indexOf(":");
    const wRaw = colon >= 0 ? tok.slice(0, colon) : "";
    const items: RowItem[] = [];
    for (const part of (colon >= 0 ? tok.slice(colon + 1) : tok).split(",")) {
      const x = part.trim();
      if (x === TEXT_TOKEN) items.push({ text: "" });
      else if (/^\d+$/.test(x) && Number(x) > 0) items.push(Number(x));
    }
    row.push({ w: /^\d+$/.test(wRaw) ? Number(wRaw) : 0, items });
  }
  const hasText = row.some((c) => c.items.some(isTextItem));
  if (!closed && !hasText) return null;
  return { row, open: !closed && hasText };
}

function isRowLine(text: string): boolean {
  const t = text.trim();
  return t === ROW_CLOSE || t === TEXT_SEPARATOR || parseHeader(text) !== null;
}

const ESCAPABLE_RE = /^(\s*)(\\*)(:::[\s\S]*)$/;

function escapable(text: string): { lead: string; slashes: number } | null {
  const m = text.match(ESCAPABLE_RE);
  if (!m || !isRowLine(m[3])) return null;
  return { lead: m[1], slashes: m[2].length };
}

function unescapeCellLine(text: string): string {
  const e = escapable(text);
  if (!e || e.slashes === 0) return text;
  return e.lead + text.slice(e.lead.length + 1);
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

interface Fence {
  ch: string;
  len: number;
}

function fenceOpens(text: string): Fence | null {
  const m = text.match(FENCE_RE);
  if (!m || (m[1][0] === "`" && m[2].includes("`"))) return null;
  return { ch: m[1][0], len: m[1].length };
}

function fenceCloses(open: Fence, text: string): boolean {
  const m = text.match(FENCE_RE);
  return Boolean(m && m[1][0] === open.ch && m[1].length >= open.len && m[2].trim() === "");
}

function trimBlankLines(lines: readonly string[]): string {
  let s = 0;
  let e = lines.length;
  while (s < e && lines[s].trim() === "") s += 1;
  while (e > s && lines[e - 1].trim() === "") e -= 1;
  return lines.slice(s, e).join("\n");
}

function readCells(lines: readonly string[], from: number, count: number): { texts: string[]; end: number } {
  const scan = (fences: boolean) => {
    const cells: string[][] = [[]];
    let fence: Fence | null = null;
    let crossed = false;
    for (let k = from; k < lines.length; k += 1) {
      const text = lines[k];
      if (fence) {
        cells[cells.length - 1].push(text);
        if (fenceCloses(fence, text)) fence = null;
        else if (isRowLine(text)) crossed = true;
        continue;
      }
      const t = text.trim();
      if (t === ROW_CLOSE) return { cells, end: k, sound: !crossed || cells.length >= count };
      if (t === TEXT_SEPARATOR) {
        cells.push([]);
        continue;
      }
      if (parseHeader(text)) return { cells, end: k - 1, sound: !crossed };
      if (fences) fence = fenceOpens(text);
      cells[cells.length - 1].push(text);
    }
    return { cells, end: lines.length - 1, sound: fence === null && !crossed };
  };
  let r = scan(true);
  if (!r.sound) r = scan(false);
  return { texts: r.cells.map((c) => trimBlankLines(c.map(unescapeCellLine))), end: r.end };
}

function fillTexts(row: BlockRow, texts: readonly string[]): void {
  let k = 0;
  for (const c of row) {
    for (let s = 0; s < c.items.length; s += 1) {
      if (!isTextItem(c.items[s])) continue;
      c.items[s] = { text: texts[k] ?? "" };
      k += 1;
    }
  }
  for (; k < texts.length; k += 1) {
    if (texts[k] === "") continue;
    if (row.length === 0) row.push({ w: 0, items: [] });
    row[row.length - 1].items.push({ text: texts[k] });
  }
}

export type BodyPart =
  | { kind: "line"; text: string; line: number }
  | { kind: "row"; row: BlockRow; start: number; end: number };

export function parseBody(bodyMd: string): BodyPart[] {
  const normalized = (bodyMd || "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const out: BodyPart[] = [];
  let fence: Fence | null = null;
  let i = 0;
  while (i < lines.length) {
    const text = lines[i];
    if (fence) {
      out.push({ kind: "line", text, line: i });
      if (fenceCloses(fence, text)) fence = null;
      i += 1;
      continue;
    }
    fence = fenceOpens(text);
    const head = fence ? null : parseHeader(text);
    if (!head) {
      out.push({ kind: "line", text, line: i });
      i += 1;
      continue;
    }
    if (!head.open) {
      out.push({ kind: "row", row: head.row, start: i, end: i });
      i += 1;
      continue;
    }
    const cells = readCells(lines, i + 1, rowTexts(head.row).length);
    fillTexts(head.row, cells.texts);
    out.push({ kind: "row", row: head.row, start: i, end: cells.end });
    i = cells.end + 1;
  }
  return out;
}

function settleWidths(row: BlockRow): BlockRow {
  const ok =
    row.length > 1 &&
    row.every((c) => Number.isInteger(c.w) && c.w >= 1 && c.w <= 12) &&
    row.reduce((acc, c) => acc + c.w, 0) === 12;
  if (ok) return row;
  const ws = evenWidths(row.length);
  return row.map((c, i) => ({ ...c, w: ws[i] }));
}

export function sanitizeRow(raw: BlockRow, valid: (id: number) => boolean, seen: Set<number>): BlockRow | null {
  const cols: BlockRow = [];
  for (const c of raw) {
    const items: RowItem[] = [];
    for (const x of c.items) {
      if (isTextItem(x)) {
        items.push({ text: x.text });
        continue;
      }
      if (!valid(x) || seen.has(x)) continue;
      seen.add(x);
      items.push(x);
    }
    if (items.length > 0) cols.push({ w: c.w, items });
  }
  if (!rowHasBlock(cols)) return null;
  if (cols.length > MAX_COLUMNS) {
    const extra = cols.splice(MAX_COLUMNS);
    cols[MAX_COLUMNS - 1] = {
      ...cols[MAX_COLUMNS - 1],
      items: [...cols[MAX_COLUMNS - 1].items, ...extra.flatMap((c) => c.items)],
    };
    return settleWidths(cols.map((c) => ({ ...c, w: 0 })));
  }
  return settleWidths(cols);
}

function dissolvedText(row: BlockRow): string {
  return rowTexts(row)
    .map((t) => t.text)
    .filter((t) => t.trim() !== "")
    .join("\n\n");
}

export function readBody(bodyMd: string, valid?: (id: number) => boolean): BodyPart[] {
  const ok = valid ?? (() => true);
  const seen = new Set<number>();
  const out: BodyPart[] = [];
  let apart = false;
  const blankLast = () => {
    const last = out[out.length - 1];
    return last?.kind === "line" && last.text.trim() === "";
  };
  for (const p of parseBody(bodyMd)) {
    if (apart && !(p.kind === "line" && p.text.trim() === "")) {
      out.push({ kind: "line", text: "", line: p.kind === "line" ? p.line : p.start });
    }
    apart = false;
    if (p.kind === "line") {
      out.push(p);
      continue;
    }
    const row = sanitizeRow(p.row, ok, seen);
    if (row) {
      out.push({ ...p, row });
      continue;
    }
    const text = dissolvedText(p.row);
    if (text === "") continue;
    if (out.length > 0 && !blankLast()) out.push({ kind: "line", text: "", line: p.start });
    for (const line of text.split("\n")) out.push({ kind: "line", text: line, line: p.start });
    apart = true;
  }
  return out;
}

export function stripAllEmbedMarkers(bodyMd: string): string {
  const out: string[] = [];
  for (const p of parseBody(bodyMd)) {
    if (p.kind === "line") {
      out.push(p.text);
      continue;
    }
    const text = dissolvedText(p.row);
    if (text !== "") out.push("", text, "");
  }
  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type PageFlowSegment =
  | { kind: "prose"; text: string; startLine: number }
  | { kind: "row"; row: BlockRow; start: number; end: number };

function gridSortBlocks(blocks: PageBlock[]): PageBlock[] {
  return [...blocks].sort((a, b) => {
    const ca = parseFlatDcf(a.config_dcf);
    const cb = parseFlatDcf(b.config_dcf);
    const ya = Number.isFinite(Number(ca.y)) && ca.y !== undefined ? Number(ca.y) : 1_000_000;
    const yb = Number.isFinite(Number(cb.y)) && cb.y !== undefined ? Number(cb.y) : 1_000_000;
    if (ya !== yb) return ya - yb;
    const xa = Number.isFinite(Number(ca.x)) && ca.x !== undefined ? Number(ca.x) : 0;
    const xb = Number.isFinite(Number(cb.x)) && cb.x !== undefined ? Number(cb.x) : 0;
    if (xa !== xb) return xa - xb;
    return a.id - b.id;
  });
}

/**
 * Builds the exact reading-order flow of prose paragraphs and block rows for a page,
 * preserving multi-column rows and text cells, then appending any unembedded
 * page-owned visible blocks in desktop grid (y, x, id) order.
 */
export function buildPageRenderFlow(
  bodyMd: string,
  allBlocks: readonly PageBlock[],
  pageId: number,
): {
  segments: PageFlowSegment[];
  ownedBlocks: PageBlock[];
  blocksById: Map<number, PageBlock>;
} {
  const ownedBlocks = allBlocks.filter(
    (b) => b.container_id === pageId && isVisiblePageBlock(b),
  );
  const blocksById = new Map<number, PageBlock>();
  for (const b of ownedBlocks) blocksById.set(b.id, b);

  const parts = readBody(bodyMd || "", (id) => blocksById.has(id));
  const segments: PageFlowSegment[] = [];
  const referencedIds = new Set<number>();

  let proseLines: string[] = [];
  let proseStart = 0;

  const flushProse = () => {
    const joined = proseLines.join("\n");
    if (joined.trim().length > 0) {
      segments.push({ kind: "prose", text: joined, startLine: proseStart });
    }
    proseLines = [];
  };

  for (const p of parts) {
    if (p.kind === "line") {
      if (proseLines.length === 0) proseStart = p.line;
      proseLines.push(p.text);
      continue;
    }
    flushProse();
    for (const id of rowBlockIds(p.row)) referencedIds.add(id);
    segments.push({ kind: "row", row: p.row, start: p.start, end: p.end });
  }
  flushProse();

  const unembedded = gridSortBlocks(ownedBlocks.filter((b) => !referencedIds.has(b.id)));
  for (const b of unembedded) {
    segments.push({
      kind: "row",
      row: [{ w: 12, items: [b.id] }],
      start: -1,
      end: -1,
    });
  }

  return { segments, ownedBlocks, blocksById };
}

/**
 * Whether a block is compact enough to sit side-by-side in a 2-column flex row on mobile.
 */
export function isCompactMobileBlock(b: PageBlock | undefined): boolean {
  if (!b) return false;
  const k = (b.kind || "").toLowerCase();
  return k === "button" || k === "metric";
}

/**
 * Whether every column in a multi-column row holds only compact mobile blocks
 * (buttons or metric KPI cards), allowing a clean 2-column flex layout.
 */
export function isCompactMultiColRow(row: BlockRow, blocksById: Map<number, PageBlock>): boolean {
  if (row.length < 2) return false;
  for (const col of row) {
    if (col.items.length === 0) return false;
    for (const item of col.items) {
      if (isTextItem(item)) return false;
      if (!isCompactMobileBlock(blocksById.get(item))) return false;
    }
  }
  return true;
}
