// Input on the diagram. Pointer: wheel pan/zoom, background pan and marquee,
// dragging and resizing cards, and dragging a connector off a port. Keys,
// while the viewport has focus: the app's undo/redo (Ctrl/⌘+Z, u; Ctrl/⌘+Shift+Z,
// Ctrl/⌘+Y, Ctrl+R), duplicate, select all, delete,
// zoom, add cards and groups, Tab cycling, Enter to edit or open, and
// arrows/hjkl to nudge the selection or pan.

import { getOwner, onCleanup } from "solid-js";
import {
  anchorPointForSide,
  canvasFileDisplayTitle,
  cardsInsideGroup,
  computeSmartSnap,
  generateCanvasId,
  nearestSideForPoint,
  type CanvasEdge,
  type CanvasNode,
  type CanvasSide,
} from "../canvasDiagram";
import { undoKeyOf } from "../undoHost";
import type { DiagramActions } from "./diagramActions";
import {
  cloneDoc,
  GRID_STEP,
  isTextInput,
  MIN_CARD_H,
  MIN_CARD_W,
  snapVal,
  type DiagramState,
  type ResizeHandle,
} from "./diagramState";

/**
 * Follow a single pointer until it is released or cancelled anywhere on the page.
 * Coalesces `pointermove` updates with `requestAnimationFrame` (at most once per frame)
 * and flushes the latest coordinates synchronously on `pointerup`/`pointercancel`.
 */
export function trackPointer(
  onMove: (ev: PointerEvent) => void,
  onUp: (ev: PointerEvent) => void,
  pointerId?: number,
  registry?: Set<() => void>,
): () => void {
  let active = true;
  let rafId: number | null = null;
  let pendingMove: PointerEvent | null = null;

  const cancelFrame = () => {
    if (rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
    }
    rafId = null;
  };

  const cleanup = () => {
    if (!active) return;
    active = false;
    cancelFrame();
    pendingMove = null;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    registry?.delete(cleanup);
  };

  const move = (ev: PointerEvent) => {
    if (!active) return;
    if (pointerId !== undefined && ev.pointerId !== pointerId) return;
    if (typeof requestAnimationFrame !== "function") {
      onMove(ev);
      return;
    }
    pendingMove = ev;
    if (rafId === null) {
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (!active) return;
        const latest = pendingMove;
        pendingMove = null;
        if (latest) onMove(latest);
      });
    }
  };

  const up = (ev: PointerEvent) => {
    if (!active) return;
    if (pointerId !== undefined && ev.pointerId !== pointerId) return;
    const flushEv = pendingMove;
    cleanup();
    if (flushEv) onMove(flushEv);
    onUp(ev);
  };

  registry?.add(cleanup);
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
  return cleanup;
}

