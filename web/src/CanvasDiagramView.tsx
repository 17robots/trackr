import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
} from "solid-js";
import { getNodeTitleMap, getNodeTitleSet, isTemplateNode, isTrashedNode, type TrackrNode } from "./api";
import {
  anchorPointForSide,
  arrowHeadPoints,
  bestSidesForEdge,
  CANVAS_COLOR_PRESETS,
  canvasFileDisplayTitle,
  cardsInsideGroup,
  computeCanvasBounds,
  computeEdgeCurve,
  downloadCanvasFile,
  generateCanvasId,
  nearestSideForPoint,
  parseCanvasDocument,
  resolveCanvasColor,
  serializeCanvasDocument,
  type CanvasDocument,
  type CanvasEdge,
  type CanvasNode,
  type CanvasSide,
} from "./canvasDiagram";
import { tokenizeInline, type InlineToken } from "./markdownHelpers";

export interface CanvasDiagramViewProps {
  nodeId: number;
  title: string;
  bodyMd: string;
  allNodes: TrackrNode[];
  onSaveBody: (nextBodyMd: string) => void;
  /** Escape with nothing selected: the page takes the keys back. */
  onExit?: () => void;
  onOpenNode?: (node: TrackrNode, inNewTab?: boolean) => void;
  onOpenWikilink: (targetTitle: string, inNewTab?: boolean) => void;
}

type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

interface DragConnectState {
  fromNodeId: string;
  fromSide: CanvasSide;
  x1: number;
  y1: number;
  curX: number;
  curY: number;
  hoverNodeId: string | null;
  hoverSide: CanvasSide | null;
}

interface MarqueeState {
  startX: number;
  startY: number;
  curX: number;
  curY: number;
}

const MIN_ZOOM = 0.12;
const MAX_ZOOM = 2.5;
const GRID_STEP = 20;
const MIN_CARD_W = 140;
const MIN_CARD_H = 72;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function snapVal(v: number, enabled: boolean): number {
  return enabled ? Math.round(v / GRID_STEP) * GRID_STEP : Math.round(v);
}

function cloneDoc(doc: CanvasDocument): CanvasDocument {
  return {
    nodes: doc.nodes.map((n) => ({ ...n })),
    edges: doc.edges.map((e) => ({ ...e })),
  };
}

function InlineTokensView(props: {
  text: string;
  titleSet: Set<string>;
  onOpenWikilink: (target: string, inNewTab?: boolean) => void;
}) {
  const tokens = createMemo(() => tokenizeInline(props.text));
  const renderTok = (t: InlineToken) => {
    switch (t.kind) {
      case "text":
        return <>{t.text}</>;
      case "comment":
        return null;
      case "bolditalic":
        return (
          <strong>
            <em>
              <InlineTokensView
                text={t.text}
                titleSet={props.titleSet}
                onOpenWikilink={props.onOpenWikilink}
              />
            </em>
          </strong>
        );
      case "bold":
        return (
          <strong>
            <InlineTokensView
              text={t.text}
              titleSet={props.titleSet}
              onOpenWikilink={props.onOpenWikilink}
            />
          </strong>
        );
      case "italic":
        return (
          <em>
            <InlineTokensView
              text={t.text}
              titleSet={props.titleSet}
              onOpenWikilink={props.onOpenWikilink}
            />
          </em>
        );
      case "strike":
        return (
          <del class="cd-md-strike">
            <InlineTokensView
              text={t.text}
              titleSet={props.titleSet}
              onOpenWikilink={props.onOpenWikilink}
            />
          </del>
        );
      case "highlight":
        return (
          <mark class="cd-md-mark">
            <InlineTokensView
              text={t.text}
              titleSet={props.titleSet}
              onOpenWikilink={props.onOpenWikilink}
            />
          </mark>
        );
      case "code":
        return <code class="cd-md-code">{t.text}</code>;
      case "wikilink":
      case "transclusion": {
        const label = t.kind === "transclusion" ? t.alias : t.label;
        const resolved = props.titleSet.has(t.target.toLowerCase());
        return (
          <button
            type="button"
            class={resolved ? "cd-wikilink" : "cd-wikilink unresolved"}
            title={
              resolved
                ? `Open "${t.target}" (⌘-click for new tab)`
                : `Create & open "${t.target}" (⌘-click for new tab)`
            }
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              props.onOpenWikilink(t.target, e.metaKey || e.ctrlKey);
            }}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.stopPropagation();
                e.preventDefault();
                props.onOpenWikilink(t.target, true);
              }
            }}
          >
            {label}
          </button>
        );
      }
      case "link":
        return (
          <a
            class="cd-ext-link"
            href={t.href}
            target="_blank"
            rel="noopener noreferrer"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {t.label}
          </a>
        );
      case "autolink":
        return (
          <a
            class="cd-ext-link"
            href={t.href}
            target="_blank"
            rel="noopener noreferrer"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {t.href}
          </a>
        );
      case "tag":
        return <span class="cd-md-tag">#{t.tag}</span>;
      case "math":
        return <code class="cd-md-code">{t.expr}</code>;
      default:
        return null;
    }
  };

  return <For each={tokens()}>{(t) => renderTok(t)}</For>;
}

