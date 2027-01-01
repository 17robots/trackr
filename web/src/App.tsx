import { createEffect, createMemo, createSignal, For, lazy, Loading, onCleanup, onSettled, Show, type Setter } from "solid-js";
import {
  appendRelationTarget,
  isBackingList,
  isSidebarHidden,
  isTemplateNode,
  parseFlatDcf,
  removeRelationTarget,
  resolveBlobUrl,
  TrackrClient,
  type PageBlock,
  type PresenceViewer,
  type PropValue,
  type TrackrNode,
  type VaultConnection,
  type Workspace,
} from "./api";
import { createAutomationActions } from "./app/automationActions";
import { createAppKeyHandler, exLine } from "./app/keyboard";
import { createCreationActions } from "./app/creation";
import { createBlockAdder } from "./app/blockAdd";
import { createDocBlockActions } from "./app/docBlocks";
import { createNewItemActions } from "./app/newItemActions";
import { createNodeMoveActions } from "./app/nodeMoves";
import { createDeletionActions } from "./app/deletion";
import { createMoveUndo } from "./app/moveUndo";
import { createCollectionFieldActions } from "./app/collectionFields";
import { createModalSubmitActions } from "./app/modalSubmits";
import { createBlockCommitActions } from "./app/blockCommits";
import { createNodeEditActions } from "./app/nodeEdits";
import { createReportActions } from "./app/reportActions";
import { createVaultConnectionActions } from "./app/vaultConnection";
import { createNavigationActions } from "./app/navigation";
import { invalidateAttachmentCache, reconcileViewStateNodeId } from "./app/viewStateMemory";
import { createPageProps } from "./app/pageProps";
import { createPageBodyActions } from "./app/pageBodies";
import { createWorkspaceSettingsActions } from "./app/workspaceSettings";
import { createModelActions } from "./app/modelActions";
import { createAttachmentActions } from "./app/attachments";
import { createAutomationViews } from "./app/automationViews";
import {
  collectPinnedBodyIds,
  createBatchedBodyHydrator,
  createWorkspaceData,
} from "./app/workspaceData";
import {
  clearNodeBodyStore,
  evictColdBodiesInStore,
  getNodeBodyLru,
  isNodeBodyOmitted,
  setNodeBodyEntry,
  touchNodeBodyLru,
} from "./app/nodeBodyStore";
import { createLocalDeviceVault, isMobileOfflineEnabled, loadLocalDeviceVaults } from "./app/localVaults";
import { createFeedback } from "./app/feedback";
import { IconAlertTriangle } from "./Icons";
import { canEdit, setCurrentUser, setVaultAccess, VIEW_ONLY_MESSAGE } from "./app/access";
import { createServerSync, nextReconnectDelayMs } from "./app/serverSync";
import { setAiBridge } from "./aiBridge";
import { setNodeBodyFetcher } from "./reportStudio/bodyFetcher";
import { clearChecklistStatsCache } from "./checklistStatsCache";
import { clearBodyLowCache } from "./app/bodyLowCache";
import { setUndoHost } from "./undoHost";
import { createBrowserSync } from "./app/browserSync";
import { createOverlayState } from "./app/overlayState";
import { createQuickActions } from "./app/quickActions";
import { createDisplayPrefs } from "./app/displayPrefs";
import { createMobileEnv } from "./app/mobile";
import { computeRubberBandPull, shouldSettleDrawerOpen } from "./app/mobileGestures";
import {
  countOfflineEditsFor,
  dropOfflineEdit,
  flushOfflineEditsFor,
  loadOfflineEdits,
  setOfflineRejectionHandler,
  setOfflineStorageErrorHandler,
  subscribeOfflineEdits,
  type OfflineEditConflict,
} from "./app/offlineEdits";
import {
  countOfflineAttachmentsFor,
  flushOfflineAttachmentsFor,
  hydrateOfflineAttachmentUrls,
  subscribeOfflineAttachments,
} from "./app/offlineAttachments";
import type { ConflictInfo } from "./conflicts";

const OfflineConflictModal = lazy(() => import("./modals/ConflictDiffModal"), {
  export: "ConflictDiffModal",
});
import { startReminderWatcher } from "./app/reminders";
import {
  currentClientVersion,
  isNewerServerVersion,
  reloadFreshApp,
  startServiceWorkerUpdateWatcher,
} from "./app/versionWatcher";
import { initNativeBridge } from "./app/nativeBridge";
import { writeClipboardText } from "./clipboardText";
import { VIM_EX_EVENT, type VimExEventDetail } from "./editor/vimEvents";
import { hotkeyHint } from "./hotkeys";
import { MobileNavBar } from "./MobileNavBar";
import { StatusBar } from "./StatusBar";
import type { AppModalsCtx } from "./modals/appModalsContext";
import type { OpenInsertTemplateDetail } from "./editor/templateInsert";
const AppModals = lazy(() => import("./AppModals"), { export: "AppModals" });
const PageHoverPreview = lazy(() => import("./PageHoverPreview"), {
  export: "PageHoverPreview",
});
import { AppMainPane, type AppMainPaneCtx } from "./AppMainPane";
import { AppSplitPane, type AppSplitPaneCtx } from "./AppSplitPane";
import { PaneContent } from "./PaneContent";
import type { RightSidebarTab } from "./RightSidebar";
import type { createPageCollabSession } from "./app/collabClient";
import { setActiveCollectionQueryRunner } from "./app/serverQuery";
import {
  COLLAB_CRDT_LOCAL_OPS_EVENT,
  COLLAB_CRDT_REMOTE_EVENT,
  COLLAB_CRDT_STATE_REPLY_EVENT,
  COLLAB_CURSORS_EVENT,
  COLLAB_LOCAL_PATCH_EVENT,
  isCollabActiveForNode,
  setCollabActiveForNode,
  setLocalCollabClientId,
  type CollabCrdtLocalOpsDetail,
  type CollabCrdtRemoteDetail,
  type CollabCrdtStateReplyDetail,
  type CollabCursorsEventDetail,
  type CollabLocalPatchDetail,
  type RemoteCollabCursor,
} from "./editor/collabEvents";
import type { CrdtOp } from "./editor/textCrdt";
import { CURSOR_POS_EVENT, type CursorPosDetail } from "./editor/editorCommands";
import {
  HYDRATE_TRANSCLUDED_NODE_EVENT,
  SAVE_TRANSCLUDED_NODE_EVENT,
  type HydrateTranscludedNodeDetail,
  type SaveTranscludedNodeDetail,
} from "./editor/transclusionEvents";
import { OPEN_INLINE_COMMENT_EVENT, PAGE_COMMENTS_PROP_KEY } from "./pageComments";
import {
  loadSavedWorkspaces,
  saveSavedWorkspaces,
  type SavedWorkspaceLayout,
} from "./workspacePrefs";
import type { PaneContentCtx } from "./PaneContent";
import { isCanvasPageNode, isCollectionPage } from "./pageView";
import { createNoteComposerActions } from "./app/noteComposerActions";
import { isPageTile, pageTileTargetId } from "./pageTile";
import { shallowArrayEqual } from "./reactive";
import { Sidebar } from "./Sidebar";
import { TabBar } from "./TabBar";
import { activeNodeDrag, isDragLeavingElement } from "./dragTransfer";
import { createNodeClipboardActions } from "./app/nodeClipboard";
import { createNodeDropActions } from "./app/nodeDrops";
import { createTemplateActions } from "./app/templateActions";
import { createTabManager } from "./app/useTabManager";
import {
  buildTabPickerCandidates,
  computeTabDisplayInfo,
  nodeIconOf,
  type PickerCandidate,
} from "./app/workspaceHelpers";
import {
  combinedSyncPillState,
  createRelaySyncStatus,
  createSyncStatus,
  syncPillState,
} from "./syncStatus";
import {
  buildSavedServersPayload,
  fetchDesktopState,
  foreignBearerFor,
  isForeignUrl,
  isLoopbackOrigin,
  loadDesktopRemoteVault,
  loadServerTokens,
  persistDesktopState,
  registerRemoteProxy,
  saveDesktopRemoteVault,
  serverCall,
  serverLabel,
  serverOrigin,
  SERVER_TOKENS_KEY,
  takeAuthFeedbackFromHash,
  type ServerMeta,
} from "./servers";
import type { AccountsTab } from "./modals/ServerAccountsModal";
import {
  defaultVaultUrl,
  loadLastSession,
  loadSavedVaults,
  normalizeVaultUrl,
  pageVaultPrefix,
  VAULTS_STORAGE_KEY,
  DAILY_NOTES_CHANGE_EVENT,
  DAILY_NOTES_STORAGE_KEY,
  loadDailyNotesEnabled,
  type WorkspaceTab,
  VIM_STORAGE_KEY,
} from "./workspacePrefs";

const AutomationFormView = lazy(() => import("./AutomationsView"), { export: "AutomationFormView" });
const ServerAccountsModal = lazy(() => import("./modals/ServerAccountsModal"), { export: "ServerAccountsModal" });
const RightSidebar = lazy(() => import("./RightSidebar"), { export: "RightSidebar" });

