import { createMemo, createSignal, For, onSettled, Show, type Element as SolidElement } from "solid-js";
import { Portal } from "@solidjs/web";
import { computeAnchoredPopoverStyle } from "../anchoredPopover";
import { isNarrowViewport } from "../app/mobile";
import { MobileSheetPortal } from "../MobileSheetPortal";
import {
  displayWikilinkLabel,
  getNodeTitleSet,
  isMultiSelectField,
  notionColorForValue,
  parseWikilinkValue,
  type FormField,
  type NotionColor,
  type PropValue,
  type TrackrNode,
} from "../api";
import { SelectPillLabel } from "../WikilinkText";
import { checklistStatsOf } from "../markdownHelpers";
import { createKeySelector, shallowArrayEqual } from "../reactive";
import { groupValueForColumn, UNASSIGNED_GROUP } from "../collectionEngine";
import { BLOCK_DRAG_TYPE, readDraggedNodeIds } from "../dragTransfer";
import type { Automation } from "../automations/model";
import { virtualSliceWindow } from "./collectionHelpers";
import { createElementScrollWindow } from "./tableVirtualization";
import { rowActionNeedsIcon } from "./rowActions";
import { IconPlay } from "../Icons";

const VIRTUAL_BOARD_COL_MIN = 80;

export interface BoardViewProps {
  colNames: string[];
  colMap: Map<string, TrackrNode[]>;
  groupKey: string;
  isEditableProp: boolean;
  choices: string[];
  cardCols: string[];
  nodes: TrackrNode[];
  allNodes?: TrackrNode[];
  onOpenWikilink?: (targetTitle: string, inNewTab?: boolean) => void;
  addLabel?: string;
  groupField: FormField | undefined;
  groupColors: Record<string, NotionColor> | undefined;
  canEditGroupOptions: boolean;
  canQuickPropChange: boolean;
  canQuickCreate: boolean;
  quickAddCol: string | null;
  isRowFocused: (id: number) => boolean;
  isCellFocused: (key: string) => boolean;
  onSetQuickAddCol: (col: string | null) => void;
  onQuickPropChange?: (node: TrackrNode, key: string, value: PropValue) => void;
  onQuickCreateInCol: (colName: string, title: string) => Promise<void> | void;
  onOpenBoardOptionMenu: (col: string, opt: string, left: number, top: number) => void;
  onAddBoardGroup: (groupKey: string, label: string) => void;
  onFocusRow: (id: number) => void;
  onFocusCell: (id: number, colIdx: number) => void;
  onOpenNodeWithEvent: (node: TrackrNode, e: MouseEvent) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenRowContextMenu: (node: TrackrNode, e: MouseEvent) => void;
  onStartItemDrag?: (node: TrackrNode, e: DragEvent) => void;
  onEndItemDrag?: () => void;
  onRefocusCollection: () => void;
  renderEditableTitle: (node: TrackrNode) => SolidElement;
  renderEditablePropChip: (node: TrackrNode, col: string, showLabel: boolean) => SolidElement;
  highlightClassFor?: (id: number) => string;
  rowActionsForNode?: (node: TrackrNode) => Automation[];
  onRunRowAction?: (automation: Automation, node: TrackrNode) => void;
}

