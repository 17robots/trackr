// Pure geometry, group, undo, pinch-zoom, and compact-markdown helpers for mobile CanvasEditor.

export interface MobileCanvasNodeLike {
  id: string;
  type: "text" | "file" | "link" | "group";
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
  nodeId?: number;
}

export interface MobileCanvasEdgeLike {
  id: string;
  fromNode: string;
  fromSide?: "top" | "right" | "bottom" | "left";
  fromEnd?: "none" | "arrow";
  toNode: string;
  toSide?: "top" | "right" | "bottom" | "left";
  toEnd?: "none" | "arrow";
  color?: string;
  label?: string;
  lineStyle?: "solid" | "dashed" | "dotted";
  routeStyle?: "curved" | "straight" | "orthogonal";
  strokeWidth?: 1 | 2 | 3;
}

export interface MobileCanvasDocLike<
  N extends MobileCanvasNodeLike = MobileCanvasNodeLike,
  E extends MobileCanvasEdgeLike = MobileCanvasEdgeLike,
> {
  nodes: N[];
  edges: E[];
  parseError?: string;
}

/** Return IDs of nodes whose center lies inside a group frame (honoring expandedHeight when collapsed). */
export function cardsInsideMobileGroup<N extends MobileCanvasNodeLike>(
  group: N,
  allNodes: readonly N[],
): string[] {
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

/** Return the set of node IDs currently hidden inside any collapsed group. */
export function hiddenIdsByCollapsedGroups<N extends MobileCanvasNodeLike>(
  nodes: readonly N[],
): Set<string> {
  const hidden = new Set<string>();
  for (const n of nodes) {
    if (n.type === "group" && n.collapsed) {
      for (const cid of cardsInsideMobileGroup(n, nodes)) hidden.add(cid);
    }
  }
  return hidden;
}

/** Collapse or expand a group node, preserving expandedHeight cleanly. */
export function toggleMobileGroupCollapsed<
  N extends MobileCanvasNodeLike,
  E extends MobileCanvasEdgeLike,
>(doc: MobileCanvasDocLike<N, E>, groupId: string): MobileCanvasDocLike<N, E> {
  const grp = doc.nodes.find((n) => n.id === groupId && n.type === "group");
  if (!grp) return doc;
  const patch: Partial<MobileCanvasNodeLike> = grp.collapsed
    ? {
        collapsed: false,
        height:
          grp.expandedHeight && grp.expandedHeight > 80
            ? grp.expandedHeight
            : Math.max(grp.height, 240),
      }
    : {
        collapsed: true,
        expandedHeight: Math.max(grp.height, 140),
        height: 48,
      };
  return {
    ...doc,
    nodes: doc.nodes.map((n) => (n.id === groupId ? ({ ...n, ...patch } as N) : n)),
  };
}

/** Resize a group frame tightly around the cards currently inside it. */
export function fitMobileGroupToContents<
  N extends MobileCanvasNodeLike,
  E extends MobileCanvasEdgeLike,
>(doc: MobileCanvasDocLike<N, E>, groupId: string): MobileCanvasDocLike<N, E> {
  const grp = doc.nodes.find((n) => n.id === groupId && n.type === "group");
  if (!grp) return doc;
  const childIds = new Set(cardsInsideMobileGroup(grp, doc.nodes));
  const kids = doc.nodes.filter((n) => childIds.has(n.id));
  if (kids.length === 0) return doc;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const k of kids) {
    if (k.x < minX) minX = k.x;
    if (k.y < minY) minY = k.y;
    if (k.x + k.width > maxX) maxX = k.x + k.width;
    if (k.y + k.height > maxY) maxY = k.y + k.height;
  }
  const padX = 28;
  const padTop = 48;
  const padBottom = 28;
  return {
    ...doc,
    nodes: doc.nodes.map((n) =>
      n.id === groupId
        ? ({
            ...n,
            collapsed: false,
            expandedHeight: undefined,
            x: Math.round(minX - padX),
            y: Math.round(minY - padTop),
            width: Math.max(200, Math.round(maxX - minX + padX * 2)),
            height: Math.max(120, Math.round(maxY - minY + padTop + padBottom)),
          } as N)
        : n,
    ),
  };
}

