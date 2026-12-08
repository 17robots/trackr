import {
  createEffect,
  createMemo,
  For,
  lazy,
  Loading,
  onSettled,
  Show,
  type Element as SolidElement,
} from "solid-js";
import {
  formulaExprOf,
  isComputedField,
  isMultiSelectField,
  multiSelectChoicesOf,
  notionColorForValue,
  rollupSpecOf,
  type CollectionFieldSpec,
  type CollectionItemTemplate,
  type ColumnSummaryAgg,
  type ModelForm,
  type PropValue,
  type SavedBaseView,
  type TimelineZoom,
  type TrackrNode,
} from "./api";
import {
  exportNodesToCsv,
  parseCsvForCollection,
  parseMarkdownWithFrontmatter,
  triggerTextDownload,
} from "./vaultTransfer";
import { isTypingTarget } from "./shortcuts";
import { fieldValueOf, iconForViewType, isStatusLikeCol, propTypeIcon } from "./collectionEngine";
import { AddPropertyPopover } from "./collection/AddPropertyPopover";
import { BoardOptionPopover } from "./collection/BoardOptionPopover";
import { BoardView } from "./collection/BoardView";
import { CardsView } from "./collection/CardsView";
import { ColumnMenuPopover } from "./collection/ColumnMenuPopover";
import { FilterPopover } from "./collection/FilterPopover";
import { ListView } from "./collection/ListView";
import { OptionPickerPopover } from "./collection/OptionPickerPopover";
import { PropertiesPopover } from "./collection/PropertiesPopover";
import { RowContextMenu } from "./collection/RowContextMenu";
import { SortPopover } from "./collection/SortPopover";
import { TemplatesPopover } from "./collection/TemplatesPopover";
import { ViewsPopover } from "./collection/ViewsPopover";
import { clearNodeDrag } from "./dragTransfer";
import { evaluateComputedField } from "./formulas";
import type { OpenDisplayMode } from "./NodePageView";
import type { CollectionActions, CollectionCtx } from "./collection/context";
import { createCellRenderers } from "./collection/cellRenderers";
import { createCollectionState } from "./collection/collectionState";
import { createFocusActions } from "./collection/focusActions";
import { createItemActions } from "./collection/itemActions";
import { createOverlayActions } from "./collection/overlayActions";
import { createQuickAddActions } from "./collection/quickAddActions";
import { createSelectOptionActions } from "./collection/selectOptionActions";
import { createTriageKeyHandler } from "./collection/triageKeys";
import { createViewActions } from "./collection/viewActions";

const CalendarView = lazy(() => import("./CalendarView"), { export: "CalendarView" });
const ChartView = lazy(() => import("./ChartView"), { export: "ChartView" });
const TimelineView = lazy(() => import("./TimelineView"), { export: "TimelineView" });
const TrackerView = lazy(() => import("./TrackerView"), { export: "TrackerView" });

export interface CollectionProps {
  nodes: TrackrNode[];
  allNodes?: TrackrNode[];
  views: SavedBaseView[];
  activeViewId: string;
  onChangeViews: (views: SavedBaseView[], activeViewId: string) => void;
  modelForm?: ModelForm;
  sharedModelName?: string;
  availableModels?: string[];
  formsByModel?: Record<string, ModelForm>;
  extraColumns?: string[];
  showContainerColumn?: boolean;
  headerLeft?: SolidElement;
  headerRight?: SolidElement;
  headerDraggable?: boolean;
  onHeaderPointerDown?: (e: PointerEvent) => void;
  onAddNew?: (initialProps?: Record<string, PropValue>) => void;
  onQuickCreate?: (title: string, initialProps?: Record<string, PropValue>) => Promise<void>;
  onQuickRename?: (node: TrackrNode, title: string) => void;
  onDeleteNode?: (node: TrackrNode) => void;
  addLabel?: string;
  onAddProperty?: (fieldName?: string) => void;
  onSaveFieldSpec?: (
    spec: CollectionFieldSpec,
    prevName?: string,
    choiceRenames?: Record<string, string>,
  ) => void;
  onRenameProperty?: (oldName: string, newName: string) => void;
  onDeleteProperty?: (fieldName: string) => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenWikilink?: (targetTitle: string, inNewTab?: boolean) => void;
  onDuplicateNode?: (node: TrackrNode) => void;
  onCopyNodes?: (nodes: TrackrNode[], mode?: "copy" | "cut") => void;
  onPasteNodes?: (overrideProps?: Record<string, PropValue>) => Promise<TrackrNode[]>;
  copiedItemCount?: number;
  onMoveNode?: (node: TrackrNode, targetContainerId: number) => void;
  onBulkDeleteNodes?: (nodes: TrackrNode[]) => void;
  itemTemplates?: CollectionItemTemplate[];
  defaultTemplateId?: string;
  onSetDefaultTemplate?: (tplId: string | null) => void;
  onAddBlankNew?: () => void;
  onCreateFromTemplate?: (tpl: CollectionItemTemplate) => void;
  onNewTemplate?: () => void;
  onEditTemplate?: (tpl: CollectionItemTemplate) => void;
  onDeleteTemplate?: (tpl: CollectionItemTemplate) => void;
  onSaveTemplates?: (templates: CollectionItemTemplate[]) => void;
  openInMode?: OpenDisplayMode;
  onChangeOpenInMode?: (mode: OpenDisplayMode) => void;
  itemWidth?: "standard" | "full";
  onToggleItemWidth?: () => void;
  onQuickPropChange?: (node: TrackrNode, key: string, val: PropValue) => void;
  keyboardActive?: boolean;
  onExpandCollection?: () => void;
  onOpenCollectionNewTab?: () => void;
  onExitUp?: () => void;
  onExitDown?: () => void;
  sourceBlockId?: number;
}

