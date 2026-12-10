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
    selectedIdSet,
    focusedNodeId,
    activeView,
    visibleNodes,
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

  function toggleSelectRow(id: number) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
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
