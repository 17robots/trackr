// Exact body_md row and embed parser & editor for Trackr Mobile.
// Ported directly from web/src/docEmbeds.ts (v0.21.1–v0.21.5 pure-text multi-column/multi-row parity).

import {
  isBackingList,
  isCollectionBlock,
  isCollectionPage,
  isPageTile,
  isTemplateDescendantId,
  isTemplateNode,
  isTemplatesFolderNode,
  isTrashedNode,
  isVisiblePageBlock,
  pageTileDisplay,
  pageTileTargetId,
  parseCheckboxValue,
  parseCsvIds,
  parseCsvStrings,
  parseFlatDcf,
  type PageBlock,
  type PropValue,
  type TrackrNode,
} from "./types";

const EMBED_RE = /^:::trackr-embed\s+(\d+):::$/;
const ROW_OPEN = ":::trackr-row";
const TEXT_TOKEN = "text";
const TEXT_SEPARATOR = ":::trackr-text:::";
const ROW_CLOSE = ":::";
const MAX_COLUMNS = 4;

export interface RowText {
  text: string;
  /** Optional 0-based line indices in the original bodyMd for each line of `text`. */
  sourceLines?: number[];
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

/**
 * A row stays a row when it holds at least one block, or when it is a
 * multi-column or stacked pure-text layout (v0.21.1–v0.21.4).
 * A single column holding a single text cell (12:text) dissolves back into plain Markdown text.
 */
export function isLiveRow(row: BlockRow): boolean {
  if (rowHasBlock(row)) return true;
  return row.length > 1 || (row.length === 1 && row[0].items.length > 1);
}

export function isPureTextRow(row: BlockRow): boolean {
  return !rowHasBlock(row) && isLiveRow(row);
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

export function formatEmbedMarker(blockId: number): string {
  return `:::trackr-embed ${blockId}:::`;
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

function escapeCell(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const e = escapable(line);
      if (!e) return line;
      return `${e.lead}\\${line.slice(e.lead.length)}`;
    })
    .join("\n");
}

export function formatBlockRow(row: BlockRow): string {
  const only = row.length === 1 && row[0].items.length === 1 ? row[0].items[0] : null;
  if (typeof only === "number" && row[0].w === 12) return formatEmbedMarker(only);
  const head = `${ROW_OPEN} ${row
    .map((c) => `${c.w}:${c.items.map((x) => (typeof x === "number" ? String(x) : TEXT_TOKEN)).join(",")}`)
    .join(" ")}`;
  const texts = rowTexts(row);
  if (texts.every((t) => t.text.trim() === "")) return `${head}:::`;
  const out = [head];
  texts.forEach((t, i) => {
    if (i > 0) out.push(TEXT_SEPARATOR);
    out.push("");
    if (t.text.trim() !== "") out.push(escapeCell(t.text), "");
  });
  out.push(ROW_CLOSE);
  return out.join("\n");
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

function trimBlankCellLines(
  entries: readonly { text: string; line: number }[],
): { text: string; sourceLines: number[] } {
  let s = 0;
  let e = entries.length;
  while (s < e && entries[s].text.trim() === "") s += 1;
  while (e > s && entries[e - 1].text.trim() === "") e -= 1;
  const sliced = entries.slice(s, e);
  return {
    text: sliced.map((x) => unescapeCellLine(x.text)).join("\n"),
    sourceLines: sliced.map((x) => x.line),
  };
}

function readCells(
  lines: readonly string[],
  from: number,
  count: number,
): { cells: { text: string; sourceLines: number[] }[]; end: number } {
  const scan = (fences: boolean) => {
    const cells: { text: string; line: number }[][] = [[]];
    let fence: Fence | null = null;
    let crossed = false;
    for (let k = from; k < lines.length; k += 1) {
      const text = lines[k];
      if (fence) {
        cells[cells.length - 1].push({ text, line: k });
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
      cells[cells.length - 1].push({ text, line: k });
    }
    return { cells, end: lines.length - 1, sound: fence === null && !crossed };
  };
  let r = scan(true);
  if (!r.sound) r = scan(false);
  return { cells: r.cells.map(trimBlankCellLines), end: r.end };
}

function fillTexts(row: BlockRow, cells: readonly { text: string; sourceLines: number[] }[]): void {
  let k = 0;
  for (const c of row) {
    for (let s = 0; s < c.items.length; s += 1) {
      if (!isTextItem(c.items[s])) continue;
      const cell = cells[k];
      c.items[s] = cell ? { text: cell.text, sourceLines: cell.sourceLines } : { text: "" };
      k += 1;
    }
  }
  for (; k < cells.length; k += 1) {
    if (cells[k].text === "") continue;
    if (row.length === 0) row.push({ w: 0, items: [] });
    row[row.length - 1].items.push({ text: cells[k].text, sourceLines: cells[k].sourceLines });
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
    const read = readCells(lines, i + 1, rowTexts(head.row).length);
    fillTexts(head.row, read.cells);
    out.push({ kind: "row", row: head.row, start: i, end: read.end });
    i = read.end + 1;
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
        items.push(x.sourceLines ? { text: x.text, sourceLines: x.sourceLines } : { text: x.text });
        continue;
      }
      if (!valid(x) || seen.has(x)) continue;
      seen.add(x);
      items.push(x);
    }
    if (items.length > 0) cols.push({ w: c.w, items });
  }
  if (!isLiveRow(cols)) return null;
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

function dissolvedLines(row: BlockRow, fallbackLine: number): { text: string; line: number }[] {
  const nonEmpty = rowTexts(row).filter((t) => t.text.trim() !== "");
  const out: { text: string; line: number }[] = [];
  nonEmpty.forEach((cell, idx) => {
    if (idx > 0) out.push({ text: "", line: -1 });
    const split = cell.text.split("\n");
    for (let i = 0; i < split.length; i += 1) {
      const srcLine =
        cell.sourceLines && i < cell.sourceLines.length ? cell.sourceLines[i] : fallbackLine;
      out.push({ text: split[i], line: srcLine });
    }
  });
  return out;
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
      out.push({ kind: "line", text: "", line: -1 });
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
    const dLines = dissolvedLines(p.row, p.start);
    if (dLines.length === 0) continue;
    if (out.length > 0 && !blankLast()) out.push({ kind: "line", text: "", line: -1 });
    for (const dl of dLines) out.push({ kind: "line", text: dl.text, line: dl.line });
    apart = true;
  }
  return out;
}

export function writeBody(parts: readonly BodyPart[]): string {
  return parts.map((p) => (p.kind === "line" ? p.text : formatBlockRow(p.row))).join("\n");
}

/**
 * Normalizes a page body against valid block IDs (matching web/src/docEmbeds.ts):
 * drops unknown/duplicate block IDs, dissolves dead rows back to plain Markdown,
 * and ensures a trailing newline after a trailing row.
 */
export function normalizeBlockMarkers(
  bodyMd: string,
  valid: readonly PageBlock[] | ((id: number) => boolean),
): string {
  const ok =
    typeof valid === "function"
      ? valid
      : (() => {
          const validIds = new Set(valid.map((b) => b.id));
          return (id: number) => validIds.has(id);
        })();
  const parts = readBody(bodyMd, ok);
  const written = writeBody(parts);
  if (parts.length > 0 && parts[parts.length - 1].kind === "row") return `${written}\n`;
  return written;
}

export interface BodyRow {
  line: number;
  end: number;
  lead: number;
  row: { w: number; ids: number[] }[];
  texts: Map<number, string>;
}

export function bodyRows(bodyMd: string, valid?: (id: number) => boolean): BodyRow[] {
  const out: BodyRow[] = [];
  let k = 0;
  for (const p of readBody(bodyMd, valid)) {
    if (p.kind !== "row") continue;
    const texts = new Map<number, string>();
    const row = p.row.map((c) => ({
      w: c.w,
      ids: c.items.map((x) => {
        if (typeof x === "number") return x;
        k += 1;
        texts.set(-k, x.text);
        return -k;
      }),
    }));
    const lead = rowBlockIds(p.row)[0] ?? row[0].ids[0];
    out.push({ line: p.start, end: p.end, lead, row, texts });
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

// ---- Multi-column / multi-row pure-text & block editing helpers (v0.21.1–v0.21.4) ----

type BodyEntry = string | BlockRow | RowText | null;

interface Loaded {
  entries: BodyEntry[];
  starts: number[];
}

interface BlockSpot {
  entry: number;
  col: number;
  stack: number;
}

const isRowEntry = (x: BodyEntry): x is BlockRow => Array.isArray(x);

function loadEntries(bodyMd: string, valid?: (id: number) => boolean): Loaded {
  const ok = valid ?? (() => true);
  const seen = new Set<number>();
  const entries: BodyEntry[] = [];
  const starts: number[] = [];
  for (const p of parseBody(bodyMd)) {
    if (p.kind === "line") {
      entries.push(p.text);
      starts.push(p.line);
      continue;
    }
    const cols = sanitizeRow(p.row, ok, seen);
    if (cols) {
      entries.push(cols);
      starts.push(p.start);
      continue;
    }
    const text = dissolvedText(p.row);
    if (text !== "") {
      entries.push({ text });
      starts.push(p.start);
    }
  }
  return { entries, starts };
}

function findSpot(entries: BodyEntry[], item: RowItem): BlockSpot | null {
  for (let e = 0; e < entries.length; e += 1) {
    const row = entries[e];
    if (!isRowEntry(row)) continue;
    for (let c = 0; c < row.length; c += 1) {
      const s = row[c].items.findIndex((x) => x === item);
      if (s >= 0) return { entry: e, col: c, stack: s };
    }
  }
  return null;
}

function resolveItem(entries: BodyEntry[], id: number): RowItem | null {
  if (id > 0) return findSpot(entries, id) ? id : null;
  let k = 0;
  for (const row of entries) {
    if (!isRowEntry(row)) continue;
    for (const c of row) {
      for (const x of c.items) {
        if (!isTextItem(x)) continue;
        k += 1;
        if (-k === id) return x;
      }
    }
  }
  return null;
}

function itemIdOf(entries: BodyEntry[], item: RowItem): number | null {
  if (typeof item === "number") return findSpot(entries, item) ? item : null;
  let k = 0;
  for (const row of entries) {
    if (!isRowEntry(row)) continue;
    for (const c of row) {
      for (const x of c.items) {
        if (!isTextItem(x)) continue;
        k += 1;
        if (x === item) return -k;
      }
    }
  }
  return null;
}

function findLead(entries: BodyEntry[], lead: number): number {
  if (lead > 0) return entries.findIndex((row) => isRowEntry(row) && rowBlockIds(row)[0] === lead);
  const item = resolveItem(entries, lead);
  if (item === null) return -1;
  const spot = findSpot(entries, item);
  if (!spot) return -1;
  const row = entries[spot.entry] as BlockRow;
  return !rowHasBlock(row) && row[0]?.items[0] === item ? spot.entry : -1;
}

function evenRow(row: BlockRow): void {
  const ws = evenWidths(row.length);
  row.forEach((c, i) => {
    c.w = ws[i];
  });
}

function takeItem(entries: BodyEntry[], item: RowItem): boolean {
  const spot = findSpot(entries, item);
  if (!spot) return false;
  const row = entries[spot.entry] as BlockRow;
  row[spot.col].items.splice(spot.stack, 1);
  if (row[spot.col].items.length === 0) {
    row.splice(spot.col, 1);
    if (row.length === 0) entries[spot.entry] = null;
    else evenRow(row);
  }
  return true;
}

function entryAtLine(starts: readonly number[], line: number): number {
  let e = 0;
  while (e < starts.length && starts[e] < line) e += 1;
  return e;
}

function serializeEntries(entries: BodyEntry[], fresh: Set<BlockRow>, original: string): string {
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    if (isRowEntry(e) && !isLiveRow(e)) {
      const text = dissolvedText(e);
      entries[i] = text === "" ? null : { text };
    } else if (e !== null && typeof e === "object" && !isRowEntry(e) && e.text.trim() === "") {
      entries[i] = null;
    }
  }
  const out: string[] = [];
  const nextLive = (i: number): BodyEntry | undefined => {
    for (let k = i + 1; k < entries.length; k += 1) if (entries[k] !== null) return entries[k];
    return undefined;
  };
  const blank = (x: BodyEntry | undefined) => typeof x === "string" && x.trim() === "";
  const putApart = (text: string, i: number) => {
    if (out.length > 0 && out[out.length - 1].trim() !== "") out.push("");
    out.push(...text.split("\n"));
    const next = nextLive(i);
    if (next !== undefined && !blank(next)) out.push("");
  };
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    if (e === null) {
      const next = nextLive(i);
      if (out.length > 0 && out[out.length - 1].trim() === "" && (next === undefined || blank(next))) out.pop();
      continue;
    }
    if (typeof e === "string") {
      if (e.trim() === "" && out.length === 0 && entries.slice(0, i).some((x) => x === null)) continue;
      out.push(e);
      continue;
    }
    if (!isRowEntry(e)) {
      putApart(e.text, i);
      continue;
    }
    if (fresh.has(e)) {
      putApart(formatBlockRow(e), i);
      continue;
    }
    out.push(...formatBlockRow(e).split("\n"));
  }
  let text = out.join("\n");
  if (!original.startsWith("\n")) {
    text = text.replace(/^\n+/, "");
  }
  return text;
}

export interface MoveResult {
  body: string;
  item: number | null;
}

export function setTextCell(
  bodyMd: string,
  id: number,
  text: string,
  valid?: (id: number) => boolean,
): string {
  if (id >= 0) return bodyMd;
  const loaded = loadEntries(bodyMd, valid);
  const item = resolveItem(loaded.entries, id);
  if (item === null || !isTextItem(item) || item.text === text) return bodyMd;
  item.text = text;
  return serializeEntries(loaded.entries, new Set(), bodyMd);
}

export function insertTextRow(
  bodyMd: string,
  cols: number,
  rowsPerCol = 1,
  atLine?: number,
  valid?: (id: number) => boolean,
): MoveResult {
  const colCount = Math.max(1, Math.min(MAX_COLUMNS, Math.floor(cols)));
  const stackCount = Math.max(1, Math.min(8, Math.floor(rowsPerCol)));
  if (colCount === 1 && stackCount === 1) return { body: bodyMd, item: null };
  const ws = evenWidths(colCount);
  const row: BlockRow = ws.map((w) => ({
    w,
    items: Array.from({ length: stackCount }, () => ({ text: "" })),
  }));
  const firstCell = row[0].items[0];
  const loaded = loadEntries(bodyMd, valid);
  const fresh = new Set<BlockRow>([row]);
  const where =
    atLine !== undefined && Number.isFinite(atLine)
      ? entryAtLine(loaded.starts, Math.max(0, Math.floor(atLine)))
      : loaded.entries.length;
  loaded.entries.splice(where, 0, row);
  const body = serializeEntries(loaded.entries, fresh, bodyMd);
  return { body, item: itemIdOf(loaded.entries, firstCell) };
}

export function addTextCell(
  bodyMd: string,
  id: number,
  valid?: (id: number) => boolean,
): MoveResult {
  const loaded = loadEntries(bodyMd, valid);
  const item = resolveItem(loaded.entries, id);
  const spot = item === null ? null : findSpot(loaded.entries, item);
  if (!spot) return { body: bodyMd, item: null };
  const cell: RowText = { text: "" };
  const row = loaded.entries[spot.entry] as BlockRow;
  if (row.length < MAX_COLUMNS) {
    row.splice(spot.col + 1, 0, { w: 0, items: [cell] });
    evenRow(row);
  } else {
    row[spot.col].items.splice(spot.stack + 1, 0, cell);
  }
  const body = serializeEntries(loaded.entries, new Set(), bodyMd);
  return { body, item: itemIdOf(loaded.entries, cell) };
}

export function addTextCellBelow(
  bodyMd: string,
  id: number,
  valid?: (id: number) => boolean,
): MoveResult {
  const loaded = loadEntries(bodyMd, valid);
  const item = resolveItem(loaded.entries, id);
  const spot = item === null ? null : findSpot(loaded.entries, item);
  if (!spot) return { body: bodyMd, item: null };
  const cell: RowText = { text: "" };
  const row = loaded.entries[spot.entry] as BlockRow;
  row[spot.col].items.splice(spot.stack + 1, 0, cell);
  const body = serializeEntries(loaded.entries, new Set(), bodyMd);
  return { body, item: itemIdOf(loaded.entries, cell) };
}

export function resizeRowColumns(
  bodyMd: string,
  lead: number,
  left: number,
  leftW: number,
  rightW: number,
  valid?: (id: number) => boolean,
): string {
  const loaded = loadEntries(bodyMd, valid);
  const at = findLead(loaded.entries, lead);
  if (at < 0) return bodyMd;
  const row = loaded.entries[at] as BlockRow;
  if (!row[left] || !row[left + 1] || leftW < 1 || rightW < 1) return bodyMd;
  row[left].w = leftW;
  row[left + 1].w = rightW;
  if (row.reduce((acc, c) => acc + c.w, 0) !== 12) evenRow(row);
  return serializeEntries(loaded.entries, new Set(), bodyMd);
}

export function equalizeRow(
  bodyMd: string,
  lead: number,
  valid?: (id: number) => boolean,
): string {
  const loaded = loadEntries(bodyMd, valid);
  const at = findLead(loaded.entries, lead);
  if (at < 0) return bodyMd;
  evenRow(loaded.entries[at] as BlockRow);
  return serializeEntries(loaded.entries, new Set(), bodyMd);
}

export function removeTextCell(
  bodyMd: string,
  id: number,
  valid?: (id: number) => boolean,
): string {
  const loaded = loadEntries(bodyMd, valid);
  const item = resolveItem(loaded.entries, id);
  if (item === null || !takeItem(loaded.entries, item)) return bodyMd;
  return serializeEntries(loaded.entries, new Set(), bodyMd);
}

export type PageFlowSegment =
  | {
      kind: "prose";
      text: string;
      startLine: number;
      /** 0-based line index in original bodyMd for each line of `text`, or -1 for synthetic blank separator lines. */
      sourceLines?: number[];
    }
  | {
      kind: "row";
      row: BlockRow;
      start: number;
      end: number;
      lead: number;
      /** Text cell negative IDs (-1, -2, ...) corresponding to each text item in row reading order. */
      cellIds: Map<RowText, number>;
    };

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
 * Builds the exact reading-order flow of prose paragraphs and block/text rows for a page,
 * preserving multi-column & multi-row pure-text layouts, then appending any unembedded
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
  let textSeq = 0;

