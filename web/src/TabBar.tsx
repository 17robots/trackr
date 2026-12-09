import { createSignal, For, onCleanup, onSettled, Show } from "solid-js";
import type { TrackrNode } from "./api";
import { IconCheck, IconPlus, IconSearch, IconSidebar } from "./Icons";
import { TabPickerPopover, type TabPickerCandidate } from "./modals/TabPickerPopover";
import { createKeySelector } from "./reactive";
import type { SyncPillState } from "./syncStatus";
import type { ContainerTab, WorkspaceTab } from "./workspacePrefs";

export type SaveStatus = "idle" | "saving" | "saved" | "error" | "offline";

export interface TabBarProps<C extends TabPickerCandidate> {
  tabs: WorkspaceTab[];
  activeTabId: string | undefined;
  splitTabId: string | null;
  sidebarCollapsed: boolean;
  newTabPickerOpen: boolean;
  breadcrumbs: TrackrNode[];
  hasActiveContainer: boolean;
  containerTab: ContainerTab;
  expandedBlockId: number | null;
  openNodeId: number | null;
  editLayout: boolean;
  saveStatus?: SaveStatus;
  /** A synced device's sync state; absent on home and unsynced vaults. */
  syncPill?: SyncPillState | null;
  canReopenClosedTab?: boolean;
  tabDisplayInfo: (tab: WorkspaceTab) => { icon: string; title: string };
  getNewTabCandidates: (query: string) => C[];
  onToggleSidebar: () => void;
  onActivateTab: (tabId: string) => void;
  onToggleSplitView: (tabId?: string) => void;
  onCloseTab: (tabId: string) => void;
  onReorderTab?: (sourceTabId: string, targetTabId: string) => void;
  onDuplicateTab?: (tabId: string) => void;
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
  onToggleEditLayout: () => void;
  onOpenQuickOpen: () => void;
}

export function TabBar<C extends TabPickerCandidate>(props: TabBarProps<C>) {
  const isActiveTab = createKeySelector(() => props.activeTabId);
  const isSplitTab = createKeySelector(() => props.splitTabId);
  const [dragTabId, setDragTabId] = createSignal<string | null>(null);
  const [dropTargetTabId, setDropTargetTabId] = createSignal<string | null>(null);
  const [ctxMenu, setCtxMenu] = createSignal<{
    tab: WorkspaceTab;
    tabIndex: number;
    left: number;
    top: number;
  } | null>(null);

  onSettled(() => {
    const closeMenu = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && ctxMenu()) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setCtxMenu(null);
      }
    };
    window.addEventListener("click", closeMenu);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("click", closeMenu);
      window.removeEventListener("keydown", onKey, true);
    };
  });

  onCleanup(() => setCtxMenu(null));

  return (
    <div class="tabbar">
      <button
        type="button"
        class="tabbar-sidebar-btn"
        title={props.sidebarCollapsed ? "Open Sidebar (⌘\\)" : "Collapse Sidebar (⌘\\)"}
        onClick={() => props.onToggleSidebar()}
      >
        <IconSidebar size={15} />
      </button>
      <div class="tab-strip">
        <For each={props.tabs}>
          {(t, idx) => {
            const info = () => props.tabDisplayInfo(t);
            const isAct = () => isActiveTab(t.id);
            const isSplit = () => isSplitTab(t.id);
            const isDropTarget = () => dropTargetTabId() === t.id && dragTabId() !== t.id;
            return (
              <div
                class={
                  [
                    "ws-tab",
                    isAct() ? "active" : isSplit() ? "in-split" : "",
                    isDropTarget() ? "drag-over" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")
                }
                draggable={props.onReorderTab ? "true" : "false"}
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
                  if (e.button === 1) {
                    e.preventDefault();
                    props.onCloseTab(t.id);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const left = Math.min(e.clientX, window.innerWidth - 210);
                  const top = Math.min(e.clientY, window.innerHeight - 240);
                  setCtxMenu({ tab: t, tabIndex: idx(), left, top });
                }}
                title={`${info().title} · Drag to reorder · Right-click for options · Middle-click or Alt+W to close`}
              >
                <span class="ws-tab-icon">{info().icon}</span>
                <span class="ws-tab-title">{info().title}</span>
                <Show when={isSplit()}>
                  <span class="ws-tab-split-dot" title="Shown in Split Pane">◫</span>
                </Show>
                <button
                  type="button"
                  class="ws-tab-close"
                  title="Close tab (W / Alt+W)"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onCloseTab(t.id);
                  }}
                >
                  ×
                </button>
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
              <span class="muted" style="font-size: 10.5px">Alt+W</span>
            </button>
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
                <span class="muted" style="font-size: 10.5px">Alt+⇧T</span>
              </button>
            </Show>
          </div>
        )}
      </Show>

      <div class="popover-anchor new-tab-popover-anchor" style="flex-shrink: 0">
        <button
          type="button"
          class={props.newTabPickerOpen ? "tab-new-btn active" : "tab-new-btn"}
          title="New tab (T / Alt+T · Shift+click for quick picker)"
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
        <Show when={props.syncPill}>
          {(pill) => (
            <span class={`sync-status-pill tone-${pill().tone}`} title={pill().title}>
              {pill().label}
            </span>
          )}
        </Show>
        <Show when={props.saveStatus && props.saveStatus !== "idle"}>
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
        </Show>

        <Show when={props.breadcrumbs.length > 0 && props.containerTab === "layout" && props.openNodeId === null}>
          <div class="tabbar-crumbs">
            <For each={props.breadcrumbs}>
              {(crumb) => (
                <>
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
                  <span class="muted">/</span>
                </>
              )}
            </For>
          </div>
        </Show>

        <Show
          when={
            !props.editLayout &&
            props.hasActiveContainer &&
            props.containerTab === "layout" &&
            props.expandedBlockId === null &&
            props.openNodeId === null
          }
        >
          <button
            type="button"
            class="tabbar-pill active"
            title="Layout locked — click or press E to unlock"
            onClick={() => props.onToggleEditLayout()}
          >
            <IconCheck size={13} />
            <span>Locked</span>
          </button>
        </Show>

        <button
          type="button"
          class={props.splitTabId ? "tabbar-pill active" : "tabbar-pill"}
          title={props.splitTabId ? "Close Split View (Alt+S)" : "Split View Side-by-Side (Alt+S)"}
          onClick={() => props.onToggleSplitView()}
        >
          <span>◫</span>
          <span>Split</span>
        </button>

        <button
          type="button"
          class="tabbar-pill"
          title="Quick Open (⌘O · ⌘P for commands · ⌘J to capture)"
          onClick={() => props.onOpenQuickOpen()}
        >
          <IconSearch size={13} />
          <span class="kbd" style="font-size: 10px; padding: 0 4px">⌘O</span>
        </button>
      </div>
    </div>
  );
}
