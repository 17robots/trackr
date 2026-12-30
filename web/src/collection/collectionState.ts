import { createEffect, createMemo, createSignal } from "solid-js";
import {
  choiceColorsOf,
  effectiveSortsOf,
  getNodeByIdMap,
  isComputedField,
  parseCollectionFields,
  parseFlatDcf,
  relationTargetOf,
  selectSourceCollectionIdOf,
  type BaseSortRule,
  type FormField,
  type ModelForm,
  type TagColor,
  type PropValue,
  type SavedBaseView,
  type TrackrNode,
  type ViewHighlightRule,
} from "../api";
import {
  boardGrouping,
  buildComputedFieldDoc,
  collectColumns,
  compileCollectionFilterPlan,
  fieldValueOf,
  getCachedNodePropKeys,
  matchesCompiledFilters,
  type ExtendedCollectionFieldSpec,
} from "../collectionEngine";
import { currentUser } from "../app/access";
import {
  canEvaluateOnServer,
  getActiveCollectionQueryRunner,
  mergeServerRowsWithLocal,
  type CollectionQueryResult,
  type CollectionQueryStats,
} from "../app/serverQuery";
import { rowActionsForNode } from "./rowActions";
import { highlightClass, matchHighlightColor } from "./highlightRules";
import { createKeySelector, shallowArrayEqual } from "../reactive";
import { compileFilterScript } from "../formulas";
import { getBodyLow } from "../searchEngine";
import type { CollectionProps } from "../CollectionViews";
import {
  buildTableSubItemTree,
  groupNodesByValue,
  isDateLikeColumn,
  sortByManualOrder,
  sortByRules,
  type ExtendedSavedBaseView,
  type TableRangeSelection,
} from "./collectionHelpers";
import { activeCollectionLabels } from "./collectionLabels";
import { createTableVirtualization } from "./tableVirtualization";

export interface CollectionRefs {
  root?: HTMLDivElement;
  quickAddInput?: HTMLInputElement;
  searchInput?: HTMLInputElement;
  loadMoreBar?: HTMLDivElement;
}

const EMPTY_BOARD = {
  groupKey: "",
  choices: [] as string[],
  isRelation: false,
  groupRawValues: new Map<string, PropValue>(),
  isEditableProp: false,
  columns: [] as [string, TrackrNode[]][],
};

const EMPTY_HIGHLIGHT_RULES: readonly ViewHighlightRule[] = [];
const EMPTY_HIGHLIGHT_MAP = new Map<number, string>();

export const SERVER_QUERY_DEFAULT_PAGE_SIZE = 200;
export const SERVER_QUERY_MAX_PAGE_LIMIT = 1000;

