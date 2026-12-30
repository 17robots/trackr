import { createEffect, createMemo, createSignal, createUniqueId, For, onCleanup, onSettled, Show, type Element as SolidElement } from "solid-js";
import { Portal } from "@solidjs/web";
import { computeAnchoredPopoverStyle } from "../anchoredPopover";
import { isNarrowViewport } from "../app/mobile";
import { clearPinnedViewBodyIds, setPinnedViewBodyIds } from "../app/workspaceData";
import { isNodeBodyOmitted, resolveNodeBody } from "../app/nodeBodyStore";
import { MobileSheetPortal } from "../MobileSheetPortal";
import {
  displayWikilinkLabel,
  getNodeTitleSet,
  isMultiSelectField,
  tagColorForValue,
  parseWikilinkValue,
  type FormField,
  type TagColor,
  type PropValue,
  type TrackrNode,
} from "../api";
import { SelectPillLabel } from "../WikilinkText";
import { checklistStatsOf } from "../markdownHelpers";
import { resolveCardThumbnail } from "../pageCovers";
import { createKeySelector, createSetSelector, shallowArrayEqual } from "../reactive";
import { groupValueForColumn, UNASSIGNED_GROUP } from "../collectionEngine";
import { BLOCK_DRAG_TYPE, isDragLeavingElement, readDraggedNodeIds } from "../dragTransfer";
import type { Automation } from "../automations/model";
import { virtualSliceWindow } from "./collectionHelpers";
import { createElementScrollWindow } from "./tableVirtualization";
import { rowActionNeedsIcon } from "./rowActions";
import { IconPlay } from "../Icons";

const VIRTUAL_BOARD_COL_MIN = 80;
const SWIMLANE_CELL_PAGE_SIZE = 24;
const BOARD_COL_DRAG_TYPE = "application/x-trackr-board-col";
const BOARD_HYDRATE_PER_COL = 24;
const BOARD_HYDRATE_MAX_TOTAL = 60;

export interface BoardViewProps {
  colNames: string[];
  colMap: Map<string, TrackrNode[]>;
  groupKey: string;
  isEditableProp: boolean;
  groupRawValues?: Map<string, PropValue>;
  choices: string[];
  cardCols: string[];
  nodes: TrackrNode[];
  allNodes?: TrackrNode[];
  blobBaseUrl?: string;
  colorColumns?: boolean;
  showCover?: boolean;
  locked?: boolean;
  onReorderBoardCol?: (sourceCol: string, targetCol: string) => void;
  onHydrateNode?: (nodeId: number) => void;
  onOpenWikilink?: (targetTitle: string, inNewTab?: boolean) => void;
  addLabel?: string;
  groupField: FormField | undefined;
  groupColors: Record<string, TagColor> | undefined;
  canEditGroupOptions: boolean;
  canQuickPropChange: boolean;
  canQuickCreate: boolean;
  quickAddCol: string | null;
  selectedIdSet?: Set<number>;
  onToggleSelect?: (id: number, shiftKey?: boolean) => void;
  focusedNodeId?: number | null;
  isRowFocused: (id: number) => boolean;
  isCellFocused: (key: string) => boolean;
  onSetQuickAddCol: (col: string | null) => void;
  onQuickPropChange?: (node: TrackrNode, key: string, value: PropValue) => void;
  onQuickPropsChange?: (node: TrackrNode, patch: Record<string, PropValue>) => void;
  onBatchUpdateProps?: (
    updates: Array<{ node: TrackrNode; patch: Record<string, PropValue> }>,
    label?: string,
  ) => void;
  swimlaneBy?: string;
  swimlaneFieldOptions?: string[];
  onChangeSwimlaneBy?: (field: string) => void;
  wipLimits?: Record<string, number>;
  onSetWipLimit?: (colName: string, limit: number | null) => void;
  readFieldValue?: (node: TrackrNode, col: string) => string;
  onQuickCreateInCol: (
    colName: string,
    title: string,
    extraProps?: Record<string, PropValue>,
  ) => Promise<void> | void;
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
  const [editingWipCol, setEditingWipCol] = createSignal<string | null>(null);
  const [wipDraft, setWipDraft] = createSignal("");
  const [collapsedLanes, setCollapsedLanes] = createSignal<Set<string>>(new Set());
  const [dragOverCell, setDragOverCell] = createSignal<string | null>(null);
  const [draggingColName, setDraggingColName] = createSignal<string | null>(null);
  const [dragOverHeaderCol, setDragOverHeaderCol] = createSignal<string | null>(null);
  const [quickAddLaneCell, setQuickAddLaneCell] = createSignal<string | null>(null);
  const [quickAddLaneText, setQuickAddLaneText] = createSignal("");
  const [swimlaneCellLimits, setSwimlaneCellLimits] = createSignal<Record<string, number>>({});

