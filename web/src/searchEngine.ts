import { buildBreadcrumb, isInternalPropKey, isTemplateNode, isTrashedNode, parseMultiValue, type TrackrNode } from "./api";
import { peekBodyMutationRev } from "./reactive";
import { isBlockMarkerLine } from "./docEmbeds";
import { pageViewOf, type PageView } from "./pageView";

export interface SearchMatchLine {
  kind: "title" | "prop" | "body";
  lineNum?: number; // 1-based for body
  lineNumber?: number; // 1-based for body, 0 for title/prop
  propKey?: string;
  headingContext?: string;
  text: string;
  matchStart: number;
  matchEnd: number;
  ranges: Array<[number, number]>;
}

export interface SearchSnippet {
  lineNumber: number; // 1-based for body, 0 for title/prop
  kind: "title" | "prop" | "body";
  propKey?: string;
  headingContext?: string;
  text: string;
  ranges: Array<[number, number]>;
}

export interface SearchNodeHit {
  node: TrackrNode;
  breadcrumb: string;
  matches: SearchMatchLine[];
  snippets: SearchSnippet[];
  totalMatches: number;
  score: number;
  /** True when surfaced via server semantic similarity without a literal substring match. */
  semanticMatch?: boolean;
}

export interface GlobalSearchOptions {
  caseSensitive?: boolean;
  modelFilter?: string;
  /** Only pages that show in this view. */
  viewFilter?: "all" | PageView;
  maxNodes?: number;
  maxLinesPerNode?: number;
}

export interface SearchRegexToken {
  raw: string;
  pattern: string;
  flags: string;
  regex: RegExp;
}

export interface SearchTaskFilter {
  mode: "any" | "todo" | "done";
  query: string;
}

export interface ParsedSearchQuery {
  terms: string[];
  tags: string[];
  modelFilter: string;
  inFilter: string;
  isFilter: string;
  propFilters: Array<{ key: string; val: string }>;
  pathFilters: string[];
  taskFilters: SearchTaskFilter[];
  regexes: SearchRegexToken[];
  regexErrors: string[];
  negatedTerms: string[];
  negatedTags: string[];
  negatedPaths: string[];
  negatedTasks: SearchTaskFilter[];
  negatedModels: string[];
  negatedProps: Array<{ key: string; val: string }>;
  negatedRegexes: SearchRegexToken[];
}

export interface IndexedNodeEntry {
  node: TrackrNode;
  view: PageView;
  breadcrumb: string;
  breadcrumbLow: string;
  pathLow: string;
  propPathLow: string;
  titleLow: string;
  modelsLow: string[];
  tagsLow: Set<string>;
  propEntries: Array<{ key: string; keyLow: string; val: string; valLow: string }>;
  propsFlatLow: string;
}

import {
  BODY_LOW_CACHE_MAX,
  clearBodyLowCache,
  evictBodyLowEntry,
  getBodyLow,
  searchableBodyOf,
} from "./app/bodyLowCache";

export { clearBodyLowCache, evictBodyLowEntry, getBodyLow };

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
  /** Lazily built inverted word-token posting index for large (>1k node) vaults. */
  postingIndex?: SearchPostingIndex | null;
}

interface SearchPostingIndex {
  vocabJoined: string;
  vocabOffsets: Int32Array;
  vocabPostings: number[][];
}

const entryTokensCache = new WeakMap<IndexedNodeEntry, string[]>();

function isAsciiWordCode(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 95;
}

function collectWordTokensInto(textLow: string, out: Set<string>): void {
  const len = textLow.length;
  let i = 0;
  while (i < len) {
    while (i < len && !isAsciiWordCode(textLow.charCodeAt(i))) i++;
    const start = i;
    while (i < len && isAsciiWordCode(textLow.charCodeAt(i))) i++;
    if (i - start >= 3) {
      out.add(textLow.slice(start, i));
    }
  }
}

function getEntryWordTokens(entry: IndexedNodeEntry): string[] {
  const cached = entryTokensCache.get(entry);
  if (cached) return cached;
  const set = new Set<string>();
  if (entry.titleLow) collectWordTokensInto(entry.titleLow, set);
  if (entry.propsFlatLow) collectWordTokensInto(entry.propsFlatLow, set);
  if (entry.breadcrumbLow) collectWordTokensInto(entry.breadcrumbLow, set);
  for (let i = 0; i < entry.modelsLow.length; i++) {
    collectWordTokensInto(entry.modelsLow[i], set);
  }
  const rawBody = searchableBodyOf(entry.node);
  if (rawBody) {
    collectWordTokensInto(rawBody.toLowerCase(), set);
  }
  const tokens = Array.from(set);
  entryTokensCache.set(entry, tokens);
  return tokens;
}

function getOrBuildPostingIndex(index: WorkspaceSearchIndex): SearchPostingIndex {
  if (index.postingIndex) return index.postingIndex;
  const postings = new Map<string, number[]>();
  const entries = index.entries;
  for (let i = 0; i < entries.length; i++) {
    const tokens = getEntryWordTokens(entries[i]);
    for (let t = 0; t < tokens.length; t++) {
      const tok = tokens[t];
      let list = postings.get(tok);
      if (!list) {
        list = [];
        postings.set(tok, list);
      }
      list.push(i);
    }
  }
  const vocabSize = postings.size;
  const vocabParts: string[] = new Array(vocabSize);
  const vocabOffsets = new Int32Array(vocabSize);
  const vocabPostings: number[][] = new Array(vocabSize);
  let idx = 0;
  let cursor = 1; // leading "\0"
  for (const [tok, list] of postings) {
    vocabParts[idx] = tok;
    vocabOffsets[idx] = cursor;
    vocabPostings[idx] = list;
    cursor += tok.length + 1;
    idx++;
  }
  const built: SearchPostingIndex = {
    vocabJoined: vocabSize > 0 ? `\0${vocabParts.join("\0")}\0` : "",
    vocabOffsets,
    vocabPostings,
  };
  index.postingIndex = built;
  return built;
}

