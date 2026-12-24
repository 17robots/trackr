// The screen-space chrome over the diagram: the floating selection toolbar,
// the creation dock, and the zoom/grid/history controls.

import { createMemo, For, Show } from "solid-js";
import {
  CANVAS_COLOR_PRESETS,
  computeCanvasBounds,
  downloadCanvasFile,
  edgeCurveBetween,
  type CanvasEdge,
} from "../canvasDiagram";
import type { DiagramActions } from "./diagramActions";
import type { DiagramState } from "./diagramState";
import { IconPencil } from "../Icons";

interface ChromeProps {
  state: DiagramState;
  actions: DiagramActions;
}

export function DiagramSelectionBar(props: ChromeProps) {
  const s = props.state;
  const a = props.actions;

  // Compute screen-space anchor for the floating selection toolbar
  const selectionToolbarPos = createMemo(() => {
    const selNodes = s.doc().nodes.filter((n) => s.selectedNodeIds().has(n.id));
    if (selNodes.length > 0) {
      const b = computeCanvasBounds(selNodes)!;
      return {
        kind: "nodes" as const,
        left: b.cx * s.zoom() + s.tx(),
        top: b.minY * s.zoom() + s.ty() - 12,
        singleNode: selNodes.length === 1 ? selNodes[0] : null,
      };
    }
    const selEdge = s.doc().edges.find((e) => e.id === s.selectedEdgeId());
    if (selEdge) {
      const fn = s.nodeById().get(selEdge.fromNode);
      const tn = s.nodeById().get(selEdge.toNode);
      if (fn && tn) {
        const curve = edgeCurveBetween(selEdge, fn, tn);
        return {
          kind: "edge" as const,
          left: curve.mx * s.zoom() + s.tx(),
          top: curve.my * s.zoom() + s.ty() - 16,
          edge: selEdge,
        };
      }
    }
    return null;
  });

  return (
    <Show when={!s.editingNodeId() ? selectionToolbarPos() : null}>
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
              onClick={() => a.setColorOnSelection(undefined)}
            />
            <For each={CANVAS_COLOR_PRESETS}>
              {(c) => (
                <button
                  type="button"
                  class="cd-swatch"
                  style={{ background: c.hex }}
                  title={c.name}
                  onClick={() => a.setColorOnSelection(c.id)}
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
                  if (sn) s.setEditingNodeId(sn.id);
                }}
              >
                <IconPencil size={13} />
              </button>
            </Show>
            <Show when={tb().kind === "nodes" && tb().singleNode?.type === "group"}>
              {(() => {
                const grp = () => (tb().kind === "nodes" ? tb().singleNode : null);
                return (
                  <Show when={grp()}>
                    {(g) => (
                      <>
                        <button
                          type="button"
                          class={g().collapsed ? "cd-bar-btn active" : "cd-bar-btn"}
                          title={g().collapsed ? "Expand group" : "Collapse group"}
                          onClick={() => a.toggleGroupCollapsed(g().id)}
                        >
                          {g().collapsed ? "▸ Expand" : "▾ Collapse"}
                        </button>
                        <button
                          type="button"
                          class="cd-bar-btn"
                          title="Fit group frame tightly around its cards"
                          onClick={() => a.fitGroupToContents(g().id)}
                        >
                          ⊞ Fit
                        </button>
                        <button
                          type="button"
                          class="cd-bar-btn"
                          title="Cycle group fill style (Tinted / Outline / Solid)"
                          onClick={() => {
                            const cur = g().fillStyle ?? "tinted";
                            const next = cur === "tinted" ? "outline" : cur === "outline" ? "solid" : "tinted";
                            a.updateNode(g().id, { fillStyle: next });
                          }}
                        >
                          {g().fillStyle === "outline" ? "Outline" : g().fillStyle === "solid" ? "Solid" : "Tinted"}
                        </button>
                      </>
                    )}
                  </Show>
                );
              })()}
            </Show>
            <button
              type="button"
              class="cd-bar-btn"
              title="Duplicate (⌘D)"
              onClick={a.duplicateSelected}
            >
              ❐
            </button>
            <button
              type="button"
              class="cd-bar-btn"
              title="Wrap in Group (G)"
              onClick={a.addOrWrapGroup}
            >
              ▢
            </button>
            <button
              type="button"
              class="cd-bar-btn"
              title="Bring to Front"
              onClick={a.bringSelectionToFront}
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
                          s.setEdgeLabelDraft(ed().label ?? "");
                          s.setEditingEdgeId(ed().id);
                        }}
                      >
                        Label
                      </button>
                      <button
                        type="button"
                        class={(ed().fromEnd ?? "none") === "none" && (ed().toEnd ?? "arrow") === "arrow" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Arrow forward"
                        onClick={() => a.updateEdge(ed().id, { fromEnd: "none", toEnd: "arrow" })}
                      >
                        →
                      </button>
                      <button
                        type="button"
                        class={ed().fromEnd === "arrow" && (ed().toEnd ?? "arrow") === "arrow" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Bidirectional arrow"
                        onClick={() => a.updateEdge(ed().id, { fromEnd: "arrow", toEnd: "arrow" })}
                      >
                        ↔
                      </button>
                      <button
                        type="button"
                        class={(ed().fromEnd ?? "none") === "none" && ed().toEnd === "none" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Plain line (no arrow)"
                        onClick={() => a.updateEdge(ed().id, { fromEnd: "none", toEnd: "none" })}
                      >
                        —
                      </button>
                      <span class="cd-bar-sep" />
                      <button
                        type="button"
                        class={(ed().lineStyle ?? "solid") === "solid" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Solid line"
                        onClick={() => a.updateEdge(ed().id, { lineStyle: "solid" })}
                      >
                        ━
                      </button>
                      <button
                        type="button"
                        class={ed().lineStyle === "dashed" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Dashed line"
                        onClick={() => a.updateEdge(ed().id, { lineStyle: "dashed" })}
                      >
                        ╌
                      </button>
                      <button
                        type="button"
                        class={ed().lineStyle === "dotted" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Dotted line"
                        onClick={() => a.updateEdge(ed().id, { lineStyle: "dotted" })}
                      >
                        ┄
                      </button>
                      <span class="cd-bar-sep" />
                      <button
                        type="button"
                        class={(ed().routeStyle ?? "curved") === "curved" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Curved Bezier"
                        onClick={() => a.updateEdge(ed().id, { routeStyle: "curved" })}
                      >
                        ∿
                      </button>
                      <button
                        type="button"
                        class={ed().routeStyle === "straight" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Straight line"
                        onClick={() => a.updateEdge(ed().id, { routeStyle: "straight" })}
                      >
                        ╱
                      </button>
                      <button
                        type="button"
                        class={ed().routeStyle === "orthogonal" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Right-angle elbow"
                        onClick={() => a.updateEdge(ed().id, { routeStyle: "orthogonal" })}
                      >
                        ┐
                      </button>
                      <span class="cd-bar-sep" />
                      <button
                        type="button"
                        class="cd-bar-btn"
                        title="Cycle connector thickness"
                        onClick={() => {
                          const w = ed().strokeWidth ?? 2;
                          const next = w === 1 ? 2 : w === 2 ? 3 : 1;
                          a.updateEdge(ed().id, { strokeWidth: next });
                        }}
                      >
                        {ed().strokeWidth === 1 ? "1px" : ed().strokeWidth === 3 ? "3px" : "2px"}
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
            onClick={a.deleteSelection}
          >
            ×
          </button>
        </div>
      )}
    </Show>
  );
}

/** Bottom-center creation dock (Obsidian-style). */
export function DiagramDock(props: ChromeProps) {
  const s = props.state;
  const a = props.actions;
  return (
    <div class="cd-dock" onPointerDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        class="cd-dock-btn"
        title="Add Card (N or double-click canvas)"
        onClick={() => a.addTextCard(undefined, undefined, true)}
      >
        <span class="cd-dock-glyph">▭</span>
        <span>Card</span>
      </button>

      <div class="cd-dock-anchor">
        <button
          type="button"
          class={s.notePickerOpen() ? "cd-dock-btn active" : "cd-dock-btn"}
          title="Add Note from Vault"
          onClick={() => {
            s.setLinkPromptOpen(false);
            s.setNotePickerOpen(!s.notePickerOpen());
          }}
        >
          <span class="cd-dock-glyph">¶</span>
          <span>Note</span>
        </button>
        <Show when={s.notePickerOpen()}>
          <div class="cd-dock-popover" onPointerDown={(e) => e.stopPropagation()}>
            <input
              class="cd-dock-search"
              placeholder="Search vault notes…"
              value={s.noteQuery()}
              ref={(el) => queueMicrotask(() => el.focus())}
              onInput={(e) => s.setNoteQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") s.setNotePickerOpen(false);
                else if (e.key === "Enter" && s.pickerNodes().length > 0) {
                  e.preventDefault();
                  a.addFileCard(s.pickerNodes()[0]);
                }
              }}
            />
            <div class="cd-dock-list">
              <For each={s.pickerNodes()}>
                {(n) => (
                  <button
                    type="button"
                    class="cd-dock-list-item"
                    onClick={() => a.addFileCard(n)}
                  >
                    <span class="cd-dock-item-ic">{String(n.props?.icon ?? "¶")}</span>
                    <span class="cd-dock-item-title">{n.title}</span>
                  </button>
                )}
              </For>
              <Show when={s.pickerNodes().length === 0}>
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
        onClick={a.addOrWrapGroup}
      >
        <span class="cd-dock-glyph">▢</span>
        <span>Group</span>
      </button>

      <div class="cd-dock-anchor">
        <button
          type="button"
          class={s.linkPromptOpen() ? "cd-dock-btn active" : "cd-dock-btn"}
          title="Add Web Link Card"
          onClick={() => {
            s.setNotePickerOpen(false);
            s.setLinkPromptOpen(!s.linkPromptOpen());
          }}
        >
          <span class="cd-dock-glyph">↗</span>
          <span>Link</span>
        </button>
        <Show when={s.linkPromptOpen()}>
          <div class="cd-dock-popover" onPointerDown={(e) => e.stopPropagation()}>
            <div class="cd-dock-link-row">
              <input
                class="cd-dock-search"
                placeholder="https://…"
                value={s.linkUrlDraft()}
                ref={(el) => queueMicrotask(() => el.focus())}
                onInput={(e) => s.setLinkUrlDraft(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    a.addLinkCard(s.linkUrlDraft());
                  } else if (e.key === "Escape") {
                    s.setLinkPromptOpen(false);
                  }
                }}
              />
              <button
                type="button"
                class="btn primary compact"
                onClick={() => a.addLinkCard(s.linkUrlDraft())}
              >
                Add
              </button>
            </div>
          </div>
        </Show>
      </div>
    </div>
  );
}

/** Bottom-right zoom, grid and history pill. */
export function DiagramControls(props: { state: DiagramState; title: string }) {
  const s = props.state;
  return (
    <div class="cd-controls" onPointerDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        class="cd-ctrl-btn"
        disabled={!s.canUndo()}
        title="Undo (⌘Z)"
        onClick={s.handleUndo}
      >
        ↶
      </button>
      <button
        type="button"
        class="cd-ctrl-btn"
        disabled={!s.canRedo()}
        title="Redo (⌘⇧Z)"
        onClick={s.handleRedo}
      >
        ↷
      </button>
      <span class="cd-bar-sep" />
      <button
        type="button"
        class={s.snapToGrid() ? "cd-ctrl-btn active" : "cd-ctrl-btn"}
        title={s.snapToGrid() ? "Snap to grid: ON (hold Alt to bypass)" : "Snap to grid: OFF"}
        onClick={() => s.setSnapToGrid(!s.snapToGrid())}
      >
        ⊞
      </button>
      <button
        type="button"
        class="cd-ctrl-btn"
        title="Zoom out (-)"
        onClick={() => s.zoomByFactor(1 / 1.2)}
      >
        −
      </button>
      <button
        type="button"
        class="cd-ctrl-zoom"
        title="Reset to 100%"
        onClick={s.resetZoom}
      >
        {Math.round(s.zoom() * 100)}%
      </button>
      <button
        type="button"
        class="cd-ctrl-btn"
        title="Zoom in (+)"
        onClick={() => s.zoomByFactor(1.2)}
      >
        +
      </button>
      <button
        type="button"
        class="cd-ctrl-btn"
        title="Zoom to fit all (F or 0)"
        onClick={() => s.zoomToFit()}
      >
        ⊡
      </button>
      <span class="cd-bar-sep" />
      <button
        type="button"
        class="cd-ctrl-btn"
        title="Export Obsidian .canvas file"
        onClick={() => downloadCanvasFile(props.title, s.doc())}
      >
        ↓ .canvas
      </button>
    </div>
  );
}
