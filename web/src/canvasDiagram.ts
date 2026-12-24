import type { TrackrNode } from "./api";
import { explicitView } from "./pageView";
import { splitCanvasBody } from "./canvasBody";

export { joinCanvasBody, splitCanvasBody } from "./canvasBody";

export type CanvasSide = "top" | "right" | "bottom" | "left";
type CanvasEnd = "none" | "arrow";
type CanvasNodeType = "text" | "file" | "link" | "group";
export type CanvasEdgeLineStyle = "solid" | "dashed" | "dotted";
export type CanvasEdgeRouteStyle = "curved" | "straight" | "orthogonal";
export type CanvasGroupFillStyle = "tinted" | "outline" | "solid";

export interface CanvasNode {
  id: string;
  type: CanvasNodeType;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  /** For type === "text" */
  text?: string;
  /** For type === "file" */
  file?: string;
  subpath?: string;
  /** For type === "link" */
  url?: string;
  /** For type === "group" */
  label?: string;
  background?: string;
  backgroundStyle?: "cover" | "ratio" | "repeat";
  collapsed?: boolean;
  expandedHeight?: number;
  fillStyle?: CanvasGroupFillStyle;
}

export interface CanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: CanvasSide;
  fromEnd?: CanvasEnd;
  toNode: string;
  toSide?: CanvasSide;
  toEnd?: CanvasEnd;
  color?: string;
  label?: string;
  lineStyle?: CanvasEdgeLineStyle;
  routeStyle?: CanvasEdgeRouteStyle;
  strokeWidth?: 1 | 2 | 3;
}

export interface CanvasDocument {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

interface CanvasBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
}

interface CanvasColorPreset {
  id: string;
  name: string;
  hex: string;
  stroke: string;
  bg: string;
  border: string;
}

/** Obsidian / JSON Canvas 1.0 color presets (1..6). */
export const CANVAS_COLOR_PRESETS: CanvasColorPreset[] = [
  {
    id: "1",
    name: "Red",
    hex: "#e05252",
    stroke: "#e05252",
    bg: "rgba(224, 82, 82, 0.11)",
    border: "rgba(224, 82, 82, 0.55)",
  },
  {
    id: "2",
    name: "Orange",
    hex: "#e08b3e",
    stroke: "#e08b3e",
    bg: "rgba(224, 139, 62, 0.11)",
    border: "rgba(224, 139, 62, 0.55)",
  },
  {
    id: "3",
    name: "Yellow",
    hex: "#d6b53a",
    stroke: "#d6b53a",
    bg: "rgba(214, 181, 58, 0.11)",
    border: "rgba(214, 181, 58, 0.55)",
  },
  {
    id: "4",
    name: "Green",
    hex: "#4aa96c",
    stroke: "#4aa96c",
    bg: "rgba(74, 169, 108, 0.11)",
    border: "rgba(74, 169, 108, 0.55)",
  },
  {
    id: "5",
    name: "Cyan",
    hex: "#3da6b8",
    stroke: "#3da6b8",
    bg: "rgba(61, 166, 184, 0.11)",
    border: "rgba(61, 166, 184, 0.55)",
  },
  {
    id: "6",
    name: "Purple",
    hex: "#9b6fe0",
    stroke: "#9b6fe0",
    bg: "rgba(155, 111, 224, 0.12)",
    border: "rgba(155, 111, 224, 0.55)",
  },
];

const COLOR_PRESET_BY_ID = new Map(CANVAS_COLOR_PRESETS.map((c) => [c.id, c]));

export function resolveCanvasColor(color?: string): {
  stroke: string;
  bg: string;
  border: string;
} | null {
  if (!color) return null;
  const trimmed = color.trim();
  if (!trimmed) return null;
  const preset = COLOR_PRESET_BY_ID.get(trimmed);
  if (preset) {
    return { stroke: preset.stroke, bg: preset.bg, border: preset.border };
  }
  if (/^#[0-9a-f]{3,8}$/i.test(trimmed)) {
    return {
      stroke: trimmed,
      bg: `color-mix(in srgb, ${trimmed} 12%, transparent)`,
      border: `color-mix(in srgb, ${trimmed} 55%, transparent)`,
    };
  }
  return null;
}

