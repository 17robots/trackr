import "../styles/07-modals-lazy.css";
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { Model, PropValue, TrackrNode } from "../api";
import { canEdit } from "../app/access";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import {
  clearRecentSearches,
  getSearchIndex,
  loadRecentSearches,
  mergeSearchHitsWithServerFts,
  parseSearchQuery,
  recordRecentSearch,
  type SearchMatchLine,
  type SearchMode,
} from "../searchEngine";
export { mergeSearchHitsWithServerFts, type SearchMode };
import {
  collectVaultTagUsage,
  planVaultTagRefactor,
  previewVaultReplace,
} from "../vaultRefactor";
import { pageIcon, type PageView } from "../pageView";
import { NodePreviewPane } from "../NodePreviewPane";
import { IconX } from "../Icons";
import { createPointerHoverGuard } from "../pointerHoverGuard";
import {
  bookmarkMatchesKey,
  BOOKMARKS_CHANGE_EVENT,
  loadRootBookmarks,
  toggleRootBookmark,
  type BookmarkFolderItem,
} from "../workspacePrefs";

export interface GlobalSearchModalProps {
  nodes: TrackrNode[];
  models: Model[];
  initialQuery?: string;
  initialTab?: "search" | "replace" | "tags";
  savedQueries?: string[];
  onSaveSearch?: (query: string) => void;
  onRemoveSavedSearch?: (query: string) => void;
  onServerSearch?: (query: string, mode: SearchMode) => Promise<TrackrNode[]>;
  onUpdateBody?: (node: TrackrNode, nextBody: string) => Promise<void> | void;
  onUpdateProps?: (node: TrackrNode, patch: Record<string, PropValue>) => Promise<void> | void;
  onRunHistoryGroup?: <T>(label: string, fn: () => Promise<T>) => Promise<T>;
  onToast?: (msg: string) => void;
  onClose: () => void;
  onOpenNode: (node: TrackrNode, headingContext?: string) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenNodeInSplit?: (node: TrackrNode) => void;
  onHydrateNode?: (nodeId: number) => void;
}

function HighlightedSnippet(props: {
  text: string;
  start: number;
  end: number;
  ranges?: Array<[number, number]>;
}) {
  const segments = createMemo(() => {
    const text = props.text;
    const rawRanges: Array<[number, number]> =
      props.ranges && props.ranges.length > 0
        ? props.ranges
        : props.end > props.start
          ? [[Math.max(0, props.start), Math.min(text.length, props.end)]]
          : [];
    if (rawRanges.length === 0) return [{ text, mark: false }];
    const out: Array<{ text: string; mark: boolean }> = [];
    let cursor = 0;
    for (const [s, e] of rawRanges) {
      const start = Math.max(cursor, Math.min(text.length, s));
      const end = Math.max(start, Math.min(text.length, e));
      if (start > cursor) out.push({ text: text.slice(cursor, start), mark: false });
      if (end > start) out.push({ text: text.slice(start, end), mark: true });
      cursor = end;
    }
    if (cursor < text.length) out.push({ text: text.slice(cursor), mark: false });
    return out;
  });

  return (
    <span class="gsearch-snippet">
      <For each={segments()}>
        {(seg) => (seg.mark ? <mark class="gsearch-mark">{seg.text}</mark> : <span>{seg.text}</span>)}
      </For>
    </span>
  );
}

const SEARCH_OPERATOR_CHIPS = [
  { label: "path:", insert: "path:", caretOffset: 0, title: "Filter by folder/ancestor path (e.g. path:\"Work/2026\")" },
  { label: "task:", insert: "task:", caretOffset: 0, title: "Match notes with any markdown task" },
  { label: "task-todo:", insert: "task-todo:", caretOffset: 0, title: "Match notes with open [ ] tasks" },
  { label: "task-done:", insert: "task-done:", caretOffset: 0, title: "Match notes with completed [x] tasks" },
  { label: "/regex/", insert: "//i", caretOffset: -2, title: "Match using a regular expression (e.g. /todo|fixme/i)" },
  { label: "-exclude", insert: "-", caretOffset: 0, title: "Exclude matching notes (-word, -#tag, -path:foo, -task:)" },
] as const;

const SEARCH_RESULTS_PAGE_SIZE = 60;
const SEARCH_MODE_STORAGE_KEY = "trackr.searchMode";

function loadSavedSearchMode(hasServerSearch: boolean): SearchMode {
  if (!hasServerSearch) return "fts";
  try {
    const raw = localStorage.getItem(SEARCH_MODE_STORAGE_KEY);
    if (raw === "fts") return "fts";
  } catch {
    // ignore storage errors
  }
  return "hybrid";
}

