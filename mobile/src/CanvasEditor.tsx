import * as Haptics from "expo-haptics";
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Animated,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Svg, {
  Circle,
  Defs,
  G,
  Path,
  Pattern,
  Rect,
  Text as SvgText,
} from "react-native-svg";
import {
  cardsInsideMobileGroup,
  computePinchStep,
  duplicateMobileNode,
  extractMobileSemanticSummary,
  fitMobileGroupToContents,
  flipMobileEdgeDirection,
  hiddenIdsByCollapsedGroups,
  layoutMobileCanvasNodes,
  moveNodeWithGroupChildren,
  parseCardPreviewLines,
  toggleMobileGroupCollapsed,
  type MobileLayoutMode,
} from "./canvasHelpers";
import { openSafeExternalUrl, trackrApi } from "./api";
import { BottomSheet } from "./BottomSheet";
import {
  extractMarkdownSubpath,
  parseAliases,
  parseWikilinkTarget,
} from "./markdownUtils";
import {
  IconAlertCircle,
  IconCanvas,
  IconCheck,
  IconEdit,
  IconExternalLink,
  IconFile,
  IconFileText,
  IconFolder,
  IconLink,
  IconPlus,
  IconSearch,
  IconTrash,
  IconX,
} from "./Icons";
import { MarkdownView } from "./MarkdownView";
import { useTheme } from "./theme";
import {
  isBackingList,
  isTemplateNode,
  isTrashedNode,
  type SavedServer,
  type TrackrNode,
} from "./types";

// ---------------------------------------------------------------------------
// JSON Canvas 1.0 data model & desktop-compatible body split/join helpers
// ---------------------------------------------------------------------------

export type CanvasSide = "top" | "right" | "bottom" | "left";
export type CanvasEnd = "none" | "arrow";
export type CanvasNodeType = "text" | "file" | "link" | "group";

export interface CanvasNode {
  id: string;
  type: CanvasNodeType;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  text?: string;
  file?: string;
  subpath?: string;
  url?: string;
  label?: string;
  background?: string;
  backgroundStyle?: "cover" | "ratio" | "repeat";
  collapsed?: boolean;
  expandedHeight?: number;
  fillStyle?: "tinted" | "outline" | "solid";
  cardStyle?: "card" | "label";
  /** Optional legacy numeric nodeId if present in older mobile canvases. */
  nodeId?: number;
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
  lineStyle?: "solid" | "dashed" | "dotted";
  routeStyle?: "curved" | "straight" | "orthogonal";
  strokeWidth?: 1 | 2 | 3;
}

export interface CanvasDocument {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  /** Present when the raw canvas JSON diagram failed to parse; editing is paused to prevent data loss. */
  parseError?: string;
}

export interface CanvasColorPreset {
  id: string;
  name: string;
  hex: string;
  stroke: string;
  bg: string;
  border: string;
}

/** JSON Canvas 1.0 color presets (1..6). */
export const CANVAS_COLOR_PRESETS: CanvasColorPreset[] = [
  {
    id: "1",
    name: "Red",
    hex: "#e05252",
    stroke: "#e05252",
    bg: "rgba(224, 82, 82, 0.14)",
    border: "rgba(224, 82, 82, 0.6)",
  },
  {
    id: "2",
    name: "Orange",
    hex: "#e08b3e",
    stroke: "#e08b3e",
    bg: "rgba(224, 139, 62, 0.14)",
    border: "rgba(224, 139, 62, 0.6)",
  },
  {
    id: "3",
    name: "Yellow",
    hex: "#d6b53a",
    stroke: "#d6b53a",
    bg: "rgba(214, 181, 58, 0.14)",
    border: "rgba(214, 181, 58, 0.6)",
  },
  {
    id: "4",
    name: "Green",
    hex: "#4aa96c",
    stroke: "#4aa96c",
    bg: "rgba(74, 169, 108, 0.14)",
    border: "rgba(74, 169, 108, 0.6)",
  },
  {
    id: "5",
    name: "Cyan",
    hex: "#3da6b8",
    stroke: "#3da6b8",
    bg: "rgba(61, 166, 184, 0.14)",
    border: "rgba(61, 166, 184, 0.6)",
  },
  {
    id: "6",
    name: "Purple",
    hex: "#9b6fe0",
    stroke: "#9b6fe0",
    bg: "rgba(155, 111, 224, 0.15)",
    border: "rgba(155, 111, 224, 0.6)",
  },
];

