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
  type GraphLayoutMode,
  type ModelForm,
  type NotionColor,
  type TrackrNode,
} from "./api";
import { leaveCollectionEdge, useCollectionViewBindings } from "./collection/viewKeys";
import { buildCollectionGraph } from "./collectionViewsEngine";
import { extractPlainMarkdownExcerpt } from "./markdownHelpers";

export interface GraphViewProps {
  nodes: TrackrNode[];
  modelForm?: ModelForm;
  layout: GraphLayoutMode;
  edgeField?: string;
  colorField?: string;
  colorMap?: Record<string, NotionColor>;
  visibleCols: string[];
  keyboardActive?: boolean;
  resetTick?: number;
  labelOf: (n: TrackrNode, field: string) => string;
  onChangeLayout: (layout: GraphLayoutMode) => void;
  onExitUp?: () => void;
  onExitDown?: () => void;
  onOpenNode: (node: TrackrNode) => void;
  renderPropBadge?: (node: TrackrNode, col: string) => SolidElement;
}

const NODE_HEX: Record<string, string> = {
  blue: "#3b82f6",
  green: "#4dab7a",
  amber: "#e5a33d",
  orange: "#e08444",
  red: "#e06c75",
  purple: "#9b7bf7",
  pink: "#e06c9f",
  teal: "#38b2ac",
  gray: "#8b929a",
};

function colorHex(name: string): string {
  return NODE_HEX[name] ?? "#3b82f6";
}

export const GRAPH_SVG_NODE_CAP = 500;
export const GRAPH_SVG_EDGE_CAP = 1200;