  let proseLines: string[] = [];
  let proseSourceLines: number[] = [];
  let proseStart = 0;

  const flushProse = () => {
    const joined = proseLines.join("\n");
    if (joined.trim().length > 0) {
      const firstReal = proseSourceLines.find((l) => l >= 0);
      segments.push({
        kind: "prose",
        text: joined,
        startLine: firstReal !== undefined ? firstReal : proseStart,
        sourceLines: proseSourceLines,
      });
    }
    proseLines = [];
    proseSourceLines = [];
  };

  for (const p of parts) {
    if (p.kind === "line") {
      if (proseLines.length === 0) proseStart = p.line >= 0 ? p.line : 0;
      proseLines.push(p.text);
      proseSourceLines.push(p.line);
      continue;
    }
    flushProse();
    const cellIds = new Map<RowText, number>();
    let firstTextId = 0;
    for (const c of p.row) {
      for (const x of c.items) {
        if (isTextItem(x)) {
          textSeq += 1;
          cellIds.set(x, -textSeq);
          if (firstTextId === 0) firstTextId = -textSeq;
        }
      }
    }
    const blkIds = rowBlockIds(p.row);
    for (const id of blkIds) referencedIds.add(id);
    const lead = blkIds[0] ?? firstTextId;
    segments.push({ kind: "row", row: p.row, start: p.start, end: p.end, lead, cellIds });
  }
  flushProse();

