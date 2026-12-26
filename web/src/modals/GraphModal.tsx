import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { TrackrNode } from "../api";
import { entryMatchesQuery, getSearchIndex, parseSearchQuery } from "../searchEngine";
import {
  buildWorkspaceGraph,
  extractVaultUnresolvedLinks,
  type GraphVertex,
  type UnresolvedLinkReport,
} from "../vaultGraph";

export interface GraphModalProps {
  allNodes: TrackrNode[];
  initialFocusNodeId?: number | null;
  backLabel?: string;
  paneActive?: boolean;
  onClose: () => void;
  onOpenNode: (node: TrackrNode, inNewTab?: boolean) => void;
  onCreateNode?: (title: string, sourceNodeId?: number | null) => void;
  onOpenInSplit?: (focusNodeId: number | null) => void;
  onOpenInNewTab?: (focusNodeId: number | null) => void;
}

export interface GraphColorGroup {
  id: string;
  query: string;
  color: string;
}

export interface GraphForceSettings {
  centerForce: number;
  repelForce: number;
  linkForce: number;
  linkDistance: number;
}

export interface GraphSettings {
  showArrows: boolean;
  showOrphans: boolean;
  showUnresolved: boolean;
  showTags: boolean;
  colorGroups: GraphColorGroup[];
  forces: GraphForceSettings;
}

const GRAPH_SETTINGS_KEY = "trackr:graph-settings";

const DEFAULT_GRAPH_FORCES: GraphForceSettings = {
  centerForce: 0.008,
  repelForce: 2200,
  linkForce: 0.032,
  linkDistance: 78,
};

const DEFAULT_GRAPH_SETTINGS: GraphSettings = {
  showArrows: false,
  showOrphans: false,
  showUnresolved: false,
  showTags: false,
  colorGroups: [],
  forces: { ...DEFAULT_GRAPH_FORCES },
};

const COLOR_SWATCHES = [
  "#f43f5e",
  "#f97316",
  "#eab308",
  "#22c55e",
  "#14b8a6",
  "#38bdf8",
  "#6366f1",
  "#a855f7",
] as const;

import {
  computeGraphSpatialCellSize,
  computeGraphSpread,
  computeGraphViewportBounds,
  isEdgeInViewport,
  isNodeInViewport,
} from "../collectionViewsEngine";
export {
  computeGraphSpatialCellSize,
  computeGraphSpread,
  computeGraphViewportBounds,
  isEdgeInViewport,
  isNodeInViewport,
};

