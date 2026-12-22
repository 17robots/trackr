// Generalized Periodic Notes: daily (YYYY-MM-DD), weekly (YYYY-Www), and monthly (YYYY-MM)
// cadence helpers, stepping, and workspace template auto-matching.

import {
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  type PropValue,
  type TrackrNode,
} from "../api";
import { isoDate, parseIsoDay, shiftIsoDay, todayIso } from "../dates";

export type PeriodicCadence = "daily" | "weekly" | "monthly";

export const DAILY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const WEEKLY_KEY_RE = /^(\d{4})-W(\d{2})$/;
export const MONTHLY_KEY_RE = /^(\d{4})-(\d{2})$/;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

/** ISO-8601 week (Monday–Sunday) metadata for a local calendar day (`YYYY-MM-DD`). */
export function isoWeekInfo(iso: string): {
  key: string;
  isoYear: number;
  week: number;
  startIso: string;
  endIso: string;
} {
  const dt = parseIsoDay(iso) ?? new Date();
  const utc = new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate()));
  // ISO weekday: Mon=1 .. Sun=7
  const dow = utc.getUTCDay() || 7;
  // Monday of this ISO week
  const mon = new Date(utc.getTime() - (dow - 1) * 86400000);
  const sun = new Date(mon.getTime() + 6 * 86400000);
  // Thursday determines the ISO week-year
  const thu = new Date(mon.getTime() + 3 * 86400000);
  const isoYear = thu.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4Dow = jan4.getUTCDay() || 7;
  const week1Mon = new Date(jan4.getTime() - (jan4Dow - 1) * 86400000);
  const week = Math.round((mon.getTime() - week1Mon.getTime()) / (7 * 86400000)) + 1;
  const fmtUtc = (d: Date) =>
    `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  return {
    key: `${isoYear}-W${pad2(week)}`,
    isoYear,
    week,
    startIso: fmtUtc(mon),
    endIso: fmtUtc(sun),
  };
}

/** Resolves an ISO week key (`YYYY-Www`) back to its Monday–Sunday ISO range, or null if invalid. */
export function parseIsoWeekKey(key: string): {
  key: string;
  isoYear: number;
  week: number;
  startIso: string;
  endIso: string;
} | null {
  const m = WEEKLY_KEY_RE.exec(key.trim());
  if (!m) return null;
  const isoYear = Number(m[1]);
  const week = Number(m[2]);
  if (week < 1 || week > 53) return null;
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4Dow = jan4.getUTCDay() || 7;
  const week1Mon = new Date(jan4.getTime() - (jan4Dow - 1) * 86400000);
  const mon = new Date(week1Mon.getTime() + (week - 1) * 7 * 86400000);
  const monIso = `${mon.getUTCFullYear()}-${pad2(mon.getUTCMonth() + 1)}-${pad2(mon.getUTCDate())}`;
  const info = isoWeekInfo(monIso);
  if (info.isoYear !== isoYear || info.week !== week) return null;
  return info;
}

/** Calendar month (`YYYY-MM`) metadata. */
export function isoMonthInfo(isoOrMonth: string): {
  key: string;
  year: number;
  month: number;
  monthName: string;
  startIso: string;
  endIso: string;
} {
  const trimmed = isoOrMonth.trim();
  const mm = MONTHLY_KEY_RE.exec(trimmed);
  let year: number;
  let month: number;
  if (mm) {
    year = Number(mm[1]);
    month = Number(mm[2]);
  } else {
    const dt = parseIsoDay(trimmed) ?? new Date();
    year = dt.getFullYear();
    month = dt.getMonth() + 1;
  }
  const safeMonth = Math.max(1, Math.min(12, month));
  const lastDay = daysInMonth(year, safeMonth);
  return {
    key: `${year}-${pad2(safeMonth)}`,
    year,
    month: safeMonth,
    monthName: MONTH_NAMES[safeMonth - 1] ?? "",
    startIso: `${year}-${pad2(safeMonth)}-01`,
    endIso: `${year}-${pad2(safeMonth)}-${pad2(lastDay)}`,
  };
}

export function detectPeriodicCadence(title: string): PeriodicCadence | null {
  const t = title.trim();
  if (DAILY_KEY_RE.test(t)) return "daily";
  if (WEEKLY_KEY_RE.test(t)) return "weekly";
  if (MONTHLY_KEY_RE.test(t)) return "monthly";
  return null;
}

export function currentPeriodicKey(cadence: PeriodicCadence, today = todayIso()): string {
  if (cadence === "daily") return today;
  if (cadence === "weekly") return isoWeekInfo(today).key;
  return isoMonthInfo(today).key;
}

export function isValidPeriodicKey(cadence: PeriodicCadence, key: string): boolean {
  const t = key.trim();
  if (cadence === "daily") return DAILY_KEY_RE.test(t);
  if (cadence === "weekly") return parseIsoWeekKey(t) !== null;
  return MONTHLY_KEY_RE.test(t);
}

export function shiftPeriodicKey(
  cadence: PeriodicCadence,
  key: string,
  delta: number,
): string {
  if (cadence === "daily") {
    return shiftIsoDay(key, delta).iso;
  }
  if (cadence === "weekly") {
    const info = parseIsoWeekKey(key) ?? isoWeekInfo(todayIso());
    const shifted = shiftIsoDay(info.startIso, delta * 7).iso;
    return isoWeekInfo(shifted).key;
  }
  const info = isoMonthInfo(key);
  const totalMonths = info.year * 12 + (info.month - 1) + delta;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = ((totalMonths % 12) + 12) % 12 + 1;
  return `${nextYear}-${pad2(nextMonth)}`;
}

/** Active periodic notes of `cadence`, sorted chronologically ascending by title. */
export function findPeriodicNotes(
  allNodes: readonly TrackrNode[],
  cadence: PeriodicCadence,
): TrackrNode[] {
  const re =
    cadence === "daily" ? DAILY_KEY_RE : cadence === "weekly" ? WEEKLY_KEY_RE : MONTHLY_KEY_RE;
  return allNodes
    .filter((n) => !isTemplateNode(n) && !isTrashedNode(n) && re.test(n.title.trim()))
    .sort((a, b) => a.title.trim().localeCompare(b.title.trim()));
}

/**
 * Resolves the adjacent periodic note in `dir` (`-1` previous, `+1` next).
 * Automatically matches the active note's cadence (daily, weekly, or monthly),
 * defaulting to `daily` when viewing a non-periodic page.
 */
export function resolvePeriodicStepTarget(
  allNodes: readonly TrackrNode[],
  activeNode: TrackrNode | null | undefined,
  dir: -1 | 1,
  today = todayIso(),
): { cadence: PeriodicCadence; node: TrackrNode | null; key: string } {
  const activeCadence = activeNode ? detectPeriodicCadence(activeNode.title) : null;
  const cadence: PeriodicCadence = activeCadence ?? "daily";
  const list = findPeriodicNotes(allNodes, cadence);
  const anchorKey = activeCadence && activeNode ? activeNode.title.trim() : currentPeriodicKey(cadence, today);

  if (dir < 0) {
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].title.trim() < anchorKey) {
        return { cadence, node: list[i], key: list[i].title.trim() };
      }
    }
    return { cadence, node: null, key: shiftPeriodicKey(cadence, anchorKey, -1) };
  }
  for (let i = 0; i < list.length; i++) {
    if (list[i].title.trim() > anchorKey) {
      return { cadence, node: list[i], key: list[i].title.trim() };
    }
  }
  return { cadence, node: null, key: shiftPeriodicKey(cadence, anchorKey, 1) };
}

const TEMPLATE_NAMES_BY_CADENCE: Record<PeriodicCadence, readonly string[]> = {
  daily: ["daily note", "daily", "daily template", "daily journal"],
  weekly: ["weekly note", "weekly review", "weekly", "weekly template"],
  monthly: ["monthly note", "monthly review", "monthly", "monthly template"],
};

/** Finds an active workspace template matching the periodic cadence, if one exists. */
export function findPeriodicTemplate(
  allNodes: readonly TrackrNode[],
  cadence: PeriodicCadence,
): TrackrNode | null {
  const preferred = TEMPLATE_NAMES_BY_CADENCE[cadence];
  const templates = allNodes.filter((n) => isTemplateNode(n) && !isTrashedNode(n));
  for (const want of preferred) {
    const exact = templates.find((t) => t.title.trim().toLowerCase() === want);
    if (exact) return exact;
  }
  return null;
}

export function applyPeriodicTemplateTokens(
  text: string,
  tokens: Record<string, string>,
): string {
  if (!text || !text.includes("{{")) return text;
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, rawKey: string) => {
    const key = rawKey.toLowerCase();
    return Object.prototype.hasOwnProperty.call(tokens, key) ? tokens[key] : match;
  });
}

export interface PeriodicNoteDraft {
  cadence: PeriodicCadence;
  key: string;
  label: string;
  body_md: string;
  models: string[];
  props: Record<string, PropValue>;
  parentMatches: readonly string[];
  defaultParentTitle: string;
  usedTemplate: string | null;
}

export function buildPeriodicNoteDraft(
  cadence: PeriodicCadence,
  rawKey: string | undefined,
  allNodes: readonly TrackrNode[],
  today = todayIso(),
): PeriodicNoteDraft {
  const key =
    rawKey && isValidPeriodicKey(cadence, rawKey)
      ? rawKey.trim()
      : currentPeriodicKey(cadence, today);

  let startIso = today;
  let endIso = today;
  let heading = key;
  let weekday = "";
  let weekKey = isoWeekInfo(today).key;
  let monthKey = isoMonthInfo(today).key;
  let label = "Daily Note";
  let parentMatches: readonly string[] = ["daily notes", "journal"];
  let defaultParentTitle = "Daily Notes";

  if (cadence === "daily") {
    startIso = key;
    endIso = key;
    weekKey = isoWeekInfo(key).key;
    monthKey = isoMonthInfo(key).key;
    const dateObj = parseIsoDay(key) ?? new Date();
    weekday = dateObj.toLocaleDateString(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
    });
    heading = weekday;
  } else if (cadence === "weekly") {
    const info = parseIsoWeekKey(key) ?? isoWeekInfo(today);
    startIso = info.startIso;
    endIso = info.endIso;
    weekKey = info.key;
    monthKey = isoMonthInfo(info.startIso).key;
    heading = `Week ${info.week}, ${info.isoYear} (${info.startIso} – ${info.endIso})`;
    label = "Weekly Note";
    parentMatches = ["weekly notes", "weekly reviews", "weekly"];
    defaultParentTitle = "Weekly Notes";
  } else {
    const info = isoMonthInfo(key);
    startIso = info.startIso;
    endIso = info.endIso;
    monthKey = info.key;
    weekKey = isoWeekInfo(info.startIso).key;
    heading = `${info.monthName} ${info.year}`;
    label = "Monthly Note";
    parentMatches = ["monthly notes", "monthly reviews", "monthly"];
    defaultParentTitle = "Monthly Notes";
  }

  const tokens: Record<string, string> = {
    title: key,
    date: startIso,
    start_date: startIso,
    end_date: endIso,
    weekday: weekday || heading,
    week: weekKey,
    month: monthKey,
    today: isoDate(parseIsoDay(today) ?? new Date()),
  };

  const defaultBody =
    cadence === "daily"
      ? `# ${heading}\n\n## Focus\n- [ ] \n\n## Notes\n`
      : cadence === "weekly"
        ? `# ${heading}\n\n## Priorities\n- [ ] \n\n## Review\n- Wins:\n- Carry-over:\n\n## Notes\n`
        : `# ${heading}\n\n## Goals\n- [ ] \n\n## Milestones\n\n## Reflection\n`;

  const tpl = findPeriodicTemplate(allNodes, cadence);
  const props: Record<string, PropValue> = {
    date: startIso,
    ...(cadence !== "daily" ? { period: key, cadence } : {}),
  };
  let models: string[] = [];
  let body_md = defaultBody;

  if (tpl) {
    body_md = applyPeriodicTemplateTokens(tpl.body_md || defaultBody, tokens);
    models = [...tpl.models];
    for (const [k, v] of Object.entries(tpl.props ?? {})) {
      if (isInternalPropKey(k)) continue;
      props[k] = typeof v === "string" ? applyPeriodicTemplateTokens(v, tokens) : v;
    }
    // Keep canonical period date unless template explicitly provided a non-token value
    if (!props.date) props.date = startIso;
  }

  return {
    cadence,
    key,
    label,
    body_md,
    models,
    props,
    parentMatches,
    defaultParentTitle,
    usedTemplate: tpl ? tpl.title : null,
  };
}
