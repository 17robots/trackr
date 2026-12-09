import { createEffect, createMemo, createSignal, lazy, Loading, onSettled, Show } from "solid-js";
import {
  BUILTIN_PAGE_TEMPLATES,
  collectionTemplateBlockId,
  encodeFlatDcf,
  isCanvasBlock,
  isPageTemplateNode,
  isTemplateNode,
  isTrashedNode,
  parseFlatDcf,
  parseTemplateBlock,
  resolveCollectionNodes,
  resolveBlobUrl,
  resolveModelsForScope,
  TrackrClient,
  type CollectionFieldSpec,
  type ContainerBlock,
  type ContainerTemplate,
  type Model,
  type ModelForm,
  type PageTemplate,
  type SavedBaseView,
  type TrackrNode,
  type VaultConnection,
  type Workspace,
} from "./api";
import { createAutomationActions } from "./app/automationActions";
import type { Automation } from "./automations/model";
import type { PaletteMode } from "./CommandPalette";
import type { ContainerSettingsTab } from "./ContainerSettingsView";
import { createAppKeyHandler } from "./app/keyboard";
import { createCreationActions } from "./app/creation";
import { createDocBlockActions } from "./app/docBlocks";
import { createQuickCaptureActions } from "./app/quickCapture";
import { createNodeMoveActions } from "./app/nodeMoves";
import { createDeletionActions } from "./app/deletion";
import { createCollectionFieldActions } from "./app/collectionFields";
import { createModalSubmitActions } from "./app/modalSubmits";
import { createBlockCommitActions } from "./app/blockCommits";
import { createNodeEditActions } from "./app/nodeEdits";
import { createReportActions } from "./app/reportActions";
import { createVaultConnectionActions } from "./app/vaultConnection";
import { createNavigationActions } from "./app/navigation";
import { createContainerTemplateActions } from "./app/containerTemplates";
import { createPageProps } from "./app/pageProps";
import { createPageBodyActions } from "./app/pageBodies";
import { createWorkspaceSettingsActions } from "./app/workspaceSettings";
import { createModelActions } from "./app/modelActions";
import { createAttachmentActions } from "./app/attachments";
import { createAutomationViews } from "./app/automationViews";
import { AppModals, type AppModalsCtx } from "./AppModals";
import { AppMainPane, type AppMainPaneCtx } from "./AppMainPane";
import { AppSplitPane, type AppSplitPaneCtx } from "./AppSplitPane";
import type {
  AddBlockKind,
  AutoModalState,
  ContainerModalState,
  CreateModalState,
  HistoryEntry,
  ModelModalState,
  MoveParentTarget,
  PeekState,
} from "./app/modalState";
import { writeClipboardText } from "./clipboardText";
import { isCollectionPage, isStandaloneHub } from "./pageView";

const AutomationFormView = lazy(() => import("./AutomationsView"), { export: "AutomationFormView" });
import { isReportBlock, type ContainerReportDef, type ImportedEntry } from "./reports";
import { reconcileBlocksById, reconcileNodesById, shallowArrayEqual } from "./reactive";
import { Sidebar } from "./Sidebar";
import { TabBar, type SaveStatus } from "./TabBar";
import { buildNodeHash, parseNodeIdFromHash } from "./paletteHelpers";
import { createNodeClipboardActions } from "./app/nodeClipboard";
import { createNodeDropActions } from "./app/nodeDrops";
import { createTemplateActions } from "./app/templateActions";
import { createTabManager } from "./app/useTabManager";
import {
  collectionBadgeLabelForNode as resolveCollectionBadgeLabel,
  collectionDefaultFullWidthForNode as resolveCollectionDefaultFullWidth,
  collectionDefaultSurfaceForNode as resolveCollectionDefaultSurface,
  collectionFieldsForNode as resolveCollectionFields,
  effectiveFullWidthForNode as resolveEffectiveFullWidth,
  isLayoutSurfaceForNode,
  owningCollectionsForNode as resolveOwningCollections,
  siblingsForNode as resolveSiblingsForNode,
} from "./app/nodeInheritance";
import {
  buildTabPickerCandidates,
  computeTabDisplayInfo,
  isSidebarContainer,
  nodeIconOf,
  sortNodesBySidebarOrder,
  type NodesUpdate,
  type PickerCandidate,
} from "./app/workspaceHelpers";
import { isTypingTarget, kbdFocusedBlockEl } from "./shortcuts";
import { todayIso } from "./dates";
import { createSyncStatus, syncPillState } from "./syncStatus";
import {
  applyScale,
  applyTheme,
  defaultVaultUrl,
  loadLastSession,
  loadSavedScale,
  loadSavedSidebarCollapsed,
  loadSavedTheme,
  loadSavedVaults,
  normalizeVaultUrl,
  pageVaultPrefix,
  parseFormHash,
  SIDEBAR_STORAGE_KEY,
  type ScaleId,
  type ThemeId,
  type WorkspaceTab,
} from "./workspacePrefs";

