// Pure recurring event date projection & completion rollover for Trackr.

import type { PropValue, TrackrNode } from "./api";
import { addDays, diffDays, isoDate, parseIsoDay } from "./dates";

export type RecurrenceRule =
  | "daily"
  | "weekdays"
  | "weekly"
  | "biweekly"
  | "monthly"
  | "yearly";

export function parseRecurrenceText(raw: string): RecurrenceRule | null {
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
  if (low === "yearly" || low === "annually" || low === "every year" || low === "year") {
    return "yearly";
  }
  return null;
}

export function detectRecurrenceRule(node: TrackrNode): RecurrenceRule | null {
  const raw =
    node.props.recurrence ??
    node.props.repeat ??
    node.props.frequency ??
    node.props.Recurrence ??
    node.props.Repeat ??
    node.props.Frequency;
  if (raw === undefined || raw === null) return null;
  return parseRecurrenceText(String(raw));
}

/**
 * Computes the next occurrence strictly after `currentIso` for a given recurrence rule.
 */
export function nextRecurrenceDate(currentIso: string, rule: RecurrenceRule): string | null {
  const cur = parseIsoDay(currentIso.slice(0, 10));
  if (!cur) return null;
  if (rule === "daily") {
    return isoDate(new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1));
  }
  if (rule === "weekdays") {
    const d = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1);
    while (d.getDay() === 0 || d.getDay() === 6) {
      d.setDate(d.getDate() + 1);
    }
    return isoDate(d);
  }
  if (rule === "weekly") {
    return isoDate(new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 7));
  }
  if (rule === "biweekly") {
    return isoDate(new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 14));
  }
  if (rule === "monthly") {
    const y = cur.getFullYear();
    const m = cur.getMonth() + 1;
    const targetY = y + Math.floor(m / 12);
    const targetM = m % 12;
    const maxD = new Date(targetY, targetM + 1, 0).getDate();
    return isoDate(new Date(targetY, targetM, Math.min(cur.getDate(), maxD)));
  }
  if (rule === "yearly") {
    const targetY = cur.getFullYear() + 1;
    const m = cur.getMonth();
    const maxD = new Date(targetY, m + 1, 0).getDate();
    return isoDate(new Date(targetY, m, Math.min(cur.getDate(), maxD)));
  }
  return null;
}

function isCompletionWrite(key: string, val: PropValue): boolean {
  const kLow = key.toLowerCase();
  if (kLow === "done" || kLow === "completed") {
    return val === true || val === "true";
  }
  if (kLow === "status") {
    const vLow = String(val ?? "").trim().toLowerCase();
    return vLow === "done" || vLow === "completed" || vLow === "closed";
  }
  return false;
}

function findDatePropForRollover(node: TrackrNode): { key: string; iso: string } | null {
  const preferred = ["Date", "date", "Due", "due", "Due Date", "due_date"];
  for (const k of preferred) {
    const v = node.props[k];
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) {
      return { key: k, iso: v.slice(0, 10) };
    }
  }
  for (const [k, v] of Object.entries(node.props ?? {})) {
    if (k.startsWith("_")) continue;
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) {
      return { key: k, iso: v.slice(0, 10) };
    }
  }
  return null;
}

/**
 * When completing a recurring node (`done: true` or `status: "done"`), returns an
 * atomic patch that advances its date property to the next occurrence and resets
 * its completion property back to open (`false` / `"Todo"` / `"todo"`).
 */
