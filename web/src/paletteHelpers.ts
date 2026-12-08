import type { CollectionItemTemplate, ContainerBlock, FormField, TrackrNode } from "./api";

export type CaptureCreateKind = "page" | "layout" | "canvas" | "item";

export interface CaptureCollectionTarget {
  block: ContainerBlock;
  title: string;
  containerId: number;
  containerTitle: string;
  tag: string;
  models: string[];
  itemKind: string;
  fields?: FormField[];
  templates?: CollectionItemTemplate[];
  defaultTemplateId?: string;
}

export interface ParsedCapture {
  title: string;
  due?: string;
  priority?: "low" | "medium" | "high";
  tags: string[];
  targetContainerId: number | null;
  targetContainerTitle?: string;
  targetCollectionBlockId: number | null;
  targetCollectionTitle?: string;
}

export const RECENT_COMMANDS_STORAGE_KEY = "trackr.palette.recentCmds.v1";
const MAX_RECENT_COMMANDS = 16;

export function loadRecentCommandIds(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_COMMANDS_STORAGE_KEY);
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
  try {
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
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

function isoDateOffset(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseQuickCaptureInput(
  raw: string,
  parentNodes: TrackrNode[],
  collections: CaptureCollectionTarget[],
  defaultParentId: number | null,
  defaultCollectionBlockId: number | null,
): ParsedCapture {
  let text = raw.trim();
  let due: string | undefined;
  let priority: "low" | "medium" | "high" | undefined;
  const tags: string[] = [];
  let targetContainerId = defaultParentId;
  let targetContainerTitle: string | undefined;
  let targetCollectionBlockId = defaultCollectionBlockId;
  let targetCollectionTitle: string | undefined;

  // @CollectionName or @PageOrHubName routing (collections matched first, then pages/hubs)
  text = text.replace(/@([A-Za-z0-9_-]+)/g, (match, name: string) => {
    const low = name.toLowerCase();
    if (low === "workspace" || low === "root") {
      targetCollectionBlockId = null;
      targetCollectionTitle = undefined;
      targetContainerId = null;
      targetContainerTitle = "Workspace";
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
      targetContainerId = foundCol.containerId;
      targetContainerTitle = foundCol.containerTitle;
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
      targetContainerId = found.id;
      targetContainerTitle = found.title;
      return "";
    }
    return match;
  });

  // !high / !medium / !low priority
  text = text.replace(/!(high|med|medium|low)\b/gi, (_, p: string) => {
    const low = p.toLowerCase();
    priority = low === "med" ? "medium" : (low as "low" | "medium" | "high");
    return "";
  });

  // #tags
  text = text.replace(/#([A-Za-z0-9_-]+)/g, (_, tag: string) => {
    if (!tags.includes(tag)) tags.push(tag);
    return "";
  });

  // Date tokens: YYYY-MM-DD, today, tomorrow, next week
  const isoMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    due = isoMatch[1];
    text = text.replace(isoMatch[0], "");
  } else if (/\btomorrow\b/i.test(text)) {
    due = isoDateOffset(1);
    text = text.replace(/\btomorrow\b/i, "");
  } else if (/\btoday\b/i.test(text)) {
    due = isoDateOffset(0);
    text = text.replace(/\btoday\b/i, "");
  } else if (/\bnext\s+week\b/i.test(text)) {
    due = isoDateOffset(7);
    text = text.replace(/\bnext\s+week\b/i, "");
  }

  const cleanTitle = text.replace(/\s+/g, " ").trim();
  if (targetCollectionBlockId !== null) {
    const col = collections.find((c) => c.block.id === targetCollectionBlockId);
    if (col) {
      targetCollectionTitle = col.title;
      targetContainerId = col.containerId;
      targetContainerTitle = col.containerTitle;
    }
  } else if (!targetContainerTitle && targetContainerId !== null) {
    targetContainerTitle = parentNodes.find((c) => c.id === targetContainerId)?.title;
  }

  return {
    title: cleanTitle,
    due,
    priority,
    tags,
    targetContainerId,
    targetContainerTitle,
    targetCollectionBlockId,
    targetCollectionTitle,
  };
}


export function parseNodeIdFromHash(hash: string): number | null {
  const m = hash.trim().match(/^#?\/?node\/(\d+)$/);
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isFinite(id) && id > 0 ? id : null;
}

export function buildNodeHash(nodeId: number): string {
  return `#node/${nodeId}`;
}