/** Returns true if a Trackr node is an Obsidian-style Canvas diagram page. */
export function isCanvasPageNode(node: Partial<Pick<TrackrNode, "props" | "view_mode">> | null | undefined): boolean {
  return explicitView(node) === "canvas";
}

export function generateCanvasId(): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 8; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

const VALID_SIDES = new Set<CanvasSide>(["top", "right", "bottom", "left"]);
const VALID_ENDS = new Set<CanvasEnd>(["none", "arrow"]);
const VALID_TYPES = new Set<CanvasNodeType>(["text", "file", "link", "group"]);

/** Parse a JSON Canvas 1.0 string, or a canvas page's body, into a normalized CanvasDocument. */
export function parseCanvasDocument(raw: string): CanvasDocument {
  if (!raw || !raw.trim()) return { nodes: [], edges: [] };
  try {
    const parsed = JSON.parse(splitCanvasBody(raw).diagram) as { nodes?: unknown[]; edges?: unknown[] };
    if (!parsed || typeof parsed !== "object") return { nodes: [], edges: [] };

    const rawNodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
    const nodes: CanvasNode[] = [];
    const seenIds = new Set<string>();

    for (const item of rawNodes) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      const id = typeof r.id === "string" && r.id.trim() ? r.id.trim() : generateCanvasId();
      if (seenIds.has(id)) continue;
      seenIds.add(id);

      const rawType = typeof r.type === "string" ? r.type : "";
      const type: CanvasNodeType = VALID_TYPES.has(rawType as CanvasNodeType)
        ? (rawType as CanvasNodeType)
        : typeof r.file === "string"
          ? "file"
          : typeof r.url === "string"
            ? "link"
            : "text";

      const x = typeof r.x === "number" && Number.isFinite(r.x) ? r.x : 0;
      const y = typeof r.y === "number" && Number.isFinite(r.y) ? r.y : 0;
      const width =
        typeof r.width === "number" && Number.isFinite(r.width) && r.width > 20
          ? r.width
          : type === "group"
            ? 420
            : 250;
      const height =
        typeof r.height === "number" && Number.isFinite(r.height) && r.height > 20
          ? r.height
          : type === "group"
            ? 300
            : 140;

      const node: CanvasNode = { id, type, x, y, width, height };
      if (typeof r.color === "string" && r.color.trim()) node.color = r.color.trim();

      if (type === "text") {
        node.text = typeof r.text === "string" ? r.text : "";
      } else if (type === "file") {
        node.file = typeof r.file === "string" ? r.file : "";
        if (typeof r.subpath === "string" && r.subpath) node.subpath = r.subpath;
      } else if (type === "link") {
        node.url = typeof r.url === "string" ? r.url : "";
      } else if (type === "group") {
        if (typeof r.label === "string") node.label = r.label;
        if (typeof r.background === "string" && r.background) node.background = r.background;
        if (
          r.backgroundStyle === "cover" ||
          r.backgroundStyle === "ratio" ||
          r.backgroundStyle === "repeat"
        ) {
          node.backgroundStyle = r.backgroundStyle;
        }
        if (r.collapsed === true) node.collapsed = true;
        if (typeof r.expandedHeight === "number" && Number.isFinite(r.expandedHeight) && r.expandedHeight > 40) {
          node.expandedHeight = Math.round(r.expandedHeight);
        }
        if (r.fillStyle === "tinted" || r.fillStyle === "outline" || r.fillStyle === "solid") {
          node.fillStyle = r.fillStyle;
        }
      }
      nodes.push(node);
    }

    const rawEdges = Array.isArray(parsed.edges) ? parsed.edges : [];
    const edges: CanvasEdge[] = [];
    const seenEdgeIds = new Set<string>();
    for (const item of rawEdges) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      const fromNode = typeof r.fromNode === "string" ? r.fromNode : "";
      const toNode = typeof r.toNode === "string" ? r.toNode : "";
      if (!fromNode || !toNode || !seenIds.has(fromNode) || !seenIds.has(toNode)) continue;
      const id = typeof r.id === "string" && r.id.trim() ? r.id.trim() : generateCanvasId();
      if (seenEdgeIds.has(id)) continue;
      seenEdgeIds.add(id);

      const edge: CanvasEdge = { id, fromNode, toNode };
      if (typeof r.fromSide === "string" && VALID_SIDES.has(r.fromSide as CanvasSide)) {
        edge.fromSide = r.fromSide as CanvasSide;
      }
      if (typeof r.toSide === "string" && VALID_SIDES.has(r.toSide as CanvasSide)) {
        edge.toSide = r.toSide as CanvasSide;
      }
      if (typeof r.fromEnd === "string" && VALID_ENDS.has(r.fromEnd as CanvasEnd)) {
        edge.fromEnd = r.fromEnd as CanvasEnd;
      }
      if (typeof r.toEnd === "string" && VALID_ENDS.has(r.toEnd as CanvasEnd)) {
        edge.toEnd = r.toEnd as CanvasEnd;
      }
      if (typeof r.color === "string" && r.color.trim()) edge.color = r.color.trim();
      if (typeof r.label === "string" && r.label.length > 0) edge.label = r.label;
      if (r.lineStyle === "solid" || r.lineStyle === "dashed" || r.lineStyle === "dotted") {
        edge.lineStyle = r.lineStyle;
      }
      if (r.routeStyle === "curved" || r.routeStyle === "straight" || r.routeStyle === "orthogonal") {
        edge.routeStyle = r.routeStyle;
      }
      if (r.strokeWidth === 1 || r.strokeWidth === 2 || r.strokeWidth === 3) {
        edge.strokeWidth = r.strokeWidth;
      }
      edges.push(edge);
    }

    return { nodes, edges };
  } catch {
    return { nodes: [], edges: [] };
  }
}

