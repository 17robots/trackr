import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { writeClipboardText } from "../clipboardText";
import {
  formulaExprOf,
  isComputedField,
  isMultiSelectField,
  tagColorForValue,
  parseCheckboxValue,
  relationTargetOf,
  rollupSpecOf,
  type ColumnSummaryAgg,
  type PropValue,
  type TrackrNode,
} from "../api";
import { isTypingTarget } from "../shortcuts";
import { isNarrowViewport } from "../app/mobile";
import { fieldValueOf, isStatusLikeCol, propTypeIcon, UNASSIGNED_GROUP } from "../collectionEngine";
import { clearNodeDrag, isDragLeavingElement } from "../dragTransfer";
import {
  buildTableSubItemTree,
  formatTableRangeTsv,
  isDateLikeColumn,
  summarizeColumn,
  VIRTUAL_TABLE_MIN_ROWS,
  virtualSliceWindow,
  type ExtendedColumnSummaryAgg,
} from "./collectionHelpers";
import { createElementScrollWindow } from "./tableVirtualization";
import { createKeySelector, createSetSelector, shallowArrayEqual } from "../reactive";
import { parseSummaryNumber } from "./collectionLabels";
import { parseExtendedRollupSpec } from "../formulas";
import { rowActionNeedsIcon } from "./rowActions";
import {
  IconChevronsUpDown,
  IconGripVertical,
  IconLink,
  IconList,
  IconPlay,
  ViewTypeIcon,
} from "../Icons";
import type { CollectionCtx } from "./context";