const COLOR_PRESET_BY_ID = new Map(CANVAS_COLOR_PRESETS.map((c) => [c.id, c]));
const EMPTY_DIAGRAM = JSON.stringify({ nodes: [], edges: [] }, null, "\t");
const CANVAS_FENCE_OPEN = "```trackr-canvas";
const CANVAS_FENCE_CLOSE = "```";
const VALID_SIDES = new Set<CanvasSide>(["top", "right", "bottom", "left"]);
const VALID_ENDS = new Set<CanvasEnd>(["none", "arrow"]);
const VALID_TYPES = new Set<CanvasNodeType>(["text", "file", "link", "group"]);

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  let r = 128;
  let g = 128;
  let b = 128;
  if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16);
    g = parseInt(clean[1] + clean[1], 16);
    b = parseInt(clean[2] + clean[2], 16);
  } else if (clean.length >= 6) {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
  }
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return `rgba(128, 128, 128, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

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
      bg: hexToRgba(trimmed, 0.14),
      border: hexToRgba(trimmed, 0.6),
    };
  }
  return null;
}

function parsesJson(raw: string): boolean {
  try {
    JSON.parse(raw);
    return true;
  } catch {
    return false;
  }
}

/** Compatible with desktop `web/src/canvasBody.ts`. */
export function splitCanvasBody(body: string): { prose: string; diagram: string } {
  const src = body || "";
  const lines = src.split("\n");
  let open = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].trim() === CANVAS_FENCE_OPEN) {
      open = i;
      break;
    }
  }
  if (open >= 0) {
    let close = open + 1;
    while (close < lines.length && lines[close].trim() !== CANVAS_FENCE_CLOSE) close += 1;
    const above = lines.slice(0, open).join("\n").trim();
    const below = lines.slice(close + 1).join("\n").trim();
    const prose = above && below ? `${above}\n\n${below}` : above || below;
    return { prose, diagram: lines.slice(open + 1, close).join("\n") };
  }
  if (src.trim().startsWith("{")) {
    if (parsesJson(src)) return { prose: "", diagram: src };
    for (let end = lines.length - 1; end > 0; end -= 1) {
      if (lines[end].trim() !== "}") continue;
      const diagram = lines.slice(0, end + 1).join("\n");
      if (parsesJson(diagram)) {
        return { prose: lines.slice(end + 1).join("\n").trim(), diagram };
      }
    }
    return { prose: "", diagram: src };
  }
  return { prose: src, diagram: "" };
}

/** Compatible with desktop `web/src/canvasBody.ts`. */
export function joinCanvasBody(prose: string, diagram: string): string {
  const text = prose.trim();
  if (!text) return diagram;
  const json = diagram.trim() ? diagram.trim() : EMPTY_DIAGRAM;
  return `${text}\n\n${CANVAS_FENCE_OPEN}\n${json}\n${CANVAS_FENCE_CLOSE}\n`;
}

export function canvasHasCards(body: string): boolean {
  const { diagram } = splitCanvasBody(body);
  if (!diagram.trim()) return false;
  try {
    const parsed = JSON.parse(diagram) as { nodes?: unknown };
    return Array.isArray(parsed?.nodes) && parsed.nodes.length > 0;
  } catch {
    return true;
  }
}

export function generateCanvasId(): string {
  let hex = "";
  for (let i = 0; i < 8; i += 1) {
    hex += Math.floor(Math.random() * 256)
      .toString(16)
      .padStart(2, "0");
  }
  return hex;
}

export function parseCanvasDocument(raw: string): CanvasDocument {
  if (!raw || !raw.trim()) return { nodes: [], edges: [] };
  const { diagram } = splitCanvasBody(raw);
  if (!diagram || !diagram.trim()) return { nodes: [], edges: [] };
  try {
    const parsed = JSON.parse(diagram) as {
      nodes?: unknown;
      edges?: unknown;
    };
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { nodes: [], edges: [], parseError: "Canvas diagram JSON must be an object." };
    }
    if (parsed.nodes !== undefined && !Array.isArray(parsed.nodes)) {
      return { nodes: [], edges: [], parseError: "Canvas diagram 'nodes' field is not an array." };
    }
    if (parsed.edges !== undefined && !Array.isArray(parsed.edges)) {
      return { nodes: [], edges: [], parseError: "Canvas diagram 'edges' field is not an array." };
    }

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
            ? 380
            : 230;
      const height =
        typeof r.height === "number" && Number.isFinite(r.height) && r.height > 20
          ? r.height
          : type === "group"
            ? 260
            : 120;

      const node: CanvasNode = { id, type, x, y, width, height };
      if (typeof r.color === "string" && r.color.trim()) node.color = r.color.trim();
      if (typeof r.nodeId === "number" && Number.isFinite(r.nodeId)) node.nodeId = r.nodeId;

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
  } catch (err) {
    return {
      nodes: [],
      edges: [],
      parseError: err instanceof Error ? err.message : "Invalid canvas JSON.",
    };
  }
}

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
      if (typeof n.nodeId === "number" && Number.isFinite(n.nodeId)) {
        out.nodeId = n.nodeId;
      }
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

function canvasFileDisplayTitle(filePath: string): string {
  const leaf = (filePath || "").split("/").pop() || filePath || "Untitled";
  return leaf.replace(/\.(md|markdown|canvas)$/i, "").trim() || "Untitled";
}

// ---------------------------------------------------------------------------
// Edge geometry (matches desktop cubic Bezier curves + arrowheads)
// ---------------------------------------------------------------------------

function anchorPointForSide(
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

function bestSidesForEdge(
  from: Pick<CanvasNode, "x" | "y" | "width" | "height">,
  to: Pick<CanvasNode, "x" | "y" | "width" | "height">,
): { fromSide: CanvasSide; toSide: CanvasSide } {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { fromSide: "right", toSide: "left" }
      : { fromSide: "left", toSide: "right" };
  }
  return dy >= 0
    ? { fromSide: "bottom", toSide: "top" }
    : { fromSide: "top", toSide: "bottom" };
}

function edgeCurveBetween(
  edge: Pick<CanvasEdge, "fromSide" | "toSide" | "routeStyle">,
  from: Pick<CanvasNode, "x" | "y" | "width" | "height">,
  to: Pick<CanvasNode, "x" | "y" | "width" | "height">,
) {
  const auto = bestSidesForEdge(from, to);
  const fs = edge.fromSide ?? auto.fromSide;
  const ts = edge.toSide ?? auto.toSide;
  const p1 = anchorPointForSide(from, fs);
  const p2 = anchorPointForSide(to, ts);

  if (edge.routeStyle === "straight") {
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2;
    const toAngle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    const fromAngle = Math.atan2(p1.y - p2.y, p1.x - p2.x);
    const path = `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    return { path, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, mx, my, toAngle, fromAngle };
  }

  if (edge.routeStyle === "orthogonal") {
    const n1 = sideNormal(fs);
    const n2 = sideNormal(ts);
    const stub = 24;
    const s1 = { x: p1.x + n1.dx * stub, y: p1.y + n1.dy * stub };
    const s2 = { x: p2.x + n2.dx * stub, y: p2.y + n2.dy * stub };
    const horizStart = fs === "left" || fs === "right";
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

  const n1 = sideNormal(fs);
  const n2 = sideNormal(ts);
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const handle = Math.max(44, Math.min(220, dist * 0.42));

  const c1x = p1.x + n1.dx * handle;
  const c1y = p1.y + n1.dy * handle;
  const c2x = p2.x + n2.dx * handle;
  const c2y = p2.y + n2.dy * handle;

  const mx = 0.125 * p1.x + 0.375 * c1x + 0.375 * c2x + 0.125 * p2.x;
  const my = 0.125 * p1.y + 0.375 * c1y + 0.375 * c2y + 0.125 * p2.y;
  const toAngle = Math.atan2(p2.y - c2y, p2.x - c2x);
  const fromAngle = Math.atan2(p1.y - c1y, p1.x - c1x);
  const path = `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  return { path, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, mx, my, toAngle, fromAngle };
}

function arrowHeadSubpath(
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
  return `M ${tipX.toFixed(1)} ${tipY.toFixed(1)} L ${lx.toFixed(1)} ${ly.toFixed(1)} L ${rx.toFixed(1)} ${ry.toFixed(1)} Z`;
}

/**
 * Pure GPU gesture delta transform so a stage-sized Animated.View (transforming around its center)
 * renders live pan + focal-point pinch-zoom at 60–120fps with zero React re-renders until release.
 */
export function computeCanvasGestureDeltaTransform(
  committedPan: { x: number; y: number },
  committedZoom: number,
  livePan: { x: number; y: number },
  liveZoom: number,
  stageSize: { width: number; height: number },
): { tx: number; ty: number; scale: number } {
  const safeBaseZoom = Math.max(0.01, committedZoom);
  const scale = liveZoom / safeBaseZoom;
  const cx = stageSize.width / 2;
  const cy = stageSize.height / 2;
  const tx = livePan.x - scale * committedPan.x - cx * (1 - scale);
  const ty = livePan.y - scale * committedPan.y - cy * (1 - scale);
  return { tx, ty, scale };
}

export interface BatchedEdgeStroke {
  key: string;
  d: string;
  stroke: string;
  strokeWidth: number;
  strokeDasharray?: string;
  opacity: number;
}

export interface BatchedEdgeArrowFill {
  key: string;
  d: string;
  fill: string;
  opacity: number;
}

export interface CanvasEdgeLabelItem {
  edge: CanvasEdge;
  mx: number;
  my: number;
  label: string;
  edgeColor: string;
  opacity: number;
}

export interface BatchedCanvasEdgesResult {
  strokes: BatchedEdgeStroke[];
  arrows: BatchedEdgeArrowFill[];
  labels: CanvasEdgeLabelItem[];
}

/**
 * Batches canvas edge strokes and arrowhead triangles by visual style (color, opacity,
 * strokeWidth, dasharray) into combined SVG <Path d={...} /> strings instead of mounting
 * 3–6 individual native SVG views per edge.
 */
export function buildBatchedCanvasEdgePaths(
  edgeGeometries: ReadonlyArray<{ edge: CanvasEdge; geom: ReturnType<typeof edgeCurveBetween> }>,
  selectedNodeId: string | null,
  zoom: number,
  accentColor: string,
  defaultEdgeStroke: string,
): BatchedCanvasEdgesResult {
  const strokeBuckets = new Map<
    string,
    { parts: string[]; stroke: string; strokeWidth: number; strokeDasharray?: string; opacity: number }
  >();
  const arrowBuckets = new Map<
    string,
    { parts: string[]; fill: string; opacity: number }
  >();
  const labels: CanvasEdgeLabelItem[] = [];
  const invZoom = 1 / Math.max(0.45, zoom);

  for (let i = 0; i < edgeGeometries.length; i += 1) {
    const { edge, geom } = edgeGeometries[i];
    const isEdgeFocused =
      selectedNodeId !== null &&
      (edge.fromNode === selectedNodeId || edge.toNode === selectedNodeId);
    const isEdgeDimmed = selectedNodeId !== null && !isEdgeFocused;
    const opacity = isEdgeDimmed ? 0.25 : 1;
    const edgeColor = isEdgeFocused
      ? accentColor
      : resolveCanvasColor(edge.color)?.stroke ?? defaultEdgeStroke;
    const baseStroke = edge.strokeWidth === 1 ? 1.5 : edge.strokeWidth === 3 ? 3.4 : 2.2;
    const strokeWidth = Number(((baseStroke + (isEdgeFocused ? 0.8 : 0)) * invZoom).toFixed(2));
    const strokeDasharray =
      edge.lineStyle === "dashed"
        ? "8,5"
        : edge.lineStyle === "dotted"
          ? "2,5"
          : undefined;

    const strokeKey = `${edgeColor}|${opacity}|${strokeWidth}|${strokeDasharray ?? ""}`;
    let sBucket = strokeBuckets.get(strokeKey);
    if (!sBucket) {
      sBucket = { parts: [], stroke: edgeColor, strokeWidth, strokeDasharray, opacity };
      strokeBuckets.set(strokeKey, sBucket);
    }
    sBucket.parts.push(geom.path);

    const showToArrow = edge.toEnd !== "none";
    const showFromArrow = edge.fromEnd === "arrow";
    if (showToArrow || showFromArrow) {
      const arrowKey = `${edgeColor}|${opacity}`;
      let aBucket = arrowBuckets.get(arrowKey);
      if (!aBucket) {
        aBucket = { parts: [], fill: edgeColor, opacity };
        arrowBuckets.set(arrowKey, aBucket);
      }
      if (showToArrow) {
        aBucket.parts.push(arrowHeadSubpath(geom.x2, geom.y2, geom.toAngle, 12, 5.5));
      }
      if (showFromArrow) {
        aBucket.parts.push(arrowHeadSubpath(geom.x1, geom.y1, geom.fromAngle, 12, 5.5));
      }
    }

    if (edge.label) {
      labels.push({
        edge,
        mx: geom.mx,
        my: geom.my,
        label: edge.label,
        edgeColor,
        opacity,
      });
    }
  }

  const strokes: BatchedEdgeStroke[] = [];
  strokeBuckets.forEach((b, key) => {
    strokes.push({
      key,
      d: b.parts.join(" "),
      stroke: b.stroke,
      strokeWidth: b.strokeWidth,
      strokeDasharray: b.strokeDasharray,
      opacity: b.opacity,
    });
  });

  const arrows: BatchedEdgeArrowFill[] = [];
  arrowBuckets.forEach((b, key) => {
    arrows.push({
      key,
      d: b.parts.join(" "),
      fill: b.fill,
      opacity: b.opacity,
    });
  });

  return { strokes, arrows, labels };
}

// ---------------------------------------------------------------------------
// Memoized, Batched SVG Edge Layer (isolates live drag preview from cards)
// ---------------------------------------------------------------------------

interface CanvasEdgeLayerHandle {
  scheduleDragPreview: (id: string, x: number, y: number) => void;
  clearDragPreview: (id?: string) => void;
  scheduleResizePreview: (id: string, width: number, height: number) => void;
  clearResizePreview: (id?: string) => void;
}

interface CanvasEdgeLayerProps {
  edges: CanvasEdge[];
  nodeById: ReadonlyMap<string, CanvasNode>;
  hiddenByCollapsed: ReadonlySet<string>;
  selectedNodeId: string | null;
  panX: number;
  panY: number;
  zoom: number;
  stageWidth: number;
  stageHeight: number;
  accentColor: string;
  defaultEdgeStroke: string;
  labelBg: string;
  labelTextColor: string;
  onPressEdgeLabel: (edge: CanvasEdge) => void;
}

const CanvasEdgeLayer = React.memo(
  forwardRef<CanvasEdgeLayerHandle, CanvasEdgeLayerProps>(function CanvasEdgeLayer(
    {
      edges,
      nodeById,
      hiddenByCollapsed,
      selectedNodeId,
      panX,
      panY,
      zoom,
      stageWidth,
      stageHeight,
      accentColor,
      defaultEdgeStroke,
      labelBg,
      labelTextColor,
      onPressEdgeLabel,
    },
    ref,
  ) {
    const [dragPreview, setDragPreview] = useState<{ id: string; x: number; y: number } | null>(
      null,
    );
    const [resizePreview, setResizePreview] = useState<{
      id: string;
      width: number;
      height: number;
    } | null>(null);
    const dragRafRef = useRef<number | null>(null);
    const pendingDragRef = useRef<{ id: string; x: number; y: number } | null>(null);
    const resizeRafRef = useRef<number | null>(null);
    const pendingResizeRef = useRef<{ id: string; width: number; height: number } | null>(null);

    useEffect(() => {
      return () => {
        if (dragRafRef.current !== null) {
          cancelAnimationFrame(dragRafRef.current);
          dragRafRef.current = null;
        }
        if (resizeRafRef.current !== null) {
          cancelAnimationFrame(resizeRafRef.current);
          resizeRafRef.current = null;
        }
      };
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        scheduleDragPreview(id: string, x: number, y: number) {
          pendingDragRef.current = { id, x, y };
          if (dragRafRef.current !== null) return;
          dragRafRef.current = requestAnimationFrame(() => {
            dragRafRef.current = null;
            if (pendingDragRef.current) {
              setDragPreview(pendingDragRef.current);
            }
          });
        },
        clearDragPreview(id?: string) {
          if (dragRafRef.current !== null) {
            cancelAnimationFrame(dragRafRef.current);
            dragRafRef.current = null;
          }
          pendingDragRef.current = null;
          if (id === undefined) {
            setDragPreview(null);
          } else {
            setDragPreview((cur) => (cur?.id === id ? null : cur));
          }
        },
        scheduleResizePreview(id: string, width: number, height: number) {
          pendingResizeRef.current = { id, width, height };
          if (resizeRafRef.current !== null) return;
          resizeRafRef.current = requestAnimationFrame(() => {
            resizeRafRef.current = null;
            if (pendingResizeRef.current) {
              setResizePreview(pendingResizeRef.current);
            }
          });
        },
        clearResizePreview(id?: string) {
          if (resizeRafRef.current !== null) {
            cancelAnimationFrame(resizeRafRef.current);
            resizeRafRef.current = null;
          }
          pendingResizeRef.current = null;
          if (id === undefined) {
            setResizePreview(null);
          } else {
            setResizePreview((cur) => (cur?.id === id ? null : cur));
          }
        },
      }),
      [],
    );

    const edgeGeometries = useMemo(() => {
      if (edges.length === 0) return [];
      const out: Array<{ edge: CanvasEdge; geom: ReturnType<typeof edgeCurveBetween> }> = [];
      for (let i = 0; i < edges.length; i += 1) {
        const edge = edges[i];
        if (hiddenByCollapsed.has(edge.fromNode) || hiddenByCollapsed.has(edge.toNode)) continue;
        const rawFrom = nodeById.get(edge.fromNode);
        const rawTo = nodeById.get(edge.toNode);
        if (!rawFrom || !rawTo) continue;
        let from =
          dragPreview && dragPreview.id === rawFrom.id
            ? { ...rawFrom, x: dragPreview.x, y: dragPreview.y }
            : rawFrom;
        if (resizePreview && resizePreview.id === rawFrom.id) {
          from = { ...from, width: resizePreview.width, height: resizePreview.height };
        }
        let to =
          dragPreview && dragPreview.id === rawTo.id
            ? { ...rawTo, x: dragPreview.x, y: dragPreview.y }
            : rawTo;
        if (resizePreview && resizePreview.id === rawTo.id) {
          to = { ...to, width: resizePreview.width, height: resizePreview.height };
        }
        out.push({ edge, geom: edgeCurveBetween(edge, from, to) });
      }
      return out;
    }, [edges, nodeById, dragPreview, resizePreview, hiddenByCollapsed]);

    const batched = useMemo(
      () =>
        buildBatchedCanvasEdgePaths(
          edgeGeometries,
          selectedNodeId,
          zoom,
          accentColor,
          defaultEdgeStroke,
        ),
      [edgeGeometries, selectedNodeId, zoom, accentColor, defaultEdgeStroke],
    );

    if (edgeGeometries.length === 0) return null;

    // Overscan SVG slightly beyond viewport so edges remain visible during live GPU pan/pinch
    const padX = Math.min(360, stageWidth);
    const padY = Math.min(360, stageHeight);
    const svgLeft = -padX;
    const svgTop = -padY;
    const svgWidth = stageWidth + padX * 2;
    const svgHeight = stageHeight + padY * 2;

    return (
      <>
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: svgLeft,
            top: svgTop,
            width: svgWidth,
            height: svgHeight,
          }}
        >
          <Svg width={svgWidth} height={svgHeight} pointerEvents="none">
            <G transform={`translate(${panX - svgLeft}, ${panY - svgTop}) scale(${zoom})`}>
              {batched.strokes.map((s) => (
                <Path
                  key={s.key}
                  d={s.d}
                  stroke={s.stroke}
                  strokeWidth={s.strokeWidth}
                  strokeDasharray={s.strokeDasharray}
                  opacity={s.opacity}
                  fill="none"
                  strokeLinecap="round"
                />
              ))}
              {batched.arrows.map((a) => (
                <Path key={a.key} d={a.d} fill={a.fill} opacity={a.opacity} />
              ))}
              {batched.labels.map((lbl) => (
                <G key={`lbl-${lbl.edge.id}`} opacity={lbl.opacity}>
                  <Rect
                    x={lbl.mx - Math.max(24, lbl.label.length * 3.8 + 10)}
                    y={lbl.my - 11}
                    width={Math.max(48, lbl.label.length * 7.6 + 20)}
                    height={22}
                    rx={11}
                    fill={labelBg}
                    stroke={lbl.edgeColor}
                    strokeWidth={1}
                  />
                  <SvgText
                    x={lbl.mx}
                    y={lbl.my + 4}
                    fontSize={11}
                    fontWeight="600"
                    fill={labelTextColor}
                    textAnchor="middle"
                  >
                    {lbl.label}
                  </SvgText>
                </G>
              ))}
            </G>
          </Svg>
        </View>

        {/* Clickable edge label pills overlaid cleanly inside the same world layer */}
        {batched.labels.map((lbl) => {
          const sx = lbl.mx * zoom + panX;
          const sy = lbl.my * zoom + panY;
          if (sx < -padX - 40 || sy < -padY - 30 || sx > stageWidth + padX + 40 || sy > stageHeight + padY + 30) {
            return null;
          }
          return (
            <Pressable
              key={`pill-${lbl.edge.id}`}
              onPress={() => onPressEdgeLabel(lbl.edge)}
              style={[
                styles.edgeHitPill,
                { left: sx - 36, top: sy - 14 },
              ]}
            />
          );
        })}
      </>
    );
  }),
);

// ---------------------------------------------------------------------------
// Draggable Canvas Card sub-component
// ---------------------------------------------------------------------------

interface DraggableCardProps {
  node: CanvasNode;
  zoom: number;
  liveZoomRef: React.MutableRefObject<number>;
  panX: number;
  panY: number;
  selected: boolean;
  isConnectSource: boolean;
  connectActive: boolean;
  linkedPage: TrackrNode | null;
  readOnly: boolean;
  hasConnectedEdges: boolean;
  groupChildCount?: number;
  onToggleGroupCollapse?: (id: string) => void;
  onResizePreview?: (id: string, width: number, height: number) => void;
  onCornerResizeCancel?: (id: string) => void;
  onCornerResizeEnd?: (id: string, width: number, height: number) => void;
  onSelect: (id: string) => void;
  onDragMove: (id: string, x: number, y: number) => void;
  onDragEnd: (id: string, x: number, y: number) => void;
  onDragCancel: (id: string) => void;
  onGestureActiveChange?: (active: boolean) => void;
}

const DraggableCard = React.memo(function DraggableCard({
  node,
  zoom,
  liveZoomRef,
  panX,
  panY,
  selected,
  isConnectSource,
  connectActive,
  linkedPage,
  readOnly,
  hasConnectedEdges,
  groupChildCount = 0,
  onToggleGroupCollapse,
  onResizePreview,
  onCornerResizeCancel,
  onCornerResizeEnd,
  onSelect,
  onDragMove,
  onDragEnd,
  onDragCancel,
  onGestureActiveChange,
}: DraggableCardProps) {
  const { theme } = useTheme();
  const dragOffset = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const screenLeft = node.x * zoom + panX;
  const screenTop = node.y * zoom + panY;
  const screenW = Math.max(24, Math.max(120, node.width) * zoom);
  const screenH = Math.max(20, Math.max(48, node.height) * zoom);
  const cardWidthAnim = useRef(new Animated.Value(screenW)).current;
  const cardHeightAnim = useRef(new Animated.Value(screenH)).current;
  const resizingRef = useRef(false);

  useLayoutEffect(() => {
    if (!resizingRef.current) {
      cardWidthAnim.setValue(screenW);
      cardHeightAnim.setValue(screenH);
    }
  }, [screenW, screenH, cardWidthAnim, cardHeightAnim]);

  const zoomRef = liveZoomRef;
  const nodePosRef = useRef({ x: node.x, y: node.y });
  nodePosRef.current = { x: node.x, y: node.y };
  const nodeSizeRef = useRef({ w: node.width, h: node.height });
  nodeSizeRef.current = { w: node.width, h: node.height };
  const dragOriginRef = useRef({ x: node.x, y: node.y });
  const movedRef = useRef(false);
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const connectActiveRef = useRef(connectActive);
  connectActiveRef.current = connectActive;
  const hasEdgesRef = useRef(hasConnectedEdges);
  hasEdgesRef.current = hasConnectedEdges;
  const callbacksRef = useRef({
    onSelect,
    onDragMove,
    onDragEnd,
    onDragCancel,
    onGestureActiveChange,
    onResizePreview,
    onCornerResizeCancel,
    onCornerResizeEnd,
  });
  callbacksRef.current = {
    onSelect,
    onDragMove,
    onDragEnd,
    onDragCancel,
    onGestureActiveChange,
    onResizePreview,
    onCornerResizeCancel,
    onCornerResizeEnd,
  };

  const resizePanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: (evt) =>
        !readOnlyRef.current && (evt.nativeEvent.touches?.length ?? 1) === 1,
      onMoveShouldSetPanResponder: (evt) =>
        !readOnlyRef.current && (evt.nativeEvent.touches?.length ?? 1) === 1,
      onPanResponderTerminationRequest: (evt) => (evt.nativeEvent.touches?.length ?? 1) >= 2,
      onPanResponderGrant: () => {
        resizingRef.current = true;
        callbacksRef.current.onGestureActiveChange?.(true);
      },
      onPanResponderMove: (evt, g) => {
        if (readOnlyRef.current || (evt.nativeEvent.touches?.length ?? 1) >= 2) return;
        const z = Math.max(0.2, zoomRef.current);
        const nextW = Math.max(120, Math.min(960, nodeSizeRef.current.w + g.dx / z));
        const nextH = Math.max(48, Math.min(800, nodeSizeRef.current.h + g.dy / z));
        cardWidthAnim.setValue(Math.max(24, nextW * z));
        cardHeightAnim.setValue(Math.max(20, nextH * z));
        if (hasEdgesRef.current) {
          callbacksRef.current.onResizePreview?.(node.id, Math.round(nextW), Math.round(nextH));
        }
      },
      onPanResponderRelease: (_evt, g) => {
        resizingRef.current = false;
        callbacksRef.current.onGestureActiveChange?.(false);
        const z = Math.max(0.2, zoomRef.current);
        const nextW = Math.max(120, Math.min(960, Math.round(nodeSizeRef.current.w + g.dx / z)));
        const nextH = Math.max(56, Math.min(800, Math.round(nodeSizeRef.current.h + g.dy / z)));
        cardWidthAnim.setValue(Math.max(24, nextW * z));
        cardHeightAnim.setValue(Math.max(20, nextH * z));
        callbacksRef.current.onCornerResizeEnd?.(node.id, nextW, nextH);
      },
      onPanResponderTerminate: () => {
        resizingRef.current = false;
        callbacksRef.current.onGestureActiveChange?.(false);
        const z = Math.max(0.2, zoomRef.current);
        cardWidthAnim.setValue(Math.max(24, Math.max(120, nodeSizeRef.current.w) * z));
        cardHeightAnim.setValue(Math.max(20, Math.max(48, nodeSizeRef.current.h) * z));
        callbacksRef.current.onCornerResizeCancel?.(node.id);
      },
    }),
  ).current;

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: (evt) => (evt.nativeEvent.touches?.length ?? 1) === 1,
      onMoveShouldSetPanResponder: (evt, g) =>
        (evt.nativeEvent.touches?.length ?? 1) === 1 &&
        !readOnlyRef.current &&
        !connectActiveRef.current &&
        (Math.abs(g.dx) > 3 || Math.abs(g.dy) > 3),
      onPanResponderTerminationRequest: (evt) => (evt.nativeEvent.touches?.length ?? 1) >= 2,
      onPanResponderGrant: () => {
        dragOriginRef.current = { ...nodePosRef.current };
        movedRef.current = false;
        dragOffset.setValue({ x: 0, y: 0 });
        callbacksRef.current.onGestureActiveChange?.(true);
      },
      onPanResponderMove: (evt, g) => {
        if (readOnlyRef.current || connectActiveRef.current) return;
        if ((evt.nativeEvent.touches?.length ?? 1) >= 2) return;
        if (movedRef.current || Math.hypot(g.dx, g.dy) >= 5) {
          movedRef.current = true;
          dragOffset.setValue({ x: g.dx, y: g.dy });
          if (hasEdgesRef.current) {
            const z = Math.max(0.2, zoomRef.current);
            const nx = Math.round(dragOriginRef.current.x + g.dx / z);
            const ny = Math.round(dragOriginRef.current.y + g.dy / z);
            callbacksRef.current.onDragMove(node.id, nx, ny);
          }
        }
      },
      onPanResponderRelease: (_evt, g) => {
        callbacksRef.current.onGestureActiveChange?.(false);
        dragOffset.setValue({ x: 0, y: 0 });
        if (movedRef.current) {
          const z = Math.max(0.2, zoomRef.current);
          const nx = Math.round(dragOriginRef.current.x + g.dx / z);
          const ny = Math.round(dragOriginRef.current.y + g.dy / z);
          callbacksRef.current.onDragEnd(node.id, nx, ny);
        } else {
          callbacksRef.current.onSelect(node.id);
        }
      },
      onPanResponderTerminate: () => {
        callbacksRef.current.onGestureActiveChange?.(false);
        dragOffset.setValue({ x: 0, y: 0 });
        if (movedRef.current) {
          movedRef.current = false;
          callbacksRef.current.onDragCancel(node.id);
        }
      },
    }),
  ).current;

  const colorStyle = resolveCanvasColor(node.color);
  const fontScale = Math.max(0.62, Math.min(1.15, zoom));

  const borderColor = isConnectSource
    ? theme.warn
    : selected
      ? theme.accent
      : colorStyle
        ? colorStyle.border
        : theme.borderStrong;

  if (node.type === "group") {
    const groupBg =
      node.fillStyle === "outline"
        ? "transparent"
        : node.fillStyle === "solid"
          ? theme.bgElevated
          : colorStyle
            ? colorStyle.bg
            : theme.mode === "light"
              ? "rgba(55, 53, 47, 0.04)"
              : "rgba(255, 255, 255, 0.03)";
    return (
      <Animated.View
        {...panResponder.panHandlers}
        style={[
          styles.groupCard,
          {
            left: screenLeft,
            top: screenTop,
            width: cardWidthAnim,
            height: cardHeightAnim,
            borderColor,
            backgroundColor: groupBg,
            borderWidth: selected || isConnectSource ? 2 : 1.25,
            borderStyle: selected || node.fillStyle === "solid" ? "solid" : "dashed",
            transform: dragOffset.getTranslateTransform(),
          },
        ]}
      >
        <View
          style={[
            styles.groupHeaderPill,
            {
              backgroundColor: colorStyle ? colorStyle.stroke : theme.bgElevated,
              borderColor: colorStyle ? colorStyle.stroke : theme.borderStrong,
            },
          ]}
        >
          {onToggleGroupCollapse && !readOnly ? (
            <Pressable
              onPress={() => onToggleGroupCollapse(node.id)}
              hitSlop={8}
              style={{ paddingHorizontal: 2 }}
            >
              <Text
                style={{
                  fontSize: Math.max(9, Math.round(11 * fontScale)),
                  fontWeight: "700",
                  color: colorStyle
                    ? colorStyle.stroke.toLowerCase() === "#d6b53a"
                      ? "#1a1a1a"
                      : "#ffffff"
                    : theme.textSoft,
                }}
              >
                {node.collapsed ? "▸" : "▾"}
              </Text>
            </Pressable>
          ) : (
            <IconFolder
              size={Math.max(9, Math.round(11 * fontScale))}
              color={
                colorStyle
                  ? colorStyle.stroke.toLowerCase() === "#d6b53a"
                    ? "#1a1a1a"
                    : "#ffffff"
                  : theme.textSoft
              }
            />
          )}
          <Text
            numberOfLines={1}
            style={{
              fontSize: Math.max(9, Math.round(11 * fontScale)),
              fontWeight: "600",
              color: colorStyle
                ? colorStyle.stroke.toLowerCase() === "#d6b53a"
                  ? "#1a1a1a"
                  : "#ffffff"
                : theme.text,
            }}
          >
            {node.label || "Group"}
          </Text>
          {groupChildCount > 0 ? (
            <Text
              style={{
                fontSize: Math.max(8, Math.round(9.5 * fontScale)),
                fontWeight: "600",
                color: colorStyle
                  ? colorStyle.stroke.toLowerCase() === "#d6b53a"
                    ? "rgba(26,26,26,0.78)"
                    : "rgba(255,255,255,0.85)"
                  : theme.textMuted,
              }}
            >
              · {groupChildCount}
            </Text>
          ) : null}
        </View>
        {selected && !readOnly && !node.collapsed ? (
          <View
            {...resizePanResponder.panHandlers}
            hitSlop={10}
            style={[
              styles.cornerResizeHandle,
              { backgroundColor: theme.accent, borderColor: theme.bg },
            ]}
          />
        ) : null}
      </Animated.View>
    );
  }

  const isLabel = node.type === "text" && node.cardStyle === "label";
  const isSemantic = zoom <= 0.45;
  const semantic = isSemantic ? extractMobileSemanticSummary(node) : null;
  const cardBg = isLabel ? "transparent" : colorStyle ? colorStyle.bg : theme.bgCard;
  const cardSurfaceBg = isLabel ? "transparent" : theme.bgCard;

  return (
    <Animated.View
      {...panResponder.panHandlers}
      style={[
        styles.cardWrap,
        {
          left: screenLeft,
          top: screenTop,
          width: cardWidthAnim,
          height: cardHeightAnim,
          backgroundColor: cardSurfaceBg,
          borderColor: isLabel && !selected && !isConnectSource ? "transparent" : borderColor,
          borderWidth: selected || isConnectSource ? 2 : isLabel ? 0 : 1,
          borderRadius: Math.max(6, Math.round(10 * fontScale)),
          transform: dragOffset.getTranslateTransform(),
        },
      ]}
    >
      <View
        style={[
          styles.cardInner,
          { borderRadius: Math.max(5, Math.round(9 * fontScale)) },
        ]}
      >
        {/* Tinted overlay for preset colors */}
        {colorStyle && !isLabel ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: cardBg,
              },
            ]}
          />
        ) : null}

        {/* Top accent bar when colored */}
        {colorStyle && !isLabel ? (
          <View
            style={{
              height: Math.max(2, Math.round(3 * fontScale)),
              backgroundColor: colorStyle.stroke,
              width: "100%",
            }}
          />
        ) : null}

        <View style={{ flex: 1, padding: Math.max(5, Math.round(10 * fontScale)) }}>
        {isSemantic && semantic ? (
          <View style={{ flex: 1, justifyContent: "center", gap: 3 }}>
            <Text
              numberOfLines={2}
              style={{
                fontSize: 13,
                fontWeight: "700",
                color: semantic.struck ? theme.textMuted : theme.text,
                textDecorationLine: semantic.struck ? "line-through" : "none",
              }}
            >
              {semantic.title}
            </Text>
            {semantic.subtitle ? (
              <Text numberOfLines={1} style={{ fontSize: 10, color: theme.textMuted }}>
                {semantic.subtitle}
              </Text>
            ) : null}
          </View>
        ) : node.type === "file" ? (
          <View style={{ gap: 4, flex: 1 }}>
            <View style={styles.cardBadgeRow}>
              <IconFile
                size={Math.max(10, Math.round(12 * fontScale))}
                color={colorStyle?.stroke ?? theme.accent}
              />
              <Text
                numberOfLines={1}
                style={{
                  fontSize: Math.max(8, Math.round(10 * fontScale)),
                  fontWeight: "600",
                  color: colorStyle?.stroke ?? theme.accent,
                  textTransform: "uppercase",
                  letterSpacing: 0.4,
                }}
              >
                Page
              </Text>
              {node.subpath ? (
                <View
                  style={[
                    styles.subpathPill,
                    {
                      backgroundColor: theme.accentBg,
                      borderColor: theme.accentBorder,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: Math.max(7.5, Math.round(9.5 * fontScale)),
                      fontWeight: "600",
                      color: theme.accent,
                    }}
                  >
                    {node.subpath}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text
              numberOfLines={node.subpath ? 2 : 3}
              style={{
                fontSize: Math.max(10, Math.round(13 * fontScale)),
                fontWeight: "600",
                color: theme.text,
                lineHeight: Math.max(13, Math.round(17 * fontScale)),
              }}
            >
              {linkedPage?.title || canvasFileDisplayTitle(node.file || "")}
            </Text>
            {linkedPage?.body_md ? (
              <Text
                numberOfLines={node.subpath ? 4 : 3}
                style={{
                  fontSize: Math.max(9, Math.round(11 * fontScale)),
                  color: theme.textMuted,
                  lineHeight: Math.max(12, Math.round(14 * fontScale)),
                }}
              >
                {extractMarkdownSubpath(linkedPage.body_md, node.subpath)
                  .replace(/[#*_`>\[\]]/g, "")
                  .trim()}
              </Text>
            ) : null}
          </View>
        ) : node.type === "link" ? (
          <View style={{ gap: 4, flex: 1 }}>
            <View style={styles.cardBadgeRow}>
              <IconLink
                size={Math.max(10, Math.round(12 * fontScale))}
                color={colorStyle?.stroke ?? theme.accent}
              />
              <Text
                numberOfLines={1}
                style={{
                  fontSize: Math.max(8, Math.round(10 * fontScale)),
                  fontWeight: "600",
                  color: colorStyle?.stroke ?? theme.accent,
                  textTransform: "uppercase",
                  letterSpacing: 0.4,
                }}
              >
                Link
              </Text>
            </View>
            <Text
              numberOfLines={3}
              style={{
                fontSize: Math.max(9.5, Math.round(12 * fontScale)),
                color: theme.accent,
                textDecorationLine: "underline",
              }}
            >
              {node.url || "https://"}
            </Text>
          </View>
        ) : (
          <View style={{ gap: 2, flex: 1, overflow: "hidden" }}>
            {node.text?.trim() ? (
              parseCardPreviewLines(
                node.text,
                Math.max(2, Math.floor(screenH / (16 * fontScale))),
              ).map((ln, idx) => {
                if (ln.kind === "heading") {
                  return (
                    <Text
                      key={idx}
                      numberOfLines={1}
                      style={{
                        fontSize: Math.max(10.5, Math.round((ln.level === 1 ? 14 : 13) * fontScale)),
                        fontWeight: "700",
                        color: theme.text,
                      }}
                    >
                      {ln.text}
                    </Text>
                  );
                }
                if (ln.kind === "task") {
                  return (
                    <Text
                      key={idx}
                      numberOfLines={1}
                      style={{
                        fontSize: Math.max(9.5, Math.round(12 * fontScale)),
                        color: ln.done ? theme.textMuted : theme.text,
                        textDecorationLine: ln.done ? "line-through" : "none",
                      }}
                    >
                      {ln.done ? "☑ " : "☐ "}
                      {ln.text}
                    </Text>
                  );
                }
                if (ln.kind === "bullet") {
                  return (
                    <Text
                      key={idx}
                      numberOfLines={1}
                      style={{
                        fontSize: Math.max(9.5, Math.round(12 * fontScale)),
                        color: theme.text,
                      }}
                    >
                      • {ln.text}
                    </Text>
                  );
                }
                if (ln.kind === "quote") {
                  return (
                    <Text
                      key={idx}
                      numberOfLines={1}
                      style={{
                        fontSize: Math.max(9.5, Math.round(11.5 * fontScale)),
                        color: theme.textMuted,
                        fontStyle: "italic",
                      }}
                    >
                      │ {ln.text}
                    </Text>
                  );
                }
                return (
                  <Text
                    key={idx}
                    numberOfLines={2}
                    style={{
                      fontSize: Math.max(9.5, Math.round(12 * fontScale)),
                      lineHeight: Math.max(13, Math.round(16 * fontScale)),
                      color: theme.text,
                    }}
                  >
                    {ln.text}
                  </Text>
                );
              })
            ) : (
              <Text
                style={{
                  fontSize: Math.max(10, Math.round(12.5 * fontScale)),
                  color: theme.textDim,
                }}
              >
                Empty card (tap Edit)
              </Text>
            )}
          </View>
        )}
        </View>
      </View>
      {selected && !readOnly ? (
        <View
          {...resizePanResponder.panHandlers}
          hitSlop={10}
          style={[
            styles.cornerResizeHandle,
            { backgroundColor: theme.accent, borderColor: theme.bg },
          ]}
        />
      ) : null}
    </Animated.View>
  );
});

