// Pure data & layout engines for Matrix, Tree, Relation Graph, Year Heatmap,
// Atlas Pin Map, and Lightbox Gallery collection views.

import {
  parseDateRange,
  relationTargetOf,
  type ChartMetric,
  type GraphLayoutMode,
  type ModelForm,
  type TrackrNode,
} from "./api";
import { UNASSIGNED_GROUP } from "./collectionEngine";
import { addDays, isoDate, isoDayPrefix, parseIsoDay } from "./dates";
import { parseWikilinkRef } from "./markdownHelpers";
import {
  resolveCardThumbnail,
  resolveCoverValue,
  type ResolvedCover,
} from "./pageCovers";

/* ============================================================================
 * 1. Matrix / 2D Cross-Tab Grid
 * ============================================================================ */

export interface MatrixCell {
  rowKey: string;
  colKey: string;
  items: TrackrNode[];
  metricValue: number;
  /** Normalized 0..1 intensity for Pivot heat coloring. */
  intensity: number;
}

export interface MatrixGridResult {
  rowKeys: string[];
  colKeys: string[];
  cells: Map<string, MatrixCell>;
  rowTotals: Map<string, number>;
  colTotals: Map<string, number>;
  grandTotal: number;
  maxMetric: number;
}

export function matrixCellKey(rowKey: string, colKey: string): string {
  return `${rowKey}\u0000${colKey}`;
}

function aggregateMetric(
  items: TrackrNode[],
  metric: ChartMetric,
  valueField: string,
  numberOf: (n: TrackrNode, field: string) => number | undefined,
): number {
  if (metric === "count" || !valueField) return items.length;
  const nums: number[] = [];
  for (const n of items) {
    const v = numberOf(n, valueField);
    if (v !== undefined && Number.isFinite(v)) nums.push(v);
  }
  if (nums.length === 0) return 0;
  if (metric === "sum") return nums.reduce((a, b) => a + b, 0);
  if (metric === "avg") return nums.reduce((a, b) => a + b, 0) / nums.length;
  if (metric === "min") return Math.min(...nums);
  if (metric === "max") return Math.max(...nums);
  return items.length;
}

function orderAxisKeys(
  seen: Set<string>,
  choices: string[],
  includeUnassigned: boolean,
): string[] {
  const out: string[] = [];
  const added = new Set<string>();
  for (const c of choices) {
    if (!c || added.has(c)) continue;
    added.add(c);
    out.push(c);
  }
  const rest = Array.from(seen)
    .filter((k) => k !== UNASSIGNED_GROUP && !added.has(k))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
  out.push(...rest);
  if (includeUnassigned && seen.has(UNASSIGNED_GROUP)) {
    out.push(UNASSIGNED_GROUP);
  }
  if (out.length === 0) out.push(UNASSIGNED_GROUP);
  return out;
}

export function buildMatrixGrid(opts: {
  nodes: TrackrNode[];
  rowField: string;
  colField: string;
  rowChoices?: string[];
  colChoices?: string[];
  labelOf: (n: TrackrNode, field: string) => string;
  numberOf: (n: TrackrNode, field: string) => number | undefined;
  metric: ChartMetric;
  valueField: string;
}): MatrixGridResult {
  const { nodes, rowField, colField, labelOf, numberOf, metric, valueField } = opts;
  const seenRows = new Set<string>();
  const seenCols = new Set<string>();
  const buckets = new Map<string, TrackrNode[]>();

  for (const n of nodes) {
    const rRaw = rowField ? labelOf(n, rowField).trim() : "";
    const cRaw = colField ? labelOf(n, colField).trim() : "";
    const rk = rRaw || UNASSIGNED_GROUP;
    const ck = cRaw || UNASSIGNED_GROUP;
    seenRows.add(rk);
    seenCols.add(ck);
    const k = matrixCellKey(rk, ck);
    let list = buckets.get(k);
    if (!list) {
      list = [];
      buckets.set(k, list);
    }
    list.push(n);
  }

  const rowKeys = orderAxisKeys(seenRows, opts.rowChoices ?? [], true);
  const colKeys = orderAxisKeys(seenCols, opts.colChoices ?? [], true);

  const cells = new Map<string, MatrixCell>();
  const rowTotals = new Map<string, number>();
  const colTotals = new Map<string, number>();
  let maxMetric = 0;

  for (const rk of rowKeys) {
    for (const ck of colKeys) {
      const k = matrixCellKey(rk, ck);
      const items = buckets.get(k) ?? [];
      const mv = aggregateMetric(items, metric, valueField, numberOf);
      if (mv > maxMetric) maxMetric = mv;
      cells.set(k, { rowKey: rk, colKey: ck, items, metricValue: mv, intensity: 0 });
    }
  }

  for (const cell of cells.values()) {
    cell.intensity = maxMetric > 0 ? Math.max(0, Math.min(1, cell.metricValue / maxMetric)) : 0;
  }

  for (const rk of rowKeys) {
    const rowItems = colKeys.flatMap((ck) => cells.get(matrixCellKey(rk, ck))?.items ?? []);
    rowTotals.set(rk, aggregateMetric(rowItems, metric, valueField, numberOf));
  }
  for (const ck of colKeys) {
    const colItems = rowKeys.flatMap((rk) => cells.get(matrixCellKey(rk, ck))?.items ?? []);
    colTotals.set(ck, aggregateMetric(colItems, metric, valueField, numberOf));
  }
  const grandTotal = aggregateMetric(nodes, metric, valueField, numberOf);

  return { rowKeys, colKeys, cells, rowTotals, colTotals, grandTotal, maxMetric };
}

