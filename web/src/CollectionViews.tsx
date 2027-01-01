import "./styles/03-collections-controls.css";
import "./styles/03-collections.css";
import {
  createEffect,
  lazy,
  Loading,
  merge,
  onSettled,
  Show,
  type Element as SolidElement,
} from "solid-js";
import {
  isComputedField,
  tagColorForValue,
  relationTargetOf,
  type CalendarSpan,
  type CollectionFieldSpec,
  type CollectionLabelSpec,
  type ColumnSummaryAgg,
  type PageBlock,
  type PageTemplate,
  type ModelForm,
  type PropValue,
  type SavedBaseView,
  type TimelineZoom,
  type TrackrNode,
} from "./api";
import { isTypingTarget } from "./shortcuts";
import type { PageKeyActions } from "./pageKeys";
import { fieldValueOf, makeViewId, UNASSIGNED_GROUP } from "./collectionEngine";
import type { ExtendedSavedBaseView, ExtendedTimelineZoom } from "./collection/collectionHelpers";
import { detectDefaultAtlasLodField } from "./collectionViewsEngine";
// Import order matters to the bundle: Rolldown follows module execution order
// when it splits shared chunks, and with CollectionPopovers (which pulls in the
// property editors) first the chunks match those from before the split.
import { CollectionPopovers } from "./collection/CollectionPopovers";
import { CollectionFilterStrip, CollectionToolbar } from "./collection/CollectionToolbar";
import { BulkActionBar } from "./collection/BulkActionBar";
import { ListView } from "./collection/ListView";
import { TableView } from "./collection/TableView";
import { CardsView } from "./collection/CardsView";
import { BoardView } from "./collection/BoardView";
import { LoadMoreBar } from "./collection/LoadMoreBar";
import type { CollectionActions, CollectionCtx } from "./collection/context";
import { createCollectionState } from "./collection/collectionState";
import { createOverlayActions } from "./collection/overlayActions";
import { createFocusActions } from "./collection/focusActions";
import { createItemActions } from "./collection/itemActions";
import { createViewActions } from "./collection/viewActions";
import { createSelectOptionActions } from "./collection/selectOptionActions";
import { createQuickAddActions } from "./collection/quickAddActions";
import { createCellRenderers } from "./collection/cellRenderers";
import { createTriageKeyHandler } from "./collection/triageKeys";
import { clearNodeDrag } from "./dragTransfer";
import { evaluateComputedField } from "./formulas";
import type { OpenDisplayMode } from "./NodePageView";
import type { Automation } from "./automations/model";
import { type PageView } from "./pageView";

const CalendarView = lazy(() => import("./CalendarView"), { export: "CalendarView" });
const ChartView = lazy(() => import("./ChartView"), { export: "ChartView" });
const ChronicleView = lazy(() => import("./ChronicleView"), { export: "ChronicleView" });
const TimelineView = lazy(() => import("./TimelineView"), { export: "TimelineView" });
const TrackerView = lazy(() => import("./TrackerView"), { export: "TrackerView" });
const SplitView = lazy(() => import("./SplitView"), { export: "SplitView" });
const FeedView = lazy(() => import("./FeedView"), { export: "FeedView" });
const AtlasView = lazy(() => import("./AtlasView"), { export: "AtlasView" });
const MatrixView = lazy(() => import("./MatrixView"), { export: "MatrixView" });
const TreeView = lazy(() => import("./TreeView"), { export: "TreeView" });
const GraphView = lazy(() => import("./GraphView"), { export: "GraphView" });
const HeatmapView = lazy(() => import("./HeatmapView"), { export: "HeatmapView" });
const LightboxView = lazy(() => import("./LightboxView"), { export: "LightboxView" });