// ---------------------------------------------------------------------------
// Main CanvasEditor component
// ---------------------------------------------------------------------------

export interface CanvasEditorProps {
  /** Optional current page ID so camera auto-fits when switching between canvas pages. */
  nodeId?: number;
  /** Optional workspace ID so built-in AI Brief, hydration, and linked note saves can call vault APIs directly. */
  wsId?: number;
  body: string;
  allNodes: TrackrNode[];
  server: SavedServer;
  onOpenNode: (node: TrackrNode) => void;
  onOpenWikilink: (target: string) => void;
  onSaveBody: (nextBodyMd: string) => void;
  onEnsureNodeBody?: (nodeId: number) => void;
  /** Optional async hydration callback for `body_omitted` linked notes. */
  onHydrateNode?: (id: number) => Promise<TrackrNode | null>;
  /** Optional callback to save edits made inside the Linked Note slide-up sheet. */
  onSaveLinkedNode?: (nodeId: number, patch: { title?: string; body?: string }) => Promise<void>;
  /** Optional callback for generating an AI Brief card on the canvas. */
  onAiBrief?: (prompt: string, context: string) => Promise<string | null>;
  readOnly?: boolean;
  /** Optional callback fired on canvas pan/drag gesture start/end so an outer ScrollView can pause scrolling. */
  onGestureActiveChange?: (active: boolean) => void;
}

