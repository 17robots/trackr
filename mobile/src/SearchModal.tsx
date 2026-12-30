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
import { resolveEffectiveNodeBody } from "./nodeBodyStore";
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

function tokenizeSearchInput(raw: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  const len = raw.length;

  while (i < len) {
    while (i < len && /\s/.test(raw[i])) i += 1;
    if (i >= len) break;

    let tok = "";
    // Regex literal: /pattern/flags or -/pattern/flags
    if (raw[i] === "/" || (raw[i] === "-" && raw[i + 1] === "/")) {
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

export function parseSearchQuery(rawInput: string): ParsedSearchQuery {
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

  const tokens = tokenizeSearchInput(raw);
  for (const rawTok of tokens) {
    if (!rawTok) continue;
    const negated = rawTok.startsWith("-") && rawTok.length > 1;
    const tok = negated ? rawTok.slice(1) : rawTok;
    const lower = tok.toLowerCase();

    // Regex literal: /pattern/flags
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
        regexError = err instanceof Error ? err.message : "Invalid regex";
      }
      continue;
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

function nodeHasTag(node: TrackrNode, tagLower: string): boolean {
  const bodyLow = resolveEffectiveNodeBody(node).toLowerCase();
  if (bodyLow.includes(`#${tagLower}`)) return true;
  const tagsProp = String(node.props?.tags ?? node.props?.Tags ?? "").toLowerCase();
  return tagsProp.includes(tagLower);
}

/** Evaluates a node against a parsed search query, returning highlighted line matches if it matches or null otherwise. */
export function evaluateNodeSearch(
  node: TrackrNode,
  parsed: ParsedSearchQuery,
  nodePath: string,
  compiledRegexes?: CompiledSearchRegexes,
): SearchResultGroup | null {
  const lowerModels = (node.models ?? []).map((m) => m.toLowerCase());
  for (const mf of parsed.modelFilters) {
    if (!lowerModels.some((m) => m.includes(mf))) return null;
  }
  for (const nmf of parsed.negatedModelFilters) {
    if (lowerModels.some((m) => m.includes(nmf))) return null;
  }

  for (const tf of parsed.tagFilters) {
    if (!nodeHasTag(node, tf)) return null;
  }
  for (const ntf of parsed.negatedTagFilters) {
    if (nodeHasTag(node, ntf)) return null;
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

  const title = node.title || "";
  const body = resolveEffectiveNodeBody(node);
  const aliases = parseNodeAliases(node);
  const propValues: string[] = [];
  for (const [k, v] of Object.entries(node.props ?? {})) {
    if (isInternalPropKey(k) || v === undefined || v === null) continue;
    propValues.push(String(v));
  }
  const haystack = `${title}\n${aliases.join(" ")}\n${body}\n${propValues.join(" ")}`;
  const haystackLow = haystack.toLowerCase();

  for (const nt of parsed.negatedTerms) {
    if (haystackLow.includes(nt)) return null;
  }

  const regexes =
    compiledRegexes ??
    (parsed.regexFilters.length > 0
      ? compileSearchRegexFilters(parsed.regexFilters)
      : { positive: [], negated: [] });
  for (const re of regexes.negated) {
    re.lastIndex = 0;
    if (re.test(haystack)) return null;
  }
  const positiveRegexes = regexes.positive;

  // Task operator mode
  if (parsed.taskFilter) {
    const taskLines: SearchMatchLine[] = [];
    const lines = body.replace(/\r\n/g, "\n").split("\n");
    let inFence = false;
    const termsForTask = [
      ...(parsed.taskFilter.term ? [parsed.taskFilter.term] : []),
      ...parsed.positiveTerms.map((t) => t.toLowerCase()),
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
  for (const pt of parsed.positiveTerms) {
    if (!haystackLow.includes(pt.toLowerCase())) return null;
  }
  for (const re of positiveRegexes) {
    re.lastIndex = 0;
    if (!re.test(haystack)) return null;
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

  for (const n of nodes) {
    if (isTrashedNode(n) || isBackingList(n)) continue;
    if (!matchTab(n)) continue;
    const pathStr = needsPath ? buildNodePath(n, nodesById) : "";
    const res = evaluateNodeSearch(n, parsed, pathStr, compiledRegexes);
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
  const [remoteResults, setRemoteResults] = useState<TrackrNode[]>([]);
  const [searching, setSearching] = useState(false);
  const [allCollapsed, setAllCollapsed] = useState(false);
  const [groupCollapsedOverrides, setGroupCollapsedOverrides] = useState<Record<number, boolean>>({});

  useEffect(() => {
    if (!visible) {
      setQuery("");
      setDebouncedQuery("");
      setTab("all");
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
  }, [server?.id, server?.activeVault, workspaceId]);

  // Parse search operators: model:<name>, #tag, and free text terms
  const parsedSearch = useMemo(() => parseSearchQuery(debouncedQuery), [debouncedQuery]);
  const liveServerQuery = useMemo(() => parseSearchQuery(query).remoteQuery, [query]);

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
              placeholder="Search, #tag, path:, task:, /regex/, -not"
              placeholderTextColor={theme.textMuted}
              keyboardAppearance={theme.mode}
              accessibilityLabel="Search vault pages and content"
              value={query}
              onChangeText={setQuery}
              autoFocus
              returnKeyType="search"
              onSubmitEditing={() => {
                const activeParsed = query === debouncedQuery ? parsedSearch : parseSearchQuery(query);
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
            <Text style={{ fontSize: 11.5, color: theme.err }} numberOfLines={1}>
              Invalid regex: {parsedSearch.regexError}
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
