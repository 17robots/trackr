// The one pure filter evaluator, matching core/filters.dyn, shared between web and mobile.
//
// A row is { field, op, value, disabled? }; every enabled row must hold.
//   is, is_not, contains, gt, lt: text compares trimmed, ignoring case, with
//     yes / true / checked and no / false / unchecked one value each (a
//     missing checkbox is "no"); an empty value leaves the row out; numbers
//     compare as numbers; a blank field never compares.
//   is_empty, is_not_empty, is_today, is_overdue, this_week, ...: no value.
//   ago_more, within_last, within_next, unchanged_for: an amount "N unit"
//     (minutes, hours, days, weeks, months, years).
//   before, after: a date expression (today, now, YYYY-MM-DD or a time, then
//     optionally + or - an amount).
// Days, weeks, months and years count on the local calendar (a month from
// Jan 31 is the last day of February); minutes and hours exactly.

export type FilterUnit = "minute" | "hour" | "day" | "week" | "month" | "year";

export interface Amount {
  n: number;
  unit: FilterUnit;
}

/** The time filters are read at (unix seconds), and the zone that says what "today" is. */
export interface FilterClock {
  now: number;
  /** Seconds east of UTC at a unix time. */
  offset: (at: number) => number;
}

export interface Moment {
  dateOnly: boolean;
  /** Days since 1970-01-01 (the local day). */
  day: number;
  /** Unix seconds (a whole day: its local midnight). */
  at: number;
}

export interface FilterRowLike {
  field: string;
  op: string;
  value: string;
  join?: "and" | "or";
  disabled?: boolean;
}

/** What a filter reads about a page: text per field, and when each property last changed. */
export interface FilterFacts {
  id?: number;
  title: string;
  created_at?: string;
  updated_at: string;
  props: Record<string, unknown>;
  times?: Record<string, string>;
}

const DAY = 86400;

