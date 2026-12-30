import { isTemplateNode, isTrashedNode, parseNodeAliases, type PageBlock, type FormField, type TrackrNode } from "./api";
import { addDays, isoDate } from "./dates";
import { loadVaultItem, saveVaultItem } from "./workspacePrefs";

export type CaptureCreateKind = "page" | "canvas" | "collection" | "item";

export interface CaptureCollectionTarget {
  block: PageBlock;
  title: string;
  containerId: number;
  containerTitle: string;
  tag: string;
  models: string[];
  fields?: FormField[];
  defaultTemplateId?: string;
}

export interface ParsedCapture {
  title: string;
  due?: string;
  time?: string;
  /** Optional parsed recurrence rule ("daily" | "weekdays" | "weekly" | "biweekly" | "monthly" | "yearly"). */
  recurrence?: string;
  priority?: "low" | "medium" | "high" | "urgent";
  tags: string[];
  targetPageId: number | null;
  targetPageTitle?: string;
  targetCollectionBlockId: number | null;
  targetCollectionTitle?: string;
}

// Kept per vault: commands name the vault's pages, collections and automations.
const RECENT_COMMANDS_STORAGE_KEY = "trackr.palette.recentCmds.v1";
const MAX_RECENT_COMMANDS = 16;

export function loadRecentCommandIds(): string[] {
  try {
    const raw = loadVaultItem(RECENT_COMMANDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is string => typeof x === "string" && x.length > 0)
      .slice(0, MAX_RECENT_COMMANDS);
  } catch {
    return [];
  }
}

export function recordRecentCommandId(id: string): string[] {
  const prev = loadRecentCommandIds();
  const next = [id, ...prev.filter((x) => x !== id)].slice(0, MAX_RECENT_COMMANDS);
  saveVaultItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function orderCommandsWithMru<T extends { id: string; group: string; badge?: string }>(
  cmds: T[],
  recentIds: string[],
  hasQuery: boolean,
): T[] {
  if (recentIds.length === 0) return cmds;
  const recentRank = new Map<string, number>();
  recentIds.forEach((id, idx) => recentRank.set(id, idx));

  if (!hasQuery) {
    const byId = new Map(cmds.map((c) => [c.id, c]));
    const pinnedRecent: T[] = [];
    const seen = new Set<string>();
    for (const id of recentIds) {
      const hit = byId.get(id);
      if (!hit || seen.has(id)) continue;
      seen.add(id);
      pinnedRecent.push({
        ...hit,
        group: "Recent",
        badge: pinnedRecent.length === 0 ? "Last used" : hit.badge,
      });
      if (pinnedRecent.length >= 4) break;
    }
    const rest = cmds.filter((c) => !seen.has(c.id));
    return [...pinnedRecent, ...rest];
  }

  return [...cmds].sort((a, b) => {
    const aScore = (a as unknown as { score?: number }).score ?? 0;
    const bScore = (b as unknown as { score?: number }).score ?? 0;
    const aRecent = recentRank.get(a.id);
    const bRecent = recentRank.get(b.id);
    const aBoost = aRecent !== undefined ? Math.max(0, 140 - aRecent * 12) : 0;
    const bBoost = bRecent !== undefined ? Math.max(0, 140 - bRecent * 12) : 0;
    return bScore + bBoost - (aScore + aBoost);
  });
}

/**
 * Scored fuzzy & substring matcher returning highlight character indices.
 * Ranks exact > prefix > word-boundary > substring > compact subsequence.
 */
export function fuzzyMatch(
  rawQuery: string,
  text: string,
): { score: number; indices: number[] } | null {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return { score: 0, indices: [] };
  const hay = text.toLowerCase();

  if (hay === q) {
    return {
      score: 1000,
      indices: Array.from({ length: text.length }, (_, i) => i),
    };
  }

  const subIdx = hay.indexOf(q);
  if (subIdx >= 0) {
    const indices = Array.from({ length: q.length }, (_, i) => subIdx + i);
    const isStart = subIdx === 0;
    const isWordBoundary = subIdx > 0 && /[\s/_.:-]/.test(hay[subIdx - 1]);
    const base = isStart ? 820 : isWordBoundary ? 680 : 520;
    const tightness = Math.max(0, 60 - (text.length - q.length));
    return { score: base + tightness, indices };
  }

  // Fuzzy subsequence matching with consecutive-run & word-boundary bonuses
  const indices: number[] = [];
  let qi = 0;
  let score = 120;
  let consecutive = 0;

  for (let i = 0; i < hay.length && qi < q.length; i++) {
    if (hay[i] === q[qi]) {
      indices.push(i);
      if (i === 0) {
        score += 40;
      } else if (/[\s/_.:-]/.test(hay[i - 1])) {
        score += 32;
      } else if (
        i > 0 &&
        text[i] >= "A" &&
        text[i] <= "Z" &&
        text[i - 1] >= "a" &&
        text[i - 1] <= "z"
      ) {
        score += 28; // camelCase boundary
      }
      if (indices.length > 1 && indices[indices.length - 2] === i - 1) {
        consecutive++;
        score += 18 + consecutive * 6;
      } else {
        consecutive = 0;
      }
      qi++;
    }
  }

  if (qi !== q.length) return null;
  const span = indices[indices.length - 1] - indices[0] + 1;
  score -= Math.min(80, Math.max(0, span - q.length) * 3);
  score -= Math.min(40, indices[0] * 2);
  return { score: Math.max(10, score), indices };
}

function isoDateOffset(days: number, now = new Date()): string {
  return isoDate(addDays(now, days));
}

const WEEKDAY_MAP: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

const MONTH_MAP: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2,
  apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6,
  aug: 7, august: 7, sep: 8, sept: 8, september: 8,
  oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};

