import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show, type Accessor } from "solid-js";
import { Portal } from "@solidjs/web";
import { isInternalPropKey, type TrackrNode } from "./api";
import {
  parseMarkdownBlocks,
  stripInlineColorMarkup,
  toggleMarkdownTaskLine,
  tokenizeInline,
} from "./markdownHelpers";
import { resolveExternalEmbed } from "./mediaEmbeds";
import {
  computeHoverCardPosition,
  resolveHoverPreviewTarget,
  sliceBlocksFromHeading,
  stripEmbedMarkersForPreview,
  type PreviewMarkdownBlock,
} from "./hoverPreviewLogic";
import { pageIcon } from "./pageView";
import { safeMediaUrl } from "./urlSafety";
import {
  HOVER_PREVIEW_CHANGE_EVENT,
  loadHoverPreviewMode,
  type HoverPreviewMode,
} from "./workspacePrefs";

/** Format a property value concisely for the hover preview chip bar. */
function formatPreviewPropValue(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "boolean") return val ? "Yes" : "No";
  const str = String(val).trim();
  if (!str) return "";
  return str.length > 48 ? `${str.slice(0, 45)}…` : str;
}

export interface PageHoverPreviewProps {
  nodes: Accessor<TrackrNode[]>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  activePageId: Accessor<number | null>;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenNodeInSplit?: (node: TrackrNode) => void;
  onOpenWikilink?: (target: string, inNewTab?: boolean) => void;
  onHydrateNode?: (nodeId: number) => void;
  onQuickBodyChange?: (node: TrackrNode, nextBody: string) => void;
}

interface ActiveHoverState {
  nodeId: number;
  heading: string | null;
  left: number;
  top: number;
  bottom?: number;
  triggerEl: HTMLElement;
}