  const unembedded = gridSortBlocks(ownedBlocks.filter((b) => !referencedIds.has(b.id)));
  for (const b of unembedded) {
    segments.push({
      kind: "row",
      row: [{ w: 12, items: [b.id] }],
      start: -1,
      end: -1,
      lead: b.id,
      cellIds: new Map(),
    });
  }

  return { segments, ownedBlocks, blocksById };
}

export function isCompactMobileBlock(b: PageBlock | undefined): boolean {
  if (!b) return false;
  const k = (b.kind || "").toLowerCase();
  return k === "button" || k === "metric";
}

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

const HTML_BLOCK_MARKER_RE = /^\s*<!--\s*block:[\s\S]*?-->\s*$/i;

/**
 * Merge edited prose back into a page's `body_md` while preserving every
 * `:::trackr-embed ...:::`, `:::trackr-row ...:::`, and `<!-- block:... -->`
 * marker from the original body at its relative position (matching web's
 * `applyTranscludedBodyEditPreservingEmbeds`).
 */
export function mergeBodyPreservingEmbedMarkers(
  originalBodyMd: string,
  editedProse: string,
): string {
  const sourceBody = (originalBodyMd || "").replace(/\r\n/g, "\n");
  const editedNorm = (editedProse || "").replace(/\r\n/g, "\n");
  const origLines = sourceBody.split("\n");
  const parts = parseBody(sourceBody);
  const preserved: { snippet: string; proseBefore: number }[] = [];
  let proseCount = 0;

  for (const part of parts) {
    if (part.kind === "row") {
      const snippet = origLines.slice(part.start, part.end + 1).join("\n");
      preserved.push({ snippet, proseBefore: proseCount });
    } else if (HTML_BLOCK_MARKER_RE.test(part.text)) {
      preserved.push({ snippet: part.text.trim(), proseBefore: proseCount });
    } else if (part.text.trim().length > 0) {
      proseCount += 1;
    }
  }

  if (preserved.length === 0) return editedNorm;

  const missing = preserved.filter((item) => !editedNorm.includes(item.snippet));
  if (missing.length === 0) return editedNorm;

  const totalOrigProse = proseCount;
  if (!editedNorm.trim()) {
    return missing.map((m) => m.snippet).join("\n\n");
  }

  const editedLines = editedNorm.split("\n");
  const nonBlankLineIndices: number[] = [];
  for (let i = 0; i < editedLines.length; i += 1) {
    if (editedLines[i].trim().length > 0) nonBlankLineIndices.push(i);
  }

  const slots = new Map<number, string[]>();
  const addToSlot = (idx: number, snippet: string) => {
    const list = slots.get(idx) ?? [];
    list.push(snippet);
    slots.set(idx, list);
  };

  for (const item of missing) {
    if (totalOrigProse === 0 || item.proseBefore >= totalOrigProse) {
      addToSlot(editedLines.length, item.snippet);
    } else if (item.proseBefore === 0) {
      addToSlot(0, item.snippet);
    } else {
      const ratio = item.proseBefore / totalOrigProse;
      const targetProseIdx = Math.min(
        nonBlankLineIndices.length,
        Math.max(1, Math.round(ratio * nonBlankLineIndices.length)),
      );
      const lineIdx =
        targetProseIdx >= nonBlankLineIndices.length
          ? editedLines.length
          : nonBlankLineIndices[targetProseIdx];
      addToSlot(lineIdx, item.snippet);
    }
  }

  const out: string[] = [];
  const pushSnippets = (snippets: string[] | undefined) => {
    if (!snippets || snippets.length === 0) return;
    if (out.length > 0 && out[out.length - 1].trim() !== "") out.push("");
    for (let i = 0; i < snippets.length; i += 1) {
      if (i > 0) out.push("");
      out.push(snippets[i]);
    }
    out.push("");
  };

  for (let i = 0; i < editedLines.length; i += 1) {
    pushSnippets(slots.get(i));
    out.push(editedLines[i]);
  }
  pushSnippets(slots.get(editedLines.length));

  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export interface PeekLiveCollection {
  block: PageBlock;
  title: string;
  targetPage: TrackrNode | null;
}

/**
 * Resolves a block embedded on a peeked page into a live collection target when it is
 * either an inline collection block or a non-link Page Tile targeting a collection page
 * (matching web's `PagePeek.tsx` live embed resolution). Guards against self-recursion
 * when `excludeBlockId` matches the resolved collection block ID.
 */
export function resolvePeekLiveCollectionBlock(
  blk: PageBlock,
  allBlocks: readonly PageBlock[],
  nodesById: ReadonlyMap<number, TrackrNode>,
  excludeBlockId?: number | null,
): PeekLiveCollection | null {
  const cfg = parseFlatDcf(blk.config_dcf);
  if (isCollectionBlock(blk)) {
    if (excludeBlockId != null && blk.id === excludeBlockId) return null;
    return {
      block: blk,
      title: cfg.title || "Collection",
      targetPage: null,
    };
  }
  if (isPageTile(blk) && pageTileDisplay(cfg) !== "link") {
    const targetId = pageTileTargetId(cfg);
    const targetNode = targetId > 0 ? nodesById.get(targetId) ?? null : null;
    if (targetNode && isCollectionPage(targetNode)) {
      const linkedCol =
        allBlocks.find((b) => b.container_id === targetNode.id && isCollectionBlock(b)) ?? null;
      if (linkedCol && (excludeBlockId == null || linkedCol.id !== excludeBlockId)) {
        return {
          block: linkedCol,
          title: targetNode.title || cfg.title || "Collection",
          targetPage: targetNode,
        };
      }
    }
  }
  return null;
}

/**
 * Returns the deduplicated list of live collection block IDs rendered inside a peeked
 * page (both direct inline collections and linked collection page tiles) so the host
 * can eagerly trigger `onLoadCollectionRows` for them.
 */
export function collectPeekCollectionBlockIds(
  bodyMd: string,
  pageId: number,
  allBlocks: readonly PageBlock[],
  nodesById: ReadonlyMap<number, TrackrNode>,
  excludeBlockId?: number | null,
): number[] {
  const flow = buildPageRenderFlow(bodyMd || "", allBlocks, pageId);
  const seen = new Set<number>();
  const out: number[] = [];
  for (const blk of flow.ownedBlocks) {
    const resolved = resolvePeekLiveCollectionBlock(blk, allBlocks, nodesById, excludeBlockId);
    if (resolved && !seen.has(resolved.block.id)) {
      seen.add(resolved.block.id);
      out.push(resolved.block.id);
    }
  }
  return out;
}

/**
 * Local fallback row resolver for a collection block when server-loaded rows
 * aren't cached yet (matches `PageScreen.tsx` `rowsForBlock` fallback semantics).
 */
export function resolveCollectionRowsLocal(
  blk: PageBlock,
  allNodes: readonly TrackrNode[],
  allBlocks: readonly PageBlock[],
): TrackrNode[] {
  const pinnedTileNodeIds = new Set<number>();
  for (const b of allBlocks) {
    if (!isPageTile(b)) continue;
    const tid = pageTileTargetId(parseFlatDcf(b.config_dcf));
    if (tid > 0) pinnedTileNodeIds.add(tid);
  }

  const cfg = parseFlatDcf(blk.config_dcf);
  const scope = (cfg.scope || "local").trim();
  const explicitPages = parseCsvIds(cfg.source_containers || cfg.source_ids);
  const modelFilter = parseCsvStrings(cfg.models || cfg.model);
  const tag = (cfg.collection_tag || cfg.tag || "").trim();

  let list: readonly TrackrNode[];
  if (explicitPages.length > 0) {
    const pageSet = new Set(explicitPages);
    list = allNodes.filter((n) => n.parent_id !== null && pageSet.has(n.parent_id));
  } else if (scope === "global") {
    list = allNodes;
  } else if (scope === "subtree") {
    const descendants = new Set<number>();
    const queue = [blk.container_id];
    for (let head = 0; head < queue.length; head++) {
      const cid = queue[head];
      for (const n of allNodes) {
        if (n.parent_id === cid && !descendants.has(n.id)) {
          descendants.add(n.id);
          queue.push(n.id);
        }
      }
    }
    list = allNodes.filter((n) => descendants.has(n.id));
  } else {
    list = allNodes.filter((n) => n.parent_id === blk.container_id);
  }

  const inTemplatesSubtree =
    scope !== "global" &&
    explicitPages.length === 0 &&
    (isTemplatesFolderNode(blk.container_id) || isTemplateDescendantId(blk.container_id));

  return list.filter((n) => {
    if (isTrashedNode(n) || (!inTemplatesSubtree && isTemplateNode(n)) || isBackingList(n)) return false;
    if (pinnedTileNodeIds.has(n.id)) return false;
    if (modelFilter.length > 0 && !modelFilter.some((m) => n.models.includes(m))) return false;
    if (tag && scope === "local" && explicitPages.length === 0) {
      return String(n.props?._collection ?? "") === tag;
    }
    return true;
  });
}

function isPopulatedPeekPropValue(
  rawVal: PropValue | undefined,
  kind: "select" | "checkbox" | "date" | "number" | "text",
): boolean {
  if (kind === "checkbox") return parseCheckboxValue(rawVal);
  if (rawVal === undefined || rawVal === null) return false;
  if (typeof rawVal === "string") return rawVal.trim().length > 0;
  if (Array.isArray(rawVal)) return rawVal.length > 0;
  return true;
}

/**
 * Splits peek properties into immediately visible (`primary`) and collapsed empty
 * fields (`hiddenEmpty`) so empty schema columns don't push notes & inline
 * collections off-screen. If every field is empty, surfaces up to `minVisible`
 * fields so a brand-new row is still quick to fill in.
 */
export function partitionPeekFields<
  T extends {
    name: string;
    kind: "select" | "checkbox" | "date" | "number" | "text";
    computed?: boolean;
  },
>(
  fields: readonly T[],
  row: TrackrNode,
  hasComputedValue?: (field: T) => boolean,
  minVisible = 3,
): { primary: T[]; hiddenEmpty: T[] } {
  const populated: T[] = [];
  const empty: T[] = [];
  for (const f of fields) {
    const filled = f.computed
      ? Boolean(hasComputedValue?.(f))
      : isPopulatedPeekPropValue(row.props?.[f.name], f.kind);
    if (filled) populated.push(f);
    else empty.push(f);
  }
  if (populated.length > 0) {
    return { primary: populated, hiddenEmpty: empty };
  }
  return {
    primary: empty.slice(0, minVisible),
    hiddenEmpty: empty.slice(minVisible),
  };
}

const SHORT_MONTHS = [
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
] as const;

function parseIsoDatePart(part: string): {
  year: number;
  month: number;
  day: number;
  time?: string;
} | null {
  const m = part.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2})?)?$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day, time: m[4] };
}

