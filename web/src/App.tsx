import { createEffect, createMemo, createSignal, flush, lazy, Loading, onSettled, Show } from "solid-js";
import {
  BUILTIN_PAGE_TEMPLATES,
  collectionTemplateBlockId,
  encodeFlatDcf,
  encodeTemplateConfig,
  isCanvasBlock,
  isPageTemplateNode,
  isTemplateNode,
  isTrashedNode,
  parseCollectionFields,
  parseFlatDcf,
  parseMultiValue,
  parseTemplateBlock,
  resolveCollectionNodes,
  resolveDefaultProps,
  resolveBlobUrl,
  resolveModelsForScope,
  TrackrClient,
  type Attachment,
  type CollectionFieldSpec,
  type ContainerBlock,
  type ContainerTemplate,
  type Model,
  type ModelForm,
  type PageTemplate,
  type PropValue,
  type SavedBaseView,
  type TemplateBlockSpec,
  type TrackrNode,
  type VaultConnection,
  type Workspace,
} from "./api";
import { createAutomationActions } from "./app/automationActions";
import type { Automation } from "./automations/model";
import { CollectionViews } from "./CollectionViews";
import type { PaletteMode } from "./CommandPalette";
import { parseWikilinkRef, rewriteWikilinksInMarkdown, swapUploadPlaceholder, wikilinkUnsafeTitleChars } from "./markdownHelpers";
import type { ContainerSettingsTab, ContainerSettingsViewProps } from "./ContainerSettingsView";
import { GridCanvas, type GridCanvasProps } from "./GridCanvas";
import { createAppKeyHandler, exLine } from "./app/keyboard";
import { createCreationActions } from "./app/creation";
import { createDocBlockActions } from "./app/docBlocks";
import { createQuickCaptureActions } from "./app/quickCapture";
import { createNodeMoveActions } from "./app/nodeMoves";
import { createDeletionActions } from "./app/deletion";
import { createCollectionFieldActions } from "./app/collectionFields";
import { createModalSubmitActions } from "./app/modalSubmits";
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
import { isCollectionPage, type PageView, isHub, isStandaloneHub } from "./pageView";

