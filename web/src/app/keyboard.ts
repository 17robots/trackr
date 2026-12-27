// The app-wide keydown listener. App installs it on window in the capture
// phase, so it sees every key before CodeMirror, inputs or components do.
// Single keys are routed through resolveShortcutScope (see shortcuts.ts);
// modifier shortcuts and Escape (close the topmost overlay) apply everywhere.

import { createSignal, type Accessor, type Setter } from "solid-js";
import type { PageBlock, TrackrNode } from "../api";
import type { Automation } from "../automations/model";
import type { PaletteMode } from "../CommandPalette";
import type { ReportDef } from "../reports";
import { componentOwnsKey, isTypingTarget, kbdFocusedBlockEl, resolveShortcutScope } from "../shortcuts";
import {
  HOTKEY_ACTIONS,
  HOTKEYS_CHANGE_EVENT,
  loadCustomHotkeys,
  serializeHotkeyEvent,
  type CustomHotkeysMap,
  type HotkeyActionId,
} from "../hotkeys";
import { runVimWrite } from "../editor/vimWrite";
import type { PageSettingsTab } from "../PageSettingsView";
import type { ContainerTab, ThemeId, WorkspaceTab } from "../workspacePrefs";
import type {
  AddBlockKind,
  AddBlockScope,
  AutoModalState,
  NewPageModalState,
  CreateModalState,
  ModelModalState,
  MoveParentTarget,
  PeekState,
} from "./modalState";
import { isCollectionPage } from "../pageView";
import { pageTileTarget } from "../pageTile";
import { isCanvasPageNode } from "../canvasDiagram";
import { canEdit, VIEW_ONLY_MESSAGE } from "./access";

export interface AppKeyDeps {
  confirmDialog?: Accessor<unknown>;
  resolvingOfflineConflict?: Accessor<unknown>;
  setResolvingOfflineConflict?: (v: null) => void;
  accountsModal?: Accessor<unknown>;
  setAccountsModal?: (v: null) => void;
  importModalSource?: Accessor<unknown>;
  setImportModalSource?: (v: null) => void;
  activityFeedOpen?: Accessor<boolean>;
  setActivityFeedOpen?: (v: boolean) => void;
  intakeFormId: Accessor<number | null>;
  sidebarCollapsed: Accessor<boolean>;
  setSidebarCollapsed: (next: boolean) => void;
  rightSidebarOpen?: Accessor<boolean>;
  setRightSidebarOpen?: (next: boolean) => void;
  zenMode: Accessor<boolean>;
  setZenMode: (next: boolean) => void;
  toggleZenMode: () => void;
  theme: Accessor<ThemeId>;
  selectTheme: (next: ThemeId) => void;
  setVaultOpen: Setter<boolean>;
  vaultOpen: Accessor<boolean>;
  setAppSettingsOpen: Setter<boolean>;
  appSettingsOpen: Accessor<boolean>;
  setAppSettingsSection: Setter<"general" | "vaults" | "integrations" | "publish">;
  allBlocks: Accessor<PageBlock[]>;
  nodes: Accessor<TrackrNode[]>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  trashOpen: Accessor<boolean>;
  setTrashOpen: Setter<boolean>;
  activeTabId: Accessor<string>;
  splitTabId: Accessor<string | null>;
  activePane: Accessor<"primary" | "split">;
  newTabPickerOpen: Accessor<boolean>;
  setNewTabPickerOpen: Setter<boolean>;
  splitPickerOpen: Accessor<boolean>;
  setSplitPickerOpen: Setter<boolean>;
  activeTab: () => WorkspaceTab | null;
  focusedTab: () => WorkspaceTab | null;
  patchTabById: (tabId: string, patch: Partial<Omit<WorkspaceTab, "id">>) => void;
  openBlankTab: () => void;
  closeSplitPane: () => void;
  closeTab: (tabId: string) => void;
  activatePrimaryTabByIndex: (index: number) => boolean;
  stepOpenTab: (delta: 1 | -1) => void;
  swapSplitPanes: () => void;
  toggleActivePaneFocus: () => void;
  toggleSplitView: (targetTabId?: string) => void;
  openGraphView: (focusNodeId: number | null, opts?: { inNewTab?: boolean; inSplit?: boolean; } | undefined) => void;
  closeGraphView: () => void;
  handleReopenClosedTab: () => void;
  setQuickCaptureOpen: Setter<boolean>;
  quickCaptureOpen: Accessor<boolean>;
  setMoveNodeTarget: Setter<TrackrNode | null>;
  moveNodeTarget: Accessor<TrackrNode | null>;
  moveParentTarget: Accessor<MoveParentTarget | null>;
  setMoveParentTarget: Setter<MoveParentTarget | null>;
  openDailyNote: () => Promise<void>;
  dailyNotesEnabled?: Accessor<boolean>;
  nodeSettingsId: Accessor<number | null>;
  setNodeSettingsId: Setter<number | null>;
  setSettingsSection: Setter<PageSettingsTab>;
  autoModal: Accessor<AutoModalState | null>;
  setAutoModal: Setter<AutoModalState | null>;
  runAutoPrompt: Accessor<Automation | null>;
  setRunAutoPrompt: Setter<Automation | null>;
  runReportModal: Accessor<{ output: ReportDef; container: TrackrNode; } | null>;
  setRunReportModal: Setter<{ output: ReportDef; container: TrackrNode; } | null>;
  setPaletteMode: Setter<PaletteMode | null>;
  paletteMode: Accessor<PaletteMode | null>;
  paletteOpen: () => boolean;
  setPaletteOpen: (open: boolean) => void;
  setGlobalSearchOpen: Setter<boolean>;
  setGlobalSearchInitialTab?: Setter<"search" | "replace" | "tags">;
  globalSearchOpen: Accessor<boolean>;
  openTabInNewWindow?: (tab: WorkspaceTab) => void;
  navJumpBack: () => void;
  navJumpForward: () => void;
  vimMode: Accessor<boolean>;
  setShortcutsOpen: Setter<boolean>;
  shortcutsOpen: Accessor<boolean>;
  editBlockModal: Accessor<PageBlock | null>;
  setEditBlockModal: Setter<PageBlock | null>;
  addBlockKind: Accessor<AddBlockKind | null>;
  setAddBlockKind: Setter<AddBlockKind | null>;
  openAddBlock: (kind: AddBlockKind, opts?: { hostId?: number; scope?: AddBlockScope }) => void;
  newPageModal: Accessor<NewPageModalState | null>;
  setNewPageModal: Setter<NewPageModalState | null>;
  createModal: Accessor<CreateModalState | null>;
  setCreateModal: Setter<CreateModalState | null>;
  modelModal: Accessor<ModelModalState | null>;
  setModelModal: Setter<ModelModalState | null>;
  peekState: Accessor<PeekState | null>;
  setPeekState: Setter<PeekState | null>;
  blueprintModal: Accessor<string | null>;
  setBlueprintModal: Setter<string | null>;
  pageMenu: Accessor<{ page: TrackrNode; left: number; top: number; } | null>;
  setPageMenu: Setter<{ page: TrackrNode; left: number; top: number; } | null>;
  showToast: (msg: string, canUndo?: boolean) => void;
  performUndo: () => Promise<void>;
  performRedo: () => Promise<void>;
  hasOpenModal: () => boolean;
  openNode: (n: TrackrNode) => void;
  newChildPageOnScreen: () => void;
  peekNode: () => TrackrNode | null;
  handleDeletePageNode: (node: TrackrNode) => Promise<void>;
}