/**
 * Formats an ISO date or date-range property value into a compact
 * single-line string (e.g. `Apr 20, 2026`, `Apr 20, 2026 · 09:30`, `Apr 20 → Apr 22, 2026`).
 */
export function formatPeekDateDisplay(raw: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";

  const rangeParts = trimmed.split(/\s*(?:->|\.\.)\s*/);
  if (rangeParts.length === 2) {
    const start = parseIsoDatePart(rangeParts[0]);
    const end = parseIsoDatePart(rangeParts[1]);
    if (start && end) {
      const sMon = SHORT_MONTHS[start.month - 1];
      const eMon = SHORT_MONTHS[end.month - 1];
      const sameDay =
        start.year === end.year && start.month === end.month && start.day === end.day;
      if (sameDay && start.time && end.time) {
        return `${sMon} ${start.day}, ${start.year} · ${start.time} → ${end.time}`;
      }
      const startTxt =
        start.year === end.year
          ? `${sMon} ${start.day}${start.time ? ` ${start.time}` : ""}`
          : `${sMon} ${start.day}, ${start.year}${start.time ? ` ${start.time}` : ""}`;
      const endTxt = `${eMon} ${end.day}, ${end.year}${end.time ? ` ${end.time}` : ""}`;
      return `${startTxt} → ${endTxt}`;
    }
  }

  const single = parseIsoDatePart(trimmed);
  if (!single) return trimmed;
  const mon = SHORT_MONTHS[single.month - 1];
  return single.time
    ? `${mon} ${single.day}, ${single.year} · ${single.time}`
    : `${mon} ${single.day}, ${single.year}`;
}

