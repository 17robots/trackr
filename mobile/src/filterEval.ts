// Filter evaluator and KPI/Query dashboard engines for Trackr Mobile.
// Ported from web/src/filterEval.ts and web/src/dashboard/dashboardEngine.ts.

import {
  descendantsOfPage,
  isBackingList,
  isCanvasPage,
  isCollectionBlock,
  isTemplateNode,
  isTrashedNode,
  pageViewOf,
  parseCsvIds,
  parseFlatDcf,
  parseRelationIds,
  type BaseFilter,
  type BaseFilterOp,
  type PageBlock,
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
  join?: "and" | "or";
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

export const NO_VALUE_OPS = new Set([
  "is_empty",
  "is_not_empty",
  "is_today",
  "is_overdue",
  "is_today_or_overdue",
  "this_week",
  "this_month",
  "last_week",
  "last_month",
]);
export const AMOUNT_OPS = new Set(["ago_more", "within_last", "within_next", "unchanged_for"]);
export const DATE_EXPR_OPS = new Set(["before", "after"]);

export type FilterRecurrence = "daily" | "weekdays" | "weekly" | "biweekly" | "monthly" | "yearly";

export function parseFilterRecurrence(raw: string): FilterRecurrence | null {
  const low = raw.trim().toLowerCase();
  if (!low || low === "none" || low === "never" || low === "false") return null;
  if (low === "daily" || low === "every day" || low === "day") return "daily";
  if (low === "weekdays" || low === "weekday" || low === "every weekday" || low === "mon-fri") {
    return "weekdays";
  }
  if (low === "weekly" || low === "every week" || low === "week") return "weekly";
  if (low === "biweekly" || low === "every 2 weeks" || low === "every two weeks" || low === "fortnightly") {
    return "biweekly";
  }
  if (low === "monthly" || low === "every month" || low === "month") return "monthly";
  if (low === "yearly" || low === "annually" || low === "every year" || low === "year") return "yearly";
  return null;
}

export function detectFilterRecurrence(props?: Record<string, unknown> | null): FilterRecurrence | null {
  if (!props) return null;
  for (const [k, v] of Object.entries(props)) {
    const kl = k.toLowerCase();
    if (kl === "recurrence" || kl === "repeat" || kl === "frequency") {
      if (v === undefined || v === null) continue;
      const r = parseFilterRecurrence(String(v));
      if (r) return r;
    }
  }
  return null;
}

export function recursOnDay(startDay: number, rule: FilterRecurrence | null, targetDay: number): boolean {
  if (!rule || targetDay <= startDay) return false;
  if (rule === "daily") return true;
  if (rule === "weekdays") {
    const dow = (((targetDay + 4) % 7) + 7) % 7;
    return dow >= 1 && dow <= 5;
  }
  if (rule === "weekly") return (targetDay - startDay) % 7 === 0;
  if (rule === "biweekly") return (targetDay - startDay) % 14 === 0;
  if (rule === "monthly") {
    const s = civil(startDay);
    const t = civil(targetDay);
    const wantD = Math.min(s.d, daysInMonth(t.y, t.m));
    return t.d === wantD;
  }
  if (rule === "yearly") {
    const s = civil(startDay);
    const t = civil(targetDay);
    if (t.m !== s.m) return false;
    const wantD = Math.min(s.d, daysInMonth(t.y, t.m));
    return t.d === wantD;
  }
  return false;
}

function recursInRange(startDay: number, rule: FilterRecurrence | null, fromDay: number, toDay: number): boolean {
  if (!rule || startDay >= toDay) return false;
  for (let d = fromDay; d <= toDay; d += 1) {
    if (recursOnDay(startDay, rule, d)) return true;
  }
  return false;
}

export function rowHolds(
  raw: string,
  row: FilterRowLike,
  clock: FilterClock,
  changedAt = "",
  hasField = true,
  recurrence: FilterRecurrence | null = null,
): boolean {
  const actual = canonValue(raw);
  const op = row.op;
  if (op === "is_empty") return actual === "";
  if (op === "is_not_empty") return actual !== "";
  if (
    op === "is_today" ||
    op === "is_overdue" ||
    op === "is_today_or_overdue" ||
    op === "this_week" ||
    op === "this_month" ||
    op === "last_week" ||
    op === "last_month"
  ) {
    const p = DAY_PREFIX.exec(raw.trim());
    const m = p ? parseMoment(p[0], clock) : null;
    if (!m) return false;
    const today = todayOf(clock);
    if (op === "is_today") {
      if (m.day === today) return true;
      return m.day < today && recursOnDay(m.day, recurrence, today);
    }
    if (op === "is_overdue") return m.day < today;
    if (op === "is_today_or_overdue") {
      if (recurrence) {
        return m.day === today || (m.day < today && recursOnDay(m.day, recurrence, today));
      }
      return m.day <= today;
    }
    if (op === "this_week") {
      if (m.day >= today && m.day <= today + 7) return true;
      return m.day < today && recursInRange(m.day, recurrence, today, today + 7);
    }
    if (op === "last_week") {
      const dowMon = (((today + 3) % 7) + 7) % 7;
      const thisMon = today - dowMon;
      const start = thisMon - 7;
      const end = thisMon - 1;
      if (m.day >= start && m.day <= end) return true;
      return m.day < start && recursInRange(m.day, recurrence, start, end);
    }
    const c = civil(today);
    if (op === "this_month") {
      const start = daysFromCivil(c.y, c.m, 1);
      const end = start + daysInMonth(c.y, c.m) - 1;
      if (m.day >= start && m.day <= end) return true;
      return m.day < start && recursInRange(m.day, recurrence, start, end);
    }
    const py = c.m === 1 ? c.y - 1 : c.y;
    const pm = c.m === 1 ? 12 : c.m - 1;
    const start = daysFromCivil(py, pm, 1);
    const end = start + daysInMonth(py, pm) - 1;
    if (m.day >= start && m.day <= end) return true;
    return m.day < start && recursInRange(m.day, recurrence, start, end);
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
  if (op === "is_any_of" || op === "is_none_of") {
    const tokens = row.value
      .split(",")
      .map((s) => canonValue(s))
      .filter((s) => s !== "");
    if (tokens.length === 0) return true;
    const matched = tokens.some((tok) => (tok === "false" && actual === "") || actual === tok);
    return op === "is_any_of" ? matched : !matched;
  }
  const expected = canonValue(row.value);
  if (expected === "") return true;
  if (op === "is") return (expected === "false" && actual === "") || actual === expected;
  if (op === "is_not") return !(expected === "false" && actual === "") && actual !== expected;
  if (op === "contains") return raw.trim().toLowerCase().includes(row.value.trim().toLowerCase());
  if (op === "does_not_contain") {
    return !raw.trim().toLowerCase().includes(row.value.trim().toLowerCase());
  }
  if (op === "gt" || op === "lt" || op === ">=" || op === "<=" || op === "gte" || op === "lte") {
    if (actual === "") return false;
    const isGt = op === "gt";
    const isLt = op === "lt";
    const isGte = op === ">=" || op === "gte";
    const al = raw.trim().toLowerCase();
    const bl = row.value.trim().toLowerCase();
    const a = numberOf(al);
    const b = numberOf(bl);
    if (a !== null && b !== null) {
      const cmp = a - b;
      return isGt ? cmp > 0 : isLt ? cmp < 0 : isGte ? cmp >= 0 : cmp <= 0;
    }
    const ma = parseMoment(raw, clock);
    const mb = parseDateExpr(row.value, clock);
    if (ma && mb) {
      const cmp = ma.dateOnly && mb.dateOnly ? ma.day - mb.day : ma.at - mb.at;
      return isGt ? cmp > 0 : isLt ? cmp < 0 : isGte ? cmp >= 0 : cmp <= 0;
    }
    const cmp = al < bl ? -1 : al > bl ? 1 : 0;
    return isGt ? cmp > 0 : isLt ? cmp < 0 : isGte ? cmp >= 0 : cmp <= 0;
  }
  return false;
}

export interface HostPageContext {
  id: number;
  title: string;
}

export function isSelfFilterToken(value: string): boolean {
  return /^\{\{\s*(?:self|page)(?:\.id)?\s*\}\}$/i.test((value || "").trim());
}

export function resolveFilterValue(
  value: string,
  currentUsername = "",
  hostPage?: HostPageContext | null,
): string {
  if (!value) return value;
  const trimmed = value.trim();
  if (/^me\(\)$/i.test(trimmed)) return currentUsername;
  if (!value.includes("{{")) return value;
  let out = value.replace(/\{\{\s*user\s*\}\}/gi, currentUsername);
  if (hostPage) {
    out = out
      .replace(/\{\{\s*(?:self|page)\.id\s*\}\}/gi, String(hostPage.id))
      .replace(/\{\{\s*(?:self|page)\s*\}\}/gi, hostPage.title || String(hostPage.id));
  } else {
    out = out.replace(/\{\{\s*(?:self|page)(?:\.id)?\s*\}\}/gi, "");
  }
  return out;
}

export interface SavedFilterEvalOpts {
  allNodes?: readonly TrackrNode[];
  nodesById?: Map<number, TrackrNode>;
  currentUsername?: string;
  hostPage?: HostPageContext | null;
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
  const hostPage = opts?.hostPage ?? null;
  const recurrence = detectFilterRecurrence(node.props);
  let hasEnabled = false;
  let groupOk = true;
  for (const f of filters) {
    if (f.disabled || !f.field?.trim() || !f.op?.trim()) continue;
    if (hasEnabled && f.join === "or") {
      if (groupOk) return true;
      groupOk = true;
    }
    hasEnabled = true;
    if (!groupOk) continue;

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

    const rawVal = f.value ?? "";
    const hasUserToken = /\{\{\s*user\s*\}\}/i.test(rawVal) || /^me\(\)$/i.test(rawVal.trim());
    const hasSelfToken = /\{\{\s*(?:self|page)(?:\.id)?\s*\}\}/i.test(rawVal);
    const resolvedVal = resolveFilterValue(rawVal, currentUsername, hostPage);
    if (
      ((hasUserToken && !currentUsername.trim()) || (hasSelfToken && !hostPage)) &&
      !resolvedVal.trim() &&
      (f.op === "is" || f.op === "contains" || f.op === "is_any_of")
    ) {
      groupOk = false;
      continue;
    }
    const resolvedRow = resolvedVal === f.value ? f : { ...f, value: resolvedVal };
    let matched = rowHolds(raw, resolvedRow, clock, node.updated_at, has, recurrence);
    if (hostPage && hasSelfToken && hasProp) {
      const relIds = parseRelationIds(props[f.field]);
      const selfIdHit = relIds.includes(hostPage.id);
      if (isSelfFilterToken(rawVal)) {
        if (f.op === "is" || f.op === "contains") matched = matched || selfIdHit;
        else if (f.op === "is_not" || (f.op as string) === "does_not_contain") {
          matched = matched && !selfIdHit;
        }
      } else if (f.op === "is_any_of" || f.op === "is_none_of") {
        const listHasSelf = rawVal.split(",").some((tok) => isSelfFilterToken(tok));
        if (listHasSelf) {
          matched = f.op === "is_any_of" ? matched || selfIdHit : matched && !selfIdHit;
        }
      }
    }
    if (!matched) groupOk = false;
  }
  return !hasEnabled || groupOk;
}

// --- Dashboard Metric, Query & Tasks Widgets (ported from web/src/dashboard/dashboardEngine.ts) ---

export type MetricAggKind = "count" | "sum" | "avg" | "min" | "max" | "pct_done" | "filled";

export interface DashboardEvalContext {
  allBlocks?: readonly PageBlock[];
  hostNodeId?: number;
  currentUsername?: string;
  clock?: FilterClock;
}

export interface MetricTrendPoint {
  label: string;
  value: number;
}

export interface MetricTrendSummary {
  window: "7d" | "14d" | "30d" | "12w";
  points: MetricTrendPoint[];
  currentTotal: number;
  previousTotal: number;
  delta: number;
  deltaPct: number | null;
}

export interface MetricResult {
  value: number;
  formatted: string;
  count: number;
  totalCount: number;
  percent: number | null;
  targetValue: number | null;
  targetFormatted: string | null;
  trend: MetricTrendSummary | null;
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

function isEligibleDashboardNode(n: TrackrNode): boolean {
  return !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n);
}

export function resolveCollectionBlockRows(
  block: PageBlock,
  allNodes: readonly TrackrNode[],
  allBlocks: readonly PageBlock[],
  depth = 0,
): TrackrNode[] {
  if (depth > 3) return [];
  const cfg = parseFlatDcf(block.config_dcf);
  const scope = (cfg.scope || "").trim();
  const model = (cfg.model || "").trim();
  const tag = (cfg.collection_tag || "").trim();
  const srcCols = parseCsvIds(cfg.source_collections);
  const srcPages = parseCsvIds(cfg.source_containers);

  let base: TrackrNode[];
  if (srcCols.length > 0 || srcPages.length > 0) {
    const byId = new Map<number, TrackrNode>();
    for (const bid of srcCols) {
      if (bid === block.id) continue;
      const b = allBlocks.find((x) => x.id === bid);
      if (!b || !isCollectionBlock(b)) continue;
      for (const n of resolveCollectionBlockRows(b, allNodes, allBlocks, depth + 1)) {
        byId.set(n.id, n);
      }
    }
    const includeSubs = cfg.include_subtrees === "true";
    for (const cid of srcPages) {
      const subset = includeSubs
        ? descendantsOfPage(allNodes, cid)
        : allNodes.filter((n) => n.parent_id === cid);
      for (const n of subset) byId.set(n.id, n);
    }
    base = Array.from(byId.values());
  } else if (scope === "global") {
    base = allNodes.filter((n) => n.id !== block.container_id);
  } else if (scope === "subtree") {
    base = descendantsOfPage(allNodes, block.container_id);
  } else if (tag) {
    base = allNodes.filter(
      (n) => String(n.props?._collection ?? "") === tag || n.parent_id === block.container_id,
    );
  } else {
    base = allNodes.filter((n) => n.parent_id === block.container_id);
  }

  return base.filter((n) => {
    if (!isEligibleDashboardNode(n)) return false;
    if (model && !n.models.includes(model)) return false;
    return true;
  });
}

export function resolveDashboardScopeNodes(
  nodes: readonly TrackrNode[],
  cfg: Record<string, string>,
  ctx?: DashboardEvalContext,
): TrackrNode[] {
  const scope = (cfg.scope || "").trim();
  const srcColIds = parseCsvIds(cfg.source_collections);
  const srcPageIds = parseCsvIds(cfg.source_containers);
  const allBlocks = ctx?.allBlocks ?? [];
  const hostNodeId = ctx?.hostNodeId ?? 0;

  let list: TrackrNode[];
  if (srcColIds.length > 0 || srcPageIds.length > 0 || scope === "custom") {
    const byId = new Map<number, TrackrNode>();
    if (srcColIds.length > 0 && allBlocks.length > 0) {
      const blocksById = new Map<number, PageBlock>();
      for (const b of allBlocks) blocksById.set(b.id, b);
      for (const bid of srcColIds) {
        const blk = blocksById.get(bid);
        if (!blk || !isCollectionBlock(blk)) continue;
        for (const n of resolveCollectionBlockRows(blk, nodes, allBlocks)) {
          if (isEligibleDashboardNode(n)) byId.set(n.id, n);
        }
      }
    }
    if (srcPageIds.length > 0) {
      const includeSubs = cfg.include_subtrees === "true";
      for (const cid of srcPageIds) {
        const selfNode = nodes.find((n) => n.id === cid);
        if (selfNode && isEligibleDashboardNode(selfNode)) byId.set(selfNode.id, selfNode);
        const subset = includeSubs
          ? descendantsOfPage(nodes, cid)
          : nodes.filter((n) => n.parent_id === cid);
        for (const n of subset) {
          if (isEligibleDashboardNode(n)) byId.set(n.id, n);
        }
      }
    }
    list = Array.from(byId.values());
  } else if (scope === "self" && hostNodeId > 0) {
    const host = nodes.find((n) => n.id === hostNodeId);
    list = host && isEligibleDashboardNode(host) ? [host] : [];
  } else if (scope === "subtree" && hostNodeId > 0) {
    list = descendantsOfPage(nodes, hostNodeId).filter(isEligibleDashboardNode);
  } else {
    list = nodes.filter(isEligibleDashboardNode);
  }

  const tag = (cfg.collection_tag || "").trim();
  const model = (cfg.model || "").trim();
  if (tag || model) {
    list = list.filter((n) => {
      if (tag && String(n.props?._collection ?? "") !== tag) return false;
      if (model && !n.models.includes(model)) return false;
      return true;
    });
  }
  return list;
}

function applyStructuredFilter(
  nodes: TrackrNode[],
  cfg: Record<string, string>,
  clock: FilterClock = systemClock(),
  allNodes?: readonly TrackrNode[],
  ctx?: DashboardEvalContext,
): TrackrNode[] {
  const field = (cfg.filter_field || "").trim();
  if (!field) return nodes;
  const op = ((cfg.filter_op || "is").trim() || "is") as BaseFilterOp;
  const val = cfg.filter_value ?? "";
  const hostNode = ctx?.hostNodeId && allNodes ? allNodes.find((n) => n.id === ctx.hostNodeId) ?? null : null;
  const hostPage = hostNode ? { id: hostNode.id, title: hostNode.title } : null;
  return nodes.filter((n) =>
    matchesSavedFilters(n, [{ id: "_widget", field, op, value: val }], {
      allNodes,
      clock,
      currentUsername: ctx?.currentUsername,
      hostPage,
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

function aggregateMetricValues(
  items: readonly TrackrNode[],
  metric: MetricAggKind,
  field: string,
): { value: number; percent: number | null } {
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
  return { value, percent };
}

function isoToEpochDayLocal(iso: string): number | null {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000);
}

function epochDayToIsoLocal(day: number): string {
  const d = new Date(day * 86_400_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

function nodeDateEpochDay(node: TrackrNode, dateField: string): number | null {
  const f = dateField.trim();
  if (!f) return null;
  if (f.toLowerCase() === "updated_at" || f.toLowerCase() === "updated") {
    return isoToEpochDayLocal(node.updated_at || "");
  }
  const raw = node.props?.[f];
  if (raw === undefined || raw === null || raw === "") return null;
  return isoToEpochDayLocal(String(raw));
}

function computeMetricTrend(
  items: readonly TrackrNode[],
  metric: MetricAggKind,
  field: string,
  trendField: string,
  windowRaw: string,
  clock: FilterClock,
): MetricTrendSummary | null {
  const cleanDateField = trendField.trim();
  if (!cleanDateField) return null;
  const window: "7d" | "14d" | "30d" | "12w" =
    windowRaw === "14d" || windowRaw === "30d" || windowRaw === "12w" ? windowRaw : "7d";
  const bucketCount = window === "7d" ? 7 : window === "14d" ? 14 : window === "30d" ? 30 : 12;
  const bucketDays = window === "12w" ? 7 : 1;
  const totalSpanDays = bucketCount * bucketDays;
  const todayDay = todayOf(clock);
  const startDay = todayDay - totalSpanDays + 1;
  const prevStartDay = startDay - totalSpanDays;

  const buckets: TrackrNode[][] = Array.from({ length: bucketCount }, () => []);
  const currentPeriodNodes: TrackrNode[] = [];
  const previousPeriodNodes: TrackrNode[] = [];

  for (const n of items) {
    const day = nodeDateEpochDay(n, cleanDateField);
    if (day === null) continue;
    if (day >= startDay && day <= todayDay) {
      currentPeriodNodes.push(n);
      const idx = Math.min(bucketCount - 1, Math.floor((day - startDay) / bucketDays));
      buckets[idx].push(n);
    } else if (day >= prevStartDay && day < startDay) {
      previousPeriodNodes.push(n);
    }
  }

  const points: MetricTrendPoint[] = buckets.map((bNodes, idx) => ({
    label: epochDayToIsoLocal(startDay + idx * bucketDays),
    value: aggregateMetricValues(bNodes, metric, field).value,
  }));

  const currentTotal = aggregateMetricValues(currentPeriodNodes, metric, field).value;
  const previousTotal = aggregateMetricValues(previousPeriodNodes, metric, field).value;
  const delta = currentTotal - previousTotal;
  const deltaPct =
    previousTotal !== 0
      ? Math.round((delta / Math.abs(previousTotal)) * 100)
      : currentTotal !== 0
        ? 100
        : 0;

  return { window, points, currentTotal, previousTotal, delta, deltaPct };
}

export function evaluateMetricWidget(
  allNodes: readonly TrackrNode[],
  cfg: Record<string, string>,
  clockOrCtx: FilterClock | DashboardEvalContext = systemClock(),
): MetricResult {
  const ctx: DashboardEvalContext = "now" in clockOrCtx ? { clock: clockOrCtx } : clockOrCtx;
  const clock = ctx.clock ?? systemClock();
  const scoped = resolveDashboardScopeNodes(allNodes, cfg, ctx);
  const items = applyStructuredFilter(scoped, cfg, clock, allNodes, ctx);
  const metric = ((cfg.metric || "count").trim() || "count") as MetricAggKind;
  const field = (cfg.field || "").trim();
  const prefix = cfg.prefix ?? "";
  const suffix = cfg.suffix ?? (metric === "pct_done" ? "%" : "");

  const agg = aggregateMetricValues(items, metric, field);
  const value = agg.value;
  let percent = agg.percent;

  const targetNum = numericOf(cfg.target);
  const targetValue = targetNum !== null && targetNum > 0 ? targetNum : null;
  const targetFormatted =
    targetValue !== null ? `${prefix}${formatNumber(targetValue, metric)}${suffix}` : null;
  if (targetValue !== null) {
    percent = Math.max(0, Math.min(100, Math.round((value / targetValue) * 100)));
  }

  const trend = computeMetricTrend(
    items,
    metric,
    field,
    cfg.trend_field || "",
    cfg.trend_window || "7d",
    clock,
  );

  return {
    value,
    formatted: `${prefix}${formatNumber(value, metric)}${suffix}`,
    count: items.length,
    totalCount: scoped.length,
    percent,
    targetValue,
    targetFormatted,
    trend,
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
  clockOrCtx: FilterClock | DashboardEvalContext = systemClock(),
): QueryResult {
  const ctx: DashboardEvalContext = "now" in clockOrCtx ? { clock: clockOrCtx } : clockOrCtx;
  const clock = ctx.clock ?? systemClock();
  let items = applyStructuredFilter(resolveDashboardScopeNodes(allNodes, cfg, ctx), cfg, clock, allNodes, ctx);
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

// --- Task Rollup Widget (`kind: "tasks"`) ---

export type TaskPriority = "urgent" | "high" | "medium" | "low";

const PRIORITY_RANK: Record<TaskPriority, number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};

export interface ParsedTaskMeta {
  displayText: string;
  dueDate: string | null;
  priority: TaskPriority | null;
  tags: string[];
}

export interface RolledUpTask {
  node: TrackrNode;
  lineIdx: number;
  text: string;
  displayText: string;
  checked: boolean;
  heading: string | null;
  dueDate: string | null;
  priority: TaskPriority | null;
  tags: string[];
}

export interface TasksWidgetResult {
  sourcePages: TrackrNode[];
  matchedPages: TrackrNode[];
  tasks: RolledUpTask[];
  openCount: number;
  completedCount: number;
}

const TASK_LINE_RE = /^\s*[-*+]\s+\[([ xX])\]\s+(.+)$/;
const HEADING_CTX_RE = /^#{1,6}\s+(.+?)\s*#*\s*$/;
const CODE_FENCE_RE = /^\s*(`{3,}|~{3,})/;
const EMBED_LINE_RE = /^:::trackr-(?:embed|row|text)|^:::$/;

function normalizePriorityToken(raw: string): TaskPriority | null {
  const low = raw.trim().toLowerCase();
  if (low === "urgent" || low === "p1" || low === "1" || low === "critical") return "urgent";
  if (low === "high" || low === "p2" || low === "2") return "high";
  if (low === "medium" || low === "med" || low === "p3" || low === "3") return "medium";
  if (low === "low" || low === "p4" || low === "4") return "low";
  return null;
}

export function parseTaskInlineMeta(rawText: string): ParsedTaskMeta {
  let dueDate: string | null = null;
  let priority: TaskPriority | null = null;
  const tags: string[] = [];
  const tagSet = new Set<string>();
  let cleaned = rawText;

  cleaned = cleaned.replace(
    /(^|\s)(?:@|due:|📅\s*)(\d{4}-\d{2}-\d{2})(?=$|\s|[,;.)])/gi,
    (_m, lead: string, iso: string) => {
      if (!dueDate) dueDate = iso;
      return lead;
    },
  );
  cleaned = cleaned.replace(
    /(^|\s)!(urgent|critical|high|medium|med|low|p[1-4])(?=$|\s|[,;.)])/gi,
    (match, lead: string, tok: string) => {
      const p = normalizePriorityToken(tok);
      if (p && !priority) priority = p;
      return p ? lead : match;
    },
  );
  cleaned = cleaned.replace(
    /(^|\s)#([a-zA-Z0-9][a-zA-Z0-9_/-]*)(?=$|\s|[,;.)])/g,
    (match, lead: string, rawTag: string) => {
      if (!/[a-zA-Z]/.test(rawTag) || /^[0-9a-fA-F]{6}$/.test(rawTag)) return match;
      const low = rawTag.toLowerCase();
      if (!tagSet.has(low)) {
        tagSet.add(low);
        tags.push(low);
      }
      return lead;
    },
  );

  const displayText = cleaned.replace(/\s{2,}/g, " ").trim() || rawText.trim();
  return { displayText, dueDate, priority, tags };
}

export function expandQuickAddTaskShortcuts(
  text: string,
  clock: FilterClock = systemClock(),
): string {
  if (!text.includes("@")) return text;
  const today = todayOf(clock);
  return text
    .replace(/(^|\s)@today(?=$|\s|[,;.)])/gi, (_m, lead: string) => `${lead}@${epochDayToIsoLocal(today)}`)
    .replace(
      /(^|\s)@tomorrow(?=$|\s|[,;.)])/gi,
      (_m, lead: string) => `${lead}@${epochDayToIsoLocal(today + 1)}`,
    );
}

export function extractPageTasks(node: TrackrNode, includeCompleted = true): RolledUpTask[] {
  if (!isEligibleDashboardNode(node) || isCanvasPage(node)) return [];
  const body = node.body_md;
  if (!body || (!body.includes("[ ]") && !(includeCompleted && (body.includes("[x]") || body.includes("[X]"))))) {
    return [];
  }
  const lines = body.split(/\r?\n/);
  let fence = "";
  let heading: string | null = null;
  const out: RolledUpTask[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (EMBED_LINE_RE.test(line.trim())) continue;
    const fm = line.match(CODE_FENCE_RE);
    if (fm) {
      if (!fence) fence = fm[1][0];
      else if (line.trim().startsWith(fence.repeat(3))) fence = "";
      continue;
    }
    if (fence) continue;
    const hm = line.match(HEADING_CTX_RE);
    if (hm) {
      heading = hm[1].trim();
      continue;
    }
    const tm = line.match(TASK_LINE_RE);
    if (!tm) continue;
    const checked = tm[1].toLowerCase() === "x";
    if (checked && !includeCompleted) continue;
    const text = tm[2].trim();
    if (!text) continue;
    const meta = parseTaskInlineMeta(text);
    out.push({
      node,
      lineIdx: i,
      text,
      displayText: meta.displayText,
      checked,
      heading,
      dueDate: meta.dueDate,
      priority: meta.priority,
      tags: meta.tags,
    });
  }
  return out;
}

export function appendMarkdownTask(bodyMd: string, taskText: string): string {
  const clean = taskText.trim().replace(/\r?\n+/g, " ");
  if (!clean) return bodyMd;
  const itemLine = `- [ ] ${clean}`;
  if (!bodyMd || !bodyMd.trim()) return itemLine;
  const hasTrailingNewline = bodyMd.endsWith("\n");
  const trimmedEnd = bodyMd.replace(/\s+$/, "");
  const lines = trimmedEnd.split(/\r?\n/);
  const lastLine = lines[lines.length - 1] ?? "";
  const sep = TASK_LINE_RE.test(lastLine) ? "\n" : "\n\n";
  return `${trimmedEnd}${sep}${itemLine}${hasTrailingNewline ? "\n" : ""}`;
}

export function toggleMarkdownTaskLine(bodyMd: string, lineIdx: number): string | null {
  const lines = bodyMd.split(/\r?\n/);
  if (lineIdx < 0 || lineIdx >= lines.length) return null;
  const line = lines[lineIdx];
  const next = line.replace(/^(\s*[-*+]\s+\[)([ xX])(\]\s+)/, (_m, pre: string, mark: string, post: string) => {
    return `${pre}${mark === " " ? "x" : " "}${post}`;
  });
  if (next === line) return null;
  lines[lineIdx] = next;
  return lines.join("\n");
}

function taskDueMatches(dueDate: string | null, filter: string, todayIsoStr: string, weekEndIsoStr: string): boolean {
  const f = filter.trim().toLowerCase();
  if (!f || f === "all") return true;
  if (f === "has_due") return dueDate !== null;
  if (f === "no_due") return dueDate === null;
  if (!dueDate) return false;
  if (f === "today") return dueDate === todayIsoStr;
  if (f === "overdue") return dueDate < todayIsoStr;
  if (f === "today_or_overdue" || f === "due") return dueDate <= todayIsoStr;
  if (f === "this_week" || f === "week") return dueDate >= todayIsoStr && dueDate <= weekEndIsoStr;
  if (/^\d{4}-\d{2}-\d{2}$/.test(f)) return dueDate === f;
  return true;
}

function taskPriorityMatches(priority: TaskPriority | null, filter: string): boolean {
  const f = filter.trim().toLowerCase();
  if (!f || f === "all") return true;
  if (f === "high_plus" || f === "high+") return priority === "urgent" || priority === "high";
  const norm = normalizePriorityToken(f);
  if (!norm) return true;
  return priority === norm;
}

function taskMatchesQueryTerm(t: RolledUpTask, term: string, todayIsoStr: string, weekEndIsoStr: string): boolean {
  if (term.startsWith("#") && term.length > 1) {
    const wantTag = term.slice(1);
    if (t.tags.some((tg) => tg === wantTag || tg.startsWith(`${wantTag}/`))) return true;
    return `${t.text} ${t.heading ?? ""}`.toLowerCase().includes(term);
  }
  if (term.startsWith("!") && term.length > 1) {
    const rawP = term.slice(1);
    if (rawP === "high+" || rawP === "high_plus" || normalizePriorityToken(rawP)) {
      return taskPriorityMatches(t.priority, rawP);
    }
  }
  if (term.startsWith("@") && term.length > 1) {
    const rawD = term.slice(1);
    if (
      rawD === "today" ||
      rawD === "overdue" ||
      rawD === "due" ||
      rawD === "week" ||
      rawD === "this_week" ||
      rawD === "has_due" ||
      rawD === "no_due" ||
      /^\d{4}-\d{2}-\d{2}$/.test(rawD)
    ) {
      return taskDueMatches(t.dueDate, rawD, todayIsoStr, weekEndIsoStr);
    }
  }
  return `${t.text} ${t.node.title} ${t.heading ?? ""}`.toLowerCase().includes(term);
}

export function evaluateTasksWidget(
  allNodes: readonly TrackrNode[],
  cfg: Record<string, string>,
  opts?: DashboardEvalContext & { extraQuery?: string; showCompletedOverride?: boolean },
): TasksWidgetResult {
  const clock = opts?.clock ?? systemClock();
  const hostNodeId = opts?.hostNodeId ?? 0;
  const sourcePages = applyStructuredFilter(
    resolveDashboardScopeNodes(allNodes, cfg, opts),
    cfg,
    clock,
    allNodes,
    opts,
  );

  const pageMap = new Map<number, TrackrNode>();
  if (cfg.include_self === "true" && hostNodeId > 0) {
    const host = allNodes.find((n) => n.id === hostNodeId);
    if (host && isEligibleDashboardNode(host)) pageMap.set(host.id, host);
  }
  const quickAddId = Number(cfg.quick_add_node_id || 0);
  if (quickAddId > 0) {
    const qa = allNodes.find((n) => n.id === quickAddId);
    if (qa && isEligibleDashboardNode(qa)) pageMap.set(qa.id, qa);
  }
  for (const n of sourcePages) pageMap.set(n.id, n);
  const matchedPages = Array.from(pageMap.values());

  const showCompleted = opts?.showCompletedOverride ?? cfg.show_completed === "true";
  const combinedQuery = `${cfg.query || ""} ${opts?.extraQuery || ""}`.trim().toLowerCase();
  const terms = combinedQuery ? combinedQuery.split(/\s+/).filter(Boolean) : [];

  const today = todayOf(clock);
  const todayIsoStr = epochDayToIsoLocal(today);
  const weekEndIsoStr = epochDayToIsoLocal(today + 7);
  const cfgDue = (cfg.task_due || "").trim();
  const cfgPrio = (cfg.task_priority || "").trim();
  const cfgTags = (cfg.task_tag || "")
    .split(",")
    .map((s) => s.trim().replace(/^#/, "").toLowerCase())
    .filter(Boolean);

  let openCount = 0;
  let completedCount = 0;
  const tasks: RolledUpTask[] = [];

  for (const page of matchedPages) {
    for (const t of extractPageTasks(page, true)) {
      if (cfgDue && !taskDueMatches(t.dueDate, cfgDue, todayIsoStr, weekEndIsoStr)) continue;
      if (cfgPrio && !taskPriorityMatches(t.priority, cfgPrio)) continue;
      if (
        cfgTags.length > 0 &&
        !cfgTags.some((want) => t.tags.some((tg) => tg === want || tg.startsWith(`${want}/`)))
      ) {
        continue;
      }
      if (terms.length > 0 && !terms.every((term) => taskMatchesQueryTerm(t, term, todayIsoStr, weekEndIsoStr))) {
        continue;
      }
      if (t.checked) completedCount += 1;
      else openCount += 1;
      if (!t.checked || showCompleted) tasks.push(t);
    }
  }

  const taskSort = (cfg.task_sort || "").trim();
  if (taskSort === "due_asc") {
    tasks.sort((a, b) => {
      if (a.checked !== b.checked) return a.checked ? 1 : -1;
      if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (a.dueDate !== b.dueDate) return a.dueDate ? -1 : 1;
      return (b.priority ? PRIORITY_RANK[b.priority] : 0) - (a.priority ? PRIORITY_RANK[a.priority] : 0);
    });
  } else if (taskSort === "priority_desc") {
    tasks.sort((a, b) => {
      if (a.checked !== b.checked) return a.checked ? 1 : -1;
      const diff = (b.priority ? PRIORITY_RANK[b.priority] : 0) - (a.priority ? PRIORITY_RANK[a.priority] : 0);
      if (diff !== 0) return diff;
      if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (a.dueDate !== b.dueDate) return a.dueDate ? -1 : 1;
      return 0;
    });
  }

  return { sourcePages, matchedPages, tasks, openCount, completedCount };
}