function clampNum(v: unknown, fallback: number, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function loadGraphSettings(): GraphSettings {
  try {
    const raw = localStorage.getItem(GRAPH_SETTINGS_KEY);
    if (!raw) {
      return {
        ...DEFAULT_GRAPH_SETTINGS,
        colorGroups: [],
        forces: { ...DEFAULT_GRAPH_FORCES },
      };
    }
    const parsed = JSON.parse(raw) as Partial<GraphSettings> | null;
    if (!parsed || typeof parsed !== "object") {
      return {
        ...DEFAULT_GRAPH_SETTINGS,
        colorGroups: [],
        forces: { ...DEFAULT_GRAPH_FORCES },
      };
    }
    const colorGroups: GraphColorGroup[] = Array.isArray(parsed.colorGroups)
      ? parsed.colorGroups
          .filter(
            (g): g is GraphColorGroup =>
              Boolean(g) &&
              typeof g === "object" &&
              typeof g.id === "string" &&
              typeof g.query === "string" &&
              typeof g.color === "string",
          )
          .slice(0, 24)
      : [];
    const f = parsed.forces ?? ({} as Partial<GraphForceSettings>);
    return {
      showArrows: Boolean(parsed.showArrows),
      showOrphans: Boolean(parsed.showOrphans),
      showUnresolved: Boolean(parsed.showUnresolved),
      showTags: Boolean(parsed.showTags),
      colorGroups,
      forces: {
        centerForce: clampNum(f.centerForce, DEFAULT_GRAPH_FORCES.centerForce, 0, 0.05),
        repelForce: clampNum(f.repelForce, DEFAULT_GRAPH_FORCES.repelForce, 300, 5000),
        linkForce: clampNum(f.linkForce, DEFAULT_GRAPH_FORCES.linkForce, 0.005, 0.12),
        linkDistance: clampNum(f.linkDistance, DEFAULT_GRAPH_FORCES.linkDistance, 25, 220),
      },
    };
  } catch {
    return {
      ...DEFAULT_GRAPH_SETTINGS,
      colorGroups: [],
      forces: { ...DEFAULT_GRAPH_FORCES },
    };
  }
}

function saveGraphSettings(settings: GraphSettings): void {
  try {
    localStorage.setItem(GRAPH_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

type ExtendedVertexKind = "node" | "unresolved" | "tag";
type ExtendedEdgeKind = "wikilink" | "prop" | "unresolved" | "tag";

interface ExtendedGraphVertex extends GraphVertex {
  vertexKind: ExtendedVertexKind;
  tagName?: string;
  unresolvedReport?: UnresolvedLinkReport;
}

interface ExtendedGraphEdge {
  source: number;
  target: number;
  kind: ExtendedEdgeKind;
}

interface ExtendedGraph {
  vertices: ExtendedGraphVertex[];
  edges: ExtendedGraphEdge[];
  byId: Map<number, ExtendedGraphVertex>;
}

function extractLocalSubgraphHops(
  graph: ExtendedGraph,
  centerId: number,
  depth: 1 | 2 | 3 | 4,
): ExtendedGraph {
  if (!graph.byId.has(centerId)) {
    return { vertices: [], edges: [], byId: new Map() };
  }
  const adj = new Map<number, number[]>();
  for (const e of graph.edges) {
    let sList = adj.get(e.source);
    if (!sList) {
      sList = [];
      adj.set(e.source, sList);
    }
    let tList = adj.get(e.target);
    if (!tList) {
      tList = [];
      adj.set(e.target, tList);
    }
    sList.push(e.target);
    tList.push(e.source);
  }

  const visited = new Set<number>([centerId]);
  let frontier = [centerId];
  for (let d = 0; d < depth; d++) {
    const next: number[] = [];
    for (const cur of frontier) {
      for (const nb of adj.get(cur) ?? []) {
        if (!visited.has(nb)) {
          visited.add(nb);
          next.push(nb);
        }
      }
    }
    if (next.length === 0) break;
    frontier = next;
  }

  const byId = new Map<number, ExtendedGraphVertex>();
  const vertices: ExtendedGraphVertex[] = [];
  for (const id of visited) {
    const v = graph.byId.get(id);
    if (v) {
      const copy: ExtendedGraphVertex = { ...v, degree: 0 };
      byId.set(id, copy);
      vertices.push(copy);
    }
  }
  const edges: ExtendedGraphEdge[] = [];
  for (const e of graph.edges) {
    if (visited.has(e.source) && visited.has(e.target)) {
      edges.push(e);
      byId.get(e.source)!.degree += 1;
      byId.get(e.target)!.degree += 1;
    }
  }
  return { vertices, edges, byId };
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
  tag: "#10b981",
  unresolved: "#94a3b8",
};

function colorForType(t: string): string {
  return TYPE_COLORS[t] || "#7c8594";
}

interface SimNode {
  id: number;
  v: ExtendedGraphVertex;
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
  const [depth, setDepth] = createSignal<1 | 2 | 3 | 4>(1);
  const [query, setQuery] = createSignal("");
  const [settings, setSettings] = createSignal<GraphSettings>(loadGraphSettings());
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const [hiddenTypes, setHiddenTypes] = createSignal<Set<string>>(new Set());
  const [activeTag, setActiveTag] = createSignal<string>("");
  const [hovered, setHovered] = createSignal<{ v: ExtendedGraphVertex; x: number; y: number } | null>(null);
  const [selectedId, setSelectedId] = createSignal<number | null>(props.initialFocusNodeId ?? null);
  const [unresolvedPrompt, setUnresolvedPrompt] = createSignal<UnresolvedLinkReport | null>(null);
  const [copiedPhantom, setCopiedPhantom] = createSignal(false);

  let canvasEl: HTMLCanvasElement | undefined;
  let stageEl: HTMLDivElement | undefined;

  function updateSettings(updater: (prev: GraphSettings) => GraphSettings, reheat = false) {
    setSettings((prev) => {
      const next = updater(prev);
      saveGraphSettings(next);
      return next;
    });
    if (reheat) {
      alpha = Math.max(alpha, 0.55);
      kickRender();
    }
  }

  function updateForce<K extends keyof GraphForceSettings>(key: K, value: number) {
    updateSettings(
      (prev) => ({
        ...prev,
        forces: { ...prev.forces, [key]: value },
      }),
      true,
    );
  }

  function addColorGroup() {
    const nextColor = COLOR_SWATCHES[settings().colorGroups.length % COLOR_SWATCHES.length];
    const id = `cg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    updateSettings((prev) => ({
      ...prev,
      colorGroups: [...prev.colorGroups, { id, query: "", color: nextColor }],
    }));
  }

  function patchColorGroup(id: string, patch: Partial<Pick<GraphColorGroup, "query" | "color">>) {
    updateSettings((prev) => ({
      ...prev,
      colorGroups: prev.colorGroups.map((g) => (g.id === id ? { ...g, ...patch } : g)),
    }));
    kickRender();
  }

  function removeColorGroup(id: string) {
    updateSettings((prev) => ({
      ...prev,
      colorGroups: prev.colorGroups.filter((g) => g.id !== id),
    }));
    kickRender();
  }

  function resetGraphDefaults() {
    updateSettings(
      (prev) => ({
        ...DEFAULT_GRAPH_SETTINGS,
        colorGroups: prev.colorGroups,
        forces: { ...DEFAULT_GRAPH_FORCES },
      }),
      true,
    );
  }

  const baseWorkspaceGraph = createMemo(() => buildWorkspaceGraph(props.allNodes));
  const searchIndex = createMemo(() => getSearchIndex(props.allNodes));
  const topTags = createMemo(() => searchIndex().topTags.slice(0, 10));

  // Augment base graph with optional Unresolved/Phantom nodes and #tag nodes
  const fullGraph = createMemo<ExtendedGraph>(() => {
    const raw = baseWorkspaceGraph();
    const s = settings();
    const byId = new Map<number, ExtendedGraphVertex>();
    const vertices: ExtendedGraphVertex[] = [];
    for (const v of raw.vertices) {
      const ext: ExtendedGraphVertex = { ...v, vertexKind: "node" };
      byId.set(ext.id, ext);
      vertices.push(ext);
    }
    const edges: ExtendedGraphEdge[] = raw.edges.map((e) => ({
      source: e.source,
      target: e.target,
      kind: e.kind,
    }));

    if (s.showUnresolved) {
      const unresolvedReports = extractVaultUnresolvedLinks(props.allNodes);
      for (let i = 0; i < unresolvedReports.length; i++) {
        const rep = unresolvedReports[i];
        const validSources = rep.sources.filter((src) => byId.has(src.nodeId));
        if (validSources.length === 0) continue;
        const phantomId = -(i + 1);
        const phantomVertex: ExtendedGraphVertex = {
          id: phantomId,
          title: rep.target,
          kind: "page",
          type: "unresolved",
          status: "",
          parentId: null,
          degree: validSources.length,
          vertexKind: "unresolved",
          unresolvedReport: rep,
        };
        byId.set(phantomId, phantomVertex);
        vertices.push(phantomVertex);
        for (const src of validSources) {
          edges.push({ source: src.nodeId, target: phantomId, kind: "unresolved" });
          const srcV = byId.get(src.nodeId);
          if (srcV) srcV.degree += 1;
        }
      }
    }

    if (s.showTags) {
      const idx = searchIndex();
      const tagToNodeIds = new Map<string, number[]>();
      for (const entry of idx.entries) {
        if (!byId.has(entry.node.id)) continue;
        for (const tag of entry.tagsLow) {
          let list = tagToNodeIds.get(tag);
          if (!list) {
            list = [];
            tagToNodeIds.set(tag, list);
          }
          list.push(entry.node.id);
        }
      }
      let tagIdx = 0;
      for (const [tag, nodeIds] of tagToNodeIds.entries()) {
        if (nodeIds.length === 0) continue;
        tagIdx += 1;
        const tagId = -(1_000_000 + tagIdx);
        const tagVertex: ExtendedGraphVertex = {
          id: tagId,
          title: `#${tag}`,
          kind: "page",
          type: "tag",
          status: "",
          parentId: null,
          degree: nodeIds.length,
          vertexKind: "tag",
          tagName: tag,
        };
        byId.set(tagId, tagVertex);
        vertices.push(tagVertex);
        for (const nid of nodeIds) {
          edges.push({ source: nid, target: tagId, kind: "tag" });
          const nv = byId.get(nid);
          if (nv) nv.degree += 1;
        }
      }
    }

    return { vertices, edges, byId };
  });

  // Evaluate custom Color Groups (first matching group wins)
  const colorGroupEval = createMemo(() => {
    const groups = settings().colorGroups;
    const nodeColors = new Map<number, string>();
    const groupCounts = new Map<string, number>();
    if (groups.length === 0) return { nodeColors, groupCounts };

    const compiled = groups
      .map((g) => ({
        group: g,
        parsed: g.query.trim() ? parseSearchQuery(g.query.trim(), false) : null,
      }))
      .filter((item) => item.parsed !== null && item.parsed.regexErrors.length === 0);

    for (const entry of searchIndex().entries) {
      for (const item of compiled) {
        if (entryMatchesQuery(entry, item.parsed!, false, true)) {
          nodeColors.set(entry.node.id, item.group.color);
          groupCounts.set(item.group.id, (groupCounts.get(item.group.id) ?? 0) + 1);
          break;
        }
      }
    }
    return { nodeColors, groupCounts };
  });

  const allTypes = createMemo(() => {
    const counts = new Map<string, number>();
    for (const v of baseWorkspaceGraph().vertices) {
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
        ? extractLocalSubgraphHops(fullGraph(), selectedId()!, depth())
        : fullGraph();
    const rawQ = query().trim();
    const q = rawQ.toLowerCase();
    const parsedQ = rawQ ? parseSearchQuery(rawQ, false) : null;
    const hidden = hiddenTypes();
    const tagFilter = activeTag().trim().toLowerCase();
    const idxById = searchIndex().byId;
    const dropOrphans = scope() === "global" && !settings().showOrphans;

    const keptIds = new Set<number>();
    for (const v of base.vertices) {
      const tKey = v.type || "other";
      if (v.vertexKind === "node" && hidden.has(tKey)) continue;
      if (dropOrphans && v.degree === 0) continue;

      if (v.vertexKind === "tag") {
        if (tagFilter && v.tagName !== tagFilter) continue;
        if (q && !v.title.toLowerCase().includes(q)) continue;
        keptIds.add(v.id);
        continue;
      }

      if (v.vertexKind === "unresolved") {
        if (tagFilter) continue;
        if (q && !v.title.toLowerCase().includes(q)) continue;
        keptIds.add(v.id);
        continue;
      }

      const idxEntry = idxById.get(v.id);
      if (tagFilter && (!idxEntry || !idxEntry.tagsLow.has(tagFilter))) continue;
      if (rawQ) {
        if (parsedQ && idxEntry && parsedQ.regexErrors.length === 0) {
          if (!entryMatchesQuery(idxEntry, parsedQ, false, true) && !tKey.includes(q)) continue;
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
  let simEdges: { a: SimNode; b: SimNode; kind: ExtendedEdgeKind }[] = [];
  let hitGrid = new Map<number, SimNode[]>();
  const HIT_CELL_SIZE = 80;
  let hitGridDirty = true;
  const gridCellKey = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768);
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

  function ensureHitGrid() {
    if (!hitGridDirty) return;
    hitGrid = new Map<number, SimNode[]>();
    for (let i = 0; i < simNodes.length; i++) {
      const n = simNodes[i];
      const cx = Math.floor(n.x / HIT_CELL_SIZE);
      const cy = Math.floor(n.y / HIT_CELL_SIZE);
      const k = gridCellKey(cx, cy);
      let bucket = hitGrid.get(k);
      if (!bucket) {
        bucket = [];
        hitGrid.set(k, bucket);
      }
      bucket.push(n);
    }
    hitGridDirty = false;
  }

  function findNodeAt(sx: number, sy: number): SimNode | null {
    if (!canvasEl) return null;
    const rect = canvasEl.getBoundingClientRect();
    const pt = screenToWorld(sx - rect.left, sy - rect.top, rect.width, rect.height);
    const maxHitR = Math.max(24, 13 / Math.max(0.05, camScale));
    const cellSpan = Math.ceil(maxHitR / HIT_CELL_SIZE);
    let best: SimNode | null = null;
    let bestDist = Infinity;

    if (simNodes.length > 120 && cellSpan <= 4) {
      ensureHitGrid();
      const cx = Math.floor(pt.x / HIT_CELL_SIZE);
      const cy = Math.floor(pt.y / HIT_CELL_SIZE);
      for (let ox = -cellSpan; ox <= cellSpan; ox++) {
        for (let oy = -cellSpan; oy <= cellSpan; oy++) {
          const bucket = hitGrid.get(gridCellKey(cx + ox, cy + oy));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const n = bucket[i];
            const hitR = Math.max(n.radius + 9, 13 / camScale);
            const dx = n.x - pt.x;
            const dy = n.y - pt.y;
            const d = Math.hypot(dx, dy);
            if (d <= hitR && d < bestDist) {
              best = n;
              bestDist = d;
            }
          }
        }
      }
      return best;
    }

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
    const spread = computeGraphSpread(count);

    simNodes = g.vertices.map((v, i) => {
      const old = prevPos.get(v.id);
      const angle = count > 30 ? i * 2.399963229728653 : (i / count) * Math.PI * 2;
      const r =
        v.id === selectedId()
          ? 0
          : count > 30
            ? spread * Math.sqrt((i + 0.5) / count)
            : spread * (0.45 + (0.55 * ((i * 7) % 11)) / 11);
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
    camScale =
      count > 2000 ? 0.25 : count > 500 ? 0.45 : count > 120 ? 0.78 : count > 40 ? 0.95 : 1.15;
    alpha = 1;
    hitGridDirty = true;
    kickRender();
  }

  function applyRepulsionPair(a: SimNode, b: SimNode, repulse: number, cutoffDist2: number) {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    const d2 = dx * dx + dy * dy + 0.01;
    if (d2 > cutoffDist2) return;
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
    const forces = settings().forces;
    const repulse = forces.repelForce;
    const springLen = forces.linkDistance;
    const springK = forces.linkForce;
    const centerK = nLen > 500 ? forces.centerForce / Math.sqrt(nLen / 200) : forces.centerForce;
    const { cellSize, cutoffDist2 } = computeGraphSpatialCellSize(nLen);

    // Pairwise repulsion: spatial hash grid cutoff for large graphs (>300 nodes) so force
    // scales ~O(N) instead of O(N^2), exact pairwise loop for smaller graphs.
    if (nLen > 300) {
      const grid = new Map<number, number[]>();
      for (let i = 0; i < nLen; i++) {
        const n = simNodes[i];
        const cx = Math.floor(n.x / cellSize);
        const cy = Math.floor(n.y / cellSize);
        const k = gridCellKey(cx, cy);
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
            const bucket = grid.get(gridCellKey(cx + ox, cy + oy));
            if (!bucket) continue;
            for (let bi = 0; bi < bucket.length; bi++) {
              const j = bucket[bi];
              if (j > i) applyRepulsionPair(a, simNodes[j], repulse, cutoffDist2);
            }
          }
        }
      }
    } else {
      for (let i = 0; i < nLen; i++) {
        const a = simNodes[i];
        for (let j = i + 1; j < nLen; j++) {
          applyRepulsionPair(a, simNodes[j], repulse, cutoffDist2);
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
    hitGridDirty = true;
    alpha *= 0.986;
  }

  function traceArrowhead(
    ctx: CanvasRenderingContext2D,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    targetRadius: number,
    headLen: number,
  ) {
    const dx = bx - ax;
    const dy = by - ay;
    const d = Math.hypot(dx, dy);
    if (d < targetRadius + headLen + 4) return;
    const ux = dx / d;
    const uy = dy / d;
    const tipX = bx - ux * (targetRadius + 2 / camScale);
    const tipY = by - uy * (targetRadius + 2 / camScale);
    const wing = headLen * 0.48;
    const baseX = tipX - ux * headLen;
    const baseY = tipY - uy * headLen;
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(baseX - uy * wing, baseY + ux * wing);
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(baseX + uy * wing, baseY - ux * wing);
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

    const curSettings = settings();
    const viewBounds = computeGraphViewportBounds(camX, camY, camScale, w, h);
    const showArrows = curSettings.showArrows;
    const arrowLen = Math.max(4.2, Math.min(8.5, 6.5 / Math.sqrt(camScale)));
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

    // Batched edges (frustum-culled to visible viewport)
    if (hovId !== null) {
      ctx.beginPath();
      for (const e of simEdges) {
        if (e.a.id === hovId || e.b.id === hovId) continue;
        if (!isEdgeInViewport(e.a.x, e.a.y, e.b.x, e.b.y, viewBounds)) continue;
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.b.x, e.b.y);
      }
      ctx.lineWidth = 0.9 / camScale;
      ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
      ctx.stroke();

      ctx.beginPath();
      for (const e of simEdges) {
        if (e.a.id !== hovId && e.b.id !== hovId) continue;
        if (!isEdgeInViewport(e.a.x, e.a.y, e.b.x, e.b.y, viewBounds)) continue;
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.b.x, e.b.y);
        if (showArrows && e.kind !== "tag") {
          traceArrowhead(ctx, e.a.x, e.a.y, e.b.x, e.b.y, e.b.radius, arrowLen);
        }
      }
      ctx.lineWidth = 1.6 / camScale;
      ctx.strokeStyle = "rgba(96, 165, 250, 0.82)";
      ctx.stroke();
    } else {
      ctx.lineWidth = 0.9 / camScale;

      // Standard wikilink edges
      ctx.beginPath();
      for (const e of simEdges) {
        if (e.kind !== "wikilink") continue;
        if (!isEdgeInViewport(e.a.x, e.a.y, e.b.x, e.b.y, viewBounds)) continue;
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.b.x, e.b.y);
        if (showArrows) {
          traceArrowhead(ctx, e.a.x, e.a.y, e.b.x, e.b.y, e.b.radius, arrowLen);
        }
      }
      ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
      ctx.stroke();

      // Property edges
      ctx.beginPath();
      for (const e of simEdges) {
        if (e.kind !== "prop") continue;
        if (!isEdgeInViewport(e.a.x, e.a.y, e.b.x, e.b.y, viewBounds)) continue;
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.b.x, e.b.y);
        if (showArrows) {
          traceArrowhead(ctx, e.a.x, e.a.y, e.b.x, e.b.y, e.b.radius, arrowLen);
        }
      }
      ctx.strokeStyle = "rgba(148, 163, 184, 0.26)";
      ctx.stroke();

      // Tag edges
      ctx.beginPath();
      for (const e of simEdges) {
        if (e.kind !== "tag") continue;
        if (!isEdgeInViewport(e.a.x, e.a.y, e.b.x, e.b.y, viewBounds)) continue;
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.b.x, e.b.y);
      }
      ctx.strokeStyle = "rgba(16, 185, 129, 0.22)";
      ctx.stroke();

      // Unresolved / phantom edges (dashed)
      ctx.save();
      ctx.setLineDash([3.5 / camScale, 3 / camScale]);
      ctx.beginPath();
      for (const e of simEdges) {
        if (e.kind !== "unresolved") continue;
        if (!isEdgeInViewport(e.a.x, e.a.y, e.b.x, e.b.y, viewBounds)) continue;
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.b.x, e.b.y);
      }
      ctx.strokeStyle = "rgba(148, 163, 184, 0.28)";
      ctx.stroke();
      ctx.restore();

      if (showArrows) {
        ctx.beginPath();
        for (const e of simEdges) {
          if (e.kind !== "unresolved") continue;
          if (!isEdgeInViewport(e.a.x, e.a.y, e.b.x, e.b.y, viewBounds)) continue;
          traceArrowhead(ctx, e.a.x, e.a.y, e.b.x, e.b.y, e.b.radius, arrowLen);
        }
        ctx.strokeStyle = "rgba(148, 163, 184, 0.36)";
        ctx.stroke();
      }
    }

    // Nodes (frustum-culled to visible viewport)
    const q = query().trim().toLowerCase();
    const colorOverrides = colorGroupEval().nodeColors;
    for (const n of simNodes) {
      if (!isNodeInViewport(n.x, n.y, n.radius, viewBounds)) continue;
      const isLit = hovId === null || activeSet.has(n.id);
      const isSel = selId === n.id;
      const isMatch = q.length > 0 && n.v.title.toLowerCase().includes(q);

      if (n.v.vertexKind === "unresolved") {
        ctx.save();
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.radius, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(148, 163, 184, 0.14)";
        ctx.globalAlpha = isLit ? 0.9 : 0.18;
        ctx.fill();
        ctx.setLineDash([2.8 / camScale, 2.2 / camScale]);
        ctx.lineWidth = (isSel || hovId === n.id ? 2 : 1.35) / camScale;
        ctx.strokeStyle = isSel || hovId === n.id ? "#ffffff" : "rgba(148, 163, 184, 0.78)";
        ctx.stroke();
        ctx.restore();
        continue;
      }

      if (n.v.vertexKind === "tag") {
        const r = Math.max(4.8, n.radius * 0.95);
        ctx.beginPath();
        ctx.moveTo(n.x, n.y - r);
        ctx.lineTo(n.x + r, n.y);
        ctx.lineTo(n.x, n.y + r);
        ctx.lineTo(n.x - r, n.y);
        ctx.closePath();
        ctx.fillStyle = "#10b981";
        ctx.globalAlpha = isLit ? 0.92 : 0.18;
        ctx.fill();
        ctx.lineWidth = (isSel || isMatch || hovId === n.id ? 2 : 1.1) / camScale;
        ctx.strokeStyle = isSel || isMatch || hovId === n.id ? "#ffffff" : "rgba(255, 255, 255, 0.45)";
        ctx.stroke();
        continue;
      }

      ctx.beginPath();
      ctx.arc(n.x, n.y, n.radius, 0, Math.PI * 2);
      ctx.fillStyle = colorOverrides.get(n.id) ?? colorForType(n.v.type);
      ctx.globalAlpha = isLit ? 0.95 : 0.18;
      ctx.fill();
      if (isSel || isMatch || hovId === n.id) {
        ctx.lineWidth = 2.2 / camScale;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
      }
    }

    // Labels (always show when zoomed in, hovered, selected, matched, or high-degree; frustum-culled)
    ctx.globalAlpha = 1;
    const fontSize = Math.max(9.5, Math.min(12, 11 / Math.sqrt(camScale)));
    ctx.font = `500 ${fontSize}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const showAllLabels = simNodes.length <= 45 || camScale >= 1.15;
    for (const n of simNodes) {
      if (!isNodeInViewport(n.x, n.y, n.radius + 48, viewBounds)) continue;
      const isKey =
        n.id === hovId ||
        n.id === selId ||
        (hovId !== null && activeSet.has(n.id)) ||
        (q.length > 0 && n.v.title.toLowerCase().includes(q)) ||
        n.v.degree >= 5;
      if (!showAllLabels && !isKey) continue;
      if (hovId !== null && !activeSet.has(n.id)) continue;
      if (n.v.vertexKind === "unresolved") {
        ctx.fillStyle = n.id === hovId ? "#e2e8f0" : "rgba(148, 163, 184, 0.76)";
      } else if (n.v.vertexKind === "tag") {
        ctx.fillStyle = n.id === hovId || n.id === selId ? "#ffffff" : "rgba(110, 231, 183, 0.9)";
      } else {
        ctx.fillStyle = n.id === hovId || n.id === selId ? "#ffffff" : "rgba(226, 232, 240, 0.85)";
      }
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
    () => [query(), selectedId(), hovered()?.v.id ?? null, settings().showArrows, colorGroupEval()] as const,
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
        if (unresolvedPrompt()) {
          e.preventDefault();
          e.stopPropagation();
          setUnresolvedPrompt(null);
          return;
        }
        if (settingsOpen()) {
          e.preventDefault();
          e.stopPropagation();
          setSettingsOpen(false);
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
      hitGridDirty = true;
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
      if (clickedNode.v.vertexKind === "unresolved") {
        if (clickedNode.v.unresolvedReport) {
          setCopiedPhantom(false);
          setUnresolvedPrompt(clickedNode.v.unresolvedReport);
        }
        return;
      }
      if (clickedNode.v.vertexKind === "tag" && clickedNode.v.tagName) {
        if (e.shiftKey) {
          setSelectedId(clickedNode.id);
          setScope("local");
        } else {
          setActiveTag((prev) => (prev === clickedNode.v.tagName ? "" : clickedNode.v.tagName!));
        }
        return;
      }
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
            <div class="row" style="gap: 4px; align-items: center">
              <span class="muted" style="font-size: 11px">Depth</span>
              <div class="seg-toggle">
                <For each={[1, 2, 3, 4] as const}>
                  {(d) => (
                    <button
                      type="button"
                      class={depth() === d ? "seg-btn active" : "seg-btn"}
                      title={`Show nodes within ${d} ${d === 1 ? "hop" : "hops"}`}
                      onClick={() => setDepth(d)}
                    >
                      {d}
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>
          <input
            class="input compact"
            style="width: 195px"
            placeholder="Filter pages, #tag, path:, -…"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
          <Show when={scope() === "global"}>
            <label class="row muted" style="gap: 5px; font-size: 12px; cursor: pointer">
              <input
                type="checkbox"
                checked={settings().showOrphans}
                onChange={(e) => {
                  const checked = e.currentTarget.checked;
                  updateSettings((prev) => ({ ...prev, showOrphans: checked }));
                }}
              />
              Orphans
            </label>
          </Show>
        </div>
        <div class="row" style="gap: 6px">
          <span class="muted" style="font-size: 11.5px">
            {activeGraph().vertices.length} nodes · {activeGraph().edges.length} links
          </span>
          <button
            type="button"
            class={settingsOpen() ? "ghost-tool active" : "ghost-tool"}
            title="Graph settings (color groups, display & forces)"
            aria-expanded={settingsOpen() ? "true" : "false"}
            onClick={() => setSettingsOpen((v) => !v)}
          >
            ⚙ Settings
          </button>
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

        {/* Collapsible Obsidian-style Graph Settings Panel */}
        <Show when={settingsOpen()}>
          <aside
            aria-label="Graph settings"
            style="position: absolute; top: 10px; right: 10px; z-index: 10; width: 276px; max-height: calc(100% - 20px); overflow-y: auto; border-radius: 10px; border: 1px solid var(--border-strong, var(--border)); background: var(--surface-elevated, var(--surface)); box-shadow: 0 10px 28px var(--shadow); padding: 11px 12px; display: flex; flex-direction: column; gap: 12px; font-size: 12px"
          >
            <div style="display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid var(--border); padding-bottom: 7px">
              <span style="font-weight: 600; font-size: 12.5px; color: var(--text)">Graph settings</span>
              <button
                type="button"
                class="ghost-tool"
                style="padding: 1px 6px; font-size: 12px"
                title="Close settings"
                onClick={() => setSettingsOpen(false)}
              >
                ×
              </button>
            </div>

            {/* Display Toggles */}
            <div style="display: flex; flex-direction: column; gap: 6px">
              <div class="muted" style="font-size: 10.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em">
                Display
              </div>
              <label style="display: flex; align-items: center; justify-content: space-between; cursor: pointer">
                <span>Arrows</span>
                <input
                  type="checkbox"
                  checked={settings().showArrows}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    updateSettings((prev) => ({ ...prev, showArrows: checked }));
                    kickRender();
                  }}
                />
              </label>
              <label style="display: flex; align-items: center; justify-content: space-between; cursor: pointer">
                <span>Orphans</span>
                <input
                  type="checkbox"
                  checked={settings().showOrphans}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    updateSettings((prev) => ({ ...prev, showOrphans: checked }));
                  }}
                />
              </label>
              <label style="display: flex; align-items: center; justify-content: space-between; cursor: pointer">
                <span>Unresolved / Phantom</span>
                <input
                  type="checkbox"
                  checked={settings().showUnresolved}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    updateSettings((prev) => ({ ...prev, showUnresolved: checked }));
                  }}
                />
              </label>
              <label style="display: flex; align-items: center; justify-content: space-between; cursor: pointer">
                <span>Tags</span>
                <input
                  type="checkbox"
                  checked={settings().showTags}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    updateSettings((prev) => ({ ...prev, showTags: checked }));
                  }}
                />
              </label>
            </div>

            {/* Local Depth 1-4 Slider */}
            <Show when={scope() === "local"}>
              <div style="display: flex; flex-direction: column; gap: 5px; border-top: 1px solid var(--border); padding-top: 9px">
                <div style="display: flex; align-items: center; justify-content: space-between">
                  <span class="muted" style="font-size: 10.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em">
                    Local Depth
                  </span>
                  <span class="muted" style="font-size: 11px">
                    {depth()} {depth() === 1 ? "hop" : "hops"}
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={4}
                  step={1}
                  value={depth()}
                  onInput={(e) => setDepth(Number(e.currentTarget.value) as 1 | 2 | 3 | 4)}
                />
              </div>
            </Show>

            {/* Color Groups */}
            <div style="display: flex; flex-direction: column; gap: 7px; border-top: 1px solid var(--border); padding-top: 9px">
              <div style="display: flex; align-items: center; justify-content: space-between">
                <span class="muted" style="font-size: 10.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em">
                  Groups
                </span>
                <button
                  type="button"
                  class="ghost-tool"
                  style="font-size: 11px; padding: 1px 7px"
                  onClick={addColorGroup}
                >
                  + Add group
                </button>
              </div>
              <Show
                when={settings().colorGroups.length > 0}
                fallback={
                  <div class="muted" style="font-size: 11px">
                    Color nodes by query (e.g. <code>#urgent</code>, <code>path:Work</code>, <code>task-todo:</code>).
                  </div>
                }
              >
                <div style="display: flex; flex-direction: column; gap: 7px">
                  <For each={settings().colorGroups}>
                    {(group) => {
                      const count = () => colorGroupEval().groupCounts.get(group.id) ?? 0;
                      return (
                        <div style="display: flex; flex-direction: column; gap: 4px; padding: 6px 7px; border-radius: 7px; border: 1px solid var(--border); background: var(--subtle-bg, var(--bg))">
                          <div style="display: flex; align-items: center; gap: 5px">
                            <input
                              type="color"
                              value={group.color}
                              title="Pick group color"
                              style="width: 22px; height: 22px; padding: 0; border: none; background: transparent; cursor: pointer; flex-shrink: 0"
                              onInput={(e) => patchColorGroup(group.id, { color: e.currentTarget.value })}
                            />
                            <input
                              type="text"
                              class="input compact"
                              style="flex: 1; min-width: 0; font-size: 11.5px; padding: 2px 6px"
                              placeholder="#tag, path:Folder…"
                              value={group.query}
                              onInput={(e) => patchColorGroup(group.id, { query: e.currentTarget.value })}
                            />
                            <Show when={group.query.trim().length > 0}>
                              <span class="muted" style="font-size: 10.5px; flex-shrink: 0" title="Matching nodes">
                                {count()}
                              </span>
                            </Show>
                            <button
                              type="button"
                              class="ghost-tool"
                              style="padding: 1px 5px; font-size: 11px"
                              title="Remove color group"
                              onClick={() => removeColorGroup(group.id)}
                            >
                              ×
                            </button>
                          </div>
                          <div style="display: flex; align-items: center; gap: 4px; padding-left: 2px">
                            <For each={COLOR_SWATCHES}>
                              {(sw) => (
                                <button
                                  type="button"
                                  title={sw}
                                  style={`width: 13px; height: 13px; border-radius: 50%; background: ${sw}; border: ${
                                    group.color.toLowerCase() === sw ? "2px solid var(--text)" : "1px solid transparent"
                                  }; padding: 0; cursor: pointer`}
                                  onClick={() => patchColorGroup(group.id, { color: sw })}
                                />
                              )}
                            </For>
                          </div>
                        </div>
                      );
                    }}
                  </For>
                </div>
              </Show>
            </div>

            {/* Forces Sliders */}
            <div style="display: flex; flex-direction: column; gap: 8px; border-top: 1px solid var(--border); padding-top: 9px">
              <div style="display: flex; align-items: center; justify-content: space-between">
                <span class="muted" style="font-size: 10.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em">
                  Forces
                </span>
                <button
                  type="button"
                  class="ghost-tool"
                  style="font-size: 11px; padding: 1px 7px"
                  title="Reset forces and display toggles to defaults"
                  onClick={resetGraphDefaults}
                >
                  Reset defaults
                </button>
              </div>

              <label style="display: flex; flex-direction: column; gap: 2px">
                <span style="display: flex; justify-content: space-between; font-size: 11.5px">
                  <span>Center force</span>
                  <span class="muted">{settings().forces.centerForce.toFixed(3)}</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={0.05}
                  step={0.001}
                  value={settings().forces.centerForce}
                  onInput={(e) => updateForce("centerForce", Number(e.currentTarget.value))}
                />
              </label>

              <label style="display: flex; flex-direction: column; gap: 2px">
                <span style="display: flex; justify-content: space-between; font-size: 11.5px">
                  <span>Repel force</span>
                  <span class="muted">{Math.round(settings().forces.repelForce)}</span>
                </span>
                <input
                  type="range"
                  min={300}
                  max={5000}
                  step={100}
                  value={settings().forces.repelForce}
                  onInput={(e) => updateForce("repelForce", Number(e.currentTarget.value))}
                />
              </label>

              <label style="display: flex; flex-direction: column; gap: 2px">
                <span style="display: flex; justify-content: space-between; font-size: 11.5px">
                  <span>Link force</span>
                  <span class="muted">{settings().forces.linkForce.toFixed(3)}</span>
                </span>
                <input
                  type="range"
                  min={0.005}
                  max={0.12}
                  step={0.002}
                  value={settings().forces.linkForce}
                  onInput={(e) => updateForce("linkForce", Number(e.currentTarget.value))}
                />
              </label>

              <label style="display: flex; flex-direction: column; gap: 2px">
                <span style="display: flex; justify-content: space-between; font-size: 11.5px">
                  <span>Link distance</span>
                  <span class="muted">{Math.round(settings().forces.linkDistance)}</span>
                </span>
                <input
                  type="range"
                  min={25}
                  max={220}
                  step={4}
                  value={settings().forces.linkDistance}
                  onInput={(e) => updateForce("linkDistance", Number(e.currentTarget.value))}
                />
              </label>
            </div>
          </aside>
        </Show>

        {/* Unresolved / Phantom node action prompt */}
        <Show when={unresolvedPrompt()}>
          {(rep) => (
            <div
              role="dialog"
              aria-label="Unresolved note"
              style="position: absolute; left: 50%; bottom: 16px; transform: translateX(-50%); z-index: 11; width: min(360px, calc(100% - 28px)); border-radius: 10px; border: 1px solid var(--border-strong, var(--border)); background: var(--surface-elevated, var(--surface)); box-shadow: 0 10px 28px var(--shadow); padding: 11px 13px; display: flex; flex-direction: column; gap: 8px; font-size: 12px"
            >
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
                <div style="font-weight: 600; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                  ◌ [[{rep().target}]]
                </div>
                <button
                  type="button"
                  class="ghost-tool"
                  style="padding: 1px 6px"
                  onClick={() => setUnresolvedPrompt(null)}
                >
                  ×
                </button>
              </div>
              <div class="muted" style="font-size: 11.5px">
                Unresolved link referenced {rep().count} {rep().count === 1 ? "time" : "times"} across{" "}
                {rep().sources.length} {rep().sources.length === 1 ? "note" : "notes"}.
              </div>
              <div style="display: flex; flex-wrap: wrap; gap: 6px">
                <Show when={props.onCreateNode}>
                  <button
                    type="button"
                    class="btn primary compact"
                    onClick={() => {
                      const targetTitle = rep().target;
                      const srcId = rep().sources[0]?.nodeId ?? null;
                      setUnresolvedPrompt(null);
                      props.onCreateNode?.(targetTitle, srcId);
                    }}
                  >
                    + Create "{rep().target}"
                  </button>
                </Show>
                <button
                  type="button"
                  class="ghost-tool"
                  onClick={() => {
                    try {
                      void navigator.clipboard?.writeText(`[[${rep().target}]]`);
                      setCopiedPhantom(true);
                    } catch {
                      // ignore clipboard errors
                    }
                  }}
                >
                  {copiedPhantom() ? "✓ Copied wikilink" : "Copy [[link]]"}
                </button>
              </div>
              <Show when={rep().sources.length > 0}>
                <div style="display: flex; flex-direction: column; gap: 3px; border-top: 1px solid var(--border); padding-top: 6px; max-height: 110px; overflow-y: auto">
                  <span class="muted" style="font-size: 10.5px">Referenced from:</span>
                  <For each={rep().sources.slice(0, 6)}>
                    {(src) => (
                      <button
                        type="button"
                        class="ghost-tool"
                        style="justify-content: flex-start; text-align: left; font-size: 11.5px; padding: 3px 6px"
                        onClick={() => {
                          const node = props.allNodes.find((n) => n.id === src.nodeId);
                          if (node) {
                            setUnresolvedPrompt(null);
                            props.onOpenNode(node);
                          }
                        }}
                      >
                        ↗ {src.title}
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          )}
        </Show>

        <Show when={hovered()}>
          {(h) => (
            <div
              class="graph-tooltip"
              style={`left: ${Math.min(h().x + 14, (stageEl?.clientWidth ?? 600) - 220)}px; top: ${Math.max(10, h().y - 12)}px`}
            >
              <div class="graph-tooltip-title">{h().v.title}</div>
              <div class="graph-tooltip-meta">
                <span>
                  {h().v.vertexKind === "unresolved"
                    ? "unresolved"
                    : h().v.vertexKind === "tag"
                      ? "tag"
                      : h().v.type || h().v.kind}
                </span>
                <Show when={h().v.status}>
                  <span>· {h().v.status}</span>
                </Show>
                <span>
                  · {h().v.degree} {h().v.degree === 1 ? "link" : "links"}
                </span>
              </div>
              <div class="graph-tooltip-hint">
                {h().v.vertexKind === "unresolved"
                  ? "Click to create or inspect references"
                  : h().v.vertexKind === "tag"
                    ? "Click filter by tag · Shift-click focus local"
                    : "Click open · ⌘-click new tab · Shift-click focus local"}
              </div>
            </div>
          )}
        </Show>
      </div>
    </div>
  );
}
