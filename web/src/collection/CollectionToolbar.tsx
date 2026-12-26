import { createSignal, For, lazy, Loading, onCleanup, Show } from "solid-js";
import { Portal, type JSX } from "@solidjs/web";
import { isComputedField, type SavedBaseView } from "../api";
import { isNarrowViewport } from "../app/mobile";
import type { CollectionExportFormat } from "../exporting";
import { evaluateComputedField } from "../formulas";
import { iconForViewType, makeViewId } from "../collectionEngine";
import { isDateLikeColumn, sortFieldLabel, type ExtendedSavedBaseView } from "./collectionHelpers";
import type { DateGroupBucket } from "../api";
import {
  IconArrowUpDown,
  IconChevronDown,
  IconFilter,
  IconGroup,
  IconList,
  IconLock,
  IconPlus,
  IconSearch,
  IconUnlock,
} from "../Icons";
import type { CollectionCtx } from "./context";

const FilterPopover = lazy(() => import("./FilterPopover"), { export: "FilterPopover" });
const LabelsPopover = lazy(() => import("./LabelsPopover"), { export: "LabelsPopover" });
const PropertiesPopover = lazy(() => import("./PropertiesPopover"), { export: "PropertiesPopover" });
const SortPopover = lazy(() => import("./SortPopover"), { export: "SortPopover" });
const TemplatesPopover = lazy(() => import("./TemplatesPopover"), { export: "TemplatesPopover" });
const ViewsPopover = lazy(() => import("./ViewsPopover"), { export: "ViewsPopover" });

// On phones, .base-header-left/.base-header-right use horizontal touch scrolling, which creates
// a z-index: 0 stacking context on iOS Safari and paints popovers behind the sticky table.
// Portaling mobile popovers to document.body with a backdrop keeps every menu cleanly on top.
function MobileToolbarPopover(p: { onClose: () => void; children: JSX.Element }) {
  if (isNarrowViewport()) {
    return (
      <Portal>
        <div class="collection-toolbar-portal" onPointerDown={(e) => e.stopPropagation()}>
          <div
            class="mobile-sheet-backdrop"
            aria-hidden="true"
            onClick={(e) => {
              e.stopPropagation();
              p.onClose();
            }}
          />
          <Loading fallback={null}>{p.children}</Loading>
        </div>
      </Portal>
    );
  }
  return <Loading fallback={null}>{p.children}</Loading>;
}

