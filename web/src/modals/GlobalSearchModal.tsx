import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { Model, PropValue, TrackrNode } from "../api";
import { canEdit } from "../app/access";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import {
  clearRecentSearches,
  getSearchIndex,
  loadRecentSearches,
  recordRecentSearch,
  searchWorkspaceMatches,
  type SearchMatchLine,
} from "../searchEngine";
import {
  collectVaultTagUsage,
  planVaultTagRefactor,
  previewVaultReplace,
} from "../vaultRefactor";
import { pageIcon, type PageView } from "../pageView";
import { NodePreviewPane } from "../NodePreviewPane";

export interface GlobalSearchModalProps {
  nodes: TrackrNode[];
  models: Model[];
  initialQuery?: string;
  initialTab?: "search" | "replace" | "tags";
  savedQueries?: string[];
  onSaveSearch?: (query: string) => void;
  onServerSearch?: (query: string) => Promise<TrackrNode[]>;
  onUpdateBody?: (node: TrackrNode, nextBody: string) => Promise<void> | void;
  onUpdateProps?: (node: TrackrNode, patch: Record<string, PropValue>) => Promise<void> | void;
  onToast?: (msg: string) => void;
  onClose: () => void;
  onOpenNode: (node: TrackrNode, headingContext?: string) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenNodeInSplit?: (node: TrackrNode) => void;
  onHydrateNode?: (nodeId: number) => void;
}