function extractNarrowingTokens(termsLow: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (let t = 0; t < termsLow.length; t++) {
    const term = termsLow[t];
    const len = term.length;
    let i = 0;
    while (i < len) {
      while (i < len && !isAsciiWordCode(term.charCodeAt(i))) i++;
      const start = i;
      while (i < len && isAsciiWordCode(term.charCodeAt(i))) i++;
      if (i - start >= 3) {
        const sub = term.slice(start, i);
        if (!seen.has(sub)) {
          seen.add(sub);
          out.push(sub);
        }
      }
    }
  }
  return out;
}

function findVocabWordIndex(offsets: Int32Array, pos: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid] <= pos) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi;
}

function queryPostingIndexCandidates(
  pIdx: SearchPostingIndex,
  tokens: readonly string[],
  totalEntries: number,
): number[] | null {
  if (tokens.length === 0 || !pIdx.vocabJoined) return null;
  const { vocabJoined, vocabOffsets, vocabPostings } = pIdx;
  const joinedLen = vocabJoined.length;
  const vocabCount = vocabOffsets.length;

  const perTokenLists: Array<{ lists: number[][]; estCount: number }> = [];
  for (let t = 0; t < tokens.length; t++) {
    const tok = tokens[t];
    const lists: number[][] = [];
    let estCount = 0;
    let pos = vocabJoined.indexOf(tok, 1);
    while (pos !== -1) {
      const wIdx = findVocabWordIndex(vocabOffsets, pos);
      const plist = vocabPostings[wIdx];
      lists.push(plist);
      estCount += plist.length;
      const nextWordOffset = wIdx + 1 < vocabCount ? vocabOffsets[wIdx + 1] : joinedLen;
      pos = nextWordOffset < joinedLen ? vocabJoined.indexOf(tok, nextWordOffset) : -1;
    }
    if (lists.length === 0) return [];
    perTokenLists.push({ lists, estCount });
  }

  perTokenLists.sort((a, b) => a.estCount - b.estCount);

  // Materialize smallest token's candidate indices
  const first = perTokenLists[0];
  let current: number[];
  if (first.lists.length === 1) {
    current = first.lists[0];
  } else {
    const seen = new Uint8Array(totalEntries);
    const merged: number[] = [];
    for (let li = 0; li < first.lists.length; li++) {
      const list = first.lists[li];
      for (let j = 0; j < list.length; j++) {
        const docIdx = list[j];
        if (!seen[docIdx]) {
          seen[docIdx] = 1;
          merged.push(docIdx);
        }
      }
    }
    current = merged;
  }

  // Intersect with remaining tokens
  if (perTokenLists.length > 1) {
    const marks = new Uint32Array(totalEntries);
    for (let k = 1; k < perTokenLists.length && current.length > 0; k++) {
      const stamp = k;
      const lists = perTokenLists[k].lists;
      for (let li = 0; li < lists.length; li++) {
        const list = lists[li];
        for (let j = 0; j < list.length; j++) {
          marks[list[j]] = stamp;
        }
      }
      const next: number[] = [];
      for (let i = 0; i < current.length; i++) {
        const docIdx = current[i];
        if (marks[docIdx] === stamp) next.push(docIdx);
      }
      current = next;
    }
  }

  return current;
}

