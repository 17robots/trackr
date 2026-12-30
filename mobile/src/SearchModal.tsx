import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { trackrApi } from "./api";
import { BottomSheet } from "./BottomSheet";
import { getNodeBodyStoreVersion, resolveEffectiveNodeBody } from "./nodeBodyStore";
import {
  IconCheckSquare,
  IconChevronDown,
  IconChevronRight,
  IconDatabase,
  IconExternalLink,
  IconFileText,
  IconPlus,
  IconSearch,
  IconSquare,
  IconX,
} from "./Icons";
import { useTheme } from "./theme";
import {
  formatRelativeDate,
  isBackingList,
  isCollectionPage,
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  parseNodeAliases,
  type SavedServer,
  type TrackrNode,
} from "./types";

export interface SearchModalProps {
  visible: boolean;
  server: SavedServer | null;
  workspaceId: number;
  nodes: TrackrNode[];
  connected?: boolean;
  initialQuery?: string;
  onClose: () => void;
  onSelectNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onCreatePage?: (title: string) => void;
}

export type FilterTab = "all" | "pages" | "collections";
export type SearchMode = "fts" | "hybrid" | "semantic";

export const SEARCH_DEBOUNCE_MS = 150;
export const SEARCH_LOCAL_DEBOUNCE_MS = 40;
export const SEARCH_LOCAL_SMALL_VAULT_THRESHOLD = 250;
export const SEARCH_MAX_RESULTS = 150;

export interface CompiledSearchRegexes {
  positive: RegExp[];
  negated: RegExp[];
}

export interface VaultSearchOutput {
  results: SearchResultGroup[];
  capped: boolean;
}

const TASK_LINE_RE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(.*)$/;

/** Compiles parsed search regex filters once per query so per-node evaluation never allocates RegExps. */
export function compileSearchRegexFilters(
  regexFilters: SearchRegexFilter[],
): CompiledSearchRegexes {
  const positive: RegExp[] = [];
  const negated: RegExp[] = [];
  for (const rf of regexFilters) {
    let re: RegExp;
    try {
      re = new RegExp(rf.source, rf.flags.replace(/[gy]/g, ""));
    } catch {
      continue;
    }
    if (rf.negated) negated.push(re);
    else positive.push(re);
  }
  return { positive, negated };
}

export interface SearchRegexFilter {
  source: string;
  flags: string;
  negated: boolean;
}

export interface SearchTaskFilter {
  mode: "any" | "todo" | "done";
  term: string;
}

export interface ParsedSearchQuery {
  modelFilters: string[];
  negatedModelFilters: string[];
  tagFilters: string[];
  negatedTagFilters: string[];
  pathFilters: string[];
  negatedPathFilters: string[];
  taskFilter: SearchTaskFilter | null;
  regexFilters: SearchRegexFilter[];
  regexError?: string;
  positiveTerms: string[];
  negatedTerms: string[];
  freeText: string;
  remoteQuery: string;
  hasOperators: boolean;
}

export interface SearchMatchLine {
  lineIndex: number;
  text: string;
  matchStart: number;
  matchEnd: number;
  isTask?: boolean;
  taskDone?: boolean;
}

export interface SearchResultGroup {
  node: TrackrNode;
  matches: SearchMatchLine[];
  titleMatch?: { start: number; end: number };
  /** True when surfaced via server semantic similarity without a literal substring match. */
  semanticMatch?: boolean;
  /** Short body excerpt for semantic-only matches. */
  semanticExcerpt?: string;
}

/** Converts raw JS RegExp SyntaxError messages into clean plain-English feedback. */
export function formatFriendlyRegexError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  if (/unterminated character class|missing \]|missing terminating \]|character class/i.test(raw)) {
    return "Unclosed bracket '[' in regex pattern.";
  }
  if (/unterminated group|missing \)|missing terminating \)|unmatched '\)'/i.test(raw)) {
    return "Unmatched parentheses in regex pattern.";
  }
  if (/nothing to repeat|invalid quantifier|lone quantifier/i.test(raw)) {
    return "Invalid quantifier (*, +, or ?) in regex pattern.";
  }
  if (/\\ at end of pattern|trailing \\/i.test(raw)) {
    return "Incomplete escape '\\' at end of regex pattern.";
  }
  if (/range out of order/i.test(raw)) {
    return "Character range is out of order in regex pattern.";
  }
  return "Invalid regex pattern — check special characters or turn off Regex mode.";
}

function tokenizeSearchInput(raw: string, allowRegexLiterals: boolean): string[] {
  const tokens: string[] = [];
  let i = 0;
  const len = raw.length;

  while (i < len) {
    while (i < len && /\s/.test(raw[i])) i += 1;
    if (i >= len) break;

    let tok = "";
    // Regex literal: /pattern/flags or -/pattern/flags (only when Regex parsing is enabled)
    if (allowRegexLiterals && (raw[i] === "/" || (raw[i] === "-" && raw[i + 1] === "/"))) {
      const start = i;
      if (raw[i] === "-") i += 1;
      i += 1; // opening /
      let escaped = false;
      let closed = false;
      while (i < len) {
        const ch = raw[i];
        if (escaped) {
          escaped = false;
          i += 1;
          continue;
        }
        if (ch === "\\") {
          escaped = true;
          i += 1;
          continue;
        }
        if (ch === "/") {
          closed = true;
          i += 1;
          while (i < len && /[a-z]/i.test(raw[i])) i += 1;
          break;
        }
        i += 1;
      }
      if (closed) {
        tokens.push(raw.slice(start, i));
        continue;
      }
      // Unclosed slash: rewind and read as normal token
      i = start;
    }

    let inQuote = false;
    while (i < len) {
      const ch = raw[i];
      if (ch === '"') {
        inQuote = !inQuote;
        tok += ch;
        i += 1;
        continue;
      }
      if (!inQuote && /\s/.test(ch)) break;
      tok += ch;
      i += 1;
    }
    if (tok) tokens.push(tok);
  }
  return tokens;
}

function unquote(s: string): string {
  const t = s.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    return t.slice(1, -1);
  }
  return t;
}

export interface ParseSearchQueryOptions {
  /** When false, slashes are matched as plain literal text and never parsed as regex. */
  regexEnabled?: boolean;
  /** When true (with regexEnabled), plain terms without /.../ are also compiled as regex patterns. */
  rawPatternAsRegex?: boolean;
}