/* ============================================================================
 * 2. Tree / Hierarchy Outline
 * ============================================================================ */

export interface TreeFlatRow {
  node: TrackrNode;
  depth: number;
  parentId: number | null;
  hasChildren: boolean;
  childCount: number;
}

function resolvePropParentId(
  node: TrackrNode,
  parentField: string,
  byId: Map<number, TrackrNode>,
  byTitleLower: Map<string, number>,
): number | null {
  const raw = node.props?.[parentField];
  if (raw === undefined || raw === null || raw === "") return null;
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (first === undefined || first === null || first === "") return null;
  const asNum = Number(first);
  if (Number.isFinite(asNum) && asNum > 0 && byId.has(asNum)) {
    return asNum === node.id ? null : asNum;
  }
  const str = String(first).trim();
  const idMatch = str.match(/^(\d+)$/);
  if (idMatch) {
    const id = Number(idMatch[1]);
    if (byId.has(id) && id !== node.id) return id;
  }
  const cleaned = str.replace(/^\[\[|\]\]$/g, "").split("|")[0].trim().toLowerCase();
  const hit = byTitleLower.get(cleaned);
  return hit !== undefined && hit !== node.id ? hit : null;
}

export function buildTreeHierarchy(
  nodes: TrackrNode[],
  parentField: string,
  collapsedIds: ReadonlySet<number> = new Set(),
): TreeFlatRow[] {
  const byId = new Map<number, TrackrNode>();
  const byTitleLower = new Map<string, number>();
  for (const n of nodes) {
    byId.set(n.id, n);
    const key = n.title.trim().toLowerCase();
    if (key && !byTitleLower.has(key)) byTitleLower.set(key, n.id);
  }

  // Resolve parent within the visible collection set
  const parentOf = new Map<number, number | null>();
  for (const n of nodes) {
    let pid: number | null = null;
    if (parentField) {
      pid = resolvePropParentId(n, parentField, byId, byTitleLower);
    } else if (n.parent_id !== null && byId.has(n.parent_id) && n.parent_id !== n.id) {
      pid = n.parent_id;
    }
    parentOf.set(n.id, pid);
  }

  // Break cycles so every node is reachable from a root
  for (const n of nodes) {
    const seen = new Set<number>([n.id]);
    let cur = parentOf.get(n.id) ?? null;
    while (cur !== null) {
      if (seen.has(cur)) {
        parentOf.set(n.id, null);
        break;
      }
      seen.add(cur);
      cur = parentOf.get(cur) ?? null;
    }
  }

  const childrenOf = new Map<number | null, TrackrNode[]>();
  for (const n of nodes) {
    const pid = parentOf.get(n.id) ?? null;
    let list = childrenOf.get(pid);
    if (!list) {
      list = [];
      childrenOf.set(pid, list);
    }
    list.push(n);
  }

  const out: TreeFlatRow[] = [];
  const visit = (parentId: number | null, depth: number) => {
    const kids = childrenOf.get(parentId) ?? [];
    for (const node of kids) {
      const sub = childrenOf.get(node.id) ?? [];
      out.push({
        node,
        depth,
        parentId,
        hasChildren: sub.length > 0,
        childCount: sub.length,
      });
      if (sub.length > 0 && !collapsedIds.has(node.id)) {
        visit(node.id, depth + 1);
      }
    }
  };
  visit(null, 0);
  return out;
}

/* ============================================================================
 * 3. Collection-Scoped Relation Graph
 * ============================================================================ */

export interface CollectionGraphNode {
  node: TrackrNode;
  x: number;
  y: number;
  degree: number;
  colorKey: string;
}

export interface CollectionGraphEdge {
  sourceId: number;
  targetId: number;
  label: string;
  kind: "relation" | "wikilink" | "parent";
}

export interface CollectionGraphResult {
  nodes: CollectionGraphNode[];
  edges: CollectionGraphEdge[];
  width: number;
  height: number;
}

export interface GraphViewportBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Scales initial graph spawn radius with sqrt(N) so large vaults maintain O(1) density per spatial cell. */
export function computeGraphSpread(nodeCount: number): number {
  const count = Math.max(1, nodeCount);
  return Math.max(340, Math.sqrt(count) * 65);
}

/**
 * Spatial-hash repulsion cell size & cutoff radius matched to node count so each 3x3 cell
 * neighborhood holds O(1) nodes instead of collapsing to O(N^2) on large vaults.
 */