export function GraphView(props: GraphViewProps) {
  const [selectedId, setSelectedId] = createSignal<number | null>(null);
  const [hoverId, setHoverId] = createSignal<number | null>(null);
  const [zoom, setZoom] = createSignal(1);
  const [pan, setPan] = createSignal({ x: 0, y: 0 });
  const [offsets, setOffsets] = createSignal<Record<number, { x: number; y: number }>>({});
  let rootRef: HTMLDivElement | undefined;
  let svgRef: SVGSVGElement | undefined;

  const isCapped = () => props.nodes.length > GRAPH_SVG_NODE_CAP;
  const plottedNodes = createMemo(() =>
    props.nodes.length > GRAPH_SVG_NODE_CAP ? props.nodes.slice(0, GRAPH_SVG_NODE_CAP) : props.nodes,
  );

  const graph = createMemo(() =>
    buildCollectionGraph({
      nodes: plottedNodes(),
      edgeField: props.edgeField,
      colorField: props.colorField,
      modelForm: props.modelForm,
      layout: props.layout,
      labelOf: props.labelOf,
    }),
  );

  // Reset custom drag offsets when layout mode changes
  createEffect(
    () => props.layout,
    () => {
      setOffsets({});
    },
  );

  const posOf = (id: number, baseX: number, baseY: number) => {
    const ov = offsets()[id];
    return ov ?? { x: baseX, y: baseY };
  };

  const posMap = createMemo(() => {
    const m = new Map<number, { x: number; y: number }>();
    for (const gn of graph().nodes) {
      m.set(gn.node.id, posOf(gn.node.id, gn.x, gn.y));
    }
    return m;
  });

  const activeFocusId = () => hoverId() ?? selectedId();

  const renderedEdges = createMemo(() => {
    const all = graph().edges;
    if (all.length <= GRAPH_SVG_EDGE_CAP) return all;
    const fid = activeFocusId();
    if (fid === null) return all.slice(0, GRAPH_SVG_EDGE_CAP);
    const focused = all.filter((e) => e.sourceId === fid || e.targetId === fid);
    const rest = all.filter((e) => e.sourceId !== fid && e.targetId !== fid);
    return [...focused, ...rest].slice(0, GRAPH_SVG_EDGE_CAP);
  });

  const connectedSet = createMemo(() => {
    const fid = activeFocusId();
    if (fid === null) return null;
    const s = new Set<number>([fid]);
    for (const e of graph().edges) {
      if (e.sourceId === fid) s.add(e.targetId);
      if (e.targetId === fid) s.add(e.sourceId);
    }
    return s;
  });

  const selectedNode = createMemo(() => {
    const id = selectedId();
    if (id === null) return null;
    return graph().nodes.find((g) => g.node.id === id) ?? null;
  });

  const selectedLinks = createMemo(() => {
    const id = selectedId();
    if (id === null) return { out: [] as string[], inc: [] as string[] };
    const byId = new Map(props.nodes.map((n) => [n.id, n.title || "Untitled"]));
    const out: string[] = [];
    const inc: string[] = [];
    for (const e of graph().edges) {
      if (e.sourceId === id) out.push(`${e.label} → ${byId.get(e.targetId) ?? ""}`);
      if (e.targetId === id) inc.push(`${byId.get(e.sourceId) ?? ""} → ${e.label}`);
    }
    return { out, inc };
  });

  function setZoomClamped(next: number) {
    setZoom(Math.max(0.4, Math.min(3, +next.toFixed(2))));
  }

  const arrowMarkerId = `cgraph-arrow-${createUniqueId()}`;
  let cleanupPointerDrag: (() => void) | null = null;
  onCleanup(() => {
    cleanupPointerDrag?.();
    cleanupPointerDrag = null;
  });

  function handleNodePointerDown(e: PointerEvent, id: number, baseX: number, baseY: number) {
    e.stopPropagation();
    setSelectedId(id);
    if (e.button !== 0 || !svgRef) return;
    cleanupPointerDrag?.();
    const rect = svgRef.getBoundingClientRect();
    const scaleX = graph().width / Math.max(1, rect.width) / zoom();
    const scaleY = graph().height / Math.max(1, rect.height) / zoom();
    const start = posOf(id, baseX, baseY);
    const sx = e.clientX;
    const sy = e.clientY;
    let rafId = 0;
    let latestNx = start.x;
    let latestNy = start.y;
    const onMove = (ev: PointerEvent) => {
      latestNx = Math.max(40, Math.min(graph().width - 40, start.x + (ev.clientX - sx) * scaleX));
      latestNy = Math.max(40, Math.min(graph().height - 40, start.y + (ev.clientY - sy) * scaleY));
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        setOffsets((prev) => ({ ...prev, [id]: { x: latestNx, y: latestNy } }));
      });
    };
    const onUp = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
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

  function handleStagePointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(".graph-node-g, .atlas-spotlight, .atlas-zoom-pill, button")) return;
    cleanupPointerDrag?.();
    const sx = e.clientX;
    const sy = e.clientY;
    const init = pan();
    const onMove = (ev: PointerEvent) => {
      setPan({ x: init.x + (ev.clientX - sx), y: init.y + (ev.clientY - sy) });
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

  function leaveCollection(dir: 1 | -1): boolean {
    return leaveCollectionEdge(dir, props.onExitUp, props.onExitDown, () => setSelectedId(null));
  }

  createEffect(
    () => props.resetTick ?? 0,
    (tick, prev) => {
      if (prev === undefined || tick === prev) return;
      setSelectedId(null);
    },
  );

  useCollectionViewBindings({
    getRoot: () => rootRef,
    isKeyboardActive: () => Boolean(props.keyboardActive),
    onFocusItem: (nodeId) => setSelectedId(nodeId),
    onKeyDown: (e) => {
      const list = graph().nodes;
      const low = e.key.toLowerCase();
      if (e.key === "ArrowRight" || low === "l") {
        e.preventDefault();
        e.stopPropagation();
        if (list.length === 0) return;
        const idx = list.findIndex((g) => g.node.id === selectedId());
        setSelectedId(list[(idx + 1) % list.length].node.id);
      } else if (e.key === "ArrowLeft" || low === "h") {
        e.preventDefault();
        e.stopPropagation();
        if (list.length === 0) return;
        const idx = list.findIndex((g) => g.node.id === selectedId());
        setSelectedId(list[(idx - 1 + list.length) % list.length].node.id);
      } else if (e.key === "ArrowDown" || low === "j") {
        e.preventDefault();
        e.stopPropagation();
        if (!leaveCollection(1) && list.length > 0) {
          const idx = list.findIndex((g) => g.node.id === selectedId());
          setSelectedId(list[(idx + 1) % list.length].node.id);
        }
      } else if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        e.stopPropagation();
        if (!leaveCollection(-1) && list.length > 0) {
          const idx = list.findIndex((g) => g.node.id === selectedId());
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
        setZoom(1);
        setPan({ x: 0, y: 0 });
      } else if (e.key === "Enter") {
        const cur = selectedNode();
        if (cur) {
          e.preventDefault();
          e.stopPropagation();
          props.onOpenNode(cur.node);
        }
      }
    },
  });

  return (
    <div ref={rootRef} class="cgraph-view">
      <div class="cgraph-bar">
        <span class="muted" style="font-size: 11.5px">
          <strong>{graph().nodes.length}</strong> nodes · <strong>{graph().edges.length}</strong> links
          <Show when={isCapped()}>
            {" "}· showing first {GRAPH_SVG_NODE_CAP} of {props.nodes.length} (filter to narrow)
          </Show>
          <Show when={props.edgeField}>
            {" "}· by <strong>{props.edgeField}</strong>
          </Show>
        </span>
        <div class="segmented">
          <button
            type="button"
            class={props.layout === "force" ? "active" : ""}
            onClick={() => props.onChangeLayout("force")}
          >
            Force Web
          </button>
          <button
            type="button"
            class={props.layout === "hierarchy" ? "active" : ""}
            onClick={() => props.onChangeLayout("hierarchy")}
          >
            Hierarchy
          </button>
        </div>
      </div>

      <Show
        when={graph().nodes.length > 0}
        fallback={<div class="base-empty">No pages to plot yet.</div>}
      >
        <div
          class="cgraph-stage"
          onPointerDown={handleStagePointerDown}
          onWheel={(e) => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            setZoomClamped(zoom() * (e.deltaY < 0 ? 1.15 : 0.87));
          }}
        >
          <svg
            ref={svgRef}
            class="cgraph-svg"
            viewBox={`0 0 ${graph().width} ${graph().height}`}
          >
            <defs>
              <marker
                id={arrowMarkerId}
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7 Z" fill="currentColor" fill-opacity="0.4" />
              </marker>
            </defs>

            <g transform={`translate(${pan().x}, ${pan().y}) scale(${zoom()})`}>
              {/* Edges */}
              <For each={renderedEdges()}>
                {(edge) => {
                  const pts = () => {
                    const s = posMap().get(edge.sourceId);
                    const t = posMap().get(edge.targetId);
                    if (!s || !t) return null;
                    const dx = t.x - s.x;
                    const dy = t.y - s.y;
                    const dist = Math.max(1, Math.hypot(dx, dy));
                    const r = 22;
                    const sx = s.x + (dx / dist) * r;
                    const sy = s.y + (dy / dist) * r;
                    const tx = t.x - (dx / dist) * (r + 4);
                    const ty = t.y - (dy / dist) * (r + 4);
                    const mx = (sx + tx) / 2 - (dy / dist) * 16;
                    const my = (sy + ty) / 2 + (dx / dist) * 16;
                    return { sx, sy, tx, ty, mx, my };
                  };
                  const dimmed = () => {
                    const cs = connectedSet();
                    if (!cs) return false;
                    return !(edge.sourceId === activeFocusId() || edge.targetId === activeFocusId());
                  };
                  return (
                    <Show when={pts()}>
                      {(p) => (
                        <g class={dimmed() ? "cgraph-edge dimmed" : "cgraph-edge"}>
                          <path
                            d={`M${p().sx},${p().sy} Q${p().mx},${p().my} ${p().tx},${p().ty}`}
                            fill="none"
                            stroke="currentColor"
                            stroke-opacity={dimmed() ? "0.08" : "0.32"}
                            stroke-width="1.6"
                            marker-end={`url(#${arrowMarkerId})`}
                          />
                          <Show when={edge.label && edge.label !== "links"}>
                            <text
                              x={p().mx}
                              y={p().my - 4}
                              text-anchor="middle"
                              class="cgraph-edge-label"
                            >
                              {edge.label}
                            </text>
                          </Show>
                        </g>
                      )}
                    </Show>
                  );
                }}
              </For>

              {/* Nodes */}
              <For each={graph().nodes}>
                {(gn) => {
                  const p = () => posMap().get(gn.node.id) ?? { x: gn.x, y: gn.y };
                  const radius = () => Math.min(26, 15 + gn.degree * 2);
                  const hex = () => colorHex(notionColorForValue(gn.colorKey, props.colorMap));
                  const isSel = () => selectedId() === gn.node.id;
                  const dimmed = () => {
                    const cs = connectedSet();
                    return cs !== null && !cs.has(gn.node.id);
                  };
                  return (
                    <g
                      class={`graph-node-g${isSel() ? " selected" : ""}${dimmed() ? " dimmed" : ""}`}
                      transform={`translate(${p().x}, ${p().y})`}
                      onPointerDown={(e) => handleNodePointerDown(e, gn.node.id, gn.x, gn.y)}
                      onPointerEnter={() => setHoverId(gn.node.id)}
                      onPointerLeave={() => setHoverId(null)}
                      onDblClick={(e) => {
                        e.stopPropagation();
                        props.onOpenNode(gn.node);
                      }}
                    >
                      <circle
                        r={radius()}
                        fill={hex()}
                        fill-opacity={isSel() ? "0.36" : "0.2"}
                        stroke={hex()}
                        stroke-width={isSel() ? "3" : "2"}
                      />
                      <text y={radius() + 14} text-anchor="middle" class="cgraph-node-label">
                        {(gn.node.title || "Untitled").slice(0, 22)}
                      </text>
                    </g>
                  );
                }}
              </For>
            </g>
          </svg>

          <div class="atlas-zoom-pill">
            <button type="button" onClick={() => setZoomClamped(zoom() / 1.25)}>−</button>
            <span>{Math.round(zoom() * 100)}%</span>
            <button type="button" onClick={() => setZoomClamped(zoom() * 1.25)}>+</button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
                setOffsets({});
              }}
            >
              Fit
            </button>
          </div>

          <Show when={selectedNode()}>
            {(sn) => (
              <div class="atlas-spotlight">
                <div class="atlas-spotlight-head">
                  <strong>{sn().node.title || "Untitled"}</strong>
                  <button
                    type="button"
                    class="icon-btn"
                    onClick={() => setSelectedId(null)}
                    aria-label="Close card"
                  >
                    ×
                  </button>
                </div>
                <Show when={props.visibleCols.length > 0 && props.renderPropBadge}>
                  <div class="atlas-spotlight-props">
                    <For each={props.visibleCols.slice(0, 3)}>
                      {(col) => props.renderPropBadge!(sn().node, col)}
                    </For>
                  </div>
                </Show>
                <Show when={selectedLinks().out.length > 0 || selectedLinks().inc.length > 0}>
                  <div class="cgraph-spotlight-links">
                    <For each={selectedLinks().out.slice(0, 3)}>
                      {(ln) => <div class="muted">{ln}</div>}
                    </For>
                    <For each={selectedLinks().inc.slice(0, 2)}>
                      {(ln) => <div class="muted">{ln}</div>}
                    </For>
                  </div>
                </Show>
                <Show when={extractPlainMarkdownExcerpt(sn().node.body_md, 96)}>
                  {(ex) => <p class="atlas-spotlight-excerpt">{ex()}</p>}
                </Show>
                <div class="atlas-spotlight-foot">
                  <button
                    type="button"
                    class="ghost-tool"
                    onClick={() => props.onOpenNode(sn().node)}
                  >
                    Open page ›
                  </button>
                </div>
              </div>
            )}
          </Show>
        </div>
      </Show>
    </div>
  );
}
