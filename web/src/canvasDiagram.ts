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
export type CanvasCardStyle = "card" | "label";
export type CanvasLayoutMode = "tree" | "flow" | "grid";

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
  /** Optional visual presentation for text nodes ("label" = borderless floating text). */
  cardStyle?: CanvasCardStyle;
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
        if (r.cardStyle === "card" || r.cardStyle === "label") {
          node.cardStyle = r.cardStyle;
        }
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
    if (n.type === "text") {
      out.text = n.text ?? "";
      if (n.cardStyle === "label") out.cardStyle = "label";
    } else if (n.type === "file") {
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

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|avif)(?:[?#].*)?$/i;

/** Returns true if a file card path or URL points to an image asset. */
export function isCanvasImagePath(path: string): boolean {
  const clean = (path || "").trim();
  if (!clean) return false;
  return IMAGE_EXT_RE.test(clean) || /^data:image\//i.test(clean);
}

/** Extract a `#Heading` section from Markdown when a JSON Canvas `file` card specifies `subpath`. */
export function extractMarkdownSubpath(md: string, subpath?: string): string {
  const raw = md ?? "";
  if (!subpath || !raw.trim()) return raw;
  const target = subpath.replace(/^#+\s*/, "").trim().toLowerCase();
  if (!target) return raw;
  const slugify = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\w\s-]/g, "")
      .trim()
      .replace(/\s+/g, "-");
  const targetSlug = slugify(target);
  const lines = raw.split(/\r?\n/);
  let start = -1;
  let startLevel = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,6})\s+(.*)$/);
    if (!m) continue;
    const headingText = m[2].trim();
    if (
      headingText.toLowerCase() === target ||
      slugify(headingText) === targetSlug
    ) {
      start = i;
      startLevel = m[1].length;
      break;
    }
  }
  if (start < 0) return raw;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,6})\s+/);
    if (m && m[1].length <= startLevel) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n").trim();
}

/** Toggle a `- [ ]` / `- [x]` checkbox at 0-based line index inside a card's Markdown text. */
export function toggleMarkdownTaskLine(text: string, lineIndex: number): string {
  const lines = (text || "").split(/\r?\n/);
  if (lineIndex < 0 || lineIndex >= lines.length) return text;
  const line = lines[lineIndex];
  const toggled = line.replace(/^(\s*[-*]\s+\[)([ xX])(\]\s+.*)$/, (_, pre, mark, post) => {
    return `${pre}${mark.toLowerCase() === "x" ? " " : "x"}${post}`;
  });
  if (toggled === line) return text;
  lines[lineIndex] = toggled;
  return lines.join("\n");
}

const CANVAS_WIKILINK_RE = /\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|[^\]\n]+)?\]\]/g;

/**
 * Extract human-readable text from a canvas page (prose + cards + groups + edge labels)
 * so global search indexes meaningful content instead of raw JSON keys or hex colors.
 */
export function extractCanvasSearchableText(rawBody: string): string {
  if (!rawBody || !rawBody.trim()) return "";
  const { prose, diagram } = splitCanvasBody(rawBody);
  const parts: string[] = [];
  if (prose.trim()) parts.push(prose.trim());
  if (diagram.trim()) {
    const doc = parseCanvasDocument(diagram);
    for (const n of doc.nodes) {
      if (n.type === "text" && n.text?.trim()) parts.push(n.text.trim());
      else if (n.type === "file" && n.file?.trim()) {
        const title = canvasFileDisplayTitle(n.file);
        parts.push(n.subpath ? `${title} ${n.subpath}` : title);
      } else if (n.type === "group" && n.label?.trim()) {
        parts.push(n.label.trim());
      } else if (n.type === "link" && n.url?.trim()) {
        parts.push(n.url.trim());
      }
    }
    for (const e of doc.edges) {
      if (e.label?.trim()) parts.push(e.label.trim());
    }
  }
  return parts.join("\n");
}

/**
 * Extract all vault page titles referenced by a canvas page:
 * linked `file` cards (excluding images) + `[[wikilinks]]` inside text cards and prose.
 */
