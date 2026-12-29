import { isTemplateNode, type TrackrNode } from "./api";
import { extractNodeTime, formatMinutesLabel } from "./calendarIcal";
import { detectRecurrenceRule, expandRecurrenceInRange } from "./calendarRecurrence";
import { todayIso } from "./dates";

export interface AgendaEntry {
  node: TrackrNode;
  timeLabel: string;
  sortMin: number;
  location: string;
  overdue: boolean;
  recurring: boolean;
  dateVal: string;
}

export function isAgendaNodeDone(n: TrackrNode): boolean {
  if (n.props.done === true || n.props.Done === true) return true;
  const st = String(n.props.status ?? n.props.Status ?? "").trim().toLowerCase();
  return st === "done" || st === "completed" || st === "closed";
}

function firstIsoDateOf(n: TrackrNode): string {
  for (const [k, v] of Object.entries(n.props ?? {})) {
    if (k.startsWith("_")) continue;
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  }
  return "";
}

/**
 * Builds a chronological agenda for any `YYYY-MM-DD` Daily Note:
 * - Every active node dated on `dateIso`, sorted chronologically by parsed time
 * - When `includeOverdue` is true (default for today's note), also surfaces
 *   unfinished items dated within the past 14 days at the top.
 */
export function buildDailyAgendaEntries(
  allNodes: TrackrNode[],
  dateIso: string,
  includeOverdue = dateIso === todayIso(),
): AgendaEntry[] {
  const out: AgendaEntry[] = [];
  const baseDate = new Date(`${dateIso}T00:00:00`);
  const cutoff = new Date(baseDate.getTime() - 14 * 86400 * 1000);
  const cutoffIso = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, "0")}-${String(cutoff.getDate()).padStart(2, "0")}`;

  for (const n of allNodes) {
    if (isTemplateNode(n)) continue;
    if (n.title.trim() === dateIso) continue;
    const d = firstIsoDateOf(n);
    if (!d) continue;
    const onDay = d === dateIso;
    const rule = detectRecurrenceRule(n);
    const recursOnDay =
      !onDay && rule !== null && d < dateIso && expandRecurrenceInRange(d, rule, dateIso, dateIso).includes(dateIso);
    const overdue =
      !onDay && !recursOnDay && includeOverdue && d < dateIso && d >= cutoffIso && !isAgendaNodeDone(n);
    if (!onDay && !recursOnDay && !overdue) continue;
    const tm = extractNodeTime(n);
    const loc = String(n.props.Location ?? n.props.location ?? "").trim();
    out.push({
      node: n,
      timeLabel: tm.startMin !== null ? formatMinutesLabel(tm.startMin) : "",
      sortMin: overdue ? -1 : tm.startMin ?? 1440,
      location: loc,
      overdue,
      recurring: rule !== null,
      dateVal: recursOnDay ? dateIso : d,
    });
  }
  out.sort((a, b) => a.sortMin - b.sortMin || a.node.title.localeCompare(b.node.title));
  return out;
}
