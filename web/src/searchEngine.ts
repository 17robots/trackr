import { isInternalPropKey, isTemplateNode, isTrashedNode, parseMultiValue, type TrackrNode } from "./api";
import { extractCanvasSearchableText, isCanvasPageNode } from "./canvasDiagram";
import { isBlockMarkerLine } from "./docEmbeds";
import { pageViewOf, type PageView } from "./pageView";

export interface SearchMatchLine {
  kind: "title" | "prop" | "body";
  lineNum?: number; // 1-based for body
  propKey?: string;
  headingContext?: string;
  text: string;
  matchStart: number;
  matchEnd: number;
}

export interface SearchNodeHit {
  node: TrackrNode;
  breadcrumb: string;
  matches: SearchMatchLine[];
  totalMatches: number;
  score: number;
}

export interface GlobalSearchOptions {
  caseSensitive?: boolean;
  modelFilter?: string;
  /** Only pages that show in this view. */
  viewFilter?: "all" | PageView;
  maxNodes?: number;
  maxLinesPerNode?: number;
}

export interface ParsedSearchQuery {
  terms: string[];
  tags: string[];
  modelFilter: string;
  inFilter: string;
  isFilter: string;
  propFilters: Array<{ key: string; val: string }>;
}

export interface IndexedNodeEntry {
  node: TrackrNode;
  view: PageView;
  breadcrumb: string;
  breadcrumbLow: string;
  titleLow: string;
  modelsLow: string[];
  tagsLow: Set<string>;
  propEntries: Array<{ key: string; keyLow: string; val: string; valLow: string }>;
  propsFlatLow: string;
}

const BODY_LOW_CACHE_MAX = 2000;
const BODY_LOW_CACHE_MAX_CHARS = 12 * 1024 * 1024;
const BODY_LOW_SINGLE_MAX_CHARS = 256 * 1024;
const bodyLowCache = new Map<string, string>();
let bodyLowCacheChars = 0;

const canvasTextCache = new WeakMap<TrackrNode, { raw: string; text: string }>();

/** Returns human-readable searchable text for a node (strips JSON boilerplate from Canvas pages). */
function searchableBodyOf(node: TrackrNode): string {
  const body = node.body_md;
  if (!body) return "";
  if (!isCanvasPageNode(node)) return body;
  const hit = canvasTextCache.get(node);
  if (hit && hit.raw === body) return hit.text;
  const text = extractCanvasSearchableText(body);
  canvasTextCache.set(node, { raw: body, text });
  return text;
}

/** Lazily lowercases a node's markdown body into a true LRU cache (refreshed on hit, bounded by count and chars). */
function getBodyLow(node: TrackrNode, populateCache = true): string {
  const body = searchableBodyOf(node);
  if (!body) return "";
  const hit = bodyLowCache.get(body);
  if (hit !== undefined) {
    // True LRU recency refresh
    bodyLowCache.delete(body);
    bodyLowCache.set(body, hit);
    return hit;
  }
  const low = body.toLowerCase();
  if (!populateCache || body.length > BODY_LOW_SINGLE_MAX_CHARS) {
    return low;
  }
  while (
    bodyLowCache.size > 0 &&
    (bodyLowCache.size >= BODY_LOW_CACHE_MAX || bodyLowCacheChars + low.length > BODY_LOW_CACHE_MAX_CHARS)
  ) {
    const oldest = bodyLowCache.entries().next().value as [string, string] | undefined;
    if (!oldest) break;
    bodyLowCache.delete(oldest[0]);
    bodyLowCacheChars = Math.max(0, bodyLowCacheChars - oldest[1].length);
  }
  bodyLowCache.set(body, low);
  bodyLowCacheChars += low.length;
  return low;
}

/** Fast field-by-field substring check without keeping a duplicate concatenated haystack in RAM. */
export function entryContainsTerm(entry: IndexedNodeEntry, termLow: string, populateCache = true): boolean {
  if (!termLow) return true;
  if (entry.titleLow.includes(termLow)) return true;
  if (entry.propsFlatLow.includes(termLow)) return true;
  if (entry.breadcrumbLow.includes(termLow)) return true;
  for (let i = 0; i < entry.modelsLow.length; i++) {
    if (entry.modelsLow[i].includes(termLow)) return true;
  }
  return getBodyLow(entry.node, populateCache).includes(termLow);
}