/**
 * Walks parent_id ancestors for a top-of-note breadcrumb trail
 * (ordered outermost → immediate parent), skipping hidden backing-list nodes.
 */
export function resolvePeekBreadcrumb(
  row: TrackrNode,
  nodesById: ReadonlyMap<number, TrackrNode>,
  maxDepth = 2,
): TrackrNode[] {
  const chain: TrackrNode[] = [];
  const seen = new Set<number>([row.id]);
  let curParentId = row.parent_id;
  while (curParentId !== null && curParentId > 0 && chain.length < maxDepth) {
    if (seen.has(curParentId)) break;
    seen.add(curParentId);
    const parent = nodesById.get(curParentId);
    if (!parent) break;
    if (!isTrashedNode(parent) && !isBackingList(parent)) {
      chain.push(parent);
    }
    curParentId = parent.parent_id;
  }
  return chain.reverse();
}

export interface PeekBacklinkItem {
  node: TrackrNode;
  snippet?: string;
  via: "wikilink" | "property";
}

function escapeRegExpStr(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Finds active notes that reference `target` via `[[Wikilinks]]` in body
 * markdown or via wikilinks in frontmatter properties.
 */
export function findPeekBacklinks(
  target: TrackrNode,
  allNodes: readonly TrackrNode[],
  limit = 12,
): PeekBacklinkItem[] {
  const title = (target.title || "").trim();
  if (!title) return [];
  const escaped = escapeRegExpStr(title);
  const wikiRe = new RegExp(`\\[\\[${escaped}(?:[#|^][^\\]]*)?\\]\\]`, "i");

  const out: PeekBacklinkItem[] = [];
  for (const n of allNodes) {
    if (n.id === target.id || isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) {
      continue;
    }
    const body = n.body_md || "";
    if (body && wikiRe.test(body)) {
      const lines = body.replace(/\r\n/g, "\n").split("\n");
      const hitLine = lines.find((ln) => wikiRe.test(ln))?.trim();
      const snippet = hitLine
        ? hitLine.replace(/^#+\s*/, "").replace(/^[-*+]\s+(?:\[[ xX]\]\s+)?/, "").slice(0, 110)
        : undefined;
      out.push({ node: n, snippet, via: "wikilink" });
      if (out.length >= limit) break;
      continue;
    }

    const props = n.props;
    if (props) {
      let matchedPropKey: string | null = null;
      for (const [k, v] of Object.entries(props)) {
        if (k.startsWith("_") || v === null || v === undefined) continue;
        if (typeof v === "string" && wikiRe.test(v)) {
          matchedPropKey = k;
          break;
        }
      }
      if (matchedPropKey) {
        out.push({ node: n, snippet: `via ${matchedPropKey}`, via: "property" });
        if (out.length >= limit) break;
      }
    }
  }
  return out;
}