/** Serialize a CanvasDocument to Obsidian-compatible JSON Canvas 1.0 format. */
export function serializeCanvasDocument(doc: CanvasDocument): string {
  const cleanNodes = doc.nodes.map((n) => {
    const out: Record<string, unknown> = {
      id: n.id,
      type: n.type,
    };
    if (n.type === "text") out.text = n.text ?? "";
    else if (n.type === "file") {
      out.file = n.file ?? "";
      if (n.subpath) out.subpath = n.subpath;
    } else if (n.type === "link") {
      out.url = n.url ?? "";
    } else if (n.type === "group") {
      if (n.label) out.label = n.label;
      if (n.background) out.background = n.background;
      if (n.backgroundStyle) out.backgroundStyle = n.backgroundStyle;
      if (n.collapsed) out.collapsed = true;
      if (n.expandedHeight) out.expandedHeight = Math.round(n.expandedHeight);
      if (n.fillStyle && n.fillStyle !== "tinted") out.fillStyle = n.fillStyle;
    }
    out.x = Math.round(n.x);
    out.y = Math.round(n.y);
    out.width = Math.round(n.width);
    out.height = Math.round(n.height);
    if (n.color) out.color = n.color;
    return out;
  });

  const cleanEdges = doc.edges.map((e) => {
    const out: Record<string, unknown> = {
      id: e.id,
      fromNode: e.fromNode,
    };
    if (e.fromSide) out.fromSide = e.fromSide;
    if (e.fromEnd) out.fromEnd = e.fromEnd;
    out.toNode = e.toNode;
    if (e.toSide) out.toSide = e.toSide;
    if (e.toEnd) out.toEnd = e.toEnd;
    if (e.color) out.color = e.color;
    if (e.label) out.label = e.label;
    if (e.lineStyle && e.lineStyle !== "solid") out.lineStyle = e.lineStyle;
    if (e.routeStyle && e.routeStyle !== "curved") out.routeStyle = e.routeStyle;
    if (e.strokeWidth && e.strokeWidth !== 2) out.strokeWidth = e.strokeWidth;
    return out;
  });

  return JSON.stringify({ nodes: cleanNodes, edges: cleanEdges }, null, "\t");
}

export function emptyCanvasJson(): string {
  return serializeCanvasDocument({ nodes: [], edges: [] });
}