// The `:` command line shown when Vim mode is on and focus is outside the text editor
// (a collection, a highlighted row, or nothing). null when closed.
const [exLine, setExLine] = createSignal<string | null>(null);
export { exLine };

export function createAppKeyHandler(deps: AppKeyDeps) {
  const {
    confirmDialog, resolvingOfflineConflict, setResolvingOfflineConflict,
    accountsModal, setAccountsModal, importModalSource, setImportModalSource,
    activityFeedOpen, setActivityFeedOpen,
    intakeFormId, sidebarCollapsed, setSidebarCollapsed, rightSidebarOpen, setRightSidebarOpen, zenMode, setZenMode, toggleZenMode, theme, selectTheme, setVaultOpen,
    vaultOpen, setAppSettingsOpen, appSettingsOpen, setAppSettingsSection, allBlocks,
    nodes, nodesById, trashOpen, setTrashOpen, activeTabId, splitTabId, activePane,
    newTabPickerOpen, setNewTabPickerOpen, splitPickerOpen, setSplitPickerOpen, activeTab,
    focusedTab, patchTabById, openBlankTab, closeSplitPane, closeTab,
    activatePrimaryTabByIndex, stepOpenTab, swapSplitPanes, toggleActivePaneFocus,
    toggleSplitView, openGraphView, closeGraphView, handleReopenClosedTab, setQuickCaptureOpen,
    quickCaptureOpen, setMoveNodeTarget, moveNodeTarget, moveParentTarget, setMoveParentTarget,
    openDailyNote, dailyNotesEnabled,
    nodeSettingsId, setNodeSettingsId, setSettingsSection, autoModal,
    runAutoPrompt, setRunAutoPrompt, runReportModal, setRunReportModal,
    setPaletteMode, paletteMode, paletteOpen, setPaletteOpen,
    setGlobalSearchOpen, setGlobalSearchInitialTab, globalSearchOpen, openTabInNewWindow, navJumpBack, navJumpForward, vimMode,
    setShortcutsOpen, shortcutsOpen, editBlockModal, setEditBlockModal, addBlockKind,
    setAddBlockKind, openAddBlock, newPageModal, setNewPageModal, createModal,
    modelModal, peekState, setPeekState, blueprintModal,
    setBlueprintModal, pageMenu, setPageMenu, showToast, performUndo,
    performRedo, hasOpenModal, openNode, newChildPageOnScreen, peekNode, handleDeletePageNode,
  } = deps;

  // With a split view, shortcuts act on the pane that has focus, not the primary pane.
  const currentPageId = (): number | null => focusedTab()?.containerId ?? null;
  const containerTab = (): ContainerTab => focusedTab()?.containerTab ?? "page";
  const expandedBlockId = (): number | null => focusedTab()?.expandedBlockId ?? null;
  const currentPage = (): TrackrNode | null => {
    const id = currentPageId();
    return id !== null ? (nodesById().get(id) ?? null) : null;
  };
  function patchFocused(patch: Partial<Omit<WorkspaceTab, "id">>) {
    const ft = focusedTab();
    if (ft) patchTabById(ft.id, patch);
  }
  const setContainerTab = (next: ContainerTab) => patchFocused({ containerTab: next });
  const setExpandedBlockId = (next: number | null) => patchFocused({ expandedBlockId: next });
  // Shows the focused pane's parent page, whatever its view; false at the top.
  function openParentPage(): boolean {
    const cur = currentPage();
    const parent = cur?.parent_id != null ? (nodesById().get(cur.parent_id) ?? null) : null;
    if (!parent) return false;
    openNode(parent);
    return true;
  }

  function runExCommand(cmd: string) {
    const clean = cmd.trim();
    if (clean === "") return;
    if (clean === "w" || clean === "write") {
      runVimWrite();
      showToast("Saved");
      return;
    }
    if (clean === "q" || clean === "quit") {
      if (splitTabId() && activePane() === "split") {
        closeSplitPane();
      } else {
        const curTab = activeTab();
        if (curTab) closeTab(curTab.id);
      }
      return;
    }
    if (clean === "wq" || clean === "x") {
      runVimWrite();
      if (splitTabId() && activePane() === "split") {
        closeSplitPane();
      } else {
        const curTab = activeTab();
        if (curTab) closeTab(curTab.id);
      }
      return;
    }
    if (clean === "sp" || clean === "split" || clean === "vsp" || clean === "vsplit") {
      toggleSplitView();
      return;
    }
    showToast(`Not an editor command: ${clean}`);
  }

  let customHotkeys: CustomHotkeysMap = loadCustomHotkeys();
  if (typeof window !== "undefined") {
    window.addEventListener(HOTKEYS_CHANGE_EVENT, (ev: Event) => {
      customHotkeys = (ev as CustomEvent<CustomHotkeysMap>).detail ?? loadCustomHotkeys();
    });
  }

  function runHotkeyAction(action: HotkeyActionId): boolean {
    switch (action) {
      case "quickOpen":
        setShortcutsOpen(false);
        setQuickCaptureOpen(false);
        setMoveNodeTarget(null);
        setPaletteMode(paletteMode() === "open" ? null : "open");
        return true;
      case "commandPalette":
        setShortcutsOpen(false);
        setQuickCaptureOpen(false);
        setMoveNodeTarget(null);
        setPaletteMode(paletteMode() === "commands" ? null : "commands");
        return true;
      case "quickCapture":
        if (!canEdit()) {
          showToast(VIEW_ONLY_MESSAGE);
          return true;
        }
        setPaletteOpen(false);
        setShortcutsOpen(false);
        setQuickCaptureOpen(!quickCaptureOpen());
        return true;
      case "dailyNote":
        if (dailyNotesEnabled && !dailyNotesEnabled()) return false;
        if (!canEdit()) {
          showToast(VIEW_ONLY_MESSAGE);
          return true;
        }
        void openDailyNote();
        return true;
      case "toggleSidebar":
        if (zenMode()) {
          setZenMode(false);
          setSidebarCollapsed(false);
        } else {
          setSidebarCollapsed(!sidebarCollapsed());
        }
        return true;
      case "toggleRightSidebar":
        if (!setRightSidebarOpen) return false;
        if (zenMode()) {
          setZenMode(false);
          setRightSidebarOpen(true);
        } else {
          setRightSidebarOpen(!(rightSidebarOpen?.() ?? false));
        }
        return true;
      case "splitView":
        toggleSplitView();
        return true;
      case "zenMode": {
        const next = !zenMode();
        toggleZenMode();
        showToast(next ? "Focus Mode on" : "Focus Mode off");
        return true;
      }
      case "globalSearch":
        setPaletteOpen(false);
        setShortcutsOpen(false);
        setQuickCaptureOpen(false);
        setGlobalSearchInitialTab?.("search");
        setGlobalSearchOpen(!globalSearchOpen());
        return true;
      case "vaultReplace":
        setPaletteOpen(false);
        setShortcutsOpen(false);
        setQuickCaptureOpen(false);
        setGlobalSearchInitialTab?.("replace");
        setGlobalSearchOpen(true);
        return true;
      case "graph": {
        setPaletteOpen(false);
        setShortcutsOpen(false);
        setGlobalSearchOpen(false);
        const ft = focusedTab();
        if (ft?.containerTab === "graph") closeGraphView();
        else openGraphView(ft ? ft.containerId : currentPageId());
        return true;
      }
      case "newTab":
        openBlankTab();
        return true;
      case "closeTab":
        if (splitTabId() && activePane() === "split") {
          closeSplitPane();
        } else {
          const curTab = activeTab();
          if (curTab) closeTab(curTab.id);
        }
        return true;
      case "reopenTab":
        handleReopenClosedTab();
        return true;
      case "newPage":
        if (hasOpenModal()) return false;
        if (!canEdit()) {
          showToast(VIEW_ONLY_MESSAGE);
          return true;
        }
        newChildPageOnScreen();
        return true;
      case "movePage": {
        if (hasOpenModal()) return false;
        const target = peekNode() ?? currentPage();
        if (!target) return false;
        setMoveNodeTarget(target);
        return true;
      }
      case "appSettings":
        setPaletteOpen(false);
        setShortcutsOpen(false);
        setQuickCaptureOpen(false);
        setVaultOpen(false);
        setAppSettingsSection("general");
        setAppSettingsOpen(!appSettingsOpen());
        return true;
    }
  }

  return function onKeyDown(e: KeyboardEvent) {
    // Allow Settings → Hotkeys key-recorder input to capture combos without firing actions.
    if (
      typeof HTMLElement !== "undefined" &&
      e.target instanceof HTMLElement &&
      e.target.closest?.("[data-hotkey-recorder='true']")
    ) {
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const low = (e.key || "").toLowerCase();

    // Check user-rebound custom hotkeys first.
    if (mod || e.altKey) {
      const customEntries = Object.entries(customHotkeys) as Array<[HotkeyActionId, string | undefined]>;
      if (customEntries.length > 0) {
        const pressed = serializeHotkeyEvent(e);
        if (pressed) {
          for (const [actionId, combo] of customEntries) {
            if (combo && combo === pressed) {
              if (runHotkeyAction(actionId)) {
                e.preventDefault();
                e.stopPropagation();
                return;
              }
            }
          }
          // If this combo was the default for an action the user rebound elsewhere, don't fire the old default.
          if (HOTKEY_ACTIONS.some((spec) => Boolean(customHotkeys[spec.id]) && spec.defaultCombo === pressed)) {
            return;
          }
        }
      }
    }

    // `:` outside the text editor opens a one-line Vim command, so `:w` saves while a
    // collection or nothing on the page has focus. Without it, `w` closed the tab. Inside
    // the editor CodeMirror runs its own `:` prompt.
    const ex = exLine();
    if (ex !== null) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (e.key === "Escape") {
        setExLine(null);
      } else if (e.key === "Enter") {
        setExLine(null);
        runExCommand(ex.trim());
      } else if (e.key === "Backspace") {
        setExLine(ex.length > 0 ? ex.slice(0, -1) : null);
      } else if (e.key.length === 1 && !mod && !e.altKey) {
        setExLine(ex + e.key);
      }
      return;
    }
    if (e.key === ":" && vimMode() && !mod && !e.altKey && !hasOpenModal() && !isTypingTarget(e.target)) {
      const t =
        typeof HTMLElement !== "undefined" && e.target instanceof HTMLElement ? e.target : null;
      const inEditorText = Boolean(t?.closest(".cm-editor") && !t.closest(".cm-embed-slot"));
      if (!inEditorText) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setExLine("");
        return;
      }
    }

    // Always-available modifier shortcuts (capture phase so CodeMirror / inputs can't swallow them!)
    // Ctrl/⌘+O -> Quick Open (overrides browser Open File; keeps Ctrl/⌘+K free for editor Insert Link)
    if (mod && !e.altKey && !e.shiftKey && (low === "o" || e.code === "KeyO")) {
      e.preventDefault();
      e.stopPropagation();
      setShortcutsOpen(false);
      setQuickCaptureOpen(false);
      setMoveNodeTarget(null);
      setPaletteMode(paletteMode() === "open" ? null : "open");
      return;
    }
    // Ctrl/⌘+P (and Ctrl/⌘+Shift+P alias) -> Command Palette (overrides browser Print)
    if (mod && !e.altKey && (low === "p" || e.code === "KeyP")) {
      e.preventDefault();
      e.stopPropagation();
      setShortcutsOpen(false);
      setQuickCaptureOpen(false);
      setMoveNodeTarget(null);
      setPaletteMode(paletteMode() === "commands" ? null : "commands");
      return;
    }
    // Ctrl/⌘+M and Alt+M -> Move the page on screen under another page or into a collection (works even while editing!)
    if (((mod && !e.altKey) || (e.altKey && !mod)) && !e.shiftKey && !hasOpenModal() && (low === "m" || e.code === "KeyM")) {
      const target = peekNode() ?? currentPage();
      if (target) {
        e.preventDefault();
        e.stopPropagation();
        setMoveNodeTarget(target);
        return;
      }
      // Also support Alt+M on a keyboard-focused page tile on the canvas
      const focusedEl = kbdFocusedBlockEl();
      if (focusedEl instanceof HTMLElement) {
        const bid = Number(focusedEl.dataset.blockId || 0);
        const nid = bid > 0 ? pageTileTarget(allBlocks().find((b) => b.id === bid)) : 0;
        const docNode = nid > 0 ? nodes().find((n) => n.id === nid) : undefined;
        if (docNode) {
          e.preventDefault();
          e.stopPropagation();
          setMoveNodeTarget(docNode);
          return;
        }
      }
    }
    // Ctrl/⌘+Shift+F -> Global Full-Text Search across workspace
    if (mod && e.shiftKey && !e.altKey && (low === "f" || e.code === "KeyF")) {
      e.preventDefault();
      e.stopPropagation();
      setPaletteOpen(false);
      setShortcutsOpen(false);
      setQuickCaptureOpen(false);
      setGlobalSearchInitialTab?.("search");
      setGlobalSearchOpen(!globalSearchOpen());
      return;
    }
    // Ctrl/⌘+Shift+H -> Highlight (==...==) inside CodeMirror editor; Vault-Wide Find & Replace outside editor
    if (mod && e.shiftKey && !e.altKey && (low === "h" || e.code === "KeyH")) {
      const t =
        typeof HTMLElement !== "undefined" && e.target instanceof HTMLElement ? e.target : null;
      const inEditorText = Boolean(
        (t?.closest(".cm-editor") && !t.closest(".cm-embed-slot")) || t?.closest(".cm-content"),
      );
      if (inEditorText && !hasOpenModal()) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setPaletteOpen(false);
      setShortcutsOpen(false);
      setQuickCaptureOpen(false);
      setGlobalSearchInitialTab?.("replace");
      setGlobalSearchOpen(true);
      return;
    }
    // Ctrl/⌘+Shift+N -> Pop out active tab into a new window
    if (mod && e.shiftKey && !e.altKey && !hasOpenModal() && (low === "n" || e.code === "KeyN")) {
      const ft = focusedTab();
      if (ft && openTabInNewWindow) {
        e.preventDefault();
        e.stopPropagation();
        openTabInNewWindow(ft);
        return;
      }
    }
    // Ctrl/⌘+Shift+G -> Interactive Knowledge Graph View (toggles local/workspace graph cleanly)
    if (mod && e.shiftKey && !e.altKey && (low === "g" || e.code === "KeyG")) {
      e.preventDefault();
      e.stopPropagation();
      setPaletteOpen(false);
      setShortcutsOpen(false);
      setGlobalSearchOpen(false);
      const ft = focusedTab();
      if (ft?.containerTab === "graph") {
        closeGraphView();
      } else {
        const curPage = ft ? ft.containerId : currentPageId();
        openGraphView(curPage);
      }
      return;
    }
    // Ctrl+Tab / Ctrl+Shift+Tab, ⌘⇧[ / ⌘⇧], and Alt+[ / Alt+] -> Cycle previous / next open tab (works anywhere!)
    if (
      (e.ctrlKey && !e.metaKey && !e.altKey && e.key === "Tab") ||
      (mod && e.shiftKey && !e.altKey && (e.key === "{" || e.key === "}" || e.code === "BracketLeft" || e.code === "BracketRight")) ||
      (e.altKey &&
        !mod &&
        !e.shiftKey &&
        (e.key === "[" ||
          e.key === "]" ||
          e.code === "BracketLeft" ||
          e.code === "BracketRight" ||
          e.key === "PageUp" ||
          e.key === "PageDown"))
    ) {
      e.preventDefault();
      e.stopPropagation();
      const prev =
        (e.key === "Tab" && e.shiftKey) ||
        e.key === "[" ||
        e.key === "{" ||
        e.code === "BracketLeft" ||
        e.key === "PageUp";
      stepOpenTab(prev ? -1 : 1);
      return;
    }
    // Alt+Shift+[ / Alt+Shift+] and Ctrl/⌘+Alt+←/→ -> Jump History Back / Forward across pages
    if (
      (e.altKey &&
        !mod &&
        e.shiftKey &&
        (e.key === "{" || e.key === "}" || e.code === "BracketLeft" || e.code === "BracketRight")) ||
      (mod && e.altKey && !e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight"))
    ) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "{" || e.code === "BracketLeft" || e.key === "ArrowLeft") navJumpBack();
      else navJumpForward();
      return;
    }
    // Alt+1..9 and Ctrl/⌘+1..9 -> Jump directly to Tab 1–9 (when no modal/palette is open)
    if (
      ((e.altKey && !mod) || (mod && !e.altKey)) &&
      !e.shiftKey &&
      !hasOpenModal() &&
      ((e.key >= "1" && e.key <= "9") || /^Digit[1-9]$/.test(e.code))
    ) {
      const idx = (e.key >= "1" && e.key <= "9" ? Number(e.key) : Number(e.code.slice(5))) - 1;
      if (activatePrimaryTabByIndex(idx)) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    // Ctrl/⌘+Shift+\ -> Toggle Right Sidebar Inspector (mirrors Ctrl/⌘+\ for Left Sidebar)
    if (mod && e.shiftKey && !e.altKey && (e.key === "|" || e.key === "\\" || e.code === "Backslash")) {
      if (setRightSidebarOpen) {
        e.preventDefault();
        e.stopPropagation();
        if (zenMode()) {
          setZenMode(false);
          setRightSidebarOpen(true);
        } else {
          setRightSidebarOpen(!(rightSidebarOpen?.() ?? false));
        }
        return;
      }
    }
    // Ctrl/⌘+Shift+S -> Toggle Split View (alongside Alt+S)
    if (mod && e.shiftKey && !e.altKey && (low === "s" || e.code === "KeyS")) {
      e.preventDefault();
      e.stopPropagation();
      toggleSplitView();
      return;
    }
    // Alt+\ -> Jump focus between Left ↔ Right split pane (works anywhere, even while editing!)
    if (e.altKey && !mod && !e.shiftKey && (e.key === "\\" || e.code === "Backslash")) {
      if (splitTabId()) {
        e.preventDefault();
        e.stopPropagation();
        toggleActivePaneFocus();
      }
      return;
    }
    // Alt+S / Alt+Shift+S / Alt+X -> Toggle or swap Split View panes (works anywhere!)
    if (e.altKey && !mod && (low === "s" || e.code === "KeyS")) {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey && splitTabId()) swapSplitPanes();
      else toggleSplitView();
      return;
    }
    if (e.altKey && !mod && !e.shiftKey && (low === "x" || e.code === "KeyX") && splitTabId()) {
      e.preventDefault();
      e.stopPropagation();
      swapSplitPanes();
      return;
    }
    // Alt+Shift+T / Ctrl/⌘+Shift+T -> Reopen last closed tab
    if (
      ((e.altKey && !mod) || (mod && !e.altKey)) &&
      e.shiftKey &&
      (low === "t" || e.code === "KeyT")
    ) {
      e.preventDefault();
      e.stopPropagation();
      handleReopenClosedTab();
      return;
    }
    // Alt+T / Ctrl/⌘+T -> Open new blank tab (works anywhere, even while editing a Page!)
    if (
      ((e.altKey && !mod) || (mod && !e.altKey)) &&
      !e.shiftKey &&
      (low === "t" || e.code === "KeyT")
    ) {
      e.preventDefault();
      e.stopPropagation();
      openBlankTab();
      return;
    }
    // Alt+W / Ctrl/⌘+W -> Close current split pane (if focused) or current tab (opens a blank tab if last!)
    // Preserve Ctrl+W inside CodeMirror when Vim mode is active (Vim word-delete / window prefix).
    if (
      ((e.altKey && !mod) || (mod && !e.altKey)) &&
      !e.shiftKey &&
      (low === "w" || e.code === "KeyW")
    ) {
      const t =
        typeof HTMLElement !== "undefined" && e.target instanceof HTMLElement ? e.target : null;
      const vimUsesCtrlW =
        vimMode() &&
        e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        Boolean(t?.closest(".cm-editor") && !t.closest(".cm-embed-slot"));
      if (!vimUsesCtrlW) {
        e.preventDefault();
        e.stopPropagation();
        if (splitTabId() && activePane() === "split") {
          closeSplitPane();
        } else {
          const curTab = activeTab();
          if (curTab) closeTab(curTab.id);
        }
        return;
      }
    }
    // Alt+N / Ctrl/⌘+N -> New page (works anywhere, including while typing in a note!)
    if (
      ((e.altKey && !mod) || (mod && !e.altKey)) &&
      !e.shiftKey &&
      !hasOpenModal() &&
      (low === "n" || e.code === "KeyN")
    ) {
      e.preventDefault();
      e.stopPropagation();
      if (!canEdit()) {
        showToast(VIEW_ONLY_MESSAGE);
        return;
      }
      newChildPageOnScreen();
      return;
    }
    // Ctrl/⌘+D and Alt+D -> Open Today's Daily Note (when Daily Notes are enabled;
    // preserves Vim Ctrl+D half-page scroll inside editor or when Daily Notes are off).
    if (
      ((mod && !e.altKey) || (e.altKey && !mod)) &&
      !e.shiftKey &&
      !hasOpenModal() &&
      (low === "d" || e.code === "KeyD")
    ) {
      const t =
        typeof HTMLElement !== "undefined" && e.target instanceof HTMLElement ? e.target : null;
      const vimUsesCtrlD =
        vimMode() &&
        e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        Boolean(t?.closest(".cm-editor") && !t.closest(".cm-embed-slot"));
      if (dailyNotesEnabled && !dailyNotesEnabled()) {
        // When Daily Notes are disabled, let Ctrl+D scroll half-page down on non-typing page surfaces.
        if (e.ctrlKey && !e.metaKey && !e.altKey && !isTypingTarget(t)) {
          const scroller = document.querySelector<HTMLElement>(
            ".canvas-primary-pane.pane-active .node-page-scroll, .canvas-split-pane.pane-active .node-page-scroll, .node-page-scroll",
          );
          if (scroller) {
            e.preventDefault();
            e.stopPropagation();
            scroller.scrollBy({ top: Math.max(200, Math.round(scroller.clientHeight * 0.5)), behavior: "smooth" });
          }
        }
        return;
      }
      if (!vimUsesCtrlD) {
        e.preventDefault();
        e.stopPropagation();
        if (!canEdit()) {
          showToast(VIEW_ONLY_MESSAGE);
          return;
        }
        void openDailyNote();
        return;
      }
    }
    // Alt+Q -> Toggle Quick Capture (works anywhere, including while typing!)
    if (e.altKey && !mod && !e.shiftKey && (low === "q" || e.code === "KeyQ")) {
      e.preventDefault();
      e.stopPropagation();
      if (!canEdit()) {
        showToast(VIEW_ONLY_MESSAGE);
        return;
      }
      setPaletteOpen(false);
      setShortcutsOpen(false);
      setQuickCaptureOpen(!quickCaptureOpen());
      return;
    }
    // Alt+0 and Ctrl/⌘+Shift+0 -> Focus Sidebar tree (leaves Ctrl/⌘+0 free for native zoom reset)
    if (
      ((e.altKey && !mod && !e.shiftKey) || (mod && e.shiftKey && !e.altKey)) &&
      !hasOpenModal() &&
      (e.key === "0" || e.code === "Digit0")
    ) {
      e.preventDefault();
      e.stopPropagation();
      if (sidebarCollapsed()) setSidebarCollapsed(false);
      queueMicrotask(() => {
        const first = document.querySelector(".sidebar .tree-item");
        if (first instanceof HTMLElement) first.focus();
      });
      return;
    }
    if (mod && !e.altKey && (low === "j" || e.code === "KeyJ")) {
      e.preventDefault();
      e.stopPropagation();
      setPaletteOpen(false);
      setShortcutsOpen(false);
      setQuickCaptureOpen(!quickCaptureOpen());
      return;
    }
    // Alt+Z -> Toggle Focus / Zen Mode (hides sidebar & tab bar for distraction-free writing)
    if (e.altKey && !mod && !e.shiftKey && (low === "z" || e.code === "KeyZ")) {
      e.preventDefault();
      e.stopPropagation();
      const next = !zenMode();
      toggleZenMode();
      showToast(next ? "Focus Mode on (Alt+Z to exit)" : "Focus Mode off");
      return;
    }
    if (mod && !e.shiftKey && !e.altKey && (e.key === "\\" || e.code === "Backslash")) {
      e.preventDefault();
      e.stopPropagation();
      if (zenMode()) {
        setZenMode(false);
        setSidebarCollapsed(false);
      } else {
        setSidebarCollapsed(!sidebarCollapsed());
      }
      return;
    }
    // Ctrl/⌘+Shift+, -> Trackr Settings (app-wide: theme, size, servers, shortcuts)
    if (
      mod &&
      e.shiftKey &&
      !e.altKey &&
      (e.key === "," || e.key === "<" || e.code === "Comma")
    ) {
      e.preventDefault();
      e.stopPropagation();
      setPaletteOpen(false);
      setShortcutsOpen(false);
      setQuickCaptureOpen(false);
      setVaultOpen(false);
      setAppSettingsSection("general");
      setAppSettingsOpen(!appSettingsOpen());
      return;
    }

    // Ctrl/⌘+, -> Context-aware Settings for the currently selected thing
    // (open Peek/Page -> Item Inspector · expanded/focused Collection or Block -> Block Settings · Container -> Container Settings)
    if (mod && !e.shiftKey && !e.altKey && (e.key === "," || e.code === "Comma")) {
      e.preventDefault();
      e.stopPropagation();
      setAppSettingsOpen(false);
      setPaletteOpen(false);
      setShortcutsOpen(false);

      // 1. Toggle off if already editing block or viewing page settings
      if (editBlockModal()) {
        setEditBlockModal(null);
        return;
      }
      if (nodeSettingsId() !== null) {
        setNodeSettingsId(null);
        return;
      }

      // 2. Expanded full-page Collection / Block -> its Block Settings (when not peeking another page)
      if (peekNode() === null) {
        const expId = expandedBlockId();
        if (expId !== null) {
          const blk = allBlocks().find((b) => b.id === expId);
          if (blk) {
            setEditBlockModal(blk);
            return;
          }
        }
      }

      // 3. Focused inline Collection or keyboard-focused block (in peek, split pane, or primary pane)
      const focusScope: ParentNode | null =
        peekNode() !== null
          ? document.querySelector(".peek-panel")
          : (document.querySelector(".canvas-primary-pane.pane-active, .canvas-split-pane.pane-active") ?? document);
      if (focusScope) {
        const activeEl =
          document.activeElement instanceof HTMLElement && focusScope.contains(document.activeElement)
            ? document.activeElement
            : null;
        // Direct focus inside an inline collection (either a collection block or a linked collection page card)
        const activeColWrap = activeEl?.closest(".base-wrap[data-collection-block-id]");
        if (
          activeColWrap instanceof HTMLElement &&
          !activeColWrap.closest(".notion-db-block.fullpage")
        ) {
          const cid = Number(activeColWrap.dataset.collectionBlockId || 0);
          const colBlk = cid > 0 ? allBlocks().find((b) => b.id === cid) : undefined;
          if (colBlk) {
            setEditBlockModal(colBlk);
            return;
          }
        }
        // Focus on or inside a block or its outer embed slot (Level 1 selection)
        const slotEl = activeEl?.closest(".cm-embed-slot");
        const kbdEl = kbdFocusedBlockEl();
        const focusedBlockEl =
          activeEl?.closest("[data-block-id]") ??
          (slotEl instanceof HTMLElement
            ? (slotEl.querySelector(".notion-block.kbd-focused[data-block-id]") ??
                slotEl.querySelector("[data-block-id]"))
            : null) ??
          (kbdEl && focusScope.contains(kbdEl) ? kbdEl : null);
        if (focusedBlockEl instanceof HTMLElement) {
          const innerCol = focusedBlockEl.querySelector(".base-wrap[data-collection-block-id]");
          if (innerCol instanceof HTMLElement && !innerCol.closest(".notion-db-block.fullpage")) {
            const cid = Number(innerCol.dataset.collectionBlockId || 0);
            const colBlk = cid > 0 ? allBlocks().find((b) => b.id === cid) : undefined;
            if (colBlk) {
              setEditBlockModal(colBlk);
              return;
            }
          }
          const bid = Number(focusedBlockEl.dataset.blockId || 0);
          const blk = bid > 0 ? allBlocks().find((b) => b.id === bid) : undefined;
          if (blk) {
            setEditBlockModal(blk);
            return;
          }
        }
      }

      // 4. Fallback -> the page on screen (peek, split pane, or primary pane) opens its Page settings
      const targetPage = peekNode() ?? currentPage();
      if (targetPage) {
        if (peekNode() === null && !(splitTabId() && activePane() === "split") && !isCollectionPage(targetPage)) {
          setContainerTab("page");
        }
        setSettingsSection("general");
        setNodeSettingsId(targetPage.id);
      }
      return;
    }

    if (mod && !e.altKey && (e.key === "." || e.code === "Period")) {
      e.preventDefault();
      e.stopPropagation();
      const next: ThemeId =
        theme() === "notion-light" || theme() === "paper" ? "notion" : "notion-light";
      selectTheme(next);
      showToast(`Theme: ${next === "notion" ? "Notion Dark" : "Notion Light"}`);
      return;
    }
    // The diagram takes its undo keys itself (diagramInput.ts) and hands them to
    // the same app stack: not here too, or one key would undo twice.
    const inDiagram = e.target instanceof HTMLElement && Boolean(e.target.closest(".cd-viewport"));
    if (mod && low === "z" && !isTypingTarget(e.target) && !inDiagram) {
      e.preventDefault();
      if (!canEdit()) {
        showToast(VIEW_ONLY_MESSAGE);
        return;
      }
      if (e.shiftKey) void performRedo();
      else void performUndo();
      return;
    }
    if (mod && low === "y" && !isTypingTarget(e.target) && !inDiagram) {
      e.preventDefault();
      if (!canEdit()) {
        showToast(VIEW_ONLY_MESSAGE);
        return;
      }
      void performRedo();
      return;
    }

    // Layered Escape: closes topmost overlay / modal / expanded block / edit mode
    if (e.key === "Escape") {
      if (e.defaultPrevented) return;
      // Topmost stacked overlays always take precedence over underlying modals.
      if (confirmDialog?.()) return;
      if (resolvingOfflineConflict?.()) {
        e.preventDefault();
        setResolvingOfflineConflict?.(null);
        return;
      }
      if (accountsModal?.()) {
        e.preventDefault();
        setAccountsModal?.(null);
        return;
      }
      if (importModalSource?.()) {
        e.preventDefault();
        setImportModalSource?.(null);
        return;
      }
      if (activityFeedOpen?.()) {
        e.preventDefault();
        setActivityFeedOpen?.(false);
        return;
      }
      // A row's text cell is an editor of its own: its Escape leaves Insert, then
      // selects the cell like a block (PageBody).
      if (e.target instanceof HTMLElement && e.target.closest(".row-text-cell .cm-editor")) return;
      if (
        vimMode() &&
        e.target instanceof HTMLElement &&
        e.target.closest(".cm-editor") &&
        !e.target.closest(".cm-embed-slot") &&
        (peekState() === null || Boolean(e.target.closest(".peek-panel")))
      ) {
        return;
      }
      if (pageMenu() !== null) setPageMenu(null);
      else if (globalSearchOpen()) setGlobalSearchOpen(false);
      else if (moveParentTarget() !== null) setMoveParentTarget(null);
      else if (moveNodeTarget() !== null) setMoveNodeTarget(null);
      else if (quickCaptureOpen()) return;
      else if (splitPickerOpen()) setSplitPickerOpen(false);
      else if (newTabPickerOpen()) setNewTabPickerOpen(false);
      else if (shortcutsOpen()) setShortcutsOpen(false);
      else if (appSettingsOpen()) setAppSettingsOpen(false);
      else if (trashOpen()) setTrashOpen(false);
      else if (paletteOpen()) setPaletteOpen(false);
      else if (addBlockKind()) setAddBlockKind(null);
      else if (editBlockModal()) return;
      else if (newPageModal()) setNewPageModal(null);
      else if (createModal()) return;
      else if (modelModal()) return;
      else if (autoModal()) return;
      else if (runAutoPrompt()) setRunAutoPrompt(null);
      else if (runReportModal()) setRunReportModal(null);
      else if (blueprintModal() !== null) setBlueprintModal(null);
      else if (vaultOpen()) setVaultOpen(false);
      else if (document.querySelector(".modal-backdrop")) return;
      else if (peekState() !== null) {
        // When a Peek Card / Side Peek overlay is open, only typing targets, popovers, or embedded
        // collections inside `.peek-panel` may intercept Escape — never background collections behind it.
        const targetEl = e.target instanceof HTMLElement ? e.target : null;
        const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        if (targetEl && targetEl.closest(".peek-panel") && isTypingTarget(targetEl)) {
          if (!targetEl.closest(".base-wrap, .page-prop-add-box, .editor-find-bar")) {
            e.preventDefault();
            targetEl.blur();
          }
          return;
        }
        if (
          document.querySelector(
            ".peek-panel .editor-find-bar, .peek-panel .base-popover, .peek-panel .opt-cell-popover, .peek-panel .col-menu-popover, .peek-panel .add-prop-popover, .peek-panel .row-context-popover, .peek-panel .tpl-menu-popover, .tab-context-menu",
          )
        ) {
          return;
        }
        if (activeEl && activeEl.closest(".peek-panel .base-wrap")) {
          return;
        }
        if (document.querySelector(".peek-panel .item-row-focused[data-item-slot]")) {
          // The page in the peek clears its highlighted row first (NodePageView).
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        setPeekState(null);
      } else if (isTypingTarget(e.target)) {
        // Let inline inputs / cell editors / quick-add / property-add inputs exit cleanly before closing Peek/Page/Expanded Collection
        const el = e.target as HTMLElement | null;
        // A page's title and description handle their own Escape so they can drop the draft.
        if (el && !el.closest(".base-wrap, .page-prop-add-box, .sidebar-filter-input, .editor-find-bar, .page-title-input, .page-desc-input")) {
          e.preventDefault();
          el.blur();
        }
        return;
      } else if (
        document.querySelector(
          ".editor-find-bar, .tab-context-menu, .base-popover, .opt-cell-popover, .col-menu-popover, .add-prop-popover, .row-context-popover, .tpl-menu-popover",
        )
      ) {
        // Let any open Page / Container / Collection popover handle Escape first
        return;
      } else if (
        document.activeElement instanceof HTMLElement &&
        document.activeElement.closest(".base-wrap") &&
        expandedBlockId() === null
      ) {
        // Let inline Collection handle Escape (unfocus & exit back to Page/Container)
        return;
      } else if (
        document.activeElement instanceof HTMLElement &&
        document.activeElement.closest(".cm-embed-slot")
      ) {
        // A selected embedded collection card steps back into the text around it
        // (embedSlots.ts); it must not close the whole page.
        return;
      } else if (document.querySelector(".node-page-shell .item-row-focused[data-item-slot]")) {
        // The page clears its highlighted title or property row first (NodePageView).
        return;
      } else if (expandedBlockId() !== null) {
        setExpandedBlockId(null);
      }
      // With nothing left to back out of, Escape stays on the page: leaving it is
      // Backspace or u.
      return;
    }

    // Sidebar arrow-key navigation strictly scoped to .tree-item nodes inside .sidebar (WAI-ARIA TreeView)
    const activeEl =
      typeof document !== "undefined" &&
      typeof HTMLElement !== "undefined" &&
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    if (
      activeEl &&
      activeEl.classList.contains("tree-item") &&
      activeEl.closest(".sidebar") &&
      !isTypingTarget(activeEl)
    ) {
      const items = Array.from(document.querySelectorAll(".sidebar .tree-item")).filter(
        (el): el is HTMLElement => el instanceof HTMLElement && el.offsetParent !== null,
      );
      const curIdx = items.indexOf(activeEl);
      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        items[curIdx < 0 ? 0 : Math.min(curIdx + 1, items.length - 1)]?.focus();
        return;
      }
      if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        items[curIdx <= 0 ? 0 : curIdx - 1]?.focus();
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        activeEl.click();
        return;
      }
      if (e.key === "ArrowRight") {
        const expandedState = activeEl.getAttribute("aria-expanded");
        if (expandedState === "false") {
          const chev = activeEl.querySelector(".tree-chevron");
          if (chev instanceof HTMLElement) {
            e.preventDefault();
            chev.click();
          }
        } else if (expandedState === "true") {
          const nextItem = items[curIdx + 1];
          if (nextItem && nextItem.dataset.parentId === activeEl.dataset.sidebarNodeId) {
            e.preventDefault();
            nextItem.focus();
          }
        }
        return;
      }
      if (e.key === "ArrowLeft") {
        const expandedState = activeEl.getAttribute("aria-expanded");
        if (expandedState === "true") {
          const chev = activeEl.querySelector(".tree-chevron");
          if (chev instanceof HTMLElement) {
            e.preventDefault();
            chev.click();
          }
        } else if (activeEl.dataset.parentId) {
          const parentEl = items.find((el) => el.dataset.sidebarNodeId === activeEl.dataset.parentId);
          if (parentEl) {
            e.preventDefault();
            parentEl.focus();
          }
        }
        return;
      }
      if (e.key === "Delete") {
        if (!canEdit()) {
          e.preventDefault();
          showToast(VIEW_ONLY_MESSAGE);
          return;
        }
        const nid = Number(activeEl.dataset.sidebarNodeId || 0);
        if (nid > 0) {
          const target = nodes().find((n) => n.id === nid);
          if (target) {
            e.preventDefault();
            e.stopPropagation();
            const nextFocus = items[curIdx + 1] ?? items[curIdx - 1];
            void handleDeletePageNode(target);
            if (nextFocus) queueMicrotask(() => nextFocus.focus());
          }
        }
        return;
      }
      if (e.key === "Escape") {
        activeEl.blur();
        return;
      }
    }

    // Single-key & Shift+key shortcuts. Which surface owns the key is decided once,
    // by resolveShortcutScope (see shortcuts.ts), most specific surface first.
    if (mod || e.altKey) return;

    const activeSurfaceNode = currentPage();
    const onPageSurface =
      peekState() !== null || (activeSurfaceNode !== null && containerTab() === "page");
    const scope = resolveShortcutScope({
      typing: isTypingTarget(e.target),
      overlayOpen: hasOpenModal() || intakeFormId() !== null,
      inPopover: Boolean(activeEl && activeEl.closest(".base-popover")),
      focusInCollection: Boolean(activeEl && activeEl.closest(".base-wrap")),
      collectionExpanded: expandedBlockId() !== null,
      fullPageDatabase: !!activeSurfaceNode && isCollectionPage(activeSurfaceNode),
      pageSurface: onPageSurface,
    });
    if (scope === "blocked") return;
    const inCollection = scope === "collection";

    // Backspace steps out of the automations or base view, then out of an expanded
    // collection, then up to the parent page. Text pages handle it in NodePageView.
    if (e.key === "Backspace" && !e.shiftKey) {
      if (!onPageSurface) {
        if (containerTab() !== "page") {
          e.preventDefault();
          e.stopPropagation();
          setContainerTab("page");
          return;
        }
        if (expandedBlockId() !== null) {
          e.preventDefault();
          e.stopPropagation();
          setExpandedBlockId(null);
          return;
        }
        if (openParentPage()) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
      }
    }

    // Tab open/close single-key shortcuts work across Pages, Containers, Blank tabs, Graph & Settings!
    if (!e.shiftKey && low === "w") {
      e.preventDefault();
      e.stopPropagation();
      if (splitTabId() && activePane() === "split") {
        closeSplitPane();
      } else {
        closeTab(activeTabId());
      }
      return;
    }
    if (!e.shiftKey && low === "t" && !inCollection) {
      e.preventDefault();
      e.stopPropagation();
      openBlankTab();
      return;
    }

    if (e.key === "?") {
      e.preventDefault();
      setShortcutsOpen(true);
      return;
    }

    // The page on screen runs the page keys (pageKeys.ts); collections run their own.
    if (componentOwnsKey(scope, e.key)) return;

    // What is left are the block keys, which a text page puts in its text.
    const onTextPage = onPageSurface && activeSurfaceNode !== null && !isCanvasPageNode(activeSurfaceNode);
    if (!onTextPage || expandedBlockId() !== null || peekState() !== null) return;
    // Shift + key: add a block to the page on screen.
    // Shift+H: a collection of the pages under this one (scope subtree).
    const ADD_KIND: Record<string, AddBlockKind> = { c: "collection", d: "page", b: "button", o: "page", h: "collection" };
    if (e.shiftKey && ADD_KIND[low]) {
      e.preventDefault();
      if (!canEdit()) {
        showToast(VIEW_ONLY_MESSAGE);
        return;
      }
      openAddBlock(ADD_KIND[low], { hostId: activeSurfaceNode.id, ...(low === "h" ? { scope: "subtree" as const } : {}) });
    }
  };
}
