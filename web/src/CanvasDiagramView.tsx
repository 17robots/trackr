import "./styles/06-canvas.css";
import { createEffect, createMemo, For, onCleanup, onSettled, Show } from "solid-js";
import type { TrackrNode } from "./api";
import { cardsInsideGroup } from "./canvasDiagram";
import { DiagramControls, DiagramDock, DiagramSelectionBar } from "./diagram/DiagramChrome";
import { DiagramEdgeLabels, DiagramEdgesSvg } from "./diagram/DiagramEdges";
import { DiagramNodeCard } from "./diagram/DiagramNodeCard";
import { createDiagramActions } from "./diagram/diagramActions";
import { createDiagramKeyHandler, createDiagramPointerHandlers } from "./diagram/diagramInput";
import { createDiagramState, GRID_STEP, isTextInput } from "./diagram/diagramState";

export interface CanvasDiagramViewProps {
  nodeId: number;
  title: string;
  bodyMd: string;
  allNodes: TrackrNode[];
  onSaveBody: (nextBodyMd: string, targetNodeId: number) => void;
  /** The page's whole text holding this diagram's JSON (default: the JSON is the text). */
  bodyFor?: (json: string, targetNodeId?: number) => string;
  /** Escape with nothing selected: the page takes the keys back. */
  onExit?: () => void;
  onOpenNode?: (node: TrackrNode, inNewTab?: boolean) => void;
  onOpenWikilink: (targetTitle: string, inNewTab?: boolean) => void;
  onSaveLinkedNodeBody?: (node: TrackrNode, nextBody: string) => void;
}

export function CanvasDiagramView(props: CanvasDiagramViewProps) {
  const state = createDiagramState({
    nodeId: () => props.nodeId,
    bodyMd: () => props.bodyMd,
    allNodes: () => props.allNodes,
    onSaveBody: (next, targetNodeId) => props.onSaveBody(next, targetNodeId),
    title: () => props.title,
    bodyFor: (json, targetNodeId) => (props.bodyFor ? props.bodyFor(json, targetNodeId) : json),
  });
  const actions = createDiagramActions(state);
  const pointer = createDiagramPointerHandlers(state, actions);
  const handleKeyDown = createDiagramKeyHandler(state, actions, () => props);
  const { doc, tx, ty, zoom, spaceDown, setSpaceDown, marquee } = state;

  // Sync when switching canvas pages or receiving external updates
  createEffect(
    () => [props.nodeId, props.bodyMd] as const,
    ([nid, raw]) => state.syncFromProps(nid, raw),
  );

  onSettled(() => {
    requestAnimationFrame(() => state.zoomToFit());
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
    state.flushSaveNow();
  });

  const gridSizePx = () => Math.max(8, GRID_STEP * zoom());
  const hiddenByCollapsedGroup = createMemo(() => {
    const hidden = new Set<string>();
    const all = doc().nodes;
    for (const n of all) {
      if (n.type === "group" && n.collapsed) {
        for (const cid of cardsInsideGroup(n, all)) hidden.add(cid);
      }
    }
    return hidden;
  });
  const visibleOrderedNodes = createMemo(() => {
    const hidden = hiddenByCollapsedGroup();
    if (hidden.size === 0) return state.orderedNodes();
    return state.orderedNodes().filter((n) => !hidden.has(n.id));
  });

  return (
    <div
      ref={state.attachViewport}
      class={spaceDown() ? "cd-viewport panning" : "cd-viewport"}
      tabindex={0}
      style={{
        "background-size": `${gridSizePx()}px ${gridSizePx()}px`,
        "background-position": `${tx()}px ${ty()}px`,
      }}
      onWheel={pointer.handleViewportWheel}
      onPointerDown={pointer.handleViewportPointerDown}
      onTouchStart={pointer.handleViewportTouchStart}
      onTouchMove={pointer.handleViewportTouchMove}
      onTouchEnd={pointer.handleViewportTouchEnd}
      onTouchCancel={pointer.handleViewportTouchEnd}
      onDblClick={pointer.handleViewportDblClick}
      onKeyDown={handleKeyDown}
    >
      {/* Transformed Infinite World */}
      <div
        class="cd-world"
        style={{
          transform: `translate(${tx()}px, ${ty()}px) scale(${zoom()})`,
        }}
      >
        <DiagramEdgesSvg state={state} />

        {/* Edge Labels (HTML pills positioned at Bezier midpoints) */}
        <DiagramEdgeLabels state={state} actions={actions} />

        {/* Canvas Nodes (Groups first, then Cards; hides cards inside collapsed groups) */}
        <For each={visibleOrderedNodes()}>
          {(node) => (
            <DiagramNodeCard
              node={node}
              state={state}
              pointer={pointer}
              onToggleGroupCollapse={actions.toggleGroupCollapsed}
              onSaveLinkedNodeBody={props.onSaveLinkedNodeBody}
              onOpenNode={props.onOpenNode}
              onOpenWikilink={props.onOpenWikilink}
            />
          )}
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
      <DiagramSelectionBar state={state} actions={actions} />

      <DiagramDock state={state} actions={actions} />

      <DiagramControls state={state} title={props.title} />

      {/* Empty Canvas Subtle Hint */}
      <Show when={doc().nodes.length === 0}>
        <div class="cd-empty-hint">
          Double-click anywhere to add a card · Drag from card handles to connect · Scroll to pan · ⌘+Scroll to zoom
        </div>
      </Show>
    </div>
  );
}
