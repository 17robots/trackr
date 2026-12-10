import { createMemo, createSignal, For, Show, type Accessor } from "solid-js";
import type { JSX } from "@solidjs/web";
import { parseFlatDcf, type ContainerBlock } from "../api";
import { activeNodeDrag, clearNodeDrag, readDraggedNodeIds } from "../dragTransfer";
import type { GridCanvasProps } from "../GridCanvas";
import type { DropZone, LayoutColumn, LayoutRow } from "../gridLayout";
import { isPageTile, pageTileTargetId } from "../pageTile";
import { createKeySelector } from "../reactive";
import type { LayoutActions } from "./layoutActions";

// Block drag-and-drop and column resizing on the Layout canvas: the drag and
// drop-hint state, the gutter grip, and the rows/columns grid with its drop
// targets (block edges, row gaps, column tails) and column dividers.
// Node drags from collections onto blocks and row gaps are handled here too.
// Extracted from GridCanvas.
export function createCanvasDragDrop(deps: CanvasDragDropDeps) {
  const {
    props,
    layoutRows,
    rowLeadIds,
    blocksByIdMap,
    isBlockFocused,
    setFocusedBlockId,
    layout,
    renderBlockInner,
  } = deps;
  const { commitMany, applyBlockDrop, applyRowGapDrop, applyColTailDrop, equalizeRowColumns } =
    layout;

  // Drag-and-drop block reordering + multi-block Notion columns + between-row full-width drop
  const [draggingBlockId, setDraggingBlockId] = createSignal<number | null>(null);
  const [dropHint, setDropHint] = createSignal<{ targetId: number; zone: DropZone } | null>(null);
  const [nodeDropBlockId, setNodeDropBlockId] = createSignal<number | null>(null);
  const [rowGapHint, setRowGapHint] = createSignal<number | null>(null);
  const [colTailHint, setColTailHint] = createSignal<{ rowIdx: number; colIdx: number } | null>(
    null,
  );

  // Live horizontal column width resize preview (keyed by first block id in each column)
  const [widthOverrides, setWidthOverrides] = createSignal<Record<number, number>>({});
  const isBlockDragging = createKeySelector(draggingBlockId);

  function clearDragState() {
    setDraggingBlockId(null);
    setDropHint(null);
    setRowGapHint(null);
    setColTailHint(null);
  }

  function startColResize(
    ev: PointerEvent,
    rowEl: HTMLElement | null,
    leftCol: LayoutColumn,
    rightCol: LayoutColumn,
  ) {
    if (!props.editMode || ev.button !== 0 || !rowEl || !leftCol[0] || !rightCol[0]) return;
    ev.preventDefault();
    const startX = ev.clientX;
    const rowWidth = Math.max(200, rowEl.getBoundingClientRect().width);
    const unitPx = rowWidth / 12;
    const origLeft = Math.max(2, leftCol[0].w);
    const origRight = Math.max(2, rightCol[0].w);
    const pairSum = origLeft + origRight;
    const leftKey = leftCol[0].id;
    const rightKey = rightCol[0].id;

    const onMove = (e: PointerEvent) => {
      const deltaUnits = Math.round((e.clientX - startX) / unitPx);
      const nextLeft = Math.max(2, Math.min(pairSum - 2, origLeft + deltaUnits));
      const nextRight = pairSum - nextLeft;
      setWidthOverrides({ [leftKey]: nextLeft, [rightKey]: nextRight });
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const ov = widthOverrides();
      setWidthOverrides({});
      const finalLeft = ov[leftKey];
      const finalRight = ov[rightKey];
      if (
        finalLeft !== undefined &&
        finalRight !== undefined &&
        (finalLeft !== origLeft || finalRight !== origRight)
      ) {
        commitMany(
          [
            ...leftCol.map((b) => ({ ...b, w: finalLeft })),
            ...rightCol.map((b) => ({ ...b, w: finalRight })),
          ],
          "Resize columns",
        );
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function widthForCol(col: LayoutColumn): number {
    const first = col[0];
    if (!first) return 12;
    const ov = widthOverrides()[first.id];
    return ov !== undefined ? ov : Math.max(1, first.w);
  }

  function renderGutterGrip(blockId: number) {
    return (
      <Show when={props.editMode}>
        <span
          class="notion-gutter-grip"
          draggable="true"
          title="Drag to move or drop beside another block for columns"
          onClick={(e) => e.stopPropagation()}
          onDragStart={(e) => {
            setDraggingBlockId(blockId);
            e.dataTransfer?.setData("application/x-trackr-block", String(blockId));
            if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
          }}
          onDragEnd={() => {
            clearDragState();
          }}
        >
          ⋮⋮
        </span>
      </Show>
    );
  }

  // PURE NOTION VERTICAL PAGE FLOW + TRUE MULTI-BLOCK FLEX COLUMNS (ZERO GRID!)
  function renderLayoutRows() {
    return (
      <div class="notion-canvas">
        {/* Top full-width drop strip (only interactive while dragging) */}
        <div
          class={
            draggingBlockId() !== null || activeNodeDrag() !== null
              ? rowGapHint() === 0
                ? "notion-row-gap active hovered"
                : "notion-row-gap active"
              : "notion-row-gap"
          }
          onDragOver={(e) => {
            if (draggingBlockId() === null && activeNodeDrag() === null) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
            setDropHint(null);
            setColTailHint(null);
            if (rowGapHint() !== 0) setRowGapHint(0);
          }}
          onDragLeave={() => {
            if (rowGapHint() === 0) setRowGapHint(null);
          }}
          onDrop={(e) => {
            const draggedIds = readDraggedNodeIds(e);
            if (
              draggedIds.length > 0 &&
              draggingBlockId() === null &&
              props.onDropNodesToContainer
            ) {
              e.preventDefault();
              setRowGapHint(null);
              clearNodeDrag();
              props.onDropNodesToContainer(draggedIds, props.container.id);
              return;
            }
            const srcId = draggingBlockId();
            if (srcId === null) return;
            e.preventDefault();
            clearDragState();
            applyRowGapDrop(srcId, 0);
          }}
        />

        <For each={rowLeadIds()}>
          {(_leadId, rowIdx) => {
            let rowEl: HTMLDivElement | undefined;
            const row = () => layoutRows()[rowIdx()] ?? [];
            const colLeadIds = createMemo(() => row().map((c) => c[0].id));
            const canSplitRow = () => {
              const srcId = draggingBlockId();
              const r = row();
              if (r.length < 4) return true;
              return (
                srcId !== null &&
                r.some((col) => col.length === 1 && col[0].id === srcId)
              );
            };

            return (
              <>
                <div
                  ref={rowEl}
                  class={row().length > 1 ? "notion-row multi-col" : "notion-row"}
                >
                  <For each={colLeadIds()}>
                    {(_colLeadId, colIdx) => {
                      const col = () => row()[colIdx()] ?? [];
                      const colBlockIds = createMemo(() => col().map((b) => b.id));
                      const isTailHovered = () =>
                        colTailHint()?.rowIdx === rowIdx() &&
                        colTailHint()?.colIdx === colIdx();

                      return (
                        <>
                          <div
                            class={
                              isTailHovered()
                                ? "notion-col tail-drop"
                                : "notion-col"
                            }
                            style={
                              row().length > 1
                                ? { flex: `${widthForCol(col())} 1 0%` }
                                : { flex: "1 1 100%" }
                            }
                            onDragOver={(e) => {
                              // If dragging over empty vertical space below blocks in a multi-col column, drop at column tail!
                              const srcId = draggingBlockId();
                              if (srcId === null || row().length <= 1) return;
                              if (e.target !== e.currentTarget) return;
                              e.preventDefault();
                              setDropHint(null);
                              setRowGapHint(null);
                              const cur = colTailHint();
                              if (!cur || cur.rowIdx !== rowIdx() || cur.colIdx !== colIdx()) {
                                setColTailHint({ rowIdx: rowIdx(), colIdx: colIdx() });
                              }
                            }}
                            onDragLeave={(e) => {
                              if (
                                !e.currentTarget.contains(e.relatedTarget as Node | null) &&
                                isTailHovered()
                              ) {
                                setColTailHint(null);
                              }
                            }}
                            onDrop={(e) => {
                              const srcId = draggingBlockId();
                              if (srcId === null || !isTailHovered()) return;
                              e.preventDefault();
                              const r = rowIdx();
                              const c = colIdx();
                              clearDragState();
                              applyColTailDrop(srcId, r, c);
                            }}
                          >
                            <For each={colBlockIds()}>
                              {(blockId) => {
                                const initialBlk = blocksByIdMap().get(blockId);
                                const isDragging = () => isBlockDragging(blockId);
                                const hintZone = () =>
                                  dropHint()?.targetId === blockId ? dropHint()!.zone : null;
                                const isFocused = () =>
                                  isBlockFocused(blockId) && props.paneActive !== false;

                                return (
                                  <Show when={initialBlk}>
                                    <div
                                      data-block-id={blockId}
                                      class={`notion-block${isDragging() ? " is-dragging" : ""}${hintZone() ? ` drop-${hintZone()}` : ""}${isFocused() ? " kbd-focused" : ""}${nodeDropBlockId() === blockId ? " embed-drop-target" : ""}`}
                                      onClick={() => setFocusedBlockId(blockId)}
                                      onDragOver={(e) => {
                                        const nd = activeNodeDrag();
                                        const liveBlk = props.blocks.find((b) => b.id === blockId);
                                        if (nd && nd.nodeIds.length > 0 && draggingBlockId() === null && liveBlk) {
                                          if (
                                            (liveBlk.kind === "collection" || liveBlk.kind === "hoist") &&
                                            nd.sourceBlockId !== blockId &&
                                            props.onDropNodesToCollectionBlock
                                          ) {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                                            if (nodeDropBlockId() !== blockId) setNodeDropBlockId(blockId);
                                            return;
                                          }
                                          if (
                                            isPageTile(liveBlk) &&
                                            props.onDropNodesToContainer
                                          ) {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                                            if (nodeDropBlockId() !== blockId) setNodeDropBlockId(blockId);
                                            return;
                                          }
                                        }
                                        const srcId = draggingBlockId();
                                        if (srcId === null || srcId === blockId) return;
                                        e.preventDefault();
                                        e.stopPropagation();
                                        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                                        setRowGapHint(null);
                                        setColTailHint(null);
                                        const rect = e.currentTarget.getBoundingClientRect();
                                        const relX =
                                          (e.clientX - rect.left) / Math.max(1, rect.width);
                                        const relY =
                                          (e.clientY - rect.top) / Math.max(1, rect.height);
                                        let zone: DropZone;
                                        if (canSplitRow() && relX < 0.16) zone = "left";
                                        else if (canSplitRow() && relX > 0.84) zone = "right";
                                        else if (relY < 0.5) zone = "above";
                                        else zone = "below";
                                        const cur = dropHint();
                                        if (
                                          !cur ||
                                          cur.targetId !== blockId ||
                                          cur.zone !== zone
                                        ) {
                                          setDropHint({ targetId: blockId, zone });
                                        }
                                      }}
                                      onDragLeave={(e) => {
                                        if (
                                          !e.currentTarget.contains(
                                            e.relatedTarget as Node | null,
                                          )
                                        ) {
                                          if (dropHint()?.targetId === blockId) {
                                            setDropHint(null);
                                          }
                                          if (nodeDropBlockId() === blockId) {
                                            setNodeDropBlockId(null);
                                          }
                                        }
                                      }}
                                      onDrop={(e) => {
                                        const liveBlk = props.blocks.find((b) => b.id === blockId);
                                        const draggedIds = readDraggedNodeIds(e);
                                        if (
                                          draggedIds.length > 0 &&
                                          draggingBlockId() === null &&
                                          liveBlk
                                        ) {
                                          if (
                                            (liveBlk.kind === "collection" || liveBlk.kind === "hoist") &&
                                            activeNodeDrag()?.sourceBlockId !== blockId &&
                                            props.onDropNodesToCollectionBlock
                                          ) {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            setNodeDropBlockId(null);
                                            clearNodeDrag();
                                            props.onDropNodesToCollectionBlock(draggedIds, liveBlk);
                                            return;
                                          }
                                          if (
                                            isPageTile(liveBlk) &&
                                            props.onDropNodesToContainer
                                          ) {
                                            const cid = pageTileTargetId(parseFlatDcf(liveBlk.config_dcf));
                                            if (cid > 0) {
                                              e.preventDefault();
                                              e.stopPropagation();
                                              setNodeDropBlockId(null);
                                              clearNodeDrag();
                                              props.onDropNodesToContainer(draggedIds, cid);
                                              return;
                                            }
                                          }
                                        }
                                        const srcId = draggingBlockId();
                                        const hint = dropHint();
                                        if (srcId === null || !hint || hint.targetId !== blockId) {
                                          return;
                                        }
                                        e.preventDefault();
                                        e.stopPropagation();
                                        clearDragState();
                                        applyBlockDrop(srcId, blockId, hint.zone);
                                      }}
                                    >
                                      {renderGutterGrip(blockId)}
                                      {renderBlockInner(blockId, initialBlk!)}
                                    </div>
                                  </Show>
                                );
                              }}
                            </For>
                          </div>

                          {/* Subtle Notion draggable divider between side-by-side columns */}
                          <Show when={colIdx() < row().length - 1}>
                            <div
                              class={
                                props.editMode
                                  ? "notion-col-divider"
                                  : "notion-col-divider locked"
                              }
                              title="Drag to adjust column widths · Double-click to equalize"
                              onPointerDown={(e) =>
                                startColResize(e, rowEl ?? null, col(), row()[colIdx() + 1])
                              }
                              onDblClick={(e) => {
                                e.stopPropagation();
                                if (props.editMode) equalizeRowColumns(rowIdx());
                              }}
                            />
                          </Show>
                        </>
                      );
                    }}
                  </For>
                </div>

                {/* Full-width drop strip below each row (drag out of columns onto a new full-width row!) */}
                <div
                  class={
                    draggingBlockId() !== null || activeNodeDrag() !== null
                      ? rowGapHint() === rowIdx() + 1
                        ? "notion-row-gap active hovered"
                        : "notion-row-gap active"
                      : "notion-row-gap"
                  }
                  onDragOver={(e) => {
                    if (draggingBlockId() === null && activeNodeDrag() === null) return;
                    e.preventDefault();
                    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                    setDropHint(null);
                    setColTailHint(null);
                    if (rowGapHint() !== rowIdx() + 1) setRowGapHint(rowIdx() + 1);
                  }}
                  onDragLeave={() => {
                    if (rowGapHint() === rowIdx() + 1) setRowGapHint(null);
                  }}
                  onDrop={(e) => {
                    const draggedIds = readDraggedNodeIds(e);
                    if (
                      draggedIds.length > 0 &&
                      draggingBlockId() === null &&
                      props.onDropNodesToContainer
                    ) {
                      e.preventDefault();
                      setRowGapHint(null);
                      clearNodeDrag();
                      props.onDropNodesToContainer(draggedIds, props.container.id);
                      return;
                    }
                    const srcId = draggingBlockId();
                    if (srcId === null) return;
                    e.preventDefault();
                    const targetIdx = rowIdx() + 1;
                    clearDragState();
                    applyRowGapDrop(srcId, targetIdx);
                  }}
                />
              </>
            );
          }}
        </For>
      </div>
    );
  }

  return { draggingBlockId, clearDragState, renderGutterGrip, renderLayoutRows };
}

interface CanvasDragDropDeps {
  props: GridCanvasProps;
  layoutRows: Accessor<LayoutRow[]>;
  rowLeadIds: Accessor<number[]>;
  blocksByIdMap: Accessor<Map<number, ContainerBlock>>;
  isBlockFocused: (id: number) => boolean;
  setFocusedBlockId: (id: number | null) => void;
  layout: LayoutActions;
  renderBlockInner: (blockId: number, initialBlock: ContainerBlock) => JSX.Element;
}
