import { createEffect, createSignal, onCleanup, type Setter } from "solid-js";
import {
  makeTabId,
  normalizeTab,
  saveTabsState,
  type ContainerTab,
  type WorkspaceTab,
} from "../workspacePrefs";
import { clearPageViewStateForTab } from "./viewStateMemory";

interface UseTabManagerDeps {
  getFallbackPageId: () => number;
  getPersistContext: () => { connected: boolean; workspaceId: number; url: string };
  onClearOverlays?: () => void;
}

export function createTabManager(deps: UseTabManagerDeps) {
  const [tabs, setTabsRaw] = createSignal<WorkspaceTab[]>([]);
  // Every write goes through normalizeTab, so a tab only ever holds one page
  // whoever builds it (restored tabs, old-shape specs, patches).
  const setTabs = ((next: WorkspaceTab[] | ((prev: WorkspaceTab[]) => WorkspaceTab[])) =>
    setTabsRaw((prev) => (typeof next === "function" ? next(prev) : next).map(normalizeTab))) as Setter<WorkspaceTab[]>;
  const [activeTabId, setActiveTabId] = createSignal<string>("");
  const [splitTabId, setSplitTabId] = createSignal<string | null>(null);
  const [splitRatio, setSplitRatio] = createSignal<number>(50);
  const [splitOrientation, setSplitOrientation] = createSignal<"vertical" | "horizontal">("vertical");
  const [splitResizing, setSplitResizing] = createSignal(false);
  const [activePane, setActivePane] = createSignal<"primary" | "split">("primary");
  const [newTabPickerOpen, setNewTabPickerOpen] = createSignal(false);
  const [splitPickerOpen, setSplitPickerOpen] = createSignal(false);
  const [closedTabs, setClosedTabs] = createSignal<Omit<WorkspaceTab, "id">[]>([]);

  function pushClosedTab(tab: WorkspaceTab | undefined) {
    if (!tab || tab.containerTab === "empty") return;
    const { id: _id, ...snapshot } = tab;
    setClosedTabs((prev) => [snapshot, ...prev].slice(0, 15));
  }

  const canReopenClosedTab = () => closedTabs().length > 0;

  const activeTab = (): WorkspaceTab | null => {
    const list = tabs();
    if (list.length === 0) return null;
    return list.find((t) => t.id === activeTabId()) ?? list[0];
  };

  const currentPageId = (): number | null => activeTab()?.containerId ?? null;
  const containerTab = (): ContainerTab => activeTab()?.containerTab ?? "page";
  const expandedBlockId = (): number | null => activeTab()?.expandedBlockId ?? null;

  function primaryTabs(): WorkspaceTab[] {
    const sid = splitTabId();
    return sid ? tabs().filter((t) => t.id !== sid) : tabs();
  }

  function patchTabById(tabId: string, patch: Partial<Omit<WorkspaceTab, "id">>) {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, ...patch } : t)));
  }

  function patchActiveTab(patch: Partial<Omit<WorkspaceTab, "id">>) {
    const cur = activeTab();
    if (!cur) return;
    patchTabById(cur.id, patch);
  }

  function focusedTab(): WorkspaceTab | null {
    const sid = splitTabId();
    if (sid && activePane() === "split") {
      return tabs().find((t) => t.id === sid) ?? activeTab();
    }
    return activeTab();
  }

  function patchFocusedPaneTab(patch: Partial<Omit<WorkspaceTab, "id">>) {
    const ft = focusedTab();
    if (!ft) return;
    patchTabById(ft.id, patch);
  }

  function replaceContainerId(oldId: number, newId: number) {
    if (oldId === newId) return;
    setTabs((prev) =>
      prev.some((t) => t.containerId === oldId || t.graphFocusNodeId === oldId)
        ? prev.map((t) => ({
            ...t,
            containerId: t.containerId === oldId ? newId : t.containerId,
            graphFocusNodeId: t.graphFocusNodeId === oldId ? newId : t.graphFocusNodeId,
          }))
        : prev,
    );
    setClosedTabs((prev) =>
      prev.some((t) => t.containerId === oldId)
        ? prev.map((t) => (t.containerId === oldId ? { ...t, containerId: newId } : t))
        : prev,
    );
  }

  function setCurrentPageId(cid: number | null) {
    if (cid === null) {
      setTabs([]);
      setActiveTabId("");
      return;
    }
    const cur = activeTab();
    if (!cur) {
      const id = makeTabId();
      setTabs([
        {
          id,
          containerId: cid,
          containerTab: "page",
          expandedBlockId: null,
          openNodeId: null,
        },
      ]);
      setActiveTabId(id);
    } else {
      patchActiveTab({ containerId: cid });
    }
  }

  function setContainerTab(next: ContainerTab) {
    patchActiveTab({ containerTab: next });
  }

  function setExpandedBlockId(next: number | null) {
    patchActiveTab({ expandedBlockId: next });
  }

  function activateTab(tabId: string) {
    const target = tabs().find((t) => t.id === tabId);
    if (!target) return;
    const prevActive = activeTabId();
    if (splitTabId() === target.id && prevActive && prevActive !== target.id) {
      setSplitTabId(prevActive);
    }
    setActiveTabId(target.id);
  }

  function openInNewTab(opts: {
    containerId: number;
    containerTab?: ContainerTab;
    expandedBlockId?: number | null;
    graphFocusNodeId?: number | null;
    afterTabId?: string;
  }) {
    const id = makeTabId();
    const next: WorkspaceTab = {
      id,
      containerId: opts.containerId,
      containerTab: opts.containerTab ?? "page",
      expandedBlockId: opts.expandedBlockId ?? null,
      openNodeId: null,
      graphFocusNodeId: opts.graphFocusNodeId ?? null,
    };
    setTabs((prev) => {
      if (opts.afterTabId) {
        const idx = prev.findIndex((t) => t.id === opts.afterTabId);
        if (idx >= 0) {
          // Ensure the new unpinned tab lands after all pinned tabs
          let insertAt = idx + 1;
          while (insertAt < prev.length && prev[insertAt].pinned) insertAt++;
          const list = [...prev];
          list.splice(insertAt, 0, next);
          return list;
        }
      }
      return [...prev, next];
    });
    setActiveTabId(id);
    setNewTabPickerOpen(false);
  }

  function openBlankTab() {
    const fallbackCid = currentPageId() ?? deps.getFallbackPageId();
    deps.onClearOverlays?.();
    openInNewTab({
      containerId: fallbackCid,
      containerTab: "empty",
      expandedBlockId: null,
    });
  }

  function openTargetInSplit(spec: Omit<WorkspaceTab, "id">, _replaceCurrentSplit = false) {
    const curId = activeTabId();
    const sid = splitTabId();
    if (sid && sid !== curId) {
      setTabs((prev) => prev.map((t) => (t.id === sid ? { ...t, ...spec } : t)));
    } else {
      const id = makeTabId();
      setTabs((prev) => [...prev, { id, ...spec }]);
      setSplitTabId(id);
    }
    setActivePane("split");
    setNewTabPickerOpen(false);
    setSplitPickerOpen(false);
  }

  function closeSplitPane() {
    const sid = splitTabId();
    const closingSplit = sid ? tabs().find((t) => t.id === sid) : undefined;
    pushClosedTab(closingSplit);
    if (sid) clearPageViewStateForTab(sid);
    setSplitTabId(null);
    setSplitPickerOpen(false);
    setActivePane("primary");
    if (sid && tabs().length > 1) {
      setTabs((prev) => prev.filter((t) => t.id !== sid));
    }
  }

  function togglePinTab(tabId: string): boolean {
    const target = tabs().find((t) => t.id === tabId);
    if (!target) return false;
    const nextPinned = !target.pinned;
    setTabs((prev) => {
      const updated = prev.map((t) => (t.id === tabId ? { ...t, pinned: nextPinned } : t));
      const pinnedList = updated.filter((t) => t.pinned);
      const unpinnedList = updated.filter((t) => !t.pinned);
      return [...pinnedList, ...unpinnedList];
    });
    return nextPinned;
  }

  function closeTab(tabId: string, opts?: { force?: boolean }): boolean {
    const sid = splitTabId();
    if (sid && tabId === sid) {
      closeSplitPane();
      return true;
    }
    const prim = primaryTabs();
    const idx = prim.findIndex((t) => t.id === tabId);
    if (idx < 0) return false;
    if (prim[idx].pinned && !opts?.force) {
      return false;
    }
    pushClosedTab(prim[idx]);
    clearPageViewStateForTab(tabId);
    deps.onClearOverlays?.();
    if (prim.length <= 1) {
      const fallbackCid = prim[0]?.containerId ?? deps.getFallbackPageId();
      const blankId = makeTabId();
      const blankTab: WorkspaceTab = {
        id: blankId,
        containerId: fallbackCid,
        containerTab: "empty",
        expandedBlockId: null,
        openNodeId: null,
      };
      const splitObj = sid ? tabs().find((t) => t.id === sid) : undefined;
      setTabs(splitObj ? [blankTab, splitObj] : [blankTab]);
      setActiveTabId(blankId);
      return true;
    }
    const remaining = tabs().filter((t) => t.id !== tabId);
    const remainingPrim = prim.filter((t) => t.id !== tabId);
    setTabs(remaining);
    if (activeTabId() === tabId) {
      const fallback = remainingPrim[Math.min(idx, remainingPrim.length - 1)];
      if (fallback) setActiveTabId(fallback.id);
    }
    return true;
  }

  function reopenClosedTab(): boolean {
    const stack = closedTabs();
    if (stack.length === 0) return false;
    const [restored, ...rest] = stack;
    setClosedTabs(rest);
    deps.onClearOverlays?.();
    const cur = activeTab();
    if (cur && cur.containerTab === "empty") {
      patchTabById(cur.id, restored);
      setActivePane("primary");
      return true;
    }
    const id = makeTabId();
    setTabs((prev) => [...prev, { id, ...restored }]);
    setActiveTabId(id);
    setActivePane("primary");
    return true;
  }

  function activatePrimaryTabByIndex(index: number): boolean {
    const list = primaryTabs();
    if (list.length === 0) return false;
    const target = index >= 8 ? list[list.length - 1] : list[index];
    if (!target) return false;
    setActivePane("primary");
    activateTab(target.id);
    return true;
  }

  function reorderPrimaryTab(sourceTabId: string, targetTabId: string) {
    if (!sourceTabId || !targetTabId || sourceTabId === targetTabId) return;
    setTabs((prev) => {
      const list = [...prev];
      const fromIdx = list.findIndex((t) => t.id === sourceTabId);
      const toIdx = list.findIndex((t) => t.id === targetTabId);
      if (fromIdx < 0 || toIdx < 0) return prev;
      // Keep pinned tabs grouped on the left and unpinned tabs on the right
      if (Boolean(list[fromIdx].pinned) !== Boolean(list[toIdx].pinned)) return prev;
      const [moved] = list.splice(fromIdx, 1);
      list.splice(toIdx, 0, moved);
      return list;
    });
  }

  function duplicateTab(tabId: string) {
    const src = tabs().find((t) => t.id === tabId);
    if (!src) return;
    const { id: _id, pinned: _pinned, ...spec } = src;
    const newId = makeTabId();
    setTabs((prev) => {
      const list = [...prev];
      const idx = list.findIndex((t) => t.id === tabId);
      if (idx < 0) return prev;
      let insertAt = idx + 1;
      while (insertAt < list.length && list[insertAt].pinned) insertAt++;
      list.splice(insertAt, 0, { id: newId, ...spec, pinned: false });
      return list;
    });
    setActiveTabId(newId);
    setActivePane("primary");
  }

  function closeOtherTabs(keepTabId: string) {
    const sid = splitTabId();
    const keep = tabs().find((t) => t.id === keepTabId);
    if (!keep) return;
    for (const t of primaryTabs()) {
      if (t.id !== keepTabId && !t.pinned) pushClosedTab(t);
    }
    setTabs((prev) => {
      const kept = prev.filter((t) => t.id === keepTabId || Boolean(t.pinned) || (sid && t.id === sid));
      return kept.length > 0 ? kept : [keep];
    });
    setActiveTabId(keepTabId);
    setActivePane("primary");
  }

  function closeTabsToRight(tabId: string) {
    const prim = primaryTabs();
    const idx = prim.findIndex((t) => t.id === tabId);
    if (idx < 0 || idx >= prim.length - 1) return;
    const closable = prim.slice(idx + 1).filter((t) => !t.pinned);
    if (closable.length === 0) return;
    const toCloseIds = new Set(closable.map((t) => t.id));
    for (const t of closable) pushClosedTab(t);
    setTabs((prev) => prev.filter((t) => !toCloseIds.has(t.id)));
    if (toCloseIds.has(activeTabId())) {
      setActiveTabId(tabId);
    }
  }

  function stepOpenTab(delta: -1 | 1) {
    const list = primaryTabs();
    if (list.length <= 1) return;
    const idx = list.findIndex((t) => t.id === activeTabId());
    const next = list[(idx + delta + list.length) % list.length];
    if (next) {
      setActivePane("primary");
      activateTab(next.id);
    }
  }

  function swapSplitPanes() {
    const sid = splitTabId();
    const aid = activeTabId();
    if (!sid || !aid || sid === aid) return;
    setActiveTabId(sid);
    setSplitTabId(aid);
  }

  function promoteSplitToMain() {
    const sid = splitTabId();
    if (!sid) return;
    setSplitTabId(null);
    setSplitPickerOpen(false);
    setActivePane("primary");
    setActiveTabId(sid);
  }

  function toggleActivePaneFocus() {
    if (!splitTabId()) return;
    const next: "primary" | "split" = activePane() === "primary" ? "split" : "primary";
    setActivePane(next);
    if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    queueMicrotask(() => {
      if (typeof document === "undefined") return;
      const pane = document.querySelector(
        next === "split" ? ".canvas-split-pane" : ".canvas-primary-pane",
      );
      if (pane instanceof HTMLElement) {
        const target = pane.querySelector<HTMLElement>(
          '.cm-content[contenteditable="true"], .empty-tab-search-input, .page-title-input',
        );
        if (target && target.offsetParent !== null) {
          target.focus({ preventScroll: true });
        } else {
          pane.focus({ preventScroll: true });
        }
      }
    });
  }

  function toggleSplitView(targetTabId?: string) {
    const cur = activeTab();
    if (!cur) return;
    if (targetTabId) {
      if (splitTabId() === targetTabId) {
        closeSplitPane();
      } else if (targetTabId !== cur.id) {
        const oldSid = splitTabId();
        setSplitTabId(targetTabId);
        setSplitPickerOpen(false);
        setActivePane("split");
        if (oldSid && oldSid !== targetTabId && oldSid !== cur.id) {
          setTabs((prev) => prev.filter((t) => t.id !== oldSid));
        }
      }
      return;
    }
    if (splitTabId()) {
      closeSplitPane();
      return;
    }
    const id = makeTabId();
    const blankSplit: WorkspaceTab = {
      id,
      containerId: cur.containerId,
      containerTab: "empty",
      expandedBlockId: null,
      openNodeId: null,
    };
    setTabs((prev) => [...prev, blankSplit]);
    setSplitTabId(id);
    setSplitPickerOpen(false);
    setActivePane("split");
  }

  let activeResizeCleanup: (() => void) | null = null;
  onCleanup(() => {
    activeResizeCleanup?.();
    activeResizeCleanup = null;
  });

  function startSplitResize(e: PointerEvent) {
    e.preventDefault();
    const host = (e.currentTarget as HTMLElement | null)?.closest(".canvas-split-host");
    if (!(host instanceof HTMLElement)) return;
    const rect = host.getBoundingClientRect();
    if (rect.width <= 0) return;
    activeResizeCleanup?.();
    setSplitResizing(true);
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    let rafId = 0;
    let latestClientX = e.clientX;
    let latestClientY = e.clientY;
    const isHoriz = splitOrientation() === "horizontal";
    const onMove = (ev: PointerEvent) => {
      latestClientX = ev.clientX;
      latestClientY = ev.clientY;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const pct = isHoriz
          ? ((latestClientY - rect.top) / Math.max(1, rect.height)) * 100
          : ((latestClientX - rect.left) / Math.max(1, rect.width)) * 100;
        setSplitRatio(Math.round(Math.max(25, Math.min(75, pct)) * 10) / 10);
      });
    };
    const cleanup = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      setSplitResizing(false);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      if (activeResizeCleanup === cleanup) activeResizeCleanup = null;
    };
    activeResizeCleanup = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
  }

  function openGraphView(
    focusNodeId: number | null,
    opts?: { inNewTab?: boolean; inSplit?: boolean },
  ) {
    const curCid = currentPageId() ?? deps.getFallbackPageId();
    if (curCid === 0) return;
    if (opts?.inSplit) {
      if (containerTab() === "graph") {
        patchActiveTab({ containerTab: "page" });
      }
      openTargetInSplit(
        {
          containerId: curCid,
          containerTab: "graph",
          expandedBlockId: null,
          openNodeId: null,
          graphFocusNodeId: focusNodeId,
        },
        true,
      );
      return;
    }
    if (opts?.inNewTab) {
      if (containerTab() === "graph") {
        patchActiveTab({ containerTab: "page" });
      }
      openInNewTab({
        containerId: curCid,
        containerTab: "graph",
        graphFocusNodeId: focusNodeId,
      });
      return;
    }
    patchFocusedPaneTab({
      containerTab: "graph",
      graphFocusNodeId: focusNodeId,
      expandedBlockId: null,
    });
  }

  function closeGraphView() {
    patchFocusedPaneTab({ containerTab: "page" });
  }

  function openVaultHealthView(opts?: { inNewTab?: boolean; inSplit?: boolean }) {
    const curCid = focusedTab()?.containerId ?? currentPageId() ?? deps.getFallbackPageId();
    if (opts?.inSplit) {
      if (containerTab() === "health") {
        patchActiveTab({ containerTab: "page" });
      }
      openTargetInSplit(
        {
          containerId: curCid,
          containerTab: "health",
          expandedBlockId: null,
          openNodeId: null,
        },
        true,
      );
      return;
    }
    if (opts?.inNewTab) {
      if (containerTab() === "health") {
        patchActiveTab({ containerTab: "page" });
      }
      openInNewTab({
        containerId: curCid,
        containerTab: "health",
      });
      return;
    }
    patchFocusedPaneTab({
      containerTab: "health",
      expandedBlockId: null,
    });
  }

  function closeVaultHealthView() {
    patchFocusedPaneTab({ containerTab: "page" });
  }

  createEffect(
    () => {
      const ctx = deps.getPersistContext();
      return [ctx.connected, ctx.workspaceId, ctx.url, tabs(), activeTabId(), splitTabId(), splitRatio()] as const;
    },
    ([isConn, wsId, url, tabList, actId, spId, ratio]) => {
      if (!isConn || !wsId || !url || tabList.length === 0) return;
      saveTabsState({
        url,
        workspaceId: wsId,
        tabs: tabList,
        activeTabId: actId,
        splitTabId: spId,
        splitRatio: ratio,
      });
    },
  );

  return {
    tabs,
    setTabs,
    activeTabId,
    setActiveTabId,
    splitTabId,
    setSplitTabId,
    splitRatio,
    setSplitRatio,
    splitOrientation,
    setSplitOrientation,
    toggleSplitOrientation: () =>
      setSplitOrientation((o) => (o === "vertical" ? "horizontal" : "vertical")),
    splitResizing,
    activePane,
    setActivePane,
    newTabPickerOpen,
    setNewTabPickerOpen,
    splitPickerOpen,
    setSplitPickerOpen,
    activeTab,
    currentPageId,
    containerTab,
    expandedBlockId,
    primaryTabs,
    focusedTab,
    patchTabById,
    patchActiveTab,
    patchFocusedPaneTab,
    replaceContainerId,
    setCurrentPageId,
    setContainerTab,
    setExpandedBlockId,
    activateTab,
    openInNewTab,
    openBlankTab,
    openTargetInSplit,
    closeSplitPane,
    togglePinTab,
    closeTab,
    canReopenClosedTab,
    reopenClosedTab,
    activatePrimaryTabByIndex,
    reorderPrimaryTab,
    duplicateTab,
    closeOtherTabs,
    closeTabsToRight,
    stepOpenTab,
    swapSplitPanes,
    promoteSplitToMain,
    toggleActivePaneFocus,
    toggleSplitView,
    startSplitResize,
    openGraphView,
    closeGraphView,
    openVaultHealthView,
    closeVaultHealthView,
  };
}
