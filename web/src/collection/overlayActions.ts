import { createEffect, createMemo } from "solid-js";
import { isMultiSelectField, type TrackrNode } from "../api";
import type { CollectionState } from "./collectionState";

// Opening the floating popovers (column menu, add property, option picker,
// row context menu) and closing them again: while any popover or inline
// editor is open, a window pointerdown or Escape dismisses it.
export function createOverlayActions(deps: CollectionState) {
  const {
    props,
    refs,
    openMenu,
    setOpenMenu,
    editingCell,
    setEditingCell,
    renamingNode,
    setRenamingNode,
    colMenu,
    setColMenu,
    addPropMenu,
    setAddPropMenu,
    optionPicker,
    setOptionPicker,
    boardOptMenu,
    setBoardOptMenu,
    quickAddCol,
    setQuickAddCol,
    rowMenu,
    setRowMenu,
    tplMenuOpen,
    setTplMenuOpen,
    viewsEditPinned,
    setViewsEditPinned,
    fieldByCol,
  } = deps;

  function openRowContextMenu(node: TrackrNode, e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setOpenMenu(null);
    setColMenu(null);
    setAddPropMenu(null);
    setOptionPicker(null);
    setBoardOptMenu(null);
    setTplMenuOpen(false);
    setRowMenu({
      node,
      left: Math.max(12, Math.min(e.clientX, window.innerWidth - 225)),
      top: Math.max(12, Math.min(e.clientY, window.innerHeight - 220)),
    });
  }

  function openOptionPickerPopover(node: TrackrNode, col: string, anchorEl: HTMLElement) {
    const rect = anchorEl.getBoundingClientRect();
    setOpenMenu(null);
    setColMenu(null);
    setAddPropMenu(null);
    setBoardOptMenu(null);
    setEditingCell(null);
    setOptionPicker({
      nodeId: node.id,
      col,
      left: Math.max(12, Math.min(rect.left, window.innerWidth - 280)),
      top: Math.max(12, Math.min(rect.bottom + 4, window.innerHeight - 360)),
    });
  }

  function openCellEditor(node: TrackrNode, col: string, anchorEl?: HTMLElement | null) {
    const f = fieldByCol(col);
    if (anchorEl && f && (f.widget === "select" || isMultiSelectField(f))) {
      openOptionPickerPopover(node, col, anchorEl);
      return;
    }
    setOptionPicker(null);
    setEditingCell({ nodeId: node.id, col });
  }

  function openColEditPopover(col: string, anchorEl: HTMLElement, alignRight = false) {
    const rect = anchorEl.getBoundingClientRect();
    setAddPropMenu(null);
    setOptionPicker(null);
    setBoardOptMenu(null);
    setOpenMenu(null);
    const left = alignRight
      ? Math.max(12, Math.min(rect.right - 290, window.innerWidth - 304))
      : Math.max(12, Math.min(rect.left, window.innerWidth - 304));
    const top = Math.max(12, Math.min(rect.bottom + 6, window.innerHeight - 460));
    setColMenu({ col, left, top });
  }

  function openAddPropPopover(anchorEl: HTMLElement) {
    const rect = anchorEl.getBoundingClientRect();
    setOpenMenu(null);
    setColMenu(null);
    setOptionPicker(null);
    setBoardOptMenu(null);
    setAddPropMenu({
      left: Math.max(12, Math.min(rect.right - 290, window.innerWidth - 304)),
      top: Math.max(12, Math.min(rect.bottom + 6, window.innerHeight - 460)),
    });
  }

  function openAddPropFromKeyboard() {
    if (!props.onSaveFieldSpec && !props.onAddProperty) return;
    const anchor =
      refs.root?.querySelector(".add-prop-trigger") ??
      refs.root?.querySelector(".base-header-right") ??
      refs.root;
    if (anchor instanceof HTMLElement) {
      openAddPropPopover(anchor);
    }
  }

  function handleDocPointerDown(e: PointerEvent) {
    const target = e.target as HTMLElement | null;
    if (
      colMenu() !== null &&
      (!target || !target.closest(".col-menu-popover, .table-col-th-btn, .edit-prop-trigger"))
    ) {
      setColMenu(null);
    }
    if (
      addPropMenu() !== null &&
      (!target || !target.closest(".add-prop-popover, .add-prop-trigger"))
    ) {
      setAddPropMenu(null);
    }
    if (
      optionPicker() !== null &&
      (!target || !target.closest(".opt-cell-popover"))
    ) {
      setOptionPicker(null);
    }
    if (
      boardOptMenu() !== null &&
      (!target || !target.closest(".board-opt-popover, .board-col-pill-btn"))
    ) {
      setBoardOptMenu(null);
    }
    if (
      rowMenu() !== null &&
      (!target || !target.closest(".row-context-popover"))
    ) {
      setRowMenu(null);
    }
    if (
      tplMenuOpen() &&
      (!target || !target.closest(".tpl-menu-popover, .tpl-menu-trigger"))
    ) {
      setTplMenuOpen(false);
    }
    if (openMenu() === null) return;
    if ((openMenu() === "views" || openMenu() === "viewOptions") && viewsEditPinned()) return;
    if (
      refs.root &&
      !refs.root.contains(e.target as Node) &&
      (!target || !target.closest(".collection-toolbar-portal, .view-customize-drawer"))
    ) {
      setOpenMenu(null);
    }
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      if (rowMenu() !== null) {
        setRowMenu(null);
      }
      if (tplMenuOpen()) {
        setTplMenuOpen(false);
      }
      if (optionPicker() !== null) {
        setOptionPicker(null);
      }
      if (boardOptMenu() !== null) setBoardOptMenu(null);
      if (addPropMenu() !== null) setAddPropMenu(null);
      if (colMenu() !== null) setColMenu(null);
      if (openMenu() !== null) {
        if ((openMenu() === "views" || openMenu() === "viewOptions") && viewsEditPinned()) return;
        setOpenMenu(null);
        setViewsEditPinned(false);
      }
      if (editingCell() !== null) setEditingCell(null);
      if (renamingNode() !== null) setRenamingNode(null);
      if (quickAddCol() !== null) setQuickAddCol(null);
    }
  }

  const hasAnyActiveOverlay = createMemo(
    () =>
      openMenu() !== null ||
      rowMenu() !== null ||
      colMenu() !== null ||
      addPropMenu() !== null ||
      optionPicker() !== null ||
      tplMenuOpen() ||
      boardOptMenu() !== null ||
      editingCell() !== null ||
      renamingNode() !== null ||
      quickAddCol() !== null,
  );

  // Only attach global pointerdown / Escape listeners when a menu, popover, or inline editor is open
  // (avoids 15+ idle window listeners on docs with many embedded collections!)
  createEffect(
    () => hasAnyActiveOverlay(),
    (active) => {
      if (!active) return;
      window.addEventListener("pointerdown", handleDocPointerDown);
      window.addEventListener("keydown", handleKeyDown);
      return () => {
        window.removeEventListener("pointerdown", handleDocPointerDown);
        window.removeEventListener("keydown", handleKeyDown);
      };
    },
  );

  return {
    openRowContextMenu,
    openOptionPickerPopover,
    openCellEditor,
    openColEditPopover,
    openAddPropPopover,
    openAddPropFromKeyboard,
  };
}

export type OverlayActions = ReturnType<typeof createOverlayActions>;
