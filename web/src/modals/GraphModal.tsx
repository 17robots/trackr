import "../styles/07-modals.css";
import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show } from "solid-js";
import type { TrackrNode } from "../api";
import { IconX } from "../Icons";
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
  FlatSpatialGrid,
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

const extendedAdjCache = new WeakMap<readonly ExtendedGraphEdge[], Map<number, number[]>>();

function getExtendedAdjacency(edges: readonly ExtendedGraphEdge[]): Map<number, number[]> {
  let adj = extendedAdjCache.get(edges);
  if (adj) return adj;
  adj = new Map<number, number[]>();
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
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
  extendedAdjCache.set(edges, adj);
  return adj;
}

function extractLocalSubgraphHops(
  graph: ExtendedGraph,
  centerId: number,
  depth: 1 | 2 | 3 | 4,
): ExtendedGraph {
  if (!graph.byId.has(centerId)) {
    return { vertices: [], edges: [], byId: new Map() };
  }
  const adj = getExtendedAdjacency(graph.edges);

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
  titleLow: string;
  shortLabel: string;
  fillColor: string;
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
  const [debouncedQuery, setDebouncedQuery] = createSignal("");
  const [settings, setSettings] = createSignal<GraphSettings>(loadGraphSettings());
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const [hiddenTypes, setHiddenTypes] = createSignal<Set<string>>(new Set());
  const [activeTag, setActiveTag] = createSignal<string>("");
  const [hoveredVertex, setHoveredVertex] = createSignal<ExtendedGraphVertex | null>(null);
  const [selectedId, setSelectedId] = createSignal<number | null>(props.initialFocusNodeId ?? null);
  const [unresolvedPrompt, setUnresolvedPrompt] = createSignal<UnresolvedLinkReport | null>(null);
  const [copiedPhantom, setCopiedPhantom] = createSignal(false);

  let canvasEl: HTMLCanvasElement | undefined;
  let stageEl: HTMLDivElement | undefined;
  let tooltipEl: HTMLDivElement | undefined;
  let queryDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  function handleQueryInput(nextVal: string) {
    setQuery(nextVal);
    if (queryDebounceTimer !== null) {
      clearTimeout(queryDebounceTimer);
      queryDebounceTimer = null;
    }
    if (!nextVal.trim()) {
      setDebouncedQuery("");
      return;
    }
    queryDebounceTimer = setTimeout(() => {
      queryDebounceTimer = null;
      setDebouncedQuery(nextVal);
    }, 90);
  }

  onCleanup(() => {
    if (queryDebounceTimer !== null) {
      clearTimeout(queryDebounceTimer);
      queryDebounceTimer = null;
    }
  });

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

  const showArrows = createMemo(() => settings().showArrows);
  const showOrphans = createMemo(() => settings().showOrphans);
  const showUnresolved = createMemo(() => settings().showUnresolved);
  const showTags = createMemo(() => settings().showTags);
  const colorGroups = createMemo(() => settings().colorGroups);

  const baseWorkspaceGraph = createMemo(() => buildWorkspaceGraph(props.allNodes));
  const nodeByIdMap = createMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (let i = 0; i < props.allNodes.length; i++) {
      const n = props.allNodes[i];
      m.set(n.id, n);
    }
    return m;
  });
  // Lazily build the heavy vault SearchIndex only when graph features that need it are active
  const needsSearchIndex = createMemo(
    () =>
      showTags() ||
      colorGroups().length > 0 ||
      activeTag().trim().length > 0 ||
      debouncedQuery().trim().length > 0,
  );
  const searchIndex = createMemo(() => (needsSearchIndex() ? getSearchIndex(props.allNodes) : null));
  // Lightweight tag frequency scan for the legend bar (avoids building the full SearchIndex on mount)
  const topTags = createMemo(() => {
    const idx = searchIndex();
    if (idx) return idx.topTags.slice(0, 10);
    const counts = new Map<string, number>();
    const tagRe = /(?:^|[\s,(])#([a-zA-Z][\w/-]{0,40})/g;
    for (let i = 0; i < props.allNodes.length; i++) {
      const n = props.allNodes[i];
      const rawTags = n.props?.tags;
      if (typeof rawTags === "string" && rawTags) {
        const parts = rawTags.split(/[\s,;]+/);
        for (let p = 0; p < parts.length; p++) {
          const clean = parts[p].replace(/^#/, "").trim().toLowerCase();
          if (clean) counts.set(clean, (counts.get(clean) ?? 0) + 1);
        }
      } else if (Array.isArray(rawTags)) {
        for (let p = 0; p < rawTags.length; p++) {
          const clean = String(rawTags[p] ?? "").replace(/^#/, "").trim().toLowerCase();
          if (clean) counts.set(clean, (counts.get(clean) ?? 0) + 1);
        }
      }
      const body = n.body_md;
      if (body && body.includes("#")) {
        tagRe.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = tagRe.exec(body)) !== null) {
          const clean = m[1].toLowerCase();
          counts.set(clean, (counts.get(clean) ?? 0) + 1);
        }
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 10)
      .map(([t]) => t);
  });

  // Augment base graph with optional Unresolved/Phantom nodes and #tag nodes
  const fullGraph = createMemo<ExtendedGraph>(() => {
    const raw = baseWorkspaceGraph();
    const includeUnresolved = showUnresolved();
    const includeTags = showTags();
    const byId = new Map<number, ExtendedGraphVertex>();
    const vertices: ExtendedGraphVertex[] = new Array(raw.vertices.length);
    for (let i = 0; i < raw.vertices.length; i++) {
      const v = raw.vertices[i];
      const ext: ExtendedGraphVertex = { ...v, vertexKind: "node" };
      byId.set(ext.id, ext);
      vertices[i] = ext;
    }
    const edges: ExtendedGraphEdge[] = raw.edges.map((e) => ({
      source: e.source,
      target: e.target,
      kind: e.kind,
    }));

    if (includeUnresolved) {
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

    if (includeTags) {
      const idx = searchIndex() ?? getSearchIndex(props.allNodes);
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
    const groups = colorGroups();
    const nodeColors = new Map<number, string>();
    const groupCounts = new Map<string, number>();
    if (groups.length === 0) return { nodeColors, groupCounts };
    const idx = searchIndex();
    if (!idx) return { nodeColors, groupCounts };

    const compiled = groups
      .map((g) => ({
        group: g,
        parsed: g.query.trim() ? parseSearchQuery(g.query.trim(), false) : null,
      }))
      .filter((item) => item.parsed !== null && item.parsed.regexErrors.length === 0);

    for (const entry of idx.entries) {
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
    const rawQ = debouncedQuery().trim();
    const q = rawQ.toLowerCase();
    const parsedQ = rawQ ? parseSearchQuery(rawQ, false) : null;
    const hidden = hiddenTypes();
    const tagFilter = activeTag().trim().toLowerCase();
    const idxById = searchIndex()?.byId;
    const dropOrphans = scope() === "global" && !showOrphans();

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

      const idxEntry = idxById?.get(v.id);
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
  let hasInitializedCamera = false;
  let lastScopeKey = "";
  let simNodes: SimNode[] = [];
  let labelPriorityNodes: SimNode[] = [];
  let simById = new Map<number, SimNode>();
  let simAdj = new Map<number, number[]>();
  let simEdges: { a: SimNode; b: SimNode; kind: ExtendedEdgeKind }[] = [];
  let hasTagEdges = false;
  let hasUnresolvedEdges = false;
  let hasPropEdges = false;
  let hasWikilinkEdges = false;

  // Reusable zero-allocation scratch structures for physics, hit-testing, and rendering
  const physicsGrid = new FlatSpatialGrid();
  const hitGrid = new FlatSpatialGrid();
  const HIT_CELL_SIZE = 80;
  const INV_HIT_CELL = 1 / HIT_CELL_SIZE;
  let hitGridDirty = true;
  const activeSet = new Set<number>();
  const colorBuckets = new Map<string, SimNode[]>();
  const dimmedBuckets = new Map<string, SimNode[]>();
  const labelOccupiedCells = new Set<number>();

  let dragNode: SimNode | null = null;
  let panning = false;
  let panStartX = 0;
  let panStartY = 0;
  let panCamStartX = 0;
  let panCamStartY = 0;
  let movedDuringDrag = false;
  let graphPinch: { dist: number; midX: number; midY: number } | null = null;
  let hoveredNodeId: number | null = null;
  let lastTooltipX = 0;
  let lastTooltipY = 0;
  let cachedCanvasRect: DOMRect | null = null;
  let rafId = 0;
  let disposed = false;
  let stageW = 600;
  let stageH = 400;
  let alpha = 1;

  function isPageVisible(): boolean {
    if (props.paneActive === false) return false;
    if (typeof document !== "undefined" && document.hidden) return false;
    return true;
  }

  function needsNextFrame(): boolean {
    if (!isPageVisible()) return false;
    return alpha >= 0.015 || dragNode !== null || panning || graphPinch !== null;
  }

  function kickRender() {
    if (disposed || rafId || !isPageVisible()) return;
    rafId = requestAnimationFrame(drawFrame);
  }

  function getCanvasRect(): DOMRect | null {
    if (!canvasEl) return null;
    if (!cachedCanvasRect) {
      cachedCanvasRect = canvasEl.getBoundingClientRect();
    }
    return cachedCanvasRect;
  }

  function positionTooltip(x: number, y: number) {
    lastTooltipX = x;
    lastTooltipY = y;
    if (!tooltipEl) return;
    const maxX = Math.max(8, stageW - 224);
    const tx = Math.min(x + 14, maxX);
    const ty = Math.max(10, y - 12);
    tooltipEl.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
  }

  function screenToWorld(sx: number, sy: number, w: number, h: number) {
    return {
      x: (sx - w / 2) / camScale - camX,
      y: (sy - h / 2) / camScale - camY,
    };
  }

  function ensureHitGrid() {
    if (!hitGridDirty) return;
    const nLen = simNodes.length;
    hitGrid.ensureCapacity(nLen);
    hitGrid.clear();
    for (let i = 0; i < nLen; i++) {
      const n = simNodes[i];
      hitGrid.insert(i, Math.floor(n.x * INV_HIT_CELL), Math.floor(n.y * INV_HIT_CELL));
    }
    hitGridDirty = false;
  }

  function findNodeAt(sx: number, sy: number): SimNode | null {
    const rect = getCanvasRect();
    if (!rect) return null;
    const pt = screenToWorld(sx - rect.left, sy - rect.top, rect.width, rect.height);
    const invScale = 1 / Math.max(0.05, camScale);
    const minHitR = 13 * invScale;
    const maxHitR = Math.max(24, minHitR);
    const cellSpan = Math.ceil(maxHitR * INV_HIT_CELL);
    let best: SimNode | null = null;
    let bestDist2 = Infinity;

    if (simNodes.length > 100 && cellSpan <= 4) {
      ensureHitGrid();
      const cx = Math.floor(pt.x * INV_HIT_CELL);
      const cy = Math.floor(pt.y * INV_HIT_CELL);
      for (let ox = -cellSpan; ox <= cellSpan; ox++) {
        for (let oy = -cellSpan; oy <= cellSpan; oy++) {
          let idx = hitGrid.headOf(cx + ox, cy + oy);
          while (idx !== -1) {
            const n = simNodes[idx];
            const hitR = Math.max(n.radius + 9, minHitR);
            const dx = n.x - pt.x;
            const dy = n.y - pt.y;
            const d2 = dx * dx + dy * dy;
            if (d2 <= hitR * hitR && d2 < bestDist2) {
              best = n;
              bestDist2 = d2;
            }
            idx = hitGrid.nextOf(idx);
          }
        }
      }
      return best;
    }

    for (let i = 0; i < simNodes.length; i++) {
      const n = simNodes[i];
      const hitR = Math.max(n.radius + 9, minHitR);
      const dx = n.x - pt.x;
      const dy = n.y - pt.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= hitR * hitR && d2 < bestDist2) {
        best = n;
        bestDist2 = d2;
      }
    }
    return best;
  }

  function syncSimNodeColors() {
    const colorOverrides = colorGroupEval().nodeColors;
    for (let i = 0; i < simNodes.length; i++) {
      const n = simNodes[i];
      n.fillColor = colorOverrides.get(n.id) ?? colorForType(n.v.type);
    }
  }

  function rebuildSimulation(forceResetCamera = false) {
    const g = activeGraph();
    const prevPos = new Map<number, { x: number; y: number }>();
    for (let i = 0; i < simNodes.length; i++) {
      const n = simNodes[i];
      prevPos.set(n.id, { x: n.x, y: n.y });
    }
    const count = Math.max(1, g.vertices.length);
    const spread = computeGraphSpread(count);
    const curSelId = selectedId();
    const colorOverrides = colorGroupEval().nodeColors;
    let reusedCount = 0;

    simNodes = g.vertices.map((v, i) => {
      const old = forceResetCamera ? undefined : prevPos.get(v.id);
      if (old) reusedCount++;
      const angle = count > 30 ? i * 2.399963229728653 : (i / count) * Math.PI * 2;
      const r =
        v.id === curSelId
          ? 0
          : count > 30
            ? spread * Math.sqrt((i + 0.5) / count)
            : spread * (0.45 + (0.55 * ((i * 7) % 11)) / 11);
      const title = v.title || "Untitled";
      return {
        id: v.id,
        v,
        titleLow: title.toLowerCase(),
        shortLabel: title.length > 26 ? `${title.slice(0, 24)}…` : title,
        fillColor: colorOverrides.get(v.id) ?? colorForType(v.type),
        x: old ? old.x : Math.cos(angle) * r,
        y: old ? old.y : Math.sin(angle) * r,
        vx: 0,
        vy: 0,
        radius: Math.min(13, 4.2 + Math.sqrt(v.degree) * 1.85),
      };
    });

    // Pre-sort highest-degree nodes once for priority label rendering
    labelPriorityNodes = [...simNodes].sort((a, b) => b.v.degree - a.v.degree);

    simById = new Map<number, SimNode>();
    simAdj = new Map<number, number[]>();
    for (let i = 0; i < simNodes.length; i++) {
      const n = simNodes[i];
      simById.set(n.id, n);
    }

    simEdges = [];
    hasWikilinkEdges = false;
    hasPropEdges = false;
    hasTagEdges = false;
    hasUnresolvedEdges = false;
    for (let i = 0; i < g.edges.length; i++) {
      const e = g.edges[i];
      const a = simById.get(e.source);
      const b = simById.get(e.target);
      if (!a || !b) continue;
      simEdges.push({ a, b, kind: e.kind });
      if (e.kind === "wikilink") hasWikilinkEdges = true;
      else if (e.kind === "prop") hasPropEdges = true;
      else if (e.kind === "tag") hasTagEdges = true;
      else if (e.kind === "unresolved") hasUnresolvedEdges = true;

      let aList = simAdj.get(a.id);
      if (!aList) {
        aList = [];
        simAdj.set(a.id, aList);
      }
      let bList = simAdj.get(b.id);
      if (!bList) {
        bList = [];
        simAdj.set(b.id, bList);
      }
      aList.push(b.id);
      bList.push(a.id);
    }

    const scopeKey = `${scope()}:${scope() === "local" ? (curSelId ?? "none") : "all"}`;
    const shouldResetCam = forceResetCamera || !hasInitializedCamera || scopeKey !== lastScopeKey;
    if (shouldResetCam) {
      camX = 0;
      camY = 0;
      camScale =
        count > 2000 ? 0.25 : count > 500 ? 0.45 : count > 120 ? 0.78 : count > 40 ? 0.95 : 1.15;
      hasInitializedCamera = true;
      lastScopeKey = scopeKey;
    }

    // Gentle reheat if most node positions were preserved across a filter/toggle update
    alpha = !forceResetCamera && reusedCount > simNodes.length * 0.65 && simNodes.length > 0 ? 0.42 : 1;
    hitGridDirty = true;
    kickRender();
  }

  function applyRepulsionPair(a: SimNode, b: SimNode, repulseAlpha: number, cutoffDist2: number) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d2 = dx * dx + dy * dy + 0.01;
    if (d2 > cutoffDist2) return;
    const invD = 1 / Math.sqrt(d2);
    const f = (repulseAlpha / d2) * invD;
    const fx = dx * f;
    const fy = dy * f;
    a.vx -= fx;
    a.vy -= fy;
    b.vx += fx;
    b.vy += fy;
  }

  function stepPhysics() {
    if (alpha < 0.015 && !dragNode) return;
    const nLen = simNodes.length;
    if (nLen === 0) {
      alpha = 0;
      return;
    }
    const forces = settings().forces;
    const repulseAlpha = forces.repelForce * alpha;
    const springLen = forces.linkDistance;
    const springKAlpha = forces.linkForce * alpha;
    const centerKAlpha =
      (nLen > 500 ? forces.centerForce / Math.sqrt(nLen / 200) : forces.centerForce) * alpha;
    const { cellSize, cutoffDist2 } = computeGraphSpatialCellSize(nLen);
    const invCellSize = 1 / cellSize;

    // Pairwise repulsion: zero-allocation flat spatial hash grid for >200 nodes, exact loop for smaller graphs.
    if (nLen > 200) {
      physicsGrid.ensureCapacity(nLen);
      physicsGrid.clear();
      for (let i = 0; i < nLen; i++) {
        const n = simNodes[i];
        physicsGrid.insert(i, Math.floor(n.x * invCellSize), Math.floor(n.y * invCellSize));
      }
      for (let i = 0; i < nLen; i++) {
        const a = simNodes[i];
        const cx = physicsGrid.cellXOf(i);
        const cy = physicsGrid.cellYOf(i);
        for (let ox = -1; ox <= 1; ox++) {
          for (let oy = -1; oy <= 1; oy++) {
            let j = physicsGrid.headOf(cx + ox, cy + oy);
            while (j !== -1) {
              if (j > i) applyRepulsionPair(a, simNodes[j], repulseAlpha, cutoffDist2);
              j = physicsGrid.nextOf(j);
            }
          }
        }
      }
    } else {
      for (let i = 0; i < nLen; i++) {
        const a = simNodes[i];
        for (let j = i + 1; j < nLen; j++) {
          applyRepulsionPair(a, simNodes[j], repulseAlpha, cutoffDist2);
        }
      }
    }

    // Spring attraction along edges
    const eLen = simEdges.length;
    for (let i = 0; i < eLen; i++) {
      const e = simEdges[i];
      const dx = e.b.x - e.a.x;
      const dy = e.b.y - e.a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const force = ((d - springLen) * springKAlpha) / d;
      const fx = dx * force;
      const fy = dy * force;
      e.a.vx += fx;
      e.a.vy += fy;
      e.b.vx -= fx;
      e.b.vy -= fy;
    }

    // Gentle gravity + damping
    for (let i = 0; i < nLen; i++) {
      const n = simNodes[i];
      if (n === dragNode) continue;
      let vx = (n.vx - n.x * centerKAlpha) * 0.82;
      let vy = (n.vy - n.y * centerKAlpha) * 0.82;
      n.vx = vx;
      n.vy = vy;
      if (vx > 18) vx = 18;
      else if (vx < -18) vx = -18;
      if (vy > 18) vy = 18;
      else if (vy < -18) vy = -18;
      n.x += vx;
      n.y += vy;
    }
    hitGridDirty = true;
    // Faster cooling on large graphs so dense vaults settle crisply without burning CPU for 5s
    alpha *= nLen > 600 ? 0.962 : nLen > 200 ? 0.972 : 0.982;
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
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d < targetRadius + headLen + 4) return;
    const invD = 1 / d;
    const ux = dx * invD;
    const uy = dy * invD;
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
    const w = Math.max(200, Math.floor(stageW));
    const h = Math.max(200, Math.floor(stageH));
    // Cap DPR to 1.5 on large dense stages to save ~44% backing-bitmap VRAM/RAM & raster cost
    const rawDpr = window.devicePixelRatio || 1;
    const dpr = w * h > 500_000 && simNodes.length > 400 ? Math.min(rawDpr, 1.5) : Math.min(rawDpr, 2);
    const targetW = Math.floor(w * dpr);
    const targetH = Math.floor(h * dpr);
    if (canvasEl.width !== targetW || canvasEl.height !== targetH) {
      canvasEl.width = targetW;
      canvasEl.height = targetH;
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
    const eLen = simEdges.length;
    const nLen = simNodes.length;
    const inMotion = panning || graphPinch !== null || dragNode !== null || alpha >= 0.08;
    const showArrows = curSettings.showArrows && (!inMotion || eLen <= 1200);
    const arrowLen = Math.max(4.2, Math.min(8.5, 6.5 / Math.sqrt(camScale)));
    const hovId = hoveredNodeId;
    const selId = selectedId();

    // O(degree) neighbor lookup using prebuilt adjacency map (zero allocation)
    activeSet.clear();
    if (hovId !== null) {
      activeSet.add(hovId);
      const nbrs = simAdj.get(hovId);
      if (nbrs) {
        for (let i = 0; i < nbrs.length; i++) activeSet.add(nbrs[i]);
      }
    }

    // Keep non-highlighted edges <= 1 physical device pixel so Skia/Cairo/CoreGraphics
    // uses its fast 1px hairline rasterizer instead of polygon-extruding thousands of lines.
    const hairlineWorld = Math.min(0.95, 1 / dpr) / camScale;
    const minEdgeLenWorld = eLen > 600 ? 1.8 / camScale : 0;
    const minEdgeLen2 = minEdgeLenWorld * minEdgeLenWorld;
    // During active motion on huge dense graphs, stride background edges smoothly and draw 100% once settled
    const edgeStep = inMotion && eLen > 5000 ? Math.max(1, Math.ceil(eLen / 4200)) : 1;

    // Batched edges (frustum-culled to visible viewport)
    if (hovId !== null) {
      ctx.beginPath();
      for (let i = 0; i < eLen; i += edgeStep) {
        const e = simEdges[i];
        if (e.a.id === hovId || e.b.id === hovId) continue;
        if (!isEdgeInViewport(e.a.x, e.a.y, e.b.x, e.b.y, viewBounds)) continue;
        if (minEdgeLen2 > 0) {
          const dx = e.b.x - e.a.x;
          const dy = e.b.y - e.a.y;
          if (dx * dx + dy * dy < minEdgeLen2) continue;
        }
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.b.x, e.b.y);
      }
      ctx.lineWidth = hairlineWorld;
      ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
      ctx.stroke();

      ctx.beginPath();
      for (let i = 0; i < eLen; i++) {
        const e = simEdges[i];
        if (e.a.id !== hovId && e.b.id !== hovId) continue;
        if (!isEdgeInViewport(e.a.x, e.a.y, e.b.x, e.b.y, viewBounds)) continue;
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.b.x, e.b.y);
        if (curSettings.showArrows && e.kind !== "tag") {
          traceArrowhead(ctx, e.a.x, e.a.y, e.b.x, e.b.y, e.b.radius, arrowLen);
        }
      }
      ctx.lineWidth = 1.6 / camScale;
      ctx.strokeStyle = "rgba(96, 165, 250, 0.82)";
      ctx.stroke();
    } else {
      ctx.lineWidth = hairlineWorld;

      if (hasWikilinkEdges) {
        ctx.beginPath();
        for (let i = 0; i < eLen; i += edgeStep) {
          const e = simEdges[i];
          if (e.kind !== "wikilink") continue;
          if (!isEdgeInViewport(e.a.x, e.a.y, e.b.x, e.b.y, viewBounds)) continue;
          if (minEdgeLen2 > 0) {
            const dx = e.b.x - e.a.x;
            const dy = e.b.y - e.a.y;
            if (dx * dx + dy * dy < minEdgeLen2) continue;
          }
          ctx.moveTo(e.a.x, e.a.y);
          ctx.lineTo(e.b.x, e.b.y);
          if (showArrows) {
            traceArrowhead(ctx, e.a.x, e.a.y, e.b.x, e.b.y, e.b.radius, arrowLen);
          }
        }
        ctx.strokeStyle = "rgba(148, 163, 184, 0.24)";
        ctx.stroke();
      }

      if (hasPropEdges) {
        ctx.beginPath();
        for (let i = 0; i < eLen; i += edgeStep) {
          const e = simEdges[i];
          if (e.kind !== "prop") continue;
          if (!isEdgeInViewport(e.a.x, e.a.y, e.b.x, e.b.y, viewBounds)) continue;
          if (minEdgeLen2 > 0) {
            const dx = e.b.x - e.a.x;
            const dy = e.b.y - e.a.y;
            if (dx * dx + dy * dy < minEdgeLen2) continue;
          }
          ctx.moveTo(e.a.x, e.a.y);
          ctx.lineTo(e.b.x, e.b.y);
          if (showArrows) {
            traceArrowhead(ctx, e.a.x, e.a.y, e.b.x, e.b.y, e.b.radius, arrowLen);
          }
        }
        ctx.strokeStyle = "rgba(148, 163, 184, 0.28)";
        ctx.stroke();
      }

      if (hasTagEdges) {
        ctx.beginPath();
        for (let i = 0; i < eLen; i += edgeStep) {
          const e = simEdges[i];
          if (e.kind !== "tag") continue;
          if (!isEdgeInViewport(e.a.x, e.a.y, e.b.x, e.b.y, viewBounds)) continue;
          if (minEdgeLen2 > 0) {
            const dx = e.b.x - e.a.x;
            const dy = e.b.y - e.a.y;
            if (dx * dx + dy * dy < minEdgeLen2) continue;
          }
          ctx.moveTo(e.a.x, e.a.y);
          ctx.lineTo(e.b.x, e.b.y);
        }
        ctx.strokeStyle = "rgba(16, 185, 129, 0.24)";
        ctx.stroke();
      }

      if (hasUnresolvedEdges) {
        const useDash = !inMotion || eLen <= 2500;
        if (useDash) {
          ctx.save();
          ctx.setLineDash([3.5 / camScale, 3 / camScale]);
        }
        ctx.beginPath();
        for (let i = 0; i < eLen; i += edgeStep) {
          const e = simEdges[i];
          if (e.kind !== "unresolved") continue;
          if (!isEdgeInViewport(e.a.x, e.a.y, e.b.x, e.b.y, viewBounds)) continue;
          ctx.moveTo(e.a.x, e.a.y);
          ctx.lineTo(e.b.x, e.b.y);
        }
        ctx.strokeStyle = "rgba(148, 163, 184, 0.28)";
        ctx.stroke();
        if (useDash) ctx.restore();

        if (showArrows) {
          ctx.beginPath();
          for (let i = 0; i < eLen; i += edgeStep) {
            const e = simEdges[i];
            if (e.kind !== "unresolved") continue;
            if (!isEdgeInViewport(e.a.x, e.a.y, e.b.x, e.b.y, viewBounds)) continue;
            traceArrowhead(ctx, e.a.x, e.a.y, e.b.x, e.b.y, e.b.radius, arrowLen);
          }
          ctx.strokeStyle = "rgba(148, 163, 184, 0.36)";
          ctx.stroke();
        }
      }
    }

    // Batched nodes by color (frustum-culled to visible viewport, zero per-frame allocations)
    const q = query().trim().toLowerCase();
    const PI2 = Math.PI * 2;
    for (const arr of colorBuckets.values()) arr.length = 0;
    for (const arr of dimmedBuckets.values()) arr.length = 0;
    const highlightNodes: SimNode[] = [];
    const specialNodes: SimNode[] = [];

    for (let i = 0; i < nLen; i++) {
      const n = simNodes[i];
      if (!isNodeInViewport(n.x, n.y, n.radius, viewBounds)) continue;
      if (n.v.vertexKind !== "node") {
        specialNodes.push(n);
        continue;
      }
      const isLit = hovId === null || activeSet.has(n.id);
      const map = isLit ? colorBuckets : dimmedBuckets;
      let bucket = map.get(n.fillColor);
      if (!bucket) {
        bucket = [];
        map.set(n.fillColor, bucket);
      }
      bucket.push(n);
      if (selId === n.id || hovId === n.id || (q.length > 0 && n.titleLow.includes(q))) {
        highlightNodes.push(n);
      }
    }

    // Dimmed regular nodes (if hovering)
    if (hovId !== null) {
      ctx.globalAlpha = 0.18;
      for (const [color, bucket] of dimmedBuckets) {
        if (bucket.length === 0) continue;
        ctx.beginPath();
        for (let i = 0; i < bucket.length; i++) {
          const n = bucket[i];
          ctx.moveTo(n.x + n.radius, n.y);
          ctx.arc(n.x, n.y, n.radius, 0, PI2);
        }
        ctx.fillStyle = color;
        ctx.fill();
      }
    }

    // Lit regular nodes (batched per color)
    ctx.globalAlpha = 0.95;
    for (const [color, bucket] of colorBuckets) {
      if (bucket.length === 0) continue;
      ctx.beginPath();
      for (let i = 0; i < bucket.length; i++) {
        const n = bucket[i];
        ctx.moveTo(n.x + n.radius, n.y);
        ctx.arc(n.x, n.y, n.radius, 0, PI2);
      }
      ctx.fillStyle = color;
      ctx.fill();
    }

    // Highlight rings (selected / hovered / search match)
    if (highlightNodes.length > 0) {
      ctx.globalAlpha = 1;
      ctx.beginPath();
      for (let i = 0; i < highlightNodes.length; i++) {
        const n = highlightNodes[i];
        ctx.moveTo(n.x + n.radius, n.y);
        ctx.arc(n.x, n.y, n.radius, 0, PI2);
      }
      ctx.lineWidth = 2.2 / camScale;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
    }

    // Special nodes (unresolved phantoms & tag diamonds)
    for (let i = 0; i < specialNodes.length; i++) {
      const n = specialNodes[i];
      const isLit = hovId === null || activeSet.has(n.id);
      const isSel = selId === n.id;
      const isMatch = q.length > 0 && n.titleLow.includes(q);
      if (n.v.vertexKind === "unresolved") {
        ctx.save();
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.radius, 0, PI2);
        ctx.fillStyle = "rgba(148, 163, 184, 0.14)";
        ctx.globalAlpha = isLit ? 0.9 : 0.18;
        ctx.fill();
        ctx.setLineDash([2.8 / camScale, 2.2 / camScale]);
        ctx.lineWidth = (isSel || hovId === n.id ? 2 : 1.35) / camScale;
        ctx.strokeStyle = isSel || hovId === n.id ? "#ffffff" : "rgba(148, 163, 184, 0.78)";
        ctx.stroke();
        ctx.restore();
      } else if (n.v.vertexKind === "tag") {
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
      }
    }

    // Priority-ordered, collision-avoided labels (frustum-culled & budgeted)
    ctx.globalAlpha = 1;
    const fontSize = Math.max(9.5, Math.min(12, 11 / Math.sqrt(camScale)));
    ctx.font = `500 ${fontSize}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const showAllLabels = nLen <= 45 || camScale >= 1.15;
    const maxLabels = nLen <= 45 ? nLen : inMotion ? 48 : 96;
    const halfW = w * 0.5;
    const halfH = h * 0.5;
    labelOccupiedCells.clear();
    let labelsDrawn = 0;

    const tryDrawLabel = (n: SimNode, force: boolean) => {
      if (!force && labelsDrawn >= maxLabels) return;
      if (!isNodeInViewport(n.x, n.y, n.radius + 48, viewBounds)) return;
      if (hovId !== null && !activeSet.has(n.id)) return;
      if (!force && nLen > 45) {
        // Lightweight screen-space grid deduplication (~84x18px cells) so dense clusters stay legible
        const sx = (n.x + camX) * camScale + halfW;
        const sy = (n.y + n.radius + 3 + camY) * camScale + halfH;
        const gx = Math.floor(sx / 84);
        const gy = Math.floor(sy / 18);
        const cellKey = ((gx & 0xffff) << 16) | (gy & 0xffff);
        if (labelOccupiedCells.has(cellKey)) return;
        labelOccupiedCells.add(cellKey);
      }
      if (n.v.vertexKind === "unresolved") {
        ctx.fillStyle = n.id === hovId ? "#e2e8f0" : "rgba(148, 163, 184, 0.76)";
      } else if (n.v.vertexKind === "tag") {
        ctx.fillStyle = n.id === hovId || n.id === selId ? "#ffffff" : "rgba(110, 231, 183, 0.9)";
      } else {
        ctx.fillStyle = n.id === hovId || n.id === selId ? "#ffffff" : "rgba(226, 232, 240, 0.85)";
      }
      ctx.fillText(n.shortLabel, n.x, n.y + n.radius + 3);
      labelsDrawn++;
    };

    // Pass 1: Always draw hovered, selected, and hovered neighbors first
    if (hovId !== null) {
      const hn = simById.get(hovId);
      if (hn) tryDrawLabel(hn, true);
    }
    if (selId !== null && selId !== hovId) {
      const sn = simById.get(selId);
      if (sn) tryDrawLabel(sn, true);
    }
    if (hovId !== null) {
      const nbrs = simAdj.get(hovId);
      if (nbrs) {
        for (let i = 0; i < nbrs.length && labelsDrawn < maxLabels; i++) {
          const nb = simById.get(nbrs[i]);
          if (nb && nb.id !== selId) tryDrawLabel(nb, false);
        }
      }
    }

    // Pass 2: Search matches and highest-degree / zoomed-in nodes up to budget
    if (labelsDrawn < maxLabels) {
      for (let i = 0; i < labelPriorityNodes.length && labelsDrawn < maxLabels; i++) {
        const n = labelPriorityNodes[i];
        if (n.id === hovId || n.id === selId) continue;
        const isMatch = q.length > 0 && n.titleLow.includes(q);
        if (!showAllLabels && !isMatch && n.v.degree < 5) {
          if (q.length === 0) break; // labelPriorityNodes is sorted descending by degree
          continue;
        }
        tryDrawLabel(n, isMatch && labelsDrawn < maxLabels);
      }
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
    () => colorGroupEval(),
    () => {
      syncSimNodeColors();
      kickRender();
    },
  );

  createEffect(
    () => [query(), selectedId(), showArrows(), props.paneActive] as const,
    () => {
      kickRender();
    },
  );

  onSettled(() => {
    disposed = false;
    const measureStage = () => {
      if (!stageEl) return;
      const r = stageEl.getBoundingClientRect();
      cachedCanvasRect = null;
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
          cachedCanvasRect = null;
          stageW = entry.contentRect.width;
          stageH = entry.contentRect.height;
          kickRender();
        }
      });
      ro.observe(stageEl);
    }
    const invalidateRect = () => {
      cachedCanvasRect = null;
    };
    const onVisibility = () => {
      if (!document.hidden) kickRender();
    };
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
    window.addEventListener("resize", invalidateRect, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    kickRender();
    return () => {
      disposed = true;
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", invalidateRect);
      document.removeEventListener("visibilitychange", onVisibility);
      ro?.disconnect();
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      // Explicitly release canvas backing bitmap VRAM/RAM and large simulation buffers
      if (canvasEl) {
        canvasEl.width = 0;
        canvasEl.height = 0;
      }
      cachedCanvasRect = null;
      simNodes = [];
      labelPriorityNodes = [];
      simEdges = [];
      simById.clear();
      simAdj.clear();
      activeSet.clear();
      colorBuckets.clear();
      dimmedBuckets.clear();
      labelOccupiedCells.clear();
      physicsGrid.dispose();
      hitGrid.dispose();
    };
  });

  function handlePointerDown(e: PointerEvent) {
    if (!canvasEl || graphPinch) return;
    cachedCanvasRect = canvasEl.getBoundingClientRect();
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
    const rect = getCanvasRect();
    if (!rect) return;
    if (dragNode) {
      movedDuringDrag = true;
      const pt = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
      dragNode.x = pt.x;
      dragNode.y = pt.y;
      dragNode.vx = 0;
      dragNode.vy = 0;
      hitGridDirty = true;
      if (hoveredNodeId !== dragNode.id) {
        hoveredNodeId = dragNode.id;
        setHoveredVertex(dragNode.v);
      }
      positionTooltip(e.clientX - rect.left, e.clientY - rect.top);
      kickRender();
      return;
    }
    if (panning) {
      const dx = e.clientX - panStartX;
      const dy = e.clientY - panStartY;
      if (dx * dx + dy * dy > 9) movedDuringDrag = true;
      camX = panCamStartX + dx / camScale;
      camY = panCamStartY + dy / camScale;
      kickRender();
      return;
    }
    const hit = findNodeAt(e.clientX, e.clientY);
    if (hit) {
      positionTooltip(e.clientX - rect.left, e.clientY - rect.top);
      if (hoveredNodeId !== hit.id) {
        hoveredNodeId = hit.id;
        setHoveredVertex(hit.v);
        kickRender();
      }
    } else if (hoveredNodeId !== null) {
      hoveredNodeId = null;
      setHoveredVertex(null);
      kickRender();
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
      const target = nodeByIdMap().get(clickedNode.id);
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
          <div class="segmented">
            <button
              type="button"
              class={scope() === "global" ? "active" : ""}
              onClick={() => setScope("global")}
            >
              Workspace
            </button>
            <button
              type="button"
              class={scope() === "local" ? "active" : ""}
              disabled={selectedId() === null}
              onClick={() => setScope("local")}
            >
              Local
            </button>
          </div>
          <Show when={scope() === "local"}>
            <div class="row" style="gap: 4px; align-items: center">
              <span class="muted" style="font-size: 11px">Depth</span>
              <div class="segmented">
                <For each={[1, 2, 3, 4] as const}>
                  {(d) => (
                    <button
                      type="button"
                      class={depth() === d ? "active" : ""}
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
            onInput={(e) => handleQueryInput(e.currentTarget.value)}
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
            onClick={() => rebuildSimulation(true)}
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
            class="icon-btn"
            title="Close Graph View (Esc)"
            aria-label="Close"
            onClick={() => props.onClose()}
          >
            <IconX size={14} />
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

        {/* Collapsible Graph Settings Panel */}
        <Show when={settingsOpen()}>
          <aside
            aria-label="Graph settings"
            style="position: absolute; top: 10px; right: 10px; z-index: 10; width: 276px; max-height: calc(100% - 20px); overflow-y: auto; border-radius: 10px; border: 1px solid var(--border-strong, var(--border)); background: var(--popover); box-shadow: 0 10px 28px var(--shadow); padding: 11px 12px; display: flex; flex-direction: column; gap: 12px; font-size: 12px"
          >
            <div style="display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid var(--border); padding-bottom: 7px">
              <span style="font-weight: 600; font-size: 12.5px; color: var(--text)">Graph settings</span>
              <button
                type="button"
                class="icon-btn"
                title="Close settings"
                aria-label="Close settings"
                onClick={() => setSettingsOpen(false)}
              >
                <IconX size={14} />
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
                              class="icon-btn"
                              title="Remove color group"
                              aria-label="Remove color group"
                              onClick={() => removeColorGroup(group.id)}
                            >
                              <IconX size={13} />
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
              style="position: absolute; left: 0; right: 0; bottom: 16px; margin-inline: auto; z-index: 11; width: min(360px, calc(100% - 28px)); border-radius: 10px; border: 1px solid var(--border-strong, var(--border)); background: var(--popover); box-shadow: 0 10px 28px var(--shadow); padding: 11px 13px; display: flex; flex-direction: column; gap: 8px; font-size: 12px"
            >
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
                <div style="font-weight: 600; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                  ◌ [[{rep().target}]]
                </div>
                <button
                  type="button"
                  class="icon-btn"
                  aria-label="Close"
                  onClick={() => setUnresolvedPrompt(null)}
                >
                  <IconX size={14} />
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

        <Show when={hoveredVertex()}>
          {(hv) => (
            <div
              ref={(el) => {
                tooltipEl = el;
                positionTooltip(lastTooltipX, lastTooltipY);
              }}
              class="graph-tooltip"
              style="left: 0; top: 0; will-change: transform"
            >
              <div class="graph-tooltip-title">{hv().title}</div>
              <div class="graph-tooltip-meta">
                <span>
                  {hv().vertexKind === "unresolved"
                    ? "unresolved"
                    : hv().vertexKind === "tag"
                      ? "tag"
                      : hv().type || hv().kind}
                </span>
                <Show when={hv().status}>
                  <span>· {hv().status}</span>
                </Show>
                <span>
                  · {hv().degree} {hv().degree === 1 ? "link" : "links"}
                </span>
              </div>
              <div class="graph-tooltip-hint">
                {hv().vertexKind === "unresolved"
                  ? "Click to create or inspect references"
                  : hv().vertexKind === "tag"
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
