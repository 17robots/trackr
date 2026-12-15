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
  notionColorForValue,
  type CollectionFieldSpec,
  type PageTemplate,
  type ModelForm,
  type PropValue,
  type SavedBaseView,
  type TimelineZoom,
  type TrackrNode,
} from "./api";
import { isTypingTarget } from "./shortcuts";
import type { PageKeyActions } from "./pageKeys";
import { fieldValueOf } from "./collectionEngine";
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
import { type PageView } from "./pageView";

const CalendarView = lazy(() => import("./CalendarView"), { export: "CalendarView" });
const ChartView = lazy(() => import("./ChartView"), { export: "ChartView" });
const ChronicleView = lazy(() => import("./ChronicleView"), { export: "ChronicleView" });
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
  showPageColumn?: boolean;
  headerLeft?: SolidElement;
  headerRight?: SolidElement;
  headerDraggable?: boolean;
  onHeaderPointerDown?: (e: PointerEvent) => void;
  onAddNew?: (initialProps?: Record<string, PropValue>) => void;
  /** Creates an item; imports also pass the note's body and models. */
  onQuickCreate?: (
    title: string,
    initialProps?: Record<string, PropValue>,
    extra?: { body_md?: string; models?: string[] },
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
  onDuplicateNode?: (node: TrackrNode) => void;
  onCopyNodes?: (nodes: TrackrNode[], mode?: "copy" | "cut") => void;
  onPasteNodes?: (overrideProps?: Record<string, PropValue>) => Promise<TrackrNode[]>;
  copiedItemCount?: number;
  onMoveNode?: (node: TrackrNode, targetPageId: number) => void;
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
      type === "chart"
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
    setBoardOptMenu,
    quickAddText,
    setQuickAddText,
    quickAddCol,
    setQuickAddCol,
    selectedIdSet,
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
    triggerQuickAddFocus,
    submitQuickAdd,
    handleQuickAddKeyDown,
    handleQuickAddPaste,
    quickCreateInBoardCol,
    renderEditableTitle,
    renderCompactPropBadge,
    renderEditablePropChip,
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
        vType !== "calendar" &&
        vType !== "timeline" &&
        vType !== "chronicle" &&
        vType !== "tracker" &&
        vType !== "chart" &&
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
      {/* Unified Single-Row Obsidian Bases Header */}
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
          <TableView ctx={ctx} />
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
              resetTick={ctx.leaveTick()}
              nodes={visibleNodes()}
              persistKey={`${activeView().id}:${activeView().dateField || defaultDateField()}`}
              dateField={activeView().dateField || defaultDateField()}
              endDateField={activeView().endDateField ?? defaultEndDateField()}
              dateFieldOptions={allColumns().filter((c) => c !== "page")}
              onChangeDateField={(field) => patchActiveView({ dateField: field })}
              statusField={statusFieldObj()?.name}
              statusColors={statusFieldColors()}
              visibleCols={visibleColumns().filter(
                (c) => c !== (activeView().dateField || defaultDateField()),
              )}
              renderPropBadge={renderCompactPropBadge}
              addLabel={props.addLabel}
              keyboardActive={ownViewKeysActive()}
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
              onExitUp={props.onExitUp}
              onExitDown={props.onExitDown}
              resetTick={ctx.leaveTick()}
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
              keyboardActive={ownViewKeysActive()}
              onOpenNode={props.onOpenNode}
              onQuickPropChange={props.onQuickPropChange}
              onDeleteNode={props.onDeleteNode}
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
              dateField={activeView().chronicleDateField ?? defaultDateField()}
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
                return fieldValueOf(n, field, poolNodes(), props.modelForm, props.formsByModel);
              }}
              renderPropCell={(node, col) => renderEditablePropChip(node, col, true)}
              renderPropBadge={renderCompactPropBadge}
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
              renderPropCell={(node, col) => renderEditablePropChip(node, col, true)}
              addLabel={props.addLabel}
              keyboardActive={ownViewKeysActive()}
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
              onExitUp={props.onExitUp}
              onExitDown={props.onExitDown}
              resetTick={ctx.leaveTick()}
                  nodes={visibleNodes()}
                  chartKind={activeView().chartKind ?? "bar"}
                  groupBy={grp()}
                  metric={activeView().chartMetric ?? "count"}
                  valueField={activeView().chartValueField || numericColumns()[0] || ""}
                  colorMap={colorsForCol(grp())}
                  keyboardActive={ownViewKeysActive()}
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
        <LoadMoreBar ctx={ctx} />
      </div>

      <CollectionPopovers ctx={ctx} />
    </div>
  );
}