export function computeGraphSpatialCellSize(nodeCount: number): { cellSize: number; cutoffDist2: number } {
  const cutoff = nodeCount > 1500 ? 220 : 374;
  return { cellSize: cutoff, cutoffDist2: cutoff * cutoff };
}

export function computeGraphViewportBounds(
  camX: number,
  camY: number,
  camScale: number,
  w: number,
  h: number,
  padPx = 40,
): GraphViewportBounds {
  const safeScale = Math.max(0.05, camScale);
  const halfW = w / (2 * safeScale);
  const halfH = h / (2 * safeScale);
  const pad = padPx / safeScale + 20;
  return {
    minX: -camX - halfW - pad,
    maxX: -camX + halfW + pad,
    minY: -camY - halfH - pad,
    maxY: -camY + halfH + pad,
  };
}

export const GRAPH_CANVAS_NODE_THRESHOLD = 80;
export const GRAPH_CANVAS_EDGE_THRESHOLD = 200;

export function isNodeInViewport(x: number, y: number, r: number, bounds: GraphViewportBounds): boolean {
  return x + r >= bounds.minX && x - r <= bounds.maxX && y + r >= bounds.minY && y - r <= bounds.maxY;
}

export function isEdgeInViewport(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  bounds: GraphViewportBounds,
): boolean {
  if (ax < bounds.minX && bx < bounds.minX) return false;
  if (ax > bounds.maxX && bx > bounds.maxX) return false;
  if (ay < bounds.minY && by < bounds.minY) return false;
  if (ay > bounds.maxY && by > bounds.maxY) return false;
  return true;
}

/**
 * Zero-allocation open-addressed spatial hash grid backed by flat Int32Arrays.
 * Avoids per-frame `new Map` + bucket `Array` churn in force simulations and hit-testing.
 */
export class FlatSpatialGrid {
  private tableSize = 0;
  private mask = 0;
  private keys = new Int32Array(0);
  private heads = new Int32Array(0);
  private next = new Int32Array(0);
  private cellX = new Int32Array(0);
  private cellY = new Int32Array(0);
  private usedSlots = new Int32Array(0);
  private usedCount = 0;

  ensureCapacity(itemCount: number): void {
    const needed = Math.max(64, itemCount);
    let size = 256;
    while (size < needed * 4) size <<= 1;
    if (size > this.tableSize) {
      this.tableSize = size;
      this.mask = size - 1;
      this.keys = new Int32Array(size);
      this.heads = new Int32Array(size);
      this.heads.fill(-1);
      this.usedSlots = new Int32Array(size);
      this.usedCount = 0;
    }
    if (needed > this.next.length) {
      this.next = new Int32Array(needed);
      this.cellX = new Int32Array(needed);
      this.cellY = new Int32Array(needed);
    }
  }

  clear(): void {
    const heads = this.heads;
    const used = this.usedSlots;
    for (let i = 0; i < this.usedCount; i++) {
      heads[used[i]] = -1;
    }
    this.usedCount = 0;
  }

  dispose(): void {
    this.tableSize = 0;
    this.mask = 0;
    this.usedCount = 0;
    this.keys = new Int32Array(0);
    this.heads = new Int32Array(0);
    this.next = new Int32Array(0);
    this.cellX = new Int32Array(0);
    this.cellY = new Int32Array(0);
    this.usedSlots = new Int32Array(0);
  }

  private packKey(cx: number, cy: number): number {
    // 16-bit signed cell coords packed into 32-bit int (valid for coords in [-32768, 32767])
    return ((cx & 0xffff) << 16) | (cy & 0xffff);
  }

  private hashSlot(key: number): number {
    let h = Math.imul(key ^ (key >>> 16), 0x45d9f3b);
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
    return (h ^ (h >>> 16)) & this.mask;
  }

  insert(index: number, cx: number, cy: number): void {
    this.cellX[index] = cx;
    this.cellY[index] = cy;
    const key = this.packKey(cx, cy);
    const keys = this.keys;
    const heads = this.heads;
    const mask = this.mask;
    let slot = this.hashSlot(key);
    while (true) {
      const h = heads[slot];
      if (h === -1) {
        keys[slot] = key;
        heads[slot] = index;
        this.next[index] = -1;
        this.usedSlots[this.usedCount++] = slot;
        return;
      }
      if (keys[slot] === key) {
        this.next[index] = h;
        heads[slot] = index;
        return;
      }
      slot = (slot + 1) & mask;
    }
  }

  headOf(cx: number, cy: number): number {
    if (this.usedCount === 0) return -1;
    const key = this.packKey(cx, cy);
    const keys = this.keys;
    const heads = this.heads;
    const mask = this.mask;
    let slot = this.hashSlot(key);
    while (true) {
      const h = heads[slot];
      if (h === -1) return -1;
      if (keys[slot] === key) return h;
      slot = (slot + 1) & mask;
    }
  }

  nextOf(index: number): number {
    return this.next[index];
  }

