import { createMemo, createSignal, For, onCleanup, Show, untrack, type Accessor } from "solid-js";
import type { JSX } from "@solidjs/web";
import { parseFlatDcf, type PageBlock } from "../api";
import {
  activeNodeDrag,
  activeProseDrag,
  BLOCK_DRAG_TYPE,
  clearNodeDrag,
  clearProseDrag,
  readDraggedNodeIds,
  readDraggedProseLine,
  registerLayoutDropHandler,
  startLayoutPointerDrag,
  type LayoutDragPayload,
} from "../dragTransfer";
import type { DropZone } from "../gridLayout";
import { isPageTile, pageTileTargetId } from "../pageTile";
import { createKeySelector } from "../reactive";
import { IconGripVertical } from "../Icons";
import type { BlockSurfaceProps } from "./blockSurface";

/** One column of a block row: its width out of 12 and its stack of item ids (a text cell's is negative, see docEmbeds BodyRow). */
export interface RowColumnSpec {
  w: number;
  ids: number[];
}

/** What a row does when blocks are dropped on it or its gutters are dragged. */
export interface RowOps {
  dropOnBlock: (srcId: number, targetId: number, zone: DropZone) => void;
  dropAtColumnEnd: (srcId: number, colIdx: number) => void;
  /** Drops a plain-text block (0-based body line, optional folded/selected `srcEndLine`) onto an edge of a block or text cell. */
  dropProseOnBlock?: (srcLine: number, targetId: number, zone: DropZone, srcEndLine?: number) => void;
  /** Drops a plain-text block (0-based body line, optional folded/selected `srcEndLine`) at the bottom of column `colIdx`. */
  dropProseAtColumnEnd?: (srcLine: number, colIdx: number, srcEndLine?: number) => void;
  /** Sets the widths of columns colIdx and colIdx + 1. */
  resize: (colIdx: number, leftW: number, rightW: number) => void;
  equalize: () => void;
  /** Draws text cell `id` (a negative item id); text cells drag and drop like blocks. */
  renderText?: (id: number) => JSX.Element;
}