// The collection header: view switcher, search, filter, sort, properties,
// grouping, page width, item count and load limit, and New / templates.
export function CollectionToolbar(p: { ctx: CollectionCtx }) {
  const {
    props,
    refs,
    openMenu,
    setOpenMenu,
    setCollapsedGroups,
    setExtraShown,
    customLimitDraft,
    setCustomLimitDraft,
    filterTab,
    setFilterTab,
    sortFocusKey,
    setSortFocusKey,
    searchOpen,
    setSearchOpen,
    searchQuery,
    setSearchQuery,
    tplMenuOpen,
    setTplMenuOpen,
    viewsEditPinned,
    setViewsEditPinned,
    setFocusedNodeId,
    setFocusedColIdx,
    isSharedModelField,
    poolNodes,
    fieldByCol,
    defaultEndDateField,
    viewsList,
    activeView,
    allColumns,
    defaultDateField,
    defaultChartGroupBy,
    numericColumns,
    visibleColumns,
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
    board,
    openColEditPopover,
    openAddPropPopover,
    refocusCollection,
    moveColumnOrder,
    patchViewById,
    patchActiveView,
    moveViewOrder,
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
    currentOptionsForCol,
    importToast,
    setImportToast,
    triggerToolbarAddNew,
    activeLabels,
  } = p.ctx;

  const [tabCtxMenu, setTabCtxMenu] = createSignal<{
    view: SavedBaseView;
    left: number;
    top: number;
  } | null>(null);
  let importToastTimer: number | undefined;
  onCleanup(() => {
    if (importToastTimer !== undefined) window.clearTimeout(importToastTimer);
  });

  function showImportToast(msg: string) {
    setImportToast(msg);
    if (importToastTimer !== undefined) window.clearTimeout(importToastTimer);
    importToastTimer = window.setTimeout(() => {
      setImportToast(null);
    }, 5500);
  }

  function duplicateSavedView(v: SavedBaseView) {
    const copy: SavedBaseView = {
      ...v,
      id: makeViewId(),
      name: `${v.name} copy`,
      filters: v.filters.map((f) => ({ ...f, id: makeViewId() })),
      sorts: v.sorts ? v.sorts.map((s) => ({ ...s })) : undefined,
    };
    props.onChangeViews([...viewsList(), copy], copy.id);
  }

  function deleteSavedView(id: string) {
    const list = viewsList();
    if (list.length <= 1) return;
    const next = list.filter((v) => v.id !== id);
    const nextActive = activeView().id === id ? next[0].id : activeView().id;
    props.onChangeViews(next, nextActive);
  }

  function handleExport(format: CollectionExportFormat) {
    // Formula and rollup columns are computed, not stored, so evaluate them for the file.
    const computed = (n: Parameters<typeof evaluateComputedField>[0], col: string) => {
      const f = fieldByCol(col);
      if (!f || !isComputedField(f)) return undefined;
      const res = evaluateComputedField(n, f, poolNodes(), props.formsByModel);
      return !res || res.error ? "" : res.display;
    };
    const name = props.exportName?.trim() || props.addLabel || activeView().name || "collection";
    const nodesSnapshot = visibleNodes();
    const colsSnapshot = visibleColumns();
    setOpenMenu(null);
    void import("../exporting").then(({ exportCollection }) => {
      exportCollection(name, nodesSnapshot, colsSnapshot, format, computed);
    });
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
      const [text, { parseCsvForCollection }] = await Promise.all([file.text(), import("../vaultTransfer")]);
      const parsed = parseCsvForCollection(text);
      const batch = parsed.rows.slice(0, 500);
      let imported = 0;
      for (const row of batch) {
        await props.onQuickCreate(row.title, row.props);
        imported += 1;
      }
      const inferredCols =
        parsed.inferredFields.length > 0
          ? parsed.inferredFields.map((f) => f.name)
          : parsed.headers.filter((h) => h.toLowerCase() !== "title");
      const colSummary =
        inferredCols.length > 0
          ? ` · inferred columns: ${inferredCols.slice(0, 5).join(", ")}${inferredCols.length > 5 ? ` +${inferredCols.length - 5}` : ""}`
          : "";
      showImportToast(`Imported ${imported} ${imported === 1 ? "row" : "rows"}${colSummary}`);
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
      const { parseMarkdownWithFrontmatter } = await import("../vaultTransfer");
      for (const file of files.slice(0, 100)) {
        const text = await file.text();
        const parsed = parseMarkdownWithFrontmatter(text, file.name);
        for (const note of parsed.slice(0, 200)) {
          await props.onQuickCreate(note.title, note.props, { body_md: note.body_md, models: note.models });
        }
      }
    };
    inp.click();
  }

  return (
    <>
    <div
      class={props.headerDraggable ? "base-header draggable" : "base-header"}
      onPointerDown={(e) => props.onHeaderPointerDown?.(e)}
    >
      <div class="base-header-left">
        <Show when={props.headerLeft}>{props.headerLeft}</Show>

        {/* Obsidian Bases View Switcher & Drill-Down View Manager Popover */}
        <div class="popover-anchor base-view-anchor-group" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            class={
              openMenu() === "views" || openMenu() === "newView" || openMenu() === "viewOptions"
                ? "base-view-trigger active"
                : (activeView().highlightRules?.length ?? 0) > 0
                  ? "base-view-trigger has-rules"
                  : "base-view-trigger"
            }
            onClick={() => {
              if (openMenu() === "views" || openMenu() === "newView" || openMenu() === "viewOptions") {
                setOpenMenu(null);
              } else {
                toggleMenu("views");
              }
            }}
            title="Switch, configure, or add views (V · , or Alt+⇧V configure · Alt+V add · ⇧V cycle)"
          >
            <span class="base-view-icon">{iconForViewType(activeView().type)}</span>
            <span>{activeView().name}</span>
            <span class="base-caret" aria-hidden="true">
              <IconChevronDown size={11} />
            </span>
          </button>

          <Show when={openMenu() === "views" || openMenu() === "newView" || openMenu() === "viewOptions"}>
            <MobileToolbarPopover
              onClose={() => {
                if (viewsEditPinned()) return;
                setOpenMenu(null);
              }}
            >
              <ViewsPopover
                startCreating={openMenu() === "newView"}
                startEditingActive={openMenu() === "viewOptions"}
                viewsList={viewsList()}
                activeView={activeView()}
                allColumns={allColumns()}
                numericColumns={numericColumns()}
                fieldTypes={Object.fromEntries(
                  allColumns()
                    .map((c) => [c, fieldByCol(c)?.widget ?? ""] as const)
                    .filter(([, w]) => w.length > 0),
                )}
                defaultBoardGroupKey={board().groupKey}
                defaultDateField={defaultDateField()}
                defaultEndDateField={defaultEndDateField()}
                defaultChartGroupBy={defaultChartGroupBy()}
                canImport={Boolean(props.onQuickCreate)}
                onChangeViews={props.onChangeViews}
                onPatchViewById={patchViewById}
                onMoveViewOrder={moveViewOrder}
                onEditingChange={setViewsEditPinned}
                onClose={() => {
                  // Hand keyboard focus back to the collection when closing the views menu.
                  const fromKeyboard =
                    openMenu() === "newView" || openMenu() === "views" || openMenu() === "viewOptions";
                  setViewsEditPinned(false);
                  setOpenMenu(null);
                  if (fromKeyboard) refocusCollection();
                }}
                onExport={handleExport}
                onImportCsv={handleImportCsvClick}
                onImportMarkdown={handleImportMarkdownClick}
              />
            </MobileToolbarPopover>
          </Show>
        </div>

        {/* Quiet Obsidian Bases-style results count right next to the view switcher */}
        <div class="popover-anchor" onPointerDown={(e) => e.stopPropagation()}>
          <Show
            when={supportsPageLimit()}
            fallback={
              <span class="base-count">
                {visibleNodes().length === 1
                  ? "1 result"
                  : `${visibleNodes().length} results`}
              </span>
            }
          >
            <button
              type="button"
              class={
                openMenu() === "limit"
                  ? "base-count base-count-btn active"
                  : "base-count base-count-btn"
              }
              title={
                remainingCount() > 0
                  ? `Showing ${displayedNodes().length} of ${visibleNodes().length} — click to change load limit`
                  : `${visibleNodes().length} results — click to set load limit`
              }
              onClick={() => {
                setCustomLimitDraft(activePageLimit() > 0 ? String(activePageLimit()) : "");
                toggleMenu("limit");
              }}
            >
              {remainingCount() > 0
                ? `${displayedNodes().length} of ${visibleNodes().length} results`
                : visibleNodes().length === 1
                  ? "1 result"
                  : `${visibleNodes().length} results`}
            </button>
            <Show when={openMenu() === "limit"}>
              <MobileToolbarPopover onClose={() => setOpenMenu(null)}>
                <div
                  class="base-popover"
                  style="left: 0; top: calc(100% + 4px); min-width: 215px"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div class="popover-label">Rows to display</div>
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
                            {lim === 0 ? "All rows" : `${lim} rows`}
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
              </MobileToolbarPopover>
            </Show>
          </Show>
        </div>

        {/* Custom Collection Status Labels (manual or live rule-based) */}
        <Show when={activeLabels().length > 0 || props.onChangeCollectionLabels}>
          <div class="popover-anchor base-labels-anchor" onPointerDown={(e) => e.stopPropagation()}>
            <div class="base-labels-strip">
              <For each={activeLabels()}>
                {(lbl) => {
                  const pillCol = () => (lbl.color === "amber" ? "yellow" : lbl.color);
                  return (
                    <button
                      type="button"
                      class={`npill npill-${pillCol()} base-col-label-pill`}
                      title={
                        props.onChangeCollectionLabels
                          ? `Collection label “${lbl.text}” — click to configure`
                          : lbl.text
                      }
                      onClick={() => {
                        if (props.onChangeCollectionLabels) toggleMenu("labels");
                      }}
                    >
                      <span class={`status-mini-dot ndot-${pillCol()}`} />
                      <span>{lbl.text}</span>
                    </button>
                  );
                }}
              </For>
              <Show when={props.onChangeCollectionLabels}>
                <button
                  type="button"
                  class={
                    openMenu() === "labels"
                      ? "ghost-tool active base-labels-add-btn"
                      : (props.collectionLabels?.length ?? 0) > 0
                        ? "ghost-tool base-labels-add-btn has-labels"
                        : "ghost-tool base-labels-add-btn"
                  }
                  title="Add or configure collection status labels (manual or live rules)"
                  onClick={() => toggleMenu("labels")}
                >
                  {activeLabels().length > 0 ? "+" : "+ Label"}
                </button>
              </Show>
            </div>
            <Show when={openMenu() === "labels" && props.onChangeCollectionLabels}>
              <MobileToolbarPopover onClose={() => setOpenMenu(null)}>
                <LabelsPopover
                  labels={props.collectionLabels ?? []}
                  activeIds={new Set(activeLabels().map((l) => l.id))}
                  allColumns={allColumns()}
                  numericColumns={numericColumns()}
                  isCalendarView={activeView().type === "calendar"}
                  onChange={(next) => props.onChangeCollectionLabels?.(next)}
                  onClose={() => {
                    setOpenMenu(null);
                    refocusCollection();
                  }}
                />
              </MobileToolbarPopover>
            </Show>
          </div>
        </Show>
      </div>

      {/* Right Controls: Obsidian Bases-style Sort / Group / Filter / Properties / Search / + New */}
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
        <Show when={activeView().locked}>
          <button
            type="button"
            class="ghost-tool active view-lock-pill"
            title="View layout & filters are locked — click to unlock"
            onClick={() => patchActiveView({ locked: undefined })}
          >
            <IconLock size={12} /> Locked
          </button>
        </Show>

        <Show when={!activeView().locked}>
          {/* Multi-Level Nested Sort Popover (Persistent Keyboard Focus!) */}
          <div class="popover-anchor">
            <button
              type="button"
              class={
                openMenu() === "sort" || hasCustomSort()
                  ? "ghost-tool active"
                  : "ghost-tool"
              }
              title={`Sort & multi-level nested sort (${props.pageKeys ? "Ctrl+S, or S on a row" : "S or Ctrl+S"})`}
              onClick={() => toggleMenu("sort")}
            >
              <IconArrowUpDown size={13} />
              <span>Sort</span>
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
              <MobileToolbarPopover onClose={() => setOpenMenu(null)}>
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
              </MobileToolbarPopover>
            </Show>
          </div>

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
                <IconGroup size={13} />
                <span>Group</span>
                <Show when={activeView().groupBy}>
                  <span class="tool-badge">
                    {activeView().groupBy}
                    {activeView().groupByDateBucket && activeView().groupByDateBucket !== "day"
                      ? ` · ${activeView().groupByDateBucket}`
                      : ""}
                  </span>
                </Show>
              </button>
              <Show when={openMenu() === "group"}>
                <MobileToolbarPopover onClose={() => setOpenMenu(null)}>
                  <div
                    class="base-popover"
                    style="right: 0; top: calc(100% + 4px); min-width: 224px"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div class="popover-label">Group rows by</div>
                    <div class="popover-list">
                      <button
                        type="button"
                        class={!activeView().groupBy ? "popover-item active" : "popover-item"}
                        onClick={() => {
                          patchActiveView({ groupBy: undefined, groupByDateBucket: undefined });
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
                              const isDate = isDateLikeColumn(col, fieldByCol(col));
                              patchActiveView({
                                groupBy: col,
                                groupByDateBucket: isDate
                                  ? (activeView().groupByDateBucket ?? "week")
                                  : undefined,
                              });
                              setCollapsedGroups({});
                              if (!isDate) setOpenMenu(null);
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
                    <Show when={activeView().groupBy}>
                      {(() => {
                        const ext = () => activeView() as ExtendedSavedBaseView;
                        const grpSort = () => ext().groupSortDir ?? "manual";
                        const hasChoices = () => Boolean(fieldByCol(activeView().groupBy!)?.choices?.length);
                        return (
                          <>
                            <div class="popover-divider" />
                            <div class="popover-label">Group order</div>
                            <div class="segmented" style="width: 100%; margin-top: 4px">
                              {(
                                [
                                  { id: "manual", label: "Manual" },
                                  { id: "asc", label: "A→Z" },
                                  { id: "desc", label: "Z→A" },
                                ] as const
                              ).map((opt) => (
                                <button
                                  type="button"
                                  style="flex: 1"
                                  class={grpSort() === opt.id ? "active" : ""}
                                  onClick={() =>
                                    patchActiveView({
                                      groupSortDir: opt.id === "manual" ? undefined : opt.id,
                                    } as Partial<SavedBaseView>)
                                  }
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                            <Show when={hasChoices()}>
                              <label
                                class="row"
                                style="gap: 6px; margin-top: 8px; padding: 2px 4px; font-size: 12px; cursor: pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={ext().groupHideEmpty !== false}
                                  onChange={(e) =>
                                    patchActiveView({
                                      groupHideEmpty: e.currentTarget.checked,
                                    } as Partial<SavedBaseView>)
                                  }
                                />
                                <span>Hide empty groups</span>
                              </label>
                            </Show>
                          </>
                        );
                      })()}
                    </Show>
                    <Show
                      when={
                        activeView().groupBy &&
                        isDateLikeColumn(activeView().groupBy!, fieldByCol(activeView().groupBy!))
                      }
                    >
                      <div class="popover-divider" />
                      <div class="popover-label">Date grouping</div>
                      <div class="segmented" style="width: 100%; margin-top: 4px">
                        {(["day", "week", "month"] as DateGroupBucket[]).map((bucket) => (
                          <button
                            type="button"
                            style="flex: 1"
                            class={(activeView().groupByDateBucket ?? "day") === bucket ? "active" : ""}
                            onClick={() => {
                              patchActiveView({ groupByDateBucket: bucket });
                              setCollapsedGroups({});
                            }}
                          >
                            {bucket[0].toUpperCase() + bucket.slice(1)}
                          </button>
                        ))}
                      </div>
                    </Show>
                  </div>
                </MobileToolbarPopover>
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
              <IconFilter size={13} />
              <span>Filter</span>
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
              <MobileToolbarPopover onClose={() => setOpenMenu(null)}>
                <FilterPopover
                  activeView={activeView()}
                  filterTab={filterTab()}
                  filterableFields={filterableFields()}
                  allColumns={allColumns()}
                  nodes={props.nodes}
                  poolNodes={poolNodes()}
                  hostNode={props.hostNode ? { id: props.hostNode.id, title: props.hostNode.title } : null}
                  fieldByCol={fieldByCol}
                  choicesForCol={(col) => currentOptionsForCol(col).choices}
                  resolveScriptField={resolveScriptField}
                  onToggleFilterPinned={toggleFilterPinned}
                  onToggleFilterEnabled={toggleFilterEnabled}
                  onSetFilterTab={setFilterTab}
                  onPatchActiveView={patchActiveView}
                  onClose={() => {
                    setOpenMenu(null);
                    refocusCollection();
                  }}
                />
              </MobileToolbarPopover>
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
                title="Show, hide, reorder, or edit properties (P · Alt+P to add)"
              >
                <IconList size={13} />
                <span>Properties</span>
              </button>

              <Show when={openMenu() === "properties"}>
                <MobileToolbarPopover onClose={() => setOpenMenu(null)}>
                  <PropertiesPopover
                    allColumns={allColumns()}
                    hiddenCols={activeView().hiddenCols ?? []}
                    sharedModelName={props.sharedModelName}
                    collectionTitle={props.exportName}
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
                    onPromoteToModel={
                      props.onPromoteToModel
                        ? (modelName) =>
                            props.onPromoteToModel?.(
                              modelName,
                              allColumns().filter((c) => c !== "page" && c !== "collection" && !isSharedModelField(c)),
                            )
                        : undefined
                    }
                    onClose={() => {
                      setOpenMenu(null);
                      refocusCollection();
                    }}
                  />
                </MobileToolbarPopover>
              </Show>
            </div>
          </Show>
        </Show>

        {/* Inline Quick Search */}
        <Show
          when={searchOpen() || searchQuery().trim().length > 0}
          fallback={
            <button
              type="button"
              class="ghost-tool base-search-trigger"
              title="Search rows in this collection (/ or F)"
              onClick={() => setSearchOpen(true)}
            >
              <IconSearch size={13} />
              <span>Search</span>
            </button>
          }
        >
          <div class="base-inline-search">
            <IconSearch size={12} class="muted" />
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
                  if ((e.ctrlKey || e.metaKey) && searchQuery().trim().length > 0 && first) {
                    e.currentTarget.blur();
                    if (e.shiftKey && props.onOpenNodeNewTab) {
                      props.onOpenNodeNewTab(first);
                    } else {
                      props.onOpenNode(first);
                    }
                    return;
                  }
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
              placeholder="Search… (↵ browse · Esc clear)"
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
                  ? `New ${props.addLabel || "page"} (N inline · ⇧N form · default template: "${activeDefaultTpl()!.name}")`
                  : `New ${props.addLabel || "page"} (N inline · ⇧N full form)`
              }
              onClick={() => triggerToolbarAddNew()}
            >
              <IconPlus size={13} />
              <span>New</span>
            </button>
            <Show when={props.onCreateFromTemplate || props.onNewTemplate || props.onAddWithView}>
              <button
                type="button"
                class={tplMenuOpen() ? "base-add-caret tpl-menu-trigger active" : "base-add-caret tpl-menu-trigger"}
                aria-expanded={tplMenuOpen() ? "true" : "false"}
                title="Templates (use, set default, edit, or create new template)"
                onClick={() => {
                  setOpenMenu(null);
                  setTplMenuOpen(!tplMenuOpen());
                }}
              >
                <IconChevronDown size={11} />
              </button>
              <Show when={tplMenuOpen()}>
                <MobileToolbarPopover onClose={() => setTplMenuOpen(false)}>
                  <TemplatesPopover
                    templates={props.itemTemplates ?? []}
                    defaultTemplateId={props.defaultTemplateId}
                    addLabel={props.addLabel}
                    onClose={() => setTplMenuOpen(false)}
                    onCreateFromTemplate={props.onCreateFromTemplate}
                    onSetDefaultTemplate={props.onSetDefaultTemplate}
                    onEditTemplate={props.onEditTemplate}
                    onDeleteTemplate={props.onDeleteTemplate}
                    onAddBlankNew={props.onAddBlankNew}
                    onAddWithView={props.onAddWithView}
                    onNewTemplate={props.onNewTemplate}
                  />
                </MobileToolbarPopover>
              </Show>
            </Show>
          </div>
            );
          })()}
        </Show>

        <Show when={!activeView().locked}>
          <Show when={props.onToggleItemWidth}>
            <button
              type="button"
              class={
                props.itemWidth === "full"
                  ? "ghost-tool collection-desktop-only base-secondary-tool active"
                  : "ghost-tool collection-desktop-only base-secondary-tool"
              }
              title={`Collection entry page width: ${props.itemWidth === "full" ? "Full" : "Standard"} (Shift+W)`}
              onClick={() => props.onToggleItemWidth?.()}
            >
              {props.itemWidth === "full" ? "↔ Full" : "↔ Std"}
            </button>
          </Show>

          <button
            type="button"
            class="ghost-tool base-secondary-tool"
            title="Lock this view's filters, sorts, and columns against accidental edits"
            onClick={() => {
              setOpenMenu(null);
              patchActiveView({ locked: true });
            }}
          >
            <IconUnlock size={13} />
          </button>
        </Show>

        <Show when={props.headerRight}>{props.headerRight}</Show>
      </div>
    </div>

    {/* Notion-style Saved View Tabs bar when 2+ saved views exist */}
    <Show when={viewsList().length >= 2}>
      <div
        class="base-view-tabs"
        role="tablist"
        aria-label="Saved views"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <For each={viewsList()}>
          {(v) => {
            const isCur = () => v.id === activeView().id;
            return (
              <div class={isCur() ? "base-view-tab-wrap active" : "base-view-tab-wrap"}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={isCur() ? "true" : "false"}
                  class={isCur() ? "base-view-tab active" : "base-view-tab"}
                  title={`${v.name} (right-click for options)`}
                  onClick={() => {
                    setTabCtxMenu(null);
                    if (!isCur()) props.onChangeViews(viewsList(), v.id);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setTabCtxMenu({
                      view: v,
                      left: Math.max(12, Math.min(e.clientX, window.innerWidth - 200)),
                      top: Math.max(12, Math.min(e.clientY, window.innerHeight - 190)),
                    });
                  }}
                >
                  <span class="base-view-icon">{iconForViewType(v.type)}</span>
                  <span class="base-view-tab-name">{v.name}</span>
                  <Show when={v.locked}>
                    <IconLock size={10} />
                  </Show>
                </button>
                <Show when={isCur()}>
                  <button
                    type="button"
                    class="base-view-tab-more"
                    title={`Options for "${v.name}"`}
                    aria-label={`Options for "${v.name}"`}
                    onClick={(e) => {
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      setTabCtxMenu((cur) =>
                        cur?.view.id === v.id
                          ? null
                          : {
                              view: v,
                              left: Math.max(12, Math.min(rect.left, window.innerWidth - 200)),
                              top: Math.max(12, Math.min(rect.bottom + 4, window.innerHeight - 190)),
                            },
                      );
                    }}
                  >
                    ⋯
                  </button>
                </Show>
              </div>
            );
          }}
        </For>
        <button
          type="button"
          class="base-view-tab-add"
          title="Add view (Alt+V)"
          onClick={() => setOpenMenu("newView")}
        >
          +
        </button>
      </div>
    </Show>

    <Show when={tabCtxMenu()}>
      {(cm) => (
        <Portal>
          <div
            style="position: fixed; inset: 0; z-index: 109"
            onClick={() => setTabCtxMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setTabCtxMenu(null);
            }}
          />
          <div
            class="base-popover"
            style={{
              position: "fixed",
              left: `${cm().left}px`,
              top: `${cm().top}px`,
              "min-width": "172px",
              "z-index": "110",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              class="popover-item"
              onClick={() => {
                const target = cm().view;
                setTabCtxMenu(null);
                if (target.id !== activeView().id) {
                  props.onChangeViews(viewsList(), target.id);
                }
                setOpenMenu("viewOptions");
              }}
            >
              <span>✎</span>
              <span>Rename / Edit</span>
            </button>
            <button
              type="button"
              class="popover-item"
              onClick={() => {
                const target = cm().view;
                setTabCtxMenu(null);
                duplicateSavedView(target);
              }}
            >
              <span>⧉</span>
              <span>Duplicate</span>
            </button>
            <button
              type="button"
              class="popover-item"
              onClick={() => {
                const target = cm().view;
                setTabCtxMenu(null);
                patchViewById(target.id, { locked: target.locked ? undefined : true });
              }}
            >
              <span>{cm().view.locked ? "🔓" : "🔒"}</span>
              <span>{cm().view.locked ? "Unlock view" : "Lock view"}</span>
            </button>
            <Show when={viewsList().length > 1}>
              <div class="popover-divider" />
              <button
                type="button"
                class="popover-item danger-text"
                onClick={() => {
                  const target = cm().view;
                  setTabCtxMenu(null);
                  deleteSavedView(target.id);
                }}
              >
                <span>×</span>
                <span>Delete view</span>
              </button>
            </Show>
          </div>
        </Portal>
      )}
    </Show>

    <Show when={importToast()}>
      {(msg) => (
        <div class="base-import-toast" role="status" onPointerDown={(e) => e.stopPropagation()}>
          <span>✓ {msg()}</span>
          <button
            type="button"
            class="filter-x"
            title="Dismiss"
            onClick={() => setImportToast(null)}
          >
            ×
          </button>
        </div>
      )}
    </Show>
    </>
  );
}

