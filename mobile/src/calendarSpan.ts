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