export function App() {
  const {
    sidebarCollapsed,
    setSidebarCollapsed,
    zenMode,
    setZenMode,
    toggleZenMode,
    theme,
    selectTheme,
    scale,
    selectScale,
    readableLineLength,
    toggleReadableLineLength,
  } = createDisplayPrefs();
  const { isMobile, touchOnly, isOnline, offlineQueue, pushOfflineCapture, replaceOfflineQueue } =
    createMobileEnv();

  // Vault / server connections (bottom of sidebar) + restore last accessed vault/workspace/page
  const initialVaults = loadSavedVaults();
  const initialSession = loadLastSession();
  // A page opened at a vault's own address (/v/NAME on a server hosting
  // several vaults) opens that vault, whatever was open last.
  const pageVault = pageVaultPrefix() ? defaultVaultUrl() : "";
  if (pageVault && !initialVaults.some((v) => normalizeVaultUrl(v.url) === normalizeVaultUrl(pageVault))) {
    initialVaults.push({ label: pageVaultPrefix().slice(3), url: pageVault });
  }
  const desktopRemote = loadDesktopRemoteVault();
  const initialUrl =
    desktopRemote ||
    pageVault ||
    ((initialSession?.url &&
    initialVaults.some((v) => normalizeVaultUrl(v.url) === normalizeVaultUrl(initialSession.url))
      ? initialSession.url
      : initialVaults[0]?.url) ??
      "");
  const [vaults, setVaults] = createSignal<VaultConnection[]>(initialVaults);
  const [activeUrl, setActiveUrl] = createSignal(initialUrl);
  const [connecting, setConnecting] = createSignal(true);
  const [connected, setConnected] = createSignal(false);
  const [serverVersion, setServerVersion] = createSignal("");
  const [swUpdateReady, setSwUpdateReady] = createSignal(false);
  const [updateDismissed, setUpdateDismissed] = createSignal(false);
  const updateAvailableLabel = () => {
    if (updateDismissed()) return "";
    const sv = serverVersion();
    const cv = currentClientVersion();
    if (cv && sv && isNewerServerVersion(cv, sv)) return `Trackr v${sv} available`;
    if (swUpdateReady()) return "New Trackr update ready";
    return "";
  };
  const [serverWorkspaces, setServerWorkspaces] = createSignal<Workspace[]>([]);
  const [workspace, setWorkspace] = createSignal<Workspace | null>(null);
  const [globalError, setGlobalErrorRaw] = createSignal("");
  // A change refused because the vault is view only is one toast, never the
  // error banner (see app/access.ts).
  const setGlobalError = ((v: string | ((prev: string) => string)) => {
    const next = typeof v === "function" ? v(globalError()) : v;
    if (next === VIEW_ONLY_MESSAGE) {
      showToast(next);
      return globalError();
    }
    return setGlobalErrorRaw(next);
  }) as Setter<string>;

  const {
    undoStack, toastMsg, setToastMsg, toastCanUndo, setToastCanUndo, confirmDialog,
    setConfirmDialog, askConfirm, showToast, pushHistory, runHistoryGroup, dropHistory, performUndo, performRedo, isNewestHistory,
    canUndo, canRedo,
  } = createFeedback({ setGlobalError });
  TrackrClient.onViewOnly = () => showToast(VIEW_ONLY_MESSAGE);

  // Sidebar order & inline rename
  // The vault's setting (sidebar_order), read as it loads.
  const [sidebarOrder, setSidebarOrderRaw] = createSignal<number[]>([]);
  const [sidebarRenameId, setSidebarRenameId] = createSignal<number | null>(null);
  const [sidebarRenameDraft, setSidebarRenameDraft] = createSignal("");

  const workspaceTemplatesNodeId = (): number | null => {
    const raw = (parseFlatDcf(workspace()?.settings_dcf || "").templates_node_id ?? "").trim();
    const id = Number(raw);
    return Number.isFinite(id) && id > 0 ? id : null;
  };

  // Workspace data (allBlocks cached across the workspace for instant page switching & linked collections)
  const {
    models, setModels, formsByModelId, setFormsByModelId, formsByModel, allBlocks, setAllBlocks,
    setBlocksLoaded, rawNodes, setRawNodes, nodes, setNodes, nodesById, structuralNodes,
    structuralNodesById, modelsForScope,
    formsForScope, treePages, nonTemplateNodes, orphanedNodesList, trashedNodes, dueTodayNodes,
    canvasBlocksForNode, docBlocksForNode, sortBySidebarOrder, rootPages, hiddenPages, childPages,
    pageTemplates, owningCollectionsForNode, collectionFieldsForNode,
    collectionDefaultFullWidthForNode, effectiveFullWidthForNode, collectionBadgeLabelForNode,
    siblingsForNode, ownedLocalItemsForBlock, workflowCountForNode,
  } = createWorkspaceData({ sidebarOrder, templatesNodeId: workspaceTemplatesNodeId });

  const {
    effectiveSaveStatus, lastSaveError, clearSaveError, client, markLocalMutation, drainEventCursor, trackMutations, startPolling,
    catchUpViaDelta, getCachedClient, setCachedClient, setEventCursorReady, setLastSyncedEventSeq,
  } = createServerSync({
    activeUrl, workspace, connected, connecting, setRawNodes, nodesById, setAllBlocks,
    isBodyDirty: (key) => bodySaves.isDirty(key),
    onWorkspacePulled: (ws, askedAt) => applyPulledSettings(ws, askedAt),
    onDisconnected: () => setConnected(false),
    onRemoteEvents: (sseConnected) => autoActions.notifyRemoteEvents(sseConnected),
  });
  const {
    bodySaves, saveBody, finishUploadInNode, handleQuickBodyChange, bodiesSettled, isBodyDirty, bodyOf, restoreText, retryFailedSaves,
  } = createPageBodyActions({
    setNodes, nodesById, setGlobalError, globalError, workspace, client, pushHistory,
  });
  // The one way a block is added to a page (core add_block places it).
  const { addBlock } = createBlockAdder({
    workspace, client, setAllBlocks, setNodes, bodiesSettled,
    markLocalMutation: () => markLocalMutation(),
  });
  // The app's one undo order: editors and diagrams push their steps here and hand it their undo keys.
  setUndoHost({
    undo: () => void performUndo(),
    redo: () => void performRedo(),
    canUndo,
    canRedo,
    push: pushHistory,
    isNewest: isNewestHistory,
    restoreText,
  });
  onCleanup(() => setUndoHost(null));
  const syncStatus = createSyncStatus(activeUrl);
  const relaySyncStatus = createRelaySyncStatus(activeUrl, client, connected);
  onSettled(() => {
    const fb = takeAuthFeedbackFromHash();
    if (fb.linked) showToast(`Linked ${fb.linked} sign-in`);
    else if (fb.error) setGlobalError(fb.error);
  });
  // The accounts window of the server this page came from (users, members).
  const [accountsModal, setAccountsModal] = createSignal<{
    origin: string;
    vault: { name: string; title: string };
    isAdmin: boolean;
    tab: AccountsTab;
  } | null>(null);
  async function openAccounts(tab: AccountsTab, vault: { name: string; title: string }, targetOrigin?: string) {
    const origin = targetOrigin || serverOrigin(activeUrl());
    const meta = await serverCall<ServerMeta>(origin, "GET", "/api/v1/meta", {
      token: foreignBearerFor(origin) || undefined,
    }).catch(() => null);
    setAccountsModal({ origin, vault, isAdmin: !!meta?.user?.is_admin, tab });
  }

  const {
    addExtraFieldToBlock,
    upsertCollectionField,
    renameExtraFieldOnBlock,
    deleteExtraFieldOnBlock,
    discardUnusedBackingList,
  } = createCollectionFieldActions({
    allBlocks, formsByModel, workspace, nodes, setNodes, client, showToast,
    askConfirm, pushHistory, runHistoryGroup,
    commitBlock: (b, recordHistory) => commitBlock(b, recordHistory),
    deletePages: (nodeIds, label, toast) => deletePages(nodeIds, label, toast),
    updateNodeClearProps: (wsId, nodeId, patch, clearedKeys) =>
      updateNodeClearProps(wsId, nodeId, patch, clearedKeys),
  });

  // Workspace Tabs & Split View Manager (extracted to src/app/useTabManager.ts)
  const {
    tabs, setTabs, activeTabId, setActiveTabId, splitTabId, setSplitTabId, splitRatio,
    setSplitRatio, splitOrientation, setSplitOrientation, toggleSplitOrientation, splitResizing, activePane, setActivePane, newTabPickerOpen,
    setNewTabPickerOpen, splitPickerOpen, setSplitPickerOpen, activeTab, currentPageId,
    containerTab, expandedBlockId, primaryTabs, focusedTab, patchTabById,
    patchActiveTab, patchFocusedPaneTab, replaceContainerId, setCurrentPageId, setContainerTab, setExpandedBlockId,
    activateTab, openInNewTab, openBlankTab, openTargetInSplit,
    closeSplitPane, togglePinTab, closeTab, canReopenClosedTab, reopenClosedTab, activatePrimaryTabByIndex,
    reorderPrimaryTab, duplicateTab, closeOtherTabs, closeTabsToRight, stepOpenTab,
    swapSplitPanes, promoteSplitToMain, toggleActivePaneFocus, toggleSplitView,
    startSplitResize, openGraphView, closeGraphView, openVaultHealthView,
  } = createTabManager({
    getFallbackPageId: () => rootPages()[0]?.id ?? 0,
    getPersistContext: () => ({
      connected: connected(),
      workspaceId: workspace()?.id ?? 0,
      url: activeUrl(),
    }),
    onClearOverlays: () => {
      setPeekState(null);
      setNodeSettingsId(null);
    },
  });
  const {
    allCollectionTargets,
    handleNewItemSubmit: submitNewItemOnline,
  } = createNewItemActions({
    currentPageId, nodesById, allBlocks, formsByModel, workspace, client, setNodes,
    showToast, setAllBlocks, setGlobalError,
    recordRecent: (id) => recordRecent(id),
    openNode: (n) => openNode(n),
    takeOptimisticId,
    reconcileOptimisticNodeId: (oldId, newId) => reconcileOptimisticNodeId(oldId, newId),
    pageTemplates,
    createFromTemplate: (tpl, opts) => createFromTemplate(tpl, opts),
  });

  const handleNewItemSubmit = async (opts: {
    title: string;
    body_md: string;
    containerId: number | null;
    collectionBlockId: number | null;
    openAfter?: boolean;
  }) => {
    if (!isOnline()) {
      pushOfflineCapture({
        title: opts.title,
        body_md: opts.body_md,
        view: null,
        containerId: opts.containerId,
        collectionBlockId: opts.collectionBlockId,
        props: {},
      });
      showToast(`Saved "${opts.title}" offline — will sync when reconnected`);
      return null;
    }
    try {
      return await submitNewItemOnline(opts);
    } catch (err) {
      if (!navigator.onLine || err instanceof TypeError) {
        pushOfflineCapture({
          title: opts.title,
          body_md: opts.body_md,
          view: null,
          containerId: opts.containerId,
          collectionBlockId: opts.collectionBlockId,
          props: {},
        });
        showToast(`Saved "${opts.title}" offline — will sync when reconnected`);
        return null;
      }
      throw err;
    }
  };

  const [offlineEditsTick, setOfflineEditsTick] = createSignal(0);
  onCleanup(subscribeOfflineEdits(() => setOfflineEditsTick((n) => n + 1)));
  onCleanup(subscribeOfflineAttachments(() => setOfflineEditsTick((n) => n + 1)));
  onSettled(() => {
    setOfflineStorageErrorHandler((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Offline storage full — unable to save edit (${msg})`);
    });
    setOfflineRejectionHandler((rej) => {
      const label = rej.title || rej.filename || (rej.nodeId ? `page #${rej.nodeId}` : rej.kind);
      const code = rej.status ? ` (HTTP ${rej.status})` : "";
      showToast(`Offline ${rej.kind} rejected for "${label}"${code}: ${rej.reason}`);
    });
    void hydrateOfflineAttachmentUrls();
    try {
      const params = new URLSearchParams(window.location.search);
      const billing = params.get("billing");
      if (billing === "success") {
        showToast("Subscription active! Your plan has been upgraded.");
        params.delete("billing");
        const nextQs = params.toString();
        window.history.replaceState(null, "", `${window.location.pathname}${nextQs ? `?${nextQs}` : ""}${window.location.hash}`);
      } else if (billing === "cancel") {
        showToast("Checkout canceled — your current plan is unchanged.");
        params.delete("billing");
        const nextQs = params.toString();
        window.history.replaceState(null, "", `${window.location.pathname}${nextQs ? `?${nextQs}` : ""}${window.location.hash}`);
      }
    } catch {
      // ignore non-browser env
    }
  });
  onCleanup(() => {
    setOfflineStorageErrorHandler(null);
    setOfflineRejectionHandler(null);
  });
  const pendingOfflineEditCount = () => {
    offlineEditsTick();
    return (
      countOfflineEditsFor(activeUrl(), workspace()?.id) +
      countOfflineAttachmentsFor(activeUrl(), workspace()?.id)
    );
  };
  const [offlineConflicts, setOfflineConflicts] = createSignal<OfflineEditConflict[]>([]);
  const [resolvingOfflineConflict, setResolvingOfflineConflict] = createSignal<OfflineEditConflict | null>(null);
  const notifiedConflictKeys = new Set<string>();

  function offlineConflictKey(c: OfflineEditConflict): string {
    return `${c.url}|${c.wsId}|${c.nodeId}|${c.serverNode.updated_at}|${c.localEdit.updatedAt}`;
  }

  function rewriteConflictBodyUrl(
    c: OfflineEditConflict,
    placeholder: string,
    realUrl: string,
  ): OfflineEditConflict {
    const localBody = c.localEdit.body_md;
    const serverBody = c.serverNode.body_md;
    const localChanged = Boolean(localBody && localBody.includes(placeholder));
    const serverChanged = Boolean(serverBody && serverBody.includes(placeholder));
    if (!localChanged && !serverChanged) return c;
    return {
      ...c,
      localEdit: localChanged
        ? { ...c.localEdit, body_md: localBody!.split(placeholder).join(realUrl) }
        : c.localEdit,
      serverNode: serverChanged
        ? { ...c.serverNode, body_md: serverBody.split(placeholder).join(realUrl) }
        : c.serverNode,
    };
  }

  function toOfflineConflictInfo(c: OfflineEditConflict): ConflictInfo {
    const mergedProps: Record<string, PropValue> = {
      ...(c.serverNode.props ?? {}),
      ...(c.localEdit.props ?? {}),
      ...(c.localEdit.icon !== undefined ? { _icon: c.localEdit.icon } : {}),
    };
    const localCopy: TrackrNode = {
      ...c.serverNode,
      title: c.localEdit.title ?? c.serverNode.title,
      body_md: c.localEdit.body_md ?? c.serverNode.body_md,
      props: mergedProps,
    };
    return {
      role: "original",
      original: c.serverNode,
      copy: localCopy,
      baseBody: c.localEdit.baseBody,
      source: "this device (offline)",
      allCopies: [localCopy],
      isOffline: true,
    };
  }

  async function resolveOfflineConflict(
    c: OfflineEditConflict,
    choice: "keep_server" | "use_local" | "merge",
    mergedBody?: string,
    resolved?: { body_md: string; title?: string; propsPatch: Record<string, unknown> },
  ) {
    try {
      const serverSnapshot = c.serverNode;
      const localTitle = c.localEdit.title ?? serverSnapshot.title;
      const localBody = c.localEdit.body_md ?? serverSnapshot.body_md;
      const localProps: Record<string, PropValue> = {
        ...(c.localEdit.props ?? {}),
        ...(c.localEdit.icon !== undefined ? { _icon: c.localEdit.icon } : {}),
      };
      const serverPropsForLocalKeys: Record<string, PropValue> = {};
      for (const k of Object.keys(localProps)) {
        serverPropsForLocalKeys[k] = (serverSnapshot.props?.[k] ?? null) as PropValue;
      }

      if (choice === "keep_server") {
        dropOfflineEdit(c.url, c.wsId, c.nodeId);
        setNodes((prev) => prev.map((n) => (n.id === serverSnapshot.id ? serverSnapshot : n)));
        pushHistory({
          label: `Keep server version of "${serverSnapshot.title}"`,
          undo: async () => {
            const restorePatch: { title?: string; body_md?: string; props?: Record<string, PropValue> } = {};
            if (c.localEdit.title !== undefined) restorePatch.title = localTitle;
            if (c.localEdit.body_md !== undefined) restorePatch.body_md = localBody;
            if (Object.keys(localProps).length > 0) restorePatch.props = localProps;
            const r = await client().updateNode(c.wsId, c.nodeId, restorePatch);
            setNodes((prev) => prev.map((n) => (n.id === r.id ? r : n)));
          },
          redo: async () => {
            const redoPatch: { title?: string; body_md?: string; props?: Record<string, PropValue> } = {
              title: serverSnapshot.title,
              body_md: serverSnapshot.body_md,
              ...(Object.keys(serverPropsForLocalKeys).length > 0 ? { props: serverPropsForLocalKeys } : {}),
            };
            const r = await client().updateNode(c.wsId, c.nodeId, redoPatch);
            setNodes((prev) => prev.map((n) => (n.id === r.id ? r : n)));
          },
        });
        showToast(`Kept server version of "${serverSnapshot.title}"`, true);
      } else {
        const patch: { title?: string; body_md?: string; props?: Record<string, PropValue> } = {};
        if (choice === "use_local") {
          if (c.localEdit.title !== undefined) patch.title = c.localEdit.title;
          if (c.localEdit.body_md !== undefined) patch.body_md = c.localEdit.body_md;
          if (Object.keys(localProps).length > 0) patch.props = localProps;
        } else if (resolved) {
          patch.body_md = resolved.body_md;
          if (resolved.title !== undefined && resolved.title !== serverSnapshot.title) {
            patch.title = resolved.title;
          }
          if (Object.keys(resolved.propsPatch).length > 0) {
            patch.props = resolved.propsPatch as Record<string, PropValue>;
          }
        } else {
          const { mergeConflictBodies } = await import("./conflicts");
          patch.body_md =
            mergedBody ??
            mergeConflictBodies(
              serverSnapshot.body_md,
              c.localEdit.body_md ?? serverSnapshot.body_md,
              "this device (offline)",
            );
          if (c.localEdit.title !== undefined && c.localEdit.title !== serverSnapshot.title) {
            patch.title = c.localEdit.title;
          }
          if (Object.keys(localProps).length > 0) {
            patch.props = localProps;
          }
        }
        const updated = await client().updateNode(c.wsId, c.nodeId, patch);
        dropOfflineEdit(c.url, c.wsId, c.nodeId);
        setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        const undoPatch: { title?: string; body_md?: string; props?: Record<string, PropValue> } = {};
        if (patch.title !== undefined) undoPatch.title = serverSnapshot.title;
        if (patch.body_md !== undefined) undoPatch.body_md = serverSnapshot.body_md;
        if (patch.props) {
          const prevProps: Record<string, PropValue> = {};
          for (const k of Object.keys(patch.props)) {
            prevProps[k] = (serverSnapshot.props?.[k] ?? null) as PropValue;
          }
          undoPatch.props = prevProps;
        }
        pushHistory({
          label:
            choice === "merge"
              ? `Merge offline & server versions of "${updated.title}"`
              : `Use offline version of "${updated.title}"`,
          undo: async () => {
            const r = await client().updateNode(c.wsId, c.nodeId, undoPatch);
            setNodes((prev) => prev.map((n) => (n.id === r.id ? r : n)));
          },
          redo: async () => {
            const r = await client().updateNode(c.wsId, c.nodeId, patch);
            setNodes((prev) => prev.map((n) => (n.id === r.id ? r : n)));
          },
        });
        showToast(
          choice === "merge"
            ? `Merged offline & server versions of "${updated.title}"`
            : `Saved your offline version of "${updated.title}"`,
          true,
        );
      }
      notifiedConflictKeys.delete(offlineConflictKey(c));
      setOfflineConflicts((prev) => prev.filter((x) => !(x.wsId === c.wsId && x.nodeId === c.nodeId)));
      setResolvingOfflineConflict(null);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to resolve conflict");
    }
  }

  let flushingOffline = false;
  async function flushOfflineCaptures(opts?: { ignoreConnected?: boolean }) {
    if (flushingOffline || !isOnline() || (!opts?.ignoreConnected && !connected()) || !workspace()) return;
    const ws = workspace()!;
    const pending = offlineQueue();
    const pendingEdits = countOfflineEditsFor(activeUrl(), ws.id);
    const pendingAtts = countOfflineAttachmentsFor(activeUrl(), ws.id);
    if (pending.length === 0 && pendingEdits === 0 && pendingAtts === 0) return;
    flushingOffline = true;
    let syncedCaptures = 0;
    let syncedEdits = 0;
    let syncedAtts = 0;
    const remaining = [...pending];
    let detectedConflicts: OfflineEditConflict[] = [];
    const tempIdMap = new Map<number, number>();
    try {
      for (const item of pending) {
        try {
          await submitNewItemOnline({ ...item, openAfter: false });
          remaining.shift();
          syncedCaptures += 1;
        } catch {
          break;
        }
      }
      if (pending.length > 0) replaceOfflineQueue(remaining);
      if (pendingEdits > 0) {
        syncedEdits = await flushOfflineEditsFor(
          activeUrl(),
          ws.id,
          client(),
          (updated) => {
            setNodes((prev) =>
              prev.some((n) => n.id === updated.id)
                ? prev.map((n) => (n.id === updated.id ? updated : n))
                : [...prev, updated],
            );
          },
          (tempId, created) => {
            setNodes((prev) => prev.map((n) => (n.id === tempId ? created : n)));
            setTabs((prev) =>
              prev.map((t) => ({
                ...t,
                containerId: t.containerId === tempId ? created.id : t.containerId,
                openNodeId: t.openNodeId === tempId ? created.id : t.openNodeId,
              })),
            );
          },
          (conflict) => {
            detectedConflicts.push(conflict);
          },
          tempIdMap,
        );
      }
      if (pendingAtts > 0) {
        syncedAtts = await flushOfflineAttachmentsFor(
          activeUrl(),
          ws.id,
          client(),
          (updated) => {
            setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
          },
          tempIdMap,
          (placeholder, realUrl) => {
            detectedConflicts = detectedConflicts.map((c) => rewriteConflictBodyUrl(c, placeholder, realUrl));
            setOfflineConflicts((prev) => prev.map((c) => rewriteConflictBodyUrl(c, placeholder, realUrl)));
            setResolvingOfflineConflict((cur) => (cur ? rewriteConflictBodyUrl(cur, placeholder, realUrl) : cur));
          },
        );
      }
      if (detectedConflicts.length > 0) {
        // Re-read persisted edits so any rewritten `trackr-offline://` URLs are reflected in memory.
        const latestEdits = loadOfflineEdits();
        detectedConflicts = detectedConflicts.map((c) => {
          const fresh = latestEdits.find(
            (e) => e.url === c.url && e.wsId === c.wsId && e.nodeId === c.nodeId,
          );
          return fresh ? { ...c, localEdit: fresh } : c;
        });
        const newConflicts = detectedConflicts.filter((c) => !notifiedConflictKeys.has(offlineConflictKey(c)));
        for (const c of newConflicts) notifiedConflictKeys.add(offlineConflictKey(c));
        setOfflineConflicts(detectedConflicts);
        if (newConflicts.length > 0) {
          showToast(
            `${detectedConflicts.length} offline edit conflict${detectedConflicts.length === 1 ? "" : "s"} — tap Resolve to review`,
          );
        }
      } else {
        setOfflineConflicts((prev) => prev.filter((c) => !(c.wsId === ws.id && c.url === activeUrl().replace(/\/+$/, ""))));
      }
      const totalSynced = syncedCaptures + syncedEdits + syncedAtts;
      if (totalSynced > 0) {
        showToast(`Synced ${totalSynced} offline change${totalSynced === 1 ? "" : "s"}`);
      }
    } finally {
      flushingOffline = false;
    }
  }

  const totalPendingOffline = () => offlineQueue().length + pendingOfflineEditCount();
  const unconflictedPendingOffline = () => {
    const wsId = workspace()?.id;
    const normActive = activeUrl().replace(/\/+$/, "");
    const activeConflicts = offlineConflicts().filter(
      (c) => c.url === normActive && (wsId == null || c.wsId === wsId),
    ).length;
    return Math.max(0, totalPendingOffline() - activeConflicts);
  };
  const [syncingPending, setSyncingPending] = createSignal(false);

  async function retryPendingOfflineSync() {
    if (syncingPending()) return;
    setSyncingPending(true);
    try {
      if (!connected()) {
        // Verify connectivity and flush local offline edits BEFORE probeAndReconnect/connectTo
        // replaces rawNodes with server state (prevents reconnect clobber).
        if (workspace() && totalPendingOffline() > 0) {
          const reachable = await client()
            .meta()
            .then(() => true)
            .catch(() => false);
          if (!reachable) return;
          await flushOfflineCaptures({ ignoreConnected: true });
        }
        const res = await probeAndReconnect({ silent: true });
        if (res !== "connected") return;
      }
      await flushOfflineCaptures();
    } finally {
      setSyncingPending(false);
    }
  }

  async function reconnectNow(manual = false) {
    const hadLoaded = workspace() !== null && nodes().length > 0;
    if (!connected() && workspace() && totalPendingOffline() > 0) {
      const reachable = await client()
        .meta()
        .then(() => true)
        .catch(() => false);
      if (reachable) {
        await flushOfflineCaptures({ ignoreConnected: true });
      }
    }
    const res = await probeAndReconnect({ silent: !manual });
    if (res === "connected") {
      if (totalPendingOffline() > 0) {
        void flushOfflineCaptures();
      } else if (manual || hadLoaded) {
        showToast("Back online");
      }
    } else if (manual && res === "offline") {
      showToast("Still offline — server unreachable");
    }
    return res;
  }

  const saveErrorDetail = () =>
    lastSaveError() ||
    (globalError().startsWith("Couldn't save") ? globalError() : "") ||
    "Could not save changes — check your connection or server.";

  async function handleRetrySave() {
    const retried = retryFailedSaves();
    const pendingOffline = totalPendingOffline();
    if (pendingOffline > 0) {
      await flushOfflineCaptures({ ignoreConnected: true });
    }
    if (retried === 0 && pendingOffline === 0) {
      const ws = workspace();
      const cur = currentPage();
      if (ws && cur && !cur.body_omitted) {
        try {
          await saveBody(ws.id, cur.id, bodyOf(cur.id) ?? cur.body_md ?? "");
          clearSaveError();
          showToast("Saved changes");
          return;
        } catch (err) {
          showToast(err instanceof Error ? err.message : "Retry save failed");
          return;
        }
      }
      const res = await reconnectNow(true);
      if (res === "connected") clearSaveError();
    }
  }

  async function handleCopyCurrentPageContent() {
    const cur = currentPage();
    if (!cur) {
      showToast("No open page to copy");
      return;
    }
    const text = bodyOf(cur.id) ?? cur.body_md ?? "";
    const content = cur.title ? `# ${cur.title}\n\n${text}` : text;
    const ok = await writeClipboardText(content);
    showToast(ok ? `Copied "${cur.title || "page"}" content to clipboard` : "Could not access clipboard");
  }

  createEffect(
    () => [isOnline(), connected(), unconflictedPendingOffline()] as const,
    ([online, conn, count]) => {
      if (online && conn && count > 0) void flushOfflineCaptures();
      // Retry periodically while unconflicted offline changes are queued so reconnecting
      // Tailscale/VPN auto-syncs without re-triggering resolved/paused conflict toasts.
      if (count > 0) {
        const timer = window.setInterval(() => {
          if (document.visibilityState === "hidden") return;
          void retryPendingOfflineSync();
        }, 15_000);
        return () => window.clearInterval(timer);
      }
    },
  );

  // Automatically recover when disconnected (e.g. after a server restart, sleep/wake,
  // or brief Tailscale/Wi-Fi drop) instead of staying stuck on the Offline badge.
  createEffect(
    () => [connected(), connecting(), activeUrl()] as const,
    ([conn, isConnecting, url]) => {
      if (conn || isConnecting || !url) return;
      const lower = url.trim().toLowerCase();
      if (lower.startsWith("local://") || lower.startsWith("relay://")) return;

      let cancelled = false;
      let attempt = 0;
      let timer: number | undefined;

      const schedule = () => {
        if (cancelled) return;
        if (timer !== undefined) window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          void runProbe();
        }, nextReconnectDelayMs(attempt, Math.random));
      };

      const runProbe = async () => {
        if (cancelled || connected() || connecting()) return;
        if (document.visibilityState === "hidden") {
          schedule();
          return;
        }
        const res = await reconnectNow(false);
        if (cancelled || res === "connected" || res === "auth") return;
        attempt += 1;
        schedule();
      };

      const triggerSoon = () => {
        if (cancelled || document.visibilityState === "hidden") return;
        attempt = 0;
        if (timer !== undefined) window.clearTimeout(timer);
        void runProbe();
      };

      schedule();
      window.addEventListener("online", triggerSoon);
      window.addEventListener("focus", triggerSoon);
      window.addEventListener("pageshow", triggerSoon);
      document.addEventListener("visibilitychange", triggerSoon);
      return () => {
        cancelled = true;
        if (timer !== undefined) window.clearTimeout(timer);
        window.removeEventListener("online", triggerSoon);
        window.removeEventListener("focus", triggerSoon);
        window.removeEventListener("pageshow", triggerSoon);
        document.removeEventListener("visibilitychange", triggerSoon);
      };
    },
  );

  const {
    pinnedIds, setPinnedIdsRaw, recentIds, loadRecent, defaultPageTemplateId, setDefaultPageTemplateIdRaw,
    templatesNodeId, setTemplatesNodeIdRaw, setTemplatesNodeId, applyPulledSettings,
    vimMode, setVimMode, setVimModeEnabled, toggleVimMode, persistWorkspaceSettings,
    setDefaultPageTemplate, setMirrorDir, setMirrorGitAuto, savedSearches, saveSearch, removeSavedSearch,
    isPinned, togglePin, recordRecent,
    pruneNodeIdsFromHistory,
  } = createWorkspaceSettingsActions({ workspace, setWorkspace, sidebarOrder, setSidebarOrderRaw, client, showToast, pageTemplates });
  const effectiveVimMode = () => vimMode() && !touchOnly();
  const [dailyNotesEnabled, setDailyNotesEnabled] = createSignal(loadDailyNotesEnabled());
  // Preload Vim chunk on desktop when enabled so frame-0 activation stays synchronous,
  // while touch phones never download or parse the 424 kB Vim runtime at all.
  let editorPrefetched = false;
  createEffect(
    () => {
      if (!connected()) return false;
      const page = currentPage();
      return Boolean(page && !isCanvasPageNode(page) && !isCollectionPage(page));
    },
    (isTextPage) => {
      if (isTextPage && !editorPrefetched) {
        editorPrefetched = true;
        void import("./MarkdownEditor").catch(() => undefined);
      }
    },
  );

  createEffect(
    () => effectiveVimMode(),
    (enabled) => {
      if (enabled) void import("./editor/vim").then((m) => m.loadVimRuntime());
    },
  );

  const autoActions = createAutomationActions({
    client,
    workspace,
    allNodes: nodes,
    allBlocks,
    setAllBlocks,
    showToast: (msg) => showToast(msg),
    setGlobalError,
    markLocalMutation: () => markLocalMutation(),
    afterRun: () => void reloadWorkspaceData(),
    fileUrl: (url) => resolveBlobUrl(activeUrl(), url),
    deleteBlocks: (ids, label, toast) => deleteBlocks(ids, label, toast),
    askConfirm,
  });
  const automations = autoActions.automations;
  const triggerAutomationById = (id: number, itemId?: number) => autoActions.runById(id, itemId);
  const triggerAutomationOnItems = (id: number, itemIds: number[]) => autoActions.runByIdOnItems(id, itemIds);
  const runAutoPrompt = autoActions.runPrompt;
  const setRunAutoPrompt = autoActions.setRunPrompt;

  const {
    vaultOpen, setVaultOpen, appSettingsOpen, setAppSettingsOpen, appSettingsSection,
    setAppSettingsSection, publishNodeId, setPublishNodeId, trashOpen, setTrashOpen, newItemOpen, setNewItemOpen,
    newItemPrefill, setNewItemPrefill,
    moveNodeTarget, setMoveNodeTarget, moveParentTarget, setMoveParentTarget, nodeSettingsId,
    setNodeSettingsId, settingsSection, setSettingsSection, autoModal, setAutoModal,
    studioRequest, setStudioRequest, runReportModal, setRunReportModal, paletteMode,
    setPaletteMode, paletteInitialQuery, pendingHeadingTarget, setPendingHeadingTarget,
    pendingPageEdit, setPendingPageEdit, paletteOpen, setPaletteOpen, openTagSearch,
    globalSearchOpen, setGlobalSearchOpen, globalSearchInitialQuery, setGlobalSearchInitialQuery,
    globalSearchInitialTab, setGlobalSearchInitialTab,
    shortcutsOpen, setShortcutsOpen, editBlockModal,
    setEditBlockModal, addBlockKind, setAddBlockKind, addBlockHostId, addBlockScope, openAddBlock, newPageModal, setNewPageModal,
    createModal, setCreateModal, modelModal, setModelModal, peekState, setPeekState,
    blueprintModal, setBlueprintModal, importModalSource, setImportModalSource, pageMenu,
    setPageMenu, modalError, setModalError, extractDockHover, setExtractDockHover, hasOpenModal,
    onDocPointerDown, setPeekReturnFocusEl, setCreateFocusNodeId,
  } = createOverlayState({
    currentPageId, runAutoPrompt, newTabPickerOpen, setNewTabPickerOpen, splitPickerOpen,
    setSplitPickerOpen,
  });

  const { intakeFormId, openIntakeForm, closeIntakeForm, setSuppressHashPush, replaceNextHashUpdate } = createBrowserSync({
    workspace, connected, activeUrl, focusedTab, currentPageId, nodesById,
    openNode: (n, opts) => openNode(n, opts),
    focusTabForNode: (nodeId) => {
      const existing = tabs().find((t) => t.containerTab === "page" && t.containerId === nodeId);
      if (!existing) return false;
      if (splitTabId() === existing.id) {
        setActivePane("split");
      } else {
        setActiveTabId(existing.id);
        setActivePane("primary");
      }
      return true;
    },
    onCaptureHash: (prefill) => {
      setNewItemPrefill(prefill);
      setNewItemOpen(true);
    },
    onDailyHash: () => {
      if (dailyNotesEnabled()) void openDailyNote();
    },
    onSearchHash: () => setGlobalSearchOpen(true),
    onAdminHash: () => {
      const origin = serverOrigin(activeUrl());
      const m = activeUrl().match(/\/v\/([^/?#]+)/);
      const vName = m ? decodeURIComponent(m[1]) : "";
      void openAccounts("vaults", { name: vName, title: workspace()?.name ?? vName }, origin);
    },
  });

  // The page the active tab shows.
  const currentPage = createMemo((): TrackrNode | null => {
    const id = currentPageId();
    return id !== null ? (nodesById().get(id) ?? null) : null;
  });

  const settingsHostNode = createMemo<TrackrNode | null>(() => {
    const nsid = nodeSettingsId();
    if (nsid !== null) return nodesById().get(nsid) ?? null;
    const cid = currentPageId();
    return cid !== null ? (nodesById().get(cid) ?? null) : null;
  });

  const [expanded, setExpanded] = createSignal<Record<number, boolean>>({});

  const {
    handleUploadFile, handleListAttachments, handleDeleteAttachment,
  } = createAttachmentActions({
    workspace, showToast, markLocalMutation, client,
  });

  const {
    openDailyNote, openWeeklyNote, openMonthlyNote, openYesterdayDailyNote, openTomorrowDailyNote, stepDailyNote,
    openRandomNote, createFirstPage, handleBulkImport, openBlueprint,
    handleAddCollectionPropertyFromPage, handleReopenClosedTab, copyNodeDirectLink,
    stepTopLevelPage,
  } = createQuickActions({
    workspace, client, nodes, nodesById, setNodes, allBlocks, addBlock, rootPages, focusedTab,
    currentPageId, setCurrentPageId, settingsHostNode, owningCollectionsForNode,
    upsertCollectionField, reopenClosedTab, recordRecent, setVaultOpen, setBlueprintModal,
    showToast, setGlobalError,
    openNode: (n) => openNode(n),
    takeOptimisticId,
    reconcileOptimisticNodeId: (oldId, newId) => reconcileOptimisticNodeId(oldId, newId),
  });

  const {
    handleAddDocCollection,
    handleAddDocPageLink,
    handleAddDocNode,
    handleCreateSubPageInNode,
    handleAddDocButton,
    handleAddDocCanvas,
    handleAddDocMetric,
    handleAddDocQuery,
    handleAddDocTasks,
    handleAddDocForm,
    handleRunButtonBlock,
  } = createDocBlockActions({
    workspace, markLocalMutation, nodesById, client, setRawNodes, addBlock,
    showToast, setGlobalError, setEditBlockModal, triggerAutomationById,
    openDailyNote, currentPage, setModalError, setCreateModal,
    handleRunReportById: (reportId) => handleRunReportById(reportId),
    openNode: (n) => openNode(n),
  });

  const {
    handleDeleteBlock,
    handleDeletePageNode,
    handleBulkDeleteNodes,
    restoreTrashedNode,
    permanentlyDeleteNode,
    permanentlyDeleteNodes,
    confirmAndEmptyTrash,
    emptyTrash,
    trashAlong,
    moveAlong,
    untrash,
    deleteBlocks,
    deletePages,
    trashedBlocks,
    refreshTrashedBlocks,
    restoreTrashedBlock,
    purgeTrashedBlock,
  } = createDeletionActions({
    workspace, rawNodes, allBlocks, tabs, setRawNodes, setAllBlocks, setTabs,
    pruneNodeIdsFromHistory, client, pushHistory, dropHistory, showToast, setGlobalError, nodes, trashedNodes,
    askConfirm, currentPage, bodiesSettled, isBodyDirty,
  });
  // Moves of pages: their stale tiles go to Trash, and one undo puts it all back.
  const moveUndo = createMoveUndo({
    workspace, allBlocks, nodesById, setNodes, pushHistory, trashAlong, untrash, moveAlong,
    updateNodeClearProps: (wsId, nodeId, patch, clearedKeys) => updateNodeClearProps(wsId, nodeId, patch, clearedKeys),
  });

  const breadcrumbs = createMemo(
    (): TrackrNode[] => {
      const cur = currentPage();
      if (!cur) return [];
      const byId = structuralNodesById();
      const trail: TrackrNode[] = [];
      let pid = cur.parent_id;
      let guard = 0;
      while (pid !== null && guard < 16) {
        const parent = byId.get(pid);
        if (!parent) break;
        trail.unshift(parent);
        pid = parent.parent_id;
        guard++;
      }
      return trail;
    },
    { equals: shallowArrayEqual },
  );

  function workspaceCollections(excludeBlockId?: number) {
    const byId = structuralNodesById();
    const activeHostId = currentPage()?.id ?? null;
    return allBlocks()
      .filter((b) => {
        if (
          b.kind !== "collection" ||
          b.id === excludeBlockId
        ) {
          return false;
        }
        const owner = byId.get(b.container_id);
        if (owner && isTemplateNode(owner) && owner.id !== activeHostId) return false;
        return true;
      })
      .map((b) => {
        const cfg = parseFlatDcf(b.config_dcf);
        const host = byId.get(b.container_id);
        return {
          block: b,
          containerTitle: host?.title ?? "Page",
          title: cfg.title || b.kind,
        };
      });
  }

  function buildPickerCandidates(rawQuery: string, includeOpenTabs = false): PickerCandidate[] {
    return buildTabPickerCandidates({
      rawQuery,
      includeOpenTabs,
      tabs: tabs(),
      activeTabId: activeTabId(),
      splitTabId: splitTabId(),
      nodes: nodes(),
      allBlocks: allBlocks(),
      collections: workspaceCollections(),
    });
  }

  function tabDisplayInfo(t: WorkspaceTab): { icon: string; title: string } {
    return computeTabDisplayInfo(t, structuralNodes(), allBlocks());
  }

  const {
    ensureTemplatesFolder,
    templateContextLabelForNode,
    isTemplateNodeDefault,
    handleSetCollectionDefaultTemplate,
    handleToggleDefaultTemplateNode,
    handleSavePageAsTemplate,
    createFromTemplate,
    handleNewCollectionTemplate,
    handleEditCollectionTemplate,
    handleDeleteCollectionTemplate,
    handleUseTemplateNode,
    insertTemplate,
  } = createTemplateActions({
    workspace,
    client,
    nodes,
    setNodes,
    allBlocks,
    setAllBlocks,
    formsByModel,
    openNode: (n) => openNode(n),
    openNodeFromCollection: (node, block, mode) => openNodeFromCollection(node, block, mode),
    commitBlock: (b, recordHistory) => commitBlock(b, recordHistory),
    deletePages: (ids, label, toast) => deletePages(ids, label, toast),
    currentPage,
    owningCollectionsForNode,
    defaultPageTemplateId,
    setDefaultPageTemplate,
    templatesNodeId,
    setTemplatesNodeId,
    showToast,
    setGlobalError,
    addBlock,
    bodiesSettled,
    bodyOfNode: bodyOf,
  });

  let nextOptimisticId = -1;
  function takeOptimisticId() {
    return nextOptimisticId--;
  }

  const {
    itemClipboard,
    handleCopyNodes,
    handlePasteNodes,
    handleDuplicateNode,
    handleMoveNode,
  } = createNodeClipboardActions({
    workspace,
    client,
    rawNodes,
    setRawNodes,
    nodes,
    setNodes,
    allBlocks,
    setAllBlocks,
    currentPage,
    takeOptimisticId,
    pushHistory,
    trashAlong: (items) => trashAlong(items),
    untrash: (step) => untrash(step),
    markLocalMutation,
    showToast,
    setGlobalError,
    moveUndo,
  });
  const {
    handleAssignNodeToCollection,
    movePageUnder,
    handleMoveCollectionBlock,
    handleSidebarPageDrop,
  } = createNodeMoveActions({
    workspace, formsByModel, allBlocks, client, setAllBlocks, setNodes, nodes,
    showToast, setGlobalError, rawNodes, setRawNodes,
    nodesById, setExpanded, ownedLocalItemsForBlock, setTabs,
    sortBySidebarOrder, persistWorkspaceSettings,
    updateNodeClearProps: (wsId, nodeId, patch, clearedKeys) => updateNodeClearProps(wsId, nodeId, patch, clearedKeys),
    moveUndo, pushHistory, bodyOf, saveBody, bodiesSettled,
  });

  const [activityFeedOpen, setActivityFeedOpen] = createSignal(false);
  const [presenceByNode, setPresenceByNode] = createSignal<Record<number, PresenceViewer[]>>({});
  const presenceClientId = `tab-${Math.random().toString(36).slice(2, 10)}`;
  const presenceDisplayName = () => {
    const u = activeServerUser();
    return u?.username || "This device";
  };
  const [activeServerUser, setActiveServerUser] = createSignal<{ username: string } | null>(null);

  const presenceViewersForNode = (nodeId: number): PresenceViewer[] => presenceByNode()[nodeId] ?? [];

  // Lightweight ephemeral live presence heartbeat (15s while visible; zero disk I/O on server).
  createEffect(
    () => ({
      wsId: workspace()?.id ?? 0,
      nodeId: currentPage()?.id ?? 0,
      ok: connected(),
      url: activeUrl(),
    }),
    ({ wsId, nodeId, ok, url }) => {
      if (!ok || !wsId || !nodeId || url.trim().toLowerCase().startsWith("relay://")) return;
      let stopped = false;
      const beat = () => {
        if (stopped || document.visibilityState !== "visible") return;
        // Skip presence heartbeats on single-user loopback local servers with no accounts.
        if (
          !activeServerUser() &&
          !isForeignUrl(url) &&
          (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost")
        ) {
          return;
        }
        void client()
          .sendPresence(wsId, nodeId, presenceClientId, presenceDisplayName())
          .then((res) => {
            if (stopped) return;
            const list = res.viewers ?? [];
            setPresenceByNode((prev) => {
              const cur = prev[nodeId] ?? [];
              if (
                cur.length === list.length &&
                cur.every((v, i) => v.client_id === list[i].client_id && v.name === list[i].name) &&
                Object.keys(prev).length <= 1
              ) {
                return prev;
              }
              return list.length > 0 ? { [nodeId]: list } : {};
            });
          })
          .catch(() => {});
      };
      beat();
      const timer = window.setInterval(beat, 15_000);
      const onVis = () => {
        if (document.visibilityState === "visible") beat();
      };
      document.addEventListener("visibilitychange", onVis);
      return () => {
        stopped = true;
        window.clearInterval(timer);
        document.removeEventListener("visibilitychange", onVis);
      };
    },
  );

  // Register server-side collection query engine (`POST /blocks/:bid/query`)
  // so large collections (250+ rows) paginate & aggregate on the SQLite WAL reader pool.
  createEffect(
    () => ({
      wsId: workspace()?.id ?? 0,
      ok: connected(),
      url: activeUrl(),
    }),
    ({ wsId, ok, url }) => {
      if (!ok || !wsId || url.trim().toLowerCase().startsWith("relay://")) {
        setActiveCollectionQueryRunner(null);
        return;
      }
      const c = client();
      setActiveCollectionQueryRunner((blockId, input) => c.queryCollectionBlock(wsId, blockId, input));
      return () => setActiveCollectionQueryRunner(null);
    },
  );

  // Detect whether another browser tab is open on the same origin so solo local/desktop
  // vaults skip per-page collab WebSocket churn until a second tab or remote server needs it.
  const [hasSiblingTab, setHasSiblingTab] = createSignal(false);
  onSettled(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel("trackr-collab-peers");
    ch.onmessage = (ev: MessageEvent) => {
      const msg = ev.data as { type?: string; id?: string } | null;
      if (!msg || msg.id === presenceClientId) return;
      if (msg.type === "hello") {
        setHasSiblingTab(true);
        ch.postMessage({ type: "ack", id: presenceClientId });
      } else if (msg.type === "ack") {
        setHasSiblingTab(true);
      }
    };
    ch.postMessage({ type: "hello", id: presenceClientId });
    return () => {
      try {
        ch.close();
      } catch {
        // ignore
      }
    };
  });

  // Real-time WebSocket page co-editing room: relays live collaborator cursors,
  // instant presence badges, sub-line RGA CRDT operations, and legacy 3-way line patches.
  setLocalCollabClientId(presenceClientId);
  createEffect(
    () => ({
      wsId: workspace()?.id ?? 0,
      nodeId: currentPage()?.id ?? 0,
      ok: connected(),
      url: activeUrl(),
      siblingTab: hasSiblingTab(),
      peerCount: presenceViewersForNode(currentPage()?.id ?? 0).length,
    }),
    ({ wsId, nodeId, ok, url, siblingTab, peerCount }) => {
      const lowUrl = url.trim().toLowerCase();
      if (!ok || !wsId || !nodeId || nodeId <= 0 || lowUrl.startsWith("relay://") || lowUrl.startsWith("local://")) {
        return;
      }
      // On solo loopback/desktop vaults with no sibling tab and no remote presence viewers,
      // skip opening and tearing down a dedicated WebSocket on every page switch.
      if (isLoopbackOrigin(serverOrigin(url)) && !siblingTab && peerCount === 0) {
        return;
      }
      const remoteCursors = new Map<string, RemoteCollabCursor>();
      let cursorTimer: number | undefined;
      let pendingCursor: { pos: number; anchor?: number } | null = null;
      let patchTimer: number | undefined;
      let pendingPatch: { body_md: string; base_md: string } | null = null;
      let crdtTimer: number | undefined;
      let pendingCrdtOps: CrdtOp[] = [];
      let pendingCrdtBaseHash = "";
      let seenCrdtPeer = false;
      let reportedPeers = 1;
      const syncCollabActive = () => {
        const active = remoteCursors.size > 0 || reportedPeers > 1 || seenCrdtPeer;
        setCollabActiveForNode(nodeId, active);
      };
      syncCollabActive();
      const initialBody = bodyOf(nodeId) ?? nodesById().get(nodeId)?.body_md ?? "";

      let hadRemoteCursors = false;
      const emitCursors = (removedIds?: string[]) => {
        const now = Date.now();
        const expired: string[] = removedIds ? [...removedIds] : [];
        for (const [cid, cur] of remoteCursors) {
          if (now - cur.updatedAt > 30_000) {
            remoteCursors.delete(cid);
            expired.push(cid);
          }
        }
        if (remoteCursors.size === 0 && expired.length === 0 && !hadRemoteCursors) {
          return;
        }
        if (remoteCursors.size === 0 && expired.length > 0) {
          reportedPeers = Math.min(reportedPeers, 1);
          seenCrdtPeer = false;
        }
        syncCollabActive();
        const list = Array.from(remoteCursors.values());
        hadRemoteCursors = list.length > 0;
        window.dispatchEvent(
          new CustomEvent<CollabCursorsEventDetail>(COLLAB_CURSORS_EVENT, {
            detail: { nodeId, cursors: list },
          }),
        );
        setPresenceByNode((prev) => {
          const existing = prev[nodeId] ?? [];
          const byId = new Map<string, PresenceViewer>();
          for (const v of existing) byId.set(v.client_id, v);
          for (const cid of expired) byId.delete(cid);
          for (const c of list) {
            byId.set(c.clientId, { client_id: c.clientId, name: c.name });
          }
          const merged = Array.from(byId.values()).filter((v) => v.client_id !== presenceClientId);
          if (merged.length > 0) return { ...prev, [nodeId]: merged };
          if (!(nodeId in prev)) return prev;
          const next = { ...prev };
          delete next[nodeId];
          return next;
        });
      };

      // Debounce WebSocket connect by 200ms and lazy-load collabClient/textCrdt/merge3
      // so solo/fast page switching never pays eager bundle or socket overhead.
      let session: ReturnType<typeof createPageCollabSession> | null = null;
      let disposed = false;
      const connectTimer = window.setTimeout(() => {
        if (disposed) return;
        void Promise.all([
          import("./app/collabClient"),
          import("./editor/textCrdt"),
          import("./app/merge3"),
        ]).then(([{ createPageCollabSession }, { hashBaseText }, { mergeText3 }]) => {
          if (disposed) return;
          const initialBaseHash = hashBaseText(initialBody);
          session = createPageCollabSession({
            baseUrl: url,
            wsId,
            nodeId,
            clientId: presenceClientId,
            displayName: presenceDisplayName(),
            initialBaseHash,
            onPeersChange: (peers) => {
              reportedPeers = peers;
              if (peers <= 1 && remoteCursors.size === 0) {
                seenCrdtPeer = false;
              }
              syncCollabActive();
            },
            onCursor: (ev) => {
              remoteCursors.set(ev.clientId, {
                clientId: ev.clientId,
                name: ev.name || "Collaborator",
                pos: ev.pos,
                anchor: ev.anchor,
                updatedAt: Date.now(),
              });
              emitCursors();
            },
            onPeerLeft: (cid) => {
              const removed: string[] = [];
              if (cid) {
                remoteCursors.delete(cid);
                removed.push(cid);
              } else {
                for (const k of remoteCursors.keys()) removed.push(k);
                remoteCursors.clear();
              }
              if (remoteCursors.size === 0) {
                reportedPeers = 1;
                seenCrdtPeer = false;
              }
              emitCursors(removed);
            },
            onCrdtOps: (ev) => {
              seenCrdtPeer = true;
              syncCollabActive();
              window.dispatchEvent(
                new CustomEvent<CollabCrdtRemoteDetail>(COLLAB_CRDT_REMOTE_EVENT, {
                  detail: { nodeId, baseHash: ev.baseHash, ops: ev.ops },
                }),
              );
            },
            onCrdtSyncReq: (ev) => {
              seenCrdtPeer = true;
              syncCollabActive();
              window.dispatchEvent(
                new CustomEvent<CollabCrdtRemoteDetail>(COLLAB_CRDT_REMOTE_EVENT, {
                  detail: { nodeId, baseHash: ev.baseHash, syncRequestFrom: ev.clientId },
                }),
              );
            },
            onCrdtState: (ev) => {
              seenCrdtPeer = true;
              syncCollabActive();
              window.dispatchEvent(
                new CustomEvent<CollabCrdtRemoteDetail>(COLLAB_CRDT_REMOTE_EVENT, {
                  detail: { nodeId, snapshot: ev.snapshot },
                }),
              );
            },
            onPatch: (ev) => {
              // When peers are exchanging fine-grained sub-line CRDT ops, ignore coarse full-body patches
              // so character-level merges are never overwritten by stale whole-body echoes.
              if (seenCrdtPeer) return;
              const curNode = nodesById().get(nodeId);
              if (!curNode || ev.body_md === curNode.body_md) return;
              const dirty = isBodyDirty(nodeId);
              let nextBody = ev.body_md;
              if (dirty && typeof ev.base_md === "string") {
                const localNow = bodyOf(nodeId) ?? curNode.body_md;
                const merged = mergeText3(ev.base_md, localNow, ev.body_md);
                if (!merged.clean) return;
                nextBody = merged.text;
              } else if (dirty) {
                return;
              }
              if (dirty) {
                // Update both the rendered node and the pending save queue so the
                // next save persists the cleanly merged document instead of clobbering.
                void saveBody(wsId, nodeId, nextBody);
                return;
              }
              setNodes((prev) =>
                prev.map((n) =>
                  n.id === nodeId
                    ? { ...n, body_md: nextBody, updated_at: ev.updated_at || n.updated_at }
                    : n,
                ),
              );
            },
          });
        }).catch(() => undefined);
      }, 200);

      const onLocalCursor = (ev: Event) => {
        const detail = (ev as CustomEvent<CursorPosDetail>).detail;
        if (!detail || detail.nodeId !== nodeId || detail.pos === undefined) return;
        if (!isCollabActiveForNode(nodeId)) return;
        pendingCursor = { pos: detail.pos, anchor: detail.anchor };
        if (cursorTimer === undefined) {
          cursorTimer = window.setTimeout(() => {
            cursorTimer = undefined;
            if (pendingCursor) {
              session?.sendCursor(pendingCursor.pos, pendingCursor.anchor);
              pendingCursor = null;
            }
          }, 80);
        }
      };

      const onLocalPatch = (ev: Event) => {
        if (seenCrdtPeer || !isCollabActiveForNode(nodeId)) return;
        const detail = (ev as CustomEvent<CollabLocalPatchDetail>).detail;
        if (!detail || detail.nodeId !== nodeId) return;
        pendingPatch = {
          body_md: detail.body_md,
          base_md: pendingPatch?.base_md ?? detail.base_md,
        };
        if (patchTimer === undefined) {
          patchTimer = window.setTimeout(() => {
            patchTimer = undefined;
            if (pendingPatch) {
              const cur = nodesById().get(nodeId);
              session?.sendPatch(pendingPatch.body_md, cur?.updated_at, pendingPatch.base_md);
              pendingPatch = null;
            }
          }, 120);
        }
      };

      const onLocalCrdtOps = (ev: Event) => {
        const detail = (ev as CustomEvent<CollabCrdtLocalOpsDetail>).detail;
        if (!detail || detail.nodeId !== nodeId || detail.ops.length === 0) return;
        for (const op of detail.ops) pendingCrdtOps.push(op);
        pendingCrdtBaseHash = detail.baseHash;
        if (crdtTimer === undefined) {
          crdtTimer = window.setTimeout(() => {
            crdtTimer = undefined;
            if (pendingCrdtOps.length > 0) {
              const batch = pendingCrdtOps;
              pendingCrdtOps = [];
              session?.sendCrdtOps(batch, pendingCrdtBaseHash);
            }
          }, 30);
        }
      };

      const onCrdtStateReply = (ev: Event) => {
        const detail = (ev as CustomEvent<CollabCrdtStateReplyDetail>).detail;
        if (!detail || detail.nodeId !== nodeId) return;
        session?.sendCrdtState(detail.snapshot, detail.targetClientId);
      };

      const pruneTimer = window.setInterval(emitCursors, 10_000);
      window.addEventListener(CURSOR_POS_EVENT, onLocalCursor);
      window.addEventListener(COLLAB_LOCAL_PATCH_EVENT, onLocalPatch);
      window.addEventListener(COLLAB_CRDT_LOCAL_OPS_EVENT, onLocalCrdtOps);
      window.addEventListener(COLLAB_CRDT_STATE_REPLY_EVENT, onCrdtStateReply);

      return () => {
        disposed = true;
        window.clearTimeout(connectTimer);
        if (cursorTimer !== undefined) window.clearTimeout(cursorTimer);
        if (patchTimer !== undefined) window.clearTimeout(patchTimer);
        if (crdtTimer !== undefined) window.clearTimeout(crdtTimer);
        window.clearInterval(pruneTimer);
        window.removeEventListener(CURSOR_POS_EVENT, onLocalCursor);
        window.removeEventListener(COLLAB_LOCAL_PATCH_EVENT, onLocalPatch);
        window.removeEventListener(COLLAB_CRDT_LOCAL_OPS_EVENT, onLocalCrdtOps);
        window.removeEventListener(COLLAB_CRDT_STATE_REPLY_EVENT, onCrdtStateReply);
        session?.close();
        setCollabActiveForNode(nodeId, false);
        if (hadRemoteCursors) {
          window.dispatchEvent(
            new CustomEvent<CollabCursorsEventDetail>(COLLAB_CURSORS_EVENT, {
              detail: { nodeId, cursors: [] },
            }),
          );
        }
      };
    },
  );

  const peekNode = () => {
    const ps = peekState();
    return ps ? (nodesById().get(ps.nodeId) ?? null) : null;
  };

  // Lazy-body hydration & bounded LRU body cache: when bootstrap/reload omits bodies on large vaults,
  // batch-fetch full body_md on demand (coalescing same-tick requests into one POST /nodes/bodies
  // call) and update ONLY the k hydrated nodeId signals in O(k) via nodeBodyStore — zero rawNodes
  // or nodesById cloning, zero structural scan, and O(k) cold-body LRU eviction.
  const hydratedBodyLru = getNodeBodyLru();
  let lastBodyLruWsId: number | null = null;
  const buildPinnedBodySet = (extra?: Iterable<number>) => {
    const pinned = collectPinnedBodyIds(extra);
    const cur = currentPage();
    if (cur) pinned.add(cur.id);
    const pk = peekNode();
    if (pk) pinned.add(pk.id);
    for (const t of tabs()) {
      if (t.containerId > 0) pinned.add(t.containerId);
      if (t.openNodeId && t.openNodeId > 0) pinned.add(t.openNodeId);
    }
    return pinned;
  };
  const bodyHydrator = createBatchedBodyHydrator({
    getWorkspaceId: () => workspace()?.id ?? null,
    isConnected: () => connected(),
    getNodeById: (id) => nodesById().get(id),
    fetchBodies: async (wsId, ids) => (await client().getNodeBodies(wsId, ids)).bodies,
    applyBatch: (_wsId, bodyMap, extraPinned) => {
      const byId = nodesById();
      let changed = false;
      for (const [id, item] of bodyMap) {
        const existing = byId.get(id);
        if (!existing) continue;
        changed = true;
        const nextBody = isBodyDirty(id) ? existing.body_md : item.body_md;
        setNodeBodyEntry(id, nextBody, false, item.updated_at ?? existing.updated_at, {
          targetNode: existing,
          bumpVersion: true,
        });
      }
      if (!changed || !connected() || isMobileOfflineEnabled(activeUrl())) return;
      const pinned = buildPinnedBodySet(extraPinned);
      for (const id of bodyMap.keys()) pinned.add(id);
      evictColdBodiesInStore(rawNodes().length, byId, pinned, isBodyDirty);
    },
  });
  const hydrateNodeBody = (nodeId: number, extraPinnedIds?: number[]): Promise<TrackrNode | null> =>
    bodyHydrator.hydrate(nodeId, extraPinnedIds);
  createEffect(
    () => {
      const ws = workspace();
      if (!ws || !connected()) {
        return { wsId: ws?.id ?? null, fetchIds: [] as number[], activeIds: [] as number[] };
      }
      const activeIds: number[] = [];
      const fetchIds: number[] = [];
      const addWithTiles = (node: TrackrNode | null | undefined) => {
        if (!node) return;
        if (!activeIds.includes(node.id)) activeIds.push(node.id);
        if (isNodeBodyOmitted(node) && !fetchIds.includes(node.id)) fetchIds.push(node.id);
        for (const blk of docBlocksForNode(node.id)) {
          if (!isPageTile(blk)) continue;
          const tid = pageTileTargetId(parseFlatDcf(blk.config_dcf));
          if (tid > 0) {
            if (!activeIds.includes(tid)) activeIds.push(tid);
            const tileNode = nodesById().get(tid);
            if (!fetchIds.includes(tid) && tileNode && isNodeBodyOmitted(tileNode)) {
              fetchIds.push(tid);
            }
          }
        }
      };
      addWithTiles(currentPage());
      addWithTiles(peekNode());
      const stId = splitTabId();
      if (stId) {
        const st = tabs().find((t) => t.id === stId);
        addWithTiles(st ? nodesById().get(st.openNodeId ?? st.containerId) : undefined);
      }
      return { wsId: ws.id, fetchIds, activeIds };
    },
    ({ wsId, fetchIds, activeIds }) => {
      if (wsId !== lastBodyLruWsId) {
        clearNodeBodyStore();
        clearBodyLowCache();
        clearChecklistStatsCache();
        lastBodyLruWsId = wsId;
      }
      if (wsId === null) return;
      for (const id of activeIds) touchNodeBodyLru(id);

      const maybeEvict = () => {
        if (!connected() || isMobileOfflineEnabled(activeUrl())) return;
        const pinned = buildPinnedBodySet(activeIds);
        evictColdBodiesInStore(rawNodes().length, nodesById(), pinned, isBodyDirty, undefined, undefined, hydratedBodyLru);
      };
      maybeEvict();

      for (const nodeId of fetchIds) {
        hydrateNodeBody(nodeId, activeIds);
      }
    },
  );

  const {
    addServer, removeServer, handleCreateWorkspace, handleRenameWorkspace,
    handleDeleteWorkspace, refreshPageBlocks, reloadWorkspaceData, connectTo, probeAndReconnect,
  } = createVaultConnectionActions({
    setVaults, vaults, setVaultOpen, setAppSettingsOpen, showToast, activeUrl, setActiveUrl,
    setConnected, setWorkspace, setServerWorkspaces, setAllBlocks, setModels,
    setFormsByModelId, setTabs, setActiveTabId, connected, client, workspace, serverWorkspaces,
    setRawNodes, setConnecting, setGlobalError, setServerVersion, setBlocksLoaded, setPinnedIdsRaw, loadRecent,
    setDefaultPageTemplateIdRaw, setTemplatesNodeIdRaw, setSidebarOrderRaw, setVimMode, persistWorkspaceSettings,
    drainEventCursor, nodes, recentIds, pinnedIds, pruneNodeIdsFromHistory, allBlocks,
    setSplitTabId, setSplitRatio, setActivePane, getCachedClient, setCachedClient,
    setEventCursorReady, setLastSyncedEventSeq, setSuppressHashPush, catchUpViaDelta,
    openNode: (n) => openNode(n),
  });

  const {
    commitBlocks, commitBlock, handleSaveDocBlock,
  } = createBlockCommitActions({
    client, setAllBlocks, allBlocks, workspace, currentPage, pushHistory,
    setGlobalError, refreshPageBlocks, nodes, saveBody,
  });

  const {
    openCollectionInCurrentTab, openCollectionInNewTab, openCollectionInSplit, openNodeInSplit,
    navJumpBack, navJumpForward, canGoBack, canGoForward, replaceNavHistoryId,
    openNodeInNewTab, openDocTileAsPage,
    openNodeFromCollection, handleChangePeekMode, openNode, openWikilink,
  } = createNavigationActions({
    patchFocusedPaneTab, openInNewTab, openTargetInSplit,
    setPeekState, patchActiveTab, recordRecent, splitTabId, activePane, workspace,
    nodes, client, setNodes,
    commitBlock, peekState, peekNode, setPaletteOpen,
    activeTab, focusedTab, setPendingHeadingTarget, currentPage, showToast,
    setGlobalError, setPeekReturnFocusEl,
    takeOptimisticId,
    markLocalMutation,
    replaceNextHashUpdate,
    reconcileOptimisticNodeId: (oldId, newId) => reconcileOptimisticNodeId(oldId, newId),
  });

  function reconcileOptimisticNodeId(oldId: number, newId: number) {
    if (oldId === newId) return;
    replaceContainerId(oldId, newId);
    replaceNavHistoryId(oldId, newId);
    reconcileViewStateNodeId(oldId, newId);
    recordRecent(newId);
    setPeekState((cur) => (cur && cur.nodeId === oldId ? { ...cur, nodeId: newId } : cur));
    setPendingHeadingTarget((cur) =>
      cur && cur.nodeId === oldId ? { ...cur, nodeId: newId } : cur,
    );
  }

  createEffect(
    () => `${activeUrl()}|${workspace()?.id ?? 0}`,
    () => {
      invalidateAttachmentCache();
    },
    { defer: true },
  );

  const {
    updateNodeClearProps, handlePromoteCollectionToModel, handleCreatePresetModel, handlePromoteChecklistLine,
    handleSwitchView, handleQuickPropChange, handleQuickPropsChange, handleQuickRename, rewriteIncomingWikilinks,
  } = createNodeEditActions({
    client, workspace, models, setModels, setFormsByModelId, commitBlock, showToast, setGlobalError,
    allBlocks, formsByModel, setNodes, handleQuickBodyChange,
    nodesById, nodes, setNodeSettingsId, setExpandedBlockId, setExpanded,
    patchFocusedPaneTab, focusedTab, peekNode, markLocalMutation,
    pushHistory, bodySaves, saveBody, setRawNodes, refreshPageBlocks,
  });

  // Stacked Tabs (Sliding Panes) & Saved Workspace Layouts
  const [stackedTabs, setStackedTabs] = createSignal(false);
  const [savedWorkspaces, setSavedWorkspaces] = createSignal<SavedWorkspaceLayout[]>([]);

  createEffect(
    () => [connected(), workspace()?.id, activeUrl()] as const,
    ([isConn, wsId]) => {
      if (!isConn || !wsId) return;
      setSavedWorkspaces(loadSavedWorkspaces());
    },
  );

  function saveCurrentWorkspaceLayout(name: string) {
    const layout: SavedWorkspaceLayout = {
      id: `ws_${Date.now().toString(36)}`,
      name,
      tabs: tabs().map((t) => ({ ...t })),
      activeTabId: activeTabId(),
      splitTabId: splitTabId(),
      splitRatio: splitRatio(),
      splitOrientation: splitOrientation(),
      stackedTabs: stackedTabs(),
      rightSidebarOpen: rightSidebarOpen(),
      savedAt: new Date().toISOString(),
    };
    const next = [layout, ...savedWorkspaces().filter((w) => w.name.toLowerCase() !== name.toLowerCase())];
    setSavedWorkspaces(next);
    saveSavedWorkspaces(next);
    showToast(`Saved layout "${name}"`);
  }

  function loadWorkspaceLayout(layout: SavedWorkspaceLayout) {
    if (layout.tabs.length > 0) {
      setTabs(layout.tabs.map((t) => ({ ...t })));
      setActiveTabId(layout.activeTabId || layout.tabs[0].id);
      setSplitTabId(layout.splitTabId ?? null);
      setSplitRatio(layout.splitRatio || 50);
    }
    setSplitOrientation(layout.splitOrientation ?? "vertical");
    setStackedTabs(Boolean(layout.stackedTabs));
    if (layout.rightSidebarOpen !== undefined) setRightSidebarOpen(layout.rightSidebarOpen);
    showToast(`Loaded layout "${layout.name}"`);
  }

  function deleteWorkspaceLayout(id: string) {
    const hit = savedWorkspaces().find((w) => w.id === id);
    const next = savedWorkspaces().filter((w) => w.id !== id);
    setSavedWorkspaces(next);
    saveSavedWorkspaces(next);
    if (hit) showToast(`Deleted layout "${hit.name}"`);
  }

  function openTabInNewWindow(tab: WorkspaceTab) {
    if (typeof window === "undefined") return;
    const hash = tab.containerTab !== "empty" && tab.containerId > 0 ? `#node/${tab.containerId}` : "";
    const url = `${window.location.origin}${window.location.pathname}${window.location.search}${hash}`;
    window.open(url, "_blank");
  }

  // Persistent drag-to-resize left sidebar width (null = theme/scale default)
  const [leftSidebarWidth, setLeftSidebarWidthRaw] = createSignal<number | null>(
    (() => {
      try {
        const raw = localStorage.getItem("trackr.leftSidebarWidth");
        if (!raw) return null;
        const n = Number(raw);
        return Number.isFinite(n) && n >= 180 && n <= 440 ? n : null;
      } catch {
        return null;
      }
    })(),
  );
  const [resizingLeftSidebar, setResizingLeftSidebar] = createSignal(false);
  const setLeftSidebarWidth = (next: number | null) => {
    const clamped = next === null ? null : Math.max(180, Math.min(440, Math.round(next)));
    setLeftSidebarWidthRaw(clamped);
    try {
      if (clamped === null) localStorage.removeItem("trackr.leftSidebarWidth");
      else localStorage.setItem("trackr.leftSidebarWidth", String(clamped));
    } catch {
      // ignore storage errors
    }
  };

  const [splitScrollLinked, setSplitScrollLinked] = createSignal(false);
  const toggleSplitScrollLinked = () => setSplitScrollLinked((v) => !v);
  const [tabDropZone, setTabDropZone] = createSignal<"right" | "bottom" | null>(null);
  let mainCanvasEl: HTMLElement | undefined;

  // Linked proportional scroll between Primary & Split panes when scroll-lock is enabled.
  createEffect(
    () => Boolean(splitTabId() && splitScrollLinked()),
    (linked) => {
      if (!linked || typeof document === "undefined") return;
      let syncingFrom: "primary" | "split" | null = null;
      let clearTimer: number | undefined;
      const resolvePaneScroller = (pane: HTMLElement | null): HTMLElement | null => {
        if (!pane) return null;
        return pane.querySelector<HTMLElement>(".node-page-scroll") ?? pane;
      };
      const syncScroll = (source: HTMLElement, target: HTMLElement, side: "primary" | "split") => {
        if (syncingFrom && syncingFrom !== side) return;
        const maxSrc = source.scrollHeight - source.clientHeight;
        const maxDst = target.scrollHeight - target.clientHeight;
        if (maxSrc <= 0 || maxDst <= 0) return;
        const nextTop = Math.round((source.scrollTop / maxSrc) * maxDst);
        if (Math.abs(target.scrollTop - nextTop) <= 1) return;
        syncingFrom = side;
        target.scrollTop = nextTop;
        if (clearTimer !== undefined) window.clearTimeout(clearTimer);
        clearTimer = window.setTimeout(() => {
          syncingFrom = null;
          clearTimer = undefined;
        }, 100);
      };
      const onScroll = (e: Event) => {
        const root = mainCanvasEl;
        if (!root) return;
        const primary = resolvePaneScroller(root.querySelector<HTMLElement>(".canvas-primary-pane"));
        const split = resolvePaneScroller(root.querySelector<HTMLElement>(".split-pane-body"));
        if (!primary || !split) return;
        if (e.target === primary) syncScroll(primary, split, "primary");
        else if (e.target === split) syncScroll(split, primary, "split");
      };
      document.addEventListener("scroll", onScroll, true);
      return () => {
        if (clearTimer !== undefined) window.clearTimeout(clearTimer);
        document.removeEventListener("scroll", onScroll, true);
      };
    },
  );

  // Collapsible Right Sidebar Inspector (Outline, Backlinks, Outgoing, Local Graph, Comments, Tags, Properties)
  const [rightSidebarOpen, setRightSidebarOpenRaw] = createSignal<boolean>(
    (() => {
      try {
        return localStorage.getItem("trackr.rightSidebarOpen") === "1";
      } catch {
        return false;
      }
    })(),
  );
  const [rightSidebarTab, setRightSidebarTabRaw] = createSignal<RightSidebarTab>(
    (() => {
      try {
        const v = localStorage.getItem("trackr.rightSidebarTab") as RightSidebarTab | null;
        return v && ["outline", "backlinks", "outgoing", "graph", "ai", "comments", "tags", "properties"].includes(v)
          ? v
          : "outline";
      } catch {
        return "outline";
      }
    })(),
  );
  const [rightSidebarWidth, setRightSidebarWidthRaw] = createSignal<number>(
    (() => {
      try {
        const n = Number(localStorage.getItem("trackr.rightSidebarWidth"));
        return Number.isFinite(n) && n >= 220 && n <= 460 ? n : 276;
      } catch {
        return 276;
      }
    })(),
  );
  const setRightSidebarOpen = (next: boolean) => {
    setRightSidebarOpenRaw(next);
    try {
      localStorage.setItem("trackr.rightSidebarOpen", next ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  };
  const setRightSidebarTab = (next: RightSidebarTab) => {
    setRightSidebarTabRaw(next);
    try {
      localStorage.setItem("trackr.rightSidebarTab", next);
    } catch {
      // ignore storage errors
    }
  };
  const setRightSidebarWidth = (next: number) => {
    setRightSidebarWidthRaw(next);
    try {
      localStorage.setItem("trackr.rightSidebarWidth", String(next));
    } catch {
      // ignore storage errors
    }
  };

  // Auto-open right sidebar on inline comment click (toggle shortcut Ctrl/⌘+Shift+\ is in keyboard.ts)
  createEffect(
    () => Boolean(workspace()),
    (hasWs) => {
      if (!hasWs) return;
      const onOpenInline = () => {
        if (window.innerWidth > 900) {
          setRightSidebarTab("comments");
          setRightSidebarOpen(true);
        }
      };
      window.addEventListener(OPEN_INLINE_COMMENT_EVENT, onOpenInline);
      return () => {
        window.removeEventListener(OPEN_INLINE_COMMENT_EVENT, onOpenInline);
      };
    },
  );

  // Live-editable synced/transcluded blocks save directly back to the source node.
  createEffect(
    () => Boolean(workspace()),
    (hasWs) => {
      if (!hasWs) return;
      const onSaveTranscluded = (ev: Event) => {
        const detail = (ev as CustomEvent<SaveTranscludedNodeDetail>).detail;
        if (!detail?.node) return;
        handleQuickBodyChange(detail.node, detail.nextBody);
        showToast(`Synced "${detail.node.title}"`);
      };
      const onHydrateTranscluded = (ev: Event) => {
        const detail = (ev as CustomEvent<HydrateTranscludedNodeDetail>).detail;
        if (!detail || !detail.nodeId || detail.nodeId <= 0) return;
        void hydrateNodeBody(detail.nodeId);
      };
      window.addEventListener(SAVE_TRANSCLUDED_NODE_EVENT, onSaveTranscluded);
      window.addEventListener(HYDRATE_TRANSCLUDED_NODE_EVENT, onHydrateTranscluded);
      return () => {
        window.removeEventListener(SAVE_TRANSCLUDED_NODE_EVENT, onSaveTranscluded);
        window.removeEventListener(HYDRATE_TRANSCLUDED_NODE_EVENT, onHydrateTranscluded);
      };
    },
  );

  const {
    hostReports, automationReports, handlePromoteCollectionBlock, savePageReport,
    deletePageReport, handleRunReportById,
  } = createReportActions({
    settingsHostNode, allBlocks, autoModal, currentPageId, nodesById, workspace, client,
    reloadWorkspaceData, showToast, setGlobalError, setAllBlocks, currentPage, nodes,
    setRunReportModal, formsForScope,
    deleteBlocks: (ids, label, toast) => deleteBlocks(ids, label, toast),
  });

  const {
    automationCollections, automationPageOptions, openAutomationEditor, automationPages,
    automationCollectionBlocks, automationFields, automationPreview,
    automationPageProps,
  } = createAutomationViews({
    allBlocks, nodesById, treePages, activeUrl, workspace, autoActions, setAutoModal, nodes,
    automations, openIntakeForm, openNode,
    openIntegrationsHub: () => {
      void autoActions.refreshIntegrations();
      setAppSettingsSection("integrations");
      setAppSettingsOpen(true);
    },
    showToast, client,
  });

  const openAiSettingsHub = () => {
    void autoActions.refreshIntegrations();
    setAppSettingsSection("integrations");
    setAppSettingsOpen(true);
  };

  setAiBridge({
    listProviders: async () => {
      const ws = workspace();
      if (!ws) return { default_connection: "", connections: [], packs: [] };
      return await client().listAiProviders(ws.id);
    },
    complete: async (input) => {
      const ws = workspace();
      if (!ws) return { ok: false, answer: "", text: "", model: "", connection: "", provider: "", error: "No workspace selected", citations: [] };
      return await client().aiComplete(ws.id, input);
    },
    askVault: async (input) => {
      const ws = workspace();
      if (!ws) return { ok: false, answer: "", text: "", model: "", connection: "", provider: "", error: "No workspace selected", citations: [] };
      return await client().aiAskVault(ws.id, input);
    },
    openSettings: openAiSettingsHub,
  });

  setNodeBodyFetcher(async (wsId, ids) => {
    const res = await client().getNodeBodies(wsId, ids);
    const map = new Map<number, string>();
    for (const item of res.bodies) {
      map.set(item.id, item.body_md);
    }
    return map;
  });

  const {
    createChildPage,
    newChildPageOnScreen,
    instantCreateDoc,
    instantCreateCanvasDiagram,
    instantCreateItem,
    handleQuickCreate,
    handleAddBlock,
    handleQuickInsertBlock,
  } = createCreationActions({
    workspace, setModalError, client, addBlock,
    setAllBlocks, allBlocks, showToast, setNodes, nodes, setGlobalError, defaultPageTemplateId,
    pageTemplates, patchActiveTab, currentPage, openNode, openNodeInNewTab, openNodeInSplit,
    reconcileOptimisticNodeId, setCreateModal, addBlockHostId,
    nodesById, setAddBlockKind,
    takeOptimisticId, markLocalMutation, createFromTemplate,
    promoteCollectionBlock: (b) => handlePromoteCollectionBlock(b),
  });

  const {
    handleUpdateNodeModels, openModelEditorByName, handleDeleteModel, openModelCollection,
  } = createModelActions({
    workspace, setNodes, client, setGlobalError, modelsForScope, settingsHostNode, models,
    nodesById, setModalError, setModelModal, setModels, formsByModelId, setFormsByModelId,
    modelModal, allBlocks, setAllBlocks, openNode, showToast,
  });

  const { submitNewPageModal, submitCreateNodeModal, saveModelModal } = createModalSubmitActions({
    allBlocks, client, commitBlock, formsByModelId,
    models, nodes, openNode, setAllBlocks,
    setNewPageModal, setCreateModal, setCreateFocusNodeId, setExpanded, setFormsByModelId, setModalError,
    setModelModal, setModels, setNodes, showToast, workspace, pageTemplates,
    createFromTemplate,
  });

  const {
    handleDropNodesToCollectionBlock,
    handleDropNodesOnPage,
    handleDropNodesToHostPage,
  } = createNodeDropActions({
    workspace,
    nodesById,
    allBlocks,
    markLocalMutation,
    showToast,
    moveUndo,
  });

  async function instantCreateCollectionPage() {
    const ws = workspace();
    if (!ws) return;
    try {
      const made = await client().createPage(ws.id, {
        title: "Untitled Collection",
        parent_id: null,
        body_md: "",
        view_mode: "collection",
      });
      const created = made.node;
      setNodes((prev) => [...prev, created, ...made.pages]);
      if (made.blocks.length > 0) setAllBlocks((prev) => [...prev, ...made.blocks]);
      patchActiveTab({ containerId: created.id, containerTab: "page", expandedBlockId: null });
      showToast(`Created "${created.title}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  function expandAncestorsInSidebar(nodeId: number | null) {
    if (nodeId === null) return;
    const byId = nodesById();
    const toExpand: number[] = [];
    let walk: number | null = nodeId;
    let guard = 0;
    while (walk !== null && guard < 32) {
      toExpand.push(walk);
      const anc = byId.get(walk);
      walk = anc ? anc.parent_id : null;
      guard++;
    }
    if (toExpand.length > 0) {
      setExpanded((prev) => {
        let changed = false;
        for (const id of toExpand) {
          if (!prev[id]) {
            changed = true;
            break;
          }
        }
        if (!changed) return prev;
        const next = { ...prev };
        for (const id of toExpand) next[id] = true;
        return next;
      });
    }
  }

  // Reveal the active nested page's parent chain in the sidebar tree on navigation.
  createEffect(
    () => {
      const p = currentPage();
      return p && p.parent_id !== null ? `${p.id}:${p.parent_id}` : "";
    },
    (key) => {
      if (!key) return;
      const parentId = currentPage()?.parent_id ?? null;
      if (parentId !== null) expandAncestorsInSidebar(parentId);
    },
  );

  const {
    composerModal,
    setComposerModal,
    openTasksOpen,
    setOpenTasksOpen,
    unresolvedLinksOpen,
    setUnresolvedLinksOpen,
    revealNodeInSidebar,
    handleExtractToPage,
    handleMergeIntoPage,
    createStubNotes,
    createStubFromCursor,
  } = createNoteComposerActions({
    workspace,
    client,
    nodes,
    nodesById,
    allBlocks,
    setNodes,
    bodyOf,
    sidebarCollapsed,
    setSidebarCollapsed,
    zenMode,
    setZenMode,
    expandAncestorsInSidebar,
    markLocalMutation,
    openNode: (n) => openNode(n),
    clearPeek: () => setPeekState(null),
    handleQuickBodyChange,
    handleDeletePageNode,
    rewriteIncomingWikilinks,
    showToast,
  });

  async function handleCreateSourceCollection(
    host: TrackrNode,
    opts: { title: string; visibility: "private" | "visible" },
  ): Promise<PageBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    const title = opts.title.trim() || "List";
    const isPrivate = opts.visibility === "private";
    try {
      const created = await client().createNode(ws.id, {
        title,
        parent_id: host.id,
        body_md: "",
        view_mode: "collection",
        props: isPrivate ? { _sidebar_hidden: "true", _backing_list: "true" } : {},
      });
      setNodes((prev) => [...prev, created]);
      const res = await client().listBlocks(ws.id, created.id);
      setAllBlocks((prev) => [
        ...prev.filter((b) => b.container_id !== created.id),
        ...res.blocks,
      ]);
      const colBlock = res.blocks.find((b) => b.kind === "collection") ?? null;
      if (!isPrivate) {
        expandAncestorsInSidebar(host.id);
        showToast(`Created "${title}" under ${host.title}`);
      } else {
        showToast(`Created private backing list "${title}" under ${host.title}`);
      }
      return colBlock;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleSurfaceCollection(
    page: TrackrNode,
    mode: "here" | "root" | "private",
  ): Promise<void> {
    const ws = workspace();
    if (!ws) return;
    const live = nodesById().get(page.id) ?? page;
    try {
      if (mode === "private") {
        const updated = await client().updateNode(ws.id, live.id, {
          props: { _sidebar_hidden: "true", _backing_list: "true" },
        });
        setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        showToast(`Made "${live.title || "Untitled"}" a private backing list`);
        return;
      }
      const clearedKeys: string[] = [];
      if (isSidebarHidden(live)) clearedKeys.push("_sidebar_hidden");
      if (isBackingList(live)) clearedKeys.push("_backing_list");
      if (clearedKeys.length > 0) {
        const updated = await updateNodeClearProps(ws.id, live.id, {}, clearedKeys);
        setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      }
      if (mode === "root" && live.parent_id !== null) {
        const move = () => moveUndo.movePages([live.id], { page: 0 });
        const rec = await move();
        if (rec) moveUndo.record(`Surface "${live.title}" to top level`, rec, move);
        showToast(`Surfaced "${live.title || "Untitled"}" at top level of sidebar`, Boolean(rec));
      } else {
        expandAncestorsInSidebar(live.parent_id);
        const parentTitle = live.parent_id !== null ? nodesById().get(live.parent_id)?.title : null;
        showToast(
          parentTitle
            ? `Surfaced "${live.title || "Untitled"}" in sidebar under ${parentTitle}`
            : `Surfaced "${live.title || "Untitled"}" in sidebar`,
        );
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleBatchUpdateProps(
    updates: Array<{ node: TrackrNode; patch: Record<string, PropValue> }>,
    label?: string,
  ) {
    if (updates.length === 0) return;
    const effectiveLabel =
      label ||
      `Update ${updates.length} ${updates.length === 1 ? "item" : "items"}`;
    await runHistoryGroup(effectiveLabel, async () => {
      await Promise.all(updates.map((u) => handleQuickPropsChange(u.node, u.patch)));
    });
  }

  async function handleBatchMoveNodes(list: TrackrNode[], targetPageId: number) {
    if (list.length === 0) return;
    const targetTitle = nodesById().get(targetPageId)?.title ?? "page";
    const label = `Move ${list.length} ${list.length === 1 ? "item" : "items"} to "${targetTitle}"`;
    await runHistoryGroup(label, async () => {
      for (const n of list) {
        await handleMoveNode(n, targetPageId);
      }
    });
    if (list.length > 1) {
      showToast(`Moved ${list.length} items to "${targetTitle}"`, true);
    }
  }

  const {
    sharedPageProps, sharedSettingsProps, sharedEmptyTabProps,
  } = createPageProps({
    nodes, structuralNodes, handleRunReportById, modelsForScope, formsForScope, collectionFieldsForNode,
    pageTemplates, collectionDefaultFullWidthForNode, siblingsForNode, pendingHeadingTarget, pendingPageEdit, setPendingPageEdit,
    setPublishNodeId,
    vimMode: effectiveVimMode, templateContextLabelForNode, isTemplateNodeDefault, isPinned, workflowCountForNode,
    collectionBadgeLabelForNode, presenceViewersForNode, owningCollectionsForNode, handleAddCollectionPropertyFromPage,
    activeUrl, docBlocksForNode, allBlocks, openNodeInNewTab, openTagSearch, openModelEditorByName,
    handleUpdateNodeModels, handleQuickRename, handleQuickBodyChange, finishUploadInNode,
    handleQuickPropChange, handleBatchUpdateProps, handleSavePageAsTemplate, handleToggleDefaultTemplateNode,
    handleUseTemplateNode, insertTemplate, togglePin, handlePromoteChecklistLine, setMoveNodeTarget,
    handleUploadFile, handleListAttachments, handleDeleteAttachment, handleAddDocCollection,
    handleAddDocPageLink, handleAddDocNode, handleCreateSubPageInNode,
    handleAddDocButton, handleAddDocCanvas, handleAddDocMetric, handleAddDocQuery, handleAddDocTasks, handleAddDocForm, handleRunButtonBlock, automations: autoActions.automations, triggerAutomationById, triggerAutomationOnItems, runAutomationWithInputs: async (auto, inputs) => { await autoActions.run(auto, inputs); }, commitBlock,
    setEditBlockModal, setMoveParentTarget, handleDeleteBlock, performUndo, performRedo, handleQuickCreate,
    handleDeletePageNode, handleDuplicateNode, upsertCollectionField, renameExtraFieldOnBlock,
    deleteExtraFieldOnBlock, createFromTemplate, handleNewCollectionTemplate,
    handleEditCollectionTemplate, handleDeleteCollectionTemplate,
    handleDropNodesToCollectionBlock, handleDropNodesOnPage, handleDropNodesToHostPage,
    setModalError, setCreateModal, client, workspace, settingsSection, setSettingsSection, showToast, askConfirm,
    canvasBlocksForNode, openBlueprint,
    setModelModal, nodesById, handleDeleteModel, handleBulkImport, hostReports,
    savePageReport, deletePageReport, studioRequest, setStudioRequest,
    automationPageProps, pinnedIds, recentIds, rootPages, setPaletteMode, setNewItemOpen,
    instantCreateDoc, instantCreateCollectionPage, instantCreateCanvasDiagram, setNewPageModal, openDailyNote, dailyNotesEnabled,
    openCollectionInNewTab, openDocTileAsPage, openWikilink,
    handleQuickInsertBlock, handleSaveDocBlock, commitBlocks,
    addExtraFieldToBlock, handlePromoteCollectionToModel, handleCreatePresetModel, handleCopyNodes,
    handlePasteNodes, itemClipboard, handleMoveNode, handleBatchMoveNodes, handleBulkDeleteNodes,
    handlePromoteCollectionBlock, createChildPage,
    handleCreateSourceCollection, handleSurfaceCollection, discardUnusedBackingList,
    revealNodeInSidebar,
    hydrateNodeBody,
    onImportObsidian: () => setImportModalSource("obsidian"),
    onImportNotion: () => setImportModalSource("notion"),
    onOpenMirrorSettings: () => {
      setAppSettingsSection("mirror");
      setAppSettingsOpen(true);
    },
  });

  const onKeyDown = createAppKeyHandler({
    confirmDialog, resolvingOfflineConflict, setResolvingOfflineConflict,
    accountsModal, setAccountsModal, importModalSource, setImportModalSource,
    activityFeedOpen, setActivityFeedOpen,
    intakeFormId, sidebarCollapsed, setSidebarCollapsed, rightSidebarOpen, setRightSidebarOpen, zenMode, setZenMode, toggleZenMode, theme, selectTheme, setVaultOpen,
    vaultOpen, setAppSettingsOpen, appSettingsOpen, setAppSettingsSection, allBlocks,
    nodes, nodesById, trashOpen, setTrashOpen, activeTabId, splitTabId, activePane,
    newTabPickerOpen, setNewTabPickerOpen, splitPickerOpen, setSplitPickerOpen, activeTab,
    focusedTab, patchTabById, openBlankTab, closeSplitPane, closeTab,
    activatePrimaryTabByIndex, stepOpenTab, swapSplitPanes, toggleActivePaneFocus,
    toggleSplitView, openGraphView, closeGraphView, handleReopenClosedTab, setNewItemOpen,
    newItemOpen, setMoveNodeTarget, moveNodeTarget, moveParentTarget, setMoveParentTarget,
    openDailyNote, dailyNotesEnabled, nodeSettingsId, setNodeSettingsId, setSettingsSection, autoModal,
    setAutoModal, runAutoPrompt, setRunAutoPrompt, runReportModal, setRunReportModal,
    setPaletteMode, paletteMode, paletteOpen, setPaletteOpen,
    setGlobalSearchOpen, setGlobalSearchInitialTab, globalSearchOpen, openTabInNewWindow, navJumpBack, navJumpForward, vimMode: effectiveVimMode,
    setShortcutsOpen, shortcutsOpen, editBlockModal, setEditBlockModal, addBlockKind,
    setAddBlockKind, openAddBlock, newPageModal, setNewPageModal, createModal,
    setCreateModal, modelModal, setModelModal, peekState, setPeekState, blueprintModal,
    setBlueprintModal, pageMenu, setPageMenu, showToast, performUndo,
    performRedo, hasOpenModal, openNode, peekNode, handleDeletePageNode,
    onStartSidebarRename: (id, title) => {
      setSidebarRenameId(id);
      setSidebarRenameDraft(title);
    },
  });

  onSettled(() => {
    const stopMutationStatus = trackMutations();
    const onStorageSync = (e: StorageEvent) => {
      if (e.key === VIM_STORAGE_KEY) {
        setVimMode(e.newValue === "1");
      } else if (e.key === DAILY_NOTES_STORAGE_KEY) {
        setDailyNotesEnabled(e.newValue !== "0");
      }
    };
    const onDailyNotesChange = (e: Event) => {
      const next = (e as CustomEvent<boolean>).detail;
      setDailyNotesEnabled(typeof next === "boolean" ? next : loadDailyNotesEnabled());
    };

    let lastMouseNavAt = 0;
    const triggerMouseNav = (dir: "back" | "forward") => {
      const now = Date.now();
      if (now - lastMouseNavAt < 80) return;
      lastMouseNavAt = now;
      if (dir === "back") navJumpBack();
      else navJumpForward();
    };
    const onMouseNavDown = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      if (hasOpenModal()) return;
      e.preventDefault();
    };
    const onMouseNav = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      if (hasOpenModal()) return;
      e.preventDefault();
      triggerMouseNav(e.button === 3 ? "back" : "forward");
    };
    const onNativeMouseNav = (e: Event) => {
      if (hasOpenModal()) return;
      const dir = (e as CustomEvent<string>).detail;
      if (dir === "back" || dir === "forward") triggerMouseNav(dir);
    };
    const closeActiveSurface = () => {
      if (peekState()) {
        setPeekState(null);
        return;
      }
      if (splitTabId() && activePane() === "split") {
        closeSplitPane();
        return;
      }
      const curTab = activeTab();
      if (curTab) {
        const closed = closeTab(curTab.id);
        if (!closed) showToast("Pinned tab is protected — right-click to unpin");
      }
    };
    const onVimEx = (e: Event) => {
      const detail = (e as CustomEvent<VimExEventDetail>).detail;
      if (!detail) return;
      if (detail.command === "q") {
        closeActiveSurface();
        return;
      }
      if (detail.command === "wq") {
        window.dispatchEvent(new CustomEvent("trackr:flush-text"));
        if (document.activeElement instanceof HTMLElement && document.activeElement.closest(".cm-editor")) {
          document.activeElement.blur();
        }
        queueMicrotask(() => closeActiveSurface());
        return;
      }
      if (detail.command === "sp" || detail.command === "vsp") {
        setSplitOrientation(detail.command === "sp" ? "horizontal" : "vertical");
        const argTitle = detail.args?.join(" ").trim();
        const targetNode = argTitle
          ? nonTemplateNodes().find((n) => n.title.trim().toLowerCase() === argTitle.toLowerCase()) ?? currentPage()
          : currentPage();
        if (targetNode) {
          openNodeInSplit(targetNode, false);
        } else {
          toggleSplitView();
        }
      }
    };

    // Non-Escape shortcuts run in capture phase so modifier hotkeys beat editors;
    // Escape runs in bubble phase so nested sub-forms, popovers, inline inputs, and
    // modal dirty-state guards consume Escape before outer overlays close.
    const onKeyDownCapture = (e: KeyboardEvent) => {
      if (e.key === "Escape") return;
      onKeyDown(e);
    };
    const onKeyDownEscapeBubble = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      onKeyDown(e);
    };

    window.addEventListener("storage", onStorageSync);
    window.addEventListener(DAILY_NOTES_CHANGE_EVENT, onDailyNotesChange);
    window.addEventListener(VIM_EX_EVENT, onVimEx);
    window.addEventListener("keydown", onKeyDownCapture, true);
    window.addEventListener("keydown", onKeyDownEscapeBubble, false);
    window.addEventListener("mousedown", onMouseNavDown, true);
    window.addEventListener("mouseup", onMouseNav);
    window.addEventListener("trackr:mouse-nav", onNativeMouseNav);
    window.addEventListener("pointerdown", onDocPointerDown);
    const bootConnect = async () => {
      let startUrl = activeUrl();
      let wantRestoreRemote = false;
      try {
        const sp = new URLSearchParams(window.location.search);
        if (sp.get("restore_remote") === "1") {
          wantRestoreRemote = true;
          sp.delete("restore_remote");
          const q = sp.toString();
          window.history.replaceState(
            window.history.state,
            "",
            `${window.location.pathname}${q ? `?${q}` : ""}${window.location.hash}`,
          );
        }
      } catch {
        // ignore URL errors
      }

      const applyDesktopState = (disk: Awaited<ReturnType<typeof fetchDesktopState>>) => {
        if (!disk) return;
        // Merge saved servers and tokens from .trackr-desktop.json with localStorage.
        const existingVaults = [...vaults()];
        const existingTokens = loadServerTokens();
        let vaultsChanged = false;
        let tokensChanged = false;
        for (const s of disk.servers) {
          const origin = serverOrigin(s.url);
          if (!origin) continue;
          if (!existingVaults.some((v) => serverOrigin(v.url) === origin)) {
            existingVaults.push({ label: s.label || serverLabel(origin), url: origin });
            vaultsChanged = true;
          }
          if (s.token && !existingTokens[origin]) {
            existingTokens[origin] = s.token;
            tokensChanged = true;
          }
        }
        if (vaultsChanged) {
          setVaults(existingVaults);
          try {
            localStorage.setItem(VAULTS_STORAGE_KEY, JSON.stringify(existingVaults));
          } catch {
            // ignore
          }
        }
        if (tokensChanged) {
          try {
            localStorage.setItem(SERVER_TOKENS_KEY, JSON.stringify(existingTokens));
          } catch {
            // ignore
          }
        }
        // If localStorage already had servers/tokens that disk didn't, backfill disk.
        const mergedPayload = buildSavedServersPayload(existingVaults);
        if (mergedPayload.length > disk.servers.length) {
          void persistDesktopState({ servers: mergedPayload });
        }
        if (wantRestoreRemote && disk.last_vault && isForeignUrl(disk.last_vault)) {
          startUrl = disk.last_vault;
          saveDesktopRemoteVault(startUrl);
        }
      };

      // Only block boot on desktop/state when restoring a remote vault; otherwise
      // fetch it in parallel so initial bootstrap starts immediately.
      if (wantRestoreRemote) {
        applyDesktopState(await fetchDesktopState());
      } else {
        void fetchDesktopState().then(applyDesktopState);
      }

      const runConnect = (url: string) =>
        connectTo(
          url,
          initialSession && normalizeVaultUrl(initialSession.url) === normalizeVaultUrl(url)
            ? initialSession.workspaceId
            : undefined,
          initialSession && normalizeVaultUrl(initialSession.url) === normalizeVaultUrl(url)
            ? initialSession.containerId
            : undefined,
        );

      let effectiveUrl = startUrl;
      if (isForeignUrl(startUrl)) {
        await registerRemoteProxy(serverOrigin(startUrl), foreignBearerFor(startUrl));
        await runConnect(startUrl);
        // If the saved remote server is unreachable on startup (e.g. offline), fall back cleanly to This computer.
        if (!connected() && pageVault) {
          saveDesktopRemoteVault("");
          setGlobalError("");
          effectiveUrl = pageVault;
          await runConnect(pageVault);
          showToast("Remote server unreachable — opened local vault instead");
        }
      } else {
        await runConnect(startUrl);
      }
      // Reuse /api/v1/meta cached during boot when on the same origin to avoid a duplicate RTT.
      const bootMeta = window.__trackrBootMeta;
      if (bootMeta && serverOrigin(effectiveUrl) === window.location.origin) {
        if (bootMeta.user?.username) {
          setActiveServerUser({ username: bootMeta.user.username });
          setCurrentUser({ username: bootMeta.user.username, isAdmin: Boolean(bootMeta.user.is_admin) });
        }
      } else {
        void serverCall<ServerMeta>(serverOrigin(effectiveUrl), "GET", "/api/v1/meta", {
          token: foreignBearerFor(effectiveUrl) || undefined,
        })
          .then((m) => {
            if (m?.user?.username) {
              setActiveServerUser({ username: m.user.username });
              setCurrentUser({ username: m.user.username, isAdmin: Boolean(m.user.is_admin) });
            }
          })
          .catch(() => {});
      }
    };
    void bootConnect();
    const stopPolling = startPolling();
    const stopRunPolling = autoActions.startRunPolling();
    const stopReminders = startReminderWatcher({
      getNodes: () => dueTodayNodes(),
      onNotify: (msg) => showToast(msg),
      onOpenNode: (n) => openNode(n),
    });
    const stopUpdateWatch = startServiceWorkerUpdateWatcher(() => setSwUpdateReady(true));
    const stopNativeBridge = initNativeBridge({
      onDeepLink: (action) => {
        if (action.kind === "daily") {
          if (dailyNotesEnabled()) void openDailyNote();
        } else if (action.kind === "search") {
          setGlobalSearchOpen(true);
        } else if (action.kind === "capture") {
          setNewItemPrefill({ title: action.title, body: action.body });
          setNewItemOpen(true);
        }
      },
      onHardwareBack: () => {
        if (confirmDialog()) {
          const cd = confirmDialog()!;
          setConfirmDialog(null);
          cd.resolve(false);
          return true;
        }
        if (resolvingOfflineConflict()) {
          setResolvingOfflineConflict(null);
          return true;
        }
        if (accountsModal()) {
          setAccountsModal(null);
          return true;
        }
        if (importModalSource()) {
          setImportModalSource(null);
          return true;
        }
        if (activityFeedOpen()) {
          setActivityFeedOpen(false);
          return true;
        }
        if (pageMenu() !== null) {
          setPageMenu(null);
          return true;
        }
        if (moveParentTarget() !== null) {
          setMoveParentTarget(null);
          return true;
        }
        if (moveNodeTarget() !== null) {
          setMoveNodeTarget(null);
          return true;
        }
        if (shortcutsOpen()) {
          setShortcutsOpen(false);
          return true;
        }
        if (appSettingsOpen()) {
          setAppSettingsOpen(false);
          return true;
        }
        if (trashOpen()) {
          setTrashOpen(false);
          return true;
        }
        if (paletteOpen()) {
          setPaletteOpen(false);
          return true;
        }
        if (addBlockKind()) {
          setAddBlockKind(null);
          return true;
        }
        if (editBlockModal()) {
          setEditBlockModal(null);
          return true;
        }
        if (newPageModal()) {
          setNewPageModal(null);
          return true;
        }
        if (createModal()) {
          setCreateModal(null);
          return true;
        }
        if (modelModal()) {
          setModelModal(null);
          return true;
        }
        if (autoModal()) {
          setAutoModal(null);
          return true;
        }
        if (runAutoPrompt()) {
          setRunAutoPrompt(null);
          return true;
        }
        if (runReportModal()) {
          setRunReportModal(null);
          return true;
        }
        if (blueprintModal() !== null) {
          setBlueprintModal(null);
          return true;
        }
        if (vaultOpen()) {
          setVaultOpen(false);
          return true;
        }
        if (newItemOpen()) {
          setNewItemOpen(false);
          return true;
        }
        if (globalSearchOpen()) {
          setGlobalSearchOpen(false);
          return true;
        }
        if (peekState()) {
          setPeekState(null);
          return true;
        }
        if (!sidebarCollapsed()) {
          setSidebarCollapsed(true);
          return true;
        }
        return false;
      },
    });

    return () => {
      stopMutationStatus();
      stopPolling();
      stopRunPolling();
      stopReminders();
      stopUpdateWatch();
      stopNativeBridge();
      window.removeEventListener("storage", onStorageSync);
      window.removeEventListener(DAILY_NOTES_CHANGE_EVENT, onDailyNotesChange);
      window.removeEventListener(VIM_EX_EVENT, onVimEx);
      window.removeEventListener("keydown", onKeyDownCapture, true);
      window.removeEventListener("keydown", onKeyDownEscapeBubble, false);
      window.removeEventListener("mousedown", onMouseNavDown, true);
      window.removeEventListener("mouseup", onMouseNav);
      window.removeEventListener("trackr:mouse-nav", onNativeMouseNav);
      window.removeEventListener("pointerdown", onDocPointerDown);
    };
  });

  function handleCreateLocalVaultFromEmpty() {
    const existingNames = new Set(loadLocalDeviceVaults().map((v) => v.title.trim().toLowerCase()));
    let title = "Personal";
    let n = 2;
    while (existingNames.has(title.toLowerCase())) {
      title = `Personal ${n}`;
      n += 1;
    }
    const created = createLocalDeviceVault(title);
    showToast(`Created local vault "${created.title}"`);
    void connectTo(created.url);
  }

  function handleOpenServerConnect() {
    setAppSettingsSection("vaults");
    setAppSettingsOpen(true);
  }

  function handleRetryConnection() {
    const targetUrl =
      activeUrl() ||
      vaults()[0]?.url ||
      (typeof window !== "undefined" ? serverOrigin(window.location.origin) : "");
    if (targetUrl) {
      void connectTo(targetUrl);
    } else {
      handleOpenServerConnect();
    }
  }

  const paneCtx: PaneContentCtx = {
    sharedEmptyTabProps, sharedSettingsProps, sharedPageProps,
    openNodeInNewTab, openGraphView, openVaultHealthView, closeSplitPane, connecting, connected,
    createFirstPage,
    onCreateLocalVault: handleCreateLocalVaultFromEmpty,
    onOpenServerConnect: handleOpenServerConnect,
    onRetryConnection: handleRetryConnection,
    nodes, nodesById, nonTemplateNodes, allBlocks, nodeSettingsId,
    setNodeSettingsId, setSettingsSection,
    handleDeletePageNode, handleSwitchView, handleQuickPropChange, dueTodayNodes, splitTabId,
    activePane, setActivePane, setPeekState, openWikilink, openModelCollection,
    formsByModel, setModalError, setCreateModal, handleQuickCreate,
    handleQuickRename, handleCopyNodes, handlePasteNodes, itemClipboard, automationPageProps,
    activeUrl, handleListAttachments, handleDeleteAttachment,
  };

  const mainPaneCtx: AppMainPaneCtx = {
    pane: paneCtx, activeTab, patchActiveTab, openNode, openNodeFromCollection,
  };

  const splitPaneCtx: AppSplitPaneCtx = {
    pane: paneCtx, splitTabId, tabs, tabDisplayInfo, activeTabId, setSplitTabId,
    setSplitPickerOpen, openCollectionInSplit, openNodeInSplit, setActivePane, activePane,
    splitResizing, splitPickerOpen, buildPickerCandidates, startSplitResize, setSplitRatio,
    splitOrientation, toggleSplitOrientation, splitScrollLinked, toggleSplitScrollLinked,
    swapSplitPanes, promoteSplitToMain, closeSplitPane, patchTabById,
  };

  function handleToggleSidebarHidden(page: TrackrNode) {
    const nextHidden = !isSidebarHidden(page);
    if (!nextHidden && isBackingList(page)) {
      void handleSurfaceCollection(page, "here");
      return;
    }
    void handleQuickPropChange(page, "_sidebar_hidden", nextHidden ? "true" : "");
    if (!nextHidden) expandAncestorsInSidebar(page.parent_id);
    showToast(
      nextHidden
        ? `Hidden "${page.title || "Untitled"}" from sidebar (still in ◌ Hidden & ${hotkeyHint("quickOpen")})`
        : `Restored "${page.title || "Untitled"}" to sidebar`,
    );
  }

  const [pendingInsertTemplate, setPendingInsertTemplate] = createSignal<OpenInsertTemplateDetail | null>(null);
  const [modalsMounted, setModalsMounted] = createSignal(false);

  if (typeof window !== "undefined") {
    const onLazyInsertTemplate = (ev: Event) => {
      if (modalsMounted()) return;
      const detail = (ev as CustomEvent<OpenInsertTemplateDetail>).detail;
      if (!detail?.template || detail.handled) return;
      detail.handled = true;
      ev.preventDefault();
      setPendingInsertTemplate(detail);
      setModalsMounted(true);
    };
    window.addEventListener("trackr:open-insert-template", onLazyInsertTemplate);
    onCleanup(() => window.removeEventListener("trackr:open-insert-template", onLazyInsertTemplate));
  }

  // Defer mounting lazy PageHoverPreview until the first pointer hover over a link/tree item
  // so initial startup never downloads its chunk (and touch-only devices never load it at all).
  const [hoverPreviewReady, setHoverPreviewReady] = createSignal(false);
  if (typeof window !== "undefined") {
    const onFirstHover = (e: MouseEvent) => {
      if (touchOnly()) return;
      const t = e.target instanceof Element ? e.target : null;
      if (
        !t?.closest(
          ".cm-md-wikilink, .cm-wikilink, .md-wikilink, .backlink-chip, .tree-item, [data-target], [data-wikilink], [data-preview-node-id], [data-sidebar-node-id], [data-hover-node-id], [data-item-id]",
        )
      ) {
        return;
      }
      setHoverPreviewReady(true);
      document.removeEventListener("mouseover", onFirstHover, true);
      window.setTimeout(() => {
        if (t.isConnected) t.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      }, 60);
    };
    document.addEventListener("mouseover", onFirstHover, true);
    const idleTimer = window.setTimeout(() => {
      if (!touchOnly()) setHoverPreviewReady(true);
    }, 180);
    onCleanup(() => {
      window.clearTimeout(idleTimer);
      document.removeEventListener("mouseover", onFirstHover, true);
    });
  }

  const hasAnyModalOpen = createMemo(() =>
    Boolean(
      peekState() ||
        newPageModal() ||
        createModal() ||
        newItemOpen() ||
        moveNodeTarget() ||
        moveParentTarget() ||
        pageMenu() ||
        composerModal() ||
        addBlockKind() ||
        editBlockModal() ||
        modelModal() ||
        autoModal() ||
        runAutoPrompt() ||
        appSettingsOpen() ||
        publishNodeId() !== null ||
        runReportModal() ||
        blueprintModal() !== null ||
        globalSearchOpen() ||
        paletteMode() ||
        shortcutsOpen() ||
        importModalSource() ||
        trashOpen() ||
        openTasksOpen() ||
        unresolvedLinksOpen() ||
        activityFeedOpen() ||
        confirmDialog() ||
        toastMsg() ||
        exLine() !== null ||
        activeNodeDrag() ||
        pendingInsertTemplate(),
    ),
  );

  createEffect(
    () => hasAnyModalOpen(),
    (open) => {
      if (open && !modalsMounted()) setModalsMounted(true);
    },
  );

  const modalsCtx: AppModalsCtx = {
    peekState, peekNode, setPeekState, effectiveFullWidthForNode, sharedPageProps,
    handleChangePeekMode, setPendingPageEdit, openNode, openWikilink, setSettingsSection, setNodeSettingsId,
    handleSwitchView, openGraphView, handleDeletePageNode, handleDuplicateNode, newPageModal,
    models, modalError, setNewPageModal, submitNewPageModal, createModal, allBlocks,
    handleSetCollectionDefaultTemplate, formsByModel, nodes, setCreateModal, submitCreateNodeModal,
    addBlockKind, addBlockHostId, addBlockScope, nodesById, treePages,
    workspaceCollections, automations, hostReports,
    setAddBlockKind, handleAddBlock, editBlockModal, currentPageId, setEditBlockModal,
    commitBlock, modelModal, settingsHostNode, formsByModelId, setModelModal, saveModelModal,
    handleDeleteModel, handleUpdateNodeModels, templatesNodeId, ensureTemplatesFolder,
    autoModal, automationPageOptions, automationCollections, autoActions,
    automationReports, automationPages, automationCollectionBlocks, automationFields, automationPreview,
    setAutoModal, rootPages, showToast, runAutoPrompt,
    setRunAutoPrompt, globalSearchOpen, nonTemplateNodes, workspace, connected, client,
    setGlobalSearchOpen, globalSearchInitialQuery, setGlobalSearchInitialQuery,
    globalSearchInitialTab, setGlobalSearchInitialTab,
    onOpenPropertiesExplorer: () => {
      setRightSidebarTab("properties");
      setRightSidebarOpen(true);
    },
    onTogglePinCurrentTab: () => {
      const cur = activeTab();
      if (!cur) return;
      const pinned = togglePinTab(cur.id);
      showToast(pinned ? "Tab pinned" : "Tab unpinned");
    },
    onOpenCurrentInNewWindow: () => {
      const ft = focusedTab();
      if (ft) openTabInNewWindow(ft);
    },
    setPendingHeadingTarget, openNodeInNewTab, paletteMode,
    paletteInitialQuery, vimMode, toggleVimMode, focusedTab,
    openVaultHealthView, activityFeedOpen, setActivityFeedOpen, trashedNodes, orphanedNodesList, setTrashOpen,
    confirmAndEmptyTrash, navJumpBack, navJumpForward, recentIds, pinnedIds, tabs, pageTemplates,
    currentPage, sidebarCollapsed, rightSidebarOpen, setRightSidebarOpen, zenMode, setZenMode, toggleZenMode, theme, scale, readableLineLength, toggleReadableLineLength, setPaletteOpen, openNodeInSplit,
    openCollectionInCurrentTab, openCollectionInNewTab, openCollectionInSplit, setModalError,
    openModelCollection, setContainerTab, triggerAutomationById, openIntakeForm, instantCreateDoc,
    instantCreateCanvasDiagram, instantCreateItem, setNodes,
    handleSavePageAsTemplate, openAutomationEditor, setStudioRequest, openAddBlock,
    setSidebarCollapsed, setShortcutsOpen, setAppSettingsSection, setAppSettingsOpen,
    openBlankTab, activeTab, primaryTabs, closeTab, duplicateTab, closeOtherTabs, closeTabsToRight,
    canReopenClosedTab, handleReopenClosedTab,
    copyNodeDirectLink, splitTabId, toggleActivePaneFocus, swapSplitPanes, openBlueprint, setImportModalSource,
    selectTheme, selectScale, setNewItemOpen, openDailyNote, dailyNotesEnabled, openWeeklyNote, openMonthlyNote, openYesterdayDailyNote, openTomorrowDailyNote,
    stepDailyNote, openRandomNote, revealNodeInSidebar, toggleSplitView, hydrateNodeBody,
    composerModal, setComposerModal, openTasksOpen, setOpenTasksOpen,
    unresolvedLinksOpen, setUnresolvedLinksOpen, createStubNotes, createStubFromCursor,
    handleExtractToPage, handleMergeIntoPage, handleQuickBodyChange, handleQuickPropsChange, runHistoryGroup,
    setMoveNodeTarget, newItemOpen, newItemPrefill, setNewItemPrefill, allCollectionTargets, expandedBlockId,
    handleNewItemSubmit, moveNodeTarget,
    owningCollectionsForNode, collectionFieldsForNode, handleAssignNodeToCollection, movePageUnder,
    moveParentTarget, rawNodes, ownedLocalItemsForBlock,
    handleMoveCollectionBlock, setMoveParentTarget, shortcutsOpen, pageMenu, isPinned,
    setPageMenu, openInNewTab, setTabs, setSplitTabId, togglePin, handleToggleSidebarHidden, setSidebarRenameId,
    setSidebarRenameDraft, setExpanded, newChildPageOnScreen, stepTopLevelPage, toastMsg, toastCanUndo, undoStack,
    setToastMsg, setToastCanUndo, performUndo, confirmDialog, setConfirmDialog, askConfirm, appSettingsOpen,
    appSettingsSection, publishNodeId, setPublishNodeId, vaults, activeUrl, serverWorkspaces, setVimModeEnabled, setMirrorDir, setMirrorGitAuto,
    savedSearches, saveSearch, removeSavedSearch, connectTo,
    addServer, removeServer,
    openAdminPortal: (origin: string, isAdmin: boolean) => {
      const m = activeUrl().match(/\/v\/([^/?#]+)/);
      const vName = m ? decodeURIComponent(m[1]) : "";
      void openAccounts(isAdmin ? "vaults" : "account", { name: vName, title: workspace()?.name ?? vName }, origin);
    },
    handleCreateWorkspace, handleRenameWorkspace,
    handleDeleteWorkspace, importModalSource, setRawNodes, setAllBlocks, trashOpen, emptyTrash,
    restoreTrashedNode, permanentlyDeleteNode, permanentlyDeleteNodes, trashedBlocks, refreshTrashedBlocks,
    restoreTrashedBlock, purgeTrashedBlock,
    runReportModal, formsForScope, setRunReportModal, blueprintModal, setBlueprintModal,
    extractDockHover, setExtractDockHover, handleDropNodesToHostPage, handleDropNodesOnPage,
  };

  let shellEl: HTMLDivElement | undefined;
  const [pullState, setPullState] = createSignal<"idle" | "pulling" | "ready" | "syncing">("idle");
  const [pullY, setPullY] = createSignal(0);

  let touchStartX = 0;
  let touchStartY = 0;
  let touchLastX = 0;
  let touchLastTime = 0;
  let touchVelX = 0;
  let touchAtTop = false;
  let touchMode: "none" | "drawer-open" | "drawer-close" | "ptr" | "ignored" = "none";
  let drawerWidthPx = 280;

  const clearDrawerDrag = () => {
    if (!shellEl) return;
    shellEl.classList.remove("drawer-dragging");
    shellEl.style.removeProperty("--drawer-drag-x");
    shellEl.style.removeProperty("--drawer-drag-progress");
  };

  function onShellTouchStart(e: TouchEvent) {
    if (!isMobile() || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(".cd-viewport, .modal, .peek-panel, .cmd-palette, .tab-switcher-sheet")) {
      touchMode = "ignored";
      return;
    }
    const t = e.touches[0];
    touchStartX = t.clientX;
    touchStartY = t.clientY;
    touchLastX = t.clientX;
    touchLastTime = performance.now();
    touchVelX = 0;
    touchMode = "none";
    const sb = shellEl?.querySelector(".sidebar") as HTMLElement | null;
    drawerWidthPx = sb ? Math.max(240, sb.getBoundingClientRect().width) : 280;
    const scroller = target?.closest(".canvas-primary-pane, .node-page-scroll, .node-page") as HTMLElement | null;
    touchAtTop = !scroller || scroller.scrollTop <= 1;
  }

  function onShellTouchMove(e: TouchEvent) {
    if (!isMobile() || touchMode === "ignored" || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - touchStartX;
    const dy = t.clientY - touchStartY;

    if (touchMode === "none") {
      if (sidebarCollapsed() && touchStartX < 32 && dx > 12 && Math.abs(dx) > Math.abs(dy) * 1.25 && !hasOpenModal()) {
        touchMode = "drawer-open";
        shellEl?.classList.add("drawer-dragging");
      } else if (!sidebarCollapsed() && dx < -12 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        touchMode = "drawer-close";
        shellEl?.classList.add("drawer-dragging");
      } else if (
        touchAtTop &&
        sidebarCollapsed() &&
        !hasOpenModal() &&
        pullState() !== "syncing" &&
        dy > 14 &&
        dy > Math.abs(dx) * 1.4 &&
        isOnline() &&
        connected()
      ) {
        touchMode = "ptr";
      } else if (Math.abs(dx) > 16 || Math.abs(dy) > 16) {
        touchMode = "ignored";
        return;
      } else {
        return;
      }
    }

    const now = performance.now();
    const dt = Math.max(1, now - touchLastTime);
    touchVelX = (t.clientX - touchLastX) / dt;
    touchLastX = t.clientX;
    touchLastTime = now;

    if (touchMode === "drawer-open" && shellEl) {
      const clamped = Math.max(0, Math.min(drawerWidthPx, dx));
      const progress = clamped / drawerWidthPx;
      shellEl.style.setProperty("--drawer-drag-x", `${Math.round(clamped - drawerWidthPx)}px`);
      shellEl.style.setProperty("--drawer-drag-progress", progress.toFixed(3));
    } else if (touchMode === "drawer-close" && shellEl) {
      const clamped = Math.min(0, Math.max(-drawerWidthPx, dx));
      const progress = 1 + clamped / drawerWidthPx;
      shellEl.style.setProperty("--drawer-drag-x", `${Math.round(clamped)}px`);
      shellEl.style.setProperty("--drawer-drag-progress", progress.toFixed(3));
    } else if (touchMode === "ptr") {
      const pulled = computeRubberBandPull(dy);
      setPullY(pulled);
      setPullState(pulled >= 56 ? "ready" : "pulling");
    }
  }

  function finishShellTouch(cancelled: boolean, endX: number) {
    const mode = touchMode;
    touchMode = "none";
    if (!isMobile()) return;

    if (mode === "drawer-open" || mode === "drawer-close") {
      const dx = endX - touchStartX;
      clearDrawerDrag();
      if (!cancelled) {
        const shouldOpen = shouldSettleDrawerOpen(mode === "drawer-close", dx, touchVelX, drawerWidthPx);
        setSidebarCollapsed(!shouldOpen);
      }
      return;
    }

    if (mode === "ptr") {
      if (!cancelled && pullState() === "ready" && isOnline() && connected()) {
        setPullState("syncing");
        setPullY(46);
        void reloadWorkspaceData()
          .then(() => showToast("Synced"))
          .finally(() => {
            setPullState("idle");
            setPullY(0);
          });
      } else {
        setPullState("idle");
        setPullY(0);
      }
    }
  }

  function onShellTouchEnd(e: TouchEvent) {
    const t = e.changedTouches[0];
    finishShellTouch(false, t ? t.clientX : touchLastX);
  }

  function onShellTouchCancel() {
    finishShellTouch(true, touchLastX);
  }

  return (
    <Show
      when={intakeFormId() === null}
      fallback={
        <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading form...</span></div>}>
          <AutomationFormView
            automation={automations().find((a) => a.id === intakeFormId()) ?? null}
            workspaceName={workspace()?.name ?? "Trackr"}
            fileUrl={(url) => resolveBlobUrl(activeUrl(), url)}
            onSubmit={(auto, inputs) => autoActions.run(auto, inputs)}
            onBackToWorkspace={closeIntakeForm}
          />
        </Loading>
      }
    >
      <div
        ref={shellEl}
        class={[
          "shell",
          sidebarCollapsed() ? "collapsed" : "",
          resizingLeftSidebar() ? "resizing-sidebar" : "",
          zenMode() ? "zen-mode" : "",
          canEdit() ? "" : "view-only",
        ]
          .filter(Boolean)
          .join(" ")}
        style={leftSidebarWidth() !== null ? { "--sidebar-w": `${leftSidebarWidth()}px` } : undefined}
        onTouchStart={onShellTouchStart}
        onTouchMove={onShellTouchMove}
        onTouchEnd={onShellTouchEnd}
        onTouchCancel={onShellTouchCancel}
      >
      {/* COLLAPSIBLE EXPLORER SIDEBAR: Favorites + Pages + bottom Vault Switcher */}
      <Sidebar
        nodes={structuralNodes()}
        structuralNodesById={structuralNodesById()}
        rootPages={rootPages()}
        hiddenPages={hiddenPages()}
        pinnedIds={pinnedIds()}
        savedSearches={savedSearches()}
        onRunSavedSearch={(q) => {
          if (isMobile()) setSidebarCollapsed(true);
          setGlobalSearchInitialQuery(q);
          setGlobalSearchOpen(true);
        }}
        onRemoveSavedSearch={removeSavedSearch}
        savedWorkspaces={savedWorkspaces()}
        onSaveWorkspaceLayout={saveCurrentWorkspaceLayout}
        onLoadWorkspaceLayout={loadWorkspaceLayout}
        onDeleteWorkspaceLayout={deleteWorkspaceLayout}
        expanded={expanded()}
        currentPageId={currentPageId()}
        containerTab={containerTab()}
        expandedBlockId={expandedBlockId()}
        sidebarRenameId={sidebarRenameId()}
        sidebarRenameDraft={sidebarRenameDraft()}
        trashCount={trashedNodes().length + trashedBlocks().length + orphanedNodesList().length}
        trashOpen={trashOpen()}
        vaultOpen={vaultOpen()}
        vaults={vaults()}
        activeUrl={activeUrl()}
        connected={connected()}
        workspace={workspace()}
        serverWorkspaces={serverWorkspaces()}
        serverVersion={serverVersion()}
        syncState={combinedSyncPillState(syncStatus(), relaySyncStatus())}
        isOfflineCopy={syncPillState(syncStatus()) !== null}
        childPages={childPages}
        nodeIconOf={nodeIconOf}
        isPinned={isPinned}
        onOpenNode={(n) => {
          openNode(n);
          if (isMobile()) setSidebarCollapsed(true);
        }}
        onOpenNodeNewTab={(n) => {
          openNodeInNewTab(n);
          if (isMobile()) setSidebarCollapsed(true);
        }}
        onOpenBookmarkTarget={(n, subpath, inNewTab) => {
          const cleanHeading = subpath ? subpath.replace(/^#/, "").trim() : "";
          if (inNewTab) {
            openNodeInNewTab(n);
          } else {
            openNode(n);
          }
          if (cleanHeading) {
            setPendingHeadingTarget(null);
            queueMicrotask(() => setPendingHeadingTarget({ nodeId: n.id, heading: cleanHeading }));
          }
          if (isMobile()) setSidebarCollapsed(true);
        }}
        onTogglePin={togglePin}
        onToggleExpanded={(id) => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }))}
        onStartRename={(id, title) => {
          setSidebarRenameId(id);
          setSidebarRenameDraft(title);
        }}
        onRenameDraftChange={setSidebarRenameDraft}
        onCancelRename={() => setSidebarRenameId(null)}
        onCommitRename={(c, next) => void handleQuickRename(c, next)}
        onOpenContextMenu={(page, left, top) => setPageMenu({ page, left, top })}
        onPageDrop={handleSidebarPageDrop}
        onDropNodesToPage={(ids, page) => {
          // A collection page takes the rows in; other pages just become their parent.
          if (isCollectionPage(page)) {
            void handleDropNodesOnPage(ids, page.id);
            return;
          }
          void (async () => {
            for (const id of ids) {
              const n = nodesById().get(id);
              if (n) await movePageUnder(n, page);
            }
          })();
        }}
        onNewPage={(parent, openPicker) => {
          setModalError("");
          if (parent) setExpanded((prev) => ({ ...prev, [parent.id]: true }));
          if (openPicker) {
            setNewPageModal({ parentId: parent?.id ?? null, parentLabel: parent?.title ?? "" });
          } else {
            void instantCreateDoc(undefined, parent);
          }
        }}
        onDeletePage={(page) => void handleDeletePageNode(page)}
        onOpenTrash={() => {
          if (isMobile()) setSidebarCollapsed(true);
          setTrashOpen(true);
        }}
        onToggleVaultOpen={() => setVaultOpen(!vaultOpen())}
        onCloseVault={() => setVaultOpen(false)}
        onConnectTo={(url, wsId) => {
          if (isMobile()) setSidebarCollapsed(true);
          void connectTo(url, wsId);
        }}
        onOpenVaultSettings={() => {
          if (isMobile()) setSidebarCollapsed(true);
          setAppSettingsSection("vaults");
          setAppSettingsOpen(true);
        }}
        onAddServer={addServer}
        onRemoveServer={removeServer}
        onOpenAccounts={(tab, vault, origin) => {
          if (isMobile()) setSidebarCollapsed(true);
          void openAccounts(tab, vault, origin);
        }}
        askConfirm={askConfirm}
        onResizeWidth={(w) => setLeftSidebarWidth(w)}
        onResetWidth={() => setLeftSidebarWidth(null)}
        onResizingChange={setResizingLeftSidebar}
        onVaultRenamed={(vaultUrl, newTitle) => {
          if (normalizeVaultUrl(activeUrl()) !== normalizeVaultUrl(vaultUrl)) return;
          setServerWorkspaces((prev) => {
            const targetId = prev.find((w) => w.slug === "default")?.id ?? prev[0]?.id;
            return prev.map((w) => (w.id === targetId ? { ...w, name: newTitle } : w));
          });
          setWorkspace((cur) => {
            if (!cur) return cur;
            const list = serverWorkspaces();
            const targetId = list.find((w) => w.slug === "default")?.id ?? list[0]?.id ?? cur.id;
            return cur.id === targetId ? { ...cur, name: newTitle } : cur;
          });
          showToast(`Renamed vault to "${newTitle}"`);
        }}
        onCollapseAll={() => setExpanded({})}
        onExpandAll={() => {
          const next: Record<number, boolean> = {};
          for (const n of treePages()) {
            if (childPages(n.id).length > 0) next[n.id] = true;
          }
          setExpanded(next);
        }}
        onRevealActive={() => {
          const cur = currentPage();
          if (cur) revealNodeInSidebar(cur);
        }}
      />
      <div
        class={sidebarCollapsed() ? "mobile-drawer-backdrop" : "mobile-drawer-backdrop open"}
        aria-hidden={sidebarCollapsed() ? "true" : "false"}
        onClick={() => setSidebarCollapsed(true)}
      />
      <Show when={pullState() !== "idle"}>
        <div
          class={`mobile-ptr-pill ${pullState()}`}
          style={{ transform: `translateY(${Math.round(pullY())}px)` }}
          aria-live="polite"
        >
          <span class="mobile-ptr-icon" aria-hidden="true">
            {pullState() === "syncing" ? "◌" : pullState() === "ready" ? "↑" : "↓"}
          </span>
          <span>
            {pullState() === "syncing"
              ? "Syncing…"
              : pullState() === "ready"
                ? "Release to sync"
                : "Pull to sync"}
          </span>
        </div>
      </Show>
      <Show when={accountsModal()}>
        {(m) => (
          <Loading fallback={null}>
            <ServerAccountsModal
              origin={m().origin}
              vault={m().vault}
              isAdmin={m().isAdmin}
              initialTab={m().tab}
              askConfirm={askConfirm}
              onClose={() => setAccountsModal(null)}
              onOpenVault={(vaultUrl) => void connectTo(vaultUrl)}
              onSignedOut={() => {
                const host = typeof window !== "undefined" ? serverOrigin(window.location.origin) : "";
                if (host && serverOrigin(activeUrl()) === m().origin && m().origin !== host) {
                  saveDesktopRemoteVault("");
                  setVaultAccess("");
                  window.history.replaceState(null, "", "/");
                  void connectTo(host);
                }
              }}
            />
          </Loading>
        )}
      </Show>

      {/* RIGHT WORKSPACE: Single Slim Tab Bar + Spacious Canvas */}
      <div class="workspace">
        <TabBar
          tabs={primaryTabs()}
          activeTabId={activeTab()?.id}
          splitTabId={splitTabId()}
          sidebarCollapsed={sidebarCollapsed()}
          newTabPickerOpen={newTabPickerOpen()}
          breadcrumbs={breadcrumbs()}
          containerTab={containerTab()}
          saveStatus={effectiveSaveStatus()}
          saveError={saveErrorDetail()}
          onRetrySave={() => void handleRetrySave()}
          onCopyPageContent={() => void handleCopyCurrentPageContent()}
          onRetryConnect={() => void reconnectNow(true)}
          canReopenClosedTab={canReopenClosedTab()}
          canGoBack={canGoBack() || breadcrumbs().length > 0}
          canGoForward={canGoForward()}
          onGoBack={() => {
            if (canGoBack()) {
              navJumpBack();
            } else {
              const crumbs = breadcrumbs();
              const parent = crumbs[crumbs.length - 1];
              if (parent) openNode(parent);
            }
          }}
          onGoForward={navJumpForward}
          tabDisplayInfo={tabDisplayInfo}
          getNewTabCandidates={(q) => buildPickerCandidates(q, false)}
          onToggleSidebar={() => setSidebarCollapsed(!sidebarCollapsed())}
          onActivateTab={activateTab}
          onToggleSplitView={toggleSplitView}
          onCloseTab={(tabId) => {
            const closed = closeTab(tabId);
            if (!closed) showToast("Pinned tab is protected — right-click to unpin");
          }}
          onTogglePinTab={(tabId) => {
            const pinned = togglePinTab(tabId);
            showToast(pinned ? "Tab pinned" : "Tab unpinned");
          }}
          onOpenTabInNewWindow={openTabInNewWindow}
          onReorderTab={reorderPrimaryTab}
          onDuplicateTab={duplicateTab}
          onCloseOtherTabs={closeOtherTabs}
          onCloseTabsToRight={closeTabsToRight}
          onReopenClosedTab={handleReopenClosedTab}
          onCopyTabLink={(tab) => {
            if (tab.containerId > 0) copyNodeDirectLink(tab.containerId);
          }}
          onToggleNewTabPicker={() => setNewTabPickerOpen(!newTabPickerOpen())}
          onNewBlankTab={openBlankTab}
          onCloseNewTabPicker={() => setNewTabPickerOpen(false)}
          onSelectNewTabCandidate={(cand) => {
            if (cand.kind === "collection") openCollectionInNewTab(cand.block);
            else if (cand.kind === "node") openNodeInNewTab(cand.node);
            else if (cand.kind === "tab") activateTab(cand.tab.id);
          }}
          onSelectNewTabSplit={(cand) => {
            if (cand.kind === "collection") openCollectionInSplit(cand.block, false);
            else if (cand.kind === "node") openNodeInSplit(cand.node, false);
            else if (cand.kind === "tab") toggleSplitView(cand.tab.id);
          }}
          onOpenBreadcrumb={(crumb, newTab) => {
            if (newTab) openInNewTab({ containerId: crumb.id });
            else openNode(crumb);
          }}
          getBreadcrumbSiblings={(crumb) =>
            nonTemplateNodes().filter(
              (n) => n.parent_id === crumb.parent_id && !isSidebarHidden(n),
            )
          }
          onOpenQuickOpen={() => setPaletteMode("open")}
          rightSidebarOpen={rightSidebarOpen()}
          onToggleRightSidebar={() => setRightSidebarOpen(!rightSidebarOpen())}
          notificationsClient={client}
          notificationsWorkspaceId={workspace()?.id ?? null}
          notificationsConnected={connected()}
          onOpenNotificationNodeId={(nid) => {
            const target = rawNodes().find((n) => n.id === nid);
            if (target) openNode(target);
          }}
          stackedTabs={stackedTabs()}
          onToggleStackedTabs={() => {
            const next = !stackedTabs();
            setStackedTabs(next);
            if (next && splitTabId()) closeSplitPane();
          }}
        />

        {/* MAIN STAGE: Canvas / Split View / Stacked Tabs + Collapsible Right Inspector */}
        <div class="workspace-stage">
        <Show
          when={!stackedTabs()}
          fallback={
            <main class="canvas stacked-tabs-host" aria-label="Stacked tabs workspace">
              <For each={tabs()}>
                {(sTab, idx) => {
                  const info = () => tabDisplayInfo(sTab);
                  const isAct = () => sTab.id === activeTabId();
                  let paneEl: HTMLDivElement | undefined;
                  return (
                    <section
                      ref={(el) => {
                        paneEl = el as HTMLDivElement;
                      }}
                      class={isAct() ? "stacked-tab-pane is-active" : "stacked-tab-pane"}
                      style={{ left: `${idx() * 38}px` }}
                      onPointerDown={() => activateTab(sTab.id)}
                    >
                      <button
                        type="button"
                        class="stacked-tab-spine"
                        title={`Focus "${info().title}"`}
                        onClick={(e) => {
                          e.stopPropagation();
                          activateTab(sTab.id);
                          paneEl?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
                        }}
                      >
                        <span class="stacked-tab-spine-icon">{info().icon}</span>
                        <span class="stacked-tab-spine-title">{info().title}</span>
                      </button>
                      <div class="stacked-tab-content">
                        <PaneContent
                          ctx={paneCtx}
                          tab={() => sTab}
                          split={false}
                          patchTab={(patch) => patchTabById(sTab.id, patch)}
                          openPage={(n) =>
                            patchTabById(sTab.id, {
                              containerId: n.id,
                              containerTab: "page",
                              expandedBlockId: null,
                            })
                          }
                          openCollectionNode={(n, blk, mode) => openNodeFromCollection(n, blk, mode)}
                        />
                      </div>
                    </section>
                  );
                }}
              </For>
            </main>
          }
        >
        <main
          ref={(el) => {
            mainCanvasEl = el;
          }}
          class={
            splitTabId()
              ? splitOrientation() === "horizontal"
                ? "canvas canvas-split-host canvas-split-horizontal"
                : "canvas canvas-split-host"
              : "canvas"
          }
          style={splitTabId() ? `--split-left: ${splitRatio()}%` : undefined}
          onDragOver={(e) => {
            if (!e.dataTransfer?.types?.includes("text/x-trackr-tab")) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            const rect = e.currentTarget.getBoundingClientRect();
            const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
            setTabDropZone(relY > 0.72 ? "bottom" : "right");
          }}
          onDragLeave={(e) => {
            if (isDragLeavingElement(e)) {
              setTabDropZone(null);
            }
          }}
          onDrop={(e) => {
            const zone = tabDropZone();
            setTabDropZone(null);
            const tabId = e.dataTransfer?.getData("text/x-trackr-tab");
            if (!tabId || !zone) return;
            e.preventDefault();
            setSplitOrientation(zone === "bottom" ? "horizontal" : "vertical");
            if (tabId !== activeTabId()) {
              setSplitTabId(tabId);
              setActivePane("split");
            } else {
              toggleSplitView();
            }
          }}
        >
          <Show when={tabDropZone()}>
            {(zone) => (
              <div class={`canvas-tab-drop-overlay is-${zone()}`} aria-hidden="true">
                <span>{zone() === "bottom" ? "⬓ Drop to split horizontally" : "◫ Drop to split side-by-side"}</span>
              </div>
            )}
          </Show>
          <div
            class={
              splitTabId() && activePane() === "primary"
                ? "canvas-primary-pane pane-active"
                : "canvas-primary-pane"
            }
            tabindex={-1}
            style="outline: none"
            onPointerDown={() => setActivePane("primary")}
            onFocusIn={() => setActivePane("primary")}
          >
          <Show when={offlineConflicts().length > 0}>
            <div class="offline-pending-banner is-conflict" role="alert">
              <span style="display: inline-flex; align-items: center; gap: 6px">
                <IconAlertTriangle size={14} /> <strong>{offlineConflicts().length}</strong> offline edit conflict
                {offlineConflicts().length === 1 ? "" : "s"} (server changed while offline)
              </span>
              <button
                type="button"
                class="btn compact primary"
                onClick={() => setResolvingOfflineConflict(offlineConflicts()[0] ?? null)}
              >
                Resolve…
              </button>
            </div>
          </Show>
          <Show when={totalPendingOffline() > 0 && offlineConflicts().length === 0}>
            <div class="offline-pending-banner" role="status">
              <span style="display: inline-flex; align-items: center; gap: 7px">
                <span class={isOnline() && connected() ? "status-dot online" : "status-dot"} />
                <span>
                  {!isOnline() || !connected() ? "Offline · " : ""}
                  <strong>{totalPendingOffline()}</strong> pending change
                  {totalPendingOffline() === 1 ? "" : "s"} waiting to sync
                </span>
              </span>
              <button
                type="button"
                class="btn compact primary"
                disabled={syncingPending()}
                onClick={() => void retryPendingOfflineSync()}
              >
                {syncingPending() ? "Syncing…" : "Sync now"}
              </button>
            </div>
          </Show>
          <Show when={globalError()}>
            {(err) => (
              <div
                class="error-banner"
                role="alert"
                style="margin-bottom: 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px"
              >
                <span>{err()}</span>
                <button
                  type="button"
                  class="icon-btn"
                  title="Dismiss error"
                  aria-label="Dismiss error"
                  onClick={() => setGlobalError("")}
                >
                  ×
                </button>
              </div>
            )}
          </Show>

          <AppMainPane ctx={mainPaneCtx} />
          </div>

          {/* Side-by-Side Split View Secondary Pane */}
          <AppSplitPane ctx={splitPaneCtx} />
        </main>
        </Show>
        <Show when={rightSidebarOpen() && !zenMode()}>
          <Loading fallback={null}>
            <RightSidebar
              open={true}
              tab={rightSidebarTab()}
              width={rightSidebarWidth()}
              currentNode={currentPage() ?? null}
              allNodes={nodes()}
              structuralNodes={structuralNodes()}
              structuralNodesById={structuralNodesById()}
              allBlocks={allBlocks()}
              formsByModel={formsByModel()}
              onChangeTab={setRightSidebarTab}
              onClose={() => setRightSidebarOpen(false)}
              onResizeWidth={setRightSidebarWidth}
              onOpenNode={(n) => openNode(n)}
              onOpenNodeNewTab={(n) => openNodeInNewTab(n)}
              onOpenWikilink={(target, inNewTab) => void openWikilink(target, inNewTab)}
              onJumpToHeading={(heading) => {
                const cur = currentPage();
                if (cur) {
                  setPendingHeadingTarget(null);
                  queueMicrotask(() => setPendingHeadingTarget({ nodeId: cur.id, heading }));
                }
              }}
              onClickTag={(tag) => openTagSearch(tag)}
              onLinkUnlinkedMention={(srcNode, nextBody) => {
                handleQuickBodyChange(srcNode, nextBody);
                showToast(`Linked mention in "${srcNode.title}"`);
              }}
              onLinkOutgoingMentions={(nd, nextBody, count) => {
                handleQuickBodyChange(nd, nextBody);
                showToast(`Linked ${count} outgoing ${count === 1 ? "mention" : "mentions"}`);
              }}
              onLinkRelationItem={(group, item) => {
                const cur = currentPage();
                if (!cur) return;
                const nextVal = appendRelationTarget(item.props[group.fieldName], cur.id);
                void handleQuickPropChange(item, group.fieldName, nextVal);
              }}
              onUnlinkRelationItem={(group, item) => {
                const cur = currentPage();
                if (!cur) return;
                const nextVal = removeRelationTarget(item.props[group.fieldName], cur.id);
                void handleQuickPropChange(item, group.fieldName, nextVal);
              }}
              onCreateRelationItem={async (group, title) => {
                const cur = currentPage();
                if (!cur) return;
                const initProps: Record<string, PropValue> = {
                  ...(group.createExtraProps ?? {}),
                  [group.fieldName]: cur.id,
                };
                await handleQuickCreate({
                  title,
                  parentId: group.createParentId,
                  model: group.sourceModel,
                  props: initProps,
                });
              }}
              onSaveComments={(n, nextJson) => {
                void handleQuickPropChange(n, PAGE_COMMENTS_PROP_KEY, nextJson);
              }}
              askConfirm={askConfirm}
              onToast={showToast}
              onRenameProperty={async (edits, oldKey, newKey, opts) => {
                const label = `Rename property "${oldKey}" → "${newKey}" (${edits.length} ${edits.length === 1 ? "page" : "pages"})`;
                await runHistoryGroup(label, async () => {
                  for (const ed of edits) {
                    await handleQuickPropsChange(ed.node, ed.patch);
                  }
                });
                const skipped = opts?.skippedCount ?? 0;
                const suffix = skipped > 0 ? ` (${skipped} colliding skipped)` : "";
                showToast(
                  `Renamed property "${oldKey}" → "${newKey}" on ${edits.length} ${edits.length === 1 ? "page" : "pages"}${suffix}`,
                  true,
                  4500,
                );
              }}
              onOpenFullGraph={(n) => openGraphView(n?.id ?? null)}
              onLoadAiProviders={async () => {
                const ws = workspace();
                if (!ws) return { default_connection: "", connections: [], packs: [] };
                return await client().listAiProviders(ws.id);
              }}
              onAskVault={async (input) => {
                const ws = workspace();
                if (!ws) return { ok: false, answer: "", text: "", model: "", connection: "", provider: "", error: "No workspace selected", citations: [] };
                return await client().aiAskVault(ws.id, input);
              }}
              onInsertAiAnswer={(md) => {
                const cur = currentPage();
                if (!cur) return;
                void (async () => {
                  let target = cur;
                  if (target.body_omitted) {
                    const hydrated = await hydrateNodeBody(target.id);
                    if (!hydrated || hydrated.body_omitted) {
                      showToast("Could not load full note body — insert cancelled");
                      return;
                    }
                    target = hydrated;
                  }
                  const sep = target.body_md.trim().length > 0 ? "\n\n" : "";
                  handleQuickBodyChange(target, `${target.body_md}${sep}${md}`);
                  showToast("Inserted AI answer into note");
                })();
              }}
              onCreateNoteFromAi={async (title, md) => {
                const cur = currentPage();
                await handleQuickCreate({
                  title,
                  parentId: cur?.parent_id ?? undefined,
                  body_md: md,
                });
                showToast(`Created note "${title}"`);
              }}
              onOpenAiSettings={openAiSettingsHub}
            />
          </Loading>
        </Show>
        </div>
        <Show when={!zenMode()}>
          <StatusBar
            currentNode={currentPage() ?? null}
            allNodes={nodes()}
            formsByModel={formsByModel()}
            rightSidebarOpen={rightSidebarOpen()}
            rightSidebarTab={rightSidebarTab()}
            onToggleBacklinks={() => {
              if (rightSidebarOpen() && rightSidebarTab() === "backlinks") {
                setRightSidebarOpen(false);
              } else {
                setRightSidebarTab("backlinks");
                setRightSidebarOpen(true);
              }
            }}
            readableLineLength={readableLineLength()}
            onToggleReadableLineLength={() => {
              const next = !readableLineLength();
              toggleReadableLineLength();
              showToast(next ? "Readable line length on" : "Full width on");
            }}
            vimMode={effectiveVimMode()}
          />
        </Show>
      </div>

      <MobileNavBar
        drawerOpen={!sidebarCollapsed()}
        connected={connected()}
        isOnline={isOnline()}
        pendingOfflineCount={offlineQueue().length + pendingOfflineEditCount()}
        vaultName={workspace()?.name ?? "Vault"}
        onToggleDrawer={() => setSidebarCollapsed(!sidebarCollapsed())}
        onOpenSearch={() => {
          if (!sidebarCollapsed()) setSidebarCollapsed(true);
          setPaletteMode("open");
        }}
        onOpenCapture={() => {
          if (!sidebarCollapsed()) setSidebarCollapsed(true);
          setNewItemOpen(true);
        }}
        onOpenVault={() => {
          if (sidebarCollapsed()) {
            setSidebarCollapsed(false);
            setVaultOpen(true);
          } else {
            setVaultOpen(!vaultOpen());
          }
        }}
        onFlushOffline={() => void flushOfflineCaptures()}
      />

      <Show when={updateAvailableLabel()}>
        {(msg) => (
          <div class="app-update-banner" role="status">
            <span>✦ {msg()}</span>
            <div class="row" style="gap: 6px">
              <button type="button" class="btn primary compact" onClick={() => void reloadFreshApp()}>
                Reload
              </button>
              <button
                type="button"
                class="icon-btn"
                title="Dismiss"
                onClick={() => setUpdateDismissed(true)}
              >
                ×
              </button>
            </div>
          </div>
        )}
      </Show>

      <Show when={resolvingOfflineConflict()}>
        {(conflict) => (
          <Loading>
            <OfflineConflictModal
              conflict={toOfflineConflictInfo(conflict())}
              askConfirm={askConfirm}
              onKeepOriginal={() => void resolveOfflineConflict(conflict(), "keep_server")}
              onUseCopy={() => void resolveOfflineConflict(conflict(), "use_local")}
              onMergeBoth={(_orig, _copy, mergedBody) =>
                void resolveOfflineConflict(conflict(), "merge", mergedBody)
              }
              onApplyResolved={(_orig, _copy, resolved) =>
                void resolveOfflineConflict(conflict(), "merge", resolved.body_md, resolved)
              }
              onOpenOther={() => {
                setResolvingOfflineConflict(null);
                openNode(conflict().serverNode);
              }}
              onClose={() => setResolvingOfflineConflict(null)}
            />
          </Loading>
        )}
      </Show>

      <Show when={zenMode()}>
        <button
          type="button"
          class="zen-exit-pill"
          title={`Exit Focus / Zen Mode (${hotkeyHint("zenMode")})`}
          onClick={() => {
            setZenMode(false);
            showToast("Focus Mode off");
          }}
        >
          <span>Exit Focus</span>
          <span class="zen-exit-kbd">{hotkeyHint("zenMode")}</span>
        </button>
      </Show>

      <Show when={modalsMounted() || hasAnyModalOpen()}>
        <Loading fallback={null}>
          <AppModals
            ctx={modalsCtx}
            initialInsertTemplate={pendingInsertTemplate()}
            onConsumeInitialInsertTemplate={() => setPendingInsertTemplate(null)}
          />
        </Loading>
      </Show>
      <Show when={hoverPreviewReady() && !touchOnly()}>
        <Loading fallback={null}>
          <PageHoverPreview
            nodes={nodes}
            nodesById={nodesById}
            activePageId={() => currentPage()?.id ?? null}
            onOpenNode={openNode}
            onOpenNodeNewTab={openNodeInNewTab}
            onOpenNodeInSplit={openNodeInSplit}
            onOpenWikilink={(target, inNewTab) => void openWikilink(target, inNewTab)}
            onHydrateNode={(nodeId) => hydrateNodeBody(nodeId)}
            onQuickBodyChange={handleQuickBodyChange}
          />
        </Loading>
      </Show>
    </div>
    </Show>
  );
}
