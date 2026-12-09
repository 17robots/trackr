// The app-wide keydown listener. App installs it on window in the capture
// phase, so it sees every key before CodeMirror, inputs or components do.
// Single keys are routed through resolveShortcutScope (see shortcuts.ts);
// modifier shortcuts and Escape (close the topmost overlay) apply everywhere.

import { createSignal, type Accessor, type Setter } from "solid-js";
import { parseFlatDcf, type ContainerBlock, type TrackrNode, type Workspace } from "../api";
import type { Automation } from "../automations/model";
import type { PaletteMode } from "../CommandPalette";
import type { ContainerReportDef } from "../reports";
import { componentOwnsKey, isTypingTarget, kbdFocusedBlockEl, resolveShortcutScope } from "../shortcuts";
import { runVimWrite } from "../editor/vimWrite";
import type { ContainerSettingsTab } from "../ContainerSettingsView";
import type { ContainerTab, ThemeId, WorkspaceTab } from "../workspacePrefs";
import type {
  AddBlockKind,
  AutoModalState,
  ContainerModalState,
  CreateModalState,
  ModelModalState,
  MoveParentTarget,
  PeekState,
} from "./modalState";
import { isCollectionPage, isStandaloneHub } from "../pageView";

export interface AppKeyDeps {
  intakeFormId: Accessor<number | null>;
  sidebarCollapsed: Accessor<boolean>;
  setSidebarCollapsed: (next: boolean) => void;
  theme: Accessor<ThemeId>;
  selectTheme: (next: ThemeId) => void;
  setVaultOpen: Setter<boolean>;
  vaultOpen: Accessor<boolean>;
  setAppSettingsOpen: Setter<boolean>;
  appSettingsOpen: Accessor<boolean>;
  setAppSettingsSection: Setter<"general" | "vaults">;
  workspace: Accessor<Workspace | null>;
  allBlocks: Accessor<ContainerBlock[]>;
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
  setSlashMenuTrigger: Setter<number>;
  slashMenuTrigger: Accessor<number>;
  openDailyNote: () => Promise<void>;
  isLayoutSurface: (n: TrackrNode, sourceBlockId?: number) => boolean;
  toggleCurrentNodeSurface: () => void;
  nodeSettingsId: Accessor<number | null>;
  setNodeSettingsId: Setter<number | null>;
  setSettingsSection: Setter<ContainerSettingsTab>;
  autoModal: Accessor<AutoModalState | null>;
  setAutoModal: Setter<AutoModalState | null>;
  runAutoPrompt: Accessor<Automation | null>;
  setRunAutoPrompt: Setter<Automation | null>;
  runReportModal: Accessor<{ output: ContainerReportDef; container: TrackrNode; } | null>;
  setRunReportModal: Setter<{ output: ContainerReportDef; container: TrackrNode; } | null>;
  setEditLayout: Setter<boolean>;
  editLayout: Accessor<boolean>;
  setPaletteMode: Setter<PaletteMode | null>;
  paletteMode: Accessor<PaletteMode | null>;
  paletteOpen: () => boolean;
  setPaletteOpen: (open: boolean) => void;
  setGlobalSearchOpen: Setter<boolean>;
  globalSearchOpen: Accessor<boolean>;
  navJumpBack: () => void;
  navJumpForward: () => void;
  vimMode: Accessor<boolean>;
  setShortcutsOpen: Setter<boolean>;
  shortcutsOpen: Accessor<boolean>;
  editBlockModal: Accessor<ContainerBlock | null>;
  setEditBlockModal: Setter<ContainerBlock | null>;
  addBlockKind: Accessor<AddBlockKind | null>;
  setAddBlockKind: Setter<AddBlockKind | null>;
  openAddBlock: (kind: AddBlockKind, opts?: { hostId?: number; sectionId?: number | null; }) => void;
  containerModal: Accessor<ContainerModalState | null>;
  setContainerModal: Setter<ContainerModalState | null>;
  createModal: Accessor<CreateModalState | null>;
  setCreateModal: Setter<CreateModalState | null>;
  modelModal: Accessor<ModelModalState | null>;
  setModelModal: Setter<ModelModalState | null>;
  peekState: Accessor<PeekState | null>;
  setPeekState: Setter<PeekState | null>;
  blueprintModal: Accessor<string | null>;
  setBlueprintModal: Setter<string | null>;
  spaceMenu: Accessor<{ container: TrackrNode; left: number; top: number; } | null>;
  setSpaceMenu: Setter<{ container: TrackrNode; left: number; top: number; } | null>;
  setModalError: Setter<string>;
  showToast: (msg: string, canUndo?: boolean) => void;
  performUndo: () => Promise<void>;
  performRedo: () => Promise<void>;
  hasOpenModal: () => boolean;
  stepContainer: (delta: 1 | -1) => void;
  kbdFocusedCollectionBlock: () => ContainerBlock | null;
  openContainer: (c: TrackrNode) => void;
  instantCreateDoc: (title?: string, sectionId?: number, host?: TrackrNode | null) => Promise<void>;
  instantCreateItem: (title?: string, host?: TrackrNode | null) => Promise<void>;
  peekNode: () => TrackrNode | null;
  handleDeletePageNode: (node: TrackrNode) => Promise<void>;
  deleteContainer: (target: TrackrNode) => Promise<void>;
}