export interface CollectionProps {
  nodes: TrackrNode[];
  /** Host page embedding this collection (used for `{{self}}` contextual filters & quick-add). */
  hostNode?: TrackrNode;
  allNodes?: TrackrNode[];
  allBlocks?: PageBlock[];
  onQuickCreateInSourceCollection?: (sourceBlockId: number, title: string) => Promise<void>;
  onCreateSourceCollection?: (opts: { title: string; visibility: "private" | "visible" }) => Promise<PageBlock | null>;
  onSurfaceCollection?: (page: TrackrNode, mode: "here" | "root" | "private") => void;
  onDiscardUnusedBackingList?: (sourceBlockId: number) => void;
  views: SavedBaseView[];
  activeViewId: string;
  onChangeViews: (views: SavedBaseView[], activeViewId: string) => void;
  modelForm?: ModelForm;
  sharedModelName?: string;
  availableModels?: string[];
  formsByModel?: Record<string, ModelForm>;
  extraColumns?: string[];
  showPageColumn?: boolean;
  showCollectionColumn?: boolean;
  collectionNameByNodeId?: ReadonlyMap<number, string>;
  headerLeft?: SolidElement;
  headerRight?: SolidElement;
  headerDraggable?: boolean;
  onHeaderPointerDown?: (e: PointerEvent) => void;
  onAddNew?: (initialProps?: Record<string, PropValue>) => void;
  /** Creates an item; imports also pass the note's body and models. */
  onQuickCreate?: (
    title: string,
    initialProps?: Record<string, PropValue>,
    extra?: { body_md?: string; models?: string[]; parentId?: number },
  ) => Promise<void>;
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
  /** rowOrder is the row ids in the order this view shows them, for the peek's stepping. */
  onOpenNode: (node: TrackrNode, rowOrder?: number[]) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenWikilink?: (targetTitle: string, inNewTab?: boolean) => void;
  onHydrateNode?: (nodeId: number) => void;
  onDuplicateNode?: (node: TrackrNode) => void;
  onCopyNodes?: (nodes: TrackrNode[], mode?: "copy" | "cut") => void;
  onPasteNodes?: (overrideProps?: Record<string, PropValue>) => Promise<TrackrNode[]>;
  copiedItemCount?: number;
  onMoveNode?: (node: TrackrNode, targetPageId: number) => void;
  onBatchMoveNodes?: (nodes: TrackrNode[], targetPageId: number) => void;
  onBulkDeleteNodes?: (nodes: TrackrNode[]) => void;
  itemTemplates?: PageTemplate[];
  defaultTemplateId?: string;
  onSetDefaultTemplate?: (tplId: string | null) => void;
  onAddBlankNew?: () => void;
  /** New ▾: add a row that is a page, layout, canvas or collection. */
  onAddWithView?: (view: PageView) => void;
  onCreateFromTemplate?: (tpl: PageTemplate) => void;
  onNewTemplate?: () => void;
  onEditTemplate?: (tpl: PageTemplate) => void;
  onDeleteTemplate?: (tpl: PageTemplate) => void;
  openInMode?: OpenDisplayMode;
  onChangeOpenInMode?: (mode: OpenDisplayMode) => void;
  itemWidth?: "standard" | "full";
  onToggleItemWidth?: () => void;
  onQuickPropChange?: (node: TrackrNode, key: string, val: PropValue) => void;
  onQuickPropsChange?: (node: TrackrNode, patch: Record<string, PropValue>) => void;
  onBatchUpdateProps?: (
    updates: Array<{ node: TrackrNode; patch: Record<string, PropValue> }>,
    label?: string,
  ) => void;
  onUpdateBody?: (node: TrackrNode, body: string) => void;
  onUploadFile?: (file: File) => Promise<{ url: string; filename: string } | null>;
  blobBaseUrl?: string;
  keyboardActive?: boolean;
  /**
   * The keys of the page this collection is the whole body of. Until a row is focused
   * or selected they act on that page; j / k step into the rows.
   */
  pageKeys?: () => PageKeyActions;
  onExpandCollection?: () => void;
  onOpenCollectionNewTab?: () => void;
  onExitUp?: () => void;
  onExitDown?: () => void;
  sourceBlockId?: number;
  /** The collection's name, used for export file names. */
  exportName?: string;
  /** Configured inline row action automations the current user can run. */
  rowActions?: Automation[];
  /** All accessible manual page-context automations (configured rowActions first) for context menus & bulk selection. */
  contextRowActions?: Automation[];
  onRunRowAction?: (automation: Automation, node: TrackrNode) => void;
  onRunRowActionBulk?: (automation: Automation, nodes: TrackrNode[]) => void;
  /** Custom collection status labels (manual or live rule-based). */
  collectionLabels?: CollectionLabelSpec[];
  onChangeCollectionLabels?: (labels: CollectionLabelSpec[]) => void;
  /** Promote this local collection's columns into a reusable Model. */
  onPromoteToModel?: (modelName: string, localCols: string[]) => Promise<void> | void;
}

