import "./styles/03-collections-views.css";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js";
import {
  notionColorForValue,
  type ChartMetric,
  type MatrixMode,
  type NotionColor,
  type PropValue,
  type TrackrNode,
} from "./api";
import { groupValueForColumn, UNASSIGNED_GROUP } from "./collectionEngine";
import { leaveCollectionEdge, useCollectionViewBindings } from "./collection/viewKeys";
import { buildMatrixGrid, matrixCellKey } from "./collectionViewsEngine";

export interface MatrixViewProps {
  nodes: TrackrNode[];
  rowField: string;
  colField: string;
  rowChoices: string[];
  colChoices: string[];
  rowColors?: Record<string, NotionColor>;
  colColors?: Record<string, NotionColor>;
  mode: MatrixMode;
  metric: ChartMetric;
  valueField: string;
  canEditRowProp: boolean;
  canEditColProp: boolean;
  keyboardActive?: boolean;
  resetTick?: number;
  labelOf: (n: TrackrNode, field: string) => string;
  numberOf: (n: TrackrNode, field: string) => number | undefined;
  onChangeMode: (mode: MatrixMode) => void;
  onExitUp?: () => void;
  onExitDown?: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onQuickPropChange?: (node: TrackrNode, key: string, val: PropValue) => void;
  onQuickPropsChange?: (node: TrackrNode, patch: Record<string, PropValue>) => void;
  onAddNew?: (initialProps?: Record<string, PropValue>) => void;
}

