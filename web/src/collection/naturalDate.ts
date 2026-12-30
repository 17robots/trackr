import { addDays, isoDate, nextMondayIso } from "../dates";

const WEEKDAY_MAP: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function endOfWeekIso(now: Date): string {
  const dow = now.getDay();
  const delta = dow <= 5 ? 5 - dow : 6;
  return isoDate(addDays(now, delta));
}

function endOfMonthIso(now: Date): string {
  return isoDate(new Date(now.getFullYear(), now.getMonth() + 1, 0));
}

function isValidIsoDate(iso: string): boolean {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d;
}

export function formatDatePreviewMeta(iso: string): string {
  const dt = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return iso;
  return `${iso} · ${WEEKDAY_SHORT[dt.getDay()]}`;
}

export interface QuickDatePreset {
  id: string;
  label: string;
  iso: string;
}

export function getQuickDatePresets(now: Date = new Date()): QuickDatePreset[] {
  const today = isoDate(now);
  return [
    { id: "today", label: "Today", iso: today },
    { id: "tomorrow", label: "Tomorrow", iso: isoDate(addDays(now, 1)) },
    { id: "next-mon", label: "Next Mon", iso: nextMondayIso(today) },
    { id: "plus-1w", label: "+1w", iso: isoDate(addDays(now, 7)) },
  ];
}

/**
 * Parses natural-language and relative dates (e.g. `today`, `tomorrow`, `+3d`,
 * `+2w`, `next mon`, `eow`, `eom`, `YYYY-MM-DD`) into an ISO `YYYY-MM-DD` string.
 */
export function parseNaturalDateInput(raw: string, now: Date = new Date()): string | null {
  const q = raw.trim().replace(/^@/, "").toLowerCase().replace(/\s+/g, " ");
  if (!q) return null;

  if (isValidIsoDate(q)) return q;

  const today = isoDate(now);
  if (q === "today" || q === "now" || q === "td") return today;
  if (q === "tomorrow" || q === "tom" || q === "tmrw") return isoDate(addDays(now, 1));
  if (q === "yesterday" || q === "yday") return isoDate(addDays(now, -1));
  if (q === "eow" || q === "end of week") return endOfWeekIso(now);
  if (q === "eom" || q === "end of month") return endOfMonthIso(now);
  if (q === "next week") return isoDate(addDays(now, 7));
  if (q === "next month") {
    return isoDate(new Date(now.getFullYear(), now.getMonth() + 1, now.getDate()));
  }

  // Relative offsets: `+3d`, `+2w`, `+1m`, `+1y`, `-1d`, `in 3d`, `in 2 weeks`
  const relMatch =
    q.match(/^([+-])\s*(\d+)\s*(d|day|days|w|wk|wks|week|weeks|m|mo|mos|month|months|y|yr|yrs|year|years)$/) ??
    q.match(/^in\s+(\d+)\s*(d|day|days|w|wk|wks|week|weeks|m|mo|mos|month|months|y|yr|yrs|year|years)$/);
  if (relMatch) {
    const hasSign = relMatch.length === 4;
    const sign = hasSign && relMatch[1] === "-" ? -1 : 1;
    const amt = Number(hasSign ? relMatch[2] : relMatch[1]);
    const unitRaw = (hasSign ? relMatch[3] : relMatch[2])[0];
    if (!Number.isFinite(amt) || amt > 3650) return null;
    if (unitRaw === "d") return isoDate(addDays(now, sign * amt));
    if (unitRaw === "w") return isoDate(addDays(now, sign * amt * 7));
    if (unitRaw === "m") {
      return isoDate(new Date(now.getFullYear(), now.getMonth() + sign * amt, now.getDate()));
    }
    if (unitRaw === "y") {
      return isoDate(new Date(now.getFullYear() + sign * amt, now.getMonth(), now.getDate()));
    }
  }

  // `next mon` / `next friday` / bare weekday `fri`
  const nextDayMatch = q.match(/^(?:next\s+)?([a-z]+)$/);
  if (nextDayMatch && nextDayMatch[1] in WEEKDAY_MAP) {
    const targetDow = WEEKDAY_MAP[nextDayMatch[1]];
    if (q.startsWith("next ") && targetDow === 1) {
      return nextMondayIso(today);
    }
    const curDow = now.getDay();
    let delta = (targetDow - curDow + 7) % 7;
    if (delta === 0) delta = 7;
    return isoDate(addDays(now, delta));
  }

  return null;
}