const INLINE_TAG_RE = /(?:^|[\s(])#([a-zA-Z0-9][a-zA-Z0-9_/-]{0,47})/g;
const TASK_LINE_RE = /^\s*[-*+]\s+\[([ xX])\](?:\s+(.*))?$/;
const CODE_FENCE_LINE_RE = /^\s*(`{3,}|~{3,})/;

function normalizeSearchPath(raw: string): string {
  return raw
    .replace(/\\/g, "/")
    .replace(/\s*\/\s*/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .trim()
    .toLowerCase();
}

const indexCache = new WeakMap<TrackrNode[], { rev: number; index: WorkspaceSearchIndex }>();
const nodeEntryCache = new WeakMap<TrackrNode, { breadcrumb: string; body: string; entry: IndexedNodeEntry }>();

/** Builds (or incrementally updates via WeakMap per-node cache) a pre-lowercased index for <1ms search. */
export function getSearchIndex(nodes: TrackrNode[]): WorkspaceSearchIndex {
  const rev = peekBodyMutationRev();
  const cached = indexCache.get(nodes);
  if (cached && cached.rev === rev) return cached.index;

  const rawById = new Map<number, TrackrNode>();
  for (let i = 0; i < nodes.length; i++) rawById.set(nodes[i].id, nodes[i]);

  const entries: IndexedNodeEntry[] = [];
  const byId = new Map<number, IndexedNodeEntry>();
  const tagCounts = new Map<string, number>();

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (isTrashedNode(n)) continue;

    const breadcrumb = buildBreadcrumb(n.parent_id, rawById);
    const rawBody = n.body_md ?? "";
    const prevCached = nodeEntryCache.get(n);
    if (prevCached && prevCached.breadcrumb === breadcrumb && prevCached.body === rawBody) {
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
    const pathLow = normalizeSearchPath(breadcrumb ? `${breadcrumb}/${n.title ?? ""}` : (n.title ?? ""));
    const rawPropPath = n.props?.path;
    const propPathLow = typeof rawPropPath === "string" && rawPropPath.trim()
      ? normalizeSearchPath(rawPropPath)
      : "";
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
      pathLow,
      propPathLow,
      titleLow,
      modelsLow,
      tagsLow,
      propEntries,
      propsFlatLow,
    };
    nodeEntryCache.set(n, { breadcrumb, body: rawBody, entry });
    entries.push(entry);
    byId.set(n.id, entry);
  }

  const topTags = Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 12)
    .map(([t]) => t);

  const built: WorkspaceSearchIndex = { entries, byId, topTags };
  indexCache.set(nodes, { rev, index: built });
  return built;
}

interface RawToken {
  text: string;
  negated: boolean;
  quoted: boolean;
  isRegex: boolean;
  regexPattern?: string;
  regexFlags?: string;
  opKey?: string;
  opVal?: string;
}

function tokenizeSearchQuery(q: string): RawToken[] {
  const tokens: RawToken[] = [];
  let i = 0;
  const len = q.length;

  while (i < len) {
    while (i < len && /\s/.test(q[i])) i++;
    if (i >= len) break;

    let negated = false;
    const tokenStart = i;
    if (q[i] === "-" && i + 1 < len && !/\s/.test(q[i + 1])) {
      negated = true;
      i++;
    }

    // Quoted phrase: "..." or -"..."
    if (q[i] === '"') {
      const end = q.indexOf('"', i + 1);
      if (end > i + 1) {
        tokens.push({
          text: q.slice(i + 1, end),
          negated,
          quoted: true,
          isRegex: false,
        });
        i = end + 1;
        continue;
      }
    }

    // Regex literal: /pattern/flags or -/pattern/flags
    if (q[i] === "/") {
      let j = i + 1;
      let closed = -1;
      while (j < len) {
        if (q[j] === "\\" && j + 1 < len) {
          j += 2;
          continue;
        }
        if (q[j] === "/") {
          closed = j;
          break;
        }
        j++;
      }
      if (closed > i) {
        let fEnd = closed + 1;
        while (fEnd < len && /[a-zA-Z]/.test(q[fEnd])) fEnd++;
        if (fEnd === len || /\s/.test(q[fEnd])) {
          const pattern = q.slice(i + 1, closed);
          const flags = q.slice(closed + 1, fEnd);
          tokens.push({
            text: q.slice(tokenStart, fEnd),
            negated,
            quoted: false,
            isRegex: true,
            regexPattern: pattern,
            regexFlags: flags,
          });
          i = fEnd;
          continue;
        }
      }
    }

    // Standard token or operator with optional quoted value: key:"quoted val"
    let j = i;
    let opKey: string | undefined;
    let opVal: string | undefined;
    while (j < len && !/\s/.test(q[j])) {
      if ((q[j] === ":" || q[j] === "=") && j > i && j + 1 < len && q[j + 1] === '"') {
        const qEnd = q.indexOf('"', j + 2);
        if (qEnd > j + 1) {
          opKey = q.slice(i, j);
          opVal = q.slice(j + 2, qEnd);
          j = qEnd + 1;
          break;
        }
      }
      j++;
    }
    const rawWord = q.slice(i, j);
    if (opKey !== undefined) {
      tokens.push({
        text: rawWord,
        negated,
        quoted: false,
        isRegex: false,
        opKey,
        opVal: opVal ?? "",
      });
    } else {
      tokens.push({
        text: rawWord,
        negated,
        quoted: false,
        isRegex: false,
      });
    }
    i = j;
  }

  return tokens;
}

function compileRegexToken(
  raw: string,
  pattern: string,
  rawFlags: string,
): { token?: SearchRegexToken; error?: string } {
  if (!pattern) {
    return { error: raw };
  }
  // Deduplicate flags while preserving invalid ones so RegExp throws and gets reported safely.
  const seen = new Set<string>();
  let dedup = "";
  for (const ch of rawFlags) {
    if (!seen.has(ch)) {
      seen.add(ch);
      dedup += ch;
    }
  }
  // Validate with exact user flags first (so invalid flags fail gracefully).
  try {
    new RegExp(pattern, dedup);
  } catch {
    return { error: raw };
  }
  // Store without `g` or `y` so `.test()` never suffers from sticky `lastIndex` state.
  const cleanFlags = dedup.replace(/[gy]/g, "");
  try {
    const regex = new RegExp(pattern, cleanFlags);
    return { token: { raw, pattern, flags: cleanFlags, regex } };
  } catch {
    return { error: raw };
  }
}

/** Parses structured search queries: #tag, tag:, model:Name, in:Parent, is:view, path:, task:/task-todo:/task-done:, /regex/flags, -negation, prop:val / prop=val, "exact phrase", and multi-word terms. */
export function parseSearchQuery(rawQuery: string, caseSensitive = false): ParsedSearchQuery {
  const out: ParsedSearchQuery = {
    terms: [],
    tags: [],
    modelFilter: "",
    inFilter: "",
    isFilter: "",
    propFilters: [],
    pathFilters: [],
    taskFilters: [],
    regexes: [],
    regexErrors: [],
    negatedTerms: [],
    negatedTags: [],
    negatedPaths: [],
    negatedTasks: [],
    negatedModels: [],
    negatedProps: [],
    negatedRegexes: [],
  };
  const q = rawQuery.trim();
  if (!q) return out;

  const tokens = tokenizeSearchQuery(q);

  for (const tok of tokens) {
    if (tok.isRegex) {
      const compiled = compileRegexToken(tok.text, tok.regexPattern ?? "", tok.regexFlags ?? "");
      if (compiled.error || !compiled.token) {
        out.regexErrors.push(compiled.error ?? tok.text);
      } else if (tok.negated) {
        out.negatedRegexes.push(compiled.token);
      } else {
        out.regexes.push(compiled.token);
      }
      continue;
    }

    if (tok.quoted) {
      const val = caseSensitive ? tok.text : tok.text.toLowerCase();
      if (!val) continue;
      if (tok.negated) out.negatedTerms.push(val);
      else out.terms.push(val);
      continue;
    }

    const raw = tok.text;
    const low = raw.toLowerCase();

    // Check explicit operator with quoted value or inline colon/equals
    let keyLow = "";
    let valRaw = "";
    let hasOp = false;
    if (tok.opKey !== undefined) {
      keyLow = tok.opKey.toLowerCase();
      valRaw = tok.opVal ?? "";
      hasOp = true;
    } else if (
      low === "task:" ||
      low.startsWith("task:") ||
      low === "task-todo:" ||
      low.startsWith("task-todo:") ||
      low === "task-done:" ||
      low.startsWith("task-done:")
    ) {
      const cIdx = raw.indexOf(":");
      keyLow = low.slice(0, cIdx);
      valRaw = raw.slice(cIdx + 1);
      hasOp = true;
    } else if (!low.startsWith("http:") && !low.startsWith("https:")) {
      const kv = raw.match(/^([a-zA-Z0-9_-]{2,24})[:=](.+)$/);
      if (kv) {
        keyLow = kv[1].toLowerCase();
        valRaw = kv[2];
        hasOp = true;
      }
    }

    if (low.startsWith("#") && raw.length > 1) {
      const cleanTag = low.slice(1);
      if (tok.negated) out.negatedTags.push(cleanTag);
      else out.tags.push(cleanTag);
      continue;
    }

    if (hasOp) {
      const valLow = valRaw.toLowerCase();
      if (keyLow === "task" || keyLow === "task-todo" || keyLow === "task-done") {
        const mode: SearchTaskFilter["mode"] =
          keyLow === "task-todo" ? "todo" : keyLow === "task-done" ? "done" : "any";
        const filter: SearchTaskFilter = {
          mode,
          query: caseSensitive ? valRaw : valLow,
        };
        if (tok.negated) out.negatedTasks.push(filter);
        else out.taskFilters.push(filter);
        continue;
      }
      if (keyLow === "path" && valRaw.trim().length > 0) {
        const norm = normalizeSearchPath(valRaw);
        if (norm) {
          if (tok.negated) out.negatedPaths.push(norm);
          else out.pathFilters.push(norm);
        }
        continue;
      }
      if (keyLow === "tag" && valRaw.trim().length > 0) {
        const cleanTag = valLow.replace(/^#/, "").trim();
        if (cleanTag) {
          if (tok.negated) out.negatedTags.push(cleanTag);
          else out.tags.push(cleanTag);
        }
        continue;
      }
      if ((keyLow === "model" || keyLow === "type") && valRaw.trim().length > 0) {
        if (tok.negated) out.negatedModels.push(valLow);
        else out.modelFilter = valLow;
        continue;
      }
      if (keyLow === "in" && valRaw.trim().length > 0) {
        if (tok.negated) out.negatedPaths.push(normalizeSearchPath(valRaw));
        else out.inFilter = valLow;
        continue;
      }
      if (keyLow === "is" && valRaw.trim().length > 0 && !tok.negated) {
        out.isFilter = valLow;
        continue;
      }
      if (valRaw.length > 0) {
        if (tok.negated) out.negatedProps.push({ key: keyLow, val: valLow });
        else out.propFilters.push({ key: keyLow, val: valLow });
        continue;
      }
    }

    const termVal = caseSensitive ? raw : low;
    if (termVal) {
      if (tok.negated) out.negatedTerms.push(termVal);
      else out.terms.push(termVal);
    }
  }
  return out;
}

function entryMatchesTag(entry: IndexedNodeEntry, tag: string): boolean {
  if (entry.tagsLow.has(tag)) return true;
  for (const existing of entry.tagsLow) {
    if (existing.includes(tag)) return true;
  }
  return entryContainsTerm(entry, `#${tag}`);
}

function entryMatchesPath(entry: IndexedNodeEntry, normPath: string): boolean {
  if (!normPath) return true;
  if (entry.pathLow.includes(normPath)) return true;
  if (entry.propPathLow && entry.propPathLow.includes(normPath)) return true;
  return false;
}

function taskLineMatchesFilter(
  line: string,
  filter: SearchTaskFilter,
  caseSensitive: boolean,
): { matched: boolean; checkStart: number; checkEnd: number; textStart: number } {
  const m = TASK_LINE_RE.exec(line);
  if (!m) return { matched: false, checkStart: 0, checkEnd: 0, textStart: 0 };
  const check = m[1];
  const isDone = check === "x" || check === "X";
  if (filter.mode === "todo" && isDone) {
    return { matched: false, checkStart: 0, checkEnd: 0, textStart: 0 };
  }
  if (filter.mode === "done" && !isDone) {
    return { matched: false, checkStart: 0, checkEnd: 0, textStart: 0 };
  }
  const bracketIdx = line.indexOf("[");
  const checkStart = Math.max(0, bracketIdx);
  const checkEnd = Math.min(line.length, checkStart + 3);
  const taskText = m[2] ?? "";
  const textStart = taskText ? line.indexOf(taskText, checkEnd) : checkEnd;
  if (filter.query) {
    const hay = caseSensitive ? line : line.toLowerCase();
    if (!hay.includes(filter.query)) {
      return { matched: false, checkStart, checkEnd, textStart };
    }
  }
  return { matched: true, checkStart, checkEnd, textStart: Math.max(0, textStart) };
}

function entryMatchesTaskFilter(
  entry: IndexedNodeEntry,
  filter: SearchTaskFilter,
  caseSensitive: boolean,
): boolean {
  const body = searchableBodyOf(entry.node);
  if (!body || !body.includes("[")) return false;
  if (filter.mode === "todo" && !body.includes("[ ]")) return false;
  if (filter.mode === "done" && !body.includes("[x]") && !body.includes("[X]")) return false;

  const lines = body.split(/\r?\n/);
  let fence = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fm = CODE_FENCE_LINE_RE.exec(line);
    if (fm) {
      if (!fence) fence = fm[1][0];
      else if (line.trim().startsWith(fence.repeat(3))) fence = "";
      continue;
    }
    if (fence) continue;
    if (taskLineMatchesFilter(line, filter, caseSensitive).matched) return true;
  }
  return false;
}