/** Move a node to (nextX, nextY), moving all contained child cards along with a group. */
export function moveNodeWithGroupChildren<
  N extends MobileCanvasNodeLike,
  E extends MobileCanvasEdgeLike,
>(doc: MobileCanvasDocLike<N, E>, nodeId: string, nextX: number, nextY: number): MobileCanvasDocLike<N, E> {
  const target = doc.nodes.find((n) => n.id === nodeId);
  if (!target) return doc;
  const dx = nextX - target.x;
  const dy = nextY - target.y;
  if (dx === 0 && dy === 0) return doc;
  const moveIds = new Set<string>([nodeId]);
  if (target.type === "group") {
    for (const cid of cardsInsideMobileGroup(target, doc.nodes)) moveIds.add(cid);
  }
  return {
    ...doc,
    nodes: doc.nodes.map((n) =>
      moveIds.has(n.id) ? ({ ...n, x: n.x + dx, y: n.y + dy } as N) : n,
    ),
  };
}

/** Duplicate a single node (offset +36, +36). */
export function duplicateMobileNode<
  N extends MobileCanvasNodeLike,
  E extends MobileCanvasEdgeLike,
>(doc: MobileCanvasDocLike<N, E>, nodeId: string, newId: string): { doc: MobileCanvasDocLike<N, E>; clonedId: string | null } {
  const target = doc.nodes.find((n) => n.id === nodeId);
  if (!target) return { doc, clonedId: null };
  const clone = {
    ...target,
    id: newId,
    x: target.x + 36,
    y: target.y + 36,
  } as N;
  return {
    doc: {
      ...doc,
      nodes: [...doc.nodes, clone],
    },
    clonedId: newId,
  };
}

/** Flip an edge's source and destination (including side anchors and arrowheads). */
export function flipMobileEdgeDirection<
  N extends MobileCanvasNodeLike,
  E extends MobileCanvasEdgeLike,
>(doc: MobileCanvasDocLike<N, E>, edgeId: string): MobileCanvasDocLike<N, E> {
  return {
    ...doc,
    edges: doc.edges.map((e) =>
      e.id === edgeId
        ? ({
            ...e,
            fromNode: e.toNode,
            toNode: e.fromNode,
            fromSide: e.toSide,
            toSide: e.fromSide,
            fromEnd: e.toEnd,
            toEnd: e.fromEnd,
          } as E)
        : e,
    ),
  };
}

/** Compute next zoom and pan for a two-finger pinch + pan step anchored at the touch midpoint. */
export function computePinchStep(
  prevDist: number,
  prevMidX: number,
  prevMidY: number,
  curDist: number,
  curMidX: number,
  curMidY: number,
  curZoom: number,
  curPan: { x: number; y: number },
  minZoom = 0.25,
  maxZoom = 2.2,
): { zoom: number; pan: { x: number; y: number } } {
  const safePrev = Math.max(1, prevDist);
  const ratio = curDist / safePrev;
  const nextZoom = Number(Math.max(minZoom, Math.min(maxZoom, curZoom * ratio)).toFixed(3));
  const actualScale = nextZoom / curZoom;
  // Translate by midpoint movement, then zoom around current midpoint
  const pannedX = curPan.x + (curMidX - prevMidX);
  const pannedY = curPan.y + (curMidY - prevMidY);
  const nextX = Math.round(curMidX - (curMidX - pannedX) * actualScale);
  const nextY = Math.round(curMidY - (curMidY - pannedY) * actualScale);
  return { zoom: nextZoom, pan: { x: nextX, y: nextY } };
}

export type CardPreviewLine =
  | { kind: "heading"; level: number; text: string }
  | { kind: "task"; done: boolean; text: string }
  | { kind: "bullet"; text: string }
  | { kind: "quote"; text: string }
  | { kind: "text"; text: string };

