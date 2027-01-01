import {
  formatMultiValue,
  isComputedField,
  parseCheckboxValue,
  parseMultiValue,
  parseRelationIds,
  relationTargetOf,
  type BaseSortRule,
  type ColumnSummaryAgg,
  type DateGroupBucket,
  type FormField,
  type PropValue,
  type SavedBaseView,
  type TrackrNode,
} from "../api";
import {
  isSelfFilterToken,
  resolveFilterValue,
  UNASSIGNED_GROUP,
  type FilterHostContext,
} from "../collectionEngine";
import { shiftIsoDay } from "../dates";
import { parseSummaryNumber } from "./collectionLabels";

// Pure helpers behind the collection views: sorting, grouping, column
// summaries, pasted-list parsing and the virtual table window.

const NATURAL_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

// Orders nodes by a view's saved manual order. Nodes missing from the order
// go after the ranked ones, by id.
export function sortByManualOrder(nodes: TrackrNode[], manualOrder: number[]): TrackrNode[] {
  const rank = new Map(manualOrder.map((id, i) => [id, i]));
  return [...nodes].sort((a, b) => {
    const ra = rank.get(a.id);
    const rb = rank.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.id - b.id;
  });
}

// Multi-level sort. Blank values always go last; values that both parse as
// numbers (a trailing % is allowed) compare numerically, others naturally.
// Ties fall back to node id.
export function sortByRules(
  nodes: TrackrNode[],
  rules: BaseSortRule[],
  getValue: (node: TrackrNode, field: string) => string,
): TrackrNode[] {
  // Schwartzian transform: extract each sort key once per row O(N) instead of O(N log N)
  const decorated = nodes.map((n) => {
    const keys = rules.map((rule) => {
      const raw = getValue(n, rule.field).trim();
      const num = raw === "" ? NaN : Number(raw.replace(/%$/, ""));
      return { raw, num, isNum: raw !== "" && !Number.isNaN(num) };
    });
    return { n, keys };
  });

  decorated.sort((a, b) => {
    for (let i = 0; i < rules.length; i++) {
      const ka = a.keys[i];
      const kb = b.keys[i];
      if (ka.raw === kb.raw) continue;
      // Always push blanks to the bottom for clean reading
      if (ka.raw === "" && kb.raw !== "") return 1;
      if (ka.raw !== "" && kb.raw === "") return -1;
      const mult = rules[i].dir === "desc" ? -1 : 1;
      if (ka.isNum && kb.isNum) {
        if (ka.num !== kb.num) return (ka.num - kb.num) * mult;
        continue;
      }
      const cmp = NATURAL_COLLATOR.compare(ka.raw, kb.raw);
      if (cmp !== 0) return cmp * mult;
    }
    return a.n.id - b.n.id;
  });
  return decorated.map((d) => d.n);
}