  cellXOf(index: number): number {
    return this.cellX[index];
  }

  cellYOf(index: number): number {
    return this.cellY[index];
  }
}

export function buildCollectionGraph(opts: {
  nodes: TrackrNode[];
  edgeField?: string;
  colorField?: string;
  modelForm?: ModelForm;
  layout: GraphLayoutMode;
  labelOf: (n: TrackrNode, field: string) => string;
}): CollectionGraphResult {
  const { nodes, edgeField, colorField, modelForm, layout, labelOf } = opts;
  const scaleFactor = nodes.length > 80 ? Math.sqrt(nodes.length / 80) : 1;
  const width = Math.round(920 * scaleFactor);
  const height = Math.round(540 * scaleFactor);
  if (nodes.length === 0) return { nodes: [], edges: [], width, height };

  const byId = new Map<number, TrackrNode>();
  const byTitleLower = new Map<string, number>();
  for (const n of nodes) {
    byId.set(n.id, n);
    const k = n.title.trim().toLowerCase();
    if (k && !byTitleLower.has(k)) byTitleLower.set(k, n.id);
  }

  const relFields = new Set<string>();
  for (const f of modelForm?.fields ?? []) {
    if (relationTargetOf(f)) relFields.add(f.name);
  }

  const edges: CollectionGraphEdge[] = [];
  const edgeSeen = new Set<string>();
  const pushEdge = (
    sourceId: number,
    targetId: number,
    label: string,
    kind: CollectionGraphEdge["kind"],
  ) => {
    if (sourceId === targetId || !byId.has(sourceId) || !byId.has(targetId)) return;
    const key = `${sourceId}->${targetId}:${label}`;
    if (edgeSeen.has(key)) return;
    edgeSeen.add(key);
    edges.push({ sourceId, targetId, label, kind });
  };

  const extractPropTargets = (n: TrackrNode, field: string) => {
    const raw = n.props?.[field];
    if (raw === undefined || raw === null || raw === "") return;
    const vals = Array.isArray(raw)
      ? raw
      : typeof raw === "string"
        ? raw.split(/,\s*/)
        : [raw];
    for (const v of vals) {
      if (v === undefined || v === null || v === "") continue;
      const num = Number(v);
      if (Number.isFinite(num) && num > 0 && byId.has(num)) {
        pushEdge(n.id, num, field, "relation");
        continue;
      }
      const s = String(v).trim().replace(/^\[\[|\]\]$/g, "").split("|")[0].trim().toLowerCase();
      const tid = byTitleLower.get(s);
      if (tid !== undefined) pushEdge(n.id, tid, field, "relation");
    }
  };

  const wikiRe = /\[\[([^\]\n]+)\]\]/g;
  for (const n of nodes) {
    if (edgeField) {
      extractPropTargets(n, edgeField);
    } else {
      // Relation fields + any prop matching a title/id in the collection
      for (const f of relFields) extractPropTargets(n, f);
      for (const [k, raw] of Object.entries(n.props ?? {})) {
        if (k.startsWith("_") || relFields.has(k)) continue;
        if (typeof raw === "string" && raw.includes("[[")) {
          extractPropTargets(n, k);
        }
      }
      // Parent-child links within the collection
      if (n.parent_id !== null && byId.has(n.parent_id)) {
        pushEdge(n.parent_id, n.id, "parent", "parent");
      }
      // Wikilinks in body_md
      if (n.body_md) {
        wikiRe.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = wikiRe.exec(n.body_md)) !== null) {
          const ref = parseWikilinkRef(m[1]);
          const tid = ref.page ? byTitleLower.get(ref.page.trim().toLowerCase()) : undefined;
          if (tid !== undefined) pushEdge(n.id, tid, "links", "wikilink");
        }
      }
    }
  }

  const degreeMap = new Map<number, number>();
  for (const e of edges) {
    degreeMap.set(e.sourceId, (degreeMap.get(e.sourceId) ?? 0) + 1);
    degreeMap.set(e.targetId, (degreeMap.get(e.targetId) ?? 0) + 1);
  }

  const gNodes: CollectionGraphNode[] = nodes.map((n, i) => {
    const useSpiral = nodes.length > 30;
    const angle = useSpiral
      ? i * 2.399963229728653
      : (i / Math.max(1, nodes.length)) * Math.PI * 2;
    const radius = useSpiral
      ? Math.min(width, height) * 0.4 * Math.sqrt((i + 0.5) / nodes.length)
      : Math.min(width, height) * 0.34;
    const colorKey = colorField
      ? labelOf(n, colorField).trim() || "Unassigned"
      : n.models[0] || "page";
    return {
      node: n,
      x: width / 2 + Math.cos(angle) * radius,
      y: height / 2 + Math.sin(angle) * radius,
      degree: degreeMap.get(n.id) ?? 0,
      colorKey,
    };
  });

  if (layout === "hierarchy") {
    // Topological BFS layers from nodes with lowest in-degree
    const inDeg = new Map<number, number>();
    const outAdj = new Map<number, number[]>();
    for (const n of nodes) {
      inDeg.set(n.id, 0);
      outAdj.set(n.id, []);
    }
    for (const e of edges) {
      inDeg.set(e.targetId, (inDeg.get(e.targetId) ?? 0) + 1);
      outAdj.get(e.sourceId)?.push(e.targetId);
    }
    const levelOf = new Map<number, number>();
    const queue: number[] = [];
    for (const n of nodes) {
      if ((inDeg.get(n.id) ?? 0) === 0) {
        levelOf.set(n.id, 0);
        queue.push(n.id);
      }
    }
    if (queue.length === 0 && nodes.length > 0) {
      levelOf.set(nodes[0].id, 0);
      queue.push(nodes[0].id);
    }
    let qi = 0;
    while (qi < queue.length) {
      const cur = queue[qi++];
      const lvl = levelOf.get(cur) ?? 0;
      for (const nxt of outAdj.get(cur) ?? []) {
        if (!levelOf.has(nxt)) {
          levelOf.set(nxt, lvl + 1);
          queue.push(nxt);
        }
      }
    }
    for (const n of nodes) {
      if (!levelOf.has(n.id)) levelOf.set(n.id, 0);
    }
    const layers = new Map<number, CollectionGraphNode[]>();
    for (const gn of gNodes) {
      const l = levelOf.get(gn.node.id) ?? 0;
      let list = layers.get(l);
      if (!list) {
        list = [];
        layers.set(l, list);
      }
      list.push(gn);
    }
    const sortedLevels = Array.from(layers.keys()).sort((a, b) => a - b);
    const padX = 86;
    const padY = 66;
    const layerStep =
      sortedLevels.length > 1 ? (height - padY * 2) / (sortedLevels.length - 1) : 0;
    for (let li = 0; li < sortedLevels.length; li++) {
      const row = layers.get(sortedLevels[li]) ?? [];
      const y = sortedLevels.length === 1 ? height / 2 : padY + li * layerStep;
      const stepX = row.length > 1 ? (width - padX * 2) / (row.length - 1) : 0;
      for (let ri = 0; ri < row.length; ri++) {
        row[ri].x = row.length === 1 ? width / 2 : padX + ri * stepX;
        row[ri].y = y;
      }
    }
  } else {
    // Deterministic Fruchterman-Reingold style force layout
    const idxById = new Map<number, number>();
    gNodes.forEach((gn, idx) => idxById.set(gn.node.id, idx));
    const nCount = gNodes.length;
    const px = new Float64Array(nCount);
    const py = new Float64Array(nCount);
    for (let i = 0; i < nCount; i++) {
      px[i] = gNodes[i].x;
      py[i] = gNodes[i].y;
    }
    const vx = new Float64Array(nCount);
    const vy = new Float64Array(nCount);
    const kDist = Math.sqrt((width * height) / Math.max(1, nCount)) * 0.65;
    const kDist2 = kDist * kDist;
    const invKDist = 1 / (kDist * 1.8);
    const iters = nCount > 1500 ? 15 : nCount > 300 ? 25 : nCount > 80 ? 40 : 75;

    // Pre-index edge endpoints once instead of Map lookups inside every iteration
    const edgeSrc = new Int32Array(edges.length);
    const edgeTgt = new Int32Array(edges.length);
    let edgeCount = 0;
    for (let ei = 0; ei < edges.length; ei++) {
      const si = idxById.get(edges[ei].sourceId);
      const ti = idxById.get(edges[ei].targetId);
      if (si !== undefined && ti !== undefined) {
        edgeSrc[edgeCount] = si;
        edgeTgt[edgeCount] = ti;
        edgeCount++;
      }
    }

    const repulsePair = (i: number, j: number, maxDist2: number) => {
      let dx = px[i] - px[j];
      let dy = py[i] - py[j];
      const d2 = dx * dx + dy * dy;
      if (maxDist2 > 0 && d2 > maxDist2) return;
      let dist = Math.sqrt(d2);
      if (dist < 1) {
        dx = (i % 2 === 0 ? 1 : -1) * 1.5;
        dy = (j % 2 === 0 ? -1 : 1) * 1.5;
        dist = Math.hypot(dx, dy);
      }
      const scale = (kDist2 / (dist * dist)) * 0.25;
      const fx = dx * scale;
      const fy = dy * scale;
      vx[i] += fx;
      vy[i] += fy;
      vx[j] -= fx;
      vy[j] -= fy;
    };

    const useGrid = nCount > 160;
    const cellSize = Math.max(60, Math.min(220, kDist * 2.8));
    const invCell = 1 / cellSize;
    const maxDist2 = useGrid ? cellSize * cellSize : 0;
    const grid = useGrid ? new FlatSpatialGrid() : null;
    if (grid) grid.ensureCapacity(nCount);

    const halfW = width / 2;
    const halfH = height / 2;
    const maxX = width - 64;
    const maxY = height - 52;

    for (let iter = 0; iter < iters; iter++) {
      vx.fill(0);
      vy.fill(0);
      // Repulsion: zero-allocation spatial grid cell cutoff for larger graphs so it scales ~O(N).
      if (grid) {
        grid.clear();
        for (let i = 0; i < nCount; i++) {
          grid.insert(i, Math.floor(px[i] * invCell), Math.floor(py[i] * invCell));
        }
        for (let i = 0; i < nCount; i++) {
          const cx = grid.cellXOf(i);
          const cy = grid.cellYOf(i);
          for (let ox = -1; ox <= 1; ox++) {
            for (let oy = -1; oy <= 1; oy++) {
              let j = grid.headOf(cx + ox, cy + oy);
              while (j !== -1) {
                if (j > i) repulsePair(i, j, maxDist2);
                j = grid.nextOf(j);
              }
            }
          }
        }
      } else {
        for (let i = 0; i < nCount; i++) {
          for (let j = i + 1; j < nCount; j++) {
            repulsePair(i, j, 0);
          }
        }
      }
      // Edge spring attraction
      for (let ei = 0; ei < edgeCount; ei++) {
        const si = edgeSrc[ei];
        const ti = edgeTgt[ei];
        const dx = px[ti] - px[si];
        const dy = py[ti] - py[si];
        const dist = Math.max(1, Math.hypot(dx, dy));
        const scale = dist * invKDist * 0.14;
        const fx = dx * scale;
        const fy = dy * scale;
        vx[si] += fx;
        vy[si] += fy;
        vx[ti] -= fx;
        vy[ti] -= fy;
      }
      // Gentle center gravity + step clamp
      const temp = Math.max(2, 26 * (1 - iter / iters));
      for (let i = 0; i < nCount; i++) {
        const vxi = vx[i] + (halfW - px[i]) * 0.04;
        const vyi = vy[i] + (halfH - py[i]) * 0.04;
        const mag = Math.hypot(vxi, vyi);
        if (mag > 0.001) {
          const step = Math.min(mag, temp) / mag;
          const nx = px[i] + vxi * step;
          const ny = py[i] + vyi * step;
          px[i] = nx < 64 ? 64 : nx > maxX ? maxX : nx;
          py[i] = ny < 52 ? 52 : ny > maxY ? maxY : ny;
        }
      }
    }

    for (let i = 0; i < nCount; i++) {
      gNodes[i].x = px[i];
      gNodes[i].y = py[i];
    }
    grid?.dispose();
  }

  return { nodes: gNodes, edges, width, height };
}

