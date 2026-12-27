import "./styles/03-collections-views.css";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  onSettled,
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
import {
  buildCollectionGraph,
  FlatSpatialGrid,
  GRAPH_CANVAS_EDGE_THRESHOLD,
  GRAPH_CANVAS_NODE_THRESHOLD,
  type CollectionGraphNode,
} from "./collectionViewsEngine";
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
export { GRAPH_CANVAS_EDGE_THRESHOLD, GRAPH_CANVAS_NODE_THRESHOLD };

export function GraphView(props: GraphViewProps) {
  const [selectedId, setSelectedId] = createSignal<number | null>(null);
  const [hoverId, setHoverId] = createSignal<number | null>(null);
  const [zoom, setZoom] = createSignal(1);
  const [pan, setPan] = createSignal({ x: 0, y: 0 });
  const [offsets, setOffsets] = createSignal<Record<number, { x: number; y: number }>>({});
  let rootRef: HTMLDivElement | undefined;
  let stageRef: HTMLDivElement | undefined;
  let svgRef: SVGSVGElement | undefined;
  let canvasRef: HTMLCanvasElement | undefined;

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

  const useCanvas = createMemo(
    () =>
      graph().nodes.length > GRAPH_CANVAS_NODE_THRESHOLD ||
      graph().edges.length > GRAPH_CANVAS_EDGE_THRESHOLD,
  );

  // Reset custom drag offsets when layout mode changes
  createEffect(
    () => props.layout,
    () => {
      setOffsets({});
    },
  );

  // Pre-indexed base positions & adjacency so hover/drag don't scan all edges or rebuild Maps
  const graphIndex = createMemo(() => {
    const g = graph();
    const byId = new Map<number, CollectionGraphNode>();
    const adj = new Map<number, Set<number>>();
    for (let i = 0; i < g.nodes.length; i++) {
      byId.set(g.nodes[i].node.id, g.nodes[i]);
    }
    for (let i = 0; i < g.edges.length; i++) {
      const e = g.edges[i];
      let sSet = adj.get(e.sourceId);
      if (!sSet) {
        sSet = new Set<number>([e.sourceId]);
        adj.set(e.sourceId, sSet);
      }
      let tSet = adj.get(e.targetId);
      if (!tSet) {
        tSet = new Set<number>([e.targetId]);
        adj.set(e.targetId, tSet);
      }
      sSet.add(e.targetId);
      tSet.add(e.sourceId);
    }
    return { byId, adj };
  });

  const posOf = (id: number, baseX: number, baseY: number) => {
    const ov = offsets()[id];
    return ov ?? { x: baseX, y: baseY };
  };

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
    return graphIndex().adj.get(fid) ?? new Set<number>([fid]);
  });

  const selectedNode = createMemo(() => {
    const id = selectedId();
    if (id === null) return null;
    return graphIndex().byId.get(id) ?? null;
  });

  const selectedLinks = createMemo(() => {
    const id = selectedId();
    if (id === null) return { out: [] as string[], inc: [] as string[] };
    const byId = graphIndex().byId;
    const out: string[] = [];
    const inc: string[] = [];
    const edges = graph().edges;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      if (e.sourceId === id) {
        out.push(`${e.label} → ${byId.get(e.targetId)?.node.title || "Untitled"}`);
      }
      if (e.targetId === id) {
        inc.push(`${byId.get(e.sourceId)?.node.title || "Untitled"} → ${e.label}`);
      }
    }
    return { out, inc };
  });

  function setZoomClamped(next: number) {
    setZoom(Math.max(0.4, Math.min(3, +next.toFixed(2))));
  }

  const arrowMarkerId = `cgraph-arrow-${createUniqueId()}`;
  let cleanupPointerDrag: (() => void) | null = null;
  let pinchState: { dist: number; startZoom: number; midX: number; midY: number; startPanX: number; startPanY: number } | null = null;
  let canvasRafId = 0;
  let stageW = 640;
  let stageH = 360;
  let cachedStageRect: DOMRect | null = null;
  let canvasDisposed = false;
  let canvasDragId: number | null = null;
  const hitGrid = new FlatSpatialGrid();
  const HIT_CELL = 64;
  const INV_HIT_CELL = 1 / HIT_CELL;
  let hitGridDirty = true;
  const labelOccupied = new Set<number>();

  onCleanup(() => {
    cleanupPointerDrag?.();
    cleanupPointerDrag = null;
    if (canvasRafId) {
      cancelAnimationFrame(canvasRafId);
      canvasRafId = 0;
    }
    canvasDisposed = true;
    if (canvasRef) {
      canvasRef.width = 0;
      canvasRef.height = 0;
    }
    hitGrid.dispose();
    labelOccupied.clear();
  });

  function computeFitTransform(gWidth: number, gHeight: number, w: number, h: number) {
    const baseScale = Math.min(w / Math.max(1, gWidth), h / Math.max(1, gHeight));
    const offsetX = (w - gWidth * baseScale) * 0.5;
    const offsetY = (h - gHeight * baseScale) * 0.5;
    return { baseScale, offsetX, offsetY };
  }

  function screenToGraphPoint(clientX: number, clientY: number) {
    const el = canvasRef ?? stageRef;
    if (!el) return null;
    const rect = cachedStageRect ?? el.getBoundingClientRect();
    const g = graph();
    const { baseScale, offsetX, offsetY } = computeFitTransform(g.width, g.height, rect.width, rect.height);
    const p = pan();
    const z = zoom();
    const vx = (clientX - rect.left - offsetX) / baseScale;
    const vy = (clientY - rect.top - offsetY) / baseScale;
    return {
      x: (vx - p.x) / z,
      y: (vy - p.y) / z,
      baseScale,
    };
  }

  function ensureCanvasHitGrid() {
    if (!hitGridDirty) return;
    const nodes = graph().nodes;
    const ov = offsets();
    hitGrid.ensureCapacity(nodes.length);
    hitGrid.clear();
    for (let i = 0; i < nodes.length; i++) {
      const gn = nodes[i];
      const o = ov[gn.node.id];
      const x = o ? o.x : gn.x;
      const y = o ? o.y : gn.y;
      hitGrid.insert(i, Math.floor(x * INV_HIT_CELL), Math.floor(y * INV_HIT_CELL));
    }
    hitGridDirty = false;
  }

  function findCanvasNodeAt(clientX: number, clientY: number): CollectionGraphNode | null {
    const pt = screenToGraphPoint(clientX, clientY);
    if (!pt) return null;
    const nodes = graph().nodes;
    const ov = offsets();
    const z = zoom();
    const extraPad = 8 / Math.max(0.25, z * pt.baseScale);
    let best: CollectionGraphNode | null = null;
    let bestDist2 = Infinity;

    if (nodes.length > 60) {
      ensureCanvasHitGrid();
      const cx = Math.floor(pt.x * INV_HIT_CELL);
      const cy = Math.floor(pt.y * INV_HIT_CELL);
      const span = Math.min(3, Math.ceil((28 + extraPad) * INV_HIT_CELL));
      for (let ox = -span; ox <= span; ox++) {
        for (let oy = -span; oy <= span; oy++) {
          let idx = hitGrid.headOf(cx + ox, cy + oy);
          while (idx !== -1) {
            const gn = nodes[idx];
            const o = ov[gn.node.id];
            const x = o ? o.x : gn.x;
            const y = o ? o.y : gn.y;
            const r = Math.min(26, 15 + gn.degree * 2) + extraPad;
            const dx = x - pt.x;
            const dy = y - pt.y;
            const d2 = dx * dx + dy * dy;
            if (d2 <= r * r && d2 < bestDist2) {
              bestDist2 = d2;
              best = gn;
            }
            idx = hitGrid.nextOf(idx);
          }
        }
      }
      return best;
    }

    for (let i = 0; i < nodes.length; i++) {
      const gn = nodes[i];
      const o = ov[gn.node.id];
      const x = o ? o.x : gn.x;
      const y = o ? o.y : gn.y;
      const r = Math.min(26, 15 + gn.degree * 2) + extraPad;
      const dx = x - pt.x;
      const dy = y - pt.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= r * r && d2 < bestDist2) {
        bestDist2 = d2;
        best = gn;
      }
    }
    return best;
  }

  function scheduleCanvasDraw() {
    if (canvasDisposed || !useCanvas() || !canvasRef || canvasRafId) return;
    canvasRafId = requestAnimationFrame(drawCanvasFrame);
  }

  function drawCanvasFrame() {
    canvasRafId = 0;
    if (canvasDisposed || !useCanvas() || !canvasRef) return;
    const g = graph();
    const w = Math.max(200, Math.floor(stageW));
    const h = Math.max(200, Math.floor(stageH));
    const rawDpr = window.devicePixelRatio || 1;
    const dpr = g.nodes.length > 250 && w * h > 400_000 ? Math.min(rawDpr, 1.5) : Math.min(rawDpr, 2);
    const tw = Math.floor(w * dpr);
    const th = Math.floor(h * dpr);
    if (canvasRef.width !== tw || canvasRef.height !== th) {
      canvasRef.width = tw;
      canvasRef.height = th;
    }
    const ctx = canvasRef.getContext("2d");
    if (!ctx) return;

    const { baseScale, offsetX, offsetY } = computeFitTransform(g.width, g.height, w, h);
    const p = pan();
    const z = zoom();
    const totalScale = baseScale * z;
    const ov = offsets();
    const fid = activeFocusId();
    const cs = connectedSet();
    const selId = selectedId();
    const byId = graphIndex().byId;
    const styles = getComputedStyle(canvasRef);
    const textColor = styles.getPropertyValue("--text").trim() || "#e2e8f0";
    const mutedColor = styles.getPropertyValue("--muted").trim() || "#94a3b8";

    // Visible bounds in graph-world coordinates for frustum culling
    const padWorld = 60 / Math.max(0.05, totalScale);
    const minX = (-offsetX / baseScale - p.x) / z - padWorld;
    const maxX = ((w - offsetX) / baseScale - p.x) / z + padWorld;
    const minY = (-offsetY / baseScale - p.y) / z - padWorld;
    const maxY = ((h - offsetY) / baseScale - p.y) / z + padWorld;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    ctx.translate(offsetX, offsetY);
    ctx.scale(baseScale, baseScale);
    ctx.translate(p.x, p.y);
    ctx.scale(z, z);

    const edges = renderedEdges();
    const hairlineWorld = Math.min(1.4, 1 / (dpr * Math.max(0.15, totalScale)));

    // Draw background (or all when unfocused) edges in one batched hairline pass
    const drawEdgeBatch = (onlyFocused: boolean) => {
      ctx.beginPath();
      let count = 0;
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const isFoc = fid !== null && (e.sourceId === fid || e.targetId === fid);
        if (onlyFocused ? !isFoc : isFoc) continue;
        const sNode = byId.get(e.sourceId);
        const tNode = byId.get(e.targetId);
        if (!sNode || !tNode) continue;
        const so = ov[e.sourceId];
        const to = ov[e.targetId];
        const sX = so ? so.x : sNode.x;
        const sY = so ? so.y : sNode.y;
        const tX = to ? to.x : tNode.x;
        const tY = to ? to.y : tNode.y;
        if ((sX < minX && tX < minX) || (sX > maxX && tX > maxX)) continue;
        if ((sY < minY && tY < minY) || (sY > maxY && tY > maxY)) continue;
        const dx = tX - sX;
        const dy = tY - sY;
        const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
        const r = 22;
        const sx = sX + (dx / dist) * r;
        const sy = sY + (dy / dist) * r;
        const tx = tX - (dx / dist) * (r + 4);
        const ty = tY - (dy / dist) * (r + 4);
        const mx = (sx + tx) * 0.5 - (dy / dist) * 16;
        const my = (sy + ty) * 0.5 + (dx / dist) * 16;
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(mx, my, tx, ty);
        if (onlyFocused || edges.length <= 350) {
          // Lightweight arrowhead
          const adx = tx - mx;
          const ady = ty - my;
          const ad = Math.sqrt(adx * adx + ady * ady) || 1;
          const ux = adx / ad;
          const uy = ady / ad;
          const head = 6.5;
          const wing = 3.2;
          ctx.moveTo(tx, ty);
          ctx.lineTo(tx - ux * head - uy * wing, ty - uy * head + ux * wing);
          ctx.moveTo(tx, ty);
          ctx.lineTo(tx - ux * head + uy * wing, ty - uy * head - ux * wing);
        }
        count++;
      }
      if (count > 0) {
        ctx.strokeStyle = mutedColor;
        ctx.globalAlpha = onlyFocused ? 0.65 : cs ? 0.1 : 0.32;
        ctx.lineWidth = onlyFocused ? 1.6 / Math.max(0.4, z) : hairlineWorld;
        ctx.stroke();
      }
    };

    drawEdgeBatch(false);
    if (fid !== null) drawEdgeBatch(true);

    // Draw nodes (frustum-culled)
    const nodes = g.nodes;
    const PI2 = Math.PI * 2;
    for (let i = 0; i < nodes.length; i++) {
      const gn = nodes[i];
      const o = ov[gn.node.id];
      const x = o ? o.x : gn.x;
      const y = o ? o.y : gn.y;
      const radius = Math.min(26, 15 + gn.degree * 2);
      if (x + radius < minX || x - radius > maxX || y + radius < minY || y - radius > maxY) continue;
      const isSel = selId === gn.node.id;
      const isHov = hoverId() === gn.node.id;
      const dimmed = cs !== null && !cs.has(gn.node.id);
      const hex = colorHex(notionColorForValue(gn.colorKey, props.colorMap));

      ctx.beginPath();
      ctx.arc(x, y, radius, 0, PI2);
      ctx.fillStyle = hex;
      ctx.globalAlpha = dimmed ? 0.08 : isSel || isHov ? 0.36 : 0.2;
      ctx.fill();
      ctx.strokeStyle = hex;
      ctx.globalAlpha = dimmed ? 0.25 : 0.95;
      ctx.lineWidth = isSel || isHov ? 3 : 2;
      ctx.stroke();
    }

    // Labels (collision-avoided & capped for crisp 60fps legibility)
    ctx.globalAlpha = 1;
    ctx.fillStyle = textColor;
    ctx.font = `600 ${Math.max(10, Math.min(13, 11 / Math.sqrt(z)))}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    labelOccupied.clear();
    let drawn = 0;
    const maxLabels = 90;

    const tryLabel = (gn: CollectionGraphNode, force: boolean) => {
      if (!force && drawn >= maxLabels) return;
      const o = ov[gn.node.id];
      const x = o ? o.x : gn.x;
      const y = o ? o.y : gn.y;
      const radius = Math.min(26, 15 + gn.degree * 2);
      if (x + 60 < minX || x - 60 > maxX || y + 40 < minY || y - 40 > maxY) return;
      const dimmed = cs !== null && !cs.has(gn.node.id);
      if (dimmed && !force) return;
      if (!force) {
        const sx = (x * z + p.x) * baseScale + offsetX;
        const sy = ((y + radius + 14) * z + p.y) * baseScale + offsetY;
        const gx = Math.floor(sx / 92);
        const gy = Math.floor(sy / 18);
        const key = ((gx & 0xffff) << 16) | (gy & 0xffff);
        if (labelOccupied.has(key)) return;
        labelOccupied.add(key);
      }
      ctx.globalAlpha = dimmed ? 0.25 : 0.92;
      ctx.fillText((gn.node.title || "Untitled").slice(0, 22), x, y + radius + 14);
      drawn++;
    };

    if (selId !== null) {
      const sn = byId.get(selId);
      if (sn) tryLabel(sn, true);
    }
    const hid = hoverId();
    if (hid !== null && hid !== selId) {
      const hn = byId.get(hid);
      if (hn) tryLabel(hn, true);
    }
    for (let i = 0; i < nodes.length && drawn < maxLabels; i++) {
      const gn = nodes[i];
      if (gn.node.id === selId || gn.node.id === hid) continue;
      tryLabel(gn, false);
    }

    ctx.restore();
  }

  onSettled(() => {
    canvasDisposed = false;
    const measure = () => {
      if (!stageRef) return;
      const r = stageRef.getBoundingClientRect();
      cachedStageRect = r;
      if (r.width > 0 && r.height > 0) {
        stageW = r.width;
        stageH = r.height;
        scheduleCanvasDraw();
      }
    };
    measure();
    let ro: ResizeObserver | null = null;
    if (stageRef && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (entry) {
          cachedStageRect = null;
          stageW = entry.contentRect.width;
          stageH = entry.contentRect.height;
          scheduleCanvasDraw();
        }
      });
      ro.observe(stageRef);
    }
    return () => {
      ro?.disconnect();
    };
  });

  createEffect(
    () => [graph(), offsets(), pan(), zoom(), selectedId(), hoverId(), useCanvas(), props.colorMap] as const,
    () => {
      hitGridDirty = true;
      scheduleCanvasDraw();
    },
  );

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
    if (e.button !== 0 || pinchState) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(".graph-node-g, .atlas-spotlight, .atlas-zoom-pill, button")) return;
    cachedStageRect = stageRef?.getBoundingClientRect() ?? null;

    if (useCanvas()) {
      const hit = findCanvasNodeAt(e.clientX, e.clientY);
      if (hit) {
        e.stopPropagation();
        setSelectedId(hit.node.id);
        canvasDragId = hit.node.id;
        cleanupPointerDrag?.();
        const start = posOf(hit.node.id, hit.x, hit.y);
        const pt0 = screenToGraphPoint(e.clientX, e.clientY);
        if (!pt0) return;
        const gW = graph().width;
        const gH = graph().height;
        let rafId = 0;
        let latestX = start.x;
        let latestY = start.y;
        const onMove = (ev: PointerEvent) => {
          const pt = screenToGraphPoint(ev.clientX, ev.clientY);
          if (!pt) return;
          latestX = Math.max(40, Math.min(gW - 40, start.x + (pt.x - pt0.x)));
          latestY = Math.max(40, Math.min(gH - 40, start.y + (pt.y - pt0.y)));
          if (rafId) return;
          rafId = requestAnimationFrame(() => {
            rafId = 0;
            setOffsets((prev) => ({ ...prev, [hit.node.id]: { x: latestX, y: latestY } }));
          });
        };
        const onUp = () => {
          canvasDragId = null;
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
        return;
      }
    }

    cleanupPointerDrag?.();
    const sx = e.clientX;
    const sy = e.clientY;
    const init = pan();
    const rect = cachedStageRect;
    const baseScale = useCanvas() && rect
      ? computeFitTransform(graph().width, graph().height, rect.width, rect.height).baseScale
      : 1;
    const invBase = 1 / Math.max(0.05, baseScale);
    let panRafId = 0;
    let nextPanX = init.x;
    let nextPanY = init.y;
    const onMove = (ev: PointerEvent) => {
      nextPanX = init.x + (ev.clientX - sx) * invBase;
      nextPanY = init.y + (ev.clientY - sy) * invBase;
      if (panRafId) return;
      panRafId = requestAnimationFrame(() => {
        panRafId = 0;
        setPan({ x: nextPanX, y: nextPanY });
      });
    };
    const onUp = () => {
      if (panRafId) {
        cancelAnimationFrame(panRafId);
        panRafId = 0;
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

  function handleCanvasPointerMove(e: PointerEvent) {
    if (!useCanvas() || canvasDragId !== null || cleanupPointerDrag !== null || pinchState) return;
    const hit = findCanvasNodeAt(e.clientX, e.clientY);
    const nextId = hit ? hit.node.id : null;
    if (nextId !== hoverId()) setHoverId(nextId);
  }

  function handleCanvasDblClick(e: MouseEvent) {
    if (!useCanvas()) return;
    const hit = findCanvasNodeAt(e.clientX, e.clientY);
    if (hit) {
      e.stopPropagation();
      props.onOpenNode(hit.node);
    }
  }

  function handleTouchStart(e: TouchEvent) {
    if (e.touches.length === 2) {
      cleanupPointerDrag?.();
      cleanupPointerDrag = null;
      const [a, b] = [e.touches[0], e.touches[1]];
      const curPan = pan();
      pinchState = {
        dist: Math.max(1, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY)),
        startZoom: zoom(),
        midX: (a.clientX + b.clientX) * 0.5,
        midY: (a.clientY + b.clientY) * 0.5,
        startPanX: curPan.x,
        startPanY: curPan.y,
      };
    }
  }

  function handleTouchMove(e: TouchEvent) {
    if (e.touches.length === 2 && pinchState) {
      e.preventDefault();
      const [a, b] = [e.touches[0], e.touches[1]];
      const dist = Math.max(1, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY));
      const midX = (a.clientX + b.clientX) * 0.5;
      const midY = (a.clientY + b.clientY) * 0.5;
      const factor = dist / pinchState.dist;
      setZoomClamped(pinchState.startZoom * factor);
      setPan({
        x: pinchState.startPanX + (midX - pinchState.midX),
        y: pinchState.startPanY + (midY - pinchState.midY),
      });
    }
  }

  function handleTouchEnd(e: TouchEvent) {
    if (e.touches.length < 2) pinchState = null;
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
          ref={stageRef}
          class="cgraph-stage"
          onPointerDown={handleStagePointerDown}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          onWheel={(e) => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            setZoomClamped(zoom() * (e.deltaY < 0 ? 1.15 : 0.87));
          }}
        >
          <Show
            when={!useCanvas()}
            fallback={
              <canvas
                ref={canvasRef}
                class="cgraph-canvas"
                onPointerMove={handleCanvasPointerMove}
                onPointerLeave={() => setHoverId(null)}
                onDblClick={handleCanvasDblClick}
              />
            }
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
                      const sBase = graphIndex().byId.get(edge.sourceId);
                      const tBase = graphIndex().byId.get(edge.targetId);
                      if (!sBase || !tBase) return null;
                      const s = posOf(edge.sourceId, sBase.x, sBase.y);
                      const t = posOf(edge.targetId, tBase.x, tBase.y);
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
                    const p = () => posOf(gn.node.id, gn.x, gn.y);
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
          </Show>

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
