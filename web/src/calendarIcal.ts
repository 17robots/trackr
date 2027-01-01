// Calendar time-slot parsing & RFC-5545 iCal (.ics) export helpers.

import { parseDateRange, type PropValue, type TrackrNode } from "./api";
import { detectRecurrenceRule } from "./calendarRecurrence";
import { shiftIsoDay } from "./dates";

const TIME_KEYS = ["Time", "time", "Start Time", "start_time", "At", "at"];
const END_TIME_KEYS = ["End Time", "end_time"];
const LOCATION_KEYS = ["Location", "location", "Place", "place"];

/** Parses a single time token like "9:30", "14:00", "2:15 PM", "9am" into minutes from midnight (0..1439). */
export function parseSingleTimeMinutes(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/);
  if (!m) return null;
  let hh = Number(m[1]);
  const mm = m[2] !== undefined ? Number(m[2]) : 0;
  const mer = m[3]?.replace(/\./g, "") ?? "";
  if (Number.isNaN(hh) || Number.isNaN(mm) || mm < 0 || mm > 59) return null;
  if (mer === "pm" && hh < 12) hh += 12;
  else if (mer === "am" && hh === 12) hh = 0;
  if (hh < 0 || hh > 23) return null;
  return hh * 60 + mm;
}

/** Parses a time value or range like "9:30 AM - 11:00 AM" into start/end minutes. */
export function parseTimeRangeMinutes(raw: PropValue | undefined): {
  startMin: number | null;
  endMin: number | null;
} {
  if (typeof raw !== "string") return { startMin: null, endMin: null };
  const s = raw.trim();
  if (!s) return { startMin: null, endMin: null };
  const rangeParts = s.split(/\s*(?:-|–|—|\bto\b)\s*/i);
  if (rangeParts.length === 2) {
    const startMin = parseSingleTimeMinutes(rangeParts[0]);
    const endMin = parseSingleTimeMinutes(rangeParts[1]);
    if (startMin !== null) {
      return { startMin, endMin: endMin !== null && endMin > startMin ? endMin : null };
    }
  }
  return { startMin: parseSingleTimeMinutes(s), endMin: null };
}

/** Extracts a node's scheduled time (if any) from common Time / Start Time / End Time properties or an ISO datetime dateField. */
export function extractNodeTime(
  node: TrackrNode,
  dateField?: string,
): {
  startMin: number | null;
  endMin: number | null;
  label: string;
  timeFieldKey: string;
} {
  for (const key of TIME_KEYS) {
    const raw = node.props[key];
    if (typeof raw === "string" && raw.trim()) {
      const parsed = parseTimeRangeMinutes(raw);
      if (parsed.startMin !== null) {
        let endMin = parsed.endMin;
        if (endMin === null) {
          for (const ek of END_TIME_KEYS) {
            const eraw = node.props[ek];
            if (typeof eraw === "string" && eraw.trim()) {
              const em = parseSingleTimeMinutes(eraw);
              if (em !== null && em > parsed.startMin) {
                endMin = em;
                break;
              }
            }
          }
        }
        return { startMin: parsed.startMin, endMin, label: raw.trim(), timeFieldKey: key };
      }
    }
  }
  if (dateField && dateField !== "updated_at") {
    const dr = parseDateRange(node.props[dateField]);
    if (dr?.startTime) {
      const startMin = parseSingleTimeMinutes(dr.startTime);
      if (startMin !== null) {
        const endMin = dr.endTime ? parseSingleTimeMinutes(dr.endTime) : null;
        const label =
          endMin !== null && endMin > startMin
            ? `${formatMinutesLabel(startMin)} – ${formatMinutesLabel(endMin)}`
            : formatMinutesLabel(startMin);
        return {
          startMin,
          endMin: endMin !== null && endMin > startMin ? endMin : null,
          label,
          timeFieldKey: dateField,
        };
      }
    }
  }
  return { startMin: null, endMin: null, label: "", timeFieldKey: "Time" };
}

export function formatHourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return "12 AM";
  if (h < 12) return `${h} AM`;
  if (h === 12) return "12 PM";
  return `${h - 12} PM`;
}