/** Exact case-sensitive field-by-field substring check (zero lowercased body allocation). */
function entryContainsTermCaseSensitive(entry: IndexedNodeEntry, term: string): boolean {
  if (!term) return true;
  if (entry.node.title.includes(term)) return true;
  if (entry.breadcrumb.includes(term)) return true;
  for (let i = 0; i < entry.propEntries.length; i++) {
    const pe = entry.propEntries[i];
    if (pe.val.includes(term) || pe.key.includes(term)) return true;
  }
  const models = entry.node.models ?? [];
  for (let i = 0; i < models.length; i++) {
    if (models[i].includes(term)) return true;
  }
  return searchableBodyOf(entry.node).includes(term);
}

export interface WorkspaceSearchIndex {
  entries: IndexedNodeEntry[];
  byId: Map<number, IndexedNodeEntry>;
  topTags: string[];
}

const INLINE_TAG_RE = /(?:^|[\s(])#([a-zA-Z0-9][a-zA-Z0-9_/-]{0,47})/g;

function buildBreadcrumb(parentId: number | null, byId: Map<number, TrackrNode>): string {
  if (parentId === null) return "";
  const parts: string[] = [];
  const seen = new Set<number>();
  let cur: number | null = parentId;
  while (cur !== null && !seen.has(cur)) {
    seen.add(cur);
    const n = byId.get(cur);
    if (!n) break;
    parts.unshift(n.title);
    cur = n.parent_id;
  }
  return parts.join(" / ");
}

const indexCache = new WeakMap<TrackrNode[], WorkspaceSearchIndex>();
const nodeEntryCache = new WeakMap<TrackrNode, { breadcrumb: string; entry: IndexedNodeEntry }>();

/** Builds (or incrementally updates via WeakMap per-node cache) a pre-lowercased index for <1ms search. */
export function getSearchIndex(nodes: TrackrNode[]): WorkspaceSearchIndex {
  const cached = indexCache.get(nodes);
  if (cached) return cached;

  const rawById = new Map<number, TrackrNode>();
  for (let i = 0; i < nodes.length; i++) rawById.set(nodes[i].id, nodes[i]);

  const entries: IndexedNodeEntry[] = [];
  const byId = new Map<number, IndexedNodeEntry>();
  const tagCounts = new Map<string, number>();

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (isTemplateNode(n) || isTrashedNode(n)) continue;

    const breadcrumb = buildBreadcrumb(n.parent_id, rawById);
    const prevCached = nodeEntryCache.get(n);
    if (prevCached && prevCached.breadcrumb === breadcrumb) {
      const reused = prevCached.entry;
      for (const tag of reused.tagsLow) {
        tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }
      entries.push(reused);
      byId.set(n.id, reused);
      continue;
    }

    const breadcrumbLow = breadcrumb.toLowerCase();
    const titleLow = (n.title ?? "").toLowerCase();
    const modelsLow = (n.models ?? []).map((m) => m.toLowerCase());
    const tagsLow = new Set<string>();
    const propEntries: Array<{ key: string; keyLow: string; val: string; valLow: string }> = [];
    const propParts: string[] = [];

    for (const [k, v] of Object.entries(n.props ?? {})) {
      if (isInternalPropKey(k)) continue;
      const val = String(v ?? "");
      if (!val) continue;
      const keyLow = k.toLowerCase();
      const valLow = val.toLowerCase();
      propEntries.push({ key: k, keyLow, val, valLow });
      propParts.push(`${keyLow}:${valLow} ${valLow}`);

      if (keyLow === "tags" || keyLow === "tag" || keyLow === "labels") {
        for (const item of parseMultiValue(v)) {
          const clean = item.trim().toLowerCase();
          if (clean) {
            tagsLow.add(clean);
            tagCounts.set(clean, (tagCounts.get(clean) ?? 0) + 1);
          }
        }
      }
    }

    const body = searchableBodyOf(n);
    if (body.includes("#")) {
      INLINE_TAG_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = INLINE_TAG_RE.exec(body)) !== null) {
        const tag = m[1].toLowerCase();
        if (!tagsLow.has(tag)) {
          tagsLow.add(tag);
          tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
        }
      }
    }

    const propsFlatLow = propParts.join(" ");
    const entry: IndexedNodeEntry = {
      node: n,
      view: pageViewOf(n),
      breadcrumb,
      breadcrumbLow,
      titleLow,
      modelsLow,
      tagsLow,
      propEntries,
      propsFlatLow,
    };
    nodeEntryCache.set(n, { breadcrumb, entry });
    entries.push(entry);
    byId.set(n.id, entry);
  }

  const topTags = Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 12)
    .map(([t]) => t);

  const built: WorkspaceSearchIndex = { entries, byId, topTags };
  indexCache.set(nodes, built);
  return built;
}

