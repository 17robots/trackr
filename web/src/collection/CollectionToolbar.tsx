import { For, lazy, Loading, onCleanup, Show } from "solid-js";
import { Portal, type JSX } from "@solidjs/web";
import { isComputedField, type SavedBaseView } from "../api";
import { isNarrowViewport } from "../app/mobile";
import type { CollectionExportFormat } from "../exporting";
import { evaluateComputedField } from "../formulas";
import { isDateLikeColumn, sortFieldLabel, type ExtendedSavedBaseView } from "./collectionHelpers";
import type { DateGroupBucket } from "../api";
import {
  IconArrowUpDown,
  IconChevronDown,
  IconChevronsUpDown,
  IconFilter,
  IconGroup,
  IconList,
  IconLock,
  IconPlus,
  IconSearch,
  IconSettings,
  IconUnlock,
  ViewTypeIcon,
} from "../Icons";
import type { CollectionCtx } from "./context";
import { usePopoverAlign } from "./popoverAlign";
import { filterOpLabel, formatFilterValueDisplay } from "./filterOperators";

const FilterPopover = lazy(() => import("./FilterPopover"), { export: "FilterPopover" });
const LabelsPopover = lazy(() => import("./LabelsPopover"), { export: "LabelsPopover" });
const PropertiesPopover = lazy(() => import("./PropertiesPopover"), { export: "PropertiesPopover" });
const SortPopover = lazy(() => import("./SortPopover"), { export: "SortPopover" });
const TemplatesPopover = lazy(() => import("./TemplatesPopover"), { export: "TemplatesPopover" });
const ViewCustomizeDrawer = lazy(() => import("./ViewCustomizeDrawer"), { export: "ViewCustomizeDrawer" });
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
    totalRowCount,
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

  const groupPopoverPos = usePopoverAlign(224, () => openMenu() === "group");
  const morePopoverPos = usePopoverAlign(224, () => openMenu() === "more");
  const hasSecondaryActive = () =>
    Boolean(activeView().groupBy) || (activeView().hiddenCols?.length ?? 0) > 0;
  const customizeBadgeCount = () => activeView().highlightRules?.length ?? 0;

  return (
    <>
    <div
      class={props.headerDraggable ? "base-header draggable" : "base-header"}
      onPointerDown={(e) => props.onHeaderPointerDown?.(e)}
    >
      <div class="base-header-left">
        <Show when={props.headerLeft}>{props.headerLeft}{" "}</Show>

        {/* Lean View Switcher Popover (switch, reorder, add views) */}
        <div class="popover-anchor base-view-anchor-group" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            class={
              openMenu() === "views" || openMenu() === "newView"
                ? "base-view-trigger active"
                : "base-view-trigger"
            }
            onClick={() => {
              if (openMenu() === "views" || openMenu() === "newView") {
                setOpenMenu(null);
              } else {
                toggleMenu("views");
              }
            }}
            title="Switch or add views (V · Alt+V add · ⇧V cycle)"
          >
            <span class="base-view-icon">
              <ViewTypeIcon type={activeView().type} size={15} />
            </span>{" "}
            <span>{activeView().name}</span>{" "}
            <span class="base-caret" aria-hidden="true">
              <IconChevronsUpDown size={13} />
            </span>
          </button>

          <Show when={openMenu() === "views" || openMenu() === "newView"}>
            <MobileToolbarPopover
              onClose={() => {
                setOpenMenu(null);
              }}
            >
              <ViewsPopover
                startCreating={openMenu() === "newView"}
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
                onChangeViews={props.onChangeViews}
                onMoveViewOrder={moveViewOrder}
                onCustomizeView={(v) => {
                  if (v.id !== activeView().id) {
                    props.onChangeViews(viewsList(), v.id);
                  }
                  setOpenMenu("viewOptions");
                }}
                onClose={() => {
                  const fromKeyboard = openMenu() === "newView" || openMenu() === "views";
                  setViewsEditPinned(false);
                  setOpenMenu(null);
                  if (fromKeyboard) refocusCollection();
                }}
              />
            </MobileToolbarPopover>
          </Show>
        </div>

        {/* Quiet item count right next to the view switcher */}
        <div class="popover-anchor" onPointerDown={(e) => e.stopPropagation()}>
          <Show
            when={supportsPageLimit()}
            fallback={
              <span class="base-count">
                {totalRowCount() === 1
                  ? "1 item"
                  : `${totalRowCount()} items`}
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
                  ? `Showing ${displayedNodes().length} of ${totalRowCount()} items — click to change load limit`
                  : `${totalRowCount()} ${totalRowCount() === 1 ? "item" : "items"} — click to set load limit`
              }
              onClick={() => {
                setCustomLimitDraft(activePageLimit() > 0 ? String(activePageLimit()) : "");
                toggleMenu("limit");
              }}
            >
              {remainingCount() > 0
                ? `${displayedNodes().length} of ${totalRowCount()} items`
                : totalRowCount() === 1
                  ? "1 item"
                  : `${totalRowCount()} items`}
            </button>
            <Show when={openMenu() === "limit"}>
              <MobileToolbarPopover onClose={() => setOpenMenu(null)}>
                <div
                  class="base-popover"
                  style="left: 0; top: calc(100% + 4px); min-width: 215px"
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
              </MobileToolbarPopover>
            </Show>
          </Show>
        </div>

        {/* Active Collection Status Labels (adding/editing labels also lives in overflow ⋯) */}
        <Show when={activeLabels().length > 0 || (openMenu() === "labels" && props.onChangeCollectionLabels)}>
          <div class="popover-anchor base-labels-anchor" onPointerDown={(e) => e.stopPropagation()}>
            <Show when={activeLabels().length > 0}>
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
              </div>
            </Show>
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

      {/* Right Controls: Sort / Filter / Search / + New / Customize / Overflow ⋯ */}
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
          {/* Multi-Level Nested Sort Popover */}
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
        </Show>

        {/* Inline Quick Search */}
        <Show
          when={searchOpen() || searchQuery().trim().length > 0}
          fallback={
            <button
              type="button"
              class="ghost-tool base-search-trigger"
              title="Search items in this collection (/ or F)"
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
                  ? `New ${props.addLabel || "item"} (N inline · ⇧N form · default template: "${activeDefaultTpl()!.name}")`
                  : `New ${props.addLabel || "item"} (N inline · ⇧N full form)`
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

        {/* Dedicated Customize View Inspector Trigger */}
        <Show when={!activeView().locked}>
          <button
            type="button"
            class={
              openMenu() === "viewOptions" || customizeBadgeCount() > 0
                ? "ghost-tool active"
                : "ghost-tool"
            }
            title="Customize view layout & highlight rules (, or Alt+⇧V)"
            onClick={() => toggleMenu("viewOptions")}
          >
            <IconSettings size={13} />
            <span>Customize</span>
            <Show when={customizeBadgeCount() > 0}>
              <span class="tool-badge">{customizeBadgeCount()}</span>
            </Show>
          </button>
        </Show>

        {/* Overflow ⋯ Menu: Group, Properties, Labels, Width, Lock, Export & Import */}
        <div class="popover-anchor">
          <button
            type="button"
            class={
              openMenu() === "more" ||
              openMenu() === "group" ||
              openMenu() === "properties" ||
              hasSecondaryActive()
                ? "ghost-tool active base-more-trigger"
                : "ghost-tool base-more-trigger"
            }
            title="More options (Group, Properties, Labels, Width, Lock, Export & Import)"
            aria-label="More collection options"
            aria-expanded={openMenu() === "more" ? "true" : "false"}
            onClick={() => toggleMenu("more")}
          >
            <span>⋯</span>
          </button>

          <Show when={openMenu() === "more"}>
            <MobileToolbarPopover onClose={() => setOpenMenu(null)}>
              <div
                ref={morePopoverPos.ref}
                class="base-popover collection-more-popover"
                style={`${morePopoverPos.alignStyle()}; top: calc(100% + 4px); min-width: 224px`}
                onClick={(e) => e.stopPropagation()}
              >
                <Show when={!activeView().locked}>
                  <div class="popover-label">View &amp; Display</div>
                  <div class="popover-list">
                    <Show
                      when={
                        (activeView().type === "table" || activeView().type === "list") &&
                        allColumns().length > 0
                      }
                    >
                      <button
                        type="button"
                        class={activeView().groupBy ? "popover-item active" : "popover-item"}
                        onClick={() => setOpenMenu("group")}
                      >
                        <IconGroup size={13} />
                        <span class="popover-item-label">Group items</span>
                        <span class="popover-item-meta">{activeView().groupBy || "None"}</span>
                      </button>
                    </Show>
                    <Show when={allColumns().length > 0 || props.onSaveFieldSpec || props.onAddProperty}>
                      <button
                        type="button"
                        class={(activeView().hiddenCols?.length ?? 0) > 0 ? "popover-item active" : "popover-item"}
                        onClick={() => setOpenMenu("properties")}
                      >
                        <IconList size={13} />
                        <span class="popover-item-label">Properties</span>
                        <span class="popover-item-meta">
                          {(activeView().hiddenCols?.length ?? 0) > 0
                            ? `${activeView().hiddenCols!.length} hidden`
                            : "P"}
                        </span>
                      </button>
                    </Show>
                    <Show when={props.onChangeCollectionLabels}>
                      <button
                        type="button"
                        class={activeLabels().length > 0 ? "popover-item active" : "popover-item"}
                        onClick={() => setOpenMenu("labels")}
                      >
                        <span style="width: 13px; text-align: center">●</span>
                        <span class="popover-item-label">Status labels</span>
                        <Show when={activeLabels().length > 0}>
                          <span class="popover-item-meta">{activeLabels().length}</span>
                        </Show>
                      </button>
                    </Show>
                    <Show when={props.onToggleItemWidth}>
                      <button
                        type="button"
                        class={props.itemWidth === "full" ? "popover-item active" : "popover-item"}
                        title="Collection & item page width (Shift+W)"
                        onClick={() => {
                          props.onToggleItemWidth?.();
                          setOpenMenu(null);
                        }}
                      >
                        <span style="width: 13px; text-align: center">↔</span>
                        <span class="popover-item-label">
                          Width: {props.itemWidth === "full" ? "Full" : "Standard"}
                        </span>
                        <span class="popover-item-meta">⇧W</span>
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="popover-item"
                      title="Lock this view's filters, sorts, and columns against accidental edits"
                      onClick={() => {
                        setOpenMenu(null);
                        patchActiveView({ locked: true });
                      }}
                    >
                      <IconUnlock size={13} />
                      <span class="popover-item-label">Lock view</span>
                    </button>
                  </div>
                  <div class="popover-divider" />
                </Show>

                <div class="popover-label">Export</div>
                <div class="popover-list">
                  <button
                    type="button"
                    class="popover-item"
                    title="Export visible items and columns as CSV"
                    onClick={() => handleExport("csv")}
                  >
                    <span class="popover-item-label">Export CSV</span>
                    <span class="popover-item-meta">.csv</span>
                  </button>
                  <button
                    type="button"
                    class="popover-item"
                    title="Export visible items as one Markdown file"
                    onClick={() => handleExport("md")}
                  >
                    <span class="popover-item-label">Export Markdown</span>
                    <span class="popover-item-meta">.md</span>
                  </button>
                  <button
                    type="button"
                    class="popover-item"
                    title="Export visible items as JSON"
                    onClick={() => handleExport("json")}
                  >
                    <span class="popover-item-label">Export JSON</span>
                    <span class="popover-item-meta">.json</span>
                  </button>
                </div>

                <Show when={props.onQuickCreate}>
                  <div class="popover-divider" />
                  <div class="popover-label">Import</div>
                  <div class="popover-list">
                    <button
                      type="button"
                      class="popover-item"
                      title="Import items from a CSV file"
                      onClick={() => handleImportCsvClick()}
                    >
                      <span class="popover-item-label">Import CSV…</span>
                      <span class="popover-item-meta">.csv</span>
                    </button>
                    <button
                      type="button"
                      class="popover-item"
                      title="Import Markdown (.md) pages with YAML frontmatter"
                      onClick={() => handleImportMarkdownClick()}
                    >
                      <span class="popover-item-label">Import Markdown…</span>
                      <span class="popover-item-meta">.md</span>
                    </button>
                  </div>
                </Show>
              </div>
            </MobileToolbarPopover>
          </Show>

          {/* Secondary Popovers mounted on demand (from overflow ⋯ or keyboard shortcuts) */}
          <Show
            when={
              !activeView().locked &&
              openMenu() === "group" &&
              (activeView().type === "table" || activeView().type === "list") &&
              allColumns().length > 0
            }
          >
            <MobileToolbarPopover onClose={() => setOpenMenu(null)}>
              <div
                ref={groupPopoverPos.ref}
                class="base-popover"
                style={`${groupPopoverPos.alignStyle()}; top: calc(100% + 4px); min-width: 224px`}
                onClick={(e) => e.stopPropagation()}
              >
                <div class="popover-label">Group items by</div>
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

          <Show
            when={
              !activeView().locked &&
              openMenu() === "properties" &&
              (allColumns().length > 0 || props.onSaveFieldSpec || props.onAddProperty)
            }
          >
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

        <Show when={props.headerRight}>{props.headerRight}</Show>
      </div>
    </div>

    {/* Dedicated Customize View Inspector Drawer (separate from the View switcher dropdown) */}
    <Show when={openMenu() === "viewOptions" && !activeView().locked}>
      <Loading fallback={null}>
        <ViewCustomizeDrawer
          viewsList={viewsList()}
          activeView={activeView()}
          allColumns={allColumns()}
          numericColumns={numericColumns()}
          defaultBoardGroupKey={board().groupKey}
          defaultDateField={defaultDateField()}
          defaultEndDateField={defaultEndDateField()}
          defaultChartGroupBy={defaultChartGroupBy()}
          onChangeViews={props.onChangeViews}
          onPatchViewById={patchViewById}
          onClose={() => {
            setViewsEditPinned(false);
            setOpenMenu(null);
            refocusCollection();
          }}
        />
      </Loading>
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

// Always-visible active filter summary strip under the collection header:
// shows all active visual rules (pinned and unpinned) and active filter scripts
// with per-chip remove `×` and 1-click "Clear all".
export function CollectionFilterStrip(p: { ctx: CollectionCtx }) {
  const {
    activeView,
    activeFilterScriptText,
    patchActiveView,
    removeFilter,
    toggleFilterEnabled,
    toggleFilterPinned,
    setOpenMenu,
    setFilterTab,
  } = p.ctx;

  const allFilters = () => activeView().filters;
  const hasAny = () => allFilters().length > 0 || activeFilterScriptText().length > 0;

  return (
    <Show when={hasAny()}>
      <div class="base-filters">
        <For each={allFilters()}>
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
                  f.pinned ? "pinned" : "",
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
                    class={f.pinned ? "filter-pin active" : "filter-pin"}
                    title={f.pinned ? "Unpin quick filter" : "Pin quick filter"}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleFilterPinned(f.id);
                    }}
                  >
                    ★
                  </button>
                </Show>
                <span class="muted">{f.field}</span>
                <span class="muted">{filterOpLabel(f.op)}</span>
                <Show when={f.value}>
                  <strong>{formatFilterValueDisplay(f.value)}</strong>
                </Show>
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
        <Show when={activeFilterScriptText().length > 0}>
          <span
            class="filter-pill"
            title={
              activeView().locked
                ? `Filter script: ${activeFilterScriptText()}`
                : `Edit filter script: ${activeFilterScriptText()}`
            }
            onClick={() => {
              if (activeView().locked) return;
              setFilterTab("script");
              setOpenMenu("filter");
            }}
          >
            <span class="muted">ƒ</span>
            <strong style="max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
              {activeFilterScriptText()}
            </strong>
            <Show when={!activeView().locked}>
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
            </Show>
          </span>
        </Show>
        <Show when={!activeView().locked}>
          <button
            type="button"
            class="link-btn"
            style="font-size: 11px; margin-left: 4px"
            title="Clear all active filters"
            onClick={() => patchActiveView({ filters: [], filterScript: undefined })}
          >
            Clear all
          </button>
        </Show>
      </div>
    </Show>
  );
}