export function BoardView(props: BoardViewProps) {
  const [draggingNodeId, setDraggingNodeId] = createSignal<number | null>(null);
  const [dragOverCol, setDragOverCol] = createSignal<string | null>(null);
  const [moveMenuNodeId, setMoveMenuNodeId] = createSignal<number | null>(null);
  const [moveMenuAnchorEl, setMoveMenuAnchorEl] = createSignal<HTMLElement | null>(null);
  const isMoveMenuOpen = createKeySelector(moveMenuNodeId);

  const closeMoveMenu = () => {
    setMoveMenuNodeId(null);
    setMoveMenuAnchorEl(null);
  };

  onSettled(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (moveMenuNodeId() === null) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest(".board-card-move-popover, .board-card-move-anchor")) return;
      closeMoveMenu();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || moveMenuNodeId() === null) return;
      e.preventDefault();
      e.stopPropagation();
      closeMoveMenu();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  });
  const [quickAddColText, setQuickAddColText] = createSignal("");
  const [addingBoardGroup, setAddingBoardGroup] = createSignal(false);
  const [newBoardGroupText, setNewBoardGroupText] = createSignal("");

  const isNodeDragging = createKeySelector(draggingNodeId);
  const isColDragOver = createKeySelector(dragOverCol);
  const isQuickAddingCol = createKeySelector(() => props.quickAddCol);

  const canEditLocalSelectGroup = () => {
    const fld = props.groupField;
    return (
      props.canEditGroupOptions &&
      Boolean(fld && (fld.widget === "select" || isMultiSelectField(fld)))
    );
  };

  async function submitQuickAdd(ev: SubmitEvent, colName: string) {
    ev.preventDefault();
    const t = quickAddColText().trim();
    if (!t || !props.canQuickCreate) return;
    setQuickAddColText("");
    props.onSetQuickAddCol(null);
    props.onRefocusCollection();
    await props.onQuickCreateInCol(colName, t);
    props.onRefocusCollection();
  }

  return (
    <div class="board-view">
      {/* Keyed by primitive colName so editing/moving a card NEVER remounts board columns */}
      <For each={props.colNames}>
        {(colName) => {
          const items = () => props.colMap.get(colName) ?? [];
          const canDrop = () =>
            props.canQuickPropChange &&
            props.isEditableProp &&
            (props.choices.length === 0 ||
              props.choices.includes(colName) ||
              colName === UNASSIGNED_GROUP);
          const colColor = () => notionColorForValue(colName, props.groupColors);
          const canEditThisOpt = () => colName !== UNASSIGNED_GROUP && canEditLocalSelectGroup();
          const colScroll = createElementScrollWindow({
            enabled: () => items().length >= VIRTUAL_BOARD_COL_MIN,
            headerOffset: () => 40,
          });
          const virtualColWindow = createMemo(
            () => {
              const list = items();
              if (list.length < VIRTUAL_BOARD_COL_MIN) {
                return { items: list, topPad: 0, bottomPad: 0 };
              }
              return virtualSliceWindow(
                list,
                colScroll.viewportHeight(),
                colScroll.scrollTop(),
                -1,
                VIRTUAL_BOARD_COL_MIN,
                110,
              );
            },
            {
              equals: (a, b) =>
                a.topPad === b.topPad &&
                a.bottomPad === b.bottomPad &&
                shallowArrayEqual(a.items, b.items),
            },
          );

          return (
            <div
              ref={(el) => colScroll.setEl(el)}
              class={isColDragOver(colName) ? "board-col drag-over" : "board-col"}
              onDragOver={(e) => {
                if (e.dataTransfer?.types.includes(BLOCK_DRAG_TYPE)) return;
                if (!canDrop()) return;
                e.preventDefault();
                if (dragOverCol() !== colName) setDragOverCol(colName);
              }}
              onDragLeave={(e) => {
                if (e.currentTarget === e.target) setDragOverCol(null);
              }}
              onDrop={(e) => {
                if (e.dataTransfer?.types.includes(BLOCK_DRAG_TYPE)) return;
                e.preventDefault();
                setDragOverCol(null);
                // Every dragged card moves (a multi-selection drags them all).
                let ids = readDraggedNodeIds(e);
                if (ids.length === 0) {
                  const rawId =
                    e.dataTransfer?.getData("text/plain") || String(draggingNodeId() ?? "");
                  ids = Number(rawId) > 0 ? [Number(rawId)] : [];
                }
                setDraggingNodeId(null);
                const onChange = props.onQuickPropChange;
                if (ids.length === 0 || !onChange || !props.isEditableProp) return;
                const nextValue = groupValueForColumn(colName);
                for (const id of ids) {
                  const moved = props.nodes.find((x) => x.id === id);
                  if (!moved || String(moved.props[props.groupKey] ?? "") === nextValue) continue;
                  onChange(moved, props.groupKey, nextValue);
                }
              }}
            >
              <div class="board-col-head">
                <Show
                  when={canEditThisOpt()}
                  fallback={
                    <span class={`npill npill-${colColor()}`}>
                      <span class={`status-mini-dot ndot-${colColor()}`} />
                      <SelectPillLabel
                        value={colName}
                        allNodes={props.allNodes}
                        onOpenWikilink={props.onOpenWikilink}
                      />
                    </span>
                  }
                >
                  <button
                    type="button"
                    class={`npill npill-${colColor()} clickable board-col-pill-btn`}
                    title={`Click to recolor, rename, or delete "${displayWikilinkLabel(colName)}"`}
                    onClick={(e) => {
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      props.onOpenBoardOptionMenu(
                        props.groupKey,
                        colName,
                        Math.max(12, Math.min(rect.left, window.innerWidth - 255)),
                        Math.max(12, Math.min(rect.bottom + 6, window.innerHeight - 230)),
                      );
                    }}
                  >
                    <span class={`status-mini-dot ndot-${colColor()}`} />
                    <SelectPillLabel value={colName} allNodes={props.allNodes} disableNav={true} />
                  </button>
                  {(() => {
                    const wl = parseWikilinkValue(colName);
                    const titles = getNodeTitleSet(props.allNodes);
                    const target = wl
                      ? wl.target
                      : titles.has(colName.trim().toLowerCase())
                        ? colName.trim()
                        : null;
                    const exists = Boolean(target && titles.has(target.toLowerCase()));
                    return (
                      <Show when={target && props.onOpenWikilink}>
                        <button
                          type="button"
                          class="icon-btn opt-jump-btn"
                          title={
                            exists
                              ? `Open "${target}" (⌘-click for new tab)`
                              : `Create & open "${target}"`
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onOpenWikilink?.(target!, e.metaKey || e.ctrlKey);
                          }}
                        >
                          {exists ? "↗" : "+"}
                        </button>
                      </Show>
                    );
                  })()}
                </Show>
                <span class="base-count">{items().length}</span>
              </div>

              <Show when={virtualColWindow().topPad > 0}>
                <div aria-hidden="true" style={`height: ${virtualColWindow().topPad}px`} />
              </Show>
              <For each={virtualColWindow().items}>
                {(n) => {
                  const stats = createMemo(() => checklistStatsOf(n.body_md));
                  const hasNotes = () => n.body_md.trim().length > 0;
                  const rowActions = createMemo(() =>
                    props.onRunRowAction ? (props.rowActionsForNode?.(n) ?? []) : [],
                  );
                  return (
                  <div
                    data-item-id={n.id}
                    class={[
                      "board-card",
                      isNodeDragging(n.id) ? "dragging" : "",
                      props.isRowFocused(n.id) ? "row-focused" : "",
                      props.highlightClassFor?.(n.id) ?? "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    draggable="true"
                    onDragStart={(e) => {
                      const t = e.target instanceof HTMLElement ? e.target : null;
                      if (t && (t.isContentEditable || t.closest("input, textarea, select"))) {
                        e.preventDefault();
                        return;
                      }
                      setDraggingNodeId(n.id);
                      if (props.onStartItemDrag) {
                        props.onStartItemDrag(n, e);
                      } else {
                        e.dataTransfer?.setData("text/plain", String(n.id));
                        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                      }
                    }}
                    onDragEnd={() => {
                      setDraggingNodeId(null);
                      setDragOverCol(null);
                      props.onEndItemDrag?.();
                    }}
                    onClick={(e) => {
                      props.onFocusRow(n.id);
                      props.onOpenNodeWithEvent(n, e);
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1 && props.onOpenNodeNewTab) {
                        e.preventDefault();
                        props.onOpenNodeNewTab(n);
                      }
                    }}
                    onContextMenu={(e) => props.onOpenRowContextMenu(n, e)}
                  >
                    <div
                      data-col-idx={0}
                      class={
                        props.isCellFocused(`${n.id}:0`)
                          ? "board-card-title cell-focused"
                          : "board-card-title"
                      }
                    >
                      <div class="board-card-title-row">
                        <div style="flex: 1; min-width: 0">{props.renderEditableTitle(n)}</div>
                        <Show when={props.canQuickPropChange && props.isEditableProp && props.colNames.length > 1}>
                          <div class="popover-anchor board-card-move-anchor" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              class="board-card-move-btn"
                              title="Move card to another column"
                              aria-label="Move card to another column"
                              aria-haspopup="menu"
                              aria-expanded={isMoveMenuOpen(n.id) ? "true" : "false"}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (moveMenuNodeId() === n.id) {
                                  closeMoveMenu();
                                } else {
                                  setMoveMenuAnchorEl(e.currentTarget);
                                  setMoveMenuNodeId(n.id);
                                }
                              }}
                            >
                              ⇄
                            </button>
                            <Show when={isMoveMenuOpen(n.id)}>
                              {(() => {
                                const menuBody = (
                                  <div
                                    class="base-popover board-card-move-popover"
                                    style={
                                      isNarrowViewport()
                                        ? undefined
                                        : computeAnchoredPopoverStyle(moveMenuAnchorEl() ?? undefined, {
                                            minWidth: 170,
                                            maxHeight: 280,
                                            align: "right",
                                          })
                                    }
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <div class="popover-label">Move to column</div>
                                    <div class="popover-list">
                                      <For each={props.colNames}>
                                        {(targetCol) => {
                                          const isCurrent = () => targetCol === colName;
                                          const tColor = () => notionColorForValue(targetCol, props.groupColors);
                                          return (
                                            <button
                                              type="button"
                                              class={isCurrent() ? "popover-item active" : "popover-item"}
                                              onClick={() => {
                                                closeMoveMenu();
                                                if (isCurrent()) return;
                                                props.onQuickPropChange?.(
                                                  n,
                                                  props.groupKey,
                                                  groupValueForColumn(targetCol),
                                                );
                                              }}
                                            >
                                              <span class={`status-mini-dot ndot-${tColor()}`} />
                                              <span class="popover-item-label">{targetCol}</span>
                                              <Show when={isCurrent()}>
                                                <span class="popover-check">✓</span>
                                              </Show>
                                            </button>
                                          );
                                        }}
                                      </For>
                                    </div>
                                  </div>
                                );
                                return isNarrowViewport() ? (
                                  <MobileSheetPortal onClose={closeMoveMenu}>{menuBody}</MobileSheetPortal>
                                ) : (
                                  <Portal>{menuBody}</Portal>
                                );
                              })()}
                            </Show>
                          </div>
                        </Show>
                      </div>
                    </div>
                    <div class="card-props-wrap">
                      <For each={props.cardCols}>
                        {(col, idx) => (
                          <span
                            data-col-idx={idx() + 1}
                            class={
                              props.isCellFocused(`${n.id}:${idx() + 1}`)
                                ? "list-chip-slot cell-focused"
                                : "list-chip-slot"
                            }
                            onClick={() => props.onFocusCell(n.id, idx() + 1)}
                          >
                            {props.renderEditablePropChip(n, col, true)}
                          </span>
                        )}
                      </For>
                    </div>
                    <Show when={hasNotes() || stats().total > 0}>
                      <div class="trello-card-badges">
                        <Show when={hasNotes()}>
                          <span class="trello-badge" title="Has notes">
                            ≡
                          </span>
                        </Show>
                        <Show when={stats().total > 0}>
                          <span
                            class={stats().done === stats().total ? "trello-badge done" : "trello-badge"}
                            title={`${stats().done} of ${stats().total} checklist items done`}
                          >
                            ✓ {stats().done}/{stats().total}
                          </span>
                        </Show>
                      </div>
                    </Show>
                    <Show when={rowActions().length > 0}>
                      <div class="row-actions-strip card-row-actions" onClick={(e) => e.stopPropagation()}>
                        <For each={rowActions()}>
                          {(a) => (
                            <button
                              type="button"
                              class="row-action-btn"
                              title={a.description || `Run “${a.name}” on ${n.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                props.onRunRowAction?.(a, n);
                              }}
                            >
                              <Show when={rowActionNeedsIcon(a.name)}>
                                <span class="row-action-glyph"><IconPlay size={10} /></span>
                              </Show>
                              <span>{a.name}</span>
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                  );
                }}
              </For>
              <Show when={virtualColWindow().bottomPad > 0}>
                <div aria-hidden="true" style={`height: ${virtualColWindow().bottomPad}px`} />
              </Show>

              {/* Quick-Add directly inside this Board column */}
              <Show when={props.canQuickCreate}>
                <Show
                  when={isQuickAddingCol(colName)}
                  fallback={
                    <button
                      type="button"
                      class="board-add-btn"
                      onClick={() => {
                        props.onSetQuickAddCol(colName);
                        setQuickAddColText("");
                      }}
                    >
                      + Add {props.addLabel || "page"}
                    </button>
                  }
                >
                  <form
                    class="board-quick-form"
                    onSubmit={(e) => void submitQuickAdd(e, colName)}
                  >
                    <input
                      class="input compact"
                      ref={(el) => queueMicrotask(() => el.focus({ preventScroll: true }))}
                      autofocus
                      value={quickAddColText()}
                      onInput={(e) => setQuickAddColText(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          props.onSetQuickAddCol(null);
                          e.currentTarget.blur();
                          props.onRefocusCollection();
                        }
                      }}
                      onBlur={() => {
                        if (!quickAddColText().trim()) props.onSetQuickAddCol(null);
                      }}
                      placeholder={`New in ${colName}...`}
                    />
                  </form>
                </Show>
              </Show>
            </div>
          );
        }}
      </For>

      {/* Quick "+ Add group" column on Board when grouped by a local Select property */}
      <Show when={canEditLocalSelectGroup()}>
        <div class="board-col board-add-group-col">
          <Show
            when={addingBoardGroup()}
            fallback={
              <button
                type="button"
                class="board-add-btn"
                onClick={() => {
                  setAddingBoardGroup(true);
                  setNewBoardGroupText("");
                }}
              >
                + Add group
              </button>
            }
          >
            <form
              class="board-quick-form"
              onSubmit={(e) => {
                e.preventDefault();
                const clean = newBoardGroupText().trim().replace(/,/g, "");
                if (!clean) {
                  setAddingBoardGroup(false);
                  return;
                }
                props.onAddBoardGroup(props.groupKey, clean);
                setNewBoardGroupText("");
                setAddingBoardGroup(false);
                props.onRefocusCollection();
              }}
            >
              <input
                class="input compact"
                ref={(el) => queueMicrotask(() => el.focus())}
                value={newBoardGroupText()}
                onInput={(e) => setNewBoardGroupText(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    setAddingBoardGroup(false);
                    props.onRefocusCollection();
                  }
                }}
                onBlur={() => {
                  if (!newBoardGroupText().trim()) setAddingBoardGroup(false);
                }}
                placeholder="New group name..."
              />
            </form>
          </Show>
        </div>
      </Show>
    </div>
  );
}