/* ============================================================================
 * 4. Year Heatmap (52/53-Week Grid)
 * ============================================================================ */

export interface HeatmapDayCell {
  iso: string;
  inYear: boolean;
  weekIndex: number;
  dayOfWeek: number;
  value: number;
  level: 0 | 1 | 2 | 3 | 4;
  items: TrackrNode[];
}

export interface YearHeatmapResult {
  year: number;
  weeks: number;
  cells: HeatmapDayCell[];
  monthLabels: { month: string; weekIndex: number }[];
  totalEntries: number;
  activeDays: number;
  longestStreak: number;
  avgPerWeek: number;
  maxValue: number;
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function extractDatesForHeatmap(node: TrackrNode, dateField: string): string[] {
  if (dateField === "completed_dates") {
    const raw = node.props?.completed_dates;
    if (typeof raw !== "string" || !raw.trim()) return [];
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s));
  }
  if (dateField === "updated_at") {
    const day = isoDayPrefix(node.updated_at);
    return day ? [day] : [];
  }
  const raw = node.props?.[dateField];
  if (typeof raw !== "string" || !raw.trim()) return [];
  const range = parseDateRange(raw);
  if (range && range.start) {
    const startDt = parseIsoDay(range.start);
    const endDt = range.end ? parseIsoDay(range.end) : null;
    if (startDt && endDt && endDt >= startDt) {
      const days: string[] = [];
      let cur = startDt;
      let guard = 0;
      while (cur <= endDt && guard < 366) {
        days.push(isoDate(cur));
        cur = addDays(cur, 1);
        guard++;
      }
      return days;
    }
    return [range.start];
  }
  const single = isoDayPrefix(raw);
  return single ? [single] : [];
}

