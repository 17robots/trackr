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
import {
  notionColorForValue,
  resolveBlobUrl,
  type NotionColor,
  type PropValue,
  type TrackrNode,
} from "./api";
import { leaveCollectionEdge, useCollectionViewBindings } from "./collection/viewKeys";
import { resolveAtlasPins } from "./collectionViewsEngine";
import { extractPlainMarkdownExcerpt } from "./markdownHelpers";

export interface AtlasViewProps {
  nodes: TrackrNode[];
  mapUrl?: string;
  xField: string;
  yField: string;
  colorField?: string;
  colorMap?: Record<string, NotionColor>;
  visibleCols: string[];
  blobBaseUrl?: string;
  keyboardActive?: boolean;
  resetTick?: number;
  labelOf: (n: TrackrNode, field: string) => string;
  onChangeMapUrl?: (url: string) => void;
  onUploadFile?: (file: File) => Promise<{ url: string; filename: string } | null>;
  onQuickPropChange?: (node: TrackrNode, key: string, val: PropValue) => void;
  onQuickPropsChange?: (node: TrackrNode, patch: Record<string, PropValue>) => void;
  onExitUp?: () => void;
  onExitDown?: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onDeleteNode?: (node: TrackrNode) => void;
  renderPropCell?: (node: TrackrNode, col: string) => SolidElement;
  renderPropBadge?: (node: TrackrNode, col: string) => SolidElement;
}