function entryMatchesRegex(entry: IndexedNodeEntry, rx: SearchRegexToken): boolean {
  const re = rx.regex;
  re.lastIndex = 0;
  if (re.test(entry.node.title)) return true;
  for (let i = 0; i < entry.propEntries.length; i++) {
    re.lastIndex = 0;
    if (re.test(entry.propEntries[i].val)) return true;
  }
  const body = searchableBodyOf(entry.node);
  if (body) {
    re.lastIndex = 0;
    if (re.test(body)) return true;
  }
  return false;
}

export function entryMatchesStructuredFilters(
  entry: IndexedNodeEntry,
  parsed: ParsedSearchQuery,
  caseSensitive = false,
): boolean {
  if (parsed.regexErrors.length > 0) return false;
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
    if (!entryMatchesTag(entry, tag)) return false;
  }
  for (const pf of parsed.propFilters) {
    const hit = entry.propEntries.some(
      (p) => p.keyLow.includes(pf.key) && p.valLow.includes(pf.val),
    );
    if (!hit) return false;
  }
  for (const p of parsed.pathFilters) {
    if (!entryMatchesPath(entry, p)) return false;
  }
  for (const tf of parsed.taskFilters) {
    if (!entryMatchesTaskFilter(entry, tf, caseSensitive)) return false;
  }
  for (const rx of parsed.regexes) {
    if (!entryMatchesRegex(entry, rx)) return false;
  }

  // Negated filters (exclude matching nodes)
  for (const m of parsed.negatedModels) {
    if (entry.modelsLow.some((em) => em.includes(m))) return false;
  }
  for (const tag of parsed.negatedTags) {
    if (entryMatchesTag(entry, tag)) return false;
  }
  for (const p of parsed.negatedPaths) {
    if (entryMatchesPath(entry, p)) return false;
  }
  for (const pf of parsed.negatedProps) {
    const hit = entry.propEntries.some(
      (p) => p.keyLow.includes(pf.key) && p.valLow.includes(pf.val),
    );
    if (hit) return false;
  }
  for (const tf of parsed.negatedTasks) {
    if (entryMatchesTaskFilter(entry, tf, caseSensitive)) return false;
  }
  for (const rx of parsed.negatedRegexes) {
    if (entryMatchesRegex(entry, rx)) return false;
  }
  for (const nt of parsed.negatedTerms) {
    const found = caseSensitive
      ? entryContainsTermCaseSensitive(entry, nt)
      : entryContainsTerm(entry, nt);
    if (found) return false;
  }

  return true;
}

