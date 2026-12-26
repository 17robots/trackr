import {
  isComputedField,
  isRatingField,
  parseCheckboxValue,
  parseRatingValue,
  ratingMaxOf,
  type TrackrNode,
} from "../api";
import type { CollectionState } from "./collectionState";
import type { OverlayActions } from "./overlayActions";

// Keyboard focus inside a collection: which item and cell is focused,
// scrolling it into view, the load-more bar, and activating or stepping
// between cells while editing inline.
export function createFocusActions(deps: CollectionState & OverlayActions) {
  const {
    props,
    refs,
    extraShown,
    setExtraShown,
    setEditingCell,
    setRenamingNode,
    setFocusedNodeId,
    focusedColIdx,
    setFocusedColIdx,
    poolNodes,
    fieldByCol,
    visibleColumns,
    visibleNodes,
    activePageLimit,
    displayedNodes,
    navRows,
    openCellEditor,
  } = deps;

  function expandMoreAndFocusNext(showAll = false) {
    const prevLen = displayedNodes().length;
    if (showAll) {
      setExtraShown(visibleNodes().length);
    } else {
      setExtraShown(extraShown() + Math.max(activePageLimit(), 10));
    }
    queueMicrotask(() => {
      const nextRows = displayedNodes();
      const target = nextRows[prevLen] ?? nextRows[nextRows.length - 1];
      if (target) {
        focusItemId(target.id, 0);
      } else {
        refocusCollection();
      }
    });
  }

  function focusLoadMoreBar(): boolean {
    const btn = refs.loadMoreBar?.querySelector("button");
    if (!(btn instanceof HTMLElement)) return false;
    setFocusedNodeId(null);
    btn.focus({ preventScroll: true });
    btn.scrollIntoView({ block: "nearest" });
    return true;
  }

  function refocusCollection() {
    const doFocus = () => {
      if (refs.root && !document.querySelector(".modal-backdrop, .peek-backdrop")) {
        refs.root.focus({ preventScroll: true });
      }
    };
    queueMicrotask(doFocus);
    requestAnimationFrame(() => {
      if (
        refs.root &&
        !refs.root.contains(document.activeElement) &&
        !document.querySelector(".modal-backdrop, .peek-backdrop")
      ) {
        refs.root.focus({ preventScroll: true });
      }
    });
  }

  function focusItemId(id: number | null, colIdx?: number) {
    setFocusedNodeId(id);
    if (colIdx !== undefined) setFocusedColIdx(Math.max(0, colIdx));
    if (id !== null) {
      queueMicrotask(() => {
        if (
          refs.root &&
          (!refs.root.contains(document.activeElement) ||
            (document.activeElement instanceof HTMLElement &&
              Boolean(document.activeElement.closest(".base-load-more-bar"))))
        ) {
          refs.root.focus({ preventScroll: true });
        }
        const c = Math.max(0, colIdx ?? focusedColIdx());
        const cellEl = refs.root?.querySelector(`[data-item-id="${id}"] [data-col-idx="${c}"]`);
        const el = cellEl ?? refs.root?.querySelector(`[data-item-id="${id}"]`);
        if (el instanceof HTMLElement) {
          // Keep horizontal table/body scroll aligned cleanly with the focused cell (including col 0!)
          const hScroll =
            el.closest(".table-wrap") ??
            el.closest(".base-body");
          if (hScroll instanceof HTMLElement && hScroll.scrollWidth > hScroll.clientWidth + 1) {
            if (c === 0) {
              hScroll.scrollLeft = 0;
            } else {
              const sRect = hScroll.getBoundingClientRect();
              const eRect = el.getBoundingClientRect();
              const pad = 16;
              if (eRect.left < sRect.left + pad) {
                hScroll.scrollLeft -= sRect.left + pad - eRect.left;
              } else if (eRect.right > sRect.right - pad) {
                hScroll.scrollLeft += eRect.right - (sRect.right - pad);
              }
            }
          }
          el.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      });
    }
  }

  function measureCardsPerRow(): number {
    const cards = Array.from(
      refs.root?.querySelectorAll(".cards-view .base-card[data-item-id]") ?? [],
    ).filter((el): el is HTMLElement => el instanceof HTMLElement);
    if (cards.length <= 1) return 1;
    const top0 = cards[0].offsetTop;
    let count = 0;
    for (const c of cards) {
      if (Math.abs(c.offsetTop - top0) <= 4) count += 1;
      else break;
    }
    return Math.max(1, count);
  }

  function activateFocusedCell(node: TrackrNode, colIdx: number, customCols?: string[]) {
    if (colIdx <= 0) {
      if (props.onQuickRename) {
        setRenamingNode(node.id);
      } else {
        props.onOpenNode(node);
      }
      return;
    }
    const cols = customCols ?? visibleColumns();
    const col = cols[colIdx - 1];
    if (!col) {
      if (props.onQuickRename) setRenamingNode(node.id);
      else props.onOpenNode(node);
      return;
    }
    if (col === "collection" || col === "view") {
      props.onOpenNode(node);
      return;
    }
    if (col === "page") {
      const parent =
        node.parent_id !== null
          ? (poolNodes().find((x) => x.id === node.parent_id) ?? null)
          : null;
      if (parent) props.onOpenNode(parent);
      return;
    }
    const f = fieldByCol(col);
    if (f && isComputedField(f)) {
      props.onOpenNode(node);
      return;
    }
    if (!props.onQuickPropChange) {
      props.onOpenNode(node);
      return;
    }
    const raw = node.props[col];
    if (f && isRatingField(f)) {
      const max = ratingMaxOf(f);
      const cur = parseRatingValue(raw, max);
      props.onQuickPropChange(node, col, cur >= max ? 0 : cur + 1);
      return;
    }
    if (f?.widget === "checkbox" || typeof raw === "boolean") {
      props.onQuickPropChange(node, col, !parseCheckboxValue(raw));
      return;
    }
    const anchor = refs.root?.querySelector(
      `[data-item-id="${node.id}"] [data-col-idx="${colIdx}"]`,
    );
    openCellEditor(node, col, anchor instanceof HTMLElement ? anchor : undefined);
  }

  function navigateFromCell(node: TrackrNode, col: string, dir: "next" | "prev" | "down") {
    const rows = navRows();
    const cols = visibleColumns().filter((c) => {
      if (c === "page" || c === "collection" || c === "view") return false;
      const fld = fieldByCol(c);
      if (fld && (isComputedField(fld) || fld.widget === "checkbox" || isRatingField(fld))) {
        return false;
      }
      return true;
    });
    const rowIdx = rows.findIndex((r) => r.id === node.id);
    if (rowIdx < 0) return;

    const openTargetCell = (targetRow: TrackrNode, targetCol: string) => {
      setFocusedNodeId(targetRow.id);
      if (targetCol === "__title__") {
        setFocusedColIdx(0);
        setEditingCell(null);
        setRenamingNode(targetRow.id);
        return;
      }
      const colVisualIdx = visibleColumns().indexOf(targetCol) + 1;
      if (colVisualIdx > 0) setFocusedColIdx(colVisualIdx);
      setRenamingNode(null);
      const anchor =
        colVisualIdx > 0
          ? refs.root?.querySelector(`[data-item-id="${targetRow.id}"] [data-col-idx="${colVisualIdx}"]`)
          : null;
      openCellEditor(targetRow, targetCol, anchor instanceof HTMLElement ? anchor : undefined);
    };

    if (dir === "down") {
      const nextRow = rows[rowIdx + 1];
      if (!nextRow) return;
      openTargetCell(nextRow, col);
      return;
    }

    const slots = ["__title__", ...cols];
    const slotIdx = slots.indexOf(col);
    if (slotIdx < 0) return;
    const delta = dir === "next" ? 1 : -1;
    let nextSlot = slotIdx + delta;
    let nextRowIdx = rowIdx;
    if (nextSlot >= slots.length) {
      nextSlot = 0;
      nextRowIdx += 1;
    } else if (nextSlot < 0) {
      nextSlot = slots.length - 1;
      nextRowIdx -= 1;
    }
    const targetRow = rows[nextRowIdx];
    if (!targetRow) return;
    openTargetCell(targetRow, slots[nextSlot]);
  }

  return {
    expandMoreAndFocusNext,
    focusLoadMoreBar,
    refocusCollection,
    focusItemId,
    measureCardsPerRow,
    activateFocusedCell,
    navigateFromCell,
  };
}

export type FocusActions = ReturnType<typeof createFocusActions>;
