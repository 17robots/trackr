import type { BaseSortRule, ColumnSummaryAgg, SavedBaseView } from "../api";
import type { ExtendedColumnSummaryAgg } from "./collectionHelpers";
import type { CollectionState } from "./collectionState";

// Changes to the saved view: column order and visibility, filters, sort
// rules, manual row order, column summaries, and which toolbar menu is open.
export function createViewActions(deps: CollectionState) {
  const {
    props,
    refs,
    openMenu,
    setOpenMenu,
    setFilterTab,
    setSortFocusKey,
    viewsList,
    activeView,
    allColumns,
    visibleColumns,
    activeSorts,
    activeFilterScriptText,
    visibleNodes,
  } = deps;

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

  function focusSortKey(key: string) {
    setSortFocusKey(key);
    const applyFocus = () => {
      if (openMenu() !== "sort") return;
      const pop = refs.root?.querySelector(".sort-popover");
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

  function toggleMenu(menu: "views" | "viewOptions" | "filter" | "sort" | "group" | "properties" | "limit" | "labels" | "more") {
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
          const el = refs.root?.querySelector<HTMLElement>(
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
    // Manual order only applies with no sort rules, so drop them.
    patchActiveView({ sortField: "manual", sorts: [], manualOrder: filtered });
  }

  function setColSummary(col: string, agg: ColumnSummaryAgg | ExtendedColumnSummaryAgg) {
    const next = { ...(activeView().colSummaries ?? {}) };
    if (agg === "none") delete next[col];
    else next[col] = agg as ColumnSummaryAgg;
    patchActiveView({ colSummaries: next });
  }

  return {
    moveColumnOrder,
    moveVisibleColumnOrder,
    reorderColumnDrop,
    patchViewById,
    patchActiveView,
    moveViewOrder,
    removeFilter,
    focusSortKey,
    applySorts,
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
  };
}

export type ViewActions = ReturnType<typeof createViewActions>;
