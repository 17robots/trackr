// The diagram's state: the document with a debounced save, the pan/zoom
// transform, and the selection and editing signals the view shares. Each
// gesture is one entry on the app's undo stack (undoHost.ts).

import { createMemo, createSignal } from "solid-js";
import type { HistoryEntry } from "../app/modalState";
import { undoHost } from "../undoHost";
import { getNodeTitleMap, getNodeTitleSet, isTemplateNode, isTrashedNode, type TrackrNode } from "../api";
import {
  computeCanvasBounds,
  parseCanvasDocument,
  serializeCanvasDocument,
  type CanvasDocument,
  type CanvasNode,
  type CanvasSide,
  type SnapGuide,
} from "../canvasDiagram";

export interface DiagramDeps {
  nodeId: () => number;
  bodyMd: () => string;
  allNodes: () => TrackrNode[];
  onSaveBody: (nextBodyMd: string, targetNodeId: number) => void;
  /** The page's title, for the undo entries' names. */
  title?: () => string;
  /** The page's whole text holding this diagram's JSON (default: the JSON is the text). */
  bodyFor?: (json: string, targetNodeId?: number) => string;
  /** External lock (e.g., page locked). */
  readOnly?: () => boolean;
  /** Compact embedded mode inside a normal Markdown page (scroll-safe until activated). */
  inline?: () => boolean;
}

export interface ContextMenuState {
  clientX: number;
  clientY: number;
  worldX: number;
  worldY: number;
  target:
    | { kind: "canvas" }
    | { kind: "node"; nodeId: string }
    | { kind: "edge"; edgeId: string };
}

export type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export interface DragConnectState {
  fromNodeId: string;
  fromSide: CanvasSide;
  x1: number;
  y1: number;
  curX: number;
  curY: number;
  hoverNodeId: string | null;
  hoverSide: CanvasSide | null;
}

export interface MarqueeState {
  startX: number;
  startY: number;
  curX: number;
  curY: number;
}

export interface DragPreviewState {
  /** Per-node snapped world-space offset from its committed (x, y) during an active drag. */
  offsets: ReadonlyMap<string, { dx: number; dy: number }>;
}

