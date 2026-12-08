import {
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  Loading,
  onSettled,
  Show,
  type Element as SolidElement,
} from "solid-js";
import {
  choiceColorsOf,
  effectiveSortsOf,
  formatDateRangeDisplay,
  formatMultiValue,
  formulaExprOf,
  getNodeByIdMap,
  isComputedField,
  isInternalPropKey,
  isMultiSelectField,
  multiSelectChoicesOf,
  notionColorForValue,
  parseMultiValue,
  relationCandidates,
  relationTargetOf,
  resolveRelationNode,
  rollupSpecOf,
  type BaseSortRule,
  type CollectionFieldSpec,
  type CollectionItemTemplate,
  type ColumnSummaryAgg,
  type FormField,
  type ModelForm,
  type NotionColor,
  type PropValue,
  type SavedBaseView,
  type TimelineZoom,
  type TrackrNode,
} from "./api";
const CalendarView = lazy(() => import("./CalendarView"), { export: "CalendarView" });
const ChartView = lazy(() => import("./ChartView"), { export: "ChartView" });
const TimelineView = lazy(() => import("./TimelineView"), { export: "TimelineView" });
const TrackerView = lazy(() => import("./TrackerView"), { export: "TrackerView" });
import {
  exportNodesToCsv,
  parseCsvForCollection,
  parseMarkdownWithFrontmatter,
  triggerTextDownload,
} from "./vaultTransfer";
import { hasActiveTextSelection, hasOpenOverlayBackdrop, isTypingTarget } from "./shortcuts";
import {
  boardGrouping,
  collectColumns,
  fieldValueOf,
  iconForViewType,
  isStatusLikeCol,
  matchesFilters,
  parseHttpUrl,
  propTypeIcon,
} from "./collectionEngine";
import { InlineDateRangeEditor, InlineSelectEditor, InlineTextEditor } from "./InlineCellEditors";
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
import { createKeySelector, shallowArrayEqual } from "./reactive";
import { clearNodeDrag, startNodeDrag } from "./dragTransfer";
import {
  compileFilterScript,
  evaluateComputedField,
  type ComputedResult,
} from "./formulas";
import type { OpenDisplayMode } from "./NodePageView";
import { hasWikilinks, WikilinkText } from "./WikilinkText";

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

