// The diagram's state: the document with undo/redo and a debounced save, the
// pan/zoom transform, and the selection and editing signals the view shares.

import { createMemo, createSignal } from "solid-js";
import { getNodeTitleMap, getNodeTitleSet, isTemplateNode, isTrashedNode, type TrackrNode } from "../api";
import {
  computeCanvasBounds,
  parseCanvasDocument,
  serializeCanvasDocument,
  type CanvasDocument,
  type CanvasNode,
  type CanvasSide,
} from "../canvasDiagram";

export interface DiagramDeps {
  nodeId: () => number;
  bodyMd: () => string;
  allNodes: () => TrackrNode[];
  onSaveBody: (nextBodyMd: string) => void;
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

export const MIN_ZOOM = 0.12;
export const MAX_ZOOM = 2.5;
export const GRID_STEP = 20;
export const MIN_CARD_W = 140;
export const MIN_CARD_H = 72;
const HISTORY_LIMIT = 49;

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

  const [selectedNodeIds, setSelectedNodeIds] = createSignal<Set<string>>(new Set());
  const [selectedEdgeId, setSelectedEdgeId] = createSignal<string | null>(null);
  const [editingNodeId, setEditingNodeId] = createSignal<string | null>(null);
  const [editingEdgeId, setEditingEdgeId] = createSignal<string | null>(null);
  const [edgeLabelDraft, setEdgeLabelDraft] = createSignal("");

  const [connectDrag, setConnectDrag] = createSignal<DragConnectState | null>(null);
  const [marquee, setMarquee] = createSignal<MarqueeState | null>(null);

  const [notePickerOpen, setNotePickerOpen] = createSignal(false);
  const [noteQuery, setNoteQuery] = createSignal("");
  const [linkPromptOpen, setLinkPromptOpen] = createSignal(false);
  const [linkUrlDraft, setLinkUrlDraft] = createSignal("");

  const [undoStack, setUndoStack] = createSignal<CanvasDocument[]>([]);
  const [redoStack, setRedoStack] = createSignal<CanvasDocument[]>([]);

  let lastSerialized = deps.bodyMd();
  let lastLoadedNodeId = deps.nodeId();
  let saveTimer: number | undefined;
  let dirtyPending = false;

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
  }

  function viewport(): HTMLDivElement | undefined {
    return viewportEl;
  }

  function focusViewport() {
    viewportEl?.focus({ preventScroll: true });
  }

  function flushSaveNow() {
    if (saveTimer !== undefined) {
      window.clearTimeout(saveTimer);
      saveTimer = undefined;
    }
    if (!dirtyPending) return;
    dirtyPending = false;
    const serialized = serializeCanvasDocument(doc());
    lastSerialized = serialized;
    deps.onSaveBody(serialized);
  }

  function scheduleSave(nextDoc: CanvasDocument) {
    dirtyPending = true;
    const serialized = serializeCanvasDocument(nextDoc);
    lastSerialized = serialized;
    if (saveTimer !== undefined) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = undefined;
      if (!dirtyPending) return;
      dirtyPending = false;
      deps.onSaveBody(lastSerialized);
    }, 240);
  }

  /** Record a snapshot taken before a gesture, so one drag is one undo step. */
  function pushUndo(snapshot: CanvasDocument) {
    setUndoStack((prev) => [...prev.slice(-HISTORY_LIMIT), snapshot]);
    setRedoStack([]);
  }

  function commitDoc(nextDoc: CanvasDocument, pushHistory = true) {
    if (pushHistory) pushUndo(cloneDoc(doc()));
    setDoc(nextDoc);
    scheduleSave(nextDoc);
  }

  function updateDocLive(nextDoc: CanvasDocument) {
    setDoc(nextDoc);
    scheduleSave(nextDoc);
  }

  /** Live edit of one card's fields while typing, without an undo step per key. */
  function patchNodeLive(nodeId: string, patch: Partial<CanvasNode>) {
    updateDocLive({
      nodes: doc().nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)),
      edges: doc().edges,
    });
  }

  function handleUndo() {
    const stack = undoStack();
    if (stack.length === 0) return;
    const prev = stack[stack.length - 1];
    setUndoStack(stack.slice(0, -1));
    setRedoStack((r) => [...r.slice(-HISTORY_LIMIT), cloneDoc(doc())]);
    setDoc(prev);
    scheduleSave(prev);
  }

  function handleRedo() {
    const stack = redoStack();
    if (stack.length === 0) return;
    const next = stack[stack.length - 1];
    setRedoStack(stack.slice(0, -1));
    setUndoStack((u) => [...u.slice(-HISTORY_LIMIT), cloneDoc(doc())]);
    setDoc(next);
    scheduleSave(next);
  }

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
      setUndoStack([]);
      setRedoStack([]);
      requestAnimationFrame(() => zoomToFit());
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

  function zoomToFit() {
    if (!viewportEl) return;
    const rect = viewportEl.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;
    const bounds = computeCanvasBounds(doc().nodes);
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
    selectedNodeIds, setSelectedNodeIds, selectedEdgeId, setSelectedEdgeId,
    editingNodeId, setEditingNodeId, editingEdgeId, setEditingEdgeId,
    edgeLabelDraft, setEdgeLabelDraft,
    connectDrag, setConnectDrag, marquee, setMarquee,
    notePickerOpen, setNotePickerOpen, noteQuery, setNoteQuery,
    linkPromptOpen, setLinkPromptOpen, linkUrlDraft, setLinkUrlDraft,
    undoStack, redoStack,
    titleSet, titleMap, nodeById, orderedNodes, pickerNodes,
    attachViewport, viewport, focusViewport,
    flushSaveNow, pushUndo, commitDoc, updateDocLive, patchNodeLive,
    handleUndo, handleRedo, syncFromProps,
    screenToWorld, viewportCenterWorld, zoomToFit, zoomByFactor, resetZoom,
  };
}

export type DiagramState = ReturnType<typeof createDiagramState>;