export function buildYearHeatmap(opts: {
  nodes: TrackrNode[];
  year: number;
  dateField: string;
  metric: "count" | "sum";
  valueField?: string;
  numberOf?: (n: TrackrNode, field: string) => number | undefined;
}): YearHeatmapResult {
  const { nodes, year, dateField, metric, valueField, numberOf } = opts;
  const jan1 = new Date(year, 0, 1);
  const dec31 = new Date(year, 11, 31);
  const gridStart = addDays(jan1, -jan1.getDay());
  const gridEnd = addDays(dec31, 6 - dec31.getDay());

  const dayItems = new Map<string, TrackrNode[]>();
  const dayValues = new Map<string, number>();

  for (const n of nodes) {
    const dates = extractDatesForHeatmap(n, dateField);
    const addVal =
      metric === "sum" && valueField && numberOf
        ? Math.max(0, numberOf(n, valueField) ?? 0)
        : 1;
    const seenNodeDates = new Set<string>();
    for (const d of dates) {
      if (!d.startsWith(`${year}-`) || seenNodeDates.has(d)) continue;
      seenNodeDates.add(d);
      let list = dayItems.get(d);
      if (!list) {
        list = [];
        dayItems.set(d, list);
      }
      list.push(n);
      dayValues.set(d, (dayValues.get(d) ?? 0) + addVal);
    }
  }

  let maxValue = 0;
  for (const v of dayValues.values()) {
    if (v > maxValue) maxValue = v;
  }

  const cells: HeatmapDayCell[] = [];
  const monthLabels: { month: string; weekIndex: number }[] = [];
  const seenMonths = new Set<number>();

  let cur = gridStart;
  let dayIdx = 0;
  let totalEntries = 0;
  let activeDays = 0;
  let longestStreak = 0;
  let curStreak = 0;

  while (cur <= gridEnd && dayIdx < 400) {
    const iso = isoDate(cur);
    const weekIndex = Math.floor(dayIdx / 7);
    const dayOfWeek = cur.getDay();
    const inYear = cur.getFullYear() === year;
    if (inYear && !seenMonths.has(cur.getMonth()) && (cur.getDate() <= 7 || dayOfWeek === 0)) {
      seenMonths.add(cur.getMonth());
      monthLabels.push({ month: SHORT_MONTHS[cur.getMonth()], weekIndex });
    }
    const items = inYear ? (dayItems.get(iso) ?? []) : [];
    const value = inYear ? (dayValues.get(iso) ?? 0) : 0;
    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (value > 0 && maxValue > 0) {
      const ratio = value / maxValue;
      level = ratio <= 0.25 ? 1 : ratio <= 0.5 ? 2 : ratio <= 0.75 ? 3 : 4;
    }
    if (inYear) {
      totalEntries += items.length;
      if (value > 0) {
        activeDays += 1;
        curStreak += 1;
        if (curStreak > longestStreak) longestStreak = curStreak;
      } else {
        curStreak = 0;
      }
    }
    cells.push({ iso, inYear, weekIndex, dayOfWeek, value, level, items });
    cur = addDays(cur, 1);
    dayIdx += 1;
  }

  const weeks = Math.ceil(cells.length / 7);
  const avgPerWeek = +(totalEntries / 52).toFixed(1);

  return {
    year,
    weeks,
    cells,
    monthLabels,
    totalEntries,
    activeDays,
    longestStreak,
    avgPerWeek,
    maxValue,
  };
}