// The table view: sortable, resizable, draggable column headers, grouped or
// virtualized rows, the inline quick-add row and the column summary footer.
export function TableView(p: { ctx: CollectionCtx }) {
  const {
    props,
    refs,
    collapsedGroups,
    setCollapsedGroups,
    toggleGroupCollapsed,
    setTableEl,
    isRowRenaming,
    setRenamingNode,
    colMenu,
    setColMenu,
    addPropMenu,
    setAddPropMenu,
    quickAddText,
    setQuickAddText,
    quickAddExpanded,
    setQuickAddExpanded,
    quickAddProps,
    setQuickAddProps,
    searchQuery,
    setSearchQuery,
    hasActiveFilter,
    selectedIds,
    setSelectedIds,
    selectedIdSet,
    expandedParents,
    setExpandedParents,
    tableRangeSel,
    setTableRangeSel,
    dragColName,
    setDragColName,
    dragOverColName,
    setDragOverColName,
    colWidthOverrides,
    setColWidthOverrides,
    dragRowId,
    setDragRowId,
    setDragOverRowId,
    focusedNodeId,
    focusedColIdx,
    setFocusedNodeId,
    setFocusedColIdx,
    isRowFocused,
    isCellFocusedKey,
    isRowDragOver,
    poolNodes,
    effectiveModelForm,
    fieldByCol,
    colorsForCol,
    activeView,
    visibleColumns,
    activeSorts,
    visibleNodes,
    activeVisibleRows,
    displayedNodes,
    totalRowCount,
    serverQueryRes,
    navRows,
    virtualTableWindow,
    virtualGroupedTableWindow,
    activeRowGroups,
    openRowContextMenu,
    openColEditPopover,
    openAddPropPopover,
    refocusCollection,
    beginItemDrag,
    toggleSelectRow,
    moveVisibleColumnOrder,
    reorderColumnDrop,
    patchActiveView,
    reorderRowDrop,
    setColSummary,
    currentOptionsForCol,
    openTableQuickAdd,
    submitQuickAdd,
    handleQuickAddKeyDown,
    handleQuickAddPaste,
    renderEditableTitle,
    renderTableCell,
    openNodeWithEvent,
    highlightClassFor,
    hasRowActions,
    rowActionsForItem,
  } = p.ctx;

  let cleanupColResize: (() => void) | null = null;
  let cleanupCellFillDrag: (() => void) | null = null;
  onCleanup(() => {
    cleanupColResize?.();
    cleanupColResize = null;
    cleanupCellFillDrag?.();
    cleanupCellFillDrag = null;
  });

  const isLocked = () => Boolean(activeView().locked);

  function startColResize(col: string, e: PointerEvent) {
    if (isLocked()) return;
    e.preventDefault();
    e.stopPropagation();
    cleanupColResize?.();
    const th = (e.currentTarget as HTMLElement).closest("th");
    const startX = e.clientX;
    const startWidth = th ? th.getBoundingClientRect().width : (activeView().colWidths?.[col] ?? 150);
    let latestWidth = Math.round(startWidth);
    let rafId = 0;

    const onMove = (mv: PointerEvent) => {
      latestWidth = Math.max(64, Math.min(520, Math.round(startWidth + (mv.clientX - startX))));
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        setColWidthOverrides((prev) => ({ ...prev, [col]: latestWidth }));
      });
    };
    const detach = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      cleanupColResize = null;
    };
    const onUp = () => {
      detach();
      const nextWidths = { ...(activeView().colWidths ?? {}), [col]: latestWidth };
      patchActiveView({ colWidths: nextWidths });
      setColWidthOverrides((prev) => {
        const rest = { ...prev };
        delete rest[col];
        return rest;
      });
    };
    cleanupColResize = detach;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function autoFitOrResetColWidth(col: string, thEl: HTMLElement | null) {
    if (isLocked()) return;
    const saved = activeView().colWidths;
    if (saved && saved[col] !== undefined) {
      const nextWidths = { ...saved };
      delete nextWidths[col];
      patchActiveView({ colWidths: Object.keys(nextWidths).length > 0 ? nextWidths : undefined });
      return;
    }
    const table = thEl?.closest("table");
    if (!table || !thEl) return;
    const colIndex = Array.from(thEl.parentElement?.children ?? []).indexOf(thEl);
    if (colIndex < 0) return;
    let maxW = 96;
    const rows = table.querySelectorAll("tbody tr");
    const limit = Math.min(rows.length, 60);
    for (let i = 0; i < limit; i++) {
      const cell = rows[i].children[colIndex] as HTMLElement | undefined;
      if (!cell) continue;
      const measured = Math.ceil(cell.scrollWidth) + 20;
      if (measured > maxW) maxW = measured;
    }
    const fitted = Math.max(84, Math.min(480, maxW));
    patchActiveView({ colWidths: { ...(saved ?? {}), [col]: fitted } });
  }

  function toggleTitleSort() {
    if (isLocked()) return;
    const sorts = activeSorts();
    const idx = sorts.findIndex((s) => s.field === "title");
    let next: Array<{ field: string; dir: "asc" | "desc" }>;
    if (idx < 0) {
      next = [{ field: "title", dir: "asc" }, ...sorts];
    } else if (sorts[idx].dir === "asc") {
      next = sorts.map((s, i) => (i === idx ? { ...s, dir: "desc" as const } : s));
    } else {
      next = sorts.filter((_, i) => i !== idx);
    }
    patchActiveView({
      sorts: next.length > 0 ? next : undefined,
      sortField: next[0]?.field,
      sortDir: next[0]?.dir,
    });
  }

  function defaultWidthForTableCol(col: string): number | undefined {
    if (!(props.onSaveFieldSpec || props.onAddProperty)) return undefined;
    if (col === "__title__") return 240;
    const f = fieldByCol(col);
    const w = f?.widget ?? "";
    if (w === "checkbox") return 76;
    if (w === "number" || w === "duration" || w === "size") return 104;
    if (w === "date" || w === "datetime") return 124;
    if (f && isMultiSelectField(f)) return 165;
    if (w === "select") return 126;
    if (w === "tags") return 165;
    if (w === "relation" || (f && relationTargetOf(f))) return 160;
    if (w === "url" || w === "email") return 185;
    if (f && isComputedField(f)) return 120;
    return 155;
  }

  function widthForTableCol(col: string): number | undefined {
    const ov = colWidthOverrides()[col];
    if (ov !== undefined) return ov;
    const saved = activeView().colWidths?.[col];
    if (saved !== undefined) return saved;
    return defaultWidthForTableCol(col);
  }

  function colNeedsPool(col: string): boolean {
    if (col === "page" || col === "collection") return true;
    const f = fieldByCol(col);
    return Boolean(f && (isComputedField(f) || relationTargetOf(f)));
  }

  function computeColSummary(col: string, agg: ColumnSummaryAgg | ExtendedColumnSummaryAgg): string {
    if (agg === "none") return "";
    const sq = serverQueryRes();
    if (sq && agg === "count") return String(sq.total);
    const rows = activeVisibleRows();
    const form = effectiveModelForm();
    const pool = colNeedsPool(col) ? poolNodes() : rows;
    return summarizeColumn(rows, col, agg, (n) =>
      fieldValueOf(n, col, pool, form, props.formsByModel, props.collectionNameByNodeId),
    );
  }

  const [addingSubForId, setAddingSubForId] = createSignal<number | null>(null);
  const [subItemDraft, setSubItemDraft] = createSignal("");
  const [dragOverGroupLabel, setDragOverGroupLabel] = createSignal<string | null>(null);
  const [subItemMenuOpen, setSubItemMenuOpen] = createSignal(false);
  const [subItemHighlighted, setSubItemHighlighted] = createSignal(0);
  let subItemAnchorEl: HTMLDivElement | undefined;
  let subItemTriggerEl: HTMLButtonElement | undefined;

  const relationFieldOptions = createMemo(() =>
    visibleColumns().filter((c) => {
      const f = fieldByCol(c);
      return Boolean(f && relationTargetOf(f));
    }),
  );
  const subItemField = () => (activeView().tableSubItemField || "").trim();
  const subItemOptions = createMemo(() => {
    const opts: Array<{ value: string; label: string; kind: "flat" | "parent" | "relation" }> = [
      { value: "", label: "Flat", kind: "flat" },
      { value: "_parent", label: "Nested pages", kind: "parent" },
    ];
    for (const col of relationFieldOptions()) {
      opts.push({ value: col, label: `By ${col}`, kind: "relation" });
    }
    return opts;
  });
  const activeSubItemOption = createMemo(
    () => subItemOptions().find((o) => o.value === subItemField()) ?? subItemOptions()[0],
  );
  function renderSubItemIcon(kind: "flat" | "parent" | "relation", size = 14) {
    if (kind === "parent") return <ViewTypeIcon type="tree" size={size} />;
    if (kind === "relation") return <IconLink size={Math.max(12, size - 1)} />;
    return <IconList size={size} />;
  }
  function openSubItemMenu() {
    if (isLocked()) return;
    const idx = Math.max(
      0,
      subItemOptions().findIndex((o) => o.value === subItemField()),
    );
    setSubItemHighlighted(idx);
    setSubItemMenuOpen(true);
  }
  function closeSubItemMenu(returnFocus = false) {
    setSubItemMenuOpen(false);
    if (returnFocus) subItemTriggerEl?.focus();
  }
  function selectSubItemOption(value: string) {
    if (isLocked()) return;
    patchActiveView({ tableSubItemField: value || undefined });
    closeSubItemMenu(true);
  }
  function handleSubItemTriggerKeyDown(e: KeyboardEvent) {
    if (isLocked()) return;
    if (!subItemMenuOpen() && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      e.stopPropagation();
      openSubItemMenu();
    }
  }
  createEffect(
    () => isLocked(),
    (locked) => {
      if (locked && subItemMenuOpen()) {
        setSubItemMenuOpen(false);
      }
    },
  );
  createEffect(
    () => subItemMenuOpen(),
    (open) => {
      if (!open) return;
      const onPointerDown = (e: PointerEvent) => {
        const target = e.target as Node | null;
        if (target && subItemAnchorEl?.contains(target)) return;
        setSubItemMenuOpen(false);
      };
      const onKeyDown = (e: KeyboardEvent) => {
        const opts = subItemOptions();
        if (opts.length === 0) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          closeSubItemMenu(true);
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          setSubItemHighlighted((i) => (i + 1) % opts.length);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          setSubItemHighlighted((i) => (i - 1 + opts.length) % opts.length);
        } else if (e.key === "Home") {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          setSubItemHighlighted(0);
        } else if (e.key === "End") {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          setSubItemHighlighted(opts.length - 1);
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          const picked = opts[subItemHighlighted()];
          if (picked) selectSubItemOption(picked.value);
        } else if (e.key === "Tab") {
          setSubItemMenuOpen(false);
        }
      };
      document.addEventListener("pointerdown", onPointerDown, true);
      window.addEventListener("keydown", onKeyDown, true);
      return () => {
        document.removeEventListener("pointerdown", onPointerDown, true);
        window.removeEventListener("keydown", onKeyDown, true);
      };
    },
  );
  const hasAnyParentLinks = createMemo(() => {
    const rows = displayedNodes();
    const ids = new Set(rows.map((n) => n.id));
    return rows.some((n) => n.parent_id !== null && ids.has(n.parent_id));
  });
  const showSubItemSelector = () =>
    Boolean(subItemField()) || hasAnyParentLinks() || relationFieldOptions().length > 0 || Boolean(props.onQuickCreate);

  interface SubItemRowMeta {
    depth: number;
    childCount: number;
    doneCount: number;
  }

  const subItemTreeState = createMemo(() => {
    const f = subItemField();
    if (!f || activeRowGroups()) return null;
    const built = buildTableSubItemTree(visibleNodes(), f, expandedParents());
    const nodes: TrackrNode[] = new Array(built.length);
    const metaById = new Map<number, SubItemRowMeta>();
    for (let i = 0; i < built.length; i++) {
      const r = built[i];
      nodes[i] = r.node;
      metaById.set(r.node.id, { depth: r.depth, childCount: r.childCount, doneCount: r.doneCount });
    }
    return { nodes, metaById };
  });

  const subItemScroll = createElementScrollWindow({
    enabled: () => (subItemTreeState()?.nodes.length ?? 0) > VIRTUAL_TABLE_MIN_ROWS,
    headerOffset: (el) => {
      const tbl = el as HTMLTableElement;
      return tbl.tHead ? tbl.tHead.getBoundingClientRect().height : 36;
    },
  });

  const virtualSubItemWindow = createMemo(
    () => {
      const st = subItemTreeState();
      if (!st) return { items: [] as TrackrNode[], topPad: 0, bottomPad: 0 };
      if (st.nodes.length <= VIRTUAL_TABLE_MIN_ROWS) {
        return { items: st.nodes, topPad: 0, bottomPad: 0 };
      }
      const fid = focusedNodeId();
      const focusIdx = fid !== null ? st.nodes.findIndex((n) => n.id === fid) : -1;
      return virtualSliceWindow(
        st.nodes,
        subItemScroll.viewportHeight(),
        subItemScroll.scrollTop(),
        focusIdx,
        VIRTUAL_TABLE_MIN_ROWS,
      );
    },
    {
      equals: (a, b) =>
        a.topPad === b.topPad &&
        a.bottomPad === b.bottomPad &&
        shallowArrayEqual(a.items, b.items),
    },
  );

  const isRowSelected = createSetSelector(selectedIdSet);
  const isParentExpanded = createSetSelector(expandedParents);
  const isAddingSubFor = createKeySelector(addingSubForId);

  const allVisibleSelected = createMemo(() => {
    const sel = selectedIdSet();
    const vis = displayedNodes();
    if (vis.length === 0 || sel.size < vis.length) return false;
    for (let i = 0; i < vis.length; i++) {
      if (!sel.has(vis[i].id)) return false;
    }
    return true;
  });

  const activeRowGroupMap = createMemo(() => {
    const groups = activeRowGroups();
    if (!groups) return null;
    const m = new Map<string, TrackrNode[]>();
    for (const [label, list] of groups) m.set(label, list);
    return m;
  });

  const activeRowGroupLabels = createMemo(
    () => (activeRowGroups() ?? []).map(([label]) => label),
    { equals: shallowArrayEqual },
  );

  function expandAllSubItems() {
    const allIds = new Set<number>(visibleNodes().map((n) => n.id));
    setExpandedParents(allIds);
  }
  function collapseAllSubItems() {
    setExpandedParents(new Set<number>());
  }
  function setAllGroupsCollapsed(collapsed: boolean) {
    const groups = activeRowGroups();
    if (!groups) return;
    const next: Record<string, boolean> = {};
    if (collapsed) {
      for (const [label] of groups) next[label] = true;
    }
    setCollapsedGroups(next);
  }

  function toggleParentExpanded(id: number) {
    setExpandedParents((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function submitInlineSubItem(ev: SubmitEvent, parentNode: TrackrNode) {
    ev.preventDefault();
    const title = subItemDraft().trim();
    const field = subItemField();
    if (!title || !props.onQuickCreate || !field) return;
    setSubItemDraft("");
    setAddingSubForId(null);
    setExpandedParents((prev) => {
      const next = new Set(prev);
      next.add(parentNode.id);
      return next;
    });
    const initProps: Record<string, PropValue> =
      field === "_parent" ? {} : { [field]: parentNode.id };
    await props.onQuickCreate(
      title,
      initProps,
      field === "_parent" ? { parentId: parentNode.id } : undefined,
    );
  }

  let localTableEl: HTMLTableElement | undefined;
  const [fillTargetIds, setFillTargetIds] = createSignal<{ colIdx: number; rowIds: Set<number> } | null>(null);
  let highlightedRangeCells: HTMLElement[] = [];

  createEffect(
    () => {
      const fill = fillTargetIds();
      const rng = tableRangeSel();
      if (!fill && !rng) return [null, null, null, null] as const;
      // Track `navRows()` and the active virtual window so scrolled-in rows receive highlight classes.
      const win = activeRowGroups()
        ? (subItemField() ? null : virtualGroupedTableWindow())
        : subItemTreeState()
          ? virtualSubItemWindow()
          : virtualTableWindow();
      return [fill, rng, navRows(), win] as const;
    },
    ([fill, rng, rows]) => {
      if (highlightedRangeCells.length > 0) {
        for (let i = 0; i < highlightedRangeCells.length; i++) {
          highlightedRangeCells[i].classList.remove("cell-fill-target", "cell-in-range");
        }
        highlightedRangeCells = [];
      }
      const tbl = localTableEl;
      if (!tbl || (!fill && !rng)) return;
      if (fill) {
        for (const id of fill.rowIds) {
          const td = tbl.querySelector<HTMLElement>(`tr[data-item-id="${id}"] td[data-col-idx="${fill.colIdx}"]`);
          if (td) {
            td.classList.add("cell-fill-target");
            highlightedRangeCells.push(td);
          }
        }
      }
      if (rng && rows) {
        const minR = Math.min(rng.r0, rng.r1);
        const maxR = Math.max(rng.r0, rng.r1);
        const minC = Math.min(rng.c0, rng.c1);
        const maxC = Math.max(rng.c0, rng.c1);
        for (let r = minR; r <= maxR; r++) {
          const row = rows[r];
          if (!row) continue;
          for (let c = minC; c <= maxC; c++) {
            const td = tbl.querySelector<HTMLElement>(`tr[data-item-id="${row.id}"] td[data-col-idx="${c}"]`);
            if (td) {
              td.classList.add("cell-in-range");
              highlightedRangeCells.push(td);
            }
          }
        }
      }
    },
  );

  function startCellFillDrag(handleEl: HTMLElement, e: PointerEvent) {
    if (!props.onQuickPropChange) return;
    const srcId = Number(handleEl.dataset.fillNodeId);
    const col = handleEl.dataset.fillCol || "";
    const colIdx = Number(handleEl.dataset.fillColIdx);
    if (!Number.isFinite(srcId) || !col) return;
    const rows = navRows();
    const startIdx = rows.findIndex((r) => r.id === srcId);
    if (startIdx < 0) return;
    const sourceNode = rows[startIdx];
    const sourceVal = sourceNode.props[col] ?? "";
    e.preventDefault();
    e.stopPropagation();
    cleanupCellFillDrag?.();
    setTableRangeSel(null);

    let currentTargets: TrackrNode[] = [];
    const onMove = (ev: PointerEvent) => {
      const hit = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const tr = hit?.closest<HTMLElement>("tr[data-item-id]");
      if (!tr) return;
      const hoverId = Number(tr.dataset.itemId);
      const endIdx = rows.findIndex((r) => r.id === hoverId);
      if (endIdx < 0) return;
      const lo = Math.min(startIdx, endIdx);
      const hi = Math.max(startIdx, endIdx);
      currentTargets = rows.slice(lo, hi + 1).filter((r) => r.id !== srcId);
      setFillTargetIds({ colIdx, rowIds: new Set(currentTargets.map((r) => r.id)) });
    };
    const detach = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      cleanupCellFillDrag = null;
      setFillTargetIds(null);
    };
    const onCancel = () => {
      detach();
    };
    const onUp = () => {
      const targets = currentTargets;
      detach();
      if (targets.length === 0) return;
      const batchUpdate = (
        props as {
          onBatchUpdateProps?: (
            updates: Array<{ node: TrackrNode; patch: Record<string, PropValue> }>,
            label?: string,
          ) => void;
        }
      ).onBatchUpdateProps;
      if (targets.length > 1 && batchUpdate) {
        batchUpdate(
          targets.map((node) => ({ node, patch: { [col]: sourceVal } })),
          `Fill ${col} (${targets.length} rows)`,
        );
        return;
      }
      for (const target of targets) {
        props.onQuickPropChange?.(target, col, sourceVal);
      }
    };
    cleanupCellFillDrag = detach;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  function handleTableShiftClick(e: MouseEvent) {
    if (!e.shiftKey) {
      if (tableRangeSel()) setTableRangeSel(null);
      return;
    }
    const td = (e.target as HTMLElement | null)?.closest<HTMLElement>("td[data-col-idx]");
    const tr = td?.closest<HTMLElement>("tr[data-item-id]");
    if (!td || !tr) return;
    const targetRowId = Number(tr.dataset.itemId);
    const targetColIdx = Number(td.dataset.colIdx);
    const rows = navRows();
    const r1 = rows.findIndex((r) => r.id === targetRowId);
    const anchorRowId = focusedNodeId();
    const r0 = anchorRowId !== null ? rows.findIndex((r) => r.id === anchorRowId) : r1;
    const c0 = focusedColIdx();
    if (r0 < 0 || r1 < 0) return;
    e.preventDefault();
    e.stopPropagation();
    setTableRangeSel({ r0, c0, r1, c1: targetColIdx });
  }

  function handleTableKeyDown(e: KeyboardEvent) {
    const rng = tableRangeSel();
    if (!rng) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c") {
      const pool = poolNodes();
      const form = effectiveModelForm();
      const tsv = formatTableRangeTsv(navRows(), visibleColumns(), rng, (node, col) =>
        fieldValueOf(node, col, pool, form, props.formsByModel, props.collectionNameByNodeId),
      );
      if (tsv) {
        e.preventDefault();
        e.stopPropagation();
        void writeClipboardText(tsv);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setTableRangeSel(null);
    }
  }

  return (
    <>
      <Show when={totalRowCount() > 0 || Boolean(subItemField()) || Boolean(activeRowGroups()) || activeView().tableWrapCells}>
      <div class="table-subitem-bar" onPointerDown={(e) => e.stopPropagation()}>
        <Show when={showSubItemSelector()}>
          <span class="muted">Sub-items</span>
          <div class="popover-anchor table-subitem-anchor" ref={subItemAnchorEl}>
            <button
              type="button"
              ref={subItemTriggerEl}
              class={
                subItemMenuOpen()
                  ? "table-subitem-trigger active"
                  : subItemField()
                    ? "table-subitem-trigger has-value"
                    : "table-subitem-trigger"
              }
              aria-label="Sub-items grouping"
              aria-haspopup="listbox"
              aria-expanded={subItemMenuOpen() ? "true" : "false"}
              data-value={subItemField()}
              disabled={isLocked()}
              title={isLocked() ? "View is locked" : "Choose how sub-items are grouped"}
              onClick={() => {
                if (isLocked()) return;
                if (subItemMenuOpen()) closeSubItemMenu();
                else openSubItemMenu();
              }}
              onKeyDown={handleSubItemTriggerKeyDown}
            >
              <span class="base-view-icon">
                {renderSubItemIcon(activeSubItemOption().kind, 14)}
              </span>
              <span class="table-subitem-trigger-label">{activeSubItemOption().label}</span>
              <span class="base-caret" aria-hidden="true">
                <IconChevronsUpDown size={12} />
              </span>
            </button>
            <Show when={subItemMenuOpen()}>
              <div
                class="base-popover subitem-popover"
                role="listbox"
                aria-label="Sub-items grouping"
              >
                <div class="popover-list">
                  <For each={subItemOptions()}>
                    {(opt, idx) => {
                      const isCur = () => subItemField() === opt.value;
                      const isHi = () => subItemHighlighted() === idx();
                      return (
                        <button
                          type="button"
                          role="option"
                          aria-selected={isCur() ? "true" : "false"}
                          class={`popover-item${isCur() ? " active" : ""}${isHi() ? " kbd-highlighted" : ""}`}
                          onMouseEnter={() => setSubItemHighlighted(idx())}
                          onClick={() => selectSubItemOption(opt.value)}
                        >
                          <span class="base-view-icon">
                            {renderSubItemIcon(opt.kind, 14)}
                          </span>
                          <span class="popover-item-label">{opt.label}</span>
                          <Show when={isCur()}>
                            <span class="popover-check" aria-hidden="true">
                              ✓
                            </span>
                          </Show>
                        </button>
                      );
                    }}
                  </For>
                </div>
              </div>
            </Show>
          </div>
          <Show when={subItemField()}>
            <button
              type="button"
              class="ghost-pill"
              title="Expand all sub-item rows"
              onClick={expandAllSubItems}
            >
              Expand all
            </button>
            <button
              type="button"
              class="ghost-pill"
              title="Collapse all sub-item rows"
              onClick={collapseAllSubItems}
            >
              Collapse all
            </button>
          </Show>
        </Show>
        <Show when={activeRowGroups()}>
          {(groups) => {
            const allCollapsed = () =>
              groups().length > 0 && groups().every(([lbl]) => Boolean(collapsedGroups()[lbl]));
            return (
              <button
                type="button"
                class="ghost-pill"
                title={allCollapsed() ? "Expand all groups" : "Collapse all groups"}
                onClick={() => setAllGroupsCollapsed(!allCollapsed())}
              >
                {allCollapsed() ? "▾ Expand groups" : "▸ Collapse groups"}
              </button>
            );
          }}
        </Show>
        <button
          type="button"
          class={activeView().tableWrapCells ? "ghost-pill active" : "ghost-pill"}
          style="margin-left: auto"
          disabled={isLocked()}
          title={isLocked() ? "View is locked" : "Wrap long cell text across multiple lines"}
          onClick={() => {
            if (!isLocked()) patchActiveView({ tableWrapCells: !activeView().tableWrapCells });
          }}
        >
          ↩ Wrap cells
        </button>
      </div>
      </Show>
      <div class="table-wrap" tabindex={-1} onKeyDown={handleTableKeyDown}>
      <table
        class={activeView().tableWrapCells ? "data-table wrap-cells" : "data-table"}
        ref={(el) => {
          localTableEl = el;
          setTableEl(el);
          subItemScroll.setEl(el);
        }}
        onPointerDown={(e) => {
          const handle = (e.target as HTMLElement | null)?.closest<HTMLElement>(".table-cell-fill-handle");
          if (handle) startCellFillDrag(handle, e);
        }}
        onClick={handleTableShiftClick}
      >
        <thead>
          <tr>
            <th
              class="table-name-th"
              style={
                widthForTableCol("__title__")
                  ? { width: `${widthForTableCol("__title__")}px`, "min-width": `${widthForTableCol("__title__")}px` }
                  : undefined
              }
            >
              <div class="table-name-th-inner">
                {(() => {
                  const titleSortIdx = () => activeSorts().findIndex((s) => s.field === "title");
                  const titleSortRule = () => {
                    const i = titleSortIdx();
                    return i >= 0 ? activeSorts()[i] : null;
                  };
                  return (
                    <button
                      type="button"
                      class="table-col-th-btn table-name-th-btn"
                      title={isLocked() ? "Name (view is locked)" : "Click to sort by Name"}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleTitleSort();
                      }}
                    >
                      <span>Name</span>
                      <Show when={titleSortRule()}>
                        {(sr) => (
                          <span class="table-col-sort-arrow">
                            {sr().dir === "desc" ? "↓" : "↑"}
                            <Show when={activeSorts().length > 1}>
                              <sup class="table-col-sort-rank">{titleSortIdx() + 1}</sup>
                            </Show>
                          </span>
                        )}
                      </Show>
                    </button>
                  );
                })()}
                <input
                  type="checkbox"
                  class={
                    selectedIds().length > 0
                      ? "row-check-box visible"
                      : "row-check-box"
                  }
                  title="Select all visible rows"
                  checked={allVisibleSelected()}
                  onChange={(e) => {
                    if (e.currentTarget.checked) {
                      setSelectedIds(visibleNodes().map((n) => n.id));
                    } else {
                      setSelectedIds([]);
                    }
                  }}
                />
              </div>
              <Show when={!isLocked()}>
                <span
                  class="th-resize-handle"
                  title="Drag to resize · Double-click to auto-fit/reset"
                  onPointerDown={(e) => startColResize("__title__", e)}
                  onDblClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    autoFitOrResetColWidth("__title__", e.currentTarget.closest("th"));
                  }}
                />
              </Show>
            </th>
            <For each={visibleColumns()}>
              {(col) => {
                const f = () => fieldByCol(col);
                const prefix = () => {
                  const fld = f();
                  if (!fld) return "";
                  if (formulaExprOf(fld) !== null) return "ƒ ";
                  if (parseExtendedRollupSpec(fld) !== null || rollupSpecOf(fld) !== null) return "Σ ";
                  return "";
                };
                const sortRankIdx = () =>
                  activeSorts().findIndex((s) => s.field === col);
                const sortRuleHere = () => {
                  const i = sortRankIdx();
                  return i >= 0 ? activeSorts()[i] : null;
                };
                const colW = () => widthForTableCol(col);
                return (
                  <th
                    data-col-name={col}
                    class={[
                      "table-prop-th",
                      dragOverColName() === col ? "col-drop-target" : "",
                      dragColName() === col ? "col-dragging" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    style={
                      colW()
                        ? { width: `${colW()}px`, "min-width": `${colW()}px` }
                        : undefined
                    }
                    draggable={!isLocked() ? "true" : "false"}
                    onDragStart={(e) => {
                      if (isLocked()) {
                        e.preventDefault();
                        return;
                      }
                      setDragColName(col);
                      e.dataTransfer?.setData("application/x-trackr-col", col);
                      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragOver={(e) => {
                      if (isLocked() || !dragColName() || dragColName() === col) return;
                      e.preventDefault();
                      if (dragOverColName() !== col) setDragOverColName(col);
                    }}
                    onDragLeave={(e) => {
                      if (isDragLeavingElement(e) && dragOverColName() === col) {
                        setDragOverColName(null);
                      }
                    }}
                    onDrop={(e) => {
                      if (isLocked()) return;
                      e.preventDefault();
                      const src = dragColName();
                      setDragColName(null);
                      setDragOverColName(null);
                      if (src && src !== col) reorderColumnDrop(src, col);
                    }}
                    onDragEnd={() => {
                      setDragColName(null);
                      setDragOverColName(null);
                    }}
                  >
                    <button
                      type="button"
                      class={
                        colMenu()?.col === col
                          ? "table-col-th-btn active"
                          : "table-col-th-btn"
                      }
                      title={
                        isLocked()
                          ? `${col} (view is locked)`
                          : `Click to edit or sort "${col}" · Drag or Alt+h/l to reorder`
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isLocked()) return;
                        if (colMenu()?.col === col) {
                          setColMenu(null);
                          return;
                        }
                        openColEditPopover(col, e.currentTarget, false);
                      }}
                      onKeyDown={(e) => {
                        const k = e.key.toLowerCase();
                        const isLeft = k === "h" || e.key === "ArrowLeft";
                        const isRight = k === "l" || e.key === "ArrowRight";
                        if (!e.ctrlKey && !e.metaKey && e.altKey && !e.shiftKey && (isLeft || isRight)) {
                          if (isLocked()) return;
                          e.preventDefault();
                          e.stopPropagation();
                          if (moveVisibleColumnOrder(col, isLeft ? -1 : 1)) {
                            queueMicrotask(() => {
                              const movedBtn = refs.root?.querySelector(
                                `th[data-col-name="${CSS.escape(col)}"] .table-col-th-btn`,
                              );
                              if (movedBtn instanceof HTMLElement) {
                                movedBtn.focus({ preventScroll: true });
                                movedBtn.scrollIntoView({ block: "nearest", inline: "nearest" });
                              }
                            });
                          }
                          return;
                        }
                        if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (isLeft || isRight)) {
                          const btns = Array.from(
                            refs.root?.querySelectorAll(".table-col-th-btn") ?? [],
                          );
                          const idx = btns.indexOf(e.currentTarget);
                          const nextIdx = idx + (isLeft ? -1 : 1);
                          if (idx >= 0 && nextIdx >= 0 && nextIdx < btns.length) {
                            e.preventDefault();
                            e.stopPropagation();
                            const nextBtn = btns[nextIdx] as HTMLElement;
                            nextBtn.focus({ preventScroll: true });
                            nextBtn.scrollIntoView({ block: "nearest", inline: "nearest" });
                          }
                        }
                      }}
                    >
                      <Show when={prefix()} fallback={<span class="th-type-glyph">{propTypeIcon(f())}</span>}>
                        <span class="computed-glyph">{prefix()}</span>
                      </Show>
                      <span>{col}</span>
                      <Show when={sortRuleHere()}>
                        {(sr) => (
                          <span class="table-col-sort-arrow">
                            {sr().dir === "desc" ? "↓" : "↑"}
                            <Show when={activeSorts().length > 1}>
                              <sup class="table-col-sort-rank">{sortRankIdx() + 1}</sup>
                            </Show>
                          </span>
                        )}
                      </Show>
                    </button>
                    <Show when={!isLocked()}>
                      <span
                        class="th-resize-handle"
                        title="Drag to resize · Double-click to auto-fit/reset"
                        onPointerDown={(e) => startColResize(col, e)}
                        onDblClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          autoFitOrResetColWidth(col, e.currentTarget.closest("th"));
                        }}
                      />
                    </Show>
                  </th>
                );
              }}
            </For>
            <Show when={hasRowActions()}>
              <th class="table-actions-th">Actions</th>
            </Show>
            <Show when={!isLocked() && (props.onSaveFieldSpec || props.onAddProperty)}>
              <th class="table-add-col-th">
                <button
                  type="button"
                  class="icon-btn add-prop-trigger"
                  title="Add property (Text, Number, Select, Multi-Select, Checkbox, Date, URL, Email, Relation, Formula, Rollup)"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (addPropMenu() !== null) {
                      setAddPropMenu(null);
                    } else {
                      openAddPropPopover(e.currentTarget);
                    }
                  }}
                >
                  +
                </button>
              </th>
            </Show>
          </tr>
        </thead>
        <tbody>
          {(() => {
            const renderTableRow = (
              n: TrackrNode,
              getTreeMeta?: () => SubItemRowMeta | undefined,
            ) => {
              const treeMeta = () => getTreeMeta?.();
              const isChecked = () => isRowSelected(n.id);
              const isExpanded = () => isParentExpanded(n.id);
              const canCreateSub = () =>
                Boolean(treeMeta() && subItemField() && props.onQuickCreate);
              return (
                <>
                <tr
                  data-item-id={n.id}
                  draggable={!isRowRenaming(n.id) ? "true" : "false"}
                  class={[
                    isChecked() ? "row-selected" : "",
                    isRowFocused(n.id) ? "row-focused" : "",
                    isRowDragOver(n.id) ? "row-drag-over" : "",
                    highlightClassFor(n.id),
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onDragStart={(e) => {
                    if (isTypingTarget(e.target)) {
                      e.preventDefault();
                      return;
                    }
                    setDragRowId(n.id);
                    beginItemDrag(n, e);
                  }}
                  onDragEnd={() => {
                    setDragRowId(null);
                    setDragOverRowId(null);
                    clearNodeDrag();
                  }}
                  onDragOver={(e) => {
                    if (dragRowId() === null || dragRowId() === n.id) return;
                    e.preventDefault();
                    setDragOverRowId(n.id);
                  }}
                  onDragLeave={(e) => {
                    if (isDragLeavingElement(e) && isRowDragOver(n.id)) {
                      setDragOverRowId(null);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const src = dragRowId();
                    setDragRowId(null);
                    setDragOverRowId(null);
                    if (src !== null && src !== n.id) reorderRowDrop(src, n.id);
                  }}
                  onClick={(e) => {
                    if (!e.shiftKey) setFocusedNodeId(n.id);
                  }}
                  onContextMenu={(e) => openRowContextMenu(n, e)}
                >
                  <td
                    data-col-idx={0}
                    class={
                      isCellFocusedKey(`${n.id}:0`)
                        ? "table-name-cell cell-focused"
                        : "table-name-cell"
                    }
                    onClick={(e) => {
                      if (e.shiftKey) return;
                      setFocusedNodeId(n.id);
                      setFocusedColIdx(0);
                      if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
                        e.preventDefault();
                        props.onOpenNodeNewTab(n);
                        return;
                      }
                      if (isNarrowViewport()) {
                        props.onOpenNode(n);
                        return;
                      }
                      if (props.onQuickRename) {
                        setRenamingNode(n.id);
                      } else {
                        props.onOpenNode(n);
                      }
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1 && props.onOpenNodeNewTab) {
                        e.preventDefault();
                        props.onOpenNodeNewTab(n);
                      }
                    }}
                  >
                    <div
                      class="table-name-cell-inner"
                      data-preview-node-id={n.id}
                      style={
                        (treeMeta()?.depth ?? 0) > 0
                          ? { "padding-left": `${(treeMeta()?.depth ?? 0) * 18}px` }
                          : undefined
                      }
                    >
                      <Show when={treeMeta()}>
                        <Show
                          when={(treeMeta()?.childCount ?? 0) > 0}
                          fallback={<span class="table-subitem-spacer" />}
                        >
                          <button
                            type="button"
                            class="table-subitem-toggle"
                            title={isExpanded() ? "Collapse sub-items" : "Expand sub-items"}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleParentExpanded(n.id);
                            }}
                          >
                            {isExpanded() ? "▾" : "▸"}
                          </button>
                        </Show>
                      </Show>
                      {renderEditableTitle(n, true)}
                      <Show when={(treeMeta()?.childCount ?? 0) > 0}>
                        <span
                          class="table-subitem-badge"
                          title={`${treeMeta()?.doneCount ?? 0} of ${treeMeta()?.childCount ?? 0} sub-items done`}
                        >
                          {(treeMeta()?.doneCount ?? 0) > 0
                            ? `${treeMeta()?.doneCount ?? 0}/${treeMeta()?.childCount ?? 0}`
                            : (treeMeta()?.childCount ?? 0)}
                        </span>
                      </Show>
                      <Show when={canCreateSub()}>
                        <button
                          type="button"
                          class="table-subitem-add-btn"
                          title={`Add sub-item under ${n.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setAddingSubForId(n.id);
                            setSubItemDraft("");
                          }}
                        >
                          +
                        </button>
                      </Show>
                      <Show when={!isRowRenaming(n.id)}>
                        <div class="table-row-actions">
                          <button
                            type="button"
                            class="table-open-pill"
                            title="Open page · Ctrl/⌘-click for new tab"
                            onClick={(e) => {
                              e.stopPropagation();
                              openNodeWithEvent(n, e);
                            }}
                            onAuxClick={(e) => {
                              if (e.button === 1 && props.onOpenNodeNewTab) {
                                e.preventDefault();
                                e.stopPropagation();
                                props.onOpenNodeNewTab(n);
                              }
                            }}
                          >
                            Open ↗
                          </button>
                          <span
                            class="row-drag-grip"
                            title="Drag to reorder or move outside collection"
                            draggable="true"
                            onClick={(e) => e.stopPropagation()}
                            onDragStart={(e) => {
                              e.stopPropagation();
                              setDragRowId(n.id);
                              beginItemDrag(n, e);
                            }}
                            onDragEnd={() => {
                              setDragRowId(null);
                              setDragOverRowId(null);
                              clearNodeDrag();
                            }}
                          >
                            <IconGripVertical size={12} />
                          </span>
                          <Show when={props.onDeleteNode}>
                            <button
                              type="button"
                              class="inline-rename-btn danger-hover"
                              title="Delete page"
                              onClick={(e) => {
                                e.stopPropagation();
                                props.onDeleteNode?.(n);
                              }}
                            >
                              ×
                            </button>
                          </Show>
                          <input
                            type="checkbox"
                            class={isChecked() ? "row-check-box visible" : "row-check-box"}
                            checked={isChecked()}
                            onClick={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              toggleSelectRow(n.id, e.shiftKey);
                            }}
                            onChange={() => {}}
                          />
                        </div>
                      </Show>
                      <button
                        type="button"
                        class="mobile-only-row-menu"
                        aria-label={`Row actions for ${n.title}`}
                        title="Row actions"
                        onClick={(e) => {
                          e.stopPropagation();
                          openRowContextMenu(n, e);
                        }}
                      >
                        ⋯
                      </button>
                    </div>
                  </td>
                  <For each={visibleColumns()}>
                    {(col, idx) => renderTableCell(n, col, idx() + 1)}
                  </For>
                  <Show when={hasRowActions()}>
                    <td class="table-actions-td" onClick={(e) => e.stopPropagation()}>
                      <div class="row-actions-strip">
                        <For each={rowActionsForItem(n)}>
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
                    </td>
                  </Show>
                  <Show when={!isLocked() && (props.onSaveFieldSpec || props.onAddProperty)}>
                    <td class="table-add-col-td" />
                  </Show>
                </tr>
                <Show when={isAddingSubFor(n.id)}>
                  <tr class="table-subitem-add-row">
                    <td colspan={totalColSpan()}>
                      <form
                        class="row"
                        style={`gap: 6px; padding-left: ${((treeMeta()?.depth ?? 0) + 1) * 18 + 24}px`}
                        onSubmit={(e) => void submitInlineSubItem(e, n)}
                      >
                        <input
                          type="text"
                          class="input compact"
                          style="max-width: 280px"
                          ref={(el) => queueMicrotask(() => el.focus())}
                          value={subItemDraft()}
                          onInput={(e) => setSubItemDraft(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.preventDefault();
                              setAddingSubForId(null);
                              setSubItemDraft("");
                            }
                          }}
                          placeholder={`New sub-item for ${n.title}…`}
                        />
                        <button type="submit" class="btn compact primary" disabled={!subItemDraft().trim()}>
                          Add
                        </button>
                        <button
                          type="button"
                          class="btn compact"
                          onClick={() => {
                            setAddingSubForId(null);
                            setSubItemDraft("");
                          }}
                        >
                          Cancel
                        </button>
                      </form>
                    </td>
                  </tr>
                </Show>
                </>
              );
            };

            const totalColSpan = () =>
              visibleColumns().length +
              1 +
              (hasRowActions() ? 1 : 0) +
              (!isLocked() && (props.onSaveFieldSpec || props.onAddProperty) ? 1 : 0);

            const renderGroupHeader = (
              groupLabel: string,
              countOrGet: number | (() => number),
              firstNodeOrGet: TrackrNode | undefined | (() => TrackrNode | undefined),
            ) => {
              const count = () => (typeof countOrGet === "function" ? countOrGet() : countOrGet);
              const firstNode = () =>
                typeof firstNodeOrGet === "function" ? firstNodeOrGet() : firstNodeOrGet;
              const isCollapsed = () => Boolean(collapsedGroups()[groupLabel]);
              const grpCol = () => activeView().groupBy ?? "";
              const canDropOnGroup = () => {
                const col = grpCol();
                if (!col || col === "page" || col === "collection" || col === "view") return false;
                const fld = fieldByCol(col);
                return !(fld && isComputedField(fld));
              };
              const grpColors = () => colorsForCol(grpCol());
              const isPillGroup = () =>
                groupLabel !== UNASSIGNED_GROUP &&
                isStatusLikeCol(grpCol(), fieldByCol(grpCol()));
              const groupSummaries = createMemo(() => {
                const summaries = activeView().colSummaries;
                if (!summaries) return [];
                const activeCols = visibleColumns().filter((col) => {
                  const agg = summaries[col];
                  return Boolean(agg && agg !== "none");
                });
                if (activeCols.length === 0) return [];
                const groupRows = activeRowGroupMap()?.get(groupLabel) ?? [];
                if (groupRows.length === 0) return [];
                const form = effectiveModelForm();
                const out: { col: string; text: string }[] = [];
                for (const col of activeCols) {
                  const agg = summaries[col]!;
                  const pool = colNeedsPool(col) ? poolNodes() : groupRows;
                  const text = summarizeColumn(groupRows, col, agg, (n) =>
                    fieldValueOf(
                      n,
                      col,
                      pool,
                      form,
                      props.formsByModel,
                      props.collectionNameByNodeId,
                    ),
                  );
                  if (text && text !== "—") out.push({ col, text });
                }
                return out;
              });
              return (
                <tr
                  class={dragOverGroupLabel() === groupLabel ? "table-group-row row-drag-over" : "table-group-row"}
                  onClick={() => toggleGroupCollapsed(groupLabel)}
                  onDragOver={(e) => {
                    if (dragRowId() === null || !props.onQuickPropChange || !canDropOnGroup()) return;
                    e.preventDefault();
                    setDragOverGroupLabel(groupLabel);
                  }}
                  onDragLeave={(e) => {
                    if (isDragLeavingElement(e) && dragOverGroupLabel() === groupLabel) {
                      setDragOverGroupLabel(null);
                    }
                  }}
                  onDrop={(e) => {
                    const srcId = dragRowId();
                    setDragOverGroupLabel(null);
                    if (srcId === null || !props.onQuickPropChange || !canDropOnGroup()) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const draggedNode = visibleNodes().find((x) => x.id === srcId);
                    if (!draggedNode) return;
                    const col = grpCol();
                    if (!col) return;
                    const fn = firstNode();
                    const rawTarget =
                      groupLabel === UNASSIGNED_GROUP
                        ? ""
                        : fn?.props[col] !== undefined && fn.props[col] !== null && fn.props[col] !== ""
                          ? fn.props[col]
                          : groupLabel;
                    props.onQuickPropChange(draggedNode, col, rawTarget);
                  }}
                >
                  <td colspan={totalColSpan()}>
                    <div class="table-group-head-inner">
                      <span class="group-fold-caret">
                        {isCollapsed() ? "▸" : "▾"}
                      </span>
                      <Show
                        when={isPillGroup()}
                        fallback={
                          <span class="group-header-label">{groupLabel}</span>
                        }
                      >
                        {(() => {
                          const c = tagColorForValue(groupLabel, grpColors());
                          return (
                            <span class={`npill npill-${c}`}>
                              <span class={`status-mini-dot ndot-${c}`} />
                              <span>{groupLabel}</span>
                            </span>
                          );
                        })()}
                      </Show>
                      <span class="group-header-count">{count()}</span>
                      <For each={groupSummaries()}>
                        {(gs) => (
                          <span class="group-header-summary" title={`${gs.col}: ${gs.text}`}>
                            {gs.col}: <strong>{gs.text}</strong>
                          </span>
                        )}
                      </For>
                      <Show when={props.onQuickCreate && groupLabel !== UNASSIGNED_GROUP}>
                        <button
                          type="button"
                          class="group-quick-add-btn"
                          title={`Add page in "${groupLabel}" (prefills ${grpCol()} = ${groupLabel})`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isCollapsed()) toggleGroupCollapsed(groupLabel);
                            // Prefill the stored value, not the label (a relation
                            // group shows the target's title but stores its id).
                            const raw = firstNode()?.props[grpCol()];
                            openTableQuickAdd(
                              raw !== undefined && raw !== null && raw !== "" ? String(raw) : groupLabel,
                            );
                          }}
                        >
                          +
                        </button>
                      </Show>
                    </div>
                  </td>
                </tr>
              );
            };

            return (
              <Show
                when={activeRowGroups()}
                fallback={
                  <Show
                    when={subItemTreeState()}
                    fallback={
                      <>
                        <Show when={virtualTableWindow().topPad > 0}>
                          <tr aria-hidden="true">
                            <td
                              colspan={totalColSpan()}
                              style={`height: ${virtualTableWindow().topPad}px; padding: 0; border: none`}
                            />
                          </tr>
                        </Show>
                        <For each={virtualTableWindow().items}>
                          {(n) => renderTableRow(n)}
                        </For>
                        <Show when={virtualTableWindow().bottomPad > 0}>
                          <tr aria-hidden="true">
                            <td
                              colspan={totalColSpan()}
                              style={`height: ${virtualTableWindow().bottomPad}px; padding: 0; border: none`}
                            />
                          </tr>
                        </Show>
                      </>
                    }
                  >
                    <>
                      <Show when={virtualSubItemWindow().topPad > 0}>
                        <tr aria-hidden="true">
                          <td
                            colspan={totalColSpan()}
                            style={`height: ${virtualSubItemWindow().topPad}px; padding: 0; border: none`}
                          />
                        </tr>
                      </Show>
                      <For each={virtualSubItemWindow().items}>
                        {(n) => renderTableRow(n, () => subItemTreeState()?.metaById.get(n.id))}
                      </For>
                      <Show when={virtualSubItemWindow().bottomPad > 0}>
                        <tr aria-hidden="true">
                          <td
                            colspan={totalColSpan()}
                            style={`height: ${virtualSubItemWindow().bottomPad}px; padding: 0; border: none`}
                          />
                        </tr>
                      </Show>
                    </>
                  </Show>
                }
              >
                <Show
                  when={Boolean(subItemField())}
                  fallback={
                    <>
                      <Show when={virtualGroupedTableWindow().topPad > 0}>
                        <tr aria-hidden="true">
                          <td
                            colspan={totalColSpan()}
                            style={`height: ${virtualGroupedTableWindow().topPad}px; padding: 0; border: none`}
                          />
                        </tr>
                      </Show>
                      <For each={virtualGroupedTableWindow().items}>
                        {(item) =>
                          item.kind === "group"
                            ? renderGroupHeader(item.groupLabel, item.count, item.firstNode)
                            : renderTableRow(item.node)
                        }
                      </For>
                      <Show when={virtualGroupedTableWindow().bottomPad > 0}>
                        <tr aria-hidden="true">
                          <td
                            colspan={totalColSpan()}
                            style={`height: ${virtualGroupedTableWindow().bottomPad}px; padding: 0; border: none`}
                          />
                        </tr>
                      </Show>
                    </>
                  }
                >
                  <For each={activeRowGroupLabels()}>
                    {(groupLabel) => {
                      const groupNodes = () => activeRowGroupMap()?.get(groupLabel) ?? [];
                      const isCollapsed = () => Boolean(collapsedGroups()[groupLabel]);
                      const groupTreeState = createMemo(() => {
                        if (isCollapsed()) {
                          return {
                            nodes: [] as TrackrNode[],
                            metaById: new Map<number, SubItemRowMeta>(),
                          };
                        }
                        const built = buildTableSubItemTree(groupNodes(), subItemField(), expandedParents());
                        const nodes: TrackrNode[] = new Array(built.length);
                        const metaById = new Map<number, SubItemRowMeta>();
                        for (let i = 0; i < built.length; i++) {
                          const r = built[i];
                          nodes[i] = r.node;
                          metaById.set(r.node.id, {
                            depth: r.depth,
                            childCount: r.childCount,
                            doneCount: r.doneCount,
                          });
                        }
                        return { nodes, metaById };
                      });
                      return (
                        <>
                          {renderGroupHeader(groupLabel, () => groupNodes().length, () => groupNodes()[0])}
                          <Show when={!isCollapsed()}>
                            <For each={groupTreeState().nodes}>
                              {(n) => renderTableRow(n, () => groupTreeState().metaById.get(n.id))}
                            </For>
                          </Show>
                        </>
                      );
                    }}
                  </For>
                </Show>
              </Show>
            );
          })()}

          <Show when={totalRowCount() === 0 && !quickAddExpanded()}>
            <tr>
              <td
                colspan={
                  visibleColumns().length +
                  1 +
                  (hasRowActions() ? 1 : 0) +
                  (!isLocked() && (props.onSaveFieldSpec || props.onAddProperty) ? 1 : 0)
                }
                class="base-empty"
              >
                {hasActiveFilter() || activeView().filters.length > 0 || searchQuery().trim().length > 0 ? (
                  <>
                    No pages match this view's search or filters.
                    <span class="base-empty-sub">Adjust or clear filters above to see all items.</span>
                    <Show when={!isLocked() || searchQuery().trim().length > 0}>
                      <div style="margin-top: 8px">
                        <button
                          type="button"
                          class="btn compact"
                          onClick={() => {
                            setSearchQuery("");
                            if (!isLocked()) {
                              patchActiveView({ filters: [], filterScript: undefined });
                            }
                          }}
                        >
                          Clear filters
                        </button>
                      </div>
                    </Show>
                  </>
                ) : (
                  <>
                    No items yet.
                    <span class="base-empty-sub">Click + New below to add your first item.</span>
                  </>
                )}
              </td>
            </tr>
          </Show>

          <Show when={props.onQuickCreate && !quickAddExpanded() && !activeRowGroups()}>
            <tr
              class="table-new-row-trigger"
              onClick={() => openTableQuickAdd()}
            >
              <td
                colspan={
                  visibleColumns().length +
                  1 +
                  (hasRowActions() ? 1 : 0) +
                  (!isLocked() && (props.onSaveFieldSpec || props.onAddProperty) ? 1 : 0)
                }
              >
                <button
                  type="button"
                  class="table-new-row-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    openTableQuickAdd();
                  }}
                >
                  + New {props.addLabel || "page"}
                </button>
              </td>
            </tr>
          </Show>

          <Show when={props.onQuickCreate && quickAddExpanded()}>
            <tr class="table-quick-add-row expanded">
                <td class="table-name-cell">
                  <div class="inline-quick-add">
                    <span class="muted">+</span>
                    <input
                      ref={(el) => {
                        refs.quickAddInput = el;
                      }}
                      value={quickAddText()}
                      onInput={(e) => setQuickAddText(e.currentTarget.value)}
                      onKeyDown={(e) => handleQuickAddKeyDown(e)}
                      onPaste={(e) => void handleQuickAddPaste(e)}
                      placeholder={
                        isNarrowViewport()
                          ? `New ${props.addLabel || "page"}…`
                          : `New ${props.addLabel || "page"}… (Enter add · Tab fields · Esc)`
                      }
                    />
                    <button
                      type="button"
                      class="icon-btn table-quick-add-cancel"
                      aria-label="Cancel quick add"
                      title="Cancel (Esc)"
                      onClick={() => {
                        setQuickAddExpanded(false);
                        setQuickAddText("");
                        setQuickAddProps({});
                        refocusCollection();
                      }}
                    >
                      ×
                    </button>
                  </div>
                </td>
                <For each={visibleColumns()}>
                  {(col) => {
                    const fld = () => fieldByCol(col);
                    const isReadonly = () =>
                      col === "page" ||
                      col === "collection" ||
                      col === "view" ||
                      Boolean(fld() && isComputedField(fld()!));
                    const val = () => quickAddProps()[col];
                    const setVal = (v: PropValue) =>
                      setQuickAddProps((prev) => ({ ...prev, [col]: v }));
                    const opts = () => {
                      const f = fld();
                      if (!f) return [];
                      if (f.widget === "select" || isMultiSelectField(f)) {
                        return currentOptionsForCol(col).choices;
                      }
                      return [];
                    };

                    return (
                      <td class="table-quick-add-cell">
                        <Show
                          when={!isReadonly()}
                          fallback={<span class="muted" style="font-size: 11px">—</span>}
                        >
                          {(() => {
                            const f = fld();
                            if (f?.widget === "checkbox") {
                              return (
                                <input
                                  type="checkbox"
                                  checked={parseCheckboxValue(val())}
                                  onChange={(e) => setVal(e.currentTarget.checked)}
                                  onKeyDown={(e) => handleQuickAddKeyDown(e)}
                                />
                              );
                            }
                            if (opts().length > 0) {
                              return (
                                <select
                                  class="table-qa-select"
                                  value={String(val() ?? "")}
                                  onChange={(e) => setVal(e.currentTarget.value)}
                                  onKeyDown={(e) => handleQuickAddKeyDown(e)}
                                >
                                  <option value="">—</option>
                                  <For each={opts()}>
                                    {(o) => <option value={o}>{o}</option>}
                                  </For>
                                </select>
                              );
                            }
                            return (
                              <input
                                class="table-qa-input"
                                type={
                                  f?.widget === "number"
                                    ? "number"
                                    : f?.widget === "date"
                                      ? "date"
                                      : "text"
                                }
                                placeholder={col}
                                value={String(val() ?? "")}
                                onInput={(e) => setVal(e.currentTarget.value)}
                                onKeyDown={(e) => handleQuickAddKeyDown(e)}
                              />
                            );
                          })()}
                        </Show>
                      </td>
                    );
                  }}
                </For>
                <Show when={hasRowActions()}>
                  <td />
                </Show>
                <Show when={!isLocked() && (props.onSaveFieldSpec || props.onAddProperty)}>
                  <td class="table-quick-add-actions">
                    <button
                      type="button"
                      class="ghost-tool"
                      title="Add page (Enter)"
                      onClick={() => void submitQuickAdd()}
                    >
                      ↵
                    </button>
                    <button
                      type="button"
                      class="ghost-tool"
                      title="Close quick-add (Esc)"
                      onClick={() => {
                        setQuickAddExpanded(false);
                        refocusCollection();
                      }}
                    >
                      ×
                    </button>
                  </td>
                </Show>
              </tr>
          </Show>
        </tbody>
        <Show when={totalRowCount() > 0}>
          <tfoot>
            <tr class="table-summary-row">
              <td class="table-summary-count">
                <span class="muted">Count</span>{" "}
                <strong>{totalRowCount()}</strong>
              </td>
              <For each={visibleColumns()}>
                {(col) => {
                  const fld = () => fieldByCol(col);
                  const agg = createMemo(
                    (): ExtendedColumnSummaryAgg =>
                      (activeView().colSummaries?.[col] as ExtendedColumnSummaryAgg | undefined) ?? "none",
                  );
                  const isCheck = () => fld()?.widget === "checkbox";
                  const [summaryOptsProbed, setSummaryOptsProbed] = createSignal(false);
                  const summaryCaps = createMemo(
                    () => {
                      const f = fld();
                      const a = agg();
                      const schemaDate = isDateLikeColumn(col, f);
                      const schemaNum = f?.widget === "number";
                      const aggIsDate = a === "earliest" || a === "latest" || a === "date_range";
                      const aggIsNum =
                        a === "sum" ||
                        a === "avg" ||
                        a === "median" ||
                        a === "min" ||
                        a === "max" ||
                        a === "range";
                      let foundDate = schemaDate || aggIsDate;
                      let foundNum = schemaNum || aggIsNum;
                      // Defer full-column type probing until the user interacts with this
                      // column's summary selector so idle tables never scan N rows × M columns.
                      if (!summaryOptsProbed() || (foundDate && foundNum) || f?.widget === "checkbox") {
                        return { isDate: foundDate, hasNumericData: foundNum };
                      }
                      const rows = displayedNodes();
                      const needsPool = colNeedsPool(col);
                      const isComputed = Boolean(f && isComputedField(f));
                      const pool = needsPool ? poolNodes() : rows;
                      const form = effectiveModelForm();
                      for (let i = 0; i < rows.length && !(foundDate && foundNum); i++) {
                        const n = rows[i];
                        if (!foundDate) {
                          const v = needsPool
                            ? fieldValueOf(n, col, pool, form, props.formsByModel, props.collectionNameByNodeId).trim()
                            : String(n.props[col] ?? "").trim();
                          if (/^\d{4}-\d{2}-\d{2}/.test(v)) foundDate = true;
                        }
                        if (!foundNum) {
                          const raw = isComputed
                            ? fieldValueOf(n, col, pool, form, props.formsByModel, props.collectionNameByNodeId).trim()
                            : String(n.props[col] ?? "").trim();
                          if (raw !== "" && Number.isFinite(parseSummaryNumber(raw))) foundNum = true;
                        }
                      }
                      return { isDate: foundDate, hasNumericData: foundNum };
                    },
                    { equals: (a, b) => a.isDate === b.isDate && a.hasNumericData === b.hasNumericData },
                  );
                  const isDate = () => summaryCaps().isDate;
                  const hasNumericData = () => summaryCaps().hasNumericData;
                  const display = createMemo(() => {
                    const a = agg();
                    if (a === "none") return "";
                    return computeColSummary(col, a);
                  });
                  const probeSummaryOpts = () => {
                    if (!summaryOptsProbed()) setSummaryOptsProbed(true);
                  };
                  return (
                    <td class="table-summary-cell">
                      <div class="table-summary-wrap">
                        <span
                          class={
                            agg() !== "none"
                              ? "table-summary-val active"
                              : "table-summary-val"
                          }
                        >
                          {display() || (
                            <Show when={!isLocked()}>
                              Calculate <IconChevronsUpDown size={11} class="base-caret" />
                            </Show>
                          )}
                        </span>
                        <Show when={!isLocked()}>
                          <select
                            class="table-summary-select"
                            title={`Summary for "${col}"`}
                            value={agg()}
                            onPointerDown={probeSummaryOpts}
                            onFocus={probeSummaryOpts}
                            onMouseEnter={probeSummaryOpts}
                            onChange={(e) =>
                              setColSummary(col, e.currentTarget.value as ExtendedColumnSummaryAgg)
                            }
                          >
                            <option value="none">None</option>
                            <option value="count">Count</option>
                            <option value="filled">Filled</option>
                            <option value="empty">Empty</option>
                            <option value="pct_filled">% Filled</option>
                            <option value="unique">Unique</option>
                            <Show when={hasNumericData()}>
                              <option value="sum">Sum</option>
                              <option value="avg">Average</option>
                              <option value="median">Median</option>
                              <option value="min">Min</option>
                              <option value="max">Max</option>
                              <option value="range">Range</option>
                            </Show>
                            <Show when={isCheck()}>
                              <option value="checked">Checked</option>
                              <option value="unchecked">Unchecked</option>
                              <option value="pct_checked">% Checked</option>
                              <option value="pct_unchecked">% Unchecked</option>
                            </Show>
                            <Show when={isDate()}>
                              <option value="earliest">Earliest date</option>
                              <option value="latest">Latest date</option>
                              <option value="date_range">Date range</option>
                            </Show>
                          </select>
                        </Show>
                      </div>
                    </td>
                  );
                }}
              </For>
              <Show when={hasRowActions()}>
                <td class="table-summary-cell" />
              </Show>
              <Show when={!isLocked() && (props.onSaveFieldSpec || props.onAddProperty)}>
                <td class="table-summary-cell table-add-col-td" />
              </Show>
            </tr>
          </tfoot>
        </Show>
      </table>
      </div>
    </>
  );
}