  const isNodeDragging = createKeySelector(draggingNodeId);
  const EMPTY_BOARD_SELECTED = new Set<number>();
  const isRowSelected = createSetSelector(() => props.selectedIdSet ?? EMPTY_BOARD_SELECTED);
  const isColDragOver = createKeySelector(dragOverCol);
  const isQuickAddingCol = createKeySelector(() => props.quickAddCol);

  // Hydrate a bounded window of visible board cards (up to 24/column, 60 total) and pin them
  // in the active-view LRU set so cold-body eviction never triggers an eviction->refetch storm.
  const pinScope = `board:${createUniqueId()}`;
  onCleanup(() => clearPinnedViewBodyIds(pinScope));
  createEffect(
    () => {
      const visibleIds: number[] = [];
      const fetchIds: number[] = [];
      for (const colName of props.colNames) {
        if (visibleIds.length >= BOARD_HYDRATE_MAX_TOTAL) break;
        const colNodes = props.colMap.get(colName) ?? [];
        const limit = Math.min(colNodes.length, BOARD_HYDRATE_PER_COL);
        for (let i = 0; i < limit && visibleIds.length < BOARD_HYDRATE_MAX_TOTAL; i++) {
          const n = colNodes[i];
          visibleIds.push(n.id);
          if (isNodeBodyOmitted(n)) fetchIds.push(n.id);
        }
      }
      return { visibleIds, fetchIds };
    },
    ({ visibleIds, fetchIds }) => {
      setPinnedViewBodyIds(pinScope, visibleIds);
      if (!props.onHydrateNode || fetchIds.length === 0) return;
      for (const id of fetchIds) props.onHydrateNode(id);
    },
  );

  function resolveTargetColValue(colName: string): PropValue {
    if (colName === UNASSIGNED_GROUP) return "";
    const raw = props.groupRawValues?.get(colName);
    if (raw !== undefined) return raw;
    return groupValueForColumn(colName);
  }

  function coverPosStyleFor(n: TrackrNode): string | undefined {
    const raw = n.props._cover_pos;
    if (raw === undefined || raw === null || raw === "") return undefined;
    const num = Number(raw);
    if (Number.isFinite(num)) return `50% ${Math.max(0, Math.min(100, num))}%`;
    return undefined;
  }

  const activeSwimlane = () => {
    const sw = (props.swimlaneBy || "").trim();
    return sw && sw !== props.groupKey ? sw : "";
  };

  function swimlaneValueOf(n: TrackrNode, field: string): string {
    const raw = props.readFieldValue
      ? props.readFieldValue(n, field)
      : String(n.props[field] ?? "");
    const trimmed = raw.trim();
    return trimmed || UNASSIGNED_GROUP;
  }

  const EMPTY_BOARD_NODES: TrackrNode[] = [];

  const swimlaneData = createMemo(() => {
    const sw = activeSwimlane();
    const laneColMap = new Map<string, Map<string, TrackrNode[]>>();
    const laneCounts = new Map<string, number>();
    if (!sw) return { names: [] as string[], laneCounts, laneColMap };
    for (const colName of props.colNames) {
      const colNodes = props.colMap.get(colName);
      if (!colNodes) continue;
      for (let i = 0; i < colNodes.length; i++) {
        const n = colNodes[i];
        const lane = swimlaneValueOf(n, sw);
        laneCounts.set(lane, (laneCounts.get(lane) ?? 0) + 1);
        let colBucket = laneColMap.get(lane);
        if (!colBucket) {
          colBucket = new Map<string, TrackrNode[]>();
          laneColMap.set(lane, colBucket);
        }
        let cellList = colBucket.get(colName);
        if (!cellList) {
          cellList = [];
          colBucket.set(colName, cellList);
        }
        cellList.push(n);
      }
    }
    const names = Array.from(laneCounts.keys()).sort((a, b) => {
      if (a === UNASSIGNED_GROUP) return 1;
      if (b === UNASSIGNED_GROUP) return -1;
      return a.localeCompare(b, undefined, { sensitivity: "base" });
    });
    return { names, laneCounts, laneColMap };
  });

