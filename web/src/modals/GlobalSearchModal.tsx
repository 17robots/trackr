import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { Model, TrackrNode } from "../api";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import {
  clearRecentSearches,
  getSearchIndex,
  loadRecentSearches,
  recordRecentSearch,
  searchWorkspaceMatches,
  type SearchMatchLine,
} from "../searchEngine";
import { pageIcon, type PageView } from "../pageView";

export interface GlobalSearchModalProps {
  nodes: TrackrNode[];
  models: Model[];
  initialQuery?: string;
  savedQueries?: string[];
  onSaveSearch?: (query: string) => void;
  onServerSearch?: (query: string) => Promise<TrackrNode[]>;
  onClose: () => void;
  onOpenNode: (node: TrackrNode, headingContext?: string) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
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
  let dialogRef: HTMLDivElement | undefined;
  let resultsEl: HTMLDivElement | undefined;
  const [query, setQuery] = createSignal(props.initialQuery ?? "");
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

  useDialogA11y(() => dialogRef, { initialFocus: () => inputEl });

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
            <button type="button" class="icon-btn" title="Close (Esc)" aria-label="Close" onClick={props.onClose}>
              ×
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
        </div>

        <Show when={serverSearchError()}>
          {(err) => (
            <div class="muted" role="status" style="padding: 4px 14px; font-size: 11.5px; color: var(--danger)">
              Server search error ({err()}) — showing local results
            </div>
          )}
        </Show>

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
                  <div class={activeHitIdx() === hitIdx() ? "gsearch-group active" : "gsearch-group"}>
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
      </div>
    </div>
  );
}
