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
import { atlasPinVisibleAtZoom, resolveAtlasPins } from "./collectionViewsEngine";
import { extractPlainMarkdownExcerpt } from "./markdownHelpers";
import { createKeySelector } from "./reactive";

export interface AtlasViewProps {
  nodes: TrackrNode[];
  mapUrl?: string;
  xField: string;
  yField: string;
  colorField?: string;
  colorMap?: Record<string, NotionColor>;
  lodField?: string;
  lodEnabled?: boolean;
  onToggleLodEnabled?: (enabled: boolean) => void;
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
  const [draggingPinId, setDraggingPinId] = createSignal<number | null>(null);
  const [dragCoords, setDragCoords] = createSignal<{ xPct: number; yPct: number } | null>(null);
  const isPinDragging = createKeySelector(draggingPinId);
  let rootRef: HTMLDivElement | undefined;
  let stageRef: HTMLDivElement | undefined;
  let canvasRef: HTMLDivElement | undefined;
  let fileInputRef: HTMLInputElement | undefined;

  const [localLodEnabled, setLocalLodEnabled] = createSignal(props.lodEnabled !== false);
  const lodActive = () => (props.onToggleLodEnabled ? props.lodEnabled !== false : localLodEnabled());
  const effectiveLodField = () => (props.lodField || "").trim() || "map_lod";

  const pinData = createMemo(() =>
    resolveAtlasPins({
      nodes: props.nodes,
      xField: props.xField,
      yField: props.yField,
      colorField: props.colorField,
      lodField: effectiveLodField(),
      labelOf: props.labelOf,
    }),
  );

  const visiblePins = createMemo(() =>
    pinData().placed.filter((p) => atlasPinVisibleAtZoom(p, zoom(), lodActive())),
  );

  const hiddenByLodCount = createMemo(() =>
    Math.max(0, pinData().placed.length - visiblePins().length),
  );