export function sortFieldLabel(field: string): string {
  if (field === "title") return "Name";
  if (field === "updated_at") return "Updated";
  return field;
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** Extracts leading YYYY-MM-DD from a date/datetime/range string. */
function leadingIsoDate(raw: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(raw.trim());
  return m ? m[1] : null;
}

export function isDateLikeColumn(col: string, field: FormField | undefined): boolean {
  if (field && (field.widget === "date" || field.widget === "datetime")) return true;
  const low = col.trim().toLowerCase();
  return low === "updated_at" || low === "created_at" || /(^|_|\s)(date|due|day|start|end|when|week)($|_|\s)/.test(low);
}

/** Returns a chronological sort key + display label for a date string under day/week/month bucketing. */
export function dateBucketForValue(
  raw: string,
  bucket: DateGroupBucket,
): { sortKey: string; label: string } | null {
  const iso = leadingIsoDate(raw);
  if (!iso) return null;
  if (bucket === "day") {
    return { sortKey: iso, label: iso };
  }
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return null;
  if (bucket === "month") {
    const key = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;
    return { sortKey: key, label: `${LONG_MONTHS[m - 1] ?? ""} ${y}`.trim() };
  }
  // Week (Sun–Sat, matching CalendarView week mode)
  const dt = new Date(y, m - 1, d);
  const sundayIso = shiftIsoDay(iso, -dt.getDay()).iso;
  const satIso = shiftIsoDay(sundayIso, 6).iso;
  const [, sm, sd] = sundayIso.split("-").map(Number);
  const [ey, em, ed] = satIso.split("-").map(Number);
  const startLabel = `${SHORT_MONTHS[(sm || 1) - 1]} ${sd}`;
  const endLabel =
    sm === em ? `${ed}, ${ey}` : `${SHORT_MONTHS[(em || 1) - 1]} ${ed}, ${ey}`;
  return {
    sortKey: sundayIso,
    label: `Week of ${startLabel} – ${endLabel}`,
  };
}

export type ExtendedColumnSummaryAgg =
  | ColumnSummaryAgg
  | "median"
  | "range"
  | "unchecked"
  | "pct_unchecked"
  | "earliest"
  | "latest"
  | "date_range";

export type ExtendedTimelineZoom = "day" | "week" | "month" | "quarter" | "year";
export type ExtendedCardSize = "sm" | "md" | "lg";
export type CardPreviewSource = "cover" | "body" | "image_prop" | "none";

export interface ExtendedSavedBaseView extends Omit<SavedBaseView, "cardSize" | "timelineZoom"> {
  cardSize?: ExtendedCardSize;
  timelineZoom?: ExtendedTimelineZoom;
  boardHideEmpty?: boolean;
  boardColorColumns?: boolean;
  boardShowCover?: boolean;
  boardColOrder?: string[];
  cardPreviewSource?: CardPreviewSource;
  cardImageField?: string;
  cardFitImage?: boolean;
  groupSortDir?: "manual" | "asc" | "desc";
  groupHideEmpty?: boolean;
}

export interface TableRangeSelection {
  r0: number;
  c0: number;
  r1: number;
  c1: number;
}

/** Formats a rectangular table cell range as TSV using formatted field values. */
export function formatTableRangeTsv(
  rows: readonly TrackrNode[],
  visibleCols: readonly string[],
  range: TableRangeSelection,
  readCell: (node: TrackrNode, col: string) => string,
): string {
  const minR = Math.min(range.r0, range.r1);
  const maxR = Math.max(range.r0, range.r1);
  const minC = Math.min(range.c0, range.c1);
  const maxC = Math.max(range.c0, range.c1);
  const lines: string[] = [];
  for (let r = minR; r <= maxR; r++) {
    const node = rows[r];
    if (!node) continue;
    const cells: string[] = [];
    for (let c = minC; c <= maxC; c++) {
      const text = c === 0 ? node.title : visibleCols[c - 1] ? readCell(node, visibleCols[c - 1]) : "";
      cells.push(text.replace(/\t/g, " ").replace(/\r?\n/g, " "));
    }
    lines.push(cells.join("\t"));
  }
  return lines.join("\n");
}

export interface GroupNodesOptions {
  sortDir?: "manual" | "asc" | "desc";
  hideEmpty?: boolean;
}

// Buckets nodes by a column's value. With choices, groups follow the choice
// order (unless sortDir overrides it); otherwise they sort by label with
// "Unassigned" last. Empty groups are dropped unless hideEmpty is false.
export function groupNodesByValue(
  nodes: TrackrNode[],
  choices: string[] | undefined,
  getValue: (node: TrackrNode) => string,
  dateBucket?: DateGroupBucket,
  options?: GroupNodesOptions,
): [string, TrackrNode[]][] {
  const sortDir = options?.sortDir ?? "manual";
  const hideEmpty = options?.hideEmpty !== false;

  if (dateBucket && dateBucket !== "day") {
    const byKey = new Map<string, { sortKey: string; label: string; list: TrackrNode[] }>();
    for (const n of nodes) {
      const val = getValue(n).trim();
      const b = val ? dateBucketForValue(val, dateBucket) : null;
      const sortKey = b ? b.sortKey : "";
      const label = b ? b.label : val || UNASSIGNED_GROUP;
      const mapKey = b ? `d:${sortKey}` : `s:${label}`;
      let entry = byKey.get(mapKey);
      if (!entry) {
        entry = { sortKey, label, list: [] };
        byKey.set(mapKey, entry);
      }
      entry.list.push(n);
    }
    const entries = Array.from(byKey.values()).filter((e) => !hideEmpty || e.list.length > 0);
    const mult = sortDir === "asc" ? 1 : -1;
    entries.sort((a, b) => {
      if (a.label === UNASSIGNED_GROUP) return 1;
      if (b.label === UNASSIGNED_GROUP) return -1;
      if (a.sortKey && b.sortKey) return a.sortKey.localeCompare(b.sortKey) * mult;
      if (a.sortKey) return -1;
      if (b.sortKey) return 1;
      return a.label.localeCompare(b.label) * (sortDir === "desc" ? -1 : 1);
    });
    return entries.map((e) => [e.label, e.list]);
  }

  const buckets = new Map<string, TrackrNode[]>();
  if (choices?.length) {
    for (const ch of choices) buckets.set(ch, []);
  }
  for (const n of nodes) {
    const val = getValue(n).trim();
    const key = val || UNASSIGNED_GROUP;
    const list = buckets.get(key) ?? [];
    list.push(n);
    buckets.set(key, list);
  }
  const entries = Array.from(buckets.entries()).filter(([, list]) => !hideEmpty || list.length > 0);
  if (sortDir === "asc" || sortDir === "desc" || !choices?.length) {
    const mult = sortDir === "desc" ? -1 : 1;
    entries.sort(([a], [b]) => {
      if (a === UNASSIGNED_GROUP) return 1;
      if (b === UNASSIGNED_GROUP) return -1;
      return NATURAL_COLLATOR.compare(a, b) * mult;
    });
  }
  return entries;
}

function parseDateEdgesFromRaw(raw: string): { startIso: string; endIso: string; startMs: number; endMs: number } | null {
  const s = raw.trim();
  if (!s) return null;
  const m = s.match(
    /^(\d{4}-\d{2}-\d{2})(?:[^\n]*?(?:->|→|\.\.|\/)\s*(\d{4}-\d{2}-\d{2}))?/,
  );
  if (!m) return null;
  const startIso = m[1];
  const endIso = m[2] && m[2] >= startIso ? m[2] : startIso;
  const [sy, sm, sd] = startIso.split("-").map(Number);
  const [ey, em, ed] = endIso.split("-").map(Number);
  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  return { startIso, endIso, startMs, endMs };
}

function formatAggNum(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

// The text shown in a table column's summary footer.
export function summarizeColumn(
  rows: TrackrNode[],
  col: string,
  agg: ColumnSummaryAgg | ExtendedColumnSummaryAgg,
  getValue: (node: TrackrNode) => string,
): string {
  if (agg === "none") return "";
  if (agg === "count") return `${rows.length}`;
  const vals = rows.map((n) => getValue(n).trim());
  if (agg === "filled") return `${vals.filter((v) => v !== "").length} filled`;
  if (agg === "empty") return `${vals.filter((v) => v === "").length} empty`;
  if (agg === "pct_filled") {
    const filledCount = vals.filter((v) => v !== "").length;
    const pct = rows.length > 0 ? Math.round((filledCount / rows.length) * 100) : 0;
    return `${pct}% filled`;
  }
  if (agg === "unique") {
    const uniq = new Set(vals.filter((v) => v !== "")).size;
    return `${uniq} unique`;
  }
  if (agg === "checked" || agg === "pct_checked" || agg === "unchecked" || agg === "pct_unchecked") {
    const checked = rows.filter(
      (n) => n.props[col] === true || String(n.props[col] ?? "").toLowerCase() === "true",
    ).length;
    const unchecked = rows.length - checked;
    if (agg === "checked") return `${checked}/${rows.length} ✓`;
    if (agg === "unchecked") return `${unchecked}/${rows.length} ☐`;
    if (agg === "pct_checked") {
      const pct = rows.length > 0 ? Math.round((checked / rows.length) * 100) : 0;
      return `${pct}% ✓`;
    }
    const pctUn = rows.length > 0 ? Math.round((unchecked / rows.length) * 100) : 0;
    return `${pctUn}% ☐`;
  }
  if (agg === "earliest" || agg === "latest" || agg === "date_range") {
    let minStart: { ms: number; iso: string } | null = null;
    let maxEnd: { ms: number; iso: string } | null = null;
    for (const v of vals) {
      const d = parseDateEdgesFromRaw(v);
      if (!d) continue;
      if (!minStart || d.startMs < minStart.ms) minStart = { ms: d.startMs, iso: d.startIso };
      if (!maxEnd || d.endMs > maxEnd.ms) maxEnd = { ms: d.endMs, iso: d.endIso };
    }
    if (!minStart || !maxEnd) return "—";
    if (agg === "earliest") return `Earliest ${minStart.iso}`;
    if (agg === "latest") return `Latest ${maxEnd.iso}`;
    const spanDays = Math.round((maxEnd.ms - minStart.ms) / 86400000);
    return `${spanDays}d`;
  }
  // Blank cells are skipped: Number("") is 0, which would drag Avg and Min down.
  const nums = vals
    .map((v) => parseSummaryNumber(v))
    .filter((n) => Number.isFinite(n));
  if (nums.length === 0) return "—";
  if (agg === "sum") {
    const s = nums.reduce((a, b) => a + b, 0);
    return `Sum ${Number.isInteger(s) ? s : s.toFixed(2)}`;
  }
  if (agg === "avg") {
    const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
    return `Avg ${avg.toFixed(1)}`;
  }
  if (agg === "min") return `Min ${Math.min(...nums)}`;
  if (agg === "max") return `Max ${Math.max(...nums)}`;
  if (agg === "median") {
    const sorted = [...nums].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const med = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    return `Med ${formatAggNum(med)}`;
  }
  if (agg === "range") {
    const span = Math.max(...nums) - Math.min(...nums);
    return `Range ${formatAggNum(span)}`;
  }
  return "";
}

// Splits pasted text into item titles, dropping list bullets, checkboxes and
// numbering, and blank lines.
export function pastedListItems(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) =>
      line
        .trim()
        .replace(/^[-*•]\s*(\[[ xX]\]\s*)?/, "")
        .replace(/^\d+[.)]\s+/, "")
        .trim(),
    )
    .filter(Boolean);
}

