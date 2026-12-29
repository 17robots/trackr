import type { PageBlock } from "./api";
import { evenWidths, type DropZone } from "./gridLayout";

// The rows of blocks and text in a page's body (body_md).
//
// A row is 1 to 4 columns, each W wide out of 12 and holding a stack of items
// top to bottom. An item is a block (its id) or a text cell (the word `text`).
// A row with no text is one line:
//
//   :::trackr-row 6:12,13 6:14:::      two columns: blocks 12 then 13; block 14
//   :::trackr-embed 12:::              one full-width block (= :::trackr-row 12:12:::)
//
// A row with text leaves the header open (no `:::` at its end). The text cells
// follow in reading order (columns left to right, each stack top to bottom),
// split by `:::trackr-text:::` lines, and a `:::` line closes the row. Blank
// lines at the ends of a cell are padding, not text:
//
//   :::trackr-row 8:12 4:text
//
//   Notes beside the board, with a [[Link]].
//
//   :::
//
//   :::trackr-row 4:text 4:12 4:13,text
//
//   Left column notes.
//
//   :::trackr-text:::
//
//   Notes under block 13.
//
//   :::
//
// The cell text is the page's own Markdown, so search, backlinks, export and the
// Markdown mirror read it like any other text. A row whose cells are all empty
// is written on one line (`:::trackr-row 6:12 6:text:::`), and a header written
// that way has empty cells. Readers are forgiving: unknown ids are dropped, a
// block named twice is kept the first time, columns past the fourth join the
// fourth, widths that don't add up to 12 are made even, cells past the header's
// text items join the last column, and a row left with no block is plain text
// again (its cells as paragraphs). A row left open ends at the next row or at
// the end of the body. Marker lines inside a fenced code block are code, at the
// top level and inside a cell; a fence left open in a cell ends with the cell.
// An emptied cell stays (empty) until it is deleted. Blocks the page owns but
// the body never names go at the end, in their old grid rows when they have them.
//
// Any text typed in a cell reads back as typed: a cell line that would read as a
// row line (`:::`, `:::trackr-text:::` or a row header, spaces around it allowed)
// is written with a backslash before it, `\:::`, which Markdown shows as `:::`.
// A cell line that already has backslashes before such a line gets one more, so
// readers take one backslash off every such line in a cell, fenced or not. Lines
// inside a cell's own code fences get one too (a lone `:::` there would end the
// cell for a reader that doesn't count fences); bodies written before that,
// with such a line bare inside a cell's fence, still read the same.
//
// core/rows.dyn reads and writes the same way; both run the vectors in
// core/testdata/row_vectors.json.

const EMBED_RE = /^:::trackr-embed\s+(\d+):::$/;
const ROW_OPEN = ":::trackr-row";
const TEXT_TOKEN = "text";
const TEXT_SEPARATOR = ":::trackr-text:::";
const ROW_CLOSE = ":::";
const MAX_COLUMNS = 4;

/** A text cell in a row: Markdown, without the blank lines around it. */
export interface RowText {
  text: string;
}
/** An item in a column's stack: a block id, or a text cell. */
export type RowItem = number | RowText;
/** One column of a row: its width out of 12 and its items, top to bottom. */
export interface RowColumn {
  w: number;
  items: RowItem[];
}
export type BlockRow = RowColumn[];

export function isTextItem(item: RowItem): item is RowText {
  return typeof item !== "number";
}

/** The block ids of a row, in reading order. */
export function rowBlockIds(row: BlockRow): number[] {
  return row.flatMap((c) => c.items.filter((x): x is number => typeof x === "number"));
}

function rowHasBlock(row: BlockRow): boolean {
  return row.some((c) => c.items.some((x) => typeof x === "number"));
}

/**
 * A row stays a row when it holds at least one block, or when it is a
 * multi-column or stacked pure-text layout. A single column holding a single
 * text cell (12:text) dissolves back into plain Markdown text.
 */
function isLiveRow(row: BlockRow): boolean {
  if (rowHasBlock(row)) return true;
  return row.length > 1 || (row.length === 1 && row[0].items.length > 1);
}

function rowTexts(row: BlockRow): RowText[] {
  return row.flatMap((c) => c.items.filter(isTextItem));
}

export function formatEmbedMarker(blockId: number): string {
  return `:::trackr-embed ${blockId}:::`;
}

/**
 * A row as Markdown: one line when it has no text (a single full-width block keeps
 * the embed form), else the open header, its cells and the closing line.
 */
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

interface RowHeader {
  row: BlockRow;
  /** The cells' text follows, up to the closing line. */
  open: boolean;
}

/** The row a header line starts, as written (no id checks), or null for any other line. */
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
  // An open header without a text item is not a row: plain text, as it always was.
  if (!closed && !hasText) return null;
  return { row, open: !closed && hasText };
}

/** The row a header line names, as written (cells empty, no id checks), or null for any other line. */
export function parseBlockLine(text: string): BlockRow | null {
  return parseHeader(text)?.row ?? null;
}

/** A line that only means something to rows: a header or a cell separator. */
export function isBlockMarkerLine(text: string): boolean {
  return parseHeader(text) !== null || text.trim() === TEXT_SEPARATOR;
}

/** A line that rows read: a closing line, a cell separator or a row header. */
function isRowLine(text: string): boolean {
  const t = text.trim();
  return t === ROW_CLOSE || t === TEXT_SEPARATOR || parseHeader(text) !== null;
}

// `[\s\S]`, not `.`: a line ending in a carriage return (text pasted from
// Windows) still reads as a row line once trimmed, so it is escaped too.
const ESCAPABLE_RE = /^(\s*)(\\*)(:::[\s\S]*)$/;

/**
 * A cell line that is a row line behind its leading spaces and `slashes`
 * backslashes (none or more): its leading spaces and backslash count, else null.
 */
function escapable(text: string): { lead: string; slashes: number } | null {
  const m = text.match(ESCAPABLE_RE);
  if (!m || !isRowLine(m[3])) return null;
  return { lead: m[1], slashes: m[2].length };
}

/** A cell line as read: one backslash taken off an escaped row line. */
function unescapeCellLine(text: string): string {
  const e = escapable(text);
  if (!e || e.slashes === 0) return text;
  return e.lead + text.slice(e.lead.length + 1);
}

/**
 * A cell's text as written: a backslash before each line that would read as a
 * row line (a lone `:::` included), and before each line that is backslashes
 * before a row line; inside the cell's code fences too, so no reader (one that
 * doesn't count fences included) ends the cell early. Bodies written before,
 * with a bare row line in a cell's fence, still read the same.
 */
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

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

interface Fence {
  ch: string;
  len: number;
}