function formatPrettyTime(hour24: number, minute: number): string {
  const h = ((hour24 % 24) + 24) % 24;
  const ap = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(minute).padStart(2, "0")} ${ap}`;
}

function parseSingleClock(raw: string): { h: number; m: number } | null {
  const m = raw.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] !== undefined ? Number(m[2]) : 0;
  const ap = m[3]?.toLowerCase();
  if (min < 0 || min > 59) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    if (ap === "pm" && h !== 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
    return { h, m: min };
  }
  if (m[2] === undefined) return null; // bare integer like "2" without am/pm or :mm is not a time
  if (h < 0 || h > 23) return null;
  return { h, m: min };
}

export function parseQuickCaptureInput(
  raw: string,
  parentNodes: TrackrNode[],
  collections: CaptureCollectionTarget[],
  defaultParentId: number | null,
  defaultCollectionBlockId: number | null,
  now = new Date(),
): ParsedCapture {
  let text = raw.trim();
  let due: string | undefined;
  let time: string | undefined;
  let recurrence: string | undefined;
  let priority: "low" | "medium" | "high" | "urgent" | undefined;
  const tags: string[] = [];
  let targetPageId = defaultParentId;
  let targetPageTitle: string | undefined;
  let targetCollectionBlockId = defaultCollectionBlockId;
  let targetCollectionTitle: string | undefined;

  // Inline @YYYY-MM-DD / @today / @tomorrow date tokens (unified with Markdown task syntax!)
  text = text.replace(/@(\d{4}-\d{2}-\d{2})\b/g, (_, iso: string) => {
    if (!due) due = iso;
    return "";
  });
  text = text.replace(/@(today|tomorrow)\b/gi, (_, kw: string) => {
    if (!due) due = isoDateOffset(kw.toLowerCase() === "tomorrow" ? 1 : 0, now);
    return "";
  });

  // @CollectionName or @PageName routing (collections matched first, then pages)
  text = text.replace(/@([A-Za-z0-9_-]+)/g, (match, name: string) => {
    const low = name.toLowerCase();
    if (low === "workspace" || low === "root") {
      targetCollectionBlockId = null;
      targetCollectionTitle = undefined;
      targetPageId = null;
      targetPageTitle = "Workspace";
      return "";
    }
    const foundCol = collections.find(
      (col) =>
        col.title.toLowerCase() === low ||
        col.title.toLowerCase().replace(/\s+/g, "") === low ||
        col.title.toLowerCase().startsWith(low),
    );
    if (foundCol) {
      targetCollectionBlockId = foundCol.block.id;
      targetCollectionTitle = foundCol.title;
      targetPageId = foundCol.containerId;
      targetPageTitle = foundCol.containerTitle;
      return "";
    }
    const found = parentNodes.find(
      (c) =>
        c.title.toLowerCase() === low ||
        c.title.toLowerCase().replace(/\s+/g, "") === low ||
        c.title.toLowerCase().startsWith(low),
    );
    if (found) {
      targetCollectionBlockId = null;
      targetCollectionTitle = undefined;
      targetPageId = found.id;
      targetPageTitle = found.title;
      return "";
    }
    return match;
  });

  // !urgent / !high / !medium / !low (plus !p1..p4) priority
  text = text.replace(/!(urgent|critical|high|med|medium|low|p[1-4])\b/gi, (_, p: string) => {
    const low = p.toLowerCase();
    if (low === "urgent" || low === "critical" || low === "p1") priority = "urgent";
    else if (low === "high" || low === "p2") priority = "high";
    else if (low === "med" || low === "medium" || low === "p3") priority = "medium";
    else priority = "low";
    return "";
  });

  // #tags
  text = text.replace(/#([A-Za-z0-9_-]+)/g, (_, tag: string) => {
    if (!tags.includes(tag)) tags.push(tag);
    return "";
  });

  // Natural time tokens: "at 2pm", "9:30am - 10:30am", "14:00", "2pm"
  const rangeTimeRe =
    /(?:\bat\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2})\s*(?:-|–|to)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2})\b/i;
  const singleTimeRe = /(?:\bat\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm)|\b(?:[01]?\d|2[0-3]):[0-5]\d)\b/i;
  const rtm = text.match(rangeTimeRe);
  if (rtm) {
    const t1 = parseSingleClock(rtm[1]);
    const t2 = parseSingleClock(rtm[2]);
    if (t1 && t2) {
      time = `${formatPrettyTime(t1.h, t1.m)} - ${formatPrettyTime(t2.h, t2.m)}`;
      text = text.replace(rtm[0], "");
    }
  } else {
    const stm = text.match(singleTimeRe);
    if (stm) {
      const t1 = parseSingleClock(stm[1]);
      if (t1) {
        time = formatPrettyTime(t1.h, t1.m);
        text = text.replace(stm[0], "");
      }
    }
  }

  // Natural recurrence tokens: "every day"/"daily", "every weekday"/"weekdays", "every week"/"weekly", "every 2 weeks"/"biweekly", "every month"/"monthly", "every year"/"yearly"
  const recPatterns: Array<[RegExp, string]> = [
    [/\b(?:every\s+weekday|weekdays)\b/i, "weekdays"],
    [/\b(?:every\s+2\s+weeks|every\s+two\s+weeks|biweekly|fortnightly)\b/i, "biweekly"],
    [/\b(?:every\s+day|daily)\b/i, "daily"],
    [/\b(?:every\s+week|weekly)\b/i, "weekly"],
    [/\b(?:every\s+month|monthly)\b/i, "monthly"],
    [/\b(?:every\s+year|yearly|annually)\b/i, "yearly"],
  ];
  for (const [re, rule] of recPatterns) {
    if (re.test(text)) {
      recurrence = rule;
      text = text.replace(re, "");
      break;
    }
  }

  // Date tokens: YYYY-MM-DD, today, tomorrow, end of week (eow), end of month (eom), next week, in N days/weeks, (next) weekday, Month Day
  if (!due) {
  const isoMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    due = isoMatch[1];
    text = text.replace(isoMatch[0], "");
  } else if (/\btomorrow\b/i.test(text)) {
    due = isoDateOffset(1, now);
    text = text.replace(/\btomorrow\b/i, "");
  } else if (/\btoday\b/i.test(text)) {
    due = isoDateOffset(0, now);
    text = text.replace(/\btoday\b/i, "");
  } else if (/\b(?:end\s+of\s+week|eow)\b/i.test(text)) {
    const curDow = now.getDay();
    const delta = curDow <= 5 ? 5 - curDow : 5 + (7 - curDow);
    due = isoDateOffset(delta, now);
    text = text.replace(/\b(?:end\s+of\s+week|eow)\b/i, "");
  } else if (/\b(?:end\s+of\s+month|eom)\b/i.test(text)) {
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    due = isoDate(lastDay);
    text = text.replace(/\b(?:end\s+of\s+month|eom)\b/i, "");
  } else if (/\bnext\s+week\b/i.test(text)) {
    due = isoDateOffset(7, now);
    text = text.replace(/\bnext\s+week\b/i, "");
  } else {
    const inRel = text.match(/\bin\s+(\d{1,2})\s+(days?|weeks?)\b/i);
    if (inRel) {
      const mult = inRel[2].toLowerCase().startsWith("w") ? 7 : 1;
      due = isoDateOffset(Number(inRel[1]) * mult, now);
      text = text.replace(inRel[0], "");
    } else {
      const wdMatch = text.match(
        /\b(next\s+)?(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)\b/i,
      );
      if (wdMatch) {
        const targetDow = WEEKDAY_MAP[wdMatch[2].toLowerCase()];
        const curDow = now.getDay();
        let delta = (targetDow - curDow + 7) % 7;
        if (delta === 0 || wdMatch[1]) delta += 7;
        due = isoDateOffset(delta, now);
        text = text.replace(wdMatch[0], "");
      } else {
        const mdMatch = text.match(
          /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?\b/i,
        );
        if (mdMatch) {
          const mo = MONTH_MAP[mdMatch[1].toLowerCase()];
          const day = Number(mdMatch[2]);
          if (mo !== undefined && day >= 1 && day <= 31) {
            let yr = now.getFullYear();
            const candidate = new Date(yr, mo, day);
            const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            if (candidate < todayStart) yr += 1;
            due = isoDate(new Date(yr, mo, day));
            text = text.replace(mdMatch[0], "");
          }
        }
      }
    }
  }
  }
  if (!due && (time || recurrence)) {
    due = isoDateOffset(0, now);
  }

  const cleanTitle = text.replace(/\s+/g, " ").trim();
  if (targetCollectionBlockId !== null) {
    const col = collections.find((c) => c.block.id === targetCollectionBlockId);
    if (col) {
      targetCollectionTitle = col.title;
      targetPageId = col.containerId;
      targetPageTitle = col.containerTitle;
    }
  } else if (!targetPageTitle && targetPageId !== null) {
    targetPageTitle = parentNodes.find((c) => c.id === targetPageId)?.title;
  }

  return {
    title: cleanTitle,
    due,
    time,
    recurrence,
    priority,
    tags,
    targetPageId,
    targetPageTitle,
    targetCollectionBlockId,
    targetCollectionTitle,
  };
}


/** Fuzzy-matches visible pages by title and ranks best hits first. */
export function rankSidebarFilterHits(nodes: TrackrNode[], rawQuery: string, limit = 50): TrackrNode[] {
  const q = rawQuery.trim();
  if (!q) return [];
  const scored: { node: TrackrNode; score: number }[] = [];
  for (const n of nodes) {
    if (isTemplateNode(n) || isTrashedNode(n)) continue;
    let best = fuzzyMatch(q, n.title || "Untitled")?.score ?? 0;
    for (const alias of parseNodeAliases(n)) {
      const ah = fuzzyMatch(q, alias);
      if (ah && ah.score - 5 > best) best = ah.score - 5;
    }
    if (best > 0) scored.push({ node: n, score: best });
  }
  scored.sort((a, b) => b.score - a.score || a.node.title.localeCompare(b.node.title));
  return scored.slice(0, limit).map((s) => s.node);
}

/**
 * Toggle CommandPalette Open/Commands mode only on plain Tab while the search input is
 * focused, or via Ctrl+Tab from anywhere inside the modal. All other Tab / Shift+Tab
 * presses fall through to normal modal keyboard focus traversal.
 */
export function shouldToggleCommandPaletteModeOnTab(
  e: Pick<KeyboardEvent, "key" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">,
  activeElement: EventTarget | null,
  inputEl: HTMLInputElement | undefined,
): boolean {
  if (e.key !== "Tab" || e.altKey || e.metaKey) return false;
  if (e.ctrlKey) return true;
  if (e.shiftKey) return false;
  return Boolean(inputEl && activeElement === inputEl);
}

export { buildNodeHash, parseNodeIdFromHash } from "./workspacePrefs";