export function App() {
  // Standalone Shareable Intake Form route (#form=<automationId>)
  const [intakeFormId, setIntakeFormId] = createSignal<number | null>(parseFormHash());
  function onHashChange() {
    setIntakeFormId(parseFormHash());
  }
  onSettled(() => {
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  });

  function openIntakeForm(a: Automation) {
    window.location.hash = `#form=${a.id}`;
    setIntakeFormId(a.id);
  }

  function closeIntakeForm() {
    if (window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    setIntakeFormId(null);
  }

  // Sidebar collapse (Notion/Obsidian-style, persisted, Cmd+\), Theme & Display Scale
  const [sidebarCollapsed, setSidebarCollapsedRaw] = createSignal(loadSavedSidebarCollapsed());
  function setSidebarCollapsed(next: boolean) {
    setSidebarCollapsedRaw(next);
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
    } catch {
      // ignore
    }
  }
  const initialTheme = loadSavedTheme();
  const [theme, setTheme] = createSignal<ThemeId>(initialTheme);
  applyTheme(initialTheme);

  const initialScale = loadSavedScale();
  const [scale, setScale] = createSignal<ScaleId>(initialScale);
  applyScale(initialScale);

  function selectTheme(next: ThemeId) {
    setTheme(next);
    applyTheme(next);
  }

  function selectScale(next: ScaleId) {
    setScale(next);
    applyScale(next);
  }

  // Vault / server connections (bottom of sidebar) + restore last accessed vault/workspace/container
  const initialVaults = loadSavedVaults();
  const initialSession = loadLastSession();
  // A page opened at a vault's own address (/v/NAME on a server hosting
  // several vaults) opens that vault, whatever was open last.
  const pageVault = pageVaultPrefix() ? defaultVaultUrl() : "";
  if (pageVault && !initialVaults.some((v) => normalizeVaultUrl(v.url) === normalizeVaultUrl(pageVault))) {
    initialVaults.push({ label: pageVaultPrefix().slice(3), url: pageVault });
  }
  const initialUrl =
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
  const [vaultOpen, setVaultOpen] = createSignal(false);
  const [appSettingsOpen, setAppSettingsOpen] = createSignal(false);
  const [appSettingsSection, setAppSettingsSection] = createSignal<"general" | "vaults">("general");
  const [serverWorkspaces, setServerWorkspaces] = createSignal<Workspace[]>([]);

  // Workspace data (allBlocks cached across workspace for 0ms container switching & linked collections!)
  const [workspace, setWorkspace] = createSignal<Workspace | null>(null);
  const [models, setModels] = createSignal<Model[]>([]);
  const [formsByModelId, setFormsByModelId] = createSignal<Record<number, ModelForm>>({});
  const formsByModel = createMemo<Record<string, ModelForm>>(() => {
    const out: Record<string, ModelForm> = {};
    const byId = formsByModelId();
    // Global models first, then scoped fallbacks if no global shares the name
    for (const m of models()) {
      if ((m.scope_node_id ?? null) === null && byId[m.id]) {
        out[m.name] = byId[m.id];
      }
    }
    for (const m of models()) {
      if (!out[m.name] && byId[m.id]) {
        out[m.name] = byId[m.id];
      }
    }
    return out;
  });
  const [allBlocks, setAllBlocks] = createSignal<ContainerBlock[]>([]);
  const [blocksLoaded, setBlocksLoaded] = createSignal(false);
  const [rawNodes, setRawNodes] = createSignal<TrackrNode[]>([]);

  // Only hide stale internal collection-template utility nodes whose owning collection block was deleted.
  // Regular pages/items are NEVER hidden as "orphaned" under the unified node model.
  const activeBlockIdSet = createMemo(() => new Set(allBlocks().map((b) => b.id)));

  function isOrphanedNode(n: TrackrNode): boolean {
    if (!blocksLoaded()) return false;
    const tplBlkId = collectionTemplateBlockId(n);
    if (tplBlkId !== null) {
      return !activeBlockIdSet().has(tplBlkId);
    }
    return false;
  }

  const nodes = createMemo(() =>
    rawNodes().filter((n) => !isTrashedNode(n) && !isOrphanedNode(n)),
  );
  const {
    addExtraFieldToBlock,
    upsertCollectionField,
    renameExtraFieldOnBlock,
    deleteExtraFieldOnBlock,
  } = createCollectionFieldActions({
    allBlocks, workspace, nodes, setNodes, client, showToast,
    commitBlock: (b, recordHistory) => commitBlock(b, recordHistory),
  });

  const nodesById = createMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (const n of nodes()) m.set(n.id, n);
    return m;
  });
  function modelsForScope(scopeNodeId: number | null): Model[] {
    return resolveModelsForScope(models(), scopeNodeId, nodesById());
  }
  function formsForScope(scopeNodeId: number | null): Record<string, ModelForm> {
    const resolved = modelsForScope(scopeNodeId);
    const byId = formsByModelId();
    const fallback = formsByModel();
    const out: Record<string, ModelForm> = {};
    for (const m of resolved) {
      const f = byId[m.id] ?? fallback[m.name];
      if (f) out[m.name] = f;
    }
    return out;
  }
  const allContainers = createMemo(
    () => nodes().filter((n) => isSidebarContainer(n)),
    { equals: shallowArrayEqual },
  );
  const nonTemplateNodes = createMemo(
    () => nodes().filter((n) => !isTemplateNode(n)),
    { equals: shallowArrayEqual },
  );
  const allDocs = createMemo(
    () => nodes().filter((n) => !isStandaloneHub(n) && !isTemplateNode(n)),
    { equals: shallowArrayEqual },
  );
  const orphanedNodesList = createMemo(() =>
    rawNodes().filter((n) => !isTrashedNode(n) && isOrphanedNode(n)),
  );
  const trashedNodes = createMemo(() =>
    rawNodes()
      .filter((n) => isTrashedNode(n))
      .sort((a, b) =>
        String(b.props?._trashed_at || b.updated_at).localeCompare(
          String(a.props?._trashed_at || a.updated_at),
        ),
      ),
  );
  // Replaces the active (visible) nodes, keeping trashed and orphaned ones.
  // Pass an updater to build on the latest pending list: writes made earlier in
  // the same tick are not visible through nodes() until the next flush.
  function setNodes(next: NodesUpdate) {
    setRawNodes((prevRaw) => {
      const hidden = (n: TrackrNode) => isTrashedNode(n) || isOrphanedNode(n);
      const nextActive = typeof next === "function" ? next(prevRaw.filter((n) => !hidden(n))) : next;
      const nextIds = new Set(nextActive.map((n) => n.id));
      const preserved = prevRaw.filter((n) => !nextIds.has(n.id) && hidden(n));
      return [...nextActive, ...preserved];
    });
  }
  const [trashOpen, setTrashOpen] = createSignal(false);
  const [globalError, setGlobalError] = createSignal("");

  // Obsidian-style Workspace Tabs & Split View Manager (extracted to src/app/useTabManager.ts)
  const {
    tabs,
    setTabs,
    activeTabId,
    setActiveTabId,
    splitTabId,
    setSplitTabId,
    splitRatio,
    setSplitRatio,
    splitResizing,
    activePane,
    setActivePane,
    newTabPickerOpen,
    setNewTabPickerOpen,
    splitPickerOpen,
    setSplitPickerOpen,
    activeTab,
    activeContainerId,
    containerTab,
    expandedBlockId,
    openNodeId,
    browseBaseModel,
    primaryTabs,
    focusedTab,
    patchTabById,
    patchActiveTab,
    patchFocusedPaneTab,
    setActiveContainerId,
    setContainerTab,
    setExpandedBlockId,
    setOpenNodeId,
    setBrowseBaseModel,
    activateTab,
    openInNewTab,
    openBlankTab,
    openTargetInSplit,
    closeSplitPane,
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
  } = createTabManager({
    getFallbackContainerId: () => rootContainers()[0]?.id ?? 0,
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
    handleQuickCaptureSubmit,
    handleSaveTemplateFromQuickCapture,
  } = createQuickCaptureActions({
    activeContainerId, nodesById, nodes, allBlocks, formsByModel, workspace, client, setNodes,
    showToast, setGlobalError, setAllBlocks,
    recordRecent: (id) => recordRecent(id),
    openNode: (n) => openNode(n),
  });


  // Quiet save-status pill state (driven by TrackrClient.onMutation + connected state)
  const [saveStatusRaw, setSaveStatusRaw] = createSignal<SaveStatus>("idle");
  const effectiveSaveStatus = (): SaveStatus => (!connected() ? "offline" : saveStatusRaw());
  const syncStatus = createSyncStatus(activeUrl);

  function handleReopenClosedTab() {
    if (reopenClosedTab()) {
      showToast("Reopened closed tab");
    }
  }

  function copyNodeDirectLink(nodeId: number) {
    const target = nodesById().get(nodeId);
    const url = `${window.location.origin}${window.location.pathname}${buildNodeHash(nodeId)}`;
    void writeClipboardText(url).then((ok) => {
      if (!ok) {
        showToast("Couldn't copy the link: the browser blocked clipboard access");
        return;
      }
      showToast(target ? `Copied link to "${target.title}"` : "Copied page link");
    });
  }

  // Sync browser/PWA document title and URL hash (#node/<id>) with the active page/hub
  let suppressHashPush = false;
  createEffect(
    () => {
      const ws = workspace();
      const ft = focusedTab();
      if (!ws || !connected()) return { title: "Trackr", nodeId: null as number | null };
      if (!ft || ft.containerTab === "empty") {
        return { title: `New Tab — ${ws.name}`, nodeId: null as number | null };
      }
      if (ft.containerTab === "graph") {
        return { title: `Knowledge Graph — ${ws.name}`, nodeId: null as number | null };
      }
      if (ft.containerTab === "health") {
        return { title: `Vault Health — ${ws.name}`, nodeId: null as number | null };
      }
      const nid = ft.openNodeId ?? (ft.containerId > 0 ? ft.containerId : null);
      const node = nid !== null ? nodesById().get(nid) : undefined;
      return {
        title: node ? `${node.title} — ${ws.name}` : `${ws.name} — Trackr`,
        nodeId: node ? node.id : null,
      };
    },
    ({ title, nodeId }) => {
      if (typeof document !== "undefined") {
        document.title = title;
      }
      if (typeof window !== "undefined" && nodeId !== null && !suppressHashPush) {
        const desiredHash = buildNodeHash(nodeId);
        if (window.location.hash !== desiredHash) {
          if (!window.location.hash) {
            window.history.replaceState({ nodeId }, "", desiredHash);
          } else {
            window.history.pushState({ nodeId }, "", desiredHash);
          }
        }
      }
    },
  );

  // Favorites / Pinned, Recent visits, Sidebar order & inline rename / DnD, Quick Capture
  const loadJsonIds = (key: string): number[] => {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter((x): x is number => typeof x === "number") : [];
    } catch {
      return [];
    }
  };
  const [pinnedIds, setPinnedIdsRaw] = createSignal<number[]>(loadJsonIds("trackr.pinned.v1"));
  const [recentIds, setRecentIdsRaw] = createSignal<number[]>(loadJsonIds("trackr.recent.v1"));
  const [sidebarOrder, setSidebarOrderRaw] = createSignal<number[]>(
    loadJsonIds("trackr.sidebarOrder.v1"),
  );
  const [sidebarRenameId, setSidebarRenameId] = createSignal<number | null>(null);
  const [sidebarRenameDraft, setSidebarRenameDraft] = createSignal("");
  const [quickCaptureOpen, setQuickCaptureOpen] = createSignal(false);
  const [moveNodeTarget, setMoveNodeTarget] = createSignal<TrackrNode | null>(null);
  const [moveParentTarget, setMoveParentTarget] = createSignal<MoveParentTarget | null>(null);
  const [slashMenuTrigger, setSlashMenuTrigger] = createSignal(0);
  const [defaultPageTemplateId, setDefaultPageTemplateIdRaw] = createSignal<string>(
    (() => {
      try {
        return localStorage.getItem("trackr.defaultPageTemplate.v1") || "";
      } catch {
        return "";
      }
    })(),
  );
  const {
    persistWorkspaceSettings, setDefaultPageTemplate, isPinned, togglePin, recordRecent,
    dismissRecent, pruneNodeIdsFromHistory,
  } = createWorkspaceSettingsActions({
    workspace, setWorkspace, client, setDefaultPageTemplateIdRaw, showToast, pinnedIds,
    setPinnedIdsRaw, recentIds, setRecentIdsRaw,
    pageTemplates: () => pageTemplates(),
  });

  const dueTodayNodes = createMemo(
    (): TrackrNode[] => {
      const today = todayIso();
      return nodes().filter((n) => {
        if (isStandaloneHub(n)) return false;
        if (n.props._collection_template || n.props._page_template) return false;
        for (const [k, v] of Object.entries(n.props)) {
          if (k.startsWith("_")) continue;
          if (typeof v === "string" && v.slice(0, 10) === today) return true;
        }
        return false;
      });
    },
    { equals: shallowArrayEqual },
  );

  async function openDailyNote() {
    const ws = workspace();
    if (!ws) return;
    const today = todayIso();
    const existingNote = nodes().find(
      (n) => !isStandaloneHub(n) && n.title.trim() === today,
    );
    if (existingNote) {
      openNode(existingNote);
      showToast(`Opened Daily Note · ${today}`);
      return;
    }
    try {
      let dailyContainer = nodes().find(
        (n) =>
          isStandaloneHub(n) &&
          (n.title.toLowerCase() === "daily notes" || n.title.toLowerCase() === "journal"),
      );
      if (!dailyContainer) {
        const created = await client().createNode(ws.id, {
          title: "Daily Notes",
          kind: "container",
          parent_id: null,
          body_md: "",
          models: [],
          props: { icon: "◷" },
        });
        dailyContainer = created;
        setNodes((prev) => [...prev, created]);
      }
      const weekday = new Date().toLocaleDateString(undefined, {
        weekday: "long",
        month: "long",
        day: "numeric",
      });
      const created = await client().createNode(ws.id, {
        title: today,
        kind: "doc",
        parent_id: dailyContainer.id,
        body_md: `# ${weekday}\n\n## Focus\n- [ ] \n\n## Notes\n`,
        models: [],
        props: { date: today },
      });
      const nextY = allBlocks()
        .filter((b) => b.container_id === dailyContainer!.id)
        .reduce((acc, b) => Math.max(acc, b.y + 1), 0);
      const dailyBlk = await client().upsertBlock(ws.id, dailyContainer.id, {
        kind: "doc",
        config_dcf: encodeFlatDcf({ title: today, node_id: String(created.id) }),
        x: 0,
        y: nextY,
        w: 12,
        h: 2,
      });
      setAllBlocks((prev) => [...prev, dailyBlk]);
      setNodes((prev) => [...prev, created]);
      openNode(created);
      showToast(`Created Daily Note · ${today}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  function collectionBadgeLabelForNode(node: TrackrNode): string {
    return resolveCollectionBadgeLabel(node, allBlocks());
  }

  const [extractDockHover, setExtractDockHover] = createSignal<string | null>(null);


  function handleAddCollectionPropertyFromPage(node: TrackrNode, spec: CollectionFieldSpec) {
    const colBlock = owningCollectionsForNode(node)[0];
    if (colBlock) {
      void upsertCollectionField(colBlock, spec);
      showToast(`Added property "${spec.name}"`);
    }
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

  function sortBySidebarOrder(list: TrackrNode[]): TrackrNode[] {
    return sortNodesBySidebarOrder(list, sidebarOrder());
  }

  function ownedLocalItemsForBlock(block: ContainerBlock): TrackrNode[] {
    if (block.kind !== "collection") return [];
    const cfg = parseFlatDcf(block.config_dcf);
    const scope = cfg.scope || "local";
    const explicitContainers = (cfg.source_containers || "").trim();
    if (scope !== "local" || explicitContainers.length > 0) return [];
    return resolveCollectionNodes(block, nodes(), allBlocks()).filter(
      (n) => n.parent_id === block.container_id,
    );
  }

  function tabDisplayInfo(t: WorkspaceTab): { icon: string; title: string } {
    return computeTabDisplayInfo(t, nodes(), allBlocks());
  }

  const blocks = createMemo(() => {
    const cid = activeContainerId();
    return cid !== null
      ? allBlocks().filter((b) => b.container_id === cid && isCanvasBlock(b))
      : [];
  });
  const autoActions = createAutomationActions({
    client,
    workspace,
    allBlocks,
    setAllBlocks,
    showToast: (msg) => showToast(msg),
    setGlobalError,
    markLocalMutation: () => markLocalMutation(),
    afterRun: () => void reloadWorkspaceData(),
    fileUrl: (url) => resolveBlobUrl(activeUrl(), url),
  });
  const automations = autoActions.automations;
  const triggerAutomationById = (id: number) => autoActions.runById(id);

  const templates = createMemo((): ContainerTemplate[] =>
    allBlocks()
      .map(parseTemplateBlock)
      .filter((t): t is ContainerTemplate => t !== null),
  );

  function isLayoutSurface(n: TrackrNode, sourceBlockId?: number): boolean {
    return isLayoutSurfaceForNode(n, allBlocks(), sourceBlockId);
  }

  function canvasBlocksForNode(nodeId: number): ContainerBlock[] {
    return allBlocks().filter((b) => b.container_id === nodeId && isCanvasBlock(b));
  }

  const activeLayoutHostNode = createMemo<TrackrNode | null>(() => {
    const oid = openNodeId();
    if (oid !== null) {
      const opened = nodesById().get(oid) ?? null;
      if (opened && isLayoutSurface(opened)) return opened;
    }
    const cid = activeContainerId();
    return cid !== null ? (nodesById().get(cid) ?? null) : null;
  });

  const [nodeSettingsId, setNodeSettingsId] = createSignal<number | null>(null);
  let lastSettingsNavKey = `${activeContainerId() ?? ""}:${openNodeId() ?? ""}`;
  createEffect(
    () => `${activeContainerId() ?? ""}:${openNodeId() ?? ""}`,
    (key) => {
      if (key === lastSettingsNavKey) return;
      lastSettingsNavKey = key;
      // Settings opened for the page being navigated to stay open.
      if (nodeSettingsId() !== (openNodeId() ?? activeContainerId())) setNodeSettingsId(null);
    },
  );
  const settingsHostNode = createMemo<TrackrNode | null>(() => {
    const nsid = nodeSettingsId();
    if (nsid !== null) return nodesById().get(nsid) ?? null;
    const cid = activeContainerId();
    return cid !== null ? (nodesById().get(cid) ?? null) : null;
  });

  function workflowCountForNode(nodeId: number): number {
    let count = 0;
    for (const m of models()) {
      if ((m.scope_node_id ?? null) === nodeId) count += 1;
    }
    for (const b of allBlocks()) {
      if (
        b.container_id === nodeId &&
        (isReportBlock(b) || b.kind === "automation")
      ) {
        count += 1;
      }
    }
    return count;
  }

  const [settingsSection, setSettingsSection] = createSignal<ContainerSettingsTab>("general");

  const [autoModal, setAutoModal] = createSignal<AutoModalState | null>(null);
  const runAutoPrompt = autoActions.runPrompt;
  const setRunAutoPrompt = autoActions.setRunPrompt;
  /** A report to open in the Studio once Container Settings → Reports shows. */
  const [studioRequest, setStudioRequest] = createSignal<number | "new" | null>(null);
  const [runReportModal, setRunReportModal] = createSignal<{
    output: ContainerReportDef;
    container: TrackrNode;
  } | null>(null);
  const [editLayout, setEditLayout] = createSignal(true);
  const [globalBaseViews, setGlobalBaseViews] = createSignal<
    Record<string, { views: SavedBaseView[]; activeId: string }>
  >({});
  const [expanded, setExpanded] = createSignal<Record<number, boolean>>({});

  // Quick Open (⌘K) & Command Palette (⌘⇧P) & Keyboard Shortcuts (?)
  const [paletteMode, setPaletteMode] = createSignal<PaletteMode | null>(null);
  const [paletteInitialQuery, setPaletteInitialQuery] = createSignal("");
  const [pendingHeadingTarget, setPendingHeadingTarget] = createSignal<{
    nodeId: number;
    heading: string;
  } | null>(null);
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
  const [vimMode, setVimMode] = createSignal(
    (() => {
      try {
        return localStorage.getItem("trackr_vim_mode") === "1";
      } catch {
        return false;
      }
    })(),
  );
  const setVimModeEnabled = (next: boolean) => {
    const changed = next !== vimMode();
    setVimMode(next);
    try {
      localStorage.setItem("trackr_vim_mode", next ? "1" : "0");
    } catch {
      // ignore
    }
    persistWorkspaceSettings({ vimMode: next });
    if (changed) {
      showToast(next ? "Vim mode enabled globally (:w to save)" : "Vim mode disabled");
    }
  };
  const toggleVimMode = () => setVimModeEnabled(!vimMode());
  const [shortcutsOpen, setShortcutsOpen] = createSignal(false);

  // Modals & Grid focus state
  const [editBlockModal, setEditBlockModal] = createSignal<ContainerBlock | null>(null);
  const [addBlockKind, setAddBlockKind] = createSignal<AddBlockKind | null>(null);
  const [addBlockTargetSectionId, setAddBlockTargetSectionId] = createSignal<number | null>(null);
  // The node the Add Block modal adds to; null means the active layout host.
  const [addBlockHostId, setAddBlockHostId] = createSignal<number | null>(null);
  function openAddBlock(
    kind: AddBlockKind,
    opts: { hostId?: number; sectionId?: number | null } = {},
  ) {
    setAddBlockHostId(opts.hostId ?? null);
    setAddBlockTargetSectionId(opts.sectionId ?? null);
    setAddBlockKind(kind);
  }
  const [containerModal, setContainerModal] = createSignal<ContainerModalState | null>(null);
  const [createModal, setCreateModal] = createSignal<CreateModalState | null>(null);
  const [modelModal, setModelModal] = createSignal<ModelModalState | null>(null);
  const [peekState, setPeekState] = createSignal<PeekState | null>(null);

  let peekReturnFocusEl: HTMLElement | null = null;
  let lastPeekFocusState: readonly [number | null, number | null] = [null, openNodeId()];
  createEffect(
    () => [peekState()?.nodeId ?? null, openNodeId()] as const,
    ([peekId, openId]) => {
      const [prevPeekId, prevOpenId] = lastPeekFocusState;
      if (peekId === prevPeekId && openId === prevOpenId) return;
      lastPeekFocusState = [peekId, openId];
      const closedPeek = prevPeekId !== null && peekId === null;
      const closedPage = prevOpenId !== null && openId === null;
      if (closedPeek && openId === null) {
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
      if (closedPeek || closedPage) {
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
  const [spaceMenu, setSpaceMenu] = createSignal<{
    container: TrackrNode;
    left: number;
    top: number;
  } | null>(null);
  const [modalError, setModalError] = createSignal("");

  // Undo / Redo history + subtle toast feedback
  const [undoStack, setUndoStack] = createSignal<HistoryEntry[]>([]);
  const [redoStack, setRedoStack] = createSignal<HistoryEntry[]>([]);
  const [toastMsg, setToastMsg] = createSignal("");
  const [toastCanUndo, setToastCanUndo] = createSignal(false);
  let toastTimer: number | undefined;

  const [confirmDialog, setConfirmDialog] = createSignal<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    resolve: (ok: boolean) => void;
  } | null>(null);

  function askConfirm(opts: {
    title: string;
    message: string;
    confirmLabel?: string;
    danger?: boolean;
  }): Promise<boolean> {
    return new Promise((resolve) => {
      setConfirmDialog({
        title: opts.title,
        message: opts.message,
        confirmLabel: opts.confirmLabel ?? "Confirm",
        danger: opts.danger,
        resolve,
      });
    });
  }

  function showToast(msg: string, canUndo?: boolean) {
    const offerUndo =
      canUndo ?? (/⌘Z|undo/i.test(msg) && !/^Undid:/i.test(msg) && undoStack().length > 0);
    setToastMsg(msg);
    setToastCanUndo(offerUndo);
    if (toastTimer !== undefined) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(
      () => {
        setToastMsg("");
        setToastCanUndo(false);
      },
      offerUndo ? 4200 : 2400,
    );
  }

  function pushHistory(entry: HistoryEntry) {
    setUndoStack((prev) => [...prev.slice(-39), entry]);
    setRedoStack([]);
  }

  async function performUndo() {
    const stack = undoStack();
    if (stack.length === 0) return;
    const entry = stack[stack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    try {
      await entry.undo();
      setRedoStack((prev) => [...prev.slice(-39), entry]);
      showToast(`Undid: ${entry.label}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function performRedo() {
    const stack = redoStack();
    if (stack.length === 0) return;
    const entry = stack[stack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    try {
      await entry.redo();
      setUndoStack((prev) => [...prev.slice(-39), entry]);
      showToast(`Redid: ${entry.label}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  let cachedClient = new TrackrClient(activeUrl());
  let lastSyncedEventSeq = 0;
  let eventCursorReady = false;
  let lastLocalMutationAt = 0;
  function markLocalMutation() {
    lastLocalMutationAt = Date.now();
  }
  async function drainEventCursor(c: TrackrClient, wsId: number, startSeq: number): Promise<number> {
    let seq = startSeq;
    for (let page = 0; page < 200; page += 1) {
      const evRes = await c.listEvents(wsId, seq, 500);
      const evs = evRes.events ?? [];
      if (evs.length === 0) break;
      const last = evs[evs.length - 1].seq;
      if (last <= seq) break;
      seq = last;
      if (evs.length < 500) break;
    }
    return seq;
  }
  function client() {
    const u = activeUrl().replace(/\/+$/, "");
    if (cachedClient.baseUrl !== u) cachedClient = new TrackrClient(u);
    return cachedClient;
  }

  const {
    handleUploadFile, handleListAttachments, handleDeleteAttachment,
  } = createAttachmentActions({
    workspace, showToast, markLocalMutation, client,
  });

  const docBlocksByContainerId = createMemo(() => {
    const grouped = new Map<number, ContainerBlock[]>();
    for (const b of allBlocks()) {
      if (
        b.kind !== "collection" &&
        b.kind !== "hoist" &&
        b.kind !== "container" &&
        b.kind !== "node" &&
        b.kind !== "embed" &&
        b.kind !== "doc" &&
        b.kind !== "section" &&
        b.kind !== "columns" &&
        b.kind !== "button"
      ) {
        continue;
      }
      let list = grouped.get(b.container_id);
      if (!list) {
        list = [];
        grouped.set(b.container_id, list);
      }
      list.push(b);
    }
    return grouped;
  });

  const EMPTY_DOC_BLOCKS: ContainerBlock[] = [];
  function docBlocksForNode(nodeId: number): ContainerBlock[] {
    return docBlocksByContainerId().get(nodeId) ?? EMPTY_DOC_BLOCKS;
  }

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
        containerModal() ||
        createModal() ||
        modelModal() ||
        autoModal() ||
        runAutoPrompt() ||
        runReportModal() !== null ||
        blueprintModal() !== null ||
        Boolean(document.querySelector(".modal-backdrop")),
    );
  }

  function stepContainer(delta: -1 | 1) {
    const list = nodes().filter((n) => isStandaloneHub(n));
    if (list.length <= 1) return;
    const curId = focusedTab()?.containerId ?? activeContainerId();
    const idx = list.findIndex((c) => c.id === curId);
    const next = list[(idx + delta + list.length) % list.length];
    if (next) openContainer(next);
  }

  function kbdFocusedCollectionBlock(): ContainerBlock | null {
    const el = kbdFocusedBlockEl();
    if (!el) return null;
    const bid = Number(el.dataset.blockId || 0);
    const blk = bid > 0 ? allBlocks().find((b) => b.id === bid) : undefined;
    if (!blk) return null;
    if (blk.kind === "collection" || blk.kind === "containers") return blk;
    if (blk.kind === "container") {
      const linkedId = Number(parseFlatDcf(blk.config_dcf).container_id || 0);
      const linked = linkedId > 0 ? nodes().find((n) => n.id === linkedId) : undefined;
      if (isCollectionPage(linked)) return blk;
    }
    return null;
  }


  function onDocPointerDown(e: PointerEvent) {
    const target = e.target as HTMLElement | null;
    if (spaceMenu() !== null) {
      if (!target || !target.closest(".space-context-menu")) {
        setSpaceMenu(null);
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

  onSettled(() => {
    let inFlightMutations = 0;
    let savedFadeTimer: number | undefined;
    TrackrClient.onMutation = (state) => {
      if (state === "start") {
        inFlightMutations++;
        if (savedFadeTimer !== undefined) {
          window.clearTimeout(savedFadeTimer);
          savedFadeTimer = undefined;
        }
        setSaveStatusRaw("saving");
      } else if (state === "ok") {
        inFlightMutations = Math.max(0, inFlightMutations - 1);
        if (inFlightMutations === 0) {
          setSaveStatusRaw("saved");
          savedFadeTimer = window.setTimeout(() => {
            setSaveStatusRaw("idle");
            savedFadeTimer = undefined;
          }, 2200);
        }
      } else if (state === "error") {
        inFlightMutations = Math.max(0, inFlightMutations - 1);
        setSaveStatusRaw("error");
      }
    };

    const onPopState = () => {
      const targetId = parseNodeIdFromHash(window.location.hash);
      if (targetId === null) return;
      const targetNode = nodesById().get(targetId);
      if (!targetNode) return;
      suppressHashPush = true;
      try {
        openNode(targetNode);
      } finally {
        suppressHashPush = false;
      }
    };

    const onStorageSync = (e: StorageEvent) => {
      if (e.key === "trackr_vim_mode") {
        setVimMode(e.newValue === "1");
      }
    };

    window.addEventListener("storage", onStorageSync);
    window.addEventListener("popstate", onPopState);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onDocPointerDown);
    void connectTo(
      activeUrl(),
      initialSession && normalizeVaultUrl(initialSession.url) === normalizeVaultUrl(activeUrl())
        ? initialSession.workspaceId
        : undefined,
      initialSession && normalizeVaultUrl(initialSession.url) === normalizeVaultUrl(activeUrl())
        ? initialSession.containerId
        : undefined,
    );
    let syncBusy = false;
    const pollExternalEvents = async () => {
      if (syncBusy || !eventCursorReady || document.visibilityState !== "visible") return;
      const ws = workspace();
      if (!ws || !connected() || connecting()) return;
      if (Date.now() - lastLocalMutationAt < 2000) return;
      if (isTypingTarget(document.activeElement)) return;
      syncBusy = true;
      try {
        const latestSeq = await drainEventCursor(client(), ws.id, lastSyncedEventSeq);
        if (latestSeq > lastSyncedEventSeq) {
          lastSyncedEventSeq = latestSeq;
          const [nRes, bRes] = await Promise.all([
            client().listNodes(ws.id),
            client().listAllBlocks(ws.id),
          ]);
          setRawNodes((prev) => {
            // Keep bodies that still have a queued or retrying save.
            const localBody = new Map(prev.map((n) => [n.id, n.body_md]));
            const fresh = nRes.nodes.map((n) =>
              bodySaves.isDirty(`${ws.id}:${n.id}`) && localBody.has(n.id)
                ? { ...n, body_md: localBody.get(n.id)! }
                : n,
            );
            return reconcileNodesById(prev, fresh);
          });
          setAllBlocks((prev) => reconcileBlocksById(prev, bRes.blocks));
        }
      } catch {
        // Silent retry on next interval
      } finally {
        syncBusy = false;
      }
    };
    const syncTimer = window.setInterval(() => void pollExternalEvents(), 4500);
    const stopRunPolling = autoActions.startRunPolling();
    const onVisChange = () => {
      if (document.visibilityState === "visible") void pollExternalEvents();
    };
    document.addEventListener("visibilitychange", onVisChange);

    return () => {
      TrackrClient.onMutation = null;
      if (savedFadeTimer !== undefined) window.clearTimeout(savedFadeTimer);
      window.clearInterval(syncTimer);
      stopRunPolling();
      document.removeEventListener("visibilitychange", onVisChange);
      window.removeEventListener("storage", onStorageSync);
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onDocPointerDown);
    };
  });

  // Memoized container hierarchy & O(1) lookups to avoid redundant scans/redraws
  const containersByParentId = createMemo(() => {
    const grouped = new Map<number | null, TrackrNode[]>();
    const byId = nodesById();
    for (const n of nodes()) {
      if (!isSidebarContainer(n)) continue;
      // Attach under nearest ancestor container (or root) so even nested pages flipped to Layout appear cleanly
      let pid: number | null = null;
      let walk = n.parent_id;
      let guard = 0;
      while (walk !== null && guard < 16) {
        const anc = byId.get(walk);
        if (!anc) break;
        if (isSidebarContainer(anc) && anc.id !== n.id) {
          pid = anc.id;
          break;
        }
        walk = anc.parent_id;
        guard++;
      }
      let list = grouped.get(pid);
      if (!list) {
        list = [];
        grouped.set(pid, list);
      }
      list.push(n);
    }
    const sorted = new Map<number | null, TrackrNode[]>();
    for (const [pid, list] of grouped) {
      sorted.set(pid, sortBySidebarOrder(list));
    }
    return sorted;
  });

  const rootContainers = createMemo(
    (): TrackrNode[] => containersByParentId().get(null) ?? [],
    { equals: shallowArrayEqual },
  );

  function childContainers(parentId: number): TrackrNode[] {
    return containersByParentId().get(parentId) ?? [];
  }

  const activeContainer = createMemo((): TrackrNode | null => {
    const id = activeContainerId();
    return id !== null ? (nodesById().get(id) ?? null) : null;
  });
  const {
    handleAddDocCollection,
    handleAddDocContainer,
    handleAddDocNode,
    handleCreateSubPageInNode,
    handleAddDocColumns,
    handleAddDocSection,
    handleAddDocButton,
    handleAddDocCanvas,
    handleRunButtonBlock,
  } = createDocBlockActions({
    workspace, markLocalMutation, nodesById, client, setRawNodes, docBlocksForNode,
    setAllBlocks, showToast, setGlobalError, setEditBlockModal, triggerAutomationById,
    openDailyNote, activeContainer, setModalError, setContainerModal, setCreateModal,
    handleRunReportById: (reportId) => handleRunReportById(reportId),
    openNode: (n) => openNode(n),
  });

  const {
    handleDeleteBlock,
    handleDeletePageNode,
    deleteContainer,
    restoreTrashedNode,
    permanentlyDeleteNode,
    confirmAndEmptyTrash,
    emptyTrash,
  } = createDeletionActions({
    workspace, rawNodes, allBlocks, tabs, setRawNodes, setAllBlocks, setTabs,
    pruneNodeIdsFromHistory, client, pushHistory, showToast, setGlobalError, nodes, trashedNodes,
    askConfirm, activeContainer, activeTabId, setActiveTabId,
    refreshContainerBlocks: (wsId, containerId) => refreshContainerBlocks(wsId, containerId),
  });


  const breadcrumbs = createMemo(
    (): TrackrNode[] => {
      const cur = activeContainer();
      if (!cur) return [];
      const byId = nodesById();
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
    const byId = nodesById();
    const activeHostId = activeLayoutHostNode()?.id ?? null;
    return allBlocks()
      .filter((b) => {
        if (
          (b.kind !== "collection" && b.kind !== "hoist" && b.kind !== "containers") ||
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
        const cont = nodes().find((n) => n.id === b.container_id);
        return {
          block: b,
          containerTitle: cont?.title ?? "Page",
          title: cfg.title || b.kind,
        };
      });
  }

  // Containers strictly render only their explicit blocks — never auto-inject removed items back!
  async function ensureBlocksForSpace(
    _wsId: number,
    _container: TrackrNode,
    _nodeList: TrackrNode[],
    _blockList: ContainerBlock[],
  ) {
    return;
  }

  const pageTemplates = (): PageTemplate[] => {
    const custom: PageTemplate[] = nodes()
      .filter(isPageTemplateNode)
      .map((n) => ({
        id: `node_${n.id}`,
        name: n.title,
        icon: typeof n.props.icon === "string" && n.props.icon.trim() ? n.props.icon.trim() : "⊞",
        body_md: n.body_md,
        builtin: false,
        nodeId: n.id,
      }));
    return [...custom, ...BUILTIN_PAGE_TEMPLATES];
  };

  const owningCollectionsForNode = (node: TrackrNode) =>
    resolveOwningCollections(node, allBlocks());

  const collectionFieldsForNode = (node: TrackrNode) =>
    resolveCollectionFields(node, allBlocks());

  const collectionDefaultSurfaceForNode = (
    node: TrackrNode | null | undefined,
    sourceBlockId?: number,
  ) => resolveCollectionDefaultSurface(node, allBlocks(), sourceBlockId);

  const collectionDefaultFullWidthForNode = (
    node: TrackrNode | null | undefined,
    sourceBlockId?: number,
  ) => resolveCollectionDefaultFullWidth(node, allBlocks(), sourceBlockId);

  const effectiveFullWidthForNode = (
    node: TrackrNode | null | undefined,
    sourceBlockId?: number,
  ) => resolveEffectiveFullWidth(node, allBlocks(), sourceBlockId);

  const {
    templateContextLabelForNode,
    isTemplateNodeDefault,
    handleSetCollectionDefaultTemplate,
    handleToggleDefaultTemplateNode,
    handleSavePageAsTemplate,
    handleCreateDocFromTemplate,
    handleDeletePageTemplate,
    handleCreateItemFromTemplate,
    handleNewCollectionTemplate,
    handleEditCollectionTemplate,
    handleDeleteCollectionTemplate,
    handleNewPageTemplate,
    handleEditPageTemplate,
    handleUseTemplateNode,
    handleSaveCollectionTemplates,
  } = createTemplateActions({
    workspace,
    client,
    nodes,
    setNodes,
    allBlocks,
    setAllBlocks,
    formsByModel,
    openNodeId,
    setOpenNodeId,
    openNode: (n) => openNode(n),
    openNodeFromCollection: (node, block, mode) => openNodeFromCollection(node, block, mode),
    commitBlock: (b, recordHistory) => commitBlock(b, recordHistory),
    isLayoutSurface,
    canvasBlocksForNode,
    activeLayoutHostNode,
    owningCollectionsForNode,
    defaultPageTemplateId,
    setDefaultPageTemplate,
    showToast,
    setGlobalError,
  });

  const {
    itemClipboard,
    handleCopyNodes,
    handlePasteNodes,
    handleDuplicateNode,
    handleMoveNode,
    handleBulkDeleteNodes,
  } = createNodeClipboardActions({
    workspace,
    client,
    rawNodes,
    setRawNodes,
    nodes,
    setNodes,
    allBlocks,
    setAllBlocks,
    tabs,
    setTabs,
    activeContainer,
    takeOptimisticId,
    pushHistory,
    pruneNodeIdsFromHistory,
    markLocalMutation,
    showToast,
    setGlobalError,
  });
  const {
    handleAssignNodeToCollection,
    handleMoveNodeToContainerStandalone,
    handleReparentContainer,
    handleMoveCollectionBlock,
    handleSidebarContainerDrop,
  } = createNodeMoveActions({
    workspace, formsByModel, allBlocks, client, setAllBlocks, setNodes, nodes,
    showToast, setGlobalError, rawNodes, setRawNodes,
    nodesById, setExpanded, ownedLocalItemsForBlock, setTabs, handleMoveNode,
    sortBySidebarOrder, setSidebarOrderRaw, persistWorkspaceSettings,
    updateNodeClearProps: (wsId, nodeId, patch, clearedKeys) => updateNodeClearProps(wsId, nodeId, patch, clearedKeys),
  });


  const peekNode = () => {
    const ps = peekState();
    return ps ? (nodes().find((n) => n.id === ps.nodeId) ?? null) : null;
  };

  const siblingsForNode = (node: TrackrNode, sourceBlockId?: number) =>
    resolveSiblingsForNode(node, nodes(), allBlocks(), sourceBlockId);

  const {
    bodySaves, saveBody, finishUploadInNode, handleQuickBodyChange,
  } = createPageBodyActions({
    setNodes, nodesById, setGlobalError, globalError, workspace, client, pushHistory,
  });

  const {
    addAndConnectVault, renameVault, removeVault, handleCreateWorkspace, handleRenameWorkspace,
    handleDeleteWorkspace, refreshContainerBlocks, reloadWorkspaceData, connectTo,
  } = createVaultConnectionActions({
    setVaults, vaults, setVaultOpen, setAppSettingsOpen, showToast, activeUrl, setActiveUrl,
    setConnected, setWorkspace, setServerWorkspaces, setNodes, setAllBlocks, setModels,
    setFormsByModelId, setTabs, setActiveTabId, connected, client, workspace, serverWorkspaces,
    setRawNodes, setConnecting, setGlobalError, setServerVersion, setBlocksLoaded, setPinnedIdsRaw,
    setDefaultPageTemplateIdRaw, setSidebarOrderRaw, setVimMode, vimMode, persistWorkspaceSettings,
    drainEventCursor, autoActions, nodes, recentIds, pinnedIds, pruneNodeIdsFromHistory, allBlocks,
    setSplitTabId, setSplitRatio, setActivePane, ensureBlocksForSpace,
    openNode: (n) => openNode(n),
    getCachedClient: () => cachedClient,
    setCachedClient: (c) => {
      cachedClient = c;
    },
    setEventCursorReady: (ready) => {
      eventCursorReady = ready;
    },
    setLastSyncedEventSeq: (seq) => {
      lastSyncedEventSeq = seq;
    },
    setSuppressHashPush: (on) => {
      suppressHashPush = on;
    },
  });

  const {
    commitBlocks, commitBlock, handleSaveDocBlock,
  } = createBlockCommitActions({
    client, setAllBlocks, allBlocks, workspace, activeLayoutHostNode, activeContainer, pushHistory,
    setGlobalError, refreshContainerBlocks, nodes, setNodes,
  });

  const {
    openCollectionInCurrentTab, openCollectionInNewTab, openCollectionInSplit, openNodeInSplit,
    navJumpBack, navJumpForward, openContainer, openNodeInNewTab, openDocTileAsPage,
    openNodeFromCollection, handleChangePeekMode, openNode, openWikilink,
  } = createNavigationActions({
    activeContainerId, rootContainers, patchFocusedPaneTab, openInNewTab, openTargetInSplit,
    setPeekState, patchActiveTab, recordRecent, splitTabId, activePane, workspace,
    ensureBlocksForSpace, nodes, allBlocks, activeUrl, setActiveContainerId, client, setNodes,
    commitBlock, isLayoutSurface, peekState, peekNode, setPaletteOpen, focusedTab, nodesById,
    activeTab, setPendingHeadingTarget, activeContainer, blocks, setAllBlocks, showToast,
    setOpenNodeId, setGlobalError,
    setPeekReturnFocusEl: (el) => {
      peekReturnFocusEl = el;
    },
  });

  const {
    updateNodeClearProps, handlePromoteCollectionToModel, handlePromoteChecklistLine,
    handleSwitchView, toggleCurrentNodeSurface, handleQuickPropChange, handleQuickRename,
  } = createNodeEditActions({
    client, workspace, models, setModels, setFormsByModelId, commitBlock, showToast, setGlobalError,
    activeContainerId, rootContainers, allBlocks, formsByModel, setNodes, handleQuickBodyChange,
    nodesById, setNodeSettingsId, setExpandedBlockId, collectionDefaultSurfaceForNode, setExpanded,
    patchFocusedPaneTab, focusedTab, peekNode, setPeekState, isLayoutSurface, markLocalMutation,
    pushHistory, bodySaves, saveBody, setRawNodes,
  });

  const {
    saveCurrentContainerAsTemplate, deleteTemplate, instantiateTemplateIntoContainer,
  } = createContainerTemplateActions({
    activeContainer, workspace, rootContainers, nodes, canvasBlocksForNode, client, setAllBlocks,
    showToast, allBlocks, refreshContainerBlocks, templates, setNodes,
  });

  const {
    containerReports, automationReports, handlePromoteCollectionBlock, saveContainerReport,
    deleteContainerReport, handleRunReportById,
  } = createReportActions({
    settingsHostNode, allBlocks, autoModal, activeContainerId, nodesById, workspace, client,
    reloadWorkspaceData, showToast, setGlobalError, setAllBlocks, activeContainer, nodes,
    setRunReportModal, formsForScope,
  });

  const {
    automationCollections, automationContainers, openAutomationEditor, automationPages,
    automationPageProps,
  } = createAutomationViews({
    allBlocks, nodesById, allContainers, activeUrl, workspace, autoActions, setAutoModal, nodes,
    automations, openIntakeForm, openNode, showToast,
  });

  let nextOptimisticId = -1;
  const {
    instantCreateDoc,
    instantCreateCanvasDiagram,
    instantCreateItem,
    instantCreateContainer,
    handleQuickCreate,
    handleAddBlock,
    handleQuickInsertBlock,
    handleMaterializeAutoBase,
  } = createCreationActions({
    activeLayoutHostNode, workspace, setModalError, setContainerModal, canvasBlocksForNode, client,
    setAllBlocks, allBlocks, showToast, setNodes, nodes, setGlobalError, defaultPageTemplateId,
    pageTemplates, patchActiveTab, activeContainer, openContainer, setCreateModal, addBlockHostId,
    nodesById, addBlockTargetSectionId, setAddBlockTargetSectionId, setAddBlockKind,
    takeOptimisticId, markLocalMutation,
  });

  function takeOptimisticId() {
    return nextOptimisticId--;
  }

  async function handleBulkImport(
    entries: ImportedEntry[],
    opts: { targetModel?: string; targetCollectionTag?: string },
  ) {
    const ws = workspace();
    const cur = settingsHostNode();
    if (!ws || !cur || entries.length === 0) return;
    const createdList: TrackrNode[] = [];
    for (const entry of entries) {
      const created = await client().createNode(ws.id, {
        title: entry.title,
        kind: "item",
        parent_id: cur.id,
        models: opts.targetModel ? [opts.targetModel] : [],
        props: {
          ...entry.props,
          ...(opts.targetCollectionTag ? { _collection: opts.targetCollectionTag } : {}),
        },
        body_md: entry.body_md,
      });
      createdList.push(created);
    }
    setNodes((prev) => [...prev, ...createdList]);
    showToast(`Imported ${createdList.length} ${createdList.length === 1 ? "entry" : "entries"}`);
  }


  const {
    handleUpdateNodeModels, openModelEditorByName, handleDeleteModel,
  } = createModelActions({
    workspace, setNodes, client, setGlobalError, modelsForScope, settingsHostNode, models,
    nodesById, setModalError, setModelModal, setModels, formsByModelId, setFormsByModelId,
    modelModal, browseBaseModel, setBrowseBaseModel, containerTab, setContainerTab, showToast,
  });

  async function openBlueprint() {
    const ws = workspace();
    if (!ws) return;
    setVaultOpen(false);
    try {
      setBlueprintModal(await client().getBlueprint(ws.id));
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  const { submitContainerModal, submitCreateNodeModal, saveModelModal } = createModalSubmitActions({
    allBlocks, client, commitBlock, formsByModelId,
    instantiateTemplateIntoContainer, models, nodes, openContainer, setAllBlocks,
    setContainerModal, setCreateModal, setExpanded, setFormsByModelId, setModalError,
    setModelModal, setModels, setNodes, showToast, workspace,
  });

  const {
    handleDropNodesToCollectionBlock,
    handleDropNodesToContainer,
    handleDropNodesToHostPage,
    handleDropNodesToUnfiled,
  } = createNodeDropActions({
    workspace,
    client,
    nodesById,
    setNodes,
    allBlocks,
    setAllBlocks,
    formsByModel,
    markLocalMutation,
    updateNodeClearProps,
    handleAddDocNode,
    showToast,
    setGlobalError,
  });

  const {
    sharedPageProps, sharedSettingsProps, sharedEmptyTabProps, sharedCanvasProps,
  } = createPageProps({
    nodes, handleRunReportById, modelsForScope, formsForScope, collectionFieldsForNode,
    pageTemplates, collectionDefaultFullWidthForNode, siblingsForNode, pendingHeadingTarget,
    vimMode, templateContextLabelForNode, isTemplateNodeDefault, isPinned, workflowCountForNode,
    collectionBadgeLabelForNode, owningCollectionsForNode, handleAddCollectionPropertyFromPage,
    activeUrl, docBlocksForNode, allBlocks, openNodeInNewTab, openTagSearch, openModelEditorByName,
    handleUpdateNodeModels, handleQuickRename, handleQuickBodyChange, finishUploadInNode,
    handleQuickPropChange, handleSavePageAsTemplate, handleToggleDefaultTemplateNode,
    handleUseTemplateNode, togglePin, handlePromoteChecklistLine, setMoveNodeTarget,
    handleUploadFile, handleListAttachments, handleDeleteAttachment, handleAddDocCollection,
    handleAddDocContainer, handleAddDocNode, handleCreateSubPageInNode, handleAddDocColumns,
    handleAddDocSection, handleAddDocButton, handleAddDocCanvas, handleRunButtonBlock, commitBlock,
    setEditBlockModal, setMoveParentTarget, handleDeleteBlock, handleQuickCreate,
    handleDeletePageNode, handleDuplicateNode, upsertCollectionField, renameExtraFieldOnBlock,
    deleteExtraFieldOnBlock, handleCreateItemFromTemplate, handleNewCollectionTemplate,
    handleEditCollectionTemplate, handleDeleteCollectionTemplate, handleSaveCollectionTemplates,
    handleDropNodesToCollectionBlock, handleDropNodesToContainer, handleDropNodesToHostPage,
    setModalError, setCreateModal, workspace, settingsSection, setSettingsSection, showToast,
    canvasBlocksForNode, templates, saveCurrentContainerAsTemplate, deleteTemplate, openBlueprint,
    setModelModal, nodesById, handleDeleteModel, handleBulkImport, containerReports,
    saveContainerReport, deleteContainerReport, studioRequest, setStudioRequest,
    automationPageProps, pinnedIds, recentIds, rootContainers, setPaletteMode, setQuickCaptureOpen,
    instantCreateDoc, setContainerModal, openDailyNote, editLayout, setEditLayout,
    openCollectionInNewTab, openDocTileAsPage, openWikilink, instantCreateCanvasDiagram,
    handleQuickInsertBlock, handleMaterializeAutoBase, handleSaveDocBlock, commitBlocks,
    openAddBlock, triggerAutomationById, addExtraFieldToBlock, handlePromoteCollectionToModel,
    defaultPageTemplateId, setDefaultPageTemplate, handleCreateDocFromTemplate,
    handleNewPageTemplate, handleEditPageTemplate, handleDeletePageTemplate, handleCopyNodes,
    handlePasteNodes, itemClipboard, handleMoveNode, handleBulkDeleteNodes,
    handlePromoteCollectionBlock,
  });

  const onKeyDown = createAppKeyHandler({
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
    performRedo, hasOpenModal, stepContainer, kbdFocusedCollectionBlock,
    openContainer, instantCreateDoc, instantCreateItem, peekNode, handleDeletePageNode,
    deleteContainer,
  });

  const mainPaneCtx: AppMainPaneCtx = {
    containerTab, sharedEmptyTabProps, openNodeInNewTab, openNode, openGraphView, activeContainer,
    connecting, connected, setModalError, setContainerModal, workspace, openNodeId, nodes,
    nodeSettingsId, isLayoutSurface, sharedSettingsProps, setNodeSettingsId, setContainerTab,
    handleDeletePageNode, setOpenNodeId, setBrowseBaseModel, dueTodayNodes, handleQuickPropChange,
    sharedPageProps, splitTabId, activePane, setPeekState, nodesById, openWikilink,
    handleSwitchView, setSettingsSection, activeTab, patchActiveTab, sharedCanvasProps,
    canvasBlocksForNode, expandedBlockId, setExpandedBlockId, openNodeFromCollection,
    slashMenuTrigger, browseBaseModel, globalBaseViews, setGlobalBaseViews, formsByModel,
    setCreateModal, handleQuickCreate, handleQuickRename, handleCopyNodes, handlePasteNodes,
    itemClipboard, automationPageProps, activeContainerId, nonTemplateNodes, closeGraphView,
    allBlocks, closeVaultHealthView, openVaultHealthView,
  };

  const splitPaneCtx: AppSplitPaneCtx = {
    splitTabId, tabs, nodesById, canvasBlocksForNode, tabDisplayInfo, activeTabId, setSplitTabId,
    setSplitPickerOpen, openCollectionInSplit, openNodeInSplit, setActivePane, activePane,
    splitResizing, splitPickerOpen, buildPickerCandidates, startSplitResize, setSplitRatio,
    swapSplitPanes, promoteSplitToMain, closeSplitPane, sharedEmptyTabProps, openNodeInNewTab,
    setTabs, rootContainers, nonTemplateNodes, openNode, allBlocks, handleQuickCreate,
    sharedSettingsProps, patchTabById, handleDeletePageNode, setBrowseBaseModel, setContainerTab,
    isLayoutSurface, sharedCanvasProps, handleSwitchView, setSettingsSection, openGraphView,
    sharedPageProps, openWikilink, nodeSettingsId, setNodeSettingsId,
  };

  const modalsCtx: AppModalsCtx = {
    peekState, peekNode, setPeekState, effectiveFullWidthForNode, sharedPageProps,
    handleChangePeekMode, openNode, openWikilink, setSettingsSection, setNodeSettingsId,
    patchActiveTab, handleSwitchView, openGraphView, handleDeletePageNode, containerModal,
    models, templates, modalError, setContainerModal, submitContainerModal, createModal, allBlocks,
    handleSetCollectionDefaultTemplate, formsByModel, nodes, setCreateModal, submitCreateNodeModal,
    addBlockKind, addBlockHostId, nodesById, activeLayoutHostNode, allContainers,
    workspaceCollections, automations, containerReports, setAddBlockTargetSectionId,
    setAddBlockKind, handleAddBlock, editBlockModal, allDocs, activeContainerId, setEditBlockModal,
    commitBlock, modelModal, settingsHostNode, formsByModelId, setModelModal, saveModelModal,
    handleDeleteModel, autoModal, automationContainers, automationCollections, autoActions,
    automationReports, automationPages, setAutoModal, rootContainers, showToast, runAutoPrompt,
    setRunAutoPrompt, globalSearchOpen, nonTemplateNodes, workspace, connected, client,
    setGlobalSearchOpen, setPendingHeadingTarget, openNodeInNewTab, paletteMode,
    paletteInitialQuery, vimMode, toggleVimMode, focusedTab, isLayoutSurface,
    toggleCurrentNodeSurface, openVaultHealthView, trashedNodes, orphanedNodesList, setTrashOpen,
    confirmAndEmptyTrash, navJumpBack, navJumpForward, recentIds, pinnedIds, tabs, pageTemplates,
    activeContainer, editLayout, sidebarCollapsed, theme, scale, setPaletteOpen, openNodeInSplit,
    openCollectionInCurrentTab, openCollectionInNewTab, openCollectionInSplit, setModalError,
    setBrowseBaseModel, setContainerTab, triggerAutomationById, openIntakeForm, instantCreateDoc,
    instantCreateCanvasDiagram, instantCreateContainer, instantCreateItem, setNodes,
    instantiateTemplateIntoContainer, openContainer, handleCreateDocFromTemplate,
    saveCurrentContainerAsTemplate, openAutomationEditor, setStudioRequest, openAddBlock,
    setEditLayout, setSidebarCollapsed, setShortcutsOpen, setAppSettingsSection, setAppSettingsOpen,
    openBlankTab, activeTab, closeTab, canReopenClosedTab, handleReopenClosedTab,
    copyNodeDirectLink, splitTabId, toggleActivePaneFocus, openBlueprint, setImportModalSource,
    selectTheme, selectScale, setQuickCaptureOpen, openDailyNote, toggleSplitView, openNodeId,
    setMoveNodeTarget, quickCaptureOpen, allCollectionTargets, expandedBlockId,
    handleSaveTemplateFromQuickCapture, handleQuickCaptureSubmit, moveNodeTarget,
    owningCollectionsForNode, handleAssignNodeToCollection, handleMoveNodeToContainerStandalone,
    moveParentTarget, rawNodes, handleReparentContainer, ownedLocalItemsForBlock,
    handleMoveCollectionBlock, setMoveParentTarget, shortcutsOpen, spaceMenu, isPinned,
    setSpaceMenu, openInNewTab, setTabs, setSplitTabId, togglePin, setSidebarRenameId,
    setSidebarRenameDraft, setExpanded, deleteContainer, toastMsg, toastCanUndo, undoStack,
    setToastMsg, setToastCanUndo, performUndo, confirmDialog, setConfirmDialog, appSettingsOpen,
    appSettingsSection, vaults, activeUrl, serverWorkspaces, setVimModeEnabled, connectTo,
    renameVault, removeVault, addAndConnectVault, handleCreateWorkspace, handleRenameWorkspace,
    handleDeleteWorkspace, importModalSource, setRawNodes, setAllBlocks, trashOpen, emptyTrash,
    restoreTrashedNode, permanentlyDeleteNode, pruneNodeIdsFromHistory, setGlobalError,
    runReportModal, formsForScope, setRunReportModal, blueprintModal, setBlueprintModal,
    extractDockHover, setExtractDockHover, handleDropNodesToHostPage, handleDropNodesToContainer,
    handleDropNodesToUnfiled,
  };

  return (
    <Show
      when={intakeFormId() === null}
      fallback={
        <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading form...</span></div>}>
          <AutomationFormView
            automation={automations().find((a) => a.id === intakeFormId()) ?? null}
            workspaceName={workspace()?.name ?? "Trackr"}
            onSubmit={(auto, inputs) => autoActions.run(auto, inputs)}
            onBackToWorkspace={closeIntakeForm}
          />
        </Loading>
      }
    >
      <div
        class={[
          "shell",
          sidebarCollapsed() ? "collapsed" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
      {/* COLLAPSIBLE EXPLORER SIDEBAR: Favorites + Recent + Containers + bottom Vault Switcher */}
      <Sidebar
        nodes={nodes()}
        allBlocks={allBlocks()}
        rootContainers={rootContainers()}
        pinnedIds={pinnedIds()}
        recentIds={recentIds()}
        expanded={expanded()}
        activeContainerId={activeContainerId()}
        containerTab={containerTab()}
        expandedBlockId={expandedBlockId()}
        openNodeId={openNodeId()}
        sidebarRenameId={sidebarRenameId()}
        sidebarRenameDraft={sidebarRenameDraft()}
        trashCount={trashedNodes().length + orphanedNodesList().length}
        trashOpen={trashOpen()}
        vaultOpen={vaultOpen()}
        vaults={vaults()}
        activeUrl={activeUrl()}
        connected={connected()}
        workspace={workspace()}
        serverWorkspaces={serverWorkspaces()}
        serverVersion={serverVersion()}
        childContainers={childContainers}
        nodeIconOf={nodeIconOf}
        isPinned={isPinned}
        onOpenNode={openNode}
        onOpenNodeNewTab={openNodeInNewTab}
        onOpenContainer={(c) => void openContainer(c)}
        onOpenContainerNewTab={(containerId) => openInNewTab({ containerId })}
        onOpenPageDbBlock={(containerId, blockId, newTab) => {
          if (newTab) {
            openInNewTab({
              containerId,
              containerTab: "layout",
              expandedBlockId: blockId,
            });
          } else {
            setActiveContainerId(containerId);
            patchActiveTab({
              containerId,
              containerTab: "layout",
              expandedBlockId: blockId,
              openNodeId: null,
            });
          }
        }}
        onTogglePin={togglePin}
        onDismissRecent={dismissRecent}
        onToggleExpanded={(id) => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }))}
        onStartRename={(id, title) => {
          setSidebarRenameId(id);
          setSidebarRenameDraft(title);
        }}
        onRenameDraftChange={setSidebarRenameDraft}
        onCancelRename={() => setSidebarRenameId(null)}
        onCommitRename={(c, next) => void handleQuickRename(c, next)}
        onOpenContextMenu={(container, left, top) => setSpaceMenu({ container, left, top })}
        onContainerDrop={handleSidebarContainerDrop}
        onDropNodesToContainer={(ids, cid) => void handleDropNodesToContainer(ids, cid)}
        onDropNodesToCollectionBlock={(ids, blk) =>
          void handleDropNodesToCollectionBlock(ids, blk)
        }
        onNewContainer={(parentId, parentLabel) => {
          setModalError("");
          if (parentId !== null) setExpanded((prev) => ({ ...prev, [parentId]: true }));
          setContainerModal({ parentId, parentLabel });
        }}
        onDeleteContainer={(c) => void deleteContainer(c)}
        onOpenTrash={() => setTrashOpen(true)}
        onToggleVaultOpen={() => setVaultOpen(!vaultOpen())}
        onCloseVault={() => setVaultOpen(false)}
        onConnectTo={(url, wsId) => void connectTo(url, wsId)}
        onOpenVaultSettings={() => {
          setAppSettingsSection("vaults");
          setAppSettingsOpen(true);
        }}
      />

      {/* RIGHT WORKSPACE: Single Slim Obsidian Tab Bar + Spacious Canvas */}
      <div class="workspace">
        <TabBar
          tabs={primaryTabs()}
          activeTabId={activeTab()?.id}
          splitTabId={splitTabId()}
          sidebarCollapsed={sidebarCollapsed()}
          newTabPickerOpen={newTabPickerOpen()}
          breadcrumbs={breadcrumbs()}
          hasActiveContainer={Boolean(activeContainer())}
          containerTab={containerTab()}
          expandedBlockId={expandedBlockId()}
          openNodeId={openNodeId()}
          editLayout={editLayout()}
          saveStatus={effectiveSaveStatus()}
          syncPill={syncPillState(syncStatus())}
          canReopenClosedTab={canReopenClosedTab()}
          tabDisplayInfo={tabDisplayInfo}
          getNewTabCandidates={(q) => buildPickerCandidates(q, false)}
          onToggleSidebar={() => setSidebarCollapsed(!sidebarCollapsed())}
          onActivateTab={activateTab}
          onToggleSplitView={toggleSplitView}
          onCloseTab={closeTab}
          onReorderTab={reorderPrimaryTab}
          onDuplicateTab={duplicateTab}
          onCloseOtherTabs={closeOtherTabs}
          onCloseTabsToRight={closeTabsToRight}
          onReopenClosedTab={handleReopenClosedTab}
          onCopyTabLink={(tab) => {
            const nid = tab.openNodeId ?? (tab.containerId > 0 ? tab.containerId : null);
            if (nid !== null) copyNodeDirectLink(nid);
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
            else void openContainer(crumb);
          }}
          onToggleEditLayout={() => setEditLayout(!editLayout())}
          onOpenQuickOpen={() => setPaletteMode("open")}
        />

        {/* MAIN CANVAS (supports optional side-by-side Split View!) */}
        <main
          class={splitTabId() ? "canvas canvas-split-host" : "canvas"}
          style={splitTabId() ? `--split-left: ${splitRatio()}%` : undefined}
        >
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
          <Show when={globalError()}>
            {(err) => (
              <div
                class="error-banner"
                style="margin-bottom: 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px"
              >
                <span>{err()}</span>
                <button
                  type="button"
                  class="icon-btn"
                  title="Dismiss error"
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
      </div>

      <AppModals ctx={modalsCtx} />
    </div>
    </Show>
  );
}