function fenceOpens(text: string): Fence | null {
  const m = text.match(FENCE_RE);
  // A backtick fence's info string can't hold a backtick (that is inline code).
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

/**
 * The cells of an open row whose text starts at line `from`: up to the closing
 * line, else up to the next row, else to the end. Code fences in the cells are
 * code, so a row line inside one is text. But a fence that runs past a row line
 * may be one a cell left open: when such a fence is still open at the end, or
 * the row then ends at the next row instead of its closing line, or with fewer
 * cells than the header's `count` text items, the cells are read again with
 * fences not counted (a fence left open in a cell ends with the cell).
 */
function readCells(lines: readonly string[], from: number, count: number): { texts: string[]; end: number } {
  const scan = (fences: boolean) => {
    const cells: string[][] = [[]];
    let fence: Fence | null = null;
    // A fence ran past a row line.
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

/** Puts the cells' text in the header's text items in order; extra cells join the last column. */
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

/** A piece of a body: a plain line, or a row from line `start` to line `end` (0-based, inclusive). */
export type BodyPart =
  | { kind: "line"; text: string; line: number }
  | { kind: "row"; row: BlockRow; start: number; end: number };

/** A body as its lines and rows, as written (no id checks). */
export function parseBody(bodyMd: string): BodyPart[] {
  const lines = bodyMd.split("\n");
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

/** Widths as written when they are 1..12 and add up to 12, else even ones. */
function settleWidths(row: BlockRow): BlockRow {
  const ok =
    row.length > 1 &&
    row.every((c) => Number.isInteger(c.w) && c.w >= 1 && c.w <= 12) &&
    row.reduce((acc, c) => acc + c.w, 0) === 12;
  if (ok) return row;
  const ws = evenWidths(row.length);
  return row.map((c, i) => ({ ...c, w: ws[i] }));
}

/**
 * A row as it reads: unknown and already seen ids dropped (`seen` gains the kept
 * ones), empty columns dropped, columns past the fourth stacked into the fourth,
 * widths settled. Null when no block is left (its text is then plain text).
 */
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
  if (!isLiveRow(cols)) return null;
  if (cols.length > MAX_COLUMNS) {
    const extra = cols.splice(MAX_COLUMNS);
    cols[MAX_COLUMNS - 1] = { ...cols[MAX_COLUMNS - 1], items: [...cols[MAX_COLUMNS - 1].items, ...extra.flatMap((c) => c.items)] };
    return settleWidths(cols.map((c) => ({ ...c, w: 0 })));
  }
  return settleWidths(cols);
}

/** The text a row with no block leaves behind: its non-empty cells as paragraphs, or "". */
function dissolvedText(row: BlockRow): string {
  return rowTexts(row)
    .map((t) => t.text)
    .filter((t) => t.trim() !== "")
    .join("\n\n");
}

/**
 * A body as it reads, against `valid` ids (any when left out): rows sanitized, and
 * a row left with no block turned back into its text.
 */
export function readBody(bodyMd: string, valid?: (id: number) => boolean): BodyPart[] {
  const ok = valid ?? (() => true);
  const seen = new Set<number>();
  const out: BodyPart[] = [];
  // Text left by a row stands apart from the lines around it.
  let apart = false;
  const blankLast = () => {
    const last = out[out.length - 1];
    return last?.kind === "line" && last.text.trim() === "";
  };
  for (const p of parseBody(bodyMd)) {
    if (apart && !(p.kind === "line" && p.text.trim() === "")) out.push({ kind: "line", text: "", line: p.kind === "line" ? p.line : p.start });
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

/** A body's lines and rows written back, each row the clean way. */
export function writeBody(parts: readonly BodyPart[]): string {
  return parts.map((p) => (p.kind === "line" ? p.text : formatBlockRow(p.row))).join("\n");
}

function quoteText(text: string): string {
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
}

/** A body's parts as plain lines (`| text` or `row W:ITEM,ITEM ...`), for the shared test vectors. */
export function describeBody(parts: readonly BodyPart[]): string {
  return parts
    .map((p) =>
      p.kind === "line"
        ? `| ${p.text}`
        : `row ${p.row.map((c) => `${c.w}:${c.items.map((x) => (typeof x === "number" ? String(x) : quoteText(x.text))).join(",")}`).join(" ")}`,
    )
    .join("\n");
}

/**
 * A row in the body, as the page draws it: its first line and its last (0-based),
 * its lead (its first block, which names it), and its columns of item ids. An item
 * id is a block id, or for a text cell -1, -2, ...: its place among the body's
 * text cells, in reading order. `texts` holds each text cell's text by its id.
 */
export interface BodyRow {
  line: number;
  end: number;
  lead: number;
  row: { w: number; ids: number[] }[];
  texts: Map<number, string>;
}

/** The rows of a body in reading order, read the forgiving way against `valid` ids. */
export function bodyRows(bodyMd: string, valid?: (id: number) => boolean): BodyRow[] {
  if (!bodyMd.includes(":::trackr-")) return [];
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

/** The block ids a body's rows name, in reading order. */
export function markedBlockIds(bodyMd: string): number[] {
  return bodyRows(bodyMd).flatMap((r) => r.row.flatMap((c) => c.ids.filter((id) => id > 0)));
}

function squeeze(lines: readonly string[]): string {
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * The body as plain Markdown, for word counts, snippets and exports: the rows'
 * marker lines go and their text cells stay, each a paragraph where its row was.
 */
export function stripAllEmbedMarkers(bodyMd: string): string {
  if (!bodyMd.includes(":::trackr-")) {
    return bodyMd.replace(/\n{3,}/g, "\n\n").trim();
  }
  const out: string[] = [];
  for (const p of parseBody(bodyMd)) {
    if (p.kind === "line") {
      out.push(p.text);
      continue;
    }
    const text = dissolvedText(p.row);
    if (text !== "") out.push("", text, "");
  }
  return squeeze(out);
}

/** The body's text outside its rows (a row's cells go with it), for a page that shows only its prose. */
export function proseOutsideRows(bodyMd: string): string {
  if (!bodyMd.includes(":::trackr-")) {
    return bodyMd.replace(/\n{3,}/g, "\n\n").trim();
  }
  return squeeze(parseBody(bodyMd).flatMap((p) => (p.kind === "line" ? [p.text] : [])));
}

/**
 * The body as the editor shows it: every row written the clean way (a row left
 * with no known block is its text again). A trailing row gets a blank line
 * below it, so there is always somewhere to type after the last block. Every
 * block is in its page's text already (core add_block), so nothing is added.
 */
export function normalizeBlockMarkers(bodyMd: string, blocks: PageBlock[]): string {
  if (!bodyMd.includes(":::trackr-")) return bodyMd;
  const validIds = new Set(blocks.map((b) => b.id));
  const parts = readBody(bodyMd, (id) => validIds.has(id));
  const written = writeBody(parts);
  if (parts.length > 0 && parts[parts.length - 1].kind === "row") return `${written}\n`;
  return written;
}

// ---- Moving blocks and text cells between rows, columns and stacks ----

// A body being edited: plain lines (strings), rows, a text chunk made by a move (a
// RowText: written as plain text with blank lines around it), or null (removed).
type BodyEntry = string | BlockRow | RowText | null;

interface Loaded {
  entries: BodyEntry[];
  /** For each entry, the fenced code block its line is in, or -1. */
  fences: number[];
  /** For each entry, its first line in the body. */
  starts: number[];
}

interface BlockSpot {
  entry: number;
  col: number;
  stack: number;
}

const isRow = (x: BodyEntry): x is BlockRow => Array.isArray(x);

function loadEntries(bodyMd: string): Loaded {
  const entries: BodyEntry[] = [];
  const starts: number[] = [];
  for (const p of parseBody(bodyMd)) {
    if (p.kind === "line") {
      entries.push(p.text);
      starts.push(p.line);
      continue;
    }
    const cols = p.row
      .filter((c) => c.items.length > 0)
      .map((c) => ({ w: c.w, items: c.items.map((x) => (typeof x === "number" ? x : { text: x.text })) }));
    if (isLiveRow(cols)) {
      entries.push(cols);
      starts.push(p.start);
      continue;
    }
    // A row with no block is its text, written apart from the lines around it.
    const text = dissolvedText(p.row);
    if (text !== "") {
      entries.push({ text });
      starts.push(p.start);
    }
  }
  return { entries, fences: fencedLines(entries.map((x) => (typeof x === "string" ? x : ""))), starts };
}

/**
 * For each line, the fenced code block it is part of (its opening and closing
 * fence lines included), or -1. A fence left open runs to the end of the text.
 */
function fencedLines(lines: readonly string[]): number[] {
  const out = new Array<number>(lines.length).fill(-1);
  let open: Fence | null = null;
  let id = -1;
  lines.forEach((text, i) => {
    if (open) {
      out[i] = id;
      if (fenceCloses(open, text)) open = null;
      return;
    }
    open = fenceOpens(text);
    if (!open) return;
    id += 1;
    out[i] = id;
  });
  return out;
}

const sameItem = (a: RowItem, b: RowItem) => a === b;

function findSpot(entries: BodyEntry[], item: RowItem): BlockSpot | null {
  for (let e = 0; e < entries.length; e += 1) {
    const row = entries[e];
    if (!isRow(row)) continue;
    for (let c = 0; c < row.length; c += 1) {
      const s = row[c].items.findIndex((x) => sameItem(x, item));
      if (s >= 0) return { entry: e, col: c, stack: s };
    }
  }
  return null;
}

/** The item an item id names (a block id, or -n for the n-th text cell), or null. */
function resolveItem(entries: BodyEntry[], id: number): RowItem | null {
  if (id > 0) return findSpot(entries, id) ? id : null;
  let k = 0;
  for (const row of entries) {
    if (!isRow(row)) continue;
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

/** The id of an item in the rows of `entries`, or null when no row holds it. */
function itemIdOf(entries: BodyEntry[], item: RowItem): number | null {
  if (typeof item === "number") return findSpot(entries, item) ? item : null;
  let k = 0;
  for (const row of entries) {
    if (!isRow(row)) continue;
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
  if (lead > 0) return entries.findIndex((row) => isRow(row) && rowBlockIds(row)[0] === lead);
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

/** Takes an item out of its row: an emptied column goes (the rest even out), an emptied row goes. */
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

/**
 * Puts an item on its own before entry `at`: a block on a full-width row of its
 * own, a text cell as plain text (a text cell is never alone in a row).
 */
function insertFresh(entries: BodyEntry[], fresh: Set<BlockRow>, at: number, item: RowItem): void {
  const where = Math.max(0, Math.min(entries.length, at));
  if (isTextItem(item)) {
    entries.splice(where, 0, item);
    return;
  }
  const row: BlockRow = [{ w: 12, items: [item] }];
  fresh.add(row);
  entries.splice(where, 0, row);
}

interface Written {
  text: string;
  /** The first line each row and text chunk was written at. */
  at: Map<object, number>;
}

function serializeEntries(entries: BodyEntry[], fresh: Set<BlockRow>, original: string): Written {
  // A row left with only a single lone text cell dissolves to plain text; an empty text chunk is nothing.
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    if (isRow(e) && !isLiveRow(e)) {
      const text = dissolvedText(e);
      entries[i] = text === "" ? null : { text };
    } else if (e !== null && typeof e === "object" && !isRow(e) && e.text.trim() === "") {
      entries[i] = null;
    }
  }
  const out: string[] = [];
  const at = new Map<object, number>();
  const nextLive = (i: number): BodyEntry | undefined => {
    for (let k = i + 1; k < entries.length; k += 1) if (entries[k] !== null) return entries[k];
    return undefined;
  };
  const blank = (x: BodyEntry | undefined) => typeof x === "string" && x.trim() === "";
  // Rows and chunks put in by a move stand apart from the text around them.
  const putApart = (key: object, text: string, i: number) => {
    if (out.length > 0 && out[out.length - 1].trim() !== "") out.push("");
    at.set(key, out.length);
    out.push(...text.split("\n"));
    const next = nextLive(i);
    if (next !== undefined && !blank(next)) out.push("");
  };
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    if (e === null) {
      // A removed row takes one of the blank lines around it with it.
      const next = nextLive(i);
      if (out.length > 0 && out[out.length - 1].trim() === "" && (next === undefined || blank(next))) out.pop();
      continue;
    }
    if (typeof e === "string") {
      if (e.trim() === "" && out.length === 0 && entries.slice(0, i).some((x) => x === null)) continue;
      out.push(e);
      continue;
    }
    if (!isRow(e)) {
      putApart(e, e.text, i);
      continue;
    }
    if (fresh.has(e)) {
      putApart(e, formatBlockRow(e), i);
      continue;
    }
    at.set(e, out.length);
    out.push(...formatBlockRow(e).split("\n"));
  }
  let text = out.join("\n");
  if (!original.startsWith("\n")) {
    const lead = text.length - text.replace(/^\n+/, "").length;
    text = text.slice(lead);
    for (const [k, v] of at) at.set(k, Math.max(0, v - lead));
  }
  return { text, at };
}

interface EditCtx {
  fresh: Set<BlockRow>;
  fences: number[];
  starts: number[];
}

function edit(bodyMd: string, change: (entries: BodyEntry[], ctx: EditCtx) => boolean): string {
  const loaded = loadEntries(bodyMd);
  const fresh = new Set<BlockRow>();
  if (!change(loaded.entries, { fresh, fences: loaded.fences, starts: loaded.starts })) return bodyMd;
  return serializeEntries(loaded.entries, fresh, bodyMd).text;
}

/**
 * A body after moving an item, and where the item went: `item`, its id when it is
 * in a row (a text cell's id can change), or `line`, the first line of the plain
 * text a text cell became. Both null when nothing names it.
 */
export interface MoveResult {
  body: string;
  item: number | null;
  line: number | null;
  /** Text moved into a row (moveTextIntoRow): the line of the cell that the moved body line became. */
  cellLine?: number;
}

function editItem(
  bodyMd: string,
  id: number,
  change: (entries: BodyEntry[], ctx: EditCtx, item: RowItem) => boolean,
): MoveResult {
  const loaded = loadEntries(bodyMd);
  const item = resolveItem(loaded.entries, id);
  if (item === null) return { body: bodyMd, item: null, line: null };
  const fresh = new Set<BlockRow>();
  if (!change(loaded.entries, { fresh, fences: loaded.fences, starts: loaded.starts }, item)) {
    return { body: bodyMd, item: id, line: null };
  }
  const written = serializeEntries(loaded.entries, fresh, bodyMd);
  const newId = itemIdOf(loaded.entries, item);
  const line = newId === null && isTextItem(item) ? (written.at.get(item) ?? null) : null;
  return { body: written.text, item: newId, line };
}

/**
 * Drops item `srcId` on an edge of item `targetId`, as the layout grid did: left
 * or right makes it a column beside the target (a full row of 4 takes it on a new
 * row below instead); above or below stacks it in the target's column, or puts it
 * on its own row when the target is alone in its row. Ids are item ids (see
 * BodyRow): a text cell that ends up on its own is plain text again.
 */
export function dropItemOnItem(bodyMd: string, srcId: number, targetId: number, zone: DropZone): MoveResult {
  if (srcId === targetId) return { body: bodyMd, item: srcId, line: null };
  return editItem(bodyMd, srcId, (entries, { fresh }, src) => {
    const target = resolveItem(entries, targetId);
    if (target === null || !takeItem(entries, src)) return false;
    const t = findSpot(entries, target)!;
    const row = entries[t.entry] as BlockRow;
    if (zone === "left" || zone === "right") {
      if (row.length < MAX_COLUMNS) {
        row.splice(zone === "left" ? t.col : t.col + 1, 0, { w: 0, items: [src] });
        evenRow(row);
      } else {
        insertFresh(entries, fresh, t.entry + 1, src);
      }
      return true;
    }
    if (row.length > 1 || row[t.col].items.length > 1) {
      row[t.col].items.splice(zone === "above" ? t.stack : t.stack + 1, 0, src);
    } else {
      insertFresh(entries, fresh, zone === "above" ? t.entry : t.entry + 1, src);
    }
    return true;
  });
}

export function dropBlockOnBlock(bodyMd: string, srcId: number, targetId: number, zone: DropZone): string {
  return dropItemOnItem(bodyMd, srcId, targetId, zone).body;
}

/** The entry holding body line `line` (0-based); past the end is the end. */
function entryAtLine(starts: readonly number[], line: number): number {
  let e = 0;
  while (e < starts.length && starts[e] < line) e += 1;
  return e;
}

/** Moves item `srcId` onto its own before body line `line` (0-based; past the end appends). */
export function dropBlockAtLine(bodyMd: string, srcId: number, line: number): string {
  return editItem(bodyMd, srcId, (entries, { fresh, starts }, src) => {
    const at = entryAtLine(starts, line);
    // A row the take empties stays in its place as null, so `at` still holds.
    if (!takeItem(entries, src)) return false;
    insertFresh(entries, fresh, at, src);
    return true;
  }).body;
}

/** Moves item `srcId` to the bottom of column `col` of the row led by `lead`. */
export function dropBlockAtColumnEnd(bodyMd: string, srcId: number, lead: number, col: number): string {
  return editItem(bodyMd, srcId, (entries, _ctx, src) => {
    const at = findLead(entries, lead);
    const anchor = at >= 0 ? (entries[at] as BlockRow)[col]?.items[0] : undefined;
    if (anchor === undefined || anchor === src || !takeItem(entries, src)) return false;
    const spot = findSpot(entries, anchor);
    if (!spot) return false;
    (entries[spot.entry] as BlockRow)[spot.col].items.push(src);
    return true;
  }).body;
}

/**
 * Drops block or text cell `srcId` beside the plain-text block (or folded section
 * `targetLine..targetEndLine`) at 0-based body line `targetLine`, pairing both into
 * a 2-column row (`side === "left"` puts `srcId` on the left, `"right"` on the right).
 */
export function dropBlockOnTextLine(
  bodyMd: string,
  srcId: number,
  targetLine: number,
  side: "left" | "right",
  targetEndLine?: number,
): MoveResult {
  return editItem(bodyMd, srcId, (entries, { fresh, fences, starts }, src) => {
    const k = starts.indexOf(targetLine);
    if (k < 0 || typeof entries[k] !== "string" || (isBlankEntry(entries[k]) && fences[k] < 0)) {
      return false;
    }
    const [s, e] = proseBlockRange(entries, fences, starts, k, targetEndLine);
    const cell: RowText = { text: (entries.slice(s, e + 1) as string[]).join("\n") };
    if (!takeItem(entries, src)) return false;
    const row: BlockRow =
      side === "left"
        ? [{ w: 6, items: [src] }, { w: 6, items: [cell] }]
        : [{ w: 6, items: [cell] }, { w: 6, items: [src] }];
    entries[s] = row;
    for (let i = s + 1; i <= e; i += 1) entries[i] = null;
    fresh.add(row);
    return true;
  });
}

/**
 * Drops the plain-text block (or folded section / selection `srcLine..srcEndLine`)
 * at 0-based body line `srcLine` onto an edge of block or text cell `targetId`.
 */
export function dropTextLineOnBlock(
  bodyMd: string,
  srcLine: number,
  targetId: number,
  zone: DropZone,
  srcEndLine?: number,
): MoveResult {
  const loaded = loadEntries(bodyMd);
  const { entries, fences, starts } = loaded;
  const none: MoveResult = { body: bodyMd, item: null, line: null };
  const k = starts.indexOf(srcLine);
  if (k < 0 || typeof entries[k] !== "string" || (isBlankEntry(entries[k]) && fences[k] < 0)) {
    return none;
  }
  const target = resolveItem(entries, targetId);
  if (target === null) return none;
  const [s, e] = proseBlockRange(entries, fences, starts, k, srcEndLine);
  const cell: RowText = { text: (entries.slice(s, e + 1) as string[]).join("\n") };
  for (let i = s; i <= e; i += 1) entries[i] = null;
  const t = findSpot(entries, target)!;
  const row = entries[t.entry] as BlockRow;
  const fresh = new Set<BlockRow>();
  if (zone === "left" || zone === "right") {
    if (row.length < MAX_COLUMNS) {
      row.splice(zone === "left" ? t.col : t.col + 1, 0, { w: 0, items: [cell] });
      evenRow(row);
    } else {
      insertFresh(entries, fresh, t.entry + 1, cell);
    }
  } else if (row.length > 1 || row[t.col].items.length > 1) {
    row[t.col].items.splice(zone === "above" ? t.stack : t.stack + 1, 0, cell);
  } else {
    insertFresh(entries, fresh, zone === "above" ? t.entry : t.entry + 1, cell);
  }
  const written = serializeEntries(entries, fresh, bodyMd);
  const newId = itemIdOf(entries, cell);
  const line = newId === null ? (written.at.get(cell) ?? null) : null;
  return { body: written.text, item: newId, line };
}

/** Drops the plain-text block (or section `srcLine..srcEndLine`) at 0-based `srcLine` to the bottom of column `col` of row `lead`. */
export function dropTextLineAtColumnEnd(
  bodyMd: string,
  srcLine: number,
  lead: number,
  col: number,
  srcEndLine?: number,
): MoveResult {
  const loaded = loadEntries(bodyMd);
  const { entries, fences, starts } = loaded;
  const none: MoveResult = { body: bodyMd, item: null, line: null };
  const k = starts.indexOf(srcLine);
  if (k < 0 || typeof entries[k] !== "string" || (isBlankEntry(entries[k]) && fences[k] < 0)) {
    return none;
  }
  const at = findLead(entries, lead);
  const anchor = at >= 0 ? (entries[at] as BlockRow)[col]?.items[0] : undefined;
  if (anchor === undefined) return none;
  const [s, e] = proseBlockRange(entries, fences, starts, k, srcEndLine);
  const cell: RowText = { text: (entries.slice(s, e + 1) as string[]).join("\n") };
  for (let i = s; i <= e; i += 1) entries[i] = null;
  const spot = findSpot(entries, anchor);
  if (!spot) return none;
  (entries[spot.entry] as BlockRow)[spot.col].items.push(cell);
  const written = serializeEntries(entries, new Set(), bodyMd);
  return { body: written.text, item: itemIdOf(entries, cell), line: null };
}

/**
 * Drops the plain-text block (or section `srcLine..srcEndLine`) at 0-based `srcLine`
 * onto 0-based `targetLine` (optionally a folded section `targetLine..targetEndLine`):
 * - `"left"` / `"right"` pairs both plain-text blocks into a 2-column text row.
 * - `"above"` / `"below"` moves the block before `targetLine` (0-based insertion line).
 */
export function dropTextLineOnTextLine(
  bodyMd: string,
  srcLine: number,
  targetLine: number,
  zone: DropZone,
  srcEndLine?: number,
  targetEndLine?: number,
): MoveResult {
  const loaded = loadEntries(bodyMd);
  const { entries, fences, starts } = loaded;
  const none: MoveResult = { body: bodyMd, item: null, line: null };
  const sk = starts.indexOf(srcLine);
  if (sk < 0 || typeof entries[sk] !== "string" || (isBlankEntry(entries[sk]) && fences[sk] < 0)) {
    return none;
  }
  const [ss, se] = proseBlockRange(entries, fences, starts, sk, srcEndLine);
  if (zone === "left" || zone === "right") {
    const tk = starts.indexOf(targetLine);
    if (tk < 0 || typeof entries[tk] !== "string" || (isBlankEntry(entries[tk]) && fences[tk] < 0)) {
      return none;
    }
    const [ts, te] = proseBlockRange(entries, fences, starts, tk, targetEndLine);
    if (ss <= te && ts <= se) return none;
    const srcCell: RowText = { text: (entries.slice(ss, se + 1) as string[]).join("\n") };
    const dstCell: RowText = { text: (entries.slice(ts, te + 1) as string[]).join("\n") };
    for (let i = ss; i <= se; i += 1) entries[i] = null;
    const row: BlockRow =
      zone === "left"
        ? [{ w: 6, items: [srcCell] }, { w: 6, items: [dstCell] }]
        : [{ w: 6, items: [dstCell] }, { w: 6, items: [srcCell] }];
    entries[ts] = row;
    for (let i = ts + 1; i <= te; i += 1) entries[i] = null;
    const written = serializeEntries(entries, new Set([row]), bodyMd);
    return { body: written.text, item: itemIdOf(entries, srcCell), line: null };
  }
  const at = entryAtLine(starts, targetLine);
  if (at >= ss && at <= se + 1) return none;
  const srcCell: RowText = { text: (entries.slice(ss, se + 1) as string[]).join("\n") };
  for (let i = ss; i <= se; i += 1) entries[i] = null;
  const fresh = new Set<BlockRow>();
  insertFresh(entries, fresh, at, srcCell);
  const written = serializeEntries(entries, fresh, bodyMd);
  return { body: written.text, item: null, line: written.at.get(srcCell) ?? null };
}

/** Sets the widths of columns `left` and `left + 1` of the row led by `lead`. */
export function resizeRowColumns(bodyMd: string, lead: number, left: number, leftW: number, rightW: number): string {
  return edit(bodyMd, (entries) => {
    const at = findLead(entries, lead);
    if (at < 0) return false;
    const row = entries[at] as BlockRow;
    if (!row[left] || !row[left + 1] || leftW < 1 || rightW < 1) return false;
    row[left].w = leftW;
    row[left + 1].w = rightW;
    if (row.reduce((acc, c) => acc + c.w, 0) !== 12) evenRow(row);
    return true;
  });
}

/** Gives every column of the row led by `lead` the same width. */
export function equalizeRow(bodyMd: string, lead: number): string {
  return edit(bodyMd, (entries) => {
    const at = findLead(entries, lead);
    if (at < 0) return false;
    evenRow(entries[at] as BlockRow);
    return true;
  });
}

/** Takes an item (a block, or a text cell by its id) out of the body; its column and row go when it was the last one in them. */
export function removeBlockFromBody(bodyMd: string, id: number): string {
  return editItem(bodyMd, id, (entries, _ctx, item) => takeItem(entries, item)).body;
}

/** Where the keys go after a delete: an item in a row (selected), or a body line (the cursor). */
export type Landing = { item: number } | { line: number };

/**
 * Where the keys go once item `id` (a block, or a text cell; see BodyRow) is
 * deleted from the body `before`, leaving `after` (both read against `valid`
 * ids, as the editor shows them): the next item in its column, else the one
 * above it; with its column gone, the column to its right, else to its left (the
 * item at the same height, else that column's last). With its row gone, or left
 * with no block (its text is body text again): the first non-blank line from
 * where the row was down, a row's first item or a text line; else the nearest
 * one above; else the first line.
 */
export function landingAfterDelete(before: string, after: string, id: number, valid?: (id: number) => boolean): Landing {
  const r = bodyRows(before, valid).find((x) => x.row.some((c) => c.ids.includes(id)));
  const rowsAfter = bodyRows(after, valid);
  if (r) {
    const c = r.row.findIndex((col) => col.ids.includes(id));
    const s = r.row[c].ids.indexOf(id);
    const remainingCols = r.row
      .map((col) => col.ids.filter((x) => x !== id))
      .filter((ids) => ids.length > 0);
    const rowStays =
      remainingCols.some((ids) => ids.some((x) => x > 0)) ||
      remainingCols.length > 1 ||
      (remainingCols.length === 1 && remainingCols[0].length > 1);
    const same = rowsAfter.find((x) => x.line === r.line);
    if (rowStays && same) {
      const col = r.row[c].ids.length > 1 ? c : c < r.row.length - 1 ? c : c - 1;
      const ids = same.row[col]?.ids ?? [];
      if (ids.length > 0) return { item: ids[Math.min(s, ids.length - 1)] };
    }
  }
  const lines = after.split("\n");
  const from = Math.min(r ? r.line : 0, lines.length);
  const rowAt = (i: number) => rowsAfter.find((x) => x.line <= i && i <= x.end);
  const at = (i: number): Landing | null => {
    const hit = rowAt(i);
    if (hit) return { item: hit.row[0].ids[0] };
    return lines[i].trim() !== "" ? { line: i } : null;
  };
  for (let i = from; i < lines.length; i += 1) {
    const hit = at(i);
    if (hit) return hit;
  }
  for (let i = from - 1; i >= 0; i -= 1) {
    const hit = at(i);
    if (hit) return hit;
  }
  return { line: 0 };
}

/** Puts block `newId` on its own full-width row just below the row led by `lead`. */
export function insertBlockRowAfter(bodyMd: string, lead: number, newId: number): string {
  return edit(bodyMd, (entries, { fresh }) => {
    const at = findLead(entries, lead);
    if (at < 0) return false;
    insertFresh(entries, fresh, at + 1, newId);
    return true;
  });
}

/**
 * Puts `text` where block `blockId` was: as plain text in place of its row when it
 * was alone there, else just below its row (which keeps the rest). Appended when
 * the body never names the block.
 */
export function replaceBlockWithText(bodyMd: string, blockId: number, text: string): string {
  const next = edit(bodyMd, (entries) => {
    const spot = findSpot(entries, blockId);
    if (!spot) return false;
    const row = entries[spot.entry] as BlockRow;
    if (rowBlockIds(row).length === 1 && rowTexts(row).length === 0) {
      entries.splice(spot.entry, 1, ...text.split("\n"));
      return true;
    }
    takeItem(entries, blockId);
    entries.splice(spot.entry + 1, 0, { text });
    return true;
  });
  if (next !== bodyMd || findSpotInBody(bodyMd, blockId)) return next;
  return bodyMd.trim() ? `${bodyMd.trimEnd()}\n\n${text}` : text;
}

function findSpotInBody(bodyMd: string, blockId: number): boolean {
  return findSpot(loadEntries(bodyMd).entries, blockId) !== null;
}

/** The text of text cell `id`, or null when there is no such cell. */
export function textCellOf(bodyMd: string, id: number): string | null {
  const item = resolveItem(loadEntries(bodyMd).entries, id);
  return item !== null && isTextItem(item) ? item.text : null;
}

/** The body with text cell `id` holding `text`; unchanged when there is no such cell. */
export function setTextCell(bodyMd: string, id: number, text: string): string {
  if (id >= 0) return bodyMd;
  return editItem(bodyMd, id, (_entries, _ctx, item) => {
    if (!isTextItem(item) || item.text === text) return false;
    item.text = text;
    return true;
  }).body;
}

/**
 * Adds an empty text cell beside item `id`: a column of its own to the right of
 * the item's column while the row has room, else just below the item in its stack.
 */
export function addTextCell(bodyMd: string, id: number): MoveResult {
  const { entries } = loadEntries(bodyMd);
  const item = resolveItem(entries, id);
  const spot = item === null ? null : findSpot(entries, item);
  if (!spot) return { body: bodyMd, item: null, line: null };
  const cell: RowText = { text: "" };
  const row = entries[spot.entry] as BlockRow;
  if (row.length < MAX_COLUMNS) {
    row.splice(spot.col + 1, 0, { w: 0, items: [cell] });
    evenRow(row);
  } else {
    row[spot.col].items.splice(spot.stack + 1, 0, cell);
  }
  const written = serializeEntries(entries, new Set(), bodyMd);
  return { body: written.text, item: itemIdOf(entries, cell), line: null };
}

/**
 * Adds an empty text cell stacked directly below item `id` in the same column
 * (multi-row layout inside a column). Works on both blocks and text cells.
 */
export function addTextCellBelow(bodyMd: string, id: number): MoveResult {
  const { entries } = loadEntries(bodyMd);
  const item = resolveItem(entries, id);
  const spot = item === null ? null : findSpot(entries, item);
  if (!spot) return { body: bodyMd, item: null, line: null };
  const cell: RowText = { text: "" };
  const row = entries[spot.entry] as BlockRow;
  row[spot.col].items.splice(spot.stack + 1, 0, cell);
  const written = serializeEntries(entries, new Set(), bodyMd);
  return { body: written.text, item: itemIdOf(entries, cell), line: null };
}

/**
 * Inserts a new pure-text multi-column / multi-row layout (e.g. 2, 3, or 4 columns,
 * optionally stacked `rowsPerCol` cells deep) at line `atLine` (0-based, default end).
 * Returns the updated body and the item id of the first new text cell.
 */
export function insertTextRow(
  bodyMd: string,
  cols: number,
  rowsPerCol = 1,
  atLine?: number,
): MoveResult {
  const colCount = Math.max(1, Math.min(MAX_COLUMNS, Math.floor(cols)));
  const stackCount = Math.max(1, Math.min(8, Math.floor(rowsPerCol)));
  if (colCount === 1 && stackCount === 1) return { body: bodyMd, item: null, line: null };
  const ws = evenWidths(colCount);
  const row: BlockRow = ws.map((w) => ({
    w,
    items: Array.from({ length: stackCount }, () => ({ text: "" })),
  }));
  const firstCell = row[0].items[0];
  const loaded = loadEntries(bodyMd);
  const fresh = new Set<BlockRow>([row]);
  const where =
    atLine !== undefined && Number.isFinite(atLine)
      ? entryAtLine(loaded.starts, Math.max(0, Math.floor(atLine)))
      : loaded.entries.length;
  loaded.entries.splice(where, 0, row);
  const written = serializeEntries(loaded.entries, fresh, bodyMd);
  return { body: written.text, item: itemIdOf(loaded.entries, firstCell), line: null };
}

/**
 * Moves block `blockId` directly into text cell `cellId`'s column: replacing
 * `cellId` in place when `replaceIfEmpty` is true and the cell is blank, or
 * stacking `blockId` immediately below `cellId` otherwise.
 */
export function placeBlockAtTextCell(
  bodyMd: string,
  blockId: number,
  cellId: number,
  replaceIfEmpty = true,
): string {
  if (blockId <= 0 || cellId >= 0) return bodyMd;
  return edit(bodyMd, (entries) => {
    const cell = resolveItem(entries, cellId);
    if (cell === null || !isTextItem(cell)) return false;
    if (findSpot(entries, blockId)) {
      takeItem(entries, blockId);
    }
    const spot = findSpot(entries, cell);
    if (!spot) return false;
    const row = entries[spot.entry] as BlockRow;
    if (replaceIfEmpty && cell.text.trim() === "") {
      row[spot.col].items[spot.stack] = blockId;
    } else {
      row[spot.col].items.splice(spot.stack + 1, 0, blockId);
    }
    return true;
  });
}

/** The nearest row past entry `at` in direction `dir`, or -1. */
function neighborRow(entries: BodyEntry[], at: number, dir: -1 | 1): number {
  for (let e = at + dir; e >= 0 && e < entries.length; e += dir) if (isRow(entries[e])) return e;
  return -1;
}

const isBlankEntry = (x: BodyEntry) => x === null || (typeof x === "string" && x.trim() === "");

const HEADING_LINE_RE = /^\s*#{1,6}(?:\s|$)/;
const HR_LINE_RE = /^\s*(?:(?:-\s*){3,}|(?:_\s*){3,}|(?:\*\s*){3,})$/;
const QUOTE_LINE_RE = /^\s*>/;
const LIST_ITEM_RE = /^\s*(?:[-*+]|\d+[.)])\s+/;
const INDENTED_CONT_RE = /^(?: {2,}|\t)\S/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$|^\s*\|\s*:?-{3,}:?\s*\|\s*$/;

function isTableCandidate(s: string): boolean {
  return s.includes("|") && !HEADING_LINE_RE.test(s) && !QUOTE_LINE_RE.test(s) && !LIST_ITEM_RE.test(s);
}

/**
 * Logical Markdown block range around entry `k` (inclusive entry indices `[s, e]`):
 * - When `explicitEndLine > starts[k]` (a folded heading section or multi-line
 *   selection), keeps that exact range (clipped before any embedded row, trimming
 *   trailing blank lines, and completing any partially covered code fence).
 * - Code fences, blockquotes/callouts (`> ...`), Markdown tables, and tight lists
 *   stay grouped as one logical block.
 * - Headings (`# ...`), dividers (`---`), and plain lines are each independently
 *   separable blocks even when separated by a single Enter with no blank line.
 */
function proseBlockRange(
  entries: BodyEntry[],
  fences: readonly number[],
  starts: readonly number[],
  k: number,
  explicitEndLine?: number,
): [number, number] {
  if (isRow(entries[k])) return [k, k];
  if (explicitEndLine !== undefined && explicitEndLine > starts[k]) {
    let e = k;
    while (
      e + 1 < entries.length &&
      starts[e + 1] <= explicitEndLine &&
      typeof entries[e + 1] === "string"
    ) {
      e += 1;
    }
    while (e > k && isBlankEntry(entries[e]) && fences[e] < 0) e -= 1;
    if (fences[e] >= 0) {
      while (e + 1 < entries.length && fences[e + 1] === fences[e]) e += 1;
    }
    return [k, e];
  }
  if (fences[k] >= 0) {
    let s = k;
    let e = k;
    while (s > 0 && fences[s - 1] === fences[k]) s -= 1;
    while (e + 1 < entries.length && fences[e + 1] === fences[k]) e += 1;
    return [s, e];
  }
  const textLine = (i: number): string | null =>
    i >= 0 && i < entries.length && typeof entries[i] === "string" && !isBlankEntry(entries[i]) && fences[i] < 0
      ? (entries[i] as string)
      : null;
  const line = textLine(k);
  if (line === null) return [k, k];
  if (HEADING_LINE_RE.test(line) || HR_LINE_RE.test(line)) return [k, k];
  if (QUOTE_LINE_RE.test(line)) {
    let s = k;
    let e = k;
    while (s > 0) {
      const prev = textLine(s - 1);
      if (prev === null || !QUOTE_LINE_RE.test(prev)) break;
      s -= 1;
    }
    while (e + 1 < entries.length) {
      const next = textLine(e + 1);
      if (next === null || !QUOTE_LINE_RE.test(next)) break;
      e += 1;
    }
    return [s, e];
  }
  if (isTableCandidate(line)) {
    let s = k;
    let e = k;
    while (s > 0) {
      const prev = textLine(s - 1);
      if (prev === null || !isTableCandidate(prev)) break;
      s -= 1;
    }
    while (e + 1 < entries.length) {
      const next = textLine(e + 1);
      if (next === null || !isTableCandidate(next)) break;
      e += 1;
    }
    let hasSep = false;
    for (let i = s; i <= e; i += 1) {
      const t = textLine(i);
      if (t !== null && TABLE_SEP_RE.test(t)) {
        hasSep = true;
        break;
      }
    }
    if (hasSep && e > s) return [s, e];
  }
  if (LIST_ITEM_RE.test(line) || INDENTED_CONT_RE.test(line)) {
    let s = k;
    let e = k;
    while (s > 0) {
      const prev = textLine(s - 1);
      if (prev === null || (!LIST_ITEM_RE.test(prev) && !INDENTED_CONT_RE.test(prev))) break;
      s -= 1;
    }
    const startLine = textLine(s);
    if (startLine !== null && LIST_ITEM_RE.test(startLine)) {
      while (e + 1 < entries.length) {
        const next = textLine(e + 1);
        if (next === null || (!LIST_ITEM_RE.test(next) && !INDENTED_CONT_RE.test(next))) break;
        e += 1;
      }
      return [s, e];
    }
  }
  return [k, k];
}

/**
 * The entry a lone block row steps past from entry `k` (inclusive first and last):
 * a row on its own, a whole fenced code block, or a chunk of text, the run of
 * non-blank lines around `k` with no row and no fence in it.
 */
function stepUnit(entries: BodyEntry[], fences: readonly number[], k: number): [number, number] {
  if (fences[k] >= 0) {
    let s = k;
    let e = k;
    while (s > 0 && fences[s - 1] === fences[k]) s -= 1;
    while (e + 1 < entries.length && fences[e + 1] === fences[k]) e += 1;
    return [s, e];
  }
  if (isRow(entries[k])) return [k, k];
  const text = (i: number) => typeof entries[i] === "string" && !isBlankEntry(entries[i]) && fences[i] < 0;
  let s = k;
  let e = k;
  while (s > 0 && text(s - 1)) s -= 1;
  while (e + 1 < entries.length && text(e + 1)) e += 1;
  return [s, e];
}

/**
 * Alt+↑ / Alt+↓ and the menu's Move up / down, for a block or a text cell. An
 * item in a stack swaps with the item above or below it in its column; at the end
 * of the stack, or in a row of several columns, it leaves the row: a block for a
 * row of its own just above or below, a text cell to be plain text there. A block
 * alone on its row moves one step past the next entry that way, skipping blank
 * lines: past a row (the two rows swap), else past one chunk of text: the run of
 * non-blank lines up to the next blank line or row, so a paragraph, a heading line
 * and the lines under it, or a tight list, or a whole fenced code block, blank
 * lines inside it included. The text itself never changes, only which side of the
 * row it is on, and the blank lines between them stay between them. With nothing
 * but blank lines left that way, nothing moves.
 */
export function moveItemVertically(bodyMd: string, id: number, dir: -1 | 1): MoveResult {
  return editItem(bodyMd, id, (entries, { fresh, fences }, item) => {
    const spot = findSpot(entries, item)!;
    const row = entries[spot.entry] as BlockRow;
    const stack = row[spot.col].items;
    const to = spot.stack + dir;
    if (to >= 0 && to < stack.length) {
      [stack[spot.stack], stack[to]] = [stack[to], stack[spot.stack]];
      return true;
    }
    if (row.length > 1 || stack.length > 1) {
      takeItem(entries, item);
      insertFresh(entries, fresh, dir < 0 ? spot.entry : spot.entry + 1, item);
      return true;
    }
    let k = spot.entry + dir;
    while (k >= 0 && k < entries.length && isBlankEntry(entries[k])) k += dir;
    if (k < 0 || k >= entries.length) return false;
    const [s, e] = stepUnit(entries, fences, k);
    const unit = entries.slice(s, e + 1);
    // The text stepped past takes the row's place, and the blank lines between them
    // stay with the row; but where that would put the text right against other text,
    // they stay between the two, so the text reads as it did.
    const prose = (x: BodyEntry | undefined) => typeof x === "string" && x.trim() !== "";
    if (dir > 0) {
      const gap = entries.slice(spot.entry + 1, s);
      const keep = prose(entries[spot.entry - 1]) && prose(unit[0]);
      entries.splice(spot.entry, e - spot.entry + 1, ...(keep ? [...gap, ...unit] : [...unit, ...gap]), row);
    } else {
      const gap = entries.slice(e + 1, spot.entry);
      const keep = prose(unit[unit.length - 1]) && prose(entries[spot.entry + 1]);
      entries.splice(s, spot.entry - s + 1, row, ...(keep ? [...unit, ...gap] : [...gap, ...unit]));
    }
    return true;
  });
}

export function moveBlockVertically(bodyMd: string, id: number, dir: -1 | 1): string {
  return moveItemVertically(bodyMd, id, dir).body;
}

/**
 * The row an item on its own joins on Alt+← / Alt+→, from the entries `s`..`e`
 * it takes: the nearest row above or below, nearest by the lines of text between
 * them (blank lines don't count), the row above on a tie; -1 when there is none.
 */
function pairRow(entries: BodyEntry[], s: number, e: number): number {
  const above = neighborRow(entries, s, -1);
  const below = neighborRow(entries, e, 1);
  if (above < 0 || below < 0) return above < 0 ? below : above;
  const textLines = (from: number, to: number) => entries.slice(from + 1, to).filter((x) => !isBlankEntry(x)).length;
  const dAbove = textLines(above, s);
  const dBelow = textLines(e, below);
  if (dAbove !== dBelow) return dAbove < dBelow ? above : below;
  // On a distance tie, prefer the row that still has room for another column.
  const aboveFull = (entries[above] as BlockRow).length >= MAX_COLUMNS;
  const belowFull = (entries[below] as BlockRow).length >= MAX_COLUMNS;
  if (aboveFull && !belowFull) return below;
  return above;
}

/** How many columns the row a lone block `id` would join on Alt+← / Alt+→ has; null when it isn't alone or has no row to join. */
export function pairRowColumns(bodyMd: string, id: number): number | null {
  const { entries } = loadEntries(bodyMd);
  const item = resolveItem(entries, id);
  const spot = item === null ? null : findSpot(entries, item);
  if (!spot) return null;
  const row = entries[spot.entry] as BlockRow;
  if (row.length !== 1 || row[0].items.length !== 1) return null;
  const other = pairRow(entries, spot.entry, spot.entry);
  return other < 0 ? null : (entries[other] as BlockRow).length;
}

/**
 * Alt+← / Alt+→ and the menu's column moves, for a block or a text cell: a column
 * trades places with its neighbor (a stacked item moves into the next column);
 * past the edge a stacked item becomes a new column while there is room, else it
 * leaves the row (a text cell as plain text). A block alone on its row goes beside
 * the nearest row (see pairRow), at its left or right end; when that row already
 * has 4 columns, nothing moves.
 */
export function moveItemHorizontally(bodyMd: string, id: number, dir: -1 | 1): MoveResult {
  const { entries: entries0 } = loadEntries(bodyMd);
  const item0 = resolveItem(entries0, id);
  const spot0 = item0 === null ? null : findSpot(entries0, item0);
  if (!spot0) return { body: bodyMd, item: null, line: null };
  const row0 = entries0[spot0.entry] as BlockRow;
  if (row0.length === 1 && row0[0].items.length === 1) {
    const unchanged = { body: bodyMd, item: id, line: null };
    const other = pairRow(entries0, spot0.entry, spot0.entry);
    if (other < 0) return unchanged;
    const target = entries0[other] as BlockRow;
    if (target.length >= MAX_COLUMNS) return unchanged;
    const edge = dir < 0 ? target[0].items[0] : target[target.length - 1].items[0];
    const edgeId = itemIdOf(entries0, edge);
    if (edgeId === null) return unchanged;
    return dropItemOnItem(bodyMd, id, edgeId, dir < 0 ? "left" : "right");
  }
  return editItem(bodyMd, id, (entries, { fresh }, item) => {
    const spot = findSpot(entries, item)!;
    const row = entries[spot.entry] as BlockRow;
    const to = spot.col + dir;
    if (to >= 0 && to < row.length) {
      if (row[spot.col].items.length === 1) {
        [row[spot.col], row[to]] = [row[to], row[spot.col]];
      } else {
        row[spot.col].items.splice(spot.stack, 1);
        row[to].items.push(item);
      }
      return true;
    }
    if (row[spot.col].items.length > 1 && row.length < MAX_COLUMNS) {
      row[spot.col].items.splice(spot.stack, 1);
      if (dir < 0) row.unshift({ w: 0, items: [item] });
      else row.push({ w: 0, items: [item] });
      evenRow(row);
      return true;
    }
    takeItem(entries, item);
    insertFresh(entries, fresh, dir < 0 ? spot.entry : spot.entry + 1, item);
    return true;
  });
}

export function moveBlockHorizontally(bodyMd: string, id: number, dir: -1 | 1): string {
  return moveItemHorizontally(bodyMd, id, dir).body;
}

/**
 * Alt+← / Alt+→ (Alt+h / Alt+l) with the cursor in plain text: the logical block
 * at body line `line` (heading, line, list, blockquote/callout, table, or code
 * fence — or an explicit range `line..endLine` for a folded heading section or
 * multi-line selection) becomes a text cell in the nearest row (see pairRow), a new
 * column at its left or right end. When the page has no row yet and the block is
 * non-blank, it pairs side-by-side with the nearest neighboring logical block (or
 * splits into a 2-column row with an empty column beside it if it is the only block
 * on the page). On a blank line the nearest row gets a new empty text cell there
 * instead (the blank line stays).
 */
export function moveTextIntoRow(
  bodyMd: string,
  line: number,
  dir: -1 | 1,
  endLine?: number,
): MoveResult {
  const loaded = loadEntries(bodyMd);
  const { entries, fences, starts } = loaded;
  const none = { body: bodyMd, item: null, line: null };
  let k = starts.indexOf(line);
  if (k < 0 || typeof entries[k] !== "string") return none;
  if (endLine !== undefined && endLine > line) {
    while (
      k + 1 < entries.length &&
      starts[k] < endLine &&
      typeof entries[k + 1] === "string" &&
      isBlankEntry(entries[k]) &&
      fences[k] < 0
    ) {
      k += 1;
    }
  }
  const blank = isBlankEntry(entries[k]) && fences[k] < 0;
  const [s, e] = blank ? [k, k] : proseBlockRange(entries, fences, starts, k, endLine);
  const target = pairRow(entries, s, e);
  if (target < 0) {
    if (blank) return none;
    const cell: RowText = { text: (entries.slice(s, e + 1) as string[]).join("\n") };
    // No existing row yet: pair side-by-side with the nearest neighboring logical block,
    // or create a 2-column row with a fresh blank column beside this block.
    let aboveIdx = -1;
    for (let i = s - 1; i >= 0; i -= 1) {
      if (!isBlankEntry(entries[i])) {
        aboveIdx = i;
        break;
      }
    }
    let belowIdx = -1;
    for (let i = e + 1; i < entries.length; i += 1) {
      if (!isBlankEntry(entries[i])) {
        belowIdx = i;
        break;
      }
    }
    let neighborIdx = -1;
    if (aboveIdx >= 0 && belowIdx >= 0) {
      neighborIdx = s - aboveIdx <= belowIdx - e ? aboveIdx : belowIdx;
    } else if (aboveIdx >= 0) {
      neighborIdx = aboveIdx;
    } else if (belowIdx >= 0) {
      neighborIdx = belowIdx;
    }
    let row: BlockRow;
    let anchor = s;
    for (let i = s; i <= e; i += 1) entries[i] = null;
    if (neighborIdx >= 0 && typeof entries[neighborIdx] === "string") {
      const [ns, ne] = proseBlockRange(entries, fences, starts, neighborIdx);
      const neighborCell: RowText = { text: (entries.slice(ns, ne + 1) as string[]).join("\n") };
      for (let i = ns; i <= ne; i += 1) entries[i] = null;
      row =
        dir < 0
          ? [{ w: 6, items: [cell] }, { w: 6, items: [neighborCell] }]
          : [{ w: 6, items: [neighborCell] }, { w: 6, items: [cell] }];
      anchor = Math.min(s, ns);
    } else {
      const emptyCell: RowText = { text: "" };
      row =
        dir < 0
          ? [{ w: 6, items: [cell] }, { w: 6, items: [emptyCell] }]
          : [{ w: 6, items: [emptyCell] }, { w: 6, items: [cell] }];
    }
    entries[anchor] = row;
    const written = serializeEntries(entries, new Set([row]), bodyMd);
    return { body: written.text, item: itemIdOf(entries, cell), line: null, cellLine: Math.max(0, line - starts[s]) };
  }
  const row = entries[target] as BlockRow;
  if (row.length >= MAX_COLUMNS) return none;
  const cell: RowText = { text: blank ? "" : (entries.slice(s, e + 1) as string[]).join("\n") };
  if (!blank) for (let i = s; i <= e; i += 1) entries[i] = null;
  if (dir < 0) row.unshift({ w: 0, items: [cell] });
  else row.push({ w: 0, items: [cell] });
  evenRow(row);
  const written = serializeEntries(entries, new Set(), bodyMd);
  return {
    body: written.text,
    item: itemIdOf(entries, cell),
    line: null,
    cellLine: blank ? 0 : Math.max(0, line - starts[s]),
  };
}

/** Takes item `id` out of its shared row onto its own below it (a text cell as plain text). */
export function makeBlockFullWidth(bodyMd: string, id: number): string {
  return editItem(bodyMd, id, (entries, { fresh }, item) => {
    const spot = findSpot(entries, item)!;
    const row = entries[spot.entry] as BlockRow;
    if (row.length === 1 && row[0].items.length === 1) return false;
    takeItem(entries, item);
    insertFresh(entries, fresh, spot.entry + 1, item);
    return true;
  }).body;
}

// Matches equal lines of a and b in order (a longest common subsequence), as
// partner[i] = the index in b of a[i], or -1. The common head and tail are matched
// first, so a local edit costs little; a large middle falls back to a greedy match.
function matchLines(a: readonly string[], b: readonly string[]): number[] {
  const partner = new Array<number>(a.length).fill(-1);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) {
    partner[head] = head;
    head += 1;
  }
  let tailA = a.length - 1;
  let tailB = b.length - 1;
  while (tailA >= head && tailB >= head && a[tailA] === b[tailB]) {
    partner[tailA] = tailB;
    tailA -= 1;
    tailB -= 1;
  }
  const n = tailA - head + 1;
  const m = tailB - head + 1;
  if (n <= 0 || m <= 0) return partner;
  if (n * m > 4_000_000) {
    let from = head;
    for (let i = head; i <= tailA; i += 1) {
      for (let j = from; j <= tailB; j += 1) {
        if (a[i] === b[j]) {
          partner[i] = j;
          from = j + 1;
          break;
        }
      }
    }
    return partner;
  }
  // lcs[i * (m + 1) + j]: the common length of a[head + i..] and b[head + j..].
  const lcs = new Uint32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i * (m + 1) + j] =
        a[head + i] === b[head + j]
          ? lcs[(i + 1) * (m + 1) + j + 1] + 1
          : Math.max(lcs[(i + 1) * (m + 1) + j], lcs[i * (m + 1) + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[head + i] === b[head + j]) {
      partner[head + i] = head + j;
      i += 1;
      j += 1;
    } else if (lcs[(i + 1) * (m + 1) + j] >= lcs[i * (m + 1) + j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return partner;
}

interface KeptMarker {
  line: string;
  /** Where it was among the stored lines, for its order and its blank lines. */
  at: number;
  /** The paragraph just before it (-1 at the start) and just after it (-1 at the end). */
  before: number;
  after: number;
  blankBefore: boolean;
  blankAfter: boolean;
}

/**
 * Merges prose edited without its rows (a canvas or collection page's body) with
 * the rows stored in `originalBodyMd`, text cells and all, so the blocks keep
 * their places in the text view. Each marker is anchored to the
 * paragraph just before it, else the one just after it, and goes back next to it
 * while that paragraph is still there, however the text around it changed. A
 * marker whose paragraphs are both gone goes to the end.
 */
export function mergeProseWithPreservedEmbeds(
  nextProse: string,
  originalBodyMd: string,
): string {
  const cleanProse = proseOutsideRows(nextProse).trimEnd();
  // Each stored row (its text cells too) stands as one marker line here, put
  // back whole at the end.
  const rowText: string[] = [];
  const bodyLines = originalBodyMd.split("\n");
  const oldLines = parseBody(originalBodyMd).map((p) => {
    if (p.kind === "line") return p.text;
    rowText.push(bodyLines.slice(p.start, p.end + 1).join("\n").trim());
    return `${ROW_PLACEHOLDER}${rowText.length - 1}`;
  });
  const isMarker = (l: string) => l.startsWith(ROW_PLACEHOLDER);
  if (rowText.length === 0) return cleanProse;
  // Saving the same prose again leaves the stored text exactly as it was.
  if (cleanProse === proseOutsideRows(originalBodyMd)) return originalBodyMd;

  // The stored prose lines by paragraph: a blank line or a marker ends one.
  const paraOf = new Array<number>(oldLines.length).fill(-1);
  let para = -1;
  let inPara = false;
  for (let i = 0; i < oldLines.length; i += 1) {
    const prose = oldLines[i].trim() !== "" && !isMarker(oldLines[i]);
    if (prose && !inPara) para += 1;
    inPara = prose;
    if (prose) paraOf[i] = para;
  }

  const markers: KeptMarker[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < oldLines.length; i += 1) {
    if (!isMarker(oldLines[i])) continue;
    const line = oldLines[i];
    const key = rowText[Number(line.slice(ROW_PLACEHOLDER.length))];
    if (seen.has(key)) continue;
    seen.add(key);
    let before = -1;
    for (let k = i - 1; k >= 0 && before < 0; k -= 1) before = paraOf[k];
    let after = -1;
    for (let k = i + 1; k < oldLines.length && after < 0; k += 1) after = paraOf[k];
    markers.push({
      line,
      at: i,
      before,
      after,
      blankBefore: i > 0 && oldLines[i - 1].trim() === "",
      blankAfter: i + 1 < oldLines.length && oldLines[i + 1].trim() === "",
    });
  }

  // Match the prose lines old to new, blank lines left out.
  const newLines = cleanProse.length > 0 ? cleanProse.split("\n") : [];
  const oldIdx: number[] = [];
  for (let i = 0; i < oldLines.length; i += 1) if (paraOf[i] >= 0) oldIdx.push(i);
  const newIdx: number[] = [];
  for (let j = 0; j < newLines.length; j += 1) if (newLines[j].trim() !== "") newIdx.push(j);
  const partner = matchLines(
    oldIdx.map((i) => oldLines[i].trim()),
    newIdx.map((j) => newLines[j].trim()),
  );
  const newToOld = new Array<number>(newLines.length).fill(-1);
  const oldToNew = new Map<number, number>();
  partner.forEach((p, k) => {
    if (p < 0) return;
    newToOld[newIdx[p]] = oldIdx[k];
    oldToNew.set(oldIdx[k], newIdx[p]);
  });
  const prose = (j: number) => j >= 0 && j < newLines.length && newLines[j].trim() !== "";
  // A new line belongs to the stored paragraph p when it is that paragraph's own
  // line or a line typed into it.
  const joins = (j: number, p: number) => prose(j) && (newToOld[j] < 0 || paraOf[newToOld[j]] === p);

  // The gap (0..newLines.length) each marker goes back into.
  const gapOf = (mk: KeptMarker): number => {
    if (mk.before < 0) return 0;
    let last = -1;
    let first = -1;
    for (let i = 0; i < oldLines.length; i += 1) {
      const j = oldToNew.get(i);
      if (j === undefined) continue;
      if (paraOf[i] === mk.before) last = j;
      if (paraOf[i] === mk.after && first < 0) first = j;
    }
    // A marker a blank line away from its paragraph goes after any line typed into
    // that paragraph; one right against it stays right against that line.
    if (last >= 0) {
      while (mk.blankBefore && joins(last + 1, mk.before)) last += 1;
      return last + 1;
    }
    if (first >= 0) {
      while (mk.blankAfter && joins(first - 1, mk.after)) first -= 1;
      return first;
    }
    return newLines.length;
  };
  const byGap = new Map<number, KeptMarker[]>();
  for (const mk of markers) {
    const g = gapOf(mk);
    byGap.set(g, [...(byGap.get(g) ?? []), mk]);
  }

  const out: string[] = [];
  let blankDue = false;
  const lastBlank = () => out.length > 0 && out[out.length - 1].trim() === "";
  const putMarkers = (group: KeptMarker[]) => {
    group.sort((x, y) => x.at - y.at);
    group.forEach((mk, k) => {
      if (k === 0) {
        if (out.length > 0 && !lastBlank() && mk.blankBefore) out.push("");
      } else {
        // Markers that sat together keep the blank lines between them.
        const prev = group[k - 1];
        const between = oldLines.slice(prev.at + 1, mk.at);
        if (between.every((l) => l.trim() === "")) out.push(...between);
        else out.push("");
      }
      out.push(mk.line);
    });
    blankDue = group[group.length - 1].blankAfter;
  };
  for (let j = 0; j <= newLines.length; j += 1) {
    const group = byGap.get(j);
    if (group) putMarkers(group);
    if (j === newLines.length) break;
    const line = newLines[j];
    if (line.trim() === "") {
      if (!lastBlank()) out.push(line);
    } else {
      if (blankDue && out.length > 0 && !lastBlank()) out.push("");
      out.push(line);
    }
    blankDue = false;
  }
  if (blankDue) out.push("");
  return out.map((l) => (isMarker(l) ? rowText[Number(l.slice(ROW_PLACEHOLDER.length))] : l)).join("\n");
}

// Stands for a stored row while prose is merged around it; no typed line starts so.
const ROW_PLACEHOLDER = "\u0000trackr-row:";

/** The UTF-8 byte offset of UTF-16 position `pos` in `text`: the server counts a body's bytes (core add_block). */
export function utf8Offset(text: string, pos: number): number {
  return new TextEncoder().encode(text.slice(0, Math.max(0, pos))).length;
}
