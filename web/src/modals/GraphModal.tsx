import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { TrackrNode } from "../api";
import { getSearchIndex } from "../searchEngine";
import { buildWorkspaceGraph, extractLocalSubgraph, type GraphVertex } from "../vaultGraph";

export interface GraphModalProps {
  allNodes: TrackrNode[];
  initialFocusNodeId?: number | null;
  backLabel?: string;
  paneActive?: boolean;
  onClose: () => void;
  onOpenNode: (node: TrackrNode, inNewTab?: boolean) => void;
  onOpenInSplit?: (focusNodeId: number | null) => void;
  onOpenInNewTab?: (focusNodeId: number | null) => void;
}

const TYPE_COLORS: Record<string, string> = {
  deity: "#eab308",
  people: "#a855f7",
  place: "#ef4444",
  polity: "#f97316",
  character: "#38bdf8",
  faction: "#ec4899",
  event: "#22c55e",
  object: "#14b8a6",
  concept: "#6366f1",
  session: "#60a5fa",
  world: "#f59e0b",
  campaign: "#3b82f6",
  project: "#f43f5e",
  clipping: "#10b981",
  note: "#94a3b8",
  layout: "#cbd5e1",
};

function colorForType(t: string): string {
  return TYPE_COLORS[t] || "#7c8594";
}

interface SimNode {
  id: number;
  v: GraphVertex;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
}

