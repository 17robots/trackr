import type { PageBlock } from "./api";
import { evenWidths, groupIntoLayout, type DropZone } from "./gridLayout";

// The blocks in a page's body. A line `:::trackr-row W:ID,ID W:ID:::` is a row of
// 1 to 4 columns, each W wide out of 12 and holding a stack of blocks top to
// bottom; `:::trackr-embed ID:::` is a row of one full-width block. Readers are
// forgiving: unknown ids are dropped, a block named twice is kept the first time,
// columns past the fourth join the fourth, and widths that don't add up to 12
// are made even. Blocks the body never names go at the end, in their old grid
// rows when they have them.

export const EMBED_MARKER_RE = /^:::trackr-embed\s+(\d+):::$/;
const ROW_MARKER_RE = /^:::trackr-row\b(.*):::$/;
const MAX_COLUMNS = 4;

/** One column of a row: its width out of 12 and its blocks, top to bottom. */
export interface RowColumn {
  w: number;
  ids: number[];
}
export type BlockRow = RowColumn[];

export function formatEmbedMarker(blockId: number): string {
  return `:::trackr-embed ${blockId}:::`;
}

/** The marker line for a row; a single full-width block keeps the embed form. */
export function formatBlockRow(row: BlockRow): string {
  if (row.length === 1 && row[0].ids.length === 1 && row[0].w === 12) return formatEmbedMarker(row[0].ids[0]);
  return `:::trackr-row ${row.map((c) => `${c.w}:${c.ids.join(",")}`).join(" ")}:::`;
}

/** The row a marker line holds, as written (no id checks), or null for any other line. */
export function parseBlockLine(text: string): BlockRow | null {
  const t = text.trim();
  const em = t.match(EMBED_MARKER_RE);
  if (em) return [{ w: 12, ids: [Number(em[1])] }];
  const rm = t.match(ROW_MARKER_RE);
  if (!rm) return null;
  const row: BlockRow = [];
  for (const tok of rm[1].trim().split(/\s+/).filter(Boolean)) {
    const colon = tok.indexOf(":");
    const wRaw = colon >= 0 ? tok.slice(0, colon) : "";
    const ids = (colon >= 0 ? tok.slice(colon + 1) : tok)
      .split(",")
      .map((x) => x.trim())
      .filter((x) => /^\d+$/.test(x))
      .map(Number)
      .filter((n) => n > 0);
    row.push({ w: /^\d+$/.test(wRaw) ? Number(wRaw) : 0, ids });
  }
  return row;
}

export function isBlockMarkerLine(text: string): boolean {
  return parseBlockLine(text) !== null;
}

