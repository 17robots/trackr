import { isComputedField, type TrackrNode } from "../api";
import { writeClipboardText } from "../clipboardText";
import { hasActiveTextSelection, hasOpenOverlayBackdrop, isTypingTarget } from "../shortcuts";
import type { CollectionCtx } from "./context";
import { fieldValueOf, groupValueForColumn } from "../collectionEngine";
import { formatTableRangeTsv } from "./collectionHelpers";
import { runPageKey } from "../pageKeys";

/** Picks the best surviving neighbor card ID after deleting card(s) in Board view. */
export function computePostDeleteBoardFocus(
  cols: ReadonlyArray<readonly [string, readonly TrackrNode[]]>,
  cIdx: number,
  rIdx: number,
  deletedIds: ReadonlySet<number>,
): number | null {
  const colItems = cIdx >= 0 && cIdx < cols.length ? cols[cIdx][1] : [];
  const nextInCol = colItems.slice(Math.max(0, rIdx + 1)).find((item) => !deletedIds.has(item.id));
  if (nextInCol) return nextInCol.id;
  for (let i = Math.min(rIdx - 1, colItems.length - 1); i >= 0; i -= 1) {
    if (!deletedIds.has(colItems[i].id)) return colItems[i].id;
  }
  for (let step = 1; step < cols.length; step += 1) {
    const right = cIdx + step;
    if (right < cols.length) {
      const hit = cols[right][1].find((item) => !deletedIds.has(item.id));
      if (hit) return hit.id;
    }
    const left = cIdx - step;
    if (left >= 0) {
      const hit = cols[left][1].find((item) => !deletedIds.has(item.id));
      if (hit) return hit.id;
    }
  }
  for (const [, items] of cols) {
    const hit = items.find((item) => !deletedIds.has(item.id));
    if (hit) return hit.id;
  }
  return null;
}

/** Computes selected IDs for a Shift-range step between `anchorId` and `targetId`. */
export function computeRangeSelectionIds(
  orderedIds: readonly number[],
  anchorId: number,
  targetId: number,
  baseSelection?: ReadonlySet<number>,
): number[] {
  const i0 = orderedIds.indexOf(anchorId);
  const i1 = orderedIds.indexOf(targetId);
  const merged = new Set<number>(baseSelection ?? []);
  if (i0 < 0 || i1 < 0) {
    merged.add(anchorId);
    merged.add(targetId);
    return Array.from(merged);
  }
  const lo = Math.min(i0, i1);
  const hi = Math.max(i0, i1);
  for (let i = lo; i <= hi; i += 1) {
    merged.add(orderedIds[i]);
  }
  return Array.from(merged);
}