// Block rows and their drag and drop on a text page: the drag and drop-hint
// state, the gutter grip, and a row's columns with their drop targets (block
// edges, column tails) and the dividers that resize them. Node drags from
// collections onto blocks are handled here too.
export function createCanvasDragDrop(deps: CanvasDragDropDeps) {
  const { props, blocksByIdMap, isBlockFocused, setFocusedBlockId, renderBlockInner } = deps;

  const [draggingBlockId, setDraggingBlockId] = createSignal<number | null>(null);
  const [dropHint, setDropHint] = createSignal<{ targetId: number; zone: DropZone } | null>(null);
  const [nodeDropBlockId, setNodeDropBlockId] = createSignal<number | null>(null);
  // The column whose empty tail a drag is over, by its first block.
  const [colTailHint, setColTailHint] = createSignal<number | null>(null);

  // Live column widths while a divider is dragged, keyed by each column's first block.
  const [widthOverrides, setWidthOverrides] = createSignal<Record<number, number>>({});
  const [resizingPairKey, setResizingPairKey] = createSignal<number | null>(null);
  const isBlockDragging = createKeySelector(draggingBlockId);

  function clearDragState() {
    setDraggingBlockId(null);
    setDropHint(null);
    setColTailHint(null);
  }

  let cleanupColResize: (() => void) | null = null;
  onCleanup(() => {
    cleanupColResize?.();
    cleanupColResize = null;
  });

  function startColResize(
    ev: PointerEvent,
    rowEl: HTMLElement | null,
    left: RowColumnSpec,
    right: RowColumnSpec,
    commit: (leftW: number, rightW: number) => void,
  ) {
    if (!props.editMode || ev.button !== 0 || !rowEl || !left.ids[0] || !right.ids[0]) return;
    ev.preventDefault();
    cleanupColResize?.();
    const startX = ev.clientX;
    const rowWidth = Math.max(200, rowEl.getBoundingClientRect().width);
    const unitPx = rowWidth / 12;
    const origLeft = Math.max(2, left.w);
    const origRight = Math.max(2, right.w);
    const pairSum = origLeft + origRight;
    const leftKey = left.ids[0];
    const rightKey = right.ids[0];
    setResizingPairKey(leftKey);
    setWidthOverrides({ [leftKey]: origLeft, [rightKey]: origRight });

    const onMove = (e: PointerEvent) => {
      const deltaUnits = Math.round((e.clientX - startX) / unitPx);
      const nextLeft = Math.max(2, Math.min(pairSum - 2, origLeft + deltaUnits));
      setWidthOverrides({ [leftKey]: nextLeft, [rightKey]: pairSum - nextLeft });
    };

    const detach = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setResizingPairKey(null);
      cleanupColResize = null;
    };

    const onUp = () => {
      detach();
      const ov = widthOverrides();
      setWidthOverrides({});
      const finalLeft = ov[leftKey];
      const finalRight = ov[rightKey];
      if (
        finalLeft !== undefined &&
        finalRight !== undefined &&
        (finalLeft !== origLeft || finalRight !== origRight)
      ) {
        commit(finalLeft, finalRight);
      }
    };

    cleanupColResize = detach;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function widthForCol(col: RowColumnSpec): number {
    const first = col.ids[0];
    if (first === undefined) return 12;
    const ov = widthOverrides()[first];
    return ov !== undefined ? ov : Math.max(1, col.w);
  }

  function blockDragLabel(blockId: number): string {
    if (blockId < 0) return "Text";
    const blk = blocksByIdMap().get(blockId);
    if (!blk) return "Block";
    const cfg = parseFlatDcf(blk.config_dcf);
    const title = (cfg.title || cfg.label || "").trim();
    if (title) return title;
    return blk.kind === "collection" ? "Collection" : blk.kind;
  }

  function beginBlockDrag(blockId: number, e: DragEvent) {
    setDraggingBlockId(blockId);
    e.dataTransfer?.setData(BLOCK_DRAG_TYPE, String(blockId));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  }

  function beginBlockPointerDrag(blockId: number, e: PointerEvent, label?: string) {
    if (!props.editMode) return;
    startLayoutPointerDrag(
      e,
      { kind: "block", blockId, label: label ?? blockDragLabel(blockId) },
      {
        onStart: () => setDraggingBlockId(blockId),
        onEnd: () => clearDragState(),
      },
    );
  }

  function renderGutterGrip(blockId: number) {
    return (
      <Show when={props.editMode}>
        <span
          class="notion-gutter-grip"
          title="Drag to move or drop beside another block for columns"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onPointerDown={(e) => beginBlockPointerDrag(blockId, e)}
          onDragStart={(e) => beginBlockDrag(blockId, e)}
          onDragEnd={() => clearDragState()}
        >
          <IconGripVertical size={14} />
        </span>
      </Show>
    );
  }

  // Node drags (rows picked up in a collection) onto a collection block or a page tile.
  function nodeDropTarget(blockId: number): PageBlock | null {
    const nd = activeNodeDrag();
    const blk = blocksByIdMap().get(blockId);
    if (!nd || nd.nodeIds.length === 0 || draggingBlockId() !== null || !blk) return null;
    if (blk.kind === "collection" && nd.sourceBlockId !== blockId) {
      return props.onDropNodesToCollectionBlock ? blk : null;
    }
    return isPageTile(blk) && props.onDropNodesOnPage ? blk : null;
  }

  /** A row of 1 to 4 columns, each a stack of blocks, with its drop zones and dividers. */
  function renderRow(columns: Accessor<RowColumnSpec[]>, ops: RowOps): JSX.Element {
    let rowEl: HTMLDivElement | undefined;
    const colKeys = createMemo(() => columns().map((c) => c.ids[0] ?? 0));
    // A fifth column can't be made, unless the dragged block is a column of its own here.
    const canSplitRow = (srcId: number | null = draggingBlockId()) => {
      const r = columns();
      if (r.length < 4) return true;
      return srcId !== null && r.some((col) => col.ids.length === 1 && col.ids[0] === srcId);
    };
    const hasProseDrag = () => activeProseDrag() !== null && Boolean(ops.dropProseOnBlock);

    const resolveRowPointerTarget = (payload: LayoutDragPayload, x: number, y: number) => {
      if (!rowEl || !props.editMode) return null;
      const rr = rowEl.getBoundingClientRect();
      if (x < rr.left - 16 || x > rr.right + 16 || y < rr.top - 6 || y > rr.bottom + 6) return null;
      const srcId = payload.kind === "block" ? payload.blockId : null;
      const blockEls = rowEl.querySelectorAll<HTMLElement>(":scope > .notion-col > .notion-block[data-block-id]");
      for (const el of Array.from(blockEls)) {
        const rect = el.getBoundingClientRect();
        if (x >= rect.left - 12 && x <= rect.right + 12 && y >= rect.top - 4 && y <= rect.bottom + 4) {
          const blockId = Number(el.dataset.blockId);
          if (!Number.isFinite(blockId) || blockId === 0) continue;
          if (srcId !== null && srcId === blockId) return { kind: "self" as const };
          if (payload.kind === "prose" && !ops.dropProseOnBlock) return null;
          const relX = (x - rect.left) / Math.max(1, rect.width);
          const relY = (y - rect.top) / Math.max(1, rect.height);
          const split = canSplitRow(srcId);
          let zone: DropZone;
          if (split && relX < 0.22) zone = "left";
          else if (split && relX > 0.78) zone = "right";
          else if (relY < 0.5) zone = "above";
          else zone = "below";
          return { kind: "block" as const, blockId, zone };
        }
      }
      if (columns().length > 1) {
        if (payload.kind === "prose" && !ops.dropProseAtColumnEnd) return null;
        const colEls = rowEl.querySelectorAll<HTMLElement>(":scope > .notion-col[data-col-idx]");
        for (const colEl of Array.from(colEls)) {
          const rect = colEl.getBoundingClientRect();
          if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
            const c = Number(colEl.dataset.colIdx);
            const colKey = colKeys()[c];
            if (Number.isInteger(c) && colKey !== undefined) {
              return { kind: "tail" as const, colIdx: c, colKey };
            }
          }
        }
      }
      return null;
    };

    const unregisterRowDrop = registerLayoutDropHandler({
      priority: "row",
      onMove(payload, x, y) {
        const hit = resolveRowPointerTarget(payload, x, y);
        if (!hit) return false;
        if (hit.kind === "self") {
          setDropHint(null);
          setColTailHint(null);
          return true;
        }
        if (hit.kind === "block") {
          setColTailHint(null);
          const cur = dropHint();
          if (!cur || cur.targetId !== hit.blockId || cur.zone !== hit.zone) {
            setDropHint({ targetId: hit.blockId, zone: hit.zone });
          }
          return true;
        }
        setDropHint(null);
        if (colTailHint() !== hit.colKey) setColTailHint(hit.colKey);
        return true;
      },
      onDrop(payload, x, y) {
        const hit = resolveRowPointerTarget(payload, x, y);
        if (!hit || hit.kind === "self") return false;
        clearDragState();
        if (hit.kind === "block") {
          if (payload.kind === "block") ops.dropOnBlock(payload.blockId, hit.blockId, hit.zone);
          else ops.dropProseOnBlock?.(payload.line, hit.blockId, hit.zone, payload.endLine);
          return true;
        }
        if (payload.kind === "block") ops.dropAtColumnEnd(payload.blockId, hit.colIdx);
        else ops.dropProseAtColumnEnd?.(payload.line, hit.colIdx, payload.endLine);
        return true;
      },
      onClear() {
        if (dropHint() !== null) setDropHint(null);
        if (colTailHint() !== null) setColTailHint(null);
      },
    });
    onCleanup(unregisterRowDrop);

    return (
      <div ref={rowEl} class={columns().length > 1 ? "notion-row multi-col" : "notion-row"}>
        <For each={colKeys()}>
          {(colKey, colIdx) => {
            const col = () => columns()[colIdx()] ?? { w: 12, ids: [] };
            const colBlockIds = createMemo(() => col().ids);
            const isTailHovered = () => colTailHint() === colKey;

            return (
              <>
                <div
                  data-col-idx={colIdx()}
                  class={isTailHovered() ? "notion-col tail-drop" : "notion-col"}
                  style={columns().length > 1 ? { flex: `${widthForCol(col())} 1 0%` } : { flex: "1 1 100%" }}
                  onDragOver={(e) => {
                    // Empty space below a column's blocks drops at the end of that column.
                    const srcId = draggingBlockId();
                    const proseLine = activeProseDrag();
                    const canTail =
                      srcId !== null || (proseLine !== null && Boolean(ops.dropProseAtColumnEnd));
                    if (!canTail || columns().length <= 1) return;
                    if (e.target !== e.currentTarget) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setDropHint(null);
                    if (colTailHint() !== colKey) setColTailHint(colKey);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null) && isTailHovered()) {
                      setColTailHint(null);
                    }
                  }}
                  onDrop={(e) => {
                    const srcId = draggingBlockId();
                    if (srcId !== null && isTailHovered()) {
                      e.preventDefault();
                      e.stopPropagation();
                      const c = colIdx();
                      clearDragState();
                      ops.dropAtColumnEnd(srcId, c);
                      return;
                    }
                    const proseLine = readDraggedProseLine(e);
                    if (proseLine !== null && isTailHovered() && ops.dropProseAtColumnEnd) {
                      e.preventDefault();
                      e.stopPropagation();
                      const c = colIdx();
                      clearDragState();
                      clearProseDrag();
                      ops.dropProseAtColumnEnd(proseLine, c);
                    }
                  }}
                >
                  <For each={colBlockIds()}>
                    {(blockId) => {
                      const isText = blockId < 0;
                      const hasBlock = () => (isText ? Boolean(ops.renderText) : blocksByIdMap().has(blockId));
                      const hintZone = () => (dropHint()?.targetId === blockId ? dropHint()!.zone : null);
                      const isFocused = () => isBlockFocused(blockId) && props.paneActive !== false;

                      return (
                        <Show when={hasBlock()}>
                          <div
                            data-block-id={blockId}
                            class={`notion-block${isText ? " row-text-cell" : ""}${isBlockDragging(blockId) ? " is-dragging" : ""}${hintZone() ? ` drop-${hintZone()}` : ""}${isFocused() ? " kbd-focused" : ""}${nodeDropBlockId() === blockId ? " embed-drop-target" : ""}`}
                            onClick={() => setFocusedBlockId(blockId)}
                            onDragOver={(e) => {
                              if (nodeDropTarget(blockId)) {
                                e.preventDefault();
                                e.stopPropagation();
                                if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                                if (nodeDropBlockId() !== blockId) setNodeDropBlockId(blockId);
                                return;
                              }
                              const srcId = draggingBlockId();
                              const isProse = hasProseDrag();
                              if ((srcId === null || srcId === blockId) && !isProse) return;
                              e.preventDefault();
                              e.stopPropagation();
                              if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                              setColTailHint(null);
                              const rect = e.currentTarget.getBoundingClientRect();
                              const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
                              const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
                              let zone: DropZone;
                              if (canSplitRow() && relX < 0.22) zone = "left";
                              else if (canSplitRow() && relX > 0.78) zone = "right";
                              else if (relY < 0.5) zone = "above";
                              else zone = "below";
                              const cur = dropHint();
                              if (!cur || cur.targetId !== blockId || cur.zone !== zone) {
                                setDropHint({ targetId: blockId, zone });
                              }
                            }}
                            onDragLeave={(e) => {
                              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                                if (dropHint()?.targetId === blockId) setDropHint(null);
                                if (nodeDropBlockId() === blockId) setNodeDropBlockId(null);
                              }
                            }}
                            onDrop={(e) => {
                              const target = nodeDropTarget(blockId);
                              const draggedIds = readDraggedNodeIds(e);
                              if (target && draggedIds.length > 0) {
                                e.preventDefault();
                                e.stopPropagation();
                                setNodeDropBlockId(null);
                                clearNodeDrag();
                                if (target.kind === "collection") {
                                  props.onDropNodesToCollectionBlock?.(draggedIds, target);
                                } else {
                                  const pageId = pageTileTargetId(parseFlatDcf(target.config_dcf));
                                  if (pageId > 0) props.onDropNodesOnPage?.(draggedIds, pageId);
                                }
                                return;
                              }
                              const hint = dropHint();
                              if (!hint || hint.targetId !== blockId) return;
                              const srcId = draggingBlockId();
                              if (srcId !== null) {
                                e.preventDefault();
                                e.stopPropagation();
                                clearDragState();
                                ops.dropOnBlock(srcId, blockId, hint.zone);
                                return;
                              }
                              const proseLine = readDraggedProseLine(e);
                              if (proseLine !== null && ops.dropProseOnBlock) {
                                e.preventDefault();
                                e.stopPropagation();
                                clearDragState();
                                clearProseDrag();
                                ops.dropProseOnBlock(proseLine, blockId, hint.zone);
                              }
                            }}
                          >
                            {renderGutterGrip(blockId)}
                            {isText
                              ? ops.renderText!(blockId)
                              : renderBlockInner(blockId, untrack(() => blocksByIdMap().get(blockId)!))}
                          </div>
                        </Show>
                      );
                    }}
                  </For>
                </div>

                <Show when={colIdx() < columns().length - 1}>
                  {(() => {
                    const isResizing = () => resizingPairKey() === colKey;
                    const leftPct = () => Math.round((widthForCol(col()) / 12) * 100);
                    const rightPct = () => Math.round((widthForCol(columns()[colIdx() + 1]) / 12) * 100);
                    return (
                      <div
                        class={
                          !props.editMode
                            ? "notion-col-divider locked"
                            : isResizing()
                              ? "notion-col-divider is-resizing"
                              : "notion-col-divider"
                        }
                        title={`Drag to resize columns (${leftPct()}% / ${rightPct()}%) · Double-click to equalize 50/50`}
                        onPointerDown={(e) => {
                          const c = colIdx();
                          startColResize(e, rowEl ?? null, col(), columns()[c + 1], (l, r) => ops.resize(c, l, r));
                        }}
                        onDblClick={(e) => {
                          e.stopPropagation();
                          if (props.editMode) ops.equalize();
                        }}
                      >
                        <Show when={props.editMode}>
                          <span class="notion-col-divider-badge" aria-hidden="true">
                            {leftPct()}% · {rightPct()}%
                          </span>
                        </Show>
                      </div>
                    );
                  })()}
                </Show>
              </>
            );
          }}
        </For>
      </div>
    );
  }

  return { draggingBlockId, clearDragState, beginBlockDrag, beginBlockPointerDrag, renderGutterGrip, renderRow };
}

interface CanvasDragDropDeps {
  props: BlockSurfaceProps;
  blocksByIdMap: Accessor<Map<number, PageBlock>>;
  isBlockFocused: (id: number) => boolean;
  setFocusedBlockId: (id: number | null) => void;
  renderBlockInner: (blockId: number, initialBlock: PageBlock) => JSX.Element;
}
