// Local-calendar date helpers. Trackr stores days as "YYYY-MM-DD" in the
// user's local timezone, so every helper here works on local dates, never UTC.

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Formats a Date as a local "YYYY-MM-DD" day. */
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Today's local day as "YYYY-MM-DD". */
export function todayIso(): string {
  return isoDate(new Date());
}

/** The first day of the current local month as "YYYY-MM-01". */
export function monthStartIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-01`;
}

/** Local midnight `delta` days after `d` (negative goes back). */
export function addDays(d: Date, delta: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta);
}

/** Whole local-calendar days from `b` to `a` (`a - b`), DST-safe. */
export function diffDays(a: Date, b: Date): number {
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcA - utcB) / 86_400_000);
}

/** Whole local-calendar days from ISO day `bIso` to `aIso` (`aIso - bIso`). */
export function diffIsoDays(aIso: string, bIso: string): number {
  const a = parseIsoDay(aIso);
  const b = parseIsoDay(bIso);
  return a && b ? diffDays(a, b) : 0;
}

/** Shifts a local "YYYY-MM-DD" day by `deltaDays`, returning the new day and its year/0-based month. */
export function shiftIsoDay(
  iso: string,
  deltaDays: number,
): { iso: string; year: number; month: number } {
  const base = parseIsoDay(iso) ?? new Date();
  const d = addDays(base, deltaDays);
  return { iso: isoDate(d), year: d.getFullYear(), month: d.getMonth() };
}

/** The leading "YYYY-MM-DD" of a value such as "2026-12-08T10:00" or a date range. */
export function isoDayPrefix(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const m = String(raw).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

/** Parses the leading "YYYY-MM-DD" of a value into a local-midnight Date. */
export function parseIsoDay(raw: string | undefined): Date | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Returns the next Monday strictly after `fromIso` (always 1..7 days ahead). */
export function nextMondayIso(fromIso = todayIso()): string {
  const base = parseIsoDay(fromIso) ?? new Date();
  const dow = base.getDay(); // 0=Sun .. 6=Sat
  const delta = dow === 1 ? 7 : (8 - dow) % 7 || 7;
  return isoDate(addDays(base, delta));
}

/** Standard quick defer/snooze targets relative to `baseIso` (default today). */
export function quickDeferTargets(
  baseIso = todayIso(),
): { id: "tomorrow" | "next_monday" | "next_week"; label: string; shortLabel: string; iso: string }[] {
  return [
    { id: "tomorrow", label: "Tomorrow", shortLabel: "Tom", iso: shiftIsoDay(baseIso, 1).iso },
    { id: "next_monday", label: "Next Monday", shortLabel: "Mon", iso: nextMondayIso(baseIso) },
    { id: "next_week", label: "Next week (+7d)", shortLabel: "+7d", iso: shiftIsoDay(baseIso, 7).iso },
  ];
}

/** Number of days in 1-based month `month1` (1..12) of `year`. */
export function daysInMonth(year: number, month1: number): number {
  if (month1 === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return month1 === 4 || month1 === 6 || month1 === 9 || month1 === 11 ? 30 : 31;
}

/** Human-friendly relative timestamp (accepts epoch ms or ISO string). */
export function formatRelativeTime(input: number | string | null | undefined): string {
  if (input === null || input === undefined || input === "") return "";
  const ts = typeof input === "number" ? input : Date.parse(input);
  if (!Number.isFinite(ts)) return typeof input === "string" ? input : "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 15) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  if (days < 14) return `${days}d ago`;
  return new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