/** Parses structured search queries: #tag, model:Name, in:Parent, is:view, prop:val / prop=val, "exact phrase", and multi-word terms. */
export function parseSearchQuery(rawQuery: string, caseSensitive = false): ParsedSearchQuery {
  const out: ParsedSearchQuery = {
    terms: [],
    tags: [],
    modelFilter: "",
    inFilter: "",
    isFilter: "",
    propFilters: [],
  };
  const q = rawQuery.trim();
  if (!q) return out;

  // Tokenize respecting double-quoted phrases
  const tokens: string[] = [];
  let i = 0;
  while (i < q.length) {
    while (i < q.length && /\s/.test(q[i])) i++;
    if (i >= q.length) break;
    if (q[i] === '"') {
      const end = q.indexOf('"', i + 1);
      if (end > i + 1) {
        tokens.push(q.slice(i + 1, end));
        i = end + 1;
        continue;
      }
    }
    let j = i;
    while (j < q.length && !/\s/.test(q[j])) j++;
    tokens.push(q.slice(i, j));
    i = j;
  }

  for (const tok of tokens) {
    const low = tok.toLowerCase();
    if (low.startsWith("#") && tok.length > 1) {
      out.tags.push(low.slice(1));
    } else if ((low.startsWith("model:") || low.startsWith("type:")) && tok.length > 6) {
      out.modelFilter = low.slice(low.indexOf(":") + 1);
    } else if (low.startsWith("in:") && tok.length > 3) {
      out.inFilter = low.slice(3);
    } else if (low.startsWith("is:") && tok.length > 3) {
      out.isFilter = low.slice(3);
    } else {
      const kv = tok.match(/^([a-zA-Z0-9_-]{2,24})[:=](.+)$/);
      if (kv && !low.startsWith("http:") && !low.startsWith("https:")) {
        out.propFilters.push({ key: kv[1].toLowerCase(), val: kv[2].toLowerCase() });
      } else {
        out.terms.push(caseSensitive ? tok : low);
      }
    }
  }
  return out;
}

export function entryMatchesStructuredFilters(
  entry: IndexedNodeEntry,
  parsed: ParsedSearchQuery,
): boolean {
  if (parsed.inFilter && !entry.breadcrumbLow.includes(parsed.inFilter)) return false;
  if (parsed.modelFilter && !entry.modelsLow.some((m) => m.includes(parsed.modelFilter))) return false;
  if (parsed.isFilter) {
    const v = entry.view;
    const f = parsed.isFilter;
    const ok =
      (v === "collection" && ("collection".startsWith(f) || "base".startsWith(f))) ||
      (v === "canvas" && "canvas".startsWith(f)) ||
      (v === "text" && ("page".startsWith(f) || "text".startsWith(f)));
    if (!ok) return false;
  }
  for (const tag of parsed.tags) {
    let matched = false;
    if (entry.tagsLow.has(tag)) {
      matched = true;
    } else {
      for (const existing of entry.tagsLow) {
        if (existing.includes(tag)) {
          matched = true;
          break;
        }
      }
    }
    if (!matched && !entryContainsTerm(entry, `#${tag}`)) return false;
  }
  for (const pf of parsed.propFilters) {
    const hit = entry.propEntries.some(
      (p) => p.keyLow.includes(pf.key) && p.valLow.includes(pf.val),
    );
    if (!hit) return false;
  }
  return true;
}

function snippetAround(
  line: string,
  matchStart: number,
  matchLen: number,
  maxLen = 140,
): { text: string; start: number; end: number } {
  if (line.length <= maxLen) {
    return { text: line, start: matchStart, end: matchStart + matchLen };
  }
  const half = Math.floor((maxLen - matchLen) / 2);
  let from = Math.max(0, matchStart - half);
  let to = Math.min(line.length, from + maxLen);
  if (to - from < maxLen) from = Math.max(0, to - maxLen);
  const prefix = from > 0 ? "…" : "";
  const suffix = to < line.length ? "…" : "";
  const slice = line.slice(from, to);
  return {
    text: `${prefix}${slice}${suffix}`,
    start: matchStart - from + prefix.length,
    end: matchStart - from + matchLen + prefix.length,
  };
}