function formatMetric(v: number, metric: ChartMetric): string {
  if (metric === "count") return String(Math.round(v));
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

export function MatrixView(props: MatrixViewProps) {
  const [dragNodeId, setDragNodeId] = createSignal<number | null>(null);
  const [dragOverKey, setDragOverKey] = createSignal<string | null>(null);
  const [focusedCell, setFocusedCell] = createSignal<{ r: number; c: number } | null>(null);
  let rootRef: HTMLDivElement | undefined;

  const grid = createMemo(() =>
    buildMatrixGrid({
      nodes: props.nodes,
      rowField: props.rowField,
      colField: props.colField,
      rowChoices: props.rowChoices,
      colChoices: props.colChoices,
      labelOf: props.labelOf,
      numberOf: props.numberOf,
      metric: props.metric,
      valueField: props.valueField,
    }),
  );

  function canDrop(): boolean {
    return Boolean((props.onQuickPropsChange || props.onQuickPropChange) && (props.canEditRowProp || props.canEditColProp));
  }

  function handleDrop(rk: string, ck: string) {
    const id = dragNodeId();
    setDragNodeId(null);
    setDragOverKey(null);
    if (!id || (!props.onQuickPropsChange && !props.onQuickPropChange)) return;
    const node = props.nodes.find((n) => n.id === id);
    if (!node) return;
    const patch: Record<string, PropValue> = {};
    if (props.canEditRowProp && props.rowField) {
      patch[props.rowField] = groupValueForColumn(rk);
    }
    if (props.canEditColProp && props.colField && props.colField !== props.rowField) {
      patch[props.colField] = groupValueForColumn(ck);
    }
    if (Object.keys(patch).length === 0) return;
    if (props.onQuickPropsChange) {
      props.onQuickPropsChange(node, patch);
    } else if (props.onQuickPropChange) {
      for (const [k, v] of Object.entries(patch)) {
        props.onQuickPropChange(node, k, v);
      }
    }
  }

  function openAddInCell(rk: string, ck: string) {
    if (!props.onAddNew) return;
    const init: Record<string, PropValue> = {};
    if (props.canEditRowProp && props.rowField && rk !== UNASSIGNED_GROUP) {
      init[props.rowField] = rk;
    }
    if (props.canEditColProp && props.colField && ck !== UNASSIGNED_GROUP) {
      init[props.colField] = ck;
    }
    props.onAddNew(Object.keys(init).length > 0 ? init : undefined);
  }

  function leaveCollection(dir: 1 | -1): boolean {
    return leaveCollectionEdge(dir, props.onExitUp, props.onExitDown, () => setFocusedCell(null));
  }

  createEffect(
    () => props.resetTick ?? 0,
    (tick, prev) => {
      if (prev === undefined || tick === prev) return;
      setFocusedCell(null);
    },
  );

  useCollectionViewBindings({
    getRoot: () => rootRef,
    isKeyboardActive: () => Boolean(props.keyboardActive),
    onKeyDown: (e) => {
      const g = grid();
      const rows = g.rowKeys.length;
      const cols = g.colKeys.length;
      const low = e.key.toLowerCase();
      if (rows === 0 || cols === 0) {
        if (e.key === "ArrowDown" || low === "j") {
          e.preventDefault();
          e.stopPropagation();
          leaveCollection(1);
        } else if (e.key === "ArrowUp" || low === "k") {
          e.preventDefault();
          e.stopPropagation();
          leaveCollection(-1);
        }
        return;
      }
      const cur = focusedCell();

      if (e.key === "ArrowDown" || low === "j") {
        e.preventDefault();
        e.stopPropagation();
        if (!cur) setFocusedCell({ r: 0, c: 0 });
        else if (cur.r >= rows - 1) leaveCollection(1);
        else setFocusedCell({ r: cur.r + 1, c: cur.c });
      } else if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        e.stopPropagation();
        if (!cur) {
          if (!leaveCollection(-1)) setFocusedCell({ r: rows - 1, c: 0 });
        } else if (cur.r <= 0) {
          leaveCollection(-1);
        } else {
          setFocusedCell({ r: cur.r - 1, c: cur.c });
        }
      } else if (e.key === "ArrowRight" || low === "l") {
        e.preventDefault();
        e.stopPropagation();
        if (!cur) setFocusedCell({ r: 0, c: 0 });
        else setFocusedCell({ r: cur.r, c: Math.min(cols - 1, cur.c + 1) });
      } else if (e.key === "ArrowLeft" || low === "h") {
        e.preventDefault();
        e.stopPropagation();
        if (!cur) setFocusedCell({ r: 0, c: 0 });
        else setFocusedCell({ r: cur.r, c: Math.max(0, cur.c - 1) });
      } else if (e.key === "Enter" && cur) {
        const cell = g.cells.get(matrixCellKey(g.rowKeys[cur.r], g.colKeys[cur.c]));
        if (cell && cell.items[0]) {
          e.preventDefault();
          e.stopPropagation();
          props.onOpenNode(cell.items[0]);
        }
      }
    },
  });

  return (
    <div ref={rootRef} class="matrix-view">
      <div class="matrix-bar">
        <div class="matrix-axes muted">
          <span>
            Rows: <strong>{props.rowField || "—"}</strong>
          </span>
          <span>×</span>
          <span>
            Cols: <strong>{props.colField || "—"}</strong>
          </span>
          <Show when={props.mode === "pivot" && props.metric !== "count" && props.valueField}>
            <span>
              · {props.metric}({props.valueField})
            </span>
          </Show>
        </div>
        <div class="segmented">
          <button
            type="button"
            class={props.mode === "cards" ? "active" : ""}
            onClick={() => props.onChangeMode("cards")}
          >
            Cards
          </button>
          <button
            type="button"
            class={props.mode === "pivot" ? "active" : ""}
            onClick={() => props.onChangeMode("pivot")}
          >
            Pivot
          </button>
        </div>
      </div>

      <div class="matrix-scroll">
        <table class="matrix-table">
          <thead>
            <tr>
              <th class="matrix-corner">{props.rowField || ""}</th>
              <For each={grid().colKeys}>
                {(ck) => {
                  const color = () =>
                    ck === UNASSIGNED_GROUP ? "gray" : notionColorForValue(ck, props.colColors);
                  return (
                    <th class="matrix-col-hdr">
                      <span class={`npill npill-${color()}`}>{ck}</span>
                      <span class="matrix-hdr-count">
                        {formatMetric(grid().colTotals.get(ck) ?? 0, props.metric)}
                      </span>
                    </th>
                  );
                }}
              </For>
              <Show when={props.mode === "pivot"}>
                <th class="matrix-col-hdr matrix-total-hdr">Total</th>
              </Show>
            </tr>
          </thead>
          <tbody>
            <For each={grid().rowKeys}>
              {(rk, rIdx) => {
                const rowColor = () =>
                  rk === UNASSIGNED_GROUP ? "gray" : notionColorForValue(rk, props.rowColors);
                return (
                  <tr>
                    <td class="matrix-row-hdr">
                      <span class={`npill npill-${rowColor()}`}>{rk}</span>
                      <Show when={props.mode === "cards"}>
                        <span class="matrix-hdr-count">
                          {formatMetric(grid().rowTotals.get(rk) ?? 0, "count")}
                        </span>
                      </Show>
                    </td>
                    <For each={grid().colKeys}>
                      {(ck, cIdx) => {
                        const cellKey = matrixCellKey(rk, ck);
                        const cell = () => grid().cells.get(cellKey)!;
                        const isFoc = () =>
                          focusedCell()?.r === rIdx() && focusedCell()?.c === cIdx();
                        const isOver = () => dragOverKey() === cellKey;
                        return (
                          <td
                            class={`matrix-cell${isFoc() ? " row-focused" : ""}${isOver() ? " drag-over" : ""}`}
                            onClick={() => setFocusedCell({ r: rIdx(), c: cIdx() })}
                            onDragOver={(e) => {
                              if (!canDrop()) return;
                              e.preventDefault();
                              if (dragOverKey() !== cellKey) setDragOverKey(cellKey);
                            }}
                            onDragLeave={(e) => {
                              if (e.currentTarget === e.target) setDragOverKey(null);
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              handleDrop(rk, ck);
                            }}
                          >
                            <Show
                              when={props.mode === "cards"}
                              fallback={
                                <div
                                  class="matrix-pivot-box"
                                  style={{
                                    "--heat": String(cell().intensity),
                                  }}
                                  title={`${rk} × ${ck}: ${cell().items.length} item${cell().items.length === 1 ? "" : "s"}`}
                                >
                                  <span class="matrix-pivot-val">
                                    {formatMetric(cell().metricValue, props.metric)}
                                  </span>
                                  <Show when={props.metric !== "count" && cell().items.length > 0}>
                                    <span class="matrix-pivot-sub">{cell().items.length} items</span>
                                  </Show>
                                </div>
                              }
                            >
                              <div class="matrix-card-stack">
                                <For each={cell().items}>
                                  {(n) => (
                                    <button
                                      type="button"
                                      data-item-id={n.id}
                                      class="matrix-card"
                                      draggable={canDrop() ? "true" : "false"}
                                      onDragStart={(e) => {
                                        setDragNodeId(n.id);
                                        e.dataTransfer?.setData("text/plain", String(n.id));
                                      }}
                                      onDragEnd={() => {
                                        setDragNodeId(null);
                                        setDragOverKey(null);
                                      }}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        props.onOpenNode(n);
                                      }}
                                    >
                                      <span class="matrix-card-title">{n.title || "Untitled"}</span>
                                    </button>
                                  )}
                                </For>
                                <Show when={props.onAddNew}>
                                  <button
                                    type="button"
                                    class="matrix-cell-add"
                                    title={`Add to ${rk} × ${ck}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openAddInCell(rk, ck);
                                    }}
                                  >
                                    +
                                  </button>
                                </Show>
                              </div>
                            </Show>
                          </td>
                        );
                      }}
                    </For>
                    <Show when={props.mode === "pivot"}>
                      <td class="matrix-total-cell">
                        {formatMetric(grid().rowTotals.get(rk) ?? 0, props.metric)}
                      </td>
                    </Show>
                  </tr>
                );
              }}
            </For>
            <Show when={props.mode === "pivot"}>
              <tr class="matrix-total-row">
                <td class="matrix-row-hdr muted">Total</td>
                <For each={grid().colKeys}>
                  {(ck) => (
                    <td class="matrix-total-cell">
                      {formatMetric(grid().colTotals.get(ck) ?? 0, props.metric)}
                    </td>
                  )}
                </For>
                <td class="matrix-total-cell grand">
                  {formatMetric(grid().grandTotal, props.metric)}
                </td>
              </tr>
            </Show>
          </tbody>
        </table>
      </div>
    </div>
  );
}