export function computeCanvasBounds(nodes: CanvasNode[]): CanvasBounds | null {
  if (nodes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.width > maxX) maxX = n.x + n.width;
    if (n.y + n.height > maxY) maxY = n.y + n.height;
  }
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  return {
    minX,
    minY,
    maxX,
    maxY,
    width,
    height,
    cx: minX + width / 2,
    cy: minY + height / 2,
  };
}

export function anchorPointForSide(
  node: Pick<CanvasNode, "x" | "y" | "width" | "height">,
  side: CanvasSide,
): { x: number; y: number } {
  switch (side) {
    case "top":
      return { x: node.x + node.width / 2, y: node.y };
    case "bottom":
      return { x: node.x + node.width / 2, y: node.y + node.height };
    case "left":
      return { x: node.x, y: node.y + node.height / 2 };
    case "right":
      return { x: node.x + node.width, y: node.y + node.height / 2 };
  }
}

function sideNormal(side: CanvasSide): { dx: number; dy: number } {
  switch (side) {
    case "top":
      return { dx: 0, dy: -1 };
    case "bottom":
      return { dx: 0, dy: 1 };
    case "left":
      return { dx: -1, dy: 0 };
    case "right":
      return { dx: 1, dy: 0 };
  }
}

export function bestSidesForEdge(
  from: Pick<CanvasNode, "x" | "y" | "width" | "height">,
  to: Pick<CanvasNode, "x" | "y" | "width" | "height">,
): { fromSide: CanvasSide; toSide: CanvasSide } {
  const fcx = from.x + from.width / 2;
  const fcy = from.y + from.height / 2;
  const tcx = to.x + to.width / 2;
  const tcy = to.y + to.height / 2;
  const dx = tcx - fcx;
  const dy = tcy - fcy;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { fromSide: "right", toSide: "left" }
      : { fromSide: "left", toSide: "right" };
  }
  return dy >= 0
    ? { fromSide: "bottom", toSide: "top" }
    : { fromSide: "top", toSide: "bottom" };
}

export function nearestSideForPoint(
  node: Pick<CanvasNode, "x" | "y" | "width" | "height">,
  px: number,
  py: number,
): CanvasSide {
  const sides: CanvasSide[] = ["top", "right", "bottom", "left"];
  let best: CanvasSide = "top";
  let bestDist = Infinity;
  for (const s of sides) {
    const pt = anchorPointForSide(node, s);
    const d = Math.hypot(px - pt.x, py - pt.y);
    if (d < bestDist) {
      bestDist = d;
      best = s;
    }
  }
  return best;
}

interface EdgeCurveGeometry {
  path: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  mx: number;
  my: number;
  /** Angle (radians) entering target endpoint (x2, y2) for drawing arrow tip. */
  toAngle: number;
  /** Angle (radians) entering start endpoint (x1, y1) for optional fromEnd arrow. */
  fromAngle: number;
}