export function parseSearchQuery(
  rawInput: string,
  options?: ParseSearchQueryOptions,
): ParsedSearchQuery {
  const regexEnabled = options?.regexEnabled ?? true;
  const rawPatternAsRegex = Boolean(regexEnabled && options?.rawPatternAsRegex);
  const raw = rawInput.trim();
  const empty: ParsedSearchQuery = {
    modelFilters: [],
    negatedModelFilters: [],
    tagFilters: [],
    negatedTagFilters: [],
    pathFilters: [],
    negatedPathFilters: [],
    taskFilter: null,
    regexFilters: [],
    positiveTerms: [],
    negatedTerms: [],
    freeText: "",
    remoteQuery: "",
    hasOperators: false,
  };
  if (!raw) return empty;

  const modelFilters: string[] = [];
  const negatedModelFilters: string[] = [];
  const tagFilters: string[] = [];
  const negatedTagFilters: string[] = [];
  const pathFilters: string[] = [];
  const negatedPathFilters: string[] = [];
  let taskFilter: SearchTaskFilter | null = null;
  const regexFilters: SearchRegexFilter[] = [];
  let regexError: string | undefined;
  const positiveTerms: string[] = [];
  const negatedTerms: string[] = [];
  let hasOperators = false;

  const tokens = tokenizeSearchInput(raw, regexEnabled);
  for (const rawTok of tokens) {
    if (!rawTok) continue;
    const negated = rawTok.startsWith("-") && rawTok.length > 1;
    const tok = negated ? rawTok.slice(1) : rawTok;
    const lower = tok.toLowerCase();

    // Regex literal: /pattern/flags (only when regexEnabled)
    if (regexEnabled) {
      const regexMatch = /^\/(.+)\/([gimsuy]*)$/.exec(tok);
      if (regexMatch) {
        hasOperators = true;
        const source = regexMatch[1];
        const flags = regexMatch[2] || "i";
        try {
          // Validate regex compilation up-front
          new RegExp(source, flags.replace(/g/g, ""));
          regexFilters.push({ source, flags: flags.replace(/g/g, ""), negated });
        } catch (err) {
          regexError = formatFriendlyRegexError(err);
        }
        continue;
      }
    }

    // model:Name
    if (lower.startsWith("model:") && tok.length > 6) {
      hasOperators = true;
      const val = unquote(tok.slice(6)).toLowerCase();
      if (val) {
        if (negated) negatedModelFilters.push(val);
        else modelFilters.push(val);
      }
      continue;
    }

    // path:Folder
    if (lower.startsWith("path:") && tok.length > 5) {
      hasOperators = true;
      const val = unquote(tok.slice(5)).toLowerCase();
      if (val) {
        if (negated) negatedPathFilters.push(val);
        else pathFilters.push(val);
      }
      continue;
    }

    // task:, task-todo:, task-done:
    if (
      !negated &&
      (lower.startsWith("task:") || lower.startsWith("task-todo:") || lower.startsWith("task-done:"))
    ) {
      hasOperators = true;
      if (lower.startsWith("task-todo:")) {
        taskFilter = { mode: "todo", term: unquote(tok.slice(10)).toLowerCase() };
      } else if (lower.startsWith("task-done:")) {
        taskFilter = { mode: "done", term: unquote(tok.slice(10)).toLowerCase() };
      } else {
        taskFilter = { mode: "any", term: unquote(tok.slice(5)).toLowerCase() };
      }
      continue;
    }

    // #tag or tag:#tag
    if (tok.startsWith("#") && tok.length > 1) {
      hasOperators = true;
      const val = tok.slice(1).toLowerCase();
      if (negated) negatedTagFilters.push(val);
      else tagFilters.push(val);
      continue;
    }
    if (lower.startsWith("tag:") && tok.length > 4) {
      hasOperators = true;
      const val = unquote(tok.slice(4)).replace(/^#+/, "").toLowerCase();
      if (val) {
        if (negated) negatedTagFilters.push(val);
        else tagFilters.push(val);
      }
      continue;
    }

    const cleaned = unquote(tok);
    if (!cleaned) continue;
    if (rawPatternAsRegex) {
      hasOperators = true;
      try {
        new RegExp(cleaned, "i");
        regexFilters.push({ source: cleaned, flags: "i", negated });
      } catch (err) {
        regexError = formatFriendlyRegexError(err);
      }
      continue;
    }
    if (negated) {
      hasOperators = true;
      negatedTerms.push(cleaned.toLowerCase());
    } else {
      positiveTerms.push(cleaned);
    }
  }

  const freeText = positiveTerms.join(" ").toLowerCase();
  const remoteQuery =
    positiveTerms.join(" ").trim() ||
    (taskFilter?.term ? taskFilter.term : "") ||
    tagFilters.join(" ").trim();

  return {
    modelFilters,
    negatedModelFilters,
    tagFilters,
    negatedTagFilters,
    pathFilters,
    negatedPathFilters,
    taskFilter,
    regexFilters,
    regexError,
    positiveTerms,
    negatedTerms,
    freeText,
    remoteQuery,
    hasOperators,
  };
}

export function buildNodePath(node: TrackrNode, nodesById: Map<number, TrackrNode>): string {
  const segs: string[] = [node.title || "Untitled"];
  const seen = new Set<number>([node.id]);
  let cur = node.parent_id;
  let guard = 0;
  while (cur !== null && cur !== undefined && !seen.has(cur) && guard < 32) {
    seen.add(cur);
    const parent = nodesById.get(cur);
    if (!parent) break;
    segs.unshift(parent.title || "Untitled");
    cur = parent.parent_id;
    guard += 1;
  }
  return segs.join(" / ");
}

function findFirstHighlightRange(
  line: string,
  positiveRegexes: RegExp[],
  terms: string[],
  tags: string[],
): { start: number; end: number } | null {
  for (const re of positiveRegexes) {
    re.lastIndex = 0;
    const m = re.exec(line);
    if (m && m[0].length > 0) {
      return { start: m.index, end: m.index + m[0].length };
    }
  }
  const low = line.toLowerCase();
  for (const t of terms) {
    const idx = low.indexOf(t.toLowerCase());
    if (idx >= 0) return { start: idx, end: idx + t.length };
  }
  for (const tg of tags) {
    const needle = `#${tg}`;
    const idx = low.indexOf(needle);
    if (idx >= 0) return { start: idx, end: idx + needle.length };
  }
  return null;
}

function trimLineAroundMatch(
  rawLine: string,
  matchStart: number,
  matchEnd: number,
): { text: string; matchStart: number; matchEnd: number } {
  const line = rawLine.replace(/\t/g, " ").trim();
  const leadingTrim = rawLine.length - rawLine.trimStart().length;
  let s = Math.max(0, matchStart - leadingTrim);
  let e = Math.max(s, Math.min(line.length, matchEnd - leadingTrim));

  if (line.length <= 120) {
    return { text: line, matchStart: s, matchEnd: e };
  }
  const winStart = Math.max(0, s - 34);
  const winEnd = Math.min(line.length, Math.max(e + 64, winStart + 116));
  const prefix = winStart > 0 ? "…" : "";
  const suffix = winEnd < line.length ? "…" : "";
  return {
    text: `${prefix}${line.slice(winStart, winEnd)}${suffix}`,
    matchStart: prefix.length + Math.max(0, s - winStart),
    matchEnd: prefix.length + Math.max(0, e - winStart),
  };
}

export const MOBILE_BODY_LOW_CACHE_MAX_CHARS = 4_000_000;
export const MOBILE_BODY_LOW_CACHE_MAX_ENTRIES = 2_000;
const MOBILE_BODY_LOW_SINGLE_MAX_CHARS = 256 * 1024;
const mobileBodyLowCache = new Map<string, string>();
let mobileBodyLowCacheChars = 0;

/** Clears cached lowercased page bodies (called on server/vault/workspace switch and in tests). */
export function clearMobileBodyLowCache(): void {
  mobileBodyLowCache.clear();
  mobileBodyLowCacheChars = 0;
}

/** Returns current bounded bodyLow LRU cache stats (entry count and cached char budget). */
export function getMobileBodyLowCacheStats(): { entries: number; chars: number } {
  return { entries: mobileBodyLowCache.size, chars: mobileBodyLowCacheChars };
}

/**
 * Lazily lowercases a node body string into a bounded char-budget LRU cache
 * (matching web's bodyLowCache pattern) so 10k-node local vaults never retain
 * unbounded per-node lowercased body copies on `nodeSearchEntryCache`.
 */
export function getMobileBodyLow(body: string, populateCache = true): string {
  if (!body) return "";
  const hit = mobileBodyLowCache.get(body);
  if (hit !== undefined) {
    // True LRU recency refresh
    mobileBodyLowCache.delete(body);
    mobileBodyLowCache.set(body, hit);
    return hit;
  }
  const low = body.toLowerCase();
  if (!populateCache || low.length > MOBILE_BODY_LOW_SINGLE_MAX_CHARS) {
    return low;
  }
  while (
    mobileBodyLowCache.size > 0 &&
    (mobileBodyLowCache.size >= MOBILE_BODY_LOW_CACHE_MAX_ENTRIES ||
      mobileBodyLowCacheChars + low.length > MOBILE_BODY_LOW_CACHE_MAX_CHARS)
  ) {
    const oldest = mobileBodyLowCache.entries().next().value as [string, string] | undefined;
    if (!oldest) break;
    mobileBodyLowCache.delete(oldest[0]);
    mobileBodyLowCacheChars = Math.max(0, mobileBodyLowCacheChars - oldest[1].length);
  }
  if (low.length <= MOBILE_BODY_LOW_CACHE_MAX_CHARS) {
    mobileBodyLowCache.set(body, low);
    mobileBodyLowCacheChars += low.length;
  }
  return low;
}

const MAX_BODY_HASH_TOKENS_CHARS = 512;

function detachString(s: string): string {
  const len = s.length;
  if (len === 0) return "";
  if (len <= 64) {
    const codes = new Array<number>(len);
    for (let i = 0; i < len; i += 1) codes[i] = s.charCodeAt(i);
    return String.fromCharCode.apply(null, codes);
  }
  const parts: string[] = [];
  for (let offset = 0; offset < len; offset += 4096) {
    const end = Math.min(len, offset + 4096);
    const codes = new Array<number>(end - offset);
    for (let i = offset; i < end; i += 1) codes[i - offset] = s.charCodeAt(i);
    parts.push(String.fromCharCode.apply(null, codes));
  }
  return parts.join("");
}

function isWhitespaceCode(c: number): boolean {
  return (
    c === 32 ||
    c === 9 ||
    c === 10 ||
    c === 13 ||
    c === 12 ||
    c === 11 ||
    c === 160 ||
    c === 0xfeff
  );
}

/**
 * Extracts compact, detached lowercased `#...` non-whitespace runs from a body so `#tag`
 * filters stay fast without materializing `body.toLowerCase()` across all nodes.
 * Returns `null` when hash runs exceed `MAX_BODY_HASH_TOKENS_CHARS` (falls back to `getMobileBodyLow`).
 */
function extractBodyHashTokensLow(body: string): string | null {
  if (!body || body.indexOf("#") === -1) return "";
  const seen = new Set<string>();
  let totalChars = 0;
  const len = body.length;
  let pos = 0;
  while (pos < len) {
    const hashIdx = body.indexOf("#", pos);
    if (hashIdx === -1) break;
    let end = hashIdx + 1;
    while (end < len) {
      const c = body.charCodeAt(end);
      if (isWhitespaceCode(c) || (c > 127 && /\s/.test(body[end]))) break;
      end += 1;
    }
    if (end > hashIdx + 1) {
      const tok = body.slice(hashIdx, end).toLowerCase();
      if (!seen.has(tok)) {
        totalChars += tok.length + (seen.size > 0 ? 1 : 0);
        if (totalChars > MAX_BODY_HASH_TOKENS_CHARS) {
          return null;
        }
        seen.add(detachString(tok));
      }
    }
    pos = end;
  }
  if (seen.size === 0) return "";
  if (seen.size === 1) {
    for (const only of seen) return only;
  }
  return Array.from(seen).join(" ");
}

interface CachedSearchEntry {
  title: string;
  titleLow: string;
  body: string;
  models: TrackrNode["models"];
  modelsLow: string[];
  props: TrackrNode["props"];
  tagsPropLow: string;
  bodyHashTokensLow: string | null;
  aliasesJoin: string;
  aliasesLow: string;
  propsJoin: string;
  propsLow: string;
  tokens: string[] | null;
}

const nodeSearchEntryCache = new WeakMap<TrackrNode, CachedSearchEntry>();

function getCachedSearchEntry(node: TrackrNode): CachedSearchEntry {
  const title = node.title || "";
  const body = resolveEffectiveNodeBody(node);
  const hit = nodeSearchEntryCache.get(node);
  if (
    hit &&
    hit.title === title &&
    hit.body === body &&
    hit.props === node.props &&
    hit.models === node.models
  ) {
    return hit;
  }

  const modelsLow = (node.models ?? []).map((m) => m.toLowerCase());
  const tagsPropLow = String(node.props?.tags ?? node.props?.Tags ?? "").toLowerCase();
  const aliases = parseNodeAliases(node);
  const aliasesJoin = aliases.length > 0 ? aliases.join(" ") : "";
  const propValues: string[] = [];
  if (node.props) {
    for (const [k, v] of Object.entries(node.props)) {
      if (isInternalPropKey(k) || v === undefined || v === null) continue;
      propValues.push(String(v));
    }
  }
  const propsJoin = propValues.length > 0 ? propValues.join(" ") : "";

  const entry: CachedSearchEntry = {
    title,
    titleLow: title.toLowerCase(),
    body,
    models: node.models,
    modelsLow,
    props: node.props,
    tagsPropLow,
    bodyHashTokensLow: extractBodyHashTokensLow(body),
    aliasesJoin,
    aliasesLow: aliasesJoin.toLowerCase(),
    propsJoin,
    propsLow: propsJoin.toLowerCase(),
    tokens: null,
  };
  nodeSearchEntryCache.set(node, entry);
  return entry;
}

function entryContainsTermLow(
  entry: CachedSearchEntry,
  termLow: string,
  populateBodyCache = true,
): boolean {
  if (!termLow) return true;
  if (entry.titleLow.includes(termLow)) return true;
  if (entry.aliasesLow && entry.aliasesLow.includes(termLow)) return true;
  if (entry.propsLow && entry.propsLow.includes(termLow)) return true;
  if (entry.body && getMobileBodyLow(entry.body, populateBodyCache).includes(termLow)) return true;
  return false;
}

function internSearchToken(rawTok: string, intern?: Map<string, string>): string {
  if (intern) {
    const existing = intern.get(rawTok);
    if (existing !== undefined) return existing;
    const detached = detachString(rawTok);
    intern.set(detached, detached);
    return detached;
  }
  return detachString(rawTok);
}

function isSearchWordCode(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 95;
}

function isRawSearchWordCode(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95;
}

function collectSearchWordTokens(
  textLow: string,
  out: Set<string>,
  intern?: Map<string, string>,
): void {
  const len = textLow.length;
  let i = 0;
  while (i < len) {
    while (i < len && !isSearchWordCode(textLow.charCodeAt(i))) i += 1;
    const start = i;
    while (i < len && isSearchWordCode(textLow.charCodeAt(i))) i += 1;
    if (i - start >= 3) {
      out.add(internSearchToken(textLow.slice(start, i), intern));
    }
  }
}

function collectSearchWordTokensFromRaw(
  raw: string,
  out: Set<string>,
  intern?: Map<string, string>,
): void {
  const len = raw.length;
  let i = 0;
  while (i < len) {
    let c = raw.charCodeAt(i);
    while (i < len && !isRawSearchWordCode(c)) {
      // Only U+0130 (İ) and U+212A (K) lowercase into ASCII [a-z0-9_]; fall back for exact parity.
      if (c === 0x0130 || c === 0x212a) {
        collectSearchWordTokens(raw.toLowerCase(), out, intern);
        return;
      }
      i += 1;
      if (i < len) c = raw.charCodeAt(i);
    }
    const start = i;
    let hasUpper = false;
    while (i < len) {
      c = raw.charCodeAt(i);
      if (c >= 65 && c <= 90) {
        hasUpper = true;
        i += 1;
      } else if (isSearchWordCode(c)) {
        i += 1;
      } else {
        if (c === 0x0130 || c === 0x212a) {
          collectSearchWordTokens(raw.toLowerCase(), out, intern);
          return;
        }
        break;
      }
    }
    if (i - start >= 3) {
      const slice = raw.slice(start, i);
      const tokLow = hasUpper ? slice.toLowerCase() : slice;
      out.add(internSearchToken(tokLow, intern));
    }
  }
}

function getEntryWordTokens(entry: CachedSearchEntry, intern?: Map<string, string>): string[] {
  if (entry.tokens !== null) return entry.tokens;
  const set = new Set<string>();
  if (entry.titleLow) collectSearchWordTokens(entry.titleLow, set, intern);
  if (entry.aliasesLow) collectSearchWordTokens(entry.aliasesLow, set, intern);
  if (entry.propsLow) collectSearchWordTokens(entry.propsLow, set, intern);
  if (entry.body) collectSearchWordTokensFromRaw(entry.body, set, intern);
  entry.tokens = Array.from(set);
  return entry.tokens;
}

interface MobileSearchPostingIndex {
  vocabJoined: string;
  vocabOffsets: Int32Array;
  vocabPostings: number[][];
}

const MOBILE_SEARCH_POSTING_THRESHOLD = 500;
const vaultSearchPostingCache = new WeakMap<
  TrackrNode[],
  { bodyRev: number; index: MobileSearchPostingIndex }
>();

function getOrBuildMobilePostingIndex(nodes: TrackrNode[]): MobileSearchPostingIndex {
  const bodyRev = getNodeBodyStoreVersion();
  const cached = vaultSearchPostingCache.get(nodes);
  if (cached && cached.bodyRev === bodyRev) return cached.index;

  const postings = new Map<string, number[]>();
  const tokenIntern = new Map<string, string>();
  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i];
    if (isTrashedNode(n) || isBackingList(n)) continue;
    const entry = getCachedSearchEntry(n);
    const tokens = getEntryWordTokens(entry, tokenIntern);
    for (let t = 0; t < tokens.length; t += 1) {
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
  let cursor = 1;
  for (const [tok, list] of postings) {
    vocabParts[idx] = tok;
    vocabOffsets[idx] = cursor;
    vocabPostings[idx] = list;
    cursor += tok.length + 1;
    idx += 1;
  }

  const built: MobileSearchPostingIndex = {
    vocabJoined: vocabSize > 0 ? `\0${vocabParts.join("\0")}\0` : "",
    vocabOffsets,
    vocabPostings,
  };
  vaultSearchPostingCache.set(nodes, { bodyRev, index: built });
  return built;
}

function extractMobileNarrowingTokens(termsLow: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (let t = 0; t < termsLow.length; t += 1) {
    const term = termsLow[t];
    const len = term.length;
    let i = 0;
    while (i < len) {
      while (i < len && !isSearchWordCode(term.charCodeAt(i))) i += 1;
      const start = i;
      while (i < len && isSearchWordCode(term.charCodeAt(i))) i += 1;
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

function findMobileVocabIndex(offsets: Int32Array, pos: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid] <= pos) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi;
}

function queryMobilePostingCandidates(
  pIdx: MobileSearchPostingIndex,
  tokens: readonly string[],
  totalNodes: number,
): number[] | null {
  if (tokens.length === 0 || !pIdx.vocabJoined) return null;
  const { vocabJoined, vocabOffsets, vocabPostings } = pIdx;
  const joinedLen = vocabJoined.length;
  const vocabCount = vocabOffsets.length;

  const perTokenLists: Array<{ lists: number[][]; estCount: number }> = [];
  for (let t = 0; t < tokens.length; t += 1) {
    const tok = tokens[t];
    const lists: number[][] = [];
    let estCount = 0;
    let pos = vocabJoined.indexOf(tok, 1);
    while (pos !== -1) {
      const wIdx = findMobileVocabIndex(vocabOffsets, pos);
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

  const first = perTokenLists[0];
  let current: number[];
  if (first.lists.length === 1) {
    current = first.lists[0];
  } else {
    const seen = new Uint8Array(totalNodes);
    const merged: number[] = [];
    for (let li = 0; li < first.lists.length; li += 1) {
      const list = first.lists[li];
      for (let j = 0; j < list.length; j += 1) {
        const docIdx = list[j];
        if (!seen[docIdx]) {
          seen[docIdx] = 1;
          merged.push(docIdx);
        }
      }
    }
    merged.sort((a, b) => a - b);
    current = merged;
  }

  if (perTokenLists.length > 1) {
    const marks = new Uint32Array(totalNodes);
    for (let k = 1; k < perTokenLists.length && current.length > 0; k += 1) {
      const stamp = k;
      const lists = perTokenLists[k].lists;
      for (let li = 0; li < lists.length; li += 1) {
        const list = lists[li];
        for (let j = 0; j < list.length; j += 1) {
          marks[list[j]] = stamp;
        }
      }
      const next: number[] = [];
      for (let i = 0; i < current.length; i += 1) {
        const docIdx = current[i];
        if (marks[docIdx] === stamp) next.push(docIdx);
      }
      current = next;
    }
  }

  return current;
}

function entryHasTag(entry: CachedSearchEntry, tagLower: string): boolean {
  if (entry.tagsPropLow.includes(tagLower)) return true;
  if (!entry.body) return false;
  if (entry.bodyHashTokensLow !== null && !/\s/.test(tagLower)) {
    return entry.bodyHashTokensLow.includes(`#${tagLower}`);
  }
  return getMobileBodyLow(entry.body).includes(`#${tagLower}`);
}

/** Evaluates a node against a parsed search query, returning highlighted line matches if it matches or null otherwise. */
export function evaluateNodeSearch(
  node: TrackrNode,
  parsed: ParsedSearchQuery,
  nodePath: string,
  compiledRegexes?: CompiledSearchRegexes,
  positiveTermsLow?: readonly string[],
): SearchResultGroup | null {
  const entry = getCachedSearchEntry(node);
  const lowerModels = entry.modelsLow;
  for (const mf of parsed.modelFilters) {
    if (!lowerModels.some((m) => m.includes(mf))) return null;
  }
  for (const nmf of parsed.negatedModelFilters) {
    if (lowerModels.some((m) => m.includes(nmf))) return null;
  }

  for (const tf of parsed.tagFilters) {
    if (!entryHasTag(entry, tf)) return null;
  }
  for (const ntf of parsed.negatedTagFilters) {
    if (entryHasTag(entry, ntf)) return null;
  }

  if (parsed.pathFilters.length > 0 || parsed.negatedPathFilters.length > 0) {
    const pathLow = nodePath.toLowerCase();
    for (const pf of parsed.pathFilters) {
      if (!pathLow.includes(pf)) return null;
    }
    for (const npf of parsed.negatedPathFilters) {
      if (pathLow.includes(npf)) return null;
    }
  }

  for (const nt of parsed.negatedTerms) {
    if (entryContainsTermLow(entry, nt)) return null;
  }

  const regexes =
    compiledRegexes ??
    (parsed.regexFilters.length > 0
      ? compileSearchRegexFilters(parsed.regexFilters)
      : { positive: [], negated: [] });
  const positiveRegexes = regexes.positive;
  let haystack: string | null = null;
  const getHaystack = () => {
    if (haystack === null) {
      haystack = `${entry.title}\n${entry.aliasesJoin}\n${entry.body}\n${entry.propsJoin}`;
    }
    return haystack;
  };
  for (const re of regexes.negated) {
    re.lastIndex = 0;
    if (re.test(getHaystack())) return null;
  }

  const title = entry.title;
  const body = entry.body;
  const posTermsLow = positiveTermsLow ?? parsed.positiveTerms.map((t) => t.toLowerCase());

  // Task operator mode
  if (parsed.taskFilter) {
    const taskLines: SearchMatchLine[] = [];
    const lines = body.replace(/\r\n/g, "\n").split("\n");
    let inFence = false;
    const termsForTask = [
      ...(parsed.taskFilter.term ? [parsed.taskFilter.term] : []),
      ...posTermsLow,
    ];

    for (let li = 0; li < lines.length; li += 1) {
      const rawLine = lines[li];
      if (rawLine.trim().startsWith("```")) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const tm = TASK_LINE_RE.exec(rawLine);
      if (!tm) continue;
      const done = tm[2].toLowerCase() === "x";
      if (parsed.taskFilter.mode === "todo" && done) continue;
      if (parsed.taskFilter.mode === "done" && !done) continue;

      const taskText = tm[4];
      const taskLow = taskText.toLowerCase();
      if (termsForTask.some((t) => !taskLow.includes(t))) continue;
      if (positiveRegexes.some((re) => { re.lastIndex = 0; return !re.test(taskText); })) continue;

      const hit = findFirstHighlightRange(taskText, positiveRegexes, termsForTask, parsed.tagFilters);
      const trimmed = hit
        ? trimLineAroundMatch(taskText, hit.start, hit.end)
        : { text: taskText.trim().slice(0, 120), matchStart: 0, matchEnd: 0 };
      taskLines.push({
        lineIndex: li,
        text: trimmed.text,
        matchStart: trimmed.matchStart,
        matchEnd: trimmed.matchEnd,
        isTask: true,
        taskDone: done,
      });
      if (taskLines.length >= 25) break;
    }
    if (taskLines.length === 0) return null;
    return { node, matches: taskLines };
  }

  // Positive terms & positive regexes must all match somewhere in the note
  for (let i = 0; i < posTermsLow.length; i += 1) {
    if (!entryContainsTermLow(entry, posTermsLow[i])) return null;
  }
  for (const re of positiveRegexes) {
    re.lastIndex = 0;
    if (!re.test(getHaystack())) return null;
  }

  // Collect highlighted line matches in body
  const titleMatch =
    findFirstHighlightRange(title, positiveRegexes, parsed.positiveTerms, parsed.tagFilters) ??
    undefined;

  const matches: SearchMatchLine[] = [];
  const hasLineHighlighters =
    positiveRegexes.length > 0 || parsed.positiveTerms.length > 0 || parsed.tagFilters.length > 0;
  if (hasLineHighlighters && body) {
    const lines = body.replace(/\r\n/g, "\n").split("\n");
    for (let li = 0; li < lines.length; li += 1) {
      const rawLine = lines[li];
      if (!rawLine.trim()) continue;
      const hit = findFirstHighlightRange(
        rawLine,
        positiveRegexes,
        parsed.positiveTerms,
        parsed.tagFilters,
      );
      if (hit) {
        const trimmed = trimLineAroundMatch(rawLine, hit.start, hit.end);
        matches.push({
          lineIndex: li,
          text: trimmed.text,
          matchStart: trimmed.matchStart,
          matchEnd: trimmed.matchEnd,
        });
        if (matches.length >= 20) break;
      }
    }
  }

  return { node, matches, titleMatch };
}

function semanticExcerptForNode(node: TrackrNode): string {
  const raw = resolveEffectiveNodeBody(node).trim();
  if (!raw) return "";
  for (const line of raw.split(/\r?\n/)) {
    const clean = line.replace(/^#+\s+/, "").replace(/^[-*+]\s+\[[ xX]\]\s+/, "").trim();
    if (clean && !clean.startsWith("```") && !clean.startsWith("<!--")) {
      return clean.length > 120 ? `${clean.slice(0, 117)}…` : clean;
    }
  }
  return "";
}

/**
 * Runs a bounded vault search with hoisted RegExp compilation and early exit
 * once `maxResults` matches are exceeded, keeping short 1-character queries fast.
 */
export function runVaultSearch({
  nodes,
  nodesById,
  remoteResults,
  rawQuery,
  parsed,
  tab,
  searchMode = "fts",
  maxResults = SEARCH_MAX_RESULTS,
}: {
  nodes: TrackrNode[];
  nodesById: Map<number, TrackrNode>;
  remoteResults: TrackrNode[];
  rawQuery: string;
  parsed: ParsedSearchQuery;
  tab: FilterTab;
  searchMode?: SearchMode;
  maxResults?: number;
}): VaultSearchOutput {
  const trimmedQ = rawQuery.trim();
  const matchTab = (n: TrackrNode) => {
    if (tab === "collections") return isCollectionPage(n);
    if (tab === "pages") return !isCollectionPage(n);
    return true;
  };

  if (!trimmedQ) {
    const recent = nodes
      .filter(
        (n) => !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n) && matchTab(n),
      )
      .sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""))
      .slice(0, 30)
      .map((node) => ({ node, matches: [] }));
    return { results: recent, capped: false };
  }

  const compiledRegexes = compileSearchRegexFilters(parsed.regexFilters);
  const needsPath = parsed.pathFilters.length > 0 || parsed.negatedPathFilters.length > 0;
  const seen = new Set<number>();
  const out: SearchResultGroup[] = [];
  let capped = false;

  if (searchMode === "semantic" && remoteResults.length > 0) {
    for (const r of remoteResults) {
      if (seen.has(r.id) || isTrashedNode(r) || isBackingList(r)) continue;
      if (!matchTab(r)) continue;
      if (out.length >= maxResults) {
        capped = true;
        break;
      }
      const hydrated = nodesById.get(r.id);
      const target = hydrated && !hydrated.body_omitted ? hydrated : r;
      const pathStr = needsPath ? buildNodePath(target, nodesById) : "";
      const res = evaluateNodeSearch(target, parsed, pathStr, compiledRegexes);
      seen.add(r.id);
      if (res) {
        out.push(res);
      } else {
        out.push({
          node: target,
          matches: [],
          semanticMatch: true,
          semanticExcerpt: semanticExcerptForNode(target),
        });
      }
    }
    return { results: out, capped };
  }

  const positiveTermsLow = parsed.positiveTerms.map((t) => t.toLowerCase());
  let candidateIndices: number[] | null = null;
  if (nodes.length > MOBILE_SEARCH_POSTING_THRESHOLD && positiveTermsLow.length > 0) {
    const narrowingTokens = extractMobileNarrowingTokens(positiveTermsLow);
    if (narrowingTokens.length > 0) {
      const pIdx = getOrBuildMobilePostingIndex(nodes);
      candidateIndices = queryMobilePostingCandidates(pIdx, narrowingTokens, nodes.length);
    }
  }

  const scanCount = candidateIndices !== null ? candidateIndices.length : nodes.length;
  for (let i = 0; i < scanCount; i += 1) {
    const n = candidateIndices !== null ? nodes[candidateIndices[i]] : nodes[i];
    if (isTrashedNode(n) || isBackingList(n)) continue;
    if (!matchTab(n)) continue;
    const pathStr = needsPath ? buildNodePath(n, nodesById) : "";
    const res = evaluateNodeSearch(n, parsed, pathStr, compiledRegexes, positiveTermsLow);
    if (res) {
      if (out.length >= maxResults) {
        capped = true;
        break;
      }
      seen.add(n.id);
      out.push(res);
    }
  }

  if (!capped) {
    for (const r of remoteResults) {
      if (seen.has(r.id) || isTrashedNode(r) || isBackingList(r)) continue;
      if (!matchTab(r)) continue;
      const pathStr = needsPath ? buildNodePath(r, nodesById) : "";
      const res = evaluateNodeSearch(r, parsed, pathStr, compiledRegexes);
      if (res) {
        if (out.length >= maxResults) {
          capped = true;
          break;
        }
        seen.add(r.id);
        out.push(res);
      } else if (
        !parsed.taskFilter &&
        parsed.regexFilters.length === 0 &&
        parsed.negatedTerms.length === 0
      ) {
        // Remote FTS5 match on a body_omitted page or hybrid semantic similarity hit
        if (out.length >= maxResults) {
          capped = true;
          break;
        }
        const hydrated = nodesById.get(r.id);
        const target = hydrated && !hydrated.body_omitted ? hydrated : r;
        const isSemantic = searchMode === "hybrid";
        seen.add(r.id);
        out.push({
          node: target,
          matches: [],
          semanticMatch: isSemantic,
          semanticExcerpt: isSemantic ? semanticExcerptForNode(target) : undefined,
        });
      }
    }
  }

  if (searchMode === "hybrid" && remoteResults.length > 0 && out.length > 1) {
    const rankMap = new Map<number, number>();
    remoteResults.forEach((r, idx) => rankMap.set(r.id, idx));
    out.sort((a, b) => (rankMap.get(a.node.id) ?? 9999) - (rankMap.get(b.node.id) ?? 9999));
  }

  return { results: out, capped };
}

function HighlightedText({
  text,
  start,
  end,
  baseStyle,
  highlightBg,
  highlightColor,
  numberOfLines,
}: {
  text: string;
  start: number;
  end: number;
  baseStyle: object | object[];
  highlightBg: string;
  highlightColor: string;
  numberOfLines?: number;
}) {
  if (end <= start || start < 0 || start >= text.length) {
    return (
      <Text style={baseStyle} numberOfLines={numberOfLines}>
        {text}
      </Text>
    );
  }
  const safeEnd = Math.min(text.length, end);
  return (
    <Text style={baseStyle} numberOfLines={numberOfLines}>
      {text.slice(0, start)}
      <Text
        style={{
          backgroundColor: highlightBg,
          color: highlightColor,
          fontWeight: "700",
        }}
      >
        {text.slice(start, safeEnd)}
      </Text>
      {text.slice(safeEnd)}
    </Text>
  );
}

export function SearchModal({
  visible,
  server,
  workspaceId,
  nodes,
  connected = true,
  initialQuery,
  onClose,
  onSelectNode,
  onOpenNodeNewTab,
  onCreatePage,
}: SearchModalProps) {
  const { theme } = useTheme();
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [tab, setTab] = useState<FilterTab>("all");
  const [searchMode, setSearchMode] = useState<SearchMode>("hybrid");
  const [regexMode, setRegexMode] = useState(false);
  const [remoteResults, setRemoteResults] = useState<TrackrNode[]>([]);
  const [searching, setSearching] = useState(false);
  const [allCollapsed, setAllCollapsed] = useState(false);
  const [groupCollapsedOverrides, setGroupCollapsedOverrides] = useState<Record<number, boolean>>({});

  useEffect(() => {
    if (!visible) {
      setQuery("");
      setDebouncedQuery("");
      setTab("all");
      setRegexMode(false);
      setRemoteResults([]);
      setAllCollapsed(false);
      setGroupCollapsedOverrides({});
      return;
    }
    setTab("all");
    setAllCollapsed(false);
    setGroupCollapsedOverrides({});
    if (initialQuery) {
      setQuery(initialQuery);
      setDebouncedQuery(initialQuery);
    }
  }, [visible, initialQuery]);

  // Keep TextInput immediately responsive: skip local debounce (0ms) for <=250 nodes,
  // and use a short 40ms debounce on larger vaults. Clearing resets instantaneously.
  useEffect(() => {
    if (!visible) return;
    if (!query.trim() || nodes.length <= SEARCH_LOCAL_SMALL_VAULT_THRESHOLD) {
      setDebouncedQuery(query);
      return;
    }
    if (query === debouncedQuery) return;
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
    }, SEARCH_LOCAL_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [visible, query, debouncedQuery, nodes.length]);

  useEffect(() => {
    setTab("all");
    setRemoteResults([]);
    clearMobileBodyLowCache();
  }, [server?.id, server?.activeVault, workspaceId]);

  // Parse search operators: model:<name>, #tag, and literal text (regex only when Regex mode is ON)
  const parsedSearch = useMemo(
    () =>
      parseSearchQuery(debouncedQuery, {
        regexEnabled: regexMode,
        rawPatternAsRegex: regexMode,
      }),
    [debouncedQuery, regexMode],
  );
  const liveServerQuery = useMemo(
    () =>
      parseSearchQuery(query, {
        regexEnabled: regexMode,
        rawPatternAsRegex: regexMode,
      }).remoteQuery,
    [query, regexMode],
  );

  const canUseServerSearch = Boolean(
    connected && server && server.activeUrl !== "local://device" && workspaceId > 0,
  );
  const effectiveSearchMode: SearchMode = canUseServerSearch ? searchMode : "fts";

  // Trigger server search directly from `query` with a single 150ms debounce (no chained debounce)
  useEffect(() => {
    const serverQ = liveServerQuery;
    if (!visible || !canUseServerSearch || !server || serverQ.length < 2) {
      setRemoteResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    let cancelled = false;
    const timer = setTimeout(() => {
      void trackrApi
        .searchNodes(server, workspaceId, serverQ, 35, effectiveSearchMode)
        .then((res) => {
          if (!cancelled) setRemoteResults(res.nodes ?? []);
        })
        .catch(() => {
          if (!cancelled) setRemoteResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [visible, canUseServerSearch, server, workspaceId, liveServerQuery, effectiveSearchMode]);

  const nodesById = useMemo(
    () => (visible ? new Map(nodes.map((n) => [n.id, n])) : new Map<number, TrackrNode>()),
    [visible, nodes],
  );

  const searchOutput = useMemo<VaultSearchOutput>(() => {
    // MOB-PERF-01: Skip search indexing when closed
    if (!visible) return { results: [], capped: false };
    return runVaultSearch({
      nodes,
      nodesById,
      remoteResults,
      rawQuery: debouncedQuery,
      parsed: parsedSearch,
      tab,
      searchMode: effectiveSearchMode,
      maxResults: SEARCH_MAX_RESULTS,
    });
  }, [visible, nodes, nodesById, remoteResults, debouncedQuery, parsedSearch, tab, effectiveSearchMode]);

  const combinedResults = searchOutput.results;
  const resultsCapped = searchOutput.capped;

  const totalMatchCount = useMemo(
    () => combinedResults.reduce((acc, g) => acc + g.matches.length, 0),
    [combinedResults],
  );
  const hasCollapsibleGroups = useMemo(
    () => combinedResults.some((g) => g.matches.length > 0),
    [combinedResults],
  );
  const canCreateFromQuery = Boolean(
    onCreatePage && query.trim() && !parsedSearch.hasOperators && !parsedSearch.regexError,
  );
  const highlightBg =
    theme.mode === "light" ? "rgba(250, 204, 21, 0.36)" : theme.accentBg;
  const highlightFg = theme.mode === "light" ? theme.text : theme.accent;

  return (
    <BottomSheet visible={visible} onClose={onClose} heightFraction={0.84}>
      <View style={styles.wrap}>
        {/* Quick Open Input Header */}
        <View style={[styles.searchHead, { borderBottomColor: theme.border }]}>
          <View
            style={[
              styles.inputWrap,
              { backgroundColor: theme.bgInput, borderColor: theme.border },
            ]}
          >
            <IconSearch size={15} color={theme.textMuted} />
            <TextInput
              style={[styles.input, { color: theme.text }]}
              placeholder={regexMode ? "Search using regular expression..." : "Search pages and tasks..."}
              placeholderTextColor={theme.textMuted}
              keyboardAppearance={theme.mode}
              accessibilityLabel="Search vault pages and content"
              value={query}
              onChangeText={setQuery}
              autoFocus
              returnKeyType="search"
              onSubmitEditing={() => {
                const activeParsed =
                  query === debouncedQuery
                    ? parsedSearch
                    : parseSearchQuery(query, {
                        regexEnabled: regexMode,
                        rawPatternAsRegex: regexMode,
                      });
                const topHit =
                  query === debouncedQuery
                    ? combinedResults[0]?.node
                    : runVaultSearch({
                        nodes,
                        nodesById,
                        remoteResults,
                        rawQuery: query,
                        parsed: activeParsed,
                        tab,
                        maxResults: 1,
                      }).results[0]?.node;
                if (topHit) {
                  onClose();
                  onSelectNode(topHit);
                } else if (
                  onCreatePage &&
                  query.trim() &&
                  !activeParsed.hasOperators &&
                  !activeParsed.regexError
                ) {
                  const title = query.trim();
                  onClose();
                  onCreatePage(title);
                }
              }}
            />
            {searching ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : query ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear search query"
                onPress={() => setQuery("")}
                hitSlop={8}
              >
                <IconX size={15} color={theme.textMuted} />
              </Pressable>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close search"
            onPress={onClose}
            hitSlop={10}
            style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
          >
            <Text style={[styles.cancelTxt, { color: theme.accent }]}>Done</Text>
          </Pressable>
        </View>

        {!connected && (
          <View
            style={{
              paddingHorizontal: 14,
              paddingVertical: 6,
              backgroundColor: theme.warnBg,
              borderBottomWidth: StyleSheet.hairlineWidth,
              borderBottomColor: theme.border,
            }}
          >
            <Text style={{ fontSize: 12, color: theme.warn, fontWeight: "500" }}>
              Offline — searching cached pages on this device only
            </Text>
          </View>
        )}

        {/* Filter Chips & Collapse/Expand All */}
        <View style={[styles.tabsRow, { borderBottomColor: theme.border }]}>
          <View style={{ flexDirection: "row", gap: 6, flex: 1 }}>
            {(
              [
                { id: "all", label: "All" },
                { id: "pages", label: "Pages" },
                { id: "collections", label: "Collections" },
              ] as const
            ).map((t) => {
              const active = tab === t.id;
              return (
                <Pressable
                  key={t.id}
                  style={({ pressed }) => [
                    styles.tabChip,
                    {
                      borderColor: active ? theme.accentBorder : theme.border,
                      backgroundColor: active ? theme.accentBg : theme.bgInput,
                      opacity: pressed ? 0.72 : 1,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setTab(t.id);
                  }}
                >
                  <Text
                    style={[
                      styles.tabChipTxt,
                      { color: active ? theme.accent : theme.textSoft },
                    ]}
                  >
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Toggle regular expression search"
              accessibilityState={{ selected: regexMode }}
              onPress={() => {
                void Haptics.selectionAsync();
                setRegexMode((prev) => !prev);
              }}
              style={({ pressed }) => [
                styles.tabChip,
                {
                  borderColor: regexMode ? theme.accentBorder : theme.border,
                  backgroundColor: regexMode
                    ? theme.accentBg
                    : pressed
                      ? theme.surfaceHover
                      : theme.bgInput,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <Text
                style={[
                  styles.tabChipTxt,
                  { color: regexMode ? theme.accent : theme.textSoft },
                ]}
              >
                Regex
              </Text>
            </Pressable>
            {canUseServerSearch ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Exact match only"
                accessibilityState={{ selected: searchMode === "fts" }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setSearchMode((prev) => (prev === "fts" ? "hybrid" : "fts"));
                }}
                style={({ pressed }) => [
                  styles.tabChip,
                  {
                    borderColor: searchMode === "fts" ? theme.accentBorder : theme.border,
                    backgroundColor:
                      searchMode === "fts"
                        ? theme.accentBg
                        : pressed
                          ? theme.surfaceHover
                          : theme.bgInput,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.tabChipTxt,
                    { color: searchMode === "fts" ? theme.accent : theme.textSoft },
                  ]}
                >
                  Exact
                </Text>
              </Pressable>
            ) : null}
            {hasCollapsibleGroups ? (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setAllCollapsed((v) => !v);
                  setGroupCollapsedOverrides({});
                }}
                style={({ pressed }) => [
                  styles.tabChip,
                  {
                    borderColor: theme.border,
                    backgroundColor: pressed ? theme.surfaceHover : theme.bgInput,
                  },
                ]}
              >
                <Text style={[styles.tabChipTxt, { color: theme.textSoft }]}>
                  {allCollapsed ? "Expand all" : "Collapse all"}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        {/* Regex Error or Summary Strip */}
        {parsedSearch.regexError ? (
          <View style={[styles.statusBar, { backgroundColor: theme.errBg, borderBottomColor: theme.border }]}>
            <Text style={{ fontSize: 12, color: theme.err }} numberOfLines={2}>
              {parsedSearch.regexError}
            </Text>
          </View>
        ) : debouncedQuery.trim() ? (
          <View style={[styles.statusBar, { backgroundColor: theme.bgElevated, borderBottomColor: theme.border }]}>
            <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
              {resultsCapped
                ? `Showing top ${combinedResults.length} notes (more matches — refine query)`
                : `${combinedResults.length} ${combinedResults.length === 1 ? "note" : "notes"}`}
              {!resultsCapped && totalMatchCount > 0
                ? ` · ${totalMatchCount} ${totalMatchCount === 1 ? "match" : "matches"}`
                : ""}
            </Text>
          </View>
        ) : null}

        <FlatList
          data={combinedResults}
          keyExtractor={(item) => String(item.node.id)}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={15}
          maxToRenderPerBatch={15}
          windowSize={7}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                {query.trim() ? "No matching pages found." : "No pages in this workspace."}
              </Text>
              {canCreateFromQuery && onCreatePage ? (
                <Pressable
                  style={({ pressed }) => ({
                    marginTop: 12,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingHorizontal: 14,
                    paddingVertical: 9,
                    borderRadius: 8,
                    backgroundColor: theme.accent,
                    opacity: pressed ? 0.8 : 1,
                  })}
                  onPress={() => {
                    const title = query.trim();
                    onClose();
                    onCreatePage(title);
                  }}
                >
                  <IconPlus size={14} color={theme.accentText} />
                  <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.accentText }}>
                    Create page &ldquo;{query.trim()}&rdquo;
                  </Text>
                </Pressable>
              ) : null}
            </View>
          }
          ListFooterComponent={
            canCreateFromQuery &&
            onCreatePage &&
            combinedResults.length > 0 &&
            !combinedResults.some(
              (g) => (g.node.title || "").toLowerCase() === query.trim().toLowerCase(),
            ) ? (
              <Pressable
                style={({ pressed }) => ({
                  marginHorizontal: 14,
                  marginTop: 10,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: theme.accentBorder,
                  backgroundColor: theme.accentBg,
                  opacity: pressed ? 0.72 : 1,
                })}
                onPress={() => {
                  const title = query.trim();
                  onClose();
                  onCreatePage(title);
                }}
              >
                <IconPlus size={14} color={theme.accent} />
                <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.accent }}>
                  Create page &ldquo;{query.trim()}&rdquo;
                </Text>
              </Pressable>
            ) : undefined
          }
          renderItem={({ item: group }) => {
            const node = group.node;
            const parent = node.parent_id ? nodesById.get(node.parent_id) : null;
            const hasMatches = group.matches.length > 0;
            const isCollapsed = groupCollapsedOverrides[node.id] ?? allCollapsed;
            const visibleMatches = group.matches.slice(0, 6);
            const extraCount = Math.max(0, group.matches.length - visibleMatches.length);

            return (
              <View style={[styles.resultGroup, { borderBottomColor: theme.rowSep }]}>
                <View style={styles.resultRow}>
                  {hasMatches ? (
                    <Pressable
                      hitSlop={8}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setGroupCollapsedOverrides((prev) => ({
                          ...prev,
                          [node.id]: !isCollapsed,
                        }));
                      }}
                      style={styles.groupChevronBtn}
                    >
                      {isCollapsed ? (
                        <IconChevronRight size={14} color={theme.textMuted} />
                      ) : (
                        <IconChevronDown size={14} color={theme.textMuted} />
                      )}
                    </Pressable>
                  ) : null}
                  <Pressable
                    style={({ pressed }) => [
                      styles.resultMain,
                      pressed && { opacity: 0.7 },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onSelectNode(node);
                      onClose();
                    }}
                  >
                    <View style={styles.resultIcon}>
                      {isCollectionPage(node) ? (
                        <IconDatabase size={15} color={theme.accent} />
                      ) : (
                        <IconFileText size={15} color={theme.textMuted} />
                      )}
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          {group.titleMatch ? (
                            <HighlightedText
                              text={node.title || "Untitled"}
                              start={group.titleMatch.start}
                              end={group.titleMatch.end}
                              baseStyle={[styles.resultTitle, { color: theme.text }]}
                              highlightBg={highlightBg}
                              highlightColor={highlightFg}
                              numberOfLines={1}
                            />
                          ) : (
                            <Text
                              style={[styles.resultTitle, { color: theme.text }]}
                              numberOfLines={1}
                            >
                              {node.title || "Untitled"}
                            </Text>
                          )}
                        </View>
                        {isTemplateNode(node) ? (
                          <View style={[styles.matchCountPill, { backgroundColor: theme.accentBg }]}>
                            <Text style={[styles.matchCountTxt, { color: theme.accent }]}>
                              Template
                            </Text>
                          </View>
                        ) : null}
                        {hasMatches ? (
                          <View style={[styles.matchCountPill, { backgroundColor: theme.pillBg }]}>
                            <Text style={[styles.matchCountTxt, { color: theme.textMuted }]}>
                              {group.matches.length}
                            </Text>
                          </View>
                        ) : group.semanticMatch ? (
                          <View style={[styles.matchCountPill, { backgroundColor: theme.accentBg }]}>
                            <Text style={[styles.matchCountTxt, { color: theme.accent }]}>
                              Similar
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      {group.semanticMatch && group.semanticExcerpt ? (
                        <Text
                          style={[styles.resultSnippet, { color: theme.textSoft }]}
                          numberOfLines={1}
                        >
                          {group.semanticExcerpt}
                        </Text>
                      ) : null}
                      <Text style={[styles.resultMeta, { color: theme.textMuted }]} numberOfLines={1}>
                        {parent ? `${parent.title} · ` : ""}
                        {formatRelativeDate(node.updated_at)}
                      </Text>
                    </View>
                  </Pressable>
                  {onOpenNodeNewTab ? (
                    <Pressable
                      hitSlop={8}
                      style={({ pressed }) => [
                        styles.newTabIcon,
                        pressed && { opacity: 0.65 },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onOpenNodeNewTab(node);
                        onClose();
                      }}
                    >
                      <IconExternalLink size={15} color={theme.textMuted} />
                    </Pressable>
                  ) : (
                    <IconChevronRight size={15} color={theme.textDim} />
                  )}
                </View>

                {/* Collapsible Highlighted Match Snippets */}
                {hasMatches && !isCollapsed ? (
                  <View style={styles.matchListWrap}>
                    {visibleMatches.map((m, mi) => (
                      <Pressable
                        key={`${node.id}-m-${m.lineIndex}-${mi}`}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          onSelectNode(node);
                          onClose();
                        }}
                        style={({ pressed }) => [
                          styles.matchLineCard,
                          {
                            backgroundColor: pressed ? theme.surfaceHover : theme.bgInput,
                            borderColor: theme.border,
                          },
                        ]}
                      >
                        {m.isTask ? (
                          <View style={{ paddingTop: 2 }}>
                            {m.taskDone ? (
                              <IconCheckSquare size={13} color={theme.ok} />
                            ) : (
                              <IconSquare size={13} color={theme.textMuted} />
                            )}
                          </View>
                        ) : null}
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <HighlightedText
                            text={m.text}
                            start={m.matchStart}
                            end={m.matchEnd}
                            baseStyle={[styles.resultSnippet, { color: theme.textSoft }]}
                            highlightBg={highlightBg}
                            highlightColor={highlightFg}
                            numberOfLines={2}
                          />
                        </View>
                      </Pressable>
                    ))}
                    {extraCount > 0 ? (
                      <Text style={{ fontSize: 11, color: theme.textMuted, paddingLeft: 4 }}>
                        +{extraCount} more {extraCount === 1 ? "match" : "matches"}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          }}
        />
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  searchHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 4,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  inputWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: 36,
    paddingHorizontal: 10,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
  input: { flex: 1, fontSize: 15, paddingVertical: 0 },
  cancelTxt: { fontSize: 14, fontWeight: "500" },
  tabsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modeChip: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  modeChipTxt: { fontSize: 11.5, fontWeight: "500" },
  statusBar: {
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tabChipTxt: { fontSize: 12, fontWeight: "500" },
  listContent: { paddingBottom: 8 },
  resultGroup: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  resultRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
  },
  groupChevronBtn: {
    width: 22,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: -4,
  },
  matchCountPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 999,
  },
  matchCountTxt: {
    fontSize: 10.5,
    fontWeight: "700",
  },
  matchListWrap: {
    paddingLeft: 38,
    paddingRight: 14,
    paddingBottom: 10,
    gap: 5,
  },
  matchLineCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 5.5,
  },
  resultMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 11,
    minWidth: 0,
  },
  resultIcon: { width: 20, alignItems: "center" },
  resultTitle: { fontSize: 14.5, fontWeight: "500" },
  resultSnippet: { fontSize: 12.5, lineHeight: 17 },
  resultMeta: { fontSize: 11.5 },
  newTabIcon: {
    width: 32,
    height: 32,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyWrap: { padding: 36, alignItems: "center" },
  emptyTxt: { fontSize: 13.5 },
});