function CardMarkdownBody(props: {
  text: string;
  titleSet: Set<string>;
  onOpenWikilink: (target: string, inNewTab?: boolean) => void;
}) {
  const lines = createMemo(() => (props.text || "").split(/\r?\n/));

  return (
    <div class="cd-card-md">
      <For each={lines()}>
        {(line) => {
          const trimmed = line.trim();
          if (!trimmed) return <div class="cd-md-spacer" />;
          const hMatch = line.match(/^(#{1,4})\s+(.*)$/);
          if (hMatch) {
            const level = hMatch[1].length;
            return (
              <div class={`cd-md-h cd-md-h${level}`}>
                <InlineTokensView
                  text={hMatch[2]}
                  titleSet={props.titleSet}
                  onOpenWikilink={props.onOpenWikilink}
                />
              </div>
            );
          }
          const taskMatch = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/);
          if (taskMatch) {
            const done = taskMatch[1].toLowerCase() === "x";
            return (
              <div class={done ? "cd-md-li done" : "cd-md-li"}>
                <span class="cd-md-check">{done ? "☑" : "☐"}</span>
                <span>
                  <InlineTokensView
                    text={taskMatch[2]}
                    titleSet={props.titleSet}
                    onOpenWikilink={props.onOpenWikilink}
                  />
                </span>
              </div>
            );
          }
          const bulletMatch = line.match(/^\s*[-*]\s+(.*)$/);
          if (bulletMatch) {
            return (
              <div class="cd-md-li">
                <span class="cd-md-bullet">•</span>
                <span>
                  <InlineTokensView
                    text={bulletMatch[1]}
                    titleSet={props.titleSet}
                    onOpenWikilink={props.onOpenWikilink}
                  />
                </span>
              </div>
            );
          }
          const quoteMatch = line.match(/^>\s?(.*)$/);
          if (quoteMatch) {
            return (
              <div class="cd-md-quote">
                <InlineTokensView
                  text={quoteMatch[1]}
                  titleSet={props.titleSet}
                  onOpenWikilink={props.onOpenWikilink}
                />
              </div>
            );
          }
          return (
            <div class="cd-md-p">
              <InlineTokensView
                text={line}
                titleSet={props.titleSet}
                onOpenWikilink={props.onOpenWikilink}
              />
            </div>
          );
        }}
      </For>
    </div>
  );
}

export function CanvasDiagramView(props: CanvasDiagramViewProps) {
  let viewportEl: HTMLDivElement | undefined;

  const [doc, setDoc] = createSignal<CanvasDocument>(parseCanvasDocument(props.bodyMd));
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

  let lastSerialized = props.bodyMd;
  let lastLoadedNodeId = props.nodeId;
  let saveTimer: number | undefined;
  let dirtyPending = false;

  const titleSet = createMemo(() => getNodeTitleSet(props.allNodes));
  const titleMap = createMemo(() => getNodeTitleMap(props.allNodes));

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
    return props.allNodes
      .filter(
        (n) =>
          n.id !== props.nodeId &&
          !isTrashedNode(n) &&
          !isTemplateNode(n) &&
          (!q || n.title.toLowerCase().includes(q)),
      )
      .slice(0, 30);
  });

  function flushSaveNow() {
    if (saveTimer !== undefined) {
      window.clearTimeout(saveTimer);
      saveTimer = undefined;
    }
    if (!dirtyPending) return;
    dirtyPending = false;
    const serialized = serializeCanvasDocument(doc());
    lastSerialized = serialized;
    props.onSaveBody(serialized);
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
      props.onSaveBody(lastSerialized);
    }, 240);
  }

  function commitDoc(nextDoc: CanvasDocument, pushHistory = true) {
    if (pushHistory) {
      setUndoStack((prev) => [...prev.slice(-49), cloneDoc(doc())]);
      setRedoStack([]);
    }
    setDoc(nextDoc);
    scheduleSave(nextDoc);
  }

  function updateDocLive(nextDoc: CanvasDocument) {
    setDoc(nextDoc);
    scheduleSave(nextDoc);
  }

  function handleUndo() {
    const stack = undoStack();
    if (stack.length === 0) return;
    const prev = stack[stack.length - 1];
    setUndoStack(stack.slice(0, -1));
    setRedoStack((r) => [...r.slice(-49), cloneDoc(doc())]);
    setDoc(prev);
    scheduleSave(prev);
  }

  function handleRedo() {
    const stack = redoStack();
    if (stack.length === 0) return;
    const next = stack[stack.length - 1];
    setRedoStack(stack.slice(0, -1));
    setUndoStack((u) => [...u.slice(-49), cloneDoc(doc())]);
    setDoc(next);
    scheduleSave(next);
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

  function zoomToFit(animate = false) {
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
    const nextTx = rect.width / 2 - bounds.cx * nextZoom;
    const nextTy = rect.height / 2 - bounds.cy * nextZoom;
    void animate;
    setZoom(nextZoom);
    setTx(nextTx);
    setTy(nextTy);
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

  // Sync when switching canvas pages or receiving external updates
  createEffect(
    () => [props.nodeId, props.bodyMd] as const,
    ([nid, raw]) => {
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
    },
  );

  onSettled(() => {
    requestAnimationFrame(() => zoomToFit());
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isTextInput(e.target)) {
        setSpaceDown(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceDown(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  });

  onCleanup(() => {
    flushSaveNow();
  });

  function isTextInput(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
  }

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

  // --- Pointer Interactions ---

  function handleViewportWheel(e: WheelEvent) {
    // Allow scrolling inside an editing textarea or scrollable card without hijacking
    if (editingNodeId() && isTextInput(e.target)) return;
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
    if (notePickerOpen()) setNotePickerOpen(false);
    if (linkPromptOpen()) setLinkPromptOpen(false);

    // Focus the viewport for keyboard shortcuts
    if (!isTextInput(e.target)) {
      viewportEl?.focus({ preventScroll: true });
    }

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
      const onMove = (ev: PointerEvent) => {
        const cur = screenToWorld(ev.clientX, ev.clientY);
        setMarquee((m) => (m ? { ...m, curX: cur.x, curY: cur.y } : null));
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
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
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      return;
    }

    // Clear selection & pan canvas
    setSelectedNodeIds(new Set<string>());
    setSelectedEdgeId(null);
    startPan(e);
  }

  function startPan(e: PointerEvent) {
    const startX = e.clientX;
    const startY = e.clientY;
    const origTx = tx();
    const origTy = ty();
    const onMove = (ev: PointerEvent) => {
      setTx(origTx + (ev.clientX - startX));
      setTy(origTy + (ev.clientY - startY));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function handleViewportDblClick(e: MouseEvent) {
    if (e.target !== viewportEl && !(e.target as HTMLElement).classList.contains("cd-world")) return;
    const pt = screenToWorld(e.clientX, e.clientY);
    addTextCard(pt.x, pt.y, true);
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
    viewportEl?.focus({ preventScroll: true });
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

    const startWorld = screenToWorld(e.clientX, e.clientY);
    const origPositions = new Map<string, { x: number; y: number }>();
    for (const n of curNodes) {
      if (dragIds.has(n.id)) origPositions.set(n.id, { x: n.x, y: n.y });
    }
    const beforeSnapshot = cloneDoc(doc());
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const curWorld = screenToWorld(ev.clientX, ev.clientY);
      const dx = curWorld.x - startWorld.x;
      const dy = curWorld.y - startWorld.y;
      if (!moved && Math.hypot(dx, dy) < 2) return;
      moved = true;
      const useSnap = snapToGrid() && !ev.altKey;
      const nextNodes = doc().nodes.map((n) => {
        const orig = origPositions.get(n.id);
        if (!orig) return n;
        return {
          ...n,
          x: snapVal(orig.x + dx, useSnap),
          y: snapVal(orig.y + dy, useSnap),
        };
      });
      updateDocLive({ nodes: nextNodes, edges: doc().edges });
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (moved) {
        setUndoStack((prev) => [...prev.slice(-49), beforeSnapshot]);
        setRedoStack([]);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function handleResizePointerDown(node: CanvasNode, handle: ResizeHandle, e: PointerEvent) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const startWorld = screenToWorld(e.clientX, e.clientY);
    const orig = { x: node.x, y: node.y, w: node.width, h: node.height };
    const beforeSnapshot = cloneDoc(doc());
    let resized = false;

    const onMove = (ev: PointerEvent) => {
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
      updateDocLive({
        nodes: doc().nodes.map((n) =>
          n.id === node.id ? { ...n, x: nx, y: ny, width: nw, height: nh } : n,
        ),
        edges: doc().edges,
      });
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (resized) {
        setUndoStack((prev) => [...prev.slice(-49), beforeSnapshot]);
        setRedoStack([]);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function handleConnectPointerDown(node: CanvasNode, side: CanvasSide, e: PointerEvent) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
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

    const onMove = (ev: PointerEvent) => {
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
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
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
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (isTextInput(e.target)) {
      if (e.key === "Escape") {
        e.preventDefault();
        setEditingNodeId(null);
        setEditingEdgeId(null);
        viewportEl?.focus({ preventScroll: true });
      }
      return;
    }

    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) handleRedo();
      else handleUndo();
      return;
    }
    if (mod && e.key.toLowerCase() === "d") {
      e.preventDefault();
      duplicateSelected();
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
        selectedNodeIds().size > 0 || selectedEdgeId() !== null || notePickerOpen() || linkPromptOpen();
      setSelectedNodeIds(new Set<string>());
      setSelectedEdgeId(null);
      setNotePickerOpen(false);
      setLinkPromptOpen(false);
      if (!busy) props.onExit?.();
      return;
    }

    if (e.key === "Backspace" || e.key === "Delete" || e.key === "x") {
      if (selectedNodeIds().size > 0 || selectedEdgeId()) {
        e.preventDefault();
        deleteSelection();
      }
      return;
    }

    if (e.key === "f" || e.key === "0" || (e.shiftKey && e.key === "!")) {
      e.preventDefault();
      zoomToFit();
      return;
    }

    if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      zoomByFactor(1.2);
      return;
    }
    if (e.key === "-") {
      e.preventDefault();
      zoomByFactor(1 / 1.2);
      return;
    }

    if (e.key === "n" || e.key === "a") {
      e.preventDefault();
      addTextCard(undefined, undefined, true);
      return;
    }

    if (e.key === "g") {
      e.preventDefault();
      addOrWrapGroup();
      return;
    }

    if (e.key === "Tab") {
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

    if (e.key === "Enter" || e.key === "i") {
      const selIds = Array.from(selectedNodeIds());
      if (selIds.length === 1) {
        const node = nodeById().get(selIds[0]);
        if (node) {
          e.preventDefault();
          if (node.type === "file" && node.file) {
            props.onOpenWikilink(canvasFileDisplayTitle(node.file), e.metaKey || e.ctrlKey);
          } else {
            setEditingNodeId(node.id);
          }
          return;
        }
      }
      if (selectedEdgeId()) {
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
      if (sel.size > 0) {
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
  }

  // Compute screen-space anchor for the floating selection toolbar
  const selectionToolbarPos = createMemo(() => {
    const selNodes = doc().nodes.filter((n) => selectedNodeIds().has(n.id));
    if (selNodes.length > 0) {
      const b = computeCanvasBounds(selNodes)!;
      return {
        kind: "nodes" as const,
        left: b.cx * zoom() + tx(),
        top: b.minY * zoom() + ty() - 12,
        singleNode: selNodes.length === 1 ? selNodes[0] : null,
      };
    }
    const selEdge = doc().edges.find((e) => e.id === selectedEdgeId());
    if (selEdge) {
      const fn = nodeById().get(selEdge.fromNode);
      const tn = nodeById().get(selEdge.toNode);
      if (fn && tn) {
        const auto = bestSidesForEdge(fn, tn);
        const fs = selEdge.fromSide ?? auto.fromSide;
        const ts = selEdge.toSide ?? auto.toSide;
        const curve = computeEdgeCurve(
          anchorPointForSide(fn, fs),
          fs,
          anchorPointForSide(tn, ts),
          ts,
        );
        return {
          kind: "edge" as const,
          left: curve.mx * zoom() + tx(),
          top: curve.my * zoom() + ty() - 16,
          edge: selEdge,
        };
      }
    }
    return null;
  });

  const gridSizePx = () => Math.max(8, GRID_STEP * zoom());

  return (
    <div
      ref={viewportEl}
      class={spaceDown() ? "cd-viewport panning" : "cd-viewport"}
      tabindex={0}
      style={{
        "background-size": `${gridSizePx()}px ${gridSizePx()}px`,
        "background-position": `${tx()}px ${ty()}px`,
      }}
      onWheel={handleViewportWheel}
      onPointerDown={handleViewportPointerDown}
      onDblClick={handleViewportDblClick}
      onKeyDown={handleKeyDown}
    >
      {/* Transformed Infinite World */}
      <div
        class="cd-world"
        style={{
          transform: `translate(${tx()}px, ${ty()}px) scale(${zoom()})`,
        }}
      >
        {/* Edges SVG Layer */}
        <svg class="cd-edges-svg" overflow="visible">
          <For each={doc().edges}>
            {(edge) => {
              const geom = createMemo(() => {
                const fn = nodeById().get(edge.fromNode);
                const tn = nodeById().get(edge.toNode);
                if (!fn || !tn) return null;
                const auto = bestSidesForEdge(fn, tn);
                const fs = edge.fromSide ?? auto.fromSide;
                const ts = edge.toSide ?? auto.toSide;
                return computeEdgeCurve(
                  anchorPointForSide(fn, fs),
                  fs,
                  anchorPointForSide(tn, ts),
                  ts,
                );
              });
              const isSelected = () => selectedEdgeId() === edge.id;
              const col = () => resolveCanvasColor(edge.color);
              const strokeColor = () =>
                isSelected() ? "var(--accent)" : col()?.stroke ?? "var(--cd-edge-stroke)";
              const showToArrow = () => (edge.toEnd ?? "arrow") === "arrow";
              const showFromArrow = () => edge.fromEnd === "arrow";

              return (
                <Show when={geom()}>
                  {(g) => (
                    <g
                      class={isSelected() ? "cd-edge-group selected" : "cd-edge-group"}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        viewportEl?.focus({ preventScroll: true });
                        setSelectedEdgeId(edge.id);
                        setSelectedNodeIds(new Set<string>());
                        setEditingNodeId(null);
                      }}
                      onDblClick={(e) => {
                        e.stopPropagation();
                        setSelectedEdgeId(edge.id);
                        setEdgeLabelDraft(edge.label ?? "");
                        setEditingEdgeId(edge.id);
                      }}
                    >
                      {/* Wide transparent hit area */}
                      <path class="cd-edge-hit" d={g().path} />
                      {/* Visible Bezier line */}
                      <path
                        class="cd-edge-path"
                        d={g().path}
                        stroke={strokeColor()}
                        stroke-width={isSelected() ? 2.6 : 1.9}
                      />
                      <Show when={showToArrow()}>
                        <polygon
                          points={arrowHeadPoints(g().x2, g().y2, g().toAngle)}
                          fill={strokeColor()}
                        />
                      </Show>
                      <Show when={showFromArrow()}>
                        <polygon
                          points={arrowHeadPoints(g().x1, g().y1, g().fromAngle)}
                          fill={strokeColor()}
                        />
                      </Show>
                    </g>
                  )}
                </Show>
              );
            }}
          </For>

          {/* Live Connector Preview while dragging from a card handle */}
          <Show when={connectDrag()}>
            {(cd) => {
              const targetSide = (): CanvasSide => {
                if (cd().hoverSide) return cd().hoverSide!;
                const dx = cd().curX - cd().x1;
                const dy = cd().curY - cd().y1;
                if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "left" : "right";
                return dy >= 0 ? "top" : "bottom";
              };
              const curve = () =>
                computeEdgeCurve(
                  { x: cd().x1, y: cd().y1 },
                  cd().fromSide,
                  { x: cd().curX, y: cd().curY },
                  targetSide(),
                );
              return (
                <g class="cd-edge-preview">
                  <path
                    d={curve().path}
                    fill="none"
                    stroke="var(--accent)"
                    stroke-width={2.2}
                    stroke-dasharray="6 4"
                  />
                  <polygon
                    points={arrowHeadPoints(curve().x2, curve().y2, curve().toAngle)}
                    fill="var(--accent)"
                  />
                </g>
              );
            }}
          </Show>
        </svg>

        {/* Edge Labels (HTML pills positioned at Bezier midpoints) */}
        <For each={doc().edges}>
          {(edge) => {
            const geom = createMemo(() => {
              if (!edge.label && editingEdgeId() !== edge.id) return null;
              const fn = nodeById().get(edge.fromNode);
              const tn = nodeById().get(edge.toNode);
              if (!fn || !tn) return null;
              const auto = bestSidesForEdge(fn, tn);
              const fs = edge.fromSide ?? auto.fromSide;
              const ts = edge.toSide ?? auto.toSide;
              return computeEdgeCurve(
                anchorPointForSide(fn, fs),
                fs,
                anchorPointForSide(tn, ts),
                ts,
              );
            });
            return (
              <Show when={geom()}>
                {(g) => (
                  <div
                    class={selectedEdgeId() === edge.id ? "cd-edge-label selected" : "cd-edge-label"}
                    style={{
                      left: `${g().mx}px`,
                      top: `${g().my}px`,
                    }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelectedEdgeId(edge.id);
                      setSelectedNodeIds(new Set<string>());
                    }}
                    onDblClick={(e) => {
                      e.stopPropagation();
                      setEdgeLabelDraft(edge.label ?? "");
                      setEditingEdgeId(edge.id);
                    }}
                  >
                    <Show
                      when={editingEdgeId() === edge.id}
                      fallback={<span>{edge.label}</span>}
                    >
                      <input
                        class="cd-edge-label-input"
                        value={edgeLabelDraft()}
                        placeholder="Label…"
                        ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
                        onInput={(e) => setEdgeLabelDraft(e.currentTarget.value)}
                        onBlur={() => {
                          updateEdge(edge.id, { label: edgeLabelDraft().trim() || undefined });
                          setEditingEdgeId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            updateEdge(edge.id, { label: edgeLabelDraft().trim() || undefined });
                            setEditingEdgeId(null);
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            setEditingEdgeId(null);
                          }
                        }}
                      />
                    </Show>
                  </div>
                )}
              </Show>
            );
          }}
        </For>

        {/* Canvas Nodes (Groups first, then Cards) */}
        <For each={orderedNodes()}>
          {(node) => {
            const isSelected = () => selectedNodeIds().has(node.id);
            const isEditing = () => editingNodeId() === node.id;
            const isConnectHover = () => connectDrag()?.hoverNodeId === node.id;
            const col = () => resolveCanvasColor(node.color);
            const linkedFileNode = createMemo(() => {
              if (node.type !== "file" || !node.file) return null;
              const name = canvasFileDisplayTitle(node.file).toLowerCase();
              return titleMap().get(name) ?? null;
            });

            return (
              <div
                class={[
                  "cd-node",
                  `cd-node-${node.type}`,
                  isSelected() ? "selected" : "",
                  isEditing() ? "editing" : "",
                  isConnectHover() ? "connect-hover" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                style={{
                  left: `${node.x}px`,
                  top: `${node.y}px`,
                  width: `${node.width}px`,
                  height: `${node.height}px`,
                  ...(col()
                    ? {
                        "--cd-card-bg": col()!.bg,
                        "--cd-card-border": col()!.border,
                        "--cd-card-accent": col()!.stroke,
                      }
                    : {}),
                }}
                onPointerDown={(e) => handleNodePointerDown(node, e)}
                onDblClick={(e) => {
                  e.stopPropagation();
                  if (node.type === "file" && node.file) {
                    props.onOpenWikilink(canvasFileDisplayTitle(node.file), e.metaKey || e.ctrlKey);
                  } else {
                    setEditingNodeId(node.id);
                  }
                }}
              >
                {/* GROUP NODE */}
                <Show when={node.type === "group"}>
                  <div
                    class="cd-group-label"
                    onDblClick={(e) => {
                      e.stopPropagation();
                      setEditingNodeId(node.id);
                    }}
                  >
                    <Show
                      when={isEditing()}
                      fallback={<span>{node.label || "Group"}</span>}
                    >
                      <input
                        class="cd-group-label-input"
                        value={node.label ?? ""}
                        ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
                        onPointerDown={(e) => e.stopPropagation()}
                        onInput={(e) => {
                          const val = e.currentTarget.value;
                          updateDocLive({
                            nodes: doc().nodes.map((n) =>
                              n.id === node.id ? { ...n, label: val } : n,
                            ),
                            edges: doc().edges,
                          });
                        }}
                        onBlur={() => setEditingNodeId(null)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === "Escape") {
                            e.preventDefault();
                            setEditingNodeId(null);
                          }
                        }}
                      />
                    </Show>
                  </div>
                </Show>

                {/* TEXT CARD */}
                <Show when={node.type === "text"}>
                  <div class="cd-card-inner">
                    <Show
                      when={isEditing()}
                      fallback={
                        <Show
                          when={(node.text ?? "").trim().length > 0}
                          fallback={<span class="cd-card-placeholder">Double-click to write…</span>}
                        >
                          <CardMarkdownBody
                            text={node.text ?? ""}
                            titleSet={titleSet()}
                            onOpenWikilink={props.onOpenWikilink}
                          />
                        </Show>
                      }
                    >
                      <textarea
                        class="cd-card-textarea"
                        value={node.text ?? ""}
                        placeholder="Write markdown or [[wikilinks]]…"
                        ref={(el) => queueMicrotask(() => { el.focus(); })}
                        onPointerDown={(e) => e.stopPropagation()}
                        onInput={(e) => {
                          const val = e.currentTarget.value;
                          updateDocLive({
                            nodes: doc().nodes.map((n) =>
                              n.id === node.id ? { ...n, text: val } : n,
                            ),
                            edges: doc().edges,
                          });
                        }}
                        onBlur={() => setEditingNodeId(null)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            e.preventDefault();
                            setEditingNodeId(null);
                            viewportEl?.focus({ preventScroll: true });
                          }
                        }}
                      />
                    </Show>
                  </div>
                </Show>

                {/* FILE / LINKED NOTE CARD */}
                <Show when={node.type === "file"}>
                  <div class="cd-file-card">
                    <div class="cd-file-card-head">
                      <span class="cd-file-icon">
                        {String(linkedFileNode()?.props?.icon ?? "¶")}
                      </span>
                      <span class="cd-file-title">
                        {canvasFileDisplayTitle(node.file ?? "")}
                      </span>
                      <button
                        type="button"
                        class="cd-file-open-btn"
                        title="Open note (⌘-click for new tab)"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          const target = linkedFileNode();
                          if (target && props.onOpenNode) {
                            props.onOpenNode(target, e.metaKey || e.ctrlKey);
                          } else {
                            props.onOpenWikilink(
                              canvasFileDisplayTitle(node.file ?? ""),
                              e.metaKey || e.ctrlKey,
                            );
                          }
                        }}
                      >
                        ↗
                      </button>
                    </div>
                    <div class="cd-file-card-body">
                      <Show
                        when={linkedFileNode()?.body_md?.trim()}
                        fallback={
                          <span class="cd-card-placeholder">
                            {linkedFileNode() ? "Empty note" : "Click ↗ to create this note"}
                          </span>
                        }
                      >
                        <CardMarkdownBody
                          text={(linkedFileNode()?.body_md ?? "").slice(0, 600)}
                          titleSet={titleSet()}
                          onOpenWikilink={props.onOpenWikilink}
                        />
                      </Show>
                    </div>
                  </div>
                </Show>

                {/* LINK CARD */}
                <Show when={node.type === "link"}>
                  <div class="cd-link-card">
                    <div class="cd-file-card-head">
                      <span class="cd-file-icon">↗</span>
                      <span class="cd-file-title">{node.url || "Link"}</span>
                    </div>
                    <Show
                      when={isEditing()}
                      fallback={
                        <a
                          class="cd-ext-link"
                          href={node.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {node.url}
                        </a>
                      }
                    >
                      <input
                        class="cd-link-input"
                        value={node.url ?? ""}
                        ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
                        onPointerDown={(e) => e.stopPropagation()}
                        onInput={(e) => {
                          const val = e.currentTarget.value;
                          updateDocLive({
                            nodes: doc().nodes.map((n) =>
                              n.id === node.id ? { ...n, url: val } : n,
                            ),
                            edges: doc().edges,
                          });
                        }}
                        onBlur={() => setEditingNodeId(null)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === "Escape") {
                            e.preventDefault();
                            setEditingNodeId(null);
                          }
                        }}
                      />
                    </Show>
                  </div>
                </Show>

                {/* 4 Connection Port Handles (top, right, bottom, left) */}
                <Show when={!isEditing()}>
                  <For each={["top", "right", "bottom", "left"] as CanvasSide[]}>
                    {(side) => (
                      <button
                        type="button"
                        class={
                          isConnectHover() && connectDrag()?.hoverSide === side
                            ? `cd-port cd-port-${side} hot`
                            : `cd-port cd-port-${side}`
                        }
                        title="Drag to connect"
                        onPointerDown={(e) => handleConnectPointerDown(node, side, e)}
                      />
                    )}
                  </For>
                </Show>

                {/* Resize Handles when selected */}
                <Show when={isSelected() && !isEditing()}>
                  <For each={["nw", "n", "ne", "e", "se", "s", "sw", "w"] as ResizeHandle[]}>
                    {(dir) => (
                      <div
                        class={`cd-resize cd-resize-${dir}`}
                        onPointerDown={(e) => handleResizePointerDown(node, dir, e)}
                      />
                    )}
                  </For>
                </Show>
              </div>
            );
          }}
        </For>

        {/* Shift+Drag Marquee Box */}
        <Show when={marquee()}>
          {(m) => (
            <div
              class="cd-marquee"
              style={{
                left: `${Math.min(m().startX, m().curX)}px`,
                top: `${Math.min(m().startY, m().curY)}px`,
                width: `${Math.abs(m().curX - m().startX)}px`,
                height: `${Math.abs(m().curY - m().startY)}px`,
              }}
            />
          )}
        </Show>
      </div>

      {/* Floating Selection Context Toolbar (Screen Space) */}
      <Show when={!editingNodeId() ? selectionToolbarPos() : null}>
        {(tb) => (
          <div
            class="cd-selection-bar"
            style={{
              left: `${tb().left}px`,
              top: `${Math.max(46, tb().top)}px`,
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {/* Color Swatches */}
            <div class="cd-swatch-group">
              <button
                type="button"
                class="cd-swatch cd-swatch-none"
                title="Default color"
                onClick={() => setColorOnSelection(undefined)}
              />
              <For each={CANVAS_COLOR_PRESETS}>
                {(c) => (
                  <button
                    type="button"
                    class="cd-swatch"
                    style={{ background: c.hex }}
                    title={c.name}
                    onClick={() => setColorOnSelection(c.id)}
                  />
                )}
              </For>
            </div>

            <span class="cd-bar-sep" />

            <Show when={tb().kind === "nodes"}>
              <Show when={tb().kind === "nodes" && tb().singleNode?.type !== "file"}>
                <button
                  type="button"
                  class="cd-bar-btn"
                  title="Edit (Enter)"
                  onClick={() => {
                    const sn = tb().kind === "nodes" ? tb().singleNode : null;
                    if (sn) setEditingNodeId(sn.id);
                  }}
                >
                  ✎
                </button>
              </Show>
              <button
                type="button"
                class="cd-bar-btn"
                title="Duplicate (⌘D)"
                onClick={duplicateSelected}
              >
                ❐
              </button>
              <button
                type="button"
                class="cd-bar-btn"
                title="Wrap in Group (G)"
                onClick={addOrWrapGroup}
              >
                ▢
              </button>
              <button
                type="button"
                class="cd-bar-btn"
                title="Bring to Front"
                onClick={bringSelectionToFront}
              >
                ↑
              </button>
            </Show>

            <Show when={tb().kind === "edge"}>
              {(() => {
                const edge = () => (tb().kind === "edge" ? (tb() as { edge: CanvasEdge }).edge : null);
                return (
                  <Show when={edge()}>
                    {(ed) => (
                      <>
                        <button
                          type="button"
                          class="cd-bar-btn"
                          title="Edit edge label (Enter)"
                          onClick={() => {
                            setEdgeLabelDraft(ed().label ?? "");
                            setEditingEdgeId(ed().id);
                          }}
                        >
                          Label
                        </button>
                        <button
                          type="button"
                          class={(ed().fromEnd ?? "none") === "none" && (ed().toEnd ?? "arrow") === "arrow" ? "cd-bar-btn active" : "cd-bar-btn"}
                          title="Arrow forward"
                          onClick={() => updateEdge(ed().id, { fromEnd: "none", toEnd: "arrow" })}
                        >
                          →
                        </button>
                        <button
                          type="button"
                          class={ed().fromEnd === "arrow" && (ed().toEnd ?? "arrow") === "arrow" ? "cd-bar-btn active" : "cd-bar-btn"}
                          title="Bidirectional arrow"
                          onClick={() => updateEdge(ed().id, { fromEnd: "arrow", toEnd: "arrow" })}
                        >
                          ↔
                        </button>
                        <button
                          type="button"
                          class={(ed().fromEnd ?? "none") === "none" && ed().toEnd === "none" ? "cd-bar-btn active" : "cd-bar-btn"}
                          title="Plain line (no arrow)"
                          onClick={() => updateEdge(ed().id, { fromEnd: "none", toEnd: "none" })}
                        >
                          —
                        </button>
                      </>
                    )}
                  </Show>
                );
              })()}
            </Show>

            <span class="cd-bar-sep" />
            <button
              type="button"
              class="cd-bar-btn danger"
              title="Delete (Backspace)"
              onClick={deleteSelection}
            >
              ×
            </button>
          </div>
        )}
      </Show>

      {/* Bottom-Center Creation Dock (Obsidian-style) */}
      <div class="cd-dock" onPointerDown={(e) => e.stopPropagation()}>
        <button
          type="button"
          class="cd-dock-btn"
          title="Add Card (N or double-click canvas)"
          onClick={() => addTextCard(undefined, undefined, true)}
        >
          <span class="cd-dock-glyph">▭</span>
          <span>Card</span>
        </button>

        <div class="cd-dock-anchor">
          <button
            type="button"
            class={notePickerOpen() ? "cd-dock-btn active" : "cd-dock-btn"}
            title="Add Note from Vault"
            onClick={() => {
              setLinkPromptOpen(false);
              setNotePickerOpen(!notePickerOpen());
            }}
          >
            <span class="cd-dock-glyph">¶</span>
            <span>Note</span>
          </button>
          <Show when={notePickerOpen()}>
            <div class="cd-dock-popover" onPointerDown={(e) => e.stopPropagation()}>
              <input
                class="cd-dock-search"
                placeholder="Search vault notes…"
                value={noteQuery()}
                ref={(el) => queueMicrotask(() => el.focus())}
                onInput={(e) => setNoteQuery(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setNotePickerOpen(false);
                  else if (e.key === "Enter" && pickerNodes().length > 0) {
                    e.preventDefault();
                    addFileCard(pickerNodes()[0]);
                  }
                }}
              />
              <div class="cd-dock-list">
                <For each={pickerNodes()}>
                  {(n) => (
                    <button
                      type="button"
                      class="cd-dock-list-item"
                      onClick={() => addFileCard(n)}
                    >
                      <span class="cd-dock-item-ic">{String(n.props?.icon ?? "¶")}</span>
                      <span class="cd-dock-item-title">{n.title}</span>
                    </button>
                  )}
                </For>
                <Show when={pickerNodes().length === 0}>
                  <div class="cd-dock-empty">No matching notes</div>
                </Show>
              </div>
            </div>
          </Show>
        </div>

        <button
          type="button"
          class="cd-dock-btn"
          title="Add Group (G)"
          onClick={addOrWrapGroup}
        >
          <span class="cd-dock-glyph">▢</span>
          <span>Group</span>
        </button>

        <div class="cd-dock-anchor">
          <button
            type="button"
            class={linkPromptOpen() ? "cd-dock-btn active" : "cd-dock-btn"}
            title="Add Web Link Card"
            onClick={() => {
              setNotePickerOpen(false);
              setLinkPromptOpen(!linkPromptOpen());
            }}
          >
            <span class="cd-dock-glyph">↗</span>
            <span>Link</span>
          </button>
          <Show when={linkPromptOpen()}>
            <div class="cd-dock-popover" onPointerDown={(e) => e.stopPropagation()}>
              <div class="cd-dock-link-row">
                <input
                  class="cd-dock-search"
                  placeholder="https://…"
                  value={linkUrlDraft()}
                  ref={(el) => queueMicrotask(() => el.focus())}
                  onInput={(e) => setLinkUrlDraft(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addLinkCard(linkUrlDraft());
                    } else if (e.key === "Escape") {
                      setLinkPromptOpen(false);
                    }
                  }}
                />
                <button
                  type="button"
                  class="btn primary compact"
                  onClick={() => addLinkCard(linkUrlDraft())}
                >
                  Add
                </button>
              </div>
            </div>
          </Show>
        </div>
      </div>

      {/* Bottom-Right Zoom, Grid & History Pill */}
      <div class="cd-controls" onPointerDown={(e) => e.stopPropagation()}>
        <button
          type="button"
          class="cd-ctrl-btn"
          disabled={undoStack().length === 0}
          title="Undo (⌘Z)"
          onClick={handleUndo}
        >
          ↶
        </button>
        <button
          type="button"
          class="cd-ctrl-btn"
          disabled={redoStack().length === 0}
          title="Redo (⌘⇧Z)"
          onClick={handleRedo}
        >
          ↷
        </button>
        <span class="cd-bar-sep" />
        <button
          type="button"
          class={snapToGrid() ? "cd-ctrl-btn active" : "cd-ctrl-btn"}
          title={snapToGrid() ? "Snap to grid: ON (hold Alt to bypass)" : "Snap to grid: OFF"}
          onClick={() => setSnapToGrid(!snapToGrid())}
        >
          ⊞
        </button>
        <button
          type="button"
          class="cd-ctrl-btn"
          title="Zoom out (-)"
          onClick={() => zoomByFactor(1 / 1.2)}
        >
          −
        </button>
        <button
          type="button"
          class="cd-ctrl-zoom"
          title="Reset to 100%"
          onClick={() => {
            const center = viewportCenterWorld();
            setZoom(1);
            if (viewportEl) {
              const r = viewportEl.getBoundingClientRect();
              setTx(r.width / 2 - center.x);
              setTy(r.height / 2 - center.y);
            }
          }}
        >
          {Math.round(zoom() * 100)}%
        </button>
        <button
          type="button"
          class="cd-ctrl-btn"
          title="Zoom in (+)"
          onClick={() => zoomByFactor(1.2)}
        >
          +
        </button>
        <button
          type="button"
          class="cd-ctrl-btn"
          title="Zoom to fit all (F or 0)"
          onClick={() => zoomToFit()}
        >
          ⊡
        </button>
        <span class="cd-bar-sep" />
        <button
          type="button"
          class="cd-ctrl-btn"
          title="Export Obsidian .canvas file"
          onClick={() => downloadCanvasFile(props.title, doc())}
        >
          ↓ .canvas
        </button>
      </div>

      {/* Empty Canvas Subtle Hint */}
      <Show when={doc().nodes.length === 0}>
        <div class="cd-empty-hint">
          Double-click anywhere to add a card · Drag from card handles to connect · Scroll to pan · ⌘+Scroll to zoom
        </div>
      </Show>
    </div>
  );
}