export interface ResizePreviewState {
  nodeId: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export const MIN_ZOOM = 0.12;
export const MAX_ZOOM = 2.5;
export const GRID_STEP = 20;
export const MIN_CARD_W = 140;
export const MIN_CARD_H = 72;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function snapVal(v: number, enabled: boolean): number {
  return enabled ? Math.round(v / GRID_STEP) * GRID_STEP : Math.round(v);
}

export function cloneDoc(doc: CanvasDocument): CanvasDocument {
  return {
    nodes: doc.nodes.map((n) => ({ ...n })),
    edges: doc.edges.map((e) => ({ ...e })),
  };
}

export function isTextInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

export function createDiagramState(deps: DiagramDeps) {
  let viewportEl: HTMLDivElement | undefined;

  const [doc, setDoc] = createSignal<CanvasDocument>(parseCanvasDocument(deps.bodyMd()));
  const [tx, setTx] = createSignal(0);
  const [ty, setTy] = createSignal(0);
  const [zoom, setZoom] = createSignal(1);
  const [snapToGrid, setSnapToGrid] = createSignal(true);
  const [spaceDown, setSpaceDown] = createSignal(false);
  const [canvasLocked, setCanvasLocked] = createSignal(false);
  const isReadOnly = () => Boolean(deps.readOnly?.()) || canvasLocked();

  const [selectedNodeIds, setSelectedNodeIds] = createSignal<Set<string>>(new Set());
  const [selectedEdgeId, setSelectedEdgeId] = createSignal<string | null>(null);
  const [editingNodeId, setEditingNodeId] = createSignal<string | null>(null);
  const [editingEdgeId, setEditingEdgeId] = createSignal<string | null>(null);
  const [edgeLabelDraft, setEdgeLabelDraft] = createSignal("");

  const [connectDrag, setConnectDrag] = createSignal<DragConnectState | null>(null);
  const [marquee, setMarquee] = createSignal<MarqueeState | null>(null);
  const [dragPreview, setDragPreview] = createSignal<DragPreviewState | null>(null);
  const [resizePreview, setResizePreview] = createSignal<ResizePreviewState | null>(null);
  const [snapGuides, setSnapGuides] = createSignal<SnapGuide[]>([]);

  const [notePickerOpen, setNotePickerOpen] = createSignal(false);
  const [noteQuery, setNoteQuery] = createSignal("");
  const [linkPromptOpen, setLinkPromptOpen] = createSignal(false);
  const [linkUrlDraft, setLinkUrlDraft] = createSignal("");
  const [minimapOpen, setMinimapOpen] = createSignal(true);
  const [searchOpen, setSearchOpen] = createSignal(false);
  const [searchQuery, setSearchQuery] = createSignal("");
  const [searchMatchIdx, setSearchMatchIdx] = createSignal(0);
  const [contextMenu, setContextMenu] = createSignal<ContextMenuState | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = createSignal(false);
  const [alignMenuOpen, setAlignMenuOpen] = createSignal(false);
  const [layoutMenuOpen, setLayoutMenuOpen] = createSignal(false);
  const [activeFrameIdx, setActiveFrameIdx] = createSignal(0);
  const [drawerNodeId, setDrawerNodeId] = createSignal<number | null>(null);
  const [aiBusy, setAiBusy] = createSignal(false);
  const [inlineInteractive, setInlineInteractive] = createSignal(false);
  const [viewportSize, setViewportSize] = createSignal({ width: 800, height: 600 });

  const semanticZoom = () => zoom() <= 0.45;
  const isInline = () => Boolean(deps.inline?.());

  const drawerNode = createMemo(() => {
    const id = drawerNodeId();
    if (id === null) return null;
    return deps.allNodes().find((n) => n.id === id) ?? null;
  });

  const groupFrames = createMemo(() =>
    doc()
      .nodes.filter((n) => n.type === "group")
      .sort((a, b) => (Math.abs(a.y - b.y) > 80 ? a.y - b.y : a.x - b.x)),
  );

  const connectedFocus = createMemo(() => {
    const sel = selectedNodeIds();
    if (sel.size === 0) return null;
    const edges = new Set<string>();
    const nodes = new Set<string>(sel);
    for (const e of doc().edges) {
      if (sel.has(e.fromNode) || sel.has(e.toNode)) {
        edges.add(e.id);
        nodes.add(e.fromNode);
        nodes.add(e.toNode);
      }
    }
    return { edges, nodes };
  });

  let lastSerialized = deps.bodyMd();
  let lastLoadedNodeId = deps.nodeId();
  let saveTimer: number | undefined;
  let dirtyPending = false;
  let pendingSaveDoc: CanvasDocument | null = null;

  const titleSet = createMemo(() => getNodeTitleSet(deps.allNodes()));
  const titleMap = createMemo(() => getNodeTitleMap(deps.allNodes()));

  const nodeById = createMemo(() => {
    const map = new Map<string, CanvasNode>();
    for (const n of doc().nodes) map.set(n.id, n);
    return map;
  });

  /** Groups render underneath regular cards so cards stay interactive on top. */
  const orderedNodes = createMemo(() => {
    const groups: CanvasNode[] = [];
    const cards: CanvasNode[] = [];
    for (const n of doc().nodes) {
      if (n.type === "group") groups.push(n);
      else cards.push(n);
    }
    return [...groups, ...cards];
  });

  const pickerNodes = createMemo(() => {
    const q = noteQuery().trim().toLowerCase();
    return deps.allNodes()
      .filter(
        (n) =>
          n.id !== deps.nodeId() &&
          !isTrashedNode(n) &&
          !isTemplateNode(n) &&
          (!q || n.title.toLowerCase().includes(q)),
      )
      .slice(0, 30);
  });

  function attachViewport(el: HTMLDivElement) {
    viewportEl = el;
    const measure = () => {
      if (!el.isConnected) return;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setViewportSize({ width: r.width, height: r.height });
      }
    };
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
    }
  }

  function viewport(): HTMLDivElement | undefined {
    return viewportEl;
  }

  function focusViewport() {
    viewportEl?.focus({ preventScroll: true });
  }

  function liveNodeBox(node: CanvasNode): CanvasNode {
    const dp = dragPreview();
    if (dp) {
      const off = dp.offsets.get(node.id);
      if (off) return { ...node, x: node.x + off.dx, y: node.y + off.dy };
    }
    const rp = resizePreview();
    if (rp && rp.nodeId === node.id) {
      return { ...node, x: rp.x, y: rp.y, width: rp.width, height: rp.height };
    }
    return node;
  }

  let pendingSaveNodeId: number | null = null;

  function flushSaveNow() {
    if (saveTimer !== undefined) {
      window.clearTimeout(saveTimer);
      saveTimer = undefined;
    }
    if (!dirtyPending) return;
    dirtyPending = false;
    const targetNodeId = pendingSaveNodeId ?? lastLoadedNodeId;
    const serialized = serializeCanvasDocument(pendingSaveDoc ?? doc());
    pendingSaveDoc = null;
    pendingSaveNodeId = null;
    lastSerialized = serialized;
    deps.onSaveBody(serialized, targetNodeId);
  }

  function scheduleSave(nextDoc: CanvasDocument) {
    dirtyPending = true;
    pendingSaveDoc = nextDoc;
    pendingSaveNodeId = lastLoadedNodeId;
    if (saveTimer !== undefined) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = undefined;
      if (!dirtyPending) return;
      dirtyPending = false;
      const targetNodeId = pendingSaveNodeId ?? lastLoadedNodeId;
      const serialized = serializeCanvasDocument(pendingSaveDoc ?? doc());
      pendingSaveDoc = null;
      pendingSaveNodeId = null;
      lastSerialized = serialized;
      deps.onSaveBody(serialized, targetNodeId);
    }, 240);
  }

  // A step: the diagram before and after one gesture, on the app's undo stack.
  interface DiagramStep {
    before: CanvasDocument;
    after: CanvasDocument;
  }
  // Typing in one card grows its step while that step is the newest change.
  let typing: { cardId: string; entry: HistoryEntry; step: DiagramStep } | null = null;

  /**
   * Takes the diagram's page from one side of a step to the other, through
   * the page's text: at once when it still reads as the step left it, else
   * merged with what changed since (never over it).
   */
  async function stepText(pageId: number, from: CanvasDocument, to: CanvasDocument) {
    const host = undoHost();
    if (!host) return;
    if (lastLoadedNodeId === pageId) flushSaveNow();
    const bodyFor = deps.bodyFor ?? ((json: string) => json);
    await host.restoreText(
      pageId,
      bodyFor(serializeCanvasDocument(from), pageId),
      bodyFor(serializeCanvasDocument(to), pageId),
    );
  }

  /** Records a gesture that took the diagram from `before` to `after` (signal writes are batched: not read back). */
  function recordStep(before: CanvasDocument, after: CanvasDocument): { entry: HistoryEntry; step: DiagramStep } | null {
    const host = undoHost();
    if (!host) return null;
    const step: DiagramStep = { before, after: cloneDoc(after) };
    if (serializeCanvasDocument(step.before) === serializeCanvasDocument(step.after)) return null;
    const pageId = lastLoadedNodeId;
    const entry: HistoryEntry = {
      label: `Edit diagram "${deps.title?.() ?? "page"}"`,
      undo: () => stepText(pageId, step.after, step.before),
      redo: () => stepText(pageId, step.before, step.after),
    };
    host.push(entry);
    typing = null;
    return { entry, step };
  }

  /** Record a snapshot taken before a gesture, so one drag is one undo step. */
  function pushUndo(snapshot: CanvasDocument) {
    recordStep(snapshot, doc());
  }

  function commitDoc(nextDoc: CanvasDocument, pushHistory = true) {
    const before = cloneDoc(doc());
    setDoc(nextDoc);
    scheduleSave(nextDoc);
    if (pushHistory) recordStep(before, nextDoc);
  }

  function updateDocLive(nextDoc: CanvasDocument) {
    setDoc(nextDoc);
    scheduleSave(nextDoc);
  }

  /** Live edit of one card's fields while typing: one undo step per card typed in, not per key. */
  function patchNodeLive(nodeId: string, patch: Partial<CanvasNode>) {
    const before = cloneDoc(doc());
    const after: CanvasDocument = {
      nodes: doc().nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)),
      edges: doc().edges,
    };
    updateDocLive(after);
    const host = undoHost();
    if (typing && typing.cardId === nodeId && host?.isNewest(typing.entry)) {
      typing.step.after = cloneDoc(after);
      return;
    }
    const made = recordStep(before, after);
    typing = made ? { cardId: nodeId, ...made } : null;
  }

  /** The app's undo and redo (the diagram's unsaved moves saved first, so they're in the page's text). */
  function handleUndo() {
    flushSaveNow();
    undoHost()?.undo();
  }

  function handleRedo() {
    flushSaveNow();
    undoHost()?.redo();
  }

  const canUndo = () => undoHost()?.canUndo() ?? false;
  const canRedo = () => undoHost()?.canRedo() ?? false;

  /** Follow page switches and outside edits, unless a local edit is pending. */
  function syncFromProps(nid: number, raw: string) {
    if (nid !== lastLoadedNodeId) {
      flushSaveNow();
      lastLoadedNodeId = nid;
      lastSerialized = raw;
      setDoc(parseCanvasDocument(raw));
      setSelectedNodeIds(new Set<string>());
      setSelectedEdgeId(null);
      setEditingNodeId(null);
      setEditingEdgeId(null);
      setDragPreview(null);
      setResizePreview(null);
      typing = null;
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => zoomToFit());
      return;
    }
    if (!dirtyPending && raw !== lastSerialized) {
      lastSerialized = raw;
      setDoc(parseCanvasDocument(raw));
    }
  }

  function screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    if (!viewportEl) return { x: 0, y: 0 };
    const rect = viewportEl.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - tx()) / zoom(),
      y: (sy - ty()) / zoom(),
    };
  }

  function viewportCenterWorld(): { x: number; y: number } {
    if (!viewportEl) return { x: 0, y: 0 };
    const rect = viewportEl.getBoundingClientRect();
    return {
      x: (rect.width / 2 - tx()) / zoom(),
      y: (rect.height / 2 - ty()) / zoom(),
    };
  }

  function zoomToFit(targetNodes?: CanvasNode[]) {
    if (!viewportEl) return;
    const rect = viewportEl.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;
    const bounds = computeCanvasBounds(targetNodes && targetNodes.length > 0 ? targetNodes : doc().nodes);
    if (!bounds) {
      setZoom(1);
      setTx(rect.width / 2);
      setTy(rect.height / 2);
      return;
    }
    const pad = 72;
    const availW = Math.max(120, rect.width - pad * 2);
    const availH = Math.max(120, rect.height - pad * 2);
    const nextZoom = clamp(Math.min(availW / bounds.width, availH / bounds.height, 1.05), MIN_ZOOM, 1.25);
    setZoom(nextZoom);
    setTx(rect.width / 2 - bounds.cx * nextZoom);
    setTy(rect.height / 2 - bounds.cy * nextZoom);
  }

  function panToNode(node: CanvasNode) {
    if (!viewportEl) return;
    const rect = viewportEl.getBoundingClientRect();
    const z = Math.max(zoom(), 0.75);
    setZoom(z);
    setTx(rect.width / 2 - (node.x + node.width / 2) * z);
    setTy(rect.height / 2 - (node.y + node.height / 2) * z);
  }

  const searchMatches = createMemo(() => {
    const q = searchQuery().trim().toLowerCase();
    if (!q) return [] as CanvasNode[];
    return doc().nodes.filter((n) => {
      if (n.type === "text" && (n.text ?? "").toLowerCase().includes(q)) return true;
      if (n.type === "file" && (n.file ?? "").toLowerCase().includes(q)) return true;
      if (n.type === "group" && (n.label ?? "").toLowerCase().includes(q)) return true;
      if (n.type === "link" && (n.url ?? "").toLowerCase().includes(q)) return true;
      return false;
    });
  });

  function zoomByFactor(factor: number, clientX?: number, clientY?: number) {
    if (!viewportEl) return;
    const rect = viewportEl.getBoundingClientRect();
    const sx = clientX !== undefined ? clientX - rect.left : rect.width / 2;
    const sy = clientY !== undefined ? clientY - rect.top : rect.height / 2;
    const oldZ = zoom();
    const newZ = clamp(oldZ * factor, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(newZ - oldZ) < 0.0001) return;
    const wx = (sx - tx()) / oldZ;
    const wy = (sy - ty()) / oldZ;
    setZoom(newZ);
    setTx(sx - wx * newZ);
    setTy(sy - wy * newZ);
  }

  /** Back to 100% around the point now in the middle of the viewport. */
  function resetZoom() {
    const center = viewportCenterWorld();
    setZoom(1);
    if (viewportEl) {
      const r = viewportEl.getBoundingClientRect();
      setTx(r.width / 2 - center.x);
      setTy(r.height / 2 - center.y);
    }
  }

  return {
    doc, tx, setTx, ty, setTy, zoom, snapToGrid, setSnapToGrid, spaceDown, setSpaceDown,
    canvasLocked, setCanvasLocked, isReadOnly,
    selectedNodeIds, setSelectedNodeIds, selectedEdgeId, setSelectedEdgeId,
    editingNodeId, setEditingNodeId, editingEdgeId, setEditingEdgeId,
    edgeLabelDraft, setEdgeLabelDraft,
    connectDrag, setConnectDrag, marquee, setMarquee,
    dragPreview, setDragPreview, resizePreview, setResizePreview, snapGuides, setSnapGuides, liveNodeBox,
    notePickerOpen, setNotePickerOpen, noteQuery, setNoteQuery,
    linkPromptOpen, setLinkPromptOpen, linkUrlDraft, setLinkUrlDraft,
    minimapOpen, setMinimapOpen,
    searchOpen, setSearchOpen, searchQuery, setSearchQuery, searchMatchIdx, setSearchMatchIdx, searchMatches,
    contextMenu, setContextMenu, exportMenuOpen, setExportMenuOpen, alignMenuOpen, setAlignMenuOpen,
    layoutMenuOpen, setLayoutMenuOpen, activeFrameIdx, setActiveFrameIdx, groupFrames,
    drawerNodeId, setDrawerNodeId, drawerNode, aiBusy, setAiBusy,
    semanticZoom, isInline, inlineInteractive, setInlineInteractive, connectedFocus,
    allNodes: deps.allNodes, currentNodeId: deps.nodeId,
    viewportSize,
    canUndo, canRedo,
    titleSet, titleMap, nodeById, orderedNodes, pickerNodes,
    attachViewport, viewport, focusViewport,
    flushSaveNow, pushUndo, commitDoc, updateDocLive, patchNodeLive,
    handleUndo, handleRedo, syncFromProps,
    screenToWorld, viewportCenterWorld, zoomToFit, panToNode, zoomByFactor, resetZoom,
  };
}

export type DiagramState = ReturnType<typeof createDiagramState>;