// Keyboard handling for a collection (`.base-wrap` keydown, and window
// keydown while the collection is keyboard-active): search, menus, view
// switching, add, open, copy/paste, and 2D navigation per view type.
export function createTriageKeyHandler(deps: CollectionCtx) {
  const {
    props,
    refs,
    openMenu,
    setOpenMenu,
    extraShown,
    setExtraShown,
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
    searchOpen,
    setSearchOpen,
    searchQuery,
    setSearchQuery,
    selectedIds,
    setSelectedIds,
    tableRangeSel,
    setTableRangeSel,
    rowMenu,
    setRowMenu,
    tplMenuOpen,
    setTplMenuOpen,
    focusedNodeId,
    setFocusedNodeId,
    focusedColIdx,
    setFocusedColIdx,
    isSharedModelField,
    poolNodes,
    effectiveModelForm,
    fieldByCol,
    viewsList,
    activeView,
    allColumns,
    visibleColumns,
    listPreviewCols,
    visibleNodes,
    totalRowCount,
    activePageLimit,
    supportsPageLimit,
    remainingCount,
    board,
    navRows,
    openColEditPopover,
    openAddPropFromKeyboard,
    expandMoreAndFocusNext,
    focusLoadMoreBar,
    refocusCollection,
    setLeaveTick,
    focusItemId,
    measureCardsPerRow,
    activateFocusedCell,
    resolveCopyTargets,
    pasteIntoActiveView,
    toggleSelectRow,
    moveVisibleColumnOrder,
    toggleMenu,
    triggerToolbarAddNew,
    triggerQuickAddFocus,
  } = deps;
  let pendingVimG = 0;
  let rangeAnchorId: number | null = null;
  let preRangeSelection = new Set<number>();

  function clearRangeAnchor() {
    rangeAnchorId = null;
    preRangeSelection = new Set<number>();
  }

  function applyShiftRangeStep(ordered: readonly TrackrNode[], fromId: number | null, toId: number) {
    if (rangeAnchorId === null) {
      rangeAnchorId = fromId ?? toId;
      preRangeSelection = new Set(selectedIds());
    }
    const orderedIds = ordered.map((r) => r.id);
    setSelectedIds(computeRangeSelectionIds(orderedIds, rangeAnchorId, toId, preRangeSelection));
  }

  const OWN_FOCUS_VIEWS = new Set([
    "calendar",
    "timeline",
    "chronicle",
    "tracker",
    "chart",
    "split",
    "feed",
    "atlas",
    "matrix",
    "tree",
    "graph",
    "heatmap",
    "lightbox",
  ]);

  // A row is focused or selected. The calendar, timeline, tracker and chart keep their own
  // highlight, which is live while focus is inside the collection.
  function rowsEngaged(): boolean {
    if (OWN_FOCUS_VIEWS.has(activeView().type)) {
      const active = document.activeElement;
      return Boolean(refs.root && active && refs.root.contains(active));
    }
    return focusedNodeId() !== null || selectedIds().length > 0;
  }

  // Views that always keep an active item highlighted while mounted; entering from
  // above only needs root focus (sending a synthetic ArrowDown would skip item 0 or exit).
  const PERSISTENT_ACTIVE_VIEWS = new Set(["split", "lightbox", "chronicle", "atlas", "graph"]);

  // Movement keys on a page's collection with no row engaged: focus the first row, or focus
  // a specialized view and forward the movement key directly into it.
  function enterRows(triggerKey?: string) {
    const vType = activeView().type;
    const root = refs.root;
    if (OWN_FOCUS_VIEWS.has(vType)) {
      if (!root) return;
      root.focus({ preventScroll: true });
      if (vType === "calendar") {
        root.dispatchEvent(new CustomEvent("trackr:enter-calendar"));
      } else if (triggerKey === undefined && PERSISTENT_ACTIVE_VIEWS.has(vType)) {
        return;
      } else {
        const lowKey = triggerKey?.toLowerCase() ?? "";
        const forwardKey =
          triggerKey === "ArrowUp" || lowKey === "k"
            ? "ArrowUp"
            : triggerKey === "ArrowLeft" || lowKey === "h"
              ? "ArrowLeft"
              : triggerKey === "ArrowRight" || lowKey === "l"
                ? "ArrowRight"
                : "ArrowDown";
        root.dispatchEvent(
          new KeyboardEvent("keydown", { key: forwardKey, bubbles: true, cancelable: true }),
        );
      }
      return;
    }
    const first =
      vType === "board" ? board().columns.find(([, items]) => items.length > 0)?.[1][0] : navRows()[0];
    if (first) focusItemId(first.id, 0);
  }

  function focusedPropertyCols(): string[] {
    const vt = activeView().type;
    if (vt === "list") return listPreviewCols();
    if (vt === "board") return visibleColumns().filter((k) => k !== board().groupKey);
    return visibleColumns();
  }

  function handleTriageKeyDown(e: KeyboardEvent) {
    const mod = e.metaKey || e.ctrlKey;
    const low = e.key.toLowerCase();
    if (hasOpenOverlayBackdrop()) return;

    // Ctrl/⌘+F -> Search Collection (works even when typing inside search/inline inputs!)
    if (mod && !e.altKey && !e.shiftKey && low === "f") {
      e.preventDefault();
      e.stopPropagation();
      setOpenMenu(null);
      setSearchOpen(true);
      queueMicrotask(() => {
        refs.searchInput?.focus();
        refs.searchInput?.select();
      });
      return;
    }

    // Ctrl/⌘+S -> Open/toggle Sort menu (prevents browser Save Page!)
    if (mod && !e.altKey && !e.shiftKey && low === "s") {
      e.preventDefault();
      e.stopPropagation();
      if (activeView().locked) return;
      const opening = openMenu() !== "sort";
      toggleMenu("sort");
      if (!opening) {
        refocusCollection();
      }
      return;
    }

    const target = e.target as HTMLElement | null;
    if (isTypingTarget(target)) {
      return;
    }
    // Let open popovers (Sort / Filter / Properties / Views) and Load More bar handle their own keys
    if (target && target.closest(".base-popover") && e.key !== "Escape") {
      return;
    }
    if (target && target.closest(".base-load-more-bar")) {
      return;
    }

    // Collection-level open shortcuts (work from ANY view, even if empty!):
    // Ctrl/⌘+Shift+Enter -> open whole collection in its own new tab
    // Shift+Enter -> open whole collection full-page
    if (e.key === "Enter" && e.shiftKey && !e.altKey) {
      if (mod && props.onOpenCollectionNewTab) {
        e.preventDefault();
        e.stopPropagation();
        props.onOpenCollectionNewTab();
        return;
      }
      if (props.onExpandCollection) {
        e.preventDefault();
        e.stopPropagation();
        props.onExpandCollection();
        return;
      }
    }

    const vType = activeView().type;

    // Ctrl/⌘+Enter -> open focused item across Table, List, Cards, Board!
    if (mod && e.key === "Enter" && !e.shiftKey && !e.altKey) {
      if (OWN_FOCUS_VIEWS.has(vType)) {
        return;
      }
      const curId = focusedNodeId();
      const target = curId !== null ? visibleNodes().find((r) => r.id === curId) : null;
      if (target) {
        e.preventDefault();
        e.stopPropagation();
        props.onOpenNode(target);
      }
      return;
    }

    // Table cell range Ctrl/⌘+C -> TSV copy takes precedence over whole-node copy!
    if (mod && !e.shiftKey && !e.altKey && low === "c" && vType === "table" && tableRangeSel() !== null) {
      if (!hasActiveTextSelection()) {
        const rng = tableRangeSel()!;
        const pool = poolNodes();
        const form = effectiveModelForm();
        const tsv = formatTableRangeTsv(navRows(), visibleColumns(), rng, (node, col) =>
          fieldValueOf(node, col, pool, form, props.formsByModel, props.collectionNameByNodeId),
        );
        if (tsv) {
          e.preventDefault();
          e.stopPropagation();
          void writeClipboardText(tsv);
          return;
        }
      }
    }

    // Ctrl/⌘+C / Ctrl/⌘+X / Ctrl/⌘+V -> Copy, Cut, Paste items in collection (CalendarView handles its own day-aware copy/paste!)
    if (mod && !e.shiftKey && !e.altKey && vType !== "calendar") {
      if ((low === "c" || low === "x") && props.onCopyNodes) {
        if (!hasActiveTextSelection()) {
          const targets = resolveCopyTargets();
          if (targets.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            props.onCopyNodes(targets, low === "x" ? "cut" : "copy");
            return;
          }
        }
      }
      if (low === "v" && props.onPasteNodes && (props.copiedItemCount ?? 0) > 0) {
        e.preventDefault();
        e.stopPropagation();
        void pasteIntoActiveView();
        return;
      }
    }

    // Ctrl/⌘+A -> Select all visible items in Table, List, Cards, or Board
    if (mod && !e.shiftKey && !e.altKey && low === "a" && !OWN_FOCUS_VIEWS.has(vType)) {
      const allVisible =
        vType === "board"
          ? board().columns.flatMap(([, items]) => items)
          : navRows();
      if (allVisible.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        clearRangeAnchor();
        setSelectedIds(allVisible.map((r) => r.id));
        return;
      }
    }

    if (mod) return;

    // Explicit parent navigation via Alt+ArrowUp from anywhere inside a collection page
    if (e.altKey && !e.shiftKey && e.key === "ArrowUp" && props.pageKeys) {
      e.preventDefault();
      e.stopPropagation();
      props.pageKeys().openParent();
      return;
    }

    // On a page whose body is this collection, the page keys act on the page until a row
    // is focused or selected. Movement keys (h/j/k/l or arrows) step straight into the view.
    if (props.pageKeys && !e.altKey && !rowsEngaged()) {
      const isMoveKey =
        e.key === "ArrowDown" ||
        e.key === "ArrowUp" ||
        e.key === "ArrowLeft" ||
        e.key === "ArrowRight" ||
        low === "j" ||
        low === "k" ||
        low === "h" ||
        low === "l";
      if ((e.key === "ArrowUp" || low === "k") && !e.shiftKey && props.onExitUp) {
        e.preventDefault();
        e.stopImmediatePropagation();
        props.onExitUp();
        return;
      }
      if (isMoveKey && !e.shiftKey) {
        // Stopped outright: a view with its own highlight hears window keys once focus is
        // inside, and enterRows sends it its first step itself.
        e.preventDefault();
        e.stopImmediatePropagation();
        enterRows(e.key);
        return;
      }
      if (runPageKey(e, props.pageKeys())) return;
    }

    // Backspace when a specific property cell is focused clears that cell instead of
    // leaving the collection page; otherwise Backspace on a collection page navigates up
    // to the parent page (except when deleting a selected Calendar event).
    if (e.key === "Backspace" && !e.shiftKey && !e.altKey) {
      const curId = focusedNodeId();
      if (curId !== null && focusedColIdx() > 0 && !OWN_FOCUS_VIEWS.has(vType)) {
        e.preventDefault();
        e.stopPropagation();
        if (props.onQuickPropChange) {
          const focusedRow = navRows().find((r) => r.id === curId) ?? visibleNodes().find((r) => r.id === curId);
          const cols =
            vType === "list"
              ? listPreviewCols()
              : vType === "board"
                ? visibleColumns().filter((k) => k !== board().groupKey)
                : visibleColumns();
          const col = cols[focusedColIdx() - 1];
          if (focusedRow && col && col !== "page" && col !== "collection" && col !== "view") {
            const fld = fieldByCol(col);
            if (!fld || !isComputedField(fld)) {
              props.onQuickPropChange(focusedRow, col, fld?.widget === "checkbox" ? false : "");
            }
          }
        }
        return;
      }
      if (
        props.pageKeys &&
        !(vType === "calendar" && refs.root?.querySelector(".calendar-view[data-cal-focus='event']"))
      ) {
        e.preventDefault();
        e.stopPropagation();
        props.pageKeys().openParent();
        return;
      }
    }

    // Add item shortcuts: n / a / i focus inline quick-add; Shift+N opens full prefilled Create Modal
    // CalendarView handles n / a / i / Shift+N itself so it can pre-fill the focused day's date!
    if (!e.altKey && (low === "n" || low === "a" || low === "i")) {
      if (vType === "calendar") return;
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey && props.onAddNew) {
        triggerToolbarAddNew();
      } else {
        triggerQuickAddFocus();
      }
      return;
    }

    // Open focused item: o (current tab) / Shift+O (new tab)
    if (!e.altKey && low === "o" && focusedNodeId() !== null) {
      const target = visibleNodes().find((n) => n.id === focusedNodeId());
      if (target) {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey && props.onOpenNodeNewTab) props.onOpenNodeNewTab(target);
        else props.onOpenNode(target);
        return;
      }
    }

    // Quick view switch: 1-9 jump directly to view tab 1..9
    if (!e.altKey && !e.shiftKey && e.key >= "1" && e.key <= "9") {
      const idx = Number(e.key) - 1;
      const vs = viewsList();
      if (idx >= 0 && idx < vs.length && vs[idx].id !== activeView().id) {
        e.preventDefault();
        e.stopPropagation();
        props.onChangeViews(vs, vs[idx].id);
        return;
      }
    }

    // Alt+P -> New property (name, ↑↓ type, ↵ add; e.code: Alt+P types "π" on macOS)
    if (e.altKey && !mod && !e.shiftKey && (e.code === "KeyP" || low === "p")) {
      if (activeView().locked) return;
      if (props.onSaveFieldSpec || props.onAddProperty) {
        e.preventDefault();
        e.stopPropagation();
        openAddPropFromKeyboard();
        return;
      }
    }

    // Properties popup shortcut: p (and Shift+P)
    if (!e.altKey && !mod && low === "p") {
      if (activeView().locked) return;
      if (allColumns().length > 0 || props.onSaveFieldSpec || props.onAddProperty) {
        e.preventDefault();
        e.stopPropagation();
        const opening = openMenu() !== "properties";
        toggleMenu("properties");
        if (!opening) refocusCollection();
        return;
      }
    }

    // Toggle collection default Page width (Standard <-> Full): Shift+W
    if (!e.altKey && e.shiftKey && low === "w" && props.onToggleItemWidth) {
      e.preventDefault();
      e.stopPropagation();
      props.onToggleItemWidth();
      return;
    }

    // Edit focused property column shortcut: Shift+E
    if (!e.altKey && e.shiftKey && low === "e" && focusedColIdx() > 0) {
      if (activeView().locked) return;
      const col = focusedPropertyCols()[focusedColIdx() - 1];
      if (col && col !== "page") {
        const anchor =
          refs.root?.querySelector(`th[data-col-name="${col}"]`) ??
          refs.root?.querySelector(
            `[data-item-id="${focusedNodeId()}"] [data-col-idx="${focusedColIdx()}"]`,
          ) ??
          refs.root;
        if (anchor instanceof HTMLElement) {
          e.preventDefault();
          e.stopPropagation();
          openColEditPopover(col, anchor);
          return;
        }
      }
    }

    // Inline search shortcut: / or f · Filter menu: Shift+F
    if (!e.altKey && ((e.key === "/" && !e.shiftKey) || (low === "f" && !e.shiftKey))) {
      e.preventDefault();
      e.stopPropagation();
      setOpenMenu(null);
      setSearchOpen(true);
      queueMicrotask(() => {
        refs.searchInput?.focus();
        refs.searchInput?.select();
      });
      return;
    }
    if (!e.altKey && e.shiftKey && low === "f") {
      if (activeView().locked) return;
      e.preventDefault();
      e.stopPropagation();
      toggleMenu("filter");
      return;
    }

    // Sort menu shortcut: s
    if (!e.altKey && !e.shiftKey && low === "s") {
      if (activeView().locked) return;
      e.preventDefault();
      e.stopPropagation();
      const opening = openMenu() !== "sort";
      toggleMenu("sort");
      if (!opening) refocusCollection();
      return;
    }

    // Load more / Show all shortcuts: m (load next batch), Shift+M (toggle Show all / Show less)
    if (!e.altKey && low === "m" && supportsPageLimit()) {
      if (e.shiftKey) {
        if (remainingCount() > 0) {
          e.preventDefault();
          e.stopPropagation();
          expandMoreAndFocusNext(true);
          return;
        }
        if (extraShown() > 0 && totalRowCount() > activePageLimit()) {
          e.preventDefault();
          e.stopPropagation();
          setExtraShown(0);
          queueMicrotask(() => {
            const nextRows = navRows();
            const last = nextRows[nextRows.length - 1];
            if (last) focusItemId(last.id, 0);
          });
          return;
        }
      } else if (remainingCount() > 0) {
        e.preventDefault();
        e.stopPropagation();
        expandMoreAndFocusNext(false);
        return;
      }
    }

    // Alt+Shift+V or `,` -> Configure active view settings directly
    if (
      (e.altKey && e.shiftKey && !mod && (e.code === "KeyV" || low === "v")) ||
      (!e.altKey && !e.shiftKey && !mod && (e.key === "," || e.code === "Comma"))
    ) {
      e.preventDefault();
      e.stopPropagation();
      if (openMenu() === "viewOptions") {
        setOpenMenu(null);
        refocusCollection();
      } else {
        setOpenMenu("viewOptions");
      }
      return;
    }

    // Alt+V -> New view: name, ↑↓ type, ↵ add (e.code: Alt+V types "√" on macOS)
    if (e.altKey && !mod && !e.shiftKey && (e.code === "KeyV" || low === "v")) {
      e.preventDefault();
      e.stopPropagation();
      setOpenMenu("newView");
      return;
    }

    // Views popup shortcut: v toggles Views popover; Shift+V cycles saved views (Ctrl/⌘+V stays paste)
    if (!e.altKey && !mod && low === "v") {
      if (e.shiftKey) {
        const vs = viewsList();
        if (vs.length > 1) {
          e.preventDefault();
          e.stopPropagation();
          const curIdx = vs.findIndex((v) => v.id === activeView().id);
          const next = vs[(curIdx + 1) % vs.length];
          if (next) props.onChangeViews(vs, next.id);
        }
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const closing = openMenu() === "views" || openMenu() === "newView" || openMenu() === "viewOptions";
      if (closing) {
        setOpenMenu(null);
        refocusCollection();
      } else {
        toggleMenu("views");
      }
      return;
    }

    if (e.key === "Escape") {
      if (
        openMenu() !== null ||
        rowMenu() !== null ||
        colMenu() !== null ||
        addPropMenu() !== null ||
        optionPicker() !== null ||
        tplMenuOpen() ||
        boardOptMenu() !== null ||
        editingCell() !== null ||
        renamingNode() !== null ||
        quickAddCol() !== null
      ) {
        e.preventDefault();
        e.stopPropagation();
        setOpenMenu(null);
        setRowMenu(null);
        setColMenu(null);
        setAddPropMenu(null);
        setOptionPicker(null);
        setTplMenuOpen(false);
        setBoardOptMenu(null);
        setEditingCell(null);
        setRenamingNode(null);
        setQuickAddCol(null);
        refocusCollection();
        return;
      }
      if (searchOpen() || searchQuery().trim().length > 0) {
        e.preventDefault();
        e.stopPropagation();
        setSearchQuery("");
        setSearchOpen(false);
        refocusCollection();
        return;
      }
      if (tableRangeSel() !== null) {
        e.preventDefault();
        e.stopPropagation();
        setTableRangeSel(null);
        refocusCollection();
        return;
      }
      if (selectedIds().length > 0) {
        e.preventDefault();
        e.stopPropagation();
        clearRangeAnchor();
        setSelectedIds([]);
        refocusCollection();
        return;
      }
      // A selected calendar event steps back to its day first; a focused day leaves
      // in one press, like a table row.
      if (vType === "calendar" && refs.root?.querySelector(".calendar-view[data-cal-focus='event']")) {
        return;
      }
      const activeInRoot =
        Boolean(refs.root) &&
        document.activeElement instanceof HTMLElement &&
        refs.root!.contains(document.activeElement);
      if (focusedNodeId() !== null || activeInRoot) {
        e.preventDefault();
        e.stopPropagation();
        setFocusedNodeId(null);
        setFocusedColIdx(0);
        setLeaveTick((t) => t + 1);
        if (refs.root?.closest(".cm-embed-slot")) {
          refs.root.dispatchEvent(new CustomEvent("trackr:collection-exit-escape", { bubbles: true }));
          return;
        }
        if (activeInRoot && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        refs.root?.blur();
        // Lets the host page select this collection's block again, one level up.
        refs.root?.dispatchEvent(new CustomEvent("trackr:collection-exit-escape", { bubbles: true }));
        return;
      }
    }

    // Specialized views handle their own rich 2D / spatial navigation
    if (OWN_FOCUS_VIEWS.has(vType)) {
      return;
    }

    const rows = navRows();
    if (rows.length === 0) {
      if ((e.key === "ArrowUp" || low === "k") && props.onExitUp) {
        e.preventDefault();
        e.stopPropagation();
        setFocusedNodeId(null);
        refs.root?.blur();
        props.onExitUp();
      } else if ((e.key === "ArrowDown" || low === "j") && props.onExitDown) {
        e.preventDefault();
        e.stopPropagation();
        setFocusedNodeId(null);
        refs.root?.blur();
        props.onExitDown();
      } else if (
        e.key === "ArrowLeft" ||
        e.key === "ArrowRight" ||
        low === "h" ||
        low === "l" ||
        e.key === "ArrowUp" ||
        e.key === "ArrowDown" ||
        low === "k" ||
        low === "j"
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    const curId = focusedNodeId();

    // Vim `gg` (jump to first item) & `G` (jump to last item) across Table, List, Cards & Board!
    if (!e.altKey) {
      if (e.key === "g" && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        if (Date.now() - pendingVimG < 600) {
          pendingVimG = 0;
          if (vType === "board") {
            const cols = board().columns;
            let targetCol = cols[0]?.[1];
            if (curId !== null) {
              const found = cols.find(([, items]) => items.some((r) => r.id === curId));
              if (found) targetCol = found[1];
            }
            const first = targetCol?.[0] ?? rows[0];
            if (first) focusItemId(first.id, 0);
          } else {
            const first = rows[0];
            if (first) focusItemId(first.id, focusedColIdx());
          }
        } else {
          pendingVimG = Date.now();
        }
        return;
      }
      pendingVimG = 0;
      if (e.key === "G" && e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        if (vType === "board") {
          const cols = board().columns;
          let targetCol = cols[0]?.[1];
          if (curId !== null) {
            const found = cols.find(([, items]) => items.some((r) => r.id === curId));
            if (found) targetCol = found[1];
          }
          const last = targetCol?.[targetCol.length - 1] ?? rows[rows.length - 1];
          if (last) focusItemId(last.id, 0);
        } else {
          const last = rows[rows.length - 1];
          if (last) focusItemId(last.id, focusedColIdx());
        }
        return;
      }
    } else {
      pendingVimG = 0;
    }

    // Board 2D navigation (↑↓ within column, ←→ across columns, Alt+←/→ move card across columns!)
    if (vType === "board") {
      const cols = board().columns;
      if (cols.length === 0) return;
      let cIdx = -1;
      let rIdx = -1;
      for (let i = 0; i < cols.length; i += 1) {
        const idx = cols[i][1].findIndex((x) => x.id === curId);
        if (idx >= 0) {
          cIdx = i;
          rIdx = idx;
          break;
        }
      }
      const focused = cIdx >= 0 ? cols[cIdx][1][rIdx] : null;

      const isBoardMoveLeft = e.key === "ArrowLeft" || low === "h" || e.code === "KeyH";
      const isBoardMoveRight = e.key === "ArrowRight" || low === "l" || e.code === "KeyL";
      if (e.altKey && !e.shiftKey && focused && (isBoardMoveLeft || isBoardMoveRight)) {
        const nextColIdx = cIdx + (isBoardMoveLeft ? -1 : 1);
        if (
          nextColIdx >= 0 &&
          nextColIdx < cols.length &&
          props.onQuickPropChange &&
          board().isEditableProp
        ) {
          e.preventDefault();
          e.stopPropagation();
          const destColName = cols[nextColIdx][0];
          const rawDest = board().groupRawValues.get(destColName);
          props.onQuickPropChange(
            focused,
            board().groupKey,
            rawDest !== undefined ? rawDest : groupValueForColumn(destColName),
          );
          focusItemId(focused.id);
        }
        return;
      }
      if (e.altKey) return;

      if (e.key === "ArrowDown" || low === "j") {
        e.preventDefault();
        e.stopPropagation();
        if (cIdx < 0) {
          const first = cols.find(([, items]) => items.length > 0)?.[1][0];
          if (first) {
            if (e.shiftKey) applyShiftRangeStep(cols.find(([, items]) => items.length > 0)![1], first.id, first.id);
            else clearRangeAnchor();
            focusItemId(first.id);
          }
        } else {
          const items = cols[cIdx][1];
          if (!e.shiftKey && rIdx >= items.length - 1 && props.onExitDown) {
            clearRangeAnchor();
            setFocusedNodeId(null);
            refs.root?.blur();
            props.onExitDown();
            return;
          }
          const next = items[Math.min(rIdx + 1, items.length - 1)];
          if (next) {
            if (e.shiftKey) applyShiftRangeStep(items, focused?.id ?? null, next.id);
            else clearRangeAnchor();
            focusItemId(next.id);
          }
        }
        return;
      }
      if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        e.stopPropagation();
        if (cIdx < 0) {
          if (!e.shiftKey && props.onExitUp) {
            clearRangeAnchor();
            setFocusedNodeId(null);
            refs.root?.blur();
            props.onExitUp();
            return;
          }
          const first = cols.find(([, items]) => items.length > 0)?.[1][0];
          if (first) {
            if (e.shiftKey) applyShiftRangeStep(cols.find(([, items]) => items.length > 0)![1], first.id, first.id);
            else clearRangeAnchor();
            focusItemId(first.id);
          }
        } else {
          if (!e.shiftKey && rIdx <= 0 && props.onExitUp) {
            clearRangeAnchor();
            setFocusedNodeId(null);
            refs.root?.blur();
            props.onExitUp();
            return;
          }
          const items = cols[cIdx][1];
          const prev = items[Math.max(rIdx - 1, 0)];
          if (prev) {
            if (e.shiftKey) applyShiftRangeStep(items, focused?.id ?? null, prev.id);
            else clearRangeAnchor();
            focusItemId(prev.id);
          }
        }
        return;
      }
      if (e.key === "ArrowRight" || low === "l") {
        e.preventDefault();
        e.stopPropagation();
        clearRangeAnchor();
        for (let i = (cIdx < 0 ? 0 : cIdx + 1); i < cols.length; i += 1) {
          if (cols[i][1].length > 0) {
            focusItemId(cols[i][1][Math.min(Math.max(rIdx, 0), cols[i][1].length - 1)].id);
            break;
          }
        }
        return;
      }
      if (e.key === "ArrowLeft" || low === "h") {
        e.preventDefault();
        e.stopPropagation();
        clearRangeAnchor();
        for (let i = (cIdx < 0 ? cols.length - 1 : cIdx - 1); i >= 0; i -= 1) {
          if (cols[i][1].length > 0) {
            focusItemId(cols[i][1][Math.min(Math.max(rIdx, 0), cols[i][1].length - 1)].id);
            break;
          }
        }
        return;
      }
      if (e.key === "Tab" && focused) {
        const cardCols = visibleColumns().filter((k) => k !== board().groupKey);
        const maxCol = cardCols.length;
        if (maxCol > 0) {
          e.preventDefault();
          e.stopPropagation();
          const nextCol = e.shiftKey
            ? (focusedColIdx() - 1 + (maxCol + 1)) % (maxCol + 1)
            : (focusedColIdx() + 1) % (maxCol + 1);
          focusItemId(focused.id, nextCol);
        }
        return;
      }
      if (!focused) return;
      const boardCardCols = visibleColumns().filter((k) => k !== board().groupKey);
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        activateFocusedCell(focused, focusedColIdx(), boardCardCols);
      } else if (low === "e") {
        e.preventDefault();
        e.stopPropagation();
        activateFocusedCell(focused, focusedColIdx(), boardCardCols);
      } else if (low === "x") {
        e.preventDefault();
        e.stopPropagation();
        clearRangeAnchor();
        toggleSelectRow(focused.id, e.shiftKey);
      } else if (e.key === "Delete" && (props.onDeleteNode || props.onBulkDeleteNodes)) {
        e.preventDefault();
        e.stopPropagation();
        clearRangeAnchor();
        const sel = selectedIds();
        if (sel.length > 0 && props.onBulkDeleteNodes) {
          const selSet = new Set(sel);
          const targets = visibleNodes().filter((n) => selSet.has(n.id));
          if (targets.length > 0) {
            const fallback = computePostDeleteBoardFocus(cols, cIdx, rIdx, selSet);
            props.onBulkDeleteNodes(targets);
            setSelectedIds([]);
            setFocusedNodeId(fallback);
            return;
          }
        }
        if (props.onDeleteNode) {
          const fallback = computePostDeleteBoardFocus(cols, cIdx, rIdx, new Set([focused.id]));
          props.onDeleteNode(focused);
          setFocusedNodeId(fallback);
        }
      }
      return;
    }

    // Reorder focused Table property column left/right via Alt+h/l or Alt+←/→
    if (
      e.altKey &&
      !e.shiftKey &&
      vType === "table" &&
      focusedColIdx() > 0 &&
      (low === "h" || e.key === "ArrowLeft" || low === "l" || e.key === "ArrowRight")
    ) {
      if (activeView().locked) return;
      const col = visibleColumns()[focusedColIdx() - 1];
      const dir: -1 | 1 = low === "h" || e.key === "ArrowLeft" ? -1 : 1;
      if (col && moveVisibleColumnOrder(col, dir)) {
        e.preventDefault();
        e.stopPropagation();
        focusItemId(focusedNodeId(), focusedColIdx() + dir);
      }
      return;
    }

    // Alt+Delete clears the focused editable property cell's value.
    if (
      e.altKey &&
      !e.shiftKey &&
      e.key === "Delete" &&
      focusedColIdx() > 0 &&
      props.onQuickPropChange
    ) {
      const focusedRow = curId !== null ? rows.find((r) => r.id === curId) : null;
      const cols = vType === "list" ? listPreviewCols() : visibleColumns();
      const col = cols[focusedColIdx() - 1];
      if (focusedRow && col && col !== "page" && col !== "collection" && col !== "view") {
        const fld = fieldByCol(col);
        if (!fld || !isComputedField(fld)) {
          e.preventDefault();
          e.stopPropagation();
          props.onQuickPropChange(focusedRow, col, fld?.widget === "checkbox" ? false : "");
          return;
        }
      }
    }

    if (e.altKey) return;
    const curIdx = curId !== null ? rows.findIndex((r) => r.id === curId) : -1;

    // Cards 2D grid navigation (←/→ step card-by-card, ↑/↓ jump by actual visual row width!)
    if (vType === "cards") {
      if (e.key === "ArrowRight" || low === "l") {
        e.preventDefault();
        e.stopPropagation();
        const next = rows[curIdx < 0 ? 0 : Math.min(curIdx + 1, rows.length - 1)];
        if (next) focusItemId(next.id, 0);
        return;
      }
      if (e.key === "ArrowLeft" || low === "h") {
        e.preventDefault();
        e.stopPropagation();
        const prev = rows[curIdx <= 0 ? 0 : curIdx - 1];
        if (prev) focusItemId(prev.id, 0);
        return;
      }
      if (e.key === "ArrowDown" || low === "j") {
        e.preventDefault();
        e.stopPropagation();
        const colsPerRow = measureCardsPerRow();
        if (!e.shiftKey && curIdx >= 0 && curIdx + colsPerRow >= rows.length) {
          if (remainingCount() > 0 && focusLoadMoreBar()) return;
          if (props.onExitDown) {
            clearRangeAnchor();
            setFocusedNodeId(null);
            refs.root?.blur();
            props.onExitDown();
            return;
          }
        }
        const step = e.shiftKey ? 1 : colsPerRow;
        const nextIdx = curIdx < 0 ? 0 : Math.min(curIdx + step, rows.length - 1);
        const next = rows[nextIdx];
        if (next) {
          if (e.shiftKey) applyShiftRangeStep(rows, curId, next.id);
          else clearRangeAnchor();
          focusItemId(next.id, 0);
        }
        return;
      }
      if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        e.stopPropagation();
        const colsPerRow = measureCardsPerRow();
        if (!e.shiftKey && (curIdx <= 0 || curIdx < colsPerRow) && props.onExitUp) {
          clearRangeAnchor();
          setFocusedNodeId(null);
          refs.root?.blur();
          props.onExitUp();
          return;
        }
        const step = e.shiftKey ? 1 : colsPerRow;
        const prevIdx = curIdx < 0 ? 0 : Math.max(curIdx - step, 0);
        const prev = rows[prevIdx];
        if (prev) {
          if (e.shiftKey) applyShiftRangeStep(rows, curId, prev.id);
          else clearRangeAnchor();
          focusItemId(prev.id, 0);
        }
        return;
      }
      if (e.key === "Tab") {
        const cardCols = visibleColumns();
        const target = curIdx >= 0 ? rows[curIdx] : rows[0];
        if (target && cardCols.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          const maxCol = cardCols.length;
          const nextCol = e.shiftKey
            ? (focusedColIdx() - 1 + (maxCol + 1)) % (maxCol + 1)
            : (focusedColIdx() + 1) % (maxCol + 1);
          focusItemId(target.id, nextCol);
        }
        return;
      }
    } else {
      // Table & List 2D navigation: ↑/↓ across rows, ←/→ (or Tab) across Name + Property columns/chips!
      const maxCol = vType === "list" ? listPreviewCols().length : visibleColumns().length;
      const clampedCol = Math.min(focusedColIdx(), maxCol);

      if (e.key === "Tab") {
        const target = curIdx >= 0 ? rows[curIdx] : rows[0];
        if (target) {
          e.preventDefault();
          e.stopPropagation();
          const nextCol = e.shiftKey
            ? (clampedCol - 1 + (maxCol + 1)) % (maxCol + 1)
            : (clampedCol + 1) % (maxCol + 1);
          focusItemId(target.id, nextCol);
        }
        return;
      }
      if (e.key === "ArrowDown" || low === "j") {
        e.preventDefault();
        e.stopPropagation();
        if (!e.shiftKey && curIdx >= rows.length - 1) {
          if (remainingCount() > 0 && focusLoadMoreBar()) return;
          if (props.onExitDown) {
            clearRangeAnchor();
            setFocusedNodeId(null);
            refs.root?.blur();
            props.onExitDown();
            return;
          }
        }
        const next = rows[curIdx < 0 ? 0 : Math.min(curIdx + 1, rows.length - 1)];
        if (next) {
          if (e.shiftKey) applyShiftRangeStep(rows, curId, next.id);
          else clearRangeAnchor();
          focusItemId(next.id, clampedCol);
        }
        return;
      }
      if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        e.stopPropagation();
        if (!e.shiftKey && curIdx <= 0 && props.onExitUp) {
          clearRangeAnchor();
          setFocusedNodeId(null);
          refs.root?.blur();
          props.onExitUp();
          return;
        }
        const prev = rows[curIdx <= 0 ? 0 : curIdx - 1];
        if (prev) {
          if (e.shiftKey) applyShiftRangeStep(rows, curId, prev.id);
          else clearRangeAnchor();
          focusItemId(prev.id, clampedCol);
        }
        return;
      }
      if (e.key === "ArrowRight" || low === "l") {
        e.preventDefault();
        e.stopPropagation();
        const target = curIdx < 0 ? rows[0] : rows[curIdx];
        if (target) {
          const nextCol = curIdx < 0 ? 0 : Math.min(clampedCol + 1, maxCol);
          focusItemId(target.id, nextCol);
        }
        return;
      }
      if (e.key === "ArrowLeft" || low === "h") {
        e.preventDefault();
        e.stopPropagation();
        const target = curIdx < 0 ? rows[0] : rows[curIdx];
        if (target) {
          const prevCol = curIdx < 0 ? 0 : Math.max(clampedCol - 1, 0);
          focusItemId(target.id, prevCol);
        }
        return;
      }
    }

    const focused = curIdx >= 0 ? rows[curIdx] : null;
    if (!focused) return;
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      const cols = vType === "cards" ? visibleColumns() : undefined;
      activateFocusedCell(focused, focusedColIdx(), cols);
    } else if (low === "x") {
      e.preventDefault();
      e.stopPropagation();
      toggleSelectRow(focused.id);
    } else if (low === "e") {
      e.preventDefault();
      e.stopPropagation();
      const cols = vType === "cards" ? visibleColumns() : undefined;
      activateFocusedCell(focused, focusedColIdx(), cols);
    } else if (e.key === "Delete") {
      // Shift+Delete on a focused property column deletes that property column; plain Delete deletes the focused row (or clears the focused cell with Alt+Delete!)
      if (e.shiftKey && focusedColIdx() > 0 && props.onDeleteProperty) {
        if (activeView().locked) return;
        const col = focusedPropertyCols()[focusedColIdx() - 1];
        if (col && col !== "page" && col !== "collection" && col !== "view" && !isSharedModelField(col)) {
          e.preventDefault();
          e.stopPropagation();
          props.onDeleteProperty(col);
          setFocusedColIdx(Math.max(0, focusedColIdx() - 1));
          return;
        }
      }
      if (!e.shiftKey && (props.onDeleteNode || props.onBulkDeleteNodes)) {
        e.preventDefault();
        e.stopPropagation();
        const sel = selectedIds();
        if (sel.length > 0 && props.onBulkDeleteNodes) {
          const selSet = new Set(sel);
          const targets = visibleNodes().filter((n) => selSet.has(n.id));
          if (targets.length > 0) {
            const remaining = rows.filter((r) => !selSet.has(r.id));
            const fallback =
              rows.slice(curIdx + 1).find((r) => !selSet.has(r.id))?.id ??
              remaining[remaining.length - 1]?.id ??
              null;
            props.onBulkDeleteNodes(targets);
            setSelectedIds([]);
            setFocusedNodeId(fallback);
            return;
          }
        }
        if (props.onDeleteNode) {
          const fallback = rows[curIdx + 1]?.id ?? rows[curIdx - 1]?.id ?? null;
          props.onDeleteNode(focused);
          setFocusedNodeId(fallback);
        }
      }
    }
  }

  return { handleTriageKeyDown, enterRows };
}
