import {
  createEffect,
  createSignal,
  For,
  onSettled,
  Show,
  type Element as SolidElement,
} from "solid-js";
import { type PropValue, type TrackrNode } from "./api";
import { MarkdownPreview } from "./editor/ReadingView";
import { isTypingTarget } from "./shortcuts";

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
  onQuickCreate?: (title: string, initialProps?: Record<string, PropValue>) => Promise<void>;
  onDeleteNode?: (node: TrackrNode) => void;
  renderPropBadge?: (node: TrackrNode, col: string) => SolidElement;
  renderPropCell?: (node: TrackrNode, col: string) => SolidElement;
}

function toggleTaskAt(md: string, lineIdx: number): string {
  const lines = md.split("\n");
  if (lineIdx < 0 || lineIdx >= lines.length) return md;
  const line = lines[lineIdx];
  if (/^\s*[-*+]\s+\[[ xX]\]/.test(line)) {
    lines[lineIdx] = line.replace(/\[([ xX])\]/, (_, ch) => (ch === " " ? "[x]" : "[ ]"));
    return lines.join("\n");
  }
  return md;
}

export function FeedView(props: FeedViewProps) {
  const [focusedId, setFocusedId] = createSignal<number | null>(null);
  const [toggledIds, setToggledIds] = createSignal<Record<number, boolean>>({});
  const [quickTitle, setQuickTitle] = createSignal("");
  let rootRef: HTMLDivElement | undefined;

  const isExpanded = (id: number): boolean => {
    const ov = toggledIds()[id];
    return ov !== undefined ? ov : Boolean(props.showFull);
  };

  function toggleExpand(id: number) {
    setToggledIds((prev) => ({ ...prev, [id]: !isExpanded(id) }));
  }

  function focusEntry(id: number) {
    setFocusedId(id);
    queueMicrotask(() => {
      rootRef
        ?.querySelector(`.feed-card[data-item-id="${id}"]`)
        ?.scrollIntoView({ block: "nearest" });
    });
  }

  function leaveCollection(dir: 1 | -1): boolean {
    const exit = dir > 0 ? props.onExitDown : props.onExitUp;
    if (!exit) return false;
    setFocusedId(null);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    exit();
    return true;
  }

  createEffect(
    () => props.resetTick ?? 0,
    (tick, prev) => {
      if (prev === undefined || tick === prev) return;
      setFocusedId(null);
    },
  );

  onSettled(() => {
    const wrap = rootRef?.closest(".base-wrap");
    const onFocusItem = (ev: Event) => {
      const nodeId = (ev as CustomEvent<{ nodeId?: number }>).detail?.nodeId;
      if (typeof nodeId === "number") focusEntry(nodeId);
    };
    const onKey = (e: KeyboardEvent) => {
      const activeInWrap = Boolean(wrap?.contains(document.activeElement));
      if (!props.keyboardActive && !activeInWrap) return;
      if (isTypingTarget(e.target)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;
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
        if (idx <= 0) leaveCollection(-1);
        else focusEntry(list[idx - 1].id);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight" || low === "h" || low === "l") {
        e.preventDefault();
        e.stopPropagation();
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
    };
    window.addEventListener("keydown", onKey);
    wrap?.addEventListener("trackr:collection-focus-item", onFocusItem);
    return () => {
      window.removeEventListener("keydown", onKey);
      wrap?.removeEventListener("trackr:collection-focus-item", onFocusItem);
    };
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
          <For each={props.nodes}>
            {(n) => {
              const isFoc = () => focusedId() === n.id;
              const expanded = () => isExpanded(n.id);
              const isLong = () => (n.body_md || "").length > 340 || (n.body_md || "").split("\n").length > 6;
              return (
                <article
                  data-item-id={n.id}
                  class={isFoc() ? "feed-card row-focused" : "feed-card"}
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
                    when={(n.body_md || "").trim().length > 0}
                    fallback={<div class="feed-card-empty muted">No body text yet.</div>}
                  >
                    <div class={expanded() || !isLong() ? "feed-card-body" : "feed-card-body clamped"}>
                      <MarkdownPreview
                        value={n.body_md || ""}
                        readOnly={!props.onUpdateBody}
                        allNodes={props.allNodes ?? props.nodes}
                        blobBaseUrl={props.blobBaseUrl}
                        onModeChange={() => props.onOpenNode(n)}
                        onOpenWikilink={props.onOpenWikilink}
                        onJumpToHeading={() => {}}
                        onOpenLightbox={() => {}}
                        onToggleTask={(lineIdx) => {
                          if (!props.onUpdateBody) return;
                          const next = toggleTaskAt(n.body_md || "", lineIdx);
                          if (next !== n.body_md) props.onUpdateBody(n, next);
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
        </div>
      </Show>
    </div>
  );
}