export function GlobalSearchModal(props: GlobalSearchModalProps) {
  let inputEl: HTMLInputElement | undefined;
  let replaceFindEl: HTMLInputElement | undefined;
  let dialogRef: HTMLDivElement | undefined;
  let resultsEl: HTMLDivElement | undefined;
  const [modalTab, setModalTab] = createSignal<"search" | "replace" | "tags">(
    props.initialTab ?? "search",
  );
  const [query, setQuery] = createSignal(props.initialQuery ?? "");
  const [replaceText, setReplaceText] = createSignal("");
  const [useRegex, setUseRegex] = createSignal(false);
  const [wholeWord, setWholeWord] = createSignal(false);
  const [excludedReplaceIds, setExcludedReplaceIds] = createSignal<Set<number>>(new Set());
  const [applyingRefactor, setApplyingRefactor] = createSignal(false);
  const [tagFilter, setTagFilter] = createSignal("");
  const [editingTag, setEditingTag] = createSignal<string | null>(null);
  const [tagRenameDraft, setTagRenameDraft] = createSignal("");
  const [caseSensitive, setCaseSensitive] = createSignal(false);
  const [viewFilter, setViewFilter] = createSignal<"all" | PageView>("all");
  const [modelFilter, setModelFilter] = createSignal("");
  const [recentSearches, setRecentSearches] = createSignal<string[]>(loadRecentSearches());
  const [activeHitIdx, setActiveHitIdx] = createSignal(0);
  const [collapsedNodeIds, setCollapsedNodeIds] = createSignal<Set<number>>(new Set());
  const [showOperatorHelp, setShowOperatorHelp] = createSignal(false);
  const hoverGuard = createPointerHoverGuard();
  const [debouncedQuery, setDebouncedQuery] = createSignal(props.initialQuery ?? "");
  const [debouncedReplaceText, setDebouncedReplaceText] = createSignal("");
  const [ftsRankMap, setFtsRankMap] = createSignal<Map<number, number>>(new Map());
  const [ftsExtraNodes, setFtsExtraNodes] = createSignal<TrackrNode[]>([]);
  const [serverSearching, setServerSearching] = createSignal(false);
  const [serverSearchError, setServerSearchError] = createSignal("");
  const [searchMode, setSearchModeSignal] = createSignal<SearchMode>(
    loadSavedSearchMode(Boolean(props.onServerSearch)),
  );
  const setSearchMode = (next: SearchMode) => {
    setSearchModeSignal(next);
    try {
      localStorage.setItem(SEARCH_MODE_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };
  const [bookmarkedSearches, setBookmarkedSearches] = createSignal<BookmarkFolderItem[]>(loadRootBookmarks());
  let ftsTimer: number | undefined;
  let localTimer: number | undefined;
  let replaceTimer: number | undefined;
  const topTags = createMemo(() =>
    modalTab() === "search" ? getSearchIndex(props.nodes).topTags.slice(0, 8) : [],
  );
  const parsedQuery = createMemo(() =>
    modalTab() === "search"
      ? parseSearchQuery(query(), caseSensitive())
      : parseSearchQuery("", false),
  );

  useDialogA11y(() => dialogRef, {
    initialFocus: () => (modalTab() === "replace" ? replaceFindEl ?? inputEl : inputEl),
  });

  createEffect(
    () => modalTab(),
    (tab) => {
      queueMicrotask(() => {
        if (tab === "replace") {
          replaceFindEl?.focus();
          replaceFindEl?.select();
        } else if (tab === "search") {
          inputEl?.focus();
        }
      });
    },
    { defer: true },
  );

  createEffect(
    () => activeHitIdx(),
    (idx) => {
      if (!resultsEl) return;
      const target = resultsEl.querySelectorAll<HTMLElement>(".gsearch-group")[idx];
      target?.scrollIntoView({ block: "nearest" });
    },
  );

  createEffect(
    () => query(),
    (q) => {
      if (localTimer !== undefined) window.clearTimeout(localTimer);
      if (!q.trim()) {
        setDebouncedQuery(q);
        return;
      }
      localTimer = window.setTimeout(() => {
        setDebouncedQuery(q);
      }, 120);
      return () => {
        if (localTimer !== undefined) window.clearTimeout(localTimer);
      };
    },
  );

  createEffect(
    () => replaceText(),
    (r) => {
      if (replaceTimer !== undefined) window.clearTimeout(replaceTimer);
      if (!r) {
        setDebouncedReplaceText(r);
        return;
      }
      replaceTimer = window.setTimeout(() => {
        setDebouncedReplaceText(r);
      }, 120);
      return () => {
        if (replaceTimer !== undefined) window.clearTimeout(replaceTimer);
      };
    },
  );

  createEffect(
    () => [modalTab(), query().trim(), searchMode()] as const,
    ([tab, q, mode]) => {
      if (ftsTimer !== undefined) window.clearTimeout(ftsTimer);
      if (tab !== "search" || !props.onServerSearch || q.length < 2) {
        if (tab === "search") {
          setFtsRankMap(new Map());
          setFtsExtraNodes([]);
          setServerSearching(false);
          setServerSearchError("");
        }
        return;
      }
      setServerSearching(true);
      ftsTimer = window.setTimeout(() => {
        setServerSearchError("");
        void props.onServerSearch?.(q, mode).then((rows) => {
          if (modalTab() !== "search" || query().trim() !== q || searchMode() !== mode) return;
          const m = new Map<number, number>();
          rows.forEach((n, idx) => m.set(n.id, idx));
          setFtsRankMap(m);
          setFtsExtraNodes(rows);
          setServerSearching(false);
        }).catch((e) => {
          if (modalTab() !== "search" || query().trim() !== q || searchMode() !== mode) return;
          setServerSearching(false);
          setServerSearchError(e instanceof Error ? e.message : "Server search unavailable; showing local results");
        });
      }, 150);
      return () => {
        if (ftsTimer !== undefined) window.clearTimeout(ftsTimer);
      };
    },
  );

  const [resultsLimit, setResultsLimit] = createSignal(SEARCH_RESULTS_PAGE_SIZE);

  createEffect(
    () => query(),
    () => {
      setResultsLimit(SEARCH_RESULTS_PAGE_SIZE);
    },
  );

  const hits = createMemo(() => {
    if (modalTab() !== "search") return [];
    const effectiveQuery = props.nodes.length > 400 ? debouncedQuery() : query();
    return mergeSearchHitsWithServerFts(
      props.nodes,
      effectiveQuery,
      {
        caseSensitive: caseSensitive(),
        viewFilter: viewFilter(),
        modelFilter: modelFilter(),
      },
      ftsExtraNodes(),
      ftsRankMap(),
      props.onServerSearch ? searchMode() : "fts",
    );
  });

  const visibleHits = createMemo(() => hits().slice(0, resultsLimit()));
  const remainingHitCount = () => Math.max(0, hits().length - visibleHits().length);

  const totalMatchCount = createMemo(() =>
    hits().reduce((acc, h) => acc + h.totalMatches, 0),
  );

  const replacePreview = createMemo(() => {
    if (modalTab() !== "replace") return { plans: [], totalMatches: 0 };
    return previewVaultReplace(props.nodes, {
      query: debouncedQuery(),
      replacement: debouncedReplaceText(),
      caseSensitive: caseSensitive(),
      useRegex: useRegex(),
      wholeWord: wholeWord(),
    });
  });

  const selectedReplacePlans = createMemo(() => {
    const excl = excludedReplaceIds();
    return replacePreview().plans.filter((p) => !excl.has(p.node.id));
  });

  const selectedReplaceMatches = createMemo(() =>
    selectedReplacePlans().reduce((acc, p) => acc + p.matchCount, 0),
  );

  const allVaultTags = createMemo(() => {
    if (modalTab() !== "tags") return [];
    return collectVaultTagUsage(props.nodes);
  });

  const vaultTags = createMemo(() => {
    if (modalTab() !== "tags") return [];
    const all = allVaultTags();
    const q = tagFilter().trim().toLowerCase().replace(/^#/, "");
    return q ? all.filter((t) => t.low.includes(q)) : all;
  });

  function toggleReplacePage(nodeId: number) {
    setExcludedReplaceIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }

  async function applySelectedReplacements() {
    if (!props.onUpdateBody || applyingRefactor()) return;
    const curQuery = query();
    const curRepl = replaceText();
    let plans = selectedReplacePlans();
    if (curQuery !== debouncedQuery() || curRepl !== debouncedReplaceText()) {
      const excl = excludedReplaceIds();
      plans = previewVaultReplace(props.nodes, {
        query: curQuery,
        replacement: curRepl,
        caseSensitive: caseSensitive(),
        useRegex: useRegex(),
        wholeWord: wholeWord(),
      }).plans.filter((p) => !excl.has(p.node.id));
    }
    if (plans.length === 0) return;
    setApplyingRefactor(true);
    try {
      let total = 0;
      const runBatch = async () => {
        for (const p of plans) {
          await props.onUpdateBody!(p.node, p.nextBody);
          total += p.matchCount;
        }
      };
      const label = `Replace "${curQuery}" across ${plans.length} ${plans.length === 1 ? "page" : "pages"}`;
      if (props.onRunHistoryGroup && plans.length > 1) {
        await props.onRunHistoryGroup(label, runBatch);
      } else {
        await runBatch();
      }
      props.onToast?.(
        `Replaced ${total} ${total === 1 ? "match" : "matches"} across ${plans.length} ${plans.length === 1 ? "page" : "pages"}`,
      );
      setExcludedReplaceIds(new Set<number>());
    } finally {
      setApplyingRefactor(false);
    }
  }

  async function applyTagRefactor(oldTag: string, nextTag: string) {
    if ((!props.onUpdateBody && !props.onUpdateProps) || applyingRefactor()) return;
    const edits = planVaultTagRefactor(props.nodes, oldTag, nextTag);
    if (edits.length === 0) {
      setEditingTag(null);
      return;
    }
    setApplyingRefactor(true);
    try {
      const cleanNext = nextTag.trim().replace(/^#/, "");
      const runBatch = async () => {
        for (const ed of edits) {
          if (ed.nextBody !== undefined && props.onUpdateBody) {
            await props.onUpdateBody(ed.node, ed.nextBody);
          }
          if (ed.propPatch && props.onUpdateProps) {
            await props.onUpdateProps(ed.node, ed.propPatch);
          }
        }
      };
      const label = cleanNext
        ? `Rename #${oldTag} → #${cleanNext} across ${edits.length} ${edits.length === 1 ? "page" : "pages"}`
        : `Remove #${oldTag} from ${edits.length} ${edits.length === 1 ? "page" : "pages"}`;
      if (props.onRunHistoryGroup && edits.length > 1) {
        await props.onRunHistoryGroup(label, runBatch);
      } else {
        await runBatch();
      }
      props.onToast?.(
        cleanNext
          ? `Renamed #${oldTag} → #${cleanNext} across ${edits.length} ${edits.length === 1 ? "page" : "pages"}`
          : `Removed #${oldTag} from ${edits.length} ${edits.length === 1 ? "page" : "pages"}`,
      );
      setEditingTag(null);
      setTagRenameDraft("");
    } finally {
      setApplyingRefactor(false);
    }
  }

  onSettled(() => {
    inputEl?.focus();
    inputEl?.select();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        props.onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    const onBmChange = () => setBookmarkedSearches(loadRootBookmarks());
    window.addEventListener(BOOKMARKS_CHANGE_EVENT, onBmChange);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(BOOKMARKS_CHANGE_EVENT, onBmChange);
    };
  });

  function openMatch(node: TrackrNode, m?: SearchMatchLine, inNewTab?: boolean) {
    if (query().trim().length >= 2) {
      setRecentSearches(recordRecentSearch(query()));
    }
    props.onClose();
    if (inNewTab && props.onOpenNodeNewTab) {
      props.onOpenNodeNewTab(node);
    } else {
      props.onOpenNode(node, m?.headingContext);
    }
  }

  function appendChipToken(tok: string) {
    const cur = query().trim();
    const parts = cur ? cur.split(/\s+/) : [];
    const exists = parts.some((p) => p.toLowerCase() === tok.toLowerCase());
    const next = exists
      ? parts.filter((p) => p.toLowerCase() !== tok.toLowerCase()).join(" ")
      : cur
        ? `${cur} ${tok}`
        : tok;
    setQuery(next);
    setActiveHitIdx(0);
    inputEl?.focus();
  }

  function insertOperatorToken(insert: string, caretOffset = 0) {
    const cur = query();
    const needsSpace = cur.length > 0 && !/\s$/.test(cur);
    const next = `${cur}${needsSpace ? " " : ""}${insert}`;
    setQuery(next);
    setActiveHitIdx(0);
    queueMicrotask(() => {
      if (!inputEl) return;
      inputEl.focus();
      const pos = Math.max(0, next.length + caretOffset);
      inputEl.setSelectionRange(pos, pos);
    });
  }

  function toggleNodeCollapsed(nodeId: number) {
    setCollapsedNodeIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }

  const allGroupsCollapsed = createMemo(() => {
    const list = hits();
    if (list.length === 0) return false;
    const collapsed = collapsedNodeIds();
    return list.every((h) => collapsed.has(h.node.id));
  });

  function toggleCollapseAll() {
    if (allGroupsCollapsed()) {
      setCollapsedNodeIds(new Set<number>());
    } else {
      setCollapsedNodeIds(new Set(hits().map((h) => h.node.id)));
    }
  }

  return (
    <div class="modal-backdrop" {...backdropCloser(() => props.onClose())}>
      <div
        ref={dialogRef}
        class="modal gsearch-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Global search"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="gsearch-head">
          <div class="gsearch-mode-bar">
            <div class="segmented">
              <button
                type="button"
                class={modalTab() === "search" ? "active" : ""}
                onClick={() => setModalTab("search")}
              >
                Search
              </button>
              <Show when={canEdit() && props.onUpdateBody}>
                <button
                  type="button"
                  class={modalTab() === "replace" ? "active" : ""}
                  onClick={() => {
                    setModalTab("replace");
                    setExcludedReplaceIds(new Set<number>());
                  }}
                >
                  Find &amp; Replace
                </button>
              </Show>
              <button
                type="button"
                class={modalTab() === "tags" ? "active" : ""}
                onClick={() => setModalTab("tags")}
              >
                Tags
              </button>
            </div>
            <button type="button" class="icon-btn" style="margin-left: auto" title="Close (Esc)" aria-label="Close" onClick={props.onClose}><IconX size={14} /></button>
          </div>

          <Show when={modalTab() === "search"}>
          <div class="gsearch-input-row">
            <span class="gsearch-icon">⌕</span>
            <input
              ref={(el) => {
                inputEl = el;
              }}
              class="gsearch-input"
              value={query()}
              placeholder='Search notes, path:"Work", task-todo:, /regex/i, -exclude…'
              onInput={(e) => {
                hoverGuard.lock();
                setQuery(e.currentTarget.value);
                setActiveHitIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" && hits().length > 0) {
                  e.preventDefault();
                  hoverGuard.lock();
                  setActiveHitIdx((idx) => (idx + 1) % hits().length);
                } else if (e.key === "ArrowUp" && hits().length > 0) {
                  e.preventDefault();
                  hoverGuard.lock();
                  setActiveHitIdx((idx) => (idx - 1 + hits().length) % hits().length);
                } else if (e.key === "Enter") {
                  if (query() !== debouncedQuery()) {
                    if (localTimer !== undefined) window.clearTimeout(localTimer);
                    setDebouncedQuery(query());
                  }
                  const list = hits();
                  if (list.length > 0) {
                    e.preventDefault();
                    const chosen = list[Math.min(activeHitIdx(), list.length - 1)] ?? list[0];
                    openMatch(chosen.node, chosen.matches[0], e.metaKey || e.ctrlKey);
                  }
                }
              }}
            />
            <Show when={props.onSaveSearch && query().trim().length > 0}>
              {(() => {
                const isLegacyBookmarked = () =>
                  bookmarkedSearches().some((b) =>
                    bookmarkMatchesKey(b, { kind: "search", query: query().trim() }),
                  );
                const isInSaved = () =>
                  (props.savedQueries ?? []).some(
                    (q) => q.trim().toLowerCase() === query().trim().toLowerCase(),
                  );
                const isSaved = () => isInSaved() || isLegacyBookmarked();
                return (
                  <button
                    type="button"
                    class={isSaved() ? "ghost-tool active" : "ghost-tool"}
                    title={
                      isSaved()
                        ? "Remove from Saved Searches in the sidebar"
                        : "Save this search to Sidebar Saved Searches"
                    }
                    aria-pressed={isSaved() ? "true" : "false"}
                    onClick={() => {
                      const q = query().trim();
                      if (!q) return;
                      if (isSaved()) {
                        const hadSaved = isInSaved();
                        if (hadSaved) props.onRemoveSavedSearch?.(q);
                        if (isLegacyBookmarked()) {
                          toggleRootBookmark({ kind: "search", query: q, label: q });
                          if (!hadSaved) props.onToast?.(`Removed saved search "${q}"`);
                        }
                      } else {
                        props.onSaveSearch?.(q);
                      }
                    }}
                  >
                    {isSaved() ? "★ Saved" : "☆ Save Search"}
                  </button>
                );
              })()}
            </Show>
            <Show when={props.onServerSearch}>
              <button
                type="button"
                class={searchMode() === "fts" ? "ghost-tool active" : "ghost-tool"}
                title={
                  searchMode() === "fts"
                    ? "Exact match only (click to include fuzzy & similar matches)"
                    : "Fuzzy matching on (click for exact keyword match only)"
                }
                aria-pressed={searchMode() === "fts" ? "true" : "false"}
                onClick={() => {
                  setSearchMode(searchMode() === "fts" ? "hybrid" : "fts");
                  setActiveHitIdx(0);
                }}
              >
                Exact
              </button>
            </Show>
            <button
              type="button"
              class={caseSensitive() ? "ghost-tool active" : "ghost-tool"}
              title="Match case"
              onClick={() => setCaseSensitive(!caseSensitive())}
            >
              Aa
            </button>
          </div>

          <div class="gsearch-filters">
            <div class="segmented">
              <For
                each={
                  [
                    ["all", "All"],
                    ["text", "Text"],
                    ["canvas", "Canvas"],
                    ["collection", "Collection"],
                  ] as const
                }
              >
                {([k, label]) => (
                  <button
                    type="button"
                    class={viewFilter() === k ? "active" : ""}
                    onClick={() => setViewFilter(k)}
                  >
                    {label}
                  </button>
                )}
              </For>
            </div>
            <Show when={props.models.length > 0}>
              <select
                class="input compact"
                style="max-width: 170px"
                value={modelFilter()}
                onChange={(e) => setModelFilter(e.currentTarget.value)}
              >
                <option value="">All models</option>
                <For each={props.models}>
                  {(m) => <option value={m.name}>{m.name}</option>}
                </For>
              </select>
            </Show>
            <button
              type="button"
              class={showOperatorHelp() ? "ghost-tool active" : "ghost-tool"}
              style="font-size: 11.5px; padding: 2px 8px"
              title="Toggle search operators, regex syntax, and quick tags"
              aria-expanded={showOperatorHelp() ? "true" : "false"}
              onClick={() => setShowOperatorHelp((v) => !v)}
            >
              {showOperatorHelp() ? "▾ Syntax & Operators" : "▸ Syntax & Operators"}
            </button>
            <span class="muted" style="margin-left: auto; font-size: 11.5px; display: inline-flex; align-items: center; gap: 6px">
              <Show when={query().trim().length > 0}>
                <span>
                  {serverSearching() && hits().length === 0
                    ? "Searching…"
                    : totalMatchCount() > 0
                      ? `${totalMatchCount()} ${totalMatchCount() === 1 ? "match" : "matches"} in ${hits().length} ${hits().length === 1 ? "page" : "pages"}`
                      : `${hits().length} ${hits().length === 1 ? "page" : "pages"}`}
                </span>
              </Show>
              <Show when={hits().length > 0}>
                <button
                  type="button"
                  class="ghost-tool"
                  style="font-size: 11px; padding: 2px 7px"
                  title={allGroupsCollapsed() ? "Expand all result groups" : "Collapse all result groups"}
                  onClick={toggleCollapseAll}
                >
                  {allGroupsCollapsed() ? "▸ Expand all" : "▾ Collapse all"}
                </button>
              </Show>
            </span>
          </div>

          <Show when={showOperatorHelp()}>
            <div
              class="gsearch-syntax-drawer"
              style="display: flex; flex-direction: column; gap: 7px; padding: 8px 10px; border-radius: 7px; border: 1px solid var(--border); background: var(--subtle-bg, var(--bg))"
            >
              <div
                class="gsearch-chip-strip"
                style="display: flex; align-items: center; gap: 5px; flex-wrap: wrap"
              >
                <span class="muted" style="font-size: 10.5px; letter-spacing: 0.02em; margin-right: 2px">
                  Operators:
                </span>
                <For each={SEARCH_OPERATOR_CHIPS}>
                  {(op) => (
                    <button
                      type="button"
                      class="ghost-pill"
                      style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; padding: 1px 7px"
                      title={op.title}
                      onClick={() => insertOperatorToken(op.insert, op.caretOffset)}
                    >
                      {op.label}
                    </button>
                  )}
                </For>
              </div>
              <div
                style="display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 4px 12px; font-size: 11px; color: var(--muted)"
              >
                <div><code>path:"Work/2026"</code> — ancestor or path match</div>
                <div><code>task:</code> / <code>task-todo:</code> / <code>task-done:</code> — tasks</div>
                <div><code>/pattern/i</code> — regex in title, props &amp; body</div>
                <div><code>-word</code> · <code>-#tag</code> · <code>-path:</code> — exclude</div>
                <div><code>#tag</code> · <code>tag:name</code> — filter by tag</div>
                <div><code>model:Name</code> · <code>status:done</code> · <code>"phrase"</code></div>
              </div>
              <Show when={topTags().length > 0}>
                <div class="gsearch-chip-strip" style="display: flex; align-items: center; gap: 5px; flex-wrap: wrap">
                  <span class="muted" style="font-size: 10.5px; letter-spacing: 0.02em; margin-right: 2px">
                    Tags:
                  </span>
                  <For each={topTags()}>
                    {(tag) => {
                      const active = () =>
                        query().toLowerCase().split(/\s+/).includes(`#${tag}`);
                      return (
                        <button
                          type="button"
                          class={active() ? "ghost-pill active" : "ghost-pill"}
                          onClick={() => appendChipToken(`#${tag}`)}
                        >
                          #{tag}
                        </button>
                      );
                    }}
                  </For>
                </div>
              </Show>
            </div>
          </Show>

          <Show when={parsedQuery().regexErrors.length > 0}>
            <div role="status" style="font-size: 11.5px; color: var(--danger)">
              Invalid regular expression: <code>{parsedQuery().regexErrors[0]}</code>
            </div>
          </Show>
          </Show>

          <Show when={modalTab() === "replace"}>
            <div class="gsearch-replace-controls">
              <div class="gsearch-input-row">
                <span class="gsearch-icon">⌕</span>
                <input
                  ref={(el) => {
                    replaceFindEl = el;
                  }}
                  class="gsearch-input"
                  value={query()}
                  placeholder="Find text across all page bodies…"
                  onInput={(e) => {
                    setQuery(e.currentTarget.value);
                    setExcludedReplaceIds(new Set<number>());
                  }}
                />
                <button
                  type="button"
                  class={caseSensitive() ? "ghost-tool active" : "ghost-tool"}
                  title="Match case"
                  onClick={() => setCaseSensitive(!caseSensitive())}
                >
                  Aa
                </button>
                <button
                  type="button"
                  class={wholeWord() ? "ghost-tool active" : "ghost-tool"}
                  title="Whole word"
                  onClick={() => setWholeWord(!wholeWord())}
                >
                  \b
                </button>
                <button
                  type="button"
                  class={useRegex() ? "ghost-tool active" : "ghost-tool"}
                  title="Regular expression"
                  onClick={() => setUseRegex(!useRegex())}
                >
                  .*
                </button>
              </div>
              <div class="gsearch-input-row" style="margin-top: 6px">
                <span class="gsearch-icon">⇄</span>
                <input
                  class="gsearch-input"
                  value={replaceText()}
                  placeholder="Replace with… (leave blank to delete matches)"
                  onInput={(e) => setReplaceText(e.currentTarget.value)}
                />
                <button
                  type="button"
                  class="btn primary compact"
                  disabled={selectedReplacePlans().length === 0 || applyingRefactor()}
                  onClick={() => void applySelectedReplacements()}
                >
                  {applyingRefactor()
                    ? "Replacing…"
                    : `Replace ${selectedReplaceMatches()} in ${selectedReplacePlans().length}`}
                </button>
              </div>
              <Show when={replacePreview().plans.length > 0}>
                <div class="row" style="justify-content: space-between; align-items: center; margin-top: 6px; font-size: 11.5px">
                  <span class="muted">
                    {selectedReplacePlans().length} of {replacePreview().plans.length}{" "}
                    {replacePreview().plans.length === 1 ? "page" : "pages"} selected ({selectedReplaceMatches()}{" "}
                    {selectedReplaceMatches() === 1 ? "match" : "matches"})
                  </span>
                  <div class="row" style="gap: 4px">
                    <button
                      type="button"
                      class="ghost-tool"
                      style="font-size: 11px; padding: 2px 6px"
                      onClick={() => setExcludedReplaceIds(new Set<number>())}
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      class="ghost-tool"
                      style="font-size: 11px; padding: 2px 6px"
                      onClick={() =>
                        setExcludedReplaceIds(new Set(replacePreview().plans.map((p) => p.node.id)))
                      }
                    >
                      Deselect all
                    </button>
                  </div>
                </div>
              </Show>
              <Show when={replacePreview().error && query().length > 0}>
                <div class="muted" style="font-size: 11.5px; color: var(--danger); margin-top: 4px">
                  {replacePreview().error}
                </div>
              </Show>
            </div>
          </Show>

          <Show when={modalTab() === "tags"}>
            <div class="gsearch-input-row">
              <span class="gsearch-icon">#</span>
              <input
                class="gsearch-input"
                value={tagFilter()}
                placeholder="Filter tags across all pages & properties…"
                onInput={(e) => setTagFilter(e.currentTarget.value)}
              />
              <span class="muted" style="font-size: 11.5px; white-space: nowrap">
                {vaultTags().length} {vaultTags().length === 1 ? "tag" : "tags"}
              </span>
            </div>
          </Show>
        </div>

        <Show when={modalTab() === "search" && serverSearchError()}>
          {(err) => (
            <div class="muted" role="status" style="padding: 4px 14px; font-size: 11.5px; color: var(--danger)">
              Server search error ({err()}) — showing local results
            </div>
          )}
        </Show>

        <Show when={modalTab() === "search"}>
        <div class={query().trim().length > 0 ? "gsearch-split-body" : undefined}>
        <div class="gsearch-results" ref={resultsEl}>
          <Show
            when={query().trim().length > 0}
            fallback={
              <div class="gsearch-empty muted">
                <Show when={recentSearches().length > 0}>
                  <div class="gsearch-recent-wrap">
                    <div class="gsearch-recent-head">
                      <span>Recent searches</span>
                      <button
                        type="button"
                        class="ghost-tool"
                        style="font-size: 11px"
                        onClick={() => {
                          clearRecentSearches();
                          setRecentSearches([]);
                        }}
                      >
                        Clear
                      </button>
                    </div>
                    <div class="gsearch-chip-strip">
                      <For each={recentSearches()}>
                        {(rq) => (
                          <button
                            type="button"
                            class="ghost-pill"
                            onClick={() => {
                              setQuery(rq);
                              setActiveHitIdx(0);
                              inputEl?.focus();
                            }}
                          >
                            ⌕ {rq}
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>
                <div>
                  Instant search across every title, property, tag, and note line.
                </div>
                <div style="margin-top: 6px; font-size: 11.5px">
                  Operators: <code>path:Folder</code> · <code>task-todo:</code> · <code>task-done:</code> · <code>/regex/i</code> · <code>-exclude</code> · <code>#tag</code> · <code>"exact phrase"</code> · ↑/↓ + Enter
                </div>
              </div>
            }
          >
            <Show
              when={hits().length > 0}
              fallback={
                <div class="gsearch-empty muted">
                  {serverSearching()
                    ? "Searching…"
                    : `No matches found for "${query().trim()}".`}
                </div>
              }
            >
              <For each={visibleHits()}>
                {(hit, hitIdx) => {
                  const isCollapsed = () => collapsedNodeIds().has(hit.node.id);
                  return (
                    <div
                      class={activeHitIdx() === hitIdx() ? "gsearch-group active" : "gsearch-group"}
                      onMouseMove={(e) => hoverGuard.onMove(e, () => setActiveHitIdx(hitIdx()))}
                    >
                      <div
                        class="gsearch-group-head"
                        style={
                          isCollapsed()
                            ? "padding: 0; gap: 0; border-bottom: none"
                            : "padding: 0; gap: 0"
                        }
                      >
                        <button
                          type="button"
                          aria-label={isCollapsed() ? `Expand matches in ${hit.node.title}` : `Collapse matches in ${hit.node.title}`}
                          aria-expanded={isCollapsed() ? "false" : "true"}
                          title={isCollapsed() ? "Expand matches" : "Collapse matches"}
                          style="display: inline-flex; align-items: center; justify-content: center; width: 26px; align-self: stretch; flex-shrink: 0; background: transparent; border: none; color: var(--muted); cursor: pointer; font-size: 11px; padding: 0"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleNodeCollapsed(hit.node.id);
                          }}
                        >
                          {isCollapsed() ? "▸" : "▾"}
                        </button>
                        <button
                          type="button"
                          style="display: flex; align-items: center; gap: 7px; flex: 1; min-width: 0; padding: 7px 10px 7px 2px; background: transparent; border: none; color: inherit; font: inherit; text-align: left; cursor: pointer"
                          onClick={(e) => openMatch(hit.node, hit.matches[0], e.metaKey || e.ctrlKey)}
                        >
                          <span class="gsearch-node-icon">
                            {pageIcon(hit.node)}
                          </span>
                          <span class="gsearch-node-title">{hit.node.title}</span>
                          <Show when={hit.breadcrumb}>
                            <span class="gsearch-breadcrumb">{hit.breadcrumb}</span>
                          </Show>
                          <Show
                            when={hit.semanticMatch}
                            fallback={<span class="gsearch-count-badge">{hit.totalMatches}</span>}
                          >
                            <span
                              class="gsearch-semantic-badge"
                              title="Matched by fuzzy & similar-word similarity"
                            >
                              Similar
                            </span>
                          </Show>
                        </button>
                      </div>

                      <Show when={!isCollapsed()}>
                        <div class="gsearch-match-list">
                          <For each={hit.matches}>
                            {(m) => (
                              <button
                                type="button"
                                class="gsearch-match-row"
                                onClick={(e) => openMatch(hit.node, m, e.metaKey || e.ctrlKey)}
                              >
                                <span class="gsearch-match-loc">
                                  {m.kind === "title"
                                    ? "title"
                                    : m.kind === "prop"
                                      ? m.propKey
                                      : `L${m.lineNum}`}
                                </span>
                                <HighlightedSnippet
                                  text={m.text}
                                  start={m.matchStart}
                                  end={m.matchEnd}
                                  ranges={m.ranges}
                                />
                                <Show when={m.headingContext}>
                                  <span class="gsearch-heading-ctx">§ {m.headingContext}</span>
                                </Show>
                              </button>
                            )}
                          </For>
                        </div>
                      </Show>
                    </div>
                  );
                }}
              </For>
              <Show when={remainingHitCount() > 0}>
                <div style="padding: 10px 12px; text-align: center">
                  <button
                    type="button"
                    class="btn compact"
                    onClick={() => setResultsLimit((n) => n + SEARCH_RESULTS_PAGE_SIZE)}
                  >
                    Show more results ({remainingHitCount()} remaining)
                  </button>
                </div>
              </Show>
            </Show>
          </Show>
        </div>
        <Show when={query().trim().length > 0}>
          {(() => {
            const activeHit = () => hits()[activeHitIdx()] ?? hits()[0] ?? null;
            const liveHitNode = () => {
              const h = activeHit();
              if (!h) return null;
              return props.nodes.find((n) => n.id === h.node.id) ?? h.node;
            };
            return (
              <NodePreviewPane
                node={liveHitNode()}
                allNodes={props.nodes}
                heading={activeHit()?.matches[0]?.headingContext ?? null}
                onHydrateNode={props.onHydrateNode}
                onOpenNode={(n) => {
                  props.onOpenNode(n);
                  props.onClose();
                }}
                onOpenNodeNewTab={
                  props.onOpenNodeNewTab
                    ? (n) => {
                        props.onOpenNodeNewTab!(n);
                        props.onClose();
                      }
                    : undefined
                }
                onOpenNodeInSplit={
                  props.onOpenNodeInSplit
                    ? (n) => {
                        props.onOpenNodeInSplit!(n);
                        props.onClose();
                      }
                    : undefined
                }
              />
            );
          })()}
        </Show>
        </div>
        </Show>

        <Show when={modalTab() === "replace"}>
          <div class="gsearch-results">
            <Show
              when={query().length > 0 && replacePreview().plans.length > 0}
              fallback={
                <div class="gsearch-empty muted">
                  {query().length === 0
                    ? "Enter a search string or regex above to preview vault-wide replacements across every note."
                    : replacePreview().error || `No body matches found for "${query()}".`}
                </div>
              }
            >
              <For each={replacePreview().plans}>
                {(plan) => {
                  const included = () => !excludedReplaceIds().has(plan.node.id);
                  return (
                    <div class="gsearch-group">
                      <div class="gsearch-group-head" style="cursor: default">
                        <input
                          type="checkbox"
                          checked={included()}
                          onChange={() => toggleReplacePage(plan.node.id)}
                          title="Include this page in replacement"
                        />
                        <span class="gsearch-node-icon">{pageIcon(plan.node)}</span>
                        <button
                          type="button"
                          class="gsearch-node-title"
                          style="background: none; border: 0; color: inherit; cursor: pointer; text-align: left; padding: 0"
                          onClick={() => openMatch(plan.node)}
                        >
                          {plan.node.title}
                        </button>
                        <span class="gsearch-count-badge">{plan.matchCount}</span>
                      </div>
                      <div class="gsearch-match-list">
                        <For each={plan.previews}>
                          {(pv) => (
                            <div class="gsearch-replace-diff">
                              <span class="gsearch-match-loc">L{pv.lineNum}</span>
                              <div class="gsearch-replace-lines">
                                <div class="gsearch-replace-before">− {pv.before}</div>
                                <div class="gsearch-replace-after">+ {pv.after}</div>
                              </div>
                            </div>
                          )}
                        </For>
                      </div>
                    </div>
                  );
                }}
              </For>
              <Show when={remainingHitCount() > 0}>
                <div style="padding: 10px 12px; text-align: center">
                  <button
                    type="button"
                    class="btn compact"
                    onClick={() => setResultsLimit((n) => n + SEARCH_RESULTS_PAGE_SIZE)}
                  >
                    Show more results ({remainingHitCount()} remaining)
                  </button>
                </div>
              </Show>
            </Show>
          </div>
        </Show>

        <Show when={modalTab() === "tags"}>
          <div class="gsearch-results">
            <Show
              when={vaultTags().length > 0}
              fallback={
                <div class="gsearch-empty muted">
                  No tags found yet. Add inline <code>#tags</code> in notes or values in a <code>Tags</code> property.
                </div>
              }
            >
              <div class="gsearch-tag-list">
                <For each={vaultTags()}>
                  {(t) => {
                    const isEditing = () => editingTag() === t.tag;
                    return (
                      <div class="gsearch-tag-row">
                        <button
                          type="button"
                          class="gsearch-tag-name"
                          title="Search pages with this tag"
                          onClick={() => {
                            setQuery(`#${t.tag}`);
                            setModalTab("search");
                          }}
                        >
                          <span class="ghost-pill">#{t.tag}</span>
                          <span class="muted" style="font-size: 11.5px">
                            {t.pageCount} {t.pageCount === 1 ? "page" : "pages"}
                            <Show when={t.inlineCount > 0 && t.propCount > 0}>
                              {" "}({t.inlineCount} inline · {t.propCount} prop)
                            </Show>
                          </span>
                        </button>
                        <Show
                          when={isEditing()}
                          fallback={
                            <Show when={canEdit() && (props.onUpdateBody || props.onUpdateProps)}>
                              <div class="gsearch-tag-actions">
                                <button
                                  type="button"
                                  class="ghost-tool"
                                  title="Rename or merge this tag across the vault"
                                  onClick={() => {
                                    setEditingTag(t.tag);
                                    setTagRenameDraft(t.tag);
                                  }}
                                >
                                  Rename / Merge
                                </button>
                                <button
                                  type="button"
                                  class="ghost-tool danger-hover"
                                  title="Remove this tag from all pages"
                                  disabled={applyingRefactor()}
                                  onClick={() => void applyTagRefactor(t.tag, "")}
                                >
                                  Remove
                                </button>
                              </div>
                            </Show>
                          }
                        >
                          <form
                            class="gsearch-tag-rename-form"
                            onSubmit={(e) => {
                              e.preventDefault();
                              const next = tagRenameDraft().trim().replace(/^#/, "");
                              if (!next) return;
                              void applyTagRefactor(t.tag, next);
                            }}
                          >
                            <input
                              type="text"
                              class="input compact"
                              value={tagRenameDraft()}
                              placeholder="New tag name…"
                              autofocus
                              onInput={(e) => setTagRenameDraft(e.currentTarget.value)}
                            />
                            <button
                              type="submit"
                              class="btn primary compact"
                              disabled={!tagRenameDraft().trim() || applyingRefactor()}
                            >
                              Apply
                            </button>
                            <button
                              type="button"
                              class="btn compact"
                              onClick={() => setEditingTag(null)}
                            >
                              Cancel
                            </button>
                          </form>
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>
        </Show>
      </div>
    </div>
  );
}
