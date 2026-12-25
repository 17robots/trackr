// Diagram edits: adding text, note, link and group cards, and acting on the
// current selection (duplicate, delete, color, bring to front, edge patches).

import type { TrackrNode } from "../api";
import {
  alignCanvasNodes,
  cardsInsideGroup,
  computeCanvasBounds,
  computePulledLinkedNodes,
  distributeCanvasNodes,
  generateCanvasId,
  layoutCanvasNodes,
  matchCanvasNodeSize,
  toggleMarkdownTaskLine,
  type CanvasAlignMode,
  type CanvasEdge,
  type CanvasLayoutMode,
  type CanvasNode,
} from "../canvasDiagram";
import { snapVal, type DiagramState } from "./diagramState";

const CLIPBOARD_MAGIC = "trackr-canvas-clip:v1";

interface CanvasClipboardPayload {
  magic: typeof CLIPBOARD_MAGIC;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

let memoryClipboard: CanvasClipboardPayload | null = null;

export function createDiagramActions(state: DiagramState) {
  const {
    doc, snapToGrid, isReadOnly, commitDoc, viewportCenterWorld, zoomToFit,
    selectedNodeIds, setSelectedNodeIds, selectedEdgeId, setSelectedEdgeId,
    setEditingNodeId, setEditingEdgeId,
    setNotePickerOpen, setNoteQuery, setLinkPromptOpen, setLinkUrlDraft,
  } = state;

  function addTextCard(wx?: number, wy?: number, startEditing = true, initialText = "") {
    if (isReadOnly()) return null;
    const center = viewportCenterWorld();
    const w = 260;
    const h = 140;
    const x = snapVal((wx ?? center.x) - w / 2, snapToGrid());
    const y = snapVal((wy ?? center.y) - h / 2, snapToGrid());
    const node: CanvasNode = {
      id: generateCanvasId(),
      type: "text",
      text: initialText,
      x,
      y,
      width: w,
      height: h,
    };
    commitDoc({ nodes: [...doc().nodes, node], edges: doc().edges });
    setSelectedNodeIds(new Set([node.id]));
    setSelectedEdgeId(null);
    if (startEditing) {
      setEditingNodeId(node.id);
    }
    return node;
  }

  function addLabelCard(wx?: number, wy?: number, startEditing = true, initialText = "") {
    if (isReadOnly()) return null;
    const center = viewportCenterWorld();
    const w = 220;
    const h = 52;
    const x = snapVal((wx ?? center.x) - w / 2, snapToGrid());
    const y = snapVal((wy ?? center.y) - h / 2, snapToGrid());
    const node: CanvasNode = {
      id: generateCanvasId(),
      type: "text",
      cardStyle: "label",
      text: initialText,
      x,
      y,
      width: w,
      height: h,
    };
    commitDoc({ nodes: [...doc().nodes, node], edges: doc().edges });
    setSelectedNodeIds(new Set([node.id]));
    setSelectedEdgeId(null);
    if (startEditing) {
      setEditingNodeId(node.id);
    }
    return node;
  }

  function toggleTextCardStyle(nodeId: string) {
    if (isReadOnly()) return;
    const target = doc().nodes.find((n) => n.id === nodeId && n.type === "text");
    if (!target) return;
    const nextStyle = target.cardStyle === "label" ? "card" : "label";
    updateNode(nodeId, {
      cardStyle: nextStyle === "label" ? "label" : undefined,
      height: nextStyle === "label" ? Math.min(target.height, 64) : Math.max(target.height, 120),
    });
  }

  function addMultipleFileCards(targets: TrackrNode[], wx?: number, wy?: number) {
    if (isReadOnly() || targets.length === 0) return;
    const center = viewportCenterWorld();
    const baseX = wx ?? center.x;
    const baseY = wy ?? center.y;
    const cardW = 260;
    const cardH = 150;
    const gap = 32;
    const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(targets.length))));
    const added: CanvasNode[] = targets.map((t, idx) => {
      const c = idx % cols;
      const r = Math.floor(idx / cols);
      return {
        id: generateCanvasId(),
        type: "file",
        file: `${t.title}.md`,
        x: snapVal(baseX - cardW / 2 + c * (cardW + gap), snapToGrid()),
        y: snapVal(baseY - cardH / 2 + r * (cardH + gap), snapToGrid()),
        width: cardW,
        height: cardH,
      };
    });
    commitDoc({ nodes: [...doc().nodes, ...added], edges: doc().edges });
    setSelectedNodeIds(new Set(added.map((n) => n.id)));
    setSelectedEdgeId(null);
  }

  function branchFromSelected(direction: "child" | "sibling") {
    if (isReadOnly()) return null;
    const sel = selectedNodeIds();
    if (sel.size !== 1) return null;
    const sourceId = [...sel][0];
    const source = doc().nodes.find((n) => n.id === sourceId && n.type !== "group");
    if (!source) return null;
    const w = 250;
    const h = 130;
    let x: number;
    let y: number;
    let edge: CanvasEdge | null = null;
    const newId = generateCanvasId();
    if (direction === "child") {
      x = snapVal(source.x + source.width + 90, snapToGrid());
      // Avoid stacking directly on top of existing children
      const existingOut = doc().edges.filter((e) => e.fromNode === source.id).length;
      y = snapVal(source.y + existingOut * (h + 28), snapToGrid());
      edge = {
        id: generateCanvasId(),
        fromNode: source.id,
        fromSide: "right",
        toNode: newId,
        toSide: "left",
      };
    } else {
      x = snapVal(source.x, snapToGrid());
      y = snapVal(source.y + source.height + 40, snapToGrid());
      // If source has a parent edge, connect sibling from that same parent
      const parentEdge = doc().edges.find((e) => e.toNode === source.id);
      if (parentEdge) {
        edge = {
          id: generateCanvasId(),
          fromNode: parentEdge.fromNode,
          fromSide: parentEdge.fromSide ?? "right",
          toNode: newId,
          toSide: parentEdge.toSide ?? "left",
        };
      }
    }
    const nextNode: CanvasNode = {
      id: newId,
      type: "text",
      text: "",
      x,
      y,
      width: w,
      height: h,
    };
    commitDoc({
      nodes: [...doc().nodes, nextNode],
      edges: edge ? [...doc().edges, edge] : doc().edges,
    });
    setSelectedNodeIds(new Set([newId]));
    setSelectedEdgeId(null);
    setEditingNodeId(newId);
    return nextNode;
  }

  function tidyLayout(mode: CanvasLayoutMode) {
    if (isReadOnly()) return;
    const nextNodes = layoutCanvasNodes(doc().nodes, doc().edges, selectedNodeIds(), mode);
    commitDoc({ nodes: nextNodes, edges: doc().edges });
    state.setLayoutMenuOpen(false);
    if (selectedNodeIds().size === 0) {
      requestAnimationFrame(() => zoomToFit());
    }
  }

  function pullLinkedNotes(overrideAnchorIds?: Set<string>): number {
    if (isReadOnly()) return 0;
    const anchors = overrideAnchorIds ?? selectedNodeIds();
    const res = computePulledLinkedNodes(doc(), anchors, state.allNodes(), state.currentNodeId());
    if (res.nodes.length === 0) return 0;
    commitDoc({
      nodes: [...doc().nodes, ...res.nodes],
      edges: [...doc().edges, ...res.edges],
    });
    setSelectedNodeIds(new Set(res.nodes.map((n) => n.id)));
    setSelectedEdgeId(null);
    return res.nodes.length;
  }

  function jumpToFrame(deltaOrIndex: number, absolute = false) {
    const frames = state.groupFrames();
    if (frames.length === 0) return;
    const nextIdx = absolute
      ? ((deltaOrIndex % frames.length) + frames.length) % frames.length
      : ((state.activeFrameIdx() + deltaOrIndex) % frames.length + frames.length) % frames.length;
    state.setActiveFrameIdx(nextIdx);
    const frame = frames[nextIdx];
    const kids = doc().nodes.filter((n) => new Set(cardsInsideGroup(frame, doc().nodes)).has(n.id));
    zoomToFit([frame, ...kids]);
    setSelectedNodeIds(new Set([frame.id]));
    setSelectedEdgeId(null);
  }

  function addFileCard(targetNode: TrackrNode, wx?: number, wy?: number) {
    if (isReadOnly()) return;
    const center = viewportCenterWorld();
    const w = 260;
    const h = 150;
    const x = snapVal((wx ?? center.x) - w / 2, snapToGrid());
    const y = snapVal((wy ?? center.y) - h / 2, snapToGrid());
    const card: CanvasNode = {
      id: generateCanvasId(),
      type: "file",
      file: `${targetNode.title}.md`,
      x,
      y,
      width: w,
      height: h,
    };
    commitDoc({ nodes: [...doc().nodes, card], edges: doc().edges });
    setSelectedNodeIds(new Set([card.id]));
    setSelectedEdgeId(null);
    setNotePickerOpen(false);
    setNoteQuery("");
  }

  function addImageCard(imagePath: string, wx?: number, wy?: number) {
    if (isReadOnly() || !imagePath.trim()) return null;
    const center = viewportCenterWorld();
    const w = 320;
    const h = 220;
    const x = snapVal((wx ?? center.x) - w / 2, snapToGrid());
    const y = snapVal((wy ?? center.y) - h / 2, snapToGrid());
    const card: CanvasNode = {
      id: generateCanvasId(),
      type: "file",
      file: imagePath.trim(),
      x,
      y,
      width: w,
      height: h,
    };
    commitDoc({ nodes: [...doc().nodes, card], edges: doc().edges });
    setSelectedNodeIds(new Set([card.id]));
    setSelectedEdgeId(null);
    return card;
  }

  function addLinkCard(url: string, wx?: number, wy?: number) {
    if (isReadOnly()) return;
    const clean = url.trim();
    if (!clean) return;
    const normalized = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
    const center = viewportCenterWorld();
    const w = 280;
    const h = 120;
    const card: CanvasNode = {
      id: generateCanvasId(),
      type: "link",
      url: normalized,
      x: snapVal((wx ?? center.x) - w / 2, snapToGrid()),
      y: snapVal((wy ?? center.y) - h / 2, snapToGrid()),
      width: w,
      height: h,
    };
    commitDoc({ nodes: [...doc().nodes, card], edges: doc().edges });
    setSelectedNodeIds(new Set([card.id]));
    setSelectedEdgeId(null);
    setLinkPromptOpen(false);
    setLinkUrlDraft("");
  }

  function addOrWrapGroup(wx?: number, wy?: number) {
    if (isReadOnly()) return;
    const selIds = selectedNodeIds();
    const selNodes = doc().nodes.filter((n) => selIds.has(n.id) && n.type !== "group");
    let x: number;
    let y: number;
    let width: number;
    let height: number;
    if (selNodes.length > 0) {
      const b = computeCanvasBounds(selNodes)!;
      const pad = 36;
      x = snapVal(b.minX - pad, snapToGrid());
      y = snapVal(b.minY - pad - 18, snapToGrid());
      width = snapVal(b.width + pad * 2, snapToGrid());
      height = snapVal(b.height + pad * 2 + 18, snapToGrid());
    } else {
      const c = viewportCenterWorld();
      width = 460;
      height = 300;
      x = snapVal((wx ?? c.x) - width / 2, snapToGrid());
      y = snapVal((wy ?? c.y) - height / 2, snapToGrid());
    }
    const group: CanvasNode = {
      id: generateCanvasId(),
      type: "group",
      label: "Group",
      x,
      y,
      width,
      height,
    };
    commitDoc({ nodes: [group, ...doc().nodes], edges: doc().edges });
    setSelectedNodeIds(new Set([group.id]));
    setSelectedEdgeId(null);
    setEditingNodeId(group.id);
  }

  function duplicateSelected() {
    if (isReadOnly()) return;
    const sel = selectedNodeIds();
    if (sel.size === 0) return;
    const idMap = new Map<string, string>();
    const clones: CanvasNode[] = [];
    for (const n of doc().nodes) {
      if (!sel.has(n.id)) continue;
      const newId = generateCanvasId();
      idMap.set(n.id, newId);
      clones.push({
        ...n,
        id: newId,
        x: n.x + 40,
        y: n.y + 40,
      });
    }
    const clonedEdges: CanvasEdge[] = [];
    for (const e of doc().edges) {
      const nf = idMap.get(e.fromNode);
      const nt = idMap.get(e.toNode);
      if (nf && nt) {
        clonedEdges.push({
          ...e,
          id: generateCanvasId(),
          fromNode: nf,
          toNode: nt,
        });
      }
    }
    commitDoc({
      nodes: [...doc().nodes, ...clones],
      edges: [...doc().edges, ...clonedEdges],
    });
    setSelectedNodeIds(new Set(clones.map((c) => c.id)));
  }

  function copySelectionToClipboard() {
    const sel = selectedNodeIds();
    if (sel.size === 0) return;
    const pickedNodes = doc().nodes.filter((n) => sel.has(n.id)).map((n) => ({ ...n }));
    const pickedEdges = doc().edges
      .filter((e) => sel.has(e.fromNode) && sel.has(e.toNode))
      .map((e) => ({ ...e }));
    const payload: CanvasClipboardPayload = {
      magic: CLIPBOARD_MAGIC,
      nodes: pickedNodes,
      edges: pickedEdges,
    };
    memoryClipboard = payload;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(JSON.stringify(payload)).catch(() => {});
    }
  }

  function pastePayload(payload: CanvasClipboardPayload, wx?: number, wy?: number) {
    if (isReadOnly() || payload.nodes.length === 0) return;
    const bounds = computeCanvasBounds(payload.nodes);
    const target = wx !== undefined && wy !== undefined ? { x: wx, y: wy } : null;
    const dx = target && bounds ? snapVal(target.x - bounds.cx, snapToGrid()) : 36;
    const dy = target && bounds ? snapVal(target.y - bounds.cy, snapToGrid()) : 36;
    const idMap = new Map<string, string>();
    const clones: CanvasNode[] = [];
    for (const n of payload.nodes) {
      const newId = generateCanvasId();
      idMap.set(n.id, newId);
      clones.push({ ...n, id: newId, x: Math.round(n.x + dx), y: Math.round(n.y + dy) });
    }
    const clonedEdges: CanvasEdge[] = [];
    for (const e of payload.edges) {
      const nf = idMap.get(e.fromNode);
      const nt = idMap.get(e.toNode);
      if (nf && nt) {
        clonedEdges.push({ ...e, id: generateCanvasId(), fromNode: nf, toNode: nt });
      }
    }
    commitDoc({
      nodes: [...doc().nodes, ...clones],
      edges: [...doc().edges, ...clonedEdges],
    });
    setSelectedNodeIds(new Set(clones.map((c) => c.id)));
    setSelectedEdgeId(null);
  }

  async function pasteFromClipboard(wx?: number, wy?: number) {
    if (isReadOnly()) return;
    let rawText = "";
    if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
      try {
        rawText = await navigator.clipboard.readText();
      } catch {
        rawText = "";
      }
    }
    if (rawText.trim()) {
      try {
        const parsed = JSON.parse(rawText) as Partial<CanvasClipboardPayload>;
        if (parsed && parsed.magic === CLIPBOARD_MAGIC && Array.isArray(parsed.nodes)) {
          pastePayload(parsed as CanvasClipboardPayload, wx, wy);
          return;
        }
      } catch {
        // Not a JSON clipboard payload — handle as URL or plain Markdown text
      }
      const trimmed = rawText.trim();
      if (/^https?:\/\/\S+$/i.test(trimmed)) {
        addLinkCard(trimmed, wx, wy);
        return;
      }
      addTextCard(wx, wy, false, trimmed);
      return;
    }
    if (memoryClipboard) {
      pastePayload(memoryClipboard, wx, wy);
    }
  }

  function deleteSelection() {
    if (isReadOnly()) return;
    const selNodes = selectedNodeIds();
    const selEdge = selectedEdgeId();
    if (selNodes.size > 0) {
      const nextNodes = doc().nodes.filter((n) => !selNodes.has(n.id));
      const nextEdges = doc().edges.filter(
        (e) => !selNodes.has(e.fromNode) && !selNodes.has(e.toNode),
      );
      commitDoc({ nodes: nextNodes, edges: nextEdges });
      setSelectedNodeIds(new Set<string>());
      setEditingNodeId(null);
      return;
    }
    if (selEdge) {
      commitDoc({
        nodes: doc().nodes,
        edges: doc().edges.filter((e) => e.id !== selEdge),
      });
      setSelectedEdgeId(null);
      setEditingEdgeId(null);
    }
  }

  function setColorOnSelection(color: string | undefined) {
    if (isReadOnly()) return;
    const selNodes = selectedNodeIds();
    if (selNodes.size > 0) {
      commitDoc({
        nodes: doc().nodes.map((n) =>
          selNodes.has(n.id) ? { ...n, color } : n,
        ),
        edges: doc().edges,
      });
      return;
    }
    const selEdge = selectedEdgeId();
    if (selEdge) {
      commitDoc({
        nodes: doc().nodes,
        edges: doc().edges.map((e) => (e.id === selEdge ? { ...e, color } : e)),
      });
    }
  }

  function updateNode(nodeId: string, patch: Partial<CanvasNode>) {
    if (isReadOnly()) return;
    commitDoc({
      nodes: doc().nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)),
      edges: doc().edges,
    });
  }

  function toggleTaskInCard(nodeId: string, lineIndex: number) {
    if (isReadOnly()) return;
    const target = doc().nodes.find((n) => n.id === nodeId && n.type === "text");
    if (!target || !target.text) return;
    const nextText = toggleMarkdownTaskLine(target.text, lineIndex);
    if (nextText !== target.text) {
      updateNode(nodeId, { text: nextText });
    }
  }

  function toggleGroupCollapsed(groupId: string) {
    if (isReadOnly()) return;
    const grp = doc().nodes.find((n) => n.id === groupId && n.type === "group");
    if (!grp) return;
    if (grp.collapsed) {
      updateNode(groupId, {
        collapsed: false,
        height: grp.expandedHeight && grp.expandedHeight > 80 ? grp.expandedHeight : Math.max(grp.height, 260),
      });
    } else {
      updateNode(groupId, {
        collapsed: true,
        expandedHeight: Math.max(grp.height, 140),
        height: 48,
      });
    }
  }

  function fitGroupToContents(groupId: string) {
    if (isReadOnly()) return;
    const grp = doc().nodes.find((n) => n.id === groupId && n.type === "group");
    if (!grp) return;
    const childIds = new Set(cardsInsideGroup(grp, doc().nodes));
    const kids = doc().nodes.filter((n) => childIds.has(n.id));
    const bounds = computeCanvasBounds(kids);
    if (!bounds) return;
    const padX = 28;
    const padTop = 48;
    const padBottom = 28;
    updateNode(groupId, {
      collapsed: false,
      x: Math.round(bounds.minX - padX),
      y: Math.round(bounds.minY - padTop),
      width: Math.max(200, Math.round(bounds.width + padX * 2)),
      height: Math.max(120, Math.round(bounds.height + padTop + padBottom)),
      expandedHeight: undefined,
    });
  }

  function updateEdge(edgeId: string, patch: Partial<CanvasEdge>) {
    if (isReadOnly()) return;
    commitDoc({
      nodes: doc().nodes,
      edges: doc().edges.map((e) => (e.id === edgeId ? { ...e, ...patch } : e)),
    });
  }

  function flipEdgeDirection(edgeId: string) {
    if (isReadOnly()) return;
    const target = doc().edges.find((e) => e.id === edgeId);
    if (!target) return;
    updateEdge(edgeId, {
      fromNode: target.toNode,
      toNode: target.fromNode,
      fromSide: target.toSide,
      toSide: target.fromSide,
      fromEnd: target.toEnd,
      toEnd: target.fromEnd,
    });
  }

  function bringSelectionToFront() {
    if (isReadOnly()) return;
    const sel = selectedNodeIds();
    if (sel.size === 0) return;
    const rest = doc().nodes.filter((n) => !sel.has(n.id));
    const moved = doc().nodes.filter((n) => sel.has(n.id));
    commitDoc({ nodes: [...rest, ...moved], edges: doc().edges });
  }

  function sendSelectionToBack() {
    if (isReadOnly()) return;
    const sel = selectedNodeIds();
    if (sel.size === 0) return;
    const moved = doc().nodes.filter((n) => sel.has(n.id));
    const rest = doc().nodes.filter((n) => !sel.has(n.id));
    commitDoc({ nodes: [...moved, ...rest], edges: doc().edges });
  }

  function alignSelection(mode: CanvasAlignMode) {
    if (isReadOnly()) return;
    const sel = selectedNodeIds();
    if (sel.size < 2) return;
    commitDoc({ nodes: alignCanvasNodes(doc().nodes, sel, mode), edges: doc().edges });
  }

  function distributeSelection(axis: "horizontal" | "vertical") {
    if (isReadOnly()) return;
    const sel = selectedNodeIds();
    if (sel.size < 3) return;
    commitDoc({ nodes: distributeCanvasNodes(doc().nodes, sel, axis), edges: doc().edges });
  }

  function matchSelectionSize(dim: "width" | "height" | "both") {
    if (isReadOnly()) return;
    const sel = selectedNodeIds();
    if (sel.size < 2) return;
    commitDoc({ nodes: matchCanvasNodeSize(doc().nodes, sel, dim), edges: doc().edges });
  }

  function zoomToSelection() {
    const sel = selectedNodeIds();
    const picked = doc().nodes.filter((n) => sel.has(n.id));
    if (picked.length > 0) zoomToFit(picked);
    else zoomToFit();
  }

  async function convertTextCardToPage(
    nodeId: string,
    createPage: (title: string, bodyMd: string) => Promise<TrackrNode | null>,
  ): Promise<boolean> {
    if (isReadOnly()) return false;
    const card = doc().nodes.find((n) => n.id === nodeId && n.type === "text");
    if (!card) return false;
    const raw = (card.text ?? "").trim();
    const lines = raw.split(/\r?\n/);
    const firstNonEmptyIdx = lines.findIndex((l) => l.trim().length > 0);
    const derivedTitle =
      firstNonEmptyIdx >= 0
        ? lines[firstNonEmptyIdx].replace(/^#+\s*/, "").replace(/^[-*]\s+(?:\[[ xX]\]\s+)?/, "").trim().slice(0, 72)
        : "Untitled Card";
    const title = derivedTitle || "Untitled Card";
    const bodyMd =
      firstNonEmptyIdx >= 0 && lines.length > firstNonEmptyIdx + 1
        ? lines.slice(firstNonEmptyIdx + 1).join("\n").trim()
        : "";
    const created = await createPage(title, bodyMd);
    if (!created) return false;
    updateNode(nodeId, {
      type: "file",
      file: `${created.title}.md`,
      text: undefined,
    });
    return true;
  }

  return {
    addTextCard, addLabelCard, toggleTextCardStyle, addFileCard, addMultipleFileCards, addImageCard, addLinkCard, addOrWrapGroup,
    branchFromSelected, tidyLayout, pullLinkedNotes, jumpToFrame,
    duplicateSelected, copySelectionToClipboard, pasteFromClipboard, deleteSelection, setColorOnSelection,
    updateNode, toggleTaskInCard, toggleGroupCollapsed, fitGroupToContents,
    updateEdge, flipEdgeDirection, bringSelectionToFront, sendSelectionToBack,
    alignSelection, distributeSelection, matchSelectionSize, zoomToSelection,
    convertTextCardToPage,
  };
}

export type DiagramActions = ReturnType<typeof createDiagramActions>;