const CommandPaletteModal = lazy(() => import("./CommandPalette"), {
  export: "CommandPaletteModal",
});
const GlobalSearchModal = lazy(() => import("./modals/GlobalSearchModal"), {
  export: "GlobalSearchModal",
});
const GraphModal = lazy(() => import("./modals/GraphModal"), {
  export: "GraphModal",
});
const VaultHealthModal = lazy(() => import("./modals/VaultHealthModal"), {
  export: "VaultHealthModal",
});
const QuickCaptureModal = lazy(() => import("./QuickCaptureModal"), {
  export: "QuickCaptureModal",
});
const MoveToCollectionModal = lazy(() => import("./QuickCaptureModal"), {
  export: "MoveToCollectionModal",
});
const AutomationEditorModal = lazy(() => import("./AutomationsView"), {
  export: "AutomationEditorModal",
});
const AutomationsPage = lazy(() => import("./AutomationsView"), { export: "AutomationsPage" });
const AutomationFormView = lazy(() => import("./AutomationsView"), { export: "AutomationFormView" });
const RunAutomationModal = lazy(() => import("./AutomationsView"), {
  export: "RunAutomationModal",
});
const ContainerSettingsView = lazy(() => import("./ContainerSettingsView"), {
  export: "ContainerSettingsView",
});
const RunReportModal = lazy(() => import("./ReportBuilderModal"), { export: "RunReportModal" });
const ImportVaultModal = lazy(() => import("./modals/ImportVaultModal"), {
  export: "ImportVaultModal",
});
const MoveParentModal = lazy(() => import("./modals/MoveParentModal"), {
  export: "MoveParentModal",
});
import { isCanvasPageNode } from "./canvasDiagram";
import type { AutomationsPageProps, ReportOption } from "./AutomationsView";
import { activeNodeDrag, clearNodeDrag, readDraggedNodeIds } from "./dragTransfer";
import {
  encodeReportConfig,
  REPORT_KIND_META,
  isReportBlock,
  parseReportBlock,
  type ContainerReportDef,
  type ImportedEntry,
} from "./reports";
import { ConfirmModal } from "./modals/ConfirmModal";
import { SpaceContextMenu } from "./modals/SpaceContextMenu";
const AddBlockModal = lazy(() => import("./modals/AddBlockModal"), { export: "AddBlockModal" });
const AppSettingsModal = lazy(() => import("./modals/AppSettingsModal"), {
  export: "AppSettingsModal",
});
const BlockSettingsModal = lazy(() => import("./modals/BlockSettingsModal"), {
  export: "BlockSettingsModal",
});
const BlueprintModal = lazy(() => import("./modals/BlueprintModal"), { export: "BlueprintModal" });
const CreateContainerModal = lazy(() => import("./modals/CreateContainerModal"), {
  export: "CreateContainerModal",
});
const CreateNodeModal = lazy(() => import("./modals/CreateNodeModal"), {
  export: "CreateNodeModal",
});
const ModelEditorModal = lazy(() => import("./modals/ModelEditorModal"), {
  export: "ModelEditorModal",
});
const ShortcutsModal = lazy(() => import("./modals/ShortcutsModal"), { export: "ShortcutsModal" });
const TrashModal = lazy(() => import("./modals/TrashModal"), { export: "TrashModal" });
import { DailyDueStrip } from "./DailyDueStrip";
import { EmptyTabView } from "./EmptyTabView";
import { NodePageView, type NodePageViewProps, type OpenDisplayMode } from "./NodePageView";
import { reconcileBlocksById, reconcileNodesById, shallowArrayEqual } from "./reactive";
import { exportWorkspaceZip } from "./exporting";
import { Sidebar } from "./Sidebar";
import { SplitPaneShell } from "./SplitPaneShell";
import { TabBar, type SaveStatus } from "./TabBar";
import { buildNodeHash, parseNodeIdFromHash } from "./paletteHelpers";
import { createNodeClipboardActions } from "./app/nodeClipboard";
import { createNodeDropActions } from "./app/nodeDrops";
import { createTemplateActions } from "./app/templateActions";
import { createTabManager } from "./app/useTabManager";
import {
  instantiateTemplateSpecsToContainer,
} from "./app/templateCloning";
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
  buildTabSpecForNode,
  computeTabDisplayInfo,
  descendantIdSet,
  isSidebarContainer,
  nodeIconOf,
  saveJsonIds,
  sortNodesBySidebarOrder,
  type NodesUpdate,
  type PickerCandidate,
} from "./app/workspaceHelpers";
import { isTypingTarget, kbdFocusedBlockEl } from "./shortcuts";
import { todayIso } from "./dates";
import { createBodySaveQueue } from "./app/bodySaveQueue";
import { createSyncStatus, syncPillState } from "./syncStatus";
import {
  applyScale,
  applyTheme,
  defaultVaultUrl,
  loadLastSession,
  loadSavedScale,
  loadSavedSidebarCollapsed,
  loadSavedTabsState,
  loadSavedTheme,
  loadSavedVaults,
  makeTabId,
  normalizeVaultUrl,
  pageVaultPrefix,
  parseFormHash,
  reconcileSavedTabs,
  saveLastSession,
  SIDEBAR_STORAGE_KEY,
  THEMES,
  VAULTS_STORAGE_KEY,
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
    allBlocks, commitBlock, workspace, nodes, setNodes, client, showToast,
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
    showToast, openNode, setGlobalError, setAllBlocks, recordRecent,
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
  function persistWorkspaceSettings(patch: {
    pinned?: number[];
    defaultPageTemplate?: string;
    sidebarOrder?: number[];
    vimMode?: boolean;
  }) {
    const ws = workspace();
    if (!ws) return;
    const curMap = parseFlatDcf(ws.settings_dcf || "");
    if (patch.pinned !== undefined) {
      curMap.pinned = patch.pinned.join(",");
    }
    if (patch.defaultPageTemplate !== undefined) {
      curMap.default_page_template = patch.defaultPageTemplate;
    }
    if (patch.sidebarOrder !== undefined) {
      curMap.sidebar_order = patch.sidebarOrder.join(",");
    }
    if (patch.vimMode !== undefined) {
      curMap.vim_mode = patch.vimMode ? "true" : "false";
    }
    const nextDcf = encodeFlatDcf(curMap);
    setWorkspace({ ...ws, settings_dcf: nextDcf });
    void client()
      .updateWorkspaceSettings(ws.id, nextDcf)
      .catch(() => {});
  }

  function setDefaultPageTemplate(tplId: string | null) {
    const clean = tplId?.trim() || "";
    setDefaultPageTemplateIdRaw(clean);
    try {
      if (clean) localStorage.setItem("trackr.defaultPageTemplate.v1", clean);
      else localStorage.removeItem("trackr.defaultPageTemplate.v1");
    } catch {
      // ignore
    }
    persistWorkspaceSettings({ defaultPageTemplate: clean });
    if (clean) {
      const hit = pageTemplates().find((t) => t.id === clean);
      showToast(`Default document template: "${hit?.name ?? clean}"`);
    } else {
      showToast("Cleared default document template");
    }
  }

  function isPinned(id: number): boolean {
    return pinnedIds().includes(id);
  }

  function togglePin(id: number, label?: string) {
    const cur = pinnedIds();
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [id, ...cur];
    setPinnedIdsRaw(next);
    saveJsonIds("trackr.pinned.v1", next);
    persistWorkspaceSettings({ pinned: next });
    if (label) {
      showToast(cur.includes(id) ? `Unpinned "${label}"` : `Pinned "${label}"`);
    }
  }

  function recordRecent(id: number) {
    const next = [id, ...recentIds().filter((x) => x !== id)].slice(0, 8);
    setRecentIdsRaw(next);
    saveJsonIds("trackr.recent.v1", next);
  }

  function dismissRecent(id: number) {
    const next = recentIds().filter((x) => x !== id);
    setRecentIdsRaw(next);
    saveJsonIds("trackr.recent.v1", next);
  }

  function pruneNodeIdsFromHistory(removedIds: Set<number>) {
    if (removedIds.size === 0) return;
    const nextRecent = recentIds().filter((id) => !removedIds.has(id));
    if (nextRecent.length !== recentIds().length) {
      setRecentIdsRaw(nextRecent);
      saveJsonIds("trackr.recent.v1", nextRecent);
    }
    const nextPinned = pinnedIds().filter((id) => !removedIds.has(id));
    if (nextPinned.length !== pinnedIds().length) {
      setPinnedIdsRaw(nextPinned);
      saveJsonIds("trackr.pinned.v1", nextPinned);
    }
  }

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

  async function updateNodeClearProps(
    wsId: number,
    nodeId: number,
    patch: {
      title?: string;
      parent_id?: number | null;
      body_md?: string;
      models?: string[];
      props?: Record<string, PropValue | null>;
    },
    clearedKeys: string[],
  ): Promise<TrackrNode> {
    let updated = await client().updateNode(wsId, nodeId, patch);
    // Pre-restart fallback: if an older server binary ignores JSON null in props, clear to "" so filters stay clean.
    const stuckKeys = clearedKeys.filter((k) => String(updated.props?.[k] ?? "").trim() !== "");
    if (stuckKeys.length > 0) {
      const fallbackProps: Record<string, PropValue> = {};
      for (const k of stuckKeys) fallbackProps[k] = "";
      updated = await client().updateNode(wsId, nodeId, { props: fallbackProps });
    }
    return updated;
  }

  const [extractDockHover, setExtractDockHover] = createSignal<string | null>(null);


  async function handlePromoteCollectionToModel(block: ContainerBlock) {
    const ws = workspace();
    if (!ws) return;
    const cfg = parseFlatDcf(block.config_dcf);
    const localFields = parseCollectionFields(cfg);
    if (localFields.length === 0) return;
    const baseSlug = (cfg.title || "collection")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "collection";
    let modelName = baseSlug;
    let suffix = 2;
    while (models().some((m) => m.name === modelName)) {
      modelName = `${baseSlug}_${suffix}`;
      suffix += 1;
    }
    const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
    const lines: string[] = [];
    for (const f of localFields) {
      const cleanName = f.name.trim().replace(/[^A-Za-z0-9_]/g, "_").toLowerCase();
      if (!cleanName) continue;
      const ann: string[] = [];
      const choices = (f.choices ?? []).map((c) => c.trim()).filter(Boolean);
      if (f.type === "relation") ann.push(`@relation(${f.relationTarget || "any"})`);
      if (f.type === "multiselect") ann.push(`@multiselect(${choices.join(",")})`);
      if ((f.type === "select" || f.type === "multiselect") && f.choiceColors) {
        const cp = choices.filter((c) => f.choiceColors?.[c]).map((c) => `${c}:${f.choiceColors![c]}`);
        if (cp.length > 0) ann.push(`@colors(${cp.join(",")})`);
      }
      const defRaw = (f.defaultValue ?? "").trim();
      if (f.type === "date" && defRaw.toLowerCase() === "today") ann.push("@default(today)");
      if (ann.length > 0) lines.push(`/// ${ann.join(" ")}`);
      let baseType = "string";
      let formatSuffix = "";
      let defExpr = "";
      if (f.type === "select") {
        baseType =
          choices.length > 0
            ? choices.map((c) => (/^[A-Za-z0-9_.-]+$/.test(c) ? c : q(c))).join(" | ")
            : "string";
        if (defRaw && (choices.length === 0 || choices.includes(defRaw))) {
          defExpr = /^[A-Za-z0-9_.-]+$/.test(defRaw) ? defRaw : q(defRaw);
        }
      } else if (f.type === "multiselect") {
        baseType = "[string]";
        const items = parseMultiValue(defRaw);
        if (items.length > 0) defExpr = `[${items.map(q).join(", ")}]`;
      } else if (f.type === "number") {
        baseType = "f64";
        if (/^-?\d+(\.\d+)?$/.test(defRaw)) defExpr = defRaw;
      } else if (f.type === "checkbox") {
        baseType = "bool";
        if (defRaw === "true") defExpr = "true";
      } else if (f.type === "date") {
        formatSuffix = " format date";
        if (/^\d{4}-\d{2}-\d{2}$/.test(defRaw)) defExpr = q(defRaw);
      } else if (f.type === "url") {
        formatSuffix = " format url";
        if (defRaw) defExpr = q(defRaw);
      } else if (f.type === "email") {
        formatSuffix = " format email";
        if (defRaw) defExpr = q(defRaw);
      } else if (f.type === "relation") {
        baseType = "i64";
        if (/^\d+$/.test(defRaw)) defExpr = defRaw;
      } else if (defRaw) {
        defExpr = /^[A-Za-z0-9_.-]+$/.test(defRaw) ? defRaw : q(defRaw);
      }
      const optMark = defExpr ? "" : "?";
      lines.push(`${cleanName}${optMark}: ${baseType}${defExpr ? ` = ${defExpr}` : ""}${formatSuffix}`);
    }
    const schemaDcf = lines.join("\n") || "notes?: string";
    try {
      const scopeId = block.container_id || null;
      const saved = await client().upsertModel(ws.id, modelName, schemaDcf, scopeId);
      const rest = models().filter((m) => m.id !== saved.id);
      setModels([...rest, saved].sort((a, b) => a.name.localeCompare(b.name)));
      const form = await client().getModelForm(ws.id, saved.name, saved.scope_node_id);
      setFormsByModelId((prev) => ({ ...prev, [saved.id]: form }));
      const nextCfg: Record<string, string> = { ...cfg, model: saved.name };
      delete nextCfg.fields_json;
      await commitBlock({ ...block, config_dcf: encodeFlatDcf(nextCfg) });
      showToast(`Promoted to model "${saved.name}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handlePromoteChecklistLine(node: TrackrNode, lineText: string, lineIdx: number) {
    const ws = workspace();
    if (!ws) return;
    const targetParentId = node.parent_id ?? activeContainerId() ?? rootContainers()[0]?.id ?? null;
    if (targetParentId === null) return;
    const colBlock = allBlocks().find(
      (b) => b.container_id === targetParentId && b.kind === "collection",
    );
    const colCfg = colBlock ? parseFlatDcf(colBlock.config_dcf) : {};
    const colModel = colCfg.model?.trim() || "";
    try {
      const created = await client().createNode(ws.id, {
        title: lineText,
        kind: "item",
        parent_id: targetParentId,
        body_md: "",
        models: colModel ? [colModel] : [],
        props: colModel ? resolveDefaultProps(formsByModel()[colModel]) : {},
      });
      setNodes((prev) => [...prev, created]);
      const lines = node.body_md.split("\n");
      if (lines[lineIdx] !== undefined) {
        lines[lineIdx] = lines[lineIdx].replace(lineText, `[[${created.title}]]`);
        void handleQuickBodyChange(node, lines.join("\n"));
      }
      showToast(`Promoted "${created.title}" to Collection item`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  function handleAddCollectionPropertyFromPage(node: TrackrNode, spec: CollectionFieldSpec) {
    const colBlock = owningCollectionsForNode(node)[0];
    if (colBlock) {
      void upsertCollectionField(colBlock, spec);
      showToast(`Added property "${spec.name}"`);
    }
  }

  function tabSpecForNode(n: TrackrNode): Omit<WorkspaceTab, "id"> {
    return buildTabSpecForNode(n, activeContainerId() ?? rootContainers()[0]?.id ?? n.id);
  }

  function openCollectionInCurrentTab(blk: ContainerBlock) {
    patchFocusedPaneTab({
      containerId: blk.container_id,
      containerTab: "layout",
      expandedBlockId: blk.id,
      openNodeId: null,
    });
  }

  function openCollectionInNewTab(blk: ContainerBlock) {
    openInNewTab({
      containerId: blk.container_id,
      containerTab: "layout",
      expandedBlockId: blk.id,
      openNodeId: null,
    });
  }

  function openCollectionInSplit(blk: ContainerBlock, replaceCurrentSplit = false) {
    openTargetInSplit(
      {
        containerId: blk.container_id,
        containerTab: "layout",
        expandedBlockId: blk.id,
        openNodeId: null,
        browseBaseModel: "",
      },
      replaceCurrentSplit,
    );
  }

  function openNodeInSplit(n: TrackrNode, replaceCurrentSplit = false) {
    openTargetInSplit(tabSpecForNode(n), replaceCurrentSplit);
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
  const automationCollections = createMemo(() => {
    const seen = new Map<string, string>();
    for (const b of allBlocks()) {
      if (b.kind !== "collection") continue;
      const cfg = parseFlatDcf(b.config_dcf);
      const tag = cfg.collection_tag;
      if (!tag || seen.has(tag)) continue;
      const host = nodesById().get(b.container_id);
      seen.set(tag, `${cfg.title || tag}${host ? ` · ${host.title}` : ""}`);
    }
    return [...seen].map(([value, label]) => ({ value, label }));
  });
  const automationContainers = createMemo(() => allContainers().map((c) => ({ value: String(c.id), label: c.title })));
  const automationHookUrl = (a: Automation) => `${activeUrl().replace(/\/+$/, "")}/api/v1/workspaces/${workspace()?.id ?? 0}/hooks/${a.id}`;
  const automationFormUrl = (a: Automation) => `${window.location.origin}${window.location.pathname}#form=${a.id}`;
  /** containerId: where a new automation lives (default: the active container). */
  function openAutomationEditor(initial: Automation | null, containerId?: number) {
    void autoActions.refreshSecrets();
    setAutoModal({ open: true, initial, containerId });
  }
  /** Pages and containers a report file can be attached to. */
  const automationPages = createMemo(() =>
    nodes()
      .filter((n) => !isTemplateNode(n) && !isTrashedNode(n))
      .map((n) => {
        const parent = n.parent_id !== null ? nodesById().get(n.parent_id) : undefined;
        return { value: String(n.id), label: parent ? `${n.title} · ${parent.title}` : n.title };
      })
      .sort((a, b) => a.label.localeCompare(b.label)),
  );
  /** Props of the Automations page and of Container Settings → Automations, for one container. */
  function automationPageProps(containerId: () => number | null): AutomationsPageProps {
    return {
      get automations() { return automations(); },
      get runs() { return autoActions.runs(); },
      get secrets() { return autoActions.secrets(); },
      get containerId() { return containerId(); },
      containerTitle: (id) => nodesById().get(id)?.title,
      hookUrl: automationHookUrl,
      formUrl: automationFormUrl,
      fileUrl: (url) => resolveBlobUrl(activeUrl(), url),
      onMount: () => {
        void autoActions.refreshRuns();
        void autoActions.refreshSecrets();
      },
      onNew: () => openAutomationEditor(null, containerId() ?? undefined),
      onEdit: (a) => openAutomationEditor(a),
      onRun: (a) => autoActions.runById(a.id),
      onToggle: (a) => void autoActions.toggle(a),
      onDelete: (a) => void autoActions.remove(a),
      onOpenForm: (a) => openIntakeForm(a),
      onOpenItem: (id) => {
        const n = nodesById().get(id);
        if (n) openNode(n);
        else showToast("That item no longer exists");
      },
      onSaveSecret: (name, value) => autoActions.saveSecret(name, value),
      onDeleteSecret: (name) => void autoActions.removeSecret(name),
      onNotify: (msg) => showToast(msg),
    };
  }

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

  function nearestSidebarContainerParentId(node: TrackrNode): number | null {
    const byId = nodesById();
    let pid = node.parent_id;
    let guard = 0;
    while (pid !== null && guard < 16) {
      const p = byId.get(pid);
      if (!p) break;
      if (isSidebarContainer(p) && p.id !== node.id) return p.id;
      pid = p.parent_id;
      guard++;
    }
    return null;
  }

  async function handleSwitchSurface(node: TrackrNode, target: "doc" | "grid") {
    // Canvas and full-page collection pages keep their own view.
    if (isCanvasPageNode(node) || isCollectionPage(node)) return;
    setNodeSettingsId(null);
    setExpandedBlockId(null);
    // A row that matches its collection's row view keeps the default; any
    // other page states its view.
    const colSurface = collectionDefaultSurfaceForNode(node);
    const savedSurface = colSurface && target === colSurface ? "" : target;
    const staysSidebarContainer = savedSurface === "grid";

    if (target === "grid") {
      if (staysSidebarContainer) {
        const parentContId = nearestSidebarContainerParentId(node);
        if (parentContId !== null) {
          setExpanded((prev) => ({ ...prev, [parentContId]: true }));
        }
        // Update focused pane's tab immediately so switching feels instantaneous
        patchFocusedPaneTab({
          containerId: node.id,
          openNodeId: null,
          containerTab: "layout",
          expandedBlockId: null,
        });
      } else if (focusedTab()?.containerId === node.id) {
        const fallbackParentId =
          nearestSidebarContainerParentId(node) ??
          rootContainers().find((c) => c.id !== node.id)?.id ??
          activeContainerId();
        patchFocusedPaneTab({
          containerId: fallbackParentId ?? undefined,
          openNodeId: node.id,
          containerTab: "layout",
          expandedBlockId: null,
        });
      } else {
        patchFocusedPaneTab({
          openNodeId: node.id,
          containerTab: "layout",
          expandedBlockId: null,
        });
      }
    } else if (focusedTab()?.containerId === node.id) {
      const fallbackParentId =
        nearestSidebarContainerParentId(node) ??
        rootContainers().find((c) => c.id !== node.id)?.id ??
        activeContainerId();
      patchFocusedPaneTab({
        containerId: fallbackParentId ?? undefined,
        openNodeId: node.id,
        containerTab: "layout",
        expandedBlockId: null,
      });
    }
    showToast(
      target === "grid"
        ? `Switched "${node.title}" → Container / Layout view (Alt+Shift+L)`
        : `Switched "${node.title}" → Page view (Alt+Shift+L)`,
    );
    await handleViewChange(node, savedSurface === "grid" ? "layout" : savedSurface === "doc" ? "text" : "");
  }

  function toggleCurrentNodeSurface() {
    const ft = focusedTab();
    const target =
      peekNode() ??
      (ft
        ? ft.openNodeId !== null
          ? (nodesById().get(ft.openNodeId) ?? null)
          : (nodesById().get(ft.containerId) ?? null)
        : null);
    if (!target || isCanvasPageNode(target)) return;
    if (peekNode()) setPeekState(null);
    const nextSurface: "doc" | "grid" = isLayoutSurface(target) ? "doc" : "grid";
    void handleSwitchSurface(target, nextSurface);
  }

  const [nodeSettingsId, setNodeSettingsId] = createSignal<number | null>(null);
  let lastSettingsNavKey = `${activeContainerId() ?? ""}:${openNodeId() ?? ""}`;
  createEffect(
    () => `${activeContainerId() ?? ""}:${openNodeId() ?? ""}`,
    (key) => {
      if (key === lastSettingsNavKey) return;
      lastSettingsNavKey = key;
      setNodeSettingsId(null);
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

  const containerReports = createMemo((): ContainerReportDef[] => {
    const cid = settingsHostNode()?.id ?? null;
    if (cid === null) return [];
    return allBlocks()
      .filter((b) => b.container_id === cid)
      .map(parseReportBlock)
      .filter((x): x is ContainerReportDef => x !== null);
  });

  const [settingsSection, setSettingsSection] = createSignal<ContainerSettingsTab>("general");

  const [autoModal, setAutoModal] = createSignal<AutoModalState | null>(null);
  /** Reports a generate_report step can render: the editing container's first, then the rest by name. */
  const automationReports = createMemo((): ReportOption[] => {
    const here = autoModal()?.initial?.containerId ?? autoModal()?.containerId ?? activeContainerId();
    return allBlocks()
      .map(parseReportBlock)
      .filter((r): r is ContainerReportDef => r !== null)
      .map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        kindLabel: REPORT_KIND_META[r.kind].shortLabel,
        params: r.docSpec?.params ?? [],
        containerId: r.containerId,
        containerTitle: nodesById().get(r.containerId)?.title ?? "?",
      }))
      .sort((a, b) => Number(b.containerId === here) - Number(a.containerId === here) || a.name.localeCompare(b.name));
  });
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
  type NavJumpEntry = { containerId: number | null; openNodeId: number | null };
  let navHistory: NavJumpEntry[] = [];
  let navHistoryIdx = -1;
  let navJumping = false;

  function recordNavJump(entry: NavJumpEntry) {
    if (navJumping) return;
    const cur = navHistory[navHistoryIdx];
    if (cur && cur.containerId === entry.containerId && cur.openNodeId === entry.openNodeId) {
      return;
    }
    navHistory = [...navHistory.slice(0, navHistoryIdx + 1), entry].slice(-50);
    navHistoryIdx = navHistory.length - 1;
  }

  function applyNavJump(entry: NavJumpEntry) {
    navJumping = true;
    try {
      setPeekState(null);
      patchActiveTab({
        ...(entry.containerId !== null ? { containerId: entry.containerId } : {}),
        openNodeId: entry.openNodeId,
        expandedBlockId: null,
        containerTab: "layout",
      });
    } finally {
      navJumping = false;
    }
  }

  function navJumpBack() {
    if (navHistoryIdx <= 0) return;
    navHistoryIdx -= 1;
    const target = navHistory[navHistoryIdx];
    if (target) applyNavJump(target);
  }

  function navJumpForward() {
    if (navHistoryIdx >= navHistory.length - 1) return;
    navHistoryIdx += 1;
    const target = navHistory[navHistoryIdx];
    if (target) applyNavJump(target);
  }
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

  async function handleUploadFile(file: File, nodeId?: number): Promise<Attachment | null> {
    const ws = workspace();
    if (!ws) return null;
    const maxBytes = 16 * 1024 * 1024;
    if (file.size > maxBytes) {
      showToast(`"${file.name}" exceeds the 16 MB upload limit`);
      return null;
    }
    try {
      markLocalMutation();
      const res = await client().uploadBlob(ws.id, file, file.name, nodeId ?? null);
      showToast(`Uploaded ${res.attachment.filename}`);
      return res.attachment;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      showToast(`Upload failed: ${msg}`);
      return null;
    }
  }

  async function handleListAttachments(nodeId: number): Promise<Attachment[]> {
    const ws = workspace();
    if (!ws) return [];
    try {
      const res = await client().listAttachments(ws.id, nodeId);
      return res.attachments;
    } catch {
      return [];
    }
  }

  async function handleDeleteAttachment(attachmentId: number): Promise<boolean> {
    const ws = workspace();
    if (!ws) return false;
    try {
      markLocalMutation();
      await client().deleteAttachment(ws.id, attachmentId);
      showToast("Attachment removed");
      return true;
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
      return false;
    }
  }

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

  function saveVaults(list: VaultConnection[]) {
    setVaults(list);
    try {
      localStorage.setItem(VAULTS_STORAGE_KEY, JSON.stringify(list));
    } catch {
      // ignore
    }
  }

  function addAndConnectVault(rawLabel: string, rawUrl: string, closePopover = true) {
    const url = normalizeVaultUrl(rawUrl);
    if (!url) return;
    const label = rawLabel.trim() || url.replace(/^https?:\/\//i, "");
    const next = [
      ...vaults().filter((v) => normalizeVaultUrl(v.url) !== url),
      { label, url },
    ];
    saveVaults(next);
    if (closePopover) {
      setVaultOpen(false);
      setAppSettingsOpen(false);
    }
    void connectTo(url);
  }

  function renameVault(url: string, nextLabel: string) {
    const clean = nextLabel.trim();
    if (!clean) return;
    const norm = normalizeVaultUrl(url);
    saveVaults(
      vaults().map((v) =>
        normalizeVaultUrl(v.url) === norm ? { ...v, label: clean } : v,
      ),
    );
    showToast(`Renamed server to "${clean}"`);
  }

  function removeVault(url: string) {
    const norm = normalizeVaultUrl(url);
    const removed = vaults().find((v) => normalizeVaultUrl(v.url) === norm);
    const next = vaults().filter((v) => normalizeVaultUrl(v.url) !== norm);
    saveVaults(next);

    if (normalizeVaultUrl(activeUrl()) === norm) {
      if (next.length > 0) {
        void connectTo(next[0].url);
      } else {
        setActiveUrl("");
        setConnected(false);
        setWorkspace(null);
        setServerWorkspaces([]);
        setNodes([]);
        setAllBlocks([]);
        setModels([]);
        setFormsByModelId({});
        setTabs([]);
        setActiveTabId("");
      }
    }
    showToast(`Removed "${removed?.label || url}"`);
  }

  async function handleCreateWorkspace(rawName: string) {
    const clean = rawName.trim();
    if (!clean || !connected()) return;
    try {
      const created = await client().createWorkspace(clean);
      setServerWorkspaces((prev) => [...prev, created]);
      setVaultOpen(false);
      setAppSettingsOpen(false);
      await connectTo(activeUrl(), created.id);
      showToast(`Created workspace "${created.name}"`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      showToast(
        msg.toLowerCase().includes("not found") || msg.includes("404")
          ? `${msg} — restart ./build/trackr serve to enable workspace management`
          : msg,
      );
    }
  }

  async function handleRenameWorkspace(ws: Workspace, rawName: string) {
    const clean = rawName.trim();
    if (!clean || clean === ws.name) return;
    try {
      const updated = await client().renameWorkspace(ws.id, clean);
      setServerWorkspaces(
        (prev) => prev.map((w) => (w.id === updated.id ? updated : w)),
      );
      if (workspace()?.id === updated.id) setWorkspace(updated);
      showToast(`Renamed workspace to "${updated.name}"`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      showToast(
        msg.toLowerCase().includes("not found") || msg.includes("404")
          ? `${msg} — restart ./build/trackr serve to enable workspace management`
          : msg,
      );
    }
  }

  async function handleDeleteWorkspace(ws: Workspace) {
    try {
      await client().deleteWorkspace(ws.id);
      const remaining = serverWorkspaces().filter((w) => w.id !== ws.id);
      setServerWorkspaces(remaining);
      if (workspace()?.id === ws.id && remaining.length > 0) {
        await connectTo(activeUrl(), remaining[0].id);
      }
      showToast(`Deleted workspace "${ws.name}"`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      showToast(
        msg.toLowerCase().includes("not found") || msg.includes("404")
          ? `${msg} — restart ./build/trackr serve to enable workspace management`
          : msg,
      );
    }
  }

  async function refreshContainerBlocks(wsId: number, containerId: number) {
    try {
      const res = await client().listBlocks(wsId, containerId);
      setAllBlocks((prev) => [
        ...prev.filter((b) => b.container_id !== containerId),
        ...res.blocks,
      ]);
    } catch {
      // ignore
    }
  }

  async function handlePromoteCollectionBlock(b: ContainerBlock) {
    const ws = workspace();
    if (!ws) return;
    try {
      const page = await client().promoteBlock(ws.id, b.id);
      await reloadWorkspaceData();
      showToast(`"${page.title}" is now its own page`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  /** Reloads nodes and blocks after something outside this tab (e.g. an automation run) changed them. */
  async function reloadWorkspaceData() {
    const ws = workspace();
    if (!ws) return;
    try {
      const [nRes, bRes] = await Promise.all([client().listNodes(ws.id), client().listAllBlocks(ws.id)]);
      setRawNodes((prev) => reconcileNodesById(prev, nRes.nodes));
      setAllBlocks((prev) => reconcileBlocksById(prev, bRes.blocks));
    } catch {
      // The regular event sync catches up.
    }
  }

  async function loadAllWorkspaceBlocks(c: TrackrClient, wsId: number, allNodes: TrackrNode[]) {
    try {
      const res = await c.listAllBlocks(wsId);
      setAllBlocks(res.blocks);
    } catch {
      // Fallback for older server binary without /blocks endpoint: fetch per container in parallel
      const containerIds = allNodes.filter((n) => isStandaloneHub(n)).map((n) => n.id);
      const lists = await Promise.all(
        containerIds.map((cid) => c.listBlocks(wsId, cid).then((r) => r.blocks).catch(() => [])),
      );
      setAllBlocks(lists.flat());
    }
  }

  async function connectTo(url: string, preferredWsId?: number, preferredContainerId?: number) {
    const normUrl = normalizeVaultUrl(url);
    if (!normUrl) {
      setConnecting(false);
      setConnected(false);
      return;
    }
    setActiveUrl(normUrl);
    cachedClient = new TrackrClient(normUrl);
    setConnecting(true);
    setGlobalError("");
    try {
      const c = cachedClient;
      const meta = await c.meta();
      setServerWorkspaces(meta.workspaces ?? []);
      const ws =
        (preferredWsId !== undefined
          ? meta.workspaces.find((w) => w.id === preferredWsId)
          : undefined) ??
        meta.workspaces[0] ??
        null;
      setWorkspace(ws);
      setServerVersion(meta.version);
      setConnected(true);
      if (ws) {
        setBlocksLoaded(false);
        saveLastSession({ url: normUrl, workspaceId: ws.id });
        const [mRes, nRes] = await Promise.all([c.listModels(ws.id), c.listNodes(ws.id)]);
        setModels(mRes.models);
        setRawNodes(nRes.nodes);

        // Hydrate workspace-scoped preferences (pinned items, default page template, vim mode) from SQLite settings_dcf
        const wsPrefs = parseFlatDcf(ws.settings_dcf || "");
        if (wsPrefs.pinned !== undefined) {
          const dbPinned = wsPrefs.pinned
            .split(",")
            .map((s) => Number(s.trim()))
            .filter((n) => Number.isFinite(n) && n > 0);
          setPinnedIdsRaw(dbPinned);
          saveJsonIds("trackr.pinned.v1", dbPinned);
        }
        if (wsPrefs.default_page_template !== undefined) {
          setDefaultPageTemplateIdRaw(wsPrefs.default_page_template.trim());
        }
        if (wsPrefs.sidebar_order !== undefined) {
          const dbOrder = wsPrefs.sidebar_order
            .split(",")
            .map((s) => Number(s.trim()))
            .filter((n) => Number.isFinite(n) && n > 0);
          setSidebarOrderRaw(dbOrder);
          saveJsonIds("trackr.sidebarOrder.v1", dbOrder);
        }
        if (wsPrefs.vim_mode !== undefined) {
          const dbVim =
            wsPrefs.vim_mode.trim().toLowerCase() === "true" || wsPrefs.vim_mode.trim() === "1";
          setVimMode(dbVim);
          try {
            localStorage.setItem("trackr_vim_mode", dbVim ? "1" : "0");
          } catch {
            // ignore
          }
        } else if (vimMode()) {
          // Migrate existing localStorage Vim preference into SQLite settings_dcf once
          persistWorkspaceSettings({ vimMode: true });
        }
        // Snapshot latest event cursor for live multi-tab / external sync
        eventCursorReady = false;
        void drainEventCursor(c, ws.id, 0)
          .then((latestSeq) => {
            lastSyncedEventSeq = latestSeq;
            eventCursorReady = true;
          })
          .catch(() => {
            eventCursorReady = true;
          });

        const loadedById: Record<number, ModelForm> = {};
        const [, formEntries] = await Promise.all([
          loadAllWorkspaceBlocks(c, ws.id, nRes.nodes),
          Promise.all(
            mRes.models.map(async (m) => {
              try {
                return [m.id, await c.getModelForm(ws.id, m.name, m.scope_node_id)] as const;
              } catch {
                return null;
              }
            }),
          ),
        ]);
        setBlocksLoaded(true);
        void autoActions.migrateLegacyBlocks();
        const liveIds = new Set(nodes().map((n) => n.id));
        const staleIds = new Set(
          [...recentIds(), ...pinnedIds()].filter((id) => !liveIds.has(id)),
        );
        pruneNodeIdsFromHistory(staleIds);
        for (const entry of formEntries) {
          if (entry) loadedById[entry[0]] = entry[1];
        }
        setFormsByModelId(loadedById);

        const rootContainer =
          (preferredContainerId !== undefined
            ? nRes.nodes.find((n) => n.id === preferredContainerId && isStandaloneHub(n))
            : undefined) ??
          nRes.nodes.find((n) => isStandaloneHub(n) && n.parent_id === null) ??
          nRes.nodes.find((n) => isStandaloneHub(n)) ??
          nRes.nodes[0] ??
          null;

        if (rootContainer) {
          saveLastSession({
            url: normUrl,
            workspaceId: ws.id,
            containerId: rootContainer.id,
          });
          const savedTabs = loadSavedTabsState(normUrl, ws.id);
          const restored =
            savedTabs &&
            reconcileSavedTabs(
              savedTabs,
              liveIds,
              new Set(allBlocks().map((b) => b.id)),
              rootContainer.id,
            );
          if (restored) {
            setTabs(restored.tabs);
            setActiveTabId(restored.activeTabId);
            setSplitTabId(restored.splitTabId);
            setSplitRatio(restored.splitRatio);
            setActivePane("primary");
          } else {
            const id = makeTabId();
            setTabs([
              {
                id,
                containerId: rootContainer.id,
                containerTab: "layout",
                expandedBlockId: null,
                openNodeId: null,
                browseBaseModel: "",
              },
            ]);
            setActiveTabId(id);
            setSplitTabId(null);
          }
          // Honor direct URL deep-link (#node/<id>) if present on initial load.
          // Read the hash first: flushing runs the title/hash sync effect, which rewrites it.
          // Solid batches writes, so flush before openNode reads the nodes and tabs set above.
          const hashNodeId = parseNodeIdFromHash(window.location.hash);
          if (hashNodeId !== null) suppressHashPush = true;
          try {
            flush();
          } finally {
            suppressHashPush = false;
          }
          if (hashNodeId !== null && liveIds.has(hashNodeId)) {
            const hashTarget = nRes.nodes.find((n) => n.id === hashNodeId);
            if (hashTarget) {
              suppressHashPush = true;
              try {
                openNode(hashTarget);
              } finally {
                suppressHashPush = false;
              }
            }
          }
          void ensureBlocksForSpace(ws.id, rootContainer, nRes.nodes, allBlocks());
        } else {
          setTabs([]);
          setActiveTabId("");
          setSplitTabId(null);
        }
      }
    } catch (e) {
      setConnected(false);
      setGlobalError(e instanceof Error ? e.message : String(e));
    } finally {
      setConnecting(false);
    }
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
    handleRunReportById, openDailyNote, openNode, activeContainer,
    setModalError, setContainerModal, setCreateModal,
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
    askConfirm, activeContainer, refreshContainerBlocks, activeTabId, setActiveTabId,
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
          containerTitle: cont?.title ?? "Container",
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

  // Actions — instant 0ms container switch (pane-aware when Split View is active!)
  function openContainer(c: TrackrNode) {
    recordRecent(c.id);
    if (splitTabId() && activePane() === "split") {
      patchFocusedPaneTab({
        containerId: c.id,
        containerTab: "layout",
        expandedBlockId: null,
        openNodeId: null,
      });
      const ws = workspace();
      if (ws) void ensureBlocksForSpace(ws.id, c, nodes(), allBlocks());
      return;
    }
    saveLastSession({
      url: activeUrl(),
      workspaceId: workspace()?.id,
      containerId: c.id,
    });
    setActiveContainerId(c.id);
    patchActiveTab({
      containerId: c.id,
      containerTab: "layout",
      expandedBlockId: null,
      openNodeId: null,
    });
    const ws = workspace();
    if (ws) void ensureBlocksForSpace(ws.id, c, nodes(), allBlocks());
  }

  function openNodeInNewTab(n: TrackrNode) {
    if (isSidebarContainer(n)) {
      openInNewTab({
        containerId: n.id,
        containerTab: "layout",
        expandedBlockId: null,
        openNodeId: null,
      });
      return;
    }
    const hostContainerId =
      n.parent_id ?? activeContainerId() ?? rootContainers()[0]?.id ?? n.id;
    openInNewTab({
      containerId: hostContainerId,
      containerTab: "layout",
      expandedBlockId: null,
      openNodeId: n.id,
    });
  }

  async function openDocTileAsPage(b: ContainerBlock, inNewTab = false) {
    const ws = workspace();
    if (!ws) return;
    const cfg = parseFlatDcf(b.config_dcf);
    let nodeId = Number(cfg.node_id || 0);
    let targetNode = nodeId > 0 ? nodes().find((n) => n.id === nodeId) : undefined;
    if (!targetNode) {
      const created = await client().createNode(ws.id, {
        title: cfg.title || "Notes",
        kind: "doc",
        parent_id: b.container_id,
        body_md: cfg.body || "",
      });
      setNodes((prev) => [...prev, created]);
      targetNode = created;
      cfg.node_id = String(created.id);
      await commitBlock({ ...b, config_dcf: encodeFlatDcf(cfg) }, false);
    }
    if (inNewTab) {
      openInNewTab({
        containerId: b.container_id,
        containerTab: "layout",
        expandedBlockId: null,
        openNodeId: targetNode.id,
      });
    } else {
      patchActiveTab({
        containerTab: "layout",
        expandedBlockId: null,
        openNodeId: targetNode.id,
      });
    }
  }

  async function handleUpdateNodeModels(node: TrackrNode, nextModels: string[]) {
    const ws = workspace();
    if (!ws) return;
    const prevModels = [...node.models];
    setNodes((prev) => prev.map((n) => (n.id === node.id ? { ...n, models: nextModels } : n)));
    try {
      const updated = await client().updateNode(ws.id, node.id, { models: nextModels });
      setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
    } catch (e) {
      setNodes((prev) => prev.map((n) => (n.id === node.id ? { ...n, models: prevModels } : n)));
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  function openModelEditorByName(
    modelName: string,
    autoAddField = false,
    scopeNodeId?: number | null,
  ) {
    const resolved =
      scopeNodeId !== undefined
        ? modelsForScope(scopeNodeId)
        : modelsForScope(settingsHostNode()?.id ?? null);
    const found =
      resolved.find((m) => m.name === modelName) ??
      models().find((m) => m.name === modelName) ??
      null;
    const scopeNode =
      found?.scope_node_id != null
        ? (nodesById().get(found.scope_node_id) ?? settingsHostNode())
        : scopeNodeId != null
          ? (nodesById().get(scopeNodeId) ?? settingsHostNode())
          : settingsHostNode();
    setModalError("");
    setModelModal({ open: true, initial: found, autoAddField, scopeNode });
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
    openNode,
    openNodeFromCollection,
    commitBlock,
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
    showToast, setGlobalError, updateNodeClearProps, rawNodes, setRawNodes,
    nodesById, setExpanded, ownedLocalItemsForBlock, setTabs, handleMoveNode,
    sortBySidebarOrder, setSidebarOrderRaw, persistWorkspaceSettings,
  });


  const peekNode = () => {
    const ps = peekState();
    return ps ? (nodes().find((n) => n.id === ps.nodeId) ?? null) : null;
  };

  const siblingsForNode = (node: TrackrNode, sourceBlockId?: number) =>
    resolveSiblingsForNode(node, nodes(), allBlocks(), sourceBlockId);

  function openNodeFromCollection(
    node: TrackrNode,
    block: ContainerBlock,
    mode: OpenDisplayMode,
  ) {
    if (isHub(node) || isLayoutSurface(node, block.id) || mode === "full") {
      setPeekState(null);
      openNode(node);
      return;
    }
    if (peekState() === null && document.activeElement instanceof HTMLElement) {
      peekReturnFocusEl = document.activeElement;
    }
    setPeekState({ nodeId: node.id, mode, sourceBlockId: block.id });
  }

  function handleChangePeekMode(nextMode: OpenDisplayMode) {
    const ps = peekState();
    const pn = peekNode();
    if (!ps || !pn) return;
    if (nextMode === "full") {
      setPeekState(null);
      openNode(pn);
    } else {
      setPeekState({ ...ps, mode: nextMode });
    }
  }

  function openNode(n: TrackrNode) {
    setPaletteOpen(false);
    setPeekState(null);
    if (isSidebarContainer(n)) {
      void openContainer(n);
      return;
    }
    recordRecent(n.id);
    if (splitTabId() && activePane() === "split") {
      const ft = focusedTab();
      const curCid = ft?.containerId ?? activeContainerId();
      const resolvedCid =
        curCid && nodesById().has(curCid)
          ? curCid
          : (n.parent_id ?? rootContainers()[0]?.id ?? n.id);
      patchFocusedPaneTab({
        containerId: resolvedCid,
        containerTab: "layout",
        expandedBlockId: null,
        openNodeId: n.id,
      });
      return;
    }
    const prevTab = activeTab();
    if (prevTab && navHistory.length === 0) {
      recordNavJump({ containerId: prevTab.containerId, openNodeId: prevTab.openNodeId });
    }
    // Every Item and Document opens seamlessly in the unified full-page Notion × Obsidian view!
    const curCid = activeContainerId();
    const resolvedCid =
      curCid && nodesById().has(curCid)
        ? curCid
        : (n.parent_id ?? rootContainers()[0]?.id ?? n.id);
    patchActiveTab({
      containerId: resolvedCid,
      containerTab: "layout",
      expandedBlockId: null,
      openNodeId: n.id,
    });
    recordNavJump({ containerId: activeTab()?.containerId ?? null, openNodeId: n.id });
  }

  // Page body saves go through one queue per node: a failed save keeps the typed text and
  // retries, and a late reply to an older save can't overwrite newer text.
  const bodySaves = createBodySaveQueue<TrackrNode>({
    // Only the body was saved: take its fields, so a reply can't undo a rename in flight.
    onSaved: (_key, updated) => {
      setNodes((prev) =>
        prev.map((n) =>
          n.id === updated.id ? { ...n, body_md: updated.body_md, updated_at: updated.updated_at } : n,
        ),
      );
    },
    onError: (key, err, attempt) => {
      if (attempt > 1) return;
      const id = Number(key.split(":")[1]);
      const title = nodesById().get(id)?.title ?? "page";
      const msg = err instanceof Error ? err.message : String(err);
      setGlobalError(`Couldn't save "${title}" (${msg}). Your text is kept; retrying…`);
    },
    onRecovered: () => {
      if (globalError().startsWith("Couldn't save \"")) setGlobalError("");
    },
    shouldRetry: (key) => {
      const [wsId, id] = key.split(":").map(Number);
      return workspace()?.id === wsId && nodesById().has(id);
    },
  });

  function saveBody(wsId: number, nodeId: number, body: string) {
    setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, body_md: body } : n)));
    return bodySaves.save(`${wsId}:${nodeId}`, body, (b) =>
      client().updateNode(wsId, nodeId, { body_md: b }),
    );
  }

  // An upload that ends after its page closed or changed: swap the placeholder in that
  // page's newest text (unsaved text first, else the server copy) and save it.
  async function finishUploadInNode(nodeId: number, placeholder: string, replacement: string) {
    const ws = workspace();
    if (!ws) return;
    let current = bodySaves.latestBody(`${ws.id}:${nodeId}`);
    if (current === undefined) {
      try {
        current = (await client().getNode(ws.id, nodeId)).body_md;
      } catch {
        current = nodesById().get(nodeId)?.body_md;
      }
      // Text typed while the page was being fetched wins over the server copy.
      current = bodySaves.latestBody(`${ws.id}:${nodeId}`) ?? current;
    }
    if (current === undefined || workspace()?.id !== ws.id) return;
    const next = swapUploadPlaceholder(current, placeholder, replacement);
    if (next !== current) await saveBody(ws.id, nodeId, next);
  }

  async function handleQuickBodyChange(node: TrackrNode, nextBody: string) {
    const ws = workspace();
    if (!ws || nextBody === node.body_md) return;
    const prevBody = node.body_md;
    const updated = await saveBody(ws.id, node.id, nextBody);
    if (!updated) return;
    pushHistory({
      label: `Edit "${node.title}"`,
      undo: async () => {
        await saveBody(ws.id, node.id, prevBody);
      },
      redo: async () => {
        await saveBody(ws.id, node.id, nextBody);
      },
    });
  }

  async function openWikilink(targetTitle: string, inNewTab = false) {
    const ref = parseWikilinkRef(targetTitle);
    const clean = ref.page.trim();
    if (!clean) return;
    const found = nodes().find((n) => n.title.trim().toLowerCase() === clean.toLowerCase());
    if (found) {
      if (ref.heading) {
        setPendingHeadingTarget({ nodeId: found.id, heading: ref.heading });
      } else {
        setPendingHeadingTarget(null);
      }
      if (inNewTab) openNodeInNewTab(found);
      else openNode(found);
      return;
    }
    const ws = workspace();
    const cur = activeContainer();
    if (!ws) return;
    try {
      const created = await client().createNode(ws.id, {
        title: clean,
        kind: "doc",
        parent_id: cur?.id ?? null,
        body_md: `# ${clean}\n\n`,
      });
      if (cur && !isCollectionPage(cur)) {
        const nextRowY = blocks().reduce((acc, b) => Math.max(acc, b.y + 1), 0);
        const docBlock = await client().upsertBlock(ws.id, cur.id, {
          kind: "doc",
          config_dcf: encodeFlatDcf({ title: clean, node_id: String(created.id) }),
          x: 0,
          y: nextRowY,
          w: 12,
          h: 2,
        });
        setAllBlocks((prev) => [...prev, docBlock]);
      }
      setNodes((prev) => [...prev, created]);
      showToast(`Created [[${clean}]]`);
      if (inNewTab) openNodeInNewTab(created);
      else setOpenNodeId(created.id);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  // Block saves go out one at a time per block, and a server response is only
  // applied when no newer local edit of that block exists. Otherwise an older
  // response overwrites a newer optimistic config, and the next edit (which
  // reads the live block) builds on the reverted one and loses the change.
  const blockSaveSeq = new Map<number, number>();
  const blockSaveChain = new Map<number, Promise<unknown>>();
  function saveBlockInOrder(wsId: number, containerId: number, b: ContainerBlock) {
    const seq = (blockSaveSeq.get(b.id) ?? 0) + 1;
    blockSaveSeq.set(b.id, seq);
    const before = blockSaveChain.get(b.id) ?? Promise.resolve();
    const done = before
      .catch(() => undefined)
      .then(() =>
        client().upsertBlock(wsId, b.container_id || containerId, {
          id: b.id,
          kind: b.kind,
          config_dcf: b.config_dcf,
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
        }),
      );
    blockSaveChain.set(b.id, done);
    void done.finally(() => {
      if (blockSaveChain.get(b.id) === done) blockSaveChain.delete(b.id);
    }).catch(() => undefined);
    return { seq, done };
  }

  function blockDiffers(cur: ContainerBlock | undefined, saved: ContainerBlock): boolean {
    return (
      !cur ||
      cur.container_id !== saved.container_id ||
      cur.x !== saved.x ||
      cur.y !== saved.y ||
      cur.w !== saved.w ||
      cur.h !== saved.h ||
      cur.config_dcf !== saved.config_dcf ||
      cur.kind !== saved.kind
    );
  }

  async function applyBlockState(wsId: number, containerId: number, b: ContainerBlock) {
    setAllBlocks((prev) => prev.map((x) => (x.id === b.id ? b : x)));
    const { seq, done } = saveBlockInOrder(wsId, containerId, b);
    const saved = await done;
    if (blockSaveSeq.get(saved.id) !== seq) return;
    if (blockDiffers(allBlocks().find((x) => x.id === saved.id), saved)) {
      setAllBlocks((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
    }
  }

  async function applyBlocksState(
    wsId: number,
    fallbackContainerId: number,
    updates: ContainerBlock[],
  ) {
    const byId = new Map(updates.map((b) => [b.id, b]));
    setAllBlocks((prev) => prev.map((x) => byId.get(x.id) ?? x));
    const pending = updates.map((b) => saveBlockInOrder(wsId, fallbackContainerId, b));
    const saved = await Promise.all(pending.map((p) => p.done));
    const curMap = new Map(allBlocks().map((x) => [x.id, x]));
    const savedMap = new Map<number, ContainerBlock>();
    saved.forEach((s, i) => {
      if (blockSaveSeq.get(s.id) === pending[i].seq && blockDiffers(curMap.get(s.id), s)) {
        savedMap.set(s.id, s);
      }
    });
    if (savedMap.size > 0) {
      setAllBlocks((prev) => prev.map((x) => savedMap.get(x.id) ?? x));
    }
  }

  async function commitBlocks(updates: ContainerBlock[], label = "Rearrange layout") {
    const ws = workspace();
    const fallbackHostId =
      updates[0]?.container_id || activeLayoutHostNode()?.id || activeContainer()?.id || 0;
    if (!ws || !fallbackHostId || updates.length === 0) return;
    const prevSnaps = updates
      .map((u) => allBlocks().find((x) => x.id === u.id))
      .filter((x): x is ContainerBlock => Boolean(x))
      .map((x) => ({ ...x }));
    const nextSnaps = updates.map((x) => ({ ...x }));
    try {
      await applyBlocksState(ws.id, fallbackHostId, nextSnaps);
      if (prevSnaps.length > 0) {
        pushHistory({
          label,
          undo: () => applyBlocksState(ws.id, fallbackHostId, prevSnaps),
          redo: () => applyBlocksState(ws.id, fallbackHostId, nextSnaps),
        });
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      await refreshContainerBlocks(ws.id, fallbackHostId);
    }
  }

  async function commitBlock(b: ContainerBlock, recordHistory = true) {
    const ws = workspace();
    const hostId = b.container_id || activeLayoutHostNode()?.id || activeContainer()?.id || 0;
    if (!ws || !hostId) return;
    const before = allBlocks().find((x) => x.id === b.id);
    try {
      await applyBlockState(ws.id, hostId, b);
      if (recordHistory && before) {
        const prevSnap = { ...before };
        const nextSnap = { ...b };
        const moved = prevSnap.x !== nextSnap.x || prevSnap.y !== nextSnap.y;
        const resized = prevSnap.w !== nextSnap.w || prevSnap.h !== nextSnap.h;
        const label = moved ? "Move block" : resized ? "Resize block" : "Update block";
        pushHistory({
          label,
          undo: () => applyBlockState(ws.id, hostId, prevSnap),
          redo: () => applyBlockState(ws.id, hostId, nextSnap),
        });
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      await refreshContainerBlocks(ws.id, hostId);
    }
  }

  async function handleSaveDocBlock(b: ContainerBlock, body: string) {
    const ws = workspace();
    const hostId = b.container_id || activeLayoutHostNode()?.id || activeContainer()?.id || 0;
    if (!ws || !hostId) return;
    const cfg = parseFlatDcf(b.config_dcf);
    const nodeId = Number(cfg.node_id || 0);
    try {
      if (nodeId > 0) {
        const existing = nodes().find((n) => n.id === nodeId);
        const prevBody = existing?.body_md ?? "";
        if (prevBody === body) return;
        // Optimistic update
        setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, body_md: body } : n)));
        const updated = await client().updateNode(ws.id, nodeId, { body_md: body });
        setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        pushHistory({
          label: `Edit "${cfg.title || "Doc"}"`,
          undo: async () => {
            setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, body_md: prevBody } : n)));
            const r = await client().updateNode(ws.id, nodeId, { body_md: prevBody });
            setNodes((prev) => prev.map((n) => (n.id === r.id ? r : n)));
          },
          redo: async () => {
            setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, body_md: body } : n)));
            const r = await client().updateNode(ws.id, nodeId, { body_md: body });
            setNodes((prev) => prev.map((n) => (n.id === r.id ? r : n)));
          },
        });
      } else {
        const created = await client().createNode(ws.id, {
          title: cfg.title || "Notes",
          kind: "doc",
          parent_id: hostId,
          body_md: body,
        });
        setNodes((prev) => [...prev, created]);
        cfg.node_id = String(created.id);
        await commitBlock({ ...b, config_dcf: encodeFlatDcf(cfg) }, false);
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  /** Sets a page's view ("" = the default where it lives), with undo. */
  async function handleViewChange(node: TrackrNode, view: PageView | "") {
    const ws = workspace();
    if (!ws) return;
    const prevView = node.view_mode;
    // Pages saved before views existed keep their choice in _surface; clear it.
    const legacy = node.props._surface !== undefined ? { _surface: null } : undefined;
    const apply = async (v: string, props?: Record<string, PropValue | null>) => {
      setNodes((prev) => prev.map((n) => (n.id === node.id ? { ...n, view_mode: v } : n)));
      const r = await client().updateNode(ws.id, node.id, { view_mode: v, ...(props ? { props } : {}) });
      setNodes((prev) => prev.map((n) => (n.id === r.id ? r : n)));
    };
    try {
      await apply(view, legacy);
      markLocalMutation();
      if (prevView !== view) {
        pushHistory({
          label: `Change the view of "${node.title}"`,
          undo: () => apply(prevView),
          redo: () => apply(view),
        });
      }
    } catch (e) {
      setNodes((prev) => prev.map((n) => (n.id === node.id ? node : n)));
      showToast(`Could not change the view: ${(e as Error).message}`);
    }
  }

  async function handleQuickPropChange(node: TrackrNode, key: string, val: PropValue) {
    const ws = workspace();
    if (!ws) return;
    const prevVal = node.props[key];
    const prevNode = node;
    // Optimistic UI update on frame 0!
    setNodes(
      (prev) => prev.map((n) => (n.id === node.id ? { ...n, props: { ...n.props, [key]: val } } : n)),
    );
    try {
      const updated = await client().updateNode(ws.id, node.id, { props: { [key]: val } });
      setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      markLocalMutation();
      if (prevVal !== val) {
        const undoVal: PropValue = prevVal !== undefined ? prevVal : "";
        pushHistory({
          label: `Set ${key} on "${node.title}"`,
          undo: async () => {
            setNodes(
              (prev) => prev.map((n) =>
                n.id === node.id ? { ...n, props: { ...n.props, [key]: undoVal } } : n,
              ),
            );
            const r = await client().updateNode(ws.id, node.id, { props: { [key]: undoVal } });
            setNodes((prev) => prev.map((n) => (n.id === r.id ? r : n)));
          },
          redo: async () => {
            setNodes(
              (prev) => prev.map((n) =>
                n.id === node.id ? { ...n, props: { ...n.props, [key]: val } } : n,
              ),
            );
            const r = await client().updateNode(ws.id, node.id, { props: { [key]: val } });
            setNodes((prev) => prev.map((n) => (n.id === r.id ? r : n)));
          },
        });
      }
    } catch (e) {
      // Rollback cleanly if validation failed
      setNodes((prev) => prev.map((n) => (n.id === prevNode.id ? prevNode : n)));
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  // Rewrites [[from]] links to [[to]] on the server. Each body is fetched fresh right before
  // it is rewritten (the local cache can be stale while an editor is focused), so edits made
  // elsewhere are kept. A node that changes between the fetch and the write is retried once,
  // then skipped. Nodes with a queued local save are rewritten from that newer text instead.
  async function rewriteLinksOnServer(
    wsId: number,
    from: string,
    to: string,
    onlyIds?: ReadonlySet<number>,
  ): Promise<{ ids: number[]; links: number; skipped: number }> {
    const candidateIds = onlyIds
      ? [...onlyIds]
      : (await client().listNodes(wsId)).nodes
          .filter((n) => !isTrashedNode(n) && n.body_md?.includes("[["))
          .map((n) => n.id);
    const ids: number[] = [];
    let links = 0;
    let skipped = 0;
    await Promise.all(
      candidateIds.map(async (id) => {
        const key = `${wsId}:${id}`;
        // A node with a queued local save: rewrite that newer text and queue it after.
        const rewriteQueued = () => {
          const queued = bodySaves.latestBody(key);
          if (queued === undefined) return false;
          const res = rewriteWikilinksInMarkdown(queued, from, to);
          if (res.count > 0) {
            ids.push(id);
            links += res.count;
            void saveBody(wsId, id, res.next);
          }
          return true;
        };
        if (rewriteQueued()) return;
        try {
          for (let attempt = 0; attempt < 2; attempt++) {
            const fresh = await client().getNode(wsId, id);
            const res = rewriteWikilinksInMarkdown(fresh.body_md, from, to);
            if (res.count === 0) return;
            const check = await client().getNode(wsId, id);
            if (rewriteQueued()) return;
            if (check.updated_at !== fresh.updated_at || check.body_md !== fresh.body_md) continue;
            const updated = await client().updateNode(wsId, id, { body_md: res.next });
            setRawNodes((prev) =>
              prev.map((n) =>
                n.id === updated.id ? { ...n, body_md: updated.body_md, updated_at: updated.updated_at } : n,
              ),
            );
            ids.push(id);
            links += res.count;
            return;
          }
        } catch {
          // Counted as skipped below; the rename itself still stands.
        }
        skipped++;
      }),
    );
    return { ids, links, skipped };
  }

  async function handleQuickRename(node: TrackrNode, nextTitle: string) {
    const ws = workspace();
    if (!ws || !nextTitle.trim() || nextTitle.trim() === node.title) return;
    const prevTitle = node.title;
    const clean = nextTitle.trim();
    const unsafe = wikilinkUnsafeTitleChars(clean);
    if (unsafe.length > 0) {
      setGlobalError(
        `Page titles can't contain ${unsafe.join(" ")} because [[links]] use them. "${prevTitle}" was not renamed.`,
      );
      return;
    }

    const setTitle = (title: string) =>
      setRawNodes((prev) => prev.map((n) => (n.id === node.id ? { ...n, title } : n)));
    const renameOnServer = async (from: string, to: string, onlyIds?: ReadonlySet<number>) => {
      setTitle(to);
      try {
        const updatedSelf = await client().updateNode(ws.id, node.id, { title: to });
        setRawNodes((prev) =>
          prev.map((n) =>
            n.id === updatedSelf.id
              ? { ...n, title: updatedSelf.title, updated_at: updatedSelf.updated_at }
              : n,
          ),
        );
      } catch (e) {
        setTitle(from);
        throw e;
      }
      return rewriteLinksOnServer(ws.id, from, to, onlyIds);
    };
    const reportSkipped = (to: string, from: string, skipped: number) => {
      if (skipped === 0) return false;
      setGlobalError(
        `Renamed to "${to}", but ${skipped} page${skipped === 1 ? "" : "s"} couldn't be updated and still link to "${from}".`,
      );
      return true;
    };

    try {
      const result = await renameOnServer(prevTitle, clean);
      const changedIds = new Set(result.ids);
      pushHistory({
        label:
          result.links > 0 ? `Rename "${prevTitle}" (${result.links} links)` : `Rename "${prevTitle}"`,
        undo: async () => {
          const r = await renameOnServer(clean, prevTitle, changedIds);
          reportSkipped(prevTitle, clean, r.skipped);
        },
        redo: async () => {
          const r = await renameOnServer(prevTitle, clean, changedIds);
          reportSkipped(clean, prevTitle, r.skipped);
        },
      });

      if (!reportSkipped(clean, prevTitle, result.skipped) && result.links > 0) {
        showToast(
          `Renamed to "${clean}" · updated ${result.links} link${result.links === 1 ? "" : "s"}`,
          true,
        );
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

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

  async function saveCurrentContainerAsTemplate(
    name: string,
    description = "",
    source: TrackrNode | null = activeContainer(),
  ) {
    const ws = workspace();
    const cur = source;
    const hostContainer =
      rootContainers()[0] ?? cur ?? nodes().find((n) => isStandaloneHub(n));
    if (!ws || !cur || !hostContainer) return;
    const cleanName = name.trim() || `${cur.title} Template`;
    const specs: TemplateBlockSpec[] = canvasBlocksForNode(cur.id).map((b) => {
      const cfg = parseFlatDcf(b.config_dcf);
      if (b.kind === "doc") {
        const nid = Number(cfg.node_id || 0);
        const docNode = nid > 0 ? nodes().find((n) => n.id === nid) : undefined;
        const stripped = { ...cfg };
        delete stripped.node_id;
        return {
          source_id: b.id,
          kind: b.kind,
          config_dcf: encodeFlatDcf(stripped),
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
          doc_title: docNode?.title || cfg.title || "Notes",
          doc_body: docNode?.body_md ?? "",
        };
      }
      if (b.kind === "container") {
        const stripped = { ...cfg };
        delete stripped.container_id;
        return {
          source_id: b.id,
          kind: b.kind,
          config_dcf: encodeFlatDcf(stripped),
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
        };
      }
      return {
        source_id: b.id,
        kind: b.kind,
        config_dcf: b.config_dcf,
        x: b.x,
        y: b.y,
        w: b.w,
        h: b.h,
      };
    });
    const saved = await client().upsertBlock(ws.id, hostContainer.id, {
      kind: "template",
      config_dcf: encodeTemplateConfig({
        name: cleanName,
        description: description.trim(),
        blocks: specs,
      }),
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    });
    setAllBlocks((prev) => [...prev, saved]);
    showToast(`Saved template "${cleanName}" (${specs.length} blocks)`);
  }

  async function deleteTemplate(tpl: ContainerTemplate) {
    const ws = workspace();
    const blk = allBlocks().find((b) => b.id === tpl.id);
    if (!ws || !blk) return;
    setAllBlocks((prev) => prev.filter((b) => b.id !== tpl.id));
    try {
      await client().deleteBlock(ws.id, blk.container_id, blk.id);
      showToast(`Deleted template "${tpl.name}"`);
    } catch {
      await refreshContainerBlocks(ws.id, blk.container_id);
    }
  }

  async function instantiateTemplateIntoContainer(containerId: number, templateId: number) {
    const ws = workspace();
    const tpl = templates().find((t) => t.id === templateId);
    if (!ws || !tpl) return;
    const cloned = await instantiateTemplateSpecsToContainer({
      client: client(),
      workspaceId: ws.id,
      targetNodeId: containerId,
      specs: tpl.blocks,
    });
    if (cloned.createdNodes.length > 0) setNodes((prev) => [...prev, ...cloned.createdNodes]);
    if (cloned.createdBlocks.length > 0) setAllBlocks((prev) => [...prev, ...cloned.createdBlocks]);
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

  async function saveContainerReport(
    def: Omit<ContainerReportDef, "id" | "containerId">,
    existingId?: number,
  ) {
    const ws = workspace();
    const cur = settingsHostNode();
    if (!ws || !cur) return;
    const saved = await client().upsertBlock(ws.id, cur.id, {
      id: existingId,
      kind: "report",
      config_dcf: encodeReportConfig(def),
      x: 0,
      y: 0,
      w: 0,
      h: 0,
    });
    if (existingId) {
      setAllBlocks((prev) => prev.map((b) => (b.id === saved.id ? saved : b)));
    } else {
      setAllBlocks((prev) => [...prev, saved]);
    }
    showToast(`Saved report "${def.name}"`);
  }

  async function deleteContainerReport(out: ContainerReportDef) {
    const ws = workspace();
    if (!ws) return;
    await client().deleteBlock(ws.id, out.containerId, out.id);
    setAllBlocks((prev) => prev.filter((b) => b.id !== out.id));
    showToast(`Deleted report "${out.name}"`);
  }

  async function handleRunReportById(reportId: number) {
    const blk = allBlocks().find((b) => b.id === reportId && isReportBlock(b));
    const out = blk ? parseReportBlock(blk) : null;
    if (!out) {
      showToast("That report no longer exists");
      return;
    }
    const container = nodesById().get(out.containerId) ?? activeContainer();
    if (!container) return;
    const [{ executeDocumentReport }, { specForReport }] = await Promise.all([import("./reportRunner"), import("./reportStudio")]);
    if (specForReport(out, container, nodes()).params.length > 0) {
      setRunReportModal({ output: out, container });
      return;
    }
    showToast(executeDocumentReport(out, container, nodes(), allBlocks(), undefined, formsForScope(container.id)).detail);
  }


  async function handleDeleteModel(m: Model) {
    const ws = workspace();
    if (!ws) return;
    setModalError("");
    try {
      try {
        await client().deleteModelById(ws.id, m.id);
      } catch {
        // Fallback for pre-restart server binary without /models/by-id/:id
        await client().deleteModel(ws.id, m.name, m.scope_node_id);
      }
      const remaining = models().filter((x) => x.id !== m.id);
      setModels(remaining);
      const nextFormsById = { ...formsByModelId() };
      delete nextFormsById[m.id];
      setFormsByModelId(nextFormsById);
      const stillHasSameName = remaining.some((x) => x.name === m.name);
      if (!stillHasSameName) {
        setNodes(
          (prev) => prev.map((n) =>
            n.models.includes(m.name)
              ? { ...n, models: n.models.filter((x) => x !== m.name) }
              : n,
          ),
        );
      }
      if (modelModal()?.initial?.id === m.id) {
        setModelModal(null);
      }
      if (browseBaseModel() === m.name && !stillHasSameName) {
        setBrowseBaseModel("");
        if (containerTab() === "base") setContainerTab("layout");
      }
      showToast(`Deleted model "${m.name}"`);
    } catch (e) {
      const rawMsg = e instanceof Error ? e.message : String(e);
      const hint =
        rawMsg.toLowerCase().includes("not found") || rawMsg.includes("404")
          ? `${rawMsg} — restart ./build/trackr serve if running an older server build`
          : rawMsg;
      setModalError(hint);
      showToast(hint);
    }
  }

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

  // NodePageView props shared by the main pane, the split pane and the Peek
  // Card. Everything here acts on `node`; `sourceBlockId` is the collection block
  // the page was opened from, when known. Each call site adds its own
  // navigation (back, open, siblings, settings, display mode).
  function sharedPageProps(node: () => TrackrNode, sourceBlockId: () => number | undefined = () => undefined) {
    return {
      get node() { return node(); },
      get allNodes() { return nodes(); },
      onRunReportById: (id: number) => void handleRunReportById(id),
      get availableModels() { return modelsForScope(node().id); },
      get formsByModel() { return formsForScope(node().id); },
      get collectionFields() { return collectionFieldsForNode(node()); },
      get pageTemplates() { return pageTemplates(); },
      get defaultFullWidth() { return collectionDefaultFullWidthForNode(node(), sourceBlockId()); },
      get siblingNodes() { return siblingsForNode(node(), sourceBlockId()); },
      get scrollToHeading() {
        const target = pendingHeadingTarget();
        return target?.nodeId === node().id ? target.heading : null;
      },
      get vimMode() { return vimMode(); },
      get templateContextLabel() { return templateContextLabelForNode(node()); },
      get isDefaultTemplate() { return isTemplateNodeDefault(node()); },
      get isPinned() { return isPinned(node().id); },
      get nodeWorkflowCount() { return workflowCountForNode(node().id); },
      get collectionBadgeLabel() { return collectionBadgeLabelForNode(node()); },
      get onAddCollectionProperty() {
        return owningCollectionsForNode(node()).length > 0
          ? handleAddCollectionPropertyFromPage
          : undefined;
      },
      get blobBaseUrl() { return activeUrl(); },
      get docBlocks() { return docBlocksForNode(node().id); },
      get allBlocks() { return allBlocks(); },
      onOpenNodeNewTab: openNodeInNewTab,
      onClickTag: openTagSearch,
      onEditModel: (mName: string) => openModelEditorByName(mName, false, node().id),
      onUpdateModels: (n: TrackrNode, nextModels: string[]) => void handleUpdateNodeModels(n, nextModels),
      onUpdateTitle: (n: TrackrNode, t: string) => void handleQuickRename(n, t),
      onUpdateBody: (n: TrackrNode, b: string) => void handleQuickBodyChange(n, b),
      onFinishUploadInNode: (id: number, ph: string, rep: string) => void finishUploadInNode(id, ph, rep),
      onUpdateProp: ((n, k, v) => void handleQuickPropChange(n, k, v)) satisfies NodePageViewProps["onUpdateProp"],
      onSaveAsTemplate: (n: TrackrNode) => void handleSavePageAsTemplate(n),
      onToggleDefaultTemplate: (n: TrackrNode) => void handleToggleDefaultTemplateNode(n),
      onUseTemplate: (n: TrackrNode) => void handleUseTemplateNode(n),
      onTogglePin: (n: TrackrNode) => togglePin(n.id, n.title),
      onPromoteChecklistLine: ((n, txt, idx) => void handlePromoteChecklistLine(n, txt, idx)) satisfies NodePageViewProps["onPromoteChecklistLine"],
      onMoveToCollection: (n: TrackrNode) => setMoveNodeTarget(n),
      onUploadFile: handleUploadFile,
      onListAttachments: handleListAttachments,
      onDeleteAttachment: handleDeleteAttachment,
      onAddDocCollection: handleAddDocCollection,
      onAddDocContainer: handleAddDocContainer,
      onAddDocNode: handleAddDocNode,
      onCreateSubPage: handleCreateSubPageInNode,
      onAddDocColumns: handleAddDocColumns,
      onAddDocSection: handleAddDocSection,
      onAddDocButton: handleAddDocButton,
      onAddDocCanvas: handleAddDocCanvas,
      onRunButtonBlock: handleRunButtonBlock,
      onCommitBlock: (b: ContainerBlock) => void commitBlock(b),
      onEditBlock: (b: ContainerBlock) => setEditBlockModal(b),
      onMoveBlock: (b: ContainerBlock) => setMoveParentTarget({ kind: "block", block: b }),
      onDeleteBlock: (id: number) => void handleDeleteBlock(id),
      onQuickCreateItem: handleQuickCreate,
      onDeleteItem: (n: TrackrNode) => void handleDeletePageNode(n),
      onDuplicateItem: (n: TrackrNode) => void handleDuplicateNode(n),
      onUpsertCollectionField: ((b, spec, prevName, choiceRenames) =>
        void upsertCollectionField(b, spec, prevName, choiceRenames)) satisfies NodePageViewProps["onUpsertCollectionField"],
      onRenameExtraField: (b: ContainerBlock, oldN: string, newN: string) => void renameExtraFieldOnBlock(b, oldN, newN),
      onDeleteExtraField: (b: ContainerBlock, fn: string) => void deleteExtraFieldOnBlock(b, fn),
      onCreateItemFromTemplate: ((b, tpl) => void handleCreateItemFromTemplate(b, tpl)) satisfies NodePageViewProps["onCreateItemFromTemplate"],
      onNewCollectionTemplate: (b: ContainerBlock) => void handleNewCollectionTemplate(b),
      onEditCollectionTemplate: ((b, tpl) => void handleEditCollectionTemplate(b, tpl)) satisfies NodePageViewProps["onEditCollectionTemplate"],
      onDeleteCollectionTemplate: ((b, tpl) => void handleDeleteCollectionTemplate(b, tpl)) satisfies NodePageViewProps["onDeleteCollectionTemplate"],
      onSaveCollectionTemplates: ((b, list) => void handleSaveCollectionTemplates(b, list)) satisfies NodePageViewProps["onSaveCollectionTemplates"],
      onDropNodesToCollectionBlock: (ids: number[], blk: ContainerBlock) => void handleDropNodesToCollectionBlock(ids, blk),
      onDropNodesToContainer: (ids: number[], cid: number) => void handleDropNodesToContainer(ids, cid),
      onDropNodesToHostPage: ((ids, host) => handleDropNodesToHostPage(ids, host)) satisfies NodePageViewProps["onDropNodesToHostPage"],
      onOpenCreateModal: ((opts) => {
        setModalError("");
        setCreateModal(opts);
      }) satisfies NodePageViewProps["onOpenCreateModal"],
    } satisfies Partial<NodePageViewProps>;
  }

  // ContainerSettingsView props shared by the page settings view and both
  // panes' container settings. Everything here acts on `container`; each call
  // site adds its own back, delete, browse and open navigation.
  function sharedSettingsProps(container: () => TrackrNode) {
    return {
      get container() { return container(); },
      get workspaceId() { return workspace()?.id ?? 1; },
      get apiBaseUrl() { return activeUrl(); },
      get section() { return settingsSection(); },
      onChangeSection: setSettingsSection,
      onNotify: showToast,
      get canvasBlocks() { return canvasBlocksForNode(container().id); },
      get allBlocks() { return allBlocks(); },
      get allNodes() { return nodes(); },
      get templates() { return templates(); },
      get models() { return modelsForScope(container().id); },
      get formsByModel() { return formsForScope(container().id); },
      onRenameContainer: async (nextTitle: string) => {
        await handleQuickRename(container(), nextTitle);
      },
      onToggleFullWidth: (fw: boolean) => void handleQuickPropChange(container(), "full_width", fw),
      onMoveContainer: () => setMoveParentTarget({ kind: "container", node: container() }),
      onSaveLayoutTemplate: async (name: string) => {
        const target = container();
        if (isStandaloneHub(target)) {
          await saveCurrentContainerAsTemplate(name, "", target);
        } else {
          await handleSavePageAsTemplate(target);
        }
      },
      onDeleteLayoutTemplate: async (tpl: ContainerTemplate) => {
        await deleteTemplate(tpl);
      },
      onExportBlueprint: () => openBlueprint(),
      onNewModel: () => {
        setModalError("");
        setModelModal({ open: true, initial: null, scopeNode: container() });
      },
      onEditModel: (m: Model) => {
        const target = container();
        const sc = m.scope_node_id != null ? (nodesById().get(m.scope_node_id) ?? target) : target;
        setModalError("");
        setModelModal({ open: true, initial: m, scopeNode: sc });
      },
      onDeleteModel: handleDeleteModel,
      onBulkImport: handleBulkImport,
      get reports() { return containerReports(); },
      onSaveReport: saveContainerReport,
      onDeleteReport: deleteContainerReport,
      get openStudioFor() { return studioRequest(); },
      onStudioOpened: () => setStudioRequest(null),
      automationProps: automationPageProps(() => container().id),
    } satisfies Partial<ContainerSettingsViewProps>;
  }

  // EmptyTabView props shared by both panes; each pane adds its own open and graph handlers.
  function sharedEmptyTabProps() {
    const liveNodes = (ids: number[]) =>
      ids
        .map((id) => nodesById().get(id))
        .filter((n): n is TrackrNode => Boolean(n && !isTemplateNode(n)));
    return {
      get pinnedNodes() { return liveNodes(pinnedIds()); },
      get recentNodes() { return liveNodes(recentIds()); },
      get rootContainers() { return rootContainers(); },
      nodeIconOf,
      onOpenQuickOpen: () => setPaletteMode("open"),
      onOpenQuickCapture: () => setQuickCaptureOpen(true),
      onNewPage: () => void instantCreateDoc(),
      onNewContainer: () => {
        setModalError("");
        setContainerModal({ parentId: null, parentLabel: workspace()?.name ?? "Workspace" });
      },
      onOpenDailyNote: () => void openDailyNote(),
    };
  }

  // GridCanvas props shared by the main and split panes. Everything here acts
  // on `host`, the node that pane shows. Each pane adds its own navigation,
  // focus and expanded-block state at the call site.
  function sharedCanvasProps(host: () => TrackrNode) {
    return {
      get container() { return host(); },
      get defaultFullWidth() { return collectionDefaultFullWidthForNode(host()); },
      get allBlocks() { return allBlocks(); },
      get allNodes() { return nodes(); },
      get formsByModel() { return formsForScope(host().id); },
      get collectionFields() { return collectionFieldsForNode(host()); },
      get onAddCollectionProperty() {
        return owningCollectionsForNode(host()).length > 0
          ? handleAddCollectionPropertyFromPage
          : undefined;
      },
      onSaveContainerBody: (nextBody: string) => void handleQuickBodyChange(host(), nextBody),
      onSaveAsTemplate: () => void handleSavePageAsTemplate(host()),
      get templateContextLabel() { return templateContextLabelForNode(host()); },
      get isDefaultTemplate() { return isTemplateNodeDefault(host()); },
      onToggleDefaultTemplate: () => void handleToggleDefaultTemplateNode(host()),
      onUseTemplate: () => void handleUseTemplateNode(host()),
      get editMode() { return editLayout(); },
      onToggleEditMode: () => setEditLayout(!editLayout()),
      get vimMode() { return vimMode(); },
      get isPinned() { return pinnedIds().includes(host().id); },
      onTogglePin: () => togglePin(host().id, host().title),
      onOpenNodeNewTab: openNodeInNewTab,
      onOpenBlockNewTab: openCollectionInNewTab,
      onOpenDocTile: (blk: ContainerBlock, inNewTab: boolean) => void openDocTileAsPage(blk, inNewTab),
      onOpenWikilink: (t: string, inNewTab?: boolean) => void openWikilink(t, inNewTab),
      onQuickNewDoc: (secId?: number) => void instantCreateDoc(undefined, secId, host()),
      onQuickNewCanvas: (secId?: number) => void instantCreateCanvasDiagram(undefined, secId, host()),
      onQuickInsertBlock: ((preset, sid) => void handleQuickInsertBlock(preset, sid, host())) satisfies GridCanvasProps["onQuickInsertBlock"],
      onMaterializeAutoBase: (nextViews: SavedBaseView[], nextActiveId: string) =>
        void handleMaterializeAutoBase(nextViews, nextActiveId, host()),
      onSaveDocBlock: (b: ContainerBlock, body: string) => void handleSaveDocBlock(b, body),
      onCommitBlock: (b: ContainerBlock) => void commitBlock(b),
      onCommitBlocks: ((bs, lbl) => void commitBlocks(bs, lbl)) satisfies GridCanvasProps["onCommitBlocks"],
      onEditBlock: (b: ContainerBlock) => setEditBlockModal(b),
      onDeleteBlock: (id: number) => void handleDeleteBlock(id),
      onAddBlockKind: ((k, secId) => openAddBlock(k, { hostId: host().id, sectionId: secId })) satisfies GridCanvasProps["onAddBlockKind"],
      onCreateFullPageDb: () => {
        const target = host();
        setModalError("");
        setContainerModal({ parentId: target.id, parentLabel: target.title, initialKind: "database" });
      },
      onCreateChild: ((opts) => {
        setModalError("");
        const targetParentId = opts.parentId ?? host().id;
        const targetParent = nodes().find((n) => n.id === targetParentId) ?? host();
        if (opts.kind === "container") {
          setContainerModal({ parentId: targetParent.id, parentLabel: targetParent.title });
        } else {
          setCreateModal({
            parentId: targetParent.id,
            parentLabel: opts.parentLabel || targetParent.title,
            defaultKind: opts.kind,
            collectionModel: opts.model,
            collectionFields: opts.collectionFields,
            extraFields: opts.extraFields,
            initialProps: opts.initialProps,
            itemTemplates: opts.itemTemplates,
            defaultTemplateId: opts.defaultTemplateId,
            startBlank: opts.startBlank,
            collectionBlockId: opts.collectionBlockId,
            initialView: opts.initialView,
          });
        }
      }) satisfies GridCanvasProps["onCreateChild"],
      onDeleteNode: (n: TrackrNode) => void handleDeletePageNode(n),
      get blobBaseUrl() { return activeUrl(); },
      onUploadFile: handleUploadFile,
      onQuickCreate: handleQuickCreate,
      onQuickRename: (n: TrackrNode, t: string) => void handleQuickRename(n, t),
      onQuickPropChange: handleQuickPropChange,
      onRunAutomation: triggerAutomationById,
      onRunReportById: (id: number) => void handleRunReportById(id),
      onOpenDailyNote: () => void openDailyNote(),
      onEditModel: ((mName, autoAdd) => openModelEditorByName(mName, autoAdd, host().id)) satisfies GridCanvasProps["onEditModel"],
      onAddExtraField: addExtraFieldToBlock,
      onUpsertCollectionField: ((b, spec, prevName, choiceRenames) =>
        void upsertCollectionField(b, spec, prevName, choiceRenames)) satisfies GridCanvasProps["onUpsertCollectionField"],
      onRenameExtraField: (b: ContainerBlock, oldN: string, newN: string) => void renameExtraFieldOnBlock(b, oldN, newN),
      onDeleteExtraField: (b: ContainerBlock, fn: string) => void deleteExtraFieldOnBlock(b, fn),
      onPromoteCollectionToModel: (b: ContainerBlock) => void handlePromoteCollectionToModel(b),
      get pageTemplates() { return pageTemplates(); },
      get defaultPageTemplateId() { return defaultPageTemplateId(); },
      onSetDefaultPageTemplate: setDefaultPageTemplate,
      onCreateDocFromTemplate: (tpl: PageTemplate) => void handleCreateDocFromTemplate(tpl),
      onNewPageTemplate: () => void handleNewPageTemplate(),
      onEditPageTemplate: (tpl: PageTemplate) => void handleEditPageTemplate(tpl),
      onDeletePageTemplate: (tpl: PageTemplate) => void handleDeletePageTemplate(tpl),
      onCreateItemFromTemplate: ((b, tpl, extraProps) =>
        void handleCreateItemFromTemplate(b, tpl, extraProps)) satisfies GridCanvasProps["onCreateItemFromTemplate"],
      onNewCollectionTemplate: (b: ContainerBlock) => void handleNewCollectionTemplate(b),
      onEditCollectionTemplate: ((b, tpl) => void handleEditCollectionTemplate(b, tpl)) satisfies GridCanvasProps["onEditCollectionTemplate"],
      onDeleteCollectionTemplate: ((b, tpl) => void handleDeleteCollectionTemplate(b, tpl)) satisfies GridCanvasProps["onDeleteCollectionTemplate"],
      onSaveCollectionTemplates: ((b, list) => void handleSaveCollectionTemplates(b, list)) satisfies GridCanvasProps["onSaveCollectionTemplates"],
      onDuplicateNode: (n: TrackrNode) => void handleDuplicateNode(n),
      onCopyNodes: handleCopyNodes,
      onPasteNodes: handlePasteNodes,
      get copiedItemCount() { return itemClipboard()?.items.length ?? 0; },
      onMoveNode: (n: TrackrNode, targetCid: number) => void handleMoveNode(n, targetCid),
      onMoveToCollection: (n: TrackrNode) => setMoveNodeTarget(n),
      onOpenQuickCapture: () => setQuickCaptureOpen(true),
      onBulkDeleteNodes: (list: TrackrNode[]) => void handleBulkDeleteNodes(list),
      onMoveCollectionBlock: (b: ContainerBlock) => setMoveParentTarget({ kind: "block", block: b }),
      onPromoteCollectionBlock: (b: ContainerBlock) => void handlePromoteCollectionBlock(b),
      onMoveContainerNode: (c: TrackrNode) => setMoveParentTarget({ kind: "container", node: c }),
      onDropNodesToContainer: ((ids, cid, opts) => void handleDropNodesToContainer(ids, cid, opts)) satisfies GridCanvasProps["onDropNodesToContainer"],
      onDropNodesToCollectionBlock: (ids: number[], blk: ContainerBlock) => void handleDropNodesToCollectionBlock(ids, blk),
    } satisfies Partial<GridCanvasProps>;
  }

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

          <Show
            when={containerTab() !== "empty"}
            fallback={
              <EmptyTabView
                {...sharedEmptyTabProps()}
                onOpenNode={(n, inNewTab) => {
                  if (inNewTab) openNodeInNewTab(n);
                  else openNode(n);
                }}
                onOpenGraph={() => openGraphView(null)}
              />
            }
          >
          <Show
            when={activeContainer()}
            fallback={
              <Show
                when={!connecting()}
                fallback={
                  <div class="loading-state">
                    <div class="loading-dot" />
                    <span class="muted">Opening vault...</span>
                  </div>
                }
              >
                <div class="empty-state">
                  <div>
                    {connected()
                      ? "Create your first container using the Explorer or press C."
                      : "Not connected to a Trackr server yet — start `trackr serve` or pick a vault in the bottom-left switcher."}
                  </div>
                  <Show when={connected()}>
                    <button
                      class="btn primary"
                      onClick={() => {
                        setModalError("");
                        setContainerModal({
                          parentId: null,
                          parentLabel: workspace()?.name ?? "Workspace",
                        });
                      }}
                    >
                      + New Container
                    </button>
                  </Show>
                </div>
              </Show>
            }
          >
            {(cur) => {
              const openedPageNode = () => {
                const oid = openNodeId();
                return oid !== null ? (nodes().find((n) => n.id === oid) ?? null) : null;
              };
              const displayedNode = () => openedPageNode() ?? cur();
              const showContainerTabs = () =>
                containerTab() === "graph" ||
                containerTab() === "health" ||
                (!openedPageNode() && containerTab() !== "layout");
              const showLayoutCanvas = () =>
                !showContainerTabs() &&
                nodeSettingsId() !== displayedNode().id &&
                isLayoutSurface(displayedNode());
              return (
              <Show
                when={showContainerTabs() || showLayoutCanvas()}
                fallback={
                  <Show
                    when={nodeSettingsId() !== displayedNode().id}
                    fallback={
                      <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading hub settings...</span></div>}>
                        <ContainerSettingsView
                          {...sharedSettingsProps(displayedNode)}
                          onBackToContainer={() => setNodeSettingsId(null)}
                          onOpenAutomations={() => {
                            setNodeSettingsId(null);
                            setContainerTab("automations");
                          }}
                          onDeleteContainer={async () => {
                            const target = displayedNode();
                            setNodeSettingsId(null);
                            await handleDeletePageNode(target);
                          }}
                          onBrowseModel={(mName) => {
                            setNodeSettingsId(null);
                            setOpenNodeId(null);
                            setBrowseBaseModel(mName);
                            setContainerTab("base");
                          }}
                        />
                      </Loading>
                    }
                  >
                  <>
                    {/* Daily Note "Due Today" Live Strip */}
                    <Show
                      when={
                        displayedNode().title.trim() === todayIso() &&
                        dueTodayNodes().length > 0
                      }
                    >
                      <DailyDueStrip
                        nodes={dueTodayNodes()}
                        onOpenNode={openNode}
                        onQuickPropChange={(item, k, v) => void handleQuickPropChange(item, k, v)}
                      />
                    </Show>
                    <NodePageView
                      {...sharedPageProps(displayedNode)}
                      paneActive={splitTabId() ? activePane() === "primary" : true}
                      onSelectSibling={(next) => openNode(next)}
                      onChangeDisplayMode={(m) => {
                        const target = displayedNode();
                        if (isStandaloneHub(target)) return;
                        if (m === "center" || m === "side") {
                          setOpenNodeId(null);
                          setPeekState({ nodeId: target.id, mode: m });
                        }
                      }}
                      onBack={() => {
                        const target = displayedNode();
                        const parent =
                          target.parent_id != null
                            ? (nodesById().get(target.parent_id) ?? null)
                            : null;
                        if (isStandaloneHub(target)) {
                          if (parent) openNode(parent);
                          return;
                        }
                        if (parent && !isStandaloneHub(parent)) {
                          setOpenNodeId(parent.id);
                        } else {
                          setOpenNodeId(null);
                        }
                      }}
                      onOpenNode={openNode}
                      onOpenWikilink={(t, inNewTab) => void openWikilink(t, inNewTab)}
                      onSwitchToLayout={(n) => void handleSwitchSurface(n, "grid")}
                      onOpenNodeSettings={(n) => {
                        setSettingsSection("models");
                        setNodeSettingsId(n.id);
                      }}
                      expandedDocBlockId={activeTab()?.expandedBlockId ?? null}
                      onExpandDocBlock={(blk) =>
                        patchActiveTab({ expandedBlockId: blk ? blk.id : null })
                      }
                      onOpenLocalGraph={(n) => openGraphView(n.id)}
                      onDelete={(n) => handleDeletePageNode(n)}
                    />
                  </>
                  </Show>
                }
              >
              <>
                {/* TAB 1: LAYOUT CANVAS (works on ANY node — Containers, Spaces, or Pages in Layout view!) */}
                <Show when={showLayoutCanvas()}>
                  <GridCanvas
                    {...sharedCanvasProps(displayedNode)}
                    blocks={canvasBlocksForNode(displayedNode().id)}
                    onSwitchToPage={() => void handleSwitchSurface(displayedNode(), "doc")}
                    onDoneTemplate={() => {
                      const target = displayedNode();
                      if (openNodeId() === target.id) {
                        setOpenNodeId(null);
                      } else if (target.parent_id !== null) {
                        const parent = nodesById().get(target.parent_id);
                        if (parent) openNode(parent);
                      }
                    }}
                    onOpenContainerSettings={() => {
                      const target = displayedNode();
                      setSettingsSection("general");
                      if (openedPageNode()) {
                        setNodeSettingsId(target.id);
                      } else {
                        setContainerTab("settings");
                      }
                    }}
                    onOpenLocalGraph={() => openGraphView(displayedNode().id)}
                    paneActive={splitTabId() ? activePane() === "primary" : true}
                    expandedBlockId={expandedBlockId()}
                    onExpandBlock={(id) => setExpandedBlockId(id)}
                    onOpenNode={openNode}
                    onOpenCollectionNode={openNodeFromCollection}
                    slashMenuTrigger={slashMenuTrigger()}
                  />
                </Show>

                {/* GLOBAL BASE VIEW (opened from a Model card) */}
                <Show when={containerTab() === "base"}>
                  {(() => {
                    const baseState = () => {
                      const m = browseBaseModel();
                      return (
                        globalBaseViews()[m] ?? {
                          views: [
                            {
                              id: "default",
                              name: "Table",
                              type: "table" as const,
                              filters: [],
                              sortField: "title",
                              sortDir: "asc" as const,
                            },
                          ],
                          activeId: "default",
                        }
                      );
                    };
                    const baseNodes = createMemo(
                      () => nodes().filter((n) => n.models.includes(browseBaseModel())),
                      { equals: shallowArrayEqual },
                    );
                    return (
                      <div class="global-base-card">
                        <CollectionViews
                          nodes={baseNodes()}
                          allNodes={nodes()}
                          views={baseState().views}
                          activeViewId={baseState().activeId}
                          onChangeViews={(nextViews, nextActiveId) =>
                            setGlobalBaseViews((prev) => ({
                              ...prev,
                              [browseBaseModel()]: { views: nextViews, activeId: nextActiveId },
                            }))
                          }
                          modelForm={formsByModel()[browseBaseModel()]}
                          formsByModel={formsByModel()}
                          headerLeft={
                            <div class="row" style="gap: 8px">
                              <button
                                type="button"
                                class="ghost-tool"
                                onClick={() => {
                                  setSettingsSection("models");
                                  setContainerTab("settings");
                                }}
                              >
                                ← Models
                              </button>
                              <strong style="font-size: 13px">{browseBaseModel()}</strong>
                              <span class="subtle-tag">global</span>
                            </div>
                          }
                          addLabel={browseBaseModel()}
                          onAddNew={(extraProps) => {
                            setModalError("");
                            setCreateModal({
                              parentId: cur().id,
                              parentLabel: cur().title,
                              defaultKind: "item",
                              collectionModel: browseBaseModel(),
                              initialProps: extraProps,
                            });
                          }}
                          onQuickCreate={(title, initialProps, extra) =>
                            handleQuickCreate({
                              title,
                              kind: "item",
                              model: browseBaseModel(),
                              models: extra?.models?.length ? [...new Set([browseBaseModel(), ...extra.models])] : undefined,
                              body_md: extra?.body_md,
                              props: initialProps,
                            })
                          }
                          onQuickRename={(n, t) => void handleQuickRename(n, t)}
                          onDeleteNode={(n) => void handleDeletePageNode(n)}
                          onCopyNodes={handleCopyNodes}
                          onPasteNodes={(overrideProps) =>
                            handlePasteNodes({
                              parentId: cur().id,
                              kind: "item",
                              model: browseBaseModel(),
                              overrideProps,
                            })
                          }
                          copiedItemCount={itemClipboard()?.items.length ?? 0}
                          onOpenNode={openNode}
                          onOpenNodeNewTab={openNodeInNewTab}
                          onOpenWikilink={(t, inNewTab) => void openWikilink(t, inNewTab)}
                          onQuickPropChange={handleQuickPropChange}
                          keyboardActive={containerTab() === "base" && browseBaseModel() !== null}
                        />
                      </div>
                    );
                  })()}
                </Show>

                {/* TAB 3: AUTOMATIONS (server-run: trigger -> steps; history; secrets) */}
                <Show when={containerTab() === "automations"}>
                  <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading automations...</span></div>}>
                  <AutomationsPage {...automationPageProps(activeContainerId)} />
                  </Loading>
                </Show>

                {/* TAB 4: CONTAINER SETTINGS HUB (General, Models, Import, Reports) */}
                <Show when={containerTab() === "settings"}>
                  <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading settings...</span></div>}>
                  <ContainerSettingsView
                    {...sharedSettingsProps(cur)}
                    onBackToContainer={() => setContainerTab("layout")}
                    onOpenAutomations={() => setContainerTab("automations")}
                    canvasBlocks={blocks()}
                    onRenameContainer={async (nextTitle) => {
                      const ws = workspace();
                      if (!ws) return;
                      const updated = await client().updateNode(ws.id, cur().id, {
                        title: nextTitle,
                      });
                      setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
                      showToast(`Renamed to "${nextTitle}"`);
                    }}
                    onDeleteContainer={() => deleteContainer(cur())}
                    onBrowseModel={(mName) => {
                      setBrowseBaseModel(mName);
                      setContainerTab("base");
                    }}
                  />
                  </Loading>
                </Show>

                {/* TAB 5: FULL-PANE KNOWLEDGE GRAPH VIEW (Workspace or Local Graph) */}
                <Show when={containerTab() === "graph"}>
                  <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading knowledge graph...</span></div>}>
                    <GraphModal
                      allNodes={nonTemplateNodes()}
                      initialFocusNodeId={activeTab()?.graphFocusNodeId ?? null}
                      backLabel={displayedNode().title}
                      paneActive={splitTabId() ? activePane() === "primary" : true}
                      onClose={closeGraphView}
                      onOpenNode={(n, inNewTab) => {
                        if (inNewTab) openNodeInNewTab(n);
                        else openNode(n);
                      }}
                      onOpenInSplit={(fid) => openGraphView(fid, { inSplit: true })}
                      onOpenInNewTab={(fid) => openGraphView(fid, { inNewTab: true })}
                    />
                  </Loading>
                </Show>

                {/* TAB 6: FULL-PANE VAULT HEALTH VIEW */}
                <Show when={containerTab() === "health"}>
                  <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading vault health...</span></div>}>
                    <VaultHealthModal
                      allNodes={nonTemplateNodes()}
                      allBlocks={allBlocks()}
                      backLabel={displayedNode().title}
                      paneActive={splitTabId() ? activePane() === "primary" : true}
                      onClose={closeVaultHealthView}
                      onOpenNode={(n, inNewTab) => {
                        if (inNewTab) openNodeInNewTab(n);
                        else openNode(n);
                      }}
                      onOpenInSplit={() => openVaultHealthView({ inSplit: true })}
                      onOpenInNewTab={() => openVaultHealthView({ inNewTab: true })}
                      onCreateStub={async ({ title, parentId, props: stubProps }) => {
                        await handleQuickCreate({
                          title,
                          kind: "item",
                          parentId,
                          props: stubProps,
                        });
                      }}
                    />
                  </Loading>
                </Show>
              </>
              </Show>
              );
            }}
          </Show>
          </Show>
          </div>

          {/* Side-by-Side Split View Secondary Pane */}
          <Show when={splitTabId() && tabs().find((t) => t.id === splitTabId())}>
            {(() => {
              const sTab = () => tabs().find((t) => t.id === splitTabId())!;
              const sContainer = () => nodesById().get(sTab().containerId) ?? null;
              const sPageNode = () => {
                const oid = sTab().openNodeId;
                return oid !== null ? (nodesById().get(oid) ?? null) : null;
              };
              const sDisplayedNode = () => sPageNode() ?? sContainer();
              const sBlocks = createMemo(
                () => {
                  const target = sDisplayedNode();
                  return target ? canvasBlocksForNode(target.id) : [];
                },
                { equals: shallowArrayEqual },
              );
              const sInfo = () => tabDisplayInfo(sTab());
              const applySplitCandidate = (cand: PickerCandidate) => {
                if (cand.kind === "tab") {
                  if (cand.tab.id !== activeTabId()) setSplitTabId(cand.tab.id);
                  setSplitPickerOpen(false);
                } else if (cand.kind === "collection") {
                  openCollectionInSplit(cand.block, true);
                } else {
                  openNodeInSplit(cand.node, true);
                }
                setActivePane("split");
              };

              return (
                <SplitPaneShell
                  icon={sInfo().icon}
                  title={sInfo().title}
                  active={activePane() === "split"}
                  resizing={splitResizing()}
                  pickerOpen={splitPickerOpen()}
                  getCandidates={(q) => buildPickerCandidates(q, true)}
                  onStartResize={startSplitResize}
                  onResetRatio={() => setSplitRatio(50)}
                  onActivatePane={() => setActivePane("split")}
                  onTogglePicker={() => setSplitPickerOpen(!splitPickerOpen())}
                  onClosePicker={() => setSplitPickerOpen(false)}
                  onSelectCandidate={applySplitCandidate}
                  onSwapPanes={swapSplitPanes}
                  onPromoteToMain={promoteSplitToMain}
                  onCloseSplit={closeSplitPane}
                >
                    <Show
                      when={sTab().containerTab !== "empty"}
                      fallback={
                        <EmptyTabView
                          {...sharedEmptyTabProps()}
                          onOpenNode={(n, inNewTab) => {
                            if (inNewTab) {
                              openNodeInNewTab(n);
                              return;
                            }
                            if (isSidebarContainer(n)) {
                              setTabs(
                                (prev) => prev.map((t) =>
                                  t.id === sTab().id
                                    ? {
                                        ...t,
                                        containerId: n.id,
                                        containerTab: "layout",
                                        openNodeId: null,
                                        expandedBlockId: null,
                                      }
                                    : t,
                                ),
                              );
                            } else {
                              setTabs(
                                (prev) => prev.map((t) =>
                                  t.id === sTab().id
                                    ? {
                                        ...t,
                                        containerId:
                                          n.parent_id ??
                                          (t.containerId > 0 ? t.containerId : rootContainers()[0]?.id ?? n.id),
                                        containerTab: "layout",
                                        openNodeId: n.id,
                                        expandedBlockId: null,
                                      }
                                    : t,
                                ),
                              );
                            }
                          }}
                          onOpenGraph={() =>
                            setTabs(
                              (prev) => prev.map((t) =>
                                t.id === sTab().id
                                  ? { ...t, containerTab: "graph", graphFocusNodeId: null }
                                  : t,
                              ),
                            )
                          }
                        />
                      }
                    >
                    <Show
                      when={sTab().containerTab !== "graph"}
                      fallback={
                        <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading knowledge graph...</span></div>}>
                          <GraphModal
                            allNodes={nonTemplateNodes()}
                            initialFocusNodeId={sTab().graphFocusNodeId ?? null}
                            backLabel="Close split"
                            paneActive={activePane() === "split"}
                            onClose={() => closeSplitPane()}
                            onOpenNode={(n, inNewTab) => {
                              if (inNewTab) openNodeInNewTab(n);
                              else openNode(n);
                            }}
                          />
                        </Loading>
                      }
                    >
                    <Show
                      when={sTab().containerTab !== "health"}
                      fallback={
                        <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading vault health...</span></div>}>
                          <VaultHealthModal
                            allNodes={nonTemplateNodes()}
                            allBlocks={allBlocks()}
                            backLabel="Close split"
                            paneActive={activePane() === "split"}
                            onClose={() => closeSplitPane()}
                            onOpenNode={(n, inNewTab) => {
                              if (inNewTab) openNodeInNewTab(n);
                              else openNode(n);
                            }}
                            onCreateStub={async ({ title, parentId, props: stubProps }) => {
                              await handleQuickCreate({
                                title,
                                kind: "item",
                                parentId,
                                props: stubProps,
                              });
                            }}
                          />
                        </Loading>
                      }
                    >
                    <Show
                      when={sTab().containerTab !== "settings" || !sDisplayedNode()}
                      fallback={
                        <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading hub settings...</span></div>}>
                          <ContainerSettingsView
                            {...sharedSettingsProps(() => sDisplayedNode()!)}
                            onOpenAutomations={() => patchTabById(sTab().id, { containerTab: "automations" })}
                            onBackToContainer={() =>
                              patchTabById(sTab().id, { containerTab: "layout" })
                            }
                            onDeleteContainer={async () => {
                              const target = sDisplayedNode()!;
                              patchTabById(sTab().id, { containerTab: "layout" });
                              await handleDeletePageNode(target);
                            }}
                            onBrowseModel={(mName) => {
                              setBrowseBaseModel(mName);
                              setContainerTab("base");
                            }}
                          />
                        </Loading>
                      }
                    >
                    <Show
                      when={(() => {
                        const d = sDisplayedNode();
                        return d && !isLayoutSurface(d) ? d : null;
                      })()}
                      fallback={
                        <Show when={sDisplayedNode()}>
                          {(sc) => (
                            <GridCanvas
                              {...sharedCanvasProps(sc)}
                              blocks={sBlocks()}
                              onSwitchToPage={() => {
                                setActivePane("split");
                                void handleSwitchSurface(sc(), "doc");
                              }}
                              onDoneTemplate={() => patchTabById(sTab().id, { openNodeId: null })}
                              onOpenContainerSettings={() => {
                                setActivePane("split");
                                setSettingsSection("general");
                                patchTabById(sTab().id, { containerTab: "settings" });
                              }}
                              onOpenLocalGraph={() => openGraphView(sc().id, { inSplit: true })}
                              paneActive={activePane() === "split"}
                              expandedBlockId={sTab().expandedBlockId}
                              onExpandBlock={(id) => patchTabById(sTab().id, { expandedBlockId: id })}
                              onOpenNode={(n) => {
                                if (isSidebarContainer(n)) {
                                  patchTabById(sTab().id, {
                                    containerId: n.id,
                                    containerTab: "layout",
                                    openNodeId: null,
                                    expandedBlockId: null,
                                  });
                                } else {
                                  patchTabById(sTab().id, { containerTab: "layout", openNodeId: n.id });
                                }
                              }}
                              onOpenCollectionNode={(n) => patchTabById(sTab().id, { containerTab: "layout", openNodeId: n.id })}
                            />
                          )}
                        </Show>
                      }
                    >
                      {(spn) => (
                        <NodePageView
                          {...sharedPageProps(spn, () => sTab().expandedBlockId ?? undefined)}
                          paneActive={activePane() === "split"}
                          onSelectSibling={(next) =>
                            setTabs(
                              (prev) => prev.map((t) =>
                                t.id === sTab().id ? { ...t, openNodeId: next.id } : t,
                              ),
                            )
                          }
                          onBack={() => {
                            const cur = spn();
                            const parent =
                              cur.parent_id != null
                                ? (nodesById().get(cur.parent_id) ?? null)
                                : null;
                            const nextId =
                              parent && !isStandaloneHub(parent) ? parent.id : null;
                            setTabs(
                              (prev) => prev.map((t) =>
                                t.id === sTab().id ? { ...t, openNodeId: nextId } : t,
                              ),
                            );
                          }}
                          onOpenNode={(n) => {
                            if (isStandaloneHub(n)) {
                              setTabs(
                                (prev) => prev.map((t) =>
                                  t.id === sTab().id
                                    ? { ...t, containerId: n.id, openNodeId: null }
                                    : t,
                                ),
                              );
                            } else {
                              setTabs(
                                (prev) => prev.map((t) =>
                                  t.id === sTab().id ? { ...t, openNodeId: n.id } : t,
                                ),
                              );
                            }
                          }}
                          onOpenWikilink={(t, inNewTab) => void openWikilink(t, inNewTab)}
                          onOpenNodeSettings={() => {
                            setActivePane("split");
                            setSettingsSection("general");
                            patchTabById(sTab().id, { containerTab: "settings" });
                          }}
                          onSwitchToLayout={(n) => {
                            setActivePane("split");
                            void handleSwitchSurface(n, "grid");
                          }}
                          expandedDocBlockId={sTab().expandedBlockId ?? null}
                          onExpandDocBlock={(blk) =>
                            setTabs(
                              (prev) => prev.map((t) =>
                                t.id === sTab().id
                                  ? { ...t, expandedBlockId: blk ? blk.id : null }
                                  : t,
                              ),
                            )
                          }
                          onOpenLocalGraph={(n) => openGraphView(n.id, { inSplit: true })}
                          onDelete={(n) => handleDeletePageNode(n)}
                        />
                      )}
                    </Show>
                    </Show>
                    </Show>
                    </Show>
                    </Show>
                </SplitPaneShell>
              );
            })()}
          </Show>
        </main>
      </div>

      {/* Center Peek (Trello Card Modal) & Side Peek (Notion Drawer) Overlay */}
      <Show when={peekState() && peekNode()}>
        <div
          class={peekState()!.mode === "side" ? "peek-backdrop side" : "peek-backdrop center"}
          onClick={() => setPeekState(null)}
        >
          <div
            tabindex={-1}
            ref={(el) => {
              queueMicrotask(() => {
                if (el.isConnected && !el.contains(document.activeElement)) {
                  el.focus({ preventScroll: true });
                }
              });
            }}
            class={[
              "peek-panel",
              peekState()!.mode === "side" ? "side" : "center",
              effectiveFullWidthForNode(peekNode(), peekState()?.sourceBlockId)
                ? "full-width"
                : "",
            ]
              .filter(Boolean)
              .join(" ")}
            onClick={(e) => e.stopPropagation()}
          >
            <NodePageView
              {...sharedPageProps(() => peekNode()!, () => peekState()!.sourceBlockId)}
              displayMode={peekState()!.mode}
              onChangeDisplayMode={handleChangePeekMode}
              onSelectSibling={(next) => {
                const ps = peekState();
                if (ps) setPeekState({ ...ps, nodeId: next.id });
              }}
              onBack={() => setPeekState(null)}
              onOpenNode={(n) => {
                setPeekState(null);
                openNode(n);
              }}
              onOpenWikilink={(t, inNewTab) => {
                if (!inNewTab) setPeekState(null);
                void openWikilink(t, inNewTab);
              }}
              onOpenNodeSettings={(n) => {
                setPeekState(null);
                openNode(n);
                setSettingsSection("models");
                setNodeSettingsId(n.id);
              }}
              onExpandDocBlock={(blk) => {
                const target = peekNode();
                setPeekState(null);
                if (target && blk) {
                  patchActiveTab({
                    containerTab: "layout",
                    openNodeId: target.id,
                    expandedBlockId: blk.id,
                  });
                }
              }}
              onSwitchToLayout={(n) => {
                setPeekState(null);
                openNode(n);
                void handleSwitchSurface(n, "grid");
              }}
              onOpenLocalGraph={(n) => {
                setPeekState(null);
                openGraphView(n.id);
              }}
              onDelete={async (n) => {
                setPeekState(null);
                await handleDeletePageNode(n);
              }}
            />
          </div>
        </div>
      </Show>

      {/* MODALS */}
      <Loading fallback={null}>
      <Show when={containerModal()}>
        {(cm) => (
          <CreateContainerModal
            parentLabel={cm().parentLabel}
            initialKind={cm().initialKind}
            models={models()}
            templates={templates()}
            error={modalError()}
            onClose={() => setContainerModal(null)}
            onSubmit={(title, opts) => submitContainerModal(cm, title, opts)}
          />
        )}
      </Show>

      <Show when={createModal()}>
        {(cm) => {
          const tplBlockCounts = () => {
            const out: Record<number, number> = {};
            const tpls = cm().itemTemplates ?? [];
            if (tpls.length === 0) return out;
            const nodeIds = new Set(tpls.map((t) => t.nodeId).filter((id): id is number => Boolean(id)));
            if (nodeIds.size === 0) return out;
            for (const b of allBlocks()) {
              if (nodeIds.has(b.container_id) && isCanvasBlock(b)) {
                out[b.container_id] = (out[b.container_id] ?? 0) + 1;
              }
            }
            return out;
          };
          return (
          <CreateNodeModal
            defaultKind={cm().defaultKind}
            collectionModel={cm().collectionModel}
            collectionFields={cm().collectionFields}
            extraFields={cm().extraFields}
            initialProps={cm().initialProps}
            itemTemplates={cm().itemTemplates}
            defaultTemplateId={cm().defaultTemplateId}
            startBlank={cm().startBlank}
            initialView={cm().initialView}
            templateBlockCounts={tplBlockCounts()}
            onSetDefaultTemplate={
              cm().collectionBlockId
                ? (nextId) => void handleSetCollectionDefaultTemplate(cm().collectionBlockId!, nextId)
                : undefined
            }
            parentLabel={cm().parentLabel}
            formsByModel={formsByModel()}
            allNodes={nodes()}
            error={modalError()}
            onClose={() => setCreateModal(null)}
            onSubmit={(data, opts) => submitCreateNodeModal(cm, data, opts)}
          />
          );
        }}
      </Show>

      <Show when={addBlockKind()}>
        {(bk) => (
          <AddBlockModal
            initialKind={bk()}
            models={models()}
            subContainers={(() => {
              const hostId = addBlockHostId();
              const host = (hostId !== null ? nodesById().get(hostId) : null) ?? activeLayoutHostNode();
              return host ? nodes().filter((n) => isStandaloneHub(n) && n.parent_id === host.id) : [];
            })()}
            allContainers={allContainers()}
            allCollections={workspaceCollections()}
            automations={automations()}
            reports={containerReports()}
            onClose={() => {
              setAddBlockTargetSectionId(null);
              setAddBlockKind(null);
            }}
            onAdd={handleAddBlock}
          />
        )}
      </Show>

      <Show when={editBlockModal()}>
        {(blk) => (
          <BlockSettingsModal
            block={blk()}
            models={models()}
            docs={allDocs()}
            containers={nodes().filter(
              (n) => isHub(n) && n.id !== activeContainerId(),
            )}
            allContainers={allContainers()}
            otherCollections={workspaceCollections(blk().id)}
            automations={automations()}
            reports={containerReports()}
            onClose={() => setEditBlockModal(null)}
            onSave={async (updated) => {
              setEditBlockModal(null);
              await commitBlock(updated);
            }}
          />
        )}
      </Show>

      <Show when={modelModal()}>
        {(mm) => (
          <ModelEditorModal
            initial={mm().initial}
            initialName={mm().initialName}
            autoAddField={mm().autoAddField}
            scopeNode={mm().scopeNode ?? settingsHostNode()}
            initialScopeNodeId={
              mm().initial
                ? (mm().initial!.scope_node_id ?? null)
                : (mm().scopeNode?.id ?? null)
            }
            initialForm={
              mm().initial
                ? (formsByModelId()[mm().initial!.id] ?? formsByModel()[mm().initial!.name])
                : undefined
            }
            existingModels={models()}
            allNodes={nodes()}
            error={modalError()}
            onClose={() => setModelModal(null)}
            onSave={(name, schemaDcf, scopeNodeId) => saveModelModal(mm, name, schemaDcf, scopeNodeId)}
            onDelete={handleDeleteModel}
          />
        )}
      </Show>

      <Show when={autoModal()}>
        {(am) => (
          <Loading fallback={null}>
            <AutomationEditorModal
              initial={am().initial}
              containers={automationContainers()}
              collections={automationCollections()}
              models={[...new Set(models().map((m) => m.name))].sort()}
              secrets={autoActions.secrets().map((x) => x.name)}
              reports={automationReports()}
              pages={automationPages()}
              onClose={() => setAutoModal(null)}
              onSave={async (draft, existing) => {
                const saved = await autoActions.save(draft, existing, am().containerId ?? activeContainerId() ?? rootContainers()[0]?.id ?? 0);
                if (saved) showToast(`Saved “${saved.name}”`);
                return saved !== null;
              }}
              onNotify={showToast}
            />
          </Loading>
        )}
      </Show>

      <Show when={runAutoPrompt()}>
        {(auto) => (
          <Loading fallback={null}>
            <RunAutomationModal
              automation={auto()}
              onClose={() => setRunAutoPrompt(null)}
              onRun={(inputs) => autoActions.run(auto(), inputs)}
            />
          </Loading>
        )}
      </Show>

      <Show when={globalSearchOpen()}>
        <Loading fallback={null}>
          <GlobalSearchModal
            nodes={nonTemplateNodes()}
            models={models()}
            onServerSearch={async (q) => {
              const ws = workspace();
              if (!ws || !connected()) return [];
              const res = await client().searchNodes(ws.id, q, 60);
              return res.nodes;
            }}
            onClose={() => setGlobalSearchOpen(false)}
            onOpenNode={(n, headingCtx) => {
              if (headingCtx) {
                setPendingHeadingTarget({ nodeId: n.id, heading: headingCtx });
              } else {
                setPendingHeadingTarget(null);
              }
              openNode(n);
            }}
            onOpenNodeNewTab={openNodeInNewTab}
          />
        </Loading>
      </Show>

      <Show when={paletteMode()}>
        {(pm) => (
        <Loading fallback={null}>
        <CommandPaletteModal
          initialMode={pm()}
          initialQuery={paletteInitialQuery()}
          vimMode={vimMode()}
          onToggleVimMode={toggleVimMode}
          isLayoutView={(() => {
            const ft = focusedTab();
            const target = ft
              ? ft.openNodeId !== null
                ? (nodesById().get(ft.openNodeId) ?? null)
                : (nodesById().get(ft.containerId) ?? null)
              : null;
            return target ? isLayoutSurface(target) : true;
          })()}
          onToggleSurfaceView={toggleCurrentNodeSurface}
          onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
          onOpenGraph={() => {
            const ft = focusedTab();
            const cur = ft ? (ft.openNodeId ?? ft.containerId) : activeContainerId();
            openGraphView(cur);
          }}
          onOpenVaultHealth={() => openVaultHealthView()}
          trashCount={trashedNodes().length + orphanedNodesList().length}
          onOpenTrash={() => setTrashOpen(true)}
          onEmptyTrash={() => void confirmAndEmptyTrash()}
          onNavBack={navJumpBack}
          onNavForward={navJumpForward}
          recentIds={recentIds()}
          pinnedIds={pinnedIds()}
          openNodeIds={tabs()
            .map((t) => t.openNodeId ?? t.containerId)
            .filter((id): id is number => id !== null && id > 0)}
          nodes={nonTemplateNodes()}
          collections={workspaceCollections()}
          models={models()}
          automations={automations()}
          templates={templates()}
          pageTemplates={pageTemplates()}
          hasActiveContainer={activeContainer() !== null}
          editLayout={editLayout()}
          sidebarCollapsed={sidebarCollapsed()}
          themes={THEMES}
          activeTheme={theme()}
          activeScale={scale()}
          onSearchServer={async (q) => {
            const ws = workspace();
            if (!ws) return [];
            const res = await client().searchNodes(ws.id, q, 25);
            return res.nodes ?? [];
          }}
          onClose={() => setPaletteOpen(false)}
          onOpenNode={openNode}
          onOpenNodeNewTab={openNodeInNewTab}
          onOpenNodeInSplit={(n) => openNodeInSplit(n, false)}
          onOpenCollection={openCollectionInCurrentTab}
          onOpenCollectionNewTab={openCollectionInNewTab}
          onOpenCollectionInSplit={(blk) => openCollectionInSplit(blk, false)}
          onEditModel={(m) => {
            setModalError("");
            setModelModal({ open: true, initial: m });
          }}
          onOpenModelBase={(mName) => {
            setBrowseBaseModel(mName);
            setContainerTab("base");
          }}
          onGoToModels={() => {
            setSettingsSection("models");
            setContainerTab("settings");
          }}
          onOpenAutomations={() => setContainerTab("automations")}
          onRunAutomation={(a) => triggerAutomationById(a.id)}
          onOpenIntakeForm={openIntakeForm}
          onInstantNewDoc={(title) => void instantCreateDoc(title)}
          onInstantNewCanvas={(title) => void instantCreateCanvasDiagram(title)}
          onInstantNewContainer={(title) => void instantCreateContainer(title)}
          onInstantNewItem={(title) => void instantCreateItem(title)}
          onNewContainer={() => {
            setModalError("");
            setContainerModal({
              parentId: activeContainer()?.id ?? null,
              parentLabel: activeContainer()?.title ?? workspace()?.name ?? "Workspace",
            });
          }}
          onNewContainerFromTemplate={(tpl) => {
            const ws = workspace();
            if (!ws) return;
            void (async () => {
              const created = await client().createNode(ws.id, {
                title: tpl.name.replace(/\s*Template$/i, "").trim() || tpl.name,
                kind: "container",
                parent_id: activeContainer()?.id ?? null,
              });
              setNodes((prev) => [...prev, created]);
              await instantiateTemplateIntoContainer(created.id, tpl.id);
              openContainer(created);
              showToast(`Created "${created.title}" from template`);
            })();
          }}
          onCreateDocFromTemplate={(tpl) => void handleCreateDocFromTemplate(tpl)}
          onSaveAsTemplate={() => {
            const cur = activeContainer();
            if (cur) void saveCurrentContainerAsTemplate(`${cur.title} Template`);
          }}
          onNewModel={(initialName) => {
            setModalError("");
            setModelModal({ open: true, initial: null, initialName });
          }}
          onNewAutomation={() => openAutomationEditor(null)}
          onNewReport={() => {
            // A blank report in the Studio of this container's Reports section.
            if (!activeContainer()) {
              showToast("Open a container first: reports belong to one");
              return;
            }
            setStudioRequest("new");
            setSettingsSection("reports");
            setContainerTab("settings");
          }}
          onAddBlockKind={(k) => {
            setContainerTab("layout");
            openAddBlock(k);
          }}
          onToggleEditLayout={() => {
            setContainerTab("layout");
            setEditLayout(!editLayout());
          }}
          onToggleSidebar={() => setSidebarCollapsed(!sidebarCollapsed())}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onOpenSettings={() => {
            setAppSettingsSection("general");
            setAppSettingsOpen(true);
          }}
          onNewBlankTab={openBlankTab}
          onCloseActiveTab={() => {
            const curTab = activeTab();
            if (curTab) closeTab(curTab.id);
          }}
          onReopenClosedTab={canReopenClosedTab() ? handleReopenClosedTab : undefined}
          onCopyActivePageLink={(() => {
            const ft = focusedTab();
            const nid = ft ? (ft.openNodeId ?? (ft.containerId > 0 ? ft.containerId : null)) : null;
            return nid !== null ? () => copyNodeDirectLink(nid) : undefined;
          })()}
          onToggleFocusSplitPane={splitTabId() ? toggleActivePaneFocus : undefined}
          onExportBlueprint={() => void openBlueprint()}
          onOpenImport={(src) => setImportModalSource(src)}
          onSelectTheme={(id) => selectTheme(id as ThemeId)}
          onSelectScale={(id) => selectScale(id as ScaleId)}
          onOpenQuickCapture={() => setQuickCaptureOpen(true)}
          onOpenDailyNote={() => void openDailyNote()}
          onToggleSplitView={() => toggleSplitView()}
          activeNodeTitle={
            (peekNode() ?? (openNodeId() !== null ? nodes().find((n) => n.id === openNodeId()) : null))
              ?.title
          }
          onMoveActiveNode={(() => {
            const target =
              peekNode() ??
              (openNodeId() !== null ? (nodes().find((n) => n.id === openNodeId()) ?? null) : null);
            return target && !isStandaloneHub(target)
              ? () => setMoveNodeTarget(target)
              : undefined;
          })()}
        />
        </Loading>
        )}
      </Show>

      <Show when={quickCaptureOpen()}>
        <Loading fallback={null}>
          <QuickCaptureModal
            containers={allContainers()}
            nodes={nonTemplateNodes()}
            collections={allCollectionTargets()}
            pageTemplates={pageTemplates()}
            workspaceName={workspace()?.name}
            defaultContainerId={focusedTab()?.openNodeId ?? activeContainerId()}
            defaultCollectionBlockId={
              expandedBlockId() &&
              allBlocks().some((b) => b.id === expandedBlockId() && b.kind === "collection")
                ? expandedBlockId()
                : null
            }
            onClose={() => setQuickCaptureOpen(false)}
            onOpenNode={openNode}
            onMoveNode={(n) => setMoveNodeTarget(n)}
            onSaveAsTemplate={handleSaveTemplateFromQuickCapture}
            onCapture={handleQuickCaptureSubmit}
          />
        </Loading>
      </Show>

      <Show when={moveNodeTarget()}>
        {(target) => (
          <Loading fallback={null}>
            <MoveToCollectionModal
              node={target()}
              containers={allContainers()}
              collections={allCollectionTargets()}
              currentCollectionBlockIds={owningCollectionsForNode(target()).map((b) => b.id)}
              onClose={() => setMoveNodeTarget(null)}
              onSelectCollection={(col) => handleAssignNodeToCollection(target(), col)}
              onSelectContainer={(cont) => handleMoveNodeToContainerStandalone(target(), cont)}
            />
          </Loading>
        )}
      </Show>

      <Show when={moveParentTarget()}>
        {(target) => {
          const info = () => {
            const t = target();
            if (t.kind === "container") {
              return {
                subjectTitle: t.node.title,
                subjectKind: "container" as const,
                subtitle: "All nested pages, collections, and items move with it.",
                currentParentId: t.node.parent_id,
                excludedIds: descendantIdSet(t.node.id, rawNodes()),
                allowRoot: true,
                allowDocs: false,
                onSelectParent: (pid: number | null) => handleReparentContainer(t.node, pid),
              };
            }
            const cfg = parseFlatDcf(t.block.config_dcf);
            const owned = ownedLocalItemsForBlock(t.block);
            const excluded = new Set<number>(owned.map((n) => n.id));
            return {
              subjectTitle: cfg.title || cfg.model || "Collection",
              subjectKind: "collection" as const,
              subtitle:
                owned.length > 0
                  ? `${owned.length} ${owned.length === 1 ? "item" : "items"} will move with this collection.`
                  : "Move this collection block to any container or document.",
              currentParentId: t.block.container_id,
              excludedIds: excluded,
              allowRoot: false,
              allowDocs: true,
              onSelectParent: async (pid: number | null) => {
                if (pid !== null) await handleMoveCollectionBlock(t.block, pid);
              },
            };
          };
          return (
            <Loading fallback={null}>
              <MoveParentModal
                subjectTitle={info().subjectTitle}
                subjectKind={info().subjectKind}
                subtitle={info().subtitle}
                currentParentId={info().currentParentId}
                excludedIds={info().excludedIds}
                allowRoot={info().allowRoot}
                allowDocs={info().allowDocs}
                allNodes={nodes()}
                onClose={() => setMoveParentTarget(null)}
                onSelectParent={info().onSelectParent}
              />
            </Loading>
          );
        }}
      </Show>

      <Show when={shortcutsOpen()}>
        <ShortcutsModal onClose={() => setShortcutsOpen(false)} />
      </Show>

      <Show when={spaceMenu()}>
        {(sm) => (
          <SpaceContextMenu
            container={sm().container}
            left={sm().left}
            top={sm().top}
            pinned={isPinned(sm().container.id)}
            onOpenNewTab={(c) => {
              setSpaceMenu(null);
              openInNewTab({ containerId: c.id });
            }}
            onOpenSplitView={(c) => {
              setSpaceMenu(null);
              const id = makeTabId();
              const next: WorkspaceTab = {
                id,
                containerId: c.id,
                containerTab: "layout",
                expandedBlockId: null,
                openNodeId: null,
                browseBaseModel: "",
              };
              setTabs((prev) => [...prev, next]);
              setSplitTabId(id);
            }}
            onTogglePin={(c) => {
              setSpaceMenu(null);
              togglePin(c.id, c.title);
            }}
            onRename={(c) => {
              setSpaceMenu(null);
              setSidebarRenameId(c.id);
              setSidebarRenameDraft(c.title);
            }}
            onNewChildContainer={(c) => {
              setSpaceMenu(null);
              setModalError("");
              setExpanded((prev) => ({ ...prev, [c.id]: true }));
              setContainerModal({ parentId: c.id, parentLabel: c.title });
            }}
            onMove={(c) => {
              setSpaceMenu(null);
              setMoveParentTarget({ kind: "container", node: c });
            }}
            onOpenSettings={(c) => {
              setSpaceMenu(null);
              openContainer(c);
              setContainerTab("settings");
            }}
            onDelete={(c) => {
              setSpaceMenu(null);
              void deleteContainer(c);
            }}
          />
        )}
      </Show>

      <Show when={exLine() !== null}>
        <div class="vim-ex-line" role="status">
          :{exLine()}
          <span class="vim-ex-caret" />
        </div>
      </Show>

      <Show when={toastMsg()}>
        {(msg) => (
          <div class="toast-pill">
            <span>{msg()}</span>
            <Show when={toastCanUndo() && undoStack().length > 0}>
              <button
                type="button"
                class="toast-undo-btn"
                onClick={() => {
                  setToastMsg("");
                  setToastCanUndo(false);
                  void performUndo();
                }}
              >
                Undo
              </button>
            </Show>
          </div>
        )}
      </Show>

      <Show when={confirmDialog()}>
        {(cd) => (
          <ConfirmModal
            title={cd().title}
            message={cd().message}
            confirmLabel={cd().confirmLabel}
            danger={cd().danger}
            onConfirm={() => {
              const fn = cd().resolve;
              setConfirmDialog(null);
              fn(true);
            }}
            onCancel={() => {
              const fn = cd().resolve;
              setConfirmDialog(null);
              fn(false);
            }}
          />
        )}
      </Show>

      <Show when={appSettingsOpen()}>
        <AppSettingsModal
          initialSection={appSettingsSection()}
          theme={theme()}
          scale={scale()}
          vimMode={vimMode()}
          vaults={vaults()}
          activeUrl={activeUrl()}
          connected={connected()}
          workspace={workspace()}
          serverWorkspaces={serverWorkspaces()}
          onClose={() => setAppSettingsOpen(false)}
          onSelectTheme={(id) => selectTheme(id)}
          onSelectScale={(s) => selectScale(s)}
          onSetVimMode={setVimModeEnabled}
          onConnectTo={(url, wsId) => void connectTo(url, wsId)}
          onRenameVault={(url, label) => renameVault(url, label)}
          onRemoveVault={(url) => removeVault(url)}
          onAddAndConnectVault={(label, url) => addAndConnectVault(label, url)}
          onCreateWorkspace={(name) => void handleCreateWorkspace(name)}
          onRenameWorkspace={(ws, name) => void handleRenameWorkspace(ws, name)}
          onDeleteWorkspace={(ws) => void handleDeleteWorkspace(ws)}
          onExportBlueprint={() => void openBlueprint()}
          onExportMarkdownVault={() => {
            const count = exportWorkspaceZip(
              nonTemplateNodes(),
              workspace()?.name ?? "Trackr Vault",
            );
            showToast(`Exported ${count} Markdown files (.zip)`);
          }}
          onListBackups={() => client().listBackups()}
          onCreateBackup={async () => {
            const res = await client().createBackup();
            showToast(`Saved DB snapshot: ${res.backup.filename}`);
            return res.backup;
          }}
          onOpenImport={(src) => setImportModalSource(src ?? "obsidian")}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />
      </Show>

      <Show when={importModalSource() && workspace()}>
        {(ws) => (
          <Loading fallback={null}>
            <ImportVaultModal
              initialSource={importModalSource()!}
              client={client()}
              workspaceId={ws().id}
              currentContainer={activeContainer() ?? null}
              onClose={() => setImportModalSource(null)}
              onCompleted={async (createdContainerId, summary) => {
                const ws = workspace();
                if (!ws) return;
                const [nodesRes, blocksRes] = await Promise.all([
                  client().listNodes(ws.id),
                  client().listAllBlocks(ws.id),
                ]);
                setRawNodes(nodesRes.nodes);
                setAllBlocks(blocksRes.blocks);
                if (createdContainerId !== null) {
                  const target = nodesRes.nodes.find((n) => n.id === createdContainerId);
                  if (target) void openContainer(target);
                }
                showToast(summary);
              }}
            />
          </Loading>
        )}
      </Show>

      <Show when={trashOpen()}>
        <TrashModal
          trashedNodes={trashedNodes()}
          orphanedNodes={orphanedNodesList()}
          allNodes={nodes()}
          nodeIconOf={nodeIconOf}
          onClose={() => setTrashOpen(false)}
          onEmptyTrash={() => void emptyTrash()}
          onRestoreNode={(item) => void restoreTrashedNode(item)}
          onPermanentlyDeleteNode={(item) => void permanentlyDeleteNode(item)}
          onPermanentlyDeleteOrphans={async (list) => {
            const ws = workspace();
            if (!ws || list.length === 0) return;
            const ids = new Set(list.map((n) => n.id));
            const prevRaw = rawNodes();
            setRawNodes((prev) => prev.filter((n) => !ids.has(n.id)));
            pruneNodeIdsFromHistory(ids);
            try {
              await client().batchDeleteNodes(
                ws.id,
                list.map((n) => n.id),
              );
              showToast(
                `Permanently deleted ${list.length} unlinked item${list.length === 1 ? "" : "s"}`,
              );
            } catch (e) {
              setRawNodes(prevRaw);
              setGlobalError(e instanceof Error ? e.message : String(e));
            }
          }}
        />
      </Show>

      <Show when={runReportModal()}>
        {(rm) => (
          <Loading fallback={null}>
            <RunReportModal
              output={rm().output}
              container={rm().container}
              allNodes={nodes()}
              allBlocks={allBlocks()}
              formsByModel={formsForScope(rm().container.id)}
              onClose={() => setRunReportModal(null)}
              onEditInStudio={() => {
                setStudioRequest(rm().output.id);
                openContainer(rm().container);
                setSettingsSection("reports");
                setContainerTab("settings");
              }}
              onNotify={showToast}
            />
          </Loading>
        )}
      </Show>

      <Show when={blueprintModal() !== null}>
        <BlueprintModal
          blueprintText={blueprintModal() ?? ""}
          workspaceSlug={workspace()?.slug || "trackr-vault"}
          onClose={() => setBlueprintModal(null)}
          onNotify={showToast}
          onImportMarkdownNotes={async (notesToImport) => {
            const ws = workspace();
            const cur = activeContainer();
            if (!ws || !cur || notesToImport.length === 0) return;
            const createdAll: TrackrNode[] = [];
            for (const note of notesToImport) {
              const created = await client().createNode(ws.id, {
                title: note.title,
                kind: note.kind,
                parent_id: cur.id,
                body_md: note.body_md,
                models: note.models,
                props: note.props,
              });
              createdAll.push(created);
            }
            if (createdAll.length > 0) {
              setNodes((prev) => [...prev, ...createdAll]);
              setBlueprintModal(null);
              showToast(
                `Imported ${createdAll.length} Markdown note${createdAll.length === 1 ? "" : "s"} into "${cur.title}"`,
              );
            }
          }}
        />
      </Show>
      </Loading>

      {/* Floating Drop Dock: appears ONLY while dragging item(s) out of a collection */}
      <Show when={activeNodeDrag()}>
        {(drag) => (
          <div class="drag-extract-dock">
            <span class="drag-extract-label">Moving {drag().label}:</span>
            <Show when={openNodeId() !== null ? (nodesById().get(openNodeId()!) ?? null) : null}>
              {(page) => (
                <div
                  class={
                    extractDockHover() === "page"
                      ? "drag-extract-zone active"
                      : "drag-extract-zone"
                  }
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                    setExtractDockHover("page");
                  }}
                  onDragLeave={() => {
                    if (extractDockHover() === "page") setExtractDockHover(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const ids = readDraggedNodeIds(e);
                    setExtractDockHover(null);
                    clearNodeDrag();
                    if (ids.length > 0) void handleDropNodesToHostPage(ids, page());
                  }}
                >
                  <span>↗</span>
                  <span>Pop out onto "{page().title}"</span>
                </div>
              )}
            </Show>
            <Show when={activeContainer()}>
              {(cont) => (
                <div
                  class={
                    extractDockHover() === "space"
                      ? "drag-extract-zone active"
                      : "drag-extract-zone"
                  }
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                    setExtractDockHover("space");
                  }}
                  onDragLeave={() => {
                    if (extractDockHover() === "space") setExtractDockHover(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const ids = readDraggedNodeIds(e);
                    setExtractDockHover(null);
                    clearNodeDrag();
                    if (ids.length > 0) void handleDropNodesToContainer(ids, cont().id);
                  }}
                >
                  <span>▣</span>
                  <span>Move to {cont().title}</span>
                </div>
              )}
            </Show>
            <div
              class={
                extractDockHover() === "unfiled"
                  ? "drag-extract-zone active"
                  : "drag-extract-zone"
              }
              onDragOver={(e) => {
                e.preventDefault();
                if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                setExtractDockHover("unfiled");
              }}
              onDragLeave={() => {
                if (extractDockHover() === "unfiled") setExtractDockHover(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const ids = readDraggedNodeIds(e);
                setExtractDockHover(null);
                clearNodeDrag();
                if (ids.length > 0) void handleDropNodesToUnfiled(ids);
              }}
            >
              <span>◌</span>
              <span>Unfiled</span>
            </div>
            <div
              class={
                extractDockHover() === "pick"
                  ? "drag-extract-zone active"
                  : "drag-extract-zone"
              }
              onDragOver={(e) => {
                e.preventDefault();
                if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                setExtractDockHover("pick");
              }}
              onDragLeave={() => {
                if (extractDockHover() === "pick") setExtractDockHover(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const ids = readDraggedNodeIds(e);
                setExtractDockHover(null);
                clearNodeDrag();
                const first = ids.length > 0 ? nodesById().get(ids[0]) : undefined;
                if (first) setMoveNodeTarget(first);
              }}
            >
              <span>⇄</span>
              <span>Pick destination…</span>
            </div>
          </div>
        )}
      </Show>
    </div>
    </Show>
  );
}