export function PageHoverPreview(props: PageHoverPreviewProps) {
  const [mode, setMode] = createSignal<HoverPreviewMode>(loadHoverPreviewMode());
  const [active, setActive] = createSignal<ActiveHoverState | null>(null);
  const [pinned, setPinned] = createSignal(false);
  const [showLoadingHint, setShowLoadingHint] = createSignal(false);
  const [nested, setNested] = createSignal<ActiveHoverState | null>(null);
  const [showNestedLoadingHint, setShowNestedLoadingHint] = createSignal(false);
  let cardEl: HTMLDivElement | undefined;

  let showTimer: number | undefined;
  let hideTimer: number | undefined;
  let pendingTriggerEl: HTMLElement | null = null;
  let overCard = false;

  let nestedShowTimer: number | undefined;
  let nestedHideTimer: number | undefined;
  let pendingNestedTriggerEl: HTMLElement | null = null;
  let overNestedCard = false;
  let stopHeaderDrag: (() => void) | null = null;

  const cleanupHeaderDrag = () => {
    if (stopHeaderDrag) {
      const fn = stopHeaderDrag;
      stopHeaderDrag = null;
      fn();
    }
  };
  onCleanup(cleanupHeaderDrag);

  const clearNestedTimers = () => {
    if (nestedShowTimer !== undefined) {
      window.clearTimeout(nestedShowTimer);
      nestedShowTimer = undefined;
    }
    if (nestedHideTimer !== undefined) {
      window.clearTimeout(nestedHideTimer);
      nestedHideTimer = undefined;
    }
  };

  const closeNested = () => {
    clearNestedTimers();
    pendingNestedTriggerEl = null;
    overNestedCard = false;
    setNested(null);
  };

  const clearTimers = () => {
    if (showTimer !== undefined) {
      window.clearTimeout(showTimer);
      showTimer = undefined;
    }
    if (hideTimer !== undefined) {
      window.clearTimeout(hideTimer);
      hideTimer = undefined;
    }
  };

  const closePreview = (force = false) => {
    if (pinned() && !force) return;
    cleanupHeaderDrag();
    clearTimers();
    closeNested();
    pendingTriggerEl = null;
    overCard = false;
    if (force) setPinned(false);
    setActive(null);
  };

  // Sync setting changes live from AppSettingsModal.
  onSettled(() => {
    if (typeof window === "undefined") return;
    const onModeChange = (ev: Event) => {
      const next = (ev as CustomEvent<HoverPreviewMode>).detail;
      if (next === "always" || next === "mod" || next === "off") {
        setMode(next);
        if (next === "off") closePreview(true);
      }
    };
    window.addEventListener(HOVER_PREVIEW_CHANGE_EVENT, onModeChange);
    return () => window.removeEventListener(HOVER_PREVIEW_CHANGE_EVENT, onModeChange);
  });

  // Trigger lazy body hydration whenever the hovered page's body was omitted on bootstrap.
  // Delay showing the "Loading preview…" label by 90ms so fast local hydrations never flash it.
  createEffect(
    () => {
      const cur = active();
      if (!cur) return null;
      const node = props.nodesById().get(cur.nodeId);
      return node?.body_omitted ? node.id : null;
    },
    (nodeId) => {
      setShowLoadingHint(false);
      if (nodeId === null) return;
      props.onHydrateNode?.(nodeId);
      const t = window.setTimeout(() => setShowLoadingHint(true), 90);
      return () => window.clearTimeout(t);
    },
  );

  // Trigger lazy body hydration for nested hover preview inside a pinned card.
  createEffect(
    () => {
      const cur = nested();
      if (!cur) return null;
      const node = props.nodesById().get(cur.nodeId);
      return node?.body_omitted ? node.id : null;
    },
    (nodeId) => {
      setShowNestedLoadingHint(false);
      if (nodeId === null) return;
      props.onHydrateNode?.(nodeId);
      const t = window.setTimeout(() => setShowNestedLoadingHint(true), 90);
      return () => window.clearTimeout(t);
    },
  );

  // Global delegated hover / dismiss listeners.
  onSettled(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    const isTouchOnly = () =>
      typeof window.matchMedia === "function" &&
      window.matchMedia("(hover: none) and (pointer: coarse)").matches;

    const onMouseOver = (e: MouseEvent) => {
      const curMode = mode();
      if (curMode === "off") return;
      if (isTouchOnly()) return;
      if (e.buttons !== 0) return;
      if (document.body.classList.contains("trackr-dragging-layout")) return;
      if (curMode === "mod" && !(e.ctrlKey || e.metaKey)) return;

      // Nested hover preview when hovering a [[wikilink]] or subpage inside a pinned card.
      if (pinned()) {
        const pinnedActive = active();
        if (!pinnedActive) return;
        const resolvedNested = resolveHoverPreviewTarget(
          e.target,
          props.nodes(),
          props.nodesById(),
          props.activePageId(),
          { allowInsidePinnedCard: true, excludeNodeId: pinnedActive.nodeId },
        );
        const curNested = nested();
        if (!resolvedNested) {
          if (curNested && e.target instanceof Node && curNested.triggerEl.contains(e.target)) {
            if (nestedHideTimer !== undefined) {
              window.clearTimeout(nestedHideTimer);
              nestedHideTimer = undefined;
            }
          }
          return;
        }
        if (curNested && curNested.triggerEl === resolvedNested.el && curNested.nodeId === resolvedNested.node.id) {
          if (nestedHideTimer !== undefined) {
            window.clearTimeout(nestedHideTimer);
            nestedHideTimer = undefined;
          }
          return;
        }
        if (pendingNestedTriggerEl === resolvedNested.el) return;
        clearNestedTimers();
        pendingNestedTriggerEl = resolvedNested.el;
        const delay = curNested ? 140 : 220;
        nestedShowTimer = window.setTimeout(() => {
          nestedShowTimer = undefined;
          pendingNestedTriggerEl = null;
          if (!pinned() || !resolvedNested.el.isConnected) return;
          const cardRect = cardEl?.getBoundingClientRect();
          const linkRect = resolvedNested.el.getBoundingClientRect();
          const anchorRect = cardRect
            ? {
                left: cardRect.left,
                right: cardRect.right,
                top: linkRect.top,
                bottom: linkRect.bottom,
              }
            : linkRect;
          const pos = computeHoverCardPosition(anchorRect, "right", window.innerWidth, window.innerHeight);
          setNested({
            nodeId: resolvedNested.node.id,
            heading: resolvedNested.heading,
            left: pos.left,
            top: pos.top,
            bottom: pos.bottom,
            triggerEl: resolvedNested.el,
          });
        }, delay);
        return;
      }

      const resolved = resolveHoverPreviewTarget(
        e.target,
        props.nodes(),
        props.nodesById(),
        props.activePageId(),
      );
      const cur = active();
      if (!resolved) {
        // Keep the open preview alive if cursor moved over a non-previewable child inside the same trigger.
        if (cur && e.target instanceof Node && cur.triggerEl.contains(e.target)) {
          if (hideTimer !== undefined) {
            window.clearTimeout(hideTimer);
            hideTimer = undefined;
          }
        }
        return;
      }

      // Already showing or pending this exact trigger element -> just keep it alive.
      if (cur && cur.triggerEl === resolved.el && cur.nodeId === resolved.node.id) {
        if (hideTimer !== undefined) {
          window.clearTimeout(hideTimer);
          hideTimer = undefined;
        }
        return;
      }
      if (pendingTriggerEl === resolved.el) return;

      clearTimers();
      pendingTriggerEl = resolved.el;

      // Snappy switching when browsing across adjacent items while a card is already open.
      const delay = cur
        ? 140
        : resolved.kind === "link" || resolved.kind === "explicit"
          ? 240
          : 380;

      showTimer = window.setTimeout(() => {
        showTimer = undefined;
        pendingTriggerEl = null;
        if (!resolved.el.isConnected) return;
        if (document.body.classList.contains("trackr-dragging-layout")) return;
        const rect = resolved.el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;
        const pos = computeHoverCardPosition(rect, resolved.placement, window.innerWidth, window.innerHeight);
        setActive({
          nodeId: resolved.node.id,
          heading: resolved.heading,
          left: pos.left,
          top: pos.top,
          bottom: pos.bottom,
          triggerEl: resolved.el,
        });
      }, delay);
    };

    const onMouseOut = (e: MouseEvent) => {
      const related = e.relatedTarget as HTMLElement | null;
      if (pinned()) {
        if (related?.closest?.(".wikilink-hover-card.nested")) return;
        const curNested = nested();
        if (pendingNestedTriggerEl && related && pendingNestedTriggerEl.contains(related)) return;
        if (curNested && related && curNested.triggerEl.contains(related)) return;
        if (nestedShowTimer !== undefined) {
          window.clearTimeout(nestedShowTimer);
          nestedShowTimer = undefined;
          pendingNestedTriggerEl = null;
        }
        if (!curNested || overNestedCard) return;
        if (nestedHideTimer !== undefined) window.clearTimeout(nestedHideTimer);
        nestedHideTimer = window.setTimeout(() => {
          nestedHideTimer = undefined;
          if (!overNestedCard) setNested(null);
        }, 180);
        return;
      }

      if (related?.closest?.(".wikilink-hover-card")) return;
      const cur = active();
      // If mouse moved to another child inside the same trigger element, keep waiting / open.
      if (pendingTriggerEl && related && pendingTriggerEl.contains(related)) return;
      if (cur && related && cur.triggerEl.contains(related)) return;

      if (showTimer !== undefined) {
        window.clearTimeout(showTimer);
        showTimer = undefined;
        pendingTriggerEl = null;
      }
      if (!cur || pinned() || overCard) return;

      if (hideTimer !== undefined) window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => {
        hideTimer = undefined;
        if (!overCard && !pinned()) {
          setActive(null);
        }
      }, 180);
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.(".wikilink-hover-card.nested")) return;
      if (target?.closest?.(".wikilink-hover-card")) {
        if (nested()) closeNested();
        return;
      }
      closeNested();
      closePreview(false);
    };

    const onScroll = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.(".wikilink-hover-card.nested")) return;
      if (target?.closest?.(".wikilink-hover-card")) {
        if (nested() || nestedShowTimer !== undefined) closeNested();
        return;
      }
      if (!pinned() && (active() || showTimer !== undefined)) {
        closePreview(false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (nested() || active())) {
        e.preventDefault();
        e.stopPropagation();
        if (nested()) {
          closeNested();
        } else {
          closePreview(true);
        }
      }
    };

    document.addEventListener("mouseover", onMouseOver, true);
    document.addEventListener("mouseout", onMouseOut, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      clearTimers();
      clearNestedTimers();
      document.removeEventListener("mouseover", onMouseOver, true);
      document.removeEventListener("mouseout", onMouseOut, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  });

  const liveNode = createMemo(() => {
    const cur = active();
    return cur ? (props.nodesById().get(cur.nodeId) ?? null) : null;
  });

  const liveNestedNode = createMemo(() => {
    const cur = nested();
    return cur ? (props.nodesById().get(cur.nodeId) ?? null) : null;
  });

  const computeParentTrail = (n: TrackrNode | null): string => {
    if (!n || n.parent_id == null) return "";
    const map = props.nodesById();
    const parts: string[] = [];
    let cur = map.get(n.parent_id);
    const seen = new Set<number>([n.id]);
    while (cur && !seen.has(cur.id) && parts.length < 3) {
      seen.add(cur.id);
      parts.unshift(cur.title || "Untitled");
      cur = cur.parent_id != null ? map.get(cur.parent_id) : undefined;
    }
    return parts.join(" › ");
  };

  const computeVisibleProps = (n: TrackrNode | null): Array<[string, string]> => {
    if (!n) return [];
    const out: Array<[string, string]> = [];
    for (const [k, v] of Object.entries(n.props)) {
      if (isInternalPropKey(k)) continue;
      const formatted = formatPreviewPropValue(v);
      if (!formatted) continue;
      out.push([k, formatted]);
      if (out.length >= 6) break;
    }
    return out;
  };

  const parentTrail = createMemo(() => computeParentTrail(liveNode()));
  const visibleProps = createMemo(() => computeVisibleProps(liveNode()));
  const nestedParentTrail = createMemo(() => computeParentTrail(liveNestedNode()));
  const nestedVisibleProps = createMemo(() => computeVisibleProps(liveNestedNode()));

  const nestedBlocks = createMemo(() => {
    const n = liveNestedNode();
    if (!n || n.body_omitted) return [] as PreviewMarkdownBlock[];
    const parsed = parseMarkdownBlocks(stripEmbedMarkersForPreview(n.body_md || ""));
    return sliceBlocksFromHeading(parsed, nested()?.heading ?? null);
  });

  const blocks = createMemo(() => {
    const n = liveNode();
    if (!n || n.body_omitted) return [] as PreviewMarkdownBlock[];
    const parsed = parseMarkdownBlocks(stripEmbedMarkersForPreview(n.body_md || ""));
    return sliceBlocksFromHeading(parsed, active()?.heading ?? null);
  });

  const childPages = createMemo(() => {
    const n = liveNode();
    if (!n || n.body_omitted || blocks().length > 0) return { items: [] as TrackrNode[], total: 0 };
    const all = props.nodes().filter((c) => c.parent_id === n.id);
    return { items: all.slice(0, 6), total: all.length };
  });

  return (
    <Show when={active() && liveNode()}>
      <Portal>
        {(() => {
          const hc = () => active()!;
          const targetNode = () => liveNode()!;
          return (
            <div
              ref={(el) => {
                cardEl = el;
              }}
              class={pinned() ? "wikilink-hover-card rich pinned" : "wikilink-hover-card rich"}
              style={
                hc().bottom !== undefined && !pinned()
                  ? {
                      position: "fixed",
                      left: `${hc().left}px`,
                      bottom: `${hc().bottom}px`,
                      "z-index": "120",
                    }
                  : {
                      position: "fixed",
                      left: `${hc().left}px`,
                      top: `${hc().top}px`,
                      "z-index": "120",
                    }
              }
              onMouseEnter={() => {
                overCard = true;
                if (hideTimer !== undefined) {
                  window.clearTimeout(hideTimer);
                  hideTimer = undefined;
                }
              }}
              onMouseLeave={() => {
                overCard = false;
                if (!pinned()) {
                  if (hideTimer !== undefined) window.clearTimeout(hideTimer);
                  hideTimer = window.setTimeout(() => {
                    hideTimer = undefined;
                    if (!overCard && !pinned()) setActive(null);
                  }, 150);
                }
              }}
            >
              <div
                class="wikilink-hover-head"
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  if ((e.target as HTMLElement | null)?.closest("button")) return;
                  e.preventDefault();
                  const startX = e.clientX;
                  const startY = e.clientY;
                  const cur = active();
                  if (!cur) return;
                  const rect = cardEl?.getBoundingClientRect();
                  const startLeft = rect ? Math.round(rect.left) : cur.left;
                  const startTop = rect ? Math.round(rect.top) : cur.top;
                  let moved = false;
                  const onMove = (me: PointerEvent) => {
                    const dx = me.clientX - startX;
                    const dy = me.clientY - startY;
                    if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
                    if (!moved) {
                      moved = true;
                      setPinned(true);
                    }
                    const nextLeft = Math.max(8, Math.min(startLeft + dx, window.innerWidth - 260));
                    const nextTop = Math.max(8, Math.min(startTop + dy, window.innerHeight - 120));
                    setActive((prev) =>
                      prev ? { ...prev, left: nextLeft, top: nextTop, bottom: undefined } : prev,
                    );
                  };
                  const onUp = () => {
                    cleanupHeaderDrag();
                  };
                  cleanupHeaderDrag();
                  stopHeaderDrag = () => {
                    window.removeEventListener("pointermove", onMove);
                    window.removeEventListener("pointerup", onUp);
                    window.removeEventListener("pointercancel", onUp);
                  };
                  window.addEventListener("pointermove", onMove);
                  window.addEventListener("pointerup", onUp);
                  window.addEventListener("pointercancel", onUp);
                }}
              >
                <div class="wikilink-hover-title-col">
                  <button
                    type="button"
                    class="wikilink-hover-title-btn"
                    title="Open page"
                    onClick={() => {
                      const n = targetNode();
                      closePreview(true);
                      props.onOpenNode(n);
                    }}
                  >
                    <span class="wikilink-hover-icon">{pageIcon(targetNode())}</span>
                    <span class="wikilink-hover-title">{targetNode().title || "Untitled"}</span>
                  </button>
                  <Show when={parentTrail() || hc().heading}>
                    <div class="wikilink-hover-sub">
                      <Show when={parentTrail()}>
                        <span>{parentTrail()}</span>
                      </Show>
                      <Show when={parentTrail() && hc().heading}>
                        <span> · </span>
                      </Show>
                      <Show when={hc().heading}>
                        <span class="wikilink-hover-anchor">#{hc().heading}</span>
                      </Show>
                    </div>
                  </Show>
                </div>
                <div class="wikilink-hover-head-actions">
                  <span class="pill">{targetNode().models[0] ?? targetNode().kind}</span>
                  <Show when={props.onOpenNodeInSplit}>
                    <button
                      type="button"
                      class="wikilink-hover-act"
                      title="Open in split view"
                      onClick={(e) => {
                        e.stopPropagation();
                        const n = targetNode();
                        closePreview(true);
                        props.onOpenNodeInSplit?.(n);
                      }}
                    >
                      ◫
                    </button>
                  </Show>
                  <Show when={props.onOpenNodeNewTab}>
                    <button
                      type="button"
                      class="wikilink-hover-act"
                      title="Open in new tab"
                      onClick={(e) => {
                        e.stopPropagation();
                        const n = targetNode();
                        closePreview(true);
                        props.onOpenNodeNewTab?.(n);
                      }}
                    >
                      ↗
                    </button>
                  </Show>
                  <button
                    type="button"
                    class={pinned() ? "wikilink-hover-act active" : "wikilink-hover-act"}
                    title={pinned() ? "Unpin preview" : "Pin preview open"}
                    onClick={(e) => {
                      e.stopPropagation();
                      const nextPinned = !pinned();
                      setPinned(nextPinned);
                      if (!nextPinned) closeNested();
                    }}
                  >
                    📌
                  </button>
                  <Show when={pinned()}>
                    <button
                      type="button"
                      class="wikilink-hover-act"
                      title="Close preview (Esc)"
                      onClick={(e) => {
                        e.stopPropagation();
                        closePreview(true);
                      }}
                    >
                      ×
                    </button>
                  </Show>
                </div>
              </div>

              <Show when={visibleProps().length > 0}>
                <div class="wikilink-hover-props">
                  <For each={visibleProps()}>
                    {([k, v]) => (
                      <span class="wikilink-hover-prop">
                        <span class="muted">{k}:</span> {v}
                      </span>
                    )}
                  </For>
                </div>
              </Show>

              <div class="wikilink-hover-body">
                <Show
                  when={!targetNode().body_omitted}
                  fallback={
                    <Show when={showLoadingHint()}>
                      <div class="muted wikilink-hover-loading">Loading preview…</div>
                    </Show>
                  }
                >
                  <Show
                    when={blocks().length > 0}
                    fallback={
                      <Show
                        when={childPages().total > 0}
                        fallback={<div class="muted" style="font-size: 12px">Empty page</div>}
                      >
                        <div class="wikilink-hover-children">
                          <div class="wikilink-hover-children-head">
                            {childPages().total} {childPages().total === 1 ? "subpage" : "subpages"}
                          </div>
                          <For each={childPages().items}>
                            {(child) => (
                              <button
                                type="button"
                                class="wikilink-hover-child-row"
                                data-preview-node-id={String(child.id)}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  closePreview(true);
                                  if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
                                    props.onOpenNodeNewTab(child);
                                  } else {
                                    props.onOpenNode(child);
                                  }
                                }}
                              >
                                <span>{pageIcon(child)}</span>
                                <span class="wikilink-hover-child-title">{child.title || "Untitled"}</span>
                              </button>
                            )}
                          </For>
                          <Show when={childPages().total > childPages().items.length}>
                            <div class="muted" style="font-size: 11px; padding: 2px 4px">
                              +{childPages().total - childPages().items.length} more
                            </div>
                          </Show>
                        </div>
                      </Show>
                    }
                  >
                    <For each={blocks()}>
                      {(blk) => {
                        if (blk.kind === "heading") {
                          const cls = `wikilink-hover-h h${Math.min(3, blk.level)}`;
                          return <div class={cls}>{stripInlineColorMarkup(blk.text)}</div>;
                        }
                        if (blk.kind === "hr") return <hr class="wikilink-hover-hr" />;
                        if (blk.kind === "code") {
                          return <pre class="wikilink-hover-code">{blk.code.slice(0, 260)}</pre>;
                        }
                        if (blk.kind === "toggle") {
                          return (
                            <div class="wikilink-hover-quote">
                              <strong>▸ {stripInlineColorMarkup(blk.summary)}</strong>
                            </div>
                          );
                        }
                        if (blk.kind === "task" || blk.kind === "bullet" || blk.kind === "ordered") {
                          const isDone = blk.kind === "task" && blk.checked;
                          return (
                            <div class={isDone ? "wikilink-hover-li is-done" : "wikilink-hover-li"}>
                              <Show
                                when={blk.kind === "task" && props.onQuickBodyChange}
                                fallback={
                                  <span class="wikilink-hover-check">
                                    {blk.kind === "task"
                                      ? blk.checked
                                        ? "☑"
                                        : "☐"
                                      : blk.kind === "ordered"
                                        ? `${blk.num}.`
                                        : "•"}
                                  </span>
                                }
                              >
                                <button
                                  type="button"
                                  class="wikilink-hover-task-btn"
                                  title={isDone ? "Mark incomplete" : "Mark complete"}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (blk.kind !== "task") return;
                                    const n = targetNode();
                                    const next = toggleMarkdownTaskLine(n.body_md || "", blk.lineIdx);
                                    if (next !== n.body_md) {
                                      props.onQuickBodyChange?.(n, next);
                                    }
                                  }}
                                >
                                  {isDone ? "☑" : "☐"}
                                </button>
                              </Show>{" "}
                              <For each={tokenizeInline(blk.text)}>
                                {(tok) =>
                                  tok.kind === "wikilink" ? (
                                    <button
                                      type="button"
                                      class="md-wikilink"
                                      data-target={tok.target}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        closePreview(true);
                                        props.onOpenWikilink?.(tok.target, e.ctrlKey || e.metaKey);
                                      }}
                                    >
                                      {tok.label}
                                    </button>
                                  ) : tok.kind === "bold" ? (
                                    <strong>{tok.text}</strong>
                                  ) : tok.kind === "italic" ? (
                                    <em>{tok.text}</em>
                                  ) : tok.kind === "code" ? (
                                    <code class="md-code">{tok.text}</code>
                                  ) : tok.kind === "color" ? (
                                    <span class={`md-color-${tok.color}`}>{tok.text}</span>
                                  ) : tok.kind === "bg" ? (
                                    <mark class={`md-bg-${tok.color}`}>{tok.text}</mark>
                                  ) : tok.kind === "image" ? (
                                    (() => {
                                      const ext = resolveExternalEmbed(tok.src, tok.alt);
                                      if (ext) {
                                        return (
                                          <a
                                            class="wikilink-hover-embed-pill"
                                            href={ext.sourceUrl}
                                            target="_blank"
                                            rel="noreferrer"
                                            onClick={(e) => e.stopPropagation()}
                                          >
                                            <span>{ext.kind === "iframe" ? "▶" : "🔖"}</span>
                                            <span>{ext.providerLabel}</span>
                                            <Show when={ext.title && ext.title !== ext.providerLabel}>
                                              <span class="muted">· {ext.title}</span>
                                            </Show>
                                          </a>
                                        );
                                      }
                                      const src = safeMediaUrl(tok.src);
                                      return src ? (
                                        <img
                                          class="wikilink-hover-img"
                                          src={src}
                                          alt={tok.alt || ""}
                                          loading="lazy"
                                          decoding="async"
                                        />
                                      ) : null;
                                    })()
                                  ) : tok.kind === "comment" ? null : (
                                    <span>{"text" in tok ? tok.text : "label" in tok ? tok.label : ""}</span>
                                  )
                                }
                              </For>
                            </div>
                          );
                        }
                        if (blk.kind === "callout") {
                          return (
                            <div class={`wikilink-hover-callout tone-${blk.tone}`}>
                              <strong>{blk.title}</strong>
                              <Show when={blk.lines.length > 0}>
                                <div>{stripInlineColorMarkup(blk.lines.slice(0, 3).join(" "))}</div>
                              </Show>
                            </div>
                          );
                        }
                        if (blk.kind === "quote") {
                          return (
                            <blockquote class="wikilink-hover-quote">
                              {stripInlineColorMarkup(blk.text)}
                            </blockquote>
                          );
                        }
                        if (blk.kind === "para") {
                          return (
                            <p class="wikilink-hover-p">
                              <For each={tokenizeInline(blk.text)}>
                                {(tok) =>
                                  tok.kind === "wikilink" ? (
                                    <button
                                      type="button"
                                      class="md-wikilink"
                                      data-target={tok.target}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        closePreview(true);
                                        props.onOpenWikilink?.(tok.target, e.ctrlKey || e.metaKey);
                                      }}
                                    >
                                      {tok.label}
                                    </button>
                                  ) : tok.kind === "bold" ? (
                                    <strong>{tok.text}</strong>
                                  ) : tok.kind === "italic" ? (
                                    <em>{tok.text}</em>
                                  ) : tok.kind === "code" ? (
                                    <code class="md-code">{tok.text}</code>
                                  ) : tok.kind === "color" ? (
                                    <span class={`md-color-${tok.color}`}>{tok.text}</span>
                                  ) : tok.kind === "bg" ? (
                                    <mark class={`md-bg-${tok.color}`}>{tok.text}</mark>
                                  ) : tok.kind === "image" ? (
                                    (() => {
                                      const ext = resolveExternalEmbed(tok.src, tok.alt);
                                      if (ext) {
                                        return (
                                          <a
                                            class="wikilink-hover-embed-pill"
                                            href={ext.sourceUrl}
                                            target="_blank"
                                            rel="noreferrer"
                                            onClick={(e) => e.stopPropagation()}
                                          >
                                            <span>{ext.kind === "iframe" ? "▶" : "🔖"}</span>
                                            <span>{ext.providerLabel}</span>
                                            <Show when={ext.title && ext.title !== ext.providerLabel}>
                                              <span class="muted">· {ext.title}</span>
                                            </Show>
                                          </a>
                                        );
                                      }
                                      const src = safeMediaUrl(tok.src);
                                      return src ? (
                                        <img
                                          class="wikilink-hover-img"
                                          src={src}
                                          alt={tok.alt || ""}
                                          loading="lazy"
                                          decoding="async"
                                        />
                                      ) : null;
                                    })()
                                  ) : tok.kind === "comment" ? null : (
                                    <span>{"text" in tok ? tok.text : "label" in tok ? tok.label : ""}</span>
                                  )
                                }
                              </For>
                            </p>
                          );
                        }
                        return null;
                      }}
                    </For>
                  </Show>
                </Show>
              </div>
            </div>
          );
        })()}
        <Show when={pinned() && nested() && liveNestedNode()}>
          {(() => {
            const nhc = () => nested()!;
            const nNode = () => liveNestedNode()!;
            return (
              <div
                class="wikilink-hover-card rich nested"
                style={{
                  position: "fixed",
                  left: `${nhc().left}px`,
                  top: `${nhc().top}px`,
                  "z-index": "130",
                }}
                onMouseEnter={() => {
                  overNestedCard = true;
                  if (nestedHideTimer !== undefined) {
                    window.clearTimeout(nestedHideTimer);
                    nestedHideTimer = undefined;
                  }
                }}
                onMouseLeave={() => {
                  overNestedCard = false;
                  if (nestedHideTimer !== undefined) window.clearTimeout(nestedHideTimer);
                  nestedHideTimer = window.setTimeout(() => {
                    nestedHideTimer = undefined;
                    if (!overNestedCard) setNested(null);
                  }, 150);
                }}
              >
                <div class="wikilink-hover-head">
                  <div class="wikilink-hover-title-col">
                    <button
                      type="button"
                      class="wikilink-hover-title-btn"
                      title="Open page"
                      onClick={() => {
                        const n = nNode();
                        closePreview(true);
                        props.onOpenNode(n);
                      }}
                    >
                      <span class="wikilink-hover-icon">{pageIcon(nNode())}</span>
                      <span class="wikilink-hover-title">{nNode().title || "Untitled"}</span>
                    </button>
                    <Show when={nestedParentTrail() || nhc().heading}>
                      <div class="wikilink-hover-sub">
                        <Show when={nestedParentTrail()}>
                          <span>{nestedParentTrail()}</span>
                        </Show>
                        <Show when={nestedParentTrail() && nhc().heading}>
                          <span> · </span>
                        </Show>
                        <Show when={nhc().heading}>
                          <span class="wikilink-hover-anchor">#{nhc().heading}</span>
                        </Show>
                      </div>
                    </Show>
                  </div>
                  <div class="wikilink-hover-head-actions">
                    <span class="pill">{nNode().models[0] ?? nNode().kind}</span>
                    <button
                      type="button"
                      class="wikilink-hover-act"
                      title="Pin this page as the main card"
                      onClick={(e) => {
                        e.stopPropagation();
                        const cur = nhc();
                        setActive((prev) =>
                          prev
                            ? {
                                ...prev,
                                nodeId: cur.nodeId,
                                heading: cur.heading,
                              }
                            : cur,
                        );
                        setPinned(true);
                        closeNested();
                      }}
                    >
                      📌
                    </button>
                    <Show when={props.onOpenNodeInSplit}>
                      <button
                        type="button"
                        class="wikilink-hover-act"
                        title="Open in split view"
                        onClick={(e) => {
                          e.stopPropagation();
                          const n = nNode();
                          closePreview(true);
                          props.onOpenNodeInSplit?.(n);
                        }}
                      >
                        ◫
                      </button>
                    </Show>
                    <Show when={props.onOpenNodeNewTab}>
                      <button
                        type="button"
                        class="wikilink-hover-act"
                        title="Open in new tab"
                        onClick={(e) => {
                          e.stopPropagation();
                          const n = nNode();
                          closePreview(true);
                          props.onOpenNodeNewTab?.(n);
                        }}
                      >
                        ↗
                      </button>
                    </Show>
                  </div>
                </div>

                <Show when={nestedVisibleProps().length > 0}>
                  <div class="wikilink-hover-props">
                    <For each={nestedVisibleProps()}>
                      {([k, v]) => (
                        <span class="wikilink-hover-prop">
                          <span class="muted">{k}:</span> {v}
                        </span>
                      )}
                    </For>
                  </div>
                </Show>

                <div class="wikilink-hover-body">
                  <Show
                    when={!nNode().body_omitted}
                    fallback={
                      <Show when={showNestedLoadingHint()}>
                        <div class="muted wikilink-hover-loading">Loading preview…</div>
                      </Show>
                    }
                  >
                    <Show
                      when={nestedBlocks().length > 0}
                      fallback={<div class="muted" style="font-size: 12px">Empty page</div>}
                    >
                      <For each={nestedBlocks()}>
                        {(blk) => {
                          if (blk.kind === "heading") {
                            const cls = `wikilink-hover-h h${Math.min(3, blk.level)}`;
                            return <div class={cls}>{stripInlineColorMarkup(blk.text)}</div>;
                          }
                          if (blk.kind === "hr") return <hr class="wikilink-hover-hr" />;
                          if (blk.kind === "code") {
                            return <pre class="wikilink-hover-code">{blk.code.slice(0, 260)}</pre>;
                          }
                          if (blk.kind === "toggle") {
                            return (
                              <div class="wikilink-hover-quote">
                                <strong>▸ {stripInlineColorMarkup(blk.summary)}</strong>
                              </div>
                            );
                          }
                          if (blk.kind === "task" || blk.kind === "bullet" || blk.kind === "ordered") {
                            const isDone = blk.kind === "task" && blk.checked;
                            return (
                              <div class={isDone ? "wikilink-hover-li is-done" : "wikilink-hover-li"}>
                                <Show
                                  when={blk.kind === "task" && props.onQuickBodyChange}
                                  fallback={
                                    <span class="wikilink-hover-check">
                                      {blk.kind === "task"
                                        ? blk.checked
                                          ? "☑"
                                          : "☐"
                                        : blk.kind === "ordered"
                                          ? `${blk.num}.`
                                          : "•"}
                                    </span>
                                  }
                                >
                                  <button
                                    type="button"
                                    class="wikilink-hover-task-btn"
                                    title={isDone ? "Mark incomplete" : "Mark complete"}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (blk.kind !== "task") return;
                                      const n = nNode();
                                      const next = toggleMarkdownTaskLine(n.body_md || "", blk.lineIdx);
                                      if (next !== n.body_md) {
                                        props.onQuickBodyChange?.(n, next);
                                      }
                                    }}
                                  >
                                    {isDone ? "☑" : "☐"}
                                  </button>
                                </Show>{" "}
                                {stripInlineColorMarkup(blk.text)}
                              </div>
                            );
                          }
                          if (blk.kind === "callout") {
                            return (
                              <div class={`wikilink-hover-callout tone-${blk.tone}`}>
                                <strong>{blk.title}</strong>
                                <Show when={blk.lines.length > 0}>
                                  <div>{stripInlineColorMarkup(blk.lines.slice(0, 3).join(" "))}</div>
                                </Show>
                              </div>
                            );
                          }
                          if (blk.kind === "quote") {
                            return (
                              <blockquote class="wikilink-hover-quote">
                                {stripInlineColorMarkup(blk.text)}
                              </blockquote>
                            );
                          }
                          if (blk.kind === "para") {
                            return <p class="wikilink-hover-p">{stripInlineColorMarkup(blk.text)}</p>;
                          }
                          return null;
                        }}
                      </For>
                    </Show>
                  </Show>
                </div>
              </div>
            );
          })()}
        </Show>
      </Portal>
    </Show>
  );
}