export interface VirtualRowWindow {
  items: TrackrNode[];
  topPad: number;
  bottomPad: number;
}

export interface VirtualSliceWindow<T> {
  items: T[];
  topPad: number;
  bottomPad: number;
}

export type GroupedTableItem =
  | { kind: "group"; groupLabel: string; count: number; firstNode: TrackrNode | undefined }
  | { kind: "row"; node: TrackrNode };

// Tables with this many or more rows render only a window of them.
export const VIRTUAL_TABLE_MIN_ROWS = 120;

export function flattenGroupedTableItems(
  groups: readonly [string, TrackrNode[]][],
  collapsedGroups: Readonly<Record<string, boolean>>,
): GroupedTableItem[] {
  const out: GroupedTableItem[] = [];
  for (const [groupLabel, groupNodes] of groups) {
    out.push({ kind: "group", groupLabel, count: groupNodes.length, firstNode: groupNodes[0] });
    if (!collapsedGroups[groupLabel]) {
      for (const node of groupNodes) {
        out.push({ kind: "row", node });
      }
    }
  }
  return out;
}

/** Returns the index of the focused item in a virtualized list, or -1 if none. */
export function findFocusedIndex<T>(
  items: readonly T[],
  focusedNodeId: number | null | undefined,
  isRowFocused: (id: number) => boolean,
  getId: (item: T) => number | null,
): number {
  if (focusedNodeId !== undefined) {
    if (focusedNodeId === null) return -1;
    return items.findIndex((item) => getId(item) === focusedNodeId);
  }
  return items.findIndex((item) => {
    const id = getId(item);
    return id !== null && isRowFocused(id);
  });
}

