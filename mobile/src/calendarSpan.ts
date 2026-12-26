import type { PropValue, TrackrNode } from "./types";

export interface DateSpan {
  start: string;
  /** Empty string for single-day events; YYYY-MM-DD > start for multi-day events. */
  end: string;
}

export interface CalendarFieldLike {
  name: string;
  kind?: string;
}

const ISO_DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const END_FIELD_NAME_RE = /^(end|end_date|enddate|end date|due|due_date|deadline|finish|finish_date)$/i;
const END_FIELD_HINT_RE = /end|finish|until|deadline|due/i;

export function toIsoDate(year: number, month0: number, day: number): string {
  return `${year}-${String(month0 + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parseIsoParts(iso: string): [number, number, number] | null {
  const m = iso.match(ISO_DATE_ONLY_RE);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!y || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return [y, mo, d];
}

export function shiftIsoDay(iso: string, deltaDays: number): string {
  const parts = parseIsoParts(iso);
  if (!parts) return iso;
  const dt = new Date(parts[0], parts[1] - 1, parts[2] + deltaDays);
  return toIsoDate(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

/** Whole calendar days from startIso to endIso (0 when equal). Uses UTC to avoid DST off-by-one. */
export function diffIsoDays(startIso: string, endIso: string): number {
  const p0 = parseIsoParts(startIso);
  const p1 = parseIsoParts(endIso);
  if (!p0 || !p1) return 0;
  const t0 = Date.UTC(p0[0], p0[1] - 1, p0[2]);
  const t1 = Date.UTC(p1[0], p1[1] - 1, p1[2]);
  return Math.round((t1 - t0) / 86_400_000);
}

/**
 * Parse a single ISO date ("2026-12-22"), date+time ("2026-12-22T09:00"),
 * or inline date range ("2026-12-22 -> 2026-12-25", "..", "→", "/", "to", "–", "—").
 */
export function parseDateRangeStr(raw: unknown): DateSpan | null {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const rangeMatch = s.match(
    /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2})?)?(?:\s*(?:->|→|\.\.|\/|\bto\b|–|—)\s*(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2})?)?)?/i,
  );
  if (rangeMatch) {
    const start = rangeMatch[1];
    if (!parseIsoParts(start)) return null;
    const rawEnd = rangeMatch[2] || "";
    const end = rawEnd && parseIsoParts(rawEnd) && rawEnd > start ? rawEnd : "";
    return { start, end };
  }
  const fallback = s.match(/(\d{4}-\d{2}-\d{2})/);
  if (fallback && parseIsoParts(fallback[1])) {
    return { start: fallback[1], end: "" };
  }
  return null;
}

/**
 * Resolve the end-date field for Calendar view, matching web's `defaultEndDateField` semantics:
 * 1. Explicit `configuredEndDateField` (when set and !== primaryDateField)
 * 2. Second date-kind field (preferring one whose name hints at end/due/deadline)
 * 3. Any field explicitly named end / end_date / endDate / End Date / due / deadline
 */
export function resolveCalendarEndDateField(
  fields: CalendarFieldLike[],
  primaryDateField: string,
  configuredEndDateField?: string,
): string {
  const explicit = (configuredEndDateField || "").trim();
  if (explicit) {
    return explicit !== primaryDateField ? explicit : "";
  }
  const otherDateFields = fields.filter(
    (f) => f.kind === "date" && f.name !== primaryDateField,
  );
  if (otherDateFields.length > 0) {
    const hinted = otherDateFields.find((f) => END_FIELD_HINT_RE.test(f.name));
    return (hinted ?? otherDateFields[0]).name;
  }
  const byName = fields.find(
    (f) => f.name !== primaryDateField && END_FIELD_NAME_RE.test(f.name.trim()),
  );
  return byName ? byName.name : "";
}

/** Extract a node's `{ start, end }` span from either an inline range or separate start/end fields. */
export function extractNodeDateSpan(
  node: Pick<TrackrNode, "updated_at" | "props">,
  dateField: string,
  endDateField?: string,
): DateSpan | null {
  const effectiveEndField =
    endDateField && endDateField !== dateField ? endDateField : "";
  if (dateField === "updated_at") {
    const startSpan = parseDateRangeStr(node.updated_at);
    if (!startSpan) return null;
    const endSpan = effectiveEndField
      ? parseDateRangeStr(node.props?.[effectiveEndField])
      : null;
    const end = endSpan && endSpan.start > startSpan.start ? endSpan.start : "";
    return { start: startSpan.start, end };
  }
  const startSpan = parseDateRangeStr(node.props?.[dateField]);
  if (!startSpan) return null;
  if (startSpan.end && startSpan.end > startSpan.start) {
    return startSpan;
  }
  if (effectiveEndField) {
    const endSpan = parseDateRangeStr(node.props?.[effectiveEndField]);
    if (endSpan && endSpan.start > startSpan.start) {
      return { start: startSpan.start, end: endSpan.start };
    }
  }
  return { start: startSpan.start, end: "" };
}

/**
 * Expand `[startIso, endIso]` into every covered YYYY-MM-DD day, optionally clamped to
 * `[windowStartIso, windowEndIso]` so multi-month events render across every visible page
 * without allocating dates far outside the viewport.
 */
export function expandSpanDays(
  startIso: string,
  endIso: string,
  windowStartIso?: string,
  windowEndIso?: string,
  maxDays = 366,
): string[] {
  if (!parseIsoParts(startIso)) return [];
  const effectiveEnd = endIso && endIso > startIso ? endIso : startIso;
  if (windowStartIso && effectiveEnd < windowStartIso) return [];
  if (windowEndIso && startIso > windowEndIso) return [];

  const clampedStart =
    windowStartIso && startIso < windowStartIso ? windowStartIso : startIso;
  const clampedEnd =
    windowEndIso && effectiveEnd > windowEndIso ? windowEndIso : effectiveEnd;

  const spanDays = Math.min(maxDays, Math.max(0, diffIsoDays(clampedStart, clampedEnd)));
  const out: string[] = [];
  for (let off = 0; off <= spanDays; off++) {
    out.push(shiftIsoDay(clampedStart, off));
  }
  return out;
}

const SHORT_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

export function formatShortDate(iso: string): string {
  const parts = parseIsoParts(iso);
  if (!parts) return iso;
  return `${SHORT_MONTHS[parts[1] - 1] ?? ""} ${parts[2]}`;
}

/**
 * Format a compact multi-day badge for the selected-day agenda, e.g.:
 * "Dec 22 → Dec 25 · Day 2 of 4"
 */
export function formatMultiDayAgendaLabel(
  startIso: string,
  endIso: string,
  currentIso: string,
): string {
  const totalDays = diffIsoDays(startIso, endIso) + 1;
  const dayNum = Math.min(totalDays, Math.max(1, diffIsoDays(startIso, currentIso) + 1));
  return `${formatShortDate(startIso)} → ${formatShortDate(endIso)} · Day ${dayNum} of ${totalDays}`;
}

/**
 * Check whether a node has any date property (single date, inline range, or start+end pair)
 * that covers `targetIso` (YYYY-MM-DD). Used for Daily Note agenda matching.
 */
export function nodeCoversIsoDate(
  props: Record<string, PropValue> | undefined,
  targetIso: string,
): boolean {
  if (!props || !parseIsoParts(targetIso)) return false;
  let startCandidate: string | null = null;
  let endCandidate: string | null = null;

  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("_")) continue;
    if (typeof v !== "string") continue;
    const span = parseDateRangeStr(v);
    if (!span) continue;
    if (span.end) {
      if (targetIso >= span.start && targetIso <= span.end) return true;
    } else if (span.start === targetIso) {
      return true;
    }
    const low = k.trim().toLowerCase();
    if (END_FIELD_NAME_RE.test(low)) {
      if (!endCandidate || span.start > endCandidate) endCandidate = span.start;
    } else if (/start|date|begin|from|sched/i.test(low)) {
      if (!startCandidate || span.start < startCandidate) startCandidate = span.start;
    }
  }
  if (startCandidate && endCandidate && endCandidate > startCandidate) {
    return targetIso >= startCandidate && targetIso <= endCandidate;
  }
  return false;
}

/* ============================================================================
 * Recurring Calendar Instance Expansion (all 6 rules + month-end clamping)
 * ============================================================================ */

export type CalendarRecurrenceRule =
  | "daily"
  | "weekdays"
  | "weekly"
  | "biweekly"
  | "monthly"
  | "yearly";

export interface RecurringCalendarItemInput {
  id?: number;
  title?: string;
  updated_at?: string;
  props?: Record<string, PropValue>;
  /** Optional direct span override when not reading from `props`. */
  start?: string;
  end?: string;
  recurrence?: string;
}

export interface ExpandRecurringOptions {
  dateField?: string;
  endDateField?: string;
  recurrenceField?: string;
  maxInstances?: number;
}

export interface RecurringCalendarInstance {
  start: string;
  end: string;
  isOriginal: boolean;
  recurrence: CalendarRecurrenceRule | null;
  instanceKey: string;
}

function daysInCalendarMonth(year: number, month1: number): number {
  if (month1 === 2) {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  }
  return month1 === 4 || month1 === 6 || month1 === 9 || month1 === 11 ? 30 : 31;
}

function dayOfWeekUtc(iso: string): number {
  const p = parseIsoParts(iso);
  if (!p) return 0;
  return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
}

export function parseCalendarRecurrenceRule(raw: unknown): CalendarRecurrenceRule | null {
  if (raw === undefined || raw === null) return null;
  const low = String(raw).trim().toLowerCase();
  if (!low || low === "none" || low === "never" || low === "false" || low === "off") return null;
  if (low === "daily" || low === "every day" || low === "everyday" || low === "day") return "daily";
  if (
    low === "weekdays" ||
    low === "weekday" ||
    low === "every weekday" ||
    low === "mon-fri" ||
    low === "workdays"
  ) {
    return "weekdays";
  }
  if (low === "weekly" || low === "every week" || low === "week") return "weekly";
  if (
    low === "biweekly" ||
    low === "bi-weekly" ||
    low === "every 2 weeks" ||
    low === "every two weeks" ||
    low === "fortnightly"
  ) {
    return "biweekly";
  }
  if (low === "monthly" || low === "every month" || low === "month") return "monthly";
  if (low === "yearly" || low === "annually" || low === "annual" || low === "every year" || low === "year") {
    return "yearly";
  }
  return null;
}

export function detectCalendarRecurrence(
  props?: Record<string, PropValue> | null,
  recurrenceField?: string,
): CalendarRecurrenceRule | null {
  if (!props) return null;
  const explicit = recurrenceField?.trim();
  if (explicit && Object.prototype.hasOwnProperty.call(props, explicit)) {
    return parseCalendarRecurrenceRule(props[explicit]);
  }
  for (const [k, v] of Object.entries(props)) {
    const kl = k.trim().toLowerCase();
    if (kl === "recurrence" || kl === "repeat" || kl === "frequency") {
      const rule = parseCalendarRecurrenceRule(v);
      if (rule) return rule;
    }
  }
  return null;
}

function autoExtractItemSpan(
  item: RecurringCalendarItemInput,
  opts?: ExpandRecurringOptions,
): DateSpan | null {
  if (item.start) {
    const startSpan = parseDateRangeStr(item.start);
    if (!startSpan) return null;
    const endSpan = item.end ? parseDateRangeStr(item.end) : null;
    const end =
      startSpan.end ||
      (endSpan && endSpan.start > startSpan.start ? endSpan.start : "");
    return { start: startSpan.start, end };
  }
  const nodeLike: Pick<TrackrNode, "updated_at" | "props"> = {
    updated_at: item.updated_at ?? "",
    props: item.props ?? {},
  };
  if (opts?.dateField) {
    return extractNodeDateSpan(nodeLike, opts.dateField, opts.endDateField);
  }
  const props = item.props ?? {};
  const preferredKeys = ["Date", "date", "Start", "start", "start_date", "Due", "due", "due_date"];
  for (const key of preferredKeys) {
    if (Object.prototype.hasOwnProperty.call(props, key)) {
      const span = extractNodeDateSpan(nodeLike, key, opts?.endDateField);
      if (span) return span;
    }
  }
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("_") || typeof v !== "string") continue;
    const span = parseDateRangeStr(v);
    if (span) {
      if (opts?.endDateField) {
        return extractNodeDateSpan(nodeLike, k, opts.endDateField);
      }
      return span;
    }
  }
  return null;
}

/**
 * Expand a calendar item (single or multi-day, optionally recurring) into concrete
 * occurrences overlapping `[rangeStartIso, rangeEndIso]`.
 *
 * Supports all 6 recurrence rules (`daily`, `weekdays`, `weekly`, `biweekly`,
 * `monthly`, `yearly`), custom `frequency` property, month-end clamping
 * (e.g. Jan 31 -> Feb 28/29 -> Mar 31), and multi-month grid/week/day ranges.
 */
export function expandRecurringCalendarInstances(
  item: RecurringCalendarItemInput,
  rangeStartIso: string,
  rangeEndIso: string,
  opts?: ExpandRecurringOptions,
): RecurringCalendarInstance[] {
  if (!parseIsoParts(rangeStartIso) || !parseIsoParts(rangeEndIso) || rangeEndIso < rangeStartIso) {
    return [];
  }
  const span = autoExtractItemSpan(item, opts);
  if (!span) return [];

  const anchorStart = span.start;
  const durationDays = span.end && span.end > anchorStart ? diffIsoDays(anchorStart, span.end) : 0;
  const rule =
    item.recurrence !== undefined
      ? parseCalendarRecurrenceRule(item.recurrence)
      : detectCalendarRecurrence(item.props, opts?.recurrenceField);
  const maxInstances = Math.max(1, opts?.maxInstances ?? 500);
  const idTag = item.id !== undefined ? String(item.id) : "item";

  const makeInst = (instStart: string): RecurringCalendarInstance => {
    const instEnd = durationDays > 0 ? shiftIsoDay(instStart, durationDays) : "";
    const isOriginal = instStart === anchorStart;
    return {
      start: instStart,
      end: instEnd,
      isOriginal,
      recurrence: rule,
      instanceKey: `${idTag}@${instStart}`,
    };
  };

  const overlapsRange = (instStart: string): boolean => {
    const instEnd = durationDays > 0 ? shiftIsoDay(instStart, durationDays) : instStart;
    return instStart <= rangeEndIso && instEnd >= rangeStartIso;
  };

  if (!rule) {
    return overlapsRange(anchorStart) ? [makeInst(anchorStart)] : [];
  }

  // Event starts completely after the visible range
  if (anchorStart > rangeEndIso) return [];

  const out: RecurringCalendarInstance[] = [];
  // Earliest candidate start date that could still overlap rangeStartIso
  const earliestPossibleStart =
    durationDays > 0 ? shiftIsoDay(rangeStartIso, -durationDays) : rangeStartIso;
  const searchStart = earliestPossibleStart > anchorStart ? earliestPossibleStart : anchorStart;

  if (rule === "daily" || rule === "weekdays") {
    let cur = searchStart;
    while (cur <= rangeEndIso && out.length < maxInstances) {
      const dow = dayOfWeekUtc(cur);
      const ok = rule === "daily" || cur === anchorStart || (dow >= 1 && dow <= 5);
      if (ok && overlapsRange(cur)) {
        out.push(makeInst(cur));
      }
      cur = shiftIsoDay(cur, 1);
    }
    return out;
  }

  if (rule === "weekly" || rule === "biweekly") {
    const step = rule === "weekly" ? 7 : 14;
    const delta = diffIsoDays(anchorStart, searchStart);
    const firstStepIdx = delta <= 0 ? 0 : Math.ceil(delta / step);
    let cur = shiftIsoDay(anchorStart, firstStepIdx * step);
    while (cur <= rangeEndIso && out.length < maxInstances) {
      if (overlapsRange(cur)) {
        out.push(makeInst(cur));
      }
      cur = shiftIsoDay(cur, step);
    }
    return out;
  }

  const anchorParts = parseIsoParts(anchorStart)!;
  const rangeStartParts = parseIsoParts(searchStart)!;
  const rangeEndParts = parseIsoParts(rangeEndIso)!;

  if (rule === "monthly") {
    const anchorTotalMonths = anchorParts[0] * 12 + (anchorParts[1] - 1);
    const startTotalMonths = Math.max(
      anchorTotalMonths,
      rangeStartParts[0] * 12 + (rangeStartParts[1] - 1) - 1,
    );
    const endTotalMonths = rangeEndParts[0] * 12 + (rangeEndParts[1] - 1);
    for (let m = startTotalMonths; m <= endTotalMonths && out.length < maxInstances; m++) {
      const y = Math.floor(m / 12);
      const mo1 = m - y * 12 + 1;
      const d = Math.min(anchorParts[2], daysInCalendarMonth(y, mo1));
      const iso = toIsoDate(y, mo1 - 1, d);
      if (iso >= anchorStart && iso <= rangeEndIso && overlapsRange(iso)) {
        out.push(makeInst(iso));
      }
    }
    return out;
  }

  // yearly
  const startYear = Math.max(anchorParts[0], rangeStartParts[0] - 1);
  const endYear = rangeEndParts[0];
  for (let y = startYear; y <= endYear && out.length < maxInstances; y++) {
    const mo1 = anchorParts[1];
    const d = Math.min(anchorParts[2], daysInCalendarMonth(y, mo1));
    const iso = toIsoDate(y, mo1 - 1, d);
    if (iso >= anchorStart && iso <= rangeEndIso && overlapsRange(iso)) {
      out.push(makeInst(iso));
    }
  }
  return out;
}