  const swimlaneNames = createMemo(() => swimlaneData().names, {
    equals: shallowArrayEqual,
  });

  const swimlaneCardCols = createMemo(
    () => props.cardCols.filter((c) => c !== activeSwimlane()),
    { equals: shallowArrayEqual },
  );

  function toggleLaneCollapsed(lane: string) {
    setCollapsedLanes((prev) => {
      const next = new Set(prev);
      if (next.has(lane)) next.delete(lane);
      else next.add(lane);
      return next;
    });
  }

  function wipLimitOf(colName: string): number {
    const raw = props.wipLimits?.[colName];
    return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
  }

  function commitWipDraft(colName: string) {
    const raw = wipDraft().trim();
    setEditingWipCol(null);
    if (!props.onSetWipLimit) return;
    if (!raw || raw === "0") {
      props.onSetWipLimit(colName, null);
      return;
    }
    const n = Math.floor(Number(raw));
    if (Number.isFinite(n) && n > 0) {
      props.onSetWipLimit(colName, Math.min(999, n));
    }
  }

  function renderWipCountBadge(colName: string, count: number) {
    const limit = () => wipLimitOf(colName);
    const over = () => limit() > 0 && count > limit();
    return (
      <Show
        when={editingWipCol() === colName}
        fallback={
          <button
            type="button"
            class={
              over()
                ? "base-count board-wip-btn wip-over"
                : limit() > 0
                  ? "base-count board-wip-btn wip-set"
                  : "base-count board-wip-btn"
            }
            title={
              props.onSetWipLimit
                ? limit() > 0
                  ? `${count} of ${limit()} WIP limit · click to edit`
                  : `${count} items · click to set WIP limit`
                : `${count} items`
            }
            onClick={(e) => {
              e.stopPropagation();
              if (!props.onSetWipLimit) return;
              setEditingWipCol(colName);
              setWipDraft(limit() > 0 ? String(limit()) : "");
            }}
          >
            {limit() > 0 ? `${count}/${limit()}` : count}
          </button>
        }
      >
        <form
          class="board-wip-form"
          onClick={(e) => e.stopPropagation()}
          onSubmit={(e) => {
            e.preventDefault();
            commitWipDraft(colName);
          }}
        >
          <input
            type="number"
            min="0"
            max="999"
            class="input compact board-wip-input"
            ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
            value={wipDraft()}
            onInput={(e) => setWipDraft(e.currentTarget.value)}
            onBlur={() => commitWipDraft(colName)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setEditingWipCol(null);
              }
            }}
            placeholder="WIP"
          />
        </form>
      </Show>
    );
  }

  function dropIdsIntoCell(e: DragEvent, colName: string, laneName?: string) {
    if (e.dataTransfer?.types.includes(BLOCK_DRAG_TYPE)) return;
    e.preventDefault();
    setDragOverCol(null);
    setDragOverCell(null);
    let ids = readDraggedNodeIds(e);
    if (ids.length === 0) {
      const rawId = e.dataTransfer?.getData("text/plain") || String(draggingNodeId() ?? "");
      ids = Number(rawId) > 0 ? [Number(rawId)] : [];
    }
    setDraggingNodeId(null);
    if (ids.length === 0 || (!props.onQuickPropChange && !props.onQuickPropsChange && !props.onBatchUpdateProps)) return;
    const nextColVal = resolveTargetColValue(colName);
    const sw = activeSwimlane();
    const nextLaneVal = laneName !== undefined ? groupValueForColumn(laneName) : undefined;
    const updates: Array<{ node: TrackrNode; patch: Record<string, PropValue> }> = [];
    for (const id of ids) {
      const moved = props.nodes.find((x) => x.id === id);
      if (!moved) continue;
      const patch: Record<string, PropValue> = {};
      if (props.isEditableProp && String(moved.props[props.groupKey] ?? "") !== String(nextColVal)) {
        patch[props.groupKey] = nextColVal;
      }
      if (sw && nextLaneVal !== undefined && String(moved.props[sw] ?? "") !== nextLaneVal) {
        patch[sw] = nextLaneVal;
      }
      if (Object.keys(patch).length === 0) continue;
      updates.push({ node: moved, patch });
    }
    if (updates.length === 0) return;
    if (updates.length > 1 && props.onBatchUpdateProps) {
      props.onBatchUpdateProps(updates, `Move ${updates.length} cards to ${colName}`);
      return;
    }
    for (const { node: moved, patch } of updates) {
      if (props.onQuickPropsChange) {
        props.onQuickPropsChange(moved, patch);
      } else if (props.onQuickPropChange) {
        for (const [k, v] of Object.entries(patch)) {
          props.onQuickPropChange(moved, k, v);
        }
      }
    }
  }

  function renderBoardCard(n: TrackrNode, colName: string, colsToShow: string[]) {
    const stats = createMemo(() => checklistStatsOf(resolveNodeBody(n)));
    const hasNotes = () => !isNodeBodyOmitted(n) && resolveNodeBody(n).trim().length > 0;
    const cover = createMemo(() => (props.showCover ? resolveCardThumbnail(n, props.blobBaseUrl) : null));
    const coverPos = () => coverPosStyleFor(n);
    const rowActions = createMemo(() =>
      props.onRunRowAction ? (props.rowActionsForNode?.(n) ?? []) : [],
    );
    return (
      <div
        data-item-id={n.id}
        class={[
          "board-card",
          cover() ? "has-cover" : "",
          isNodeDragging(n.id) ? "dragging" : "",
          isRowSelected(n.id) ? "row-selected" : "",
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
          setDragOverCell(null);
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
        <Show when={cover()}>
          {(cov) => (
            <div
              class="board-card-cover"
              style={
                cov().kind === "gradient"
                  ? { background: (cov() as { kind: "gradient"; css: string }).css }
                  : undefined
              }
            >
              <Show when={cov().kind === "image"}>
                <img
                  class="board-card-cover-img"
                  src={(cov() as { kind: "image"; url: string }).url}
                  style={coverPos() ? { "object-position": coverPos() } : undefined}
                  alt=""
                  loading="lazy"
                  decoding="async"
                />
              </Show>
            </div>
          )}
        </Show>
        <div
          data-col-idx={0}
          class={
            props.isCellFocused(`${n.id}:0`)
              ? "board-card-title cell-focused"
              : "board-card-title"
          }
        >
          <div class="board-card-title-row">
            <Show when={props.onToggleSelect || props.selectedIdSet !== undefined}>
              <input
                type="checkbox"
                class={
                  isRowSelected(n.id)
                    ? "row-check-box board-card-check visible"
                    : "row-check-box board-card-check"
                }
                aria-label={`Select ${n.title || "card"}`}
                checked={isRowSelected(n.id)}
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  if (props.onToggleSelect) {
                    props.onToggleSelect(n.id, e.shiftKey);
                  } else {
                    props.onFocusRow(n.id);
                    const root = e.currentTarget.closest(".base-wrap");
                    root?.dispatchEvent(
                      new KeyboardEvent("keydown", {
                        key: "x",
                        shiftKey: e.shiftKey,
                        bubbles: true,
                        cancelable: true,
                      }),
                    );
                  }
                }}
                onChange={() => {}}
              />
            </Show>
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
                              const tColor = () => tagColorForValue(targetCol, props.groupColors);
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
                                      resolveTargetColValue(targetCol),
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
        <Show when={colsToShow.length > 0}>
          <div class="card-props-wrap">
            <For each={colsToShow}>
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
        </Show>
        <Show when={hasNotes() || stats().total > 0}>
          <div class="board-card-badges">
            <Show when={hasNotes()}>
              <span class="board-card-badge" title="Has notes">
                ≡
              </span>
            </Show>
            <Show when={stats().total > 0}>
              <span
                class={stats().done === stats().total ? "board-card-badge done" : "board-card-badge"}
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
  }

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
    <div class="board-shell">
      <Show when={props.onChangeSwimlaneBy && (props.swimlaneFieldOptions?.length ?? 0) > 0}>
        <div class="board-controls-bar" onPointerDown={(e) => e.stopPropagation()}>
          <label class="board-swimlane-select-wrap" title="Group rows horizontally into swimlanes">
            <span class="muted">Swimlanes</span>
            <select
              class="input compact"
              value={activeSwimlane()}
              onChange={(e) => props.onChangeSwimlaneBy?.(e.currentTarget.value)}
            >
              <option value="">None</option>
              <For each={(props.swimlaneFieldOptions ?? []).filter((f) => f !== props.groupKey)}>
                {(f) => <option value={f}>{f}</option>}
              </For>
            </select>
          </label>
        </div>
      </Show>

    <Show
      when={!activeSwimlane()}
      fallback={
        <div class="board-swimlanes-wrap">
          <div
            class="board-swimlane-colheads"
            style={{
              "grid-template-columns": `repeat(${Math.max(1, props.colNames.length)}, minmax(220px, 1fr))`,
            }}
          >
            <For each={props.colNames}>
              {(colName) => {
                const count = () => (props.colMap.get(colName) ?? []).length;
                const colColor = () => tagColorForValue(colName, props.groupColors);
                const over = () => wipLimitOf(colName) > 0 && count() > wipLimitOf(colName);
                return (
                  <div class={over() ? "board-swimlane-colhead wip-exceeded" : "board-swimlane-colhead"}>
                    <span class={`npill npill-${colColor()}`}>
                      <span class={`status-mini-dot ndot-${colColor()}`} />
                      <SelectPillLabel
                        value={colName}
                        allNodes={props.allNodes}
                        onOpenWikilink={props.onOpenWikilink}
                      />
                    </span>
                    {renderWipCountBadge(colName, count())}
                  </div>
                );
              }}
            </For>
          </div>
          <For each={swimlaneNames()}>
            {(laneName) => {
              const isCollapsed = () => collapsedLanes().has(laneName);
              const laneColor = () => tagColorForValue(laneName);
              const laneCount = () => swimlaneData().laneCounts.get(laneName) ?? 0;
              return (
                <div class="board-swimlane-row">
                  <button
                    type="button"
                    class="board-swimlane-head"
                    onClick={() => toggleLaneCollapsed(laneName)}
                  >
                    <span>{isCollapsed() ? "▸" : "▾"}</span>
                    <span class={`status-mini-dot ndot-${laneColor()}`} />
                    <strong>{displayWikilinkLabel(laneName)}</strong>
                    <span class="base-count">{laneCount()}</span>
                  </button>
                  <Show when={!isCollapsed()}>
                    <div
                      class="board-swimlane-cells"
                      style={{
                        "grid-template-columns": `repeat(${Math.max(1, props.colNames.length)}, minmax(220px, 1fr))`,
                      }}
                    >
                      <For each={props.colNames}>
                        {(colName) => {
                          const cellKey = () => `${laneName}::${colName}`;
                          const cellItems = () =>
                            swimlaneData().laneColMap.get(laneName)?.get(colName) ?? EMPTY_BOARD_NODES;
                          const visibleCellItems = createMemo(() => {
                            const all = cellItems();
                            const baseLimit = swimlaneCellLimits()[cellKey()] ?? SWIMLANE_CELL_PAGE_SIZE;
                            if (all.length <= baseLimit) return all;
                            const fid = props.focusedNodeId;
                            const focusIdx =
                              fid !== undefined
                                ? fid !== null
                                  ? all.findIndex((n) => n.id === fid)
                                  : -1
                                : all.findIndex((n) => props.isRowFocused(n.id));
                            const effLimit =
                              focusIdx >= baseLimit ? Math.min(all.length, focusIdx + 4) : baseLimit;
                            return all.slice(0, effLimit);
                          });
                          const hiddenCellCount = () =>
                            Math.max(0, cellItems().length - visibleCellItems().length);
                          const over = () =>
                            wipLimitOf(colName) > 0 &&
                            (props.colMap.get(colName) ?? []).length > wipLimitOf(colName);
                          return (
                            <div
                              class={[
                                "board-swimlane-cell",
                                dragOverCell() === cellKey() ? "drag-over" : "",
                                over() ? "wip-exceeded" : "",
                              ]
                                .filter(Boolean)
                                .join(" ")}
                              onDragOver={(e) => {
                                if (e.dataTransfer?.types.includes(BLOCK_DRAG_TYPE)) return;
                                if (!props.canQuickPropChange) return;
                                e.preventDefault();
                                if (dragOverCell() !== cellKey()) setDragOverCell(cellKey());
                              }}
                              onDragLeave={(e) => {
                                if (isDragLeavingElement(e)) setDragOverCell(null);
                              }}
                              onDrop={(e) => dropIdsIntoCell(e, colName, laneName)}
                            >
                              <For each={visibleCellItems()}>
                                {(n) =>
                                  renderBoardCard(
                                    n,
                                    colName,
                                    swimlaneCardCols(),
                                  )
                                }
                              </For>
                              <Show when={hiddenCellCount() > 0}>
                                <div class="board-swimlane-more-row" onClick={(e) => e.stopPropagation()}>
                                  <button
                                    type="button"
                                    class="board-swimlane-more-btn"
                                    onClick={() => {
                                      const k = cellKey();
                                      setSwimlaneCellLimits((prev) => ({
                                        ...prev,
                                        [k]: (prev[k] ?? SWIMLANE_CELL_PAGE_SIZE) + SWIMLANE_CELL_PAGE_SIZE,
                                      }));
                                    }}
                                  >
                                    Show {Math.min(SWIMLANE_CELL_PAGE_SIZE, hiddenCellCount())} more ({hiddenCellCount()} left)
                                  </button>
                                  <Show when={hiddenCellCount() > SWIMLANE_CELL_PAGE_SIZE}>
                                    <button
                                      type="button"
                                      class="board-swimlane-more-btn"
                                      onClick={() => {
                                        const k = cellKey();
                                        setSwimlaneCellLimits((prev) => ({
                                          ...prev,
                                          [k]: cellItems().length,
                                        }));
                                      }}
                                    >
                                      All
                                    </button>
                                  </Show>
                                </div>
                              </Show>
                              <Show when={props.canQuickCreate}>
                                <Show
                                  when={quickAddLaneCell() === cellKey()}
                                  fallback={
                                    <button
                                      type="button"
                                      class="board-add-btn board-swimlane-add-btn"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setQuickAddLaneCell(cellKey());
                                        setQuickAddLaneText("");
                                      }}
                                    >
                                      + Add
                                    </button>
                                  }
                                >
                                  <form
                                    class="board-quick-form"
                                    onSubmit={(e) => {
                                      e.preventDefault();
                                      const title = quickAddLaneText().trim();
                                      if (!title) {
                                        setQuickAddLaneCell(null);
                                        return;
                                      }
                                      const swField = activeSwimlane();
                                      const extra: Record<string, PropValue> = {};
                                      if (swField && laneName !== UNASSIGNED_GROUP) {
                                        extra[swField] = laneName;
                                      }
                                      setQuickAddLaneText("");
                                      setQuickAddLaneCell(null);
                                      void props.onQuickCreateInCol(colName, title, extra);
                                    }}
                                  >
                                    <input
                                      class="input compact"
                                      ref={(el) => queueMicrotask(() => el.focus({ preventScroll: true }))}
                                      value={quickAddLaneText()}
                                      onInput={(e) => setQuickAddLaneText(e.currentTarget.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Escape") {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          setQuickAddLaneCell(null);
                                        }
                                      }}
                                      onBlur={() => {
                                        if (!quickAddLaneText().trim()) setQuickAddLaneCell(null);
                                      }}
                                      placeholder={`New in ${colName}…`}
                                    />
                                  </form>
                                </Show>
                              </Show>
                            </div>
                          );
                        }}
                      </For>
                    </div>
                  </Show>
                </div>
              );
            }}
          </For>
        </div>
      }
    >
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
          const colColor = () => tagColorForValue(colName, props.groupColors);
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
              const fid = props.focusedNodeId;
              const focusIdx =
                fid !== undefined
                  ? fid !== null
                    ? list.findIndex((n) => n.id === fid)
                    : -1
                  : list.findIndex((n) => props.isRowFocused(n.id));
              return virtualSliceWindow(
                list,
                colScroll.viewportHeight(),
                colScroll.scrollTop(),
                focusIdx,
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

          const wipLimit = () => wipLimitOf(colName);
          const wipExceeded = () => wipLimit() > 0 && items().length > wipLimit();
          const canReorderCols = () => !props.locked && Boolean(props.onReorderBoardCol);
          return (
            <div
              ref={(el) => colScroll.setEl(el)}
              class={[
                "board-col",
                props.colorColumns ? `board-col-tinted board-col-tint-${colColor()}` : "",
                isColDragOver(colName) ? "drag-over" : "",
                dragOverHeaderCol() === colName ? "col-drop-target" : "",
                draggingColName() === colName ? "col-dragging" : "",
                wipExceeded() ? "wip-exceeded" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onDragOver={(e) => {
                if (e.dataTransfer?.types.includes(BLOCK_DRAG_TYPE)) return;
                if (draggingColName() && canReorderCols()) {
                  if (draggingColName() !== colName) {
                    e.preventDefault();
                    if (dragOverHeaderCol() !== colName) setDragOverHeaderCol(colName);
                  }
                  return;
                }
                if (!canDrop()) return;
                e.preventDefault();
                if (dragOverCol() !== colName) setDragOverCol(colName);
              }}
              onDragLeave={(e) => {
                if (isDragLeavingElement(e)) {
                  setDragOverCol(null);
                  if (dragOverHeaderCol() === colName) setDragOverHeaderCol(null);
                }
              }}
              onDrop={(e) => {
                if (e.dataTransfer?.types.includes(BLOCK_DRAG_TYPE)) return;
                const srcCol =
                  draggingColName() || e.dataTransfer?.getData(BOARD_COL_DRAG_TYPE) || "";
                if (srcCol && canReorderCols()) {
                  e.preventDefault();
                  setDraggingColName(null);
                  setDragOverHeaderCol(null);
                  if (srcCol !== colName) props.onReorderBoardCol?.(srcCol, colName);
                  return;
                }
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
                if (ids.length === 0 || (!onChange && !props.onBatchUpdateProps) || !props.isEditableProp) return;
                const nextValue = resolveTargetColValue(colName);
                const updates: Array<{ node: TrackrNode; patch: Record<string, PropValue> }> = [];
                for (const id of ids) {
                  const moved = props.nodes.find((x) => x.id === id);
                  if (!moved || String(moved.props[props.groupKey] ?? "") === String(nextValue)) continue;
                  updates.push({ node: moved, patch: { [props.groupKey]: nextValue } });
                }
                if (updates.length === 0) return;
                if (updates.length > 1 && props.onBatchUpdateProps) {
                  props.onBatchUpdateProps(updates, `Move ${updates.length} cards to ${colName}`);
                  return;
                }
                for (const { node: moved } of updates) {
                  onChange?.(moved, props.groupKey, nextValue);
                }
              }}
            >
              <div
                class={canReorderCols() ? "board-col-head draggable-col-head" : "board-col-head"}
                draggable={canReorderCols() ? "true" : "false"}
                title={canReorderCols() ? "Drag header to reorder column" : undefined}
                onDragStart={(e) => {
                  if (!canReorderCols()) return;
                  e.stopPropagation();
                  setDraggingColName(colName);
                  e.dataTransfer?.setData(BOARD_COL_DRAG_TYPE, colName);
                  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                }}
                onDragEnd={() => {
                  setDraggingColName(null);
                  setDragOverHeaderCol(null);
                }}
              >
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
                {renderWipCountBadge(colName, items().length)}
              </div>

              <Show when={virtualColWindow().topPad > 0}>
                <div aria-hidden="true" style={`height: ${virtualColWindow().topPad}px`} />
              </Show>
              <For each={virtualColWindow().items}>
                {(n) => renderBoardCard(n, colName, props.cardCols)}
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
    </Show>
    </div>
  );
}