// Generic row windowing helper shared by flat/grouped tables, lists, trees, cards, and board columns.
export function virtualSliceWindow<T>(
  rows: T[],
  viewportHeight: number,
  scrollTop: number,
  focusIndex: number,
  minRows = VIRTUAL_TABLE_MIN_ROWS,
  rowH = 40,
  itemsPerRow = 1,
): VirtualSliceWindow<T> {
  if (rows.length < minRows) {
    return { items: rows, topPad: 0, bottomPad: 0 };
  }
  const cols = Math.max(1, Math.floor(itemsPerRow));
  const totalVisualRows = Math.ceil(rows.length / cols);
  const overscanRows = cols > 1 ? 4 : 20;
  const windowRows = Math.max(
    cols > 1 ? 12 : 64,
    Math.ceil(viewportHeight / Math.max(16, rowH)) + overscanRows * 2,
  );
  const maxStartRow = Math.max(0, totalVisualRows - windowRows);
  let startRow = Math.min(maxStartRow, Math.max(0, Math.floor(scrollTop / Math.max(16, rowH)) - overscanRows));
  let endRow = Math.min(totalVisualRows, startRow + windowRows);
  if (focusIndex >= 0) {
    const focusRow = Math.floor(focusIndex / cols);
    if (focusRow < startRow || focusRow >= endRow) {
      startRow = Math.min(maxStartRow, Math.max(0, focusRow - overscanRows));
      endRow = Math.min(totalVisualRows, startRow + windowRows);
    }
  }
  const start = startRow * cols;
  const end = Math.min(rows.length, endRow * cols);
  return {
    items: rows.slice(start, end),
    topPad: startRow * rowH,
    bottomPad: Math.max(0, (totalVisualRows - endRow) * rowH),
  };
}

const ROW_INDEX_BY_ID_CACHE = new WeakMap<readonly TrackrNode[], Map<number, number>>();
const GROUPED_ROW_INDEX_BY_ID_CACHE = new WeakMap<readonly GroupedTableItem[], Map<number, number>>();

/** Cached O(1) node-ID -> row-index map keyed by the rows array reference. */
export function getRowIndexById(rows: readonly TrackrNode[]): Map<number, number> {
  let map = ROW_INDEX_BY_ID_CACHE.get(rows);
  if (!map) {
    map = new Map<number, number>();
    for (let i = 0; i < rows.length; i++) {
      const id = rows[i].id;
      if (!map.has(id)) map.set(id, i);
    }
    ROW_INDEX_BY_ID_CACHE.set(rows, map);
  }
  return map;
}

/** Cached O(1) node-ID -> item-index map for flattened grouped table items. */
export function getGroupedRowIndexById(items: readonly GroupedTableItem[]): Map<number, number> {
  let map = GROUPED_ROW_INDEX_BY_ID_CACHE.get(items);
  if (!map) {
    map = new Map<number, number>();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.kind === "row" && !map.has(it.node.id)) {
        map.set(it.node.id, i);
      }
    }
    GROUPED_ROW_INDEX_BY_ID_CACHE.set(items, map);
  }
  return map;
}

