import { createSignal, For, onCleanup, onSettled, Show } from "solid-js";
import { Portal } from "@solidjs/web";
import type { TrackrNode } from "./api";
import { IconPlus, IconSearch, IconSidebar } from "./Icons";
import { TabPickerPopover, type TabPickerCandidate } from "./modals/TabPickerPopover";
import { pageIcon } from "./pageView";
import { createKeySelector } from "./reactive";
import type { ContainerTab, WorkspaceTab } from "./workspacePrefs";

export type SaveStatus = "idle" | "saving" | "saved" | "error" | "offline";

export interface TabBarProps<C extends TabPickerCandidate> {
  tabs: WorkspaceTab[];
  activeTabId: string | undefined;
  splitTabId: string | null;
  sidebarCollapsed: boolean;
  newTabPickerOpen: boolean;
  breadcrumbs: TrackrNode[];
  containerTab: ContainerTab;
  saveStatus?: SaveStatus;
  onRetryConnect?: () => void;
  /** A synced device's sync state; absent on home and unsynced vaults. */
  canReopenClosedTab?: boolean;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onGoBack?: () => void;
  onGoForward?: () => void;
  tabDisplayInfo: (tab: WorkspaceTab) => { icon: string; title: string };
  getNewTabCandidates: (query: string) => C[];
  onToggleSidebar: () => void;
  onActivateTab: (tabId: string) => void;
  onToggleSplitView: (tabId?: string) => void;
  onCloseTab: (tabId: string) => void;
  onReorderTab?: (sourceTabId: string, targetTabId: string) => void;
  onDuplicateTab?: (tabId: string) => void;
  onTogglePinTab?: (tabId: string) => void;
  onOpenTabInNewWindow?: (tab: WorkspaceTab) => void;
  onCloseOtherTabs?: (tabId: string) => void;
  onCloseTabsToRight?: (tabId: string) => void;
  onReopenClosedTab?: () => void;
  onCopyTabLink?: (tab: WorkspaceTab) => void;
  onToggleNewTabPicker: () => void;
  onNewBlankTab: () => void;
  onCloseNewTabPicker: () => void;
  onSelectNewTabCandidate: (cand: C) => void;
  onSelectNewTabSplit: (cand: C) => void;
  onOpenBreadcrumb: (crumb: TrackrNode, newTab: boolean) => void;
  getBreadcrumbSiblings?: (crumb: TrackrNode) => TrackrNode[];
  onOpenQuickOpen: () => void;
  rightSidebarOpen?: boolean;
  onToggleRightSidebar?: () => void;
  stackedTabs?: boolean;
  onToggleStackedTabs?: () => void;
}