/** Returns true if a parsed search query has any active filter, regex, negation, or term. */
export function hasActiveSearchCriteria(parsed: ParsedSearchQuery): boolean {
  return (
    parsed.terms.length > 0 ||
    parsed.tags.length > 0 ||
    Boolean(parsed.modelFilter) ||
    Boolean(parsed.inFilter) ||
    Boolean(parsed.isFilter) ||
    parsed.propFilters.length > 0 ||
    parsed.pathFilters.length > 0 ||
    parsed.taskFilters.length > 0 ||
    parsed.regexes.length > 0 ||
    parsed.negatedTerms.length > 0 ||
    parsed.negatedTags.length > 0 ||
    parsed.negatedPaths.length > 0 ||
    parsed.negatedTasks.length > 0 ||
    parsed.negatedModels.length > 0 ||
    parsed.negatedProps.length > 0 ||
    parsed.negatedRegexes.length > 0
  );
}

/** Full match predicate for an indexed node against a parsed search query (used by search & Graph color groups). */
export function entryMatchesQuery(
  entry: IndexedNodeEntry,
  parsed: ParsedSearchQuery,
  caseSensitive = false,
  populateCache = true,
): boolean {
  if (!hasActiveSearchCriteria(parsed) || parsed.regexErrors.length > 0) return false;
  if (!entryMatchesStructuredFilters(entry, parsed, caseSensitive)) return false;
  if (caseSensitive) {
    for (let t = 0; t < parsed.terms.length; t++) {
      if (!entryContainsTermCaseSensitive(entry, parsed.terms[t])) return false;
    }
  } else {
    for (let t = 0; t < parsed.terms.length; t++) {
      if (!entryContainsTerm(entry, parsed.terms[t], populateCache)) return false;
    }
  }
  return true;
}

function mergeRanges(raw: Array<[number, number]>): Array<[number, number]> {
  if (raw.length <= 1) return raw;
  raw.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: Array<[number, number]> = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = raw[i];
    if (cur[0] <= prev[1]) {
      if (cur[1] > prev[1]) prev[1] = cur[1];
    } else {
      merged.push([cur[0], cur[1]]);
    }
  }
  return merged;
}

function findMatchRangesInText(
  text: string,
  terms: string[],
  regexes: SearchRegexToken[],
  caseSensitive: boolean,
): Array<[number, number]> {
  if (!text) return [];
  const raw: Array<[number, number]> = [];
  if (terms.length > 0) {
    const hay = caseSensitive ? text : text.toLowerCase();
    for (let ti = 0; ti < terms.length; ti++) {
      const term = terms[ti];
      if (!term) continue;
      let pos = 0;
      let guard = 0;
      while (pos <= hay.length - term.length && guard < 64) {
        const idx = hay.indexOf(term, pos);
        if (idx < 0) break;
        raw.push([idx, idx + term.length]);
        pos = idx + Math.max(1, term.length);
        guard++;
      }
    }
  }
  for (let ri = 0; ri < regexes.length; ri++) {
    const rx = regexes[ri];
    let gRe: RegExp;
    try {
      gRe = new RegExp(rx.pattern, rx.flags.includes("g") ? rx.flags : `${rx.flags}g`);
    } catch {
      continue;
    }
    let m: RegExpExecArray | null;
    let guard = 0;
    while ((m = gRe.exec(text)) !== null && guard < 64) {
      if (m[0].length === 0) {
        gRe.lastIndex++;
        guard++;
        continue;
      }
      raw.push([m.index, m.index + m[0].length]);
      guard++;
    }
  }
  return mergeRanges(raw);
}

function snippetWithRanges(
  line: string,
  ranges: Array<[number, number]>,
  maxLen = 140,
): { text: string; ranges: Array<[number, number]>; start: number; end: number } {
  if (ranges.length === 0) {
    const text = line.length <= maxLen ? line : `${line.slice(0, maxLen)}…`;
    return { text, ranges: [], start: 0, end: 0 };
  }
  const firstStart = ranges[0][0];
  const firstLen = Math.max(1, ranges[0][1] - ranges[0][0]);
  if (line.length <= maxLen) {
    return {
      text: line,
      ranges,
      start: ranges[0][0],
      end: ranges[0][1],
    };
  }
  const half = Math.floor((maxLen - firstLen) / 2);
  let from = Math.max(0, firstStart - half);
  let to = Math.min(line.length, from + maxLen);
  if (to - from < maxLen) from = Math.max(0, to - maxLen);
  const prefix = from > 0 ? "…" : "";
  const suffix = to < line.length ? "…" : "";
  const slice = line.slice(from, to);
  const clipped: Array<[number, number]> = [];
  for (const [s, e] of ranges) {
    if (e <= from || s >= to) continue;
    const cs = Math.max(0, s - from) + prefix.length;
    const ce = Math.min(to - from, e - from) + prefix.length;
    if (ce > cs) clipped.push([cs, ce]);
  }
  return {
    text: `${prefix}${slice}${suffix}`,
    ranges: clipped,
    start: clipped[0]?.[0] ?? 0,
    end: clipped[0]?.[1] ?? 0,
  };
}

