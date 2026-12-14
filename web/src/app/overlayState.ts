// What is open over the page: dialogs, the palette, the peek, the page menu
// and in-place settings, plus the bookkeeping that follows them (focus return
// when a peek closes, pending edits handed to the page a peek opens).

import { createEffect, createSignal, type Accessor, type Setter } from "solid-js";
import type { PageBlock, TrackrNode } from "../api";
import type { Automation } from "../automations/model";
import type { PaletteMode } from "../CommandPalette";
import type { PeekEditKey } from "../PagePeek";
import type { PageSettingsTab } from "../PageSettingsView";
import type { ReportDef } from "../reports";
import type {
  AddBlockKind,
  AddBlockScope,
  AutoModalState,
  CreateModalState,
  ModelModalState,
  MoveParentTarget,
  NewPageModalState,
  PeekState,
} from "./modalState";

export interface OverlayStateDeps {
  currentPageId: Accessor<number | null>;
  runAutoPrompt: Accessor<Automation | null>;
  newTabPickerOpen: Accessor<boolean>;
  setNewTabPickerOpen: Setter<boolean>;
  splitPickerOpen: Accessor<boolean>;
  setSplitPickerOpen: Setter<boolean>;
}

export function createOverlayState(deps: OverlayStateDeps) {
  const {
    currentPageId, runAutoPrompt, newTabPickerOpen, setNewTabPickerOpen, splitPickerOpen,
    setSplitPickerOpen,
  } = deps;

  const [vaultOpen, setVaultOpen] = createSignal(false);
  const [appSettingsOpen, setAppSettingsOpen] = createSignal(false);
  const [appSettingsSection, setAppSettingsSection] = createSignal<"general" | "vaults">("general");
  const [trashOpen, setTrashOpen] = createSignal(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = createSignal(false);
  const [capturePrefill, setCapturePrefill] = createSignal<{ title: string; body: string } | null>(null);
  const [moveNodeTarget, setMoveNodeTarget] = createSignal<TrackrNode | null>(null);
  const [moveParentTarget, setMoveParentTarget] = createSignal<MoveParentTarget | null>(null);

  const [nodeSettingsId, setNodeSettingsId] = createSignal<number | null>(null);
  let lastSettingsNavKey = currentPageId();
  createEffect(
    () => currentPageId(),
    (pageId) => {
      if (pageId === lastSettingsNavKey) return;
      lastSettingsNavKey = pageId;
      // Settings opened for the page being navigated to stay open.
      if (nodeSettingsId() !== pageId) setNodeSettingsId(null);
    },
  );
  const [settingsSection, setSettingsSection] = createSignal<PageSettingsTab>("general");

  const [autoModal, setAutoModal] = createSignal<AutoModalState | null>(null);
  /** A report to open in the Studio once page settings → Reports shows. */
  const [studioRequest, setStudioRequest] = createSignal<number | "new" | null>(null);
  const [runReportModal, setRunReportModal] = createSignal<{
    output: ReportDef;
    container: TrackrNode;
  } | null>(null);

  // Quick Open (⌘K) & Command Palette (⌘⇧P) & Keyboard Shortcuts (?)
  const [paletteMode, setPaletteMode] = createSignal<PaletteMode | null>(null);
  const [paletteInitialQuery, setPaletteInitialQuery] = createSignal("");
  const [pendingHeadingTarget, setPendingHeadingTarget] = createSignal<{
    nodeId: number;
    heading: string;
  } | null>(null);
  // A key pressed in a peek for the full page it opens (PagePeek). Only a text page takes
  // it, so it lapses if no page did.
  const [pendingPageEdit, setPendingPageEditRaw] = createSignal<{ nodeId: number; how: PeekEditKey } | null>(null);
  let pendingPageEditTimer: ReturnType<typeof setTimeout> | undefined;
  function setPendingPageEdit(next: { nodeId: number; how: PeekEditKey } | null) {
    clearTimeout(pendingPageEditTimer);
    setPendingPageEditRaw(next);
    if (next) pendingPageEditTimer = setTimeout(() => setPendingPageEditRaw(null), 3000);
  }
  const paletteOpen = () => paletteMode() !== null;
  const setPaletteOpen = (open: boolean) => {
    if (!open) setPaletteInitialQuery("");
    setPaletteMode(open ? "open" : null);
  };
  const openTagSearch = (tag: string) => {
    setPaletteInitialQuery(`#${tag}`);
    setPaletteMode("open");
  };
  const [globalSearchOpen, setGlobalSearchOpen] = createSignal(false);
  const [globalSearchInitialQuery, setGlobalSearchInitialQuery] = createSignal("");
  const [shortcutsOpen, setShortcutsOpen] = createSignal(false);

  const [editBlockModal, setEditBlockModal] = createSignal<PageBlock | null>(null);
  const [addBlockKind, setAddBlockKind] = createSignal<AddBlockKind | null>(null);
  // The node the Add Block modal adds to; null means the current page.
  const [addBlockHostId, setAddBlockHostId] = createSignal<number | null>(null);
  // A new collection's starting scope (Shift+H: subtree).
  const [addBlockScope, setAddBlockScope] = createSignal<AddBlockScope | null>(null);
  function openAddBlock(
    kind: AddBlockKind,
    opts: { hostId?: number; scope?: AddBlockScope } = {},
  ) {
    setAddBlockHostId(opts.hostId ?? null);
    setAddBlockScope(opts.scope ?? null);
    setAddBlockKind(kind);
  }
  const [newPageModal, setNewPageModal] = createSignal<NewPageModalState | null>(null);
  const [createModal, setCreateModal] = createSignal<CreateModalState | null>(null);
  const [modelModal, setModelModal] = createSignal<ModelModalState | null>(null);
  const [peekState, setPeekState] = createSignal<PeekState | null>(null);

  let peekReturnFocusEl: HTMLElement | null = null;
  let lastPeekFocusState: readonly [number | null, number | null] = [null, currentPageId()];
  createEffect(
    () => [peekState()?.nodeId ?? null, currentPageId()] as const,
    ([peekId, pageId]) => {
      const [prevPeekId, prevPageId] = lastPeekFocusState;
      if (peekId === prevPeekId && pageId === prevPageId) return;
      lastPeekFocusState = [peekId, pageId];
      const closedPeek = prevPeekId !== null && peekId === null;
      const leftPage = prevPageId !== null && pageId !== prevPageId;
      if (closedPeek && !leftPage) {
        const ret = peekReturnFocusEl;
        peekReturnFocusEl = null;
        if (ret && ret.isConnected) {
          queueMicrotask(() => {
            if (!document.querySelector(".peek-backdrop, .modal-backdrop")) {
              ret.focus({ preventScroll: true });
            }
          });
        }
      } else if (peekId === null) {
        peekReturnFocusEl = null;
      }
      if (closedPeek || leftPage) {
        queueMicrotask(() => {
          window.dispatchEvent(new CustomEvent("trackr:restore-calendar-focus"));
        });
      }
    },
  );
  const [blueprintModal, setBlueprintModal] = createSignal<string | null>(null);
  const [importModalSource, setImportModalSource] = createSignal<"obsidian" | "notion" | null>(
    null,
  );
  const [pageMenu, setPageMenu] = createSignal<{
    page: TrackrNode;
    left: number;
    top: number;
  } | null>(null);
  const [modalError, setModalError] = createSignal("");
  const [extractDockHover, setExtractDockHover] = createSignal<string | null>(null);

  function hasOpenModal(): boolean {
    return Boolean(
      paletteOpen() ||
        quickCaptureOpen() ||
        moveNodeTarget() !== null ||
        moveParentTarget() !== null ||
        shortcutsOpen() ||
        appSettingsOpen() ||
        trashOpen() ||
        addBlockKind() ||
        editBlockModal() ||
        newPageModal() ||
        createModal() ||
        modelModal() ||
        autoModal() ||
        runAutoPrompt() ||
        runReportModal() !== null ||
        blueprintModal() !== null ||
        Boolean(document.querySelector(".modal-backdrop")),
    );
  }

  // A click outside the page menu or a tab picker closes it.
  function onDocPointerDown(e: PointerEvent) {
    const target = e.target as HTMLElement | null;
    if (pageMenu() !== null) {
      if (!target || !target.closest(".page-context-menu")) {
        setPageMenu(null);
      }
    }
    if (newTabPickerOpen()) {
      if (!target || !target.closest(".new-tab-popover-anchor")) {
        setNewTabPickerOpen(false);
      }
    }
    if (splitPickerOpen()) {
      if (!target || !target.closest(".split-picker-anchor")) {
        setSplitPickerOpen(false);
      }
    }
  }

  return {
    vaultOpen, setVaultOpen, appSettingsOpen, setAppSettingsOpen, appSettingsSection,
    setAppSettingsSection, trashOpen, setTrashOpen, quickCaptureOpen, setQuickCaptureOpen,
    capturePrefill, setCapturePrefill,
    moveNodeTarget, setMoveNodeTarget, moveParentTarget, setMoveParentTarget, nodeSettingsId,
    setNodeSettingsId, settingsSection, setSettingsSection, autoModal, setAutoModal,
    studioRequest, setStudioRequest, runReportModal, setRunReportModal, paletteMode,
    setPaletteMode, paletteInitialQuery, pendingHeadingTarget, setPendingHeadingTarget,
    pendingPageEdit, setPendingPageEdit, paletteOpen, setPaletteOpen, openTagSearch,
    globalSearchOpen, setGlobalSearchOpen, globalSearchInitialQuery, setGlobalSearchInitialQuery,
    shortcutsOpen, setShortcutsOpen, editBlockModal,
    setEditBlockModal, addBlockKind, setAddBlockKind, addBlockHostId, addBlockScope, openAddBlock, newPageModal, setNewPageModal,
    createModal, setCreateModal, modelModal, setModelModal, peekState, setPeekState,
    blueprintModal, setBlueprintModal, importModalSource, setImportModalSource, pageMenu,
    setPageMenu, modalError, setModalError, extractDockHover, setExtractDockHover, hasOpenModal,
    onDocPointerDown,
    setPeekReturnFocusEl: (el: HTMLElement | null) => {
      peekReturnFocusEl = el;
    },
  };
}
