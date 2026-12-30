import {
  getUnresolvedWikilinkTargets,
  isTemplateNode,
  isTrashedNode,
  parseNodeAliases,
  type TrackrNode,
} from "../api";
import { pageIcon } from "../pageView";

export interface WikiMatchItem {
  title: string;
  insertValue?: string;
  icon: string;
  meta: string;
  unresolved?: boolean;
}

interface CachedWikiAlias {
  alias: string;
  alLow: string;
  displayTitle: string;
  displayLow: string;
  isSimpleAscii: boolean;
}

interface CachedWikiNodeEntry {
  title: string;
  low: string;
  icon: string;
  meta: string;
  isSimpleAscii: boolean;
  aliases: CachedWikiAlias[];
}

interface CachedUnresolvedEntry {
  title: string;
  low: string;
  meta: string;
  isSimpleAscii: boolean;
}

interface CachedWikiIndex {
  nodes: CachedWikiNodeEntry[];
  unresolved: CachedUnresolvedEntry[];
}

const SIMPLE_ASCII_TITLE_RE = /^[a-z0-9 ]+$/;
const wikiIndexCache = new WeakMap<TrackrNode[], CachedWikiIndex>();

function getWikiAutocompleteIndex(allNodes: TrackrNode[]): CachedWikiIndex {
  const cached = wikiIndexCache.get(allNodes);
  if (cached) return cached;

  const nodes: CachedWikiNodeEntry[] = [];
  const seenTitles = new Set<string>();
  const seenAliases = new Set<string>();

  for (let i = 0; i < allNodes.length; i++) {
    const n = allNodes[i];
    if (isTemplateNode(n) || isTrashedNode(n)) continue;
    const title = (n.title || "").trim();
    if (!title) continue;
    const low = title.toLowerCase();
    const meta = n.models[0] ?? n.kind;

    const aliases: CachedWikiAlias[] = [];
    for (const alias of parseNodeAliases(n)) {
      const alLow = alias.toLowerCase();
      if (alLow === low) continue;
      const key = `${low}::${alLow}`;
      if (seenAliases.has(key)) continue;
      seenAliases.add(key);
      const displayTitle = `${alias} → ${title}`;
      const displayLow = displayTitle.toLowerCase();
      aliases.push({
        alias,
        alLow,
        displayTitle,
        displayLow,
        isSimpleAscii: false,
      });
    }

    if (!seenTitles.has(low)) {
      seenTitles.add(low);
      nodes.push({
        title,
        low,
        icon: pageIcon(n),
        meta,
        isSimpleAscii: SIMPLE_ASCII_TITLE_RE.test(low),
        aliases,
      });
    } else if (aliases.length > 0) {
      nodes.push({
        title,
        low: "",
        icon: pageIcon(n),
        meta,
        isSimpleAscii: false,
        aliases,
      });
    }
  }

  const unresolved: CachedUnresolvedEntry[] = [];
  const seenUnresolved = new Set<string>();
  for (const u of getUnresolvedWikilinkTargets(allNodes)) {
    const low = u.title.toLowerCase();
    if (seenTitles.has(low) || seenUnresolved.has(low)) continue;
    seenUnresolved.add(low);
    const refWord = u.count === 1 ? "ref" : "refs";
    unresolved.push({
      title: u.title,
      low,
      meta: `Uncreated · ${u.count} ${refWord}`,
      isSimpleAscii: SIMPLE_ASCII_TITLE_RE.test(low),
    });
  }

  const built: CachedWikiIndex = { nodes, unresolved };
  wikiIndexCache.set(allNodes, built);
  return built;
}

interface RankedWikiCandidate extends WikiMatchItem {
  rank: number;
  low: string;
  isSimpleAscii: boolean;
}

function compareTitles(
  aTitle: string,
  aLow: string,
  aAscii: boolean,
  bTitle: string,
  bLow: string,
  bAscii: boolean,
): number {
  if (aAscii && bAscii) {
    return aLow < bLow ? -1 : aLow > bLow ? 1 : 0;
  }
  return aTitle.localeCompare(bTitle, undefined, { sensitivity: "base" });
}

