// Pure recurring event date projection for Trackr CalendarView.

import type { TrackrNode } from "./api";

export type RecurrenceRule = "daily" | "weekdays" | "weekly" | "biweekly" | "monthly" | "yearly";

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function toIso(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function parseIso(iso: string): Date | null {
  const m = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function detectRecurrenceRule(node: TrackrNode): RecurrenceRule | null {
  const raw =
    node.props.recurrence ??
    node.props.repeat ??
    node.props.frequency ??
    node.props.Recurrence ??
    node.props.Repeat;
  if (raw === undefined || raw === null) return null;
  const low = String(raw).trim().toLowerCase();
  if (!low || low === "none" || low === "never" || low === "false") return null;
  if (low === "daily" || low === "every day" || low === "day") return "daily";
  if (low === "weekdays" || low === "weekday" || low === "mon-fri") return "weekdays";
  if (low === "weekly" || low === "every week" || low === "week") return "weekly";
  if (low === "biweekly" || low === "every 2 weeks" || low === "fortnightly") return "biweekly";
  if (low === "monthly" || low === "every month" || low === "month") return "monthly";
  if (low === "yearly" || low === "annually" || low === "every year" || low === "year") {
    return "yearly";
  }
  return null;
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
  const start = parseIso(startIso);
  const rStart = parseIso(rangeStartIso);
  const rEnd = parseIso(rangeEndIso);
  if (!start || !rStart || !rEnd) return [];
  if (start > rEnd) return [];

  const out: string[] = [];
  const startTime = start.getTime();
  const rStartTime = rStart.getTime();
  const rEndTime = rEnd.getTime();
  const dayMs = 86_400_000;

  if (rule === "daily" || rule === "weekdays") {
    const first = new Date(Math.max(startTime + dayMs, rStartTime));
    for (let t = first.getTime(); t <= rEndTime && out.length < 45; t += dayMs) {
      const d = new Date(t);
      if (rule === "weekdays") {
        const dow = d.getDay();
        if (dow === 0 || dow === 6) continue;
      }
      out.push(toIso(d));
    }
    return out;
  }

  if (rule === "weekly" || rule === "biweekly") {
    const stepDays = rule === "biweekly" ? 14 : 7;
    const stepMs = stepDays * dayMs;
    const diffMs = Math.max(0, rStartTime - startTime);
    const kStart = Math.max(1, Math.floor(diffMs / stepMs));
    for (let k = kStart; out.length < 12; k += 1) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + k * stepDays);
      const dt = d.getTime();
      if (dt > rEndTime) break;
      if (dt >= rStartTime && dt > startTime) {
        out.push(toIso(d));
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
        out.push(toIso(d));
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
        out.push(toIso(d));
      }
    }
    return out;
  }

  return out;
}