// The strip under the header listing explicitly pinned quick-filters.
// Regular active filters & multi-sorts are signaled by the highlighted Filter / Sort buttons in the toolbar.
export function CollectionFilterStrip(p: { ctx: CollectionCtx }) {
  const {
    activeView,
    patchActiveView,
    removeFilter,
    toggleFilterEnabled,
    toggleFilterPinned,
  } = p.ctx;

  const pinnedFilters = () => activeView().filters.filter((f) => f.pinned);

  return (
    <Show when={pinnedFilters().length > 0}>
      <div class="base-filters">
        <For each={pinnedFilters()}>
          {(f, idx) => (
            <>
              <Show when={idx() > 0}>
                <button
                  type="button"
                  class={f.join === "or" ? "filter-join-btn is-or" : "filter-join-btn"}
                  title={activeView().locked ? "View is locked" : "Click to switch AND / OR"}
                  disabled={Boolean(activeView().locked)}
                  onClick={() => {
                    if (activeView().locked) return;
                    patchActiveView({
                      filters: activeView().filters.map((x) =>
                        x.id === f.id ? { ...x, join: x.join === "or" ? "and" : "or" } : x,
                      ),
                    });
                  }}
                >
                  {f.join === "or" ? "OR" : "AND"}
                </button>
              </Show>
              <span
                class={[
                  "filter-pill",
                  "pinned",
                  f.disabled ? "disabled" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                title={
                  activeView().locked
                    ? "View is locked"
                    : f.disabled
                      ? "Click to enable this filter"
                      : "Click to pause/toggle this filter"
                }
                onClick={() => {
                  if (!activeView().locked) toggleFilterEnabled(f.id);
                }}
              >
                <Show when={!activeView().locked}>
                  <button
                    type="button"
                    class="filter-pin active"
                    title="Unpin quick filter"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleFilterPinned(f.id);
                    }}
                  >
                    ★
                  </button>
                </Show>
                <span class="muted">{f.field}</span>
                <span class="muted">{f.op.replace(/_/g, " ")}</span>
                <strong>{f.value}</strong>
                <Show when={!activeView().locked}>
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
                </Show>
              </span>
            </>
          )}
        </For>
      </div>
    </Show>
  );
}