export function CanvasEditor({
  nodeId,
  wsId,
  body,
  allNodes,
  server,
  onOpenNode,
  onOpenWikilink,
  onSaveBody,
  onEnsureNodeBody,
  onHydrateNode,
  onSaveLinkedNode,
  onAiBrief,
  readOnly = false,
  onGestureActiveChange,
}: CanvasEditorProps) {
  const { theme } = useTheme();
  const { height: winHeight } = useWindowDimensions();
  const [expandedStage, setExpandedStage] = useState(false);
  const [moreToolsOpen, setMoreToolsOpen] = useState(false);
  const stageHeight = expandedStage
    ? Math.max(540, Math.round(winHeight * 0.78))
    : Math.max(460, Math.round(winHeight * 0.58));

  const initialSplit = useMemo(() => splitCanvasBody(body), []);
  const [prose, setProse] = useState<string>(initialSplit.prose);
  const [doc, setDoc] = useState<CanvasDocument>(() => parseCanvasDocument(body));
  const [undoStack, setUndoStack] = useState<CanvasDocument[]>([]);
  const [redoStack, setRedoStack] = useState<CanvasDocument[]>([]);
  const undoStackRef = useRef<CanvasDocument[]>([]);
  const redoStackRef = useRef<CanvasDocument[]>([]);
  const docRef = useRef<CanvasDocument>(doc);
  docRef.current = doc;
  const proseRef = useRef<string>(prose);
  proseRef.current = prose;
  const lastEmittedRef = useRef<string>(body);
  const prevNodeIdRef = useRef<number | undefined>(nodeId);
  const onGestureActiveChangeRef = useRef(onGestureActiveChange);
  onGestureActiveChangeRef.current = onGestureActiveChange;
  const gestureActiveRef = useRef(false);
  const setGestureActive = useCallback((active: boolean) => {
    if (gestureActiveRef.current === active) return;
    gestureActiveRef.current = active;
    onGestureActiveChangeRef.current?.(active);
  }, []);
  const edgeLayerRef = useRef<CanvasEdgeLayerHandle | null>(null);

  useEffect(() => {
    return () => {
      if (gestureActiveRef.current) {
        gestureActiveRef.current = false;
        onGestureActiveChangeRef.current?.(false);
      }
    };
  }, []);

  // Viewport pan & zoom state (live pan/pinch gestures run on Animated.Values and commit on release)
  const [stageSize, setStageSize] = useState({ width: 340, height: 440 });
  const stageSizeRef = useRef(stageSize);
  stageSizeRef.current = stageSize;
  const [zoom, setZoom] = useState(0.85);
  const zoomRef = useRef(zoom);
  const committedZoomRef = useRef(zoom);
  const [pan, setPan] = useState({ x: 30, y: 30 });
  const panRef = useRef(pan);
  const committedPanRef = useRef(pan);
  const viewportGestureActiveRef = useRef(false);
  const gestureTxAnim = useRef(new Animated.Value(0)).current;
  const gestureTyAnim = useRef(new Animated.Value(0)).current;
  const gestureScaleAnim = useRef(new Animated.Value(1)).current;
  const didInitialFitRef = useRef(false);

  useLayoutEffect(() => {
    committedPanRef.current = pan;
    committedZoomRef.current = zoom;
    if (!viewportGestureActiveRef.current) {
      panRef.current = pan;
      zoomRef.current = zoom;
      gestureTxAnim.setValue(0);
      gestureTyAnim.setValue(0);
      gestureScaleAnim.setValue(1);
    }
  }, [pan.x, pan.y, zoom, gestureTxAnim, gestureTyAnim, gestureScaleAnim]);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [connectMode, setConnectMode] = useState(false);
  const [connectFromId, setConnectFromId] = useState<string | null>(null);
  const [showNotes, setShowNotes] = useState(false);

  // Modals / BottomSheets
  const [editNodeId, setEditNodeId] = useState<string | null>(null);
  const [editFieldText, setEditFieldText] = useState("");
  const [editSubpathDraft, setEditSubpathDraft] = useState("");
  const [pagePickerOpen, setPagePickerOpen] = useState(false);
  const [pageSearch, setPageSearch] = useState("");
  const [pickedPageIds, setPickedPageIds] = useState<Set<number>>(() => new Set());
  const [addLinkOpen, setAddLinkOpen] = useState(false);
  const [newLinkUrl, setNewLinkUrl] = useState("https://");
  const [edgesSheetOpen, setEdgesSheetOpen] = useState(false);
  const [editingEdgeId, setEditingEdgeId] = useState<string | null>(null);
  const [edgeLabelDraft, setEdgeLabelDraft] = useState("");
  const [tidySheetOpen, setTidySheetOpen] = useState(false);
  const [noteSheetTab, setNoteSheetTab] = useState<"linked" | "notes">("notes");
  const [peekLinkedPage, setPeekLinkedPage] = useState<TrackrNode | null>(null);
  const [peekSubpath, setPeekSubpath] = useState<string | undefined>(undefined);
  const [peekShowFull, setPeekShowFull] = useState(false);
  const [linkedEditMode, setLinkedEditMode] = useState(false);
  const [linkedTitleDraft, setLinkedTitleDraft] = useState("");
  const [linkedBodyDraft, setLinkedBodyDraft] = useState("");
  const [savingLinkedNote, setSavingLinkedNote] = useState(false);
  const [hydratingLinkedId, setHydratingLinkedId] = useState<number | null>(null);
  const [hydratedPagesById, setHydratedPagesById] = useState<Record<number, TrackrNode>>({});
  const [activeFrameIdx, setActiveFrameIdx] = useState(0);
  const [localLocked, setLocalLocked] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [pullBusy, setPullBusy] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ id: string; at: number } | null>(null);

  const showStatusNotice = useCallback((msg: string) => {
    setStatusNotice(msg);
    if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    statusTimerRef.current = setTimeout(() => {
      setStatusNotice(null);
      statusTimerRef.current = null;
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    };
  }, []);

  const hasParseError = Boolean(doc.parseError);
  const effectiveReadOnly = readOnly || localLocked || hasParseError;

  // Lookup helpers for linked pages (merging locally hydrated copies so bodies stay fresh)
  const activePages = useMemo(
    () =>
      allNodes
        .filter((n) => !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n))
        .map((n) => hydratedPagesById[n.id] ?? n),
    [allNodes, hydratedPagesById],
  );

  const pagesById = useMemo(
    () => new Map(activePages.map((n) => [n.id, n])),
    [activePages],
  );

  const pagesByLowerTitle = useMemo(() => {
    const map = new Map<string, TrackrNode>();
    for (const n of activePages) {
      map.set(n.title.trim().toLowerCase(), n);
    }
    for (const n of activePages) {
      for (const alias of parseAliases(n.props)) {
        const key = alias.toLowerCase();
        if (key && !map.has(key)) map.set(key, n);
      }
    }
    return map;
  }, [activePages]);

  const hydrateNodeById = useCallback(
    async (targetId: number): Promise<TrackrNode | null> => {
      const existing = pagesById.get(targetId) ?? null;
      if (existing && !existing.body_omitted) return existing;
      if (onHydrateNode) {
        try {
          const loaded = await onHydrateNode(targetId);
          if (loaded) {
            setHydratedPagesById((prev) => ({ ...prev, [loaded.id]: loaded }));
            return loaded;
          }
        } catch {
          // fall through
        }
      }
      if (wsId && server?.activeUrl) {
        try {
          const loaded = await trackrApi.getNode(server, wsId, targetId);
          if (loaded) {
            setHydratedPagesById((prev) => ({ ...prev, [loaded.id]: loaded }));
            return loaded;
          }
        } catch {
          // fall through
        }
      }
      onEnsureNodeBody?.(targetId);
      return existing;
    },
    [pagesById, onHydrateNode, wsId, server, onEnsureNodeBody],
  );

  const livePeekLinkedPage = useMemo(
    () => (peekLinkedPage ? (pagesById.get(peekLinkedPage.id) ?? peekLinkedPage) : null),
    [peekLinkedPage, pagesById],
  );

  useEffect(() => {
    if (showNotes && noteSheetTab === "linked" && livePeekLinkedPage?.body_omitted) {
      let cancelled = false;
      setHydratingLinkedId(livePeekLinkedPage.id);
      void hydrateNodeById(livePeekLinkedPage.id).finally(() => {
        if (!cancelled) setHydratingLinkedId(null);
      });
      return () => {
        cancelled = true;
      };
    }
    return undefined;
  }, [showNotes, noteSheetTab, livePeekLinkedPage?.id, livePeekLinkedPage?.body_omitted, hydrateNodeById]);

  useEffect(() => {
    if (livePeekLinkedPage && !livePeekLinkedPage.body_omitted && linkedEditMode) {
      setLinkedTitleDraft((cur) => (cur ? cur : livePeekLinkedPage.title || ""));
      setLinkedBodyDraft((cur) => (cur ? cur : livePeekLinkedPage.body_md || ""));
    }
  }, [livePeekLinkedPage, linkedEditMode]);

  const resolveLinkedPage = useCallback(
    (node: CanvasNode): TrackrNode | null => {
      if (node.type !== "file") return null;
      if (node.nodeId && pagesById.has(node.nodeId)) {
        return pagesById.get(node.nodeId) ?? null;
      }
      if (node.file) {
        const cleanTitle = canvasFileDisplayTitle(node.file).toLowerCase();
        return pagesByLowerTitle.get(cleanTitle) ?? null;
      }
      return null;
    },
    [pagesById, pagesByLowerTitle],
  );

  // Persist helper — blocked whenever read-only or raw canvas JSON failed to parse so we never wipe corrupted diagrams
  const emitSave = useCallback(
    (nextDoc: CanvasDocument, nextProse: string) => {
      if (effectiveReadOnly || docRef.current.parseError || nextDoc.parseError) return;
      const json = serializeCanvasDocument(nextDoc);
      const nextBody = joinCanvasBody(nextProse, json);
      lastEmittedRef.current = nextBody;
      onSaveBody(nextBody);
    },
    [onSaveBody, effectiveReadOnly],
  );

  // Keep emitSave outside React state updater functions so side effects never run during render/commit
  const commitDoc = useCallback(
    (updater: (prev: CanvasDocument) => CanvasDocument) => {
      if (effectiveReadOnly || docRef.current.parseError) return;
      const prev = docRef.current;
      const next = updater(prev);
      if (next === prev) return;
      const nextUndo = [...undoStackRef.current.slice(-39), prev];
      undoStackRef.current = nextUndo;
      redoStackRef.current = [];
      setUndoStack(nextUndo);
      setRedoStack([]);
      docRef.current = next;
      setDoc(next);
      emitSave(next, proseRef.current);
    },
    [emitSave, effectiveReadOnly],
  );

  const handleUndo = useCallback(() => {
    if (effectiveReadOnly || docRef.current.parseError) return;
    const stack = undoStackRef.current;
    if (stack.length === 0) return;
    const prev = stack[stack.length - 1];
    const nextUndo = stack.slice(0, -1);
    const nextRedo = [...redoStackRef.current.slice(-39), docRef.current];
    undoStackRef.current = nextUndo;
    redoStackRef.current = nextRedo;
    setUndoStack(nextUndo);
    setRedoStack(nextRedo);
    docRef.current = prev;
    setDoc(prev);
    emitSave(prev, proseRef.current);
    void Haptics.selectionAsync();
  }, [emitSave, effectiveReadOnly]);

  const handleRedo = useCallback(() => {
    if (effectiveReadOnly || docRef.current.parseError) return;
    const stack = redoStackRef.current;
    if (stack.length === 0) return;
    const next = stack[stack.length - 1];
    const nextRedo = stack.slice(0, -1);
    const nextUndo = [...undoStackRef.current.slice(-39), docRef.current];
    undoStackRef.current = nextUndo;
    redoStackRef.current = nextRedo;
    setUndoStack(nextUndo);
    setRedoStack(nextRedo);
    docRef.current = next;
    setDoc(next);
    emitSave(next, proseRef.current);
    void Haptics.selectionAsync();
  }, [emitSave, effectiveReadOnly]);

  const handleProseChange = useCallback(
    (nextProse: string) => {
      if (effectiveReadOnly || docRef.current.parseError) return;
      proseRef.current = nextProse;
      setProse(nextProse);
      emitSave(docRef.current, nextProse);
    },
    [emitSave, effectiveReadOnly],
  );

  // Fit viewport to all cards
  const fitToView = useCallback(
    (nodesToFit: CanvasNode[] = docRef.current.nodes, size = stageSizeRef.current) => {
      if (nodesToFit.length === 0) {
        const defaultPan = { x: 24, y: 24 };
        zoomRef.current = 0.9;
        panRef.current = defaultPan;
        setZoom(0.9);
        setPan(defaultPan);
        return;
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of nodesToFit) {
        if (n.x < minX) minX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.x + n.width > maxX) maxX = n.x + n.width;
        if (n.y + n.height > maxY) maxY = n.y + n.height;
      }
      const pad = 40;
      const bw = Math.max(120, maxX - minX);
      const bh = Math.max(100, maxY - minY);
      const availW = Math.max(160, size.width - pad * 2);
      const availH = Math.max(160, size.height - pad * 2);
      const nextZoom = Number(
        Math.max(0.28, Math.min(1.25, Math.min(availW / bw, availH / bh))).toFixed(2),
      );
      const cx = minX + bw / 2;
      const cy = minY + bh / 2;
      const nextPan = {
        x: Math.round(size.width / 2 - cx * nextZoom),
        y: Math.round(size.height / 2 - cy * nextZoom),
      };
      zoomRef.current = nextZoom;
      panRef.current = nextPan;
      setZoom(nextZoom);
      setPan(nextPan);
    },
    [],
  );

  // Sync external body prop or nodeId changes (e.g. switching canvas pages, lazy body load, restoring history)
  useEffect(() => {
    const switchedNode = nodeId !== prevNodeIdRef.current;
    if (switchedNode) {
      prevNodeIdRef.current = nodeId;
      didInitialFitRef.current = false;
      edgeLayerRef.current?.clearDragPreview();
      setGestureActive(false);
      setShowNotes(false);
      setEditNodeId(null);
      setEditFieldText("");
      setPagePickerOpen(false);
      setPageSearch("");
      setAddLinkOpen(false);
      setNewLinkUrl("https://");
      setEdgesSheetOpen(false);
      setEditingEdgeId(null);
      setEdgeLabelDraft("");
      undoStackRef.current = [];
      redoStackRef.current = [];
      setUndoStack([]);
      setRedoStack([]);
    }
    if (!switchedNode && body === lastEmittedRef.current) return;
    lastEmittedRef.current = body;
    const split = splitCanvasBody(body);
    const parsed = parseCanvasDocument(body);
    proseRef.current = split.prose;
    docRef.current = parsed;
    setProse(split.prose);
    setDoc(parsed);
    edgeLayerRef.current?.clearDragPreview();
    setSelectedNodeId(null);
    setConnectFromId(null);
    setConnectMode(false);
    if (!switchedNode) {
      setEditNodeId((cur) => (cur && parsed.nodes.some((n) => n.id === cur) ? cur : null));
      setEditingEdgeId((cur) => (cur && parsed.edges.some((e) => e.id === cur) ? cur : null));
    }
    didInitialFitRef.current = false;
    if (
      parsed.nodes.length > 0 &&
      stageSizeRef.current.width > 0 &&
      stageSizeRef.current.height > 0
    ) {
      didInitialFitRef.current = true;
      fitToView(parsed.nodes, stageSizeRef.current);
    } else if (parsed.nodes.length === 0) {
      const defaultPan = { x: 24, y: 24 };
      zoomRef.current = 0.9;
      panRef.current = defaultPan;
      setZoom(0.9);
      setPan(defaultPan);
    }
  }, [body, nodeId, fitToView, setGestureActive]);

  const onStageLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setStageSize({ width, height });
      stageSizeRef.current = { width, height };
      if (!didInitialFitRef.current && docRef.current.nodes.length > 0) {
        didInitialFitRef.current = true;
        fitToView(docRef.current.nodes, { width, height });
      }
    }
  };

  // Background pan + two-finger pinch-to-zoom responder (GPU Animated.Values during gesture, single commit on release)
  const panOriginRef = useRef({ x: 0, y: 0 });
  const bgMovedRef = useRef(false);
  const pinchRef = useRef<{ dist: number; midX: number; midY: number } | null>(null);

  const applyLiveViewport = (nextPan: { x: number; y: number }, nextZoom: number) => {
    panRef.current = nextPan;
    zoomRef.current = nextZoom;
    const delta = computeCanvasGestureDeltaTransform(
      committedPanRef.current,
      committedZoomRef.current,
      nextPan,
      nextZoom,
      stageSizeRef.current,
    );
    gestureScaleAnim.setValue(delta.scale);
    gestureTxAnim.setValue(delta.tx);
    gestureTyAnim.setValue(delta.ty);
  };

  const commitLiveViewport = () => {
    viewportGestureActiveRef.current = false;
    const finalPan = { ...panRef.current };
    const finalZoom = zoomRef.current;
    const changed =
      finalPan.x !== committedPanRef.current.x ||
      finalPan.y !== committedPanRef.current.y ||
      finalZoom !== committedZoomRef.current;
    if (changed) {
      setZoom(finalZoom);
      setPan(finalPan);
    } else {
      gestureTxAnim.setValue(0);
      gestureTyAnim.setValue(0);
      gestureScaleAnim.setValue(1);
    }
  };

  const bgPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (evt, g) =>
        (evt.nativeEvent.touches?.length ?? 0) >= 2 || Math.abs(g.dx) > 3 || Math.abs(g.dy) > 3,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt) => {
        viewportGestureActiveRef.current = true;
        panOriginRef.current = { ...panRef.current };
        bgMovedRef.current = false;
        pinchRef.current = null;
        const touches = evt.nativeEvent.touches;
        if (touches && touches.length >= 2) {
          const [a, b] = [touches[0], touches[1]];
          pinchRef.current = {
            dist: Math.max(1, Math.hypot(b.pageX - a.pageX, b.pageY - a.pageY)),
            midX: (a.locationX + b.locationX) / 2,
            midY: (a.locationY + b.locationY) / 2,
          };
          bgMovedRef.current = true;
        }
        setGestureActive(true);
      },
      onPanResponderMove: (evt, g) => {
        const touches = evt.nativeEvent.touches;
        if (touches && touches.length >= 2) {
          bgMovedRef.current = true;
          const [a, b] = [touches[0], touches[1]];
          const curDist = Math.max(1, Math.hypot(b.pageX - a.pageX, b.pageY - a.pageY));
          const curMidX = (a.locationX + b.locationX) / 2;
          const curMidY = (a.locationY + b.locationY) / 2;
          if (!pinchRef.current) {
            pinchRef.current = { dist: curDist, midX: curMidX, midY: curMidY };
            return;
          }
          const stepped = computePinchStep(
            pinchRef.current.dist,
            pinchRef.current.midX,
            pinchRef.current.midY,
            curDist,
            curMidX,
            curMidY,
            zoomRef.current,
            panRef.current,
          );
          pinchRef.current = { dist: curDist, midX: curMidX, midY: curMidY };
          applyLiveViewport(stepped.pan, stepped.zoom);
          return;
        }
        if (pinchRef.current) {
          // Transitioned back from 2 fingers to 1 — re-anchor pan origin cleanly
          pinchRef.current = null;
          panOriginRef.current = {
            x: panRef.current.x - g.dx,
            y: panRef.current.y - g.dy,
          };
        }
        if (Math.hypot(g.dx, g.dy) >= 4) {
          bgMovedRef.current = true;
          const nextPan = {
            x: Math.round(panOriginRef.current.x + g.dx),
            y: Math.round(panOriginRef.current.y + g.dy),
          };
          applyLiveViewport(nextPan, zoomRef.current);
        }
      },
      onPanResponderRelease: () => {
        pinchRef.current = null;
        setGestureActive(false);
        if (bgMovedRef.current) {
          commitLiveViewport();
        } else {
          viewportGestureActiveRef.current = false;
          setSelectedNodeId(null);
          setConnectMode(false);
          setConnectFromId(null);
        }
      },
      onPanResponderTerminate: () => {
        pinchRef.current = null;
        setGestureActive(false);
        if (bgMovedRef.current) {
          commitLiveViewport();
        } else {
          viewportGestureActiveRef.current = false;
        }
      },
    }),
  ).current;

  // Viewport center in world coordinates
  const viewportCenterWorld = useCallback(() => {
    const z = Math.max(0.25, zoomRef.current);
    const p = panRef.current;
    const size = stageSizeRef.current;
    return {
      x: Math.round((size.width / 2 - p.x) / z),
      y: Math.round((size.height / 2 - p.y) / z),
    };
  }, []);

  // Add cards
  const addTextCard = () => {
    if (effectiveReadOnly) return;
    const center = viewportCenterWorld();
    const w = 230;
    const h = 120;
    const newNode: CanvasNode = {
      id: generateCanvasId(),
      type: "text",
      x: center.x - Math.round(w / 2),
      y: center.y - Math.round(h / 2),
      width: w,
      height: h,
      text: "New note",
    };
    commitDoc((prev) => ({ ...prev, nodes: [...prev.nodes, newNode] }));
    setSelectedNodeId(newNode.id);
    setEditNodeId(newNode.id);
    setEditFieldText(newNode.text ?? "");
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const addLabelCard = () => {
    if (effectiveReadOnly) return;
    const center = viewportCenterWorld();
    const w = 210;
    const h = 52;
    const newNode: CanvasNode = {
      id: generateCanvasId(),
      type: "text",
      cardStyle: "label",
      x: center.x - Math.round(w / 2),
      y: center.y - Math.round(h / 2),
      width: w,
      height: h,
      text: "Section label",
    };
    commitDoc((prev) => ({ ...prev, nodes: [...prev.nodes, newNode] }));
    setSelectedNodeId(newNode.id);
    setEditNodeId(newNode.id);
    setEditFieldText(newNode.text ?? "");
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const toggleTextCardStyle = (id: string) => {
    void Haptics.selectionAsync();
    commitDoc((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => {
        if (n.id !== id || n.type !== "text") return n;
        const nextLabel = n.cardStyle !== "label";
        return {
          ...n,
          cardStyle: nextLabel ? "label" : undefined,
          height: nextLabel ? Math.min(n.height, 64) : Math.max(n.height, 120),
        };
      }),
    }));
  };

  const applyTidyLayout = (mode: MobileLayoutMode) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    commitDoc((prev) => layoutMobileCanvasNodes(prev, mode, selectedNodeId));
    setTidySheetOpen(false);
    setTimeout(() => fitToView(), 60);
  };

  const addSelectedPages = (pages: TrackrNode[]) => {
    if (effectiveReadOnly || pages.length === 0) return;
    const center = viewportCenterWorld();
    const w = 230;
    const h = 130;
    const gap = 28;
    const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(pages.length))));
    const added: CanvasNode[] = pages.map((page, idx) => ({
      id: generateCanvasId(),
      type: "file",
      x: center.x - Math.round(w / 2) + (idx % cols) * (w + gap),
      y: center.y - Math.round(h / 2) + Math.floor(idx / cols) * (h + gap),
      width: w,
      height: h,
      file: `${page.title}.md`,
    }));
    commitDoc((prev) => ({ ...prev, nodes: [...prev.nodes, ...added] }));
    setSelectedNodeId(added[0].id);
    setPagePickerOpen(false);
    setPageSearch("");
    setPickedPageIds(new Set());
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const addGroupCard = () => {
    if (effectiveReadOnly) return;
    const center = viewportCenterWorld();
    const w = 360;
    const h = 240;
    const newNode: CanvasNode = {
      id: generateCanvasId(),
      type: "group",
      x: center.x - Math.round(w / 2),
      y: center.y - Math.round(h / 2),
      width: w,
      height: h,
      label: "Group",
    };
    commitDoc((prev) => ({ ...prev, nodes: [newNode, ...prev.nodes] }));
    setSelectedNodeId(newNode.id);
    setEditNodeId(newNode.id);
    setEditFieldText("Group");
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const addFileCard = (page: TrackrNode) => {
    if (effectiveReadOnly) return;
    const center = viewportCenterWorld();
    const w = 230;
    const h = 130;
    const newNode: CanvasNode = {
      id: generateCanvasId(),
      type: "file",
      x: center.x - Math.round(w / 2),
      y: center.y - Math.round(h / 2),
      width: w,
      height: h,
      file: `${page.title}.md`,
    };
    commitDoc((prev) => ({ ...prev, nodes: [...prev.nodes, newNode] }));
    setSelectedNodeId(newNode.id);
    setPagePickerOpen(false);
    setPageSearch("");
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const addLinkCard = () => {
    if (effectiveReadOnly) return;
    const clean = newLinkUrl.trim();
    if (!clean) return;
    const center = viewportCenterWorld();
    const w = 240;
    const h = 100;
    const newNode: CanvasNode = {
      id: generateCanvasId(),
      type: "link",
      x: center.x - Math.round(w / 2),
      y: center.y - Math.round(h / 2),
      width: w,
      height: h,
      url: clean,
    };
    commitDoc((prev) => ({ ...prev, nodes: [...prev.nodes, newNode] }));
    setSelectedNodeId(newNode.id);
    setAddLinkOpen(false);
    setNewLinkUrl("https://");
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const openLinkedNoteSheet = useCallback(
    (page: TrackrNode, opts?: { subpath?: string; startEditing?: boolean }) => {
      setPeekLinkedPage(page);
      setPeekSubpath(opts?.subpath);
      setPeekShowFull(false);
      setLinkedEditMode(Boolean(opts?.startEditing && !effectiveReadOnly));
      setLinkedTitleDraft(page.title || "");
      setLinkedBodyDraft(page.body_md || "");
      setNoteSheetTab("linked");
      setShowNotes(true);
    },
    [effectiveReadOnly],
  );

  const handleSaveLinkedNote = useCallback(async () => {
    if (!livePeekLinkedPage || effectiveReadOnly || savingLinkedNote) return;
    const nextTitle = linkedTitleDraft.trim() || livePeekLinkedPage.title || "Untitled";
    const nextBody = linkedBodyDraft;
    setSavingLinkedNote(true);
    try {
      if (onSaveLinkedNode) {
        await onSaveLinkedNode(livePeekLinkedPage.id, {
          title: nextTitle,
          body: nextBody,
        });
      } else if (wsId && server?.activeUrl) {
        await trackrApi.updateNode(server, wsId, livePeekLinkedPage.id, {
          title: nextTitle,
          body_md: nextBody,
        });
      }
      const updatedNode: TrackrNode = {
        ...livePeekLinkedPage,
        title: nextTitle,
        body_md: nextBody,
        body_omitted: false,
      };
      setHydratedPagesById((prev) => ({ ...prev, [updatedNode.id]: updatedNode }));
      setPeekLinkedPage(updatedNode);

      // Keep matching canvas file card path synced if title changed
      if (nextTitle !== livePeekLinkedPage.title) {
        const oldLower = livePeekLinkedPage.title.trim().toLowerCase();
        commitDoc((prev) => ({
          ...prev,
          nodes: prev.nodes.map((n) => {
            if (n.type !== "file") return n;
            const matchesId = n.nodeId === livePeekLinkedPage.id;
            const matchesTitle =
              n.file && canvasFileDisplayTitle(n.file).toLowerCase() === oldLower;
            if (!matchesId && !matchesTitle) return n;
            return { ...n, file: `${nextTitle}.md` };
          }),
        }));
      }

      setLinkedEditMode(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showStatusNotice(`Saved "${nextTitle}"`);
    } catch (err) {
      showStatusNotice(err instanceof Error ? err.message : "Could not save note");
    } finally {
      setSavingLinkedNote(false);
    }
  }, [
    livePeekLinkedPage,
    effectiveReadOnly,
    savingLinkedNote,
    linkedTitleDraft,
    linkedBodyDraft,
    onSaveLinkedNode,
    wsId,
    server,
    commitDoc,
    showStatusNotice,
  ]);

  const handlePullLinkedNotes = useCallback(
    async (anchor: CanvasNode) => {
      if (effectiveReadOnly || pullBusy) return;
      setPullBusy(true);
      try {
        const currentDoc = docRef.current;
        const existingTitles = new Set<string>();
        const existingNodeIds = new Set<number>();
        for (const cn of currentDoc.nodes) {
          if (cn.type === "file") {
            if (cn.nodeId) existingNodeIds.add(cn.nodeId);
            if (cn.file) existingTitles.add(canvasFileDisplayTitle(cn.file).toLowerCase());
          }
        }

        const extractLinkPages = (rawBody: string): string[] => {
          const out: string[] = [];
          const re = /!?\[\[([^\[\]\n]+)\]\]/g;
          let m: RegExpExecArray | null;
          while ((m = re.exec(rawBody)) !== null) {
            const parsed = parseWikilinkTarget(m[1]);
            if (parsed.page) out.push(parsed.page);
          }
          return out;
        };

        const discovered = new Map<
          number,
          { vaultNode: TrackrNode; direction: "outgoing" | "backlink" }
        >();
        const anchorLookupKeys = new Set<string>();

        if (anchor.type === "file") {
          let linked = resolveLinkedPage(anchor);
          if (linked?.body_omitted) {
            linked = (await hydrateNodeById(linked.id)) ?? linked;
          }
          const anchorTitle = linked?.title || canvasFileDisplayTitle(anchor.file || "");
          if (anchorTitle) anchorLookupKeys.add(anchorTitle.toLowerCase());
          if (linked) {
            for (const al of parseAliases(linked.props)) {
              anchorLookupKeys.add(al.toLowerCase());
            }
          }
          if (linked?.body_md) {
            for (const refTitle of extractLinkPages(linked.body_md)) {
              const hit = pagesByLowerTitle.get(refTitle.toLowerCase());
              if (
                hit &&
                hit.id !== nodeId &&
                hit.id !== linked.id &&
                !existingNodeIds.has(hit.id) &&
                !existingTitles.has(hit.title.trim().toLowerCase()) &&
                !discovered.has(hit.id)
              ) {
                discovered.set(hit.id, { vaultNode: hit, direction: "outgoing" });
              }
            }
          }
        } else if (anchor.type === "text" && anchor.text) {
          for (const refTitle of extractLinkPages(anchor.text)) {
            anchorLookupKeys.add(refTitle.toLowerCase());
            const hit = pagesByLowerTitle.get(refTitle.toLowerCase());
            if (
              hit &&
              hit.id !== nodeId &&
              !existingNodeIds.has(hit.id) &&
              !existingTitles.has(hit.title.trim().toLowerCase()) &&
              !discovered.has(hit.id)
            ) {
              discovered.set(hit.id, { vaultNode: hit, direction: "outgoing" });
            }
          }
        }

        // Backlinks: vault pages whose body references anchor title/aliases
        if (anchorLookupKeys.size > 0) {
          for (const candidate of activePages) {
            if (candidate.id === nodeId || !candidate.body_md) continue;
            if (existingNodeIds.has(candidate.id)) continue;
            const cLower = candidate.title.trim().toLowerCase();
            if (existingTitles.has(cLower) || anchorLookupKeys.has(cLower)) continue;
            if (discovered.has(candidate.id)) continue;
            const refs = extractLinkPages(candidate.body_md);
            if (refs.some((r) => anchorLookupKeys.has(r.toLowerCase()))) {
              discovered.set(candidate.id, { vaultNode: candidate, direction: "backlink" });
            }
          }
        }

        const list = Array.from(discovered.values()).slice(0, 12);
        if (list.length === 0) {
          showStatusNotice("No new linked notes found for this card");
          return;
        }

        const cardW = 230;
        const cardH = 130;
        const acx = anchor.x + anchor.width / 2;
        const acy = anchor.y + anchor.height / 2;
        const radius = Math.max(290, 210 + list.length * 24);
        // Fan out cleanly on the right arc for <= 5 items, full radial ring for larger clusters
        const spread = list.length <= 5 ? Math.min(Math.PI * 0.82, Math.max(0.55, (list.length - 1) * 0.36)) : Math.PI * 2;
        const startAngle = list.length <= 5 ? -spread / 2 : -Math.PI / 2;

        const newNodes: CanvasNode[] = [];
        const newEdges: CanvasEdge[] = [];

        list.forEach((item, idx) => {
          const angle =
            list.length === 1
              ? 0
              : list.length <= 5
                ? startAngle + (spread * idx) / (list.length - 1)
                : startAngle + (spread * idx) / list.length;
          const nx = Math.round((acx + Math.cos(angle) * radius - cardW / 2) / 20) * 20;
          const ny = Math.round((acy + Math.sin(angle) * radius - cardH / 2) / 20) * 20;
          const newCard: CanvasNode = {
            id: generateCanvasId(),
            type: "file",
            file: `${item.vaultNode.title}.md`,
            nodeId: item.vaultNode.id,
            x: nx,
            y: ny,
            width: cardW,
            height: cardH,
          };
          newNodes.push(newCard);
          newEdges.push({
            id: generateCanvasId(),
            fromNode: item.direction === "outgoing" ? anchor.id : newCard.id,
            toNode: item.direction === "outgoing" ? newCard.id : anchor.id,
            toEnd: "arrow",
            lineStyle: item.direction === "backlink" ? "dashed" : "solid",
          });
        });

        commitDoc((prev) => ({
          ...prev,
          nodes: [...prev.nodes, ...newNodes],
          edges: [...prev.edges, ...newEdges],
        }));
        setSelectedNodeId(newNodes[0].id);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showStatusNotice(
          `Pulled ${newNodes.length} linked ${newNodes.length === 1 ? "note" : "notes"}`,
        );
      } finally {
        setPullBusy(false);
      }
    },
    [
      effectiveReadOnly,
      pullBusy,
      resolveLinkedPage,
      hydrateNodeById,
      pagesByLowerTitle,
      nodeId,
      activePages,
      commitDoc,
      showStatusNotice,
    ],
  );

  const handleAiBrief = useCallback(async () => {
    if (effectiveReadOnly || aiBusy || docRef.current.nodes.length === 0) return;
    setAiBusy(true);
    try {
      const currentDoc = docRef.current;
      const sel = selectedNodeId
        ? currentDoc.nodes.find((n) => n.id === selectedNodeId) ?? null
        : null;

      // Determine cluster: selected group contents, or selected card + direct neighbors, or whole canvas
      let scopeNodes: CanvasNode[] = currentDoc.nodes;
      if (sel) {
        if (sel.type === "group") {
          const kids = new Set(cardsInsideMobileGroup(sel, currentDoc.nodes));
          const subset = currentDoc.nodes.filter((n) => n.id === sel.id || kids.has(n.id));
          if (subset.length > 1) scopeNodes = subset;
        } else {
          const neighborIds = new Set<string>([sel.id]);
          for (const e of currentDoc.edges) {
            if (e.fromNode === sel.id) neighborIds.add(e.toNode);
            if (e.toNode === sel.id) neighborIds.add(e.fromNode);
          }
          if (neighborIds.size > 1) {
            scopeNodes = currentDoc.nodes.filter((n) => neighborIds.has(n.id));
          }
        }
      }

      // Hydrate any body_omitted linked file cards in scope
      const resolvedBodies = new Map<string, { title: string; content: string }>();
      for (const n of scopeNodes) {
        if (n.type === "file") {
          let linked = resolveLinkedPage(n);
          if (linked?.body_omitted) {
            linked = (await hydrateNodeById(linked.id)) ?? linked;
          }
          const title = linked?.title || canvasFileDisplayTitle(n.file || "");
          const rawBody = linked?.body_md || "";
          const content = n.subpath ? extractMarkdownSubpath(rawBody, n.subpath) : rawBody;
          resolvedBodies.set(n.id, {
            title: n.subpath ? `${title} ${n.subpath}` : title,
            content: content.slice(0, 900),
          });
        }
      }

      const scopeIds = new Set(scopeNodes.map((n) => n.id));
      const scopeEdges = currentDoc.edges.filter(
        (e) => scopeIds.has(e.fromNode) && scopeIds.has(e.toNode),
      );

      const labelFor = (id: string): string => {
        const hit = resolvedBodies.get(id);
        if (hit) return hit.title;
        const n = currentDoc.nodes.find((x) => x.id === id);
        if (!n) return id;
        if (n.type === "group") return n.label || "Group";
        if (n.type === "link") return n.url || "Link";
        if (n.type === "file") return canvasFileDisplayTitle(n.file || "");
        return (n.text || "").split("\n")[0].replace(/^#+\s*/, "").trim().slice(0, 40) || "Card";
      };

      const contextParts: string[] = [];
      for (const n of scopeNodes) {
        if (n.type === "group") {
          contextParts.push(`[Group] ${n.label || "Untitled Group"}`);
        } else if (n.type === "file") {
          const info = resolvedBodies.get(n.id);
          contextParts.push(
            `[Page] ${info?.title || canvasFileDisplayTitle(n.file || "")}\n${info?.content || "(empty)"}`,
          );
        } else if (n.type === "link") {
          contextParts.push(`[Link] ${n.url || ""}`);
        } else {
          contextParts.push(`[Card]\n${(n.text || "").slice(0, 800)}`);
        }
      }
      if (scopeEdges.length > 0) {
        contextParts.push(
          "[Connections]\n" +
            scopeEdges
              .map(
                (e) =>
                  `- ${labelFor(e.fromNode)} -> ${labelFor(e.toNode)}${e.label ? ` (${e.label})` : ""}`,
              )
              .join("\n"),
        );
      }

      const context = contextParts.join("\n\n");
      const prompt =
        "Synthesize this canvas into a concise, structured Markdown brief with a short title heading, key themes, connections, and next steps.";

      let briefText: string | null = null;
      if (onAiBrief) {
        try {
          briefText = await onAiBrief(prompt, context);
        } catch {
          briefText = null;
        }
      } else if (wsId && server?.activeUrl) {
        try {
          const res = await trackrApi.aiComplete(server, wsId, {
            prompt,
            context,
            mode: "canvas_brief",
          });
          briefText = (res.text || res.answer || "").trim() || null;
        } catch {
          briefText = null;
        }
      }

      // Clean local outline fallback when AI is unavailable or unconfigured
      if (!briefText || !briefText.trim()) {
        const groups = scopeNodes.filter((n) => n.type === "group");
        const cards = scopeNodes.filter((n) => n.type !== "group");
        const lines: string[] = ["## Canvas Brief"];
        if (groups.length > 0) {
          lines.push(
            `**Groups (${groups.length}):** ${groups.map((g) => g.label || "Group").join(", ")}`,
          );
        }
        lines.push(`**Cards (${cards.length}):**`);
        for (const c of cards.slice(0, 8)) {
          const summary = labelFor(c.id);
          const snippet =
            c.type === "file"
              ? (resolvedBodies.get(c.id)?.content || "")
                  .replace(/\s+/g, " ")
                  .trim()
                  .slice(0, 80)
              : c.type === "text"
                ? (c.text || "")
                    .split("\n")
                    .slice(1)
                    .join(" ")
                    .replace(/\s+/g, " ")
                    .trim()
                    .slice(0, 80)
                : "";
          lines.push(snippet ? `- **${summary}** — ${snippet}` : `- **${summary}**`);
        }
        if (cards.length > 8) {
          lines.push(`- _+${cards.length - 8} more cards_`);
        }
        if (scopeEdges.length > 0) {
          lines.push(`**Links (${scopeEdges.length}):**`);
          for (const e of scopeEdges.slice(0, 5)) {
            lines.push(
              `- ${labelFor(e.fromNode)} → ${labelFor(e.toNode)}${e.label ? ` (${e.label})` : ""}`,
            );
          }
        }
        briefText = lines.join("\n");
      }

      // Place brief card cleanly to the right of scope bounds
      let maxX = -Infinity;
      let minY = Infinity;
      for (const n of scopeNodes) {
        if (n.x + n.width > maxX) maxX = n.x + n.width;
        if (n.y < minY) minY = n.y;
      }
      const center = viewportCenterWorld();
      const briefW = 300;
      const briefH = 220;
      const bx = Number.isFinite(maxX) ? Math.round((maxX + 60) / 20) * 20 : center.x - briefW / 2;
      const by = Number.isFinite(minY) ? Math.round(minY / 20) * 20 : center.y - briefH / 2;

      const briefNode: CanvasNode = {
        id: generateCanvasId(),
        type: "text",
        color: "6",
        x: bx,
        y: by,
        width: briefW,
        height: briefH,
        text: briefText.trim(),
      };
      commitDoc((prev) => ({ ...prev, nodes: [...prev.nodes, briefNode] }));
      setSelectedNodeId(briefNode.id);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showStatusNotice("Added AI Brief card to canvas");
    } finally {
      setAiBusy(false);
    }
  }, [
    effectiveReadOnly,
    aiBusy,
    selectedNodeId,
    resolveLinkedPage,
    hydrateNodeById,
    onAiBrief,
    wsId,
    server,
    viewportCenterWorld,
    commitDoc,
    showStatusNotice,
  ]);

  // Card selection, double-tap linked note sheet & connect workflow
  const handleSelectCard = useCallback(
    (id: string) => {
      void Haptics.selectionAsync();
      if (connectMode) {
        if (!connectFromId) {
          setConnectFromId(id);
          setSelectedNodeId(id);
          return;
        }
        if (connectFromId === id) {
          setConnectFromId(null);
          setConnectMode(false);
          return;
        }
        const fromId = connectFromId;
        const newEdge: CanvasEdge = {
          id: generateCanvasId(),
          fromNode: fromId,
          toNode: id,
          toEnd: "arrow",
        };
        commitDoc((prev) => ({
          ...prev,
          edges: [...prev.edges, newEdge],
        }));
        setConnectFromId(null);
        setConnectMode(false);
        setSelectedNodeId(id);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        return;
      }

      const now = Date.now();
      const prevTap = lastTapRef.current;
      lastTapRef.current = { id, at: now };
      if (prevTap && prevTap.id === id && now - prevTap.at < 340) {
        lastTapRef.current = null;
        const tappedNode = docRef.current.nodes.find((n) => n.id === id) ?? null;
        if (tappedNode?.type === "file") {
          const linked = resolveLinkedPage(tappedNode);
          if (linked) {
            setSelectedNodeId(id);
            openLinkedNoteSheet(linked, {
              subpath: tappedNode.subpath,
              startEditing: !effectiveReadOnly,
            });
            return;
          }
        }
        if (
          tappedNode &&
          (tappedNode.type === "text" || tappedNode.type === "group" || tappedNode.type === "link")
        ) {
          setSelectedNodeId(id);
          if (!effectiveReadOnly) {
            setEditNodeId(tappedNode.id);
            if (tappedNode.type === "text") setEditFieldText(tappedNode.text ?? "");
            else if (tappedNode.type === "group") setEditFieldText(tappedNode.label ?? "");
            else if (tappedNode.type === "link") setEditFieldText(tappedNode.url ?? "");
          }
          return;
        }
      }

      setSelectedNodeId((prev) => (prev === id ? null : id));
    },
    [
      commitDoc,
      connectFromId,
      connectMode,
      resolveLinkedPage,
      openLinkedNoteSheet,
      effectiveReadOnly,
    ],
  );

  // Route live edge preview updates directly into memoized CanvasEdgeLayer (0 CanvasEditor/card re-renders)
  const handleDragMove = useCallback((id: string, x: number, y: number) => {
    edgeLayerRef.current?.scheduleDragPreview(id, x, y);
  }, []);

  const handleDragCancel = useCallback((id: string) => {
    edgeLayerRef.current?.clearDragPreview(id);
  }, []);

  const handleDragEnd = useCallback(
    (id: string, x: number, y: number) => {
      edgeLayerRef.current?.clearDragPreview();
      commitDoc((prev) => moveNodeWithGroupChildren(prev, id, x, y));
    },
    [commitDoc],
  );

  const handlePressEdgeLabel = useCallback((edge: CanvasEdge) => {
    setEditingEdgeId(edge.id);
    setEdgeLabelDraft(edge.label ?? "");
    setEdgesSheetOpen(true);
  }, []);

  const handleResizePreview = useCallback((id: string, width: number, height: number) => {
    edgeLayerRef.current?.scheduleResizePreview(id, width, height);
  }, []);

  const handleCornerResizeCancel = useCallback((id: string) => {
    edgeLayerRef.current?.clearResizePreview(id);
  }, []);

  const handleCornerResizeEnd = useCallback(
    (id: string, width: number, height: number) => {
      edgeLayerRef.current?.clearResizePreview();
      commitDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) => (n.id === id ? { ...n, width, height } : n)),
      }));
    },
    [commitDoc],
  );

  const toggleGroupCollapsed = useCallback(
    (groupId: string) => {
      void Haptics.selectionAsync();
      commitDoc((prev) => toggleMobileGroupCollapsed(prev, groupId));
    },
    [commitDoc],
  );

  const fitGroupToContents = useCallback(
    (groupId: string) => {
      void Haptics.selectionAsync();
      commitDoc((prev) => fitMobileGroupToContents(prev, groupId));
    },
    [commitDoc],
  );

  const cycleGroupFillStyle = useCallback(
    (groupId: string) => {
      void Haptics.selectionAsync();
      commitDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) => {
          if (n.id !== groupId) return n;
          const cur = n.fillStyle ?? "tinted";
          const next = cur === "tinted" ? "outline" : cur === "outline" ? "solid" : "tinted";
          return { ...n, fillStyle: next };
        }),
      }));
    },
    [commitDoc],
  );

  const duplicateNode = useCallback(
    (nodeId: string) => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const newId = generateCanvasId();
      commitDoc((prev) => duplicateMobileNode(prev, nodeId, newId).doc);
      setSelectedNodeId(newId);
    },
    [commitDoc],
  );

  const selectedNode = useMemo(
    () => doc.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [doc.nodes, selectedNodeId],
  );

  const editingNode = useMemo(
    () => doc.nodes.find((n) => n.id === editNodeId) ?? null,
    [doc.nodes, editNodeId],
  );

  const openEditSelected = () => {
    if (effectiveReadOnly || !selectedNode) return;
    setEditNodeId(selectedNode.id);
    if (selectedNode.type === "text") setEditFieldText(selectedNode.text ?? "");
    else if (selectedNode.type === "group") setEditFieldText(selectedNode.label ?? "");
    else if (selectedNode.type === "link") setEditFieldText(selectedNode.url ?? "");
    else if (selectedNode.type === "file") {
      setEditFieldText(selectedNode.file ?? "");
      setEditSubpathDraft(selectedNode.subpath ?? "");
    }
  };

  const saveEditNode = () => {
    if (effectiveReadOnly || !editingNode) return;
    commitDoc((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => {
        if (n.id !== editingNode.id) return n;
        if (n.type === "text") return { ...n, text: editFieldText };
        if (n.type === "group") return { ...n, label: editFieldText.trim() || undefined };
        if (n.type === "link") return { ...n, url: editFieldText.trim() };
        if (n.type === "file") {
          const cleanSub = editSubpathDraft.trim();
          const normalizedSub = cleanSub
            ? cleanSub.startsWith("#")
              ? cleanSub
              : `#${cleanSub}`
            : undefined;
          return { ...n, file: editFieldText.trim(), subpath: normalizedSub };
        }
        return n;
      }),
    }));
    setEditNodeId(null);
    setEditSubpathDraft("");
  };

  const setNodeColor = (id: string, color?: string) => {
    void Haptics.selectionAsync();
    commitDoc((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.id === id ? { ...n, color } : n)),
    }));
  };

  const resizeNode = (id: string, dw: number, dh: number) => {
    void Haptics.selectionAsync();
    commitDoc((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) =>
        n.id === id
          ? {
              ...n,
              width: Math.max(120, Math.min(900, n.width + dw)),
              height: Math.max(64, Math.min(720, n.height + dh)),
            }
          : n,
      ),
    }));
  };

  const deleteNode = (id: string) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    commitDoc((prev) => ({
      nodes: prev.nodes.filter((n) => n.id !== id),
      edges: prev.edges.filter((e) => e.fromNode !== id && e.toNode !== id),
    }));
    if (selectedNodeId === id) setSelectedNodeId(null);
    if (connectFromId === id) {
      setConnectFromId(null);
      setConnectMode(false);
    }
  };

  const updateEdge = (edgeId: string, patch: Partial<CanvasEdge>) => {
    commitDoc((prev) => ({
      ...prev,
      edges: prev.edges.map((e) => (e.id === edgeId ? { ...e, ...patch } : e)),
    }));
  };

  const deleteEdge = (edgeId: string) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    commitDoc((prev) => ({
      ...prev,
      edges: prev.edges.filter((e) => e.id !== edgeId),
    }));
    if (editingEdgeId === edgeId) setEditingEdgeId(null);
  };

  const adjustZoom = (delta: number) => {
    const prev = zoomRef.current;
    const next = Number(Math.max(0.25, Math.min(2.0, prev + delta)).toFixed(2));
    if (next === prev) return;
    const ratio = next / prev;
    const size = stageSizeRef.current;
    zoomRef.current = next;
    setZoom(next);
    setPan((p) => {
      const nextPan = {
        x: Math.round(size.width / 2 - (size.width / 2 - p.x) * ratio),
        y: Math.round(size.height / 2 - (size.height / 2 - p.y) * ratio),
      };
      panRef.current = nextPan;
      return nextPan;
    });
  };

  const resetZoom100 = () => {
    const prev = zoomRef.current;
    if (prev === 1) return;
    const ratio = 1 / prev;
    const size = stageSizeRef.current;
    zoomRef.current = 1;
    setZoom(1);
    setPan((p) => {
      const nextPan = {
        x: Math.round(size.width / 2 - (size.width / 2 - p.x) * ratio),
        y: Math.round(size.height / 2 - (size.height / 2 - p.y) * ratio),
      };
      panRef.current = nextPan;
      return nextPan;
    });
  };

  // Hidden cards inside collapsed groups
  const hiddenByCollapsed = useMemo(
    () => hiddenIdsByCollapsedGroups(doc.nodes),
    [doc.nodes],
  );

  // Ordered nodes: groups first (background), then regular cards (excluding collapsed children)
  const orderedNodes = useMemo(() => {
    const groups = doc.nodes.filter((n) => n.type === "group" && !hiddenByCollapsed.has(n.id));
    const cards = doc.nodes.filter((n) => n.type !== "group" && !hiddenByCollapsed.has(n.id));
    return [...groups, ...cards];
  }, [doc.nodes, hiddenByCollapsed]);

  const groupChildCountById = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of doc.nodes) {
      if (n.type === "group") {
        map.set(n.id, cardsInsideMobileGroup(n, doc.nodes).length);
      }
    }
    return map;
  }, [doc.nodes]);

  const nodeById = useMemo(
    () => new Map(doc.nodes.map((n) => [n.id, n])),
    [doc.nodes],
  );

  const groupFrames = useMemo(
    () =>
      doc.nodes
        .filter((n) => n.type === "group")
        .sort((a, b) => (Math.abs(a.y - b.y) > 80 ? a.y - b.y : a.x - b.x)),
    [doc.nodes],
  );

  const jumpToFrame = (delta: number) => {
    if (groupFrames.length === 0) return;
    void Haptics.selectionAsync();
    const nextIdx = (activeFrameIdx + delta + groupFrames.length) % groupFrames.length;
    setActiveFrameIdx(nextIdx);
    const frame = groupFrames[nextIdx];
    const size = stageSizeRef.current;
    const pad = 44;
    const nextZoom = Number(
      Math.max(0.3, Math.min(1.15, Math.min((size.width - pad * 2) / Math.max(1, frame.width), (size.height - pad * 2) / Math.max(1, frame.height)))).toFixed(2),
    );
    zoomRef.current = nextZoom;
    setZoom(nextZoom);
    const cx = frame.x + frame.width / 2;
    const cy = frame.y + frame.height / 2;
    const nextPan = {
      x: Math.round(size.width / 2 - cx * nextZoom),
      y: Math.round(size.height / 2 - cy * nextZoom),
    };
    panRef.current = nextPan;
    setPan(nextPan);
    setSelectedNodeId(frame.id);
  };

  const resolveFirstWikilinkPage = (node: CanvasNode | null): TrackrNode | null => {
    if (!node) return null;
    if (node.type === "file") return resolveLinkedPage(node);
    if (node.type === "text" && node.text) {
      const m = node.text.match(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/);
      if (m?.[1]) {
        return pagesByLowerTitle.get(m[1].trim().toLowerCase()) ?? null;
      }
    }
    return null;
  };

  const connectedNodeIds = useMemo(() => {
    const ids = new Set<string>();
    for (const e of doc.edges) {
      ids.add(e.fromNode);
      ids.add(e.toNode);
    }
    return ids;
  }, [doc.edges]);

  const filteredPages = useMemo(() => {
    const q = pageSearch.trim().toLowerCase();
    if (!q) return activePages.slice(0, 60);
    return activePages
      .filter((p) => p.title.toLowerCase().includes(q))
      .slice(0, 60);
  }, [activePages, pageSearch]);

  const nodeSummaryLabel = (nodeId: string): string => {
    const n = nodeById.get(nodeId);
    if (!n) return "Card";
    if (n.type === "file") return canvasFileDisplayTitle(n.file || "");
    if (n.type === "group") return n.label || "Group";
    if (n.type === "link") return n.url || "Link";
    const firstLine = (n.text || "").split("\n")[0].trim();
    return firstLine.slice(0, 26) || "Text card";
  };

  const dotStep = Math.max(12, Math.round(24 * zoom));
  const dotOffX = ((pan.x % dotStep) + dotStep) % dotStep;
  const dotOffY = ((pan.y % dotStep) + dotStep) % dotStep;
  const dotColor = theme.mode === "light" ? "rgba(55, 53, 47, 0.16)" : "rgba(255, 255, 255, 0.14)";
  const defaultEdgeStroke = theme.mode === "light" ? "rgba(55, 53, 47, 0.45)" : "rgba(255, 255, 255, 0.36)";

  return (
    <View style={styles.container}>
      {/* Mobile-First Top Toolbar: 4 primary tools + More overflow tray */}
      <View
        style={[
          styles.toolbar,
          { backgroundColor: theme.bgCard, borderColor: theme.border },
        ]}
      >
        {!effectiveReadOnly ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Select and pan tool"
              accessibilityState={{ selected: !connectMode }}
              onPress={() => {
                void Haptics.selectionAsync();
                setConnectMode(false);
                setConnectFromId(null);
              }}
              style={[
                styles.primaryToolBtn,
                {
                  backgroundColor: !connectMode ? theme.accentBg : theme.pillBg,
                  borderColor: !connectMode ? theme.accentBorder : theme.border,
                },
              ]}
            >
              <Text style={[styles.toolBtnText, { color: !connectMode ? theme.accent : theme.text }]}>
                Select
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add note card"
              onPress={addTextCard}
              style={[styles.primaryToolBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
            >
              <IconPlus size={14} color={theme.text} />
              <Text style={[styles.toolBtnText, { color: theme.text }]}>Note</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Connect cards"
              accessibilityState={{ selected: connectMode }}
              onPress={() => {
                void Haptics.selectionAsync();
                if (connectMode) {
                  setConnectMode(false);
                  setConnectFromId(null);
                } else {
                  setConnectMode(true);
                  setConnectFromId(selectedNodeId);
                }
              }}
              style={[
                styles.primaryToolBtn,
                {
                  backgroundColor: connectMode ? theme.accentBg : theme.pillBg,
                  borderColor: connectMode ? theme.accentBorder : theme.border,
                },
              ]}
            >
              <IconCanvas size={14} color={connectMode ? theme.accent : theme.text} />
              <Text style={[styles.toolBtnText, { color: connectMode ? theme.accent : theme.text }]}>
                Connect
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Undo last change"
              onPress={handleUndo}
              disabled={undoStack.length === 0}
              style={[
                styles.primaryToolBtn,
                {
                  backgroundColor: theme.pillBg,
                  borderColor: theme.border,
                  opacity: undoStack.length === 0 ? 0.4 : 1,
                },
              ]}
            >
              <Text style={[styles.toolBtnText, { color: theme.text }]}>↶ Undo</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open canvas notes"
              onPress={() => {
                setNoteSheetTab("notes");
                setShowNotes(true);
              }}
              style={[
                styles.primaryToolBtn,
                {
                  backgroundColor: showNotes ? theme.accentBg : theme.pillBg,
                  borderColor: showNotes ? theme.accentBorder : theme.border,
                },
              ]}
            >
              <IconFileText size={14} color={showNotes ? theme.accent : theme.textSoft} />
              <Text style={[styles.toolBtnText, { color: showNotes ? theme.accent : theme.textSoft }]}>
                Notes
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Fit canvas to view"
              onPress={() => fitToView()}
              style={[styles.primaryToolBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
            >
              <Text style={[styles.toolBtnText, { color: theme.textSoft }]}>Fit</Text>
            </Pressable>
          </>
        )}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="More canvas tools"
          accessibilityState={{ expanded: moreToolsOpen }}
          onPress={() => {
            void Haptics.selectionAsync();
            setMoreToolsOpen((v) => !v);
          }}
          style={[
            styles.primaryToolBtn,
            {
              backgroundColor: moreToolsOpen ? theme.accentBg : theme.pillBg,
              borderColor: moreToolsOpen ? theme.accentBorder : theme.border,
            },
          ]}
        >
          <Text style={[styles.toolBtnText, { color: moreToolsOpen ? theme.accent : theme.textSoft }]}>
            {moreToolsOpen ? "More ▴" : "More ▾"}
          </Text>
        </Pressable>
      </View>

      {/* Overflow Tools Tray */}
      {moreToolsOpen ? (
        <View
          style={[
            styles.moreToolsTray,
            { backgroundColor: theme.bgCard, borderColor: theme.border },
          ]}
        >
          {!effectiveReadOnly && (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Redo"
                onPress={handleRedo}
                disabled={redoStack.length === 0}
                style={[
                  styles.toolBtn,
                  {
                    backgroundColor: theme.pillBg,
                    borderColor: theme.border,
                    opacity: redoStack.length === 0 ? 0.4 : 1,
                  },
                ]}
              >
                <Text style={[styles.toolBtnText, { color: theme.text }]}>↷ Redo</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  addLabelCard();
                  setMoreToolsOpen(false);
                }}
                style={[styles.toolBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
              >
                <Text style={[styles.toolBtnText, { color: theme.text }]}>T Label</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setMoreToolsOpen(false);
                  setPagePickerOpen(true);
                }}
                style={[styles.toolBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
              >
                <IconFile size={14} color={theme.text} />
                <Text style={[styles.toolBtnText, { color: theme.text }]}>Pages</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setMoreToolsOpen(false);
                  setAddLinkOpen(true);
                }}
                style={[styles.toolBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
              >
                <IconLink size={14} color={theme.text} />
                <Text style={[styles.toolBtnText, { color: theme.text }]}>Link</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  addGroupCard();
                  setMoreToolsOpen(false);
                }}
                style={[styles.toolBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
              >
                <IconFolder size={14} color={theme.text} />
                <Text style={[styles.toolBtnText, { color: theme.text }]}>Group</Text>
              </Pressable>
            </>
          )}

          <Pressable
            onPress={() => {
              setMoreToolsOpen(false);
              setEdgesSheetOpen(true);
            }}
            style={[styles.toolBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
          >
            <Text style={[styles.toolBtnText, { color: theme.textSoft }]}>
              Edges ({doc.edges.length})
            </Text>
          </Pressable>

          {!effectiveReadOnly && doc.nodes.length >= 2 ? (
            <Pressable
              onPress={() => {
                setMoreToolsOpen(false);
                setTidySheetOpen(true);
              }}
              style={[styles.toolBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
            >
              <Text style={[styles.toolBtnText, { color: theme.textSoft }]}>⊞ Tidy</Text>
            </Pressable>
          ) : null}

          {!effectiveReadOnly &&
          selectedNode &&
          (selectedNode.type === "file" || selectedNode.type === "text") ? (
            <Pressable
              disabled={pullBusy}
              onPress={() => {
                setMoreToolsOpen(false);
                void handlePullLinkedNotes(selectedNode);
              }}
              style={[
                styles.toolBtn,
                {
                  backgroundColor: theme.accentBg,
                  borderColor: theme.accentBorder,
                  opacity: pullBusy ? 0.6 : 1,
                },
              ]}
            >
              <Text style={[styles.toolBtnText, { color: theme.accent }]}>
                {pullBusy ? "✦ Pulling…" : "✦ Pull Links"}
              </Text>
            </Pressable>
          ) : null}

          {!effectiveReadOnly && doc.nodes.length > 0 ? (
            <Pressable
              disabled={aiBusy}
              onPress={() => {
                setMoreToolsOpen(false);
                void handleAiBrief();
              }}
              style={[
                styles.toolBtn,
                {
                  backgroundColor: theme.accentBg,
                  borderColor: theme.accentBorder,
                  opacity: aiBusy ? 0.6 : 1,
                },
              ]}
            >
              {aiBusy ? <ActivityIndicator size={12} color={theme.accent} /> : null}
              <Text style={[styles.toolBtnText, { color: theme.accent }]}>
                {aiBusy ? "✧ Thinking…" : "✧ AI Brief"}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            disabled={readOnly}
            onPress={() => {
              void Haptics.selectionAsync();
              setLocalLocked((prev) => {
                const next = !prev;
                if (next) {
                  setConnectMode(false);
                  setConnectFromId(null);
                  setEditNodeId(null);
                }
                return next;
              });
            }}
            style={[
              styles.toolBtn,
              {
                backgroundColor: effectiveReadOnly ? theme.warnBg : theme.pillBg,
                borderColor: effectiveReadOnly ? theme.warn : theme.border,
              },
            ]}
          >
            <Text
              style={[
                styles.toolBtnText,
                { color: effectiveReadOnly ? theme.warn : theme.textSoft },
              ]}
            >
              {effectiveReadOnly ? "🔒 Read-only" : "🔓 Lock"}
            </Text>
          </Pressable>

          {!effectiveReadOnly && (
            <Pressable
              onPress={() => {
                setMoreToolsOpen(false);
                setNoteSheetTab("notes");
                setShowNotes(true);
              }}
              style={[
                styles.toolBtn,
                {
                  backgroundColor: showNotes ? theme.accentBg : theme.pillBg,
                  borderColor: showNotes ? theme.accentBorder : theme.border,
                },
              ]}
            >
              <IconFileText size={14} color={showNotes ? theme.accent : theme.textSoft} />
              <Text style={[styles.toolBtnText, { color: showNotes ? theme.accent : theme.textSoft }]}>
                Notes
              </Text>
            </Pressable>
          )}

          {!effectiveReadOnly && (
            <Pressable
              onPress={() => {
                fitToView();
                setMoreToolsOpen(false);
              }}
              style={[styles.toolBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
            >
              <Text style={[styles.toolBtnText, { color: theme.textSoft }]}>Fit</Text>
            </Pressable>
          )}

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setExpandedStage((v) => !v);
            }}
            style={[
              styles.toolBtn,
              {
                backgroundColor: expandedStage ? theme.accentBg : theme.pillBg,
                borderColor: expandedStage ? theme.accentBorder : theme.border,
              },
            ]}
          >
            <Text style={[styles.toolBtnText, { color: expandedStage ? theme.accent : theme.textSoft }]}>
              {expandedStage ? "⤡ Compact" : "⤢ Tall"}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {/* Parse error warning banner — editing is blocked to prevent overwriting corrupted JSON */}
      {hasParseError ? (
        <View
          style={[
            styles.parseErrorBanner,
            { backgroundColor: theme.warnBg, borderColor: theme.warn },
          ]}
        >
          <IconAlertCircle size={16} color={theme.warn} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.parseErrorTitle, { color: theme.warn }]}>
              Canvas JSON could not be parsed
            </Text>
            <Text style={[styles.parseErrorSub, { color: theme.textSoft }]}>
              Editing is paused to avoid overwriting your raw diagram. ({doc.parseError})
            </Text>
          </View>
        </View>
      ) : null}

      {/* Compact indicator if page has accompanying Markdown notes (opens unified swipe-up sheet) */}
      {prose.trim() && !showNotes ? (
        <Pressable
          onPress={() => {
            setNoteSheetTab("notes");
            setShowNotes(true);
          }}
          style={[styles.prosePreviewBar, { backgroundColor: theme.bgCard, borderColor: theme.border }]}
        >
          <Text numberOfLines={2} style={{ color: theme.textSoft, fontSize: 12.5 }}>
            📝 {prose.trim()}
          </Text>
        </Pressable>
      ) : null}

      {/* Status feedback banner (Pull Links / AI Brief / Linked Note Save) */}
      {statusNotice ? (
        <View
          style={[
            styles.statusNoticeBanner,
            { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
          ]}
        >
          <Text style={[styles.connectBannerText, { color: theme.accent }]} numberOfLines={2}>
            {statusNotice}
          </Text>
          <Pressable onPress={() => setStatusNotice(null)} hitSlop={8}>
            <IconX size={14} color={theme.accent} />
          </Pressable>
        </View>
      ) : null}

      {/* Connect mode banner */}
      {connectMode ? (
        <View
          style={[
            styles.connectBanner,
            { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
          ]}
        >
          <Text style={[styles.connectBannerText, { color: theme.accent }]}>
            {connectFromId
              ? `Connecting from "${nodeSummaryLabel(connectFromId)}" — tap a target card`
              : "Tap a source card to start an arrow connection"}
          </Text>
          <Pressable
            onPress={() => {
              setConnectMode(false);
              setConnectFromId(null);
            }}
            hitSlop={8}
          >
            <IconX size={15} color={theme.accent} />
          </Pressable>
        </View>
      ) : null}

      {/* Interactive Canvas Viewport */}
      <View
        onLayout={onStageLayout}
        style={[
          styles.stage,
          { height: stageHeight, backgroundColor: theme.bg, borderColor: theme.borderStrong },
        ]}
      >
        {/* Static Dot Grid Background (zero re-renders during live pan/pinch, crisp at all zoom levels) */}
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Svg width={stageSize.width} height={stageSize.height}>
            <Defs>
              <Pattern
                id="canvasDotGrid"
                x={dotOffX}
                y={dotOffY}
                width={dotStep}
                height={dotStep}
                patternUnits="userSpaceOnUse"
              >
                <Circle cx={1.5} cy={1.5} r={1.15} fill={dotColor} />
              </Pattern>
            </Defs>
            <Rect
              x={0}
              y={0}
              width={stageSize.width}
              height={stageSize.height}
              fill="url(#canvasDotGrid)"
            />
          </Svg>
        </View>

        {/* Pan/Pinch Gesture Surface + GPU-Animated World Layer (edges, edge pills & cards) */}
        <View {...bgPanResponder.panHandlers} style={StyleSheet.absoluteFill}>
          <Animated.View
            pointerEvents="box-none"
            style={[
              StyleSheet.absoluteFill,
              {
                transform: [
                  { translateX: gestureTxAnim },
                  { translateY: gestureTyAnim },
                  { scale: gestureScaleAnim },
                ],
              },
            ]}
          >
            <CanvasEdgeLayer
              ref={edgeLayerRef}
              edges={doc.edges}
              nodeById={nodeById}
              hiddenByCollapsed={hiddenByCollapsed}
              selectedNodeId={selectedNodeId}
              panX={pan.x}
              panY={pan.y}
              zoom={zoom}
              stageWidth={stageSize.width}
              stageHeight={stageSize.height}
              accentColor={theme.accent}
              defaultEdgeStroke={defaultEdgeStroke}
              labelBg={theme.bgElevated}
              labelTextColor={theme.text}
              onPressEdgeLabel={handlePressEdgeLabel}
            />

            {/* Draggable Nodes */}
            {orderedNodes.map((node) => (
              <DraggableCard
                key={node.id}
                node={node}
                zoom={zoom}
                liveZoomRef={zoomRef}
                panX={pan.x}
                panY={pan.y}
                selected={selectedNodeId === node.id}
                isConnectSource={connectFromId === node.id}
                connectActive={connectMode}
                linkedPage={resolveLinkedPage(node)}
                readOnly={effectiveReadOnly}
                hasConnectedEdges={connectedNodeIds.has(node.id)}
                groupChildCount={node.type === "group" ? (groupChildCountById.get(node.id) ?? 0) : 0}
                onToggleGroupCollapse={toggleGroupCollapsed}
                onResizePreview={handleResizePreview}
                onCornerResizeCancel={handleCornerResizeCancel}
                onCornerResizeEnd={handleCornerResizeEnd}
                onSelect={handleSelectCard}
                onDragMove={handleDragMove}
                onDragEnd={handleDragEnd}
                onDragCancel={handleDragCancel}
                onGestureActiveChange={setGestureActive}
              />
            ))}
          </Animated.View>
        </View>

        {/* Empty state overlay */}
        {doc.nodes.length === 0 ? (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.emptyOverlay]}>
            {hasParseError ? (
              <>
                <IconAlertCircle size={24} color={theme.warn} />
                <Text style={[styles.emptyTitle, { color: theme.warn }]}>
                  Unable to render canvas
                </Text>
                <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                  Raw diagram data is preserved untouched. Fix the JSON in text view or on desktop.
                </Text>
              </>
            ) : (
              <>
                <IconCanvas size={24} color={theme.textDim} />
                <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>Empty Canvas</Text>
                <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                  Tap + Text, + Page, + Link, or + Group above to build your diagram.
                </Text>
              </>
            )}
          </View>
        ) : null}

        {/* Zoom HUD + Group Frame Stepper */}
        <View
          style={[
            styles.zoomHud,
            { backgroundColor: theme.surface, borderColor: theme.borderStrong },
          ]}
        >
          {groupFrames.length > 0 ? (
            <>
              <Pressable onPress={() => jumpToFrame(-1)} style={styles.zoomBtn} hitSlop={6}>
                <Text style={[styles.zoomBtnText, { color: theme.text }]}>‹</Text>
              </Pressable>
              <Pressable onPress={() => jumpToFrame(0)} style={styles.zoomPctBtn} hitSlop={6}>
                <Text style={[styles.zoomPctText, { color: theme.accent }]} numberOfLines={1}>
                  {(activeFrameIdx % groupFrames.length) + 1}/{groupFrames.length}
                </Text>
              </Pressable>
              <Pressable onPress={() => jumpToFrame(1)} style={styles.zoomBtn} hitSlop={6}>
                <Text style={[styles.zoomBtnText, { color: theme.text }]}>›</Text>
              </Pressable>
              <View style={[styles.zoomSep, { backgroundColor: theme.border }]} />
            </>
          ) : null}
          <Pressable onPress={() => adjustZoom(-0.15)} style={styles.zoomBtn} hitSlop={6}>
            <Text style={[styles.zoomBtnText, { color: theme.text }]}>-</Text>
          </Pressable>
          <Pressable onPress={resetZoom100} style={styles.zoomPctBtn} hitSlop={6}>
            <Text style={[styles.zoomPctText, { color: theme.textSoft }]}>
              {Math.round(zoom * 100)}%
            </Text>
          </Pressable>
          <Pressable onPress={() => adjustZoom(0.15)} style={styles.zoomBtn} hitSlop={6}>
            <Text style={[styles.zoomBtnText, { color: theme.text }]}>+</Text>
          </Pressable>
          <View style={[styles.zoomSep, { backgroundColor: theme.border }]} />
          <Pressable onPress={() => fitToView()} style={styles.zoomPctBtn} hitSlop={6}>
            <Text style={[styles.zoomPctText, { color: theme.accent }]}>Fit</Text>
          </Pressable>
        </View>
      </View>

      {/* Selected Card Inspector / Action Bar */}
      {selectedNode ? (
        <View
          style={[
            styles.inspector,
            { backgroundColor: theme.bgCard, borderColor: theme.borderStrong },
          ]}
        >
          <View style={styles.inspectorRow}>
            <Text style={[styles.inspectorTitle, { color: theme.text }]} numberOfLines={1}>
              {selectedNode.type.toUpperCase()} · {Math.round(selectedNode.width)}x
              {Math.round(selectedNode.height)}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
              {(() => {
                const linkedTarget = resolveFirstWikilinkPage(selectedNode);
                return linkedTarget ? (
                  <Pressable
                    onPress={() =>
                      openLinkedNoteSheet(linkedTarget, {
                        subpath: selectedNode.type === "file" ? selectedNode.subpath : undefined,
                        startEditing: selectedNode.type === "file" && !effectiveReadOnly,
                      })
                    }
                    style={[styles.inspBtn, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}
                  >
                    <IconFileText size={12} color={theme.accent} />
                    <Text style={[styles.inspBtnTxt, { color: theme.accent }]}>
                      {selectedNode.type === "file" && !effectiveReadOnly ? "Edit Note" : "Peek"}
                    </Text>
                  </Pressable>
                ) : null;
              })()}
              {selectedNode.type === "file" ? (
                <Pressable
                  onPress={() => {
                    const target = resolveLinkedPage(selectedNode);
                    if (target) {
                      onOpenNode(target);
                    } else if (selectedNode.file) {
                      onOpenWikilink(canvasFileDisplayTitle(selectedNode.file));
                    }
                  }}
                  style={[styles.inspBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
                >
                  <IconExternalLink size={12} color={theme.text} />
                  <Text style={[styles.inspBtnTxt, { color: theme.text }]}>Open</Text>
                </Pressable>
              ) : null}
              {!effectiveReadOnly &&
              (selectedNode.type === "file" || selectedNode.type === "text") ? (
                <Pressable
                  disabled={pullBusy}
                  onPress={() => void handlePullLinkedNotes(selectedNode)}
                  style={[
                    styles.inspBtn,
                    {
                      backgroundColor: theme.accentBg,
                      borderColor: theme.accentBorder,
                      opacity: pullBusy ? 0.6 : 1,
                    },
                  ]}
                >
                  <Text style={[styles.inspBtnTxt, { color: theme.accent }]}>
                    {pullBusy ? "✦…" : "✦ Pull Links"}
                  </Text>
                </Pressable>
              ) : null}
              {!effectiveReadOnly ? (
                <Pressable
                  disabled={aiBusy}
                  onPress={() => void handleAiBrief()}
                  style={[
                    styles.inspBtn,
                    {
                      backgroundColor: theme.pillBg,
                      borderColor: theme.border,
                      opacity: aiBusy ? 0.6 : 1,
                    },
                  ]}
                >
                  <Text style={[styles.inspBtnTxt, { color: theme.accent }]}>
                    {aiBusy ? "✧…" : "✧ AI Brief"}
                  </Text>
                </Pressable>
              ) : null}
              {!effectiveReadOnly && selectedNode.type === "text" ? (
                <Pressable
                  onPress={() => toggleTextCardStyle(selectedNode.id)}
                  style={[
                    styles.inspBtn,
                    {
                      backgroundColor: selectedNode.cardStyle === "label" ? theme.accentBg : theme.pillBg,
                      borderColor: selectedNode.cardStyle === "label" ? theme.accentBorder : theme.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.inspBtnTxt,
                      { color: selectedNode.cardStyle === "label" ? theme.accent : theme.text },
                    ]}
                  >
                    {selectedNode.cardStyle === "label" ? "▭ Card" : "T Label"}
                  </Text>
                </Pressable>
              ) : null}
              {selectedNode.type === "link" && selectedNode.url ? (
                <Pressable
                  onPress={() => void openSafeExternalUrl(selectedNode.url!)}
                  style={[styles.inspBtn, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}
                >
                  <IconExternalLink size={12} color={theme.accent} />
                  <Text style={[styles.inspBtnTxt, { color: theme.accent }]}>Open URL</Text>
                </Pressable>
              ) : null}
              {!effectiveReadOnly ? (
                <>
                  <Pressable
                    onPress={openEditSelected}
                    style={[styles.inspBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
                  >
                    <IconEdit size={12} color={theme.text} />
                    <Text style={[styles.inspBtnTxt, { color: theme.text }]}>Edit</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => duplicateNode(selectedNode.id)}
                    style={[styles.inspBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
                  >
                    <Text style={[styles.inspBtnTxt, { color: theme.text }]}>❐</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setConnectMode(true);
                      setConnectFromId(selectedNode.id);
                    }}
                    style={[styles.inspBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
                  >
                    <IconCanvas size={12} color={theme.text} />
                    <Text style={[styles.inspBtnTxt, { color: theme.text }]}>Connect</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => deleteNode(selectedNode.id)}
                    style={[styles.inspBtn, { backgroundColor: theme.errBg, borderColor: theme.err }]}
                  >
                    <IconTrash size={12} color={theme.err} />
                  </Pressable>
                </>
              ) : null}
            </View>
          </View>

          {!effectiveReadOnly && selectedNode.type === "group" ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              <Pressable
                onPress={() => toggleGroupCollapsed(selectedNode.id)}
                style={[
                  styles.inspBtn,
                  {
                    backgroundColor: selectedNode.collapsed ? theme.accentBg : theme.pillBg,
                    borderColor: selectedNode.collapsed ? theme.accentBorder : theme.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.inspBtnTxt,
                    { color: selectedNode.collapsed ? theme.accent : theme.text },
                  ]}
                >
                  {selectedNode.collapsed ? "▸ Expand" : "▾ Collapse"}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => fitGroupToContents(selectedNode.id)}
                style={[styles.inspBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
              >
                <Text style={[styles.inspBtnTxt, { color: theme.text }]}>⊞ Fit</Text>
              </Pressable>
              <Pressable
                onPress={() => cycleGroupFillStyle(selectedNode.id)}
                style={[styles.inspBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
              >
                <Text style={[styles.inspBtnTxt, { color: theme.text }]}>
                  Fill:{" "}
                  {selectedNode.fillStyle === "outline"
                    ? "Outline"
                    : selectedNode.fillStyle === "solid"
                      ? "Solid"
                      : "Tinted"}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {!effectiveReadOnly ? (
            <View style={styles.inspectorControlsRow}>
              {/* Color Presets 1-6 + Clear */}
              <View style={styles.colorRow}>
                <Pressable
                  onPress={() => setNodeColor(selectedNode.id, undefined)}
                  hitSlop={6}
                  style={[
                    styles.colorDot,
                    {
                      backgroundColor: theme.bgElevated,
                      borderColor: !selectedNode.color ? theme.accent : theme.borderStrong,
                      borderWidth: !selectedNode.color ? 2 : 1,
                    },
                  ]}
                >
                  <IconX size={10} color={theme.textMuted} />
                </Pressable>
                {CANVAS_COLOR_PRESETS.map((preset) => {
                  const active = selectedNode.color === preset.id;
                  return (
                    <Pressable
                      key={preset.id}
                      onPress={() => setNodeColor(selectedNode.id, preset.id)}
                      hitSlop={6}
                      style={[
                        styles.colorDot,
                        {
                          backgroundColor: preset.hex,
                          borderColor: active ? theme.text : "transparent",
                          borderWidth: active ? 2 : 0,
                        },
                      ]}
                    >
                      {active ? <IconCheck size={10} color="#ffffff" /> : null}
                    </Pressable>
                  );
                })}
              </View>

              {/* Resize controls */}
              <View style={styles.resizeRow}>
                <Text style={[styles.resizeLabel, { color: theme.textMuted }]}>W</Text>
                <Pressable
                  onPress={() => resizeNode(selectedNode.id, -40, 0)}
                  hitSlop={6}
                  style={[styles.resizeBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
                >
                  <Text style={[styles.resizeBtnText, { color: theme.text }]}>-</Text>
                </Pressable>
                <Pressable
                  onPress={() => resizeNode(selectedNode.id, 40, 0)}
                  hitSlop={6}
                  style={[styles.resizeBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
                >
                  <Text style={[styles.resizeBtnText, { color: theme.text }]}>+</Text>
                </Pressable>
                <Text style={[styles.resizeLabel, { color: theme.textMuted, marginLeft: 4 }]}>H</Text>
                <Pressable
                  onPress={() => resizeNode(selectedNode.id, 0, -30)}
                  hitSlop={6}
                  style={[styles.resizeBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
                >
                  <Text style={[styles.resizeBtnText, { color: theme.text }]}>-</Text>
                </Pressable>
                <Pressable
                  onPress={() => resizeNode(selectedNode.id, 0, 30)}
                  hitSlop={6}
                  style={[styles.resizeBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
                >
                  <Text style={[styles.resizeBtnText, { color: theme.text }]}>+</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Edit Card Content BottomSheet */}
      <BottomSheet
        visible={Boolean(editingNode)}
        onClose={() => setEditNodeId(null)}
        title={
          editingNode?.type === "group"
            ? "Edit Group Label"
            : editingNode?.type === "link"
              ? "Edit Link URL"
              : editingNode?.type === "file"
                ? "Edit Linked Page Path"
                : "Edit Card Text"
        }
        headerRight={
          <Pressable onPress={saveEditNode} style={[styles.sheetPrimaryBtn, { backgroundColor: theme.accent }]}>
            <Text style={[styles.sheetPrimaryText, { color: theme.accentText }]}>Save</Text>
          </Pressable>
        }
      >
        <View style={styles.sheetBody}>
          <TextInput
            value={editFieldText}
            onChangeText={setEditFieldText}
            multiline={editingNode?.type === "text"}
            autoFocus
            keyboardAppearance={theme.mode}
            placeholder={
              editingNode?.type === "link"
                ? "https://example.com"
                : editingNode?.type === "group"
                  ? "Group name"
                  : "Enter Markdown or text..."
            }
            placeholderTextColor={theme.textDim}
            style={[
              styles.sheetInput,
              editingNode?.type === "text" && { minHeight: 130, textAlignVertical: "top" },
              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
            ]}
          />
          {editingNode?.type === "file" ? (
            <View style={{ gap: 5 }}>
              <Text style={{ fontSize: 12, fontWeight: "600", color: theme.textMuted }}>
                Section / Block Subpath (optional)
              </Text>
              <TextInput
                value={editSubpathDraft}
                onChangeText={setEditSubpathDraft}
                placeholder="#Heading or #^block-id"
                placeholderTextColor={theme.textDim}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardAppearance={theme.mode}
                style={[
                  styles.sheetInput,
                  { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                ]}
              />
            </View>
          ) : null}
        </View>
      </BottomSheet>

      {/* Multi-Select Add Page(s) Picker BottomSheet */}
      <BottomSheet
        visible={pagePickerOpen}
        onClose={() => {
          setPagePickerOpen(false);
          setPickedPageIds(new Set());
        }}
        title={pickedPageIds.size > 0 ? `Add Pages (${pickedPageIds.size})` : "Add Pages to Canvas"}
        heightFraction={0.72}
        headerRight={
          pickedPageIds.size > 0 ? (
            <Pressable
              onPress={() => {
                const chosen = activePages.filter((p) => pickedPageIds.has(p.id));
                addSelectedPages(chosen);
              }}
              style={[styles.sheetPrimaryBtn, { backgroundColor: theme.accent }]}
            >
              <Text style={[styles.sheetPrimaryText, { color: theme.accentText }]}>
                Add ({pickedPageIds.size})
              </Text>
            </Pressable>
          ) : undefined
        }
      >
        <View style={styles.sheetBody}>
          <View style={[styles.searchRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
            <IconSearch size={15} color={theme.textMuted} />
            <TextInput
              value={pageSearch}
              onChangeText={setPageSearch}
              placeholder="Search pages (tap to select 1 or many)..."
              placeholderTextColor={theme.textDim}
              keyboardAppearance={theme.mode}
              style={[styles.searchInput, { color: theme.text }]}
            />
          </View>
          <ScrollView style={{ flex: 1, marginTop: 10 }} keyboardShouldPersistTaps="handled">
            {filteredPages.map((page) => {
              const checked = pickedPageIds.has(page.id);
              return (
                <Pressable
                  key={page.id}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setPickedPageIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(page.id)) next.delete(page.id);
                      else next.add(page.id);
                      return next;
                    });
                  }}
                  style={[
                    styles.pickerRow,
                    {
                      borderBottomColor: theme.rowSep,
                      backgroundColor: checked ? theme.accentBg : "transparent",
                      borderRadius: checked ? 8 : 0,
                      paddingHorizontal: 6,
                    },
                  ]}
                >
                  <IconFileText size={15} color={checked ? theme.accent : theme.textMuted} />
                  <Text style={[styles.pickerRowText, { color: theme.text }]} numberOfLines={1}>
                    {page.title || "Untitled"}
                  </Text>
                  {checked ? (
                    <IconCheck size={15} color={theme.accent} />
                  ) : (
                    <IconPlus size={14} color={theme.textMuted} />
                  )}
                </Pressable>
              );
            })}
            {filteredPages.length === 0 ? (
              <Text style={{ color: theme.textMuted, textAlign: "center", padding: 20 }}>
                No matching pages.
              </Text>
            ) : null}
          </ScrollView>
        </View>
      </BottomSheet>

      {/* Unified 70% Swipe-Up Note Sheet (Linked Note Peek + Canvas Page Notes) */}
      <BottomSheet
        visible={showNotes}
        onClose={() => setShowNotes(false)}
        title={noteSheetTab === "linked" && livePeekLinkedPage ? livePeekLinkedPage.title : "Canvas Notes"}
        heightFraction={0.72}
        headerRight={
          noteSheetTab === "linked" && livePeekLinkedPage ? (
            <Pressable
              onPress={() => {
                setShowNotes(false);
                onOpenNode(livePeekLinkedPage);
              }}
              style={[styles.sheetPrimaryBtn, { backgroundColor: theme.accent }]}
            >
              <Text style={[styles.sheetPrimaryText, { color: theme.accentText }]}>Full Page ↗</Text>
            </Pressable>
          ) : undefined
        }
      >
        <View style={[styles.sheetBody, { flex: 1 }]}>
          <View style={{ flexDirection: "row", gap: 8, marginBottom: 12 }}>
            {livePeekLinkedPage ? (
              <Pressable
                onPress={() => setNoteSheetTab("linked")}
                style={[
                  styles.edgeChip,
                  {
                    flex: 1,
                    alignItems: "center",
                    backgroundColor: noteSheetTab === "linked" ? theme.accentBg : theme.pillBg,
                    borderColor: noteSheetTab === "linked" ? theme.accentBorder : theme.border,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: noteSheetTab === "linked" ? theme.accent : theme.textSoft,
                  }}
                >
                  📄 {livePeekLinkedPage.title}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => setNoteSheetTab("notes")}
              style={[
                styles.edgeChip,
                {
                  flex: 1,
                  alignItems: "center",
                  backgroundColor: noteSheetTab === "notes" ? theme.accentBg : theme.pillBg,
                  borderColor: noteSheetTab === "notes" ? theme.accentBorder : theme.border,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: noteSheetTab === "notes" ? theme.accent : theme.textSoft,
                }}
              >
                📝 Page Notes
              </Text>
            </Pressable>
          </View>

          {noteSheetTab === "linked" && livePeekLinkedPage ? (
            <View style={{ flex: 1, gap: 10 }}>
              {/* Subpath pill + Read/Edit mode controls */}
              <View style={styles.linkedEditHeader}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                  {peekSubpath ? (
                    <Pressable
                      onPress={() => setPeekShowFull((v) => !v)}
                      style={[
                        styles.edgeChip,
                        {
                          backgroundColor: !peekShowFull ? theme.accentBg : theme.pillBg,
                          borderColor: !peekShowFull ? theme.accentBorder : theme.border,
                        },
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={{
                          fontSize: 11.5,
                          fontWeight: "600",
                          color: !peekShowFull ? theme.accent : theme.textSoft,
                        }}
                      >
                        {peekShowFull ? `Full Note (show ${peekSubpath})` : peekSubpath}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                {!effectiveReadOnly ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Pressable
                      onPress={() => {
                        if (!linkedEditMode) {
                          setLinkedTitleDraft(livePeekLinkedPage.title || "");
                          setLinkedBodyDraft(livePeekLinkedPage.body_md || "");
                        }
                        setLinkedEditMode((v) => !v);
                      }}
                      style={[
                        styles.edgeChip,
                        {
                          backgroundColor: linkedEditMode ? theme.accentBg : theme.pillBg,
                          borderColor: linkedEditMode ? theme.accentBorder : theme.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: "600",
                          color: linkedEditMode ? theme.accent : theme.textSoft,
                        }}
                      >
                        {linkedEditMode ? "Preview" : "Edit Note"}
                      </Text>
                    </Pressable>
                    {linkedEditMode ? (
                      <Pressable
                        disabled={savingLinkedNote || livePeekLinkedPage.body_omitted}
                        onPress={() => void handleSaveLinkedNote()}
                        style={[
                          styles.sheetPrimaryBtn,
                          {
                            backgroundColor: theme.accent,
                            opacity: savingLinkedNote || livePeekLinkedPage.body_omitted ? 0.5 : 1,
                          },
                        ]}
                      >
                        {savingLinkedNote ? (
                          <ActivityIndicator size={12} color={theme.accentText} />
                        ) : (
                          <Text style={[styles.sheetPrimaryText, { color: theme.accentText }]}>
                            Save
                          </Text>
                        )}
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
              </View>

              {livePeekLinkedPage.body_omitted || hydratingLinkedId === livePeekLinkedPage.id ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 14 }}>
                  <ActivityIndicator size="small" color={theme.accent} />
                  <Text style={{ color: theme.textMuted, fontSize: 13 }}>Hydrating note…</Text>
                </View>
              ) : linkedEditMode && !effectiveReadOnly ? (
                <View style={{ flex: 1, gap: 8 }}>
                  <TextInput
                    value={linkedTitleDraft}
                    onChangeText={setLinkedTitleDraft}
                    placeholder="Note title"
                    placeholderTextColor={theme.textDim}
                    keyboardAppearance={theme.mode}
                    style={[
                      styles.linkedTitleInput,
                      {
                        color: theme.text,
                        backgroundColor: theme.bgInput,
                        borderColor: theme.border,
                      },
                    ]}
                  />
                  <TextInput
                    value={linkedBodyDraft}
                    onChangeText={setLinkedBodyDraft}
                    placeholder="Write Markdown content..."
                    placeholderTextColor={theme.textDim}
                    multiline
                    keyboardAppearance={theme.mode}
                    style={[
                      styles.notesInput,
                      {
                        flex: 1,
                        minHeight: 200,
                        textAlignVertical: "top",
                        color: theme.text,
                        backgroundColor: theme.bgInput,
                        borderColor: theme.border,
                      },
                    ]}
                  />
                </View>
              ) : (
                <ScrollView style={{ flex: 1 }}>
                  {livePeekLinkedPage.body_md?.trim() ? (
                    <MarkdownView
                      text={
                        peekSubpath && !peekShowFull
                          ? extractMarkdownSubpath(livePeekLinkedPage.body_md, peekSubpath)
                          : livePeekLinkedPage.body_md
                      }
                      server={server}
                      onOpenWikilink={(t) => {
                        const parsed = parseWikilinkTarget(t);
                        const lookup = (parsed.page || t).trim().toLowerCase();
                        const hit = pagesByLowerTitle.get(lookup);
                        if (hit) {
                          openLinkedNoteSheet(hit, {
                            subpath: parsed.subpath || undefined,
                            startEditing: false,
                          });
                        } else {
                          setShowNotes(false);
                          onOpenWikilink(parsed.page || t);
                        }
                      }}
                    />
                  ) : (
                    <Text style={{ color: theme.textMuted, fontSize: 13 }}>Empty note.</Text>
                  )}
                </ScrollView>
              )}
            </View>
          ) : effectiveReadOnly ? (
            <ScrollView style={{ flex: 1 }}>
              {prose.trim() ? (
                <MarkdownView text={prose} server={server} onOpenWikilink={onOpenWikilink} />
              ) : (
                <Text style={{ color: theme.textMuted, fontSize: 13 }}>No page notes yet.</Text>
              )}
            </ScrollView>
          ) : (
            <TextInput
              value={prose}
              onChangeText={handleProseChange}
              placeholder="Write freeform Markdown notes for this canvas..."
              placeholderTextColor={theme.textDim}
              multiline
              keyboardAppearance={theme.mode}
              style={[
                styles.notesInput,
                {
                  flex: 1,
                  minHeight: 220,
                  textAlignVertical: "top",
                  color: theme.text,
                  backgroundColor: theme.bgInput,
                  borderColor: theme.border,
                },
              ]}
            />
          )}
        </View>
      </BottomSheet>

      {/* Tidy Auto-Layout BottomSheet */}
      <BottomSheet
        visible={tidySheetOpen}
        onClose={() => setTidySheetOpen(false)}
        title="Tidy Auto-Layout"
      >
        <View style={[styles.sheetBody, { gap: 10 }]}>
          <Pressable
            onPress={() => applyTidyLayout("tree")}
            style={[styles.pickerRow, { borderBottomColor: theme.rowSep, paddingVertical: 12 }]}
          >
            <Text style={[styles.pickerRowText, { color: theme.text }]}>⊤ Tree (Top-Down)</Text>
          </Pressable>
          <Pressable
            onPress={() => applyTidyLayout("flow")}
            style={[styles.pickerRow, { borderBottomColor: theme.rowSep, paddingVertical: 12 }]}
          >
            <Text style={[styles.pickerRowText, { color: theme.text }]}>⊢ Flow (Left-to-Right)</Text>
          </Pressable>
          <Pressable
            onPress={() => applyTidyLayout("grid")}
            style={[styles.pickerRow, { borderBottomColor: "transparent", paddingVertical: 12 }]}
          >
            <Text style={[styles.pickerRowText, { color: theme.text }]}>⊞ Neat Grid</Text>
          </Pressable>
        </View>
      </BottomSheet>

      {/* Add Link Card BottomSheet */}
      <BottomSheet
        visible={addLinkOpen}
        onClose={() => setAddLinkOpen(false)}
        title="Add Link Card"
        headerRight={
          <Pressable onPress={addLinkCard} style={[styles.sheetPrimaryBtn, { backgroundColor: theme.accent }]}>
            <Text style={[styles.sheetPrimaryText, { color: theme.accentText }]}>Add</Text>
          </Pressable>
        }
      >
        <View style={styles.sheetBody}>
          <TextInput
            value={newLinkUrl}
            onChangeText={setNewLinkUrl}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            keyboardAppearance={theme.mode}
            placeholder="https://..."
            placeholderTextColor={theme.textDim}
            style={[
              styles.sheetInput,
              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
            ]}
          />
        </View>
      </BottomSheet>

      {/* Edges Manager BottomSheet */}
      <BottomSheet
        visible={edgesSheetOpen}
        onClose={() => {
          setEdgesSheetOpen(false);
          setEditingEdgeId(null);
        }}
        title={`Connections (${doc.edges.length})`}
        maxHeightFraction={0.78}
      >
        <ScrollView contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled">
          {doc.edges.length === 0 ? (
            <Text style={{ color: theme.textMuted, textAlign: "center", paddingVertical: 20 }}>
              No connections yet. Tap Connect, then tap two cards to draw an arrow.
            </Text>
          ) : (
            doc.edges.map((edge) => {
              const isEditing = editingEdgeId === edge.id;
              const edgeColor = resolveCanvasColor(edge.color)?.stroke ?? theme.textMuted;
              return (
                <View
                  key={edge.id}
                  style={[
                    styles.edgeItem,
                    { backgroundColor: theme.bgCard, borderColor: theme.border },
                  ]}
                >
                  <View style={styles.edgeItemTop}>
                    <View style={[styles.edgeDot, { backgroundColor: edgeColor }]} />
                    <Text style={[styles.edgeRouteText, { color: theme.text }]} numberOfLines={1}>
                      {nodeSummaryLabel(edge.fromNode)} {"->"} {nodeSummaryLabel(edge.toNode)}
                    </Text>
                    {!effectiveReadOnly ? (
                      <View style={{ flexDirection: "row", gap: 6 }}>
                        <Pressable
                          onPress={() => {
                            if (isEditing) {
                              setEditingEdgeId(null);
                            } else {
                              setEditingEdgeId(edge.id);
                              setEdgeLabelDraft(edge.label ?? "");
                            }
                          }}
                          style={[styles.inspBtn, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
                        >
                          <IconEdit size={12} color={theme.text} />
                        </Pressable>
                        <Pressable
                          onPress={() => deleteEdge(edge.id)}
                          style={[styles.inspBtn, { backgroundColor: theme.errBg, borderColor: theme.err }]}
                        >
                          <IconTrash size={12} color={theme.err} />
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                  {edge.label && !isEditing ? (
                    <Text style={[styles.edgeSubLabel, { color: theme.textSoft }]}>
                      Label: {edge.label}
                    </Text>
                  ) : null}

                  {isEditing && !effectiveReadOnly ? (
                    <View style={{ gap: 10, marginTop: 8 }}>
                      <View style={{ flexDirection: "row", gap: 8 }}>
                        <TextInput
                          value={edgeLabelDraft}
                          onChangeText={setEdgeLabelDraft}
                          placeholder="Edge label (optional)"
                          placeholderTextColor={theme.textDim}
                          keyboardAppearance={theme.mode}
                          style={[
                            styles.sheetInput,
                            {
                              flex: 1,
                              paddingVertical: 7,
                              backgroundColor: theme.bgInput,
                              borderColor: theme.border,
                              color: theme.text,
                            },
                          ]}
                        />
                        <Pressable
                          onPress={() => {
                            updateEdge(edge.id, {
                              label: edgeLabelDraft.trim() || undefined,
                            });
                            setEditingEdgeId(null);
                          }}
                          style={[styles.sheetPrimaryBtn, { backgroundColor: theme.accent }]}
                        >
                          <Text style={[styles.sheetPrimaryText, { color: theme.accentText }]}>
                            Apply
                          </Text>
                        </Pressable>
                      </View>
                      <View style={styles.edgeStyleRow}>
                        {(
                          [
                            { label: "→", fromEnd: "none" as const, toEnd: "arrow" as const },
                            { label: "↔", fromEnd: "arrow" as const, toEnd: "arrow" as const },
                            { label: "—", fromEnd: "none" as const, toEnd: "none" as const },
                          ] as const
                        ).map((opt) => {
                          const active =
                            (edge.fromEnd ?? "none") === opt.fromEnd &&
                            (edge.toEnd ?? "arrow") === opt.toEnd;
                          return (
                            <Pressable
                              key={opt.label}
                              onPress={() =>
                                updateEdge(edge.id, { fromEnd: opt.fromEnd, toEnd: opt.toEnd })
                              }
                              style={[
                                styles.edgeChip,
                                {
                                  backgroundColor: active ? theme.accentBg : theme.pillBg,
                                  borderColor: active ? theme.accentBorder : theme.border,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.edgeChipText,
                                  { color: active ? theme.accent : theme.text },
                                ]}
                              >
                                {opt.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                        <Pressable
                          onPress={() => commitDoc((prev) => flipMobileEdgeDirection(prev, edge.id))}
                          style={[
                            styles.edgeChip,
                            { backgroundColor: theme.pillBg, borderColor: theme.border },
                          ]}
                        >
                          <Text style={[styles.edgeChipText, { color: theme.text }]}>⇄ Flip</Text>
                        </Pressable>
                      </View>
                      <View style={styles.edgeStyleRow}>
                        {(["solid", "dashed", "dotted"] as const).map((ls) => {
                          const active = (edge.lineStyle ?? "solid") === ls;
                          return (
                            <Pressable
                              key={ls}
                              onPress={() => updateEdge(edge.id, { lineStyle: ls })}
                              style={[
                                styles.edgeChip,
                                {
                                  backgroundColor: active ? theme.accentBg : theme.pillBg,
                                  borderColor: active ? theme.accentBorder : theme.border,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.edgeChipText,
                                  { color: active ? theme.accent : theme.text },
                                ]}
                              >
                                {ls === "solid" ? "━ Solid" : ls === "dashed" ? "╌ Dashed" : "┄ Dotted"}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                      <View style={styles.edgeStyleRow}>
                        {(["curved", "straight", "orthogonal"] as const).map((rs) => {
                          const active = (edge.routeStyle ?? "curved") === rs;
                          return (
                            <Pressable
                              key={rs}
                              onPress={() => updateEdge(edge.id, { routeStyle: rs })}
                              style={[
                                styles.edgeChip,
                                {
                                  backgroundColor: active ? theme.accentBg : theme.pillBg,
                                  borderColor: active ? theme.accentBorder : theme.border,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.edgeChipText,
                                  { color: active ? theme.accent : theme.text },
                                ]}
                              >
                                {rs === "curved" ? "∿ Curve" : rs === "straight" ? "╱ Line" : "┐ Elbow"}
                              </Text>
                            </Pressable>
                          );
                        })}
                        {([1, 2, 3] as const).map((sw) => {
                          const active = (edge.strokeWidth ?? 2) === sw;
                          return (
                            <Pressable
                              key={sw}
                              onPress={() => updateEdge(edge.id, { strokeWidth: sw })}
                              style={[
                                styles.edgeChip,
                                {
                                  backgroundColor: active ? theme.accentBg : theme.pillBg,
                                  borderColor: active ? theme.accentBorder : theme.border,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.edgeChipText,
                                  { color: active ? theme.accent : theme.text },
                                ]}
                              >
                                {sw}px
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                      <View style={styles.colorRow}>
                        <Pressable
                          onPress={() => updateEdge(edge.id, { color: undefined })}
                          hitSlop={6}
                          style={[
                            styles.colorDot,
                            {
                              backgroundColor: theme.bgElevated,
                              borderColor: !edge.color ? theme.accent : theme.borderStrong,
                              borderWidth: !edge.color ? 2 : 1,
                            },
                          ]}
                        >
                          <IconX size={10} color={theme.textMuted} />
                        </Pressable>
                        {CANVAS_COLOR_PRESETS.map((preset) => {
                          const active = edge.color === preset.id;
                          return (
                            <Pressable
                              key={preset.id}
                              onPress={() => updateEdge(edge.id, { color: preset.id })}
                              hitSlop={6}
                              style={[
                                styles.colorDot,
                                {
                                  backgroundColor: preset.hex,
                                  borderColor: active ? theme.text : "transparent",
                                  borderWidth: active ? 2 : 0,
                                },
                              ]}
                            >
                              {active ? <IconCheck size={10} color="#ffffff" /> : null}
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  ) : null}
                </View>
              );
            })
          )}
        </ScrollView>
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 10,
  },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: 11,
    borderWidth: 1,
  },
  primaryToolBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    minHeight: 40,
    minWidth: 44,
    paddingHorizontal: 6,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  moreToolsTray: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
    padding: 8,
    borderRadius: 11,
    borderWidth: 1,
  },
  toolBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    minHeight: 40,
    minWidth: 44,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  toolBtnText: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  notesBox: {
    borderRadius: 11,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  notesHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  notesTitle: {
    fontSize: 12,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  notesInput: {
    minHeight: 90,
    borderRadius: 8,
    borderWidth: 1,
    padding: 10,
    fontSize: 14,
    textAlignVertical: "top",
  },
  prosePreviewBar: {
    borderRadius: 11,
    borderWidth: 1,
    padding: 12,
  },
  connectBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
  },
  connectBannerText: {
    fontSize: 12.5,
    fontWeight: "600",
    flex: 1,
  },
  parseErrorBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 9,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  parseErrorTitle: {
    fontSize: 13,
    fontWeight: "700",
  },
  parseErrorSub: {
    fontSize: 12,
    lineHeight: 17,
  },
  stage: {
    height: 460,
    borderRadius: 13,
    borderWidth: 1,
    overflow: "hidden",
    position: "relative",
  },
  cornerResizeHandle: {
    position: "absolute",
    right: -10,
    bottom: -10,
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 2,
    zIndex: 10,
  },
  edgeStyleRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  edgeChip: {
    minHeight: 40,
    minWidth: 44,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  edgeChipText: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  groupCard: {
    position: "absolute",
    borderRadius: 12,
    borderStyle: "dashed",
  },
  groupHeaderPill: {
    position: "absolute",
    top: -12,
    left: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: "85%",
  },
  cardWrap: {
    position: "absolute",
    shadowColor: "#000",
    shadowOpacity: 0.16,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  cardInner: {
    flex: 1,
    overflow: "hidden",
  },
  cardBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexWrap: "nowrap",
  },
  subpathPill: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: "70%",
  },
  statusNoticeBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 9,
    borderWidth: 1,
  },
  linkedEditHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  linkedTitleInput: {
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 15,
    fontWeight: "700",
  },
  edgeHitPill: {
    position: "absolute",
    width: 72,
    height: 28,
  },
  emptyOverlay: {
    alignItems: "center",
    justifyContent: "center",
    padding: 28,
    gap: 8,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "600",
  },
  emptySub: {
    fontSize: 12.5,
    textAlign: "center",
    lineHeight: 18,
  },
  zoomHud: {
    position: "absolute",
    right: 10,
    bottom: 10,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 4,
    paddingVertical: 3,
    gap: 2,
  },
  zoomBtn: {
    minWidth: 40,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  zoomBtnText: {
    fontSize: 16,
    fontWeight: "700",
  },
  zoomPctBtn: {
    paddingHorizontal: 8,
    minHeight: 40,
    minWidth: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  zoomPctText: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  zoomSep: {
    width: StyleSheet.hairlineWidth,
    height: 20,
    marginHorizontal: 2,
  },
  inspector: {
    borderRadius: 11,
    borderWidth: 1,
    padding: 10,
    gap: 9,
  },
  inspectorRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  inspectorTitle: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.4,
    flex: 1,
  },
  inspBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    minHeight: 40,
    minWidth: 40,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  inspBtnTxt: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  inspectorControlsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
  },
  colorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  colorDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  resizeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  resizeLabel: {
    fontSize: 12,
    fontWeight: "700",
  },
  resizeBtn: {
    minWidth: 40,
    minHeight: 40,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  resizeBtnText: {
    fontSize: 13,
    fontWeight: "700",
  },
  sheetBody: {
    padding: 16,
    gap: 10,
  },
  sheetInput: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14.5,
  },
  sheetPrimaryBtn: {
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetPrimaryText: {
    fontSize: 13,
    fontWeight: "600",
  },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    borderRadius: 9,
    borderWidth: 1,
    height: 40,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
  },
  pickerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerRowText: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: "500",
  },
  edgeItem: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 11,
    gap: 4,
  },
  edgeItemTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  edgeDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  edgeRouteText: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: "600",
  },
  edgeSubLabel: {
    fontSize: 12,
    paddingLeft: 17,
  },
});