const NATURAL_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export function CollectionViews(props: CollectionProps) {
  let rootRef: HTMLDivElement | undefined;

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

  function beginItemDrag(n: TrackrNode, e: DragEvent) {
    const sel = selectedIdSet();
    const ids = sel.has(n.id) && sel.size > 1 ? Array.from(sel) : [n.id];
    startNodeDrag(e, {
      nodeIds: ids,
      sourceBlockId: props.sourceBlockId ?? null,
      label: ids.length > 1 ? `${ids.length} items` : n.title || "Untitled",
    });
  }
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
  let quickAddInputEl: HTMLInputElement | undefined;
  let searchInputEl: HTMLInputElement | undefined;
  let loadMoreBarEl: HTMLDivElement | undefined;
  let pendingVimG = 0;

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
    const btn = loadMoreBarEl?.querySelector("button");
    if (!(btn instanceof HTMLElement)) return false;
    setFocusedNodeId(null);
    btn.focus({ preventScroll: true });
    btn.scrollIntoView({ block: "nearest" });
    return true;
  }

  function refocusCollection() {
    const doFocus = () => {
      if (rootRef && !document.querySelector(".modal-backdrop, .peek-backdrop")) {
        rootRef.focus({ preventScroll: true });
      }
    };
    queueMicrotask(doFocus);
    requestAnimationFrame(() => {
      if (
        rootRef &&
        !rootRef.contains(document.activeElement) &&
        !document.querySelector(".modal-backdrop, .peek-backdrop")
      ) {
        rootRef.focus({ preventScroll: true });
      }
    });
  }

  function focusItemId(id: number | null, colIdx?: number) {
    setFocusedNodeId(id);
    if (colIdx !== undefined) setFocusedColIdx(Math.max(0, colIdx));
    if (id !== null) {
      queueMicrotask(() => {
        if (
          rootRef &&
          (!rootRef.contains(document.activeElement) ||
            (document.activeElement instanceof HTMLElement &&
              Boolean(document.activeElement.closest(".base-load-more-bar"))))
        ) {
          rootRef.focus({ preventScroll: true });
        }
        const c = Math.max(0, colIdx ?? focusedColIdx());
        const cellEl = rootRef?.querySelector(`[data-item-id="${id}"] [data-col-idx="${c}"]`);
        const el = cellEl ?? rootRef?.querySelector(`[data-item-id="${id}"]`);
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
      rootRef?.querySelectorAll(".cards-view .base-card[data-item-id]") ?? [],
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
    if (col === "container") {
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
    if (f?.widget === "checkbox" || typeof raw === "boolean") {
      props.onQuickPropChange(node, col, !Boolean(raw));
      return;
    }
    const anchor = rootRef?.querySelector(
      `[data-item-id="${node.id}"] [data-col-idx="${colIdx}"]`,
    );
    openCellEditor(node, col, anchor instanceof HTMLElement ? anchor : undefined);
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
        if (colEntry && colEntry[0] !== "Uncategorized") {
          overrides = { [board().groupKey]: colEntry[0] };
        }
      }
    }
    const created = await props.onPasteNodes(overrides);
    if (created.length > 0 && activeView().type !== "calendar") {
      focusItemId(created[0].id);
    }
  }

  function inferInitialPropsFromView(groupOverride?: string): Record<string, PropValue> {
    const out: Record<string, PropValue> = {};
    const now = new Date();
    const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
    const todayIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

    // 1. Model / collection field defaults
    for (const f of props.modelForm?.fields ?? []) {
      if (isComputedField(f)) continue;
      if (f.widget === "checkbox" && f.default === "true") {
        out[f.name] = true;
      } else if (f.default && f.default.trim()) {
        out[f.name] =
          f.widget === "date" && f.default.trim().toLowerCase() === "today"
            ? todayIso
            : f.widget === "number" && !Number.isNaN(Number(f.default))
              ? Number(f.default)
              : f.default;
      }
    }

    // 2. Active view filters (so new items automatically match the view you're adding them in!)
    for (const flt of activeView().filters ?? []) {
      if (flt.disabled || !flt.field || flt.field === "title" || flt.field === "kind") continue;
      const fld = fieldByCol(flt.field);
      if (fld && isComputedField(fld)) continue;
      if (flt.op === "is" && flt.value.trim()) {
        if (fld?.widget === "checkbox") {
          out[flt.field] = flt.value.trim().toLowerCase() === "true";
        } else if (fld?.widget === "number" && !Number.isNaN(Number(flt.value))) {
          out[flt.field] = Number(flt.value);
        } else {
          out[flt.field] = flt.value;
        }
      }
    }

    // 3. Active group (either explicit groupOverride from "+" button or currently focused row's group)
    const grpKey = activeView().groupBy;
    if (grpKey) {
      const grpFld = fieldByCol(grpKey);
      if (!grpFld || !isComputedField(grpFld)) {
        let gVal = groupOverride;
        if (gVal === undefined && focusedNodeId() !== null) {
          const curNode = visibleNodes().find((n) => n.id === focusedNodeId());
          if (curNode) {
            const raw = curNode.props[grpKey];
            if (raw !== undefined && raw !== null && raw !== "") {
              gVal = String(raw);
            }
          }
        }
        if (gVal && gVal !== "Unassigned" && gVal !== "(Empty)") {
          out[grpKey] =
            grpFld?.widget === "number" && !Number.isNaN(Number(gVal)) ? Number(gVal) : gVal;
        }
      }
    }

    // 4. Focused calendar date
    if (activeView().type === "calendar") {
      const iso = calendarFocusedDate();
      const df = activeView().dateField || defaultDateField();
      if (iso && df !== "updated_at") {
        out[df] = iso;
      }
    }

    return out;
  }

  function triggerToolbarAddNew(extra?: Record<string, PropValue>) {
    const inferred = { ...inferInitialPropsFromView(), ...(extra ?? {}) };
    props.onAddNew?.(Object.keys(inferred).length > 0 ? inferred : undefined);
  }

  function openTableQuickAdd(groupOverride?: string) {
    setQuickAddProps(inferInitialPropsFromView(groupOverride));
    setQuickAddExpanded(true);
    queueMicrotask(() => {
      if (quickAddInputEl) {
        quickAddInputEl.scrollIntoView({ block: "nearest" });
        quickAddInputEl.focus();
      }
    });
  }

  function triggerQuickAddFocus() {
    if (activeView().type === "board") {
      const cols = board().columns;
      if (cols.length === 0) {
        triggerToolbarAddNew();
        return;
      }
      const curId = focusedNodeId();
      const targetCol =
        (curId !== null
          ? cols.find(([, items]) => items.some((x) => x.id === curId))?.[0]
          : undefined) ?? cols[0][0];
      setQuickAddCol(targetCol);
      return;
    }
    if (activeView().type === "table" && props.onQuickCreate) {
      openTableQuickAdd();
      return;
    }
    if (quickAddInputEl) {
      setQuickAddProps(inferInitialPropsFromView());
      quickAddInputEl.scrollIntoView({ block: "nearest" });
      quickAddInputEl.focus();
      return;
    }
    triggerToolbarAddNew();
  }

  function openNodeWithEvent(node: TrackrNode, e?: MouseEvent) {
    if (e && (e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
      e.preventDefault();
      props.onOpenNodeNewTab(node);
      return;
    }
    props.onOpenNode(node);
  }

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

  function toggleSelectRow(id: number) {
    const cur = selectedIds();
    setSelectedIds(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  }

  function moveColumnOrder(col: string, dir: -1 | 1) {
    const order = [...allColumns()];
    const idx = order.indexOf(col);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= order.length) return;
    const [item] = order.splice(idx, 1);
    order.splice(target, 0, item);
    patchActiveView({ colOrder: order });
  }

  function moveVisibleColumnOrder(col: string, dir: -1 | 1): boolean {
    const vis = visibleColumns();
    const vIdx = vis.indexOf(col);
    const vTarget = vIdx + dir;
    if (vIdx < 0 || vTarget < 0 || vTarget >= vis.length) return false;
    const neighborCol = vis[vTarget];
    const order = [...allColumns()];
    const fromIdx = order.indexOf(col);
    const toIdx = order.indexOf(neighborCol);
    if (fromIdx < 0 || toIdx < 0) return false;
    const [item] = order.splice(fromIdx, 1);
    order.splice(toIdx, 0, item);
    patchActiveView({ colOrder: order });
    return true;
  }

  function reorderColumnDrop(sourceCol: string, targetCol: string) {
    if (!sourceCol || !targetCol || sourceCol === targetCol) return;
    const order = [...allColumns()];
    const fromIdx = order.indexOf(sourceCol);
    const toIdx = order.indexOf(targetCol);
    if (fromIdx < 0 || toIdx < 0) return;
    const [item] = order.splice(fromIdx, 1);
    order.splice(toIdx, 0, item);
    patchActiveView({ colOrder: order });
  }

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

  function navigateFromCell(node: TrackrNode, col: string, dir: "next" | "prev" | "down") {
    const rows = navRows();
    const cols = visibleColumns().filter((c) => {
      if (c === "container") return false;
      const fld = fieldByCol(c);
      if (fld && (isComputedField(fld) || fld.widget === "checkbox")) return false;
      return true;
    });
    const rowIdx = rows.findIndex((r) => r.id === node.id);
    if (rowIdx < 0) return;

    if (dir === "down") {
      const nextRow = rows[rowIdx + 1];
      if (!nextRow) return;
      if (col === "__title__") {
        setRenamingNode(nextRow.id);
      } else {
        setEditingCell({ nodeId: nextRow.id, col });
      }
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
    const targetCol = slots[nextSlot];
    setFocusedNodeId(targetRow.id);
    if (targetCol === "__title__") {
      setFocusedColIdx(0);
      setEditingCell(null);
      setRenamingNode(targetRow.id);
    } else {
      const colVisualIdx = visibleColumns().indexOf(targetCol) + 1;
      if (colVisualIdx > 0) setFocusedColIdx(colVisualIdx);
      setRenamingNode(null);
      setEditingCell({ nodeId: targetRow.id, col: targetCol });
    }
  }

  function existingChoicesListForCol(col: string): string[] {
    const vals = new Set<string>();
    for (const n of props.nodes) {
      const raw = n.props[col];
      if (raw === undefined || raw === null) continue;
      for (const part of String(raw).split(",")) {
        const clean = part.trim();
        if (clean) vals.add(clean);
      }
    }
    return Array.from(vals).slice(0, 16);
  }

  function currentOptionsForCol(col: string): {
    type: "select" | "multiselect";
    choices: string[];
    colors: Record<string, NotionColor>;
  } {
    const fld = fieldByCol(col);
    const isMulti = Boolean(fld && isMultiSelectField(fld));
    const defined = isMulti && fld ? multiSelectChoicesOf(fld) : (fld?.choices ?? []);
    const colors = fld ? choiceColorsOf(fld) : {};
    const seen = new Set<string>(defined);
    const merged = [...defined];
    for (const extra of existingChoicesListForCol(col)) {
      if (!seen.has(extra)) {
        seen.add(extra);
        merged.push(extra);
      }
    }
    return { type: isMulti ? "multiselect" : "select", choices: merged, colors };
  }

  function mutateSelectOptions(
    col: string,
    updater: (cur: {
      type: "select" | "multiselect";
      choices: string[];
      colors: Record<string, NotionColor>;
    }) => {
      choices: string[];
      colors: Record<string, NotionColor>;
      choiceRenames?: Record<string, string>;
    },
  ) {
    if (!props.onSaveFieldSpec || isSharedModelField(col)) return;
    const fld = fieldByCol(col);
    const cur = currentOptionsForCol(col);
    const next = updater(cur);
    let nextDefault = (fld?.default ?? "").trim();
    if (nextDefault) {
      const renameMap = new Map(Object.entries(next.choiceRenames ?? {}));
      if (cur.type === "multiselect") {
        nextDefault = parseMultiValue(nextDefault)
          .map((v) => renameMap.get(v) ?? v)
          .filter((v) => next.choices.includes(v))
          .join(", ");
      } else {
        const mapped = renameMap.get(nextDefault) ?? nextDefault;
        nextDefault = next.choices.includes(mapped) ? mapped : "";
      }
    }
    props.onSaveFieldSpec(
      {
        name: col,
        type: cur.type,
        choices: next.choices,
        choiceColors: next.colors,
        ...(nextDefault ? { defaultValue: nextDefault } : {}),
      },
      col,
      next.choiceRenames,
    );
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
      rootRef?.querySelector(".add-prop-trigger") ??
      rootRef?.querySelector(".base-header-right") ??
      rootRef;
    if (anchor instanceof HTMLElement) {
      openAddPropPopover(anchor);
    }
  }

  function isSharedModelField(col: string): boolean {
    if (!props.sharedModelName || !props.formsByModel) return false;
    return Boolean(props.formsByModel[props.sharedModelName]?.fields.some((f) => f.name === col));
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
    if (rootRef && !rootRef.contains(e.target as Node)) {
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
        setOpenMenu(null);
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
    const root = rootRef;
    root?.addEventListener("trackr:collection-focus-edge", onFocusEdge);
    root?.addEventListener("trackr:collection-add", onAddRequest);
    return () => {
      root?.removeEventListener("trackr:collection-focus-edge", onFocusEdge);
      root?.removeEventListener("trackr:collection-add", onAddRequest);
    };
  });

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

  function patchViewById(id: string, patch: Partial<SavedBaseView>) {
    const next = viewsList().map((v) => (v.id === id ? { ...v, ...patch } : v));
    props.onChangeViews(next, activeView().id);
  }

  function patchActiveView(patch: Partial<SavedBaseView>) {
    patchViewById(activeView().id, patch);
  }

  function moveViewOrder(id: string, dir: -1 | 1) {
    const list = [...viewsList()];
    const idx = list.findIndex((v) => v.id === id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= list.length) return;
    const [item] = list.splice(idx, 1);
    list.splice(target, 0, item);
    props.onChangeViews(list, activeView().id);
  }

  function removeFilter(id: string) {
    const cur = activeView();
    patchActiveView({ filters: cur.filters.filter((f) => f.id !== id) });
  }

  function sortFieldLabel(field: string): string {
    if (field === "title") return "Name";
    if (field === "updated_at") return "Updated";
    return field;
  }

  function focusSortKey(key: string) {
    setSortFocusKey(key);
    const applyFocus = () => {
      if (openMenu() !== "sort") return;
      const pop = rootRef?.querySelector(".sort-popover");
      if (!(pop instanceof HTMLElement)) return;
      const items = Array.from(pop.querySelectorAll<HTMLElement>("[data-sort-key]"));
      const target =
        items.find((el) => el.dataset.sortKey === key) ??
        items[0];
      if (target) {
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "nearest", behavior: "instant" });
      }
    };
    queueMicrotask(applyFocus);
    requestAnimationFrame(applyFocus);
  }

  function applySorts(nextRules: BaseSortRule[], nextFocusKey?: string) {
    const cleaned: BaseSortRule[] =
      nextRules.length > 0 ? nextRules : [{ field: "title", dir: "asc" }];
    patchActiveView({
      sorts: cleaned,
      sortField: cleaned[0].field,
      sortDir: cleaned[0].dir,
    });
    if (nextFocusKey) focusSortKey(nextFocusKey);
  }

  function toggleSortRuleDir(field: string) {
    const rules = activeSorts();
    const idx = rules.findIndex((r) => r.field === field);
    if (idx < 0) return;
    const next = rules.map((r, i) =>
      i === idx ? { ...r, dir: r.dir === "asc" ? ("desc" as const) : ("asc" as const) } : r,
    );
    applySorts(next, `rule:${field}`);
  }

  function addNestedSort(field: string, dir: "asc" | "desc" = "asc") {
    const rules = activeSorts();
    const existing = rules.find((r) => r.field === field);
    if (existing) {
      toggleSortRuleDir(field);
      return;
    }
    applySorts([...rules, { field, dir }], `rule:${field}`);
  }

  function setPrimarySort(field: string, dir: "asc" | "desc" = "asc") {
    applySorts([{ field, dir }], `rule:${field}`);
  }

  function moveSortRule(field: string, delta: -1 | 1) {
    const rules = [...activeSorts()];
    const idx = rules.findIndex((r) => r.field === field);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= rules.length) return;
    const [moved] = rules.splice(idx, 1);
    rules.splice(target, 0, moved);
    applySorts(rules, `rule:${field}`);
  }

  function removeSortRule(field: string) {
    const rules = activeSorts();
    const idx = rules.findIndex((r) => r.field === field);
    if (idx < 0) return;
    const remaining = rules.filter((r) => r.field !== field);
    const nextRules: BaseSortRule[] =
      remaining.length > 0 ? remaining : [{ field: "title", dir: "asc" }];
    const nextFocus =
      remaining.length > 0
        ? `rule:${remaining[Math.min(idx, remaining.length - 1)].field}`
        : `add:${field}`;
    applySorts(nextRules, nextFocus);
  }

  function resetSorts() {
    applySorts([{ field: "title", dir: "asc" }], "rule:title");
  }

  function toggleColumn(col: string) {
    const cur = activeView();
    const hidden = new Set(cur.hiddenCols ?? []);
    if (hidden.has(col)) hidden.delete(col);
    else hidden.add(col);
    patchActiveView({ hiddenCols: Array.from(hidden) });
  }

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

  function toggleMenu(menu: "views" | "filter" | "sort" | "group" | "properties" | "limit") {
    if (openMenu() === menu) {
      setOpenMenu(null);
    } else {
      if (menu === "filter") {
        const goScript = activeFilterScriptText().length > 0 && activeView().filters.length === 0;
        if (goScript) {
          setFilterTab("script");
        }
        const focusFilterInput = () => {
          if (openMenu() !== "filter") return;
          const el = rootRef?.querySelector<HTMLElement>(
            ".filter-popover input, .filter-popover textarea, .filter-popover select",
          );
          el?.focus();
        };
        queueMicrotask(focusFilterInput);
        requestAnimationFrame(focusFilterInput);
      }
      setOpenMenu(menu);
      if (menu === "sort") {
        const firstField = activeSorts()[0]?.field ?? "title";
        focusSortKey(`rule:${firstField}`);
      }
    }
  }

  function commitInlineCell(node: TrackrNode, col: string, rawVal: string) {
    setEditingCell(null);
    refocusCollection();
    if (!props.onQuickPropChange) return;
    const f = fieldByCol(col);
    const trimmed = rawVal.trim();
    const prev = node.props[col];
    if (f && relationTargetOf(f)) {
      const idNum = Number(trimmed);
      if (!Number.isFinite(idNum) || idNum <= 0) return;
      if (Number(prev) === idNum) return;
      props.onQuickPropChange(node, col, idNum);
      return;
    }
    if (f?.widget === "number") {
      if (trimmed === "") {
        if (prev === undefined || prev === "") return;
        props.onQuickPropChange(node, col, "");
        return;
      }
      const num = Number(trimmed);
      const finalVal: PropValue = Number.isNaN(num) ? trimmed : num;
      if (prev === finalVal) return;
      props.onQuickPropChange(node, col, finalVal);
      return;
    }
    if (String(prev ?? "") === trimmed) return;
    props.onQuickPropChange(node, col, trimmed);
  }

  function commitInlineRename(node: TrackrNode, draft: string) {
    setRenamingNode(null);
    refocusCollection();
    const clean = draft.trim();
    if (!clean || clean === node.title) return;
    props.onQuickRename?.(node, clean);
  }

  async function submitQuickAdd(ev?: SubmitEvent) {
    ev?.preventDefault();
    const t = quickAddText().trim();
    if (!t || !props.onQuickCreate) return;
    const baseProps = quickAddExpanded() ? quickAddProps() : inferInitialPropsFromView();
    const cleanedProps: Record<string, PropValue> = {};
    for (const [k, v] of Object.entries(baseProps)) {
      if (v === undefined || v === null || v === "") continue;
      const fld = fieldByCol(k);
      if (fld?.widget === "number") {
        const num = Number(v);
        if (!Number.isNaN(num)) cleanedProps[k] = num;
      } else {
        cleanedProps[k] = v;
      }
    }
    setQuickAddText("");
    await props.onQuickCreate(
      t,
      Object.keys(cleanedProps).length > 0 ? cleanedProps : undefined,
    );
    queueMicrotask(() => quickAddInputEl?.focus());
  }

  function handleQuickAddKeyDown(
    e: KeyboardEvent & { currentTarget: HTMLInputElement | HTMLSelectElement },
  ) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setQuickAddExpanded(false);
      e.currentTarget.blur();
      refocusCollection();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      void submitQuickAdd();
      return;
    }
    if (
      e.key === "ArrowUp" &&
      e.currentTarget instanceof HTMLInputElement &&
      e.currentTarget === quickAddInputEl &&
      !e.currentTarget.value
    ) {
      e.preventDefault();
      e.stopPropagation();
      setQuickAddExpanded(false);
      e.currentTarget.blur();
      const rows = navRows();
      if (rows.length > 0) {
        focusItemId(rows[rows.length - 1].id, 0);
      } else {
        refocusCollection();
      }
    }
  }

  async function handleQuickAddPaste(e: ClipboardEvent) {
    if (!props.onQuickCreate) return;
    const raw = e.clipboardData?.getData("text/plain") ?? "";
    if (!raw.includes("\n")) return;
    const lines = raw
      .split(/\r?\n/)
      .map((line) =>
        line
          .trim()
          .replace(/^[-*•]\s*(\[[ xX]\]\s*)?/, "")
          .replace(/^\d+[.)]\s+/, "")
          .trim(),
      )
      .filter(Boolean);
    if (lines.length < 2) return;
    e.preventDefault();
    setQuickAddText("");
    for (const line of lines.slice(0, 50)) {
      await props.onQuickCreate(line);
    }
  }

  function toggleFilterEnabled(id: string) {
    patchActiveView({
      filters: activeView().filters.map((f) =>
        f.id === id ? { ...f, disabled: !f.disabled } : f,
      ),
    });
  }

  function toggleFilterPinned(id: string) {
    patchActiveView({
      filters: activeView().filters.map((f) =>
        f.id === id ? { ...f, pinned: !f.pinned } : f,
      ),
    });
  }

  function reorderRowDrop(srcId: number, targetId: number) {
    if (srcId === targetId) return;
    const curIds = visibleNodes().map((n) => n.id);
    const filtered = curIds.filter((id) => id !== srcId);
    const tIdx = filtered.indexOf(targetId);
    if (tIdx < 0) return;
    filtered.splice(tIdx, 0, srcId);
    patchActiveView({ sortField: "manual", manualOrder: filtered });
  }

  function setColSummary(col: string, agg: ColumnSummaryAgg) {
    const next = { ...(activeView().colSummaries ?? {}) };
    if (agg === "none") delete next[col];
    else next[col] = agg;
    patchActiveView({ colSummaries: next });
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
        searchInputEl?.focus();
        searchInputEl?.select();
      });
      return;
    }

    // Ctrl/⌘+S -> Open/toggle Sort menu (prevents browser Save Page!)
    if (mod && !e.altKey && !e.shiftKey && low === "s") {
      e.preventDefault();
      e.stopPropagation();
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
      if (!mod && props.onExpandCollection) {
        e.preventDefault();
        e.stopPropagation();
        props.onExpandCollection();
        return;
      }
      if (mod && props.onExpandCollection) {
        e.preventDefault();
        e.stopPropagation();
        props.onExpandCollection();
        return;
      }
    }

    const vType = activeView().type;

    // Ctrl/⌘+Enter -> open focused item across Table, List, Cards, Board!
    if (mod && e.key === "Enter" && !e.shiftKey && !e.altKey) {
      if (
        vType === "calendar" ||
        vType === "timeline" ||
        vType === "tracker" ||
        vType === "chart"
      ) {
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

    if (mod) return;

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

    // Add property shortcut: p · Properties visibility menu: Shift+P
    if (!e.altKey && low === "p") {
      if (e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        toggleMenu("properties");
        return;
      }
      if (props.onSaveFieldSpec || props.onAddProperty) {
        e.preventDefault();
        e.stopPropagation();
        openAddPropFromKeyboard();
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
      const col = visibleColumns()[focusedColIdx() - 1];
      if (col && col !== "container") {
        const anchor =
          rootRef?.querySelector(`th[data-col-name="${col}"]`) ??
          rootRef?.querySelector(
            `[data-item-id="${focusedNodeId()}"] [data-col-idx="${focusedColIdx()}"]`,
          ) ??
          rootRef;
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
        searchInputEl?.focus();
        searchInputEl?.select();
      });
      return;
    }
    if (!e.altKey && e.shiftKey && low === "f") {
      e.preventDefault();
      e.stopPropagation();
      toggleMenu("filter");
      return;
    }

    // Sort menu shortcut: s
    if (!e.altKey && !e.shiftKey && low === "s") {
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
        if (extraShown() > 0 && visibleNodes().length > activePageLimit()) {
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

    // Cycle views shortcut: v (forward) / Shift+V (backward)
    if (!e.altKey && low === "v") {
      const vs = viewsList();
      if (vs.length > 1) {
        e.preventDefault();
        e.stopPropagation();
        const curIdx = vs.findIndex((v) => v.id === activeView().id);
        const step = e.shiftKey ? -1 : 1;
        const next = vs[(curIdx + step + vs.length) % vs.length];
        if (next) props.onChangeViews(vs, next.id);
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
      if (selectedIds().length > 0) {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIds([]);
        refocusCollection();
        return;
      }
      if (
        vType === "calendar" &&
        rootRef?.querySelector(
          ".calendar-view[data-cal-focus='event'], .calendar-view[data-cal-focus='day']",
        )
      ) {
        return;
      }
      const activeInRoot =
        Boolean(rootRef) &&
        document.activeElement instanceof HTMLElement &&
        rootRef!.contains(document.activeElement);
      if (focusedNodeId() !== null || activeInRoot) {
        e.preventDefault();
        e.stopPropagation();
        setFocusedNodeId(null);
        setFocusedColIdx(0);
        if (rootRef?.closest(".cm-embed-slot")) {
          rootRef.dispatchEvent(new CustomEvent("trackr:collection-exit-escape", { bubbles: true }));
          return;
        }
        if (activeInRoot && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        rootRef?.blur();
        return;
      }
    }

    // Specialized views (Calendar / Timeline / Tracker / Chart) handle their own rich 2D navigation
    if (
      vType === "calendar" ||
      vType === "timeline" ||
      vType === "tracker" ||
      vType === "chart"
    ) {
      return;
    }

    const rows = navRows();
    if (rows.length === 0) {
      if ((e.key === "ArrowUp" || low === "k") && props.onExitUp) {
        e.preventDefault();
        e.stopPropagation();
        setFocusedNodeId(null);
        rootRef?.blur();
        props.onExitUp();
      } else if ((e.key === "ArrowDown" || low === "j") && props.onExitDown) {
        e.preventDefault();
        e.stopPropagation();
        setFocusedNodeId(null);
        rootRef?.blur();
        props.onExitDown();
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

      if (e.altKey && focused && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        const nextColIdx = cIdx + (e.key === "ArrowLeft" ? -1 : 1);
        if (
          nextColIdx >= 0 &&
          nextColIdx < cols.length &&
          props.onQuickPropChange &&
          board().isEditableProp
        ) {
          e.preventDefault();
          e.stopPropagation();
          const destColName = cols[nextColIdx][0];
          props.onQuickPropChange(
            focused,
            board().groupKey,
            destColName === "Uncategorized" ? "" : destColName,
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
          if (first) focusItemId(first.id);
        } else {
          const items = cols[cIdx][1];
          if (rIdx >= items.length - 1 && props.onExitDown) {
            setFocusedNodeId(null);
            rootRef?.blur();
            props.onExitDown();
            return;
          }
          const next = items[Math.min(rIdx + 1, items.length - 1)];
          if (next) focusItemId(next.id);
        }
        return;
      }
      if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        e.stopPropagation();
        if (cIdx < 0) {
          if (props.onExitUp) {
            setFocusedNodeId(null);
            rootRef?.blur();
            props.onExitUp();
            return;
          }
          const first = cols.find(([, items]) => items.length > 0)?.[1][0];
          if (first) focusItemId(first.id);
        } else {
          if (rIdx <= 0 && props.onExitUp) {
            setFocusedNodeId(null);
            rootRef?.blur();
            props.onExitUp();
            return;
          }
          const items = cols[cIdx][1];
          const prev = items[Math.max(rIdx - 1, 0)];
          if (prev) focusItemId(prev.id);
        }
        return;
      }
      if (e.key === "ArrowRight" || low === "l") {
        e.preventDefault();
        e.stopPropagation();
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
        toggleSelectRow(focused.id);
      } else if (e.key === "Delete" && props.onDeleteNode) {
        e.preventDefault();
        e.stopPropagation();
        props.onDeleteNode(focused);
        setFocusedNodeId(null);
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
      const col = visibleColumns()[focusedColIdx() - 1];
      const dir: -1 | 1 = low === "h" || e.key === "ArrowLeft" ? -1 : 1;
      if (col && moveVisibleColumnOrder(col, dir)) {
        e.preventDefault();
        e.stopPropagation();
        focusItemId(focusedNodeId(), focusedColIdx() + dir);
      }
      return;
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
        if (curIdx >= 0 && curIdx + colsPerRow >= rows.length) {
          if (remainingCount() > 0 && focusLoadMoreBar()) return;
          if (props.onExitDown) {
            setFocusedNodeId(null);
            rootRef?.blur();
            props.onExitDown();
            return;
          }
        }
        const nextIdx = curIdx < 0 ? 0 : Math.min(curIdx + colsPerRow, rows.length - 1);
        const next = rows[nextIdx];
        if (next) focusItemId(next.id, 0);
        return;
      }
      if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        e.stopPropagation();
        const colsPerRow = measureCardsPerRow();
        if ((curIdx <= 0 || curIdx < colsPerRow) && props.onExitUp) {
          setFocusedNodeId(null);
          rootRef?.blur();
          props.onExitUp();
          return;
        }
        const prevIdx = curIdx < 0 ? 0 : Math.max(curIdx - colsPerRow, 0);
        const prev = rows[prevIdx];
        if (prev) focusItemId(prev.id, 0);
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
      const maxCol = visibleColumns().length;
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
        if (curIdx >= rows.length - 1) {
          if (remainingCount() > 0 && focusLoadMoreBar()) return;
          if (props.onExitDown) {
            setFocusedNodeId(null);
            rootRef?.blur();
            props.onExitDown();
            return;
          }
        }
        const next = rows[curIdx < 0 ? 0 : Math.min(curIdx + 1, rows.length - 1)];
        if (next) focusItemId(next.id, clampedCol);
        return;
      }
      if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        e.stopPropagation();
        if (curIdx <= 0 && props.onExitUp) {
          setFocusedNodeId(null);
          rootRef?.blur();
          props.onExitUp();
          return;
        }
        const prev = rows[curIdx <= 0 ? 0 : curIdx - 1];
        if (prev) focusItemId(prev.id, clampedCol);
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
        const col = visibleColumns()[focusedColIdx() - 1];
        if (col && col !== "container" && !isSharedModelField(col)) {
          e.preventDefault();
          e.stopPropagation();
          props.onDeleteProperty(col);
          setFocusedColIdx(Math.max(0, focusedColIdx() - 1));
          return;
        }
      }
      if (!e.shiftKey && props.onDeleteNode) {
        e.preventDefault();
        e.stopPropagation();
        const fallback = rows[curIdx + 1]?.id ?? rows[curIdx - 1]?.id ?? null;
        props.onDeleteNode(focused);
        setFocusedNodeId(fallback);
      }
    }
  }

  function handleWindowCollectionKey(e: KeyboardEvent) {
    if (!props.keyboardActive) return;
    if (rootRef && rootRef.contains(e.target as Node | null)) return;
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

  async function quickCreateInBoardCol(colName: string, title: string) {
    if (!title || !props.onQuickCreate) return;
    const initProps: Record<string, PropValue> = {};
    if (board().isEditableProp && colName !== "Unassigned") {
      initProps[board().groupKey] = colName;
    }
    await props.onQuickCreate(title, initProps);
  }

  // Reusable inline title (with Notion-style Open ↗ pill in Table view + hover rename & delete!)
  function renderEditableTitle(node: TrackrNode, tableMode = false) {
    const isRenaming = () => isRowRenaming(node.id);
    return (
      <Show
        when={!isRenaming()}
        fallback={
          <InlineTextEditor
            initialValue={node.title}
            minWidth="120px"
            onCommit={(val) => commitInlineRename(node, val)}
            onCancel={() => {
              setRenamingNode(null);
              refocusCollection();
            }}
            onOpenItem={() => props.onOpenNode(node)}
            onNavigate={
              tableMode ? (dir) => navigateFromCell(node, "__title__", dir) : undefined
            }
          />
        }
      >
        <span class="editable-title-wrap">
          <Show when={node.kind === "container"}>
            <span class="container-glyph">▣</span>
          </Show>
          <span class="editable-title-text">{node.title}</span>
          <Show when={tableMode}>
            <button
              type="button"
              class="table-open-pill"
              title="Open page · Ctrl/⌘-click for new tab"
              onClick={(e) => {
                e.stopPropagation();
                openNodeWithEvent(node, e);
              }}
              onAuxClick={(e) => {
                if (e.button === 1 && props.onOpenNodeNewTab) {
                  e.preventDefault();
                  e.stopPropagation();
                  props.onOpenNodeNewTab(node);
                }
              }}
            >
              Open ↗
            </button>
          </Show>
          <Show when={props.onQuickRename && !tableMode}>
            <button
              type="button"
              class="inline-rename-btn"
              title="Rename inline"
              onClick={(e) => {
                e.stopPropagation();
                setRenamingNode(node.id);
              }}
            >
              ✎
            </button>
          </Show>
          <Show when={props.onDeleteNode}>
            <button
              type="button"
              class="inline-rename-btn danger-hover"
              title="Delete item"
              onClick={(e) => {
                e.stopPropagation();
                props.onDeleteNode?.(node);
              }}
            >
              ×
            </button>
          </Show>
        </span>
      </Show>
    );
  }

  // Reusable inline property editor control (used inside Table cells AND List/Cards/Board chips!)
  function renderInlineEditorControl(node: TrackrNode, col: string) {
    const f = fieldByCol(col);
    const relTarget = f ? relationTargetOf(f) : null;
    const latestNode = () => poolNodes().find((x) => x.id === node.id) ?? node;
    const raw = () => latestNode().props[col];

    if (relTarget) {
      const candidates = relationCandidates(poolNodes(), relTarget, node.id);
      return (
        <InlineSelectEditor
          value={String(raw() ?? "")}
          placeholder={`— Select ${relTarget} —`}
          options={candidates.map((cand) => ({ value: String(cand.id), label: cand.title }))}
          onCommit={(val) => commitInlineCell(latestNode(), col, val)}
          onCancel={() => {
            setEditingCell(null);
            refocusCollection();
          }}
          onOpenItem={() => props.onOpenNode(latestNode())}
        />
      );
    }

    if (f && isMultiSelectField(f)) {
      const opts = multiSelectChoicesOf(f);
      const selected = () => parseMultiValue(raw());
      const colMap = colorsForCol(col);
      return (
        <div
          class="multi-inline-picker"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <For each={opts}>
            {(opt) => {
              const active = () => selected().includes(opt);
              const color = () => notionColorForValue(opt, colMap);
              return (
                <button
                  type="button"
                  class={`npill npill-${color()} clickable ${active() ? "multi-on" : "multi-off"}`}
                  onClick={() => {
                    const cur = selected();
                    const next = cur.includes(opt)
                      ? cur.filter((x) => x !== opt)
                      : [...cur, opt];
                    props.onQuickPropChange?.(latestNode(), col, formatMultiValue(next, f.dcf_type));
                  }}
                >
                  <span>{active() ? "✓" : "+"}</span>
                  <span>{opt}</span>
                </button>
              );
            }}
          </For>
          <button
            type="button"
            class="popover-ghost accent"
            onClick={() => setEditingCell(null)}
          >
            Done
          </button>
        </div>
      );
    }

    if (f?.widget === "select" && f.choices.length > 0) {
      return (
        <InlineSelectEditor
          value={String(raw() ?? f.default ?? f.choices[0])}
          options={f.choices.map((choice) => ({ value: choice, label: choice }))}
          onCommit={(val) => commitInlineCell(latestNode(), col, val)}
          onCancel={() => {
            setEditingCell(null);
            refocusCollection();
          }}
          onOpenItem={() => props.onOpenNode(latestNode())}
        />
      );
    }

    const initialText = raw() !== undefined && raw() !== null ? String(raw()) : "";
    if (f?.widget === "date") {
      return (
        <InlineDateRangeEditor
          initialValue={initialText}
          onCommit={(val) => commitInlineCell(latestNode(), col, val)}
          onCancel={() => {
            setEditingCell(null);
            refocusCollection();
          }}
          onOpenItem={() => props.onOpenNode(latestNode())}
          onNavigate={
            activeView().type === "table"
              ? (dir) => navigateFromCell(latestNode(), col, dir)
              : undefined
          }
        />
      );
    }

    const inputType =
      f?.widget === "number"
        ? "number"
        : f?.widget === "url"
          ? "url"
          : f?.widget === "email"
            ? "email"
            : "text";

    return (
      <InlineTextEditor
        initialValue={initialText}
        inputType={inputType}
        allNodes={inputType === "text" ? poolNodes() : undefined}
        onCommit={(val) => commitInlineCell(latestNode(), col, val)}
        onCancel={() => {
          setEditingCell(null);
          refocusCollection();
        }}
        onOpenItem={() => props.onOpenNode(latestNode())}
        onNavigate={
          activeView().type === "table"
            ? (dir) => navigateFromCell(latestNode(), col, dir)
            : undefined
        }
      />
    );
  }

  function renderComputedValue(res: ComputedResult, compactChip = false, colLabel?: string) {
    if (res.percent !== undefined) {
      const pct = Math.max(0, Math.min(100, res.percent));
      return (
        <span
          class={compactChip ? "rollup-progress compact" : "rollup-progress"}
          title={res.error || `${pct}% complete`}
          onClick={(e) => e.stopPropagation()}
        >
          <Show when={compactChip && colLabel}>
            <span class="chip-key">{colLabel}:</span>
          </Show>
          <span class="rollup-bar-track">
            <span class="rollup-bar-fill" style={{ width: `${pct}%` }} />
          </span>
          <span class="rollup-pct">{pct}%</span>
        </span>
      );
    }
    const glyph = res.kind === "formula" ? "ƒ" : "Σ";
    return (
      <span
        class={res.error ? "computed-pill error" : "computed-pill"}
        title={res.error || (res.kind === "formula" ? "Computed formula" : "Computed rollup")}
        onClick={(e) => e.stopPropagation()}
      >
        <span class="computed-glyph">{glyph}</span>
        <Show when={compactChip && colLabel}>
          <span class="chip-key">{colLabel}:</span>
        </Show>
        <span>{res.display || "—"}</span>
      </span>
    );
  }

  // Inline-editable property chip for Cards, Board, and List views!
  function renderCompactPropBadge(node: TrackrNode, col: string): SolidElement {
    if (col === "container") {
      const parent =
        node.parent_id !== null
          ? poolNodes().find((x) => x.id === node.parent_id) ?? null
          : null;
      return (
        <span class="compact-prop-badge" title={`container: ${parent?.title ?? "Root"}`}>
          ▣ {parent?.title ?? "Root"}
        </span>
      );
    }
    const raw = node.props[col];
    const f = fieldByCol(col);
    if (f && isComputedField(f)) {
      const res = evaluateComputedField(node, f, poolNodes(), props.formsByModel);
      const disp = res?.display || (res?.percent !== undefined ? `${res.percent}%` : "");
      return (
        <span class="compact-prop-badge" title={`${col}: ${disp || "—"}`}>
          {disp ? `${col}: ${disp}` : `${col}: —`}
        </span>
      );
    }
    if (f?.widget === "checkbox" || typeof raw === "boolean") {
      const checked = raw === true || raw === "true";
      return (
        <span
          class={checked ? "compact-prop-badge checked" : "compact-prop-badge muted-val"}
          title={`${col}: ${checked ? "Yes" : "No"}`}
        >
          {checked ? "☑" : "☐"} {col}
        </span>
      );
    }
    const relTarget = f ? relationTargetOf(f) : null;
    if (relTarget) {
      const str = raw !== undefined && raw !== "" ? String(raw) : "";
      const linked = str ? resolveRelationNode(poolNodes(), str) : null;
      return (
        <span class="compact-prop-badge" title={`${col}: ${linked?.title ?? (str || "—")}`}>
          ↗ {linked?.title ?? (str || `${col}: —`)}
        </span>
      );
    }
    if (f && isMultiSelectField(f)) {
      const vals = parseMultiValue(raw);
      if (vals.length === 0) {
        return <span class="compact-prop-badge muted-val">{col}: —</span>;
      }
      const cMap = colorsForCol(col);
      return (
        <span class="compact-prop-group">
          <For each={vals}>
            {(v) => (
              <span class={`compact-prop-pill npill-${notionColorForValue(v, cMap)}`}>
                {v}
              </span>
            )}
          </For>
        </span>
      );
    }
    if (f?.widget === "select") {
      const val = raw !== undefined && raw !== "" ? String(raw) : "";
      if (!val) return <span class="compact-prop-badge muted-val">{col}: —</span>;
      const cMap = colorsForCol(col);
      return (
        <span class={`compact-prop-pill npill-${notionColorForValue(val, cMap)}`} title={`${col}: ${val}`}>
          {val}
        </span>
      );
    }
    const valStr =
      raw !== undefined && raw !== ""
        ? f?.widget === "date"
          ? formatDateRangeDisplay(raw)
          : String(raw)
        : "";
    if (!valStr) {
      return <span class="compact-prop-badge muted-val">{col}: —</span>;
    }
    return (
      <span class="compact-prop-badge" title={`${col}: ${valStr}`}>
        <span class="compact-prop-key">{col}:</span> {valStr}
      </span>
    );
  }

  function renderEditablePropChip(node: TrackrNode, col: string, showEmpty = false) {
    if (col === "container") {
      const parent = node.parent_id !== null
        ? poolNodes().find((x) => x.id === node.parent_id) ?? null
        : null;
      return (
        <button
          type="button"
          class="editable-prop-chip"
          title="Open source container"
          onClick={(e) => {
            e.stopPropagation();
            if (parent) props.onOpenNode(parent);
          }}
        >
          <span class="container-glyph" style="margin-right: 2px">▣</span>
          <span>{parent?.title ?? "Root"}</span>
        </button>
      );
    }

    const raw = node.props[col];
    const f = fieldByCol(col);
    if (f && isComputedField(f)) {
      const res = evaluateComputedField(node, f, poolNodes(), props.formsByModel);
      if (!res || (!showEmpty && !res.display && res.percent === undefined)) return null;
      return renderComputedValue(res, true, col);
    }
    const relTarget = f ? relationTargetOf(f) : null;
    const isEditing = () => isCellEditing(`${node.id}:${col}`);
    const canEdit = Boolean(props.onQuickPropChange);

    if (!showEmpty && (raw === undefined || raw === "") && f?.widget !== "checkbox") {
      return null;
    }

    // Inline checkbox chip
    if (f?.widget === "checkbox" || typeof raw === "boolean") {
      return (
        <label
          class="editable-prop-chip"
          onClick={(e) => e.stopPropagation()}
          title={`Toggle ${col}`}
        >
          <input
            type="checkbox"
            checked={Boolean(raw)}
            disabled={!canEdit}
            onChange={(e) => props.onQuickPropChange?.(node, col, e.currentTarget.checked)}
          />
          <span>{col}</span>
        </label>
      );
    }

    const renderDisplayChip = () => {
      if (relTarget) {
        const linked = resolveRelationNode(poolNodesById(), raw);
        return (
          <span class="relation-chip-group" onClick={(e) => e.stopPropagation()}>
            <Show
              when={linked}
              fallback={
                <Show when={showEmpty && canEdit}>
                  <button
                    type="button"
                    class="editable-prop-chip muted-chip"
                    onClick={() => setEditingCell({ nodeId: node.id, col })}
                  >
                    ⇄ {col}
                  </button>
                </Show>
              }
            >
              {(target) => (
                <button
                  type="button"
                  class="relation-pill"
                  title={`Open "${target().title}"`}
                  onClick={() => props.onOpenNode(target())}
                >
                  <span>⇄</span>
                  <span>{target().title}</span>
                </button>
              )}
            </Show>
            <Show when={linked && canEdit}>
              <button
                type="button"
                class="chip-edit-dot"
                title={`Change ${col}`}
                onClick={() => setEditingCell({ nodeId: node.id, col })}
              >
                ✎
              </button>
            </Show>
          </span>
        );
      }

      if (f && isMultiSelectField(f)) {
        const vals = parseMultiValue(raw);
        const colMap = colorsForCol(col);
        return (
          <div
            class="multi-pills-wrap"
            onClick={(e) => {
              e.stopPropagation();
              if (!canEdit) return;
              openCellEditor(node, col, e.currentTarget);
            }}
            title={canEdit ? `Click to pick, add, or recolor ${col}` : undefined}
          >
            <Show
              when={vals.length > 0}
              fallback={
                <Show when={showEmpty && canEdit}>
                  <span class="editable-prop-chip muted-chip">+ {col}</span>
                </Show>
              }
            >
              <For each={vals}>
                {(v) => {
                  const color = notionColorForValue(v, colMap);
                  return (
                    <span class={`npill npill-${color} clickable`}>
                      <span class={`status-mini-dot ndot-${color}`} />
                      <span>{v}</span>
                    </span>
                  );
                }}
              </For>
            </Show>
          </div>
        );
      }

      const hasVal = raw !== undefined && String(raw) !== "";
      if (hasVal && isStatusLikeCol(col, f)) {
        const color = notionColorForValue(String(raw), colorsForCol(col));
        return (
          <button
            type="button"
            class={`npill npill-${color} clickable`}
            title={canEdit ? `Click to pick, add, or recolor ${col}` : undefined}
            onClick={(e) => {
              e.stopPropagation();
              if (!canEdit) return;
              openCellEditor(node, col, e.currentTarget);
            }}
          >
            <span class={`status-mini-dot ndot-${color}`} />
            <span>{String(raw)}</span>
          </button>
        );
      }

      const rawStr = hasVal
        ? f?.widget === "date"
          ? formatDateRangeDisplay(raw)
          : String(raw)
        : "";
      const hasLinks = hasVal && hasWikilinks(rawStr);
      if (hasLinks) {
        return (
          <span
            class={canEdit ? "editable-prop-chip" : "pill"}
            title={canEdit ? `Click link to open · Click chip to edit ${col}` : undefined}
            onClick={(e) => {
              e.stopPropagation();
              if (!canEdit) return;
              openCellEditor(node, col, e.currentTarget);
            }}
          >
            <span class="chip-key">{col}:</span>
            <WikilinkText
              text={rawStr}
              allNodes={poolNodes()}
              onOpenWikilink={props.onOpenWikilink}
            />
          </span>
        );
      }

      const parsedUrl = hasVal && f?.widget !== "date" ? parseHttpUrl(rawStr) : null;
      if (parsedUrl) {
        return (
          <span
            class={canEdit ? "editable-prop-chip url-prop-chip" : "pill url-prop-chip"}
            title={`${col}: ${parsedUrl.href}${canEdit ? " — click to edit, ↗ to open" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              if (!canEdit) return;
              openCellEditor(node, col, e.currentTarget);
            }}
          >
            <span class="chip-key">{col}:</span>
            <span class="chip-val">{parsedUrl.label}</span>
            <a
              class="chip-url-open"
              href={parsedUrl.href}
              target="_blank"
              rel="noreferrer"
              title={`Open ${parsedUrl.href}`}
              onClick={(e) => e.stopPropagation()}
            >
              ↗
            </a>
          </span>
        );
      }

      return (
        <button
          type="button"
          class={
            !hasVal
              ? "editable-prop-chip muted-chip"
              : canEdit
                ? "editable-prop-chip"
                : "pill"
          }
          title={
            hasVal
              ? `${col}: ${rawStr}${canEdit ? " — click to edit" : ""}`
              : canEdit
                ? `Click to edit ${col}`
                : undefined
          }
          onClick={(e) => {
            e.stopPropagation();
            if (!canEdit) return;
            openCellEditor(node, col, e.currentTarget);
          }}
        >
          <span class="chip-key">{col}:</span>
          <span class="chip-val">{hasVal ? rawStr : "—"}</span>
        </button>
      );
    };

    return (
      <Show
        when={!isEditing()}
        fallback={
          <span class="inline-chip-editor" onClick={(e) => e.stopPropagation()}>
            {renderInlineEditorControl(node, col)}
          </span>
        }
      >
        {renderDisplayChip()}
      </Show>
    );
  }

  function renderTableCell(node: TrackrNode, col: string, colIdx: number) {
    const isCellFocused = () => isCellFocusedKey(`${node.id}:${colIdx}`);
    if (col === "container") {
      const parent = node.parent_id !== null
        ? poolNodesById().get(node.parent_id) ?? null
        : null;
      return (
        <td
          data-col-idx={colIdx}
          class={isCellFocused() ? "inline-cell cell-focused" : "inline-cell"}
          onClick={(e) => {
            e.stopPropagation();
            setFocusedNodeId(node.id);
            setFocusedColIdx(colIdx);
          }}
        >
          <button
            type="button"
            class="editable-prop-chip"
            onClick={() => {
              if (parent) props.onOpenNode(parent);
            }}
          >
            <span class="container-glyph" style="margin-right: 2px">▣</span>
            <span>{parent?.title ?? "Root"}</span>
          </button>
        </td>
      );
    }

    const f = fieldByCol(col);
    if (f && isComputedField(f)) {
      const res = evaluateComputedField(node, f, poolNodes(), props.formsByModel);
      return (
        <td
          data-col-idx={colIdx}
          class={
            isCellFocused()
              ? "inline-cell computed-cell cell-focused"
              : "inline-cell computed-cell"
          }
          title={
            formulaExprOf(f)
              ? `Formula: ${formulaExprOf(f)}`
              : rollupSpecOf(f)
                ? `Rollup: ${rollupSpecOf(f)!.agg}(${rollupSpecOf(f)!.relation}${rollupSpecOf(f)!.prop ? `.${rollupSpecOf(f)!.prop}` : ""})`
                : undefined
          }
          onClick={(e) => {
            e.stopPropagation();
            setFocusedNodeId(node.id);
            setFocusedColIdx(colIdx);
          }}
        >
          <Show when={res} fallback={<span class="muted">—</span>}>
            {(r) => renderComputedValue(r(), false)}
          </Show>
        </td>
      );
    }
    const relTarget = f ? relationTargetOf(f) : null;
    const raw = node.props[col];
    const isEditing = () => isCellEditing(`${node.id}:${col}`);
    const canEdit = Boolean(props.onQuickPropChange);

    if (f?.widget === "checkbox" || typeof raw === "boolean") {
      return (
        <td
          data-col-idx={colIdx}
          class={isCellFocused() ? "inline-cell cell-focused" : "inline-cell"}
          onClick={(e) => {
            e.stopPropagation();
            setFocusedNodeId(node.id);
            setFocusedColIdx(colIdx);
          }}
        >
          <input
            type="checkbox"
            checked={Boolean(raw)}
            disabled={!canEdit}
            onChange={(e) => props.onQuickPropChange?.(node, col, e.currentTarget.checked)}
          />
        </td>
      );
    }

    const renderDisplayContent = () => {
      if (relTarget) {
        const linked = resolveRelationNode(poolNodesById(), raw);
        return (
          <Show when={linked} fallback={<span class="muted">—</span>}>
            {(target) => (
              <button
                type="button"
                class="relation-pill"
                title={`Open "${target().title}"`}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onOpenNode(target());
                }}
              >
                <span>⇄</span>
                <span>{target().title}</span>
              </button>
            )}
          </Show>
        );
      }

      if (f && isMultiSelectField(f)) {
        const vals = parseMultiValue(raw);
        const colMap = colorsForCol(col);
        return (
          <Show when={vals.length > 0} fallback={<span class="muted">—</span>}>
            <div class="multi-pills-wrap">
              <For each={vals}>
                {(v) => {
                  const color = notionColorForValue(v, colMap);
                  return (
                    <span class={`npill npill-${color}`}>
                      <span class={`status-mini-dot ndot-${color}`} />
                      <span>{v}</span>
                    </span>
                  );
                }}
              </For>
            </div>
          </Show>
        );
      }

      return (
        <Show when={raw !== undefined && String(raw) !== ""} fallback={<span class="muted">—</span>}>
          <Show
            when={isStatusLikeCol(col, f)}
            fallback={
              <Show
                when={hasWikilinks(String(raw))}
                fallback={(() => {
                  const parsedUrl = f?.widget === "date" ? null : parseHttpUrl(String(raw));
                  if (parsedUrl) {
                    return (
                      <span class="table-url-cell">
                        <span class="table-url-label" title={parsedUrl.href}>
                          {parsedUrl.label}
                        </span>
                        <a
                          class="chip-url-open"
                          href={parsedUrl.href}
                          target="_blank"
                          rel="noreferrer"
                          title={`Open ${parsedUrl.href}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          ↗
                        </a>
                      </span>
                    );
                  }
                  return (
                    <span>
                      {f?.widget === "date" ? formatDateRangeDisplay(raw) : String(raw)}
                    </span>
                  );
                })()}
              >
                <WikilinkText
                  text={String(raw)}
                  allNodes={poolNodes()}
                  onOpenWikilink={props.onOpenWikilink}
                />
              </Show>
            }
          >
            {(() => {
              const color = notionColorForValue(String(raw), colorsForCol(col));
              return (
                <span class={`npill npill-${color}`}>
                  <span class={`status-mini-dot ndot-${color}`} />
                  <span>{String(raw)}</span>
                </span>
              );
            })()}
          </Show>
        </Show>
      );
    };

    const cellTitle = () => {
      if (!canEdit || isEditing()) return undefined;
      if (relTarget) return "Click to change relation";
      if (f && isMultiSelectField(f)) return `Click to toggle ${col}`;
      return "Click to edit inline";
    };

    return (
      <td
        data-col-idx={colIdx}
        class={[
          "inline-cell",
          isEditing() ? "editing" : canEdit ? "editable" : "",
          isCellFocused() ? "cell-focused" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        title={cellTitle()}
        onClick={(e) => {
          setFocusedNodeId(node.id);
          setFocusedColIdx(colIdx);
          if (!canEdit) return;
          e.stopPropagation();
          if (isEditing()) return;
          openCellEditor(node, col, e.currentTarget);
        }}
      >
        <Show when={!isEditing()} fallback={renderInlineEditorControl(node, col)}>
          {renderDisplayContent()}
        </Show>
      </td>
    );
  }

  return (
    <div
      ref={rootRef}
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
        rootRef?.focus({ preventScroll: true });
      }}
      onClick={(e) => {
        if (isTypingTarget(e.target)) return;
        if (rootRef && !rootRef.contains(document.activeElement)) {
          rootRef.focus({ preventScroll: true });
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
                  searchInputEl = el;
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
              quickAddInputEl = el;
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
                                    const movedBtn = rootRef?.querySelector(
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
                                  rootRef?.querySelectorAll(".table-col-th-btn") ?? [],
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
                                quickAddInputEl = el;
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
                              quickAddInputEl = el;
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
              quickAddInputEl = el;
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
              loadMoreBarEl = el;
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
                rootRef?.focus({ preventScroll: true });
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
                if (rootRef?.closest(".cm-embed-slot")) {
                  rootRef.dispatchEvent(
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