export function TabBar<C extends TabPickerCandidate>(props: TabBarProps<C>) {
  const isActiveTab = createKeySelector(() => props.activeTabId);
  const isSplitTab = createKeySelector(() => props.splitTabId);
  const [dragTabId, setDragTabId] = createSignal<string | null>(null);
  const [dropTargetTabId, setDropTargetTabId] = createSignal<string | null>(null);
  const [tabSheetOpen, setTabSheetOpen] = createSignal(false);
  const [crumbMenu, setCrumbMenu] = createSignal<{
    crumbId: number;
    siblings: TrackrNode[];
    left: number;
    top: number;
  } | null>(null);
  const [ctxMenu, setCtxMenu] = createSignal<{
    tab: WorkspaceTab;
    tabIndex: number;
    left: number;
    top: number;
  } | null>(null);

  onSettled(() => {
    const closeMenu = () => {
      setCtxMenu(null);
      setCrumbMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (ctxMenu() || crumbMenu() || tabSheetOpen())) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setCtxMenu(null);
        setCrumbMenu(null);
        setTabSheetOpen(false);
      }
    };
    window.addEventListener("click", closeMenu);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("click", closeMenu);
      window.removeEventListener("keydown", onKey, true);
    };
  });

  onCleanup(() => {
    setCtxMenu(null);
    setCrumbMenu(null);
  });

  return (
    <div class="tabbar">
      <button
        type="button"
        class="tabbar-sidebar-btn"
        aria-label={props.sidebarCollapsed ? "Open Sidebar" : "Collapse Sidebar"}
        title={props.sidebarCollapsed ? "Open Sidebar (⌘\\)" : "Collapse Sidebar (⌘\\)"}
        onClick={() => props.onToggleSidebar()}
      >
        <IconSidebar size={15} />
      </button>
      <Show when={props.onGoBack || props.onGoForward}>
        <div class="tabbar-nav-group tabbar-desktop-only">
          <button
            type="button"
            class="tabbar-nav-btn"
            disabled={!props.canGoBack}
            aria-label="Go back"
            title="Back (⌘Alt+←)"
            onClick={() => props.onGoBack?.()}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <button
            type="button"
            class="tabbar-nav-btn"
            disabled={!props.canGoForward}
            aria-label="Go forward"
            title="Forward (⌘Alt+→)"
            onClick={() => props.onGoForward?.()}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </div>
      </Show>
      <Show when={props.canGoBack && props.onGoBack}>
        <button
          type="button"
          class="tabbar-mobile-back tabbar-mobile-only"
          aria-label="Go back"
          title="Back"
          onClick={() => props.onGoBack?.()}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
      </Show>
      <div
        class="tab-strip"
        role="tablist"
        aria-label="Open tabs"
        onDblClick={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            props.onNewBlankTab();
          }
        }}
      >
        <For each={props.tabs}>
          {(t, idx) => {
            const info = () => props.tabDisplayInfo(t);
            const isAct = () => isActiveTab(t.id);
            const isSplit = () => isSplitTab(t.id);
            const isDropTarget = () => dropTargetTabId() === t.id && dragTabId() !== t.id;
            return (
              <div
                role="tab"
                aria-selected={isAct() ? "true" : "false"}
                tabindex={isAct() ? 0 : -1}
                class={
                  [
                    "ws-tab",
                    isAct() ? "active" : isSplit() ? "in-split" : "",
                    t.pinned ? "is-pinned" : "",
                    isDropTarget() ? "drag-over" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")
                }
                draggable={props.onReorderTab ? "true" : "false"}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    if (e.altKey) props.onToggleSplitView(t.id);
                    else props.onActivateTab(t.id);
                  }
                }}
                onDragStart={(e) => {
                  setDragTabId(t.id);
                  e.dataTransfer?.setData("text/x-trackr-tab", t.id);
                  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(e) => {
                  if (!dragTabId() || dragTabId() === t.id) return;
                  e.preventDefault();
                  if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                  setDropTargetTabId(t.id);
                }}
                onDragLeave={() => {
                  if (dropTargetTabId() === t.id) setDropTargetTabId(null);
                }}
                onDrop={(e) => {
                  const src = dragTabId();
                  setDragTabId(null);
                  setDropTargetTabId(null);
                  if (src && src !== t.id) {
                    e.preventDefault();
                    props.onReorderTab?.(src, t.id);
                  }
                }}
                onDragEnd={() => {
                  setDragTabId(null);
                  setDropTargetTabId(null);
                }}
                onClick={(e) => {
                  if (e.altKey) {
                    e.preventDefault();
                    props.onToggleSplitView(t.id);
                  } else {
                    props.onActivateTab(t.id);
                  }
                }}
                onAuxClick={(e) => {
                  if (e.button === 1 && !t.pinned) {
                    e.preventDefault();
                    props.onCloseTab(t.id);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const left = Math.min(e.clientX, window.innerWidth - 220);
                  const top = Math.min(e.clientY, window.innerHeight - 290);
                  setCtxMenu({ tab: t, tabIndex: idx(), left, top });
                }}
                title={
                  t.pinned
                    ? `${info().title} (Pinned) · Right-click to unpin · Links open in adjacent tab`
                    : `${info().title} · Drag to reorder · Right-click for options · Middle-click or ⌘W to close`
                }
              >
                <Show when={info().icon && info().icon !== "¶"}>
                  <span class="ws-tab-icon">{info().icon}</span>
                </Show>
                <span class="ws-tab-title">{info().title}</span>
                <Show when={isSplit()}>
                  <span class="ws-tab-split-dot" title="Shown in Split Pane">◫</span>
                </Show>
                <Show
                  when={!t.pinned}
                  fallback={
                    <button
                      type="button"
                      class="ws-tab-pin-indicator"
                      title="Pinned tab · Click to unpin"
                      aria-label={`Unpin tab ${info().title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onTogglePinTab?.(t.id);
                      }}
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M16 3l5 5-2 2-1.5-.5-3.5 3.5.5 3.5-2 2-3.5-3.5L4 20l5-5-3.5-3.5 2-2 3.5.5 3.5-3.5L14 5l2-2z" />
                      </svg>
                    </button>
                  }
                >
                  <button
                    type="button"
                    class="ws-tab-close"
                    title="Close tab (⌘W)"
                    aria-label={`Close tab ${info().title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onCloseTab(t.id);
                    }}
                  >
                    ×
                  </button>
                </Show>
              </div>
            );
          }}
        </For>
      </div>

      <Show when={ctxMenu()}>
        {(menu) => (
          <div
            class="tab-context-menu"
            style={{ left: `${menu().left}px`, top: `${menu().top}px` }}
            onClick={(e) => e.stopPropagation()}
          >
            <Show when={props.onTogglePinTab}>
              <button
                type="button"
                class="popover-item"
                onClick={() => {
                  props.onTogglePinTab?.(menu().tab.id);
                  setCtxMenu(null);
                }}
              >
                <span>{menu().tab.pinned ? "✕" : "📌"}</span>
                <span class="popover-item-label">{menu().tab.pinned ? "Unpin Tab" : "Pin Tab"}</span>
              </button>
            </Show>
            <Show when={menu().tab.id !== props.activeTabId}>
              <button
                type="button"
                class="popover-item"
                onClick={() => {
                  props.onToggleSplitView(menu().tab.id);
                  setCtxMenu(null);
                }}
              >
                <span>◫</span>
                <span class="popover-item-label">Open in Split Pane</span>
              </button>
            </Show>
            <Show when={props.onOpenTabInNewWindow}>
              <button
                type="button"
                class="popover-item"
                onClick={() => {
                  props.onOpenTabInNewWindow?.(menu().tab);
                  setCtxMenu(null);
                }}
              >
                <span>⬈</span>
                <span class="popover-item-label">Open in New Window</span>
                <span class="muted" style="font-size: 10.5px">⌘⇧N</span>
              </button>
            </Show>
            <Show when={props.onDuplicateTab}>
              <button
                type="button"
                class="popover-item"
                onClick={() => {
                  props.onDuplicateTab?.(menu().tab.id);
                  setCtxMenu(null);
                }}
              >
                <span>⧉</span>
                <span class="popover-item-label">Duplicate Tab</span>
              </button>
            </Show>
            <Show when={props.onCopyTabLink && menu().tab.containerTab !== "empty"}>
              <button
                type="button"
                class="popover-item"
                onClick={() => {
                  props.onCopyTabLink?.(menu().tab);
                  setCtxMenu(null);
                }}
              >
                <span>↗</span>
                <span class="popover-item-label">Copy Page Link</span>
              </button>
            </Show>
            <Show when={!menu().tab.pinned}>
              <div class="tab-ctx-sep" />
              <button
                type="button"
                class="popover-item"
                onClick={() => {
                  props.onCloseTab(menu().tab.id);
                  setCtxMenu(null);
                }}
              >
                <span>×</span>
                <span class="popover-item-label">Close Tab</span>
                <span class="muted" style="font-size: 10.5px">⌘W</span>
              </button>
            </Show>
            <Show when={props.onCloseOtherTabs && props.tabs.length > 1}>
              <button
                type="button"
                class="popover-item"
                onClick={() => {
                  props.onCloseOtherTabs?.(menu().tab.id);
                  setCtxMenu(null);
                }}
              >
                <span style="opacity: 0.6">⊘</span>
                <span class="popover-item-label">Close Other Tabs</span>
              </button>
            </Show>
            <Show when={props.onCloseTabsToRight && menu().tabIndex < props.tabs.length - 1}>
              <button
                type="button"
                class="popover-item"
                onClick={() => {
                  props.onCloseTabsToRight?.(menu().tab.id);
                  setCtxMenu(null);
                }}
              >
                <span style="opacity: 0.6">⇥</span>
                <span class="popover-item-label">Close Tabs to the Right</span>
              </button>
            </Show>
            <Show when={props.onReopenClosedTab && props.canReopenClosedTab}>
              <div class="tab-ctx-sep" />
              <button
                type="button"
                class="popover-item"
                onClick={() => {
                  props.onReopenClosedTab?.();
                  setCtxMenu(null);
                }}
              >
                <span>↺</span>
                <span class="popover-item-label">Reopen Closed Tab</span>
                <span class="muted" style="font-size: 10.5px">⌘⇧T</span>
              </button>
            </Show>
          </div>
        )}
      </Show>

      <div class="popover-anchor new-tab-popover-anchor" style="flex-shrink: 0">
        <button
          type="button"
          class={props.newTabPickerOpen ? "tab-new-btn active" : "tab-new-btn"}
          aria-label="New tab"
          title="New tab (⌘T · Shift+click for quick picker)"
          onClick={(e) => {
            if (e.shiftKey) props.onToggleNewTabPicker();
            else props.onNewBlankTab();
          }}
        >
          <IconPlus size={14} />
        </button>

        <Show when={props.newTabPickerOpen}>
          <TabPickerPopover
            mode="new-tab"
            getCandidates={props.getNewTabCandidates}
            onSelect={(cand) => props.onSelectNewTabCandidate(cand)}
            onSelectSplit={(cand) => props.onSelectNewTabSplit(cand)}
            onClose={props.onCloseNewTabPicker}
          />
        </Show>
      </div>

      {/* Right side of single slim bar: Quiet Save Pill + Breadcrumbs + Customize + Quick Jump */}
      <div class="tabbar-right">
        <Show when={props.saveStatus && props.saveStatus !== "idle"}>
          <Show
            when={props.saveStatus === "offline" && props.onRetryConnect}
            fallback={
              <span
                class={`save-status-pill status-${props.saveStatus}`}
                title={
                  props.saveStatus === "saving"
                    ? "Saving changes to local SQLite…"
                    : props.saveStatus === "saved"
                      ? "All changes saved locally"
                      : props.saveStatus === "offline"
                        ? "Disconnected from Trackr server"
                        : "Save failed — check connection"
                }
              >
                {props.saveStatus === "saving"
                  ? "◌ Saving…"
                  : props.saveStatus === "saved"
                    ? "✓ Saved"
                    : props.saveStatus === "offline"
                      ? "○ Offline"
                      : "! Save failed"}
              </span>
            }
          >
            <button
              type="button"
              class="save-status-pill status-offline is-action"
              title="Disconnected from Trackr server — click to reconnect"
              onClick={() => props.onRetryConnect?.()}
            >
              ○ Offline
            </button>
          </Show>
        </Show>

        <Show when={props.breadcrumbs.length > 0 && props.containerTab === "page"}>
          <div class="tabbar-crumbs">
            <For each={props.breadcrumbs}>
              {(crumb) => {
                const siblings = () => props.getBreadcrumbSiblings?.(crumb) ?? [];
                const isOpen = () => crumbMenu()?.crumbId === crumb.id;
                return (
                  <span class="breadcrumb-seg">
                    <button
                      type="button"
                      class="breadcrumb-btn"
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey) {
                          e.preventDefault();
                          props.onOpenBreadcrumb(crumb, true);
                        } else {
                          props.onOpenBreadcrumb(crumb, false);
                        }
                      }}
                    >
                      {crumb.title}
                    </button>
                    <Show when={siblings().length > 1}>
                      <button
                        type="button"
                        class={isOpen() ? "breadcrumb-caret active" : "breadcrumb-caret"}
                        title={`Switch sibling of ${crumb.title}`}
                        aria-label={`Show siblings of ${crumb.title}`}
                        aria-expanded={isOpen() ? "true" : "false"}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isOpen()) {
                            setCrumbMenu(null);
                            return;
                          }
                          const rect = e.currentTarget.getBoundingClientRect();
                          setCrumbMenu({
                            crumbId: crumb.id,
                            siblings: siblings(),
                            left: Math.min(rect.left, window.innerWidth - 230),
                            top: rect.bottom + 4,
                          });
                        }}
                      >
                        ▾
                      </button>
                    </Show>
                    <span class="muted">/</span>
                  </span>
                );
              }}
            </For>
          </div>
        </Show>

        <Show when={crumbMenu()}>
          {(cm) => (
            <Portal>
              <div
                class="tab-context-menu crumb-sibling-menu"
                style={{ left: `${cm().left}px`, top: `${cm().top}px` }}
                onClick={(e) => e.stopPropagation()}
              >
                <div class="popover-label" style="padding: 4px 10px 4px">Sibling Pages</div>
                <div class="crumb-sibling-list">
                  <For each={cm().siblings}>
                    {(sib) => (
                      <button
                        type="button"
                        class={sib.id === cm().crumbId ? "popover-item active" : "popover-item"}
                        onClick={(e) => {
                          setCrumbMenu(null);
                          props.onOpenBreadcrumb(sib, e.metaKey || e.ctrlKey);
                        }}
                      >
                        <span class="base-view-icon">{pageIcon(sib)}</span>
                        <span class="popover-item-label">{sib.title}</span>
                        <Show when={sib.id === cm().crumbId}>
                          <span class="popover-check">✓</span>
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </Portal>
          )}
        </Show>

        <Show when={props.onToggleStackedTabs}>
          <button
            type="button"
            class={props.stackedTabs ? "tabbar-pill tabbar-desktop-only active" : "tabbar-pill tabbar-desktop-only"}
            title={props.stackedTabs ? "Exit Stacked Tabs (Sliding Panes)" : "Stacked Tabs (Obsidian Sliding Panes)"}
            onClick={() => props.onToggleStackedTabs?.()}
          >
            <span>▤</span>
          </button>
        </Show>

        <button
          type="button"
          class={props.splitTabId ? "tabbar-pill tabbar-desktop-only active" : "tabbar-pill tabbar-desktop-only"}
          title={props.splitTabId ? "Close Split View (⌘⇧\\)" : "Split View Side-by-Side (⌘⇧\\)"}
          onClick={() => props.onToggleSplitView()}
        >
          <span>◫</span>
          <span>Split</span>
        </button>

        <Show when={props.onToggleRightSidebar}>
          <button
            type="button"
            class={props.rightSidebarOpen ? "tabbar-pill tabbar-desktop-only active" : "tabbar-pill tabbar-desktop-only"}
            title={props.rightSidebarOpen ? "Hide Right Inspector (⌘⇧I)" : "Show Right Inspector (⌘⇧I)"}
            aria-label="Toggle right sidebar inspector"
            onClick={() => props.onToggleRightSidebar?.()}
          >
            <span>◨</span>
          </button>
        </Show>

        <button
          type="button"
          class="tabbar-pill tabbar-desktop-only"
          title="Quick Open (⌘O · ⌘P for commands · ⌘J to capture)"
          onClick={() => props.onOpenQuickOpen()}
        >
          <IconSearch size={13} />
          <span class="kbd" style="font-size: 10px; padding: 0 4px">⌘O</span>
        </button>

        <button
          type="button"
          class="tabbar-mobile-count tabbar-mobile-only"
          aria-label={`Open tabs (${props.tabs.length})`}
          title="Switch or manage tabs"
          onClick={() => setTabSheetOpen(true)}
        >
          <span class="tabbar-mobile-count-box">{props.tabs.length}</span>
        </button>
      </div>

      <Show when={tabSheetOpen()}>
        <Portal>
          <div class="tab-switcher-backdrop" onClick={() => setTabSheetOpen(false)}>
            <div
              class="tab-switcher-sheet"
              role="dialog"
              aria-label="Open tabs"
              onClick={(e) => e.stopPropagation()}
            >
              <div class="tab-switcher-header">
                <strong>Tabs ({props.tabs.length})</strong>
                <div class="tab-switcher-header-actions">
                  <button
                    type="button"
                    class="btn compact primary"
                    onClick={() => {
                      setTabSheetOpen(false);
                      props.onNewBlankTab();
                    }}
                  >
                    + New tab
                  </button>
                  <button
                    type="button"
                    class="btn compact"
                    onClick={() => setTabSheetOpen(false)}
                  >
                    Done
                  </button>
                </div>
              </div>
              <div class="tab-switcher-list">
                <For each={props.tabs}>
                  {(t) => {
                    const info = () => props.tabDisplayInfo(t);
                    const isAct = () => isActiveTab(t.id);
                    return (
                      <div
                        class={isAct() ? "tab-switcher-row active" : "tab-switcher-row"}
                        onClick={() => {
                          props.onActivateTab(t.id);
                          setTabSheetOpen(false);
                        }}
                      >
                        <span class="tab-switcher-icon">{info().icon}</span>
                        <span class="tab-switcher-title">{info().title}</span>
                        <Show when={isAct()}>
                          <span class="tab-switcher-badge">Current</span>
                        </Show>
                        <button
                          type="button"
                          class="tab-switcher-close"
                          aria-label={`Close ${info().title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onCloseTab(t.id);
                            if (props.tabs.length <= 1) setTabSheetOpen(false);
                          }}
                        >
                          ×
                        </button>
                      </div>
                    );
                  }}
                </For>
              </div>
            </div>
          </div>
        </Portal>
      </Show>
    </div>
  );
}
