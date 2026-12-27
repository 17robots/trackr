import "./styles/03-collections-views.css";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  type Element as SolidElement,
} from "solid-js";
import { type TrackrNode } from "./api";
import { leaveCollectionEdge, useCollectionViewBindings } from "./collection/viewKeys";
import { resolveLightboxMedia } from "./collectionViewsEngine";
import { extractPlainMarkdownExcerpt } from "./markdownHelpers";
import { createKeySelector, shallowArrayEqual } from "./reactive";

const EDITORIAL_ACCENTS = [
  "#7aa2e3", // soft slate-blue
  "#7db89c", // muted sage
  "#c9a26b", // warm ochre
  "#a38bd4", // muted violet
  "#c98492", // dusty rose
  "#6fb1bd", // muted teal
  "#9aa3b2", // cool pewter
  "#b89477", // warm sand
];

function editorialAccent(id: number): string {
  return EDITORIAL_ACCENTS[Math.abs(id) % EDITORIAL_ACCENTS.length];
}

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

const FILMSTRIP_WINDOW_THRESHOLD = 80;
const FILMSTRIP_WINDOW_RADIUS = 30;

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

  const activeNodeId = createMemo(() => activeItem()?.node.id ?? null);
  const isThumbSelected = createKeySelector(activeNodeId);

  // Window large filmstrips (±30 items around active index) so full-res image bitmaps
  // don't flood WebKit / browser memory when a collection has hundreds of photos.
  // Keep direct references to `media()` items (no fresh wrapper objects) so Solid `<For>`
  // only mounts/unmounts entering/exiting thumbnails instead of remounting all 61 images.
  const filmstripBounds = createMemo(
    () => {
      const len = media().length;
      if (len <= FILMSTRIP_WINDOW_THRESHOLD) {
        return { start: 0, end: len };
      }
      const center = Math.max(0, activeIdx());
      const start = Math.max(0, center - FILMSTRIP_WINDOW_RADIUS);
      const end = Math.min(len, center + FILMSTRIP_WINDOW_RADIUS + 1);
      return { start, end };
    },
    { equals: (a, b) => a.start === b.start && a.end === b.end },
  );

  const filmstripItems = createMemo(
    () => {
      const list = media();
      const { start, end } = filmstripBounds();
      if (start === 0 && end === list.length) return list;
      return list.slice(start, end);
    },
    { equals: shallowArrayEqual },
  );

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
    return leaveCollectionEdge(dir, props.onExitUp, props.onExitDown);
  }

  createEffect(
    () => props.resetTick ?? 0,
    (tick, prev) => {
      if (prev === undefined || tick === prev) return;
      setContainFit(false);
    },
  );

  useCollectionViewBindings({
    getRoot: () => rootRef,
    isKeyboardActive: () => Boolean(props.keyboardActive),
    onFocusItem: (nodeId) => setSelectedId(nodeId),
    onKeyDown: (e) => {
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
        if (!leaveCollection(1)) selectIdx(activeIdx() + 1);
      } else if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        e.stopPropagation();
        if (!leaveCollection(-1)) selectIdx(activeIdx() - 1);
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
    },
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
              class={[
                "lb-stage",
                containFit() ? "contain" : "",
                !item().cover ? "is-editorial" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              style={
                item().cover?.kind === "gradient"
                  ? { background: (item().cover as { css: string }).css }
                  : !item().cover
                    ? { "--lb-accent": editorialAccent(item().node.id) }
                    : undefined
              }
            >
              <Show
                when={item().cover?.kind === "image"}
                fallback={
                  <div class="lb-fallback-card">
                    <div class="lb-fallback-accent" aria-hidden="true" />
                    <div class="lb-fallback-title">{item().node.title || "Untitled"}</div>
                    <Show
                      when={extractPlainMarkdownExcerpt(item().node.body_md, 240)}
                      fallback={<p class="lb-fallback-empty">No cover image or preview text yet</p>}
                    >
                      {(ex) => <p class="lb-fallback-excerpt">{ex()}</p>}
                    </Show>
                  </div>
                }
              >
                <img
                  class="lb-hero-img"
                  src={(item().cover as { kind: "image"; url: string }).url}
                  alt={item().node.title || "Media"}
                  decoding="async"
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
              <Show when={filmstripBounds().start > 0}>
                <button
                  type="button"
                  class="lb-thumb lb-thumb-more"
                  title={`Show earlier items (${filmstripBounds().start} before)`}
                  onClick={() => selectIdx(Math.max(0, filmstripBounds().start - 1))}
                >
                  <span class="lb-thumb-label">‹ +{filmstripBounds().start}</span>
                </button>
              </Show>
              <For each={filmstripItems()}>
                {(m, i) => {
                  const isSel = () => isThumbSelected(m.node.id);
                  return (
                    <button
                      type="button"
                      data-item-id={m.node.id}
                      class={[
                        "lb-thumb",
                        isSel() ? "row-focused active" : "",
                        !m.cover ? "is-editorial" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      style={
                        m.cover?.kind === "gradient"
                          ? { background: m.cover.css }
                          : !m.cover
                            ? { "--lb-accent": editorialAccent(m.node.id) }
                            : undefined
                      }
                      onClick={() => selectIdx(filmstripBounds().start + i())}
                      onDblClick={() => props.onOpenNode(m.node)}
                    >
                      <Show
                        when={m.cover?.kind === "image"}
                        fallback={
                          <Show when={!m.cover}>
                            <span class="lb-thumb-bar" aria-hidden="true" />
                            <span class="lb-thumb-excerpt">
                              {extractPlainMarkdownExcerpt(m.node.body_md, 48) || "Note"}
                            </span>
                          </Show>
                        }
                      >
                        <img
                          class="lb-thumb-img"
                          src={(m.cover as { kind: "image"; url: string }).url}
                          alt={m.node.title || "Thumbnail"}
                          loading="lazy"
                          decoding="async"
                        />
                      </Show>
                      <span class="lb-thumb-label">{m.node.title || "Untitled"}</span>
                    </button>
                  );
                }}
              </For>
              <Show when={filmstripBounds().end < media().length}>
                <button
                  type="button"
                  class="lb-thumb lb-thumb-more"
                  title={`Show later items (${media().length - filmstripBounds().end} more)`}
                  onClick={() => selectIdx(Math.min(media().length - 1, filmstripBounds().end))}
                >
                  <span class="lb-thumb-label">+{media().length - filmstripBounds().end} ›</span>
                </button>
              </Show>
            </div>
          </>
        )}
      </Show>
    </div>
  );
}