export function extractCanvasLinkedTitles(rawBody: string): string[] {
  if (!rawBody || !rawBody.trim()) return [];
  const { prose, diagram } = splitCanvasBody(rawBody);
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    const low = clean.toLowerCase();
    if (!seen.has(low)) {
      seen.add(low);
      out.push(clean);
    }
  };
  const scanWikilinks = (text: string) => {
    if (!text || !text.includes("[[")) return;
    CANVAS_WIKILINK_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = CANVAS_WIKILINK_RE.exec(text)) !== null) {
      const target = m[1].trim();
      if (target && !isCanvasImagePath(target)) push(target);
    }
  };
  scanWikilinks(prose);
  if (diagram.trim()) {
    const doc = parseCanvasDocument(diagram);
    for (const n of doc.nodes) {
      if (n.type === "file" && n.file?.trim() && !isCanvasImagePath(n.file)) {
        push(canvasFileDisplayTitle(n.file));
      } else if (n.type === "text" && n.text) {
        scanWikilinks(n.text);
      }
    }
  }
  return out;
}

export interface SnapGuide {
  axis: "x" | "y";
  pos: number;
  start: number;
  end: number;
}

/**
 * Compute live Figma/Obsidian-style alignment snap adjustment + visual guide lines
 * while dragging a selection box relative to stationary nodes.
 */
export function computeSmartSnap(
  movingBounds: { minX: number; minY: number; maxX: number; maxY: number },
  staticNodes: CanvasNode[],
  threshold = 8,
): { dx: number; dy: number; guides: SnapGuide[] } {
  const mCx = (movingBounds.minX + movingBounds.maxX) / 2;
  const mCy = (movingBounds.minY + movingBounds.maxY) / 2;
  const mXs = [movingBounds.minX, mCx, movingBounds.maxX];
  const mYs = [movingBounds.minY, mCy, movingBounds.maxY];

  let bestDx = 0;
  let bestDistX = threshold + 1;
  let snapXVal: number | null = null;

  let bestDy = 0;
  let bestDistY = threshold + 1;
  let snapYVal: number | null = null;

  for (const n of staticNodes) {
    const sXs = [n.x, n.x + n.width / 2, n.x + n.width];
    for (const mx of mXs) {
      for (const sx of sXs) {
        const d = Math.abs(sx - mx);
        if (d < bestDistX) {
          bestDistX = d;
          bestDx = sx - mx;
          snapXVal = sx;
        }
      }
    }
    const sYs = [n.y, n.y + n.height / 2, n.y + n.height];
    for (const my of mYs) {
      for (const sy of sYs) {
        const d = Math.abs(sy - my);
        if (d < bestDistY) {
          bestDistY = d;
          bestDy = sy - my;
          snapYVal = sy;
        }
      }
    }
  }

  const guides: SnapGuide[] = [];
  if (snapXVal !== null && bestDistX <= threshold) {
    let minY = movingBounds.minY + bestDy;
    let maxY = movingBounds.maxY + bestDy;
    for (const n of staticNodes) {
      const sXs = [n.x, n.x + n.width / 2, n.x + n.width];
      if (sXs.some((sx) => Math.abs(sx - snapXVal!) < 0.5)) {
        if (n.y < minY) minY = n.y;
        if (n.y + n.height > maxY) maxY = n.y + n.height;
      }
    }
    guides.push({ axis: "x", pos: snapXVal, start: minY - 24, end: maxY + 24 });
  } else {
    bestDx = 0;
  }

  if (snapYVal !== null && bestDistY <= threshold) {
    let minX = movingBounds.minX + bestDx;
    let maxX = movingBounds.maxX + bestDx;
    for (const n of staticNodes) {
      const sYs = [n.y, n.y + n.height / 2, n.y + n.height];
      if (sYs.some((sy) => Math.abs(sy - snapYVal!) < 0.5)) {
        if (n.x < minX) minX = n.x;
        if (n.x + n.width > maxX) maxX = n.x + n.width;
      }
    }
    guides.push({ axis: "y", pos: snapYVal, start: minX - 24, end: maxX + 24 });
  } else {
    bestDy = 0;
  }

  return { dx: bestDx, dy: bestDy, guides };
}

export type CanvasAlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom";

/** Align 2+ selected nodes along an edge or center line. */
export function alignCanvasNodes(
  nodes: CanvasNode[],
  selectedIds: Set<string>,
  mode: CanvasAlignMode,
): CanvasNode[] {
  const sel = nodes.filter((n) => selectedIds.has(n.id));
  if (sel.length < 2) return nodes;
  const bounds = computeCanvasBounds(sel);
  if (!bounds) return nodes;
  return nodes.map((n) => {
    if (!selectedIds.has(n.id)) return n;
    switch (mode) {
      case "left":
        return { ...n, x: Math.round(bounds.minX) };
      case "center":
        return { ...n, x: Math.round(bounds.cx - n.width / 2) };
      case "right":
        return { ...n, x: Math.round(bounds.maxX - n.width) };
      case "top":
        return { ...n, y: Math.round(bounds.minY) };
      case "middle":
        return { ...n, y: Math.round(bounds.cy - n.height / 2) };
      case "bottom":
        return { ...n, y: Math.round(bounds.maxY - n.height) };
    }
  });
}

