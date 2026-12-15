import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onSettled,
  Show,
  type Element as SolidElement,
} from "solid-js";
import { type TrackrNode } from "./api";
import { extractChronicleExcerpt } from "./chronicleEngine";
import { resolveLightboxMedia } from "./collectionViewsEngine";
import { COVER_GRADIENTS } from "./pageCovers";
import { isTypingTarget } from "./shortcuts";

export interface LightboxViewProps {
  nodes: TrackrNode[];
  imageField?: string;
  visibleCols: string[];
  blobBaseUrl?: string;
  keyboardActive?: boolean;
  resetTick?: number;
  onExitUp?: () => void;
  onExitDown?: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onDeleteNode?: (node: TrackrNode) => void;
  renderPropCell?: (node: TrackrNode, col: string) => SolidElement;
  renderPropBadge?: (node: TrackrNode, col: string) => SolidElement;
}

function fallbackGradient(id: number): string {
  return COVER_GRADIENTS[Math.abs(id) % COVER_GRADIENTS.length].css;
}

export function LightboxView(props: LightboxViewProps) {
  const [selectedId, setSelectedId] = createSignal<number | null>(null);
  const [containFit, setContainFit] = createSignal(false);
  let rootRef: HTMLDivElement | undefined;

  const media = createMemo(() =>
    resolveLightboxMedia(props.nodes, props.imageField, props.blobBaseUrl),
  );

  const activeIdx = createMemo(() => {
    const list = media();
    if (list.length === 0) return -1;
    const id = selectedId();
    if (id !== null) {
      const idx = list.findIndex((m) => m.node.id === id);
      if (idx >= 0) return idx;
    }
    return 0;
  });

  const activeItem = createMemo(() => {
    const idx = activeIdx();
    return idx >= 0 ? media()[idx] : null;
  });

  function selectIdx(nextIdx: number) {
    const list = media();
    if (list.length === 0) return;
    const wrapped = ((nextIdx % list.length) + list.length) % list.length;
    const target = list[wrapped];
    setSelectedId(target.node.id);
    queueMicrotask(() => {
      rootRef
        ?.querySelector(`.lb-thumb[data-item-id="${target.node.id}"]`)
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }

  function leaveCollection(dir: 1 | -1): boolean {
    const exit = dir > 0 ? props.onExitDown : props.onExitUp;
    if (!exit) return false;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    exit();
    return true;
  }

  createEffect(
    () => props.resetTick ?? 0,
    (tick, prev) => {
      if (prev === undefined || tick === prev) return;
      setContainFit(false);
    },
  );

  onSettled(() => {
    const wrap = rootRef?.closest(".base-wrap");
    const onFocusItem = (ev: Event) => {
      const nodeId = (ev as CustomEvent<{ nodeId?: number }>).detail?.nodeId;
      if (typeof nodeId === "number") setSelectedId(nodeId);
    };
    const onKey = (e: KeyboardEvent) => {
      const activeInWrap = Boolean(wrap?.contains(document.activeElement));
      if (!props.keyboardActive && !activeInWrap) return;
      if (isTypingTarget(e.target)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;
      const low = e.key.toLowerCase();
      if (e.key === "ArrowRight" || low === "l") {
        e.preventDefault();
        e.stopPropagation();
        selectIdx(activeIdx() + 1);
      } else if (e.key === "ArrowLeft" || low === "h") {
        e.preventDefault();
        e.stopPropagation();
        selectIdx(activeIdx() - 1);
      } else if (e.key === "ArrowDown" || low === "j") {
        e.preventDefault();
        e.stopPropagation();
        leaveCollection(1);
      } else if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        e.stopPropagation();
        leaveCollection(-1);
      } else if (e.key === "Enter") {
        const cur = activeItem();
        if (cur) {
          e.preventDefault();
          e.stopPropagation();
          props.onOpenNode(cur.node);
        }
      } else if (e.key === "Delete" && props.onDeleteNode) {
        const cur = activeItem();
        if (cur) {
          e.preventDefault();
          e.stopPropagation();
          props.onDeleteNode(cur.node);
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

  return (
    <div ref={rootRef} class="lightbox-view">
      <Show
        when={activeItem()}
        fallback={<div class="base-empty">No items in this lightbox yet.</div>}
      >
        {(item) => (
          <>
            <div
              class={containFit() ? "lb-stage contain" : "lb-stage"}
              style={
                item().cover?.kind === "gradient"
                  ? { background: item().cover!.kind === "gradient" ? (item().cover as { css: string }).css : undefined }
                  : !item().cover
                    ? { background: fallbackGradient(item().node.id) }
                    : undefined
              }
            >
              <Show
                when={item().cover?.kind === "image"}
                fallback={
                  <div class="lb-fallback-card">
                    <div class="lb-fallback-title">{item().node.title || "Untitled"}</div>
                    <Show when={extractChronicleExcerpt(item().node)}>
                      {(ex) => <p class="lb-fallback-excerpt">{ex()}</p>}
                    </Show>
                  </div>
                }
              >
                <img
                  class="lb-hero-img"
                  src={(item().cover as { kind: "image"; url: string }).url}
                  alt={item().node.title || "Media"}
                />
              </Show>

              <Show when={media().length > 1}>
                <button
                  type="button"
                  class="lb-nav prev"
                  aria-label="Previous item"
                  onClick={() => selectIdx(activeIdx() - 1)}
                >
                  ‹
                </button>
                <button
                  type="button"
                  class="lb-nav next"
                  aria-label="Next item"
                  onClick={() => selectIdx(activeIdx() + 1)}
                >
                  ›
                </button>
              </Show>

              <div class="lb-top-controls">
                <span class="lb-counter">
                  {activeIdx() + 1} / {media().length}
                </span>
                <Show when={item().cover?.kind === "image"}>
                  <button
                    type="button"
                    class="lb-fit-btn"
                    onClick={() => setContainFit(!containFit())}
                  >
                    {containFit() ? "Fill" : "Fit"}
                  </button>
                </Show>
              </div>

              <div class="lb-caption-bar">
                <div class="lb-caption-left">
                  <strong class="lb-caption-title">{item().node.title || "Untitled"}</strong>
                  <Show when={props.visibleCols.length > 0 && (props.renderPropCell || props.renderPropBadge)}>
                    <div class="lb-caption-props">
                      <For each={props.visibleCols.slice(0, 3)}>
                        {(col) =>
                          props.renderPropCell
                            ? props.renderPropCell(item().node, col)
                            : props.renderPropBadge!(item().node, col)
                        }
                      </For>
                    </div>
                  </Show>
                </div>
                <button
                  type="button"
                  class="ghost-tool"
                  onClick={() => props.onOpenNode(item().node)}
                >
                  Open ›
                </button>
              </div>
            </div>

            <div class="lb-filmstrip">
              <For each={media()}>
                {(m, idx) => {
                  const isSel = () => idx() === activeIdx();
                  return (
                    <button
                      type="button"
                      data-item-id={m.node.id}
                      class={isSel() ? "lb-thumb row-focused active" : "lb-thumb"}
                      style={
                        m.cover?.kind === "gradient"
                          ? { background: m.cover.css }
                          : !m.cover
                            ? { background: fallbackGradient(m.node.id) }
                            : undefined
                      }
                      onClick={() => selectIdx(idx())}
                      onDblClick={() => props.onOpenNode(m.node)}
                    >
                      <Show when={m.cover?.kind === "image"}>
                        <img
                          class="lb-thumb-img"
                          src={(m.cover as { kind: "image"; url: string }).url}
                          alt={m.node.title || "Thumbnail"}
                        />
                      </Show>
                      <span class="lb-thumb-label">{m.node.title || "Untitled"}</span>
                    </button>
                  );
                }}
              </For>
            </div>
          </>
        )}
      </Show>
    </div>
  );
}
