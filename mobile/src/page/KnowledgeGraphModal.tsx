import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Modal, PanResponder, Pressable, ScrollView, Text, TextInput, View, type LayoutChangeEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, G, Path, Text as SvgText } from "react-native-svg";
import { IconGraph, IconHash, IconSearch, IconX } from "../Icons";
import { getNodeBodyStoreVersion, resolveEffectiveNodeBody } from "../nodeBodyStore";
import { useTheme } from "../theme";
import { isBackingList, isCollectionPage, isTemplateNode, isTrashedNode, parseNodeAliases, type TrackrNode } from "../types";
import { styles } from "./pageExtrasStyles";
import { extractWikilinkTargets } from "./PageExtrasSheets";

// ============================================================================
// 6. KnowledgeGraphModal & Reusable LocalGraphCanvas
// ============================================================================

export type GraphHopDepth = 1 | 2 | 3;

export interface GraphNodeItem {
  id: number;
  title: string;
  isPhantom?: boolean;
  isCollection?: boolean;
  node?: TrackrNode;
}

export interface GraphNodePos {
  item: GraphNodeItem;
  x: number;
  y: number;
  degree: number;
  r: number;
}

export interface GraphEdge {
  from: number;
  to: number;
  kind: "link" | "parent" | "unresolved";
}

const IMAGE_TARGET_RE = /\.(png|jpe?g|gif|webp|svg|avif|bmp)(?:[?#].*)?$/i;
const MAX_MOBILE_GRAPH_LABELS = 42;

interface MobileNodeLinkCacheEntry {
  body: string;
  targets: string[];
}
interface MobileNodeAliasCacheEntry {
  props: TrackrNode["props"];
  aliases: string[];
}
interface MobileBaseGraphCache {
  bodyVersion: number;
  activeItems: GraphNodeItem[];
  activeItemById: Map<number, GraphNodeItem>;
  baseEdges: GraphEdge[];
  allItemsWithUnresolved: GraphNodeItem[];
  allItemByIdWithUnresolved: Map<number, GraphNodeItem>;
  allEdgesWithUnresolved: GraphEdge[];
}

const mobileNodeLinkCache = new WeakMap<TrackrNode, MobileNodeLinkCacheEntry>();
const mobileNodeAliasCache = new WeakMap<TrackrNode, MobileNodeAliasCacheEntry>();
const mobileBaseGraphCache = new WeakMap<
  readonly TrackrNode[],
  { resolved?: MobileBaseGraphCache; unresolved?: MobileBaseGraphCache }
>();
const mobileEdgeAdjCache = new WeakMap<readonly GraphEdge[], Map<number, number[]>>();

function getCachedMobileWikilinkTargets(node: TrackrNode): string[] {
  const body = resolveEffectiveNodeBody(node);
  if (!body || !body.includes("[[")) return [];
  const hit = mobileNodeLinkCache.get(node);
  if (hit && hit.body === body) return hit.targets;
  const raw = extractWikilinkTargets(body);
  const targets: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const clean = raw[i].target.split("^")[0].trim();
    if (!clean || clean.startsWith("#") || IMAGE_TARGET_RE.test(clean)) continue;
    targets.push(clean);
  }
  mobileNodeLinkCache.set(node, { body, targets });
  return targets;
}

function getCachedMobileAliases(node: TrackrNode): string[] {
  const props = node.props;
  const hit = mobileNodeAliasCache.get(node);
  if (hit && hit.props === props) return hit.aliases;
  const aliases = parseNodeAliases(node);
  mobileNodeAliasCache.set(node, { props, aliases });
  return aliases;
}

function getMobileEdgeAdjacency(edges: readonly GraphEdge[]): Map<number, number[]> {
  let adj = mobileEdgeAdjCache.get(edges);
  if (adj) return adj;
  adj = new Map<number, number[]>();
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    let fList = adj.get(e.from);
    if (!fList) {
      fList = [];
      adj.set(e.from, fList);
    }
    let tList = adj.get(e.to);
    if (!tList) {
      tList = [];
      adj.set(e.to, tList);
    }
    fList.push(e.to);
    tList.push(e.from);
  }
  mobileEdgeAdjCache.set(edges, adj);
  return adj;
}

/** Collects all node IDs within `depth` (1–3) undirected hops of `startId` via O(V+E) adjacency BFS. */
export function collectNHopNeighborhood(
  startId: number,
  edges: GraphEdge[],
  depth: GraphHopDepth,
): Set<number> {
  const visited = new Set<number>([startId]);
  const adj = getMobileEdgeAdjacency(edges);
  let frontier: number[] = [startId];
  const hops = Math.max(1, Math.min(3, depth));

  for (let step = 0; step < hops; step += 1) {
    const next: number[] = [];
    for (let i = 0; i < frontier.length; i += 1) {
      const nbrs = adj.get(frontier[i]);
      if (!nbrs) continue;
      for (let j = 0; j < nbrs.length; j += 1) {
        const nb = nbrs[j];
        if (!visited.has(nb)) {
          visited.add(nb);
          next.push(nb);
        }
      }
    }
    if (next.length === 0) break;
    frontier = next;
  }
  return visited;
}