/** Evenly distribute 3+ selected nodes along the horizontal or vertical axis. */
export function distributeCanvasNodes(
  nodes: CanvasNode[],
  selectedIds: Set<string>,
  axis: "horizontal" | "vertical",
): CanvasNode[] {
  const sel = nodes.filter((n) => selectedIds.has(n.id));
  if (sel.length < 3) return nodes;
  const sorted = [...sel].sort((a, b) => (axis === "horizontal" ? a.x - b.x : a.y - b.y));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const totalSpan =
    axis === "horizontal"
      ? last.x + last.width - first.x
      : last.y + last.height - first.y;
  const sumSize = sorted.reduce(
    (acc, n) => acc + (axis === "horizontal" ? n.width : n.height),
    0,
  );
  const gap = (totalSpan - sumSize) / (sorted.length - 1);
  const nextPos = new Map<string, number>();
  let cursor = axis === "horizontal" ? first.x : first.y;
  for (const n of sorted) {
    nextPos.set(n.id, Math.round(cursor));
    cursor += (axis === "horizontal" ? n.width : n.height) + gap;
  }
  return nodes.map((n) => {
    const pos = nextPos.get(n.id);
    if (pos === undefined) return n;
    return axis === "horizontal" ? { ...n, x: pos } : { ...n, y: pos };
  });
}