export function formatMinutesLabel(mins: number): string {
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

/**
 * Builds the property patch when resizing a time-blocked calendar event's end time.
 * Clamps duration to 15m..midnight, writes `Time` range (or separate `End Time`), and
 * keeps an existing numeric `Hours` / `Duration` property in sync when present.
 */
export function buildTimeBlockResizePatch(
  node: TrackrNode,
  dateField: string,
  startMin: number,
  rawEndMin: number,
): Record<string, PropValue> {
  const snappedEnd = Math.min(24 * 60, Math.max(startMin + 15, Math.round(rawEndMin / 15) * 15));
  const patch: Record<string, PropValue> = {};
  const endLabel =
    snappedEnd >= 24 * 60 ? "11:59 PM" : formatMinutesLabel(snappedEnd);

  const sepEndKey = END_TIME_KEYS.find(
    (k) => node.props[k] !== undefined && String(node.props[k]).trim() !== "",
  );
  if (sepEndKey) {
    patch[sepEndKey] = endLabel;
  } else {
    const timeKey =
      TIME_KEYS.find((k) => node.props[k] !== undefined && String(node.props[k]).trim() !== "") ??
      (node.props.time !== undefined && node.props.Time === undefined ? "time" : "Time");
    patch[timeKey] = `${formatMinutesLabel(startMin)} - ${endLabel}`;
  }

  const durHours = Math.round(((snappedEnd - startMin) / 60) * 100) / 100;
  const hoursKey = Object.keys(node.props).find((k) => /^(hours|hrs)$/i.test(k));
  if (hoursKey && dateField !== hoursKey) {
    patch[hoursKey] = durHours;
  }
  return patch;
}

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function icsDateStamp(iso: string): string {
  return iso.replace(/-/g, "");
}

function icsDateTimeLocal(iso: string, mins: number): string {
  const hh = String(Math.floor(mins / 60) % 24).padStart(2, "0");
  const mm = String(mins % 60).padStart(2, "0");
  return `${icsDateStamp(iso)}T${hh}${mm}00`;
}

function rruleForNode(node: TrackrNode): string | null {
  const rule = detectRecurrenceRule(node);
  if (!rule) return null;
  if (rule === "daily") return "FREQ=DAILY";
  if (rule === "weekdays") return "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR";
  if (rule === "weekly") return "FREQ=WEEKLY";
  if (rule === "biweekly") return "FREQ=WEEKLY;INTERVAL=2";
  if (rule === "monthly") return "FREQ=MONTHLY";
  if (rule === "yearly") return "FREQ=YEARLY";
  return null;
}

/** Builds a valid RFC-5545 VCALENDAR (.ics) document from a list of Trackr nodes. */
export function buildIcsCalendar(
  nodes: TrackrNode[],
  dateField: string,
  endDateField: string,
  calName: string,
): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Trackr//Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(calName || "Trackr")}`,
  ];
  const nowStamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");

  for (const n of nodes) {
    let startIso: string | null = null;
    let endIso = "";
    if (dateField === "updated_at") {
      const m = (n.updated_at || "").match(/^(\d{4}-\d{2}-\d{2})/);
      startIso = m ? m[1] : null;
    } else {
      const span = parseDateRange(n.props[dateField]);
      if (span) {
        startIso = span.start;
        endIso = span.end || "";
      }
      if (!endIso && endDateField) {
        const endSpan = parseDateRange(n.props[endDateField]);
        if (endSpan && endSpan.start > (startIso ?? "")) endIso = endSpan.start;
      }
    }
    if (!startIso) continue;

    const time = extractNodeTime(n, dateField);
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:trackr-node-${n.id}@trackr.local`);
    lines.push(`DTSTAMP:${nowStamp}`);
    if (time.startMin !== null) {
      const endMin = time.endMin ?? Math.min(23 * 60 + 59, time.startMin + 60);
      lines.push(`DTSTART:${icsDateTimeLocal(startIso, time.startMin)}`);
      lines.push(`DTEND:${icsDateTimeLocal(endIso || startIso, endMin)}`);
    } else {
      const nextDay = shiftIsoDay(endIso || startIso, 1).iso;
      lines.push(`DTSTART;VALUE=DATE:${icsDateStamp(startIso)}`);
      lines.push(`DTEND;VALUE=DATE:${icsDateStamp(nextDay)}`);
    }
    lines.push(`SUMMARY:${escapeIcsText(n.title || "Untitled")}`);
    const desc = (n.body_md || "").trim().slice(0, 600);
    if (desc) lines.push(`DESCRIPTION:${escapeIcsText(desc)}`);
    for (const lk of LOCATION_KEYS) {
      const loc = n.props[lk];
      if (typeof loc === "string" && loc.trim()) {
        lines.push(`LOCATION:${escapeIcsText(loc.trim())}`);
        break;
      }
    }
    const rrule = rruleForNode(n);
    if (rrule) lines.push(`RRULE:${rrule}`);
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}