/** Compute a styled connector path (curved Bezier, straight, or orthogonal elbow) between two anchors. */
export function computeEdgeCurve(
  p1: { x: number; y: number },
  fromSide: CanvasSide,
  p2: { x: number; y: number },
  toSide: CanvasSide,
  routeStyle: CanvasEdgeRouteStyle = "curved",
): EdgeCurveGeometry {
  if (routeStyle === "straight") {
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2;
    const toAngle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    const fromAngle = Math.atan2(p1.y - p2.y, p1.x - p2.x);
    const path = `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    return { path, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, mx, my, toAngle, fromAngle };
  }

  if (routeStyle === "orthogonal") {
    const n1 = sideNormal(fromSide);
    const n2 = sideNormal(toSide);
    const stub = 26;
    const s1 = { x: p1.x + n1.dx * stub, y: p1.y + n1.dy * stub };
    const s2 = { x: p2.x + n2.dx * stub, y: p2.y + n2.dy * stub };
    const horizStart = fromSide === "left" || fromSide === "right";
    const midX = (s1.x + s2.x) / 2;
    const midY = (s1.y + s2.y) / 2;
    const pts = horizStart
      ? [p1, s1, { x: midX, y: s1.y }, { x: midX, y: s2.y }, s2, p2]
      : [p1, s1, { x: s1.x, y: midY }, { x: s2.x, y: midY }, s2, p2];
    const path = pts
      .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(" ");
    const toAngle = Math.atan2(p2.y - s2.y, p2.x - s2.x);
    const fromAngle = Math.atan2(p1.y - s1.y, p1.x - s1.x);
    return { path, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, mx: midX, my: midY, toAngle, fromAngle };
  }

  const n1 = sideNormal(fromSide);
  const n2 = sideNormal(toSide);
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const handle = Math.max(48, Math.min(240, dist * 0.42));

  const c1x = p1.x + n1.dx * handle;
  const c1y = p1.y + n1.dy * handle;
  const c2x = p2.x + n2.dx * handle;
  const c2y = p2.y + n2.dy * handle;

  // Midpoint at t = 0.5 on cubic Bezier
  const mx = 0.125 * p1.x + 0.375 * c1x + 0.375 * c2x + 0.125 * p2.x;
  const my = 0.125 * p1.y + 0.375 * c1y + 0.375 * c2y + 0.125 * p2.y;

  const toAngle = Math.atan2(p2.y - c2y, p2.x - c2x);
  const fromAngle = Math.atan2(p1.y - c1y, p1.x - c1x);

  const path = `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  return { path, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, mx, my, toAngle, fromAngle };
}

/** The curve an edge draws between its two cards; unset sides face each other. */
export function edgeCurveBetween(
  edge: Pick<CanvasEdge, "fromSide" | "toSide" | "routeStyle">,
  from: Pick<CanvasNode, "x" | "y" | "width" | "height">,
  to: Pick<CanvasNode, "x" | "y" | "width" | "height">,
): EdgeCurveGeometry {
  const auto = bestSidesForEdge(from, to);
  const fs = edge.fromSide ?? auto.fromSide;
  const ts = edge.toSide ?? auto.toSide;
  return computeEdgeCurve(
    anchorPointForSide(from, fs),
    fs,
    anchorPointForSide(to, ts),
    ts,
    edge.routeStyle ?? "curved",
  );
}

/** Compute SVG polygon points for a crisp arrowhead at (tipX, tipY) pointing along `angle`. */
export function arrowHeadPoints(
  tipX: number,
  tipY: number,
  angle: number,
  length = 11,
  halfWidth = 5,
): string {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const bx = tipX - cos * length;
  const by = tipY - sin * length;
  const lx = bx - sin * halfWidth;
  const ly = by + cos * halfWidth;
  const rx = bx + sin * halfWidth;
  const ry = by - cos * halfWidth;
  return `${tipX.toFixed(1)},${tipY.toFixed(1)} ${lx.toFixed(1)},${ly.toFixed(1)} ${rx.toFixed(1)},${ry.toFixed(1)}`;
}

/** Return IDs of non-group nodes whose center lies inside a group frame (using expandedHeight if collapsed). */
export function cardsInsideGroup(group: CanvasNode, allNodes: CanvasNode[]): string[] {
  if (group.type !== "group") return [];
  const effectiveH = group.collapsed && group.expandedHeight ? group.expandedHeight : group.height;
  const out: string[] = [];
  for (const n of allNodes) {
    if (n.id === group.id) continue;
    const cx = n.x + n.width / 2;
    const cy = n.y + n.height / 2;
    if (
      cx >= group.x &&
      cx <= group.x + group.width &&
      cy >= group.y &&
      cy <= group.y + effectiveH
    ) {
      out.push(n.id);
    }
  }
  return out;
}

/** Clean display name for a `file` card path (e.g. "Folder/Outpost 5.md" -> "Outpost 5"). */
export function canvasFileDisplayTitle(filePath: string): string {
  const leaf = (filePath || "").split("/").pop() || filePath || "Untitled";
  return leaf.replace(/\.(md|markdown|canvas)$/i, "").trim() || "Untitled";
}

/** Trigger a `.canvas` JSON download in the browser. */
export function downloadCanvasFile(title: string, doc: CanvasDocument): void {
  const json = serializeCanvasDocument(doc);
  const safe = (title || "diagram").replace(/[\\/:*?"<>|]+/g, "_").trim() || "diagram";
  void import("./exporting").then(({ downloadFile }) => {
    downloadFile(`${safe}.canvas`, json, "application/json;charset=utf-8");
  });
}