export function computeRecurringCompletionPatch(
  node: TrackrNode,
  key: string,
  val: PropValue,
): { patch: Record<string, PropValue>; dateKey: string; nextDate: string; rule: RecurrenceRule } | null {
  const rule = detectRecurrenceRule(node);
  if (!rule) return null;
  if (!isCompletionWrite(key, val)) return null;
  const found = findDatePropForRollover(node);
  if (!found) return null;
  const nextDate = nextRecurrenceDate(found.iso, rule);
  if (!nextDate) return null;

  const kLow = key.toLowerCase();
  const prevRaw = node.props[key];
  let resetVal: PropValue;
  if (kLow === "done" || kLow === "completed") {
    resetVal = false;
  } else if (typeof prevRaw === "string" && prevRaw.trim() && !isCompletionWrite(key, prevRaw)) {
    resetVal = prevRaw;
  } else {
    resetVal = key[0] === "S" ? "Todo" : "todo";
  }

  return {
    patch: { [found.key]: nextDate, [key]: resetVal },
    dateKey: found.key,
    nextDate,
    rule,
  };
}

/**
 * Projects recurring dates strictly after `startIso` that fall inside `[rangeStartIso, rangeEndIso]`.
 */
export function expandRecurrenceInRange(
  startIso: string,
  rule: RecurrenceRule,
  rangeStartIso: string,
  rangeEndIso: string,
): string[] {
  const start = parseIsoDay(startIso);
  const rStart = parseIsoDay(rangeStartIso);
  const rEnd = parseIsoDay(rangeEndIso);
  if (!start || !rStart || !rEnd) return [];
  if (start > rEnd) return [];

  const out: string[] = [];
  const startTime = start.getTime();
  const rStartTime = rStart.getTime();
  const rEndTime = rEnd.getTime();

  if (rule === "daily" || rule === "weekdays") {
    const nextAfterStart = addDays(start, 1);
    const first = nextAfterStart.getTime() >= rStartTime ? nextAfterStart : rStart;
    for (let offset = 0; out.length < 45; offset += 1) {
      const d = addDays(first, offset);
      if (d.getTime() > rEndTime) break;
      if (rule === "weekdays") {
        const dow = d.getDay();
        if (dow === 0 || dow === 6) continue;
      }
      out.push(isoDate(d));
    }
    return out;
  }

  if (rule === "weekly" || rule === "biweekly") {
    const stepDays = rule === "biweekly" ? 14 : 7;
    const elapsedDays = Math.max(0, diffDays(rStart, start));
    const kStart = Math.max(1, Math.floor(elapsedDays / stepDays));
    for (let k = kStart; out.length < 12; k += 1) {
      const d = addDays(start, k * stepDays);
      const dt = d.getTime();
      if (dt > rEndTime) break;
      if (dt >= rStartTime && dt > startTime) {
        out.push(isoDate(d));
      }
    }
    return out;
  }

  if (rule === "monthly") {
    const anchorDay = start.getDate();
    const startMonths = start.getFullYear() * 12 + start.getMonth();
    const rStartMonths = rStart.getFullYear() * 12 + rStart.getMonth();
    const rEndMonths = rEnd.getFullYear() * 12 + rEnd.getMonth();
    for (let ym = Math.max(startMonths + 1, rStartMonths); ym <= rEndMonths; ym += 1) {
      const y = Math.floor(ym / 12);
      const m = ym % 12;
      const maxD = new Date(y, m + 1, 0).getDate();
      const d = new Date(y, m, Math.min(anchorDay, maxD));
      const dt = d.getTime();
      if (dt >= rStartTime && dt <= rEndTime && dt > startTime) {
        out.push(isoDate(d));
      }
    }
    return out;
  }

  if (rule === "yearly") {
    const anchorMonth = start.getMonth();
    const anchorDay = start.getDate();
    for (let y = Math.max(start.getFullYear() + 1, rStart.getFullYear()); y <= rEnd.getFullYear(); y += 1) {
      const maxD = new Date(y, anchorMonth + 1, 0).getDate();
      const d = new Date(y, anchorMonth, Math.min(anchorDay, maxD));
      const dt = d.getTime();
      if (dt >= rStartTime && dt <= rEndTime && dt > startTime) {
        out.push(isoDate(d));
      }
    }
    return out;
  }

  return out;
}