// The rows of a long table to render, given how far it is scrolled, with
// padding heights standing in for the rest. The focused row is always kept
// in the window via O(1) cached ID-to-index lookup (or caller-supplied focusedIndex).
export function virtualRowWindow(
  rows: TrackrNode[],
  viewportHeight: number,
  scrollTop: number,
  focusedId: number | null,
  focusedIndex?: number,
): VirtualRowWindow {
  if (rows.length <= VIRTUAL_TABLE_MIN_ROWS) {
    return { items: rows, topPad: 0, bottomPad: 0 };
  }
  const focusIdx =
    focusedIndex !== undefined
      ? focusedIndex
      : focusedId !== null
        ? (getRowIndexById(rows).get(focusedId) ?? -1)
        : -1;
  return virtualSliceWindow(rows, viewportHeight, scrollTop, focusIdx, VIRTUAL_TABLE_MIN_ROWS + 1);
}

// Windowing helper for grouped tables with O(1) focused-row lookup per scroll tick.
export function virtualGroupedRowWindow(
  items: GroupedTableItem[],
  viewportHeight: number,
  scrollTop: number,
  focusedId: number | null,
  focusedIndex?: number,
): VirtualSliceWindow<GroupedTableItem> {
  if (items.length < VIRTUAL_TABLE_MIN_ROWS) {
    return { items, topPad: 0, bottomPad: 0 };
  }
  const focusIdx =
    focusedIndex !== undefined
      ? focusedIndex
      : focusedId !== null
        ? (getGroupedRowIndexById(items).get(focusedId) ?? -1)
        : -1;
  return virtualSliceWindow(items, viewportHeight, scrollTop, focusIdx, VIRTUAL_TABLE_MIN_ROWS);
}

// Built-in columns (page, collection, view, ...) are not properties: nothing to prefill.
const BUILTIN_COLUMNS = new Set(["title", "view", "updated_at", "page", "collection"]);

// The props a new item gets when added from a view, so it shows up in that
// view: field defaults, "is" filter values, the group it was added in (the
// stored value, e.g. a relation's target id) and the focused calendar day.
export function inferQuickAddProps(input: {
  fields: FormField[];
  fieldByCol: (col: string) => FormField | undefined;
  view: SavedBaseView;
  groupValue?: string;
  calendarDate?: string | null;
  defaultDateField: string;
  today: string;
  currentUsername?: string;
  hostNode?: FilterHostContext | null;
}): Record<string, PropValue> {
  const { fields, fieldByCol, view, groupValue, today, currentUsername = "", hostNode = null } = input;
  const out: Record<string, PropValue> = {};

  for (const f of fields) {
    if (isComputedField(f)) continue;
    if (f.widget === "checkbox") {
      if (parseCheckboxValue(f.default)) out[f.name] = true;
    } else if (f.default && f.default.trim()) {
      out[f.name] =
        f.widget === "date" && f.default.trim().toLowerCase() === "today"
          ? today
          : f.widget === "number" && !Number.isNaN(Number(f.default))
            ? Number(f.default)
            : f.default;
    }
  }

  const enabledFilters = (view.filters ?? []).filter((flt) => !flt.disabled && flt.field);
  const hasOrBranch = enabledFilters.some((flt, idx) => idx > 0 && flt.join === "or");
  if (!hasOrBranch) {
    for (const flt of enabledFilters) {
      if (BUILTIN_COLUMNS.has(flt.field)) continue;
      const fld = fieldByCol(flt.field);
      if (fld && isComputedField(fld)) continue;
      if (flt.op === "is" && flt.value.trim()) {
        if (isSelfFilterToken(flt.value)) {
          if (hostNode) {
            out[flt.field] = fld && relationTargetOf(fld) ? String(hostNode.id) : hostNode.title;
          }
          continue;
        }
        const resolved = resolveFilterValue(flt.value, currentUsername, hostNode).trim();
        if (!resolved) continue;
        if (fld?.widget === "checkbox") {
          out[flt.field] = resolved.toLowerCase() === "true" || resolved.toLowerCase() === "yes";
        } else if (fld?.widget === "number" && !Number.isNaN(Number(resolved))) {
          out[flt.field] = Number(resolved);
        } else {
          out[flt.field] = resolved;
        }
      } else if (
        (flt.op === "is_today" || flt.op === "is_today_or_overdue") &&
        isDateLikeColumn(flt.field, fld)
      ) {
        out[flt.field] = today;
      }
    }
  }

  const grpKey = view.groupBy;
  if (grpKey && !BUILTIN_COLUMNS.has(grpKey)) {
    const grpFld = fieldByCol(grpKey);
    if ((!grpFld || !isComputedField(grpFld)) && groupValue && groupValue !== UNASSIGNED_GROUP && groupValue !== "(Empty)") {
      out[grpKey] =
        grpFld?.widget === "checkbox"
          ? parseCheckboxValue(groupValue)
          : grpFld?.widget === "number" && !Number.isNaN(Number(groupValue))
            ? Number(groupValue)
            : groupValue;
    }
  }

  if (view.type === "calendar") {
    const df = view.dateField || input.defaultDateField;
    if (input.calendarDate && df !== "updated_at") out[df] = input.calendarDate;
  }
  return out;
}