function toSnippets(matches: SearchMatchLine[]): SearchSnippet[] {
  return matches.map((m) => ({
    lineNumber: m.lineNumber ?? m.lineNum ?? 0,
    kind: m.kind,
    propKey: m.propKey,
    headingContext: m.headingContext,
    text: m.text,
    ranges: m.ranges,
  }));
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
  if (parsed.regexErrors.length > 0) return [];
  if (!hasActiveSearchCriteria(parsed)) return [];

  const maxNodes = opts.maxNodes ?? 60;
  const maxLinesPerNode = opts.maxLinesPerNode ?? 6;
  const viewFilter = opts.viewFilter ?? "all";
  const optModelFilter = (opts.modelFilter ?? "").trim().toLowerCase();
  const termsLow = caseSensitive ? parsed.terms.map((t) => t.toLowerCase()) : parsed.terms;
  const index = getSearchIndex(nodes);

  // Pass 1: ultra-fast pre-filter & score without splitting lines.
  // For large vaults (>1k nodes) with multi-char alphanumeric text terms, narrow candidates
  // via the lazy inverted word-token posting index (guaranteed 100% substring recall).
  let candidateIndices: number[] | null = null;
  if (index.entries.length > BODY_LOW_CACHE_MAX && termsLow.length > 0) {
    const narrowingTokens = extractNarrowingTokens(termsLow);
    if (narrowingTokens.length > 0) {
      const pIdx = getOrBuildPostingIndex(index);
      candidateIndices = queryPostingIndexCandidates(pIdx, narrowingTokens, index.entries.length);
    }
  }

  const scanCount = candidateIndices !== null ? candidateIndices.length : index.entries.length;
  // When the scan subset fits in the LRU cache capacity, allow populating bodyLowCache
  // so subsequent keystrokes hit warm lowercased bodies without thrashing.
  const populateCacheInScan = scanCount <= BODY_LOW_CACHE_MAX;
  const candidates: Array<{ entry: IndexedNodeEntry; score: number }> = [];
  for (let i = 0; i < scanCount; i++) {
    const entry = candidateIndices !== null ? index.entries[candidateIndices[i]] : index.entries[i];
    if (viewFilter !== "all" && entry.view !== viewFilter) continue;
    if (optModelFilter && !entry.modelsLow.some((m) => m === optModelFilter)) continue;
    if (!entryMatchesStructuredFilters(entry, parsed, caseSensitive)) continue;

    // Fast-reject (enforcing exact case during Pass 1 when `caseSensitive` is enabled
    // so case-sensitive hits are never crowded out past the Pass 2 candidate cap).
    // Cache body lookup locally per candidate so Pass 1 + scoring never lowercase twice.
    let cachedBodyLow: string | null = null;
    let cachedRawBody: string | null = null;
    let anyTermInBody = false;
    let allFound = true;
    if (caseSensitive) {
      for (let t = 0; t < parsed.terms.length; t++) {
        const term = parsed.terms[t];
        if (!term) continue;
        let hit = entry.node.title.includes(term) || entry.breadcrumb.includes(term);
        if (!hit) {
          for (let p = 0; p < entry.propEntries.length; p++) {
            const pe = entry.propEntries[p];
            if (pe.val.includes(term) || pe.key.includes(term)) {
              hit = true;
              break;
            }
          }
        }
        if (!hit) {
          const models = entry.node.models ?? [];
          for (let m = 0; m < models.length; m++) {
            if (models[m].includes(term)) {
              hit = true;
              break;
            }
          }
        }
        if (!hit) {
          if (cachedRawBody === null) cachedRawBody = searchableBodyOf(entry.node);
          if (cachedRawBody.includes(term)) {
            hit = true;
            anyTermInBody = true;
          }
        }
        if (!hit) {
          allFound = false;
          break;
        }
      }
    } else {
      for (let t = 0; t < termsLow.length; t++) {
        const termLow = termsLow[t];
        if (!termLow) continue;
        let hit =
          entry.titleLow.includes(termLow) ||
          entry.propsFlatLow.includes(termLow) ||
          entry.breadcrumbLow.includes(termLow);
        if (!hit) {
          for (let m = 0; m < entry.modelsLow.length; m++) {
            if (entry.modelsLow[m].includes(termLow)) {
              hit = true;
              break;
            }
          }
        }
        if (!hit) {
          if (cachedBodyLow === null) cachedBodyLow = getBodyLow(entry.node, populateCacheInScan);
          if (cachedBodyLow.includes(termLow)) {
            hit = true;
            anyTermInBody = true;
          }
        }
        if (!hit) {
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
      if (anyTermInBody) {
        score += 70;
      } else if (caseSensitive) {
        if (cachedRawBody === null) cachedRawBody = searchableBodyOf(entry.node);
        if (activeTerms.some((t) => cachedRawBody!.includes(t))) score += 70;
      } else {
        if (cachedBodyLow === null) cachedBodyLow = getBodyLow(entry.node, populateCacheInScan);
        if (termsLow.some((t) => cachedBodyLow!.includes(t))) score += 70;
      }
    } else if (parsed.regexes.length > 0) {
      if (parsed.regexes.some((rx) => { rx.regex.lastIndex = 0; return rx.regex.test(entry.node.title); })) {
        score += 420;
      } else {
        score += 200;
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
  const hasHighlightPatterns = parsed.terms.length > 0 || parsed.regexes.length > 0;

  for (let c = 0; c < cap && hits.length < maxNodes; c++) {
    const { entry, score } = candidates[c];
    const n = entry.node;
    const matches: SearchMatchLine[] = [];
    let totalMatches = 0;

    if (!hasHighlightPatterns) {
      // Structured / task / negation filter-only query
      if (parsed.taskFilters.length > 0) {
        const rawSearchBody = searchableBodyOf(n);
        if (rawSearchBody) {
          const lines = rawSearchBody.split(/\r?\n/);
          let currentHeading = "";
          let fence = "";
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmed = line.trim();
            const fm = CODE_FENCE_LINE_RE.exec(line);
            if (fm) {
              if (!fence) fence = fm[1][0];
              else if (trimmed.startsWith(fence.repeat(3))) fence = "";
              continue;
            }
            if (fence || isBlockMarkerLine(trimmed) || trimmed === ":::") continue;
            const hm = trimmed.match(/^#{1,6}\s+(.+)$/);
            if (hm) {
              currentHeading = hm[1].trim();
              continue;
            }
            const lineRanges: Array<[number, number]> = [];
            let lineHit = false;
            for (const tf of parsed.taskFilters) {
              const tm = taskLineMatchesFilter(line, tf, caseSensitive);
              if (tm.matched) {
                lineHit = true;
                if (tf.query) {
                  const qRanges = findMatchRangesInText(line, [tf.query], [], caseSensitive);
                  lineRanges.push(...qRanges);
                } else {
                  lineRanges.push([tm.checkStart, tm.checkEnd]);
                }
              }
            }
            if (lineHit) {
              const merged = mergeRanges(lineRanges);
              totalMatches += Math.max(1, merged.length);
              if (matches.length < maxLinesPerNode) {
                const snip = snippetWithRanges(line, merged);
                matches.push({
                  kind: "body",
                  lineNum: i + 1,
                  lineNumber: i + 1,
                  headingContext: currentHeading || undefined,
                  text: snip.text,
                  matchStart: snip.start,
                  matchEnd: snip.end,
                  ranges: snip.ranges,
                });
              }
            }
          }
        }
      }

      if (matches.length === 0) {
        totalMatches = Math.max(1, totalMatches);
        matches.push({
          kind: "title",
          lineNumber: 0,
          text: n.title,
          matchStart: 0,
          matchEnd: 0,
          ranges: [],
        });
      }

      for (const pf of parsed.propFilters) {
        const hitProp = entry.propEntries.find(
          (p) => p.keyLow.includes(pf.key) && p.valLow.includes(pf.val),
        );
        if (hitProp && matches.length < maxLinesPerNode) {
          const idx = hitProp.valLow.indexOf(pf.val);
          const ranges: Array<[number, number]> =
            idx >= 0 ? [[idx, idx + pf.val.length]] : [];
          matches.push({
            kind: "prop",
            lineNumber: 0,
            propKey: hitProp.key,
            text: hitProp.val,
            matchStart: ranges[0]?.[0] ?? 0,
            matchEnd: ranges[0]?.[1] ?? 0,
            ranges,
          });
        }
      }

      hits.push({
        node: n,
        breadcrumb: entry.breadcrumb,
        matches,
        snippets: toSnippets(matches),
        totalMatches,
        score,
      });
      continue;
    }

    // 1. Title matches (terms + regexes)
    const titleRanges = findMatchRangesInText(n.title, parsed.terms, parsed.regexes, caseSensitive);
    if (titleRanges.length > 0) {
      totalMatches += titleRanges.length;
      matches.push({
        kind: "title",
        lineNumber: 0,
        text: n.title,
        matchStart: titleRanges[0][0],
        matchEnd: titleRanges[0][1],
        ranges: titleRanges,
      });
    }

    // 2. Property matches (terms + regexes)
    for (const pe of entry.propEntries) {
      const propRanges = findMatchRangesInText(pe.val, parsed.terms, parsed.regexes, caseSensitive);
      if (propRanges.length > 0) {
        totalMatches += propRanges.length;
        if (matches.length < maxLinesPerNode) {
          const snip = snippetWithRanges(pe.val, propRanges, 110);
          matches.push({
            kind: "prop",
            lineNumber: 0,
            propKey: pe.key,
            text: snip.text,
            matchStart: snip.start,
            matchEnd: snip.end,
            ranges: snip.ranges,
          });
        }
      }
    }

    // 3. Body line-by-line matches (only split if body contains at least one term or regex!)
    const rawSearchBody = searchableBodyOf(n);
    const bodyCheck = caseSensitive ? rawSearchBody : getBodyLow(n);
    const bodyHasTerm = parsed.terms.some((t) => bodyCheck.includes(t));
    const bodyHasRegex = parsed.regexes.some((rx) => {
      rx.regex.lastIndex = 0;
      return rx.regex.test(rawSearchBody);
    });
    if (rawSearchBody && (bodyHasTerm || bodyHasRegex)) {
      const lines = rawSearchBody.split(/\r?\n/);
      let currentHeading = "";
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();
        if (isBlockMarkerLine(trimmed) || trimmed === ":::") continue;
        const hm = trimmed.match(/^#{1,6}\s+(.+)$/);
        if (hm) currentHeading = hm[1].trim();

        const lineRanges = findMatchRangesInText(line, parsed.terms, parsed.regexes, caseSensitive);
        if (lineRanges.length > 0) {
          totalMatches += lineRanges.length;
          if (matches.length < maxLinesPerNode) {
            const snip = snippetWithRanges(line, lineRanges);
            matches.push({
              kind: "body",
              lineNum: i + 1,
              lineNumber: i + 1,
              headingContext: currentHeading || undefined,
              text: snip.text,
              matchStart: snip.start,
              matchEnd: snip.end,
              ranges: snip.ranges,
            });
          }
        }
      }

      // Multiline regex fallback (e.g., /foo[\s\S]+bar/ matching across line breaks)
      if (totalMatches === 0 && parsed.regexes.length > 0) {
        for (const rx of parsed.regexes) {
          rx.regex.lastIndex = 0;
          const m = rx.regex.exec(rawSearchBody);
          if (m && m[0].length > 0) {
            const prefix = rawSearchBody.slice(0, m.index);
            const lineNumber = prefix.split(/\r?\n/).length;
            const firstLineText = lines[lineNumber - 1] ?? m[0].split(/\r?\n/)[0] ?? "";
            const lineStartOffset = prefix.lastIndexOf("\n") + 1;
            const colStart = Math.max(0, m.index - lineStartOffset);
            const colEnd = Math.min(firstLineText.length, colStart + m[0].split(/\r?\n/)[0].length);
            const ranges: Array<[number, number]> = colEnd > colStart ? [[colStart, colEnd]] : [];
            const snip = snippetWithRanges(firstLineText, ranges);
            totalMatches++;
            matches.push({
              kind: "body",
              lineNum: lineNumber,
              lineNumber,
              text: snip.text,
              matchStart: snip.start,
              matchEnd: snip.end,
              ranges: snip.ranges,
            });
            break;
          }
        }
      }
    }

    if (totalMatches > 0) {
      hits.push({
        node: n,
        breadcrumb: entry.breadcrumb,
        matches,
        snippets: toSnippets(matches),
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

export type SearchMode = "fts" | "hybrid" | "semantic";

function semanticExcerptForNode(node: TrackrNode): string {
  const raw = (node.body_md || "").trim();
  if (!raw) return "";
  for (const line of raw.split(/\r?\n/)) {
    const clean = line.replace(/^#+\s+/, "").replace(/^[-*+]\s+\[[ xX]\]\s+/, "").trim();
    if (clean && !clean.startsWith("```") && !clean.startsWith("<!--")) {
      return clean.length > 140 ? `${clean.slice(0, 137)}…` : clean;
    }
  }
  return "";
}

function matchesSearchFilters(node: TrackrNode, opts: GlobalSearchOptions): boolean {
  if (isTrashedNode(node) || isTemplateNode(node)) return false;
  if (opts.viewFilter && opts.viewFilter !== "all" && pageViewOf(node) !== opts.viewFilter) return false;
  const mf = (opts.modelFilter ?? "").trim().toLowerCase();
  if (mf && !(node.models ?? []).some((m) => m.toLowerCase() === mf)) return false;
  return true;
}

function makeSemanticHit(
  node: TrackrNode,
  localIndex: ReturnType<typeof getSearchIndex>,
  rank: number,
): SearchNodeHit {
  const entry = localIndex.byId.get(node.id);
  const breadcrumb = entry?.breadcrumb ?? "";
  const excerpt = semanticExcerptForNode(node);
  const matches = excerpt
    ? [
        {
          kind: "body" as const,
          lineNum: 1,
          lineNumber: 1,
          text: excerpt,
          matchStart: 0,
          matchEnd: 0,
          ranges: [] as Array<[number, number]>,
        },
      ]
    : [];
  const snippets = excerpt
    ? [
        {
          lineNumber: 1,
          kind: "body" as const,
          text: excerpt,
          ranges: [] as Array<[number, number]>,
        },
      ]
    : [];
  return {
    node: entry?.node && !entry.node.body_omitted ? entry.node : node,
    breadcrumb,
    matches,
    snippets,
    totalMatches: 0,
    score: Math.max(1, 100 - rank),
    semanticMatch: true,
  };
}

/**
 * Runs local search directly against `nodes` (preserving `searchEngine.ts`'s `WeakMap<TrackrNode[], ...>`
 * index cache!) and overlays server FTS / Hybrid / Semantic hits via a tiny separate pass.
 */
export function mergeSearchHitsWithServerFts(
  nodes: TrackrNode[],
  query: string,
  opts: GlobalSearchOptions,
  ftsExtraNodes: TrackrNode[],
  ftsRankMap: ReadonlyMap<number, number>,
  mode: SearchMode = "fts",
): SearchNodeHit[] {
  const local =
    mode === "semantic" && ftsExtraNodes.length > 0
      ? []
      : searchWorkspaceMatches(nodes, query, opts);
  let merged = local;

  if (ftsExtraNodes.length > 0) {
    const ftsBodyMap = new Map<number, string>();
    for (let i = 0; i < ftsExtraNodes.length; i++) {
      const fn = ftsExtraNodes[i];
      if (fn.body_md) ftsBodyMap.set(fn.id, fn.body_md);
    }
    const ftsHits = searchWorkspaceMatches(ftsExtraNodes, query, opts);
    const ftsById = new Map<number, SearchNodeHit>();
    for (let i = 0; i < ftsHits.length; i++) ftsById.set(ftsHits[i].node.id, ftsHits[i]);

    const next: SearchNodeHit[] = [];
    const seen = new Set<number>();

    if (mode === "semantic") {
      const localIndex = getSearchIndex(nodes);
      for (let i = 0; i < ftsExtraNodes.length; i++) {
        const fn = ftsExtraNodes[i];
        if (seen.has(fn.id) || !matchesSearchFilters(fn, opts)) continue;
        seen.add(fn.id);
        const literal = ftsById.get(fn.id);
        if (literal) {
          next.push(literal);
        } else {
          next.push(makeSemanticHit(fn, localIndex, ftsRankMap.get(fn.id) ?? i));
        }
      }
      merged = next;
    } else {
      for (let i = 0; i < local.length; i++) {
        const cur = local[i];
        seen.add(cur.node.id);
        const ftsMatch = ftsById.get(cur.node.id);
        if (cur.node.body_omitted && ftsMatch && ftsMatch.totalMatches >= cur.totalMatches) {
          next.push(ftsMatch);
        } else {
          next.push(cur);
        }
      }
      for (let i = 0; i < ftsHits.length; i++) {
        const fh = ftsHits[i];
        if (!seen.has(fh.node.id) && ftsBodyMap.has(fh.node.id)) {
          seen.add(fh.node.id);
          next.push(fh);
        }
      }
      if (mode === "hybrid") {
        const parsed = parseSearchQuery(query, Boolean(opts.caseSensitive));
        const hasStrictOperators =
          parsed.regexes.length > 0 ||
          parsed.negatedRegexes.length > 0 ||
          parsed.taskFilters.length > 0 ||
          parsed.negatedTasks.length > 0 ||
          parsed.negatedTerms.length > 0 ||
          parsed.negatedTags.length > 0 ||
          parsed.negatedPaths.length > 0 ||
          parsed.negatedModels.length > 0 ||
          parsed.negatedProps.length > 0 ||
          parsed.pathFilters.length > 0 ||
          parsed.propFilters.length > 0 ||
          parsed.tags.length > 0;
        if (!hasStrictOperators) {
          const localIndex = getSearchIndex(nodes);
          for (let i = 0; i < ftsExtraNodes.length; i++) {
            const fn = ftsExtraNodes[i];
            if (seen.has(fn.id) || !matchesSearchFilters(fn, opts)) continue;
            seen.add(fn.id);
            next.push(makeSemanticHit(fn, localIndex, ftsRankMap.get(fn.id) ?? i));
          }
        }
      }
      merged = next;
    }
  }

  if (ftsRankMap.size === 0) return merged;
  return [...merged].sort((a, b) => {
    const ra = ftsRankMap.get(a.node.id) ?? 9999;
    const rb = ftsRankMap.get(b.node.id) ?? 9999;
    return ra - rb;
  });
}