function HighlightedSnippet(props: { text: string; start: number; end: number }) {
  const before = () => props.text.slice(0, Math.max(0, props.start));
  const hit = () =>
    props.text.slice(Math.max(0, props.start), Math.max(props.start, props.end));
  const after = () => props.text.slice(Math.max(props.start, props.end));
  return (
    <span class="gsearch-snippet">
      <span>{before()}</span>
      <mark class="gsearch-mark">{hit()}</mark>
      <span>{after()}</span>
    </span>
  );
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
  const [debouncedQuery, setDebouncedQuery] = createSignal(props.initialQuery ?? "");
  const [ftsRankMap, setFtsRankMap] = createSignal<Map<number, number>>(new Map());
  const [ftsExtraNodes, setFtsExtraNodes] = createSignal<TrackrNode[]>([]);
  const [serverSearchError, setServerSearchError] = createSignal("");
  let ftsTimer: number | undefined;
  let localTimer: number | undefined;
  const topTags = createMemo(() => getSearchIndex(props.nodes).topTags.slice(0, 8));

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
      }, 75);
      return () => {
        if (localTimer !== undefined) window.clearTimeout(localTimer);
      };
    },
  );

  createEffect(
    () => query().trim(),
    (q) => {
      if (ftsTimer !== undefined) window.clearTimeout(ftsTimer);
      if (!props.onServerSearch || q.length < 2) {
        setFtsRankMap(new Map());
        setFtsExtraNodes([]);
        setServerSearchError("");
        return;
      }
      ftsTimer = window.setTimeout(() => {
        setServerSearchError("");
        void props.onServerSearch?.(q).then((rows) => {
          if (query().trim() !== q) return;
          const m = new Map<number, number>();
          rows.forEach((n, idx) => m.set(n.id, idx));
          setFtsRankMap(m);
          setFtsExtraNodes(rows);
        }).catch((e) => {
          if (query().trim() !== q) return;
          setServerSearchError(e instanceof Error ? e.message : "Server search unavailable; showing local results");
        });
      }, 140);
      return () => {
        if (ftsTimer !== undefined) window.clearTimeout(ftsTimer);
      };
    },
  );

  const hits = createMemo(() => {
    const extra = ftsExtraNodes();
    let searchNodes = props.nodes;
    if (extra.length > 0 && props.nodes.some((n) => n.body_omitted)) {
      const byId = new Map(extra.map((n) => [n.id, n]));
      searchNodes = props.nodes.map((n) => (n.body_omitted && byId.has(n.id) ? byId.get(n.id)! : n));
    }
    const local = searchWorkspaceMatches(searchNodes, debouncedQuery(), {
      caseSensitive: caseSensitive(),
      viewFilter: viewFilter(),
      modelFilter: modelFilter(),
    });
    const ranks = ftsRankMap();
    if (ranks.size === 0) return local;
    return [...local].sort((a, b) => {
      const ra = ranks.get(a.node.id) ?? 9999;
      const rb = ranks.get(b.node.id) ?? 9999;
      return ra - rb;
    });
  });

  const totalMatchCount = createMemo(() =>
    hits().reduce((acc, h) => acc + h.totalMatches, 0),
  );

  const replacePreview = createMemo(() => {
    if (modalTab() !== "replace") return { plans: [], totalMatches: 0 };
    return previewVaultReplace(props.nodes, {
      query: query(),
      replacement: replaceText(),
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

  const vaultTags = createMemo(() => {
    if (modalTab() !== "tags") return [];
    const all = collectVaultTagUsage(props.nodes);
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
    const plans = selectedReplacePlans();
    if (plans.length === 0 || !props.onUpdateBody || applyingRefactor()) return;
    setApplyingRefactor(true);
    try {
      let total = 0;
      for (const p of plans) {
        await props.onUpdateBody(p.node, p.nextBody);
        total += p.matchCount;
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
      for (const ed of edits) {
        if (ed.nextBody !== undefined && props.onUpdateBody) {
          await props.onUpdateBody(ed.node, ed.nextBody);
        }
        if (ed.propPatch && props.onUpdateProps) {
          await props.onUpdateProps(ed.node, ed.propPatch);
        }
      }
      const cleanNext = nextTag.trim().replace(/^#/, "");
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
    return () => window.removeEventListener("keydown", onKey);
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
            <button type="button" class="icon-btn" style="margin-left: auto" title="Close (Esc)" aria-label="Close" onClick={props.onClose}>
              ×
            </button>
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
              placeholder="Search titles, notes, #tag, model:Name, status:done…"
              onInput={(e) => {
                setQuery(e.currentTarget.value);
                setActiveHitIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" && hits().length > 0) {
                  e.preventDefault();
                  setActiveHitIdx((idx) => (idx + 1) % hits().length);
                } else if (e.key === "ArrowUp" && hits().length > 0) {
                  e.preventDefault();
                  setActiveHitIdx((idx) => (idx - 1 + hits().length) % hits().length);
                } else if (e.key === "Enter" && hits().length > 0) {
                  e.preventDefault();
                  const chosen = hits()[Math.min(activeHitIdx(), hits().length - 1)] ?? hits()[0];
                  openMatch(chosen.node, chosen.matches[0], e.metaKey || e.ctrlKey);
                }
              }}
            />
            <Show when={props.onSaveSearch && query().trim().length > 0}>
              {(() => {
                const isSaved = () =>
                  (props.savedQueries ?? []).some(
                    (q) => q.toLowerCase() === query().trim().toLowerCase(),
                  );
                return (
                  <button
                    type="button"
                    class={isSaved() ? "ghost-tool active" : "ghost-tool"}
                    title="Pin this search to the sidebar"
                    onClick={() => props.onSaveSearch?.(query().trim())}
                  >
                    {isSaved() ? "★ Saved" : "☆ Save"}
                  </button>
                );
              })()}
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
            <span class="muted" style="margin-left: auto; font-size: 11.5px">
              <Show when={query().trim().length > 0}>
                {totalMatchCount()} {totalMatchCount() === 1 ? "match" : "matches"} in{" "}
                {hits().length} {hits().length === 1 ? "page" : "pages"}
              </Show>
            </span>
          </div>

          <Show when={topTags().length > 0}>
            <div class="gsearch-chip-strip">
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
                  Filters: <code>#tag</code> · <code>model:Name</code> · <code>status:done</code> · <code>"exact phrase"</code> · ↑/↓ + Enter
                </div>
              </div>
            }
          >
            <Show
              when={hits().length > 0}
              fallback={
                <div class="gsearch-empty muted">
                  No matches found for "{query().trim()}".
                </div>
              }
            >
              <For each={hits()}>
                {(hit, hitIdx) => (
                  <div
                    class={activeHitIdx() === hitIdx() ? "gsearch-group active" : "gsearch-group"}
                    onMouseEnter={() => setActiveHitIdx(hitIdx())}
                  >
                    <button
                      type="button"
                      class="gsearch-group-head"
                      onClick={(e) => openMatch(hit.node, hit.matches[0], e.metaKey || e.ctrlKey)}
                    >
                      <span class="gsearch-node-icon">
                        {pageIcon(hit.node)}
                      </span>
                      <span class="gsearch-node-title">{hit.node.title}</span>
                      <Show when={hit.breadcrumb}>
                        <span class="gsearch-breadcrumb">{hit.breadcrumb}</span>
                      </Show>
                      <span class="gsearch-count-badge">{hit.totalMatches}</span>
                    </button>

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
                            />
                            <Show when={m.headingContext}>
                              <span class="gsearch-heading-ctx">§ {m.headingContext}</span>
                            </Show>
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                )}
              </For>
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