/* ============================================================================
 * 5. Atlas / Pin Map (with Zoom Level of Detail)
 * ============================================================================ */

export type AtlasLodTier = 1 | 2 | 3;

export interface AtlasPin {
  node: TrackrNode;
  /** 0..100 percentage horizontal coordinate on map canvas. */
  xPct: number;
  /** 0..100 percentage vertical coordinate on map canvas. */
  yPct: number;
  colorKey: string;
  /** Visual prominence tier: 1 = Macro/Major, 2 = Regional/Mid, 3 = Local/Detail. */
  lodTier: AtlasLodTier;
  /** Minimum map zoom factor at which this pin appears when LOD is active. */
  minZoom: number;
  /** Human-friendly label for the pin's detail tier. */
  lodLabel: string;
}

const ATLAS_LOD_FIELD_PATTERNS = [
  /^map_lod$/i,
  /^lod$/i,
  /^min_zoom$/i,
  /^zoom$/i,
  /^map_tier$/i,
  /^tier$/i,
  /^detail_level$/i,
  /^scale$/i,
  /^importance$/i,
  /^level$/i,
];

export function detectDefaultAtlasLodField(columns: readonly string[]): string {
  for (const re of ATLAS_LOD_FIELD_PATTERNS) {
    const hit = columns.find((c) => c !== "page" && re.test(c));
    if (hit) return hit;
  }
  return "";
}

const LOD_TIER_1_WORDS = new Set([
  "1", "major", "macro", "world", "continent", "kingdom", "realm", "region",
  "capital", "high", "primary", "p1", "milestone", "overview", "top",
]);
const LOD_TIER_2_WORDS = new Set([
  "2", "mid", "medium", "regional", "city", "town", "landmark", "standard",
  "secondary", "p2", "area", "district", "zone",
]);
const LOD_TIER_3_WORDS = new Set([
  "3", "detail", "local", "minor", "low", "village", "poi", "room",
  "street", "note", "p3", "secret", "fine", "micro", "sub",
]);

/**
 * Parse a pin's Level-of-Detail value into a tier (1..3) and minimum zoom threshold.
 * Supports:
 * - Named tiers (Major / Mid / Detail, World / City / POI, High / Medium / Low, etc.)
 * - Integer tiers 1 / 2 / 3 / 4
 * - Explicit zoom numbers (e.g. "1.5", "2.2x", "180%")
 */