/** Shift+key block adds that still work on a layout page opened over its hub. */
const PAGE_BLOCK_KEYS = new Set(["c", "d", "b", "o", "h"]);

// The `:` command line shown when Vim mode is on and focus is outside the text editor
// (a collection, a highlighted row, or nothing). null when closed.
const [exLine, setExLine] = createSignal<string | null>(null);
export { exLine };

export function createAppKeyHandler(deps: AppKeyDeps) {
  const {
    intakeFormId, sidebarCollapsed, setSidebarCollapsed, theme, selectTheme, setVaultOpen,
    vaultOpen, setAppSettingsOpen, appSettingsOpen, setAppSettingsSection, workspace, allBlocks,
    nodes, nodesById, trashOpen, setTrashOpen, activeTabId, splitTabId, activePane,
    newTabPickerOpen, setNewTabPickerOpen, splitPickerOpen, setSplitPickerOpen, activeTab,
    focusedTab, patchTabById, openBlankTab, closeSplitPane, closeTab,
    activatePrimaryTabByIndex, stepOpenTab, swapSplitPanes, toggleActivePaneFocus,
    toggleSplitView, openGraphView, closeGraphView, handleReopenClosedTab, setQuickCaptureOpen,
    quickCaptureOpen, setMoveNodeTarget, moveNodeTarget, moveParentTarget, setMoveParentTarget,
    setSlashMenuTrigger, slashMenuTrigger, openDailyNote, isLayoutSurface,
    toggleCurrentNodeSurface, nodeSettingsId, setNodeSettingsId, setSettingsSection, autoModal,
    setAutoModal, runAutoPrompt, setRunAutoPrompt, runReportModal, setRunReportModal,
    setEditLayout, editLayout, setPaletteMode, paletteMode, paletteOpen, setPaletteOpen,
    setGlobalSearchOpen, globalSearchOpen, navJumpBack, navJumpForward, vimMode,
    setShortcutsOpen, shortcutsOpen, editBlockModal, setEditBlockModal, addBlockKind,
    setAddBlockKind, openAddBlock, containerModal, setContainerModal, createModal,
    setCreateModal, modelModal, setModelModal, peekState, setPeekState, blueprintModal,
    setBlueprintModal, spaceMenu, setSpaceMenu, setModalError, showToast, performUndo,
    performRedo, hasOpenModal, stepContainer, kbdFocusedCollectionBlock, openContainer,
    instantCreateDoc, instantCreateItem, peekNode, handleDeletePageNode,
    deleteContainer
  } = deps;

  // With a split view, shortcuts act on the pane that has focus, not the primary pane.
  const activeContainerId = (): number | null => focusedTab()?.containerId ?? null;
  const containerTab = (): ContainerTab => focusedTab()?.containerTab ?? "layout";
  const expandedBlockId = (): number | null => focusedTab()?.expandedBlockId ?? null;
  const openNodeId = (): number | null => focusedTab()?.openNodeId ?? null;
  const activeContainer = (): TrackrNode | null => {
    const id = activeContainerId();
    return id !== null ? (nodesById().get(id) ?? null) : null;
  };
  const layoutHost = (): TrackrNode | null => {
    const oid = openNodeId();
    const opened = oid !== null ? (nodesById().get(oid) ?? null) : null;
    return opened && isLayoutSurface(opened) ? opened : activeContainer();
  };
  function patchFocused(patch: Partial<Omit<WorkspaceTab, "id">>) {
    const ft = focusedTab();
    if (ft) patchTabById(ft.id, patch);
  }
  const setContainerTab = (next: ContainerTab) => patchFocused({ containerTab: next, openNodeId: null });
  const setExpandedBlockId = (next: number | null) => patchFocused({ expandedBlockId: next });
  const setOpenNodeId = (next: number | null) => patchFocused({ openNodeId: next });

  function runExCommand(cmd: string) {
    if (cmd === "") return;
    if (cmd === "w" || cmd === "write") {
      runVimWrite();
      showToast("Saved");
      return;
    }
    showToast(`Not an editor command: ${cmd}`);
  }

  return function onKeyDown(e: KeyboardEvent) {
    const mod = e.metaKey || e.ctrlKey;
    const low = (e.key || "").toLowerCase();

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
      const t = e.target instanceof HTMLElement ? e.target : null;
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
    // Alt+M -> Move / Assign active note or item to any Collection (Base) or Container (works even while editing!)
    if (e.altKey && !mod && !e.shiftKey && (low === "m" || e.code === "KeyM")) {
      const target =
        peekNode() ??
        (openNodeId() !== null ? (nodes().find((n) => n.id === openNodeId()) ?? null) : null);
      if (target && !isStandaloneHub(target)) {
        e.preventDefault();
        e.stopPropagation();
        setMoveNodeTarget(target);
        return;
      }
      // Also support Alt+M on a keyboard-focused doc block on the canvas
      const focusedEl = kbdFocusedBlockEl();
      if (focusedEl instanceof HTMLElement) {
        const bid = Number(focusedEl.dataset.blockId || 0);
        const blk = bid > 0 ? allBlocks().find((b) => b.id === bid && b.kind === "doc") : undefined;
        const nid = blk ? Number(parseFlatDcf(blk.config_dcf).node_id || 0) : 0;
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
      setGlobalSearchOpen(!globalSearchOpen());
      return;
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
        const curPage = ft ? (ft.openNodeId ?? ft.containerId) : activeContainerId();
        openGraphView(curPage);
      }
      return;
    }
    // Alt+[ / Alt+] (and Alt+PageUp/PageDown) -> Cycle previous / next open tab (works anywhere!)
    if (
      e.altKey &&
      !mod &&
      !e.shiftKey &&
      (e.key === "[" ||
        e.key === "]" ||
        e.code === "BracketLeft" ||
        e.code === "BracketRight" ||
        e.key === "PageUp" ||
        e.key === "PageDown")
    ) {
      e.preventDefault();
      e.stopPropagation();
      const prev = e.key === "[" || e.code === "BracketLeft" || e.key === "PageUp";
      stepOpenTab(prev ? -1 : 1);
      return;
    }
    // Alt+Shift+[ / Alt+Shift+] -> Vim-style Jump History Back / Forward across pages
    if (
      e.altKey &&
      !mod &&
      e.shiftKey &&
      (e.key === "{" || e.key === "}" || e.code === "BracketLeft" || e.code === "BracketRight")
    ) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "{" || e.code === "BracketLeft") navJumpBack();
      else navJumpForward();
      return;
    }
    // Alt+1..9 -> Jump directly to Tab 1–9 (when no modal/palette is open)
    if (e.altKey && !mod && !e.shiftKey && !hasOpenModal() && (e.key >= "1" && e.key <= "9" || /^Digit[1-9]$/.test(e.code))) {
      const idx = (e.key >= "1" && e.key <= "9" ? Number(e.key) : Number(e.code.slice(5))) - 1;
      if (activatePrimaryTabByIndex(idx)) {
        e.preventDefault();
        e.stopPropagation();
      }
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
    // Alt+Shift+L -> Instant Page ↔ Container / Layout view toggle on any node (keeps Alt+h/j/k/l free for moving blocks!)
    if (e.altKey && e.shiftKey && !mod && (low === "l" || e.code === "KeyL")) {
      e.preventDefault();
      e.stopPropagation();
      toggleCurrentNodeSurface();
      return;
    }
    // Alt+Shift+T -> Reopen last closed tab
    if (e.altKey && e.shiftKey && !mod && (low === "t" || e.code === "KeyT")) {
      e.preventDefault();
      e.stopPropagation();
      handleReopenClosedTab();
      return;
    }
    // Alt+T -> Open new blank tab (works anywhere, even while editing a Page!)
    if (e.altKey && !e.shiftKey && !mod && (low === "t" || e.code === "KeyT")) {
      e.preventDefault();
      e.stopPropagation();
      openBlankTab();
      return;
    }
    // Alt+W -> Close current split pane (if focused) or current tab (opens a blank tab if last!)
    if (e.altKey && !e.shiftKey && !mod && (low === "w" || e.code === "KeyW")) {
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
    if (mod && !e.altKey && (low === "j" || e.code === "KeyJ")) {
      e.preventDefault();
      e.stopPropagation();
      setPaletteOpen(false);
      setShortcutsOpen(false);
      setQuickCaptureOpen(!quickCaptureOpen());
      return;
    }
    if (mod && !e.altKey && (e.key === "\\" || e.code === "Backslash")) {
      e.preventDefault();
      e.stopPropagation();
      setSidebarCollapsed(!sidebarCollapsed());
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
      if (splitTabId() && activePane() === "split") {
        const st = focusedTab();
        if (st) {
          const shownId = st.openNodeId ?? st.containerId;
          if (nodeSettingsId() === shownId) {
            setNodeSettingsId(null);
          } else {
            setSettingsSection("general");
            setNodeSettingsId(shownId);
          }
        }
        return;
      }
      if (nodeSettingsId() !== null) {
        setNodeSettingsId(null);
        return;
      }

      // 2. Open Peek card or open Document/Item in Page view -> its page settings
      const targetPage =
        peekNode() ??
        (openNodeId() !== null
          ? (nodes().find((n) => n.id === openNodeId()) ?? null)
          : null);
      if (targetPage && (peekNode() !== null || !isLayoutSurface(targetPage))) {
        setSettingsSection("general");
        setNodeSettingsId(targetPage.id);
        return;
      }

      // 3. Expanded full-page Collection -> Collection Settings
      const expId = expandedBlockId();
      if (expId !== null) {
        const blk = allBlocks().find((b) => b.id === expId);
        if (blk) {
          setEditBlockModal(blk);
          return;
        }
      }

      // 4. Focused inline Collection or keyboard-focused block on the Layout canvas
      const activeEl =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const focusedBlockEl =
        activeEl?.closest("[data-block-id]") ??
        kbdFocusedBlockEl();
      if (focusedBlockEl instanceof HTMLElement) {
        const bid = Number(focusedBlockEl.dataset.blockId || 0);
        const blk = bid > 0 ? allBlocks().find((b) => b.id === bid) : undefined;
        if (blk) {
          if (blk.kind === "container") {
            const linkedId = Number(parseFlatDcf(blk.config_dcf).container_id || 0);
            const linked = linkedId > 0 ? nodes().find((n) => n.id === linkedId) : undefined;
            if (linked) {
              openContainer(linked);
              setSettingsSection("general");
              setNodeSettingsId(linked.id);
              return;
            }
          }
          setEditBlockModal(blk);
          return;
        }
      }

      // 5. Fallback -> the page on screen opens its settings in place
      if (targetPage && isLayoutSurface(targetPage)) {
        setSettingsSection("general");
        setNodeSettingsId(targetPage.id);
        return;
      }
      const cur = activeContainer();
      if (cur) {
        setContainerTab("layout");
        setSettingsSection("general");
        setNodeSettingsId(cur.id);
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
    if (mod && low === "z" && !isTypingTarget(e.target)) {
      e.preventDefault();
      if (e.shiftKey) void performRedo();
      else void performUndo();
      return;
    }
    if (mod && low === "y" && !isTypingTarget(e.target)) {
      e.preventDefault();
      void performRedo();
      return;
    }

    // Layered Escape: closes topmost overlay / modal / expanded block / edit mode
    if (e.key === "Escape") {
      if (e.defaultPrevented) return;
      if (
        vimMode() &&
        e.target instanceof HTMLElement &&
        e.target.closest(".cm-editor") &&
        !e.target.closest(".cm-embed-slot") &&
        (peekState() === null || Boolean(e.target.closest(".peek-panel")))
      ) {
        return;
      }
      if (spaceMenu() !== null) setSpaceMenu(null);
      else if (globalSearchOpen()) setGlobalSearchOpen(false);
      else if (moveParentTarget() !== null) setMoveParentTarget(null);
      else if (moveNodeTarget() !== null) setMoveNodeTarget(null);
      else if (quickCaptureOpen()) setQuickCaptureOpen(false);
      else if (splitPickerOpen()) setSplitPickerOpen(false);
      else if (newTabPickerOpen()) setNewTabPickerOpen(false);
      else if (shortcutsOpen()) setShortcutsOpen(false);
      else if (appSettingsOpen()) setAppSettingsOpen(false);
      else if (trashOpen()) setTrashOpen(false);
      else if (paletteOpen()) setPaletteOpen(false);
      else if (addBlockKind()) setAddBlockKind(null);
      else if (editBlockModal()) setEditBlockModal(null);
      else if (containerModal()) setContainerModal(null);
      else if (createModal()) setCreateModal(null);
      else if (modelModal()) setModelModal(null);
      else if (autoModal()) setAutoModal(null);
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
      } else if (document.querySelector(".notion-page-root .page-header-hero.item-row-focused, .notion-page-root .page-props-section .item-row-focused")) {
        // A layout page clears its highlighted title (canvasKeyboard) or property row
        // (PagePropertiesPanel) first.
        return;
      } else if (openNodeId() !== null) setOpenNodeId(null);
      else if (expandedBlockId() !== null) {
        setExpandedBlockId(null);
      } else if (isCollectionPage(activeContainer())) {
        const cur = activeContainer();
        if (cur && cur.parent_id !== null) {
          const parent = nodes().find((n) => n.id === cur.parent_id);
          if (parent) {
            e.preventDefault();
            openContainer(parent);
          }
        }
      }
      return;
    }

    // Alt + quick navigation shortcuts (when not typing)
    if (e.altKey && !mod && !isTypingTarget(e.target)) {
      if (low === "n") {
        e.preventDefault();
        void instantCreateDoc(undefined, undefined, layoutHost());
        return;
      }
      if (low === "q") {
        e.preventDefault();
        setQuickCaptureOpen(!quickCaptureOpen());
        return;
      }
      if (low === "d") {
        e.preventDefault();
        void openDailyNote();
        return;
      }
      if (e.key === "0") {
        e.preventDefault();
        if (sidebarCollapsed()) setSidebarCollapsed(false);
        queueMicrotask(() => {
          const first = document.querySelector(".sidebar .tree-item");
          if (first instanceof HTMLElement) first.focus();
        });
        return;
      }
    }

    // Sidebar arrow-key navigation when focus is inside the sidebar tree
    const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (activeEl && activeEl.closest(".sidebar") && !isTypingTarget(activeEl)) {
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
        const chev = activeEl.querySelector(".tree-chevron");
        if (chev instanceof HTMLElement) {
          e.preventDefault();
          chev.click();
        }
        return;
      }
      if (e.key === "ArrowLeft") {
        const chev = activeEl.querySelector(".tree-chevron");
        if (chev instanceof HTMLElement) {
          e.preventDefault();
          chev.click();
        }
        return;
      }
      if (e.key === "Delete") {
        const nid = Number(activeEl.dataset.sidebarNodeId || 0);
        if (nid > 0) {
          const target = nodes().find((n) => n.id === nid);
          if (target) {
            e.preventDefault();
            e.stopPropagation();
            const nextFocus = items[curIdx + 1] ?? items[curIdx - 1];
            if (isStandaloneHub(target)) {
              void deleteContainer(target);
            } else {
              void handleDeletePageNode(target);
            }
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

    const activeSurfaceNode =
      openNodeId() !== null
        ? (nodesById().get(openNodeId()!) ?? null)
        : activeContainer();
    const onPageSurface =
      peekState() !== null ||
      (activeSurfaceNode !== null &&
        !isLayoutSurface(activeSurfaceNode) &&
        (openNodeId() !== null || containerTab() === "layout"));
    const scope = resolveShortcutScope({
      typing: isTypingTarget(e.target),
      overlayOpen: hasOpenModal() || intakeFormId() !== null,
      inPopover: Boolean(activeEl && activeEl.closest(".base-popover")),
      focusInCollection: Boolean(activeEl && activeEl.closest(".base-wrap")),
      collectionExpanded: expandedBlockId() !== null,
      fullPageDatabase:
        !!activeSurfaceNode && isCollectionPage(activeSurfaceNode) && isLayoutSurface(activeSurfaceNode),
      pageSurface: onPageSurface,
      collectionBlockSelected: kbdFocusedCollectionBlock() !== null,
    });
    if (scope === "blocked") return;
    const inCollection = scope === "collection";

    // Backspace moves up to parent (Peek -> Container, Page -> Container, Settings/Expanded Collection -> Container, Nested Container -> Parent Container)
    if (e.key === "Backspace" && !e.shiftKey) {
      if (!onPageSurface) {
        if (openNodeId() !== null) {
          const curNode = activeSurfaceNode;
          const parent =
            curNode?.parent_id != null ? (nodesById().get(curNode.parent_id) ?? null) : null;
          e.preventDefault();
          e.stopPropagation();
          if (parent && !isStandaloneHub(parent)) {
            setOpenNodeId(parent.id);
          } else {
            setOpenNodeId(null);
          }
          return;
        }
        if (containerTab() !== "layout") {
          e.preventDefault();
          e.stopPropagation();
          setContainerTab("layout");
          return;
        }
        if (expandedBlockId() !== null) {
          e.preventDefault();
          e.stopPropagation();
          setExpandedBlockId(null);
          return;
        }
        const cur = activeContainer();
        if (cur && cur.parent_id !== null) {
          const parent = nodes().find((n) => n.id === cur.parent_id);
          if (parent) {
            e.preventDefault();
            e.stopPropagation();
            openContainer(parent);
            return;
          }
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

    // Collections, Pages / Peek Cards and selected collection blocks handle their own keys
    if (componentOwnsKey(scope, e.key)) return;

    if (
      e.key === "/" &&
      activeSurfaceNode &&
      isLayoutSurface(activeSurfaceNode) &&
      (openNodeId() !== null || containerTab() === "layout") &&
      expandedBlockId() === null &&
      peekState() === null
    ) {
      e.preventDefault();
      setSlashMenuTrigger(slashMenuTrigger() + 1);
      return;
    }

    // A page open over its hub, even one shown as a layout, must not run the hub's own
    // shortcuts: they would create docs, items or containers, switch the hub's tabs, or
    // leave the page. Only the layout's own keys stay: Shift+C/D/B/O/H add a block to
    // this page, and e toggles its layout editing.
    // Items and docs shown as a layout open as the active container, so test the node kind.
    const pageOverHub =
      openNodeId() !== null || (activeSurfaceNode !== null && !isStandaloneHub(activeSurfaceNode));
    if (pageOverHub && !(e.shiftKey ? PAGE_BLOCK_KEYS.has(low) : low === "e")) return;

    // Tab switching: 1-4
    if (!e.shiftKey && activeContainer()) {
      if (e.key === "1") {
        e.preventDefault();
        setContainerTab("layout");
        return;
      }
      if (e.key === "2") {
        e.preventDefault();
        setContainerTab("layout");
        setSettingsSection("models");
        setNodeSettingsId(activeContainer()!.id);
        return;
      }
      if (e.key === "3") {
        e.preventDefault();
        setContainerTab("automations");
        return;
      }
      if (e.key === "4") {
        e.preventDefault();
        setContainerTab("layout");
        setNodeSettingsId(activeContainer()!.id);
        return;
      }
    }

    // Container navigation: [ previous, ] next, u parent
    if (e.key === "[") {
      e.preventDefault();
      stepContainer(-1);
      return;
    }
    if (e.key === "]") {
      e.preventDefault();
      stepContainer(1);
      return;
    }
    if (!e.shiftKey && low === "u") {
      const cur = activeContainer();
      if (cur && cur.parent_id !== null) {
        const parent = nodes().find((n) => n.id === cur.parent_id);
        if (parent) {
          e.preventDefault();
          openContainer(parent);
          return;
        }
      }
    }

    // Shift + key: quick-add a block to the layout on screen. A layout page opened over its
    // hub is that layout; switching the hub to its layout tab would close the page, so the
    // tab only changes when no page is open.
    const ADD_KIND: Record<string, AddBlockKind> = { c: "collection", d: "doc", b: "button", o: "container", h: "hoist" };
    if (e.shiftKey && activeContainer() && expandedBlockId() === null && ADD_KIND[low]) {
      e.preventDefault();
      const host = layoutHost();
      if (openNodeId() === null) setContainerTab("layout");
      openAddBlock(ADD_KIND[low], host ? { hostId: host.id } : {});
      return;
    }

    // Single-key quick actions
    if (!e.shiftKey) {
      if (low === "n" && activeContainer()) {
        e.preventDefault();
        void instantCreateDoc(undefined, undefined, layoutHost());
        return;
      }
      if (low === "i" && activeContainer()) {
        e.preventDefault();
        void instantCreateItem(undefined, activeContainer());
        return;
      }
      if (low === "e" && activeContainer() && containerTab() === "layout" && expandedBlockId() === null) {
        e.preventDefault();
        setEditLayout(!editLayout());
        return;
      }
      if (low === "c") {
        e.preventDefault();
        setModalError("");
        setContainerModal({
          parentId: activeContainer()?.id ?? null,
          parentLabel: activeContainer()?.title ?? workspace()?.name ?? "Workspace",
        });
        return;
      }
      if (low === "m") {
        e.preventDefault();
        setModalError("");
        setModelModal({ open: true, initial: null });
        return;
      }
      if (low === "a") {
        e.preventDefault();
        setAutoModal({ open: true, initial: null });
        return;
      }
    }
  };
}