/**
 * Bounded top-K wikilink autocomplete matching using a per-snapshot WeakMap cache
 * of pre-lowercased titles/aliases and O(N) bounded insertion (no full-array localeCompare sort).
 */
export function computeWikiMatches(
  allNodes: TrackrNode[],
  rawQuery: string,
  limit = 10,
): WikiMatchItem[] {
  if (limit <= 0 || allNodes.length === 0) return [];
  const q = rawQuery.trim().toLowerCase();
  const idx = getWikiAutocompleteIndex(allNodes);
  const top: RankedWikiCandidate[] = [];

  const canEnter = (rank: number, title: string, low: string, isSimpleAscii: boolean): boolean => {
    if (top.length < limit) return true;
    const worst = top[top.length - 1];
    if (rank < worst.rank) return true;
    if (rank > worst.rank) return false;
    return compareTitles(title, low, isSimpleAscii, worst.title, worst.low, worst.isSimpleAscii) < 0;
  };

  const insert = (cand: RankedWikiCandidate) => {
    let pos = top.length;
    while (pos > 0) {
      const prev = top[pos - 1];
      const cmp =
        cand.rank - prev.rank ||
        compareTitles(cand.title, cand.low, cand.isSimpleAscii, prev.title, prev.low, prev.isSimpleAscii);
      if (cmp >= 0) break;
      pos--;
    }
    top.splice(pos, 0, cand);
    if (top.length > limit) top.length = limit;
  };

  for (let i = 0; i < idx.nodes.length; i++) {
    const entry = idx.nodes[i];
    if (entry.low) {
      const matchPos = q ? entry.low.indexOf(q) : 0;
      if (matchPos >= 0) {
        const rank = q && matchPos === 0 ? 0 : 2;
        if (canEnter(rank, entry.title, entry.low, entry.isSimpleAscii)) {
          insert({
            title: entry.title,
            insertValue: entry.title,
            icon: entry.icon,
            meta: entry.meta,
            rank,
            low: entry.low,
            isSimpleAscii: entry.isSimpleAscii,
          });
        }
      }
    }
    // Match page aliases (shows `Alias → Canonical` and inserts `[[Canonical|Alias]]`)
    if (q && entry.aliases.length > 0 && !(top.length === limit && top[limit - 1].rank < 1)) {
      for (let j = 0; j < entry.aliases.length; j++) {
        const al = entry.aliases[j];
        const alPos = al.alLow.indexOf(q);
        if (alPos < 0) continue;
        const rank = alPos === 0 ? 1 : 2.5;
        if (canEnter(rank, al.displayTitle, al.displayLow, al.isSimpleAscii)) {
          insert({
            title: al.displayTitle,
            insertValue: `${entry.title}|${al.alias}`,
            icon: "↪",
            meta: `Alias · ${entry.meta}`,
            rank,
            low: al.displayLow,
            isSimpleAscii: al.isSimpleAscii,
          });
        }
      }
    }
  }

  const minUnresolvedRank = q ? 1 : 3;
  if (!(top.length === limit && top[limit - 1].rank < minUnresolvedRank)) {
    for (let i = 0; i < idx.unresolved.length; i++) {
      const u = idx.unresolved[i];
      const matchPos = q ? u.low.indexOf(q) : 0;
      if (matchPos < 0) continue;
      const rank = q && matchPos === 0 ? 1 : 3;
      if (canEnter(rank, u.title, u.low, u.isSimpleAscii)) {
        insert({
          title: u.title,
          insertValue: u.title,
          icon: "◌",
          meta: u.meta,
          unresolved: true,
          rank,
          low: u.low,
          isSimpleAscii: u.isSimpleAscii,
        });
      }
    }
  }

  return top.map((item) =>
    item.unresolved
      ? {
          title: item.title,
          insertValue: item.insertValue,
          icon: item.icon,
          meta: item.meta,
          unresolved: true,
        }
      : {
          title: item.title,
          insertValue: item.insertValue,
          icon: item.icon,
          meta: item.meta,
        },
  );
}