export function createDiagramPointerHandlers(state: DiagramState, actions: DiagramActions) {
  const {
    doc, tx, setTx, ty, setTy, snapToGrid, spaceDown, isReadOnly, nodeById,
    selectedNodeIds, setSelectedNodeIds, setSelectedEdgeId,
    editingNodeId, setEditingNodeId, setEditingEdgeId,
    connectDrag, setConnectDrag, marquee, setMarquee,
    dragPreview, setDragPreview, resizePreview, setResizePreview, setSnapGuides,
    notePickerOpen, setNotePickerOpen, linkPromptOpen, setLinkPromptOpen,
    setContextMenu, setExportMenuOpen, setAlignMenuOpen, setLayoutMenuOpen,
    isInline, inlineInteractive, setInlineInteractive,
    commitDoc, updateDocLive, pushUndo, screenToWorld, getViewportRect, zoomByFactor, viewport, focusViewport,
  } = state;

  const activePointerCleanups = new Set<() => void>();
  let cancelActivePan: (() => void) | null = null;
  let pinchState: { dist: number; midX: number; midY: number } | null = null;

  function dispose() {
    for (const stop of Array.from(activePointerCleanups)) {
      stop();
    }
    activePointerCleanups.clear();
    cancelActivePan = null;
    pinchState = null;
  }

  if (getOwner()) {
    onCleanup(dispose);
  }

  function handleViewportWheel(e: WheelEvent) {
    // Allow scrolling inside an editing textarea or scrollable card without hijacking
    if (editingNodeId() && isTextInput(e.target)) return;
    // Inline canvases stay scroll-safe until clicked (or user holds Cmd/Ctrl to zoom)
    if (isInline() && !inlineInteractive() && !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const factor = Math.exp(-e.deltaY * 0.0045);
      zoomByFactor(factor, e.clientX, e.clientY);
    } else {
      setTx((v) => v - e.deltaX);
      setTy((v) => v - e.deltaY);
    }
  }

  function handleViewportPointerDown(e: PointerEvent) {
    if (isInline() && !inlineInteractive()) setInlineInteractive(true);
    if (notePickerOpen()) setNotePickerOpen(false);
    if (linkPromptOpen()) setLinkPromptOpen(false);
    setContextMenu(null);
    setExportMenuOpen(false);
    setAlignMenuOpen(false);
    setLayoutMenuOpen(false);

    // Refresh cached viewport rect once on pointerdown so pointermove never forces layout
    getViewportRect(true);

    // Focus the viewport for keyboard shortcuts
    if (!isTextInput(e.target)) focusViewport();

    // Middle click or Space+click always pans
    const isMiddle = e.button === 1;
    if (isMiddle || (e.button === 0 && spaceDown())) {
      e.preventDefault();
      startPan(e);
      return;
    }
    if (e.button !== 0) return;

    // Only react to background clicks here (cards/edges stopPropagation)
    setEditingNodeId(null);
    setEditingEdgeId(null);

    if (e.shiftKey) {
      // Marquee selection
      const start = screenToWorld(e.clientX, e.clientY);
      setMarquee({ startX: start.x, startY: start.y, curX: start.x, curY: start.y });
      trackPointer(
        (ev) => {
          const cur = screenToWorld(ev.clientX, ev.clientY);
          setMarquee((m) => (m ? { ...m, curX: cur.x, curY: cur.y } : null));
        },
        () => {
          const m = marquee();
          setMarquee(null);
          if (!m) return;
          const x1 = Math.min(m.startX, m.curX);
          const y1 = Math.min(m.startY, m.curY);
          const x2 = Math.max(m.startX, m.curX);
          const y2 = Math.max(m.startY, m.curY);
          const hits = new Set<string>();
          for (const n of doc().nodes) {
            if (n.x + n.width >= x1 && n.x <= x2 && n.y + n.height >= y1 && n.y <= y2) {
              hits.add(n.id);
            }
          }
          setSelectedNodeIds(hits);
          setSelectedEdgeId(null);
        },
        e.pointerId,
        activePointerCleanups,
      );
      return;
    }

    // Clear selection & pan canvas
    setSelectedNodeIds(new Set<string>());
    setSelectedEdgeId(null);
    startPan(e);
  }

  function handleViewportTouchStart(e: TouchEvent) {
    if (e.touches.length === 2) {
      if (cancelActivePan) {
        cancelActivePan();
        cancelActivePan = null;
      }
      const [a, b] = [e.touches[0], e.touches[1]];
      pinchState = {
        dist: Math.max(1, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY)),
        midX: (a.clientX + b.clientX) / 2,
        midY: (a.clientY + b.clientY) / 2,
      };
    }
  }

  function handleViewportTouchMove(e: TouchEvent) {
    if (e.touches.length === 2 && pinchState) {
      e.preventDefault();
      const [a, b] = [e.touches[0], e.touches[1]];
      const dist = Math.max(1, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY));
      const midX = (a.clientX + b.clientX) / 2;
      const midY = (a.clientY + b.clientY) / 2;
      const dx = midX - pinchState.midX;
      const dy = midY - pinchState.midY;
      if (dx !== 0) setTx((v) => v + dx);
      if (dy !== 0) setTy((v) => v + dy);
      const factor = dist / pinchState.dist;
      if (Math.abs(factor - 1) > 0.002) {
        zoomByFactor(factor, midX, midY);
      }
      pinchState = { dist, midX, midY };
    }
  }

  function handleViewportTouchEnd(e: TouchEvent) {
    if (e.touches.length < 2) {
      pinchState = null;
    }
  }

  function startPan(e: PointerEvent) {
    if (pinchState) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const origTx = tx();
    const origTy = ty();
    if (cancelActivePan) cancelActivePan();
    cancelActivePan = trackPointer(
      (ev) => {
        if (pinchState) return;
        setTx(origTx + (ev.clientX - startX));
        setTy(origTy + (ev.clientY - startY));
      },
      () => {
        cancelActivePan = null;
      },
      e.pointerId,
      activePointerCleanups,
    );
  }

  function handleViewportDblClick(e: MouseEvent) {
    if (isReadOnly()) return;
    if (e.target !== viewport() && !(e.target as HTMLElement).classList.contains("cd-world")) return;
    const pt = screenToWorld(e.clientX, e.clientY, getViewportRect(true));
    actions.addTextCard(pt.x, pt.y, true);
  }

  function handleViewportContextMenu(e: MouseEvent) {
    e.preventDefault();
    focusViewport();
    const w = screenToWorld(e.clientX, e.clientY, getViewportRect(true));
    setContextMenu({
      clientX: e.clientX,
      clientY: e.clientY,
      worldX: w.x,
      worldY: w.y,
      target: { kind: "canvas" },
    });
  }

  function handleNodePointerDown(node: CanvasNode, e: PointerEvent) {
    if (e.button === 1 || spaceDown()) {
      e.stopPropagation();
      e.preventDefault();
      startPan(e);
      return;
    }
    if (e.button !== 0) return;
    if (editingNodeId() === node.id) {
      e.stopPropagation();
      return;
    }
    e.stopPropagation();
    focusViewport();
    setEditingNodeId(null);
    setEditingEdgeId(null);
    setSelectedEdgeId(null);

    let nextSel = new Set(selectedNodeIds());
    if (e.shiftKey) {
      if (nextSel.has(node.id)) nextSel.delete(node.id);
      else nextSel.add(node.id);
    } else if (!nextSel.has(node.id)) {
      nextSel = new Set([node.id]);
    }
    setSelectedNodeIds(nextSel);
    setContextMenu(null);
    setAlignMenuOpen(false);
    if (isReadOnly()) return;

    // Build full drag set (including cards inside any selected groups)
    const dragIds = new Set<string>(nextSel);
    const curNodes = doc().nodes;
    for (const id of nextSel) {
      const n = nodeById().get(id);
      if (n && n.type === "group") {
        for (const childId of cardsInsideGroup(n, curNodes)) {
          dragIds.add(childId);
        }
      }
    }

    // Cache viewport rect once on pointerdown so pointermove never forces layout
    getViewportRect(true);
    const startWorld = screenToWorld(e.clientX, e.clientY);
    const origPositions = new Map<string, { x: number; y: number }>();
    const staticNodes: CanvasNode[] = [];
    let origMinX = Infinity;
    let origMinY = Infinity;
    let origMaxX = -Infinity;
    let origMaxY = -Infinity;
    for (const n of curNodes) {
      if (dragIds.has(n.id)) {
        origPositions.set(n.id, { x: n.x, y: n.y });
        if (n.x < origMinX) origMinX = n.x;
        if (n.y < origMinY) origMinY = n.y;
        if (n.x + n.width > origMaxX) origMaxX = n.x + n.width;
        if (n.y + n.height > origMaxY) origMaxY = n.y + n.height;
      } else {
        staticNodes.push(n);
      }
    }
    const beforeSnapshot = cloneDoc(doc());
    let moved = false;

    trackPointer(
      (ev) => {
        const curWorld = screenToWorld(ev.clientX, ev.clientY);
        const dx = curWorld.x - startWorld.x;
        const dy = curWorld.y - startWorld.y;
        if (!moved && Math.hypot(dx, dy) < 2) return;
        moved = true;
        const allowSnap = !ev.altKey;
        const useGrid = snapToGrid() && allowSnap;
        let smartDx = 0;
        let smartDy = 0;
        if (allowSnap && staticNodes.length > 0 && Number.isFinite(origMinX)) {
          const snap = computeSmartSnap(
            {
              minX: origMinX + dx,
              minY: origMinY + dy,
              maxX: origMaxX + dx,
              maxY: origMaxY + dy,
            },
            staticNodes,
            8,
          );
          smartDx = snap.dx;
          smartDy = snap.dy;
          setSnapGuides(snap.guides);
        } else {
          setSnapGuides([]);
        }
        const offsets = new Map<string, { dx: number; dy: number }>();
        for (const [id, orig] of origPositions) {
          const adjX = smartDx !== 0 ? Math.round(orig.x + dx + smartDx) : snapVal(orig.x + dx, useGrid);
          const adjY = smartDy !== 0 ? Math.round(orig.y + dy + smartDy) : snapVal(orig.y + dy, useGrid);
          offsets.set(id, {
            dx: adjX - orig.x,
            dy: adjY - orig.y,
          });
        }
        setDragPreview({ offsets });
      },
      () => {
        const finalDrag = dragPreview();
        setDragPreview(null);
        setSnapGuides([]);
        if (moved && finalDrag) {
          const nextNodes = doc().nodes.map((n) => {
            const off = finalDrag.offsets.get(n.id);
            if (!off || (off.dx === 0 && off.dy === 0)) return n;
            return { ...n, x: n.x + off.dx, y: n.y + off.dy };
          });
          updateDocLive({ nodes: nextNodes, edges: doc().edges });
          pushUndo(beforeSnapshot);
        }
      },
      e.pointerId,
      activePointerCleanups,
    );
  }

  function handleResizePointerDown(node: CanvasNode, handle: ResizeHandle, e: PointerEvent) {
    if (e.button !== 0 || isReadOnly()) return;
    e.stopPropagation();
    e.preventDefault();
    getViewportRect(true);
    const startWorld = screenToWorld(e.clientX, e.clientY);
    const orig = { x: node.x, y: node.y, w: node.width, h: node.height };
    const beforeSnapshot = cloneDoc(doc());
    let resized = false;

    trackPointer(
      (ev) => {
        const cur = screenToWorld(ev.clientX, ev.clientY);
        const dx = cur.x - startWorld.x;
        const dy = cur.y - startWorld.y;
        const useSnap = snapToGrid() && !ev.altKey;
        let nx = orig.x;
        let ny = orig.y;
        let nw = orig.w;
        let nh = orig.h;

        if (handle.includes("e")) nw = Math.max(MIN_CARD_W, snapVal(orig.w + dx, useSnap));
        if (handle.includes("s")) nh = Math.max(MIN_CARD_H, snapVal(orig.h + dy, useSnap));
        if (handle.includes("w")) {
          const rawX = snapVal(orig.x + dx, useSnap);
          const maxX = orig.x + orig.w - MIN_CARD_W;
          nx = Math.min(rawX, maxX);
          nw = orig.x + orig.w - nx;
        }
        if (handle.includes("n")) {
          const rawY = snapVal(orig.y + dy, useSnap);
          const maxY = orig.y + orig.h - MIN_CARD_H;
          ny = Math.min(rawY, maxY);
          nh = orig.y + orig.h - ny;
        }

        resized = true;
        setResizePreview({ nodeId: node.id, x: nx, y: ny, width: nw, height: nh });
      },
      () => {
        const finalResize = resizePreview();
        setResizePreview(null);
        if (resized && finalResize) {
          updateDocLive({
            nodes: doc().nodes.map((n) =>
              n.id === finalResize.nodeId
                ? { ...n, x: finalResize.x, y: finalResize.y, width: finalResize.width, height: finalResize.height }
                : n,
            ),
            edges: doc().edges,
          });
          pushUndo(beforeSnapshot);
        }
      },
      e.pointerId,
      activePointerCleanups,
    );
  }

  function handleConnectPointerDown(node: CanvasNode, side: CanvasSide, e: PointerEvent) {
    if (e.button !== 0 || isReadOnly()) return;
    e.stopPropagation();
    e.preventDefault();
    getViewportRect(true);
    const anchor = anchorPointForSide(node, side);
    setConnectDrag({
      fromNodeId: node.id,
      fromSide: side,
      x1: anchor.x,
      y1: anchor.y,
      curX: anchor.x,
      curY: anchor.y,
      hoverNodeId: null,
      hoverSide: null,
    });

    const findTargetAt = (wx: number, wy: number): { node: CanvasNode; side: CanvasSide } | null => {
      // Check non-groups first so cards inside groups win
      const candidates = [...doc().nodes].reverse();
      for (const n of candidates) {
        if (n.id === node.id || n.type === "group") continue;
        const pad = 16;
        if (wx >= n.x - pad && wx <= n.x + n.width + pad && wy >= n.y - pad && wy <= n.y + n.height + pad) {
          return { node: n, side: nearestSideForPoint(n, wx, wy) };
        }
      }
      for (const n of candidates) {
        if (n.id === node.id || n.type !== "group") continue;
        if (wx >= n.x && wx <= n.x + n.width && wy >= n.y && wy <= n.y + n.height) {
          return { node: n, side: nearestSideForPoint(n, wx, wy) };
        }
      }
      return null;
    };

    trackPointer(
      (ev) => {
        const w = screenToWorld(ev.clientX, ev.clientY);
        const hit = findTargetAt(w.x, w.y);
        setConnectDrag((prev) =>
          prev
            ? {
                ...prev,
                curX: hit ? anchorPointForSide(hit.node, hit.side).x : w.x,
                curY: hit ? anchorPointForSide(hit.node, hit.side).y : w.y,
                hoverNodeId: hit ? hit.node.id : null,
                hoverSide: hit ? hit.side : null,
              }
            : null,
        );
      },
      (ev) => {
        const st = connectDrag();
        setConnectDrag(null);
        if (!st) return;

        const w = screenToWorld(ev.clientX, ev.clientY);
        const hit = findTargetAt(w.x, w.y);
        if (hit) {
          const edge: CanvasEdge = {
            id: generateCanvasId(),
            fromNode: st.fromNodeId,
            fromSide: st.fromSide,
            toNode: hit.node.id,
            toSide: hit.side,
          };
          commitDoc({ nodes: doc().nodes, edges: [...doc().edges, edge] });
          setSelectedEdgeId(edge.id);
          setSelectedNodeIds(new Set<string>());
        } else if (Math.hypot(w.x - st.x1, w.y - st.y1) > 44) {
          // Drop onto empty canvas -> create a new connected card right there!
          const newW = 250;
          const newH = 130;
          const newNode: CanvasNode = {
            id: generateCanvasId(),
            type: "text",
            text: "",
            x: snapVal(w.x - newW / 2, snapToGrid()),
            y: snapVal(w.y - newH / 2, snapToGrid()),
            width: newW,
            height: newH,
          };
          const toSide = nearestSideForPoint(newNode, st.x1, st.y1);
          const edge: CanvasEdge = {
            id: generateCanvasId(),
            fromNode: st.fromNodeId,
            fromSide: st.fromSide,
            toNode: newNode.id,
            toSide,
          };
          commitDoc({
            nodes: [...doc().nodes, newNode],
            edges: [...doc().edges, edge],
          });
          setSelectedNodeIds(new Set([newNode.id]));
          setSelectedEdgeId(null);
          setEditingNodeId(newNode.id);
        }
      },
      e.pointerId,
      activePointerCleanups,
    );
  }

  return {
    handleViewportWheel,
    handleViewportPointerDown,
    handleViewportTouchStart,
    handleViewportTouchMove,
    handleViewportTouchEnd,
    handleViewportDblClick,
    handleViewportContextMenu,
    handleNodePointerDown,
    handleResizePointerDown,
    handleConnectPointerDown,
    dispose,
  };
}

