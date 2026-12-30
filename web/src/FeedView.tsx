import "./styles/03-collections-views.css";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
  type Element as SolidElement,
} from "solid-js";
import { type PropValue, type TrackrNode } from "./api";
import { isNodeBodyOmitted, resolveNodeBody } from "./app/nodeBodyStore";
import { clearPinnedViewBodyIds, setPinnedViewBodyIds } from "./app/workspaceData";
import { leaveCollectionEdge, useCollectionViewBindings } from "./collection/viewKeys";
import { MarkdownPreview } from "./editor/ReadingView";
import { toggleMarkdownTaskLine } from "./markdownHelpers";

export interface FeedViewProps {
  nodes: TrackrNode[];
  allNodes?: TrackrNode[];
  visibleCols: string[];
  showFull?: boolean;
  blobBaseUrl?: string;
  addLabel?: string;
  keyboardActive?: boolean;
  resetTick?: number;
  onExitUp?: () => void;
  onExitDown?: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenWikilink?: (target: string, inNewTab?: boolean) => void;
  onUpdateBody?: (node: TrackrNode, body: string) => void;
  onHydrateNode?: (nodeId: number) => void;
  onQuickCreate?: (title: string, initialProps?: Record<string, PropValue>) => Promise<void>;
  onDeleteNode?: (node: TrackrNode) => void;
  renderPropBadge?: (node: TrackrNode, col: string) => SolidElement;
  renderPropCell?: (node: TrackrNode, col: string) => SolidElement;
  highlightClassFor?: (id: number) => string;
}

const FEED_INITIAL_BATCH = 30;
const FEED_BATCH_STEP = 30;
const FEED_HYDRATE_MAX = 60;