/** Match width, height, or both across 2+ selected nodes to the largest selected dimension. */
export function matchCanvasNodeSize(
  nodes: CanvasNode[],
  selectedIds: Set<string>,
  dim: "width" | "height" | "both",
): CanvasNode[] {
  const sel = nodes.filter((n) => selectedIds.has(n.id));
  if (sel.length < 2) return nodes;
  const maxW = Math.max(...sel.map((n) => n.width));
  const maxH = Math.max(...sel.map((n) => n.height));
  return nodes.map((n) => {
    if (!selectedIds.has(n.id)) return n;
    return {
      ...n,
      width: dim === "width" || dim === "both" ? Math.round(maxW) : n.width,
      height: dim === "height" || dim === "both" ? Math.round(maxH) : n.height,
    };
  });
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Render a standalone SVG representation of a CanvasDocument for crisp SVG/PNG export. */
export function exportCanvasToSvg(
  doc: CanvasDocument,
  opts?: { theme?: "dark" | "light"; padding?: number },
): string {
  const dark = opts?.theme !== "light";
  const pad = opts?.padding ?? 48;
  const bg = dark ? "#18181b" : "#ffffff";
  const surface = dark ? "#232329" : "#f8f9fa";
  const borderDefault = dark ? "#3f3f46" : "#d4d4d8";
  const textPrimary = dark ? "#f4f4f5" : "#18181b";
  const textMuted = dark ? "#a1a1aa" : "#52525b";
  const edgeDefault = dark ? "#71717a" : "#71717a";

  const hidden = new Set<string>();
  for (const n of doc.nodes) {
    if (n.type === "group" && n.collapsed) {
      for (const cid of cardsInsideGroup(n, doc.nodes)) hidden.add(cid);
    }
  }
  const visibleNodes = doc.nodes.filter((n) => !hidden.has(n.id));
  const bounds = computeCanvasBounds(visibleNodes) ?? {
    minX: 0,
    minY: 0,
    maxX: 600,
    maxY: 400,
    width: 600,
    height: 400,
    cx: 300,
    cy: 200,
  };
  const vx = Math.round(bounds.minX - pad);
  const vy = Math.round(bounds.minY - pad - 24);
  const vw = Math.round(bounds.width + pad * 2);
  const vh = Math.round(bounds.height + pad * 2 + 24);
  const byId = new Map(visibleNodes.map((n) => [n.id, n]));

  const groups = visibleNodes.filter((n) => n.type === "group");
  const cards = visibleNodes.filter((n) => n.type !== "group");

  const svgParts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${vh}" viewBox="${vx} ${vy} ${vw} ${vh}">`,
    `<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="${bg}" />`,
  ];

  // Groups first
  for (const g of groups) {
    const col = resolveCanvasColor(g.color);
    const fill =
      g.fillStyle === "outline"
        ? "none"
        : g.fillStyle === "solid"
          ? surface
          : col
            ? col.bg
            : dark
              ? "rgba(255,255,255,0.04)"
              : "rgba(0,0,0,0.03)";
    const stroke = col?.border ?? borderDefault;
    svgParts.push(
      `<rect x="${g.x}" y="${g.y}" width="${g.width}" height="${g.height}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-dasharray="6 4" />`,
    );
    const lbl = escapeXml(g.label || "Group");
    const pillW = Math.max(54, lbl.length * 7.5 + 18);
    svgParts.push(
      `<rect x="${g.x}" y="${g.y - 26}" width="${pillW}" height="22" rx="6" fill="${col?.stroke ?? surface}" stroke="${stroke}" stroke-width="1" />`,
      `<text x="${g.x + 9}" y="${g.y - 11}" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="600" fill="${col ? "#ffffff" : textPrimary}">${lbl}</text>`,
    );
  }

  // Edges
  for (const e of doc.edges) {
    const fn = byId.get(e.fromNode);
    const tn = byId.get(e.toNode);
    if (!fn || !tn) continue;
    const geom = edgeCurveBetween(e, fn, tn);
    const col = resolveCanvasColor(e.color);
    const stroke = col?.stroke ?? edgeDefault;
    const sw = e.strokeWidth === 1 ? 1.4 : e.strokeWidth === 3 ? 3.2 : 2;
    const dash =
      e.lineStyle === "dashed"
        ? ` stroke-dasharray="8 5"`
        : e.lineStyle === "dotted"
          ? ` stroke-dasharray="2 5" stroke-linecap="round"`
          : "";
    svgParts.push(
      `<path d="${geom.path}" fill="none" stroke="${stroke}" stroke-width="${sw}"${dash} />`,
    );
    if ((e.toEnd ?? "arrow") === "arrow") {
      svgParts.push(`<polygon points="${arrowHeadPoints(geom.x2, geom.y2, geom.toAngle)}" fill="${stroke}" />`);
    }
    if (e.fromEnd === "arrow") {
      svgParts.push(`<polygon points="${arrowHeadPoints(geom.x1, geom.y1, geom.fromAngle)}" fill="${stroke}" />`);
    }
    if (e.label) {
      const lbl = escapeXml(e.label);
      const pillW = Math.max(40, lbl.length * 7 + 16);
      svgParts.push(
        `<rect x="${(geom.mx - pillW / 2).toFixed(1)}" y="${(geom.my - 11).toFixed(1)}" width="${pillW}" height="22" rx="11" fill="${surface}" stroke="${stroke}" stroke-width="1" />`,
        `<text x="${geom.mx.toFixed(1)}" y="${(geom.my + 4).toFixed(1)}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="11.5" font-weight="500" fill="${textPrimary}">${lbl}</text>`,
      );
    }
  }

  // Cards
  for (const n of cards) {
    const col = resolveCanvasColor(n.color);
    const isLabel = n.type === "text" && n.cardStyle === "label";
    const fill = col?.bg ?? surface;
    const stroke = col?.border ?? borderDefault;
    const clipId = `clip-${n.id.replace(/[^a-zA-Z0-9_-]/g, "")}`;
    svgParts.push(
      `<defs><clipPath id="${clipId}"><rect x="${n.x + 8}" y="${n.y + 8}" width="${Math.max(10, n.width - 16)}" height="${Math.max(10, n.height - 16)}" /></clipPath></defs>`,
    );
    if (!isLabel) {
      svgParts.push(
        `<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="8" fill="${surface}" />`,
        `<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.5" />`,
      );
    }
    const rawText =
      n.type === "file"
        ? canvasFileDisplayTitle(n.file ?? "")
        : n.type === "link"
          ? n.url ?? "Link"
          : n.text ?? "";
    const maxChars = Math.max(14, Math.floor((n.width - 24) / 7.2));
    const wrapped: string[] = [];
    for (const para of rawText.split(/\r?\n/)) {
      const clean = para.replace(/^#{1,6}\s+/, "");
      if (!clean.trim()) {
        wrapped.push("");
        continue;
      }
      let cur = clean;
      while (cur.length > maxChars) {
        let cut = cur.lastIndexOf(" ", maxChars);
        if (cut < 6) cut = maxChars;
        wrapped.push(cur.slice(0, cut));
        cur = cur.slice(cut).trimStart();
      }
      if (cur) wrapped.push(cur);
    }
    svgParts.push(`<g clip-path="url(#${clipId})">`);
    const maxLines = Math.max(1, Math.floor((n.height - 20) / 18));
    for (let i = 0; i < Math.min(wrapped.length, maxLines); i++) {
      const isHeader = i === 0 && (n.type === "file" || n.type === "link");
      svgParts.push(
        `<text x="${n.x + 12}" y="${n.y + 24 + i * 18}" font-family="system-ui, -apple-system, sans-serif" font-size="${isHeader ? 13 : 12.5}" font-weight="${isHeader ? 600 : 400}" fill="${n.type === "link" ? textMuted : textPrimary}">${escapeXml(wrapped[i])}</text>`,
      );
    }
    svgParts.push(`</g>`);
  }

  svgParts.push(`</svg>`);
  return svgParts.join("\n");
}

/** Trigger a `.canvas` JSON download in the browser. */
export function downloadCanvasFile(title: string, doc: CanvasDocument): void {
  const json = serializeCanvasDocument(doc);
  const safe = (title || "diagram").replace(/[\\/:*?"<>|]+/g, "_").trim() || "diagram";
  void import("./exporting").then(({ downloadFile }) => {
    downloadFile(`${safe}.canvas`, json, "application/json;charset=utf-8");
  });
}

/** Trigger a `.svg` vector diagram download in the browser. */
export function downloadCanvasSvg(title: string, doc: CanvasDocument, theme?: "dark" | "light"): void {
  const svg = exportCanvasToSvg(doc, { theme });
  const safe = (title || "diagram").replace(/[\\/:*?"<>|]+/g, "_").trim() || "diagram";
  void import("./exporting").then(({ downloadFile }) => {
    downloadFile(`${safe}.svg`, svg, "image/svg+xml;charset=utf-8");
  });
}

export const MAX_PNG_EXPORT_DIM = 4096;
export const MAX_PNG_EXPORT_PIXELS = MAX_PNG_EXPORT_DIM * MAX_PNG_EXPORT_DIM; // 16,777,216 px

/** Clamp offscreen PNG export canvas dimensions safely within browser GPU/RAM limits. */
export function computeSafePngExportSize(
  rawWidth: number,
  rawHeight: number,
  desiredScale = 2,
  maxDim = MAX_PNG_EXPORT_DIM,
  maxPixels = MAX_PNG_EXPORT_PIXELS,
): { width: number; height: number; scale: number } {
  const w = Math.max(1, Number.isFinite(rawWidth) ? rawWidth : 1);
  const h = Math.max(1, Number.isFinite(rawHeight) ? rawHeight : 1);
  let scale = Math.max(0.01, Number.isFinite(desiredScale) ? desiredScale : 1);
  if (w * scale > maxDim) scale = Math.min(scale, maxDim / w);
  if (h * scale > maxDim) scale = Math.min(scale, maxDim / h);
  if (w * scale * (h * scale) > maxPixels) {
    scale = Math.min(scale, Math.sqrt(maxPixels / (w * h)));
  }
  const width = Math.max(1, Math.min(maxDim, Math.round(w * scale)));
  const height = Math.max(1, Math.min(maxDim, Math.round(h * scale)));
  return { width, height, scale: Math.min(width / w, height / h) };
}

/** Render the SVG diagram onto an offscreen canvas at up to 2x DPI (safely capped) and download as PNG. */
export function downloadCanvasPng(title: string, doc: CanvasDocument, theme?: "dark" | "light"): void {
  const svg = exportCanvasToSvg(doc, { theme });
  const safe = (title || "diagram").replace(/[\\/:*?"<>|]+/g, "_").trim() || "diagram";
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  let svgUrlRevoked = false;
  const revokeSvgUrl = () => {
    if (!svgUrlRevoked) {
      svgUrlRevoked = true;
      URL.revokeObjectURL(url);
    }
  };
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement("canvas");
    const releaseCanvas = () => {
      canvas.width = 0;
      canvas.height = 0;
    };
    let handedOffToBlob = false;
    try {
      const { width, height } = computeSafePngExportSize(
        img.naturalWidth || img.width,
        img.naturalHeight || img.height,
        2,
      );
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob((pngBlob) => {
        try {
          revokeSvgUrl();
          if (!pngBlob) return;
          const pngUrl = URL.createObjectURL(pngBlob);
          const a = document.createElement("a");
          a.href = pngUrl;
          a.download = `${safe}.png`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(pngUrl), 1000);
        } finally {
          releaseCanvas();
        }
      }, "image/png");
      handedOffToBlob = true;
    } finally {
      if (!handedOffToBlob) {
        revokeSvgUrl();
        releaseCanvas();
      }
    }
  };
  img.onerror = () => revokeSvgUrl();
  img.src = url;
}

export interface SemanticCardSummary {
  title: string;
  subtitle?: string;
  struck: boolean;
}

function stripInlineMdForSummary(raw: string): string {
  return raw
    .replace(/^#{1,6}\s+/, "")
    .replace(/^[-*+]\s+\[[ xX]\]\s+/, "")
    .replace(/^[-*+]\s+/, "")
    .replace(/^>\s?/, "")
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) =>
      (alias || target).trim(),
    )
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/[*_`]+/g, "")
    .trim();
}

/** Extract crisp headline + subtitle for Semantic Zoom (<= 45% zoom). */
export function extractSemanticCardSummary(
  node: CanvasNode,
  linkedTitle?: string,
): SemanticCardSummary {
  if (node.type === "group") {
    return { title: node.label?.trim() || "Group", struck: false };
  }
  if (node.type === "file") {
    return {
      title: linkedTitle?.trim() || canvasFileDisplayTitle(node.file ?? "") || "Page",
      subtitle: node.subpath || undefined,
      struck: false,
    };
  }
  if (node.type === "link") {
    const clean = (node.url ?? "").trim();
    try {
      const u = new URL(clean);
      return { title: u.hostname.replace(/^www\./i, ""), subtitle: u.pathname !== "/" ? u.pathname : undefined, struck: false };
    } catch {
      return { title: clean || "Link", struck: false };
    }
  }
  const lines = (node.text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return { title: "Empty note", struck: false };
  const firstRaw = lines[0];
  const struck = /^~~.+~~$/.test(firstRaw.replace(/^#{1,6}\s+/, "").trim());
  const title = stripInlineMdForSummary(firstRaw) || "Note";
  const second = lines[1] ? stripInlineMdForSummary(lines[1]) : undefined;
  return {
    title: title.slice(0, 48),
    subtitle: second ? second.slice(0, 56) : undefined,
    struck,
  };
}

/**
 * Tidy Auto-Layout: arranges selected non-group nodes (or all non-group nodes if none selected)
 * into a clean top-down Tree, left-to-right Flow, or uniform Grid without overlaps.
 */
export function layoutCanvasNodes(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  selectedIds: Set<string>,
  mode: CanvasLayoutMode,
): CanvasNode[] {
  const candidates = nodes.filter(
    (n) => n.type !== "group" && (selectedIds.size === 0 || selectedIds.has(n.id)),
  );
  if (candidates.length < 2) return nodes;

  const targetIds = new Set(candidates.map((n) => n.id));
  const origin = computeCanvasBounds(candidates)!;
  const startX = Math.round(origin.minX / 20) * 20;
  const startY = Math.round(origin.minY / 20) * 20;
  const gapX = 56;
  const gapY = 64;

  const posMap = new Map<string, { x: number; y: number }>();

  if (mode === "grid") {
    const sorted = [...candidates].sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));
    const cols = Math.max(2, Math.ceil(Math.sqrt(sorted.length)));
    const colWidths = new Array<number>(cols).fill(0);
    const rowCount = Math.ceil(sorted.length / cols);
    const rowHeights = new Array<number>(rowCount).fill(0);
    sorted.forEach((n, idx) => {
      const c = idx % cols;
      const r = Math.floor(idx / cols);
      colWidths[c] = Math.max(colWidths[c], n.width);
      rowHeights[r] = Math.max(rowHeights[r], n.height);
    });
    sorted.forEach((n, idx) => {
      const c = idx % cols;
      const r = Math.floor(idx / cols);
      let x = startX;
      for (let i = 0; i < c; i++) x += colWidths[i] + gapX;
      let y = startY;
      for (let j = 0; j < r; j++) y += rowHeights[j] + gapY;
      posMap.set(n.id, { x: Math.round(x / 20) * 20, y: Math.round(y / 20) * 20 });
    });
  } else {
    // Layered DAG layout using longest-path BFS from roots (handles cycles cleanly).
    const incoming = new Map<string, number>();
    const outgoing = new Map<string, string[]>();
    for (const n of candidates) {
      incoming.set(n.id, 0);
      outgoing.set(n.id, []);
    }
    for (const e of edges) {
      if (!targetIds.has(e.fromNode) || !targetIds.has(e.toNode) || e.fromNode === e.toNode) continue;
      outgoing.get(e.fromNode)!.push(e.toNode);
      incoming.set(e.toNode, (incoming.get(e.toNode) ?? 0) + 1);
    }
    const level = new Map<string, number>();
    const roots = candidates
      .filter((n) => (incoming.get(n.id) ?? 0) === 0)
      .sort((a, b) => (mode === "tree" ? a.x - b.x : a.y - b.y));
    const queue: string[] = roots.length > 0 ? roots.map((r) => r.id) : [candidates[0].id];
    for (const r of queue) level.set(r, 0);

    const visitedCap = candidates.length * candidates.length + 10;
    let steps = 0;
    while (queue.length > 0 && steps < visitedCap) {
      steps++;
      const cur = queue.shift()!;
      const curLvl = level.get(cur) ?? 0;
      for (const nxt of outgoing.get(cur) ?? []) {
        const nextLvl = curLvl + 1;
        if ((level.get(nxt) ?? -1) < nextLvl && nextLvl < candidates.length) {
          level.set(nxt, nextLvl);
          queue.push(nxt);
        }
      }
    }
    // Any unvisited disconnected components start at level 0
    for (const n of candidates) {
      if (!level.has(n.id)) level.set(n.id, 0);
    }

    const layers = new Map<number, CanvasNode[]>();
    for (const n of candidates) {
      const l = level.get(n.id) ?? 0;
      const arr = layers.get(l) ?? [];
      arr.push(n);
      layers.set(l, arr);
    }
    const sortedLayerKeys = [...layers.keys()].sort((a, b) => a - b);

    if (mode === "tree") {
      // Top-down layers, centered horizontally per layer
      const layerMeta = sortedLayerKeys.map((k) => {
        const items = layers.get(k)!.sort((a, b) => a.x - b.x);
        const totalW = items.reduce((acc, n) => acc + n.width, 0) + Math.max(0, items.length - 1) * gapX;
        const maxH = Math.max(...items.map((n) => n.height));
        return { items, totalW, maxH };
      });
      const widest = Math.max(...layerMeta.map((l) => l.totalW));
      let curY = startY;
      for (const lm of layerMeta) {
        let curX = startX + (widest - lm.totalW) / 2;
        for (const n of lm.items) {
          posMap.set(n.id, { x: Math.round(curX / 20) * 20, y: Math.round(curY / 20) * 20 });
          curX += n.width + gapX;
        }
        curY += lm.maxH + gapY + 24;
      }
    } else {
      // Left-to-right flow, centered vertically per column
      const layerMeta = sortedLayerKeys.map((k) => {
        const items = layers.get(k)!.sort((a, b) => a.y - b.y);
        const totalH = items.reduce((acc, n) => acc + n.height, 0) + Math.max(0, items.length - 1) * gapY;
        const maxW = Math.max(...items.map((n) => n.width));
        return { items, totalH, maxW };
      });
      const tallest = Math.max(...layerMeta.map((l) => l.totalH));
      let curX = startX;
      for (const lm of layerMeta) {
        let curY = startY + (tallest - lm.totalH) / 2;
        for (const n of lm.items) {
          posMap.set(n.id, { x: Math.round(curX / 20) * 20, y: Math.round(curY / 20) * 20 });
          curY += n.height + gapY;
        }
        curX += lm.maxW + gapX + 32;
      }
    }
  }

  return nodes.map((n) => {
    const p = posMap.get(n.id);
    return p ? { ...n, x: p.x, y: p.y } : n;
  });
}

/**
 * Find vault pages linked to/from the selected canvas card(s) (via `file` title or inline `[[wikilinks]]`)
 * that are not yet present on the canvas, returning new `file` cards fanned out cleanly + labeled edges.
 */
export function computePulledLinkedNodes(
  doc: CanvasDocument,
  anchorIds: Set<string>,
  allNodes: TrackrNode[],
  currentCanvasId?: number,
): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const anchors = doc.nodes.filter((n) => anchorIds.has(n.id) && n.type !== "group");
  if (anchors.length === 0) return { nodes: [], edges: [] };

  const byTitle = new Map<string, TrackrNode>();
  for (const n of allNodes) {
    if (n.id === currentCanvasId) continue;
    byTitle.set(n.title.trim().toLowerCase(), n);
  }

  // Track vault titles already represented on the canvas as file cards
  const existingTitles = new Set<string>();
  for (const cn of doc.nodes) {
    if (cn.type === "file" && cn.file && !isCanvasImagePath(cn.file)) {
      existingTitles.add(canvasFileDisplayTitle(cn.file).toLowerCase());
    }
  }

  const wikiRe = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
  const extractTitles = (body: string): string[] => {
    const out: string[] = [];
    let m: RegExpExecArray | null;
    wikiRe.lastIndex = 0;
    while ((m = wikiRe.exec(body)) !== null) {
      const t = (m[1] || "").trim();
      if (t) out.push(t);
    }
    return out;
  };

  interface PullCandidate {
    anchor: CanvasNode;
    vaultNode: TrackrNode;
    direction: "outgoing" | "backlink";
  }

  const discovered = new Map<number, PullCandidate>();
  for (const anchor of anchors) {
    const anchorTitles: string[] = [];
    if (anchor.type === "file" && anchor.file && !isCanvasImagePath(anchor.file)) {
      const t = canvasFileDisplayTitle(anchor.file);
      anchorTitles.push(t);
      const vn = byTitle.get(t.toLowerCase());
      if (vn?.body_md) {
        for (const outTitle of extractTitles(vn.body_md)) {
          const target = byTitle.get(outTitle.toLowerCase());
          if (target && !existingTitles.has(target.title.toLowerCase()) && !discovered.has(target.id)) {
            discovered.set(target.id, { anchor, vaultNode: target, direction: "outgoing" });
          }
        }
      }
    } else if (anchor.type === "text" && anchor.text) {
      for (const outTitle of extractTitles(anchor.text)) {
        const target = byTitle.get(outTitle.toLowerCase());
        if (target && !existingTitles.has(target.title.toLowerCase()) && !discovered.has(target.id)) {
          discovered.set(target.id, { anchor, vaultNode: target, direction: "outgoing" });
        }
        anchorTitles.push(outTitle);
      }
    }

    // Backlinks: vault pages whose body_md references any anchor title
    const anchorSet = new Set(anchorTitles.map((t) => t.toLowerCase()));
    if (anchorSet.size > 0) {
      for (const vn of allNodes) {
        if (vn.id === currentCanvasId || !vn.body_md) continue;
        if (existingTitles.has(vn.title.toLowerCase()) || discovered.has(vn.id)) continue;
        if (anchorSet.has(vn.title.toLowerCase())) continue;
        const refs = extractTitles(vn.body_md);
        if (refs.some((r) => anchorSet.has(r.toLowerCase()))) {
          discovered.set(vn.id, { anchor, vaultNode: vn, direction: "backlink" });
        }
      }
    }
  }

  const list = [...discovered.values()].slice(0, 12);
  if (list.length === 0) return { nodes: [], edges: [] };

  const newNodes: CanvasNode[] = [];
  const newEdges: CanvasEdge[] = [];
  const cardW = 260;
  const cardH = 150;
  const gapY = 36;
  const bounds = computeCanvasBounds(anchors)!;
  const baseX = Math.round((bounds.maxX + 110) / 20) * 20;
  const totalH = list.length * cardH + Math.max(0, list.length - 1) * gapY;
  const startY = Math.round((bounds.cy - totalH / 2) / 20) * 20;

  list.forEach((item, idx) => {
    const cn: CanvasNode = {
      id: generateCanvasId(),
      type: "file",
      file: `${item.vaultNode.title}.md`,
      x: baseX + Math.floor(idx / 6) * (cardW + 60),
      y: startY + (idx % 6) * (cardH + gapY),
      width: cardW,
      height: cardH,
    };
    newNodes.push(cn);
    const isBack = item.direction === "backlink";
    newEdges.push({
      id: generateCanvasId(),
      fromNode: isBack ? cn.id : item.anchor.id,
      fromSide: isBack ? "left" : "right",
      toNode: isBack ? item.anchor.id : cn.id,
      toSide: isBack ? "right" : "left",
      label: isBack ? "links here" : undefined,
      lineStyle: isBack ? "dashed" : "solid",
    });
  });

  return { nodes: newNodes, edges: newEdges };
}
