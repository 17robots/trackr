import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { Model, TrackrNode } from "../api";
import { searchWorkspaceMatches, type SearchMatchLine } from "../searchEngine";

export interface GlobalSearchModalProps {
  nodes: TrackrNode[];
  models: Model[];
  initialQuery?: string;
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
  const [query, setQuery] = createSignal(props.initialQuery ?? "");
  const [caseSensitive, setCaseSensitive] = createSignal(false);
  const [kindFilter, setKindFilter] = createSignal<"all" | "container" | "doc" | "item">("all");
  const [modelFilter, setModelFilter] = createSignal("");
  const [ftsRankMap, setFtsRankMap] = createSignal<Map<number, number>>(new Map());
  let ftsTimer: number | undefined;

  createEffect(
    () => query().trim(),
    (q) => {
      if (ftsTimer !== undefined) window.clearTimeout(ftsTimer);
      if (!props.onServerSearch || q.length < 2) {
        setFtsRankMap(new Map());
        return;
      }
      ftsTimer = window.setTimeout(() => {
        void props.onServerSearch?.(q).then((rows) => {
          if (query().trim() !== q) return;
          const m = new Map<number, number>();
          rows.forEach((n, idx) => m.set(n.id, idx));
          setFtsRankMap(m);
        }).catch(() => {});
      }, 140);
      return () => {
        if (ftsTimer !== undefined) window.clearTimeout(ftsTimer);
      };
    },
  );

  const hits = createMemo(() => {
    const local = searchWorkspaceMatches(props.nodes, query(), {
      caseSensitive: caseSensitive(),
      kindFilter: kindFilter(),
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
    props.onClose();
    if (inNewTab && props.onOpenNodeNewTab) {
      props.onOpenNodeNewTab(node);
    } else {
      props.onOpenNode(node, m?.headingContext);
    }
  }

  return (
    <div
      class="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div class="modal gsearch-modal" onClick={(e) => e.stopPropagation()}>
        <div class="gsearch-head">
          <div class="gsearch-input-row">
            <span class="gsearch-icon">⌕</span>
            <input
              ref={(el) => {
                inputEl = el;
              }}
              class="gsearch-input"
              value={query()}
              placeholder="Search across all titles, properties, and notes…"
              onInput={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && hits().length > 0) {
                  e.preventDefault();
                  const first = hits()[0];
                  openMatch(first.node, first.matches[0], e.metaKey || e.ctrlKey);
                }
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
            <button type="button" class="icon-btn" title="Close (Esc)" onClick={props.onClose}>
              ×
            </button>
          </div>

          <div class="gsearch-filters">
            <div class="segmented">
              <For
                each={
                  [
                    ["all", "All"],
                    ["doc", "Docs"],
                    ["item", "Items"],
                    ["container", "Spaces"],
                  ] as const
                }
              >
                {([k, label]) => (
                  <button
                    type="button"
                    class={kindFilter() === k ? "active" : ""}
                    onClick={() => setKindFilter(k)}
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
        </div>

        <div class="gsearch-results">
          <Show
            when={query().trim().length > 0}
            fallback={
              <div class="gsearch-empty muted">
                Type to search full text across every page, property, and note in your workspace.
                <div style="margin-top: 6px; font-size: 11.5px">
                  Tip: Click any matching line to open that page · ⌘/Ctrl-click opens in a new tab.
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
                {(hit) => (
                  <div class="gsearch-group">
                    <button
                      type="button"
                      class="gsearch-group-head"
                      onClick={(e) => openMatch(hit.node, hit.matches[0], e.metaKey || e.ctrlKey)}
                    >
                      <span class="gsearch-node-icon">
                        {hit.node.kind === "container"
                          ? "▣"
                          : hit.node.body_md.trim()
                            ? "¶"
                            : "•"}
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