function daysInMonth(year: number, month1: number): number {
  if (month1 === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return month1 === 4 || month1 === 6 || month1 === 9 || month1 === 11 ? 30 : 31;
}

/** Now, in the host runtime's timezone. */
export function systemClock(): FilterClock {
  return {
    now: Math.floor(Date.now() / 1000),
    offset: (at) => -new Date(at * 1000).getTimezoneOffset() * 60,
  };
}

/** A clock at a fixed offset from UTC (tests and the vectors). */
export function fixedClock(now: number, offsetSeconds: number): FilterClock {
  return { now, offset: () => offsetSeconds };
}

export function daysFromCivil(y: number, m: number, d: number): number {
  const yr = m <= 2 ? y - 1 : y;
  const era = Math.floor(yr / 400);
  const yoe = yr - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function civil(day: number): { y: number; m: number; d: number } {
  const z = day + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return { y: y + (m <= 2 ? 1 : 0), m, d };
}

/** Local wall-clock seconds (as if UTC) at a unix time. */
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

/** "N unit" ("1 month", "7 days", "90 minutes", "24h", "7d"), else null. */
export function parseAmount(text: string): Amount | null {
  const t = text.trim();
  const m = /^(\d{1,9})(.*)$/.exec(t);
  if (!m) return null;
  const unit = unitOf(m[2].trim());
  if (!unit) return null;
  return { n: Number(m[1]), unit };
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

/** A local day moved n units (day, week, month or year; others leave it). */
export function shiftDay(day: number, n: number, unit: FilterUnit): number {
  if (unit === "day") return day + n;
  if (unit === "week") return day + n * 7;
  if (unit === "month") return addMonths(day, n);
  if (unit === "year") return addMonths(day, n * 12);
  return day;
}

/** A time moved n units: minutes and hours exactly, the rest on the local calendar at the same time of day. */
export function shiftAt(clock: FilterClock, at: number, n: number, unit: FilterUnit): number {
  if (unit === "minute") return at + n * 60;
  if (unit === "hour") return at + n * 3600;
  const local = localSecs(clock, at);
  const day = dayOfLocal(local);
  const tod = local - day * DAY;
  return instantOfLocal(clock, shiftDay(day, n, unit) * DAY + tod);
}

function parseTwoDigits(s: string, i: number): number {
  const a = s.charCodeAt(i) - 48;
  const b = s.charCodeAt(i + 1) - 48;
  if (a < 0 || a > 9 || b < 0 || b > 9) return -1;
  return a * 10 + b;
}

function parseFourDigits(s: string, i: number): number {
  const a = s.charCodeAt(i) - 48;
  const b = s.charCodeAt(i + 1) - 48;
  const c = s.charCodeAt(i + 2) - 48;
  const d = s.charCodeAt(i + 3) - 48;
  if ((a | b | c | d) < 0 || a > 9 || b > 9 || c > 9 || d > 9) return -1;
  return a * 1000 + b * 100 + c * 10 + d;
}

/** Fast pure-integer YYYY-MM-DD prefix parser (zero regex, zero Date/timezone calls). */
function parseDateOnlyDay(text: string): number | null {
  const t = text.trim();
  if (t.length < 10 || t.charCodeAt(4) !== 45 || t.charCodeAt(7) !== 45) return null;
  const y = parseFourDigits(t, 0);
  const mo = parseTwoDigits(t, 5);
  const d = parseTwoDigits(t, 8);
  if (y < 0 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
  return daysFromCivil(y, mo, d);
}

/** Internal moment parser that computes localMidnight (`at`) lazily only when `needDateOnlyAt` is true. */
function parseMomentInternal(text: string, clock: FilterClock, needDateOnlyAt: boolean): Moment | null {
  const t = text.trim();
  if (t.length < 10 || t.charCodeAt(4) !== 45 || t.charCodeAt(7) !== 45) return null;
  const y = parseFourDigits(t, 0);
  const mo = parseTwoDigits(t, 5);
  const d = parseTwoDigits(t, 8);
  if (y < 0 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
  const day = daysFromCivil(y, mo, d);
  if (t.length < 16) {
    return { dateOnly: true, day, at: needDateOnlyAt ? localMidnight(clock, day) : 0 };
  }
  const sep = t.charCodeAt(10);
  if ((sep !== 84 && sep !== 116 && sep !== 32) || t.charCodeAt(13) !== 58) {
    return { dateOnly: true, day, at: needDateOnlyAt ? localMidnight(clock, day) : 0 };
  }
  const hour = parseTwoDigits(t, 11);
  const minute = parseTwoDigits(t, 14);
  if (hour < 0 || minute < 0) {
    return { dateOnly: true, day, at: needDateOnlyAt ? localMidnight(clock, day) : 0 };
  }
  let second = 0;
  let pos = 16;
  if (pos + 2 < t.length && t.charCodeAt(pos) === 58) {
    const s2 = parseTwoDigits(t, pos + 1);
    if (s2 >= 0) {
      second = s2;
      pos += 3;
    }
  }
  if (pos < t.length && t.charCodeAt(pos) === 46) {
    pos += 1;
    while (pos < t.length) {
      const ch = t.charCodeAt(pos);
      if (ch < 48 || ch > 57) break;
      pos += 1;
    }
  }
  if (hour > 23 || minute > 59 || second > 60) return null;
  const wall = day * DAY + hour * 3600 + minute * 60 + second;
  let at: number;
  if (pos === t.length) {
    at = instantOfLocal(clock, wall);
  } else if (pos + 1 === t.length && (t.charCodeAt(pos) === 90 || t.charCodeAt(pos) === 122)) {
    at = wall;
  } else if (
    pos + 6 === t.length &&
    (t.charCodeAt(pos) === 43 || t.charCodeAt(pos) === 45) &&
    t.charCodeAt(pos + 3) === 58
  ) {
    const zh = parseTwoDigits(t, pos + 1);
    const zm = parseTwoDigits(t, pos + 4);
    if (zh < 0 || zm < 0) return null;
    const off = zh * 3600 + zm * 60;
    at = wall - (t.charCodeAt(pos) === 45 ? -off : off);
  } else {
    // Anything after the time but a zone (a range's " -> ...") reads as local.
    if (t.charCodeAt(pos) !== 32) return null;
    at = instantOfLocal(clock, wall);
  }
  return { dateOnly: false, day: dayOfLocal(localSecs(clock, at)), at };
}

/** The moment a field's text names, or null. */
export function parseMoment(text: string, clock: FilterClock): Moment | null {
  return parseMomentInternal(text, clock, true);
}

/** A moment moved by an amount: a whole day by whole days stays a day. */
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

/** BASE [(+|-) N unit] with BASE today, now, a date or a time, else null. */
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

const two = (v: number) => String(v).padStart(2, "0");

/** A moment as a field stores it: YYYY-MM-DD, or a local YYYY-MM-DDTHH:MM. */
export function formatMoment(clock: FilterClock, m: Moment): string {
  if (m.dateOnly) {
    const c = civil(m.day);
    return `${c.y}-${two(c.m)}-${two(c.d)}`;
  }
  const local = localSecs(clock, m.at);
  const c = civil(dayOfLocal(local));
  const tod = local - dayOfLocal(local) * DAY;
  return `${c.y}-${two(c.m)}-${two(c.d)}T${two(Math.floor(tod / 3600))}:${two(Math.floor((tod % 3600) / 60))}`;
}

/** A value an automation sets: "today + 7 days" and the like become the date they name; anything else stays. */
export function resolveDateValue(text: string, clock: FilterClock): string {
  const t = text.trim();
  const relative = wordThen(t, "today") || wordThen(t, "now");
  if (!relative) {
    if (!parseMoment(t, clock)) return text;
    if (!t.includes(" +") && !t.includes(" -")) return text;
  }
  const m = parseDateExpr(t, clock);
  return m ? formatMoment(clock, m) : text;
}

/** Lowercased and trimmed, with the yes / no spellings made one. */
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

/** Ops that read no value. */
export const NO_VALUE_OPS = new Set([
  "is_empty",
  "is_not_empty",
  "is_today",
  "is_overdue",
  "is_today_or_overdue",
  "this_week",
  "calendar_week",
  "next_7_days",
  "this_month",
  "last_week",
  "last_month",
]);
/** Ops whose value is an amount ("N unit"). */
export const AMOUNT_OPS = new Set(["ago_more", "within_last", "within_next", "unchanged_for"]);
/** Ops whose value is a date expression. */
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

/** Whether an anchor day with `rule` projects onto `targetDay` strictly after `startDay`. */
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

/** Ops that can evaluate recurring dates. */
export const RECURRENCE_OPS = new Set([
  "is_today",
  "is_today_or_overdue",
  "this_week",
  "next_7_days",
  "calendar_week",
  "last_week",
  "this_month",
  "last_month",
]);

export type CompiledRowKind =
  | "force_false"
  | "always_true"
  | "always_false"
  | "is_empty"
  | "is_not_empty"
  | "is_today"
  | "is_overdue"
  | "is_today_or_overdue"
  | "day_range"
  | "unchanged_for"
  | "ago_more"
  | "within_last"
  | "within_next"
  | "before"
  | "after"
  | "is_any_of"
  | "is_none_of"
  | "is"
  | "is_not"
  | "contains"
  | "does_not_contain"
  | "compare";

export interface CompiledFilterRow<TMeta = unknown> {
  field: string;
  op: string;
  value: string;
  join: "and" | "or";
  kind: CompiledRowKind;
  today: number;
  rangeStart: number;
  rangeEnd: number;
  wholeDaysUnit: boolean;
  cutoffDay: number;
  cutoffAt: number;
  dateExpr: Moment | null;
  tokenSet: Set<string> | null;
  hasFalseToken: boolean;
  expected: string;
  needleLow: string;
  numVal: number | null;
  meta?: TMeta;
}

export interface CompiledFilterPlan<TMeta = unknown> {
  clock: FilterClock;
  today: number;
  needsRecurrence: boolean;
  hasEnabled: boolean;
  rows: CompiledFilterRow<TMeta>[];
}

export interface CompileFilterPlanOptions<TMeta = unknown> {
  clock?: FilterClock;
  /** Skip rows with blank field or op (default true, matching factsMatch/mobile; false for web collectionEngine). */
  skipEmptyFieldOrOp?: boolean;
  /** Optional dynamic value resolver (e.g. `{{user}}`, `{{self}}`, `{{page}}`). */
  resolveValue?: (
    rawValue: string,
    row: FilterRowLike,
  ) => { value: string; forceFalse?: boolean; meta?: TMeta };
}

function compileSingleRow<TMeta = unknown>(
  row: FilterRowLike,
  clock: FilterClock,
  today: number,
  resolvedValue: string,
  forceFalse: boolean,
  meta?: TMeta,
): CompiledFilterRow<TMeta> {
  const base: CompiledFilterRow<TMeta> = {
    field: row.field,
    op: row.op,
    value: resolvedValue,
    join: row.join === "or" ? "or" : "and",
    kind: "always_false",
    today,
    rangeStart: 0,
    rangeEnd: 0,
    wholeDaysUnit: false,
    cutoffDay: 0,
    cutoffAt: 0,
    dateExpr: null,
    tokenSet: null,
    hasFalseToken: false,
    expected: "",
    needleLow: "",
    numVal: null,
    meta,
  };

  if (forceFalse) {
    base.kind = "force_false";
    return base;
  }

  const op = row.op;
  if (op === "is_empty") {
    base.kind = "is_empty";
    return base;
  }
  if (op === "is_not_empty") {
    base.kind = "is_not_empty";
    return base;
  }
  if (op === "is_today") {
    base.kind = "is_today";
    return base;
  }
  if (op === "is_overdue") {
    base.kind = "is_overdue";
    return base;
  }
  if (op === "is_today_or_overdue") {
    base.kind = "is_today_or_overdue";
    return base;
  }
  if (op === "this_week" || op === "next_7_days") {
    base.kind = "day_range";
    base.rangeStart = today;
    base.rangeEnd = today + 7;
    return base;
  }
  if (op === "calendar_week") {
    const dowMon = (((today + 3) % 7) + 7) % 7;
    const start = today - dowMon;
    base.kind = "day_range";
    base.rangeStart = start;
    base.rangeEnd = start + 6;
    return base;
  }
  if (op === "last_week") {
    const dowMon = (((today + 3) % 7) + 7) % 7;
    const thisMon = today - dowMon;
    base.kind = "day_range";
    base.rangeStart = thisMon - 7;
    base.rangeEnd = thisMon - 1;
    return base;
  }
  if (op === "this_month") {
    const c = civil(today);
    const start = daysFromCivil(c.y, c.m, 1);
    base.kind = "day_range";
    base.rangeStart = start;
    base.rangeEnd = start + daysInMonth(c.y, c.m) - 1;
    return base;
  }
  if (op === "last_month") {
    const c = civil(today);
    const py = c.m === 1 ? c.y - 1 : c.y;
    const pm = c.m === 1 ? 12 : c.m - 1;
    const start = daysFromCivil(py, pm, 1);
    base.kind = "day_range";
    base.rangeStart = start;
    base.rangeEnd = start + daysInMonth(py, pm) - 1;
    return base;
  }
  if (AMOUNT_OPS.has(op)) {
    const amt = parseAmount(resolvedValue);
    if (!amt) {
      base.kind = "always_false";
      return base;
    }
    base.wholeDaysUnit = wholeDays(amt.unit);
    if (op === "unchanged_for") {
      base.kind = "unchanged_for";
      base.cutoffAt = shiftAt(clock, clock.now, -amt.n, amt.unit);
      return base;
    }
    if (op === "ago_more") {
      base.kind = "ago_more";
      base.cutoffDay = shiftDay(today, -amt.n, amt.unit);
      base.cutoffAt = shiftAt(clock, clock.now, -amt.n, amt.unit);
      return base;
    }
    if (op === "within_last") {
      base.kind = "within_last";
      base.cutoffDay = shiftDay(today, -amt.n, amt.unit);
      base.cutoffAt = shiftAt(clock, clock.now, -amt.n, amt.unit);
      return base;
    }
    base.kind = "within_next";
    base.cutoffDay = shiftDay(today, amt.n, amt.unit);
    base.cutoffAt = shiftAt(clock, clock.now, amt.n, amt.unit);
    return base;
  }
  if (op === "before" || op === "after") {
    const x = parseDateExpr(resolvedValue, clock);
    if (!x) {
      base.kind = "always_false";
      return base;
    }
    base.kind = op;
    base.dateExpr = x;
    return base;
  }
  if (op === "is_any_of" || op === "is_none_of") {
    const set = new Set<string>();
    let hasFalse = false;
    const parts = resolvedValue.split(",");
    for (let i = 0; i < parts.length; i++) {
      const tok = canonValue(parts[i]);
      if (tok !== "") {
        set.add(tok);
        if (tok === "false") hasFalse = true;
      }
    }
    if (set.size === 0) {
      base.kind = "always_true";
      return base;
    }
    base.kind = op;
    base.tokenSet = set;
    base.hasFalseToken = hasFalse;
    return base;
  }

  const expected = canonValue(resolvedValue);
  if (expected === "") {
    base.kind = "always_true";
    return base;
  }
  base.expected = expected;

  if (op === "is" || op === "is_not") {
    base.kind = op;
    return base;
  }
  if (op === "contains" || op === "does_not_contain") {
    base.kind = op;
    base.needleLow = resolvedValue.trim().toLowerCase();
    return base;
  }
  if (op === "gt" || op === "lt" || op === "gte" || op === "lte" || op === ">=" || op === "<=") {
    base.kind = "compare";
    base.needleLow = resolvedValue.trim().toLowerCase();
    base.numVal = numberOf(base.needleLow);
    if (base.numVal === null) {
      base.dateExpr = parseDateExpr(resolvedValue, clock);
    }
    return base;
  }

  base.kind = "always_false";
  return base;
}

/**
 * Compiles filter rows once per collection pass: hoists clock + today, pre-parses
 * date expressions, amounts, token sets, and dynamic tokens, and skips recurrence
 * scanning when no recurrence-capable ops are present.
 */
export function compileFilterPlan<TMeta = unknown>(
  rows: readonly FilterRowLike[],
  opts?: CompileFilterPlanOptions<TMeta>,
): CompiledFilterPlan<TMeta> {
  const clock = opts?.clock ?? systemClock();
  const skipEmpty = opts?.skipEmptyFieldOrOp !== false;
  const resolveValue = opts?.resolveValue;

  let hasAnyEnabled = false;
  let needsToday = false;
  let needsRecurrence = false;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.disabled) continue;
    if (skipEmpty && (!r.field?.trim() || !r.op?.trim())) continue;
    hasAnyEnabled = true;
    const op = r.op;
    if (RECURRENCE_OPS.has(op)) {
      needsRecurrence = true;
      needsToday = true;
    } else if (op === "is_overdue" || AMOUNT_OPS.has(op)) {
      needsToday = true;
    }
  }

  if (!hasAnyEnabled) {
    return { clock, today: 0, needsRecurrence: false, hasEnabled: false, rows: [] };
  }

  const today = needsToday ? todayOf(clock) : 0;
  const compiled: CompiledFilterRow<TMeta>[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.disabled) continue;
    if (skipEmpty && (!r.field?.trim() || !r.op?.trim())) continue;
    const rawVal = r.value ?? "";
    let resolvedVal = rawVal;
    let forceFalse = false;
    let meta: TMeta | undefined;
    if (resolveValue) {
      const res = resolveValue(rawVal, r);
      resolvedVal = res.value;
      forceFalse = Boolean(res.forceFalse);
      meta = res.meta;
    }
    compiled.push(compileSingleRow(r, clock, today, resolvedVal, forceFalse, meta));
  }

  return {
    clock,
    today,
    needsRecurrence,
    hasEnabled: compiled.length > 0,
    rows: compiled,
  };
}

/** Evaluates one pre-compiled filter row against a field value. */
export function evalCompiledRow<TMeta = unknown>(
  raw: string,
  row: CompiledFilterRow<TMeta>,
  clock: FilterClock,
  changedAt = "",
  hasField = true,
  recurrence: FilterRecurrence | null = null,
): boolean {
  switch (row.kind) {
    case "always_true":
      return true;
    case "force_false":
    case "always_false":
      return false;
    case "is_empty":
      return raw.trim() === "";
    case "is_not_empty":
      return raw.trim() !== "";
    case "is_today": {
      const day = parseDateOnlyDay(raw);
      if (day === null) return false;
      if (day === row.today) return true;
      return day < row.today && recursOnDay(day, recurrence, row.today);
    }
    case "is_overdue": {
      const day = parseDateOnlyDay(raw);
      return day !== null && day < row.today;
    }
    case "is_today_or_overdue": {
      const day = parseDateOnlyDay(raw);
      if (day === null) return false;
      if (recurrence) {
        return day === row.today || (day < row.today && recursOnDay(day, recurrence, row.today));
      }
      return day <= row.today;
    }
    case "day_range": {
      const day = parseDateOnlyDay(raw);
      if (day === null) return false;
      if (day >= row.rangeStart && day <= row.rangeEnd) return true;
      return day < row.rangeStart && recursInRange(day, recurrence, row.rangeStart, row.rangeEnd);
    }
    case "unchanged_for": {
      if (!hasField) return false;
      const since = parseMomentInternal(changedAt, clock, true);
      if (!since) return false;
      return since.at <= row.cutoffAt;
    }
    case "ago_more": {
      const m = parseMomentInternal(raw, clock, !row.wholeDaysUnit);
      if (!m) return false;
      return m.dateOnly && row.wholeDaysUnit ? m.day <= row.cutoffDay : m.at <= row.cutoffAt;
    }
    case "within_last": {
      const m = parseMomentInternal(raw, clock, !row.wholeDaysUnit);
      if (!m) return false;
      return m.dateOnly && row.wholeDaysUnit
        ? m.day >= row.cutoffDay && m.day <= row.today
        : m.at >= row.cutoffAt && m.at <= clock.now;
    }
    case "within_next": {
      const m = parseMomentInternal(raw, clock, !row.wholeDaysUnit);
      if (!m) return false;
      return m.dateOnly && row.wholeDaysUnit
        ? m.day >= row.today && m.day <= row.cutoffDay
        : m.at >= clock.now && m.at <= row.cutoffAt;
    }
    case "before":
    case "after": {
      const x = row.dateExpr;
      if (!x) return false;
      const m = parseMomentInternal(raw, clock, !x.dateOnly);
      if (!m) return false;
      const c = m.dateOnly && x.dateOnly ? m.day - x.day : m.at - x.at;
      return row.kind === "before" ? c < 0 : c > 0;
    }
    case "is_any_of": {
      const actual = canonValue(raw);
      return (row.hasFalseToken && actual === "") || Boolean(row.tokenSet?.has(actual));
    }
    case "is_none_of": {
      const actual = canonValue(raw);
      return !((row.hasFalseToken && actual === "") || Boolean(row.tokenSet?.has(actual)));
    }
    case "is": {
      const actual = canonValue(raw);
      return (row.expected === "false" && actual === "") || actual === row.expected;
    }
    case "is_not": {
      const actual = canonValue(raw);
      return !(row.expected === "false" && actual === "") && actual !== row.expected;
    }
    case "contains":
      return raw.trim().toLowerCase().includes(row.needleLow);
    case "does_not_contain":
      return !raw.trim().toLowerCase().includes(row.needleLow);
    case "compare": {
      const al = raw.trim().toLowerCase();
      if (al === "") return false;
      let cmp: number;
      if (row.numVal !== null) {
        const a = numberOf(al);
        if (a !== null) {
          cmp = a - row.numVal;
        } else {
          cmp = al < row.needleLow ? -1 : al > row.needleLow ? 1 : 0;
        }
      } else if (row.dateExpr) {
        const ma = parseMomentInternal(raw, clock, !row.dateExpr.dateOnly);
        if (ma) {
          cmp = ma.dateOnly && row.dateExpr.dateOnly ? ma.day - row.dateExpr.day : ma.at - row.dateExpr.at;
        } else {
          cmp = al < row.needleLow ? -1 : al > row.needleLow ? 1 : 0;
        }
      } else {
        cmp = al < row.needleLow ? -1 : al > row.needleLow ? 1 : 0;
      }
      if (row.op === "gt") return cmp > 0;
      if (row.op === "lt") return cmp < 0;
      if (row.op === "gte" || row.op === ">=") return cmp >= 0;
      return cmp <= 0;
    }
  }
}

/** Evaluates a compiled filter plan against a page's facts. */
export function evalCompiledPlan(plan: CompiledFilterPlan, f: FilterFacts): boolean {
  if (!plan.hasEnabled) return true;
  const rec = plan.needsRecurrence ? detectFilterRecurrence(f.props) : null;
  let hasEnabled = false;
  let groupOk = true;
  const rows = plan.rows;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (hasEnabled && row.join === "or") {
      if (groupOk) return true;
      groupOk = true;
    }
    hasEnabled = true;
    if (!groupOk) continue;
    const has =
      Object.prototype.hasOwnProperty.call(f.props, row.field) ||
      row.field === "title" ||
      row.field === "created_at" ||
      row.field === "updated_at";
    const fieldTime =
      f.times && Object.prototype.hasOwnProperty.call(f.times, row.field)
        ? f.times[row.field]
        : f.updated_at;
    if (!evalCompiledRow(factText(f, row.field), row, plan.clock, fieldTime, has, rec)) {
      groupOk = false;
    }
  }
  return !hasEnabled || groupOk;
}

/**
 * Whether one row holds for a field's text. `changedAt` is when the field
 * last changed value (unchanged_for), `hasField` whether the page has it, and
 * `recurrence` an optional recurrence rule on the page for `is_today` / `this_week`.
 */
export function rowHolds(
  raw: string,
  row: FilterRowLike,
  clock: FilterClock,
  changedAt = "",
  hasField = true,
  recurrence: FilterRecurrence | null = null,
): boolean {
  const op = row.op;
  if (op === "is_empty") return raw.trim() === "";
  if (op === "is_not_empty") return raw.trim() !== "";
  if (
    op === "is_today" ||
    op === "is_overdue" ||
    op === "is_today_or_overdue" ||
    op === "this_week" ||
    op === "calendar_week" ||
    op === "next_7_days" ||
    op === "this_month" ||
    op === "last_week" ||
    op === "last_month"
  ) {
    const day = parseDateOnlyDay(raw);
    if (day === null) return false;
    const today = todayOf(clock);
    if (op === "is_today") {
      if (day === today) return true;
      return day < today && recursOnDay(day, recurrence, today);
    }
    if (op === "is_overdue") return day < today;
    if (op === "is_today_or_overdue") {
      if (recurrence) {
        return day === today || (day < today && recursOnDay(day, recurrence, today));
      }
      return day <= today;
    }
    if (op === "this_week" || op === "next_7_days") {
      if (day >= today && day <= today + 7) return true;
      return day < today && recursInRange(day, recurrence, today, today + 7);
    }
    if (op === "calendar_week") {
      const dowMon = (((today + 3) % 7) + 7) % 7;
      const start = today - dowMon;
      const end = start + 6;
      if (day >= start && day <= end) return true;
      return day < start && recursInRange(day, recurrence, start, end);
    }
    if (op === "last_week") {
      const dowMon = (((today + 3) % 7) + 7) % 7;
      const thisMon = today - dowMon;
      const start = thisMon - 7;
      const end = thisMon - 1;
      if (day >= start && day <= end) return true;
      return day < start && recursInRange(day, recurrence, start, end);
    }
    const c = civil(today);
    if (op === "this_month") {
      const start = daysFromCivil(c.y, c.m, 1);
      const end = start + daysInMonth(c.y, c.m) - 1;
      if (day >= start && day <= end) return true;
      return day < start && recursInRange(day, recurrence, start, end);
    }
    // last_month
    const py = c.m === 1 ? c.y - 1 : c.y;
    const pm = c.m === 1 ? 12 : c.m - 1;
    const start = daysFromCivil(py, pm, 1);
    const end = start + daysInMonth(py, pm) - 1;
    if (day >= start && day <= end) return true;
    return day < start && recursInRange(day, recurrence, start, end);
  }
  if (AMOUNT_OPS.has(op)) {
    const amt = parseAmount(row.value);
    if (!amt) return false;
    if (op === "unchanged_for") {
      if (!hasField) return false;
      const since = parseMomentInternal(changedAt, clock, true);
      if (!since) return false;
      return since.at <= shiftAt(clock, clock.now, -amt.n, amt.unit);
    }
    const whole = wholeDays(amt.unit);
    const m = parseMomentInternal(raw, clock, !whole);
    if (!m) return false;
    const days = m.dateOnly && whole;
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
    const x = parseDateExpr(row.value, clock);
    if (!x) return false;
    const m = parseMomentInternal(raw, clock, !x.dateOnly);
    if (!m) return false;
    const c = m.dateOnly && x.dateOnly ? m.day - x.day : m.at - x.at;
    return op === "before" ? c < 0 : c > 0;
  }
  const actual = canonValue(raw);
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
  if (op === "gt" || op === "lt" || op === "gte" || op === "lte" || op === ">=" || op === "<=") {
    if (actual === "") return false;
    const al = raw.trim().toLowerCase();
    const bl = row.value.trim().toLowerCase();
    const a = numberOf(al);
    const b = numberOf(bl);
    let cmp: number;
    if (a !== null && b !== null) {
      cmp = a - b;
    } else {
      // Date / datetime / relative date expressions ("2026-12-15", "today", "today + 7 days")
      const mb = parseDateExpr(row.value, clock);
      const ma = mb ? parseMomentInternal(raw, clock, !mb.dateOnly) : null;
      if (ma && mb) {
        cmp = ma.dateOnly && mb.dateOnly ? ma.day - mb.day : ma.at - mb.at;
      } else {
        cmp = al < bl ? -1 : al > bl ? 1 : 0;
      }
    }
    if (op === "gt") return cmp > 0;
    if (op === "lt") return cmp < 0;
    if (op === "gte" || op === ">=") return cmp >= 0;
    return cmp <= 0;
  }
  // An op this version does not know never matches.
  return false;
}

function factText(f: FilterFacts, field: string): string {
  if (field === "title") return f.title;
  if (field === "created_at") return f.created_at ?? "";
  if (field === "updated_at") return f.updated_at;
  if (Object.prototype.hasOwnProperty.call(f.props, field)) {
    const v = f.props[field];
    if (v !== undefined && v !== null) return String(v);
  }
  if (field === "id" && f.id !== undefined) return String(f.id);
  return "";
}

/** Whether the filter rows hold for a page's facts (as core/filters.dyn item_matches). */
export function factsMatch(f: FilterFacts, rows: readonly FilterRowLike[], clock: FilterClock): boolean {
  return evalCompiledPlan(compileFilterPlan(rows, { clock }), f);
}