export function CollectionViews(rawProps: CollectionProps) {
  // Every way a row opens hands on the view's row order, so a peek steps in that order.
  let rowOrder: () => number[] = () => [];
  const props = merge(rawProps, {
    onOpenNode: (node: TrackrNode) => rawProps.onOpenNode(node, rowOrder()),
  }) as CollectionProps;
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
  // What the active view draws: board columns left to right, grouped rows top to bottom,
  // and the whole sorted, filtered list for the calendar, timeline, tracker and chart.
  rowOrder = () => {
    const type = state.activeView().type;
    if (type === "board") return state.board().columns.flatMap(([, list]) => list.map((n) => n.id));
    if (
      type === "calendar" ||
      type === "timeline" ||
      type === "chronicle" ||
      type === "tracker" ||
      type === "chart" ||
      type === "split" ||
      type === "feed" ||
      type === "atlas" ||
      type === "matrix" ||
      type === "tree" ||
      type === "graph" ||
      type === "heatmap" ||
      type === "lightbox"
    ) {
      return state.visibleNodes().map((n) => n.id);
    }
    return state.navRows().map((n) => n.id);
  };
  const { handleTriageKeyDown, enterRows } = createTriageKeyHandler(ctx);
  const {
    refs,
    collapsedGroups,
    toggleGroupCollapsed,
    setCalendarFocusedDate,
    setCalendarPeriodNodes,
    setBoardOptMenu,
    quickAddText,
    setQuickAddText,
    quickAddCol,
    setQuickAddCol,
    searchQuery,
    setSearchQuery,
    hasActiveFilter,
    selectedIdSet,
    dragRowId,
    setDragRowId,
    setDragOverRowId,
    focusedNodeId,
    setFocusedNodeId,
    setFocusedColIdx,
    isRowFocused,
    isCellFocusedKey,
    isRowDragOver,
    isSharedModelField,
    poolNodes,
    effectiveModelForm,
    fieldByCol,
    colorsForCol,
    statusFieldObj,
    statusFieldColors,
    defaultEndDateField,
    activeView,
    allColumns,
    defaultDateField,
    defaultChartGroupBy,
    numericColumns,
    visibleColumns,
    listPreviewCols,
    cardPreviewCols,
    visibleNodes,
    displayedNodes,
    board,
    boardColNames,
    boardColMap,
    boardCardCols,
    activeRowGroups,
    navRows,
    openRowContextMenu,
    refocusCollection,
    focusItemId,
    beginItemDrag,
    openNodeWithEvent,
    toggleSelectRow,
    patchActiveView,
    reorderRowDrop,
    mutateSelectOptions,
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
    highlightClassFor,
  } = ctx;

  onSettled(() => {
    const onFocusEdge = (ev: Event) => {
      const detail = (ev as CustomEvent<{ edge?: "start" | "end" }>).detail;
      const edge = detail?.edge ?? "start";
      const rows = navRows();
      // From the top, step in the way j does, so views with their own highlight light it too.
      if (edge === "start") enterRows();
      else if (rows.length > 0) focusItemId(rows[rows.length - 1].id, 0);
      if (!refs.root?.contains(document.activeElement)) refocusCollection();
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
    const onFocusItem = (ev: Event) => {
      const nodeId = (ev as CustomEvent<{ nodeId?: number }>).detail?.nodeId;
      const vType = activeView().type;
      if (
        typeof nodeId === "number" &&
        (vType === "table" || vType === "list" || vType === "cards" || vType === "board") &&
        navRows().some((r) => r.id === nodeId)
      ) {
        focusItemId(nodeId, 0);
        return;
      }
      refocusCollection();
    };
    const root = refs.root;
    root?.addEventListener("trackr:collection-focus-edge", onFocusEdge);
    root?.addEventListener("trackr:collection-add", onAddRequest);
    root?.addEventListener("trackr:collection-focus-item", onFocusItem);
    return () => {
      root?.removeEventListener("trackr:collection-focus-edge", onFocusEdge);
      root?.removeEventListener("trackr:collection-add", onAddRequest);
      root?.removeEventListener("trackr:collection-focus-item", onFocusItem);
    };
  });

  const labelOfNodeField = (n: TrackrNode, field: string) =>
    fieldValueOf(n, field, poolNodes(), effectiveModelForm(), props.formsByModel, props.collectionNameByNodeId);

  const numberOfNodeField = (n: TrackrNode, field: string): number | undefined => {
    const fld = fieldByCol(field);
    if (fld && isComputedField(fld)) {
      return evaluateComputedField(n, fld, poolNodes(), props.formsByModel)?.numeric;
    }
    const raw = n.props[field];
    if (raw === undefined || raw === "" || typeof raw === "boolean") return undefined;
    const num = Number(raw);
    return Number.isFinite(num) ? num : undefined;
  };

  // The calendar, timeline, tracker and chart listen on window while keyboard-active. On a
  // page's own collection they wait until focus is inside it, so the page keys stay the page's.
  const ownViewKeysActive = () => Boolean(props.keyboardActive) && !props.pageKeys;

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
      data-collection-block-id={props.sourceBlockId ?? undefined}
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
      {/* Unified Single-Row Collection Header */}
      <CollectionToolbar ctx={ctx} />

      {/* Quiet Active & Pinned Filter + Multi-Sort Strip */}
      <CollectionFilterStrip ctx={ctx} />

      {/* Scrollable Base Content */}
      <div class="base-body">
        {/* Unified Multi-Select Bulk Action Bar (Table, List, Cards) */}
        <BulkActionBar ctx={ctx} />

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
            hasFilters={
              hasActiveFilter() ||
              activeView().filters.length > 0 ||
              searchQuery().trim().length > 0
            }
            onClearFilters={
              !activeView().locked || searchQuery().trim().length > 0
                ? () => {
                    setSearchQuery("");
                    if (!activeView().locked) {
                      patchActiveView({ filters: [], filterScript: undefined });
                    }
                  }
                : undefined
            }
            addLabel={props.addLabel}
            canQuickCreate={Boolean(props.onQuickCreate)}
            quickAddExpanded={state.quickAddExpanded()}
            onOpenQuickAdd={() => openTableQuickAdd()}
            quickAddText={quickAddText()}
            dragRowId={dragRowId()}
            isRowFocused={isRowFocused}
            focusedNodeId={focusedNodeId()}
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
            highlightClassFor={highlightClassFor}
            rowActionsForNode={ctx.rowActionsForItem}
            onRunRowAction={props.onRunRowAction}
          />
        </Show>

        {/* TABLE VIEW (bulk actions, grouping, drag-reorder & resize columns, spreadsheet Tab/Enter, Open ↗ pill!) */}
        <Show when={activeView().type === "table"}>
          <TableView ctx={ctx} />
        </Show>

        {/* CARDS VIEW (inline property editing, title rename, size/excerpt options & quick-add!) */}
        <Show when={activeView().type === "cards"}>
          {(() => {
            const ev = () => activeView() as ExtendedSavedBaseView;
            return (
              <CardsView
                visibleNodes={displayedNodes()}
                selectedIdSet={selectedIdSet()}
                onToggleSelect={toggleSelectRow}
                previewCols={cardPreviewCols()}
                hasFilters={
                  hasActiveFilter() ||
                  activeView().filters.length > 0 ||
                  searchQuery().trim().length > 0
                }
                onClearFilters={
                  !activeView().locked || searchQuery().trim().length > 0
                    ? () => {
                        setSearchQuery("");
                        if (!activeView().locked) {
                          patchActiveView({ filters: [], filterScript: undefined });
                        }
                      }
                    : undefined
                }
                cardSize={
                  ev().cardSize === "lg" ? "lg" : ev().cardSize === "sm" ? "sm" : "md"
                }
                previewSource={ev().cardPreviewSource ?? "cover"}
                imageField={ev().cardImageField}
                fitImage={Boolean(ev().cardFitImage)}
                showExcerpt={activeView().showExcerpt !== false}
                addLabel={props.addLabel}
                canQuickCreate={Boolean(props.onQuickCreate)}
                quickAddOpen={state.quickAddExpanded()}
                onOpenQuickAdd={() => openTableQuickAdd()}
                quickAddText={quickAddText()}
                blobBaseUrl={props.blobBaseUrl}
                isRowFocused={isRowFocused}
                focusedNodeId={focusedNodeId()}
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
                highlightClassFor={highlightClassFor}
                rowActionsForNode={ctx.rowActionsForItem}
                onRunRowAction={props.onRunRowAction}
                onHydrateNode={props.onHydrateNode}
              />
            );
          })()}
        </Show>

        {/* BOARD VIEW (keyed by colName, drag-and-drop, inline prop edit, per-column quick-add!) */}
        <Show when={activeView().type === "board"}>
          {(() => {
            const ev = () => activeView() as ExtendedSavedBaseView;
            return (
              <BoardView
                colNames={boardColNames()}
                colMap={boardColMap()}
                groupKey={board().groupKey}
                isEditableProp={board().isEditableProp}
                groupRawValues={board().groupRawValues}
                choices={board().choices}
                cardCols={boardCardCols()}
                nodes={props.nodes}
                allNodes={poolNodes()}
                blobBaseUrl={props.blobBaseUrl}
                colorColumns={Boolean(ev().boardColorColumns)}
                showCover={Boolean(ev().boardShowCover)}
                locked={Boolean(activeView().locked)}
                onReorderBoardCol={(srcCol, targetCol) => {
                  const cur = [...boardColNames()];
                  const fromIdx = cur.indexOf(srcCol);
                  const toIdx = cur.indexOf(targetCol);
                  if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
                  const [moved] = cur.splice(fromIdx, 1);
                  cur.splice(toIdx, 0, moved);
                  patchActiveView({ boardColOrder: cur } as Partial<SavedBaseView>);
                }}
                onHydrateNode={props.onHydrateNode}
                onOpenWikilink={props.onOpenWikilink}
                addLabel={props.addLabel}
                groupField={fieldByCol(board().groupKey)}
                groupColors={colorsForCol(board().groupKey)}
                canEditGroupOptions={
                  !activeView().locked &&
                  Boolean(props.onSaveFieldSpec) &&
                  !isSharedModelField(board().groupKey)
                }
                canQuickPropChange={Boolean(props.onQuickPropChange)}
                canQuickCreate={Boolean(props.onQuickCreate)}
                quickAddCol={quickAddCol()}
                selectedIdSet={selectedIdSet()}
                onToggleSelect={toggleSelectRow}
                isRowFocused={isRowFocused}
                focusedNodeId={focusedNodeId()}
                isCellFocused={isCellFocusedKey}
                onSetQuickAddCol={setQuickAddCol}
                onQuickPropChange={props.onQuickPropChange}
                onQuickPropsChange={props.onQuickPropsChange}
                onBatchUpdateProps={props.onBatchUpdateProps}
                swimlaneBy={activeView().boardSwimlaneBy}
                swimlaneFieldOptions={allColumns().filter((c) => c !== "page" && c !== "title")}
                onChangeSwimlaneBy={(field) => patchActiveView({ boardSwimlaneBy: field || undefined })}
                wipLimits={activeView().boardWipLimits}
                onSetWipLimit={(colName, limit) => {
                  const next = { ...(activeView().boardWipLimits ?? {}) };
                  if (limit && limit > 0) next[colName] = limit;
                  else delete next[colName];
                  patchActiveView({ boardWipLimits: Object.keys(next).length > 0 ? next : undefined });
                }}
                readFieldValue={(n, col) =>
                  fieldValueOf(n, col, poolNodes(), effectiveModelForm(), props.formsByModel, props.collectionNameByNodeId)
                }
                onQuickCreateInCol={(colName, title, extra) =>
                  quickCreateInBoardCol(colName, title, extra)
                }
                onOpenBoardOptionMenu={(col, opt, left, top) => setBoardOptMenu({ col, opt, left, top })}
                onAddBoardGroup={(gk, clean) => {
                  mutateSelectOptions(gk, (cur) => {
                    if (cur.choices.some((c) => c.toLowerCase() === clean.toLowerCase())) {
                      return cur;
                    }
                    return {
                      choices: [...cur.choices, clean],
                      colors: { ...cur.colors, [clean]: tagColorForValue(clean) },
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
                highlightClassFor={highlightClassFor}
                rowActionsForNode={ctx.rowActionsForItem}
                onRunRowAction={props.onRunRowAction}
              />
            );
          })()}
        </Show>

        {/* CALENDAR VIEW (monthly grid, drag-to-reschedule, click + on any day to add!) */}
        <Show when={activeView().type === "calendar"}>
          <Loading fallback={<div class="muted" style="padding: 16px">Loading calendar...</div>}>
            <CalendarView
              onExitUp={props.onExitUp}
              onExitDown={props.onExitDown}
              resetTick={ctx.leaveTick()}
              nodes={visibleNodes()}
              persistKey={`${activeView().id}:${activeView().dateField || defaultDateField()}`}
              dateField={activeView().dateField || defaultDateField()}
              endDateField={activeView().endDateField ?? defaultEndDateField()}
              dateFieldOptions={allColumns().filter((c) => c !== "page")}
              onChangeDateField={(field) => patchActiveView({ dateField: field })}
              statusField={statusFieldObj()?.name}
              statusColors={statusFieldColors()}
              collectionNameByNodeId={props.collectionNameByNodeId}
              colorBy={activeView().calendarColorBy}
              onChangeColorBy={(mode) => patchActiveView({ calendarColorBy: mode })}
              visibleCols={visibleColumns().filter(
                (c) => c !== (activeView().dateField || defaultDateField()),
              )}
              renderPropBadge={(n, col) => renderCompactPropBadge(n, col, false)}
              addLabel={props.addLabel}
              keyboardActive={ownViewKeysActive()}
              onOpenNode={props.onOpenNode}
              onOpenNodeNewTab={props.onOpenNodeNewTab}
              onAddNew={props.onAddNew}
              onQuickPropChange={props.onQuickPropChange}
              onQuickPropsChange={props.onQuickPropsChange}
              onQuickCreate={props.onQuickCreate}
              onDeleteNode={props.onDeleteNode}
              onCopyNodes={props.onCopyNodes}
              onPasteNodes={props.onPasteNodes}
              copiedItemCount={props.copiedItemCount}
              onFocusDateChange={(iso) => setCalendarFocusedDate(iso)}
              defaultSpan={activeView().calendarSpan ?? "month"}
              onChangeSpan={(span: CalendarSpan) => patchActiveView({ calendarSpan: span })}
              onOpenRowContextMenu={openRowContextMenu}
              onPeriodNodesChange={(periodNodes) => setCalendarPeriodNodes(periodNodes)}
              summaryCol={activeView().calendarSummaryCol}
              summaryAgg={activeView().calendarSummaryAgg}
              summaryFieldOptions={allColumns().filter((c) => c !== "page" && c !== "collection")}
              readFieldValue={(n, col) =>
                fieldValueOf(n, col, poolNodes(), effectiveModelForm(), props.formsByModel, props.collectionNameByNodeId)
              }
              onChangeSummary={(col: string, agg: ColumnSummaryAgg) =>
                patchActiveView({ calendarSummaryCol: col, calendarSummaryAgg: agg })
              }
            />
          </Loading>
        </Show>

        {/* TIMELINE VIEW (Gantt bars, drag to shift/resize dates, Week/Month/Quarter zoom!) */}
        <Show when={activeView().type === "timeline"}>
          <Loading fallback={<div class="muted" style="padding: 16px">Loading timeline...</div>}>
            <TimelineView
              onExitUp={props.onExitUp}
              onExitDown={props.onExitDown}
              resetTick={ctx.leaveTick()}
              nodes={visibleNodes()}
              startDateField={activeView().startDateField || defaultDateField()}
              endDateField={activeView().endDateField ?? defaultEndDateField()}
              zoom={((activeView() as ExtendedSavedBaseView).timelineZoom ?? "month") as ExtendedTimelineZoom}
              onChangeZoom={(z: ExtendedTimelineZoom) =>
                patchActiveView({ timelineZoom: z as TimelineZoom })
              }
              statusField={statusFieldObj()?.name}
              statusColors={statusFieldColors()}
              visibleCols={visibleColumns().filter(
                (c) =>
                  c !== (activeView().startDateField || defaultDateField()) &&
                  c !== (activeView().endDateField ?? defaultEndDateField()),
              )}
              renderPropBadge={(n, col) => renderCompactPropBadge(n, col, false)}
              keyboardActive={ownViewKeysActive()}
              onOpenNode={props.onOpenNode}
              onQuickPropChange={props.onQuickPropChange}
              onQuickPropsChange={props.onQuickPropsChange}
              onDeleteNode={props.onDeleteNode}
              dependencyField={activeView().timelineDependencyField}
              dependencyFieldOptions={allColumns().filter((c) => {
                const f = fieldByCol(c);
                return Boolean(f && relationTargetOf(f));
              })}
              onChangeDependencyField={(field) =>
                patchActiveView({ timelineDependencyField: field || "" })
              }
              autoShiftDeps={activeView().timelineAutoShiftDeps}
              onChangeAutoShiftDeps={(enabled) =>
                patchActiveView({ timelineAutoShiftDeps: enabled })
              }
            />
          </Loading>
        </Show>

        {/* CHRONICLE VIEW (documentary linear timeline with arbitrary/fantasy dates, diagram zoom & minimized stacks) */}
        <Show when={activeView().type === "chronicle"}>
          <Loading fallback={<div class="muted" style="padding: 16px">Loading chronicle...</div>}>
            <ChronicleView
              onExitUp={props.onExitUp}
              onExitDown={props.onExitDown}
              resetTick={ctx.leaveTick()}
              nodes={visibleNodes()}
              dateField={
                activeView().chronicleDateField ?? activeView().startDateField ?? defaultDateField()
              }
              labelField={activeView().chronicleLabelField}
              eraField={activeView().chronicleEraField}
              summaryField={activeView().chronicleSummaryField}
              visibleCols={visibleColumns()}
              eraColors={
                activeView().chronicleEraField
                  ? colorsForCol(activeView().chronicleEraField!)
                  : undefined
              }
              orientation={activeView().chronicleOrientation}
              scale={activeView().chronicleScale ?? "proportional"}
              showExcerpt={activeView().showExcerpt !== false}
              readField={(n, field) => {
                if (field === "updated_at") return n.updated_at;
                if (field === "title") return n.title;
                const raw = n.props?.[field];
                if (raw !== undefined && raw !== null && raw !== "") return raw;
                return fieldValueOf(n, field, poolNodes(), effectiveModelForm(), props.formsByModel, props.collectionNameByNodeId);
              }}
              renderPropCell={(node, col) => renderEditablePropChip(node, col, false)}
              renderPropBadge={(n, col) => renderCompactPropBadge(n, col, false)}
              keyboardActive={ownViewKeysActive()}
              onOpenNode={props.onOpenNode}
              onDeleteNode={props.onDeleteNode}
              onQuickCreate={props.onQuickCreate}
              addLabel={props.addLabel}
            />
          </Loading>
        </Show>

        {/* TRACKER VIEW (7-day check-in grid + streaks — works for habits, logs, routines!) */}
        <Show when={activeView().type === "tracker"}>
          <Loading fallback={<div class="muted" style="padding: 16px">Loading tracker...</div>}>
            <TrackerView
              onExitUp={props.onExitUp}
              onExitDown={props.onExitDown}
              resetTick={ctx.leaveTick()}
              nodes={visibleNodes()}
              visibleCols={visibleColumns().filter((c) => c !== "completed_dates")}
              renderPropCell={(node, col) => renderEditablePropChip(node, col, false)}
              addLabel={props.addLabel}
              keyboardActive={ownViewKeysActive()}
              quickAddOpen={ctx.quickAddExpanded()}
              onCloseQuickAdd={() => ctx.setQuickAddExpanded(false)}
              onSetQuickAddInputRef={(el) => {
                ctx.refs.quickAddInput = el;
              }}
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
              const splitBy = () => (activeView().chartSplitBy || "").trim();
              return (
                <ChartView
              onExitUp={props.onExitUp}
              onExitDown={props.onExitDown}
              resetTick={ctx.leaveTick()}
                  nodes={visibleNodes()}
                  chartKind={activeView().chartKind ?? "bar"}
                  groupBy={grp()}
                  splitBy={splitBy() || undefined}
                  stackMode={activeView().chartStackMode ?? "stacked"}
                  metric={activeView().chartMetric ?? "count"}
                  valueField={activeView().chartValueField || numericColumns()[0] || ""}
                  colorMap={colorsForCol(grp())}
                  splitColorMap={splitBy() ? colorsForCol(splitBy()) : undefined}
                  onChangeStackMode={(chartStackMode) => patchActiveView({ chartStackMode })}
                  keyboardActive={ownViewKeysActive()}
                  labelOf={labelOfNodeField}
                  numberOf={numberOfNodeField}
                  onOpenNode={props.onOpenNode}
                  onFilterByBucket={
                    activeView().locked
                      ? undefined
                      : (field, label, sField, sLabel) => {
                          const existing = activeView().filters.filter(
                            (f) => f.field !== field && (!sField || f.field !== sField),
                          );
                          const isBlankLabel =
                            !label || label === UNASSIGNED_GROUP || label === "(Empty)" || label === "None";
                          const next = [
                            ...existing,
                            {
                              id: makeViewId(),
                              field,
                              op: (isBlankLabel ? "is_empty" : "is") as "is_empty" | "is",
                              value: isBlankLabel ? "" : label,
                              pinned: true,
                            },
                          ];
                          if (sField && sLabel) {
                            const isSplitBlank =
                              sLabel === UNASSIGNED_GROUP || sLabel === "(Empty)" || sLabel === "None";
                            next.push({
                              id: makeViewId(),
                              field: sField,
                              op: (isSplitBlank ? "is_empty" : "is") as "is_empty" | "is",
                              value: isSplitBlank ? "" : sLabel,
                              pinned: true,
                            });
                          }
                          patchActiveView({ filters: next });
                        }
                  }
                />
              );
            })()}
          </Loading>
        </Show>

        {/* SPLIT / MASTER-DETAIL VIEW */}
        <Show when={activeView().type === "split"}>
          <Loading fallback={<div class="muted" style="padding: 16px">Loading split view...</div>}>
            <SplitView
              nodes={visibleNodes()}
              allNodes={poolNodes()}
              visibleCols={visibleColumns()}
              statusField={statusFieldObj()?.name}
              statusColors={statusFieldColors()}
              blobBaseUrl={props.blobBaseUrl}
              addLabel={props.addLabel}
              keyboardActive={ownViewKeysActive()}
              resetTick={ctx.leaveTick()}
              onExitUp={props.onExitUp}
              onExitDown={props.onExitDown}
              onOpenNode={props.onOpenNode}
              onOpenNodeNewTab={props.onOpenNodeNewTab}
              onOpenWikilink={props.onOpenWikilink}
              onHydrateNode={props.onHydrateNode}
              onUpdateBody={props.onUpdateBody}
              onQuickRename={props.onQuickRename}
              onQuickCreate={props.onQuickCreate}
              onDeleteNode={props.onDeleteNode}
              renderPropBadge={(n, col) => renderCompactPropBadge(n, col, false)}
              renderPropCell={(node, col) => renderEditablePropChip(node, col, false)}
              highlightClassFor={highlightClassFor}
            />
          </Loading>
        </Show>

        {/* FEED / JOURNAL STREAM VIEW */}
        <Show when={activeView().type === "feed"}>
          <Loading fallback={<div class="muted" style="padding: 16px">Loading feed...</div>}>
            <FeedView
              nodes={visibleNodes()}
              allNodes={poolNodes()}
              visibleCols={visibleColumns()}
              showFull={activeView().feedShowFull}
              blobBaseUrl={props.blobBaseUrl}
              addLabel={props.addLabel}
              keyboardActive={ownViewKeysActive()}
              resetTick={ctx.leaveTick()}
              onExitUp={props.onExitUp}
              onExitDown={props.onExitDown}
              onOpenNode={props.onOpenNode}
              onOpenWikilink={props.onOpenWikilink}
              onUpdateBody={props.onUpdateBody}
              onHydrateNode={props.onHydrateNode}
              onQuickCreate={props.onQuickCreate}
              onDeleteNode={props.onDeleteNode}
              renderPropBadge={(n, col) => renderCompactPropBadge(n, col, false)}
              renderPropCell={(node, col) => renderEditablePropChip(node, col, true)}
              highlightClassFor={highlightClassFor}
            />
          </Loading>
        </Show>

        {/* ATLAS / PIN MAP VIEW */}
        <Show when={activeView().type === "atlas"}>
          <Loading fallback={<div class="muted" style="padding: 16px">Loading atlas...</div>}>
            {(() => {
              const colorField = () => activeView().atlasColorField || statusFieldObj()?.name || "";
              const lodField = () =>
                activeView().atlasLodField || detectDefaultAtlasLodField(allColumns()) || "map_lod";
              return (
                <AtlasView
                  nodes={visibleNodes()}
                  mapUrl={activeView().atlasMapUrl}
                  xField={activeView().atlasXField || "map_x"}
                  yField={activeView().atlasYField || "map_y"}
                  colorField={colorField() || undefined}
                  colorMap={colorField() ? colorsForCol(colorField()) : undefined}
                  lodField={lodField()}
                  lodEnabled={activeView().atlasLodEnabled !== false}
                  onToggleLodEnabled={(enabled) => patchActiveView({ atlasLodEnabled: enabled })}
                  visibleCols={visibleColumns()}
                  blobBaseUrl={props.blobBaseUrl}
                  keyboardActive={ownViewKeysActive()}
                  resetTick={ctx.leaveTick()}
                  labelOf={labelOfNodeField}
                  onChangeMapUrl={(url) => patchActiveView({ atlasMapUrl: url })}
                  onUploadFile={props.onUploadFile}
                  onQuickPropChange={props.onQuickPropChange}
                  onQuickPropsChange={props.onQuickPropsChange}
                  onExitUp={props.onExitUp}
                  onExitDown={props.onExitDown}
                  onOpenNode={props.onOpenNode}
                  onDeleteNode={props.onDeleteNode}
                  renderPropBadge={(n, col) => renderCompactPropBadge(n, col, false)}
                  renderPropCell={(node, col) => renderEditablePropChip(node, col, true)}
                />
              );
            })()}
          </Loading>
        </Show>

        {/* MATRIX / 2D CROSS-TAB VIEW */}
        <Show when={activeView().type === "matrix"}>
          <Loading fallback={<div class="muted" style="padding: 16px">Loading matrix...</div>}>
            {(() => {
              const cols = () => allColumns().filter((c) => c !== "page");
              const colKey = () => activeView().matrixColField || activeView().groupBy || cols()[0] || "view";
              const rowKey = () =>
                activeView().matrixRowField ||
                cols().find((c) => c !== colKey()) ||
                cols()[0] ||
                "view";
              const isEdit = (k: string) => {
                if (!k || k === "page" || k === "collection" || k === "view") return false;
                const fld = fieldByCol(k);
                return !fld || !isComputedField(fld);
              };
              const matrixChoicesFor = (k: string): string[] => {
                const fld = fieldByCol(k);
                if (!fld || fld.widget === "relation" || Boolean(relationTargetOf(fld))) return [];
                return ctx.currentOptionsForCol(k).choices;
              };
              return (
                <MatrixView
                  nodes={visibleNodes()}
                  rowField={rowKey()}
                  colField={colKey()}
                  rowChoices={matrixChoicesFor(rowKey())}
                  colChoices={matrixChoicesFor(colKey())}
                  rowColors={colorsForCol(rowKey())}
                  colColors={colorsForCol(colKey())}
                  mode={activeView().matrixMode ?? "cards"}
                  metric={activeView().matrixMetric ?? "count"}
                  valueField={activeView().matrixValueField || numericColumns()[0] || ""}
                  canEditRowProp={isEdit(rowKey())}
                  canEditColProp={isEdit(colKey())}
                  keyboardActive={ownViewKeysActive()}
                  resetTick={ctx.leaveTick()}
                  labelOf={labelOfNodeField}
                  numberOf={numberOfNodeField}
                  onChangeMode={(mode) => patchActiveView({ matrixMode: mode })}
                  onExitUp={props.onExitUp}
                  onExitDown={props.onExitDown}
                  onOpenNode={props.onOpenNode}
                  onQuickPropChange={props.onQuickPropChange}
                  onQuickPropsChange={props.onQuickPropsChange}
                  onAddNew={props.onAddNew}
                />
              );
            })()}
          </Loading>
        </Show>

        {/* TREE / HIERARCHY OUTLINE VIEW */}
        <Show when={activeView().type === "tree"}>
          <Loading fallback={<div class="muted" style="padding: 16px">Loading tree...</div>}>
            <TreeView
              nodes={visibleNodes()}
              visibleCols={visibleColumns()}
              parentField={activeView().treeParentField || ""}
              keyboardActive={ownViewKeysActive()}
              resetTick={ctx.leaveTick()}
              onExitUp={props.onExitUp}
              onExitDown={props.onExitDown}
              onOpenNode={props.onOpenNode}
              onMoveNode={props.onMoveNode}
              onQuickPropChange={props.onQuickPropChange}
              onAddNew={props.onAddNew}
              onDeleteNode={props.onDeleteNode}
              renderPropBadge={(n, col) => renderCompactPropBadge(n, col, false)}
              renderPropCell={(node, col) => renderEditablePropChip(node, col, false)}
            />
          </Loading>
        </Show>

        {/* COLLECTION-SCOPED RELATION GRAPH VIEW */}
        <Show when={activeView().type === "graph"}>
          <Loading fallback={<div class="muted" style="padding: 16px">Loading graph...</div>}>
            {(() => {
              const colorField = () => activeView().graphColorField || statusFieldObj()?.name || "";
              return (
                <GraphView
                  nodes={visibleNodes()}
                  modelForm={props.modelForm}
                  layout={activeView().graphLayout ?? "force"}
                  edgeField={activeView().graphEdgeField || undefined}
                  colorField={colorField() || undefined}
                  colorMap={colorField() ? colorsForCol(colorField()) : undefined}
                  visibleCols={visibleColumns()}
                  keyboardActive={ownViewKeysActive()}
                  resetTick={ctx.leaveTick()}
                  labelOf={labelOfNodeField}
                  onChangeLayout={(graphLayout) => patchActiveView({ graphLayout })}
                  onExitUp={props.onExitUp}
                  onExitDown={props.onExitDown}
                  onOpenNode={props.onOpenNode}
                  renderPropBadge={(n, col) => renderCompactPropBadge(n, col, false)}
                />
              );
            })()}
          </Loading>
        </Show>

        {/* YEAR HEATMAP VIEW */}
        <Show when={activeView().type === "heatmap"}>
          <Loading fallback={<div class="muted" style="padding: 16px">Loading heatmap...</div>}>
            <HeatmapView
              nodes={visibleNodes()}
              dateField={activeView().heatmapDateField || defaultDateField()}
              metric={activeView().heatmapMetric ?? "count"}
              valueField={activeView().heatmapValueField || numericColumns()[0] || ""}
              visibleCols={visibleColumns()}
              addLabel={props.addLabel}
              keyboardActive={ownViewKeysActive()}
              resetTick={ctx.leaveTick()}
              numberOf={numberOfNodeField}
              onExitUp={props.onExitUp}
              onExitDown={props.onExitDown}
              onOpenNode={props.onOpenNode}
              onQuickCreate={props.onQuickCreate}
              renderPropBadge={(n, col) => renderCompactPropBadge(n, col, false)}
            />
          </Loading>
        </Show>

        {/* GALLERY / LIGHTBOX STRIP VIEW */}
        <Show when={activeView().type === "lightbox"}>
          <Loading fallback={<div class="muted" style="padding: 16px">Loading lightbox...</div>}>
            <LightboxView
              nodes={visibleNodes()}
              imageField={activeView().lightboxImageField || undefined}
              visibleCols={visibleColumns()}
              blobBaseUrl={props.blobBaseUrl}
              keyboardActive={ownViewKeysActive()}
              resetTick={ctx.leaveTick()}
              onExitUp={props.onExitUp}
              onExitDown={props.onExitDown}
              onOpenNode={props.onOpenNode}
              onDeleteNode={props.onDeleteNode}
              renderPropBadge={(n, col) => renderCompactPropBadge(n, col, false)}
              renderPropCell={(node, col) => renderEditablePropChip(node, col, false)}
            />
          </Loading>
        </Show>

        {/* Load More / Show Less Bar when view has a pageLimit */}
        <LoadMoreBar ctx={ctx} />
      </div>

      <CollectionPopovers ctx={ctx} />
    </div>
  );
}
