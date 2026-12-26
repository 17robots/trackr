import { lazy, Loading, Show } from "solid-js";
import { Portal, type JSX } from "@solidjs/web";
import { notionColorForValue, relationTargetOf } from "../api";
import { isNarrowViewport } from "../app/mobile";
import type { CollectionCtx } from "./context";

const AddPropertyPopover = lazy(() => import("./AddPropertyPopover"), { export: "AddPropertyPopover" });
const BoardOptionPopover = lazy(() => import("./BoardOptionPopover"), { export: "BoardOptionPopover" });
const ColumnMenuPopover = lazy(() => import("./ColumnMenuPopover"), { export: "ColumnMenuPopover" });
const OptionPickerPopover = lazy(() => import("./OptionPickerPopover"), { export: "OptionPickerPopover" });
const RowContextMenu = lazy(() => import("./RowContextMenu"), { export: "RowContextMenu" });

// The floating popovers anchored to a cell or header: column menu, add
// property, option picker, board group option and row context menu.
export function CollectionPopovers(p: { ctx: CollectionCtx }) {
  const {
    props,
    colMenu,
    setColMenu,
    addPropMenu,
    setAddPropMenu,
    optionPicker,
    setOptionPicker,
    boardOptMenu,
    setBoardOptMenu,
    rowMenu,
    setRowMenu,
    isSharedModelField,
    poolNodes,
    localSpecByCol,
    allColumns,
    fieldByCol,
    colorsForCol,
    refocusCollection,
    pasteIntoActiveView,
    addNestedSort,
    setPrimarySort,
    toggleColumn,
    visibleColumns,
    moveVisibleColumnOrder,
    existingChoicesListForCol,
    currentOptionsForCol,
    mutateSelectOptions,
    contextRowActionsForItem,
    selectedIds,
    setSelectedIds,
  } = p.ctx;

  const wrapMobile = (onClose: () => void, content: JSX.Element): JSX.Element => {
    const lazyContent = <Loading fallback={null}>{content}</Loading>;
    if (!isNarrowViewport()) return lazyContent;
    return (
      <Portal>
        <div class="collection-toolbar-portal" onPointerDown={(e) => e.stopPropagation()}>
          <div
            class="mobile-sheet-backdrop"
            aria-hidden="true"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
          />
          {lazyContent}
        </div>
      </Portal>
    );
  };

  return (
    <>
      {/* Column Header Property Menu (Rename / Change Type & Options / Sort / Hide / Delete) */}
      <Show when={colMenu()} keyed>
        {(cm) =>
          wrapMobile(
            () => setColMenu(null),
            <ColumnMenuPopover
            col={cm.col}
            left={cm.left}
            top={cm.top}
            field={fieldByCol(cm.col)}
            localSpec={localSpecByCol(cm.col)}
            allColumns={allColumns()}
            relationColumns={allColumns().filter((c) => {
              const f = fieldByCol(c);
              return Boolean(f && relationTargetOf(f));
            })}
            isSharedCol={isSharedModelField(cm.col)}
            sharedModelName={props.sharedModelName}
            existingChoices={existingChoicesListForCol(cm.col)}
            colors={colorsForCol(cm.col)}
            availableModels={props.availableModels}
            poolNodes={poolNodes()}
            allBlocks={props.allBlocks}
            currentBlockId={props.sourceBlockId}
            onCreateSourceCollection={props.onCreateSourceCollection}
            onDiscardUnusedBackingList={props.onDiscardUnusedBackingList}
            onOpenNode={props.onOpenNode}
            onSurfaceCollection={props.onSurfaceCollection}
            onClose={() => setColMenu(null)}
            onSaveFieldSpec={props.onSaveFieldSpec}
            onRenameProperty={props.onRenameProperty}
            onDeleteProperty={props.onDeleteProperty}
            onEditSharedModel={props.onAddProperty}
            onSetPrimarySort={setPrimarySort}
            onAddNestedSort={addNestedSort}
            onToggleColumn={toggleColumn}
            canMoveLeft={visibleColumns().indexOf(cm.col) > 0}
            canMoveRight={
              visibleColumns().indexOf(cm.col) >= 0 &&
              visibleColumns().indexOf(cm.col) < visibleColumns().length - 1
            }
            onMoveColumn={(col, dir) => {
              moveVisibleColumnOrder(col, dir);
            }}
          />,
          )
        }
      </Show>

      {/* Notion-Style "+ Add Property" Popover with Full Type Picker & Colored Options */}
      <Show when={addPropMenu()}>
        {(am) =>
          wrapMobile(
            () => setAddPropMenu(null),
            <AddPropertyPopover
              left={am().left}
              top={am().top}
              availableModels={props.availableModels}
              allColumns={allColumns()}
              relationColumns={allColumns().filter((c) => {
                const f = fieldByCol(c);
                return Boolean(f && relationTargetOf(f));
              })}
              poolNodes={poolNodes()}
              allBlocks={props.allBlocks}
              currentBlockId={props.sourceBlockId}
              onCreateSourceCollection={props.onCreateSourceCollection}
              onDiscardUnusedBackingList={props.onDiscardUnusedBackingList}
              onClose={() => {
                setAddPropMenu(null);
                refocusCollection();
              }}
              onSubmit={(spec) => {
                setAddPropMenu(null);
                if (props.onSaveFieldSpec) {
                  props.onSaveFieldSpec(spec);
                } else {
                  props.onAddProperty?.(spec.name);
                }
                refocusCollection();
              }}
            />,
          )
        }
      </Show>

      {/* Notion-Style Floating Select / Multi-Select Cell Picker (Search, Create, Rename, Color, Delete!) */}
      <Show when={optionPicker()}>
        {(op) =>
          wrapMobile(
            () => setOptionPicker(null),
            <OptionPickerPopover
              left={op().left}
              top={op().top}
              col={op().col}
              targetNode={poolNodes().find((n) => n.id === op().nodeId) ?? null}
              field={fieldByCol(op().col)}
              allNodes={poolNodes()}
              canMutateOpts={Boolean(props.onSaveFieldSpec) && !isSharedModelField(op().col)}
              optInfo={currentOptionsForCol(op().col)}
              onClose={() => {
                setOptionPicker(null);
                refocusCollection();
              }}
              onOpenWikilink={props.onOpenWikilink}
              onQuickCreateInSourceCollection={props.onQuickCreateInSourceCollection}
              onQuickPropChange={props.onQuickPropChange}
              onMutateSelectOptions={mutateSelectOptions}
            />,
          )
        }
      </Show>

      {/* Board Group Pill Quick Color / Rename / Delete Popover */}
      <Show when={boardOptMenu()}>
        {(bm) =>
          wrapMobile(
            () => setBoardOptMenu(null),
            <BoardOptionPopover
              col={bm().col}
              opt={bm().opt}
              left={bm().left}
              top={bm().top}
              colors={colorsForCol(bm().col)}
              onClose={() => setBoardOptMenu(null)}
              onRename={(nextLabel) => {
                const col = bm().col;
                const opt = bm().opt;
                mutateSelectOptions(col, (cur) => {
                  const nextColors = { ...cur.colors };
                  const prevCol = nextColors[opt] ?? notionColorForValue(opt);
                  delete nextColors[opt];
                  nextColors[nextLabel] = prevCol;
                  return {
                    choices: cur.choices.map((c) => (c === opt ? nextLabel : c)),
                    colors: nextColors,
                    choiceRenames: { [opt]: nextLabel },
                  };
                });
                setBoardOptMenu(null);
              }}
              onChangeColor={(c) => {
                const col = bm().col;
                const opt = bm().opt;
                mutateSelectOptions(col, (cur) => ({
                  choices: cur.choices,
                  colors: { ...cur.colors, [opt]: c },
                }));
              }}
              onDelete={() => {
                const col = bm().col;
                const targetOpt = bm().opt;
                mutateSelectOptions(col, (cur) => {
                  const nextColors = { ...cur.colors };
                  delete nextColors[targetOpt];
                  return {
                    choices: cur.choices.filter((c) => c !== targetOpt),
                    colors: nextColors,
                    // Renaming to "" clears the option from every item that has it.
                    choiceRenames: { [targetOpt]: "" },
                  };
                });
                setBoardOptMenu(null);
              }}
            />,
          )
        }
      </Show>
      {/* Right-Click Item Context Menu (Open in New Tab, Copy/Cut/Paste, Duplicate, Move, Delete) */}
      <Show when={rowMenu()}>
        {(rm) =>
          wrapMobile(
            () => setRowMenu(null),
            <RowContextMenu
              node={rm().node}
              left={rm().left}
              top={rm().top}
              poolNodes={poolNodes()}
              copiedItemCount={props.copiedItemCount}
              onClose={() => setRowMenu(null)}
              onOpenNode={props.onOpenNode}
              onOpenNodeNewTab={props.onOpenNodeNewTab}
              onCopyNodes={props.onCopyNodes}
              onPaste={props.onPasteNodes ? () => void pasteIntoActiveView() : undefined}
              onDuplicateNode={props.onDuplicateNode}
              onMoveNode={props.onMoveNode}
              onQuickPropChange={props.onQuickPropChange}
              defaultDateField={p.ctx.activeView().dateField || p.ctx.defaultDateField()}
              onDeleteNode={props.onDeleteNode}
              rowActions={(() => {
                const node = rm().node;
                const sel = selectedIds();
                if (sel.length > 1 && sel.includes(node.id)) {
                  const selSet = new Set(sel);
                  const seen = new Set<number>();
                  const combined: ReturnType<typeof contextRowActionsForItem> = [];
                  for (const n of props.nodes) {
                    if (!selSet.has(n.id)) continue;
                    for (const a of contextRowActionsForItem(n)) {
                      if (!seen.has(a.id)) {
                        seen.add(a.id);
                        combined.push(a);
                      }
                    }
                  }
                  return combined;
                }
                return contextRowActionsForItem(node);
              })()}
              selectedActionTargets={(a) => {
                const node = rm().node;
                const sel = selectedIds();
                if (sel.length <= 1 || !sel.includes(node.id)) return [node];
                const selSet = new Set(sel);
                return props.nodes.filter(
                  (n) => selSet.has(n.id) && contextRowActionsForItem(n).some((x) => x.id === a.id),
                );
              }}
              onRunRowAction={props.onRunRowAction}
              onRunRowActionBulk={
                props.onRunRowActionBulk
                  ? (a, items) => {
                      props.onRunRowActionBulk?.(a, items);
                      setSelectedIds([]);
                    }
                  : undefined
              }
            />,
          )
        }
      </Show>
    </>
  );
}
