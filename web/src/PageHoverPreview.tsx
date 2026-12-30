import "./styles/04-hover-preview.css";
import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show, type Accessor } from "solid-js";
import { Portal } from "@solidjs/web";
import { buildBreadcrumb, isInternalPropKey, type TrackrNode } from "./api";
import { isNodeBodyOmitted, resolveNodeBody } from "./app/nodeBodyStore";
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

interface HoverPreviewCardProps {
  ref?: (el: HTMLDivElement) => void;
  class: string;
  style: Record<string, string>;
  node: TrackrNode;
  heading: string | null;
  parentTrail: string;
  visibleProps: Array<[string, string]>;
  blocks: PreviewMarkdownBlock[];
  showLoadingHint: boolean;
  richInline?: boolean;
  childPages?: { items: TrackrNode[]; total: number };
  isNested?: boolean;
  pinned?: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onHeaderPointerDown?: (e: PointerEvent) => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenNodeInSplit?: (node: TrackrNode) => void;
  onOpenWikilink?: (target: string, inNewTab?: boolean) => void;
  onQuickBodyChange?: (node: TrackrNode, nextBody: string) => void;
  onClosePreview: () => void;
  onTogglePin?: () => void;
  onPromotePin?: () => void;
}

function HoverPreviewInline(props: {
  text: string;
  onOpenWikilink: (target: string, inNewTab: boolean) => void;
}) {
  return (
    <For each={tokenizeInline(props.text)}>
      {(tok) =>
        tok.kind === "wikilink" ? (
          <button
            type="button"
            class="md-wikilink"
            data-target={tok.target}
            onClick={(e) => {
              e.stopPropagation();
              props.onOpenWikilink(tok.target, e.ctrlKey || e.metaKey);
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
  );
}

function HoverPreviewCard(props: HoverPreviewCardProps) {
  const openWikilink = (target: string, inNewTab: boolean) => {
    props.onClosePreview();
    props.onOpenWikilink?.(target, inNewTab);
  };

  return (
    <div
      ref={props.ref}
      class={props.class}
      style={props.style}
      onMouseEnter={props.onMouseEnter}
      onMouseLeave={props.onMouseLeave}
    >
      <div class="wikilink-hover-head" onPointerDown={props.onHeaderPointerDown}>
        <div class="wikilink-hover-title-col">
          <button
            type="button"
            class="wikilink-hover-title-btn"
            title="Open page"
            onClick={() => {
              const n = props.node;
              props.onClosePreview();
              props.onOpenNode(n);
            }}
          >
            <span class="wikilink-hover-icon">{pageIcon(props.node)}</span>
            <span class="wikilink-hover-title">{props.node.title || "Untitled"}</span>
          </button>
          <Show when={props.parentTrail || props.heading}>
            <div class="wikilink-hover-sub">
              <Show when={props.parentTrail}>
                <span>{props.parentTrail}</span>
              </Show>
              <Show when={props.parentTrail && props.heading}>
                <span> · </span>
              </Show>
              <Show when={props.heading}>
                <span class="wikilink-hover-anchor">#{props.heading}</span>
              </Show>
            </div>
          </Show>
        </div>
        <div class="wikilink-hover-head-actions">
          <span class="pill">{props.node.models[0] ?? props.node.kind}</span>
          <Show when={props.isNested && props.onPromotePin}>
            <button
              type="button"
              class="wikilink-hover-act"
              title="Pin this page as the main card"
              onClick={(e) => {
                e.stopPropagation();
                props.onPromotePin?.();
              }}
            >
              📌
            </button>
          </Show>
          <Show when={props.onOpenNodeInSplit}>
            <button
              type="button"
              class="wikilink-hover-act"
              title="Open in split view"
              onClick={(e) => {
                e.stopPropagation();
                const n = props.node;
                props.onClosePreview();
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
                const n = props.node;
                props.onClosePreview();
                props.onOpenNodeNewTab?.(n);
              }}
            >
              ↗
            </button>
          </Show>
          <Show when={!props.isNested && props.onTogglePin}>
            <button
              type="button"
              class={props.pinned ? "wikilink-hover-act active" : "wikilink-hover-act"}
              title={props.pinned ? "Unpin preview" : "Pin preview open"}
              onClick={(e) => {
                e.stopPropagation();
                props.onTogglePin?.();
              }}
            >
              📌
            </button>
          </Show>
          <Show when={!props.isNested && props.pinned}>
            <button
              type="button"
              class="wikilink-hover-act"
              title="Close preview (Esc)"
              onClick={(e) => {
                e.stopPropagation();
                props.onClosePreview();
              }}
            >
              ×
            </button>
          </Show>
        </div>
      </div>

      <Show when={props.visibleProps.length > 0}>
        <div class="wikilink-hover-props">
          <For each={props.visibleProps}>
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
          when={!isNodeBodyOmitted(props.node)}
          fallback={
            <Show when={props.showLoadingHint}>
              <div class="muted wikilink-hover-loading">Loading preview…</div>
            </Show>
          }
        >
          <Show
            when={props.blocks.length > 0}
            fallback={
              <Show
                when={(props.childPages?.total ?? 0) > 0}
                fallback={<div class="muted" style="font-size: 12px">Empty page</div>}
              >
                <div class="wikilink-hover-children">
                  <div class="wikilink-hover-children-head">
                    {props.childPages!.total} {props.childPages!.total === 1 ? "subpage" : "subpages"}
                  </div>
                  <For each={props.childPages!.items}>
                    {(child) => (
                      <button
                        type="button"
                        class="wikilink-hover-child-row"
                        data-preview-node-id={String(child.id)}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onClosePreview();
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
                  <Show when={props.childPages!.total > props.childPages!.items.length}>
                    <div class="muted" style="font-size: 11px; padding: 2px 4px">
                      +{props.childPages!.total - props.childPages!.items.length} more
                    </div>
                  </Show>
                </div>
              </Show>
            }
          >
            <For each={props.blocks}>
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
                            const n = props.node;
                            const curBody = resolveNodeBody(n);
                            const next = toggleMarkdownTaskLine(curBody, blk.lineIdx);
                            if (next !== curBody) {
                              props.onQuickBodyChange?.(n, next);
                            }
                          }}
                        >
                          {isDone ? "☑" : "☐"}
                        </button>
                      </Show>{" "}
                      <Show when={props.richInline} fallback={stripInlineColorMarkup(blk.text)}>
                        <HoverPreviewInline text={blk.text} onOpenWikilink={openWikilink} />
                      </Show>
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
                      <Show when={props.richInline} fallback={stripInlineColorMarkup(blk.text)}>
                        <HoverPreviewInline text={blk.text} onOpenWikilink={openWikilink} />
                      </Show>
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
      return node && isNodeBodyOmitted(node) ? node.id : null;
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
      return node && isNodeBodyOmitted(node) ? node.id : null;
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

  const computeParentTrail = (n: TrackrNode | null): string =>
    n ? buildBreadcrumb(n.parent_id, props.nodesById(), { sep: " › ", maxDepth: 3, excludeId: n.id, fallbackTitle: "Untitled" }) : "";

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
    if (!n || isNodeBodyOmitted(n)) return [] as PreviewMarkdownBlock[];
    const parsed = parseMarkdownBlocks(stripEmbedMarkersForPreview(resolveNodeBody(n)));
    return sliceBlocksFromHeading(parsed, nested()?.heading ?? null);
  });

  const blocks = createMemo(() => {
    const n = liveNode();
    if (!n || isNodeBodyOmitted(n)) return [] as PreviewMarkdownBlock[];
    const parsed = parseMarkdownBlocks(stripEmbedMarkersForPreview(resolveNodeBody(n)));
    return sliceBlocksFromHeading(parsed, active()?.heading ?? null);
  });

  const childPages = createMemo(() => {
    const n = liveNode();
    if (!n || isNodeBodyOmitted(n) || blocks().length > 0) return { items: [] as TrackrNode[], total: 0 };
    const all = props.nodes().filter((c) => c.parent_id === n.id);
    return { items: all.slice(0, 6), total: all.length };
  });

  const handleHeaderPointerDown = (e: PointerEvent) => {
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
  };

  return (
    <Show when={active() && liveNode()}>
      <Portal>
        <HoverPreviewCard
          ref={(el) => {
            cardEl = el;
          }}
          class={pinned() ? "wikilink-hover-card rich pinned" : "wikilink-hover-card rich"}
          style={
            active()!.bottom !== undefined && !pinned()
              ? {
                  position: "fixed",
                  left: `${active()!.left}px`,
                  bottom: `${active()!.bottom}px`,
                  "z-index": "120",
                }
              : {
                  position: "fixed",
                  left: `${active()!.left}px`,
                  top: `${active()!.top}px`,
                  "z-index": "120",
                }
          }
          node={liveNode()!}
          heading={active()!.heading}
          parentTrail={parentTrail()}
          visibleProps={visibleProps()}
          blocks={blocks()}
          showLoadingHint={showLoadingHint()}
          richInline={true}
          childPages={childPages()}
          pinned={pinned()}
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
          onHeaderPointerDown={handleHeaderPointerDown}
          onOpenNode={props.onOpenNode}
          onOpenNodeNewTab={props.onOpenNodeNewTab}
          onOpenNodeInSplit={props.onOpenNodeInSplit}
          onOpenWikilink={props.onOpenWikilink}
          onQuickBodyChange={props.onQuickBodyChange}
          onClosePreview={() => closePreview(true)}
          onTogglePin={() => {
            const nextPinned = !pinned();
            setPinned(nextPinned);
            if (!nextPinned) closeNested();
          }}
        />
        <Show when={pinned() && nested() && liveNestedNode()}>
          <HoverPreviewCard
            class="wikilink-hover-card rich nested"
            style={{
              position: "fixed",
              left: `${nested()!.left}px`,
              top: `${nested()!.top}px`,
              "z-index": "130",
            }}
            node={liveNestedNode()!}
            heading={nested()!.heading}
            parentTrail={nestedParentTrail()}
            visibleProps={nestedVisibleProps()}
            blocks={nestedBlocks()}
            showLoadingHint={showNestedLoadingHint()}
            isNested={true}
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
            onOpenNode={props.onOpenNode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onOpenNodeInSplit={props.onOpenNodeInSplit}
            onQuickBodyChange={props.onQuickBodyChange}
            onClosePreview={() => closePreview(true)}
            onPromotePin={() => {
              const cur = nested();
              if (!cur) return;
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
          />
        </Show>
      </Portal>
    </Show>
  );
}