export function searchWorkspaceMatches(
  nodes: TrackrNode[],
  rawQuery: string,
  opts: GlobalSearchOptions = {},
): SearchNodeHit[] {
  const q = rawQuery.trim();
  if (!q) return [];
  const caseSensitive = Boolean(opts.caseSensitive);
  const parsed = parseSearchQuery(q, caseSensitive);
  const hasFilters =
    parsed.tags.length > 0 ||
    Boolean(parsed.modelFilter) ||
    Boolean(parsed.inFilter) ||
    Boolean(parsed.isFilter) ||
    parsed.propFilters.length > 0;
  if (parsed.terms.length === 0 && !hasFilters) return [];

  const maxNodes = opts.maxNodes ?? 60;
  const maxLinesPerNode = opts.maxLinesPerNode ?? 6;
  const viewFilter = opts.viewFilter ?? "all";
  const optModelFilter = (opts.modelFilter ?? "").trim().toLowerCase();
  const termsLow = caseSensitive ? parsed.terms.map((t) => t.toLowerCase()) : parsed.terms;
  const primaryTerm = parsed.terms[0] ?? "";
  const index = getSearchIndex(nodes);

  // Pass 1: ultra-fast pre-filter & score without splitting lines.
  // When the vault exceeds the LRU cache capacity, avoid evicting hot entries during full Pass 1 scans.
  const populateCacheInScan = index.entries.length <= BODY_LOW_CACHE_MAX;
  const candidates: Array<{ entry: IndexedNodeEntry; score: number }> = [];
  for (let i = 0; i < index.entries.length; i++) {
    const entry = index.entries[i];
    if (viewFilter !== "all" && entry.view !== viewFilter) continue;
    if (optModelFilter && !entry.modelsLow.some((m) => m === optModelFilter)) continue;
    if (!entryMatchesStructuredFilters(entry, parsed)) continue;

    // Fast-reject (enforcing exact case during Pass 1 when `caseSensitive` is enabled
    // so case-sensitive hits are never crowded out past the Pass 2 candidate cap).
    let allFound = true;
    if (caseSensitive) {
      for (let t = 0; t < parsed.terms.length; t++) {
        if (!entryContainsTermCaseSensitive(entry, parsed.terms[t])) {
          allFound = false;
          break;
        }
      }
    } else {
      for (let t = 0; t < termsLow.length; t++) {
        if (!entryContainsTerm(entry, termsLow[t], populateCacheInScan)) {
          allFound = false;
          break;
        }
      }
    }
    if (!allFound) continue;

    let score = 50;
    const activeTerms = caseSensitive ? parsed.terms : termsLow;
    const joined = activeTerms.join(" ");
    if (joined) {
      const titleCmp = caseSensitive ? entry.node.title : entry.titleLow;
      if (titleCmp === joined) score += 1000;
      else if (titleCmp.startsWith(joined)) score += 650;
      else if (activeTerms.every((t) => titleCmp.includes(t))) score += 420;
      else if (activeTerms.some((t) => titleCmp.includes(t))) score += 220;
      if (
        caseSensitive
          ? activeTerms.some((t) => entry.propEntries.some((pe) => pe.val.includes(t)))
          : termsLow.some((t) => entry.propsFlatLow.includes(t))
      ) {
        score += 110;
      }
      if (
        caseSensitive
          ? activeTerms.some((t) => searchableBodyOf(entry.node).includes(t))
          : termsLow.some((t) => getBodyLow(entry.node, populateCacheInScan).includes(t))
      ) {
        score += 70;
      }
    } else {
      score += 200;
    }
    candidates.push({ entry, score });
  }

  candidates.sort(
    (a, b) => b.score - a.score || a.entry.node.title.localeCompare(b.entry.node.title),
  );

  // Pass 2: extract highlighted snippets only for top candidates (avoids wasted line splits!)
  const hits: SearchNodeHit[] = [];
  const cap = Math.min(candidates.length, Math.max(maxNodes * 2, 80));
  for (let c = 0; c < cap && hits.length < maxNodes; c++) {
    const { entry, score } = candidates[c];
    const n = entry.node;
    const matches: SearchMatchLine[] = [];
    let totalMatches = 0;

    if (parsed.terms.length === 0) {
      // Filter-only query (e.g. #urgent or status:done)
      totalMatches = 1;
      matches.push({
        kind: "title",
        text: n.title,
        matchStart: 0,
        matchEnd: 0,
      });
      for (const pf of parsed.propFilters) {
        const hitProp = entry.propEntries.find(
          (p) => p.keyLow.includes(pf.key) && p.valLow.includes(pf.val),
        );
        if (hitProp && matches.length < maxLinesPerNode) {
          const idx = hitProp.valLow.indexOf(pf.val);
          matches.push({
            kind: "prop",
            propKey: hitProp.key,
            text: hitProp.val,
            matchStart: Math.max(0, idx),
            matchEnd: Math.max(0, idx) + pf.val.length,
          });
        }
      }
      hits.push({
        node: n,
        breadcrumb: entry.breadcrumb,
        matches,
        totalMatches,
        score,
      });
      continue;
    }

    // 1. Title match
    const titleHay = caseSensitive ? n.title : entry.titleLow;
    for (const term of parsed.terms) {
      const tIdx = titleHay.indexOf(term);
      if (tIdx >= 0) {
        totalMatches++;
        if (matches.length === 0) {
          matches.push({
            kind: "title",
            text: n.title,
            matchStart: tIdx,
            matchEnd: tIdx + term.length,
          });
        }
      }
    }

    // 2. Property matches
    for (const pe of entry.propEntries) {
      const hay = caseSensitive ? pe.val : pe.valLow;
      for (const term of parsed.terms) {
        const idx = hay.indexOf(term);
        if (idx >= 0) {
          totalMatches++;
          if (matches.length < maxLinesPerNode) {
            const snip = snippetAround(pe.val, idx, term.length, 110);
            matches.push({
              kind: "prop",
              propKey: pe.key,
              text: snip.text,
              matchStart: snip.start,
              matchEnd: snip.end,
            });
          }
          break;
        }
      }
    }

    // 3. Body line-by-line matches (only split if body actually contains at least one term!)
    const rawSearchBody = searchableBodyOf(n);
    const bodyCheck = caseSensitive ? rawSearchBody : getBodyLow(n);
    const bodyHasAny = parsed.terms.some((t) => bodyCheck.includes(t));
    if (rawSearchBody && bodyHasAny) {
      const lines = rawSearchBody.split(/\r?\n/);
      let currentHeading = "";
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();
        if (isBlockMarkerLine(trimmed) || trimmed === ":::") continue;
        const hm = trimmed.match(/^#{1,6}\s+(.+)$/);
        if (hm) currentHeading = hm[1].trim();

        const hay = caseSensitive ? line : line.toLowerCase();
        let hitTerm = "";
        let idx = -1;
        if (primaryTerm) {
          idx = hay.indexOf(primaryTerm);
          if (idx >= 0) hitTerm = primaryTerm;
        }
        if (idx < 0) {
          for (let ti = 0; ti < parsed.terms.length; ti++) {
            const candIdx = hay.indexOf(parsed.terms[ti]);
            if (candIdx >= 0) {
              idx = candIdx;
              hitTerm = parsed.terms[ti];
              break;
            }
          }
        }
        if (idx >= 0) {
          totalMatches++;
          if (matches.length < maxLinesPerNode) {
            const snip = snippetAround(line, idx, hitTerm.length);
            matches.push({
              kind: "body",
              lineNum: i + 1,
              headingContext: currentHeading || undefined,
              text: snip.text,
              matchStart: snip.start,
              matchEnd: snip.end,
            });
          }
        }
      }
    }

    if (totalMatches > 0) {
      hits.push({
        node: n,
        breadcrumb: entry.breadcrumb,
        matches,
        totalMatches,
        score: score + Math.min(totalMatches * 5, 50),
      });
    }
  }

  return hits;
}

const RECENT_SEARCHES_KEY = "trackr.recentSearches.v1";

export function loadRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((s): s is string => typeof s === "string" && s.trim().length > 0).slice(0, 6)
      : [];
  } catch {
    return [];
  }
}

export function recordRecentSearch(query: string): string[] {
  const clean = query.trim();
  if (clean.length < 2) return loadRecentSearches();
  const prev = loadRecentSearches().filter((q) => q.toLowerCase() !== clean.toLowerCase());
  const next = [clean, ...prev].slice(0, 6);
  try {
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function clearRecentSearches(): void {
  try {
    localStorage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // ignore
  }
}
