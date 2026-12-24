// Diagram edits: adding text, note, link and group cards, and acting on the
// current selection (duplicate, delete, color, bring to front, edge patches).

import type { TrackrNode } from "../api";
import {
  cardsInsideGroup,
  computeCanvasBounds,
  generateCanvasId,
  type CanvasEdge,
  type CanvasNode,
} from "../canvasDiagram";
import { snapVal, type DiagramState } from "./diagramState";

export function createDiagramActions(state: DiagramState) {
  const {
    doc, snapToGrid, commitDoc, viewportCenterWorld,
    selectedNodeIds, setSelectedNodeIds, selectedEdgeId, setSelectedEdgeId,
    setEditingNodeId, setEditingEdgeId,
    setNotePickerOpen, setNoteQuery, setLinkPromptOpen, setLinkUrlDraft,
  } = state;

  function addTextCard(wx?: number, wy?: number, startEditing = true) {
    const center = viewportCenterWorld();
    const w = 260;
    const h = 140;
    const x = snapVal((wx ?? center.x) - w / 2, snapToGrid());
    const y = snapVal((wy ?? center.y) - h / 2, snapToGrid());
    const node: CanvasNode = {
      id: generateCanvasId(),
      type: "text",
      text: "",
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

  function addFileCard(targetNode: TrackrNode) {
    const center = viewportCenterWorld();
    const w = 260;
    const h = 150;
    const x = snapVal(center.x - w / 2, snapToGrid());
    const y = snapVal(center.y - h / 2, snapToGrid());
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

  function addLinkCard(url: string) {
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
      x: snapVal(center.x - w / 2, snapToGrid()),
      y: snapVal(center.y - h / 2, snapToGrid()),
      width: w,
      height: h,
    };
    commitDoc({ nodes: [...doc().nodes, card], edges: doc().edges });
    setSelectedNodeIds(new Set([card.id]));
    setSelectedEdgeId(null);
    setLinkPromptOpen(false);
    setLinkUrlDraft("");
  }

  function addOrWrapGroup() {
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
      x = snapVal(c.x - width / 2, snapToGrid());
      y = snapVal(c.y - height / 2, snapToGrid());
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

  function deleteSelection() {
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
    commitDoc({
      nodes: doc().nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)),
      edges: doc().edges,
    });
  }

  function toggleGroupCollapsed(groupId: string) {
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
    commitDoc({
      nodes: doc().nodes,
      edges: doc().edges.map((e) => (e.id === edgeId ? { ...e, ...patch } : e)),
    });
  }

  function bringSelectionToFront() {
    const sel = selectedNodeIds();
    if (sel.size === 0) return;
    const rest = doc().nodes.filter((n) => !sel.has(n.id));
    const moved = doc().nodes.filter((n) => sel.has(n.id));
    commitDoc({ nodes: [...rest, ...moved], edges: doc().edges });
  }

  return {
    addTextCard, addFileCard, addLinkCard, addOrWrapGroup,
    duplicateSelected, deleteSelection, setColorOnSelection,
    updateNode, toggleGroupCollapsed, fitGroupToContents,
    updateEdge, bringSelectionToFront,
  };
}

export type DiagramActions = ReturnType<typeof createDiagramActions>;