/** Lightweight Markdown line parser for crisp mobile text-card rendering. */
export function parseCardPreviewLines(raw: string, maxLines = 10): CardPreviewLine[] {
  const out: CardPreviewLine[] = [];
  for (const line of (raw || "").split(/\r?\n/)) {
    if (out.length >= maxLines) break;
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cleanInline = (s: string) =>
      s
        .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
        .replace(/\[\[([^\]]+)\]\]/g, "$1")
        .replace(/(\*\*|__|~~|`)/g, "")
        .trim();
    const hm = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (hm) {
      out.push({ kind: "heading", level: hm[1].length, text: cleanInline(hm[2]) });
      continue;
    }
    const tm = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.*)$/);
    if (tm) {
      out.push({ kind: "task", done: tm[1].toLowerCase() === "x", text: cleanInline(tm[2]) });
      continue;
    }
    const bm = trimmed.match(/^[-*]\s+(.*)$/);
    if (bm) {
      out.push({ kind: "bullet", text: cleanInline(bm[1]) });
      continue;
    }
    const qm = trimmed.match(/^>\s?(.*)$/);
    if (qm) {
      out.push({ kind: "quote", text: cleanInline(qm[1]) });
      continue;
    }
    out.push({ kind: "text", text: cleanInline(trimmed) });
  }
  return out;
}

export interface MobileSemanticSummary {
  title: string;
  subtitle?: string;
  struck: boolean;
}

/** Extract a crisp headline + subtitle for mobile Semantic Zoom (<= 45%). */
export function extractMobileSemanticSummary(node: MobileCanvasNodeLike): MobileSemanticSummary {
  const strip = (s: string) =>
    s
      .replace(/^#{1,6}\s+/, "")
      .replace(/^[-*+]\s+\[[ xX]\]\s+/, "")
      .replace(/^[-*+]\s+/, "")
      .replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g, (_m, t: string, a?: string) => (a || t).trim())
      .replace(/~~([^~]+)~~/g, "$1")
      .replace(/[*_`]+/g, "")
      .trim();

  if (node.type === "group") {
    return { title: node.label?.trim() || "Group", struck: false };
  }
  if (node.type === "file") {
    const clean = (node.file ?? "").replace(/\.md$/i, "").split("/").pop() || "Page";
    return { title: clean, subtitle: node.subpath, struck: false };
  }
  if (node.type === "link") {
    return { title: (node.url ?? "Link").replace(/^https?:\/\/(www\.)?/i, "").split("/")[0], struck: false };
  }
  const lines = (node.text ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return { title: "Note", struck: false };
  const first = lines[0];
  const struck = /^~~.+~~$/.test(first.replace(/^#{1,6}\s+/, "").trim());
  return {
    title: (strip(first) || "Note").slice(0, 42),
    subtitle: lines[1] ? strip(lines[1]).slice(0, 48) : undefined,
    struck,
  };
}

export type MobileLayoutMode = "tree" | "flow" | "grid";

/** Tidy auto-layout for mobile canvas (Tree, Flow, or Grid). */
export function layoutMobileCanvasNodes<
  N extends MobileCanvasNodeLike,
  E extends MobileCanvasEdgeLike,
>(doc: MobileCanvasDocLike<N, E>, mode: MobileLayoutMode, selectedId?: string | null): MobileCanvasDocLike<N, E> {
  const candidates = doc.nodes.filter((n) => n.type !== "group");
  if (candidates.length < 2) return doc;
  const ids = new Set(candidates.map((n) => n.id));
  const minX = Math.min(...candidates.map((n) => n.x));
  const minY = Math.min(...candidates.map((n) => n.y));
  const startX = Math.round(minX / 20) * 20;
  const startY = Math.round(minY / 20) * 20;
  const gapX = 48;
  const gapY = 56;
  const pos = new Map<string, { x: number; y: number }>();

  if (mode === "grid") {
    const sorted = [...candidates].sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));
    const cols = Math.max(2, Math.ceil(Math.sqrt(sorted.length)));
    const colW = new Array<number>(cols).fill(0);
    const rows = Math.ceil(sorted.length / cols);
    const rowH = new Array<number>(rows).fill(0);
    sorted.forEach((n, i) => {
      colW[i % cols] = Math.max(colW[i % cols], n.width);
      rowH[Math.floor(i / cols)] = Math.max(rowH[Math.floor(i / cols)], n.height);
    });
    sorted.forEach((n, i) => {
      const c = i % cols;
      const r = Math.floor(i / cols);
      let x = startX;
      for (let j = 0; j < c; j++) x += colW[j] + gapX;
      let y = startY;
      for (let j = 0; j < r; j++) y += rowH[j] + gapY;
      pos.set(n.id, { x: Math.round(x / 20) * 20, y: Math.round(y / 20) * 20 });
    });
  } else {
    const inc = new Map<string, number>();
    const out = new Map<string, string[]>();
    for (const n of candidates) {
      inc.set(n.id, 0);
      out.set(n.id, []);
    }
    for (const e of doc.edges) {
      if (!ids.has(e.fromNode) || !ids.has(e.toNode) || e.fromNode === e.toNode) continue;
      out.get(e.fromNode)!.push(e.toNode);
      inc.set(e.toNode, (inc.get(e.toNode) ?? 0) + 1);
    }
    const level = new Map<string, number>();
    const roots = candidates.filter((n) => (inc.get(n.id) ?? 0) === 0);
    const queue = roots.length > 0 ? roots.map((r) => r.id) : [selectedId && ids.has(selectedId) ? selectedId : candidates[0].id];
    for (const r of queue) level.set(r, 0);
    let guard = candidates.length * candidates.length + 10;
    while (queue.length > 0 && guard-- > 0) {
      const cur = queue.shift()!;
      const cl = level.get(cur) ?? 0;
      for (const nxt of out.get(cur) ?? []) {
        if ((level.get(nxt) ?? -1) < cl + 1 && cl + 1 < candidates.length) {
          level.set(nxt, cl + 1);
          queue.push(nxt);
        }
      }
    }
    for (const n of candidates) if (!level.has(n.id)) level.set(n.id, 0);
    const layers = new Map<number, N[]>();
    for (const n of candidates) {
      const l = level.get(n.id) ?? 0;
      const arr = layers.get(l) ?? [];
      arr.push(n);
      layers.set(l, arr);
    }
    const keys = [...layers.keys()].sort((a, b) => a - b);
    if (mode === "tree") {
      const metas = keys.map((k) => {
        const items = layers.get(k)!.sort((a, b) => a.x - b.x);
        return {
          items,
          totalW: items.reduce((s, n) => s + n.width, 0) + Math.max(0, items.length - 1) * gapX,
          maxH: Math.max(...items.map((n) => n.height)),
        };
      });
      const widest = Math.max(...metas.map((m) => m.totalW));
      let curY = startY;
      for (const m of metas) {
        let curX = startX + (widest - m.totalW) / 2;
        for (const n of m.items) {
          pos.set(n.id, { x: Math.round(curX / 20) * 20, y: Math.round(curY / 20) * 20 });
          curX += n.width + gapX;
        }
        curY += m.maxH + gapY + 20;
      }
    } else {
      const metas = keys.map((k) => {
        const items = layers.get(k)!.sort((a, b) => a.y - b.y);
        return {
          items,
          totalH: items.reduce((s, n) => s + n.height, 0) + Math.max(0, items.length - 1) * gapY,
          maxW: Math.max(...items.map((n) => n.width)),
        };
      });
      const tallest = Math.max(...metas.map((m) => m.totalH));
      let curX = startX;
      for (const m of metas) {
        let curY = startY + (tallest - m.totalH) / 2;
        for (const n of m.items) {
          pos.set(n.id, { x: Math.round(curX / 20) * 20, y: Math.round(curY / 20) * 20 });
          curY += n.height + gapY;
        }
        curX += m.maxW + gapX + 24;
      }
    }
  }

  return {
    ...doc,
    nodes: doc.nodes.map((n) => {
      const p = pos.get(n.id);
      return p ? ({ ...n, x: p.x, y: p.y } as N) : n;
    }),
  };
}