export function FeedView(props: FeedViewProps) {
  const [focusedId, setFocusedId] = createSignal<number | null>(null);
  const [toggledIds, setToggledIds] = createSignal<Record<number, boolean>>({});
  const [quickTitle, setQuickTitle] = createSignal("");
  const [visibleCount, setVisibleCount] = createSignal(FEED_INITIAL_BATCH);
  const [sentinelEl, setSentinelEl] = createSignal<HTMLDivElement | null>(null);
  let rootRef: HTMLDivElement | undefined;

  const visibleFeedNodes = createMemo(() => props.nodes.slice(0, visibleCount()));
  const remainingCount = () => Math.max(0, props.nodes.length - visibleFeedNodes().length);

  // Bound feed hydration to the active window of visible cards and pin them against LRU eviction
  // so infinite-scrolling a large feed never triggers an eviction->refetch storm.
  const pinScope = `feed:${createUniqueId()}`;
  onCleanup(() => clearPinnedViewBodyIds(pinScope));
  createEffect(
    () => {
      const visible = visibleFeedNodes();
      const start = Math.max(0, visible.length - FEED_HYDRATE_MAX);
      const windowSlice = visible.slice(start);
      const pinnedIds: number[] = [];
      const fetchIds: number[] = [];
      for (let i = 0; i < windowSlice.length; i++) {
        const n = windowSlice[i];
        pinnedIds.push(n.id);
        if (isNodeBodyOmitted(n)) fetchIds.push(n.id);
      }
      return { pinnedIds, fetchIds };
    },
    ({ pinnedIds, fetchIds }) => {
      setPinnedViewBodyIds(pinScope, pinnedIds);
      if (!props.onHydrateNode || fetchIds.length === 0) return;
      for (const id of fetchIds) props.onHydrateNode(id);
    },
  );

  function loadMoreFeed() {
    setVisibleCount((prev) => Math.min(props.nodes.length, prev + FEED_BATCH_STEP));
  }

  createEffect(
    () => ({ el: sentinelEl(), hasMore: remainingCount() > 0 }),
    ({ el, hasMore }) => {
      if (!el || !hasMore || typeof IntersectionObserver === "undefined") return;
      const obs = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            loadMoreFeed();
          }
        },
        { rootMargin: "400px 0px" },
      );
      obs.observe(el);
      return () => obs.disconnect();
    },
  );

  const isExpanded = (id: number): boolean => {
    const ov = toggledIds()[id];
    return ov !== undefined ? ov : Boolean(props.showFull);
  };

  function toggleExpand(id: number) {
    setToggledIds((prev) => ({ ...prev, [id]: !isExpanded(id) }));
  }

  function focusEntry(id: number) {
    const idx = props.nodes.findIndex((n) => n.id === id);
    if (idx >= visibleCount()) {
      setVisibleCount(Math.min(props.nodes.length, idx + 10));
    }
    setFocusedId(id);
    queueMicrotask(() => {
      rootRef
        ?.querySelector(`.feed-card[data-item-id="${id}"]`)
        ?.scrollIntoView({ block: "nearest" });
    });
  }

  function leaveCollection(dir: 1 | -1): boolean {
    return leaveCollectionEdge(dir, props.onExitUp, props.onExitDown, () => setFocusedId(null));
  }

  createEffect(
    () => props.resetTick ?? 0,
    (tick, prev) => {
      if (prev === undefined || tick === prev) return;
      setFocusedId(null);
    },
  );

  useCollectionViewBindings({
    getRoot: () => rootRef,
    isKeyboardActive: () => Boolean(props.keyboardActive),
    onFocusItem: (nodeId) => focusEntry(nodeId),
    onKeyDown: (e) => {
      const list = props.nodes;
      const low = e.key.toLowerCase();
      if (e.key === "ArrowDown" || low === "j") {
        e.preventDefault();
        e.stopPropagation();
        if (list.length === 0) {
          leaveCollection(1);
          return;
        }
        const idx = list.findIndex((n) => n.id === focusedId());
        if (idx < 0) focusEntry(list[0].id);
        else if (idx >= list.length - 1) leaveCollection(1);
        else focusEntry(list[idx + 1].id);
      } else if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        e.stopPropagation();
        if (list.length === 0) {
          leaveCollection(-1);
          return;
        }
        const idx = list.findIndex((n) => n.id === focusedId());
        if (idx < 0) {
          if (!leaveCollection(-1)) focusEntry(list[list.length - 1].id);
        } else if (idx === 0) {
          leaveCollection(-1);
        } else {
          focusEntry(list[idx - 1].id);
        }
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight" || low === "h" || low === "l") {
        e.preventDefault();
        e.stopPropagation();
        if (focusedId() === null && list.length > 0) focusEntry(list[0].id);
      } else if (e.key === "Enter") {
        const cur = list.find((n) => n.id === focusedId());
        if (cur) {
          e.preventDefault();
          e.stopPropagation();
          props.onOpenNode(cur);
        }
      } else if (e.key === " ") {
        const curId = focusedId();
        if (curId !== null) {
          e.preventDefault();
          e.stopPropagation();
          toggleExpand(curId);
        }
      } else if (e.key === "Delete" && props.onDeleteNode) {
        const cur = list.find((n) => n.id === focusedId());
        if (cur) {
          e.preventDefault();
          e.stopPropagation();
          props.onDeleteNode(cur);
        }
      }
    },
  });

  async function submitQuick(ev: SubmitEvent) {
    ev.preventDefault();
    const t = quickTitle().trim();
    if (!t || !props.onQuickCreate) return;
    const input = ev.currentTarget instanceof HTMLFormElement ? ev.currentTarget.querySelector("input") : null;
    setQuickTitle("");
    await props.onQuickCreate(t);
    queueMicrotask(() => {
      if (input instanceof HTMLInputElement && input.isConnected) {
        input.focus({ preventScroll: true });
      }
    });
  }

  return (
    <div ref={rootRef} class="feed-view">
      <Show when={props.onQuickCreate}>
        <form class="inline-quick-add feed-quick-add" onSubmit={(e) => void submitQuick(e)}>
          <span class="muted">+</span>
          <input
            value={quickTitle()}
            onInput={(e) => setQuickTitle(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.blur();
                const wrap = rootRef?.closest(".base-wrap");
                if (wrap instanceof HTMLElement) wrap.focus({ preventScroll: true });
              }
            }}
            placeholder={`Add ${props.addLabel || "entry"} to feed… (Enter to add · Esc to exit)`}
          />
        </form>
      </Show>

      <Show
        when={props.nodes.length > 0}
        fallback={<div class="base-empty">No entries in this feed yet.</div>}
      >
        <div class="feed-stream">
          <For each={visibleFeedNodes()}>
            {(n) => {
              const isFoc = () => focusedId() === n.id;
              const expanded = () => isExpanded(n.id);
              const isLong = () => {
                const body = resolveNodeBody(n);
                return body.length > 340 || body.split("\n").length > 6;
              };
              return (
                <article
                  data-item-id={n.id}
                  class={[
                    "feed-card",
                    isFoc() ? "row-focused" : "",
                    props.highlightClassFor?.(n.id) ?? "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => setFocusedId(n.id)}
                >
                  <header class="feed-card-head">
                    <div class="feed-card-head-left">
                      <button
                        type="button"
                        class="feed-card-title"
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onOpenNode(n);
                        }}
                      >
                        {n.title || "Untitled"}
                      </button>
                      <Show when={props.visibleCols.length > 0 && (props.renderPropCell || props.renderPropBadge)}>
                        <div class="feed-card-props">
                          <For each={props.visibleCols.slice(0, 4)}>
                            {(col) =>
                              props.renderPropCell
                                ? props.renderPropCell(n, col)
                                : props.renderPropBadge!(n, col)
                            }
                          </For>
                        </div>
                      </Show>
                    </div>
                    <div class="feed-card-head-right">
                      <span class="feed-card-date">{(n.updated_at || "").slice(0, 10)}</span>
                      <button
                        type="button"
                        class="ghost-tool"
                        title="Open page"
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onOpenNode(n);
                        }}
                      >
                        Open ›
                      </button>
                    </div>
                  </header>

                  <Show
                    when={!isNodeBodyOmitted(n) && resolveNodeBody(n).trim().length > 0}
                    fallback={
                      <div class="feed-card-empty muted">
                        {isNodeBodyOmitted(n) ? "Loading note…" : "No body text yet."}
                      </div>
                    }
                  >
                    <div class={expanded() || !isLong() ? "feed-card-body" : "feed-card-body clamped"}>
                      <MarkdownPreview
                        value={resolveNodeBody(n)}
                        readOnly={!props.onUpdateBody}
                        allNodes={props.allNodes ?? props.nodes}
                        blobBaseUrl={props.blobBaseUrl}
                        onModeChange={() => props.onOpenNode(n)}
                        onOpenWikilink={props.onOpenWikilink}
                        onJumpToHeading={() => {}}
                        onOpenLightbox={() => {}}
                        onToggleTask={(lineIdx) => {
                          if (!props.onUpdateBody) return;
                          const curBody = resolveNodeBody(n);
                          const next = toggleMarkdownTaskLine(curBody, lineIdx);
                          if (next !== curBody) props.onUpdateBody(n, next);
                        }}
                        onToggleCalloutFold={() => {}}
                      />
                    </div>
                    <Show when={isLong()}>
                      <button
                        type="button"
                        class="feed-expand-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleExpand(n.id);
                        }}
                      >
                        {expanded() ? "Show less ▴" : "Read more ▾"}
                      </button>
                    </Show>
                  </Show>
                </article>
              );
            }}
          </For>
          <Show when={remainingCount() > 0}>
            <div
              ref={(el) => setSentinelEl(el)}
              class="feed-load-more"
              style="display: flex; justify-content: center; padding: 12px 0"
            >
              <button
                type="button"
                class="ghost-tool"
                onClick={() => loadMoreFeed()}
              >
                Load more ({remainingCount()} remaining)
              </button>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}