export function CollectionViews(props: CollectionProps) {
  const state = createCollectionState(props);
  const overlayActions = createOverlayActions(state);
  const focusActions = createFocusActions({ ...state, ...overlayActions });
  const itemActions = createItemActions({ ...state, ...focusActions });
  const viewActions = createViewActions(state);
  const selectOptionActions = createSelectOptionActions(state);
  const quickAddActions = createQuickAddActions({ ...state, ...focusActions });
  const actions: CollectionActions = {
    ...state,
    ...overlayActions,
    ...focusActions,
    ...itemActions,
    ...viewActions,
    ...selectOptionActions,
    ...quickAddActions,
  };
  const ctx: CollectionCtx = { ...actions, ...createCellRenderers(actions) };
  const handleTriageKeyDown = createTriageKeyHandler(ctx);
  const {
    refs,
    openMenu,
    setOpenMenu,
    collapsedGroups,
    setCollapsedGroups,
    toggleGroupCollapsed,
    setCalendarFocusedDate,
    setTableEl,
    extraShown,
    setExtraShown,
    customLimitDraft,
    setCustomLimitDraft,
    filterTab,
    setFilterTab,
    sortFocusKey,
    setSortFocusKey,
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
    quickAddText,
    setQuickAddText,
    quickAddExpanded,
    setQuickAddExpanded,
    quickAddProps,
    setQuickAddProps,
    quickAddCol,
    setQuickAddCol,
    searchOpen,
    setSearchOpen,
    searchQuery,
    setSearchQuery,
    selectedIds,
    setSelectedIds,
    selectedIdSet,
    bulkPropCol,
    setBulkPropCol,
    bulkPropVal,
    setBulkPropVal,
    rowMenu,
    setRowMenu,
    dragColName,
    setDragColName,
    dragOverColName,
    setDragOverColName,
    colWidthOverrides,
    setColWidthOverrides,
    tplMenuOpen,
    setTplMenuOpen,
    dragRowId,
    setDragRowId,
    setDragOverRowId,
    setFocusedNodeId,
    setFocusedColIdx,
    isRowFocused,
    isCellFocusedKey,
    isRowDragOver,
    isSharedModelField,
    poolNodes,
    fieldByCol,
    colorsForCol,
    statusFieldObj,
    statusFieldColors,
    defaultEndDateField,
    viewsList,
    activeView,
    allColumns,
    defaultDateField,
    defaultChartGroupBy,
    numericColumns,
    visibleColumns,
    listPreviewCols,
    cardPreviewCols,
    filterableFields,
    activeSorts,
    hasCustomSort,
    activeFilterScriptText,
    hasActiveFilter,
    resolveScriptField,
    visibleNodes,
    activePageLimit,
    supportsPageLimit,
    displayedNodes,
    remainingCount,
    virtualTableWindow,
    board,
    boardColNames,
    boardColMap,
    boardCardCols,
    activeRowGroups,
    navRows,
    openRowContextMenu,
    openColEditPopover,
    openAddPropPopover,
    expandMoreAndFocusNext,
    refocusCollection,
    focusItemId,
    beginItemDrag,
    resolveCopyTargets,
    pasteIntoActiveView,
    openNodeWithEvent,
    toggleSelectRow,
    moveColumnOrder,
    moveVisibleColumnOrder,
    reorderColumnDrop,
    patchViewById,
    patchActiveView,
    moveViewOrder,
    removeFilter,
    sortFieldLabel,
    focusSortKey,
    toggleSortRuleDir,
    addNestedSort,
    setPrimarySort,
    moveSortRule,
    removeSortRule,
    resetSorts,
    toggleColumn,
    toggleMenu,
    toggleFilterEnabled,
    toggleFilterPinned,
    reorderRowDrop,
    setColSummary,
    existingChoicesListForCol,
    currentOptionsForCol,
    mutateSelectOptions,
    inferInitialPropsFromView,
    triggerToolbarAddNew,
    openTableQuickAdd,
    triggerQuickAddFocus,
    submitQuickAdd,
    handleQuickAddKeyDown,
    handleQuickAddPaste,
    quickCreateInBoardCol,
    renderEditableTitle,
    renderCompactPropBadge,
    renderEditablePropChip,
    renderTableCell,
  } = ctx;

  function startColResize(col: string, e: PointerEvent) {
    e.preventDefault();
    e.stopPropagation();
    const th = (e.currentTarget as HTMLElement).closest("th");
    const startX = e.clientX;
    const startWidth = th ? th.getBoundingClientRect().width : (activeView().colWidths?.[col] ?? 150);
    let latestWidth = Math.round(startWidth);

    const onMove = (mv: PointerEvent) => {
      latestWidth = Math.max(84, Math.min(520, Math.round(startWidth + (mv.clientX - startX))));
      setColWidthOverrides({ ...colWidthOverrides(), [col]: latestWidth });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const nextWidths = { ...(activeView().colWidths ?? {}), [col]: latestWidth };
      patchActiveView({ colWidths: nextWidths });
      const rest = { ...colWidthOverrides() };
      delete rest[col];
      setColWidthOverrides(rest);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function widthForTableCol(col: string): number | undefined {
    const ov = colWidthOverrides()[col];
    if (ov !== undefined) return ov;
    return activeView().colWidths?.[col];
  }

  const editableBulkCols = createMemo(() =>
    allColumns().filter((c) => {
      if (c === "container") return false;
      const f = fieldByCol(c);
      return !(f && isComputedField(f));
    }),
  );

  const effectiveBulkCol = createMemo(() => {
    const cols = editableBulkCols();
    const chosen = bulkPropCol();
    if (chosen && cols.includes(chosen)) return chosen;
    const sf = statusFieldObj()?.name;
    if (sf && cols.includes(sf)) return sf;
    return cols[0] ?? "";
  });

  const bulkChoicesForCol = (col: string): string[] => {
    const f = fieldByCol(col);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const ch of f?.choices ?? []) {
      const c = ch.trim();
      if (c && !seen.has(c)) {
        seen.add(c);
        out.push(c);
      }
    }
    if (f && isMultiSelectField(f)) {
      for (const ch of multiSelectChoicesOf(f)) {
        const c = ch.trim();
        if (c && !seen.has(c)) {
          seen.add(c);
          out.push(c);
        }
      }
    }
    if (isStatusLikeCol(col, f)) {
      for (const n of props.nodes) {
        const v = String(n.props[col] ?? "").trim();
        if (v && !seen.has(v)) {
          seen.add(v);
          out.push(v);
        }
      }
    }
    return out;
  };

  function applyBulkPropertyEdit() {
    const col = effectiveBulkCol();
    if (!col || !props.onQuickPropChange) return;
    const f = fieldByCol(col);
    const rawVal = bulkPropVal();
    const isSelectLike =
      f?.widget === "select" ||
      Boolean(f && isMultiSelectField(f)) ||
      (isStatusLikeCol(col, f) && bulkChoicesForCol(col).length > 0);
    if ((f?.widget === "checkbox" || isSelectLike) && rawVal === "") return;

    let nextVal: PropValue = rawVal.trim();
    if (rawVal === "__TRACKR_CLEAR__") {
      nextVal = "";
    } else if (f?.widget === "checkbox") {
      nextVal = rawVal === "true";
    } else if (f?.widget === "number") {
      if (rawVal.trim() === "") {
        nextVal = "";
      } else {
        const num = Number(rawVal);
        if (Number.isNaN(num)) return;
        nextVal = num;
      }
    }

    const selSet = new Set(selectedIds());
    for (const n of props.nodes) {
      if (selSet.has(n.id)) props.onQuickPropChange(n, col, nextVal);
    }
    setBulkPropVal("");
    setSelectedIds([]);
  }

  function handleExportCsv() {
    const csv = exportNodesToCsv(visibleNodes(), visibleColumns());
    const safeName = (activeView().name || props.addLabel || "collection")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    triggerTextDownload(`${safeName || "collection"}.csv`, csv, "text/csv;charset=utf-8");
    setOpenMenu(null);
  }

  function handleImportCsvClick() {
    if (!props.onQuickCreate) return;
    setOpenMenu(null);
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = ".csv,text/csv";
    inp.onchange = async () => {
      const file = inp.files?.[0];
      if (!file || !props.onQuickCreate) return;
      const text = await file.text();
      const parsed = parseCsvForCollection(text);
      for (const row of parsed.rows.slice(0, 500)) {
        await props.onQuickCreate(row.title, row.props);
      }
    };
    inp.click();
  }

  function handleImportMarkdownClick() {
    if (!props.onQuickCreate) return;
    setOpenMenu(null);
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = ".md,.markdown,text/markdown";
    inp.multiple = true;
    inp.onchange = async () => {
      const files = Array.from(inp.files ?? []);
      if (files.length === 0 || !props.onQuickCreate) return;
      for (const file of files.slice(0, 100)) {
        const text = await file.text();
        const parsed = parseMarkdownWithFrontmatter(text, file.name);
        for (const note of parsed.slice(0, 200)) {
          await props.onQuickCreate(note.title, note.props);
        }
      }
    };
    inp.click();
  }

  function computeColSummary(col: string, agg: ColumnSummaryAgg): string {
    if (agg === "none") return "";
    const rows = visibleNodes();
    if (agg === "count") return `${rows.length}`;
    const vals = rows.map((n) =>
      fieldValueOf(n, col, poolNodes(), props.modelForm, props.formsByModel).trim(),
    );
    if (agg === "filled") return `${vals.filter((v) => v !== "").length} filled`;
    if (agg === "empty") return `${vals.filter((v) => v === "").length} empty`;
    if (agg === "pct_filled") {
      const filledCount = vals.filter((v) => v !== "").length;
      const pct = rows.length > 0 ? Math.round((filledCount / rows.length) * 100) : 0;
      return `${pct}% filled`;
    }
    if (agg === "unique") {
      const uniq = new Set(vals.filter((v) => v !== "")).size;
      return `${uniq} unique`;
    }
    if (agg === "checked" || agg === "pct_checked") {
      const checked = rows.filter(
        (n) => n.props[col] === true || String(n.props[col] ?? "").toLowerCase() === "true",
      ).length;
      if (agg === "checked") return `${checked}/${rows.length} ✓`;
      const pct = rows.length > 0 ? Math.round((checked / rows.length) * 100) : 0;
      return `${pct}% ✓`;
    }
    const nums = vals
      .map((v) => Number(v.replace(/[$,%\s]/g, "")))
      .filter((n) => !Number.isNaN(n) && Number.isFinite(n));
    if (nums.length === 0) return "—";
    if (agg === "sum") {
      const s = nums.reduce((a, b) => a + b, 0);
      return `Sum ${Number.isInteger(s) ? s : s.toFixed(2)}`;
    }
    if (agg === "avg") {
      const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
      return `Avg ${avg.toFixed(1)}`;
    }
    if (agg === "min") return `Min ${Math.min(...nums)}`;
    if (agg === "max") return `Max ${Math.max(...nums)}`;
    return "";
  }

  onSettled(() => {
    const onFocusEdge = (ev: Event) => {
      const detail = (ev as CustomEvent<{ edge?: "start" | "end" }>).detail;
      const edge = detail?.edge ?? "start";
      const rows = navRows();
      if (rows.length > 0) {
        const target = edge === "end" ? rows[rows.length - 1] : rows[0];
        focusItemId(target.id, 0);
      } else {
        refocusCollection();
      }
    };
    // Layout canvas routes n / a / i / Shift+N on a keyboard-focused collection block here
    const onAddRequest = (ev: Event) => {
      const mode = (ev as CustomEvent<{ mode?: "quick" | "modal" }>).detail?.mode ?? "quick";
      if (mode === "modal" || activeView().type === "calendar") {
        triggerToolbarAddNew();
        return;
      }
      triggerQuickAddFocus();
    };
    const root = refs.root;
    root?.addEventListener("trackr:collection-focus-edge", onFocusEdge);
    root?.addEventListener("trackr:collection-add", onAddRequest);
    return () => {
      root?.removeEventListener("trackr:collection-focus-edge", onFocusEdge);
      root?.removeEventListener("trackr:collection-add", onAddRequest);
    };
  });

  function handleWindowCollectionKey(e: KeyboardEvent) {
    if (!props.keyboardActive) return;
    if (refs.root && refs.root.contains(e.target as Node | null)) return;
    handleTriageKeyDown(e);
  }
  createEffect(
    () => Boolean(props.keyboardActive),
    (active) => {
      if (!active) return;
      window.addEventListener("keydown", handleWindowCollectionKey);
      return () => window.removeEventListener("keydown", handleWindowCollectionKey);
    },
  );

  return (
    <div
      ref={refs.root}
      class="base-wrap"
      tabindex={-1}
      onPointerDown={(e) => {
        const t = e.target as HTMLElement | null;
        if (
          t &&
          (t.tagName === "INPUT" ||
            t.tagName === "TEXTAREA" ||
            t.tagName === "SELECT" ||
            t.isContentEditable)
        ) {
          return;
        }
        refs.root?.focus({ preventScroll: true });
      }}
      onClick={(e) => {
        if (isTypingTarget(e.target)) return;
        if (refs.root && !refs.root.contains(document.activeElement)) {
          refs.root.focus({ preventScroll: true });
        }
      }}
      onKeyDown={handleTriageKeyDown}
    >
      {/* Unified Single-Row Obsidian Bases Header */}
      <div
        class={props.headerDraggable ? "base-header draggable" : "base-header"}
        onPointerDown={(e) => props.onHeaderPointerDown?.(e)}
      >
        <div class="base-header-left">
          <Show when={props.headerLeft}>{props.headerLeft}</Show>

          {/* Obsidian Bases View Switcher & Full View Manager Popover */}
          <div class="popover-anchor" onPointerDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              class={openMenu() === "views" ? "base-view-trigger active" : "base-view-trigger"}
              onClick={() => toggleMenu("views")}
              title="Switch, edit, delete, or add views"
            >
              <span class="base-view-icon">{iconForViewType(activeView().type)}</span>
              <span>{activeView().name}</span>
              <span class="base-caret">▾</span>
            </button>

            <Show when={openMenu() === "views"}>
              <ViewsPopover
                viewsList={viewsList()}
                activeView={activeView()}
                allColumns={allColumns()}
                numericColumns={numericColumns()}
                defaultBoardGroupKey={board().groupKey}
                defaultDateField={defaultDateField()}
                defaultEndDateField={defaultEndDateField()}
                defaultChartGroupBy={defaultChartGroupBy()}
                canImport={Boolean(props.onQuickCreate)}
                onChangeViews={props.onChangeViews}
                onPatchViewById={patchViewById}
                onMoveViewOrder={moveViewOrder}
                onClose={() => setOpenMenu(null)}
                onExportCsv={handleExportCsv}
                onImportCsv={handleImportCsvClick}
                onImportMarkdown={handleImportMarkdownClick}
              />
            </Show>
          </div>
        </div>

        {/* Right Controls: Quiet Inline Search / Filter / Sort / Properties + Count + Add/Templates + Block Actions */}
        <div
          class={
            openMenu() !== null ||
            tplMenuOpen() ||
            searchOpen() ||
            searchQuery().trim().length > 0 ||
            hasActiveFilter() ||
            hasCustomSort()
              ? "base-header-right"
              : "base-header-right base-tools-quiet"
          }
          onPointerDown={(e) => e.stopPropagation()}
        >
          {/* Inline Quick Search */}
          <Show
            when={searchOpen() || searchQuery().trim().length > 0}
            fallback={
              <button
                type="button"
                class="ghost-tool base-search-trigger"
                title="Filter items in this collection (/ or F)"
                onClick={() => setSearchOpen(true)}
              >
                ⌕
              </button>
            }
          >
            <div class="base-inline-search">
              <span class="muted" style="font-size: 12px">⌕</span>
              <input
                ref={(el) => {
                  refs.searchInput = el;
                  queueMicrotask(() => el.focus());
                }}
                value={searchQuery()}
                onInput={(e) => setSearchQuery(e.currentTarget.value)}
                onBlur={() => {
                  if (!searchQuery().trim()) setSearchOpen(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    const matches = visibleNodes();
                    const first = matches[0] ?? null;
                    if (searchQuery().trim().length > 0 && first) {
                      e.currentTarget.blur();
                      if ((e.ctrlKey || e.metaKey) && e.shiftKey && props.onOpenNodeNewTab) {
                        props.onOpenNodeNewTab(first);
                      } else {
                        props.onOpenNode(first);
                      }
                      return;
                    }
                    setSearchOpen(false);
                    if (first) {
                      setFocusedNodeId(first.id);
                      setFocusedColIdx(0);
                    }
                    e.currentTarget.blur();
                    refocusCollection();
                    return;
                  }
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    e.stopPropagation();
                    const first = visibleNodes()[0] ?? null;
                    if (!searchQuery().trim()) {
                      setSearchOpen(false);
                    }
                    if (first) {
                      setFocusedNodeId(first.id);
                      setFocusedColIdx(0);
                    }
                    e.currentTarget.blur();
                    refocusCollection();
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    setSearchQuery("");
                    setSearchOpen(false);
                    e.currentTarget.blur();
                    refocusCollection();
                  }
                }}
                placeholder="Filter… (↵ open · ↓ browse)"
              />
              <Show when={searchQuery().length > 0}>
                <button
                  type="button"
                  class="filter-x"
                  title="Clear search"
                  onClick={() => {
                    setSearchQuery("");
                    setSearchOpen(false);
                  }}
                >
                  ×
                </button>
              </Show>
            </div>
          </Show>

          {/* Filter Popover (Visual Rules + Scriptable Filter Expressions) */}
          <div class="popover-anchor">
            <button
              type="button"
              class={
                openMenu() === "filter" || hasActiveFilter()
                  ? "ghost-tool active"
                  : "ghost-tool"
              }
              title="Filter rules & scriptable filter expressions (Shift+F)"
              onClick={() => toggleMenu("filter")}
            >
              Filter
              <Show when={hasActiveFilter()}>
                <span class="tool-badge">
                  {activeView().filters.filter((f) => !f.disabled).length > 0 &&
                  activeFilterScriptText().length > 0
                    ? `${activeView().filters.filter((f) => !f.disabled).length}+ƒ`
                    : activeFilterScriptText().length > 0
                      ? "ƒ"
                      : activeView().filters.filter((f) => !f.disabled).length}
                </span>
              </Show>
            </button>

            <Show when={openMenu() === "filter"}>
              <FilterPopover
                activeView={activeView()}
                filterTab={filterTab()}
                filterableFields={filterableFields()}
                allColumns={allColumns()}
                nodes={props.nodes}
                poolNodes={poolNodes()}
                resolveScriptField={resolveScriptField}
                onSetFilterTab={setFilterTab}
                onPatchActiveView={patchActiveView}
                onClose={() => {
                  setOpenMenu(null);
                  refocusCollection();
                }}
              />
            </Show>
          </div>

          {/* Multi-Level Nested Sort Popover (Persistent Keyboard Focus!) */}
          <div class="popover-anchor">
            <button
              type="button"
              class={
                openMenu() === "sort" || hasCustomSort()
                  ? "ghost-tool active"
                  : "ghost-tool"
              }
              title="Sort & multi-level nested sort (S or Ctrl+S)"
              onClick={() => toggleMenu("sort")}
            >
              Sort
              <Show when={hasCustomSort()}>
                <span class="tool-badge">
                  {activeSorts().length > 1
                    ? `${activeSorts().length}`
                    : activeSorts()[0]?.dir === "desc"
                      ? "↓"
                      : "↑"}
                </span>
              </Show>
            </button>

            <Show when={openMenu() === "sort"}>
              <SortPopover
                allColumns={allColumns()}
                activeSorts={activeSorts()}
                hasCustomSort={hasCustomSort()}
                sortFocusKey={sortFocusKey()}
                sortFieldLabel={sortFieldLabel}
                onSetSortFocusKey={setSortFocusKey}
                onFocusSortKey={focusSortKey}
                onClose={() => {
                  setOpenMenu(null);
                  refocusCollection();
                }}
                onResetSorts={resetSorts}
                onToggleSortRuleDir={toggleSortRuleDir}
                onMoveSortRule={moveSortRule}
                onRemoveSortRule={removeSortRule}
                onSetPrimarySort={setPrimarySort}
                onAddNestedSort={addNestedSort}
              />
            </Show>
          </div>

          {/* Properties Popover */}
          <Show when={allColumns().length > 0 || props.onSaveFieldSpec || props.onAddProperty}>
            <div class="popover-anchor">
              <button
                type="button"
                class={
                  openMenu() === "properties" || (activeView().hiddenCols?.length ?? 0) > 0
                    ? "ghost-tool active"
                    : "ghost-tool"
                }
                onClick={() => toggleMenu("properties")}
              >
                Properties
              </button>

              <Show when={openMenu() === "properties"}>
                <PropertiesPopover
                  allColumns={allColumns()}
                  hiddenCols={activeView().hiddenCols ?? []}
                  sharedModelName={props.sharedModelName}
                  canAddProperty={Boolean(props.onSaveFieldSpec || props.onAddProperty)}
                  canEditLocalProps={Boolean(props.onSaveFieldSpec || props.onRenameProperty)}
                  canDeleteProperty={Boolean(props.onDeleteProperty)}
                  fieldByCol={fieldByCol}
                  isSharedModelField={isSharedModelField}
                  onShowAll={() => patchActiveView({ hiddenCols: [] })}
                  onToggleColumn={toggleColumn}
                  onMoveColumnOrder={moveColumnOrder}
                  onEditCol={(col, anchor) => openColEditPopover(col, anchor, true)}
                  onDeleteProperty={props.onDeleteProperty}
                  onOpenAddProp={(anchor) => openAddPropPopover(anchor)}
                  onEditSharedModel={
                    props.sharedModelName && props.onAddProperty
                      ? () => {
                          setOpenMenu(null);
                          props.onAddProperty?.();
                        }
                      : undefined
                  }
                />
              </Show>
            </div>
          </Show>

          {/* Row Grouping (Table & List views) */}
          <Show
            when={
              (activeView().type === "table" || activeView().type === "list") &&
              allColumns().length > 0
            }
          >
            <div class="popover-anchor">
              <button
                type="button"
                class={
                  activeView().groupBy || openMenu() === "group"
                    ? "ghost-tool active"
                    : "ghost-tool"
                }
                title="Group rows by property"
                onClick={() => toggleMenu("group")}
              >
                <span>Group</span>
                <Show when={activeView().groupBy}>
                  <span class="tool-badge">{activeView().groupBy}</span>
                </Show>
              </button>
              <Show when={openMenu() === "group"}>
                <div
                  class="base-popover"
                  style="right: 0; top: calc(100% + 4px); min-width: 210px"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div class="popover-label">Group rows by</div>
                  <div class="popover-list">
                    <button
                      type="button"
                      class={!activeView().groupBy ? "popover-item active" : "popover-item"}
                      onClick={() => {
                        patchActiveView({ groupBy: undefined });
                        setOpenMenu(null);
                      }}
                    >
                      <span class="popover-item-label">None</span>
                      <Show when={!activeView().groupBy}>
                        <span class="popover-check">✓</span>
                      </Show>
                    </button>
                    <For each={allColumns()}>
                      {(col) => (
                        <button
                          type="button"
                          class={
                            activeView().groupBy === col ? "popover-item active" : "popover-item"
                          }
                          onClick={() => {
                            patchActiveView({ groupBy: col });
                            setCollapsedGroups({});
                            setOpenMenu(null);
                          }}
                        >
                          <span class="popover-item-label">{col}</span>
                          <Show when={activeView().groupBy === col}>
                            <span class="popover-check">✓</span>
                          </Show>
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          </Show>

          <Show when={props.onToggleItemWidth}>
            <button
              type="button"
              class={props.itemWidth === "full" ? "ghost-tool active" : "ghost-tool"}
              title={`Collection entry page width: ${props.itemWidth === "full" ? "Full" : "Standard"} (Shift+W)`}
              onClick={() => props.onToggleItemWidth?.()}
            >
              {props.itemWidth === "full" ? "↔ Full" : "↔ Std"}
            </button>
          </Show>

          <Show
            when={supportsPageLimit()}
            fallback={
              <span class="base-count">
                {visibleNodes().length}
                {hasActiveFilter() || searchQuery().trim().length > 0
                  ? `/${props.nodes.length}`
                  : ""}
              </span>
            }
          >
            <div class="popover-anchor">
              <button
                type="button"
                class={
                  activePageLimit() > 0 || openMenu() === "limit"
                    ? "base-count base-count-btn active"
                    : "base-count base-count-btn"
                }
                title={
                  remainingCount() > 0
                    ? `Showing ${displayedNodes().length} of ${visibleNodes().length} — click to change load limit`
                    : `${visibleNodes().length} items — click to set load limit`
                }
                onClick={() => {
                  setCustomLimitDraft(activePageLimit() > 0 ? String(activePageLimit()) : "");
                  toggleMenu("limit");
                }}
              >
                {remainingCount() > 0
                  ? `${displayedNodes().length}/${visibleNodes().length}`
                  : `${visibleNodes().length}${
                      hasActiveFilter() || searchQuery().trim().length > 0
                        ? `/${props.nodes.length}`
                        : ""
                    }`}
              </button>
              <Show when={openMenu() === "limit"}>
                <div
                  class="base-popover"
                  style="right: 0; top: calc(100% + 4px); min-width: 215px"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div class="popover-label">Items to display</div>
                  <div class="popover-list">
                    <For each={[5, 10, 25, 50, 100, 0] as const}>
                      {(lim) => (
                        <button
                          type="button"
                          class={
                            activePageLimit() === lim ? "popover-item active" : "popover-item"
                          }
                          onClick={() => {
                            patchActiveView({ pageLimit: lim > 0 ? lim : undefined });
                            setExtraShown(0);
                            setOpenMenu(null);
                          }}
                        >
                          <span class="popover-item-label">
                            {lim === 0 ? "All items" : `${lim} items`}
                          </span>
                          <Show when={activePageLimit() === lim}>
                            <span class="popover-check">✓</span>
                          </Show>
                        </button>
                      )}
                    </For>
                  </div>
                  <div class="popover-divider" />
                  <form
                    class="row"
                    style="gap: 6px; padding: 4px 2px 2px"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const n = Math.floor(Number(customLimitDraft().trim()));
                      if (Number.isFinite(n) && n > 0) {
                        patchActiveView({ pageLimit: n });
                        setExtraShown(0);
                      } else {
                        patchActiveView({ pageLimit: undefined });
                        setExtraShown(0);
                      }
                      setOpenMenu(null);
                    }}
                  >
                    <input
                      type="number"
                      min="1"
                      class="input compact"
                      style="flex: 1; min-width: 0"
                      placeholder="Custom #…"
                      value={customLimitDraft()}
                      onInput={(e) => setCustomLimitDraft(e.currentTarget.value)}
                    />
                    <button type="submit" class="btn compact">
                      Set
                    </button>
                  </form>
                </div>
              </Show>
            </div>
          </Show>

          <Show when={props.onAddNew}>
            {(() => {
              const activeDefaultTpl = () =>
                props.defaultTemplateId
                  ? (props.itemTemplates ?? []).find((t) => t.id === props.defaultTemplateId) ?? null
                  : null;
              return (
            <div class="base-add-split popover-anchor">
              <button
                type="button"
                class="base-add-btn"
                title={
                  activeDefaultTpl()
                    ? `New ${props.addLabel || "entry"} (Shift+N · default template: "${activeDefaultTpl()!.name}")`
                    : `New ${props.addLabel || "entry"} (Shift+N)`
                }
                onClick={() => triggerToolbarAddNew()}
              >
                New
              </button>
              <Show when={props.onCreateFromTemplate || props.onNewTemplate || props.onSaveTemplates}>
                <button
                  type="button"
                  class="base-add-caret tpl-menu-trigger"
                  title="Templates (use, set default, edit, or create new template)"
                  onClick={() => {
                    setOpenMenu(null);
                    setTplMenuOpen(!tplMenuOpen());
                  }}
                >
                  ▾
                </button>
                <Show when={tplMenuOpen()}>
                  <TemplatesPopover
                    templates={props.itemTemplates ?? []}
                    defaultTemplateId={props.defaultTemplateId}
                    addLabel={props.addLabel}
                    onClose={() => setTplMenuOpen(false)}
                    onCreateFromTemplate={props.onCreateFromTemplate}
                    onSetDefaultTemplate={props.onSetDefaultTemplate}
                    onEditTemplate={props.onEditTemplate}
                    onDeleteTemplate={props.onDeleteTemplate}
                    onSaveTemplates={props.onSaveTemplates}
                    onAddBlankNew={props.onAddBlankNew}
                    onNewTemplate={props.onNewTemplate}
                  />
                </Show>
              </Show>
            </div>
              );
            })()}
          </Show>

          <Show when={props.headerRight}>{props.headerRight}</Show>
        </div>
      </div>

      {/* Quiet Active & Pinned Filter + Multi-Sort Strip */}
      <Show when={activeView().filters.length > 0 || activeFilterScriptText().length > 0 || activeSorts().length > 1}>
        <div class="base-filters">
          <For each={activeView().filters}>
            {(f) => (
              <span
                class={[
                  "filter-pill",
                  f.pinned ? "pinned" : "",
                  f.disabled ? "disabled" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                title={
                  f.disabled
                    ? "Click to enable this filter"
                    : "Click to pause/toggle this filter"
                }
                onClick={() => toggleFilterEnabled(f.id)}
              >
                <button
                  type="button"
                  class={f.pinned ? "filter-pin active" : "filter-pin"}
                  title={f.pinned ? "Unpin quick filter" : "Pin as quick filter"}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleFilterPinned(f.id);
                  }}
                >
                  {f.pinned ? "★" : "☆"}
                </button>
                <span class="muted">{f.field}</span>
                <span class="muted">{f.op.replace("_", " ")}</span>
                <strong>{f.value}</strong>
                <button
                  type="button"
                  class="filter-x"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeFilter(f.id);
                  }}
                  title="Remove filter"
                >
                  ×
                </button>
              </span>
            )}
          </For>
          <Show when={activeFilterScriptText().length > 0}>
            <span
              class="filter-pill filter-script-pill"
              title="Click to edit filter script"
              onClick={() => {
                setFilterTab("script");
                setOpenMenu("filter");
              }}
            >
              <span class="computed-glyph">ƒ</span>
              <code class="filter-script-pill-code">{activeFilterScriptText()}</code>
              <button
                type="button"
                class="filter-x"
                title="Clear filter script"
                onClick={(e) => {
                  e.stopPropagation();
                  patchActiveView({ filterScript: undefined });
                }}
              >
                ×
              </button>
            </span>
          </Show>
          <Show when={activeSorts().length > 1}>
            <span
              class="filter-pill sort-chain-pill"
              title="Click to edit multi-level sort order (S)"
              onClick={() => {
                setOpenMenu("sort");
                const firstField = activeSorts()[0]?.field ?? "title";
                focusSortKey(`rule:${firstField}`);
              }}
            >
              <span class="muted">Sort:</span>
              <For each={activeSorts()}>
                {(r, i) => (
                  <span>
                    {i() > 0 ? " → " : ""}
                    <strong>{sortFieldLabel(r.field)}</strong> {r.dir === "desc" ? "↓" : "↑"}
                  </span>
                )}
              </For>
              <button
                type="button"
                class="filter-x"
                title="Reset sort order"
                onClick={(e) => {
                  e.stopPropagation();
                  resetSorts();
                }}
              >
                ×
              </button>
            </span>
          </Show>
          <Show when={activeView().filters.some((f) => !f.pinned)}>
            <button
              type="button"
              class="popover-ghost"
              onClick={() =>
                patchActiveView({
                  filters: activeView().filters.filter((f) => f.pinned),
                })
              }
            >
              Clear
            </button>
          </Show>
        </div>
      </Show>

      {/* Scrollable Base Content */}
      <div class="base-body">
        {/* Unified Multi-Select Bulk Action Bar (Table, List, Cards) */}
        <Show
          when={
            selectedIds().length > 0 &&
            (activeView().type === "table" ||
              activeView().type === "list" ||
              activeView().type === "cards")
          }
        >
          <div class="bulk-action-bar">
            <span class="bulk-count">{selectedIds().length} selected</span>
            <Show when={props.onQuickPropChange && editableBulkCols().length > 0}>
              {(() => {
                const col = () => effectiveBulkCol();
                const f = () => fieldByCol(col());
                const choices = () => bulkChoicesForCol(col());
                const isChoiceMode = () => {
                  const field = f();
                  return (
                    field?.widget === "select" ||
                    Boolean(field && isMultiSelectField(field)) ||
                    (isStatusLikeCol(col(), field) && choices().length > 0)
                  );
                };
                return (
                  <div class="bulk-prop-editor">
                    <select
                      class="input compact bulk-prop-col-select"
                      value={col()}
                      title="Choose property to update on selected rows"
                      onChange={(e) => {
                        setBulkPropCol(e.currentTarget.value);
                        setBulkPropVal("");
                      }}
                    >
                      <For each={editableBulkCols()}>
                        {(c) => <option value={c}>{c}</option>}
                      </For>
                    </select>
                    <Show
                      when={f()?.widget !== "checkbox"}
                      fallback={
                        <select
                          class="input compact bulk-prop-val-input"
                          value={bulkPropVal()}
                          onChange={(e) => setBulkPropVal(e.currentTarget.value)}
                        >
                          <option value="">Set checked…</option>
                          <option value="true">Checked</option>
                          <option value="false">Unchecked</option>
                        </select>
                      }
                    >
                      <Show
                        when={isChoiceMode()}
                        fallback={
                          <input
                            class="input compact bulk-prop-val-input"
                            type={
                              f()?.widget === "date"
                                ? "date"
                                : f()?.widget === "number"
                                  ? "number"
                                  : "text"
                            }
                            value={bulkPropVal()}
                            placeholder={`Set ${col()} (blank clears)…`}
                            onInput={(e) => setBulkPropVal(e.currentTarget.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                applyBulkPropertyEdit();
                              }
                            }}
                          />
                        }
                      >
                        <select
                          class="input compact bulk-prop-val-input"
                          value={bulkPropVal()}
                          onChange={(e) => setBulkPropVal(e.currentTarget.value)}
                        >
                          <option value="">Set {col()}…</option>
                          <For each={choices()}>
                            {(ch) => <option value={ch}>{ch}</option>}
                          </For>
                          <option value="__TRACKR_CLEAR__">— Clear value —</option>
                        </select>
                      </Show>
                    </Show>
                    <button
                      type="button"
                      class="btn primary compact"
                      disabled={
                        (f()?.widget === "checkbox" || isChoiceMode()) && bulkPropVal() === ""
                      }
                      onClick={applyBulkPropertyEdit}
                    >
                      Apply
                    </button>
                  </div>
                );
              })()}
            </Show>
            <Show when={props.onCopyNodes}>
              <button
                type="button"
                class="btn compact"
                onClick={() => {
                  const targets = resolveCopyTargets();
                  if (targets.length > 0) props.onCopyNodes?.(targets, "copy");
                }}
              >
                Copy ({selectedIds().length})
              </button>
            </Show>
            <Show when={props.onBulkDeleteNodes || props.onDeleteNode}>
              <button
                type="button"
                class="btn compact danger-outline-btn"
                onClick={() => {
                  const selSet = new Set(selectedIds());
                  const targets = props.nodes.filter((n) => selSet.has(n.id));
                  setSelectedIds([]);
                  if (props.onBulkDeleteNodes) {
                    props.onBulkDeleteNodes(targets);
                  } else {
                    for (const t of targets) props.onDeleteNode?.(t);
                  }
                }}
              >
                Delete ({selectedIds().length})
              </button>
            </Show>
            <button
              type="button"
              class="popover-ghost"
              onClick={() => setSelectedIds([])}
            >
              Clear
            </button>
          </div>
        </Show>

        {/* LIST VIEW (with grouping, multi-select, inline property editing, title rename & quick-add!) */}
        <Show when={activeView().type === "list"}>
          <ListView
            visibleNodes={displayedNodes()}
            groups={activeRowGroups()}
            collapsedGroups={collapsedGroups()}
            onToggleGroup={toggleGroupCollapsed}
            selectedIdSet={selectedIdSet()}
            onToggleSelect={toggleSelectRow}
            previewCols={listPreviewCols()}
            hasFilters={activeView().filters.length > 0}
            addLabel={props.addLabel}
            canQuickCreate={Boolean(props.onQuickCreate)}
            quickAddText={quickAddText()}
            dragRowId={dragRowId()}
            isRowFocused={isRowFocused}
            isCellFocused={isCellFocusedKey}
            isRowDragOver={isRowDragOver}
            onSetQuickAddInputRef={(el) => {
              refs.quickAddInput = el;
            }}
            onQuickAddTextChange={setQuickAddText}
            onSubmitQuickAdd={(e) => void submitQuickAdd(e)}
            onQuickAddKeyDown={(e) => handleQuickAddKeyDown(e)}
            onQuickAddPaste={(e) => void handleQuickAddPaste(e)}
            onSetDragRowId={setDragRowId}
            onSetDragOverRowId={setDragOverRowId}
            onReorderRowDrop={reorderRowDrop}
            onFocusRow={setFocusedNodeId}
            onFocusCell={(id, colIdx) => {
              setFocusedNodeId(id);
              setFocusedColIdx(colIdx);
            }}
            onOpenNodeWithEvent={openNodeWithEvent}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onOpenRowContextMenu={openRowContextMenu}
            onStartItemDrag={beginItemDrag}
            onEndItemDrag={clearNodeDrag}
            renderEditableTitle={renderEditableTitle}
            renderEditablePropChip={renderEditablePropChip}
          />
        </Show>

        {/* TABLE VIEW (bulk actions, grouping, drag-reorder & resize columns, spreadsheet Tab/Enter, Open ↗ pill!) */}
        <Show when={activeView().type === "table"}>
          <div class="table-wrap">
            <table
              class="data-table"
              ref={(el) => setTableEl(el)}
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
                      <input
                        type="checkbox"
                        class={
                          selectedIds().length > 0
                            ? "row-check-box visible"
                            : "row-check-box"
                        }
                        title="Select all visible rows"
                        checked={
                          visibleNodes().length > 0 &&
                          visibleNodes().every((n) => selectedIds().includes(n.id))
                        }
                        onChange={(e) => {
                          if (e.currentTarget.checked) {
                            setSelectedIds(visibleNodes().map((n) => n.id));
                          } else {
                            setSelectedIds([]);
                          }
                        }}
                      />
                      <span>Name</span>
                    </div>
                    <span
                      class="th-resize-handle"
                      title="Drag to resize column"
                      onPointerDown={(e) => startColResize("__title__", e)}
                    />
                  </th>
                  <For each={visibleColumns()}>
                    {(col) => {
                      const f = () => fieldByCol(col);
                      const prefix = () => {
                        const fld = f();
                        if (!fld) return "";
                        if (formulaExprOf(fld) !== null) return "ƒ ";
                        if (rollupSpecOf(fld) !== null) return "Σ ";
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
                          draggable="true"
                          onDragStart={(e) => {
                            setDragColName(col);
                            e.dataTransfer?.setData("application/x-trackr-col", col);
                            if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                          }}
                          onDragOver={(e) => {
                            if (!dragColName() || dragColName() === col) return;
                            e.preventDefault();
                            if (dragOverColName() !== col) setDragOverColName(col);
                          }}
                          onDragLeave={() => {
                            if (dragOverColName() === col) setDragOverColName(null);
                          }}
                          onDrop={(e) => {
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
                            title={`Click to edit or sort "${col}" · Drag or Alt+h/l to reorder`}
                            onClick={(e) => {
                              e.stopPropagation();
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
                          <span
                            class="th-resize-handle"
                            title="Drag to resize column"
                            onPointerDown={(e) => startColResize(col, e)}
                          />
                        </th>
                      );
                    }}
                  </For>
                  <Show when={props.onSaveFieldSpec || props.onAddProperty}>
                    <th class="table-add-col-th">
                      <button
                        type="button"
                        class="icon-btn add-prop-trigger"
                        title="Add property (Text, Number, Select, Multi-Select, Checkbox, Date, URL, Email, Relation)"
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
                  const renderTableRow = (n: TrackrNode) => {
                    const isChecked = () => selectedIdSet().has(n.id);
                    return (
                      <tr
                        data-item-id={n.id}
                        draggable={renamingNode() !== n.id ? "true" : "false"}
                        class={[
                          isChecked() ? "row-selected" : "",
                          isRowFocused(n.id) ? "row-focused" : "",
                          isRowDragOver(n.id) ? "row-drag-over" : "",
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
                        onDragLeave={() => {
                          if (isRowDragOver(n.id)) setDragOverRowId(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const src = dragRowId();
                          setDragRowId(null);
                          setDragOverRowId(null);
                          if (src !== null && src !== n.id) reorderRowDrop(src, n.id);
                        }}
                        onClick={() => setFocusedNodeId(n.id)}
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
                            setFocusedNodeId(n.id);
                            setFocusedColIdx(0);
                            if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
                              e.preventDefault();
                              props.onOpenNodeNewTab(n);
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
                          <div class="table-name-cell-inner">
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
                              ⋮⋮
                            </span>
                            <input
                              type="checkbox"
                              class={isChecked() ? "row-check-box visible" : "row-check-box"}
                              checked={isChecked()}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggleSelectRow(n.id)}
                            />
                            {renderEditableTitle(n, true)}
                          </div>
                        </td>
                        <For each={visibleColumns()}>
                          {(col, idx) => renderTableCell(n, col, idx() + 1)}
                        </For>
                        <Show when={props.onSaveFieldSpec || props.onAddProperty}>
                          <td class="table-add-col-td" />
                        </Show>
                      </tr>
                    );
                  };

                  const totalColSpan = () =>
                    visibleColumns().length +
                    1 +
                    (props.onSaveFieldSpec || props.onAddProperty ? 1 : 0);

                  return (
                    <Show
                      when={activeRowGroups()}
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
                      {(groups) => (
                        <For each={groups()}>
                          {([groupLabel, groupNodes]) => {
                            const isCollapsed = () => Boolean(collapsedGroups()[groupLabel]);
                            const grpCol = () => activeView().groupBy ?? "";
                            const grpColors = () => colorsForCol(grpCol());
                            const isPillGroup = () =>
                              groupLabel !== "Unassigned" &&
                              isStatusLikeCol(grpCol(), fieldByCol(grpCol()));
                            return (
                              <>
                                <tr
                                  class="table-group-row"
                                  onClick={() => toggleGroupCollapsed(groupLabel)}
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
                                          const c = notionColorForValue(groupLabel, grpColors());
                                          return (
                                            <span class={`npill npill-${c}`}>
                                              <span class={`status-mini-dot ndot-${c}`} />
                                              <span>{groupLabel}</span>
                                            </span>
                                          );
                                        })()}
                                      </Show>
                                      <span class="group-header-count">{groupNodes.length}</span>
                                      <Show when={props.onQuickCreate && groupLabel !== "Unassigned"}>
                                        <button
                                          type="button"
                                          class="group-quick-add-btn"
                                          title={`Add item in "${groupLabel}" (prefills ${grpCol()} = ${groupLabel})`}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            if (isCollapsed()) toggleGroupCollapsed(groupLabel);
                                            openTableQuickAdd(groupLabel);
                                          }}
                                        >
                                          +
                                        </button>
                                      </Show>
                                    </div>
                                  </td>
                                </tr>
                                <Show when={!isCollapsed()}>
                                  <For each={groupNodes}>{(n) => renderTableRow(n)}</For>
                                </Show>
                              </>
                            );
                          }}
                        </For>
                      )}
                    </Show>
                  );
                })()}

                <Show when={visibleNodes().length === 0 && !props.onQuickCreate}>
                  <tr>
                    <td
                      colspan={
                        visibleColumns().length +
                        1 +
                        (props.onSaveFieldSpec || props.onAddProperty ? 1 : 0)
                      }
                      class="base-empty"
                    >
                      {activeView().filters.length > 0 || searchQuery().trim().length > 0
                        ? "No items match this view's search or filters."
                        : "Empty collection."}
                    </td>
                  </tr>
                </Show>

                <Show when={props.onQuickCreate}>
                  <Show
                    when={quickAddExpanded()}
                    fallback={
                      <tr class="table-quick-add-row">
                        <td
                          colspan={
                            visibleColumns().length +
                            1 +
                            (props.onSaveFieldSpec || props.onAddProperty ? 1 : 0)
                          }
                        >
                          <form class="inline-quick-add" onSubmit={(e) => void submitQuickAdd(e)}>
                            <span class="muted">+</span>
                            <input
                              ref={(el) => {
                                refs.quickAddInput = el;
                              }}
                              value={quickAddText()}
                              onFocus={() => {
                                setQuickAddProps(inferInitialPropsFromView());
                                setQuickAddExpanded(true);
                              }}
                              onInput={(e) => setQuickAddText(e.currentTarget.value)}
                              onKeyDown={(e) => handleQuickAddKeyDown(e)}
                              onPaste={(e) => void handleQuickAddPaste(e)}
                              placeholder={`New ${props.addLabel || "item"}... (N · Tab to prefill columns · ⇧N full form)`}
                            />
                          </form>
                        </td>
                      </tr>
                    }
                  >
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
                            placeholder={`New ${props.addLabel || "item"}… (Enter add · Tab fields · Esc)`}
                          />
                        </div>
                      </td>
                      <For each={visibleColumns()}>
                        {(col) => {
                          const fld = () => fieldByCol(col);
                          const isReadonly = () =>
                            col === "container" || Boolean(fld() && isComputedField(fld()!));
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
                                        checked={Boolean(val())}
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
                      <Show when={props.onSaveFieldSpec || props.onAddProperty}>
                        <td class="table-quick-add-actions">
                          <button
                            type="button"
                            class="ghost-tool"
                            title="Add item (Enter)"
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
                </Show>
              </tbody>
              <Show when={visibleNodes().length > 0}>
                <tfoot>
                  <tr class="table-summary-row">
                    <td class="table-summary-count">
                      <span class="muted">Count</span>{" "}
                      <strong>{visibleNodes().length}</strong>
                    </td>
                    <For each={visibleColumns()}>
                      {(col) => {
                        const fld = () => fieldByCol(col);
                        const agg = (): ColumnSummaryAgg =>
                          activeView().colSummaries?.[col] ?? "none";
                        const isNum = () => fld()?.widget === "number";
                        const isCheck = () => fld()?.widget === "checkbox";
                        const display = () => computeColSummary(col, agg());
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
                                {display() || "Calculate ▾"}
                              </span>
                              <select
                                class="table-summary-select"
                                title={`Summary for "${col}"`}
                                value={agg()}
                                onChange={(e) =>
                                  setColSummary(col, e.currentTarget.value as ColumnSummaryAgg)
                                }
                              >
                                <option value="none">None</option>
                                <option value="count">Count</option>
                                <option value="filled">Filled</option>
                                <option value="empty">Empty</option>
                                <option value="pct_filled">% Filled</option>
                                <option value="unique">Unique</option>
                                <Show
                                  when={
                                    isNum() ||
                                    visibleNodes().some((n) => {
                                      const raw = String(n.props[col] ?? "").trim();
                                      return raw !== "" && !Number.isNaN(Number(raw.replace(/[$,%\s]/g, "")));
                                    })
                                  }
                                >
                                  <option value="sum">Sum</option>
                                  <option value="avg">Average</option>
                                  <option value="min">Min</option>
                                  <option value="max">Max</option>
                                </Show>
                                <Show when={isCheck()}>
                                  <option value="checked">Checked</option>
                                  <option value="pct_checked">% Checked</option>
                                </Show>
                              </select>
                            </div>
                          </td>
                        );
                      }}
                    </For>
                    <Show when={props.onSaveFieldSpec || props.onAddProperty}>
                      <td class="table-summary-cell" />
                    </Show>
                  </tr>
                </tfoot>
              </Show>
            </table>
          </div>
        </Show>

        {/* CARDS VIEW (inline property editing, title rename, size/excerpt options & quick-add!) */}
        <Show when={activeView().type === "cards"}>
          <CardsView
            visibleNodes={displayedNodes()}
            selectedIdSet={selectedIdSet()}
            onToggleSelect={toggleSelectRow}
            previewCols={cardPreviewCols()}
            cardSize={activeView().cardSize === "lg" ? "lg" : "md"}
            showExcerpt={activeView().showExcerpt !== false}
            addLabel={props.addLabel}
            canQuickCreate={Boolean(props.onQuickCreate)}
            quickAddText={quickAddText()}
            isRowFocused={isRowFocused}
            isCellFocused={isCellFocusedKey}
            onSetQuickAddInputRef={(el) => {
              refs.quickAddInput = el;
            }}
            onQuickAddTextChange={setQuickAddText}
            onSubmitQuickAdd={(e) => void submitQuickAdd(e)}
            onQuickAddKeyDown={(e) => handleQuickAddKeyDown(e)}
            onFocusRow={setFocusedNodeId}
            onFocusCell={(id, colIdx) => {
              setFocusedNodeId(id);
              setFocusedColIdx(colIdx);
            }}
            onOpenNodeWithEvent={openNodeWithEvent}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onOpenRowContextMenu={openRowContextMenu}
            onStartItemDrag={beginItemDrag}
            onEndItemDrag={clearNodeDrag}
            renderEditableTitle={renderEditableTitle}
            renderEditablePropChip={renderEditablePropChip}
          />
        </Show>

        {/* BOARD VIEW (keyed by colName, drag-and-drop, inline prop edit, per-column quick-add!) */}
        <Show when={activeView().type === "board"}>
          <BoardView
            colNames={boardColNames()}
            colMap={boardColMap()}
            groupKey={board().groupKey}
            isEditableProp={board().isEditableProp}
            choices={board().choices}
            cardCols={boardCardCols()}
            nodes={props.nodes}
            addLabel={props.addLabel}
            groupField={fieldByCol(board().groupKey)}
            groupColors={colorsForCol(board().groupKey)}
            canEditGroupOptions={Boolean(props.onSaveFieldSpec) && !isSharedModelField(board().groupKey)}
            canQuickPropChange={Boolean(props.onQuickPropChange)}
            canQuickCreate={Boolean(props.onQuickCreate)}
            quickAddCol={quickAddCol()}
            isRowFocused={isRowFocused}
            isCellFocused={isCellFocusedKey}
            onSetQuickAddCol={setQuickAddCol}
            onQuickPropChange={props.onQuickPropChange}
            onQuickCreateInCol={(colName, title) => quickCreateInBoardCol(colName, title)}
            onOpenBoardOptionMenu={(col, opt, left, top) => setBoardOptMenu({ col, opt, left, top })}
            onAddBoardGroup={(gk, clean) => {
              mutateSelectOptions(gk, (cur) => {
                if (cur.choices.some((c) => c.toLowerCase() === clean.toLowerCase())) {
                  return cur;
                }
                return {
                  choices: [...cur.choices, clean],
                  colors: { ...cur.colors, [clean]: notionColorForValue(clean) },
                };
              });
            }}
            onFocusRow={setFocusedNodeId}
            onFocusCell={(id, colIdx) => {
              setFocusedNodeId(id);
              setFocusedColIdx(colIdx);
            }}
            onOpenNodeWithEvent={openNodeWithEvent}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onOpenRowContextMenu={openRowContextMenu}
            onStartItemDrag={beginItemDrag}
            onEndItemDrag={clearNodeDrag}
            onRefocusCollection={refocusCollection}
            renderEditableTitle={renderEditableTitle}
            renderEditablePropChip={renderEditablePropChip}
          />
        </Show>

        {/* CALENDAR VIEW (monthly grid, drag-to-reschedule, click + on any day to add!) */}
        <Show when={activeView().type === "calendar"}>
          <Loading fallback={<div class="muted" style="padding: 16px">Loading calendar...</div>}>
            <CalendarView
              nodes={visibleNodes()}
              persistKey={`${activeView().id}:${activeView().dateField || defaultDateField()}`}
              dateField={activeView().dateField || defaultDateField()}
              endDateField={activeView().endDateField ?? defaultEndDateField()}
              dateFieldOptions={allColumns().filter((c) => c !== "container")}
              onChangeDateField={(field) => patchActiveView({ dateField: field })}
              statusField={statusFieldObj()?.name}
              statusColors={statusFieldColors()}
              visibleCols={visibleColumns().filter(
                (c) => c !== (activeView().dateField || defaultDateField()),
              )}
              renderPropBadge={renderCompactPropBadge}
              addLabel={props.addLabel}
              keyboardActive={props.keyboardActive}
              onOpenNode={props.onOpenNode}
              onOpenNodeNewTab={props.onOpenNodeNewTab}
              onAddNew={props.onAddNew}
              onQuickPropChange={props.onQuickPropChange}
              onQuickCreate={props.onQuickCreate}
              onDeleteNode={props.onDeleteNode}
              onCopyNodes={props.onCopyNodes}
              onPasteNodes={props.onPasteNodes}
              copiedItemCount={props.copiedItemCount}
              onFocusDateChange={(iso) => setCalendarFocusedDate(iso)}
            />
          </Loading>
        </Show>

        {/* TIMELINE VIEW (Notion-style Gantt bars, drag to shift/resize dates, Week/Month/Quarter zoom!) */}
        <Show when={activeView().type === "timeline"}>
          <Loading fallback={<div class="muted" style="padding: 16px">Loading timeline...</div>}>
            <TimelineView
              nodes={visibleNodes()}
              startDateField={activeView().startDateField || defaultDateField()}
              endDateField={activeView().endDateField ?? defaultEndDateField()}
              zoom={activeView().timelineZoom ?? "month"}
              onChangeZoom={(z: TimelineZoom) => patchActiveView({ timelineZoom: z })}
              statusField={statusFieldObj()?.name}
              statusColors={statusFieldColors()}
              visibleCols={visibleColumns().filter(
                (c) =>
                  c !== (activeView().startDateField || defaultDateField()) &&
                  c !== (activeView().endDateField ?? defaultEndDateField()),
              )}
              renderPropBadge={renderCompactPropBadge}
              keyboardActive={props.keyboardActive}
              onOpenNode={props.onOpenNode}
              onQuickPropChange={props.onQuickPropChange}
              onDeleteNode={props.onDeleteNode}
            />
          </Loading>
        </Show>

        {/* TRACKER VIEW (7-day check-in grid + streaks — works for habits, logs, routines!) */}
        <Show when={activeView().type === "tracker"}>
          <Loading fallback={<div class="muted" style="padding: 16px">Loading tracker...</div>}>
            <TrackerView
              nodes={visibleNodes()}
              visibleCols={visibleColumns().filter((c) => c !== "completed_dates")}
              renderPropCell={(node, col) => renderEditablePropChip(node, col, true)}
              addLabel={props.addLabel}
              keyboardActive={props.keyboardActive}
              onOpenNode={props.onOpenNode}
              onQuickPropChange={props.onQuickPropChange}
              onQuickCreate={props.onQuickCreate}
              onDeleteNode={props.onDeleteNode}
            />
          </Loading>
        </Show>

        {/* CHART VIEW (fills full block size; Bar, H-Bar, Line, Donut with custom Model colors!) */}
        <Show when={activeView().type === "chart"}>
          <Loading fallback={<div class="muted" style="padding: 16px">Loading chart...</div>}>
            {(() => {
              const grp = () => activeView().chartGroupBy || defaultChartGroupBy();
              return (
                <ChartView
                  nodes={visibleNodes()}
                  chartKind={activeView().chartKind ?? "bar"}
                  groupBy={grp()}
                  metric={activeView().chartMetric ?? "count"}
                  valueField={activeView().chartValueField || numericColumns()[0] || ""}
                  colorMap={colorsForCol(grp())}
                  keyboardActive={props.keyboardActive}
                  labelOf={(n, field) =>
                    fieldValueOf(n, field, poolNodes(), props.modelForm, props.formsByModel)
                  }
                  numberOf={(n, field) => {
                    const fld = fieldByCol(field);
                    if (fld && isComputedField(fld)) {
                      return evaluateComputedField(n, fld, poolNodes(), props.formsByModel)?.numeric;
                    }
                    const raw = n.props[field];
                    if (raw === undefined || raw === "" || typeof raw === "boolean") return undefined;
                    const num = Number(raw);
                    return Number.isFinite(num) ? num : undefined;
                  }}
                  onOpenNode={props.onOpenNode}
                />
              );
            })()}
          </Loading>
        </Show>

        {/* Load More / Show Less Bar when view has a pageLimit */}
        <Show
          when={
            supportsPageLimit() &&
            (remainingCount() > 0 ||
              (activePageLimit() > 0 &&
                extraShown() > 0 &&
                visibleNodes().length > activePageLimit()))
          }
        >
          <div
            ref={(el) => {
              refs.loadMoreBar = el;
            }}
            class="base-load-more-bar"
            onKeyDown={(e) => {
              const low = e.key.toLowerCase();
              const btns = Array.from(
                e.currentTarget.querySelectorAll<HTMLButtonElement>("button"),
              );
              const idx = btns.indexOf(document.activeElement as HTMLButtonElement);
              if (e.key === "ArrowRight" || low === "l") {
                e.preventDefault();
                e.stopPropagation();
                btns[(idx + 1) % btns.length]?.focus({ preventScroll: true });
                return;
              }
              if (e.key === "ArrowLeft" || low === "h") {
                e.preventDefault();
                e.stopPropagation();
                btns[(idx - 1 + btns.length) % btns.length]?.focus({ preventScroll: true });
                return;
              }
              if (e.key === "ArrowUp" || low === "k") {
                e.preventDefault();
                e.stopPropagation();
                refs.root?.focus({ preventScroll: true });
                const rows = navRows();
                const last = rows[rows.length - 1];
                if (last) focusItemId(last.id, 0);
                else refocusCollection();
                return;
              }
              if (e.key === "ArrowDown" || low === "j") {
                e.preventDefault();
                e.stopPropagation();
                if (props.onExitDown) {
                  setFocusedNodeId(null);
                  (document.activeElement as HTMLElement | null)?.blur();
                  props.onExitDown();
                }
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                if (refs.root?.closest(".cm-embed-slot")) {
                  refs.root.dispatchEvent(
                    new CustomEvent("trackr:collection-exit-escape", { bubbles: true }),
                  );
                } else {
                  refocusCollection();
                }
              }
            }}
          >
            <Show when={remainingCount() > 0}>
              <button
                type="button"
                class="ghost-tool"
                title="Show more items (m)"
                onClick={() => expandMoreAndFocusNext(false)}
              >
                Show {Math.min(remainingCount(), Math.max(activePageLimit(), 10))} more
              </button>
              <button
                type="button"
                class="popover-ghost"
                title="Show all items (Shift+M)"
                onClick={() => expandMoreAndFocusNext(true)}
              >
                Show all ({visibleNodes().length})
              </button>
            </Show>
            <Show when={extraShown() > 0 && visibleNodes().length > activePageLimit()}>
              <button
                type="button"
                class="popover-ghost"
                title="Collapse back to view limit (Shift+M)"
                onClick={() => {
                  setExtraShown(0);
                  queueMicrotask(() => {
                    const rows = navRows();
                    const last = rows[rows.length - 1];
                    if (last) focusItemId(last.id, 0);
                  });
                }}
              >
                Show less ({activePageLimit()})
              </button>
            </Show>
            <span class="muted" style="font-size: 11.5px; margin-left: auto">
              Showing {displayedNodes().length} of {visibleNodes().length}
            </span>
          </div>
        </Show>
      </div>

      {/* Column Header Property Menu (Rename / Change Type & Options / Sort / Hide / Delete) */}
      <Show when={colMenu()} keyed>
        {(cm) => (
          <ColumnMenuPopover
            col={cm.col}
            left={cm.left}
            top={cm.top}
            field={fieldByCol(cm.col)}
            isSharedCol={isSharedModelField(cm.col)}
            sharedModelName={props.sharedModelName}
            existingChoices={existingChoicesListForCol(cm.col)}
            colors={colorsForCol(cm.col)}
            availableModels={props.availableModels}
            poolNodes={poolNodes()}
            onClose={() => setColMenu(null)}
            onSaveFieldSpec={props.onSaveFieldSpec}
            onRenameProperty={props.onRenameProperty}
            onDeleteProperty={props.onDeleteProperty}
            onEditSharedModel={props.onAddProperty}
            onSetPrimarySort={setPrimarySort}
            onAddNestedSort={addNestedSort}
            onToggleColumn={toggleColumn}
          />
        )}
      </Show>

      {/* Notion-Style "+ Add Property" Popover with Full Type Picker & Colored Options */}
      <Show when={addPropMenu()}>
        {(am) => (
          <AddPropertyPopover
            left={am().left}
            top={am().top}
            availableModels={props.availableModels}
            poolNodes={poolNodes()}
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
          />
        )}
      </Show>

      {/* Notion-Style Floating Select / Multi-Select Cell Picker (Search, Create, Rename, Color, Delete!) */}
      <Show when={optionPicker()}>
        {(op) => (
          <OptionPickerPopover
            left={op().left}
            top={op().top}
            col={op().col}
            targetNode={poolNodes().find((n) => n.id === op().nodeId) ?? null}
            field={fieldByCol(op().col)}
            canMutateOpts={Boolean(props.onSaveFieldSpec) && !isSharedModelField(op().col)}
            optInfo={currentOptionsForCol(op().col)}
            onClose={() => {
              setOptionPicker(null);
              refocusCollection();
            }}
            onQuickPropChange={props.onQuickPropChange}
            onMutateSelectOptions={mutateSelectOptions}
          />
        )}
      </Show>

      {/* Board Group Pill Quick Color / Rename / Delete Popover */}
      <Show when={boardOptMenu()}>
        {(bm) => (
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
                };
              });
              setBoardOptMenu(null);
            }}
          />
        )}
      </Show>
      {/* Right-Click Item Context Menu (Open in New Tab, Copy/Cut/Paste, Duplicate, Move, Delete) */}
      <Show when={rowMenu()}>
        {(rm) => (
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
            onDeleteNode={props.onDeleteNode}
          />
        )}
      </Show>
    </div>
  );
}