export function parseAtlasLod(raw: unknown): { lodTier: AtlasLodTier; minZoom: number; lodLabel: string } {
  if (raw === undefined || raw === null || raw === "") {
    return { lodTier: 1, minZoom: 0.5, lodLabel: "Major" };
  }
  const str = String(raw).trim();
  if (!str) return { lodTier: 1, minZoom: 0.5, lodLabel: "Major" };
  const low = str.toLowerCase();

  // Percentage zoom like "150%" or "220%"
  const pctMatch = low.match(/^(\d+(?:\.\d+)?)%$/);
  if (pctMatch) {
    const z = Math.max(0.5, Math.min(6, Number(pctMatch[1]) / 100));
    const tier: AtlasLodTier = z <= 1.05 ? 1 : z < 2.0 ? 2 : 3;
    return { lodTier: tier, minZoom: +z.toFixed(2), lodLabel: `${Math.round(z * 100)}%+` };
  }

  // Explicit zoom suffix like "1.5x" or "2.5x"
  const xMatch = low.match(/^(\d+(?:\.\d+)?)x$/);
  if (xMatch) {
    const z = Math.max(0.5, Math.min(6, Number(xMatch[1])));
    const tier: AtlasLodTier = z <= 1.05 ? 1 : z < 2.0 ? 2 : 3;
    return { lodTier: tier, minZoom: +z.toFixed(2), lodLabel: `${z}x+` };
  }

  if (LOD_TIER_1_WORDS.has(low)) return { lodTier: 1, minZoom: 0.5, lodLabel: "Major" };
  if (LOD_TIER_2_WORDS.has(low)) return { lodTier: 2, minZoom: 1.35, lodLabel: "Mid" };
  if (LOD_TIER_3_WORDS.has(low)) return { lodTier: 3, minZoom: 2.1, lodLabel: "Detail" };

  // Plain decimal or number (e.g. 1.6 -> minZoom 1.6; 4 -> deep detail 3.0)
  const num = Number(low);
  if (Number.isFinite(num) && num > 0) {
    if (Number.isInteger(num) && num >= 4 && num <= 6) {
      return { lodTier: 3, minZoom: 3.0, lodLabel: "Detail" };
    }
    const z = Math.max(0.5, Math.min(6, num));
    const tier: AtlasLodTier = z <= 1.05 ? 1 : z < 2.0 ? 2 : 3;
    return { lodTier: tier, minZoom: +z.toFixed(2), lodLabel: `${Math.round(z * 100)}%+` };
  }

  return { lodTier: 1, minZoom: 0.5, lodLabel: "Major" };
}

export function atlasPinVisibleAtZoom(pin: Pick<AtlasPin, "minZoom">, zoom: number, lodEnabled: boolean): boolean {
  if (!lodEnabled) return true;
  return zoom + 0.01 >= pin.minZoom;
}

export function parseAtlasCoord(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(String(raw).trim().replace(/%$/, ""));
  if (!Number.isFinite(n)) return null;
  return Math.max(1, Math.min(99, n));
}

export function resolveAtlasPins(opts: {
  nodes: TrackrNode[];
  xField: string;
  yField: string;
  colorField?: string;
  lodField?: string;
  labelOf: (n: TrackrNode, field: string) => string;
}): { placed: AtlasPin[]; unplaced: TrackrNode[] } {
  const placed: AtlasPin[] = [];
  const unplaced: TrackrNode[] = [];
  for (const n of opts.nodes) {
    const x = parseAtlasCoord(n.props?.[opts.xField]);
    const y = parseAtlasCoord(n.props?.[opts.yField]);
    if (x !== null && y !== null) {
      const colorKey = opts.colorField
        ? opts.labelOf(n, opts.colorField).trim() || "Unassigned"
        : n.models[0] || "page";
      const lodRaw = opts.lodField ? (n.props?.[opts.lodField] ?? opts.labelOf(n, opts.lodField)) : undefined;
      const lod = parseAtlasLod(lodRaw);
      placed.push({
        node: n,
        xPct: x,
        yPct: y,
        colorKey,
        lodTier: lod.lodTier,
        minZoom: lod.minZoom,
        lodLabel: lod.lodLabel,
      });
    } else {
      unplaced.push(n);
    }
  }
  return { placed, unplaced };
}

/* ============================================================================
 * 6. Lightbox / Media Strip
 * ============================================================================ */

export interface LightboxMediaItem {
  node: TrackrNode;
  cover: ResolvedCover | null;
}

export function resolveLightboxMedia(
  nodes: TrackrNode[],
  imageField: string | undefined,
  blobBaseUrl?: string,
): LightboxMediaItem[] {
  return nodes.map((node) => {
    let cover: ResolvedCover | null = null;
    if (imageField) {
      cover = resolveCoverValue(node.props?.[imageField], blobBaseUrl);
    }
    if (!cover) {
      cover = resolveCardThumbnail(node, blobBaseUrl);
    }
    return { node, cover };
  });
}
