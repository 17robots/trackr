import { createEffect, createMemo, createSignal } from "solid-js";
import {
  choiceColorsOf,
  effectiveSortsOf,
  getNodeByIdMap,
  isComputedField,
  isInternalPropKey,
  relationTargetOf,
  type BaseSortRule,
  type FormField,
  type NotionColor,
  type PropValue,
  type SavedBaseView,
  type TrackrNode,
} from "../api";
import { boardGrouping, collectColumns, fieldValueOf, matchesFilters } from "../collectionEngine";
import { createKeySelector, shallowArrayEqual } from "../reactive";
import { compileFilterScript } from "../formulas";
import type { CollectionProps } from "../CollectionViews";

const NATURAL_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export interface CollectionRefs {
  root?: HTMLDivElement;
  quickAddInput?: HTMLInputElement;
  searchInput?: HTMLInputElement;
  loadMoreBar?: HTMLDivElement;
}

// The signals, memos and DOM refs of one CollectionViews instance: UI state
// (open menus, focus, selection, inline editing) and the data derived from
// props (columns, filtered and sorted items, board and row groups).
export function createCollectionState(props: CollectionProps) {
  const refs: CollectionRefs = {};

  const [openMenu, setOpenMenu] = createSignal<
    "views" | "filter" | "sort" | "group" | "properties" | "limit" | null
  >(null);

  const [collapsedGroups, setCollapsedGroups] = createSignal<Record<string, boolean>>({});
  function toggleGroupCollapsed(label: string) {
    setCollapsedGroups((prev) => ({ ...prev, [label]: !prev[label] }));
  }

  const [calendarFocusedDate, setCalendarFocusedDate] = createSignal<string | null>(null);
  const [tableEl, setTableEl] = createSignal<HTMLTableElement | null>(null);
  const [tableScrollTop, setTableScrollTop] = createSignal(0);
  const [tableViewportHeight, setTableViewportHeight] = createSignal(800);
  const [extraShown, setExtraShown] = createSignal(0);
  const [customLimitDraft, setCustomLimitDraft] = createSignal("");
  const [filterTab, setFilterTab] = createSignal<"rules" | "script">("rules");

  // Persistent keyboard focus inside Sort popover
  const [sortFocusKey, setSortFocusKey] = createSignal<string>("");

  // Inline property editing across ALL views
  const [editingCell, setEditingCell] = createSignal<{
    nodeId: number;
    col: string;
  } | null>(null);

  // Inline title rename across ALL views
  const [renamingNode, setRenamingNode] = createSignal<number | null>(null);

  // Column header property menu (click any column header or Properties ✎ to rename/retype/options/sort/hide/delete)
  const [colMenu, setColMenu] = createSignal<{ col: string; left: number; top: number } | null>(null);

  // Notion-style "+ Add Property" typed popover (from Table '+' or Properties menu)
  const [addPropMenu, setAddPropMenu] = createSignal<{ left: number; top: number } | null>(null);

  // Floating Notion-style Select / Multi-Select Cell Picker (search, create, rename, recolor, delete!)
  const [optionPicker, setOptionPicker] = createSignal<{
    nodeId: number;
    col: string;
    left: number;
    top: number;
  } | null>(null);

  // Board group header quick color/rename/delete popover
  const [boardOptMenu, setBoardOptMenu] = createSignal<{
    col: string;
    opt: string;
    left: number;
    top: number;
  } | null>(null);

  // Inline quick-create (Table / List / Cards + per-column Board trigger)
  const [quickAddText, setQuickAddText] = createSignal("");
  const [quickAddExpanded, setQuickAddExpanded] = createSignal(false);
  const [quickAddProps, setQuickAddProps] = createSignal<Record<string, PropValue>>({});
  const [quickAddCol, setQuickAddCol] = createSignal<string | null>(null);

  // Inline quick search on collection toolbar
  const [searchOpen, setSearchOpen] = createSignal(false);
  const [searchQuery, setSearchQuery] = createSignal("");

  // Multi-select rows for bulk actions
  const [selectedIds, setSelectedIds] = createSignal<number[]>([]);
  const selectedIdSet = createMemo(() => new Set(selectedIds()));
  const [bulkPropCol, setBulkPropCol] = createSignal<string>("");
  const [bulkPropVal, setBulkPropVal] = createSignal<string>("");

  // Right-click / row context menu (Open in new tab, Duplicate, Move to space, Delete)
  const [rowMenu, setRowMenu] = createSignal<{
    node: TrackrNode;
    left: number;
    top: number;
  } | null>(null);

  // Drag-to-reorder table columns + live column width resizing
  const [dragColName, setDragColName] = createSignal<string | null>(null);
  const [dragOverColName, setDragOverColName] = createSignal<string | null>(null);
  const [colWidthOverrides, setColWidthOverrides] = createSignal<Record<string, number>>({});

  // Collection Item Templates dropdown (New ▾)
  const [tplMenuOpen, setTplMenuOpen] = createSignal(false);

  // Manual row drag-reordering & full 2D keyboard navigation across Table / List / Cards / Board / etc.
  const [dragRowId, setDragRowId] = createSignal<number | null>(null);
  const [dragOverRowId, setDragOverRowId] = createSignal<number | null>(null);

  const [focusedNodeId, setFocusedNodeId] = createSignal<number | null>(null);
  const [focusedColIdx, setFocusedColIdx] = createSignal<number>(0);

  // O(1) keyed selectors so arrow keys / hover / editing only touch the 1-2 changed rows/cells
  const isRowFocused = createKeySelector(focusedNodeId);
  const isCellFocusedKey = createKeySelector(() =>
    focusedNodeId() === null ? "" : `${focusedNodeId()}:${focusedColIdx()}`,
  );
  const isRowDragOver = createKeySelector(dragOverRowId);
  const isRowRenaming = createKeySelector(renamingNode);
  const isCellEditing = createKeySelector(() => {
    const ec = editingCell();
    return ec ? `${ec.nodeId}:${ec.col}` : "";
  });

  function isSharedModelField(col: string): boolean {
    if (!props.sharedModelName || !props.formsByModel) return false;
    return Boolean(props.formsByModel[props.sharedModelName]?.fields.some((f) => f.name === col));
  }

  const poolNodes = createMemo(() => props.allNodes ?? props.nodes);
  const poolNodesById = () => getNodeByIdMap(poolNodes());

  const fieldMap = createMemo(() => {
    const m = new Map<string, FormField>();
    for (const f of props.modelForm?.fields ?? []) {
      m.set(f.name, f);
    }
    return m;
  });

  const fieldByCol = (col: string): FormField | undefined => fieldMap().get(col);

  const colorsByCol = createMemo(() => {
    const m = new Map<string, Record<string, NotionColor>>();
    for (const f of props.modelForm?.fields ?? []) {
      const map = choiceColorsOf(f);
      if (Object.keys(map).length > 0) m.set(f.name, map);
    }
    return m;
  });

  const colorsForCol = (col: string): Record<string, NotionColor> | undefined =>
    colorsByCol().get(col);

  const statusFieldObj = createMemo(() =>
    props.modelForm?.fields.find((f) => f.widget === "select"),
  );
  const statusFieldColors = createMemo(() => {
    const sf = statusFieldObj();
    return sf ? colorsForCol(sf.name) : undefined;
  });

  const defaultEndDateField = () => {
    const dateCols = (props.modelForm?.fields ?? [])
      .filter((f) => f.widget === "date" || f.widget === "datetime")
      .map((f) => f.name);
    if (dateCols.length >= 2) return dateCols[1];
    const endCol = allColumns().find((c) => {
      const low = c.toLowerCase();
      return low === "end" || low === "end_date" || low === "due" || low === "deadline";
    });
    return endCol && endCol !== defaultDateField() ? endCol : "";
  };

  const viewsList = createMemo((): SavedBaseView[] =>
    props.views.length > 0
      ? props.views
      : [
          {
            id: "default",
            name: "Table",
            type: "table",
            filters: [],
            sortField: "title",
            sortDir: "asc",
          },
        ],
  );

  const activeView = createMemo(
    (): SavedBaseView =>
      viewsList().find((v) => v.id === props.activeViewId) ?? viewsList()[0],
  );

  const allColumns = createMemo(
    () => {
      const raw = collectColumns(
        props.nodes,
        props.modelForm,
        props.extraColumns,
        props.showContainerColumn,
      );
      const savedOrder = activeView().colOrder;
      if (!savedOrder || savedOrder.length === 0) return raw;
      const rawSet = new Set(raw);
      const ordered = savedOrder.filter((c) => rawSet.has(c));
      const orderedSet = new Set(ordered);
      for (const c of raw) {
        if (!orderedSet.has(c)) ordered.push(c);
      }
      return ordered;
    },
    { equals: shallowArrayEqual },
  );

  const defaultDateField = () => {
    const modelDate = props.modelForm?.fields.find(
      (f) => f.widget === "date" || f.widget === "datetime",
    );
    if (modelDate) return modelDate.name;
    const colDate = allColumns().find((c) => {
      const low = c.toLowerCase();
      return low === "due" || low === "date" || low.includes("date") || low.includes("deadline");
    });
    return colDate ?? "updated_at";
  };

  const defaultChartGroupBy = () => {
    const sel = props.modelForm?.fields.find((f) => f.widget === "select");
    if (sel) return sel.name;
    if (props.showContainerColumn) return "container";
    return allColumns()[0] ?? "kind";
  };

  const numericColumns = createMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const f of props.modelForm?.fields ?? []) {
      if (f.widget === "number" || isComputedField(f)) {
        seen.add(f.name);
        out.push(f.name);
      }
    }
    for (const n of props.nodes) {
      for (const [k, v] of Object.entries(n.props)) {
        if (!isInternalPropKey(k) && !seen.has(k) && typeof v === "number") {
          seen.add(k);
          out.push(k);
        }
      }
    }
    return out;
  });

  const visibleColumns = createMemo(
    () => {
      const hidden = new Set(activeView().hiddenCols ?? []);
      return allColumns().filter((c) => !hidden.has(c));
    },
    { equals: shallowArrayEqual },
  );

  const listPreviewCols = visibleColumns;

  const cardPreviewCols = visibleColumns;

  const filterableFields = createMemo(() => ["title", ...allColumns()]);

  const activeSorts = createMemo((): BaseSortRule[] => effectiveSortsOf(activeView()));

  const hasCustomSort = createMemo(() => {
    const rules = activeSorts();
    return (
      rules.length > 1 ||
      (rules.length === 1 && (rules[0].field !== "title" || rules[0].dir !== "asc"))
    );
  });

  const activeFilterScriptText = createMemo(() => (activeView().filterScript ?? "").trim());

  const compiledActiveScript = createMemo(() => compileFilterScript(activeFilterScriptText()));

  const hasActiveFilter = createMemo(
    () =>
      activeView().filters.some((f) => !f.disabled) || activeFilterScriptText().length > 0,
  );

  function resolveScriptField(node: TrackrNode, name: string, pool: TrackrNode[]) {
    const f =
      props.modelForm?.fields.find(
        (x) =>
          x.name === name ||
          x.name.toLowerCase() === name.toLowerCase() ||
          x.name.toLowerCase() === name.toLowerCase().replace(/_/g, " "),
      ) ?? null;
    if (f && (isComputedField(f) || relationTargetOf(f))) {
      const val = fieldValueOf(node, f.name, pool, props.modelForm, props.formsByModel);
      return val === "" ? null : val;
    }
    return null;
  }

  const visibleNodes = createMemo(
    () => {
      const cur = activeView();
      const q = searchQuery().trim().toLowerCase();
      const script = compiledActiveScript();
      const hasScript = script.ok && !script.empty;
      const rules = activeSorts();
      const effectiveRules: BaseSortRule[] =
        rules.length > 0 ? rules : [{ field: "title", dir: "asc" }];

      // Only subscribe to workspace-wide `poolNodes()` when a filter, script, search, or sort
      // actually touches a relation, computed, or container column — prevents multi-collection
      // pages from re-sorting unaffected collections when editing an unrelated note!
      const fieldNeedsPool = (fname: string): boolean => {
        if (fname === "container") return true;
        const f = fieldByCol(fname);
        return Boolean(f && (isComputedField(f) || relationTargetOf(f)));
      };
      const needsPool =
        hasScript ||
        Boolean(q) ||
        cur.filters.some((f) => !f.disabled && fieldNeedsPool(f.field)) ||
        effectiveRules.some((r) => fieldNeedsPool(r.field));
      const pool = needsPool ? poolNodes() : props.nodes;
      const cols = q ? allColumns() : [];

      const filtered = props.nodes.filter((n) => {
        if (
          cur.filters.length > 0 &&
          !matchesFilters(n, cur.filters, pool, props.modelForm, props.formsByModel)
        ) {
          return false;
        }
        if (
          hasScript &&
          !script.test(n, {
            allNodes: pool,
            resolveField: (nd, name) => resolveScriptField(nd, name, pool),
          })
        ) {
          return false;
        }
        if (!q) return true;
        if (n.title.toLowerCase().includes(q)) return true;
        if (n.body_md.toLowerCase().includes(q)) return true;
        for (const col of cols) {
          const v = fieldValueOf(n, col, pool, props.modelForm, props.formsByModel);
          if (v.toLowerCase().includes(q)) return true;
        }
        return false;
      });

      if (
        cur.sortField === "manual" &&
        (!cur.sorts || cur.sorts.length === 0) &&
        cur.manualOrder &&
        cur.manualOrder.length > 0
      ) {
        const rank = new Map(cur.manualOrder.map((id, i) => [id, i]));
        return [...filtered].sort((a, b) => {
          const ra = rank.get(a.id);
          const rb = rank.get(b.id);
          if (ra !== undefined && rb !== undefined) return ra - rb;
          if (ra !== undefined) return -1;
          if (rb !== undefined) return 1;
          return a.id - b.id;
        });
      }

      // Schwartzian transform: extract each sort key once per row O(N) instead of O(N log N)
      const decorated = filtered.map((n) => {
        const keys = effectiveRules.map((rule) => {
          const raw = fieldValueOf(n, rule.field, pool, props.modelForm, props.formsByModel).trim();
          const num = raw === "" ? NaN : Number(raw.replace(/%$/, ""));
          return { raw, num, isNum: raw !== "" && !Number.isNaN(num) };
        });
        return { n, keys };
      });

      decorated.sort((a, b) => {
        for (let i = 0; i < effectiveRules.length; i++) {
          const ka = a.keys[i];
          const kb = b.keys[i];
          if (ka.raw === kb.raw) continue;
          // Always push blanks to the bottom for clean reading
          if (ka.raw === "" && kb.raw !== "") return 1;
          if (ka.raw !== "" && kb.raw === "") return -1;
          const mult = effectiveRules[i].dir === "desc" ? -1 : 1;
          if (ka.isNum && kb.isNum) {
            if (ka.num !== kb.num) return (ka.num - kb.num) * mult;
            continue;
          }
          const cmp = NATURAL_COLLATOR.compare(ka.raw, kb.raw);
          if (cmp !== 0) return cmp * mult;
        }
        return a.n.id - b.n.id;
      });
      return decorated.map((d) => d.n);
    },
    { equals: shallowArrayEqual },
  );

  const activePageLimit = () => {
    const lim = activeView().pageLimit;
    return typeof lim === "number" && Number.isFinite(lim) && lim > 0 ? Math.floor(lim) : 0;
  };

  const supportsPageLimit = () => {
    const t = activeView().type;
    return t === "table" || t === "list" || t === "cards" || t === "board";
  };

  // Reset "show more" expansion ONLY when switching views or changing the saved limit
  let lastPageLimitKey = `${activeView().id}:${activePageLimit()}`;
  createEffect(
    () => `${activeView().id}:${activePageLimit()}`,
    (nextKey) => {
      if (nextKey === lastPageLimitKey) return;
      lastPageLimitKey = nextKey;
      setExtraShown(0);
    },
  );

  const effectiveLimit = () => {
    const lim = activePageLimit();
    if (!supportsPageLimit() || lim <= 0) return 0;
    return lim + extraShown();
  };

  const displayedNodes = createMemo(
    () => {
      const all = visibleNodes();
      const lim = effectiveLimit();
      if (lim <= 0 || all.length <= lim) return all;
      return all.slice(0, lim);
    },
    { equals: shallowArrayEqual },
  );

  const remainingCount = () => Math.max(0, visibleNodes().length - displayedNodes().length);

  createEffect(
    () => ({
      virtual: activeView().type === "table" && displayedNodes().length > 400,
      tbl: tableEl(),
    }),
    ({ virtual, tbl }) => {
      if (!virtual || !tbl) {
        setTableScrollTop(0);
        return;
      }

      let disposed = false;
      let rafId = 0;
      let initRaf = 0;
      let ro: ResizeObserver | null = null;

      const measure = () => {
        if (disposed || !tbl.isConnected) return;
        let viewTop = 0;
        let viewBottom = window.innerHeight;
        let cur: HTMLElement | null = tbl.parentElement;
        while (cur && cur !== document.documentElement) {
          const oy = window.getComputedStyle(cur).overflowY;
          if (oy !== "visible") {
            const r = cur.getBoundingClientRect();
            viewTop = Math.max(viewTop, r.top);
            viewBottom = Math.min(viewBottom, r.bottom);
          }
          cur = cur.parentElement;
        }
        const tRect = tbl.getBoundingClientRect();
        const headH = tbl.tHead ? tbl.tHead.getBoundingClientRect().height : 36;
        const offset = Math.max(0, viewTop - (tRect.top + headH));
        const vh = Math.max(240, viewBottom - viewTop);
        setTableScrollTop(offset);
        setTableViewportHeight(vh);
      };

      const scheduleMeasure = () => {
        if (disposed || rafId) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          measure();
        });
      };

      // Capture-phase scroll listener on document catches EVERY scrollable ancestor
      // (including portals / CodeMirror widgets mounted dynamically into scroll containers)
      document.addEventListener("scroll", scheduleMeasure, { passive: true, capture: true });
      window.addEventListener("resize", scheduleMeasure, { passive: true });
      if (typeof ResizeObserver !== "undefined") {
        ro = new ResizeObserver(scheduleMeasure);
        ro.observe(tbl);
      }

      measure();
      initRaf = window.requestAnimationFrame(measure);

      return () => {
        disposed = true;
        if (rafId) window.cancelAnimationFrame(rafId);
        if (initRaf) window.cancelAnimationFrame(initRaf);
        document.removeEventListener("scroll", scheduleMeasure, { capture: true });
        window.removeEventListener("resize", scheduleMeasure);
        ro?.disconnect();
      };
    },
  );

  const virtualTableWindow = createMemo(
    () => {
      const rows = displayedNodes();
      if (rows.length <= 400) {
        return { items: rows, topPad: 0, bottomPad: 0 };
      }
      const rowH = 40;
      const overscan = 20;
      const windowSize = Math.max(64, Math.ceil(tableViewportHeight() / rowH) + overscan * 2);
      const maxStart = Math.max(0, rows.length - windowSize);
      let start = Math.min(maxStart, Math.max(0, Math.floor(tableScrollTop() / rowH) - overscan));
      let end = Math.min(rows.length, start + windowSize);
      const fid = focusedNodeId();
      if (fid !== null) {
        const fIdx = rows.findIndex((r) => r.id === fid);
        if (fIdx >= 0 && (fIdx < start || fIdx >= end)) {
          start = Math.min(maxStart, Math.max(0, fIdx - overscan));
          end = Math.min(rows.length, start + windowSize);
        }
      }
      return {
        items: rows.slice(start, end),
        topPad: start * rowH,
        bottomPad: Math.max(0, (rows.length - end) * rowH),
      };
    },
    {
      equals: (a, b) =>
        a.topPad === b.topPad &&
        a.bottomPad === b.bottomPad &&
        shallowArrayEqual(a.items, b.items),
    },
  );

  const board = createMemo(() => {
    if (activeView().type !== "board") {
      return {
        groupKey: "",
        choices: [] as string[],
        isEditableProp: false,
        columns: [] as [string, TrackrNode[]][],
      };
    }
    return boardGrouping(displayedNodes(), props.modelForm, activeView().groupBy, poolNodes());
  });
  const boardColNames = createMemo(
    () => board().columns.map(([name]) => name),
    { equals: shallowArrayEqual },
  );
  const boardColMap = createMemo(() => new Map(board().columns));
  const boardCardCols = createMemo(
    () => {
      const gk = board().groupKey;
      return visibleColumns().filter((k) => k !== gk);
    },
    { equals: shallowArrayEqual },
  );

  const activeRowGroups = createMemo((): [string, TrackrNode[]][] | null => {
    const v = activeView();
    if (v.type !== "table" && v.type !== "list") return null;
    const grpCol = (v.groupBy ?? "").trim();
    if (!grpCol) return null;
    const f = fieldByCol(grpCol);
    const pool = poolNodes();
    const buckets = new Map<string, TrackrNode[]>();
    if (f?.choices?.length) {
      for (const ch of f.choices) buckets.set(ch, []);
    }
    for (const n of displayedNodes()) {
      const val = fieldValueOf(n, grpCol, pool, props.modelForm, props.formsByModel).trim();
      const key = val || "Unassigned";
      const list = buckets.get(key) ?? [];
      list.push(n);
      buckets.set(key, list);
    }
    const entries = Array.from(buckets.entries()).filter(([, list]) => list.length > 0);
    if (!f?.choices?.length) {
      entries.sort(([a], [b]) => {
        if (a === "Unassigned") return 1;
        if (b === "Unassigned") return -1;
        return a.localeCompare(b);
      });
    }
    return entries;
  });

  // Visual row order matching what is rendered on screen (respects activeRowGroups & skips collapsed groups!)
  const navRows = createMemo(
    (): TrackrNode[] => {
      const groups = activeRowGroups();
      if (!groups) return displayedNodes();
      const collapsed = collapsedGroups();
      const out: TrackrNode[] = [];
      for (const [label, list] of groups) {
        if (collapsed[label]) continue;
        for (const n of list) out.push(n);
      }
      return out;
    },
    { equals: shallowArrayEqual },
  );

  return {
    props,
    refs,
    openMenu,
    setOpenMenu,
    collapsedGroups,
    setCollapsedGroups,
    toggleGroupCollapsed,
    calendarFocusedDate,
    setCalendarFocusedDate,
    tableEl,
    setTableEl,
    tableScrollTop,
    setTableScrollTop,
    tableViewportHeight,
    setTableViewportHeight,
    extraShown,
    setExtraShown,
    customLimitDraft,
    setCustomLimitDraft,
    filterTab,
    setFilterTab,
    sortFocusKey,
    setSortFocusKey,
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
    dragOverRowId,
    setDragOverRowId,
    focusedNodeId,
    setFocusedNodeId,
    focusedColIdx,
    setFocusedColIdx,
    isRowFocused,
    isCellFocusedKey,
    isRowDragOver,
    isRowRenaming,
    isCellEditing,
    isSharedModelField,
    poolNodes,
    poolNodesById,
    fieldMap,
    fieldByCol,
    colorsByCol,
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
    compiledActiveScript,
    hasActiveFilter,
    resolveScriptField,
    visibleNodes,
    activePageLimit,
    supportsPageLimit,
    effectiveLimit,
    displayedNodes,
    remainingCount,
    virtualTableWindow,
    board,
    boardColNames,
    boardColMap,
    boardCardCols,
    activeRowGroups,
    navRows,
  };
}

export type CollectionState = ReturnType<typeof createCollectionState>;
