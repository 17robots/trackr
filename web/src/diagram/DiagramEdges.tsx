// The diagram's connectors: the SVG curves with arrowheads, the dashed
// preview while dragging off a port, and the HTML label pills at midpoints.

import { createMemo, For, Show } from "solid-js";
import {
  arrowHeadPoints,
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

export function DiagramEdgesSvg(props: { state: DiagramState }) {
  const s = props.state;
  return (
    <svg class="cd-edges-svg" overflow="visible">
      <For each={s.doc().edges}>
        {(edge) => {
          const geom = createMemo(() => edgeGeometry(s, edge));
          const isSelected = () => s.selectedEdgeId() === edge.id;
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
                    s.focusViewport();
                    s.setSelectedEdgeId(edge.id);
                    s.setSelectedNodeIds(new Set<string>());
                    s.setEditingNodeId(null);
                  }}
                  onDblClick={(e) => {
                    e.stopPropagation();
                    s.setSelectedEdgeId(edge.id);
                    s.setEdgeLabelDraft(edge.label ?? "");
                    s.setEditingEdgeId(edge.id);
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
    </svg>
  );
}

export function DiagramEdgeLabels(props: { state: DiagramState; actions: DiagramActions }) {
  const s = props.state;
  const finishLabel = (edgeId: string) => {
    props.actions.updateEdge(edgeId, { label: s.edgeLabelDraft().trim() || undefined });
    s.setEditingEdgeId(null);
  };
  return (
    <For each={s.doc().edges}>
      {(edge) => {
        const geom = createMemo(() => {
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
