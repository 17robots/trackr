import { createMemo, createSignal, For, Show } from "solid-js";
import { isTemplateNode, isTrashedNode, type TrackrNode } from "./api";
import { pageIcon } from "./pageView";
import { fuzzyMatch } from "./paletteHelpers";
import { createPointerHoverGuard } from "./pointerHoverGuard";

export interface EmptyTabViewProps {
  allNodes?: TrackrNode[];
  pinnedNodes?: TrackrNode[];
  recentNodes: TrackrNode[];
  rootPages: TrackrNode[];
  nodeIconOf: (node: TrackrNode, fallback: string) => string;
  onOpenNode: (node: TrackrNode, inNewTab?: boolean) => void;
  onCreatePageWithTitle?: (title: string, inNewTab?: boolean) => void;
  onOpenQuickOpen: () => void;
  onOpenQuickCapture?: () => void;
  onNewPage: () => void;
  onNewCollectionPage?: () => void;
  onNewCanvasPage?: () => void;
  onOpenPlayground?: () => void;
  onOpenNewPageModal: () => void;
  onOpenDailyNote?: () => void;
  onOpenGraph: () => void;
}

export function EmptyTabView(props: EmptyTabViewProps) {
  const [query, setQuery] = createSignal("");
  const [activeIdx, setActiveIdx] = createSignal(0);
  const hoverGuard = createPointerHoverGuard();

  const searchableNodes = createMemo(() => {
    const src = props.allNodes ?? [...(props.pinnedNodes ?? []), ...props.recentNodes, ...props.rootPages];
    const seen = new Set<number>();
    const out: TrackrNode[] = [];
    for (const n of src) {
      if (seen.has(n.id) || isTemplateNode(n) || isTrashedNode(n)) continue;
      seen.add(n.id);
      out.push(n);
    }
    return out;
  });

  const quickHits = createMemo(() => {
    const q = query().trim();
    if (!q) return [];
    const scored: { node: TrackrNode; score: number }[] = [];
    for (const n of searchableNodes()) {
      const m = fuzzyMatch(q, n.title || "Untitled");
      if (m) scored.push({ node: n, score: m.score });
    }
    scored.sort((a, b) => b.score - a.score || a.node.title.localeCompare(b.node.title));
    return scored.slice(0, 8).map((s) => s.node);
  });

  const hasExactHit = createMemo(() => {
    const q = query().trim().toLowerCase();
    if (!q) return false;
    return quickHits().some((n) => n.title.trim().toLowerCase() === q);
  });

  const canCreateInline = () => Boolean(props.onCreatePageWithTitle && query().trim() && !hasExactHit());
  const totalResults = () => quickHits().length + (canCreateInline() ? 1 : 0);

  const handleNodeClick = (n: TrackrNode, e: MouseEvent) => {
    props.onOpenNode(n, e.metaKey || e.ctrlKey);
  };

  function runSelected(inNewTab: boolean) {
    const hits = quickHits();
    const idx = activeIdx();
    if (idx < hits.length) {
      const target = hits[idx];
      if (target) props.onOpenNode(target, inNewTab);
      return;
    }
    const q = query().trim();
    if (q && props.onCreatePageWithTitle) {
      props.onCreatePageWithTitle(q, inNewTab);
    }
  }

  return (
    <div class="empty-tab-view">
      <div class="empty-tab-inner">
        <div class="empty-tab-hero">
          <div class="empty-tab-title">Start writing</div>
          <div class="empty-tab-subtitle">
            Plain Markdown when you want focus. Collections, Models, and Automations when you want structure.
          </div>
        </div>

        <div class="empty-tab-search-wrap">
          <div class="empty-tab-search-box">
            <span class="empty-tab-search-icon">⌕</span>
            <input
              type="text"
              class="empty-tab-search-input"
              placeholder="Jump to a page or type a title to create…"
              aria-label="Jump to or create a page"
              value={query()}
              ref={(el) => {
                queueMicrotask(() => {
                  if (!el.isConnected) return;
                  if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;
                  el.focus();
                });
              }}
              onInput={(e) => {
                hoverGuard.lock();
                setQuery(e.currentTarget.value);
                setActiveIdx(0);
              }}
              onKeyDown={(e) => {
                const mod = e.metaKey || e.ctrlKey;
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  if (query()) {
                    setQuery("");
                    setActiveIdx(0);
                  } else {
                    e.currentTarget.blur();
                  }
                  return;
                }
                if (mod && !e.altKey && (e.key.toLowerCase() === "n" || e.code === "KeyN") && query().trim() && props.onCreatePageWithTitle) {
                  e.preventDefault();
                  e.stopPropagation();
                  props.onCreatePageWithTitle(query().trim(), e.shiftKey);
                  return;
                }
                const count = totalResults();
                if (e.key === "ArrowDown" && count > 0) {
                  e.preventDefault();
                  hoverGuard.lock();
                  setActiveIdx((activeIdx() + 1) % count);
                  return;
                }
                if (e.key === "ArrowUp" && count > 0) {
                  e.preventDefault();
                  hoverGuard.lock();
                  setActiveIdx((activeIdx() - 1 + count) % count);
                  return;
                }
                if (e.key === "Enter" && query().trim()) {
                  e.preventDefault();
                  runSelected(mod);
                }
              }}
            />
            <Show when={query()}>
              <button
                type="button"
                class="empty-tab-search-clear"
                title="Clear (Esc)"
                aria-label="Clear search"
                onClick={() => {
                  setQuery("");
                  setActiveIdx(0);
                }}
              >
                ×
              </button>
            </Show>
          </div>
          <Show when={query().trim().length > 0}>
            <div class="empty-tab-search-results" role="listbox">
              <For each={quickHits()}>
                {(n, idx) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected={activeIdx() === idx() ? "true" : "false"}
                    class={activeIdx() === idx() ? "empty-tab-search-item active" : "empty-tab-search-item"}
                    onMouseMove={(e) => hoverGuard.onMove(e, () => setActiveIdx(idx()))}
                    onClick={(e) => handleNodeClick(n, e)}
                  >
                    <span class="empty-tab-link-icon">{props.nodeIconOf(n, pageIcon(n))}</span>
                    <span class="empty-tab-link-title">{n.title}</span>
                    <span class="muted" style="font-size: 11px; margin-left: auto">↵ Open</span>
                  </button>
                )}
              </For>
              <Show when={canCreateInline()}>
                <button
                  type="button"
                  role="option"
                  aria-selected={activeIdx() === quickHits().length ? "true" : "false"}
                  class={activeIdx() === quickHits().length ? "empty-tab-search-item is-create active" : "empty-tab-search-item is-create"}
                  onMouseMove={(e) => hoverGuard.onMove(e, () => setActiveIdx(quickHits().length))}
                  onClick={(e) => props.onCreatePageWithTitle?.(query().trim(), e.metaKey || e.ctrlKey)}
                >
                  <span class="empty-tab-link-icon">+</span>
                  <span class="empty-tab-link-title">New Page “{query().trim()}”</span>
                  <span class="kbd" style="margin-left: auto">⌘N</span>
                </button>
              </Show>
            </div>
          </Show>
        </div>

        <div class="empty-tab-blocks">
          <button
            type="button"
            class="empty-tab-card"
            onClick={() => props.onNewPage()}
          >
            <span class="empty-tab-card-icon">¶</span>
            <span class="empty-tab-card-body">
              <strong>Write a note</strong>
              <span>Blank Markdown page</span>
            </span>
            <span class="kbd">⌘N</span>
          </button>

          <Show when={props.onNewCollectionPage}>
            <button
              type="button"
              class="empty-tab-card"
              onClick={() => props.onNewCollectionPage?.()}
            >
              <span class="empty-tab-card-icon">⊞</span>
              <span class="empty-tab-card-body">
                <strong>Track a list</strong>
                <span>Table, Board, or Calendar</span>
              </span>
            </button>
          </Show>

          <Show when={props.onNewCanvasPage}>
            <button
              type="button"
              class="empty-tab-card"
              onClick={() => props.onNewCanvasPage?.()}
            >
              <span class="empty-tab-card-icon">◇</span>
              <span class="empty-tab-card-body">
                <strong>Sketch on Canvas</strong>
                <span>Spatial cards &amp; links</span>
              </span>
            </button>
          </Show>

          <Show when={props.onOpenPlayground}>
            <button
              type="button"
              class="empty-tab-card"
              onClick={() => props.onOpenPlayground?.()}
            >
              <span class="empty-tab-card-icon">✦</span>
              <span class="empty-tab-card-body">
                <strong>Try Playground</strong>
                <span>Interactive 4-block guide</span>
              </span>
            </button>
          </Show>
        </div>

        <div class="empty-tab-actions">
          <button
            type="button"
            class="empty-tab-action"
            onClick={() => props.onOpenQuickOpen()}
          >
            <span class="empty-tab-action-label">Open a page or collection</span>
            <span class="kbd">⌘O</span>
          </button>
          <Show when={props.onOpenQuickCapture}>
            <button
              type="button"
              class="empty-tab-action"
              onClick={() => props.onOpenQuickCapture?.()}
            >
              <span class="empty-tab-action-label">Quick capture or use template</span>
              <span class="kbd">⌘J</span>
            </button>
          </Show>
          <button
            type="button"
            class="empty-tab-action"
            onClick={() => props.onOpenNewPageModal()}
          >
            <span class="empty-tab-action-label">New page, choosing view or template</span>
            <span class="kbd">C</span>
          </button>
          <Show when={props.onOpenDailyNote}>
            <button
              type="button"
              class="empty-tab-action"
              onClick={() => props.onOpenDailyNote?.()}
            >
              <span class="empty-tab-action-label">Today's daily note</span>
              <span class="kbd">⌘D</span>
            </button>
          </Show>
          <button
            type="button"
            class="empty-tab-action"
            onClick={() => props.onOpenGraph()}
          >
            <span class="empty-tab-action-label">Open knowledge graph</span>
            <span class="kbd">⌘⇧G</span>
          </button>
        </div>

        <Show when={(props.pinnedNodes ?? []).length > 0}>
          <div class="empty-tab-section">
            <div class="empty-tab-section-label">Pinned</div>
            <div class="empty-tab-links">
              <For each={(props.pinnedNodes ?? []).slice(0, 6)}>
                {(n) => (
                  <button
                    type="button"
                    class="empty-tab-link"
                    onClick={(e) => handleNodeClick(n, e)}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        props.onOpenNode(n, true);
                      }
                    }}
                  >
                    <span class="empty-tab-link-icon">
                      {props.nodeIconOf(n, pageIcon(n))}
                    </span>
                    <span class="empty-tab-link-title">{n.title}</span>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        <Show when={props.recentNodes.length > 0}>
          <div class="empty-tab-section">
            <div class="empty-tab-section-label">Recent</div>
            <div class="empty-tab-links">
              <For each={props.recentNodes.slice(0, 6)}>
                {(n) => (
                  <button
                    type="button"
                    class="empty-tab-link"
                    onClick={(e) => handleNodeClick(n, e)}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        props.onOpenNode(n, true);
                      }
                    }}
                  >
                    <span class="empty-tab-link-icon">
                      {props.nodeIconOf(n, pageIcon(n))}
                    </span>
                    <span class="empty-tab-link-title">{n.title}</span>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        <Show when={props.rootPages.length > 0}>
          <div class="empty-tab-section">
            <div class="empty-tab-section-label">Pages</div>
            <div class="empty-tab-links">
              <For each={props.rootPages.slice(0, 8)}>
                {(c) => (
                  <button
                    type="button"
                    class="empty-tab-link"
                    onClick={(e) => handleNodeClick(c, e)}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        props.onOpenNode(c, true);
                      }
                    }}
                  >
                    <span class="empty-tab-link-icon">
                      {props.nodeIconOf(c, pageIcon(c))}
                    </span>
                    <span class="empty-tab-link-title">{c.title}</span>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>
      </div>
    </div>
  );
}