export function AtlasView(props: AtlasViewProps) {
  const atlasGridId = `trackr-atlas-grid-${createUniqueId()}`;
  const [selectedId, setSelectedId] = createSignal<number | null>(null);
  const [placingNodeId, setPlacingNodeId] = createSignal<number | null>(null);
  const [showUnplaced, setShowUnplaced] = createSignal(false);
  const [zoom, setZoom] = createSignal(1);
  const [pan, setPan] = createSignal({ x: 0, y: 0 });
  const [dragPos, setDragPos] = createSignal<{ id: number; xPct: number; yPct: number } | null>(null);
  let rootRef: HTMLDivElement | undefined;
  let stageRef: HTMLDivElement | undefined;
  let canvasRef: HTMLDivElement | undefined;
  let fileInputRef: HTMLInputElement | undefined;

  const pinData = createMemo(() =>
    resolveAtlasPins({
      nodes: props.nodes,
      xField: props.xField,
      yField: props.yField,
      colorField: props.colorField,
      labelOf: props.labelOf,
    }),
  );

  const resolvedMapSrc = createMemo(() => {
    const raw = (props.mapUrl || "").trim();
    if (!raw) return "";
    if (!(raw.startsWith("/") || /^https?:\/\//i.test(raw))) return "";
    return resolveBlobUrl(props.blobBaseUrl, raw);
  });

  const activePin = createMemo(() => {
    const id = selectedId();
    if (id !== null) {
      const hit = pinData().placed.find((p) => p.node.id === id);
      if (hit) return hit;
    }
    return pinData().placed[0] ?? null;
  });

  function setZoomClamped(next: number) {
    setZoom(Math.max(0.5, Math.min(4, +next.toFixed(2))));
  }

  function resetView() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  function clientToPct(clientX: number, clientY: number): { xPct: number; yPct: number } | null {
    const el = canvasRef;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const xPct = Math.max(2, Math.min(98, +(((clientX - rect.left) / rect.width) * 100).toFixed(1)));
    const yPct = Math.max(2, Math.min(98, +(((clientY - rect.top) / rect.height) * 100).toFixed(1)));
    return { xPct, yPct };
  }

  function applyProps(node: TrackrNode, patch: Record<string, PropValue>) {
    if (props.onQuickPropsChange) {
      props.onQuickPropsChange(node, patch);
    } else if (props.onQuickPropChange) {
      for (const [k, v] of Object.entries(patch)) {
        props.onQuickPropChange(node, k, v);
      }
    }
  }

  function placeNodeAt(node: TrackrNode, xPct: number, yPct: number) {
    if (!props.onQuickPropsChange && !props.onQuickPropChange) return;
    applyProps(node, { [props.xField]: xPct, [props.yField]: yPct });
    setSelectedId(node.id);
    setPlacingNodeId(null);
  }

  function unpinNode(node: TrackrNode) {
    if (!props.onQuickPropsChange && !props.onQuickPropChange) return;
    applyProps(node, { [props.xField]: "", [props.yField]: "" });
    if (selectedId() === node.id) setSelectedId(null);
  }

  function handleCanvasClick(e: MouseEvent) {
    const pid = placingNodeId();
    if (pid === null) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(".atlas-pin, .atlas-spotlight, .atlas-zoom-pill")) return;
    const coords = clientToPct(e.clientX, e.clientY);
    const node = props.nodes.find((n) => n.id === pid);
    if (coords && node) {
      placeNodeAt(node, coords.xPct, coords.yPct);
    }
  }

  let cleanupPointerDrag: (() => void) | null = null;
  onCleanup(() => {
    cleanupPointerDrag?.();
    cleanupPointerDrag = null;
  });

  function handlePinPointerDown(e: PointerEvent, node: TrackrNode, xPct: number, yPct: number) {
    e.stopPropagation();
    setSelectedId(node.id);
    if (!props.onQuickPropChange || e.button !== 0) return;
    cleanupPointerDrag?.();
    const startX = e.clientX;
    const startY = e.clientY;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
      moved = true;
      const pct = clientToPct(ev.clientX, ev.clientY);
      if (pct) setDragPos({ id: node.id, xPct: pct.xPct, yPct: pct.yPct });
    };
    const detach = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      cleanupPointerDrag = null;
    };
    const onCancel = () => {
      detach();
      setDragPos(null);
    };
    const onUp = (ev: PointerEvent) => {
      detach();
      const finalDrag = dragPos();
      setDragPos(null);
      if (moved) {
        const pct = finalDrag ?? clientToPct(ev.clientX, ev.clientY);
        if (pct) placeNodeAt(node, pct.xPct, pct.yPct);
      } else {
        setSelectedId(node.id);
      }
    };
    cleanupPointerDrag = detach;
    setDragPos({ id: node.id, xPct, yPct });
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  function handleStagePointerDown(e: PointerEvent) {
    if (e.button !== 0 || placingNodeId() !== null) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(".atlas-pin, .atlas-spotlight, .atlas-zoom-pill, button")) return;
    cleanupPointerDrag?.();
    const startX = e.clientX;
    const startY = e.clientY;
    const initPan = pan();
    const onMove = (ev: PointerEvent) => {
      setPan({ x: initPan.x + (ev.clientX - startX), y: initPan.y + (ev.clientY - startY) });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      cleanupPointerDrag = null;
    };
    cleanupPointerDrag = onUp;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function handleWheel(e: WheelEvent) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    setZoomClamped(zoom() * factor);
  }

  async function handleMapUpload(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file || !props.onUploadFile || !props.onChangeMapUrl) return;
    const uploaded = await props.onUploadFile(file);
    if (uploaded?.url) props.onChangeMapUrl(uploaded.url);
  }

  function leaveCollection(dir: 1 | -1): boolean {
    return leaveCollectionEdge(dir, props.onExitUp, props.onExitDown, () => setPlacingNodeId(null));
  }

  createEffect(
    () => props.resetTick ?? 0,
    (tick, prev) => {
      if (prev === undefined || tick === prev) return;
      setPlacingNodeId(null);
    },
  );

  useCollectionViewBindings({
    getRoot: () => rootRef,
    isKeyboardActive: () => Boolean(props.keyboardActive),
    onFocusItem: (nodeId) => {
      if (pinData().placed.some((p) => p.node.id === nodeId)) {
        setSelectedId(nodeId);
      } else if (props.onQuickPropChange) {
        setShowUnplaced(true);
        setPlacingNodeId(nodeId);
      }
    },
    onKeyDown: (e) => {
      const list = pinData().placed;
      const low = e.key.toLowerCase();
      if (e.key === "Escape" && placingNodeId() !== null) {
        e.preventDefault();
        e.stopPropagation();
        setPlacingNodeId(null);
      } else if (e.key === "ArrowRight" || low === "l") {
        e.preventDefault();
        e.stopPropagation();
        if (list.length === 0) return;
        const idx = list.findIndex((p) => p.node.id === activePin()?.node.id);
        setSelectedId(list[(idx + 1) % list.length].node.id);
      } else if (e.key === "ArrowLeft" || low === "h") {
        e.preventDefault();
        e.stopPropagation();
        if (list.length === 0) return;
        const idx = list.findIndex((p) => p.node.id === activePin()?.node.id);
        setSelectedId(list[(idx - 1 + list.length) % list.length].node.id);
      } else if (e.key === "ArrowDown" || low === "j") {
        e.preventDefault();
        e.stopPropagation();
        if (!leaveCollection(1) && list.length > 0) {
          const idx = list.findIndex((p) => p.node.id === activePin()?.node.id);
          setSelectedId(list[(idx + 1) % list.length].node.id);
        }
      } else if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        e.stopPropagation();
        if (!leaveCollection(-1) && list.length > 0) {
          const idx = list.findIndex((p) => p.node.id === activePin()?.node.id);
          setSelectedId(list[(idx - 1 + list.length) % list.length].node.id);
        }
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        e.stopPropagation();
        setZoomClamped(zoom() * 1.2);
      } else if (e.key === "-") {
        e.preventDefault();
        e.stopPropagation();
        setZoomClamped(zoom() / 1.2);
      } else if (e.key === "0") {
        e.preventDefault();
        e.stopPropagation();
        resetView();
      } else if (e.key === "Enter") {
        const cur = activePin();
        if (cur) {
          e.preventDefault();
          e.stopPropagation();
          props.onOpenNode(cur.node);
        }
      } else if (e.key === "Delete" && props.onDeleteNode) {
        const cur = activePin();
        if (cur) {
          e.preventDefault();
          e.stopPropagation();
          props.onDeleteNode(cur.node);
        }
      }
    },
  });

  const placingNode = () =>
    placingNodeId() !== null ? props.nodes.find((n) => n.id === placingNodeId()) ?? null : null;

  const shownProps = () =>
    props.visibleCols.filter((c) => c !== props.xField && c !== props.yField).slice(0, 4);

  return (
    <div ref={rootRef} class="atlas-view">
      <div class="atlas-bar">
        <div class="row" style="gap: 8px; flex-wrap: wrap">
          <span class="muted" style="font-size: 11.5px">
            <strong>{pinData().placed.length}</strong> pinned
            <Show when={pinData().unplaced.length > 0}>
              {" "}· {pinData().unplaced.length} unplaced
            </Show>
          </span>
          <Show when={placingNode()}>
            {(pn) => (
              <span class="pill accent">
                Click map to place "{pn().title}"
                <button
                  type="button"
                  class="icon-btn"
                  style="width: 16px; height: 16px; margin-left: 4px"
                  onClick={() => setPlacingNodeId(null)}
                >
                  ×
                </button>
              </span>
            )}
          </Show>
        </div>
        <div class="row" style="gap: 5px">
          <Show when={props.onUploadFile && props.onChangeMapUrl}>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style="display: none"
              onChange={(e) => void handleMapUpload(e)}
            />
            <button
              type="button"
              class="ghost-tool"
              title="Upload custom map image (world map, floor plan, diagram)"
              onClick={() => fileInputRef?.click()}
            >
              {resolvedMapSrc() ? "Change map" : "+ Upload map"}
            </button>
          </Show>
          <Show when={pinData().unplaced.length > 0}>
            <button
              type="button"
              class={showUnplaced() ? "ghost-tool active" : "ghost-tool"}
              onClick={() => setShowUnplaced(!showUnplaced())}
            >
              Unplaced ({pinData().unplaced.length})
            </button>
          </Show>
        </div>
      </div>

      <div
        ref={stageRef}
        class={placingNodeId() !== null ? "atlas-stage placing" : "atlas-stage"}
        onPointerDown={handleStagePointerDown}
        onWheel={handleWheel}
        onClick={handleCanvasClick}
      >
        <div
          ref={canvasRef}
          class="atlas-canvas"
          style={{
            transform: `translate3d(${pan().x}px, ${pan().y}px, 0) scale(${zoom()})`,
          }}
        >
          <Show
            when={resolvedMapSrc()}
            fallback={
              <svg class="atlas-default-map" viewBox="0 0 800 440" preserveAspectRatio="xMidYMid slice">
                <defs>
                  <pattern id={atlasGridId} width="40" height="40" patternUnits="userSpaceOnUse">
                    <path
                      d="M 40 0 L 0 0 0 40"
                      fill="none"
                      stroke="currentColor"
                      stroke-opacity="0.08"
                      stroke-width="1"
                    />
                  </pattern>
                </defs>
                <rect width="800" height="440" fill={`url(#${atlasGridId})`} />
                <g transform="translate(744, 48)" stroke="currentColor" stroke-opacity="0.28" fill="none">
                  <circle r="18" />
                  <path d="M0,-24 L0,24 M-24,0 L24,0" />
                  <text
                    x="0"
                    y="-27"
                    text-anchor="middle"
                    fill="currentColor"
                    fill-opacity="0.45"
                    font-size="10"
                    stroke="none"
                  >
                    N
                  </text>
                </g>
              </svg>
            }
          >
            {(src) => <img class="atlas-map-img" src={src()} alt="Atlas map" draggable={false} />}
          </Show>

          <For each={pinData().placed}>
            {(pin) => {
              const pos = () => {
                const d = dragPos();
                return d && d.id === pin.node.id
                  ? { xPct: d.xPct, yPct: d.yPct }
                  : { xPct: pin.xPct, yPct: pin.yPct };
              };
              const isAct = () => activePin()?.node.id === pin.node.id;
              const col = () => notionColorForValue(pin.colorKey, props.colorMap);
              return (
                <button
                  type="button"
                  data-item-id={pin.node.id}
                  class={isAct() ? "atlas-pin row-focused active" : "atlas-pin"}
                  style={{
                    left: `${pos().xPct}%`,
                    top: `${pos().yPct}%`,
                  }}
                  onPointerDown={(e) => handlePinPointerDown(e, pin.node, pin.xPct, pin.yPct)}
                  onDblClick={(e) => {
                    e.stopPropagation();
                    props.onOpenNode(pin.node);
                  }}
                >
                  <span class={`status-mini-dot ndot-${col()}`} />
                  <span class="atlas-pin-label">{pin.node.title || "Untitled"}</span>
                </button>
              );
            }}
          </For>
        </div>

        <div class="atlas-zoom-pill">
          <button type="button" onClick={() => setZoomClamped(zoom() / 1.25)} title="Zoom out (-)">
            −
          </button>
          <span>{Math.round(zoom() * 100)}%</span>
          <button type="button" onClick={() => setZoomClamped(zoom() * 1.25)} title="Zoom in (+)">
            +
          </button>
          <button type="button" onClick={resetView} title="Reset zoom (0)">
            Fit
          </button>
        </div>

        <Show when={activePin()}>
          {(pin) => (
            <div class="atlas-spotlight">
              <div class="atlas-spotlight-head">
                <strong>{pin().node.title || "Untitled"}</strong>
                <span class="muted" style="font-size: 10.5px">
                  {pin().xPct}%, {pin().yPct}%
                </span>
              </div>
              <Show when={shownProps().length > 0 && (props.renderPropCell || props.renderPropBadge)}>
                <div class="atlas-spotlight-props">
                  <For each={shownProps()}>
                    {(col) =>
                      props.renderPropCell
                        ? props.renderPropCell(pin().node, col)
                        : props.renderPropBadge!(pin().node, col)
                    }
                  </For>
                </div>
              </Show>
              <Show when={extractPlainMarkdownExcerpt(pin().node.body_md, 110)}>
                {(ex) => <p class="atlas-spotlight-excerpt">{ex()}</p>}
              </Show>
              <div class="atlas-spotlight-foot">
                <button
                  type="button"
                  class="ghost-tool"
                  onClick={() => props.onOpenNode(pin().node)}
                >
                  Open ›
                </button>
                <div class="row" style="gap: 4px">
                  <Show when={props.onQuickPropChange}>
                    <button
                      type="button"
                      class="ghost-tool"
                      title="Remove pin from map"
                      onClick={() => unpinNode(pin().node)}
                    >
                      Unpin
                    </button>
                  </Show>
                  <Show when={props.onDeleteNode}>
                    <button
                      type="button"
                      class="ghost-tool danger-text"
                      onClick={() => props.onDeleteNode?.(pin().node)}
                    >
                      Delete
                    </button>
                  </Show>
                </div>
              </div>
            </div>
          )}
        </Show>
      </div>

      <Show when={showUnplaced() && pinData().unplaced.length > 0}>
        <div class="atlas-unplaced-tray">
          <div class="muted" style="font-size: 11px; margin-bottom: 6px">
            Click an item, then click anywhere on the map to place its pin:
          </div>
          <div class="atlas-unplaced-list">
            <For each={pinData().unplaced}>
              {(n) => (
                <button
                  type="button"
                  class={placingNodeId() === n.id ? "atlas-unplaced-chip active" : "atlas-unplaced-chip"}
                  onClick={() => {
                    if (props.onQuickPropChange) {
                      setPlacingNodeId(placingNodeId() === n.id ? null : n.id);
                    } else {
                      props.onOpenNode(n);
                    }
                  }}
                >
                  <span>+ {n.title || "Untitled"}</span>
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>
    </div>
  );
}