export type DiagramPointerHandlers = ReturnType<typeof createDiagramPointerHandlers>;

export interface DiagramKeyDeps {
  onExit?: () => void;
  onOpenWikilink: (targetTitle: string, inNewTab?: boolean) => void;
  onBeforeCloseDrawer?: () => void;
}

export function createDiagramKeyHandler(state: DiagramState, actions: DiagramActions, deps: () => DiagramKeyDeps) {
  const {
    doc, setTx, setTy, nodeById, isReadOnly, commitDoc,
    selectedNodeIds, setSelectedNodeIds, selectedEdgeId, setSelectedEdgeId,
    setEditingNodeId, setEditingEdgeId, setEdgeLabelDraft,
    notePickerOpen, setNotePickerOpen, linkPromptOpen, setLinkPromptOpen,
    minimapOpen, setMinimapOpen, searchOpen, setSearchOpen, contextMenu, setContextMenu,
    exportMenuOpen, setExportMenuOpen, alignMenuOpen, setAlignMenuOpen,
    layoutMenuOpen, setLayoutMenuOpen, drawerNodeId, setDrawerNodeId,
    handleUndo, handleRedo, zoomToFit, zoomByFactor, focusViewport,
  } = state;

  return function handleKeyDown(e: KeyboardEvent) {
    // The app's one undo order (undoHost.ts): the newest change anywhere, a
    // card's typing included (one step per card typed in).
    const undoKey = undoKeyOf(e);
    if (undoKey) {
      e.preventDefault();
      e.stopPropagation();
      if (undoKey === "redo") handleRedo();
      else handleUndo();
      return;
    }
    if (isTextInput(e.target)) {
      if (e.key === "Escape") {
        e.preventDefault();
        setEditingNodeId(null);
        setEditingEdgeId(null);
        focusViewport();
      }
      return;
    }

    const mod = e.metaKey || e.ctrlKey;
    // Ctrl+R redoes, as Vim's redo in the page's text.
    if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "r") {
      e.preventDefault();
      e.stopPropagation();
      handleRedo();
      return;
    }
    // u is undo too, as in the page's text (Vim).
    if (!mod && !e.altKey && !e.shiftKey && e.key === "u") {
      e.preventDefault();
      e.stopPropagation();
      handleUndo();
      return;
    }
    if (mod && e.key.toLowerCase() === "c") {
      if (selectedNodeIds().size > 0) {
        e.preventDefault();
        actions.copySelectionToClipboard();
      }
      return;
    }
    if (mod && e.key.toLowerCase() === "v") {
      e.preventDefault();
      void actions.pasteFromClipboard();
      return;
    }
    if (mod && e.key.toLowerCase() === "f") {
      e.preventDefault();
      e.stopPropagation();
      setSearchOpen(true);
      return;
    }
    if (mod && e.key.toLowerCase() === "d") {
      e.preventDefault();
      actions.duplicateSelected();
      return;
    }
    if (mod && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setSelectedNodeIds(new Set(doc().nodes.map((n) => n.id)));
      setSelectedEdgeId(null);
      return;
    }

    if (e.key === "Escape") {
      const busy =
        selectedNodeIds().size > 0 ||
        selectedEdgeId() !== null ||
        notePickerOpen() ||
        linkPromptOpen() ||
        searchOpen() ||
        contextMenu() !== null ||
        exportMenuOpen() ||
        alignMenuOpen() ||
        layoutMenuOpen() ||
        drawerNodeId() !== null;
      if (drawerNodeId() !== null) {
        deps().onBeforeCloseDrawer?.();
      }
      setSelectedNodeIds(new Set<string>());
      setSelectedEdgeId(null);
      setNotePickerOpen(false);
      setLinkPromptOpen(false);
      setSearchOpen(false);
      setContextMenu(null);
      setExportMenuOpen(false);
      setAlignMenuOpen(false);
      setLayoutMenuOpen(false);
      setDrawerNodeId(null);
      if (busy) {
        e.preventDefault();
        e.stopPropagation();
        focusViewport();
      } else {
        deps().onExit?.();
      }
      return;
    }

    if (e.key === "m" && !mod && !e.altKey) {
      e.preventDefault();
      setMinimapOpen(!minimapOpen());
      return;
    }

    if (e.key === "z" && !mod && !e.altKey) {
      e.preventDefault();
      actions.zoomToSelection();
      return;
    }

    if (e.key === "Backspace" || e.key === "Delete" || (e.key === "x" && !mod && !e.altKey)) {
      if (selectedNodeIds().size > 0 || selectedEdgeId()) {
        e.preventDefault();
        actions.deleteSelection();
      }
      return;
    }

    if (!mod && !e.altKey && (e.key === "f" || e.key === "0" || (e.shiftKey && e.key === "!"))) {
      e.preventDefault();
      zoomToFit();
      return;
    }

    if (!mod && !e.altKey && (e.key === "+" || e.key === "=")) {
      e.preventDefault();
      zoomByFactor(1.2);
      return;
    }
    if (!mod && !e.altKey && e.key === "-") {
      e.preventDefault();
      zoomByFactor(1 / 1.2);
      return;
    }

    if (!mod && !e.altKey && (e.key === "n" || e.key === "a")) {
      e.preventDefault();
      actions.addTextCard(undefined, undefined, true);
      return;
    }

    if (!mod && !e.altKey && e.key === "g") {
      e.preventDefault();
      actions.addOrWrapGroup();
      return;
    }

    if (e.key === "t" && !mod && !e.altKey) {
      e.preventDefault();
      actions.addLabelCard(undefined, undefined, true);
      return;
    }

    if (e.key === "Tab") {
      if (!e.shiftKey && selectedNodeIds().size === 1 && !isReadOnly()) {
        const onlyId = Array.from(selectedNodeIds())[0];
        const onlyNode = nodeById().get(onlyId);
        if (onlyNode && onlyNode.type !== "group") {
          e.preventDefault();
          actions.branchFromSelected("child");
          return;
        }
      }
      const list = doc().nodes;
      if (list.length === 0) return;
      e.preventDefault();
      const curSel = Array.from(selectedNodeIds())[0];
      const idx = curSel ? list.findIndex((n) => n.id === curSel) : -1;
      const nextIdx = e.shiftKey
        ? (idx <= 0 ? list.length - 1 : idx - 1)
        : (idx + 1) % list.length;
      setSelectedNodeIds(new Set([list[nextIdx].id]));
      setSelectedEdgeId(null);
      return;
    }

    if (e.key === "Enter" && e.shiftKey && selectedNodeIds().size === 1 && !isReadOnly()) {
      const onlyId = Array.from(selectedNodeIds())[0];
      const onlyNode = nodeById().get(onlyId);
      if (onlyNode && onlyNode.type !== "group") {
        e.preventDefault();
        actions.branchFromSelected("sibling");
        return;
      }
    }

    if (e.key === "Enter" || (e.key === "i" && !mod && !e.altKey)) {
      const selIds = Array.from(selectedNodeIds());
      if (selIds.length === 1) {
        const node = nodeById().get(selIds[0]);
        if (node) {
          if (node.type === "file" && node.file) {
            e.preventDefault();
            deps().onOpenWikilink(canvasFileDisplayTitle(node.file), e.metaKey || e.ctrlKey);
          } else if (!isReadOnly()) {
            e.preventDefault();
            setEditingNodeId(node.id);
          }
          return;
        }
      }
      if (selectedEdgeId() && !isReadOnly()) {
        const edge = doc().edges.find((ed) => ed.id === selectedEdgeId());
        if (edge) {
          e.preventDefault();
          setEdgeLabelDraft(edge.label ?? "");
          setEditingEdgeId(edge.id);
        }
      }
      return;
    }

    // Arrow / hjkl: nudge selected cards or pan viewport
    const dirMap: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      h: [-1, 0],
      l: [1, 0],
      k: [0, -1],
      j: [0, 1],
    };
    const delta = dirMap[e.key];
    if (delta) {
      e.preventDefault();
      const sel = selectedNodeIds();
      if (sel.size > 0 && !isReadOnly()) {
        const step = e.shiftKey ? 5 : GRID_STEP;
        commitDoc({
          nodes: doc().nodes.map((n) =>
            sel.has(n.id) ? { ...n, x: n.x + delta[0] * step, y: n.y + delta[1] * step } : n,
          ),
          edges: doc().edges,
        });
      } else {
        const panStep = e.shiftKey ? 180 : 80;
        setTx((v) => v - delta[0] * panStep);
        setTy((v) => v - delta[1] * panStep);
      }
    }
  };
}
