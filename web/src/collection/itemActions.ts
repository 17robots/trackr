import type { PropValue, TrackrNode } from "../api";
import { startNodeDrag } from "../dragTransfer";
import type { CollectionState } from "./collectionState";
import type { FocusActions } from "./focusActions";
import { groupValueForColumn } from "../collectionEngine";

// Actions on items: open, select, drag out, copy and paste.
export function createItemActions(deps: CollectionState & FocusActions) {
  const {
    props,
    selectedIds,
    setSelectedIds,
    lastSelectedRowId,
    setLastSelectedRowId,
    selectedIdSet,
    focusedNodeId,
    activeView,
    visibleNodes,
    navRows,
    board,
    focusItemId,
  } = deps;

  function beginItemDrag(n: TrackrNode, e: DragEvent) {
    const sel = selectedIdSet();
    // The grabbed item goes first: single-id readers (text/plain) get the right one.
    const ids = sel.has(n.id) && sel.size > 1 ? [n.id, ...Array.from(sel).filter((id) => id !== n.id)] : [n.id];
    startNodeDrag(e, {
      nodeIds: ids,
      sourceBlockId: props.sourceBlockId ?? null,
      label: ids.length > 1 ? `${ids.length} pages` : n.title || "Untitled",
    });
  }

  function resolveCopyTargets(): TrackrNode[] {
    const sel = selectedIds();
    if (sel.length > 0) {
      const selSet = new Set(sel);
      const ordered = visibleNodes().filter((n) => selSet.has(n.id));
      return ordered.length > 0 ? ordered : props.nodes.filter((n) => selSet.has(n.id));
    }
    const curId = focusedNodeId();
    if (curId !== null) {
      const found =
        visibleNodes().find((n) => n.id === curId) ?? props.nodes.find((n) => n.id === curId);
      if (found) return [found];
    }
    return [];
  }

  async function pasteIntoActiveView(explicitOverrides?: Record<string, PropValue>) {
    if (!props.onPasteNodes) return;
    let overrides = explicitOverrides;
    if (!overrides && activeView().type === "board" && board().isEditableProp) {
      const curId = focusedNodeId();
      if (curId !== null) {
        const colEntry = board().columns.find(([, items]) => items.some((x) => x.id === curId));
        if (colEntry) {
          overrides = { [board().groupKey]: groupValueForColumn(colEntry[0]) };
        }
      }
    }
    const created = await props.onPasteNodes(overrides);
    if (created.length > 0 && activeView().type !== "calendar") {
      focusItemId(created[0].id);
    }
  }

  function openNodeWithEvent(node: TrackrNode, e?: MouseEvent) {
    if (e && (e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
      e.preventDefault();
      props.onOpenNodeNewTab(node);
      return;
    }
    props.onOpenNode(node);
  }

  function toggleSelectRow(id: number, shiftKey = false) {
    const anchor = lastSelectedRowId();
    if (shiftKey && anchor !== null && anchor !== id) {
      const rows = navRows();
      const i0 = rows.findIndex((r) => r.id === anchor);
      const i1 = rows.findIndex((r) => r.id === id);
      if (i0 >= 0 && i1 >= 0) {
        const lo = Math.min(i0, i1);
        const hi = Math.max(i0, i1);
        const rangeIds = rows.slice(lo, hi + 1).map((r) => r.id);
        setSelectedIds((prev) => {
          const merged = new Set(prev);
          for (const rid of rangeIds) merged.add(rid);
          return Array.from(merged);
        });
        setLastSelectedRowId(id);
        return;
      }
    }
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    setLastSelectedRowId(id);
  }

  return {
    beginItemDrag,
    resolveCopyTargets,
    pasteIntoActiveView,
    openNodeWithEvent,
    toggleSelectRow,
  };
}

export type ItemActions = ReturnType<typeof createItemActions>;