/** The first block a marker line names that passes `valid` (any when left out), or null. */
export function markerLead(text: string, valid?: (id: number) => boolean): number | null {
  const row = parseBlockLine(text);
  if (!row) return null;
  for (const col of row) for (const id of col.ids) if (!valid || valid(id)) return id;
  return null;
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
 * widths settled. Null when nothing is left.
 */
export function sanitizeRow(raw: BlockRow, valid: (id: number) => boolean, seen: Set<number>): BlockRow | null {
  const cols: BlockRow = [];
  for (const c of raw) {
    const ids: number[] = [];
    for (const id of c.ids) {
      if (!valid(id) || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    if (ids.length > 0) cols.push({ w: c.w, ids });
  }
  if (cols.length === 0) return null;
  if (cols.length > MAX_COLUMNS) {
    const extra = cols.splice(MAX_COLUMNS);
    cols[MAX_COLUMNS - 1] = { ...cols[MAX_COLUMNS - 1], ids: [...cols[MAX_COLUMNS - 1].ids, ...extra.flatMap((c) => c.ids)] };
    return settleWidths(cols.map((c) => ({ ...c, w: 0 })));
  }
  return settleWidths(cols);
}

/** Rows for blocks the body doesn't name: their old grid rows, so nothing moves. */
export function rowsFromGrid(blocks: PageBlock[]): BlockRow[] {
  const seen = new Set<number>();
  const out: BlockRow[] = [];
  for (const row of groupIntoLayout(blocks)) {
    const raw = row.map((col) => ({ w: Math.max(0, col[0]?.w ?? 0), ids: col.map((b) => b.id) }));
    const clean = sanitizeRow(raw, () => true, seen);
    if (clean) out.push(clean);
  }
  return out;
}

/** A row in the body: its marker line (0-based), its lead block (the first) and its columns. */
export interface BodyRow {
  line: number;
  lead: number;
  row: BlockRow;
}

/** The rows of a body in reading order, read the forgiving way against `valid` ids. */
export function bodyRows(bodyMd: string, valid?: (id: number) => boolean): BodyRow[] {
  const seen = new Set<number>();
  const out: BodyRow[] = [];
  bodyMd.split("\n").forEach((text, line) => {
    const raw = parseBlockLine(text);
    if (!raw) return;
    const row = sanitizeRow(raw, valid ?? (() => true), seen);
    if (row) out.push({ line, lead: row[0].ids[0], row });
  });
  return out;
}

/** The block ids a body's markers name, in reading order. */
export function markedBlockIds(bodyMd: string): number[] {
  return bodyRows(bodyMd).flatMap((r) => r.row.flatMap((c) => c.ids));
}

/** Removes every block marker line, for word counts, snippets and exports. */
export function stripAllEmbedMarkers(bodyMd: string): string {
  return bodyMd
    .split("\n")
    .filter((l) => !isBlockMarkerLine(l))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * The body as the editor shows it: every marker line written the clean way (lines
 * left with no known block dropped), and the page's blocks the body doesn't name
 * appended as rows. A trailing marker gets a blank line below it, so there is
 * always somewhere to type after the last block.
 */
export function normalizeBlockMarkers(bodyMd: string, blocks: PageBlock[]): string {
  const validIds = new Set(blocks.map((b) => b.id));
  const valid = (id: number) => validIds.has(id);
  const seen = new Set<number>();
  const kept: string[] = [];
  for (const line of bodyMd.split("\n")) {
    const raw = parseBlockLine(line);
    if (!raw) {
      kept.push(line);
      continue;
    }
    const row = sanitizeRow(raw, valid, seen);
    if (row) kept.push(formatBlockRow(row));
  }
  let out = kept.join("\n");
  const missing = blocks.filter((b) => !seen.has(b.id));
  if (missing.length > 0) {
    const trimmed = out.replace(/\n+$/, "");
    const markers = rowsFromGrid(missing).map(formatBlockRow).join("\n\n");
    out = trimmed.length > 0 ? `${trimmed}\n\n${markers}\n` : `${markers}\n`;
  } else if (blocks.length > 0) {
    const lastLine = out.split("\n").pop() ?? "";
    if (isBlockMarkerLine(lastLine)) out = `${out}\n`;
  }
  return out;
}

// ---- Moving blocks between rows, columns and stacks in the body text ----

type BodyEntry = string | BlockRow | null;

interface BlockSpot {
  entry: number;
  col: number;
  stack: number;
}

function loadEntries(bodyMd: string): BodyEntry[] {
  return bodyMd.split("\n").map((text) => {
    const row = parseBlockLine(text);
    if (!row) return text;
    const cols = row.filter((c) => c.ids.length > 0).map((c) => ({ w: c.w, ids: [...c.ids] }));
    return cols.length > 0 ? cols : text;
  });
}

function findSpot(entries: BodyEntry[], id: number): BlockSpot | null {
  for (let e = 0; e < entries.length; e += 1) {
    const row = entries[e];
    if (!Array.isArray(row)) continue;
    for (let c = 0; c < row.length; c += 1) {
      const s = row[c].ids.indexOf(id);
      if (s >= 0) return { entry: e, col: c, stack: s };
    }
  }
  return null;
}

function findLead(entries: BodyEntry[], lead: number): number {
  return entries.findIndex((row) => Array.isArray(row) && row[0]?.ids[0] === lead);
}

function evenRow(row: BlockRow): void {
  const ws = evenWidths(row.length);
  row.forEach((c, i) => {
    c.w = ws[i];
  });
}

/** Takes a block out of its row: an emptied column goes (the rest even out), an emptied row goes. */
function takeBlock(entries: BodyEntry[], id: number): boolean {
  const spot = findSpot(entries, id);
  if (!spot) return false;
  const row = entries[spot.entry] as BlockRow;
  row[spot.col].ids.splice(spot.stack, 1);
  if (row[spot.col].ids.length === 0) {
    row.splice(spot.col, 1);
    if (row.length === 0) entries[spot.entry] = null;
    else evenRow(row);
  }
  return true;
}

function serializeEntries(entries: BodyEntry[], fresh: Set<BlockRow>, original: string): string {
  const out: string[] = [];
  const nextLive = (i: number): BodyEntry | undefined => {
    for (let k = i + 1; k < entries.length; k += 1) if (entries[k] !== null) return entries[k];
    return undefined;
  };
  const blank = (x: BodyEntry | undefined) => typeof x === "string" && x.trim() === "";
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
    if (fresh.has(e)) {
      if (out.length > 0 && out[out.length - 1].trim() !== "") out.push("");
      out.push(formatBlockRow(e));
      const next = nextLive(i);
      if (next !== undefined && !blank(next)) out.push("");
      continue;
    }
    out.push(formatBlockRow(e));
  }
  let text = out.join("\n");
  if (!original.startsWith("\n")) text = text.replace(/^\n+/, "");
  return text;
}

function edit(bodyMd: string, change: (entries: BodyEntry[], fresh: Set<BlockRow>) => boolean): string {
  const entries = loadEntries(bodyMd);
  const fresh = new Set<BlockRow>();
  if (!change(entries, fresh)) return bodyMd;
  return serializeEntries(entries, fresh, bodyMd);
}

function insertFreshRow(entries: BodyEntry[], fresh: Set<BlockRow>, at: number, id: number): void {
  const row: BlockRow = [{ w: 12, ids: [id] }];
  fresh.add(row);
  entries.splice(Math.max(0, Math.min(entries.length, at)), 0, row);
}

/**
 * Drops block `srcId` on an edge of block `targetId`, as the layout grid does:
 * left or right makes it a column beside the target (a full row of 4 takes it
 * on a new row below instead); above or below stacks it in the target's column,
 * or puts it on its own row when the target is alone in its row.
 */
export function dropBlockOnBlock(bodyMd: string, srcId: number, targetId: number, zone: DropZone): string {
  if (srcId === targetId) return bodyMd;
  return edit(bodyMd, (entries, fresh) => {
    if (!findSpot(entries, targetId) || !takeBlock(entries, srcId)) return false;
    const t = findSpot(entries, targetId)!;
    const row = entries[t.entry] as BlockRow;
    if (zone === "left" || zone === "right") {
      if (row.length < MAX_COLUMNS) {
        row.splice(zone === "left" ? t.col : t.col + 1, 0, { w: 0, ids: [srcId] });
        evenRow(row);
      } else {
        insertFreshRow(entries, fresh, t.entry + 1, srcId);
      }
      return true;
    }
    if (row.length > 1 || row[t.col].ids.length > 1) {
      row[t.col].ids.splice(zone === "above" ? t.stack : t.stack + 1, 0, srcId);
    } else {
      insertFreshRow(entries, fresh, zone === "above" ? t.entry : t.entry + 1, srcId);
    }
    return true;
  });
}

/** Moves block `srcId` onto its own full-width row before body line `line` (0-based; past the end appends). */
export function dropBlockAtLine(bodyMd: string, srcId: number, line: number): string {
  return edit(bodyMd, (entries, fresh) => {
    if (!takeBlock(entries, srcId)) return false;
    insertFreshRow(entries, fresh, line, srcId);
    return true;
  });
}

/** Moves block `srcId` to the bottom of column `col` of the row led by `lead`. */
export function dropBlockAtColumnEnd(bodyMd: string, srcId: number, lead: number, col: number): string {
  return edit(bodyMd, (entries) => {
    const at = findLead(entries, lead);
    const anchor = at >= 0 ? (entries[at] as BlockRow)[col]?.ids[0] : undefined;
    if (anchor === undefined || anchor === srcId || !takeBlock(entries, srcId)) return false;
    const spot = findSpot(entries, anchor);
    if (!spot) return false;
    (entries[spot.entry] as BlockRow)[spot.col].ids.push(srcId);
    return true;
  });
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

/** Takes a block out of the body; its column and row go when it was the last one in them. */
export function removeBlockFromBody(bodyMd: string, blockId: number): string {
  return edit(bodyMd, (entries) => takeBlock(entries, blockId));
}

/** Puts block `newId` on its own full-width row just below the row led by `lead`. */
export function insertBlockRowAfter(bodyMd: string, lead: number, newId: number): string {
  return edit(bodyMd, (entries, fresh) => {
    const at = findLead(entries, lead);
    if (at < 0) return false;
    insertFreshRow(entries, fresh, at + 1, newId);
    return true;
  });
}

/** The nearest row past entry `at` in direction `dir`, or -1. */
function neighborRow(entries: BodyEntry[], at: number, dir: -1 | 1): number {
  for (let e = at + dir; e >= 0 && e < entries.length; e += dir) if (Array.isArray(entries[e])) return e;
  return -1;
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/**
 * For each line, the fenced code block it is part of (its opening and closing
 * fence lines included), or -1. A fence left open runs to the end of the text.
 */
function fencedLines(lines: readonly string[]): number[] {
  const out = new Array<number>(lines.length).fill(-1);
  let open: { ch: string; len: number; id: number } | null = null;
  let next = 0;
  lines.forEach((text, i) => {
    const m = text.match(FENCE_RE);
    if (open) {
      out[i] = open.id;
      if (m && m[1][0] === open.ch && m[1].length >= open.len && m[2].trim() === "") open = null;
      return;
    }
    // A backtick fence's info string can't hold a backtick (that is inline code).
    if (!m || (m[1][0] === "`" && m[2].includes("`"))) return;
    open = { ch: m[1][0], len: m[1].length, id: next };
    next += 1;
    out[i] = open.id;
  });
  return out;
}

const isBlankEntry = (x: BodyEntry) => x === null || (typeof x === "string" && x.trim() === "");

/**
 * The entry a lone block row steps past from line `k` (inclusive first and last
 * line): a row on its own, a whole fenced code block, or a chunk of text, the run
 * of non-blank lines around `k` with no row and no fence in it.
 */
function stepUnit(entries: BodyEntry[], fences: readonly number[], k: number): [number, number] {
  if (fences[k] >= 0) {
    let s = k;
    let e = k;
    while (s > 0 && fences[s - 1] === fences[k]) s -= 1;
    while (e + 1 < entries.length && fences[e + 1] === fences[k]) e += 1;
    return [s, e];
  }
  if (Array.isArray(entries[k])) return [k, k];
  const text = (i: number) => typeof entries[i] === "string" && !isBlankEntry(entries[i]) && fences[i] < 0;
  let s = k;
  let e = k;
  while (s > 0 && text(s - 1)) s -= 1;
  while (e + 1 < entries.length && text(e + 1)) e += 1;
  return [s, e];
}

/**
 * Alt+↑ / Alt+↓ and the menu's Move up / down. A block in a stack swaps with the
 * block above or below it in its column; at the end of the stack, or in a row of
 * several columns, it leaves for a row of its own just above or below. A block
 * alone on its row moves one step past the next entry that way, skipping blank
 * lines: past a row (the two rows swap), else past one chunk of text: the run of
 * non-blank lines up to the next blank line or row line, so a paragraph, a heading
 * line and the lines under it, or a tight list, or a whole fenced code block,
 * blank lines inside it included. The text itself never changes, only which side
 * of the row it is on, and the blank lines between them stay between them. With
 * nothing but blank lines left that way, nothing moves.
 */
export function moveBlockVertically(bodyMd: string, id: number, dir: -1 | 1): string {
  const fences = fencedLines(bodyMd.split("\n"));
  return edit(bodyMd, (entries, fresh) => {
    const spot = findSpot(entries, id);
    if (!spot) return false;
    const row = entries[spot.entry] as BlockRow;
    const stack = row[spot.col].ids;
    const to = spot.stack + dir;
    if (to >= 0 && to < stack.length) {
      [stack[spot.stack], stack[to]] = [stack[to], stack[spot.stack]];
      return true;
    }
    if (row.length > 1 || stack.length > 1) {
      takeBlock(entries, id);
      insertFreshRow(entries, fresh, dir < 0 ? spot.entry : spot.entry + 1, id);
      return true;
    }
    // A row line inside a code block is the code's text: it stays put.
    if (fences[spot.entry] >= 0) return false;
    let k = spot.entry + dir;
    while (k >= 0 && k < entries.length && isBlankEntry(entries[k])) k += dir;
    if (k < 0 || k >= entries.length) return false;
    const [s, e] = stepUnit(entries, fences, k);
    const unit = entries.slice(s, e + 1);
    if (dir > 0) {
      const gap = entries.slice(spot.entry + 1, s);
      entries.splice(spot.entry, e - spot.entry + 1, ...unit, ...gap, row);
    } else {
      const gap = entries.slice(e + 1, spot.entry);
      entries.splice(s, spot.entry - s + 1, row, ...gap, ...unit);
    }
    return true;
  });
}

/**
 * The row a block alone on its row joins on Alt+← / Alt+→: the nearest row
 * above or below, nearest by the lines of text between them (blank lines don't
 * count), the row above on a tie; -1 when there is no other row.
 */
function pairRow(entries: BodyEntry[], at: number): number {
  const above = neighborRow(entries, at, -1);
  const below = neighborRow(entries, at, 1);
  if (above < 0 || below < 0) return above < 0 ? below : above;
  const textLines = (from: number, to: number) => entries.slice(from + 1, to).filter((x) => !isBlankEntry(x)).length;
  return textLines(above, at) <= textLines(at, below) ? above : below;
}

/** How many columns the row a lone block `id` would join on Alt+← / Alt+→ has; null when it isn't alone or has no row to join. */
export function pairRowColumns(bodyMd: string, id: number): number | null {
  const entries = loadEntries(bodyMd);
  const spot = findSpot(entries, id);
  if (!spot) return null;
  const row = entries[spot.entry] as BlockRow;
  if (row.length !== 1 || row[0].ids.length !== 1) return null;
  const other = pairRow(entries, spot.entry);
  return other < 0 ? null : (entries[other] as BlockRow).length;
}

/**
 * Alt+← / Alt+→ and the menu's column moves: a column trades places with its
 * neighbor (a stacked block moves into the next column); past the edge a stacked
 * block becomes a new column while there is room. A block alone on its row goes
 * beside the nearest row (see pairRow), at its left or right end; when that row
 * already has 4 columns, nothing moves.
 */
export function moveBlockHorizontally(bodyMd: string, id: number, dir: -1 | 1): string {
  const entries0 = loadEntries(bodyMd);
  const spot0 = findSpot(entries0, id);
  if (!spot0) return bodyMd;
  const row0 = entries0[spot0.entry] as BlockRow;
  if (row0.length === 1 && row0[0].ids.length === 1) {
    const other = pairRow(entries0, spot0.entry);
    if (other < 0) return bodyMd;
    const target = entries0[other] as BlockRow;
    if (target.length >= MAX_COLUMNS) return bodyMd;
    const edgeId = dir < 0 ? target[0].ids[0] : target[target.length - 1].ids[0];
    return dropBlockOnBlock(bodyMd, id, edgeId, dir < 0 ? "left" : "right");
  }
  return edit(bodyMd, (entries, fresh) => {
    const spot = findSpot(entries, id)!;
    const row = entries[spot.entry] as BlockRow;
    const to = spot.col + dir;
    if (to >= 0 && to < row.length) {
      if (row[spot.col].ids.length === 1) {
        [row[spot.col], row[to]] = [row[to], row[spot.col]];
      } else {
        row[spot.col].ids.splice(spot.stack, 1);
        row[to].ids.push(id);
      }
      return true;
    }
    if (row[spot.col].ids.length > 1 && row.length < MAX_COLUMNS) {
      row[spot.col].ids.splice(spot.stack, 1);
      if (dir < 0) row.unshift({ w: 0, ids: [id] });
      else row.push({ w: 0, ids: [id] });
      evenRow(row);
      return true;
    }
    takeBlock(entries, id);
    insertFreshRow(entries, fresh, dir < 0 ? spot.entry : spot.entry + 1, id);
    return true;
  });
}

/** Takes block `id` out of its shared row onto its own full-width row below it. */
export function makeBlockFullWidth(bodyMd: string, id: number): string {
  return edit(bodyMd, (entries, fresh) => {
    const spot = findSpot(entries, id);
    if (!spot) return false;
    const row = entries[spot.entry] as BlockRow;
    if (row.length === 1 && row[0].ids.length === 1) return false;
    takeBlock(entries, id);
    insertFreshRow(entries, fresh, spot.entry + 1, id);
    return true;
  });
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
 * Merges prose edited without its markers (a layout, canvas or collection page's
 * body) with the `:::trackr-embed <id>:::` markers stored in `originalBodyMd`, so
 * the blocks keep their places in the text view. Each marker is anchored to the
 * paragraph just before it, else the one just after it, and goes back next to it
 * while that paragraph is still there, however the text around it changed. A
 * marker whose paragraphs are both gone goes to the end.
 */
export function mergeProseWithPreservedEmbeds(
  nextProse: string,
  originalBodyMd: string,
): string {
  const cleanProse = stripAllEmbedMarkers(nextProse).trimEnd();
  const oldLines = originalBodyMd.split("\n");
  const isMarker = (l: string) => isBlockMarkerLine(l);
  if (!oldLines.some(isMarker)) return cleanProse;
  // Saving the same prose again leaves the stored text exactly as it was.
  if (cleanProse === stripAllEmbedMarkers(originalBodyMd)) return originalBodyMd;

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
    const line = oldLines[i].trim();
    if (seen.has(line)) continue;
    seen.add(line);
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
  return out.join("\n");
}