// Drops blank values and coerces number fields.
export function cleanQuickAddProps(
  base: Record<string, PropValue>,
  fieldByCol: (col: string) => FormField | undefined,
): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined || v === null || v === "") continue;
    const fld = fieldByCol(k);
    if (fld?.widget === "checkbox") {
      out[k] = parseCheckboxValue(v);
    } else if (fld?.widget === "number") {
      const num = Number(v);
      if (!Number.isNaN(num)) out[k] = num;
    } else {
      out[k] = v;
    }
  }
  return out;
}

function renameKeys<T>(rec: Record<string, T> | undefined, from: string, to: string): Record<string, T> | undefined {
  if (!rec || !(from in rec)) return rec;
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(rec)) out[k === from ? to : k] = v;
  return out;
}

// Points every saved-view setting that names a property at its new name.
export function renameFieldInViews(views: SavedBaseView[], from: string, to: string): SavedBaseView[] {
  const swap = (c: string) => (c === from ? to : c);
  return views.map((v) => {
    const copy: SavedBaseView = { ...v };
    if (copy.hiddenCols) copy.hiddenCols = copy.hiddenCols.map(swap);
    if (copy.colOrder) copy.colOrder = copy.colOrder.map(swap);
    if (copy.sorts) copy.sorts = copy.sorts.map((r) => (r.field === from ? { ...r, field: to } : r));
    copy.colWidths = renameKeys(copy.colWidths, from, to);
    copy.colSummaries = renameKeys(copy.colSummaries, from, to);
    if (copy.sortField === from) copy.sortField = to;
    if (copy.groupBy === from) copy.groupBy = to;
    if (copy.boardSwimlaneBy === from) copy.boardSwimlaneBy = to;
    if (copy.tableSubItemField === from) copy.tableSubItemField = to;
    if (copy.timelineDependencyField === from) copy.timelineDependencyField = to;
    if (copy.dateField === from) copy.dateField = to;
    if (copy.startDateField === from) copy.startDateField = to;
    if (copy.endDateField === from) copy.endDateField = to;
    if (copy.calendarSummaryCol === from) copy.calendarSummaryCol = to;
    if (copy.chronicleDateField === from) copy.chronicleDateField = to;
    if (copy.chronicleLabelField === from) copy.chronicleLabelField = to;
    if (copy.chronicleEraField === from) copy.chronicleEraField = to;
    if (copy.chronicleSummaryField === from) copy.chronicleSummaryField = to;
    if (copy.atlasXField === from) copy.atlasXField = to;
    if (copy.atlasYField === from) copy.atlasYField = to;
    if (copy.atlasColorField === from) copy.atlasColorField = to;
    if (copy.atlasLodField === from) copy.atlasLodField = to;
    if (copy.matrixRowField === from) copy.matrixRowField = to;
    if (copy.matrixColField === from) copy.matrixColField = to;
    if (copy.matrixValueField === from) copy.matrixValueField = to;
    if (copy.heatmapDateField === from) copy.heatmapDateField = to;
    if (copy.heatmapValueField === from) copy.heatmapValueField = to;
    if (copy.treeParentField === from) copy.treeParentField = to;
    if (copy.graphEdgeField === from) copy.graphEdgeField = to;
    if (copy.graphColorField === from) copy.graphColorField = to;
    if (copy.lightboxImageField === from) copy.lightboxImageField = to;
    if (copy.chartGroupBy === from) copy.chartGroupBy = to;
    if (copy.chartSplitBy === from) copy.chartSplitBy = to;
    if (copy.chartValueField === from) copy.chartValueField = to;
    if (Array.isArray(copy.filters)) {
      copy.filters = copy.filters.map((f) => (f.field === from ? { ...f, field: to } : f));
    }
    if (Array.isArray(copy.highlightRules)) {
      copy.highlightRules = copy.highlightRules.map((r) => (r.field === from ? { ...r, field: to } : r));
    }
    const ext = copy as SavedBaseView & { cardImageField?: string };
    if (ext.cardImageField === from) ext.cardImageField = to;
    return copy;
  });
}