function getOrBuildBaseGraph(
  allNodes: TrackrNode[],
  includeUnresolved: boolean,
): { items: GraphNodeItem[]; itemById: Map<number, GraphNodeItem>; edges: GraphEdge[] } {
  const bodyVersion = getNodeBodyStoreVersion();
  let slot = mobileBaseGraphCache.get(allNodes);
  const existing = includeUnresolved ? slot?.unresolved : slot?.resolved;
  if (existing && existing.bodyVersion === bodyVersion) {
    return includeUnresolved
      ? {
          items: existing.allItemsWithUnresolved,
          itemById: existing.allItemByIdWithUnresolved,
          edges: existing.allEdgesWithUnresolved,
        }
      : {
          items: existing.activeItems,
          itemById: existing.activeItemById,
          edges: existing.baseEdges,
        };
  }

  const activeNodes = allNodes.filter(
    (n) => !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n),
  );
  const byId = new Map<number, TrackrNode>();
  const byKey = new Map<string, TrackrNode>();
  for (let i = 0; i < activeNodes.length; i += 1) {
    const n = activeNodes[i];
    byId.set(n.id, n);
    const tl = (n.title || "").trim().toLowerCase();
    if (tl && !byKey.has(tl)) byKey.set(tl, n);
    const aliases = getCachedMobileAliases(n);
    for (let a = 0; a < aliases.length; a += 1) {
      const ak = aliases[a].trim().toLowerCase();
      if (ak && !byKey.has(ak)) byKey.set(ak, n);
    }
  }

  const items: GraphNodeItem[] = activeNodes.map((n) => ({
    id: n.id,
    title: n.title || "Untitled",
    isCollection: isCollectionPage(n),
    node: n,
  }));
  const itemById = new Map<number, GraphNodeItem>(items.map((it) => [it.id, it]));

  const phantomByKey = new Map<string, GraphNodeItem>();
  let nextPhantomId = -1;

  const edgeSet = new Set<string>();
  const allEdges: GraphEdge[] = [];
  const pushEdge = (from: number, to: number, kind: GraphEdge["kind"]) => {
    if (from === to || !itemById.has(from) || !itemById.has(to)) return;
    const a = from < to ? from : to;
    const b = from < to ? to : from;
    const key = `${a}-${b}-${kind}`;
    if (edgeSet.has(key)) return;
    edgeSet.add(key);
    allEdges.push({ from, to, kind });
  };

  for (let i = 0; i < activeNodes.length; i += 1) {
    const n = activeNodes[i];
    if (n.parent_id && byId.has(n.parent_id)) {
      pushEdge(n.parent_id, n.id, "parent");
    }
    const targets = getCachedMobileWikilinkTargets(n);
    for (let t = 0; t < targets.length; t += 1) {
      const rawTarget = targets[t];
      const lower = rawTarget.toLowerCase();
      const target =
        byKey.get(lower) ?? (/^\d+$/.test(rawTarget) ? byId.get(Number(rawTarget)) : undefined);
      if (target) {
        pushEdge(n.id, target.id, "link");
      } else if (includeUnresolved) {
        let phantom = phantomByKey.get(lower);
        if (!phantom) {
          phantom = { id: nextPhantomId, title: rawTarget, isPhantom: true };
          nextPhantomId -= 1;
          phantomByKey.set(lower, phantom);
          items.push(phantom);
          itemById.set(phantom.id, phantom);
        }
        pushEdge(n.id, phantom.id, "unresolved");
      }
    }
  }

  const built: MobileBaseGraphCache = {
    bodyVersion,
    activeItems: items,
    activeItemById: itemById,
    baseEdges: allEdges,
    allItemsWithUnresolved: items,
    allItemByIdWithUnresolved: itemById,
    allEdgesWithUnresolved: allEdges,
  };
  if (!slot) {
    slot = {};
    mobileBaseGraphCache.set(allNodes, slot);
  }
  if (includeUnresolved) slot.unresolved = built;
  else slot.resolved = built;
  return { items, itemById, edges: allEdges };
}

/** Builds graph nodes and edges with alias resolution, optional phantom unresolved nodes, orphan filtering, and 1–3 hop scoping. */
export function buildGraphData(
  allNodes: TrackrNode[],
  opts: {
    localNodeId?: number | null;
    hopDepth?: GraphHopDepth;
    showOrphans?: boolean;
    showUnresolved?: boolean;
    maxNodes?: number;
  } = {},
): { nodes: GraphNodeItem[]; edges: GraphEdge[] } {
  if (allNodes.length === 0) return { nodes: [], edges: [] };
  const { items, itemById, edges: allEdges } = getOrBuildBaseGraph(
    allNodes,
    Boolean(opts.showUnresolved),
  );
  if (items.length === 0) return { nodes: [], edges: [] };

  let pool = items;
  const focusId = opts.localNodeId ?? null;
  if (focusId !== null && itemById.has(focusId)) {
    const allowed = collectNHopNeighborhood(focusId, allEdges, opts.hopDepth ?? 1);
    pool = items.filter((it) => allowed.has(it.id));
  }

  if (opts.showOrphans === false) {
    const connected = new Set<number>();
    const poolIds = new Set(pool.map((it) => it.id));
    for (let i = 0; i < allEdges.length; i += 1) {
      const e = allEdges[i];
      if (poolIds.has(e.from) && poolIds.has(e.to)) {
        connected.add(e.from);
        connected.add(e.to);
      }
    }
    pool = pool.filter((it) => connected.has(it.id) || it.id === focusId);
  }

  const maxNodes = opts.maxNodes ?? 120;
  if (pool.length > maxNodes) {
    const deg = new Map<number, number>();
    for (let i = 0; i < allEdges.length; i += 1) {
      const e = allEdges[i];
      deg.set(e.from, (deg.get(e.from) ?? 0) + 1);
      deg.set(e.to, (deg.get(e.to) ?? 0) + 1);
    }
    pool = [...pool]
      .sort((a, b) => {
        const aBoost = a.id === focusId ? 10000 : a.isPhantom ? -50 : 0;
        const bBoost = b.id === focusId ? 10000 : b.isPhantom ? -50 : 0;
        return bBoost + (deg.get(b.id) ?? 0) - (aBoost + (deg.get(a.id) ?? 0));
      })
      .slice(0, maxNodes);
  }

  const finalIds = new Set(pool.map((it) => it.id));
  const edges = allEdges.filter((e) => finalIds.has(e.from) && finalIds.has(e.to));
  return { nodes: pool, edges };
}

/** Batches graph edges into compact SVG path strings so react-native-svg mounts <= 5 Paths instead of hundreds of Lines. */
export interface BatchedGraphEdgePaths {
  link: string;
  parent: string;
  unresolved: string;
  dimmed: string;
  highlighted: string;
}

