import { createMemo, createSignal, For, Show } from "solid-js";
import { isTemplateNode, isTrashedNode, type TrackrNode } from "./api";
import { hotkeyHint } from "./hotkeys";
import { pageIcon } from "./pageView";
import { fuzzyMatch } from "./paletteHelpers";
import { createPointerHoverGuard } from "./pointerHoverGuard";

const PLAYGROUND_DISMISSED_KEY = "trackr:empty-playground-dismissed";

function loadPlaygroundDismissed(): boolean {
  try {
    return localStorage.getItem(PLAYGROUND_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export interface EmptyTabViewProps {
  allNodes?: TrackrNode[];
  pinnedNodes?: TrackrNode[];
  recentNodes: TrackrNode[];
  rootPages: TrackrNode[];
  nodeIconOf: (node: TrackrNode, fallback: string) => string;
  onOpenNode: (node: TrackrNode, inNewTab?: boolean) => void;
  onCreatePageWithTitle?: (title: string, inNewTab?: boolean) => void;
  onOpenQuickOpen: () => void;
  onNewPage: () => void;
  onNewCollectionPage?: () => void;
  onNewCanvasPage?: () => void;
  onOpenPlayground?: () => void;
  onOpenNewPageModal: () => void;
  onOpenDailyNote?: () => void;
  onOpenGraph: () => void;
  onImportObsidian?: () => void;
  onImportNotion?: () => void;
  onOpenMirrorSettings?: () => void;
}

export function EmptyTabView(props: EmptyTabViewProps) {
  const [query, setQuery] = createSignal("");
  const [activeIdx, setActiveIdx] = createSignal(0);
  const [playgroundDismissed, setPlaygroundDismissed] = createSignal(loadPlaygroundDismissed());
  const hoverGuard = createPointerHoverGuard();

  const isFirstRun = () => props.rootPages.length === 0;
  const showPlaygroundCard = () => Boolean(props.onOpenPlayground && !playgroundDismissed());
  const showMigrationStrip = () =>
    isFirstRun() && Boolean(props.onImportObsidian || props.onImportNotion || props.onOpenMirrorSettings);

  function dismissPlaygroundCard() {
    setPlaygroundDismissed(true);
    try {
      localStorage.setItem(PLAYGROUND_DISMISSED_KEY, "1");
    } catch {
      // ignore storage errors
    }
  }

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

  const recentSlice = createMemo(() => props.recentNodes.slice(0, 6));
  const extraRootPages = createMemo(() => {
    const shown = new Set(recentSlice().map((n) => n.id));
    return props.rootPages.filter((n) => !shown.has(n.id)).slice(0, 8);
  });

  return (
    <div class="empty-tab-view">
      <div class="empty-tab-inner">
        <Show when={showPlaygroundCard()}>
          <div
            class={isFirstRun() ? "empty-tab-playground is-first-run" : "empty-tab-playground"}
            role="region"
            aria-label="Interactive Playground"
          >
            <button
              type="button"
              class="empty-tab-playground-dismiss"
              title="Dismiss"
              aria-label="Dismiss Interactive Playground card"
              onClick={dismissPlaygroundCard}
            >
              ×
            </button>
            <div class="empty-tab-playground-badge">✦ Interactive Playground</div>
            <div class="empty-tab-playground-title">
              {isFirstRun() ? "Welcome to Trackr — explore live in 1 click" : "Try the Interactive Playground"}
            </div>
            <div class="empty-tab-playground-desc">
              {isFirstRun()
                ? "Spin up a deletable sandbox with sample Pages, Collections, Models, and views to see how everything fits together."
                : "Open a deletable sandbox with Pages, Collections, Models, and Templates to experiment safely."}
            </div>
            <button
              type="button"
              class="btn compact primary empty-tab-playground-cta"
              onClick={() => props.onOpenPlayground?.()}
            >
              ✦ Try the Interactive Playground
            </button>
          </div>
        </Show>

        <Show when={showMigrationStrip()}>
          <div class="empty-tab-migrate" role="region" aria-label="Bring your existing notes">
            <div class="empty-tab-migrate-header">Bring your existing notes</div>
            <div class="empty-tab-migrate-grid">
              <Show when={props.onImportObsidian}>
                <button
                  type="button"
                  class="empty-tab-migrate-card"
                  onClick={() => props.onImportObsidian?.()}
                >
                  <span class="empty-tab-migrate-icon" aria-hidden="true">◈</span>
                  <span class="empty-tab-migrate-title">Import Obsidian Vault</span>
                  <span class="empty-tab-migrate-desc">Notes, [[wikilinks]], .canvas &amp; .base views</span>
                </button>
              </Show>
              <Show when={props.onImportNotion}>
                <button
                  type="button"
                  class="empty-tab-migrate-card"
                  onClick={() => props.onImportNotion?.()}
                >
                  <span class="empty-tab-migrate-icon" aria-hidden="true">▤</span>
                  <span class="empty-tab-migrate-title">Import Notion Export</span>
                  <span class="empty-tab-migrate-desc">Unzipped Markdown &amp; CSV databases</span>
                </button>
              </Show>
              <Show when={props.onOpenMirrorSettings}>
                <button
                  type="button"
                  class="empty-tab-migrate-card"
                  onClick={() => props.onOpenMirrorSettings?.()}
                >
                  <span class="empty-tab-migrate-icon" aria-hidden="true">⇅</span>
                  <span class="empty-tab-migrate-title">Live-Mirror a Markdown Folder</span>
                  <span class="empty-tab-migrate-desc">Two-way sync with any local .md folder</span>
                </button>
              </Show>
            </div>
          </div>
        </Show>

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
                  <span class="kbd" style="margin-left: auto">{hotkeyHint("newPage")}</span>
                </button>
              </Show>
            </div>
          </Show>
        </div>

        <div class="empty-tab-actions">
          <button
            type="button"
            class="empty-tab-action"
            onClick={() => props.onNewPage()}
          >
            <span class="empty-tab-action-label">New page or item</span>
            <span class="kbd">{hotkeyHint("newPage")}</span>
          </button>
          <Show when={props.onNewCollectionPage || props.onNewCanvasPage}>
            <div class="empty-tab-create-row">
              <Show when={props.onNewCollectionPage}>
                <button
                  type="button"
                  class="empty-tab-pill-action"
                  onClick={() => props.onNewCollectionPage?.()}
                >
                  <span class="empty-tab-pill-ico">⊞</span>
                  <span>New collection</span>
                </button>
              </Show>
              <Show when={props.onNewCanvasPage}>
                <button
                  type="button"
                  class="empty-tab-pill-action"
                  onClick={() => props.onNewCanvasPage?.()}
                >
                  <span class="empty-tab-pill-ico">◇</span>
                  <span>New canvas</span>
                </button>
              </Show>
            </div>
          </Show>
          <button
            type="button"
            class="empty-tab-action"
            onClick={() => props.onOpenQuickOpen()}
          >
            <span class="empty-tab-action-label">Go to file</span>
            <span class="kbd">{hotkeyHint("quickOpen")}</span>
          </button>
          <Show when={props.onOpenDailyNote}>
            <button
              type="button"
              class="empty-tab-action"
              onClick={() => props.onOpenDailyNote?.()}
            >
              <span class="empty-tab-action-label">Today's daily note</span>
              <span class="kbd">{hotkeyHint("dailyNote")}</span>
            </button>
          </Show>
          <button
            type="button"
            class="empty-tab-action"
            onClick={() => props.onOpenGraph()}
          >
            <span class="empty-tab-action-label">Open graph</span>
            <span class="kbd">{hotkeyHint("graph")}</span>
          </button>
        </div>

        <Show when={recentSlice().length > 0}>
          <div class="empty-tab-section">
            <div class="empty-tab-section-label">Recent</div>
            <div class="empty-tab-links">
              <For each={recentSlice()}>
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

        <Show when={extraRootPages().length > 0}>
          <div class="empty-tab-section">
            <div class="empty-tab-section-label">Pages</div>
            <div class="empty-tab-links">
              <For each={extraRootPages()}>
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