// Drops every saved-view setting that names a deleted property.
export function removeFieldFromViews(views: SavedBaseView[], name: string): SavedBaseView[] {
  return views.map((v) => {
    const copy: SavedBaseView = { ...v };
    if (copy.hiddenCols) copy.hiddenCols = copy.hiddenCols.filter((c) => c !== name);
    if (copy.colOrder) copy.colOrder = copy.colOrder.filter((c) => c !== name);
    if (copy.sorts) copy.sorts = copy.sorts.filter((r) => r.field !== name);
    if (copy.colWidths && name in copy.colWidths) {
      const { [name]: _w, ...rest } = copy.colWidths;
      copy.colWidths = rest;
    }
    if (copy.colSummaries && name in copy.colSummaries) {
      const { [name]: _s, ...rest } = copy.colSummaries;
      copy.colSummaries = rest;
    }
    if (copy.sortField === name) {
      const first = copy.sorts?.[0];
      copy.sortField = first ? first.field : "title";
      if (first) copy.sortDir = first.dir;
    }
    if (copy.groupBy === name) delete copy.groupBy;
    if (copy.boardSwimlaneBy === name) delete copy.boardSwimlaneBy;
    if (copy.tableSubItemField === name) delete copy.tableSubItemField;
    if (copy.timelineDependencyField === name) delete copy.timelineDependencyField;
    if (copy.dateField === name) delete copy.dateField;
    if (copy.startDateField === name) delete copy.startDateField;
    if (copy.endDateField === name) delete copy.endDateField;
    if (copy.calendarSummaryCol === name) delete copy.calendarSummaryCol;
    if (copy.chronicleDateField === name) delete copy.chronicleDateField;
    if (copy.chronicleLabelField === name) delete copy.chronicleLabelField;
    if (copy.chronicleEraField === name) delete copy.chronicleEraField;
    if (copy.chronicleSummaryField === name) delete copy.chronicleSummaryField;
    if (copy.atlasXField === name) delete copy.atlasXField;
    if (copy.atlasYField === name) delete copy.atlasYField;
    if (copy.atlasColorField === name) delete copy.atlasColorField;
    if (copy.atlasLodField === name) delete copy.atlasLodField;
    if (copy.matrixRowField === name) delete copy.matrixRowField;
    if (copy.matrixColField === name) delete copy.matrixColField;
    if (copy.matrixValueField === name) delete copy.matrixValueField;
    if (copy.heatmapDateField === name) delete copy.heatmapDateField;
    if (copy.heatmapValueField === name) delete copy.heatmapValueField;
    if (copy.treeParentField === name) delete copy.treeParentField;
    if (copy.graphEdgeField === name) delete copy.graphEdgeField;
    if (copy.graphColorField === name) delete copy.graphColorField;
    if (copy.lightboxImageField === name) delete copy.lightboxImageField;
    if (copy.chartGroupBy === name) delete copy.chartGroupBy;
    if (copy.chartSplitBy === name) delete copy.chartSplitBy;
    if (copy.chartValueField === name) delete copy.chartValueField;
    if (Array.isArray(copy.filters)) copy.filters = copy.filters.filter((f) => f.field !== name);
    if (Array.isArray(copy.highlightRules)) {
      copy.highlightRules = copy.highlightRules.filter((r) => r.field !== name);
    }
    const ext = copy as SavedBaseView & { cardImageField?: string };
    if (ext.cardImageField === name) delete ext.cardImageField;
    return copy;
  });
}

export interface TableSubItemRow {
  node: TrackrNode;
  depth: number;
  childCount: number;
  doneCount: number;
}

function isRowCompleted(n: TrackrNode): boolean {
  for (const [k, v] of Object.entries(n.props)) {
    const kl = k.toLowerCase();
    if (kl === "done" || kl === "completed" || kl === "complete") {
      return parseCheckboxValue(v);
    }
    if (kl === "status") {
      const sv = String(v ?? "").trim().toLowerCase();
      if (sv === "done" || sv === "completed" || sv === "closed" || sv === "shipped") {
        return true;
      }
    }
  }
  return false;
}

/**
 * Organizes `rows` into an expandable sub-item hierarchy using either `"_parent"` (`node.parent_id`)
 * or a self-relation property field name. Cycle-safe and preserves input row order among siblings.
 */
export function buildTableSubItemTree(
  rows: readonly TrackrNode[],
  subItemField: string,
  expandedIds: ReadonlySet<number>,
): TableSubItemRow[] {
  const rowById = new Map<number, TrackrNode>();
  for (const r of rows) rowById.set(r.id, r);

  const parentOf = (n: TrackrNode): number | null => {
    if (subItemField === "_parent") {
      return n.parent_id !== null && n.parent_id !== n.id && rowById.has(n.parent_id)
        ? n.parent_id
        : null;
    }
    const ids = parseRelationIds(n.props[subItemField]);
    for (const pid of ids) {
      if (pid !== n.id && rowById.has(pid)) return pid;
    }
    return null;
  };

  const childrenByParent = new Map<number, TrackrNode[]>();
  const roots: TrackrNode[] = [];

  for (const r of rows) {
    const pid = parentOf(r);
    if (pid === null) {
      roots.push(r);
    } else {
      let list = childrenByParent.get(pid);
      if (!list) {
        list = [];
        childrenByParent.set(pid, list);
      }
      list.push(r);
    }
  }

  const out: TableSubItemRow[] = [];
  const emitted = new Set<number>();

  // Mark every node reachable from at least one root so collapsed descendants aren't mistaken for cycles.
  const reachable = new Set<number>();
  const markReachable = (id: number) => {
    if (reachable.has(id)) return;
    reachable.add(id);
    for (const kid of childrenByParent.get(id) ?? []) markReachable(kid.id);
  };
  for (const root of roots) markReachable(root.id);

  const visit = (node: TrackrNode, depth: number) => {
    if (emitted.has(node.id) || depth > 6) return;
    emitted.add(node.id);
    const kids = childrenByParent.get(node.id) ?? [];
    const doneCount = kids.filter(isRowCompleted).length;
    out.push({ node, depth, childCount: kids.length, doneCount });
    if (kids.length > 0 && expandedIds.has(node.id)) {
      for (const kid of kids) visit(kid, depth + 1);
    }
  };

  for (const root of roots) visit(root, 0);
  // Break any pure disconnected cycles so no visible row is ever lost
  for (const r of rows) {
    if (!reachable.has(r.id) && !emitted.has(r.id)) {
      markReachable(r.id);
      visit(r, 0);
    }
  }
  return out;
}