// The signals, memos and DOM refs of one CollectionViews instance: UI state
// (open menus, focus, selection, inline editing) and the data derived from
// props (columns, filtered and sorted items, board and row groups).
export function createCollectionState(props: CollectionProps) {
  const refs: CollectionRefs = {};

  const [openMenu, setOpenMenu] = createSignal<
    "views" | "newView" | "viewOptions" | "filter" | "sort" | "group" | "properties" | "limit" | "labels" | "more" | null
  >(null);

  const [collapsedGroups, setCollapsedGroups] = createSignal<Record<string, boolean>>({});
  function toggleGroupCollapsed(label: string) {
    setCollapsedGroups((prev) => ({ ...prev, [label]: !prev[label] }));
  }

  const [calendarFocusedDate, setCalendarFocusedDate] = createSignal<string | null>(null);
  const [calendarPeriodNodes, setCalendarPeriodNodes] = createSignal<TrackrNode[] | null>(null);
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

  // "+ Add Property" typed popover (from Table '+' or Properties menu)
  const [addPropMenu, setAddPropMenu] = createSignal<{ left: number; top: number } | null>(null);

  // Floating Select / Multi-Select Cell Picker (search, create, rename, recolor, delete!)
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
  // Bumped when keyboard focus leaves the collection with Escape. Calendar, timeline,
  // tracker and chart keep their own cursor and clear it when this changes.
  const [leaveTick, setLeaveTick] = createSignal(0);
  const [searchQuery, setSearchQuery] = createSignal("");

  // Multi-select rows for bulk actions
  const [selectedIds, setSelectedIds] = createSignal<number[]>([]);
  const [lastSelectedRowId, setLastSelectedRowId] = createSignal<number | null>(null);
  const selectedIdSet = createMemo(() => new Set(selectedIds()));
  const [bulkPropCol, setBulkPropCol] = createSignal<string>("");
  const [bulkPropVal, setBulkPropVal] = createSignal<string>("");

  // Shared Table sub-item expand state (synced with navRows!) & Table rectangular cell range selection
  const [expandedParents, setExpandedParents] = createSignal<Set<number>>(new Set());
  const [tableRangeSel, setTableRangeSel] = createSignal<TableRangeSelection | null>(null);
  const [importToast, setImportToast] = createSignal<string | null>(null);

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
  // Keeps the Views popover open while actively editing a view's settings until Save/Cancel
  const [viewsEditPinned, setViewsEditPinned] = createSignal(false);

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

  const localFieldSpecs = createMemo((): ExtendedCollectionFieldSpec[] => {
    if (!props.sourceBlockId || !props.allBlocks) return [];
    const blk = props.allBlocks.find((b) => b.id === props.sourceBlockId);
    if (!blk) return [];
    return parseCollectionFields(parseFlatDcf(blk.config_dcf)) as unknown as ExtendedCollectionFieldSpec[];
  });

  const localSpecByCol = (col: string): ExtendedCollectionFieldSpec | undefined =>
    localFieldSpecs().find((s) => s.name === col);

  // Enrich modelForm with local computed (@formula/@rollup) doc annotations if api/fields.ts
  // hasn't translated them yet.
  const effectiveModelForm = createMemo((): ModelForm | undefined => {
    const base = props.modelForm;
    const specs = localFieldSpecs();
    if (!base && specs.length === 0) return base;
    const computedSpecs = new Map<string, ExtendedCollectionFieldSpec>();
    for (const sp of specs) {
      if (sp.type === "formula" || sp.type === "rollup") {
        computedSpecs.set(sp.name, sp);
      }
    }
    if (computedSpecs.size === 0) return base;
    const outFields: FormField[] = (base?.fields ?? []).map((f) => {
      const sp = computedSpecs.get(f.name);
      if (!sp || isComputedField(f)) return f;
      const doc = buildComputedFieldDoc(sp);
      return doc ? { ...f, doc: f.doc ? `${f.doc} ${doc}` : doc } : f;
    });
    const existing = new Set(outFields.map((f) => f.name));
    for (const [name, sp] of computedSpecs) {
      if (existing.has(name)) continue;
      const doc = buildComputedFieldDoc(sp);
      outFields.push({
        name,
        widget: "text",
        dcf_type: "string",
        format: "",
        doc,
        required: false,
        default: "",
        min: "",
        max: "",
        choices: [],
      });
    }
    return {
      model: base?.model ?? "Collection",
      version: base?.version ?? 1,
      fields: outFields,
    };
  });

  const fieldMap = createMemo(() => {
    const m = new Map<string, FormField>();
    for (const f of effectiveModelForm()?.fields ?? []) {
      m.set(f.name, f);
    }
    return m;
  });

  const fieldByCol = (col: string): FormField | undefined => fieldMap().get(col);

  const colorsByCol = createMemo(() => {
    const m = new Map<string, Record<string, TagColor>>();
    for (const f of effectiveModelForm()?.fields ?? []) {
      const map = choiceColorsOf(f);
      if (Object.keys(map).length > 0) m.set(f.name, map);
    }
    return m;
  });

  const colorsForCol = (col: string): Record<string, TagColor> | undefined =>
    colorsByCol().get(col);

  const statusFieldObj = createMemo(() =>
    effectiveModelForm()?.fields.find((f) => f.widget === "select"),
  );
  const statusFieldColors = createMemo(() => {
    const sf = statusFieldObj();
    return sf ? colorsForCol(sf.name) : undefined;
  });

  const defaultEndDateField = () => {
    const dateCols = (effectiveModelForm()?.fields ?? [])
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
        effectiveModelForm(),
        props.extraColumns,
        props.showPageColumn,
        props.showCollectionColumn,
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
    if (props.showCollectionColumn) return "collection";
    if (props.showPageColumn) return "page";
    return allColumns()[0] ?? "view";
  };

  const numericColumns = createMemo(
    () => {
      const out: string[] = [];
      const seen = new Set<string>();
      for (const f of effectiveModelForm()?.fields ?? []) {
        if (f.widget === "number" || isComputedField(f)) {
          seen.add(f.name);
          out.push(f.name);
        }
      }
      const nodes = props.nodes;
      for (let i = 0; i < nodes.length; i++) {
        const numKeys = getCachedNodePropKeys(nodes[i].props).numericKeys;
        for (let j = 0; j < numKeys.length; j++) {
          const k = numKeys[j];
          if (!seen.has(k)) {
            seen.add(k);
            out.push(k);
          }
        }
      }
      return out;
    },
    { equals: shallowArrayEqual },
  );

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
    const low = name.toLowerCase();
    const form = effectiveModelForm();
    if (low === "collection" || low === "page" || low === "view") {
      const val = fieldValueOf(node, low, pool, form, props.formsByModel, props.collectionNameByNodeId);
      return val === "" ? null : val;
    }
    const f =
      form?.fields.find(
        (x) =>
          x.name === name ||
          x.name.toLowerCase() === low ||
          x.name.toLowerCase() === low.replace(/_/g, " "),
      ) ?? null;
    if (f && (isComputedField(f) || relationTargetOf(f))) {
      const val = fieldValueOf(node, f.name, pool, form, props.formsByModel, props.collectionNameByNodeId);
      return val === "" ? null : val;
    }
    return null;
  }

  // Only subscribe to workspace-wide `poolNodes()` when a column actually resolves
  // relations, computed formulas/rollups, or parent page/collection titles — prevents
  // multi-collection pages from recomputing unaffected collections on unrelated note edits.
  const fieldNeedsPool = (fname: string): boolean => {
    if (fname === "page" || fname === "collection") return true;
    const f = fieldByCol(fname);
    return Boolean(f && (isComputedField(f) || relationTargetOf(f)));
  };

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

  // Server-side collection query state (`POST /blocks/:bid/query`) for large collections.
  const [serverQueryRes, setServerQueryRes] = createSignal<CollectionQueryResult | null>(null);
  const [serverQueryLoading, setServerQueryLoading] = createSignal(false);
  const [serverQueryFailed, setServerQueryFailed] = createSignal(false);
  let serverQuerySeq = 0;

  // Monotonic local mutation revision so cell-prop edits trigger a debounced server re-query
  // even when `props.nodes.length` did not change, while optimistic edits still merge immediately.
  let lastNodesRef: TrackrNode[] = props.nodes;
  let nodesRevisionCount = 0;
  const localNodesRevision = createMemo(() => {
    const cur = props.nodes;
    if (cur !== lastNodesRef) {
      lastNodesRef = cur;
      nodesRevisionCount += 1;
    }
    return nodesRevisionCount;
  });

  const canUseServerQuery = createMemo(() => {
    const baseView = activeView();
    const cur = baseView as ExtendedSavedBaseView;
    const rules = effectiveSortsOf(baseView);
    const hasManualSort =
      cur.sortField === "manual" &&
      (!cur.sorts || cur.sorts.length === 0) &&
      Boolean(cur.manualOrder && cur.manualOrder.length > 0);
    const filters = (cur.filters ?? []).filter((f) => !f.disabled);
    if (rules.length > 1) return false;
    return canEvaluateOnServer({
      sourceBlockId: props.sourceBlockId,
      viewType: cur.type,
      localRowCount: props.nodes.length,
      filterScript: cur.filterScript,
      filters,
      sortField: cur.sortField,
      hasManualSort,
    });
  });

  const isServerQueryActive = createMemo(() => canUseServerQuery() && !serverQueryFailed());

  let lastServerQueryKey = "";
  let lastServerRequestedLimit = 0;
  let lastServerRevOnly = 0;
  createEffect(
    () => {
      const baseView = activeView();
      const cur = baseView as ExtendedSavedBaseView;
      const eligible = canUseServerQuery();
      const q = searchQuery().trim();
      const rules = effectiveSortsOf(baseView);
      const primarySort = rules[0];
      const filters = (cur.filters ?? []).filter((f) => !f.disabled);
      const groupBy = (cur.groupBy ?? "").trim();
      const blockId = props.sourceBlockId;
      const queryKey = eligible
        ? JSON.stringify([
            blockId ?? 0,
            baseView.id,
            cur.type,
            q,
            primarySort?.field ?? "",
            primarySort?.dir === "desc" ? 1 : 0,
            groupBy,
            filters.map((f) => [f.field, f.op, f.value, f.join ?? "and"]),
          ])
        : "";
      return {
        eligible,
        blockId,
        filters,
        primarySort,
        groupBy,
        queryKey,
        rev: eligible ? localNodesRevision() : 0,
        q,
        targetLimit: effectiveLimit() || (SERVER_QUERY_DEFAULT_PAGE_SIZE + extraShown()),
      };
    },
    ({ eligible, blockId, filters, primarySort, groupBy, queryKey, rev, q, targetLimit }) => {
      if (!eligible) {
        serverQuerySeq += 1;
        setServerQueryRes(null);
        setServerQueryLoading(false);
        setServerQueryFailed(false);
        lastServerQueryKey = "";
        lastServerRequestedLimit = 0;
        lastServerRevOnly = rev;
        return;
      }

      const runner = getActiveCollectionQueryRunner();
      if (!runner || !blockId) {
        serverQuerySeq += 1;
        setServerQueryRes(null);
        setServerQueryLoading(false);
        setServerQueryFailed(false);
        lastServerQueryKey = "";
        lastServerRequestedLimit = 0;
        lastServerRevOnly = rev;
        return;
      }

      const queryChanged = queryKey !== lastServerQueryKey;
      // When filter/sort/search/block/view changes while expanded, reset extraShown cleanly
      // and let the immediate re-run execute the fresh page-1 query once.
      if (queryChanged && lastServerQueryKey !== "" && extraShown() > 0) {
        setExtraShown(0);
        return;
      }

      const revChanged = rev !== lastServerRevOnly;
      const curRes = serverQueryRes();

      // Same query & no local node mutation: handle pagination growth (append) or shrink ("Show less")
      if (!queryChanged && !revChanged) {
        if (targetLimit === lastServerRequestedLimit && curRes !== null) return;
        if (curRes !== null) {
          if (targetLimit <= curRes.nodes.length) {
            serverQuerySeq += 1;
            setServerQueryLoading(false);
            lastServerRequestedLimit = targetLimit;
            if (targetLimit < curRes.nodes.length) {
              const sliced = curRes.nodes.slice(0, targetLimit);
              setServerQueryRes({
                ...curRes,
                offset: 0,
                limit: sliced.length,
                has_more: curRes.total > sliced.length,
                nodes: sliced,
              });
            }
            return;
          }
          if (!curRes.has_more) {
            lastServerRequestedLimit = targetLimit;
            return;
          }
        }
      }

      const isIncrementalAppend =
        !queryChanged && !revChanged && curRes !== null && curRes.has_more && targetLimit > curRes.nodes.length;
      const revChangedOnly = !queryChanged && revChanged && curRes !== null;
      lastServerQueryKey = queryKey;
      lastServerRequestedLimit = targetLimit;
      lastServerRevOnly = rev;
      setServerQueryFailed(false);

      const seq = ++serverQuerySeq;
      const filtersPayload = filters.map((f) => ({
        field: f.field,
        op: f.op,
        value: f.value,
        join: f.join,
        disabled: f.disabled,
      }));
      const delayMs = isIncrementalAppend ? 0 : q && queryChanged ? 120 : revChangedOnly ? 180 : 0;
      const startOffset = isIncrementalAppend ? curRes.nodes.length : 0;
      const initialNodes = isIncrementalAppend ? curRes.nodes : [];
      const deferCommit = !isIncrementalAppend && curRes !== null && targetLimit > SERVER_QUERY_MAX_PAGE_LIMIT;

      const run = () => {
        setServerQueryLoading(true);
        void (async () => {
          let accumulated = initialNodes;
          let offset = startOffset;
          let latestCombined: CollectionQueryResult | null = null;
          try {
            while (accumulated.length < targetLimit) {
              const remaining = targetLimit - accumulated.length;
              const pageLimit = Math.min(SERVER_QUERY_MAX_PAGE_LIMIT, Math.max(1, remaining));
              const res = await runner(blockId, {
                filters: filtersPayload,
                search: q || undefined,
                sort_field: primarySort?.field || undefined,
                sort_desc: primarySort?.dir === "desc",
                group_by: groupBy || undefined,
                offset,
                limit: pageLimit,
                omit_body: true,
              });
              if (seq !== serverQuerySeq) return;
              let addedCount = 0;
              if (accumulated.length === 0) {
                accumulated = res.nodes;
                addedCount = res.nodes.length;
              } else if (res.nodes.length > 0) {
                const seen = new Set<number>();
                for (let i = 0; i < accumulated.length; i++) seen.add(accumulated[i].id);
                const appended: TrackrNode[] = [];
                for (let i = 0; i < res.nodes.length; i++) {
                  const row = res.nodes[i];
                  if (!seen.has(row.id)) {
                    seen.add(row.id);
                    appended.push(row);
                  }
                }
                addedCount = appended.length;
                if (addedCount > 0) {
                  accumulated = [...accumulated, ...appended];
                }
              }
              offset += res.nodes.length;
              const nextHasMore =
                res.has_more && res.nodes.length > 0 && addedCount > 0 && accumulated.length < res.total;
              latestCombined = {
                total: res.total,
                offset: 0,
                limit: accumulated.length,
                has_more: nextHasMore,
                summary: res.summary,
                groups: res.groups,
                nodes: accumulated,
              };
              if (!deferCommit) {
                setServerQueryRes(latestCombined);
                setServerQueryFailed(false);
              }
              if (!nextHasMore) break;
            }
            if (seq !== serverQuerySeq) return;
            if (deferCommit && latestCombined) {
              setServerQueryRes(latestCombined);
              setServerQueryFailed(false);
            }
            setServerQueryLoading(false);
          } catch {
            if (seq !== serverQuerySeq) return;
            setServerQueryRes(null);
            setServerQueryFailed(true);
            setServerQueryLoading(false);
          }
        })();
      };

      if (delayMs > 0) {
        const timer = globalThis.setTimeout(run, delayMs);
        return () => globalThis.clearTimeout(timer);
      }
      run();
    },
  );

  const serverGroupStats = createMemo(() => {
    const map = new Map<string, CollectionQueryStats>();
    const res = serverQueryRes();
    if (!res) return map;
    for (const g of res.groups) map.set(g.value, g.stats);
    return map;
  });

  const mergedServerRows = createMemo(
    () => {
      const sq = serverQueryRes();
      if (!sq) return null;
      const localById = getNodeByIdMap(props.nodes);
      const merged = mergeServerRowsWithLocal(sq.nodes, localById);
      const tempRows = props.nodes.filter((n) => n.id < 0);
      return tempRows.length > 0 ? [...tempRows, ...merged] : merged;
    },
    { equals: (a, b) => a === b || (a !== null && b !== null && shallowArrayEqual(a, b)) },
  );

  const visibleNodes = createMemo(
    () => {
      // Short-circuit client-side filter + sort pipeline once server-side `/query` rows have arrived;
      // while the first server query is in flight, render a bounded local preview slice immediately
      // without blocking the main thread with a full 5k-row `sortByRules` pass.
      if (isServerQueryActive()) {
        const serverRows = mergedServerRows();
        if (serverRows !== null) return serverRows;
        const previewCap = Math.min(
          effectiveLimit() || SERVER_QUERY_DEFAULT_PAGE_SIZE,
          SERVER_QUERY_DEFAULT_PAGE_SIZE,
        );
        const cur = activeView();
        const q = searchQuery().trim().toLowerCase();
        const activeFilters = cur.filters.filter((f) => !f.disabled);
        if (activeFilters.length === 0 && !q) {
          return props.nodes.length <= previewCap ? props.nodes : props.nodes.slice(0, previewCap);
        }
        const needsPool = Boolean(q) || activeFilters.some((f) => fieldNeedsPool(f.field));
        const pool = needsPool ? poolNodes() : props.nodes;
        const cols = q ? allColumns() : [];
        const activeUsername = currentUser()?.username ?? "";
        const hostPage = props.hostNode ? { id: props.hostNode.id, title: props.hostNode.title } : null;
        const form = effectiveModelForm();
        const forms = props.formsByModel;
        const collectionNames = props.collectionNameByNodeId;
        const previewPlan =
          activeFilters.length > 0
            ? compileCollectionFilterPlan(activeFilters, {
                currentUsername: activeUsername,
                hostPage,
              })
            : null;
        const preview: TrackrNode[] = [];
        for (let i = 0; i < props.nodes.length && preview.length < previewCap; i++) {
          const n = props.nodes[i];
          if (
            previewPlan &&
            !matchesCompiledFilters(n, previewPlan, pool, form, forms, collectionNames)
          ) {
            continue;
          }
          if (q) {
            let hit = n.title.toLowerCase().includes(q) || getBodyLow(n).includes(q);
            if (!hit) {
              for (let c = 0; c < cols.length; c++) {
                const v = fieldValueOf(n, cols[c], pool, form, forms, collectionNames);
                if (v.toLowerCase().includes(q)) {
                  hit = true;
                  break;
                }
              }
            }
            if (!hit) continue;
          }
          preview.push(n);
        }
        return preview;
      }
      const cur = activeView();
      const q = searchQuery().trim().toLowerCase();
      const script = compiledActiveScript();
      const hasScript = script.ok && !script.empty;
      const rules = activeSorts();
      const effectiveRules: BaseSortRule[] =
        rules.length > 0 ? rules : [{ field: "title", dir: "asc" }];

      const needsPool =
        hasScript ||
        Boolean(q) ||
        cur.filters.some((f) => !f.disabled && fieldNeedsPool(f.field)) ||
        effectiveRules.some((r) => fieldNeedsPool(r.field));
      const pool = needsPool ? poolNodes() : props.nodes;
      const cols = q ? allColumns() : [];
      const activeUsername = currentUser()?.username ?? "";
      const hostPage = props.hostNode ? { id: props.hostNode.id, title: props.hostNode.title } : null;

      const form = effectiveModelForm();
      const forms = props.formsByModel;
      const collectionNames = props.collectionNameByNodeId;
      const filterPlan =
        cur.filters.length > 0
          ? compileCollectionFilterPlan(cur.filters, {
              currentUsername: activeUsername,
              hostPage,
            })
          : null;
      const filtered = props.nodes.filter((n) => {
        if (
          filterPlan &&
          !matchesCompiledFilters(n, filterPlan, pool, form, forms, collectionNames)
        ) {
          return false;
        }
        if (
          hasScript &&
          !script.test(n, {
            allNodes: pool,
            currentUser: activeUsername,
            hostNode: hostPage ?? undefined,
            resolveField: (nd, name) => resolveScriptField(nd, name, pool),
          })
        ) {
          return false;
        }
        if (!q) return true;
        if (n.title.toLowerCase().includes(q)) return true;
        if (getBodyLow(n).includes(q)) return true;
        for (const col of cols) {
          const v = fieldValueOf(n, col, pool, form, forms, collectionNames);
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
        return sortByManualOrder(filtered, cur.manualOrder);
      }

      return sortByRules(filtered, effectiveRules, (n, field) =>
        fieldValueOf(n, field, pool, form, forms, collectionNames),
      );
    },
    { equals: shallowArrayEqual },
  );

  const displayedNodes = createMemo(
    () => {
      const serverRows = mergedServerRows();
      if (serverRows !== null) return serverRows;
      const all = visibleNodes();
      const lim = effectiveLimit();
      if (lim <= 0 || all.length <= lim) return all;
      return all.slice(0, lim);
    },
    { equals: shallowArrayEqual },
  );

  const totalRowCount = createMemo(() => {
    const sq = serverQueryRes();
    if (sq) return sq.total;
    if (isServerQueryActive()) return props.nodes.length;
    return visibleNodes().length;
  });

  const activeVisibleRows = createMemo(
    () => (isServerQueryActive() ? displayedNodes() : visibleNodes()),
    { equals: shallowArrayEqual },
  );

  const remainingCount = () => {
    const sq = serverQueryRes();
    if (sq) return Math.max(0, sq.total - displayedNodes().length);
    if (isServerQueryActive()) return 0;
    return Math.max(0, visibleNodes().length - displayedNodes().length);
  };

  const activeRowGroupCol = createMemo(() => {
    const v = activeView() as ExtendedSavedBaseView;
    if (v.type !== "table" && v.type !== "list") return "";
    return (v.groupBy ?? "").trim();
  });

  const activeRowGroups = createMemo((): [string, TrackrNode[]][] | null => {
    const grpCol = activeRowGroupCol();
    if (!grpCol) return null;
    const v = activeView() as ExtendedSavedBaseView;
    const f = fieldByCol(grpCol);
    const rows = displayedNodes();
    const pool = fieldNeedsPool(grpCol) ? poolNodes() : rows;
    const form = effectiveModelForm();
    const bucket = isDateLikeColumn(grpCol, f) ? v.groupByDateBucket : undefined;
    return groupNodesByValue(
      rows,
      bucket && bucket !== "day" ? undefined : f?.choices,
      (n) => fieldValueOf(n, grpCol, pool, form, props.formsByModel, props.collectionNameByNodeId),
      bucket,
      {
        sortDir: v.groupSortDir ?? "manual",
        hideEmpty: v.groupHideEmpty !== false,
      },
    );
  });

  const { setTableEl, virtualTableWindow, virtualGroupedTableWindow } = createTableVirtualization({
    activeView,
    displayedNodes,
    focusedNodeId,
    activeRowGroups,
    collapsedGroups,
  });

  const isBoardView = createMemo(() => activeView().type === "board");

  const board = createMemo(() => {
    if (!isBoardView()) return EMPTY_BOARD;
    const v = activeView() as ExtendedSavedBaseView;
    const grpCol = (v.groupBy ?? "").trim();
    const form = effectiveModelForm();
    const defaultSelect = form?.fields.find((x) => x.widget === "select");
    const effectiveGroupKey = grpCol || defaultSelect?.name || "status";
    const f = fieldByCol(effectiveGroupKey);
    const rows = displayedNodes();
    const hasDynamicSource = Boolean(f && selectSourceCollectionIdOf(f));
    const needsPool = fieldNeedsPool(effectiveGroupKey) || hasDynamicSource;
    const pool = needsPool ? poolNodes() : rows;
    let res: {
      groupKey: string;
      choices: string[];
      isRelation: boolean;
      groupRawValues: Map<string, PropValue>;
      isEditableProp: boolean;
      columns: [string, TrackrNode[]][];
    };
    if (grpCol && isDateLikeColumn(grpCol, f) && v.groupByDateBucket && v.groupByDateBucket !== "day") {
      const columns = groupNodesByValue(
        rows,
        undefined,
        (n) => fieldValueOf(n, grpCol, pool, form, props.formsByModel, props.collectionNameByNodeId),
        v.groupByDateBucket,
      );
      res = {
        groupKey: grpCol,
        choices: columns.map(([name]) => name),
        isRelation: false,
        groupRawValues: new Map<string, PropValue>(),
        isEditableProp: false,
        columns,
      };
    } else {
      res = boardGrouping(
        rows,
        form,
        v.groupBy,
        pool,
        props.collectionNameByNodeId,
        hasDynamicSource ? props.allBlocks : undefined,
        props.formsByModel,
      );
    }

    let cols = res.columns;
    if (v.boardHideEmpty) {
      cols = cols.filter(([, list]) => list.length > 0);
    }
    if (Array.isArray(v.boardColOrder) && v.boardColOrder.length > 0) {
      const orderRank = new Map(v.boardColOrder.map((name, idx) => [name, idx]));
      cols = [...cols].sort(([a], [b]) => {
        const ra = orderRank.get(a);
        const rb = orderRank.get(b);
        if (ra !== undefined && rb !== undefined) return ra - rb;
        if (ra !== undefined) return -1;
        if (rb !== undefined) return 1;
        return 0;
      });
    }
    return { ...res, columns: cols };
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

  // Visual row order matching what is rendered on screen (respects activeRowGroups,
  // collapsedGroups, AND TableView sub-item hierarchy & expandedParents!).
  const navRows = createMemo(
    (): TrackrNode[] => {
      const v = activeView();
      const subField = v.type === "table" ? (v.tableSubItemField || "").trim() : "";
      const groups = activeRowGroups();
      if (!groups) {
        if (subField) {
          return buildTableSubItemTree(displayedNodes(), subField, expandedParents()).map((r) => r.node);
        }
        return displayedNodes();
      }
      const collapsed = collapsedGroups();
      const out: TrackrNode[] = [];
      for (const [label, list] of groups) {
        if (collapsed[label]) continue;
        if (subField) {
          for (const row of buildTableSubItemTree(list, subField, expandedParents())) {
            out.push(row.node);
          }
        } else {
          for (const n of list) out.push(n);
        }
      }
      return out;
    },
    { equals: shallowArrayEqual },
  );

  const activeHighlightRules = createMemo(
    () => activeView().highlightRules ?? EMPTY_HIGHLIGHT_RULES,
    { equals: shallowArrayEqual },
  );

  const highlightClassMap = createMemo(() => {
    const rules = activeHighlightRules();
    if (rules.length === 0) return EMPTY_HIGHLIGHT_MAP;
    const rows = displayedNodes();
    const needsPool = rules.some((r) => Boolean(r.field && fieldNeedsPool(r.field)));
    const all = needsPool ? poolNodes() : rows;
    const form = props.modelForm;
    const forms = props.formsByModel;
    const out = new Map<number, string>();
    for (const n of rows) {
      const c = matchHighlightColor(n, rules, all, form, forms);
      if (c) out.set(n.id, highlightClass(c));
    }
    return out;
  });

  function highlightClassFor(nodeId: number): string {
    return highlightClassMap().get(nodeId) ?? "";
  }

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
    calendarPeriodNodes,
    setCalendarPeriodNodes,
    setTableEl,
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
    leaveTick,
    setLeaveTick,
    searchQuery,
    setSearchQuery,
    selectedIds,
    setSelectedIds,
    lastSelectedRowId,
    setLastSelectedRowId,
    selectedIdSet,
    bulkPropCol,
    setBulkPropCol,
    bulkPropVal,
    setBulkPropVal,
    expandedParents,
    setExpandedParents,
    tableRangeSel,
    setTableRangeSel,
    importToast,
    setImportToast,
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
    viewsEditPinned,
    setViewsEditPinned,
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
    localFieldSpecs,
    localSpecByCol,
    effectiveModelForm,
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
    activeVisibleRows,
    totalRowCount,
    canUseServerQuery,
    isServerQueryActive,
    activePageLimit,
    supportsPageLimit,
    effectiveLimit,
    displayedNodes,
    remainingCount,
    serverQueryRes,
    serverQueryLoading,
    serverGroupStats,
    virtualTableWindow,
    virtualGroupedTableWindow,
    board,
    boardColNames,
    boardColMap,
    boardCardCols,
    activeRowGroups,
    navRows,
    highlightClassFor,
    hasRowActions: () => Boolean(props.onRunRowAction && (props.rowActions?.length ?? 0) > 0),
    rowActionsForItem: (node: TrackrNode) => {
      const actions = props.rowActions ?? [];
      if (actions.length === 0 || !props.onRunRowAction) return [];
      return rowActionsForNode(actions, node, {
        allNodes: poolNodes(),
        form: props.modelForm,
        formsByModel: props.formsByModel,
        collectionNameByNodeId: props.collectionNameByNodeId,
        currentUsername: currentUser()?.username ?? "",
      });
    },
    contextRowActionsForItem: (node: TrackrNode) => {
      const actions = props.contextRowActions ?? props.rowActions ?? [];
      if (actions.length === 0 || (!props.onRunRowAction && !props.onRunRowActionBulk)) return [];
      return rowActionsForNode(actions, node, {
        allNodes: poolNodes(),
        form: props.modelForm,
        formsByModel: props.formsByModel,
        collectionNameByNodeId: props.collectionNameByNodeId,
        currentUsername: currentUser()?.username ?? "",
      });
    },
    /** Rows evaluated for collection status labels (currently viewed period on Calendar, else active rows). */
    labelEvalRows: () => {
      if (activeView().type === "calendar") {
        const period = calendarPeriodNodes();
        if (period !== null) return period;
      }
      return activeVisibleRows();
    },
    activeLabels: createMemo(() => {
      const specs = props.collectionLabels ?? [];
      if (specs.length === 0) return [];
      const rows = activeView().type === "calendar" && calendarPeriodNodes() !== null
        ? calendarPeriodNodes()!
        : activeVisibleRows();
      return activeCollectionLabels(specs, rows, {
        allNodes: poolNodes(),
        form: props.modelForm,
        formsByModel: props.formsByModel,
        collectionNameByNodeId: props.collectionNameByNodeId,
        currentUsername: currentUser()?.username ?? "",
      });
    }),
  };
}

export type CollectionState = ReturnType<typeof createCollectionState>;