  const hasTieredPins = createMemo(() =>
    pinData().placed.some((p) => p.lodTier > 1 || p.minZoom > 0.5),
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
    return visiblePins()[0] ?? pinData().placed[0] ?? null;
  });
  const isPinActive = createKeySelector(() => activePin()?.node.id ?? null);

  function setZoomClamped(next: number) {
    setZoom(Math.max(0.5, Math.min(6, +next.toFixed(2))));
  }

  function toggleLod() {
    const next = !lodActive();
    setLocalLodEnabled(next);
    props.onToggleLodEnabled?.(next);
  }

  function resetView() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  function clientToPct(
    clientX: number,
    clientY: number,
    cachedRect?: DOMRect | null,
  ): { xPct: number; yPct: number } | null {
    const rect = cachedRect ?? canvasRef?.getBoundingClientRect() ?? null;
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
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
    if ((!props.onQuickPropChange && !props.onQuickPropsChange) || e.button !== 0) return;
    cleanupPointerDrag?.();
    const cachedRect = canvasRef?.getBoundingClientRect() ?? null;
    const startX = e.clientX;
    const startY = e.clientY;
    let moved = false;
    let pendingX = startX;
    let pendingY = startY;
    let latestPct: { xPct: number; yPct: number } = { xPct, yPct };
    let rafId = 0;

    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
      moved = true;
      pendingX = ev.clientX;
      pendingY = ev.clientY;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const pct = clientToPct(pendingX, pendingY, cachedRect);
        if (pct && (pct.xPct !== latestPct.xPct || pct.yPct !== latestPct.yPct)) {
          latestPct = pct;
          setDragCoords(pct);
        }
      });
    };
    const detach = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      cleanupPointerDrag = null;
    };
    const onCancel = () => {
      detach();
      setDraggingPinId(null);
      setDragCoords(null);
    };
    const onUp = (ev: PointerEvent) => {
      detach();
      const finalPct = moved ? (clientToPct(ev.clientX, ev.clientY, cachedRect) ?? latestPct) : null;
      setDraggingPinId(null);
      setDragCoords(null);
      if (moved && finalPct) {
        placeNodeAt(node, finalPct.xPct, finalPct.yPct);
      } else {
        setSelectedId(node.id);
      }
    };
    cleanupPointerDrag = detach;
    setDragCoords(latestPct);
    setDraggingPinId(node.id);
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
    let pendingX = startX;
    let pendingY = startY;
    let moved = false;
    let rafId = 0;

    const onMove = (ev: PointerEvent) => {
      moved = true;
      pendingX = ev.clientX;
      pendingY = ev.clientY;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        setPan({ x: initPan.x + (pendingX - startX), y: initPan.y + (pendingY - startY) });
      });
    };
    const detach = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      cleanupPointerDrag = null;
    };
    const onCancel = () => {
      detach();
    };
    const onUp = (ev: PointerEvent) => {
      detach();
      if (moved) {
        setPan({ x: initPan.x + (ev.clientX - startX), y: initPan.y + (ev.clientY - startY) });
      }
    };
    cleanupPointerDrag = detach;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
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
            <Show
              when={hiddenByLodCount() > 0}
              fallback={
                <>
                  <strong>{pinData().placed.length}</strong> pinned
                </>
              }
            >
              <strong>{visiblePins().length}</strong>/{pinData().placed.length} shown ·{" "}
              <span>zoom in for {hiddenByLodCount()} finer</span>
            </Show>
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
          <Show when={hasTieredPins() || hiddenByLodCount() > 0 || pinData().placed.length >= 10}>
            <button
              type="button"
              class={lodActive() ? "ghost-tool active" : "ghost-tool"}
              title={
                lodActive()
                  ? "Level of Detail active: zoom in to reveal Mid & Detail pins. Click to show all pins."
                  : "Showing all pins at every zoom. Click to enable zoom Level of Detail."
              }
              onClick={toggleLod}
            >
              {lodActive() ? "LOD: Auto" : "LOD: All"}
            </button>
          </Show>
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
            transform:
              zoom() === 1
                ? `translate(${Math.round(pan().x)}px, ${Math.round(pan().y)}px)`
                : `translate3d(${pan().x}px, ${pan().y}px, 0) scale(${zoom()})`,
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
            {(src) => <img class="atlas-map-img" src={src()} alt="Atlas map" decoding="async" draggable={false} />}
          </Show>

          <For each={visiblePins()}>
            {(pin) => {
              const pos = () => {
                if (isPinDragging(pin.node.id)) {
                  const d = dragCoords();
                  if (d) return d;
                }
                return { xPct: pin.xPct, yPct: pin.yPct };
              };
              const isAct = () => isPinActive(pin.node.id);
              const col = () => notionColorForValue(pin.colorKey, props.colorMap);
              // Counter-scale pins smoothly when zooming in so close clusters become readable
              // instead of giant overlapping pills, and declutter labels at low zoom on dense maps.
              const pinScale = () => +(1 / Math.pow(Math.max(0.5, zoom()), 0.65)).toFixed(3);
              const dotOnly = () =>
                lodActive() &&
                !isAct() &&
                ((zoom() < 0.9 && pinData().placed.length >= 10 && pin.lodTier > 1) ||
                  (zoom() < 0.75 && pinData().placed.length >= 16));
              return (
                <button
                  type="button"
                  data-item-id={pin.node.id}
                  data-lod-tier={pin.lodTier}
                  class={[
                    "atlas-pin",
                    `tier-${pin.lodTier}`,
                    isAct() ? "row-focused active" : "",
                    dotOnly() ? "dot-only" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  style={{
                    left: `${pos().xPct}%`,
                    top: `${pos().yPct}%`,
                    transform: `translate(-50%, -50%) scale(${pinScale()})`,
                  }}
                  title={`${pin.node.title || "Untitled"} (${pin.lodLabel})`}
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
              <Show when={props.onQuickPropChange || props.onQuickPropsChange}>
                <div class="atlas-lod-row">
                  <span class="muted" style="font-size: 11px">Detail tier</span>
                  <div class="segmented vs-seg">
                    {(
                      [
                        { label: "Major", tier: 1 as const, val: "Major" },
                        { label: "Mid", tier: 2 as const, val: "Mid" },
                        { label: "Detail", tier: 3 as const, val: "Detail" },
                      ] as const
                    ).map((opt) => (
                      <button
                        type="button"
                        class={pin().lodTier === opt.tier ? "active" : ""}
                        title={
                          opt.tier === 1
                            ? "Always visible at every zoom"
                            : opt.tier === 2
                              ? "Appears at 135%+ zoom"
                              : "Appears at 210%+ zoom"
                        }
                        onClick={() => applyProps(pin().node, { [effectiveLodField()]: opt.val })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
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
