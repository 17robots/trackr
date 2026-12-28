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
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

function civil(day: number): { y: number; m: number; d: number } {
  const t = new Date(day * 86400000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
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

/** The moment a field's text names, or null. */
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
      // Anything after the time but a zone (a range's " -> ...") reads as local.
      if (rest[0] !== " ") return null;
      at = instantOfLocal(clock, wall);
    }
  }
  return { dateOnly: false, day: dayOfLocal(localSecs(clock, at)), at };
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

const DAY_PREFIX = /^\d{4}-\d{2}-\d{2}/;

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
  const actual = canonValue(raw);
  const op = row.op;
  if (op === "is_empty") return actual === "";
  if (op === "is_not_empty") return actual !== "";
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
    if (op === "this_week" || op === "next_7_days") {
      if (m.day >= today && m.day <= today + 7) return true;
      return m.day < today && recursInRange(m.day, recurrence, today, today + 7);
    }
    if (op === "calendar_week") {
      const dowMon = (((today + 3) % 7) + 7) % 7;
      const start = today - dowMon;
      const end = start + 6;
      if (m.day >= start && m.day <= end) return true;
      return m.day < start && recursInRange(m.day, recurrence, start, end);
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
    // last_month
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
      const ma = parseMoment(raw, clock);
      const mb = parseDateExpr(row.value, clock);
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
  const rec = detectFilterRecurrence(f.props);
  let hasEnabled = false;
  let groupOk = true;
  for (const row of rows) {
    if (row.disabled || !row.field.trim() || !row.op.trim()) continue;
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
      f.times && Object.prototype.hasOwnProperty.call(f.times, row.field) ? f.times[row.field] : f.updated_at;
    if (!rowHolds(factText(f, row.field), row, clock, fieldTime, has, rec)) {
      groupOk = false;
    }
  }
  return !hasEnabled || groupOk;
}
