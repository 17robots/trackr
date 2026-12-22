// Filter evaluator and KPI/Query dashboard engines for Trackr Mobile.
// Ported from web/src/filterEval.ts and web/src/dashboard/dashboardEngine.ts.

import {
  isBackingList,
  isTemplateNode,
  isTrashedNode,
  pageViewOf,
  type BaseFilter,
  type BaseFilterOp,
  type PageView,
  type TrackrNode,
} from "./types";

export const PAGE_VIEW_LABELS: Record<PageView, string> = {
  text: "Page",
  canvas: "Canvas",
  collection: "Collection",
};

export type FilterUnit = "minute" | "hour" | "day" | "week" | "month" | "year";

export interface Amount {
  n: number;
  unit: FilterUnit;
}

export interface FilterClock {
  now: number;
  offset: (at: number) => number;
}

export interface Moment {
  dateOnly: boolean;
  day: number;
  at: number;
}

export interface FilterRowLike {
  field: string;
  op: string;
  value: string;
  disabled?: boolean;
}

const DAY = 86400;

export function systemClock(): FilterClock {
  return {
    now: Math.floor(Date.now() / 1000),
    offset: (at) => -new Date(at * 1000).getTimezoneOffset() * 60,
  };
}

export function daysFromCivil(y: number, m: number, d: number): number {
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

function civil(day: number): { y: number; m: number; d: number } {
  const t = new Date(day * 86400000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

function localSecs(clock: FilterClock, at: number): number {
  return at + clock.offset(at);
}

function instantOfLocal(clock: FilterClock, local: number): number {
  const guess = local - clock.offset(local);
  return local - clock.offset(guess);
}

function dayOfLocal(local: number): number {
  return Math.floor(local / DAY);
}

export function todayOf(clock: FilterClock): number {
  return dayOfLocal(localSecs(clock, clock.now));
}

function localMidnight(clock: FilterClock, day: number): number {
  return instantOfLocal(clock, day * DAY);
}

function unitOf(word: string): FilterUnit | null {
  let w = word.toLowerCase();
  if (w.length > 1 && w.endsWith("s")) w = w.slice(0, -1);
  if (w === "m" || w === "min" || w === "minute") return "minute";
  if (w === "h" || w === "hr" || w === "hour") return "hour";
  if (w === "d" || w === "day") return "day";
  if (w === "w" || w === "wk" || w === "week") return "week";
  if (w === "mo" || w === "mon" || w === "month") return "month";
  if (w === "y" || w === "yr" || w === "year") return "year";
  return null;
}

export function parseAmount(text: string): Amount | null {
  const t = text.trim();
  const m = /^(\d{1,9})(.*)$/.exec(t);
  if (!m) return null;
  const unit = unitOf(m[2].trim());
  if (!unit) return null;
  return { n: Number(m[1]), unit };
}

function daysInMonth(y: number, m: number): number {
  if (m === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  return m === 4 || m === 6 || m === 9 || m === 11 ? 30 : 31;
}

function addMonths(day: number, months: number): number {
  const c = civil(day);
  const total = c.y * 12 + c.m - 1 + months;
  const y = Math.floor(total / 12);
  const m = total - y * 12 + 1;
  return daysFromCivil(y, m, Math.min(c.d, daysInMonth(y, m)));
}

function wholeDays(unit: FilterUnit): boolean {
  return unit === "day" || unit === "week" || unit === "month" || unit === "year";
}

export function shiftDay(day: number, n: number, unit: FilterUnit): number {
  if (unit === "day") return day + n;
  if (unit === "week") return day + n * 7;
  if (unit === "month") return addMonths(day, n);
  if (unit === "year") return addMonths(day, n * 12);
  return day;
}

export function shiftAt(clock: FilterClock, at: number, n: number, unit: FilterUnit): number {
  if (unit === "minute") return at + n * 60;
  if (unit === "hour") return at + n * 3600;
  const local = localSecs(clock, at);
  const day = dayOfLocal(local);
  const tod = local - day * DAY;
  return instantOfLocal(clock, shiftDay(day, n, unit) * DAY + tod);
}

export function parseMoment(text: string, clock: FilterClock): Moment | null {
  const t = text.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
  const day = daysFromCivil(y, mo, d);
  const tm = /^[Tt ](\d{2}):(\d{2})/.exec(t.slice(10));
  if (!tm) return { dateOnly: true, day, at: localMidnight(clock, day) };
  const hour = Number(tm[1]);
  const minute = Number(tm[2]);
  let second = 0;
  let rest = t.slice(16);
  const sm = /^:(\d{2})/.exec(rest);
  if (sm) {
    second = Number(sm[1]);
    rest = rest.slice(3);
  }
  const frac = /^\.\d*/.exec(rest);
  if (frac) rest = rest.slice(frac[0].length);
  if (hour > 23 || minute > 59 || second > 60) return null;
  const wall = day * DAY + hour * 3600 + minute * 60 + second;
  let at: number;
  if (rest === "") at = instantOfLocal(clock, wall);
  else if (rest === "Z" || rest === "z") at = wall;
  else {
    const zm = /^([+-])(\d{2}):(\d{2})$/.exec(rest);
    if (zm) {
      const off = Number(zm[2]) * 3600 + Number(zm[3]) * 60;
      at = wall - (zm[1] === "-" ? -off : off);
    } else {
      if (rest[0] !== " ") return null;
      at = instantOfLocal(clock, wall);
    }
  }
  return { dateOnly: false, day: dayOfLocal(localSecs(clock, at)), at };
}

export function shiftMoment(clock: FilterClock, m: Moment, n: number, unit: FilterUnit): Moment {
  if (m.dateOnly && wholeDays(unit)) {
    const day = shiftDay(m.day, n, unit);
    return { dateOnly: true, day, at: localMidnight(clock, day) };
  }
  const at = shiftAt(clock, m.at, n, unit);
  return { dateOnly: false, day: dayOfLocal(localSecs(clock, at)), at };
}

function wordThen(t: string, word: string): boolean {
  if (t.length < word.length || t.slice(0, word.length).toLowerCase() !== word) return false;
  const next = t[word.length];
  return next === undefined || next === " " || next === "+" || next === "-";
}

export function parseDateExpr(text: string, clock: FilterClock): Moment | null {
  const t = text.trim();
  let base: Moment | null;
  let rest: string;
  if (wordThen(t, "today")) {
    const day = todayOf(clock);
    base = { dateOnly: true, day, at: localMidnight(clock, day) };
    rest = t.slice(5).trim();
  } else if (wordThen(t, "now")) {
    base = { dateOnly: false, day: todayOf(clock), at: clock.now };
    rest = t.slice(3).trim();
  } else {
    let cut = t.length;
    for (let i = 1; i + 1 < t.length; i++) {
      if (t[i] === " " && (t[i + 1] === "+" || t[i + 1] === "-") && parseAmount(t.slice(i + 2))) {
        cut = i;
      }
    }
    base = parseMoment(t.slice(0, cut), clock);
    rest = t.slice(cut).trim();
  }
  if (!base || rest === "") return base;
  if (rest[0] !== "+" && rest[0] !== "-") return null;
  const amt = parseAmount(rest.slice(1));
  if (!amt) return null;
  return shiftMoment(clock, base, rest[0] === "-" ? -amt.n : amt.n, amt.unit);
}

export function canonValue(text: string): string {
  const t = text.trim().toLowerCase();
  if (t === "yes" || t === "true" || t === "checked") return "true";
  if (t === "no" || t === "false" || t === "unchecked") return "false";
  return t;
}

function numberOf(text: string): number | null {
  const t = text.trim().replace(/%$/, "");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const DAY_PREFIX = /^\d{4}-\d{2}-\d{2}/;

export const NO_VALUE_OPS = new Set(["is_empty", "is_not_empty", "is_today", "is_overdue", "this_week"]);
export const AMOUNT_OPS = new Set(["ago_more", "within_last", "within_next", "unchanged_for"]);
export const DATE_EXPR_OPS = new Set(["before", "after"]);

export function rowHolds(
  raw: string,
  row: FilterRowLike,
  clock: FilterClock,
  changedAt = "",
  hasField = true,
): boolean {
  const actual = canonValue(raw);
  const op = row.op;
  if (op === "is_empty") return actual === "";
  if (op === "is_not_empty") return actual !== "";
  if (op === "is_today" || op === "is_overdue" || op === "this_week") {
    const p = DAY_PREFIX.exec(raw.trim());
    const m = p ? parseMoment(p[0], clock) : null;
    if (!m) return false;
    const today = todayOf(clock);
    if (op === "is_today") return m.day === today;
    if (op === "is_overdue") return m.day < today;
    return m.day >= today && m.day <= today + 7;
  }
  if (AMOUNT_OPS.has(op)) {
    const amt = parseAmount(row.value);
    if (!amt) return false;
    if (op === "unchanged_for") {
      if (!hasField) return false;
      const since = parseMoment(changedAt, clock);
      if (!since) return false;
      return since.at <= shiftAt(clock, clock.now, -amt.n, amt.unit);
    }
    const m = parseMoment(raw, clock);
    if (!m) return false;
    const days = m.dateOnly && wholeDays(amt.unit);
    const today = todayOf(clock);
    if (op === "ago_more") {
      return days
        ? m.day <= shiftDay(today, -amt.n, amt.unit)
        : m.at <= shiftAt(clock, clock.now, -amt.n, amt.unit);
    }
    if (op === "within_last") {
      return days
        ? m.day >= shiftDay(today, -amt.n, amt.unit) && m.day <= today
        : m.at >= shiftAt(clock, clock.now, -amt.n, amt.unit) && m.at <= clock.now;
    }
    return days
      ? m.day >= today && m.day <= shiftDay(today, amt.n, amt.unit)
      : m.at >= clock.now && m.at <= shiftAt(clock, clock.now, amt.n, amt.unit);
  }
  if (op === "before" || op === "after") {
    const m = parseMoment(raw, clock);
    const x = parseDateExpr(row.value, clock);
    if (!m || !x) return false;
    const c = m.dateOnly && x.dateOnly ? m.day - x.day : m.at - x.at;
    return op === "before" ? c < 0 : c > 0;
  }
  const expected = canonValue(row.value);
  if (expected === "") return true;
  if (op === "is") return (expected === "false" && actual === "") || actual === expected;
  if (op === "is_not") return !(expected === "false" && actual === "") && actual !== expected;
  if (op === "contains") return raw.trim().toLowerCase().includes(row.value.trim().toLowerCase());
  if (op === "gt" || op === "lt") {
    if (actual === "") return false;
    const al = raw.trim().toLowerCase();
    const bl = row.value.trim().toLowerCase();
    const a = numberOf(al);
    const b = numberOf(bl);
    if (a !== null && b !== null) {
      const cmp = a - b;
      return op === "gt" ? cmp > 0 : cmp < 0;
    }
    const ma = parseMoment(raw, clock);
    const mb = parseDateExpr(row.value, clock);
    if (ma && mb) {
      const cmp = ma.dateOnly && mb.dateOnly ? ma.day - mb.day : ma.at - mb.at;
      return op === "gt" ? cmp > 0 : cmp < 0;
    }
    const cmp = al < bl ? -1 : al > bl ? 1 : 0;
    return op === "gt" ? cmp > 0 : cmp < 0;
  }
  return false;
}

export function resolveFilterValue(value: string, currentUsername = ""): string {
  if (!value) return value;
  const trimmed = value.trim();
  if (/^me\(\)$/i.test(trimmed)) return currentUsername;
  if (!value.includes("{{")) return value;
  return value.replace(/\{\{\s*user\s*\}\}/gi, currentUsername);
}

export interface SavedFilterEvalOpts {
  allNodes?: readonly TrackrNode[];
  nodesById?: Map<number, TrackrNode>;
  currentUsername?: string;
  clock?: FilterClock;
  collectionNameByNodeId?: ReadonlyMap<number, string>;
  resolveFieldValue?: (
    node: TrackrNode,
    field: string,
  ) => { raw: string; has: boolean } | undefined;
}

function parentTitleForFilter(
  node: TrackrNode,
  opts?: Pick<SavedFilterEvalOpts, "allNodes" | "nodesById">,
): string {
  if (node.parent_id === null) return "Root";
  if (opts?.nodesById) {
    return opts.nodesById.get(node.parent_id)?.title ?? "Workspace";
  }
  if (opts?.allNodes) {
    return opts.allNodes.find((n) => n.id === node.parent_id)?.title ?? "Workspace";
  }
  return "Workspace";
}

export function matchesSavedFilters(
  node: TrackrNode,
  filters: readonly BaseFilter[],
  opts?: SavedFilterEvalOpts,
): boolean {
  if (!filters || filters.length === 0) return true;
  const clock = opts?.clock ?? systemClock();
  const currentUsername = opts?.currentUsername ?? "";
  for (const f of filters) {
    if (f.disabled || !f.field?.trim() || !f.op?.trim()) continue;
    const props = node.props ?? {};
    const hasProp = Object.prototype.hasOwnProperty.call(props, f.field);
    let raw = "";
    let has = false;
    const custom = opts?.resolveFieldValue?.(node, f.field);
    if (custom !== undefined) {
      raw = custom.raw;
      has = custom.has;
    } else if (f.field === "title") {
      raw = node.title || "";
      has = true;
    } else if (f.field === "view") {
      raw = PAGE_VIEW_LABELS[pageViewOf(node)];
      has = true;
    } else if (f.field === "created_at") {
      const created = (node as TrackrNode & { created_at?: string }).created_at;
      raw =
        created !== undefined && created !== null
          ? String(created)
          : Object.prototype.hasOwnProperty.call(props, "created_at") && props.created_at !== undefined && props.created_at !== null
            ? String(props.created_at)
            : "";
      has = true;
    } else if (f.field === "updated_at") {
      raw = node.updated_at || "";
      has = true;
    } else if (f.field === "page" || f.field === "_source") {
      raw = parentTitleForFilter(node, opts);
      has = true;
    } else if (f.field === "collection") {
      const colName = opts?.collectionNameByNodeId?.get(node.id);
      if (colName !== undefined) {
        raw = colName;
      } else if (node.parent_id !== null && (opts?.nodesById || opts?.allNodes)) {
        raw = parentTitleForFilter(node, opts);
      } else {
        const tag = typeof props._collection === "string" ? props._collection.trim() : "";
        raw = tag || "Root";
      }
      has = true;
    } else if (hasProp) {
      const v = props[f.field];
      raw = v !== undefined && v !== null ? String(v) : "";
      has = true;
    } else if (f.field === "id") {
      raw = String(node.id);
      has = true;
    }

    const hasUserToken = /\{\{\s*user\s*\}\}/i.test(f.value) || /^me\(\)$/i.test((f.value || "").trim());
    const resolvedVal = resolveFilterValue(f.value ?? "", currentUsername);
    if (hasUserToken && !resolvedVal.trim() && (f.op === "is" || f.op === "contains")) {
      return false;
    }
    const resolvedRow = resolvedVal === f.value ? f : { ...f, value: resolvedVal };
    if (!rowHolds(raw, resolvedRow, clock, node.updated_at, has)) return false;
  }
  return true;
}

// --- Dashboard Metric & Query Widgets (ported from web/src/dashboard/dashboardEngine.ts) ---

export type MetricAggKind = "count" | "sum" | "avg" | "min" | "max" | "pct_done" | "filled";

export interface MetricResult {
  value: number;
  formatted: string;
  count: number;
  totalCount: number;
  percent: number | null;
  items: TrackrNode[];
}

const DONE_RE = /^(done|complete|completed|shipped|closed|resolved|true|yes|1)$/i;

function numericOf(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "" || typeof raw === "boolean") return null;
  const cleaned = String(raw).trim().replace(/^[$€£¥]/, "").replace(/[,\s%]+/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function isNodeDone(n: TrackrNode, field: string): boolean {
  const f = field.trim();
  const candidates = f ? [f] : ["done", "completed", "status", "state", "stage"];
  for (const key of candidates) {
    const raw = n.props?.[key];
    if (raw === true) return true;
    if (raw !== undefined && raw !== "" && DONE_RE.test(String(raw).trim())) return true;
  }
  return false;
}

function scopeNodes(nodes: readonly TrackrNode[], cfg: Record<string, string>): TrackrNode[] {
  const tag = (cfg.collection_tag || "").trim();
  const model = (cfg.model || "").trim();
  return nodes.filter((n) => {
    if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) return false;
    if (tag && String(n.props?._collection ?? "") !== tag) return false;
    if (model && !n.models.includes(model)) return false;
    return true;
  });
}

function applyStructuredFilter(
  nodes: TrackrNode[],
  cfg: Record<string, string>,
  clock: FilterClock = systemClock(),
  allNodes?: readonly TrackrNode[],
): TrackrNode[] {
  const field = (cfg.filter_field || "").trim();
  if (!field) return nodes;
  const op = ((cfg.filter_op || "is").trim() || "is") as BaseFilterOp;
  const val = cfg.filter_value ?? "";
  return nodes.filter((n) =>
    matchesSavedFilters(n, [{ id: "_widget", field, op, value: val }], {
      allNodes,
      clock,
    }),
  );
}

function formatNumber(n: number, metric: MetricAggKind): string {
  if (!Number.isFinite(n)) return "0";
  if (metric === "count" || metric === "filled") return Math.round(n).toLocaleString();
  if (metric === "pct_done") return String(Math.round(n));
  const abs = Math.abs(n);
  return n.toLocaleString(undefined, {
    minimumFractionDigits: Number.isInteger(abs) ? 0 : 1,
    maximumFractionDigits: 2,
  });
}

export function evaluateMetricWidget(
  allNodes: readonly TrackrNode[],
  cfg: Record<string, string>,
  clock: FilterClock = systemClock(),
): MetricResult {
  const scoped = scopeNodes(allNodes, cfg);
  const items = applyStructuredFilter(scoped, cfg, clock, allNodes);
  const metric = ((cfg.metric || "count").trim() || "count") as MetricAggKind;
  const field = (cfg.field || "").trim();
  const prefix = cfg.prefix ?? "";
  const suffix = cfg.suffix ?? (metric === "pct_done" ? "%" : "");

  let value = 0;
  let percent: number | null = null;

  if (metric === "count") {
    value = items.length;
  } else if (metric === "pct_done") {
    const done = items.filter((n) => isNodeDone(n, field)).length;
    value = items.length > 0 ? Math.round((done / items.length) * 100) : 0;
    percent = value;
  } else if (metric === "filled") {
    value = items.filter((n) => {
      if (!field) return true;
      const v = n.props?.[field];
      return v !== undefined && v !== null && String(v).trim() !== "" && v !== false;
    }).length;
  } else {
    const nums: number[] = [];
    for (const n of items) {
      const v = numericOf(field ? n.props?.[field] : undefined);
      if (v !== null) nums.push(v);
    }
    if (nums.length > 0) {
      if (metric === "sum") value = nums.reduce((a, b) => a + b, 0);
      else if (metric === "avg") value = nums.reduce((a, b) => a + b, 0) / nums.length;
      else if (metric === "min") value = Math.min(...nums);
      else if (metric === "max") value = Math.max(...nums);
    }
  }

  return {
    value,
    formatted: `${prefix}${formatNumber(value, metric)}${suffix}`,
    count: items.length,
    totalCount: scoped.length,
    percent,
    items,
  };
}

export interface QueryResult {
  items: TrackrNode[];
  totalMatches: number;
}

function matchesSearchToken(node: TrackrNode, token: string): boolean {
  const t = token.trim().toLowerCase();
  if (!t) return true;
  if (t.startsWith("#") && t.length > 1) {
    const tag = t.slice(1);
    if ((node.body_md || "").toLowerCase().includes(`#${tag}`)) return true;
    for (const v of Object.values(node.props ?? {})) {
      if (String(v ?? "").toLowerCase().includes(tag)) return true;
    }
    return false;
  }
  const colon = t.indexOf(":");
  if (colon > 0 && colon < t.length - 1) {
    const k = t.slice(0, colon).trim();
    const want = t.slice(colon + 1).trim();
    if (k === "model" || k === "is") {
      return node.models.some((m) => m.toLowerCase() === want);
    }
    for (const [pk, pv] of Object.entries(node.props ?? {})) {
      if (pk.toLowerCase() === k && String(pv ?? "").toLowerCase().includes(want)) {
        return true;
      }
    }
    return false;
  }
  if ((node.title || "").toLowerCase().includes(t)) return true;
  if ((node.body_md || "").toLowerCase().includes(t)) return true;
  for (const [pk, pv] of Object.entries(node.props ?? {})) {
    if (pk.startsWith("_")) continue;
    if (String(pv ?? "").toLowerCase().includes(t)) return true;
  }
  return false;
}

export function evaluateQueryWidget(
  allNodes: readonly TrackrNode[],
  cfg: Record<string, string>,
  extraQuery = "",
  clock: FilterClock = systemClock(),
): QueryResult {
  let items = applyStructuredFilter(scopeNodes(allNodes, cfg), cfg, clock, allNodes);
  const combinedQuery = `${cfg.query || ""} ${extraQuery}`.trim();
  if (combinedQuery) {
    const tokens = combinedQuery.split(/\s+/).filter(Boolean);
    items = items.filter((n) => tokens.every((tok) => matchesSearchToken(n, tok)));
  }

  const sort = (cfg.sort || "updated_desc").trim();
  items = [...items].sort((a, b) => {
    if (sort === "title_asc") return (a.title || "").localeCompare(b.title || "");
    if (sort === "title_desc") return (b.title || "").localeCompare(a.title || "");
    return (b.updated_at || "").localeCompare(a.updated_at || "");
  });

  const rawLimit = Number(cfg.limit || 8);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.round(rawLimit)) : 8;

  return {
    items: items.slice(0, limit),
    totalMatches: items.length,
  };
}