export function buildGraphEdgePaths(
  edges: readonly GraphEdge[],
  layoutMap: ReadonlyMap<number, GraphNodePos>,
  selectedId: number | null,
  hasSearch: boolean,
  matchedIds?: ReadonlySet<number>,
): BatchedGraphEdgePaths {
  const linkParts: string[] = [];
  const parentParts: string[] = [];
  const unresolvedParts: string[] = [];
  const dimmedParts: string[] = [];
  const highlightedParts: string[] = [];

  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i];
    const a = layoutMap.get(edge.from);
    const b = layoutMap.get(edge.to);
    if (!a || !b) continue;
    const seg = `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
    const touchesSelected =
      selectedId !== null && (edge.from === selectedId || edge.to === selectedId);
    if (touchesSelected) {
      highlightedParts.push(seg);
      continue;
    }
    const dimmed =
      (hasSearch && matchedIds && !matchedIds.has(edge.from) && !matchedIds.has(edge.to)) ||
      selectedId !== null;
    if (dimmed) {
      dimmedParts.push(seg);
      continue;
    }
    if (edge.kind === "link") linkParts.push(seg);
    else if (edge.kind === "unresolved") unresolvedParts.push(seg);
    else parentParts.push(seg);
  }

  return {
    link: linkParts.join(""),
    parent: parentParts.join(""),
    unresolved: unresolvedParts.join(""),
    dimmed: dimmedParts.join(""),
    highlighted: highlightedParts.join(""),
  };
}

export function buildGraphLayout(
  items: GraphNodeItem[],
  edges: GraphEdge[],
  currentNodeId?: number | null,
): Map<number, GraphNodePos> {
  const n = items.length;
  const posMap = new Map<number, GraphNodePos>();
  if (n === 0) return posMap;

  const idxById = new Map<number, number>();
  const degree = new Int32Array(n);
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const vx = new Float32Array(n);
  const vy = new Float32Array(n);

  // Deterministic initial placement in a golden-angle spiral
  for (let idx = 0; idx < n; idx += 1) {
    const it = items[idx];
    idxById.set(it.id, idx);
    if (it.id === currentNodeId) {
      px[idx] = 0;
      py[idx] = 0;
    } else {
      const angle = idx * 2.3999632;
      const radius = 36 + Math.sqrt(idx + 1) * 44;
      px[idx] = Math.cos(angle) * radius;
      py[idx] = Math.sin(angle) * radius;
    }
  }

  // Pre-index edges into flat typed arrays once
  const eFrom = new Int32Array(edges.length);
  const eTo = new Int32Array(edges.length);
  const eWeight = new Float32Array(edges.length);
  let eCount = 0;
  for (let i = 0; i < edges.length; i += 1) {
    const e = edges[i];
    const ai = idxById.get(e.from);
    const bi = idxById.get(e.to);
    if (ai === undefined || bi === undefined) continue;
    eFrom[eCount] = ai;
    eTo[eCount] = bi;
    eWeight[eCount] = e.kind === "link" ? 1.0 : e.kind === "unresolved" ? 0.65 : 0.72;
    eCount += 1;
    degree[ai] += 1;
    degree[bi] += 1;
  }

  // Fast typed-array Fruchterman-Reingold with early convergence exit
  const iters = n <= 50 ? 45 : 28;
  const k = Math.max(64, Math.min(130, 580 / Math.sqrt(Math.max(4, n))));
  const k2 = k * k;
  const invK = 1 / k;
  const cutoff2 = n > 64 ? k2 * 9 : 0;

  for (let step = 0; step < iters; step += 1) {
    const temp = (1 - step / iters) * 28;
    vx.fill(0);
    vy.fill(0);

    // Repulsion
    for (let i = 0; i < n; i += 1) {
      const ax = px[i];
      const ay = py[i];
      for (let j = i + 1; j < n; j += 1) {
        const dx = ax - px[j];
        const dy = ay - py[j];
        const dist2 = dx * dx + dy * dy + 0.01;
        if (cutoff2 > 0 && dist2 > cutoff2) continue;
        const scale = k2 / dist2;
        const fx = dx * scale;
        const fy = dy * scale;
        vx[i] += fx;
        vy[i] += fy;
        vx[j] -= fx;
        vy[j] -= fy;
      }
    }

    // Attraction along edges
    for (let i = 0; i < eCount; i += 1) {
      const ai = eFrom[i];
      const bi = eTo[i];
      const dx = px[ai] - px[bi];
      const dy = py[ai] - py[bi];
      const dist = Math.sqrt(dx * dx + dy * dy) + 0.01;
      const scale = dist * invK * eWeight[i];
      const fx = dx * scale;
      const fy = dy * scale;
      vx[ai] -= fx;
      vy[ai] -= fy;
      vx[bi] += fx;
      vy[bi] += fy;
    }

    // Gravity toward origin + early exit check
    let maxDisp = 0;
    for (let i = 0; i < n; i += 1) {
      const vxi = vx[i] - px[i] * 0.06;
      const vyi = vy[i] - py[i] * 0.06;
      const mag = Math.sqrt(vxi * vxi + vyi * vyi) + 0.001;
      const disp = mag < temp ? mag : temp;
      if (disp > maxDisp) maxDisp = disp;
      const stepScale = disp / mag;
      px[i] += vxi * stepScale;
      py[i] += vyi * stepScale;
    }
    if (maxDisp < 0.35) break;
  }

  for (let i = 0; i < n; i += 1) {
    const it = items[i];
    const deg = degree[i];
    const r = it.isPhantom
      ? 6.5
      : Math.min(20, 7 + Math.sqrt(deg) * 3.1 + (it.id === currentNodeId ? 3 : 0));
    posMap.set(it.id, { item: it, x: px[i], y: py[i], degree: deg, r });
  }
  return posMap;
}

interface GraphSvgSceneProps {
  canvasHalfW: number;
  canvasHalfH: number;
  layoutList: GraphNodePos[];
  edgePaths: BatchedGraphEdgePaths;
  currentNodeId?: number | null;
  selectedId: number | null;
  matchedIds?: Set<number>;
  hasSearch: boolean;
  settledZoom: number;
  theme: ReturnType<typeof useTheme>["theme"];
}

/**
 * Memoized static SVG scene: mounts <= 5 batched <Path> layers instead of hundreds of <Line> views
 * and NEVER re-renders during pan or pinch-zoom gestures (which animate via GPU transform).
 */
const GraphSvgScene = React.memo(function GraphSvgScene({
  canvasHalfW,
  canvasHalfH,
  layoutList,
  edgePaths,
  currentNodeId,
  selectedId,
  matchedIds,
  hasSearch,
  settledZoom,
  theme,
}: GraphSvgSceneProps) {
  const safeZoom = Math.max(0.3, settledZoom);
  const invZ = 1 / safeZoom;
  const labelFontSize = Math.max(7.5, Math.min(12.5, 10.5 / Math.sqrt(safeZoom)));

  // Pick up to MAX_MOBILE_GRAPH_LABELS non-overlapping labels prioritized by selection/search/degree
  const labelIds = useMemo(() => {
    const chosen = new Set<number>();
    const occupied = new Set<number>();
    const showAll = layoutList.length <= 24 || safeZoom >= 1.25;
    const prioritize = [...layoutList].sort((a, b) => {
      const aPri =
        (a.item.id === selectedId ? 10000 : 0) +
        (a.item.id === currentNodeId ? 5000 : 0) +
        (hasSearch && matchedIds?.has(a.item.id) ? 2000 : 0) +
        a.degree;
      const bPri =
        (b.item.id === selectedId ? 10000 : 0) +
        (b.item.id === currentNodeId ? 5000 : 0) +
        (hasSearch && matchedIds?.has(b.item.id) ? 2000 : 0) +
        b.degree;
      return bPri - aPri;
    });
    const cellW = 72 / safeZoom;
    const cellH = 18 / safeZoom;
    for (let i = 0; i < prioritize.length && chosen.size < MAX_MOBILE_GRAPH_LABELS; i += 1) {
      const gp = prioritize[i];
      const isForce =
        gp.item.id === selectedId ||
        gp.item.id === currentNodeId ||
        Boolean(hasSearch && matchedIds?.has(gp.item.id));
      if (!isForce && !showAll && gp.degree < 2) continue;
      if (!isForce && layoutList.length > 24) {
        const gx = Math.floor(gp.x / cellW);
        const gy = Math.floor((gp.y + gp.r) / cellH);
        const key = ((gx & 0xffff) << 16) | (gy & 0xffff);
        if (occupied.has(key)) continue;
        occupied.add(key);
      }
      chosen.add(gp.item.id);
    }
    return chosen;
  }, [layoutList, selectedId, currentNodeId, hasSearch, matchedIds, safeZoom]);

  const width = canvasHalfW * 2;
  const height = canvasHalfH * 2;

  return (
    <Svg
      width={width}
      height={height}
      viewBox={`${-canvasHalfW} ${-canvasHalfH} ${width} ${height}`}
      pointerEvents="none"
    >
      {/* Batched edges (at most 5 Path views instead of hundreds of individual Lines) */}
      {edgePaths.dimmed ? (
        <Path
          d={edgePaths.dimmed}
          fill="none"
          stroke={theme.borderStrong}
          strokeWidth={1.1 * invZ}
          strokeOpacity={0.16}
        />
      ) : null}
      {edgePaths.parent ? (
        <Path
          d={edgePaths.parent}
          fill="none"
          stroke={theme.borderStrong}
          strokeWidth={1.15 * invZ}
          strokeOpacity={0.5}
          strokeDasharray="4,4"
        />
      ) : null}
      {edgePaths.unresolved ? (
        <Path
          d={edgePaths.unresolved}
          fill="none"
          stroke={theme.textDim}
          strokeWidth={1.1 * invZ}
          strokeOpacity={0.5}
          strokeDasharray="2,3"
        />
      ) : null}
      {edgePaths.link ? (
        <Path
          d={edgePaths.link}
          fill="none"
          stroke={theme.ok}
          strokeWidth={1.2 * invZ}
          strokeOpacity={0.55}
        />
      ) : null}
      {edgePaths.highlighted ? (
        <Path
          d={edgePaths.highlighted}
          fill="none"
          stroke={theme.accent}
          strokeWidth={2 * invZ}
          strokeOpacity={0.9}
        />
      ) : null}

      {/* Nodes */}
      {layoutList.map((gp) => {
        const isCurrent = gp.item.id === currentNodeId;
        const isSelected = gp.item.id === selectedId;
        const isMatched = !hasSearch || !matchedIds || matchedIds.has(gp.item.id);
        const isPhantom = Boolean(gp.item.isPhantom);
        const fill = isPhantom
          ? theme.bg
          : isSelected
            ? theme.accent
            : isCurrent
              ? theme.ok
              : gp.item.isCollection
                ? theme.warn
                : theme.textSoft;
        const showLabel = labelIds.has(gp.item.id);

        return (
          <G key={gp.item.id} opacity={isMatched ? (isPhantom ? 0.78 : 1) : 0.22}>
            {isSelected || isCurrent ? (
              <Circle
                cx={gp.x}
                cy={gp.y}
                r={gp.r + 4.5 * invZ}
                fill="none"
                stroke={isSelected ? theme.accent : theme.ok}
                strokeWidth={1.6 * invZ}
                strokeOpacity={0.7}
              />
            ) : null}
            <Circle
              cx={gp.x}
              cy={gp.y}
              r={gp.r}
              fill={fill}
              stroke={isPhantom ? (isSelected ? theme.accent : theme.textMuted) : theme.bg}
              strokeWidth={isPhantom ? 1.4 * invZ : 1.5 * invZ}
              strokeDasharray={isPhantom ? "3,2" : undefined}
            />
            {showLabel ? (
              <SvgText
                x={gp.x}
                y={gp.y + gp.r + 12 * invZ}
                fontSize={labelFontSize}
                fontWeight={isSelected || isCurrent ? "700" : "500"}
                fill={isSelected ? theme.text : isPhantom ? theme.textMuted : theme.textSoft}
                textAnchor="middle"
              >
                {(gp.item.title || "Untitled").slice(0, 22)}
              </SvgText>
            ) : null}
          </G>
        );
      })}
    </Svg>
  );
});

interface InteractiveGraphStageProps {
  visibleNodes: GraphNodeItem[];
  visibleEdges: GraphEdge[];
  layoutMap: Map<number, GraphNodePos>;
  currentNodeId?: number | null;
  selectedId: number | null;
  matchedIds?: Set<number>;
  hasSearch?: boolean;
  zoom: number;
  pan: { x: number; y: number };
  onZoomChange: (next: number) => void;
  onPanChange: (next: { x: number; y: number }) => void;
  onSelectId: (id: number | null) => void;
  onResetView: () => void;
  height?: number;
}

function InteractiveGraphStage({
  visibleEdges,
  layoutMap,
  currentNodeId,
  selectedId,
  matchedIds,
  hasSearch = false,
  zoom,
  pan,
  onZoomChange,
  onPanChange,
  onSelectId,
  onResetView,
  height,
}: InteractiveGraphStageProps) {
  const { theme } = useTheme();
  const [stageSize, setStageSize] = useState({ width: 320, height: height ?? 420 });

  // Live Animated.Values drive GPU transform during pan/pinch with ZERO React re-renders
  const panXAnim = useRef(new Animated.Value(pan.x)).current;
  const panYAnim = useRef(new Animated.Value(pan.y)).current;
  const zoomAnim = useRef(new Animated.Value(zoom)).current;

  const livePanRef = useRef(pan);
  const liveZoomRef = useRef(zoom);
  const gestureActiveRef = useRef(false);

  // Sync external state changes (HUD +/-/reset or note switch) into Animated.Values
  useEffect(() => {
    if (gestureActiveRef.current) return;
    livePanRef.current = pan;
    panXAnim.setValue(pan.x);
    panYAnim.setValue(pan.y);
  }, [pan.x, pan.y, panXAnim, panYAnim]);

  useEffect(() => {
    if (gestureActiveRef.current) return;
    liveZoomRef.current = zoom;
    zoomAnim.setValue(zoom);
  }, [zoom, zoomAnim]);

  const stageRef = useRef(stageSize);
  stageRef.current = stageSize;
  const layoutRef = useRef(layoutMap);
  layoutRef.current = layoutMap;
  const onZoomRef = useRef(onZoomChange);
  onZoomRef.current = onZoomChange;
  const onPanRef = useRef(onPanChange);
  onPanRef.current = onPanChange;
  const onSelectRef = useRef(onSelectId);
  onSelectRef.current = onSelectId;

  const panStartRef = useRef({ x: 0, y: 0 });
  const panGestureOriginRef = useRef({ dx: 0, dy: 0 });
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef(1);
  const pinchStartPanRef = useRef({ x: 0, y: 0 });
  const pinchStartMidRef = useRef({ x: 0, y: 0 });
  const movedRef = useRef(false);

  const commitLiveTransform = () => {
    gestureActiveRef.current = false;
    onPanRef.current({ ...livePanRef.current });
    onZoomRef.current(liveZoomRef.current);
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (evt, g) =>
        evt.nativeEvent.touches.length >= 2 || Math.abs(g.dx) > 3 || Math.abs(g.dy) > 3,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt) => {
        gestureActiveRef.current = true;
        panStartRef.current = { ...livePanRef.current };
        panGestureOriginRef.current = { dx: 0, dy: 0 };
        movedRef.current = false;
        const touches = evt.nativeEvent.touches;
        if (touches.length >= 2) {
          const [t1, t2] = touches;
          pinchStartDistRef.current = Math.max(
            12,
            Math.hypot(t1.pageX - t2.pageX, t1.pageY - t2.pageY),
          );
          pinchStartZoomRef.current = liveZoomRef.current;
          pinchStartPanRef.current = { ...livePanRef.current };
          pinchStartMidRef.current = {
            x: (t1.pageX + t2.pageX) / 2,
            y: (t1.pageY + t2.pageY) / 2,
          };
          movedRef.current = true;
        } else {
          pinchStartDistRef.current = null;
        }
      },
      onPanResponderMove: (evt, g) => {
        const touches = evt.nativeEvent.touches;
        if (touches.length >= 2) {
          const [t1, t2] = touches;
          const dist = Math.max(12, Math.hypot(t1.pageX - t2.pageX, t1.pageY - t2.pageY));
          const midX = (t1.pageX + t2.pageX) / 2;
          const midY = (t1.pageY + t2.pageY) / 2;

          if (pinchStartDistRef.current === null) {
            pinchStartDistRef.current = dist;
            pinchStartZoomRef.current = liveZoomRef.current;
            pinchStartPanRef.current = { ...livePanRef.current };
            pinchStartMidRef.current = { x: midX, y: midY };
            movedRef.current = true;
            return;
          }

          movedRef.current = true;
          const ratio = dist / pinchStartDistRef.current;
          const nextZoom = Number(
            Math.max(0.3, Math.min(3.4, pinchStartZoomRef.current * ratio)).toFixed(3),
          );
          const nextX = Math.round(pinchStartPanRef.current.x + (midX - pinchStartMidRef.current.x));
          const nextY = Math.round(pinchStartPanRef.current.y + (midY - pinchStartMidRef.current.y));
          liveZoomRef.current = nextZoom;
          livePanRef.current = { x: nextX, y: nextY };
          zoomAnim.setValue(nextZoom);
          panXAnim.setValue(nextX);
          panYAnim.setValue(nextY);
          return;
        }

        // Transitioning smoothly from pinch back to 1 finger without jumping
        if (pinchStartDistRef.current !== null) {
          pinchStartDistRef.current = null;
          panStartRef.current = { ...livePanRef.current };
          panGestureOriginRef.current = { dx: g.dx, dy: g.dy };
          return;
        }

        const relDx = g.dx - panGestureOriginRef.current.dx;
        const relDy = g.dy - panGestureOriginRef.current.dy;
        if (relDx * relDx + relDy * relDy >= 25) {
          movedRef.current = true;
          const nextX = Math.round(panStartRef.current.x + relDx);
          const nextY = Math.round(panStartRef.current.y + relDy);
          livePanRef.current = { x: nextX, y: nextY };
          panXAnim.setValue(nextX);
          panYAnim.setValue(nextY);
        }
      },
      onPanResponderRelease: (evt) => {
        const wasPinchOrDrag = movedRef.current || pinchStartDistRef.current !== null;
        pinchStartDistRef.current = null;
        if (wasPinchOrDrag) {
          commitLiveTransform();
          return;
        }
        gestureActiveRef.current = false;
        const { locationX, locationY } = evt.nativeEvent;
        const s = stageRef.current;
        const z = liveZoomRef.current;
        const p = livePanRef.current;
        const wx = (locationX - s.width / 2 - p.x) / z;
        const wy = (locationY - s.height / 2 - p.y) / z;
        let closestId: number | null = null;
        let closestDist2 = Infinity;
        const pad = 14 / z;
        layoutRef.current.forEach((gp, id) => {
          const dx = gp.x - wx;
          const dy = gp.y - wy;
          const d2 = dx * dx + dy * dy;
          const hitR = gp.r + pad;
          if (d2 <= hitR * hitR && d2 < closestDist2) {
            closestDist2 = d2;
            closestId = id;
          }
        });
        void Haptics.selectionAsync();
        onSelectRef.current(closestId);
      },
      onPanResponderTerminate: () => {
        pinchStartDistRef.current = null;
        if (movedRef.current) commitLiveTransform();
        else gestureActiveRef.current = false;
      },
    }),
  ).current;

  const onGraphLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height: h } = e.nativeEvent.layout;
    if (width > 0 && h > 0) {
      setStageSize((prev) =>
        prev.width === width && prev.height === h ? prev : { width, height: h },
      );
    }
  }, []);

  const layoutList = useMemo(() => Array.from(layoutMap.values()), [layoutMap]);

  const edgePaths = useMemo(
    () => buildGraphEdgePaths(visibleEdges, layoutMap, selectedId, hasSearch, matchedIds),
    [visibleEdges, layoutMap, selectedId, hasSearch, matchedIds],
  );

  // Fit SVG bounds tightly around layout coordinates (capped at 900px half-span for low GPU memory)
  const { canvasHalfW, canvasHalfH } = useMemo(() => {
    let maxAbsX = stageSize.width * 0.6;
    let maxAbsY = stageSize.height * 0.6;
    for (let i = 0; i < layoutList.length; i += 1) {
      const gp = layoutList[i];
      const ax = Math.abs(gp.x) + gp.r + 72;
      const ay = Math.abs(gp.y) + gp.r + 48;
      if (ax > maxAbsX) maxAbsX = ax;
      if (ay > maxAbsY) maxAbsY = ay;
    }
    return {
      canvasHalfW: Math.min(900, Math.ceil(maxAbsX)),
      canvasHalfH: Math.min(900, Math.ceil(maxAbsY)),
    };
  }, [layoutList, stageSize.width, stageSize.height]);

  return (
    <View
      onLayout={onGraphLayout}
      {...panResponder.panHandlers}
      style={[
        { position: "relative", overflow: "hidden" },
        height ? { height } : { flex: 1 },
      ]}
    >
      <Animated.View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: stageSize.width / 2 - canvasHalfW,
          top: stageSize.height / 2 - canvasHalfH,
          width: canvasHalfW * 2,
          height: canvasHalfH * 2,
          transform: [
            { translateX: panXAnim },
            { translateY: panYAnim },
            { scale: zoomAnim },
          ],
        }}
      >
        <GraphSvgScene
          canvasHalfW={canvasHalfW}
          canvasHalfH={canvasHalfH}
          layoutList={layoutList}
          edgePaths={edgePaths}
          currentNodeId={currentNodeId}
          selectedId={selectedId}
          matchedIds={matchedIds}
          hasSearch={hasSearch}
          settledZoom={zoom}
          theme={theme}
        />
      </Animated.View>

      {/* Floating Zoom HUD */}
      <View
        style={[
          styles.graphZoomHud,
          { backgroundColor: theme.surface, borderColor: theme.borderStrong },
        ]}
      >
        <Pressable
          onPress={() => onZoomChange(Number(Math.max(0.3, zoom - 0.25).toFixed(2)))}
          style={styles.graphZoomBtn}
        >
          <Text style={{ fontSize: 16, fontWeight: "700", color: theme.text }}>-</Text>
        </Pressable>
        <Pressable onPress={onResetView} style={styles.graphZoomReset}>
          <Text style={{ fontSize: 11, fontWeight: "600", color: theme.textSoft }}>
            {Math.round(zoom * 100)}%
          </Text>
        </Pressable>
        <Pressable
          onPress={() => onZoomChange(Number(Math.min(3.4, zoom + 0.25).toFixed(2)))}
          style={styles.graphZoomBtn}
        >
          <Text style={{ fontSize: 16, fontWeight: "700", color: theme.text }}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

export interface LocalGraphCanvasProps {
  allNodes: TrackrNode[];
  currentNodeId: number | null;
  onOpenNode?: (node: TrackrNode) => void;
  onOpenWikilink?: (target: string) => void;
  initialDepth?: GraphHopDepth;
  height?: number;
  compact?: boolean;
  showUnresolvedDefault?: boolean;
}

/** Reusable interactive local graph view (embeddable inside RightInspectorDrawer or custom panels). */
export function LocalGraphCanvas({
  allNodes,
  currentNodeId,
  onOpenNode,
  onOpenWikilink,
  initialDepth = 1,
  height = 300,
  compact = false,
  showUnresolvedDefault = false,
}: LocalGraphCanvasProps) {
  const { theme } = useTheme();
  const [hopDepth, setHopDepth] = useState<GraphHopDepth>(initialDepth);
  const [showUnresolved, setShowUnresolved] = useState(showUnresolvedDefault);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [selectedId, setSelectedId] = useState<number | null>(currentNodeId);

  useEffect(() => {
    setSelectedId(currentNodeId);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [currentNodeId]);

  const { nodes: visibleNodes, edges: visibleEdges } = useMemo(
    () =>
      currentNodeId
        ? buildGraphData(allNodes, {
            localNodeId: currentNodeId,
            hopDepth,
            showOrphans: true,
            showUnresolved,
            maxNodes: compact ? 64 : 100,
          })
        : { nodes: [], edges: [] },
    [allNodes, currentNodeId, hopDepth, showUnresolved, compact],
  );

  const layoutMap = useMemo(
    () => buildGraphLayout(visibleNodes, visibleEdges, currentNodeId),
    [visibleNodes, visibleEdges, currentNodeId],
  );

  const selectedPos = selectedId !== null ? layoutMap.get(selectedId) ?? null : null;

  if (!currentNodeId) {
    return (
      <View
        style={[
          styles.localGraphEmpty,
          { borderColor: theme.border, backgroundColor: theme.bgElevated },
        ]}
      >
        <IconGraph size={20} color={theme.textDim} />
        <Text style={{ fontSize: 12.5, color: theme.textMuted, textAlign: "center" }}>
          Open a note to inspect its local graph.
        </Text>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.localGraphWrap,
        { borderColor: theme.border, backgroundColor: theme.bgCard },
      ]}
    >
      {/* Depth & Unresolved Controls */}
      <View style={[styles.localGraphBar, { borderBottomColor: theme.border }]}>
        <View style={{ flexDirection: "row", gap: 4 }}>
          {([1, 2, 3] as GraphHopDepth[]).map((d) => {
            const active = hopDepth === d;
            return (
              <Pressable
                key={d}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setHopDepth(d);
                  setPan({ x: 0, y: 0 });
                  setZoom(1);
                }}
                style={[
                  styles.hopPill,
                  {
                    backgroundColor: active ? theme.accentBg : theme.pillBg,
                    borderColor: active ? theme.accentBorder : theme.border,
                  },
                ]}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: "600",
                    color: active ? theme.accent : theme.textSoft,
                  }}
                >
                  {d} {d === 1 ? "hop" : "hops"}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            setShowUnresolved((v) => !v);
          }}
          style={[
            styles.hopPill,
            {
              backgroundColor: showUnresolved ? theme.accentBg : theme.pillBg,
              borderColor: showUnresolved ? theme.accentBorder : theme.border,
            },
          ]}
        >
          <Text
            style={{
              fontSize: 11,
              fontWeight: "600",
              color: showUnresolved ? theme.accent : theme.textMuted,
            }}
          >
            Unresolved
          </Text>
        </Pressable>
      </View>

      <InteractiveGraphStage
        visibleNodes={visibleNodes}
        visibleEdges={visibleEdges}
        layoutMap={layoutMap}
        currentNodeId={currentNodeId}
        selectedId={selectedId}
        zoom={zoom}
        pan={pan}
        onZoomChange={setZoom}
        onPanChange={setPan}
        onSelectId={(nextId) => {
          if (nextId !== null && nextId === selectedId && nextId !== currentNodeId) {
            const target = layoutMap.get(nextId)?.item;
            if (target?.node) onOpenNode?.(target.node);
            else if (target?.isPhantom) onOpenWikilink?.(target.title);
            return;
          }
          setSelectedId(nextId);
        }}
        onResetView={() => {
          setZoom(1);
          setPan({ x: 0, y: 0 });
        }}
        height={height}
      />

      {/* Footer Info / Open Action */}
      <View style={[styles.localGraphFooter, { borderTopColor: theme.border }]}>
        {selectedPos ? (
          <>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontSize: 12.5, fontWeight: "700", color: theme.text }} numberOfLines={1}>
                {selectedPos.item.isPhantom ? `◌ ${selectedPos.item.title}` : selectedPos.item.title}
              </Text>
              <Text style={{ fontSize: 11, color: theme.textMuted }}>
                {selectedPos.degree} {selectedPos.degree === 1 ? "link" : "links"}
                {selectedPos.item.isPhantom ? " · Unresolved" : ""}
              </Text>
            </View>
            {selectedPos.item.id !== currentNodeId ? (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  if (selectedPos.item.node) onOpenNode?.(selectedPos.item.node);
                  else if (selectedPos.item.isPhantom) onOpenWikilink?.(selectedPos.item.title);
                }}
                style={[styles.hopPill, { backgroundColor: theme.accent, borderColor: theme.accent }]}
              >
                <Text style={{ fontSize: 11.5, fontWeight: "700", color: theme.accentText }}>
                  {selectedPos.item.isPhantom ? "Create" : "Open"}
                </Text>
              </Pressable>
            ) : null}
          </>
        ) : (
          <Text style={{ fontSize: 11, color: theme.textMuted }}>
            {visibleNodes.length} nodes · {visibleEdges.length} edges · Pinch to zoom
          </Text>
        )}
      </View>
    </View>
  );
}

export interface KnowledgeGraphModalProps {
  visible: boolean;
  onClose: () => void;
  allNodes: TrackrNode[];
  currentNodeId?: number | null;
  onOpenNode: (node: TrackrNode) => void;
  onOpenWikilink?: (target: string) => void;
}

export function KnowledgeGraphModal({
  visible,
  onClose,
  allNodes,
  currentNodeId,
  onOpenNode,
  onOpenWikilink,
}: KnowledgeGraphModalProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState("");
  const [localOnly, setLocalOnly] = useState(false);
  const [hopDepth, setHopDepth] = useState<GraphHopDepth>(1);
  const [showOrphans, setShowOrphans] = useState(true);
  const [showUnresolved, setShowUnresolved] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [selectedId, setSelectedId] = useState<number | null>(currentNodeId ?? null);

  useEffect(() => {
    if (visible) {
      setSelectedId(currentNodeId ?? null);
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  }, [visible, currentNodeId]);

  const { nodes: visibleNodes, edges: visibleEdges } = useMemo(
    () =>
      visible
        ? buildGraphData(allNodes, {
            localNodeId: localOnly && currentNodeId ? currentNodeId : null,
            hopDepth,
            showOrphans,
            showUnresolved,
            maxNodes: 120,
          })
        : { nodes: [], edges: [] },
    [visible, allNodes, localOnly, currentNodeId, hopDepth, showOrphans, showUnresolved],
  );

  const matchedIds = useMemo(() => {
    const matched = new Set<number>();
    const q = search.trim().toLowerCase();
    if (!visible || !q) return matched;
    for (const it of visibleNodes) {
      if ((it.title || "").toLowerCase().includes(q)) matched.add(it.id);
    }
    return matched;
  }, [visible, visibleNodes, search]);

  const layoutMap = useMemo(
    () => (visible ? buildGraphLayout(visibleNodes, visibleEdges, currentNodeId) : new Map()),
    [visible, visibleNodes, visibleEdges, currentNodeId],
  );

  const selectedPos = selectedId !== null ? layoutMap.get(selectedId) ?? null : null;

  const selectedNeighbors = useMemo(() => {
    if (selectedId === null) return [];
    const seen = new Set<number>();
    const list: GraphNodeItem[] = [];
    for (const e of visibleEdges) {
      const otherId = e.from === selectedId ? e.to : e.to === selectedId ? e.from : null;
      if (otherId !== null && !seen.has(otherId)) {
        seen.add(otherId);
        const it = layoutMap.get(otherId)?.item;
        if (it) list.push(it);
      }
    }
    return list;
  }, [layoutMap, selectedId, visibleEdges]);

  const hasSearch = search.trim().length > 0;

  if (!visible) {
    return (
      <Modal
        visible={false}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={onClose}
      />
    );
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.fullModal,
          {
            backgroundColor: theme.bg,
            paddingTop: Math.max(12, insets.top),
            paddingBottom: Math.max(10, insets.bottom),
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        {/* Top bar */}
        <View style={[styles.modalHeader, { borderBottomColor: theme.border }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
            <IconGraph size={18} color={theme.accent} />
            <Text style={[styles.modalTitle, { color: theme.text }]} numberOfLines={1}>
              Knowledge Graph
            </Text>
          </View>
          <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
            {visibleNodes.length} nodes · {visibleEdges.length} edges
          </Text>
          <Pressable onPress={onClose} hitSlop={8} style={styles.iconCloseBtn}>
            <IconX size={19} color={theme.textSoft} />
          </Pressable>
        </View>

        {/* Search + Scope Controls */}
        <View style={[styles.graphControlsCol, { borderBottomColor: theme.border, backgroundColor: theme.surface }]}>
          <View style={styles.graphControlsRow}>
            <View style={[styles.graphSearchBox, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
              <IconSearch size={14} color={theme.textMuted} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Filter nodes..."
                placeholderTextColor={theme.textDim}
                keyboardAppearance={theme.mode}
                style={{ flex: 1, color: theme.text, fontSize: 13.5, paddingVertical: 6 }}
              />
              {search ? (
                <Pressable onPress={() => setSearch("")} hitSlop={6}>
                  <IconX size={13} color={theme.textMuted} />
                </Pressable>
              ) : null}
            </View>
            {currentNodeId ? (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setLocalOnly((v) => !v);
                  setPan({ x: 0, y: 0 });
                  setZoom(1);
                }}
                style={[
                  styles.segChip,
                  {
                    backgroundColor: localOnly ? theme.accentBg : theme.pillBg,
                    borderColor: localOnly ? theme.accentBorder : theme.border,
                  },
                ]}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: localOnly ? theme.accent : theme.textSoft }}>
                  {localOnly ? "Local" : "Whole Vault"}
                </Text>
              </Pressable>
            ) : null}
          </View>

          {/* Depth (1-3 hops) + Display Toggles */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.graphOptionsRow}
          >
            {localOnly && currentNodeId ? (
              ([1, 2, 3] as GraphHopDepth[]).map((d) => {
                const active = hopDepth === d;
                return (
                  <Pressable
                    key={`hop-${d}`}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setHopDepth(d);
                      setPan({ x: 0, y: 0 });
                      setZoom(1);
                    }}
                    style={[
                      styles.hopPill,
                      {
                        backgroundColor: active ? theme.accentBg : theme.pillBg,
                        borderColor: active ? theme.accentBorder : theme.border,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        fontSize: 11.5,
                        fontWeight: "600",
                        color: active ? theme.accent : theme.textSoft,
                      }}
                    >
                      {d} {d === 1 ? "hop" : "hops"}
                    </Text>
                  </Pressable>
                );
              })
            ) : null}

            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setShowOrphans((v) => !v);
              }}
              style={[
                styles.hopPill,
                {
                  backgroundColor: showOrphans ? theme.accentBg : theme.pillBg,
                  borderColor: showOrphans ? theme.accentBorder : theme.border,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: "600",
                  color: showOrphans ? theme.accent : theme.textMuted,
                }}
              >
                {showOrphans ? "Orphans: On" : "Orphans: Off"}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setShowUnresolved((v) => !v);
              }}
              style={[
                styles.hopPill,
                {
                  backgroundColor: showUnresolved ? theme.accentBg : theme.pillBg,
                  borderColor: showUnresolved ? theme.accentBorder : theme.border,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: "600",
                  color: showUnresolved ? theme.accent : theme.textMuted,
                }}
              >
                {showUnresolved ? "Unresolved: On" : "Unresolved: Off"}
              </Text>
            </Pressable>
          </ScrollView>
        </View>

        {/* Interactive Pinch-to-Zoom SVG Graph Stage */}
        <InteractiveGraphStage
          visibleNodes={visibleNodes}
          visibleEdges={visibleEdges}
          layoutMap={layoutMap}
          currentNodeId={currentNodeId}
          selectedId={selectedId}
          matchedIds={matchedIds}
          hasSearch={hasSearch}
          zoom={zoom}
          pan={pan}
          onZoomChange={setZoom}
          onPanChange={setPan}
          onSelectId={setSelectedId}
          onResetView={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
        />

        {/* Bottom Node Inspector */}
        {selectedPos ? (
          <View
            style={[
              styles.graphInspector,
              { backgroundColor: theme.surface, borderTopColor: theme.borderStrong },
            ]}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontSize: 15, fontWeight: "700", color: theme.text }} numberOfLines={1}>
                  {selectedPos.item.isPhantom
                    ? `◌ ${selectedPos.item.title}`
                    : selectedPos.item.title || "Untitled"}
                </Text>
                <Text style={{ fontSize: 12, color: theme.textMuted }}>
                  {selectedNeighbors.length}{" "}
                  {selectedNeighbors.length === 1 ? "connection" : "connections"} ·{" "}
                  {selectedPos.item.isPhantom
                    ? "unresolved note"
                    : selectedPos.item.node?.view_mode || "text"}
                </Text>
              </View>
              {selectedPos.item.node ? (
                <Pressable
                  onPress={() => {
                    onOpenNode(selectedPos.item.node!);
                    onClose();
                  }}
                  style={[styles.primaryPillBtn, { backgroundColor: theme.accent }]}
                >
                  <Text style={[styles.primaryPillText, { color: theme.accentText }]}>
                    Open Page
                  </Text>
                </Pressable>
              ) : onOpenWikilink ? (
                <Pressable
                  onPress={() => {
                    onOpenWikilink(selectedPos.item.title);
                    onClose();
                  }}
                  style={[styles.primaryPillBtn, { backgroundColor: theme.accent }]}
                >
                  <Text style={[styles.primaryPillText, { color: theme.accentText }]}>
                    Create Page
                  </Text>
                </Pressable>
              ) : null}
            </View>
            {selectedNeighbors.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6, paddingTop: 8 }}
              >
                {selectedNeighbors.slice(0, 16).map((nb) => (
                  <Pressable
                    key={nb.id}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setSelectedId(nb.id);
                    }}
                    style={[
                      styles.neighborChip,
                      { backgroundColor: theme.pillBg, borderColor: theme.border },
                    ]}
                  >
                    <IconHash size={11} color={nb.isPhantom ? theme.textMuted : theme.accent} />
                    <Text
                      style={{ fontSize: 12, color: nb.isPhantom ? theme.textMuted : theme.textSoft }}
                      numberOfLines={1}
                    >
                      {nb.title || "Untitled"}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}
          </View>
        ) : (
          <View
            style={[
              styles.graphHintBar,
              { backgroundColor: theme.surface, borderTopColor: theme.border },
            ]}
          >
            <Text style={{ fontSize: 12, color: theme.textMuted }}>
              Pinch to zoom · Drag to pan · Tap any node to inspect connections
            </Text>
          </View>
        )}
      </View>
    </Modal>
  );
}