export function GraphModal(props: GraphModalProps) {
  const [scope, setScope] = createSignal<"global" | "local">(
    props.initialFocusNodeId ? "local" : "global",
  );
  const [depth, setDepth] = createSignal<1 | 2>(1);
  const [query, setQuery] = createSignal("");
  const [hideOrphans, setHideOrphans] = createSignal(true);
  const [hiddenTypes, setHiddenTypes] = createSignal<Set<string>>(new Set());
  const [activeTag, setActiveTag] = createSignal<string>("");
  const [hovered, setHovered] = createSignal<{ v: GraphVertex; x: number; y: number } | null>(null);
  const [selectedId, setSelectedId] = createSignal<number | null>(props.initialFocusNodeId ?? null);

  let canvasEl: HTMLCanvasElement | undefined;
  let stageEl: HTMLDivElement | undefined;

  const fullGraph = createMemo(() => buildWorkspaceGraph(props.allNodes));
  const searchIndex = createMemo(() => getSearchIndex(props.allNodes));
  const topTags = createMemo(() => searchIndex().topTags.slice(0, 10));

  const allTypes = createMemo(() => {
    const counts = new Map<string, number>();
    for (const v of fullGraph().vertices) {
      const t = v.type || "other";
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 14);
  });

  const activeGraph = createMemo(() => {
    const base =
      scope() === "local" && selectedId() !== null
        ? extractLocalSubgraph(fullGraph(), selectedId()!, depth())
        : fullGraph();
    const q = query().trim().toLowerCase();
    const hidden = hiddenTypes();
    const tagFilter = activeTag().trim().toLowerCase();
    const idxById = searchIndex().byId;
    const dropOrphans = scope() === "global" && hideOrphans();

    const keptIds = new Set<number>();
    for (const v of base.vertices) {
      const tKey = v.type || "other";
      if (hidden.has(tKey)) continue;
      if (dropOrphans && v.degree === 0) continue;
      const idxEntry = idxById.get(v.id);
      if (tagFilter && (!idxEntry || !idxEntry.tagsLow.has(tagFilter))) continue;
      if (q) {
        if (q.startsWith("#")) {
          const wantTag = q.slice(1);
          if (!idxEntry || !Array.from(idxEntry.tagsLow).some((t) => t.includes(wantTag))) continue;
        } else if (q.startsWith("model:")) {
          const wantModel = q.slice(6);
          if (!idxEntry || !idxEntry.modelsLow.some((m) => m.includes(wantModel))) continue;
        } else if (!v.title.toLowerCase().includes(q) && !tKey.includes(q)) {
          continue;
        }
      }
      keptIds.add(v.id);
    }
    // If searching, also include immediate neighbors of matched vertices so context stays visible
    if (q || tagFilter) {
      for (const e of base.edges) {
        if (keptIds.has(e.source)) keptIds.add(e.target);
        else if (keptIds.has(e.target)) keptIds.add(e.source);
      }
    }
    const vertices = base.vertices.filter((v) => keptIds.has(v.id));
    const edges = base.edges.filter((e) => keptIds.has(e.source) && keptIds.has(e.target));
    const byId = new Map(vertices.map((v) => [v.id, v]));
    return { vertices, edges, byId };
  });

  function toggleType(t: string) {
    setHiddenTypes((prev) => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t);
      else next.add(t);
      return next;
    });
  }

  // Camera state (pan + zoom)
  let camX = 0;
  let camY = 0;
  let camScale = 1;
  let simNodes: SimNode[] = [];
  let simById = new Map<number, SimNode>();
  let simEdges: { a: SimNode; b: SimNode; kind: "wikilink" | "prop" }[] = [];
  let dragNode: SimNode | null = null;
  let panning = false;
  let panStartX = 0;
  let panStartY = 0;
  let panCamStartX = 0;
  let panCamStartY = 0;
  let movedDuringDrag = false;
  let graphPinch: { dist: number; midX: number; midY: number } | null = null;
  let rafId = 0;
  let disposed = false;
  let stageW = 600;
  let stageH = 400;
  let alpha = 1;

  function needsNextFrame(): boolean {
    return alpha >= 0.015 || dragNode !== null || panning || graphPinch !== null;
  }

  function kickRender() {
    if (disposed || rafId) return;
    rafId = requestAnimationFrame(drawFrame);
  }

  function screenToWorld(sx: number, sy: number, w: number, h: number) {
    return {
      x: (sx - w / 2) / camScale - camX,
      y: (sy - h / 2) / camScale - camY,
    };
  }

  function findNodeAt(sx: number, sy: number): SimNode | null {
    if (!canvasEl) return null;
    const rect = canvasEl.getBoundingClientRect();
    const pt = screenToWorld(sx - rect.left, sy - rect.top, rect.width, rect.height);
    let best: SimNode | null = null;
    let bestDist = Infinity;
    for (const n of simNodes) {
      const hitR = Math.max(n.radius + 9, 13 / camScale);
      const dx = n.x - pt.x;
      const dy = n.y - pt.y;
      const d = Math.hypot(dx, dy);
      if (d <= hitR && d < bestDist) {
        best = n;
        bestDist = d;
      }
    }
    return best;
  }

  function rebuildSimulation() {
    const g = activeGraph();
    const prevPos = new Map(simNodes.map((n) => [n.id, { x: n.x, y: n.y }]));
    const count = Math.max(1, g.vertices.length);
    const spread = Math.min(340, 80 + Math.sqrt(count) * 26);

    simNodes = g.vertices.map((v, i) => {
      const old = prevPos.get(v.id);
      const angle = (i / count) * Math.PI * 2;
      const r = v.id === selectedId() ? 0 : spread * (0.45 + 0.55 * ((i * 7) % 11) / 11);
      return {
        id: v.id,
        v,
        x: old ? old.x : Math.cos(angle) * r,
        y: old ? old.y : Math.sin(angle) * r,
        vx: 0,
        vy: 0,
        radius: Math.min(13, 4.2 + Math.sqrt(v.degree) * 1.85),
      };
    });
    simById = new Map(simNodes.map((n) => [n.id, n]));
    simEdges = [];
    for (const e of g.edges) {
      const a = simById.get(e.source);
      const b = simById.get(e.target);
      if (a && b) simEdges.push({ a, b, kind: e.kind });
    }
    camX = 0;
    camY = 0;
    camScale = count > 120 ? 0.78 : count > 40 ? 0.95 : 1.15;
    alpha = 1;
    kickRender();
  }

  function applyRepulsionPair(a: SimNode, b: SimNode, repulse: number) {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    const d2 = dx * dx + dy * dy + 0.01;
    if (d2 > 140_000) return;
    const f = (repulse / d2) * alpha;
    const d = Math.sqrt(d2);
    dx /= d;
    dy /= d;
    a.vx -= dx * f;
    a.vy -= dy * f;
    b.vx += dx * f;
    b.vy += dy * f;
  }

  function stepPhysics() {
    if (alpha < 0.015 && !dragNode) return;
    const nLen = simNodes.length;
    const repulse = nLen > 120 ? 1500 : 2200;
    const springLen = nLen > 120 ? 58 : 78;
    const springK = 0.032;
    const centerK = 0.008;

    // Pairwise repulsion: spatial hash grid cutoff for large graphs (>300 nodes) so force
    // scales ~O(N) instead of O(N^2), exact pairwise loop for smaller graphs.
    if (nLen > 300) {
      const cellSize = 380; // >= sqrt(140_000) ≈ 374 cutoff radius
      const grid = new Map<number, number[]>();
      const cellKey = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768);
      for (let i = 0; i < nLen; i++) {
        const n = simNodes[i];
        const cx = Math.floor(n.x / cellSize);
        const cy = Math.floor(n.y / cellSize);
        const k = cellKey(cx, cy);
        let bucket = grid.get(k);
        if (!bucket) {
          bucket = [];
          grid.set(k, bucket);
        }
        bucket.push(i);
      }
      for (let i = 0; i < nLen; i++) {
        const a = simNodes[i];
        const cx = Math.floor(a.x / cellSize);
        const cy = Math.floor(a.y / cellSize);
        for (let ox = -1; ox <= 1; ox++) {
          for (let oy = -1; oy <= 1; oy++) {
            const bucket = grid.get(cellKey(cx + ox, cy + oy));
            if (!bucket) continue;
            for (let bi = 0; bi < bucket.length; bi++) {
              const j = bucket[bi];
              if (j > i) applyRepulsionPair(a, simNodes[j], repulse);
            }
          }
        }
      }
    } else {
      for (let i = 0; i < nLen; i++) {
        const a = simNodes[i];
        for (let j = i + 1; j < nLen; j++) {
          applyRepulsionPair(a, simNodes[j], repulse);
        }
      }
    }

    // Spring attraction along edges
    for (const e of simEdges) {
      const dx = e.b.x - e.a.x;
      const dy = e.b.y - e.a.y;
      const d = Math.hypot(dx, dy) || 0.01;
      const force = (d - springLen) * springK * alpha;
      const fx = (dx / d) * force;
      const fy = (dy / d) * force;
      e.a.vx += fx;
      e.a.vy += fy;
      e.b.vx -= fx;
      e.b.vy -= fy;
    }

    // Gentle gravity + damping
    for (const n of simNodes) {
      if (n === dragNode) continue;
      n.vx = (n.vx - n.x * centerK * alpha) * 0.82;
      n.vy = (n.vy - n.y * centerK * alpha) * 0.82;
      n.x += Math.max(-18, Math.min(18, n.vx));
      n.y += Math.max(-18, Math.min(18, n.vy));
    }
    alpha *= 0.986;
  }

  function drawFrame() {
    rafId = 0;
    if (disposed || !canvasEl || !stageEl) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(200, Math.floor(stageW));
    const h = Math.max(200, Math.floor(stageH));
    if (canvasEl.width !== Math.floor(w * dpr) || canvasEl.height !== Math.floor(h * dpr)) {
      canvasEl.width = Math.floor(w * dpr);
      canvasEl.height = Math.floor(h * dpr);
    }

    const ctx = canvasEl.getContext("2d");
    if (!ctx) return;

    stepPhysics();

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    ctx.translate(w / 2, h / 2);
    ctx.scale(camScale, camScale);
    ctx.translate(camX, camY);

    const hovId = hovered()?.v.id ?? null;
    const selId = selectedId();
    const activeSet = new Set<number>();
    if (hovId !== null) {
      activeSet.add(hovId);
      for (const e of simEdges) {
        if (e.a.id === hovId) activeSet.add(e.b.id);
        else if (e.b.id === hovId) activeSet.add(e.a.id);
      }
    }

    // Batched edges (2 stroke calls instead of O(E) individual draw calls)
    if (hovId !== null) {
      ctx.beginPath();
      for (const e of simEdges) {
        if (e.a.id === hovId || e.b.id === hovId) continue;
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.b.x, e.b.y);
      }
      ctx.lineWidth = 0.9 / camScale;
      ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
      ctx.stroke();

      ctx.beginPath();
      for (const e of simEdges) {
        if (e.a.id !== hovId && e.b.id !== hovId) continue;
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.b.x, e.b.y);
      }
      ctx.lineWidth = 1.6 / camScale;
      ctx.strokeStyle = "rgba(96, 165, 250, 0.78)";
      ctx.stroke();
    } else {
      ctx.lineWidth = 0.9 / camScale;
      ctx.beginPath();
      for (const e of simEdges) {
        if (e.kind === "prop") continue;
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.b.x, e.b.y);
      }
      ctx.strokeStyle = "rgba(148, 163, 184, 0.20)";
      ctx.stroke();

      ctx.beginPath();
      for (const e of simEdges) {
        if (e.kind !== "prop") continue;
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.b.x, e.b.y);
      }
      ctx.strokeStyle = "rgba(148, 163, 184, 0.24)";
      ctx.stroke();
    }

    // Nodes
    const q = query().trim().toLowerCase();
    for (const n of simNodes) {
      const isLit = hovId === null || activeSet.has(n.id);
      const isSel = selId === n.id;
      const isMatch = q.length > 0 && n.v.title.toLowerCase().includes(q);
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.radius, 0, Math.PI * 2);
      ctx.fillStyle = colorForType(n.v.type);
      ctx.globalAlpha = isLit ? 0.95 : 0.18;
      ctx.fill();
      if (isSel || isMatch || hovId === n.id) {
        ctx.lineWidth = 2.2 / camScale;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
      }
    }

    // Labels (always show when zoomed in, hovered, selected, matched, or high-degree)
    ctx.globalAlpha = 1;
    const fontSize = Math.max(9.5, Math.min(12, 11 / Math.sqrt(camScale)));
    ctx.font = `500 ${fontSize}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const showAllLabels = simNodes.length <= 45 || camScale >= 1.15;
    for (const n of simNodes) {
      const isKey =
        n.id === hovId ||
        n.id === selId ||
        (hovId !== null && activeSet.has(n.id)) ||
        (q.length > 0 && n.v.title.toLowerCase().includes(q)) ||
        n.v.degree >= 5;
      if (!showAllLabels && !isKey) continue;
      if (hovId !== null && !activeSet.has(n.id)) continue;
      ctx.fillStyle = n.id === hovId || n.id === selId ? "#ffffff" : "rgba(226, 232, 240, 0.85)";
      const label = n.v.title.length > 26 ? `${n.v.title.slice(0, 24)}…` : n.v.title;
      ctx.fillText(label, n.x, n.y + n.radius + 3);
    }

    ctx.restore();
    if (needsNextFrame()) {
      rafId = requestAnimationFrame(drawFrame);
    }
  }

  createEffect(
    () => props.initialFocusNodeId ?? null,
    (nextFocus) => {
      if (nextFocus !== null) {
        setSelectedId(nextFocus);
        setScope("local");
      } else {
        setScope("global");
      }
    },
    { defer: true },
  );

  createEffect(
    () => activeGraph(),
    () => {
      rebuildSimulation();
    },
  );

  // Redraw on demand when visual-only signals change while physics is settled.
  createEffect(
    () => [query(), selectedId(), hovered()?.v.id ?? null] as const,
    () => {
      kickRender();
    },
  );

  onSettled(() => {
    disposed = false;
    const measureStage = () => {
      if (!stageEl) return;
      const r = stageEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        stageW = r.width;
        stageH = r.height;
        kickRender();
      }
    };
    measureStage();
    let ro: ResizeObserver | null = null;
    if (stageEl && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (entry) {
          stageW = entry.contentRect.width;
          stageH = entry.contentRect.height;
          kickRender();
        }
      });
      ro.observe(stageEl);
    }
    const onKey = (e: KeyboardEvent) => {
      if (props.paneActive === false) return;
      if (e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      const inInput = Boolean(
        t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT"),
      );
      if (e.key === "Escape") {
        if (inInput && t) {
          e.preventDefault();
          t.blur();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        props.onClose();
        return;
      }
      if (e.key === "Backspace" && !inInput && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        props.onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    kickRender();
    return () => {
      disposed = true;
      window.removeEventListener("keydown", onKey);
      ro?.disconnect();
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };
  });

  function handlePointerDown(e: PointerEvent) {
    if (!canvasEl || graphPinch) return;
    canvasEl.setPointerCapture(e.pointerId);
    movedDuringDrag = false;
    const hit = findNodeAt(e.clientX, e.clientY);
    if (hit) {
      dragNode = hit;
      alpha = Math.max(alpha, 0.35);
    } else {
      panning = true;
      panStartX = e.clientX;
      panStartY = e.clientY;
      panCamStartX = camX;
      panCamStartY = camY;
    }
    kickRender();
  }

  function handlePointerMove(e: PointerEvent) {
    if (!canvasEl || graphPinch) return;
    const rect = canvasEl.getBoundingClientRect();
    if (dragNode) {
      movedDuringDrag = true;
      const pt = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
      dragNode.x = pt.x;
      dragNode.y = pt.y;
      dragNode.vx = 0;
      dragNode.vy = 0;
      setHovered({ v: dragNode.v, x: e.clientX - rect.left, y: e.clientY - rect.top });
      kickRender();
      return;
    }
    if (panning) {
      const dx = e.clientX - panStartX;
      const dy = e.clientY - panStartY;
      if (Math.hypot(dx, dy) > 3) movedDuringDrag = true;
      camX = panCamStartX + dx / camScale;
      camY = panCamStartY + dy / camScale;
      kickRender();
      return;
    }
    const hit = findNodeAt(e.clientX, e.clientY);
    if (hit) {
      setHovered({ v: hit.v, x: e.clientX - rect.left, y: e.clientY - rect.top });
    } else if (hovered() !== null) {
      setHovered(null);
    }
  }

  function handlePointerUp(e: PointerEvent) {
    const clickedNode = dragNode;
    dragNode = null;
    panning = false;
    kickRender();
    if (clickedNode && !movedDuringDrag) {
      const target = props.allNodes.find((n) => n.id === clickedNode.id);
      if (target) {
        if (e.shiftKey) {
          // Shift-click focuses the local graph on that node!
          setSelectedId(target.id);
          setScope("local");
        } else {
          props.onOpenNode(target, e.ctrlKey || e.metaKey);
        }
      }
    }
  }

  function handleWheel(e: WheelEvent) {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    camScale = Math.max(0.25, Math.min(4.5, camScale * factor));
    kickRender();
  }

  function handleTouchStart(e: TouchEvent) {
    if (e.touches.length === 2) {
      dragNode = null;
      panning = false;
      const [a, b] = [e.touches[0], e.touches[1]];
      graphPinch = {
        dist: Math.max(1, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY)),
        midX: (a.clientX + b.clientX) / 2,
        midY: (a.clientY + b.clientY) / 2,
      };
      kickRender();
    }
  }

  function handleTouchMove(e: TouchEvent) {
    if (e.touches.length === 2 && graphPinch) {
      e.preventDefault();
      const [a, b] = [e.touches[0], e.touches[1]];
      const dist = Math.max(1, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY));
      const midX = (a.clientX + b.clientX) / 2;
      const midY = (a.clientY + b.clientY) / 2;
      camX += (midX - graphPinch.midX) / camScale;
      camY += (midY - graphPinch.midY) / camScale;
      const factor = dist / graphPinch.dist;
      if (Math.abs(factor - 1) > 0.002) {
        camScale = Math.max(0.25, Math.min(4.5, camScale * factor));
      }
      graphPinch = { dist, midX, midY };
      kickRender();
    }
  }

  function handleTouchEnd(e: TouchEvent) {
    if (e.touches.length < 2) {
      graphPinch = null;
      kickRender();
    }
  }

  return (
    <div class="graph-view">
      <div class="graph-header">
        <div class="row" style="gap: 8px; flex-wrap: wrap">
          <button
            type="button"
            class="ghost-tool"
            title="Back (Esc or Backspace)"
            onClick={() => props.onClose()}
          >
            ← {props.backLabel || "Back"}
          </button>
          <span class="graph-title">◈ Knowledge Graph</span>
          <div class="seg-toggle">
            <button
              type="button"
              class={scope() === "global" ? "seg-btn active" : "seg-btn"}
              onClick={() => setScope("global")}
            >
              Workspace
            </button>
            <button
              type="button"
              class={scope() === "local" ? "seg-btn active" : "seg-btn"}
              disabled={selectedId() === null}
              onClick={() => setScope("local")}
            >
              Local
            </button>
          </div>
          <Show when={scope() === "local"}>
            <div class="seg-toggle">
              <button
                type="button"
                class={depth() === 1 ? "seg-btn active" : "seg-btn"}
                onClick={() => setDepth(1)}
              >
                1-hop
              </button>
              <button
                type="button"
                class={depth() === 2 ? "seg-btn active" : "seg-btn"}
                onClick={() => setDepth(2)}
              >
                2-hop
              </button>
            </div>
          </Show>
          <input
            class="input compact"
            style="width: 190px"
            placeholder="Filter pages, #tag, model:…"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
          <Show when={scope() === "global"}>
            <label class="row muted" style="gap: 5px; font-size: 12px; cursor: pointer">
              <input
                type="checkbox"
                checked={hideOrphans()}
                onChange={(e) => setHideOrphans(e.currentTarget.checked)}
              />
              Connected only
            </label>
          </Show>
        </div>
        <div class="row" style="gap: 6px">
          <span class="muted" style="font-size: 11.5px">
            {activeGraph().vertices.length} nodes · {activeGraph().edges.length} links
          </span>
          <button
            type="button"
            class="ghost-tool"
            title="Reset zoom & layout"
            onClick={() => rebuildSimulation()}
          >
            ↺
          </button>
          <Show when={props.onOpenInSplit}>
            <button
              type="button"
              class="ghost-tool"
              title="Open Graph side-by-side in Split View"
              onClick={() => props.onOpenInSplit?.(scope() === "local" ? selectedId() : null)}
            >
              ◫ Split
            </button>
          </Show>
          <Show when={props.onOpenInNewTab}>
            <button
              type="button"
              class="ghost-tool"
              title="Open Graph in its own tab"
              onClick={() => props.onOpenInNewTab?.(scope() === "local" ? selectedId() : null)}
            >
              ↗ Tab
            </button>
          </Show>
          <button
            type="button"
            class="ghost-tool"
            title="Close Graph View (Esc)"
            onClick={() => props.onClose()}
          >
            ×
          </button>
        </div>
      </div>

      <div class="graph-legend">
        <For each={allTypes()}>
          {([typeName, cnt]) => {
            const off = () => hiddenTypes().has(typeName);
            return (
              <button
                type="button"
                class={off() ? "graph-legend-pill off" : "graph-legend-pill"}
                onClick={() => toggleType(typeName)}
                title={off() ? `Show ${typeName}` : `Hide ${typeName}`}
              >
                <span class="graph-legend-dot" style={`background: ${colorForType(typeName)}`} />
                <span>{typeName}</span>
                <span class="muted">{cnt}</span>
              </button>
            );
          }}
        </For>
        <Show when={topTags().length > 0}>
          <span class="muted" style="font-size: 11px; margin-left: 6px">Tags:</span>
          <For each={topTags()}>
            {(tag) => {
              const on = () => activeTag() === tag;
              return (
                <button
                  type="button"
                  class={on() ? "graph-legend-pill active" : "graph-legend-pill"}
                  style={on() ? "border-color: var(--accent); color: var(--accent)" : undefined}
                  onClick={() => setActiveTag(on() ? "" : tag)}
                  title={on() ? `Clear #${tag} filter` : `Focus graph on #${tag}`}
                >
                  #{tag}
                </button>
              );
            }}
          </For>
        </Show>
      </div>

      <div class="graph-stage" ref={stageEl}>
        <canvas
          ref={canvasEl}
          class="graph-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          onWheel={handleWheel}
        />
        <Show when={hovered()}>
          {(h) => (
            <div
              class="graph-tooltip"
              style={`left: ${Math.min(h().x + 14, (stageEl?.clientWidth ?? 600) - 220)}px; top: ${Math.max(10, h().y - 12)}px`}
            >
              <div class="graph-tooltip-title">{h().v.title}</div>
              <div class="graph-tooltip-meta">
                <span>{h().v.type || h().v.kind}</span>
                <Show when={h().v.status}>
                  <span>· {h().v.status}</span>
                </Show>
                <span>
                  · {h().v.degree} {h().v.degree === 1 ? "link" : "links"}
                </span>
              </div>
              <div class="graph-tooltip-hint">Click open · ⌘-click new tab · Shift-click focus local</div>
            </div>
          )}
        </Show>
      </div>
    </div>
  );
}
