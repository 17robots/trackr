import {
  isComputedField,
  parseCheckboxValue,
  type BaseSortRule,
  type ColumnSummaryAgg,
  type DateGroupBucket,
  type FormField,
  type PropValue,
  type SavedBaseView,
  type TrackrNode,
} from "../api";
import { UNASSIGNED_GROUP } from "../collectionEngine";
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
  valueOf: (node: TrackrNode, field: string) => string,
): TrackrNode[] {
  // Schwartzian transform: extract each sort key once per row O(N) instead of O(N log N)
  const decorated = nodes.map((n) => {
    const keys = rules.map((rule) => {
      const raw = valueOf(n, rule.field).trim();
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

// Buckets nodes by a column's value. With choices, groups follow the choice
// order; otherwise they sort by label with "Unassigned" last. Empty groups
// are dropped.
export function groupNodesByValue(
  nodes: TrackrNode[],
  choices: string[] | undefined,
  valueOf: (node: TrackrNode) => string,
  dateBucket?: DateGroupBucket,
): [string, TrackrNode[]][] {
  if (dateBucket && dateBucket !== "day") {
    const byKey = new Map<string, { sortKey: string; label: string; list: TrackrNode[] }>();
    for (const n of nodes) {
      const val = valueOf(n).trim();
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
    const entries = Array.from(byKey.values()).filter((e) => e.list.length > 0);
    entries.sort((a, b) => {
      if (a.label === UNASSIGNED_GROUP) return 1;
      if (b.label === UNASSIGNED_GROUP) return -1;
      if (a.sortKey && b.sortKey) return b.sortKey.localeCompare(a.sortKey); // most recent week/month first
      if (a.sortKey) return -1;
      if (b.sortKey) return 1;
      return a.label.localeCompare(b.label);
    });
    return entries.map((e) => [e.label, e.list]);
  }

  const buckets = new Map<string, TrackrNode[]>();
  if (choices?.length) {
    for (const ch of choices) buckets.set(ch, []);
  }
  for (const n of nodes) {
    const val = valueOf(n).trim();
    const key = val || UNASSIGNED_GROUP;
    const list = buckets.get(key) ?? [];
    list.push(n);
    buckets.set(key, list);
  }
  const entries = Array.from(buckets.entries()).filter(([, list]) => list.length > 0);
  if (!choices?.length) {
    entries.sort(([a], [b]) => {
      if (a === UNASSIGNED_GROUP) return 1;
      if (b === UNASSIGNED_GROUP) return -1;
      return a.localeCompare(b);
    });
  }
  return entries;
}

// The text shown in a table column's summary footer.
export function summarizeColumn(
  rows: TrackrNode[],
  col: string,
  agg: ColumnSummaryAgg,
  valueOf: (node: TrackrNode) => string,
): string {
  if (agg === "none") return "";
  if (agg === "count") return `${rows.length}`;
  const vals = rows.map((n) => valueOf(n).trim());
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
  if (agg === "checked" || agg === "pct_checked") {
    const checked = rows.filter(
      (n) => n.props[col] === true || String(n.props[col] ?? "").toLowerCase() === "true",
    ).length;
    if (agg === "checked") return `${checked}/${rows.length} ✓`;
    const pct = rows.length > 0 ? Math.round((checked / rows.length) * 100) : 0;
    return `${pct}% ✓`;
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

// The rows of a long table to render, given how far it is scrolled, with
// padding heights standing in for the rest. The focused row is always kept
// in the window.
export function virtualRowWindow(
  rows: TrackrNode[],
  viewportHeight: number,
  scrollTop: number,
  focusedId: number | null,
): VirtualRowWindow {
  if (rows.length <= VIRTUAL_TABLE_MIN_ROWS) {
    return { items: rows, topPad: 0, bottomPad: 0 };
  }
  const focusIdx = focusedId !== null ? rows.findIndex((r) => r.id === focusedId) : -1;
  return virtualSliceWindow(rows, viewportHeight, scrollTop, focusIdx, VIRTUAL_TABLE_MIN_ROWS + 1);
}

// Built-in columns (page, view, ...) are not properties: nothing to prefill.
const BUILTIN_COLUMNS = new Set(["title", "view", "updated_at", "page"]);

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
}): Record<string, PropValue> {
  const { fields, fieldByCol, view, groupValue, today } = input;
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

  for (const flt of view.filters ?? []) {
    if (flt.disabled || !flt.field || BUILTIN_COLUMNS.has(flt.field)) continue;
    const fld = fieldByCol(flt.field);
    if (fld && isComputedField(fld)) continue;
    if (flt.op === "is" && flt.value.trim()) {
      if (fld?.widget === "checkbox") {
        out[flt.field] = flt.value.trim().toLowerCase() === "true";
      } else if (fld?.widget === "number" && !Number.isNaN(Number(flt.value))) {
        out[flt.field] = Number(flt.value);
      } else {
        out[flt.field] = flt.value;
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
    if (copy.dateField === from) copy.dateField = to;
    if (copy.startDateField === from) copy.startDateField = to;
    if (copy.endDateField === from) copy.endDateField = to;
    if (copy.chartGroupBy === from) copy.chartGroupBy = to;
    if (copy.chartSplitBy === from) copy.chartSplitBy = to;
    if (copy.chartValueField === from) copy.chartValueField = to;
    if (Array.isArray(copy.filters)) {
      copy.filters = copy.filters.map((f) => (f.field === from ? { ...f, field: to } : f));
    }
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
    if (copy.dateField === name) delete copy.dateField;
    if (copy.startDateField === name) delete copy.startDateField;
    if (copy.endDateField === name) delete copy.endDateField;
    if (copy.chartGroupBy === name) delete copy.chartGroupBy;
    if (copy.chartSplitBy === name) delete copy.chartSplitBy;
    if (copy.chartValueField === name) delete copy.chartValueField;
    if (Array.isArray(copy.filters)) copy.filters = copy.filters.filter((f) => f.field !== name);
    return copy;
  });
}