export interface TabularPasteRow {
  title: string;
  props: Record<string, string>;
}

const TITLE_HEADER_NAMES = new Set(["title", "name", "item", "page", "task", "summary"]);

/**
 * Parses tab-separated (spreadsheet / TSV) paste text into structured rows with
 * title + column properties. Auto-detects an optional header row matching visible
 * or schema column names; otherwise maps col 0 -> title and col 1..N -> visibleCols.
 */
export function parseTabularPaste(
  raw: string,
  visibleCols: readonly string[],
  allCols: readonly string[] = visibleCols,
): TabularPasteRow[] | null {
  if (!raw.includes("\t")) return null;
  const rawLines = raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((l) => l.trim().length > 0);
  if (rawLines.length === 0) return null;

  const grid = rawLines.map((line) => line.split("\t").map((cell) => cell.trim()));
  if (!grid.some((r) => r.length >= 2)) return null;

  const colLookup = new Map<string, string>();
  for (const c of allCols) colLookup.set(c.toLowerCase(), c);
  for (const c of visibleCols) colLookup.set(c.toLowerCase(), c);

  let startRow = 0;
  let titleIdx = 0;
  let colMap: Array<string | null> = [];

  // Check if first row looks like a header row (when 2+ rows pasted)
  if (grid.length >= 2) {
    const first = grid[0];
    let matchedCols = 0;
    let foundTitleIdx = -1;
    const candidateMap: Array<string | null> = first.map((cell, idx) => {
      const low = cell.toLowerCase();
      if (foundTitleIdx < 0 && TITLE_HEADER_NAMES.has(low)) {
        foundTitleIdx = idx;
        matchedCols++;
        return "__TITLE__";
      }
      const hit = colLookup.get(low);
      if (hit) {
        matchedCols++;
        return hit;
      }
      return null;
    });
    if (matchedCols >= 2 || (foundTitleIdx >= 0 && matchedCols >= 1 && first.length >= 2)) {
      startRow = 1;
      titleIdx = foundTitleIdx >= 0 ? foundTitleIdx : 0;
      colMap = candidateMap;
    }
  }

  if (colMap.length === 0) {
    titleIdx = 0;
    const editableCols = visibleCols.filter((c) => c !== "page" && c !== "collection" && c !== "view");
    colMap = ["__TITLE__", ...editableCols];
  }

  const out: TabularPasteRow[] = [];
  for (let r = startRow; r < grid.length; r++) {
    const cells = grid[r];
    const title = (cells[titleIdx] ?? "").trim();
    if (!title) continue;
    const props: Record<string, string> = {};
    for (let c = 0; c < cells.length; c++) {
      if (c === titleIdx) continue;
      const targetCol = colMap[c];
      const val = (cells[c] ?? "").trim();
      if (targetCol && targetCol !== "__TITLE__" && val) {
        props[targetCol] = val;
      }
    }
    out.push({ title, props });
  }

  return out.length > 0 ? out : null;
}

/** Computes the next multi-select property value for bulk Replace / Add / Remove operations. */
export function applyMultiSelectBulkMode(
  currentRaw: PropValue | undefined,
  chosenVal: string,
  mode: "replace" | "add" | "remove",
  dcfType?: string,
): string {
  if (chosenVal === "__TRACKR_CLEAR__") return "";
  const chosenItems = parseMultiValue(chosenVal);
  if (mode === "replace") {
    return formatMultiValue(chosenItems, dcfType);
  }
  const existing = parseMultiValue(currentRaw);
  if (mode === "add") {
    const seen = new Set(existing.map((x) => x.toLowerCase()));
    const next = [...existing];
    for (const item of chosenItems) {
      if (!seen.has(item.toLowerCase())) {
        seen.add(item.toLowerCase());
        next.push(item);
      }
    }
    return formatMultiValue(next, dcfType);
  }
  const removeSet = new Set(chosenItems.map((x) => x.toLowerCase()));
  const remaining = existing.filter((x) => !removeSet.has(x.toLowerCase()));
  return formatMultiValue(remaining, dcfType);
}
