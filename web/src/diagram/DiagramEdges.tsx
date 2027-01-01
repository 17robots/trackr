// The diagram's connectors: the SVG curves with arrowheads, the dashed
// preview while dragging off a port, and the HTML label pills at midpoints.

import { createMemo, For, Show } from "solid-js";
import {
  arrowHeadPoints,
  cardsInsideGroup,
  computeEdgeCurve,
  edgeCurveBetween,
  resolveCanvasColor,
  type CanvasEdge,
  type CanvasSide,
} from "../canvasDiagram";
import type { DiagramActions } from "./diagramActions";
import type { DiagramState } from "./diagramState";

/** The curve for an edge, or null while either end card is missing. */
function edgeGeometry(state: DiagramState, edge: CanvasEdge) {
  const fnRaw = state.nodeById().get(edge.fromNode);
  const tnRaw = state.nodeById().get(edge.toNode);
  if (!fnRaw || !tnRaw) return null;
  const fn = state.liveNodeBox(fnRaw);
  const tn = state.liveNodeBox(tnRaw);
  return edgeCurveBetween(edge, fn, tn);
}

function collapsedHiddenIds(state: DiagramState): Set<string> {
  const hidden = new Set<string>();
  const all = state.doc().nodes;
  for (const n of all) {
    if (n.type === "group" && n.collapsed) {
      for (const cid of cardsInsideGroup(n, all)) hidden.add(cid);
    }
  }
  return hidden;
}

function dashArrayForEdge(edge: CanvasEdge): string | undefined {
  if (edge.lineStyle === "dashed") return "8 5";
  if (edge.lineStyle === "dotted") return "2 5";
  return undefined;
}

function strokeWidthForEdge(edge: CanvasEdge, selected: boolean): number {
  const base = edge.strokeWidth === 1 ? 1.35 : edge.strokeWidth === 3 ? 3.2 : 1.9;
  return selected ? base + 0.7 : base;
}

export function DiagramEdgesSvg(props: { state: DiagramState }) {
  const s = props.state;
  const hiddenIds = createMemo(() => collapsedHiddenIds(s));
  return (
    <svg class="cd-edges-svg" overflow="visible">
      <For each={s.doc().edges}>
        {(edge) => {
          const geom = createMemo(() => {
            if (hiddenIds().has(edge.fromNode) || hiddenIds().has(edge.toNode)) return null;
            return edgeGeometry(s, edge);
          });
          const isSelected = () => s.selectedEdgeId() === edge.id;
          const focus = () => s.connectedFocus();
          const isFocusConnected = () => Boolean(focus()?.edges.has(edge.id));
          const isFocusDimmed = () => Boolean(focus() && !isFocusConnected() && !isSelected());
          const col = () => resolveCanvasColor(edge.color);
          const strokeColor = () =>
            isSelected() || isFocusConnected()
              ? "var(--accent)"
              : col()?.stroke ?? "var(--cd-edge-stroke)";
          const showToArrow = () => (edge.toEnd ?? "arrow") === "arrow";
          const showFromArrow = () => edge.fromEnd === "arrow";

          return (
            <Show when={geom()}>
              {(g) => (
                <g
                  class={[
                    "cd-edge-group",
                    isSelected() ? "selected" : "",
                    isFocusConnected() ? "focus-connected" : "",
                    isFocusDimmed() ? "focus-dimmed" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    s.focusViewport();
                    s.setSelectedEdgeId(edge.id);
                    s.setSelectedNodeIds(new Set<string>());
                    s.setEditingNodeId(null);
                  }}
                  onDblClick={(e) => {
                    e.stopPropagation();
                    if (s.isReadOnly()) return;
                    s.setSelectedEdgeId(edge.id);
                    s.setEdgeLabelDraft(edge.label ?? "");
                    s.setEditingEdgeId(edge.id);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    s.focusViewport();
                    s.setSelectedEdgeId(edge.id);
                    s.setSelectedNodeIds(new Set<string>());
                    const w = s.screenToWorld(e.clientX, e.clientY);
                    s.setContextMenu({
                      clientX: e.clientX,
                      clientY: e.clientY,
                      worldX: w.x,
                      worldY: w.y,
                      target: { kind: "edge", edgeId: edge.id },
                    });
                  }}
                >
                  {/* Wide transparent hit area */}
                  <path class="cd-edge-hit" d={g().path} />
                  {/* Visible Styled Connector */}
                  <path
                    class="cd-edge-path"
                    d={g().path}
                    stroke={strokeColor()}
                    stroke-width={strokeWidthForEdge(edge, isSelected() || isFocusConnected())}
                    stroke-dasharray={dashArrayForEdge(edge)}
                    stroke-linecap={edge.lineStyle === "dotted" ? "round" : undefined}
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
      <Show when={s.connectDrag()}>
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

      {/* Live Smart Alignment Snap Guides while dragging cards */}
      <For each={s.snapGuides()}>
        {(guide) => (
          <line
            class="cd-snap-guide"
            x1={guide.axis === "x" ? guide.pos : guide.start}
            y1={guide.axis === "x" ? guide.start : guide.pos}
            x2={guide.axis === "x" ? guide.pos : guide.end}
            y2={guide.axis === "x" ? guide.end : guide.pos}
          />
        )}
      </For>
    </svg>
  );
}

export function DiagramEdgeLabels(props: { state: DiagramState; actions: DiagramActions }) {
  const s = props.state;
  const hiddenIds = createMemo(() => collapsedHiddenIds(s));
  const finishLabel = (edgeId: string) => {
    props.actions.updateEdge(edgeId, { label: s.edgeLabelDraft().trim() || undefined });
    s.setEditingEdgeId(null);
  };
  return (
    <For each={s.doc().edges}>
      {(edge) => {
        const geom = createMemo(() => {
          if (hiddenIds().has(edge.fromNode) || hiddenIds().has(edge.toNode)) return null;
          if (!edge.label && s.editingEdgeId() !== edge.id) return null;
          return edgeGeometry(s, edge);
        });
        return (
          <Show when={geom()}>
            {(g) => (
              <div
                class={s.selectedEdgeId() === edge.id ? "cd-edge-label selected" : "cd-edge-label"}
                style={{
                  left: `${g().mx}px`,
                  top: `${g().my}px`,
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  s.setSelectedEdgeId(edge.id);
                  s.setSelectedNodeIds(new Set<string>());
                }}
                onDblClick={(e) => {
                  e.stopPropagation();
                  if (s.isReadOnly()) return;
                  s.setEdgeLabelDraft(edge.label ?? "");
                  s.setEditingEdgeId(edge.id);
                }}
              >
                <Show
                  when={s.editingEdgeId() === edge.id}
                  fallback={<span>{edge.label}</span>}
                >
                  <input
                    class="cd-edge-label-input"
                    value={s.edgeLabelDraft()}
                    placeholder="Label…"
                    ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
                    onInput={(e) => s.setEdgeLabelDraft(e.currentTarget.value)}
                    onBlur={() => finishLabel(edge.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        finishLabel(edge.id);
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        s.setEditingEdgeId(null);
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
  );
}
