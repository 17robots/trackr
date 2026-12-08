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
