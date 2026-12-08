import { createEffect, createMemo, createSignal, flush, lazy, Loading, onSettled, Show } from "solid-js";
import { stripEmbedMarker } from "./docEmbeds";
import {
  BUILTIN_PAGE_TEMPLATES,
  COLLECTION_PRESETS,
  collectionTemplateBlockId,
  encodeFlatDcf,
  encodeTemplateConfig,
  isCanvasBlock,
  isPageTemplateNode,
  isTemplateNode,
  isTrashedNode,
  mergeCollectionForm,
  parseCollectionFields,
  parseCollectionTemplates,
  parseCsvStrings,
  parseFlatDcf,
  parseMultiValue,
  parseTemplateBlock,
  resolveCollectionNodes,
  resolveDefaultProps,
  resolveModelsForScope,
  TrackrClient,
  type Attachment,
  type BaseViewStyle,
  type CollectionFieldSpec,
  type CollectionItemTemplate,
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
import {
  encodeAutomationConfig,
  executeAutomation,
  parseAutomationBlock,
  type AutomationDef,
  type AutomationRunLog,
} from "./automations";
import { CollectionViews } from "./CollectionViews";
import type { PaletteMode } from "./CommandPalette";
import { parseWikilinkRef, rewriteWikilinksInMarkdown } from "./markdownHelpers";
import type { ContainerSettingsTab } from "./ContainerSettingsView";
import { GridCanvas } from "./GridCanvas";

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
const AutomationsTab = lazy(() => import("./AutomationsView"), { export: "AutomationsTab" });
const IntakeFormView = lazy(() => import("./AutomationsView"), { export: "IntakeFormView" });
const RunAutomationModal = lazy(() => import("./AutomationsView"), {
  export: "RunAutomationModal",
});
const ContainerSettingsView = lazy(() => import("./ContainerSettingsView"), {
  export: "ContainerSettingsView",
});
const RunOutputModal = lazy(() => import("./OutputBuilderModal"), { export: "RunOutputModal" });
const ImportVaultModal = lazy(() => import("./modals/ImportVaultModal"), {
  export: "ImportVaultModal",
});
const MoveParentModal = lazy(() => import("./modals/MoveParentModal"), {
  export: "MoveParentModal",
});
import { emptyCanvasJson, isCanvasPageNode } from "./canvasDiagram";
import { activeNodeDrag, clearNodeDrag, readDraggedNodeIds } from "./dragTransfer";
import {
  encodeInputConfig,
  encodeIntegrationConfig,
  encodeOutputConfig,
  fireOutputWebhook,
  isDocumentOutputKind,
  parseInputBlock,
  parseIntegrationBlock,
  parseOutputBlock,
  runIntegrationSync,
  type ContainerInputDef,
  type ContainerIntegrationDef,
  type ContainerOutputDef,
  type ImportedEntry,
} from "./integrations";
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
import { NodePageView, type OpenDisplayMode } from "./NodePageView";
import { reconcileBlocksById, reconcileNodesById, shallowArrayEqual } from "./reactive";
import { downloadMarkdownVaultZip } from "./vaultTransfer";
import { Sidebar } from "./Sidebar";
import { SplitPaneShell } from "./SplitPaneShell";
import { TabBar, type SaveStatus } from "./TabBar";
import { buildNodeHash, parseNodeIdFromHash } from "./paletteHelpers";
import { createTabManager } from "./app/useTabManager";
import {
  cloneNodeLayoutBlocks,
  instantiateTemplateSpecsToContainer,
  remapEmbedMarkersInBody,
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
  templateContextLabelForNode as resolveTemplateContextLabel,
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
  todayIsoDate,
  type PickerCandidate,
} from "./app/workspaceHelpers";
import type { CaptureCollectionTarget, CaptureCreateKind } from "./QuickCaptureModal";
import { isTypingTarget } from "./shortcuts";
import {
  applyScale,
  applyTheme,
  loadLastSession,
  loadSavedScale,
  loadSavedSidebarCollapsed,
  loadSavedTabsState,
  loadSavedTheme,
  loadSavedVaults,
  makeTabId,
  normalizeVaultUrl,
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

  function openIntakeForm(a: AutomationDef) {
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
  const initialUrl =
    (initialSession?.url &&
    initialVaults.some((v) => normalizeVaultUrl(v.url) === normalizeVaultUrl(initialSession.url))
      ? initialSession.url
      : initialVaults[0]?.url) ?? "";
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
    () => nodes().filter((n) => n.kind !== "container" && !isTemplateNode(n)),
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
  function setNodes(nextActive: TrackrNode[]) {
    const nextIds = new Set(nextActive.map((n) => n.id));
    const preserved = rawNodes().filter(
      (n) => !nextIds.has(n.id) && (isTrashedNode(n) || isOrphanedNode(n)),
    );
    setRawNodes([...nextActive, ...preserved]);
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

  // Quiet save-status pill state (driven by TrackrClient.onMutation + connected state)
  const [saveStatusRaw, setSaveStatusRaw] = createSignal<SaveStatus>("idle");
  const effectiveSaveStatus = (): SaveStatus => (!connected() ? "offline" : saveStatusRaw());

  function handleReopenClosedTab() {
    if (reopenClosedTab()) {
      showToast("Reopened closed tab");
    }
  }

  function copyNodeDirectLink(nodeId: number) {
    const target = nodesById().get(nodeId);
    const url = `${window.location.origin}${window.location.pathname}${buildNodeHash(nodeId)}`;
    void navigator.clipboard?.writeText(url).then(() => {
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
  const [moveParentTarget, setMoveParentTarget] = createSignal<
    | { kind: "container"; node: TrackrNode }
    | { kind: "block"; block: ContainerBlock }
    | null
  >(null);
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
      const today = todayIsoDate();
      return nodes().filter((n) => {
        if (n.kind === "container") return false;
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
    const today = todayIsoDate();
    const existingNote = nodes().find(
      (n) => n.kind !== "container" && n.title.trim() === today,
    );
    if (existingNote) {
      openNode(existingNote);
      showToast(`Opened Daily Note · ${today}`);
      return;
    }
    try {
      let dailyContainer = nodes().find(
        (n) =>
          n.kind === "container" &&
          (n.title.toLowerCase() === "daily notes" || n.title.toLowerCase() === "journal"),
      );
      if (!dailyContainer) {
        dailyContainer = await client().createNode(ws.id, {
          title: "Daily Notes",
          kind: "container",
          parent_id: null,
          body_md: "",
          models: [],
          props: { icon: "◷" },
        });
        setNodes([...nodes(), dailyContainer]);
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
      setAllBlocks([...allBlocks(), dailyBlk]);
      setNodes([...nodes(), created]);
      openNode(created);
      showToast(`Created Daily Note · ${today}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  function allCollectionTargets(): CaptureCollectionTarget[] {
    const activeCid = activeContainerId();
    const byId = nodesById();
    const allNodesList = nodes();
    return allBlocks()
      .filter((b) => {
        if (b.kind !== "collection") return false;
        const owner = byId.get(b.container_id);
        return !owner || !isTemplateNode(owner);
      })
      .map((b) => {
        const cfg = parseFlatDcf(b.config_dcf);
        const modelsRaw = (cfg.models || cfg.model || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const merged = mergeCollectionForm(
          modelsRaw[0] ? formsByModel()[modelsRaw[0]] : undefined,
          parseCollectionFields(cfg),
        );
        const nodeTpls: CollectionItemTemplate[] = allNodesList
          .filter((n) => collectionTemplateBlockId(n) === b.id)
          .map((n) => ({
            id: `node_${n.id}`,
            name: n.title,
            icon: typeof n.props.icon === "string" ? n.props.icon : undefined,
            props: n.props,
            body_md: n.body_md,
            nodeId: n.id,
          }));
        const allTpls = [...nodeTpls, ...parseCollectionTemplates(cfg)];
        return {
          block: b,
          title: (cfg.title || "Collection").trim() || "Collection",
          containerId: b.container_id,
          containerTitle: byId.get(b.container_id)?.title ?? "Hub",
          tag: (cfg.collection_tag || "").trim(),
          models: modelsRaw,
          itemKind: (cfg.item_kind || "").trim(),
          fields: merged?.fields ?? [],
          templates: allTpls,
          defaultTemplateId: (cfg.default_template_id || "").trim() || undefined,
        };
      })
      .sort((a, b) => {
        const aLocal = a.containerId === activeCid ? 0 : 1;
        const bLocal = b.containerId === activeCid ? 0 : 1;
        if (aLocal !== bLocal) return aLocal - bLocal;
        return a.title.localeCompare(b.title);
      });
  }

  function collectionBadgeLabelForNode(node: TrackrNode): string {
    return resolveCollectionBadgeLabel(node, allBlocks());
  }

  function remapNodeIdEverywhere(oldId: number, newId: number) {
    setTabs(
      tabs().map((t) => (t.openNodeId === oldId ? { ...t, openNodeId: newId } : t)),
    );
    const ps = peekState();
    if (ps && ps.nodeId === oldId) {
      setPeekState({ ...ps, nodeId: newId });
    }
    if (recentIds().includes(oldId)) {
      const next = recentIds().map((id) => (id === oldId ? newId : id));
      setRecentIdsRaw(next);
      saveJsonIds("trackr.recent.v1", next);
    }
    if (pinnedIds().includes(oldId)) {
      const next = pinnedIds().map((id) => (id === oldId ? newId : id));
      setPinnedIdsRaw(next);
      saveJsonIds("trackr.pinned.v1", next);
    }
  }

  async function handleAssignNodeToCollection(node: TrackrNode, col: CaptureCollectionTarget) {
    const ws = workspace();
    if (!ws) return;
    try {
      const targetContainerId = col.containerId;
      const desiredKind: "item" | "doc" =
        col.itemKind === "doc"
          ? "doc"
          : col.itemKind === "item"
            ? "item"
            : node.kind === "container"
              ? "item"
              : node.kind;

      const nextModels = [...node.models];
      if (col.models.length > 0 && !col.models.some((m) => nextModels.includes(m))) {
        nextModels.push(col.models[0]);
      }

      const defaults =
        col.models[0] && formsByModel()[col.models[0]]
          ? resolveDefaultProps(formsByModel()[col.models[0]])
          : {};
      const nextProps: Record<string, PropValue> = {
        ...defaults,
        ...node.props,
        _unfiled: "",
        _collection: col.tag ? col.tag : "",
      };

      // Remove any old standalone doc tile pointing to this node so pinnedDocNodeIds doesn't exclude it
      const oldDocTiles =
        col.itemKind !== "doc"
          ? allBlocks().filter(
              (b) =>
                b.kind === "doc" &&
                Number(parseFlatDcf(b.config_dcf).node_id || 0) === node.id,
            )
          : [];
      for (const dt of oldDocTiles) {
        await client().deleteBlock(ws.id, dt.container_id, dt.id);
      }
      if (oldDocTiles.length > 0) {
        const removed = new Set(oldDocTiles.map((b) => b.id));
        setAllBlocks(allBlocks().filter((b) => !removed.has(b.id)));
      }

      if (node.parent_id === targetContainerId) {
        const updated = await client().updateNode(ws.id, node.id, {
          models: nextModels,
          props: nextProps,
        });
        setNodes(nodes().map((n) => (n.id === updated.id ? updated : n)));
      } else {
        const moved = await client().createNode(ws.id, {
          title: node.title,
          kind: desiredKind,
          parent_id: targetContainerId,
          body_md: node.body_md,
          models: nextModels,
          props: nextProps,
        });
        await client().deleteNode(ws.id, node.id);
        setNodes([...nodes().filter((n) => n.id !== node.id), moved]);
        remapNodeIdEverywhere(node.id, moved.id);
      }
      showToast(`Assigned "${node.title}" → ⊞ ${col.title}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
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

  async function handleMoveNodeToContainerStandalone(node: TrackrNode, targetContainer: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    try {
      const nextPropsForPatch: Record<string, PropValue | null> = {
        ...node.props,
        _collection: null,
        _unfiled: "true",
      };
      const nextPropsForCreate: Record<string, PropValue> = {
        ...node.props,
        _unfiled: "true",
      };
      delete nextPropsForCreate._collection;

      const oldDocTiles = allBlocks().filter(
        (b) =>
          b.kind === "doc" &&
          Number(parseFlatDcf(b.config_dcf).node_id || 0) === node.id,
      );
      for (const dt of oldDocTiles) {
        await client().deleteBlock(ws.id, dt.container_id, dt.id);
      }
      if (oldDocTiles.length > 0) {
        const removed = new Set(oldDocTiles.map((b) => b.id));
        setAllBlocks(allBlocks().filter((b) => !removed.has(b.id)));
      }

      let finalNode: TrackrNode;
      if (node.parent_id === targetContainer.id) {
        finalNode = await updateNodeClearProps(
          ws.id,
          node.id,
          { props: nextPropsForPatch },
          ["_collection"],
        );
        setNodes(nodes().map((n) => (n.id === finalNode.id ? finalNode : n)));
      } else {
        const moved = await client().createNode(ws.id, {
          title: node.title,
          kind: node.kind === "container" ? "item" : node.kind,
          parent_id: targetContainer.id,
          body_md: node.body_md,
          models: node.models,
          props: nextPropsForCreate,
        });
        await client().deleteNode(ws.id, node.id);
        setNodes([...nodes().filter((n) => n.id !== node.id), moved]);
        remapNodeIdEverywhere(node.id, moved.id);
        finalNode = moved;
      }

      // If standalone doc in a grid container, place a clean doc tile on that canvas
      if (finalNode.kind === "doc" && targetContainer.view_mode !== "database") {
        const targetBlks = allBlocks().filter(
          (b) => b.container_id === targetContainer.id && isCanvasBlock(b),
        );
        const nextY = targetBlks.reduce((m, b) => Math.max(m, b.y + 1), 0);
        const docBlk = await client().upsertBlock(ws.id, targetContainer.id, {
          kind: "doc",
          config_dcf: encodeFlatDcf({ title: finalNode.title, node_id: String(finalNode.id) }),
          x: 0,
          y: nextY,
          w: 12,
          h: 2,
        });
        setAllBlocks([...allBlocks(), docBlk]);
      }

      showToast(`Moved "${finalNode.title}" → ▣ ${targetContainer.title}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  const [extractDockHover, setExtractDockHover] = createSignal<string | null>(null);

  async function handleDropNodesToCollectionBlock(
    nodeIds: number[],
    targetBlock: ContainerBlock,
  ) {
    const ws = workspace();
    if (!ws || nodeIds.length === 0) return;
    const cfg = parseFlatDcf(targetBlock.config_dcf);
    const targetTag = (cfg.collection_tag || "").trim();
    const targetModels = parseCsvStrings(cfg.models || cfg.model);
    const primaryModel = targetModels[0] || "";
    const isGlobal = cfg.scope === "global";
    const colTitle = cfg.title || primaryModel || "Collection";
    const defaults =
      primaryModel && formsByModel()[primaryModel]
        ? resolveDefaultProps(formsByModel()[primaryModel])
        : {};

    let movedCount = 0;
    let lastTitle = "";
    try {
      markLocalMutation();
      for (const id of nodeIds) {
        const node = nodesById().get(id);
        if (!node || node.id === targetBlock.container_id) continue;

        const nextModels = [...node.models];
        if (primaryModel && !targetModels.some((m) => nextModels.includes(m))) {
          nextModels.push(primaryModel);
        }
        const nextProps: Record<string, PropValue | null> = {
          ...defaults,
          ...node.props,
          _unfiled: null,
          _collection: targetTag ? targetTag : null,
        };

        // Remove any old standalone canvas doc tile pointing to this node
        const oldDocTiles = allBlocks().filter(
          (b) =>
            b.kind === "doc" &&
            Number(parseFlatDcf(b.config_dcf).node_id || 0) === node.id,
        );
        for (const dt of oldDocTiles) {
          await client().deleteBlock(ws.id, dt.container_id, dt.id);
        }
        if (oldDocTiles.length > 0) {
          const removed = new Set(oldDocTiles.map((b) => b.id));
          setAllBlocks(allBlocks().filter((b) => !removed.has(b.id)));
        }

        const patch: {
          parent_id?: number;
          models: string[];
          props: Record<string, PropValue | null>;
        } = {
          models: nextModels,
          props: nextProps,
        };
        if (!isGlobal && node.parent_id !== targetBlock.container_id) {
          patch.parent_id = targetBlock.container_id;
        }
        const clearedKeys = targetTag ? ["_unfiled"] : ["_unfiled", "_collection"];
        const updated = await updateNodeClearProps(ws.id, node.id, patch, clearedKeys);
        setNodes(nodes().map((n) => (n.id === updated.id ? updated : n)));
        movedCount += 1;
        lastTitle = updated.title;
      }
      if (movedCount > 0) {
        showToast(
          movedCount === 1
            ? `Moved "${lastTitle}" → ⊞ ${colTitle}`
            : `Moved ${movedCount} items → ⊞ ${colTitle}`,
        );
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleDropNodesToContainer(
    nodeIds: number[],
    targetContainerId: number,
    opts?: { sectionId?: number },
  ) {
    const ws = workspace();
    const targetContainer = nodesById().get(targetContainerId);
    if (!ws || !targetContainer || nodeIds.length === 0) return;

    // If dropping into a full-page database container, assign into its primary collection!
    if (targetContainer.view_mode === "database") {
      const dbBlk = allBlocks().find(
        (b) =>
          b.container_id === targetContainer.id &&
          (b.kind === "collection" || b.kind === "hoist"),
      );
      if (dbBlk) {
        await handleDropNodesToCollectionBlock(nodeIds, dbBlk);
        return;
      }
    }

    let movedCount = 0;
    let lastTitle = "";
    try {
      markLocalMutation();
      for (const id of nodeIds) {
        const node = nodesById().get(id);
        if (!node || node.id === targetContainer.id) continue;

        const nextProps: Record<string, PropValue | null> = {
          ...node.props,
          _collection: null,
          _unfiled: null,
        };

        // Remove any old doc tiles on other containers
        const oldDocTiles = allBlocks().filter(
          (b) =>
            b.kind === "doc" &&
            Number(parseFlatDcf(b.config_dcf).node_id || 0) === node.id,
        );
        for (const dt of oldDocTiles) {
          await client().deleteBlock(ws.id, dt.container_id, dt.id);
        }
        if (oldDocTiles.length > 0) {
          const removed = new Set(oldDocTiles.map((b) => b.id));
          setAllBlocks(allBlocks().filter((b) => !removed.has(b.id)));
        }

        const updated = await updateNodeClearProps(
          ws.id,
          node.id,
          {
            parent_id: targetContainer.id,
            props: nextProps,
          },
          ["_collection", "_unfiled"],
        );
        setNodes(nodes().map((n) => (n.id === updated.id ? updated : n)));

        // Place a clean standalone tile on the Space canvas (or inside dropped Section)
        const targetBlks = allBlocks().filter(
          (b) => b.container_id === targetContainer.id && isCanvasBlock(b),
        );
        const nextY = targetBlks.reduce((m, b) => Math.max(m, b.y + 1), 0);
        const tileCfg: Record<string, string> = {
          title: updated.title,
          node_id: String(updated.id),
        };
        if (opts?.sectionId) tileCfg.section_id = String(opts.sectionId);
        const docBlk = await client().upsertBlock(ws.id, targetContainer.id, {
          kind: "doc",
          config_dcf: encodeFlatDcf(tileCfg),
          x: 0,
          y: nextY,
          w: 12,
          h: 2,
        });
        setAllBlocks([...allBlocks(), docBlk]);

        movedCount += 1;
        lastTitle = updated.title;
      }
      if (movedCount > 0) {
        showToast(
          movedCount === 1
            ? `Moved "${lastTitle}" out → ▣ ${targetContainer.title}`
            : `Moved ${movedCount} items out → ▣ ${targetContainer.title}`,
        );
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleDropNodesToHostPage(
    nodeIds: number[],
    hostNode: TrackrNode,
  ): Promise<number[]> {
    const ws = workspace();
    if (!ws || nodeIds.length === 0) return [];
    const createdBlockIds: number[] = [];
    let movedCount = 0;
    let lastTitle = "";
    try {
      markLocalMutation();
      for (const id of nodeIds) {
        const node = nodesById().get(id);
        if (!node || node.id === hostNode.id) continue;

        const nextProps: Record<string, PropValue | null> = {
          ...node.props,
          _collection: null,
          _unfiled: null,
        };

        const updated = await updateNodeClearProps(
          ws.id,
          node.id,
          {
            parent_id: hostNode.id,
            props: nextProps,
          },
          ["_collection", "_unfiled"],
        );
        setNodes(nodes().map((n) => (n.id === updated.id ? updated : n)));

        // Embed it right onto the host page as a standalone node block!
        const blk = await handleAddDocNode(hostNode, updated);
        if (blk) createdBlockIds.push(blk.id);
        movedCount += 1;
        lastTitle = updated.title;
      }
      if (movedCount > 0) {
        showToast(
          movedCount === 1
            ? `Moved "${lastTitle}" out of collection onto "${hostNode.title}"`
            : `Moved ${movedCount} items out of collection onto "${hostNode.title}"`,
        );
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
    return createdBlockIds;
  }

  async function handleDropNodesToUnfiled(nodeIds: number[]) {
    const ws = workspace();
    if (!ws || nodeIds.length === 0) return;
    let movedCount = 0;
    let lastTitle = "";
    try {
      markLocalMutation();
      for (const id of nodeIds) {
        const node = nodesById().get(id);
        if (!node) continue;

        const nextProps: Record<string, PropValue | null> = {
          ...node.props,
          _collection: null,
          _unfiled: "true",
        };

        const oldDocTiles = allBlocks().filter(
          (b) =>
            b.kind === "doc" &&
            Number(parseFlatDcf(b.config_dcf).node_id || 0) === node.id,
        );
        for (const dt of oldDocTiles) {
          await client().deleteBlock(ws.id, dt.container_id, dt.id);
        }
        if (oldDocTiles.length > 0) {
          const removed = new Set(oldDocTiles.map((b) => b.id));
          setAllBlocks(allBlocks().filter((b) => !removed.has(b.id)));
        }

        const updated = await updateNodeClearProps(
          ws.id,
          node.id,
          { props: nextProps },
          ["_collection"],
        );
        setNodes(nodes().map((n) => (n.id === updated.id ? updated : n)));
        movedCount += 1;
        lastTitle = updated.title;
      }
      if (movedCount > 0) {
        showToast(
          movedCount === 1
            ? `Moved "${lastTitle}" out to Unfiled`
            : `Moved ${movedCount} items out to Unfiled`,
        );
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleSaveTemplateFromQuickCapture(opts: {
    name: string;
    body_md: string;
    props: Record<string, PropValue>;
    collectionBlockId: number | null;
    openInEditor: boolean;
  }): Promise<string | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      const cleanProps: Record<string, PropValue> = { ...opts.props };
      delete cleanProps._collection;
      delete cleanProps._unfiled;
      delete cleanProps._page_template;
      delete cleanProps._collection_template;

      if (opts.collectionBlockId !== null) {
        const targetCol = allCollectionTargets().find((c) => c.block.id === opts.collectionBlockId);
        const primaryModel = targetCol?.models[0];
        const created = await client().createNode(ws.id, {
          title: opts.name.trim() || "New Collection Template",
          kind: targetCol?.itemKind === "doc" ? "doc" : "item",
          parent_id: targetCol?.containerId ?? null,
          body_md: opts.body_md,
          models: primaryModel ? [primaryModel] : [],
          props: {
            ...cleanProps,
            _collection_template: String(opts.collectionBlockId),
          },
        });
        setNodes([...nodes(), created]);
        showToast(`Saved template "${created.title}"`);
        if (opts.openInEditor) openNode(created);
        return `node_${created.id}`;
      }

      const created = await client().createNode(ws.id, {
        title: opts.name.trim() || "New Page Template",
        kind: "doc",
        parent_id: null,
        body_md: opts.body_md,
        props: {
          ...cleanProps,
          _page_template: "true",
        },
      });
      setNodes([...nodes(), created]);
      showToast(`Saved page template "${created.title}"`);
      if (opts.openInEditor) openNode(created);
      return `node_${created.id}`;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleQuickCaptureSubmit(opts: {
    title: string;
    body_md: string;
    kind: "item" | "doc" | "container";
    createKind?: CaptureCreateKind;
    containerId: number | null;
    collectionBlockId: number | null;
    props: Record<string, PropValue>;
    models?: string[];
    templateId?: string | null;
    openAfter: boolean;
  }): Promise<TrackrNode | null> {
    const ws = workspace();
    if (!ws) return null;

    const targetCol =
      opts.collectionBlockId !== null
        ? allCollectionTargets().find((c) => c.block.id === opts.collectionBlockId) ?? null
        : null;

    const destParentId = targetCol ? targetCol.containerId : opts.containerId;
    const isCanvas = !targetCol && opts.createKind === "canvas";
    const isLayout = !targetCol && (opts.createKind === "layout" || opts.kind === "container");
    const desiredKind: "item" | "doc" | "container" = targetCol
      ? targetCol.itemKind === "doc"
        ? "doc"
        : targetCol.itemKind === "item"
          ? "item"
          : opts.kind === "container"
            ? "doc"
            : opts.kind
      : isLayout
        ? "container"
        : "doc";

    const modelsToAttach =
      opts.models && opts.models.length > 0
        ? opts.models
        : targetCol && targetCol.models.length > 0
          ? [targetCol.models[0]]
          : [];

    // Inherit default template from target Collection ONLY when caller did not explicitly specify templateId
    let defTplBody = "";
    let defTplProps: Record<string, PropValue> = {};
    let defTplModels: string[] = [];
    let defTplNodeId: number | undefined;
    if (targetCol && opts.templateId === undefined) {
      const colCfg = parseFlatDcf(targetCol.block.config_dcf);
      const defId = (colCfg.default_template_id || "").trim();
      if (defId) {
        const hit = (targetCol.templates ?? []).find((t) => t.id === defId);
        if (hit) {
          const liveNode = hit.nodeId ? nodes().find((n) => n.id === hit.nodeId) : undefined;
          defTplNodeId = liveNode?.id;
          defTplBody = liveNode ? liveNode.body_md : hit.body_md;
          defTplModels = liveNode && liveNode.models.length > 0 ? liveNode.models : [];
          const rawP: Record<string, PropValue> = {
            ...(liveNode ? liveNode.props : (hit.props ?? {})),
          };
          delete rawP._collection_template;
          delete rawP._page_template;
          delete rawP._collection;
          if (hit.icon && !rawP.icon) rawP.icon = hit.icon;
          defTplProps = rawP;
        }
      }
    }

    const mergedProps: Record<string, PropValue> = {
      ...(modelsToAttach[0] ? resolveDefaultProps(formsByModel()[modelsToAttach[0]]) : {}),
      ...defTplProps,
      ...(isCanvas
        ? { source_format: "obsidian_canvas", page_view: "canvas", icon: "❖" }
        : {}),
      ...(isLayout ? { _surface: "grid" } : {}),
      ...(targetCol?.tag ? { _collection: targetCol.tag } : {}),
      ...opts.props,
    };

    let created = await client().createNode(ws.id, {
      title: opts.title,
      kind: desiredKind,
      parent_id: destParentId,
      body_md: isCanvas ? emptyCanvasJson() : opts.body_md || defTplBody,
      models: defTplModels.length > 0 ? defTplModels : modelsToAttach,
      props: mergedProps,
    });
    let extraNodes: TrackrNode[] = [];
    if (defTplNodeId) {
      const cloned = await cloneNodeLayoutBlocks({
        client: client(),
        workspaceId: ws.id,
        sourceNodeId: defTplNodeId,
        targetNodeId: created.id,
        allBlocks: allBlocks(),
        allNodes: nodes(),
      });
      if (cloned.createdBlocks.length > 0) {
        setAllBlocks([...allBlocks(), ...cloned.createdBlocks]);
      }
      extraNodes = cloned.createdNodes;
      if (cloned.blockIdMap.size > 0 && created.body_md) {
        const remappedBody = remapEmbedMarkersInBody(created.body_md, cloned.blockIdMap);
        if (remappedBody !== created.body_md) {
          created = await client().updateNode(ws.id, created.id, { body_md: remappedBody });
        }
      }
    }
    setNodes([...nodes(), created, ...extraNodes]);
    recordRecent(created.id);

    const destLabel = targetCol
      ? `⊞ ${targetCol.title}`
      : destParentId !== null
        ? `${nodesById().get(destParentId)?.title ?? "Parent"}`
        : ws.name;
    showToast(`Created "${created.title}" → ${destLabel}`);
    if (opts.openAfter) {
      openNode(created);
    }
    return created;
  }

  async function handleQuickInsertBlock(
    preset:
      | "tasks"
      | "notes"
      | "checklist"
      | "button_new"
      | "button_daily"
      | "section"
      | "container",
    sectionId?: number,
  ) {
    const ws = workspace();
    const cur = activeLayoutHostNode();
    if (!ws || !cur) return;
    if (preset === "container") {
      setModalError("");
      setContainerModal({ parentId: cur.id, parentLabel: cur.title });
      return;
    }
    const secPatch: Record<string, string> = sectionId ? { section_id: String(sectionId) } : {};
    const maxY = canvasBlocksForNode(cur.id).reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
    try {
      if (preset === "section") {
        const created = await client().upsertBlock(ws.id, cur.id, {
          kind: "section",
          x: 0,
          y: maxY,
          w: 12,
          h: 2,
          config_dcf: encodeFlatDcf({ title: "Section", collapsed: "false" }),
        });
        setAllBlocks([...allBlocks(), created]);
        showToast("Added collapsible section");
      } else if (preset === "tasks") {
        const tasksPreset = COLLECTION_PRESETS.find((p) => p.id === "tasks") ?? COLLECTION_PRESETS[1];
        const presetViews = tasksPreset.views ?? [];
        const cfg: Record<string, string> = {
          title: "Tasks",
          fields_json: JSON.stringify(tasksPreset.fields),
          ...(presetViews.length > 0
            ? { views_json: JSON.stringify(presetViews), active_view: presetViews[0].id }
            : {}),
          open_in: "center",
          ...secPatch,
        };
        const created = await client().upsertBlock(ws.id, cur.id, {
          kind: "collection",
          x: 0,
          y: maxY,
          w: 12,
          h: 6,
          config_dcf: encodeFlatDcf(cfg),
        });
        setAllBlocks([...allBlocks(), created]);
        showToast('Inserted "Tasks" collection');
      } else if (preset === "notes" || preset === "checklist") {
        const docNode = await client().createNode(ws.id, {
          title: preset === "checklist" ? "Checklist" : "Quick Notes",
          kind: "doc",
          parent_id: cur.id,
          body_md: preset === "checklist" ? "- [ ] First task\n- [ ] Second task\n" : "",
          models: [],
          props: {},
        });
        const created = await client().upsertBlock(ws.id, cur.id, {
          kind: "doc",
          x: 0,
          y: maxY,
          w: 12,
          h: 4,
          config_dcf: encodeFlatDcf({
            title: docNode.title,
            node_id: String(docNode.id),
            ...secPatch,
          }),
        });
        setNodes([...nodes(), docNode]);
        setAllBlocks([...allBlocks(), created]);
        showToast(preset === "checklist" ? "Inserted Checklist block" : "Inserted Quick Note");
      } else if (preset === "button_new" || preset === "button_daily") {
        const cfg: Record<string, string> =
          preset === "button_daily"
            ? { label: "◷ Open Today's Note", action: "daily", ...secPatch }
            : { label: "+ New Item", action: "create", kind: "item", ...secPatch };
        const created = await client().upsertBlock(ws.id, cur.id, {
          kind: "button",
          x: 0,
          y: maxY,
          w: 4,
          h: 1,
          config_dcf: encodeFlatDcf(cfg),
        });
        setAllBlocks([...allBlocks(), created]);
        showToast(`Inserted "${cfg.label}" button`);
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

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
      setFormsByModelId({ ...formsByModelId(), [saved.id]: form });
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
      setNodes([...nodes(), created]);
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

  function handleSyncIntegrationById(blockId: number) {
    const integ = containerIntegrations().find((x) => x.id === blockId);
    if (integ) {
      void handleSyncIntegration(integ);
    } else {
      showToast("Integration not found in this container");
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

  async function handleReparentContainer(container: TrackrNode, targetParentId: number | null) {
    const ws = workspace();
    if (!ws || container.parent_id === targetParentId) return;
    if (targetParentId !== null) {
      const forbidden = descendantIdSet(container.id, rawNodes());
      if (forbidden.has(targetParentId)) {
        showToast("Cannot move a container inside itself or one of its descendants");
        return;
      }
    }
    try {
      const updated = await client().updateNode(ws.id, container.id, {
        parent_id: targetParentId,
      });
      setRawNodes(rawNodes().map((n) => (n.id === updated.id ? updated : n)));

      // Move or clean up any linked container tile on the old parent's canvas
      const oldTiles = allBlocks().filter(
        (b) =>
          b.kind === "container" &&
          Number(parseFlatDcf(b.config_dcf).container_id || 0) === container.id,
      );
      const targetNode =
        targetParentId !== null ? (nodesById().get(targetParentId) ?? null) : null;
      const shouldPlaceTileOnTarget =
        targetNode !== null &&
        targetNode.kind === "container" &&
        targetNode.view_mode !== "database";

      if (oldTiles.length > 0) {
        const [firstTile, ...restTiles] = oldTiles;
        for (const extra of restTiles) {
          await client().deleteBlock(ws.id, extra.container_id, extra.id);
        }
        const removedIds = new Set(restTiles.map((b) => b.id));
        if (shouldPlaceTileOnTarget && targetParentId !== null) {
          const targetBlks = allBlocks().filter(
            (b) => b.container_id === targetParentId && isCanvasBlock(b),
          );
          const nextY = targetBlks.reduce((m, b) => Math.max(m, b.y + 1), 0);
          const tileCfg = parseFlatDcf(firstTile.config_dcf);
          delete tileCfg.section_id;
          const movedTile = await client().upsertBlock(ws.id, targetParentId, {
            id: firstTile.id,
            kind: "container",
            config_dcf: encodeFlatDcf(tileCfg),
            x: 0,
            y: nextY,
            w: 12,
            h: firstTile.h,
          });
          setAllBlocks(
            allBlocks()
              .filter((b) => !removedIds.has(b.id))
              .map((b) => (b.id === movedTile.id ? movedTile : b)),
          );
        } else {
          await client().deleteBlock(ws.id, firstTile.container_id, firstTile.id);
          removedIds.add(firstTile.id);
          setAllBlocks(allBlocks().filter((b) => !removedIds.has(b.id)));
        }
      } else if (shouldPlaceTileOnTarget && targetParentId !== null) {
        const targetBlks = allBlocks().filter(
          (b) => b.container_id === targetParentId && isCanvasBlock(b),
        );
        const nextY = targetBlks.reduce((m, b) => Math.max(m, b.y + 1), 0);
        const createdTile = await client().upsertBlock(ws.id, targetParentId, {
          kind: "container",
          config_dcf: encodeFlatDcf({
            title: container.title,
            container_id: String(container.id),
          }),
          x: 0,
          y: nextY,
          w: 12,
          h: 2,
        });
        setAllBlocks([...allBlocks(), createdTile]);
      }

      if (targetParentId !== null) {
        setExpanded({ ...expanded(), [targetParentId]: true });
      }
      showToast(
        targetNode
          ? `Moved "${container.title}" into ${targetNode.title}`
          : `Moved "${container.title}" to top level`,
      );
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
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

  async function handleMoveCollectionBlock(block: ContainerBlock, targetParentId: number) {
    const ws = workspace();
    if (!ws || block.container_id === targetParentId) return;
    const targetNode = nodesById().get(targetParentId);
    if (!targetNode) return;

    const liveBlock = allBlocks().find((b) => b.id === block.id) ?? block;
    const cfg = parseFlatDcf(liveBlock.config_dcf);
    const title = cfg.title || cfg.model || "Collection";
    const ownedItems = ownedLocalItemsForBlock(liveBlock);

    // Prevent circular move into one of the collection's own items
    if (ownedItems.some((n) => n.id === targetParentId)) {
      showToast("Cannot move a collection inside one of its own items");
      return;
    }

    try {
      const nextCfg: Record<string, string> = { ...cfg };
      delete nextCfg.section_id;

      // Ensure collection_tag isolation if target already has other blocks or children
      let tagToApply = (nextCfg.collection_tag || "").trim();
      let addedNewTag = false;
      if (liveBlock.kind === "collection" && (nextCfg.scope || "local") === "local" && !tagToApply) {
        const targetHasOthers =
          allBlocks().some((b) => b.container_id === targetParentId && b.id !== liveBlock.id) ||
          nodes().some((n) => n.parent_id === targetParentId);
        if (targetHasOthers) {
          tagToApply = `col_${liveBlock.id}`;
          nextCfg.collection_tag = tagToApply;
          addedNewTag = true;
        }
      }

      const targetBlks = allBlocks().filter((b) => b.container_id === targetParentId);
      const nextY = targetBlks.reduce((m, b) => Math.max(m, b.y + 1), 0);

      const movedBlock = await client().upsertBlock(ws.id, targetParentId, {
        id: liveBlock.id,
        kind: liveBlock.kind,
        config_dcf: encodeFlatDcf(nextCfg),
        x: 0,
        y: nextY,
        w: 12,
        h: Math.max(liveBlock.h, 5),
      });

      // Reparent owned local items in parallel batches so large collections move quickly
      const updatedItemsById = new Map<number, TrackrNode>();
      const BATCH_SIZE = 16;
      for (let i = 0; i < ownedItems.length; i += BATCH_SIZE) {
        const chunk = ownedItems.slice(i, i + BATCH_SIZE);
        const results = await Promise.all(
          chunk.map((item) =>
            client().updateNode(ws.id, item.id, {
              parent_id: targetParentId,
              ...(addedNewTag ? { props: { _collection: tagToApply } } : {}),
            }),
          ),
        );
        for (const r of results) updatedItemsById.set(r.id, r);
      }

      setAllBlocks(allBlocks().map((b) => (b.id === movedBlock.id ? movedBlock : b)));

      // Strip inline embed marker from old host document's body_md if present
      const oldHost = nodesById().get(liveBlock.container_id);
      if (oldHost) {
        const cleanedOldBody = stripEmbedMarker(oldHost.body_md, liveBlock.id);
        if (cleanedOldBody !== oldHost.body_md) {
          const updatedOldHost = await client().updateNode(ws.id, oldHost.id, {
            body_md: cleanedOldBody,
          });
          updatedItemsById.set(updatedOldHost.id, updatedOldHost);
        }
      }

      if (updatedItemsById.size > 0) {
        setRawNodes(rawNodes().map((n) => updatedItemsById.get(n.id) ?? n));
      }

      // Keep any tab that had this collection expanded cleanly aligned
      setTabs(
        tabs().map((t) => {
          if (t.expandedBlockId !== movedBlock.id) return t;
          if (targetNode.kind === "container") {
            return { ...t, containerId: targetNode.id, openNodeId: null };
          }
          return { ...t, expandedBlockId: null, openNodeId: targetNode.id };
        }),
      );

      const itemCountSuffix =
        ownedItems.length > 0
          ? ` (${ownedItems.length} ${ownedItems.length === 1 ? "item" : "items"})`
          : "";
      showToast(`Moved "${title}"${itemCountSuffix} to ${targetNode.title}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  function handleSidebarContainerDrop(
    srcId: number,
    targetId: number,
    pos: "before" | "inside" | "after",
  ) {
    if (srcId === targetId) return;
    const srcNode = nodesById().get(srcId);
    const targetNode = nodesById().get(targetId);
    if (!srcNode || !targetNode) return;

    if (pos === "inside") {
      if (srcNode.kind === "container") {
        void handleReparentContainer(srcNode, targetId);
      } else {
        void handleMoveNode(srcNode, targetId);
      }
      return;
    }

    // Dropping before/after a container at a different nesting level also reparents to match it
    if (srcNode.kind === "container" && srcNode.parent_id !== targetNode.parent_id) {
      void handleReparentContainer(srcNode, targetNode.parent_id);
    }

    const allContainers = nodes().filter((n) => n.kind === "container");
    const curIds = sortBySidebarOrder(allContainers).map((c) => c.id);
    const filtered = curIds.filter((id) => id !== srcId);
    const tIdx = filtered.indexOf(targetId);
    if (tIdx < 0) return;
    if (pos === "before") {
      filtered.splice(tIdx, 0, srcId);
    } else {
      filtered.splice(tIdx + 1, 0, srcId);
    }
    setSidebarOrderRaw(filtered);
    saveJsonIds("trackr.sidebarOrder.v1", filtered);
    persistWorkspaceSettings({ sidebarOrder: filtered });
    if (srcNode.parent_id === targetNode.parent_id) {
      showToast("Reordered container");
    }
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
  const automations = createMemo((): AutomationDef[] =>
    allBlocks()
      .map(parseAutomationBlock)
      .filter((a): a is AutomationDef => a !== null),
  );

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
    if (isCanvasPageNode(node)) return;
    setNodeSettingsId(null);
    setExpandedBlockId(null);
    const colSurface = collectionDefaultSurfaceForNode(node);
    const defaultSurface: "doc" | "grid" =
      colSurface ?? (node.kind === "container" ? "grid" : "doc");
    const savedSurface = target === defaultSurface ? "" : target;
    const staysSidebarContainer = node.kind === "container" || savedSurface === "grid";

    if (target === "grid") {
      if (staysSidebarContainer) {
        const parentContId = nearestSidebarContainerParentId(node);
        if (parentContId !== null) {
          setExpanded({ ...expanded(), [parentContId]: true });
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
    } else if (node.kind !== "container" && focusedTab()?.containerId === node.id) {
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
    await handleQuickPropChange(node, "_surface", savedSurface);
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
        (b.kind === "input" || b.kind === "output" || b.kind === "automation" || b.kind === "integration")
      ) {
        count += 1;
      }
    }
    return count;
  }

  const containerInputs = createMemo((): ContainerInputDef[] => {
    const cid = settingsHostNode()?.id ?? null;
    if (cid === null) return [];
    return allBlocks()
      .filter((b) => b.container_id === cid)
      .map(parseInputBlock)
      .filter((x): x is ContainerInputDef => x !== null);
  });

  const containerOutputs = createMemo((): ContainerOutputDef[] => {
    const cid = settingsHostNode()?.id ?? null;
    if (cid === null) return [];
    return allBlocks()
      .filter((b) => b.container_id === cid)
      .map(parseOutputBlock)
      .filter((x): x is ContainerOutputDef => x !== null);
  });

  const containerIntegrations = createMemo((): ContainerIntegrationDef[] => {
    const cid = settingsHostNode()?.id ?? null;
    if (cid === null) return [];
    return allBlocks()
      .filter((b) => b.container_id === cid)
      .map(parseIntegrationBlock)
      .filter((x): x is ContainerIntegrationDef => x !== null);
  });

  const [settingsSection, setSettingsSection] = createSignal<ContainerSettingsTab>("general");

  const [autoModal, setAutoModal] = createSignal<{ open: true; initial: AutomationDef | null } | null>(null);
  const [runAutoPrompt, setRunAutoPrompt] = createSignal<AutomationDef | null>(null);
  const [runOutputModal, setRunOutputModal] = createSignal<{
    output: ContainerOutputDef;
    container: TrackrNode;
  } | null>(null);
  const [autoRunLogs, setAutoRunLogs] = createSignal<AutomationRunLog[]>([]);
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
  const [addBlockKind, setAddBlockKind] = createSignal<
    "collection" | "doc" | "container" | "button" | "hoist" | null
  >(null);
  const [addBlockTargetSectionId, setAddBlockTargetSectionId] = createSignal<number | null>(null);
  const [containerModal, setContainerModal] = createSignal<{
    parentId: number | null;
    parentLabel: string;
    initialKind?: "page" | "database";
  } | null>(null);
  const [createModal, setCreateModal] = createSignal<{
    parentId: number | null;
    parentLabel: string;
    defaultKind: "doc" | "item";
    collectionModel?: string;
    collectionFields?: CollectionFieldSpec[];
    extraFields?: string[];
    initialProps?: Record<string, PropValue>;
    itemTemplates?: CollectionItemTemplate[];
    defaultTemplateId?: string;
    startBlank?: boolean;
    collectionBlockId?: number;
  } | null>(null);
  const [modelModal, setModelModal] = createSignal<{
    open: true;
    initial: Model | null;
    initialName?: string;
    autoAddField?: boolean;
    scopeNode?: TrackrNode | null;
  } | null>(null);
  const [peekState, setPeekState] = createSignal<{
    nodeId: number;
    mode: "center" | "side";
    sourceBlockId?: number;
  } | null>(null);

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
  interface HistoryEntry {
    label: string;
    undo: () => Promise<void>;
    redo: () => Promise<void>;
  }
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
    setUndoStack([...undoStack().slice(-39), entry]);
    setRedoStack([]);
  }

  async function performUndo() {
    const stack = undoStack();
    if (stack.length === 0) return;
    const entry = stack[stack.length - 1];
    setUndoStack(stack.slice(0, -1));
    try {
      await entry.undo();
      setRedoStack([...redoStack().slice(-39), entry]);
      showToast(`Undid: ${entry.label}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function performRedo() {
    const stack = redoStack();
    if (stack.length === 0) return;
    const entry = stack[stack.length - 1];
    setRedoStack(stack.slice(0, -1));
    try {
      await entry.redo();
      setUndoStack([...undoStack().slice(-39), entry]);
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

  async function handleAddDocContainer(
    hostNode: TrackrNode,
    opts?: { containerId?: number; title?: string },
  ): Promise<ContainerBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      markLocalMutation();
      let targetContainer: TrackrNode | null = null;
      if (opts?.containerId) {
        targetContainer = nodesById().get(opts.containerId) ?? null;
      }
      if (!targetContainer) {
        const title = (opts?.title || "Sub-container").trim() || "Sub-container";
        targetContainer = await client().createNode(ws.id, {
          title,
          kind: "container",
          parent_id: hostNode.id,
          view_mode: "grid",
        });
        setRawNodes([...rawNodes(), targetContainer]);
      }
      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const created = await client().upsertBlock(ws.id, hostNode.id, {
        kind: "container",
        config_dcf: encodeFlatDcf({
          title: targetContainer.title,
          container_id: String(targetContainer.id),
          inline: targetContainer.view_mode === "database" ? "true" : "false",
        }),
        x: 0,
        y: nextY,
        w: 12,
        h: targetContainer.view_mode === "database" ? 6 : 2,
      });
      setAllBlocks([...allBlocks(), created]);
      showToast(`Embedded container "${targetContainer.title}"`);
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocNode(
    hostNode: TrackrNode,
    targetNode: TrackrNode,
  ): Promise<ContainerBlock | null> {
    const ws = workspace();
    if (!ws || hostNode.id === targetNode.id) return null;
    try {
      markLocalMutation();
      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const created = await client().upsertBlock(ws.id, hostNode.id, {
        kind: "node",
        config_dcf: encodeFlatDcf({
          title: targetNode.title,
          node_id: String(targetNode.id),
          inline: "true",
        }),
        x: 0,
        y: nextY,
        w: 12,
        h: 5,
      });
      setAllBlocks([...allBlocks(), created]);
      showToast(`Embedded "${targetNode.title}" in ${hostNode.title}`);
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleCreateSubPageInNode(
    hostNode: TrackrNode,
    title?: string,
  ): Promise<ContainerBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      markLocalMutation();
      const pageTitle = (title || "Untitled Page").trim() || "Untitled Page";
      const createdNode = await client().createNode(ws.id, {
        title: pageTitle,
        kind: "doc",
        parent_id: hostNode.id,
        body_md: "",
      });
      setRawNodes([...rawNodes(), createdNode]);

      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const createdBlk = await client().upsertBlock(ws.id, hostNode.id, {
        kind: "node",
        config_dcf: encodeFlatDcf({
          title: createdNode.title,
          node_id: String(createdNode.id),
          display: "compact",
          inline: "false",
        }),
        x: 0,
        y: nextY,
        w: 12,
        h: 2,
      });
      setAllBlocks([...allBlocks(), createdBlk]);
      showToast(`Created sub-page "${createdNode.title}"`);
      return createdBlk;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocColumns(hostNode: TrackrNode): Promise<ContainerBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      markLocalMutation();
      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const cols = [
        { id: `c_${Date.now().toString(36)}_1`, title: "Column 1", body: "" },
        { id: `c_${Date.now().toString(36)}_2`, title: "Column 2", body: "" },
      ];
      const created = await client().upsertBlock(ws.id, hostNode.id, {
        kind: "columns",
        config_dcf: encodeFlatDcf({ cols_json: JSON.stringify(cols) }),
        x: 0,
        y: nextY,
        w: 12,
        h: 4,
      });
      setAllBlocks([...allBlocks(), created]);
      showToast("Added side-by-side columns");
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocSection(
    hostNode: TrackrNode,
    title?: string,
  ): Promise<ContainerBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      markLocalMutation();
      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const secTitle = (title || "Section").trim() || "Section";
      const created = await client().upsertBlock(ws.id, hostNode.id, {
        kind: "section",
        config_dcf: encodeFlatDcf({
          title: secTitle,
          body: "",
          collapsed: "false",
        }),
        x: 0,
        y: nextY,
        w: 12,
        h: 4,
      });
      setAllBlocks([...allBlocks(), created]);
      showToast(`Added section "${secTitle}"`);
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocButton(hostNode: TrackrNode): Promise<ContainerBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      markLocalMutation();
      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const created = await client().upsertBlock(ws.id, hostNode.id, {
        kind: "button",
        config_dcf: encodeFlatDcf({
          label: "New Item",
          action: "create",
          kind: "item",
        }),
        x: 0,
        y: nextY,
        w: 4,
        h: 1,
      });
      setAllBlocks([...allBlocks(), created]);
      setEditBlockModal(created);
      showToast("Added action button");
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocCanvas(hostNode: TrackrNode): Promise<ContainerBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      markLocalMutation();
      const diagramTitle = `Diagram`;
      const diagramNode = await client().createNode(ws.id, {
        title: diagramTitle,
        kind: "doc",
        parent_id: hostNode.id,
        body_md: emptyCanvasJson(),
        props: {
          source_format: "obsidian_canvas",
          page_view: "canvas",
          icon: "❖",
        },
      });
      setRawNodes([...rawNodes(), diagramNode]);
      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const created = await client().upsertBlock(ws.id, hostNode.id, {
        kind: "node",
        config_dcf: encodeFlatDcf({
          title: diagramNode.title,
          node_id: String(diagramNode.id),
          inline: "true",
        }),
        x: 0,
        y: nextY,
        w: 12,
        h: 6,
      });
      setAllBlocks([...allBlocks(), created]);
      showToast("Embedded new Canvas Diagram");
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  function handleRunButtonBlock(blk: ContainerBlock) {
    const cfg = parseFlatDcf(blk.config_dcf);
    const action = cfg.action || "create";
    if (action === "automation" && Number(cfg.automation_id || 0) > 0) {
      triggerAutomationById(Number(cfg.automation_id));
      return;
    }
    if (action === "output" && Number(cfg.output_id || 0) > 0) {
      void handleRunOutputById(Number(cfg.output_id));
      return;
    }
    if (action === "daily") {
      void openDailyNote();
      return;
    }
    if (action === "integration" && Number(cfg.integration_id || 0) > 0) {
      const integ = allBlocks()
        .map(parseIntegrationBlock)
        .find((x) => x && x.id === Number(cfg.integration_id));
      if (integ) void handleSyncIntegration(integ);
      return;
    }
    if (action === "open" && Number(cfg.target_node_id || 0) > 0) {
      const target = nodesById().get(Number(cfg.target_node_id));
      if (target) openNode(target);
      return;
    }
    const host = nodesById().get(blk.container_id) ?? activeContainer();
    if (!host) return;
    setModalError("");
    if (cfg.kind === "container") {
      setContainerModal({ parentId: host.id, parentLabel: host.title });
    } else {
      setCreateModal({
        parentId: host.id,
        parentLabel: host.title,
        defaultKind: cfg.kind === "doc" ? "doc" : "item",
        collectionModel: cfg.model || undefined,
      });
    }
  }

  async function handleAddDocCollection(
    hostNode: TrackrNode,
    opts?: {
      title?: string;
      model?: string;
      viewType?: BaseViewStyle;
      scope?: "local" | "global";
    },
  ): Promise<ContainerBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    const existing = docBlocksForNode(hostNode.id);
    const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
    const viewType: BaseViewStyle = opts?.viewType ?? "table";
    const viewName =
      viewType === "board"
        ? "Board"
        : viewType === "calendar"
          ? "Calendar"
          : "Table";
    const defaultView: SavedBaseView = {
      id: "default",
      name: viewName,
      type: viewType,
      filters: [],
      sortField: "title",
      sortDir: "asc",
    };
    const isGlobal = opts?.scope === "global";
    const cfg: Record<string, string> = {
      title: opts?.title || (opts?.model ? opts.model : "Collection"),
      views_json: JSON.stringify([defaultView]),
      active_view: "default",
    };
    if (isGlobal) {
      cfg.scope = "global";
      if (opts?.model) cfg.model = opts.model;
    } else {
      cfg.scope = "local";
      cfg.collection_tag = `doccol_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      if (opts?.model) cfg.model = opts.model;
    }
    try {
      markLocalMutation();
      const created = await client().upsertBlock(ws.id, hostNode.id, {
        kind: isGlobal ? "hoist" : "collection",
        config_dcf: encodeFlatDcf(cfg),
        x: 0,
        y: nextY,
        w: 12,
        h: 6,
      });
      setAllBlocks([...allBlocks(), created]);
      showToast(`Embedded "${cfg.title}" in ${hostNode.title}`);
      return created;
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
      return null;
    }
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
      setServerWorkspaces([...serverWorkspaces(), created]);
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
        serverWorkspaces().map((w) => (w.id === updated.id ? updated : w)),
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
      setAllBlocks([
        ...allBlocks().filter((b) => b.container_id !== containerId),
        ...res.blocks,
      ]);
    } catch {
      // ignore
    }
  }

  async function loadAllWorkspaceBlocks(c: TrackrClient, wsId: number, allNodes: TrackrNode[]) {
    try {
      const res = await c.listAllBlocks(wsId);
      setAllBlocks(res.blocks);
    } catch {
      // Fallback for older server binary without /blocks endpoint: fetch per container in parallel
      const containerIds = allNodes.filter((n) => n.kind === "container").map((n) => n.id);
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
            ? nRes.nodes.find((n) => n.id === preferredContainerId && n.kind === "container")
            : undefined) ??
          nRes.nodes.find((n) => n.kind === "container" && n.parent_id === null) ??
          nRes.nodes.find((n) => n.kind === "container") ??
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
        runOutputModal() !== null ||
        blueprintModal() !== null ||
        Boolean(document.querySelector(".modal-backdrop")),
    );
  }

  function stepContainer(delta: -1 | 1) {
    const list = nodes().filter((n) => n.kind === "container");
    if (list.length <= 1) return;
    const idx = list.findIndex((c) => c.id === activeContainerId());
    const next = list[(idx + delta + list.length) % list.length];
    if (next) openContainer(next);
  }

  function kbdFocusedCollectionBlock(): ContainerBlock | null {
    const el = document.querySelector(
      ".notion-block.kbd-focused[data-block-id], .canvas-section-child.kbd-focused[data-block-id]",
    );
    if (!(el instanceof HTMLElement)) return null;
    const bid = Number(el.dataset.blockId || 0);
    const blk = bid > 0 ? allBlocks().find((b) => b.id === bid) : undefined;
    if (!blk) return null;
    if (blk.kind === "collection" || blk.kind === "containers") return blk;
    if (blk.kind === "container") {
      const linkedId = Number(parseFlatDcf(blk.config_dcf).container_id || 0);
      const linked = linkedId > 0 ? nodes().find((n) => n.id === linkedId) : undefined;
      if (linked?.view_mode === "database") return blk;
    }
    return null;
  }

  function onKeyDown(e: KeyboardEvent) {
    const mod = e.metaKey || e.ctrlKey;
    const low = (e.key || "").toLowerCase();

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
      if (target && target.kind !== "container") {
        e.preventDefault();
        e.stopPropagation();
        setMoveNodeTarget(target);
        return;
      }
      // Also support Alt+M on a keyboard-focused doc block on the canvas
      const focusedEl = document.querySelector(
        ".notion-block.kbd-focused[data-block-id], .canvas-section-child.kbd-focused[data-block-id]",
      );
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

      // 1. Toggle off if already editing block or viewing node Hub Settings
      if (editBlockModal()) {
        setEditBlockModal(null);
        return;
      }
      if (splitTabId() && activePane() === "split") {
        const st = focusedTab();
        if (st) {
          if (st.containerTab === "settings") {
            patchTabById(st.id, { containerTab: "layout" });
          } else {
            setSettingsSection("general");
            patchTabById(st.id, { containerTab: "settings" });
          }
        }
        return;
      }
      if (nodeSettingsId() !== null) {
        setNodeSettingsId(null);
        return;
      }

      // 2. Open Peek card or open Document/Item in Page view -> unified Hub Settings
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
        document.querySelector(".notion-block.kbd-focused[data-block-id], .canvas-section-child.kbd-focused[data-block-id]");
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
              setContainerTab("settings");
              return;
            }
          }
          setEditBlockModal(blk);
          return;
        }
      }

      // 5. Fallback -> Active Node/Container Hub Settings (toggles back to layout if already open)
      if (targetPage && isLayoutSurface(targetPage)) {
        setSettingsSection("general");
        setNodeSettingsId(targetPage.id);
        return;
      }
      if (activeContainer()) {
        if (containerTab() === "settings") {
          setContainerTab("layout");
        } else {
          setSettingsSection("general");
          setContainerTab("settings");
        }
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
      else if (runOutputModal()) setRunOutputModal(null);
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
        e.preventDefault();
        e.stopPropagation();
        setPeekState(null);
      } else if (isTypingTarget(e.target)) {
        // Let inline inputs / cell editors / quick-add / property-add inputs exit cleanly before closing Peek/Page/Expanded Collection
        const el = e.target as HTMLElement | null;
        if (el && !el.closest(".base-wrap, .page-prop-add-box, .sidebar-filter-input, .editor-find-bar")) {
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
      } else if (openNodeId() !== null) setOpenNodeId(null);
      else if (expandedBlockId() !== null) {
        setExpandedBlockId(null);
      } else if (activeContainer()?.view_mode === "database") {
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
        void instantCreateDoc();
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
            if (target.kind === "container") {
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

    // Single-key & Shift+key shortcuts (only when not typing, no modifiers, and no modal open)
    if (mod || e.altKey || isTypingTarget(e.target) || hasOpenModal() || intakeFormId() !== null) {
      return;
    }
    // Never hijack keys while focus is inside an open popover (e.g. Sort, Filter, Properties)
    if (activeEl && activeEl.closest(".base-popover")) {
      return;
    }

    const activeSurfaceNode =
      openNodeId() !== null
        ? (nodesById().get(openNodeId()!) ?? null)
        : activeContainer();
    const onPageSurface =
      peekState() !== null ||
      (activeSurfaceNode !== null &&
        !isLayoutSurface(activeSurfaceNode) &&
        (openNodeId() !== null || containerTab() === "layout"));

    // Backspace moves up to parent (Peek -> Container, Page -> Container, Settings/Expanded Collection -> Container, Nested Container -> Parent Container)
    if (e.key === "Backspace" && !e.shiftKey) {
      if (!onPageSurface) {
        if (openNodeId() !== null) {
          const curNode = activeSurfaceNode;
          const parent =
            curNode?.parent_id != null ? (nodesById().get(curNode.parent_id) ?? null) : null;
          e.preventDefault();
          e.stopPropagation();
          if (parent && parent.kind !== "container") {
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
    const inCollection =
      Boolean(activeEl && activeEl.closest(".base-wrap")) ||
      expandedBlockId() !== null ||
      (activeSurfaceNode?.view_mode === "database" && isLayoutSurface(activeSurfaceNode));
    if (!e.shiftKey && low === "t" && !inCollection) {
      e.preventDefault();
      e.stopPropagation();
      openBlankTab();
      return;
    }

    // Let active Collections and Document/Peek views handle their own single-key shortcuts!
    if (inCollection || onPageSurface) {
      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen(true);
      }
      return;
    }

    if (e.key === "?") {
      e.preventDefault();
      setShortcutsOpen(true);
      return;
    }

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

    // Tab switching: 1-4
    if (!e.shiftKey && activeContainer()) {
      if (e.key === "1") {
        e.preventDefault();
        setContainerTab("layout");
        return;
      }
      if (e.key === "2") {
        e.preventDefault();
        setSettingsSection("models");
        setContainerTab("settings");
        return;
      }
      if (e.key === "3") {
        e.preventDefault();
        setContainerTab("automations");
        return;
      }
      if (e.key === "4") {
        e.preventDefault();
        setContainerTab("settings");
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

    // Shift + key: quick-add blocks directly to the active container!
    if (e.shiftKey && activeContainer() && expandedBlockId() === null) {
      if (low === "c") {
        e.preventDefault();
        setContainerTab("layout");
        setAddBlockKind("collection");
        return;
      }
      if (low === "d") {
        e.preventDefault();
        setContainerTab("layout");
        setAddBlockKind("doc");
        return;
      }
      if (low === "b") {
        e.preventDefault();
        setContainerTab("layout");
        setAddBlockKind("button");
        return;
      }
      if (low === "g") {
        e.preventDefault();
        setContainerTab("layout");
        setAddBlockKind("container");
        return;
      }
      if (low === "h") {
        e.preventDefault();
        setContainerTab("layout");
        setAddBlockKind("hoist");
        return;
      }
    }

    // A keyboard-focused Collection block on the Layout canvas owns n / a / i / Shift+N:
    // GridCanvas routes them into that collection instead of creating a Page in the container.
    if (!e.altKey && (low === "n" || low === "a" || low === "i") && kbdFocusedCollectionBlock()) {
      return;
    }

    // Single-key quick actions
    if (!e.shiftKey) {
      if (low === "n" && activeContainer()) {
        e.preventDefault();
        void instantCreateDoc();
        return;
      }
      if (low === "i" && activeContainer()) {
        e.preventDefault();
        void instantCreateItem();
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
          setRawNodes((prev) => reconcileNodesById(prev, nRes.nodes));
          setAllBlocks((prev) => reconcileBlocksById(prev, bRes.blocks));
        }
      } catch {
        // Silent retry on next interval
      } finally {
        syncBusy = false;
      }
    };
    const syncTimer = window.setInterval(() => void pollExternalEvents(), 4500);
    const onVisChange = () => {
      if (document.visibilityState === "visible") void pollExternalEvents();
    };
    document.addEventListener("visibilitychange", onVisChange);

    return () => {
      TrackrClient.onMutation = null;
      if (savedFadeTimer !== undefined) window.clearTimeout(savedFadeTimer);
      window.clearInterval(syncTimer);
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

  async function handleMaterializeAutoBase(nextViews: SavedBaseView[], nextActiveId: string) {
    const ws = workspace();
    const cur = activeLayoutHostNode();
    if (!ws || !cur) return;
    const active = nextViews.find((v) => v.id === nextActiveId) ?? nextViews[0];
    const cfg = encodeFlatDcf({
      title: cur.title,
      scope: "local",
      view: active.type,
      active_view: active.id,
      views_json: JSON.stringify(nextViews),
    });
    try {
      const created = await client().upsertBlock(ws.id, cur.id, {
        kind: "collection",
        config_dcf: cfg,
        x: 0,
        y: 0,
        w: 12,
        h: 7,
      });
      setAllBlocks([...allBlocks(), created]);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function instantCreateDoc(title?: string, sectionId?: number) {
    const ws = workspace();
    const cur = activeLayoutHostNode();
    if (!ws || !cur) return;
    const defTplId = defaultPageTemplateId();
    const defTpl = defTplId ? (pageTemplates().find((t) => t.id === defTplId) ?? null) : null;
    const docTitle = title?.trim() || (defTpl ? defTpl.name : `Untitled ${new Date().toLocaleDateString()}`);
    const initProps: Record<string, PropValue> = {};
    if (defTpl?.icon) initProps.icon = defTpl.icon;
    try {
      const docNode = await client().createNode(ws.id, {
        title: docTitle,
        kind: "doc",
        parent_id: cur.id,
        body_md: defTpl?.body_md ?? "",
        props: initProps,
      });

      // Place it as a clean Notion page row right on the current Space canvas (or inside focused Section)!
      const nextRowY = canvasBlocksForNode(cur.id).reduce((acc, b) => Math.max(acc, b.y + 1), 0);
      const docCfg: Record<string, string> = {
        title: docTitle,
        node_id: String(docNode.id),
      };
      if (sectionId) docCfg.section_id = String(sectionId);
      const docBlock = await client().upsertBlock(ws.id, cur.id, {
        kind: "doc",
        config_dcf: encodeFlatDcf(docCfg),
        x: 0,
        y: nextRowY,
        w: 12,
        h: 2,
      });
      setAllBlocks([...allBlocks(), docBlock]);
      setNodes([...nodes(), docNode]);

      patchActiveTab({
        containerTab: "layout",
        expandedBlockId: null,
        openNodeId: docNode.id,
      });
      showToast(`Created "${docTitle}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function instantCreateCanvasDiagram(title?: string, sectionId?: number) {
    const ws = workspace();
    const cur = activeLayoutHostNode();
    if (!ws) return;
    const diagramTitle = title?.trim() || `Untitled Diagram`;
    try {
      const docNode = await client().createNode(ws.id, {
        title: diagramTitle,
        kind: "doc",
        parent_id: cur ? cur.id : null,
        body_md: emptyCanvasJson(),
        props: {
          source_format: "obsidian_canvas",
          page_view: "canvas",
          icon: "❖",
        },
      });

      if (cur) {
        const nextRowY = canvasBlocksForNode(cur.id).reduce((acc, b) => Math.max(acc, b.y + 1), 0);
        const docCfg: Record<string, string> = {
          title: diagramTitle,
          node_id: String(docNode.id),
        };
        if (sectionId) docCfg.section_id = String(sectionId);
        const docBlock = await client().upsertBlock(ws.id, cur.id, {
          kind: "doc",
          config_dcf: encodeFlatDcf(docCfg),
          x: 0,
          y: nextRowY,
          w: 12,
          h: 2,
        });
        setAllBlocks([...allBlocks(), docBlock]);
      }
      setNodes([...nodes(), docNode]);

      patchActiveTab({
        containerTab: "layout",
        expandedBlockId: null,
        openNodeId: docNode.id,
      });
      showToast(`Created diagram "${diagramTitle}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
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
      setNodes([...nodes(), created]);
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
    setNodes(nodes().map((n) => (n.id === node.id ? { ...n, models: nextModels } : n)));
    try {
      const updated = await client().updateNode(ws.id, node.id, { models: nextModels });
      setNodes(nodes().map((n) => (n.id === updated.id ? updated : n)));
    } catch (e) {
      setNodes(nodes().map((n) => (n.id === node.id ? { ...n, models: prevModels } : n)));
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function instantCreateContainer(title: string) {
    const ws = workspace();
    if (!ws || !title.trim()) return;
    try {
      const created = await client().createNode(ws.id, {
        title: title.trim(),
        kind: "container",
        parent_id: activeContainer()?.id ?? null,
      });
      setNodes([...nodes(), created]);
      openContainer(created);
      showToast(`Created container "${created.title}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function instantCreateItem(title?: string) {
    const cur = activeContainer();
    if (!cur) return;
    if (title?.trim()) {
      await handleQuickCreate({ title: title.trim(), kind: "item" });
      return;
    }
    setModalError("");
    setCreateModal({
      parentId: cur.id,
      parentLabel: cur.title,
      defaultKind: "item",
    });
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

  function addExtraFieldToBlock(b: ContainerBlock, fieldName: string) {
    const clean = fieldName.trim().replace(/,/g, "");
    if (!clean) return;
    const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
    const cfg = parseFlatDcf(fresh.config_dcf);
    const existing = (cfg.extra_fields || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (existing.includes(clean)) return;
    cfg.extra_fields = [...existing, clean].join(", ");
    void commitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) });
  }

  async function upsertCollectionField(
    b: ContainerBlock,
    spec: CollectionFieldSpec,
    prevName?: string,
    choiceRenames?: Record<string, string>,
  ) {
    const cleanName = spec.name.trim().replace(/,/g, "");
    if (!cleanName) return;
    const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
    const cfg = parseFlatDcf(fresh.config_dcf);
    const existingSpecs = parseCollectionFields(cfg);
    const matchName = prevName || cleanName;
    const cleanSpec: CollectionFieldSpec = { ...spec, name: cleanName };
    const idx = existingSpecs.findIndex((f) => f.name === matchName || f.name === cleanName);
    const nextSpecs =
      idx >= 0
        ? existingSpecs.map((f, i) => (i === idx ? cleanSpec : f))
        : [...existingSpecs, cleanSpec];
    cfg.fields_json = JSON.stringify(nextSpecs);

    // Keep extra_fields clean (remove old name if renamed)
    const extra = (cfg.extra_fields || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (prevName && prevName !== cleanName && extra.includes(prevName)) {
      cfg.extra_fields = extra.map((f) => (f === prevName ? cleanName : f)).join(", ");
    }

    // Keep saved views in sync when a property is renamed
    if (cfg.views_json && prevName && prevName !== cleanName) {
      try {
        const saved = JSON.parse(cfg.views_json) as SavedBaseView[];
        if (Array.isArray(saved) && saved.length > 0) {
          const nextSaved = saved.map((v) => {
            const copy: SavedBaseView = { ...v };
            if (copy.hiddenCols) copy.hiddenCols = copy.hiddenCols.map((c) => (c === prevName ? cleanName : c));
            if (copy.sortField === prevName) copy.sortField = cleanName;
            if (copy.groupBy === prevName) copy.groupBy = cleanName;
            if (copy.dateField === prevName) copy.dateField = cleanName;
            if (copy.startDateField === prevName) copy.startDateField = cleanName;
            if (copy.endDateField === prevName) copy.endDateField = cleanName;
            if (copy.chartGroupBy === prevName) copy.chartGroupBy = cleanName;
            if (copy.chartValueField === prevName) copy.chartValueField = cleanName;
            if (Array.isArray(copy.filters) && copy.filters.some((f) => f.field === prevName)) {
              copy.filters = copy.filters.map((f) =>
                f.field === prevName ? { ...f, field: cleanName } : f,
              );
            }
            return copy;
          });
          cfg.views_json = JSON.stringify(nextSaved);
        }
      } catch {
        // ignore malformed views_json
      }
    }

    await commitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) }, false);

    // Migrate item property values if property was renamed or select/multiselect options were renamed
    const ws = workspace();
    const hasPropRename = Boolean(prevName && prevName !== cleanName);
    const renameEntries = Object.entries(choiceRenames ?? {}).filter(
      ([oldOpt, newOpt]) => oldOpt && newOpt && oldOpt !== newOpt,
    );
    const hasChoiceRenames = renameEntries.length > 0;
    if (ws && (hasPropRename || hasChoiceRenames)) {
      const renameMap = new Map(renameEntries);
      const sourceKey = hasPropRename && prevName ? prevName : cleanName;
      const remapVal = (raw: PropValue): PropValue => {
        if (!hasChoiceRenames) return raw;
        if (typeof raw === "string") {
          if (spec.type === "multiselect") {
            return raw
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
              .map((item) => renameMap.get(item) ?? item)
              .join(", ");
          }
          return renameMap.get(raw.trim()) ?? raw;
        }
        return raw;
      };
      const updates: { node: TrackrNode; nextVal: PropValue }[] = [];
      for (const n of resolveCollectionNodes(fresh, nodes(), allBlocks())) {
        const curVal = n.props[sourceKey];
        if (curVal === undefined || curVal === "") continue;
        const nextVal = remapVal(curVal);
        if (hasPropRename || JSON.stringify(nextVal) !== JSON.stringify(curVal)) {
          updates.push({ node: n, nextVal });
        }
      }
      if (updates.length > 0) {
        const updateMap = new Map(updates.map((u) => [u.node.id, u.nextVal]));
        setNodes(
          nodes().map((n) => {
            if (!updateMap.has(n.id)) return n;
            const nextProps = { ...n.props, [cleanName]: updateMap.get(n.id)! };
            if (hasPropRename && prevName) delete nextProps[prevName];
            return { ...n, props: nextProps };
          }),
        );
        await Promise.all(
          updates.map((u) =>
            client().updateNode(ws.id, u.node.id, {
              props:
                hasPropRename && prevName
                  ? { [cleanName]: u.nextVal, [prevName]: "" }
                  : { [cleanName]: u.nextVal },
            }),
          ),
        );
      }
    }

    if (hasPropRename) {
      showToast(`Updated "${cleanName}" (${spec.type})`);
    } else if (!hasChoiceRenames) {
      showToast(idx >= 0 ? `Updated "${cleanName}" (${spec.type})` : `Added "${cleanName}" (${spec.type})`);
    }
  }

  async function renameExtraFieldOnBlock(b: ContainerBlock, oldName: string, newName: string) {
    const ws = workspace();
    const cleanNew = newName.trim().replace(/,/g, "");
    if (!ws || !cleanNew || cleanNew === oldName) return;
    const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
    const cfg = parseFlatDcf(fresh.config_dcf);
    const existingSpecs = parseCollectionFields(cfg);
    if (existingSpecs.some((f) => f.name === oldName)) {
      cfg.fields_json = JSON.stringify(
        existingSpecs.map((f) => (f.name === oldName ? { ...f, name: cleanNew } : f)),
      );
    }
    const existing = (cfg.extra_fields || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const nextFields = existing.includes(oldName)
      ? existing.map((f) => (f === oldName ? cleanNew : f))
      : [...existing, cleanNew];
    cfg.extra_fields = Array.from(new Set(nextFields)).join(", ");
    await commitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) }, false);

    const affected = resolveCollectionNodes(fresh, nodes(), allBlocks()).filter(
      (n) => n.props[oldName] !== undefined && n.props[oldName] !== "",
    );
    if (affected.length === 0) return;
    const affectedIds = new Set(affected.map((n) => n.id));
    setNodes(
      nodes().map((n) => {
        if (!affectedIds.has(n.id)) return n;
        const val = n.props[oldName];
        const nextProps = { ...n.props, [cleanNew]: val };
        delete nextProps[oldName];
        return { ...n, props: nextProps };
      }),
    );
    await Promise.all(
      affected.map((n) =>
        client().updateNode(ws.id, n.id, {
          props: { [cleanNew]: n.props[oldName], [oldName]: "" },
        }),
      ),
    );
    showToast(`Renamed "${oldName}" → "${cleanNew}"`);
  }

  async function deleteExtraFieldOnBlock(b: ContainerBlock, fieldName: string) {
    const ws = workspace();
    if (!ws || !fieldName) return;
    const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
    const cfg = parseFlatDcf(fresh.config_dcf);
    let blockChanged = false;
    const existingSpecs = parseCollectionFields(cfg);
    if (existingSpecs.some((f) => f.name === fieldName)) {
      const remainingSpecs = existingSpecs.filter((f) => f.name !== fieldName);
      if (remainingSpecs.length > 0) cfg.fields_json = JSON.stringify(remainingSpecs);
      else delete cfg.fields_json;
      blockChanged = true;
    }
    const existing = (cfg.extra_fields || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (existing.includes(fieldName)) {
      const remainingExtra = existing.filter((f) => f !== fieldName);
      if (remainingExtra.length > 0) cfg.extra_fields = remainingExtra.join(", ");
      else delete cfg.extra_fields;
      blockChanged = true;
    }
    // Clean any view references to the deleted property (hiddenCols, groupBy, filters, sort, dates, charts)
    if (cfg.views_json) {
      try {
        const saved = JSON.parse(cfg.views_json) as SavedBaseView[];
        if (Array.isArray(saved) && saved.length > 0) {
          let viewsTouched = false;
          const nextSaved = saved.map((v) => {
            const copy: SavedBaseView = { ...v };
            if (copy.hiddenCols?.includes(fieldName)) {
              copy.hiddenCols = copy.hiddenCols.filter((c) => c !== fieldName);
              viewsTouched = true;
            }
            if (copy.sortField === fieldName) {
              copy.sortField = "title";
              viewsTouched = true;
            }
            if (copy.groupBy === fieldName) {
              delete copy.groupBy;
              viewsTouched = true;
            }
            if (copy.dateField === fieldName) {
              delete copy.dateField;
              viewsTouched = true;
            }
            if (copy.startDateField === fieldName) {
              delete copy.startDateField;
              viewsTouched = true;
            }
            if (copy.endDateField === fieldName) {
              delete copy.endDateField;
              viewsTouched = true;
            }
            if (copy.chartGroupBy === fieldName) {
              delete copy.chartGroupBy;
              viewsTouched = true;
            }
            if (copy.chartValueField === fieldName) {
              delete copy.chartValueField;
              viewsTouched = true;
            }
            if (Array.isArray(copy.filters) && copy.filters.some((f) => f.field === fieldName)) {
              copy.filters = copy.filters.filter((f) => f.field !== fieldName);
              viewsTouched = true;
            }
            return copy;
          });
          if (viewsTouched) {
            cfg.views_json = JSON.stringify(nextSaved);
            blockChanged = true;
          }
        }
      } catch {
        // ignore malformed views_json
      }
    }
    if (blockChanged) {
      await commitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) }, false);
    }
    const affected = resolveCollectionNodes(fresh, nodes(), allBlocks()).filter(
      (n) => n.props[fieldName] !== undefined && n.props[fieldName] !== "",
    );
    if (affected.length > 0) {
      const affectedIds = new Set(affected.map((n) => n.id));
      setNodes(
        nodes().map((n) => {
          if (!affectedIds.has(n.id)) return n;
          const nextProps = { ...n.props };
          delete nextProps[fieldName];
          return { ...n, props: nextProps };
        }),
      );
      await Promise.all(
        affected.map((n) => client().updateNode(ws.id, n.id, { props: { [fieldName]: "" } })),
      );
    }
    showToast(`Deleted property "${fieldName}"`);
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

  const templateContextLabelForNode = (node: TrackrNode) =>
    resolveTemplateContextLabel(node, allBlocks());

  const isTemplateNodeDefault = (node: TrackrNode): boolean => {
    const colBlkId = collectionTemplateBlockId(node);
    if (colBlkId !== null) {
      const blk = allBlocks().find((b) => b.id === colBlkId);
      if (!blk) return false;
      const cfg = parseFlatDcf(blk.config_dcf);
      return (cfg.default_template_id || "").trim() === `node_${node.id}`;
    }
    if (isPageTemplateNode(node)) {
      return defaultPageTemplateId() === `node_${node.id}`;
    }
    return false;
  };

  async function handleSetCollectionDefaultTemplate(blockId: number, tplId: string | null) {
    const blk = allBlocks().find((b) => b.id === blockId);
    if (!blk) return;
    const nextCfg = parseFlatDcf(blk.config_dcf);
    nextCfg.default_template_id = tplId ?? "";
    await commitBlock({ ...blk, config_dcf: encodeFlatDcf(nextCfg) });
    if (tplId) {
      const liveMatch = tplId.startsWith("node_")
        ? nodes().find((n) => n.id === Number(tplId.slice(5)))
        : undefined;
      const cfgMatch = parseCollectionTemplates(nextCfg).find((t) => t.id === tplId);
      const tplLabel = liveMatch?.title || cfgMatch?.name || "template";
      showToast(`Set "${tplLabel}" as default template for "${nextCfg.title || "Collection"}"`);
    } else {
      showToast(`Cleared default template for "${nextCfg.title || "Collection"}"`);
    }
  }

  async function handleToggleDefaultTemplateNode(node: TrackrNode) {
    const colBlkId = collectionTemplateBlockId(node);
    const tplId = `node_${node.id}`;
    if (colBlkId !== null) {
      const already = isTemplateNodeDefault(node);
      await handleSetCollectionDefaultTemplate(colBlkId, already ? null : tplId);
      return;
    }
    if (isPageTemplateNode(node)) {
      const already = defaultPageTemplateId() === tplId;
      setDefaultPageTemplate(already ? null : tplId);
      showToast(
        already
          ? `Removed "${node.title}" as default page template`
          : `Set "${node.title}" as default page template`,
      );
    }
  }

  async function handleSavePageAsTemplate(node: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    try {
      const tplTitle = node.title.trim() || "Untitled Template";
      const ownerCol = owningCollectionsForNode(node)[0] ?? null;
      const baseProps: Record<string, PropValue> = { ...node.props };
      delete baseProps._collection;
      delete baseProps._collection_template;
      delete baseProps._page_template;
      delete baseProps._trashed;
      delete baseProps._trashed_at;
      if (isLayoutSurface(node) && !baseProps._surface) {
        baseProps._surface = "grid";
      }

      const tplProps: Record<string, PropValue> = ownerCol
        ? {
            ...baseProps,
            _collection_template: String(ownerCol.id),
          }
        : {
            _page_template: "true",
            ...(typeof baseProps.icon === "string" && baseProps.icon.trim()
              ? { icon: baseProps.icon.trim() }
              : {}),
            ...(typeof baseProps._surface === "string" && baseProps._surface.trim()
              ? { _surface: baseProps._surface.trim() }
              : {}),
            ...(baseProps.full_width !== undefined && baseProps.full_width !== ""
              ? { full_width: baseProps.full_width }
              : {}),
          };

      let created = await client().createNode(ws.id, {
        title: tplTitle,
        kind: ownerCol ? node.kind : "doc",
        parent_id: ownerCol ? ownerCol.container_id : null,
        models: ownerCol ? node.models : [],
        body_md: node.body_md,
        props: tplProps,
      });

      const cloned = await cloneNodeLayoutBlocks({
        client: client(),
        workspaceId: ws.id,
        sourceNodeId: node.id,
        targetNodeId: created.id,
        allBlocks: allBlocks(),
        allNodes: nodes(),
      });

      if (cloned.blockIdMap.size > 0 && created.body_md) {
        const remappedBody = remapEmbedMarkersInBody(created.body_md, cloned.blockIdMap);
        if (remappedBody !== created.body_md) {
          created = await client().updateNode(ws.id, created.id, { body_md: remappedBody });
        }
      }

      setNodes([...nodes(), created, ...cloned.createdNodes]);
      if (cloned.createdBlocks.length > 0) {
        setAllBlocks([...allBlocks(), ...cloned.createdBlocks]);
      }
      const colLabel = ownerCol
        ? (parseFlatDcf(ownerCol.config_dcf).title || "Collection").trim()
        : "";
      const blkNote =
        cloned.createdBlocks.length > 0
          ? ` (${cloned.createdBlocks.length} layout ${cloned.createdBlocks.length === 1 ? "block" : "blocks"})`
          : "";
      showToast(
        ownerCol
          ? `Saved "${tplTitle}" as a template in "${colLabel}"${blkNote}`
          : `Saved "${tplTitle}" as a Page / Layout Template${blkNote}`,
      );
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleCreateDocFromTemplate(tpl: PageTemplate) {
    const ws = workspace();
    const cur = activeLayoutHostNode();
    if (!ws || !cur) return;
    try {
      const liveTplNode = tpl.nodeId ? nodes().find((n) => n.id === tpl.nodeId) : undefined;
      const dateStamp = new Date().toLocaleDateString();
      const title = tpl.titlePrefix ? `${tpl.titlePrefix}${dateStamp}` : `${tpl.name} (${dateStamp})`;
      const initProps: Record<string, PropValue> = {};
      if (tpl.icon) initProps.icon = tpl.icon;
      if (liveTplNode) {
        const surf = String(liveTplNode.props._surface ?? "").trim();
        if (surf === "grid" || surf === "doc") initProps._surface = surf;
        if (liveTplNode.props.full_width !== undefined && liveTplNode.props.full_width !== "") {
          initProps.full_width = liveTplNode.props.full_width;
        }
      }
      let created = await client().createNode(ws.id, {
        title,
        kind: "doc",
        parent_id: cur.id,
        body_md: liveTplNode ? liveTplNode.body_md : tpl.body_md,
        props: Object.keys(initProps).length > 0 ? initProps : undefined,
      });
      const extraNodes: TrackrNode[] = [];
      const extraBlocks: ContainerBlock[] = [];
      if (liveTplNode) {
        const cloned = await cloneNodeLayoutBlocks({
          client: client(),
          workspaceId: ws.id,
          sourceNodeId: liveTplNode.id,
          targetNodeId: created.id,
          allBlocks: allBlocks(),
          allNodes: nodes(),
        });
        extraNodes.push(...cloned.createdNodes);
        extraBlocks.push(...cloned.createdBlocks);
        if (cloned.blockIdMap.size > 0 && created.body_md) {
          const remappedBody = remapEmbedMarkersInBody(created.body_md, cloned.blockIdMap);
          if (remappedBody !== created.body_md) {
            created = await client().updateNode(ws.id, created.id, { body_md: remappedBody });
          }
        }
      }
      if (cur.view_mode !== "database") {
        const curBlocks = canvasBlocksForNode(cur.id);
        const nextRowY = curBlocks.reduce((acc, b) => Math.max(acc, b.y + 1), 0);
        const docBlock = await client().upsertBlock(ws.id, cur.id, {
          kind: "doc",
          config_dcf: encodeFlatDcf({ title: created.title, node_id: String(created.id) }),
          x: 0,
          y: nextRowY,
          w: 12,
          h: 2,
        });
        extraBlocks.push(docBlock);
      }
      setNodes([...nodes(), created, ...extraNodes]);
      if (extraBlocks.length > 0) {
        setAllBlocks([...allBlocks(), ...extraBlocks]);
      }
      openNode(created);
      showToast(`Created page from "${tpl.name}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleDeletePageTemplate(tpl: PageTemplate) {
    const ws = workspace();
    if (!ws || tpl.builtin || !tpl.nodeId) return;
    try {
      await client().deleteNode(ws.id, tpl.nodeId);
      setNodes(nodes().filter((n) => n.id !== tpl.nodeId));
      if (defaultPageTemplateId() === tpl.id) setDefaultPageTemplate(null);
      showToast(`Deleted template "${tpl.name}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  const [itemClipboard, setItemClipboard] = createSignal<{
    mode: "copy" | "cut";
    items: TrackrNode[];
  } | null>(null);

  function handleCopyNodes(list: TrackrNode[], mode: "copy" | "cut" = "copy") {
    if (list.length === 0) return;
    const liveById = new Map(nodes().map((n) => [n.id, n]));
    const liveList = list.map((n) => liveById.get(n.id) ?? n);
    setItemClipboard({ mode, items: liveList });
    try {
      void navigator.clipboard?.writeText(liveList.map((n) => n.title).join("\n"));
    } catch {
      // Clipboard write may require focus/permissions; in-app clipboard still works
    }
    const verb = mode === "cut" ? "Cut" : "Copied";
    showToast(
      liveList.length === 1
        ? `${verb} "${liveList[0].title}"`
        : `${verb} ${liveList.length} items`,
    );
  }

  async function handlePasteNodes(opts: {
    parentId?: number;
    kind?: "container" | "doc" | "item";
    model?: string;
    collectionTag?: string;
    defaultProps?: Record<string, PropValue>;
    overrideProps?: Record<string, PropValue>;
  }): Promise<TrackrNode[]> {
    const ws = workspace();
    const clip = itemClipboard();
    if (!ws || !clip || clip.items.length === 0) return [];
    const targetParentId = opts.parentId ?? activeContainer()?.id ?? null;
    const nowIso = new Date().toISOString();
    const payloads = clip.items.map((src) => {
      const nextProps: Record<string, PropValue> = {
        ...(opts.defaultProps ?? {}),
        ...src.props,
      };
      delete nextProps._collection_template;
      delete nextProps._page_template;
      delete nextProps._collection;
      if (opts.overrideProps) {
        for (const [k, v] of Object.entries(opts.overrideProps)) {
          nextProps[k] = v;
        }
      }
      if (opts.collectionTag) {
        nextProps._collection = opts.collectionTag;
      }
      const nextKind: "container" | "doc" | "item" =
        opts.kind === "container" ? "container" : src.kind === "container" ? "item" : src.kind;
      const nextModels = opts.model ? [opts.model] : [...src.models];
      return {
        tempId: nextOptimisticId--,
        input: {
          title: src.title,
          kind: nextKind,
          parent_id: targetParentId,
          body_md: src.body_md,
          models: nextModels,
          props: nextProps,
        },
      };
    });

    const tempIds = new Set(payloads.map((p) => p.tempId));
    const cutIds = clip.mode === "cut" ? new Set(clip.items.map((n) => n.id)) : new Set<number>();
    const prevNodes = nodes();
    const optimisticNodes: TrackrNode[] = payloads.map((p) => ({
      id: p.tempId,
      workspace_id: ws.id,
      parent_id: p.input.parent_id,
      kind: p.input.kind,
      title: p.input.title,
      body_md: p.input.body_md,
      view_mode: "grid",
      updated_at: nowIso,
      models: p.input.models,
      props: p.input.props,
    }));
    // Optimistic frame-0 paste!
    setNodes([...prevNodes.filter((n) => !cutIds.has(n.id)), ...optimisticNodes]);
    markLocalMutation();

    try {
      const createdList: TrackrNode[] = [];
      for (const p of payloads) {
        const created = await client().createNode(ws.id, p.input);
        createdList.push(created);
        fireReactiveTriggers("node.created", created);
      }

      if (clip.mode === "cut") {
        await client().batchDeleteNodes(
          ws.id,
          clip.items.map((n) => n.id),
        );
        setNodes([...nodes().filter((n) => !tempIds.has(n.id) && !cutIds.has(n.id)), ...createdList]);
        setItemClipboard(null);
        showToast(
          createdList.length === 1
            ? `Moved "${createdList[0].title}"`
            : `Moved ${createdList.length} items`,
        );
      } else {
        setNodes([...nodes().filter((n) => !tempIds.has(n.id)), ...createdList]);
        const pastedIds = createdList.map((n) => n.id);
        pushHistory({
          label:
            createdList.length === 1
              ? `Paste "${createdList[0].title}"`
              : `Paste ${createdList.length} items`,
          undo: async () => {
            const idSet = new Set(pastedIds);
            setNodes(nodes().filter((n) => !idSet.has(n.id)));
            await client().batchDeleteNodes(ws.id, pastedIds);
          },
          redo: async () => {
            const recreated: TrackrNode[] = [];
            for (const orig of createdList) {
              const r = await client().createNode(ws.id, {
                title: orig.title,
                kind: orig.kind,
                parent_id: orig.parent_id,
                body_md: orig.body_md,
                models: orig.models,
                props: orig.props,
              });
              recreated.push(r);
            }
            setNodes([...nodes(), ...recreated]);
          },
        });
        showToast(
          createdList.length === 1
            ? `Pasted "${createdList[0].title}"`
            : `Pasted ${createdList.length} items`,
        );
      }
      return createdList;
    } catch (e) {
      setNodes(prevNodes);
      setGlobalError(e instanceof Error ? e.message : String(e));
      return [];
    }
  }

  async function handleDuplicateNode(node: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    try {
      const created = await client().createNode(ws.id, {
        title: `${node.title} (copy)`,
        kind: node.kind === "container" ? "item" : node.kind,
        parent_id: node.parent_id,
        body_md: node.body_md,
        models: node.models,
        props: { ...node.props },
      });
      setNodes([...nodes(), created]);
      showToast(`Duplicated "${node.title}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleMoveNode(node: TrackrNode, targetContainerId: number) {
    const ws = workspace();
    if (!ws || node.parent_id === targetContainerId) return;
    try {
      const updated = await client().updateNode(ws.id, node.id, {
        parent_id: targetContainerId,
        props: { _collection: "" },
      });
      setRawNodes(rawNodes().map((n) => (n.id === updated.id ? updated : n)));
      const targetSpace = nodes().find((n) => n.id === targetContainerId);
      showToast(`Moved "${node.title}" to ${targetSpace?.title ?? "space"}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleBulkDeleteNodes(targets: TrackrNode[]) {
    const ws = workspace();
    if (!ws || targets.length === 0) return;
    const ids = new Set(targets.map((t) => t.id));
    const nowIso = new Date().toISOString();
    const prevRaw = rawNodes();
    const prevBlocks = allBlocks();
    const prevTabs = tabs();
    const linkedDocBlocks = prevBlocks.filter(
      (b) => b.kind === "doc" && ids.has(Number(parseFlatDcf(b.config_dcf).node_id || 0)),
    );
    const linkedIds = new Set(linkedDocBlocks.map((b) => b.id));

    setRawNodes(
      prevRaw.map((n) =>
        ids.has(n.id)
          ? { ...n, props: { ...n.props, _trashed: "true", _trashed_at: nowIso } }
          : n,
      ),
    );
    if (linkedIds.size > 0) {
      setAllBlocks(prevBlocks.filter((b) => !linkedIds.has(b.id)));
    }
    setTabs(prevTabs.map((t) => (t.openNodeId !== null && ids.has(t.openNodeId) ? { ...t, openNodeId: null } : t)));
    pruneNodeIdsFromHistory(ids);
    try {
      await Promise.all(
        targets.map((t) =>
          client().updateNode(ws.id, t.id, {
            props: { _trashed: "true", _trashed_at: nowIso },
          }),
        ),
      );
      for (const blk of linkedDocBlocks) {
        await client().deleteBlock(ws.id, blk.container_id, blk.id);
      }
      pushHistory({
        label: `Delete ${targets.length} item${targets.length === 1 ? "" : "s"}`,
        undo: async () => {
          setRawNodes(
            rawNodes().map((n) => {
              if (!ids.has(n.id)) return n;
              const nextProps = { ...n.props };
              delete nextProps._trashed;
              delete nextProps._trashed_at;
              return { ...n, props: nextProps };
            }),
          );
          await Promise.all(
            targets.map((t) =>
              client().updateNode(ws.id, t.id, {
                props: { _trashed: "", _trashed_at: "" },
              }),
            ),
          );
        },
        redo: async () => {
          setRawNodes(
            rawNodes().map((n) =>
              ids.has(n.id)
                ? { ...n, props: { ...n.props, _trashed: "true", _trashed_at: nowIso } }
                : n,
            ),
          );
          await Promise.all(
            targets.map((t) =>
              client().updateNode(ws.id, t.id, {
                props: { _trashed: "true", _trashed_at: nowIso },
              }),
            ),
          );
        },
      });
      showToast(`Moved ${targets.length} item${targets.length === 1 ? "" : "s"} to Trash`, true);
    } catch (e) {
      setRawNodes(prevRaw);
      setAllBlocks(prevBlocks);
      setTabs(prevTabs);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleCreateItemFromTemplate(
    b: ContainerBlock,
    tpl: CollectionItemTemplate,
    extraProps?: Record<string, PropValue>,
  ) {
    const ws = workspace();
    if (!ws) return;
    try {
      const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
      const cfg = parseFlatDcf(fresh.config_dcf);
      const localSpecs = parseCollectionFields(cfg);
      const primaryModel = (cfg.models || cfg.model || "").split(",")[0]?.trim() || "";
      const merged = mergeCollectionForm(
        primaryModel ? formsByModel()[primaryModel] : undefined,
        localSpecs,
        cfg.title || "Collection",
      );
      const liveTplNode = tpl.nodeId ? nodes().find((n) => n.id === tpl.nodeId) : undefined;
      const tplTitle = liveTplNode ? liveTplNode.title : tpl.name;
      const tplBody = liveTplNode ? liveTplNode.body_md : tpl.body_md;
      const tplModels =
        liveTplNode && liveTplNode.models.length > 0
          ? liveTplNode.models
          : primaryModel
            ? [primaryModel]
            : [];
      const colTag = (cfg.collection_tag || "").trim();
      const rawTplProps: Record<string, PropValue> = {
        ...(liveTplNode ? liveTplNode.props : (tpl.props ?? {})),
      };
      delete rawTplProps._collection_template;
      delete rawTplProps._page_template;
      delete rawTplProps._collection;
      const propsOut: Record<string, PropValue> = {
        ...resolveDefaultProps(merged),
        ...(tpl.icon && !rawTplProps.icon ? { icon: tpl.icon } : {}),
        ...rawTplProps,
        ...(extraProps ?? {}),
        ...(colTag ? { _collection: colTag } : {}),
      };
      let created = await client().createNode(ws.id, {
        title: tpl.titlePrefix ? `${tpl.titlePrefix}${tplTitle}` : tplTitle,
        kind: cfg.item_kind === "doc" ? "doc" : "item",
        parent_id: fresh.container_id,
        models: tplModels,
        props: propsOut,
        body_md: tplBody,
      });
      const cloned = liveTplNode
        ? await cloneNodeLayoutBlocks({
            client: client(),
            workspaceId: ws.id,
            sourceNodeId: liveTplNode.id,
            targetNodeId: created.id,
            allBlocks: allBlocks(),
            allNodes: nodes(),
          })
        : { createdBlocks: [], createdNodes: [], blockIdMap: new Map<number, number>() };
      if (cloned.blockIdMap.size > 0 && created.body_md) {
        const remappedBody = remapEmbedMarkersInBody(created.body_md, cloned.blockIdMap);
        if (remappedBody !== created.body_md) {
          created = await client().updateNode(ws.id, created.id, { body_md: remappedBody });
        }
      }
      setNodes([...nodes(), created, ...cloned.createdNodes]);
      if (cloned.createdBlocks.length > 0) {
        setAllBlocks([...allBlocks(), ...cloned.createdBlocks]);
      }
      const openMode: OpenDisplayMode =
        cfg.open_in === "side" || cfg.open_in === "full"
          ? (cfg.open_in as OpenDisplayMode)
          : "center";
      openNodeFromCollection(created, fresh, openMode);
      showToast(`Created from "${tplTitle}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleNewCollectionTemplate(b: ContainerBlock) {
    const ws = workspace();
    if (!ws) return;
    try {
      const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
      const cfg = parseFlatDcf(fresh.config_dcf);
      const localSpecs = parseCollectionFields(cfg);
      const primaryModel = (cfg.models || cfg.model || "").split(",")[0]?.trim() || "";
      const merged = mergeCollectionForm(
        primaryModel ? formsByModel()[primaryModel] : undefined,
        localSpecs,
        cfg.title || "Collection",
      );
      const created = await client().createNode(ws.id, {
        title: "New Template",
        kind: "item",
        parent_id: fresh.container_id,
        models: primaryModel ? [primaryModel] : [],
        props: {
          ...resolveDefaultProps(merged),
          _collection_template: String(fresh.id),
        },
        body_md: "",
      });
      setNodes([...nodes(), created]);
      openNode(created);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleEditCollectionTemplate(b: ContainerBlock, tpl: CollectionItemTemplate) {
    if (tpl.nodeId) {
      const existing = nodes().find((n) => n.id === tpl.nodeId);
      if (existing) {
        openNode(existing);
        return;
      }
    }
    const ws = workspace();
    if (!ws) return;
    try {
      const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
      const cfg = parseFlatDcf(fresh.config_dcf);
      const primaryModel = (cfg.models || cfg.model || "").split(",")[0]?.trim() || "";
      const created = await client().createNode(ws.id, {
        title: tpl.name,
        kind: "item",
        parent_id: fresh.container_id,
        models: primaryModel ? [primaryModel] : [],
        props: {
          ...(tpl.icon ? { icon: tpl.icon } : {}),
          ...(tpl.props ?? {}),
          _collection_template: String(fresh.id),
        },
        body_md: tpl.body_md,
      });
      setNodes([...nodes(), created]);
      // Remove the static preset copy so there are no duplicates
      const remaining = parseCollectionTemplates(cfg).filter((x) => x.id !== tpl.id);
      if (remaining.length > 0) cfg.item_templates_json = JSON.stringify(remaining);
      else delete cfg.item_templates_json;
      await commitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) }, false);
      openNode(created);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleDeleteCollectionTemplate(b: ContainerBlock, tpl: CollectionItemTemplate) {
    const ws = workspace();
    if (!ws) return;
    try {
      const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
      const cfg = parseFlatDcf(fresh.config_dcf);
      let cfgDirty = false;
      if (cfg.default_template_id === tpl.id) {
        delete cfg.default_template_id;
        cfgDirty = true;
      }
      if (tpl.nodeId) {
        await client().deleteNode(ws.id, tpl.nodeId);
        setNodes(nodes().filter((n) => n.id !== tpl.nodeId));
        if (openNodeId() === tpl.nodeId) setOpenNodeId(null);
      } else {
        const remaining = parseCollectionTemplates(cfg).filter((x) => x.id !== tpl.id);
        if (remaining.length > 0) cfg.item_templates_json = JSON.stringify(remaining);
        else delete cfg.item_templates_json;
        cfgDirty = true;
      }
      if (cfgDirty) {
        await commitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) }, false);
      }
      showToast(`Deleted template "${tpl.name}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleNewPageTemplate() {
    const ws = workspace();
    if (!ws) return;
    try {
      const created = await client().createNode(ws.id, {
        title: "New Template",
        kind: "doc",
        parent_id: null,
        body_md: "",
        props: { _page_template: "true" },
      });
      setNodes([...nodes(), created]);
      openNode(created);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleEditPageTemplate(tpl: PageTemplate) {
    if (tpl.nodeId) {
      const existing = nodes().find((n) => n.id === tpl.nodeId);
      if (existing) {
        openNode(existing);
        return;
      }
    }
    const ws = workspace();
    if (!ws) return;
    try {
      const created = await client().createNode(ws.id, {
        title: tpl.name,
        kind: "doc",
        parent_id: null,
        body_md: tpl.body_md,
        props: {
          _page_template: "true",
          ...(tpl.icon ? { icon: tpl.icon } : {}),
        },
      });
      setNodes([...nodes(), created]);
      openNode(created);
      showToast(`Opened editable copy of "${tpl.name}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleUseTemplateNode(tplNode: TrackrNode) {
    const tplBlkId = collectionTemplateBlockId(tplNode);
    if (tplBlkId !== null) {
      const blk = allBlocks().find((b) => b.id === tplBlkId);
      if (blk) {
        await handleCreateItemFromTemplate(blk, {
          id: `node_${tplNode.id}`,
          name: tplNode.title,
          icon: typeof tplNode.props.icon === "string" ? tplNode.props.icon : undefined,
          props: tplNode.props,
          body_md: tplNode.body_md,
          nodeId: tplNode.id,
        });
        return;
      }
    }
    await handleCreateDocFromTemplate({
      id: `node_${tplNode.id}`,
      name: tplNode.title,
      icon: typeof tplNode.props.icon === "string" ? tplNode.props.icon : "⊞",
      body_md: tplNode.body_md,
      nodeId: tplNode.id,
    });
  }

  async function handleSaveCollectionTemplates(
    b: ContainerBlock,
    nextTemplates: CollectionItemTemplate[],
  ) {
    const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
    const cfg = parseFlatDcf(fresh.config_dcf);
    if (nextTemplates.length > 0) cfg.item_templates_json = JSON.stringify(nextTemplates);
    else delete cfg.item_templates_json;
    await commitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) }, false);
    showToast("Saved templates");
  }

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
    if (node.kind === "container" || isLayoutSurface(node, block.id) || mode === "full") {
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

  async function handleQuickBodyChange(node: TrackrNode, nextBody: string) {
    const ws = workspace();
    if (!ws || nextBody === node.body_md) return;
    const prevBody = node.body_md;
    setNodes(nodes().map((n) => (n.id === node.id ? { ...n, body_md: nextBody } : n)));
    try {
      const updated = await client().updateNode(ws.id, node.id, { body_md: nextBody });
      setNodes(nodes().map((n) => (n.id === updated.id ? updated : n)));
      pushHistory({
        label: `Edit "${node.title}"`,
        undo: async () => {
          setNodes(nodes().map((n) => (n.id === node.id ? { ...n, body_md: prevBody } : n)));
          const r = await client().updateNode(ws.id, node.id, { body_md: prevBody });
          setNodes(nodes().map((n) => (n.id === r.id ? r : n)));
        },
        redo: async () => {
          setNodes(nodes().map((n) => (n.id === node.id ? { ...n, body_md: nextBody } : n)));
          const r = await client().updateNode(ws.id, node.id, { body_md: nextBody });
          setNodes(nodes().map((n) => (n.id === r.id ? r : n)));
        },
      });
    } catch (e) {
      setNodes(nodes().map((n) => (n.id === node.id ? { ...n, body_md: prevBody } : n)));
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleDeletePageNode(node: TrackrNode) {
    if (node.kind === "container") {
      await deleteContainer(node);
      return;
    }
    const ws = workspace();
    if (!ws) return;
    const nowIso = new Date().toISOString();
    const prevRaw = rawNodes();
    const prevBlocks = allBlocks();
    const prevTabs = tabs();

    // Cascade to any nested descendants under this node
    const cascadeIds = new Set<number>([node.id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of prevRaw) {
        if (n.parent_id !== null && cascadeIds.has(n.parent_id) && !cascadeIds.has(n.id)) {
          cascadeIds.add(n.id);
          grew = true;
        }
      }
    }

    const linkedDocBlocks = prevBlocks.filter(
      (b) => b.kind === "doc" && cascadeIds.has(Number(parseFlatDcf(b.config_dcf).node_id || 0)),
    );
    const linkedIds = new Set(linkedDocBlocks.map((b) => b.id));

    setRawNodes(
      prevRaw.map((n) =>
        cascadeIds.has(n.id)
          ? { ...n, props: { ...n.props, _trashed: "true", _trashed_at: nowIso } }
          : n,
      ),
    );
    if (linkedIds.size > 0) {
      setAllBlocks(prevBlocks.filter((b) => !linkedIds.has(b.id)));
    }
    setTabs(
      prevTabs.map((t) =>
        t.openNodeId !== null && cascadeIds.has(t.openNodeId) ? { ...t, openNodeId: null } : t,
      ),
    );
    pruneNodeIdsFromHistory(cascadeIds);
    const trashToastLabel =
      cascadeIds.size > 1
        ? `Moved "${node.title}" + ${cascadeIds.size - 1} nested item${cascadeIds.size - 1 === 1 ? "" : "s"} to Trash`
        : `Moved "${node.title}" to Trash`;
    try {
      await Promise.all(
        Array.from(cascadeIds).map((id) =>
          client().updateNode(ws.id, id, {
            props: { _trashed: "true", _trashed_at: nowIso },
          }),
        ),
      );
      for (const blk of linkedDocBlocks) {
        await client().deleteBlock(ws.id, blk.container_id, blk.id);
      }
      pushHistory({
        label: `Move "${node.title}" to Trash`,
        undo: async () => {
          await restoreTrashedNode({
            ...node,
            props: { ...node.props, _trashed: "true", _trashed_at: nowIso },
          });
        },
        redo: async () => {
          await handleDeletePageNode(node);
        },
      });
      showToast(trashToastLabel, true);
    } catch (e) {
      setRawNodes(prevRaw);
      setAllBlocks(prevBlocks);
      setTabs(prevTabs);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function restoreTrashedNode(node: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    const prevRaw = rawNodes();
    setRawNodes(
      prevRaw.map((n) =>
        n.id === node.id
          ? { ...n, props: { ...n.props, _trashed: "", _trashed_at: "" } }
          : n,
      ),
    );
    try {
      const updated = await client().updateNode(ws.id, node.id, {
        props: { _trashed: "", _trashed_at: "" },
      });
      setRawNodes(rawNodes().map((n) => (n.id === updated.id ? updated : n)));
      // If restoring a doc whose parent container still exists and has no tile pointing to it, recreate its canvas tile!
      if (updated.kind === "doc" && updated.parent_id !== null) {
        const parentCont = nodes().find(
          (n) => n.id === updated.parent_id && n.kind === "container",
        );
        const alreadyHasTile = allBlocks().some(
          (b) => b.kind === "doc" && Number(parseFlatDcf(b.config_dcf).node_id || 0) === updated.id,
        );
        if (parentCont && !alreadyHasTile && parentCont.view_mode !== "database") {
          const nextY = allBlocks()
            .filter((b) => b.container_id === parentCont.id)
            .reduce((acc, b) => Math.max(acc, b.y + 1), 0);
          const recreatedTile = await client().upsertBlock(ws.id, parentCont.id, {
            kind: "doc",
            x: 0,
            y: nextY,
            w: 12,
            h: 4,
            config_dcf: encodeFlatDcf({ title: updated.title, node_id: String(updated.id) }),
          });
          setAllBlocks([...allBlocks(), recreatedTile]);
        }
      }
      showToast(`Restored "${node.title}"`);
    } catch (e) {
      setRawNodes(prevRaw);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function permanentlyDeleteNode(node: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    const prevRaw = rawNodes();
    setRawNodes(prevRaw.filter((n) => n.id !== node.id));
    pruneNodeIdsFromHistory(new Set([node.id]));
    try {
      await client().deleteNode(ws.id, node.id);
      showToast(`Permanently deleted "${node.title}"`);
    } catch (e) {
      setRawNodes(prevRaw);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function confirmAndEmptyTrash() {
    const list = trashedNodes();
    if (list.length === 0) {
      showToast("Trash is already empty");
      return;
    }
    const ok = await askConfirm({
      title: "Empty Trash?",
      message: `Permanently delete ${list.length} item${list.length === 1 ? "" : "s"} in Trash? This cannot be undone.`,
      confirmLabel: "Empty Trash",
      danger: true,
    });
    if (!ok) return;
    await emptyTrash();
  }

  async function emptyTrash() {
    const ws = workspace();
    const list = trashedNodes();
    if (!ws || list.length === 0) return;
    const ids = new Set(list.map((n) => n.id));
    const prevRaw = rawNodes();
    setRawNodes(prevRaw.filter((n) => !ids.has(n.id)));
    pruneNodeIdsFromHistory(ids);
    try {
      await client().batchDeleteNodes(
        ws.id,
        list.map((n) => n.id),
      );
      showToast(`Emptied Trash (${list.length} item${list.length === 1 ? "" : "s"})`);
    } catch (e) {
      setRawNodes(prevRaw);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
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
      if (cur && cur.view_mode !== "database") {
        const nextRowY = blocks().reduce((acc, b) => Math.max(acc, b.y + 1), 0);
        const docBlock = await client().upsertBlock(ws.id, cur.id, {
          kind: "doc",
          config_dcf: encodeFlatDcf({ title: clean, node_id: String(created.id) }),
          x: 0,
          y: nextRowY,
          w: 12,
          h: 2,
        });
        setAllBlocks([...allBlocks(), docBlock]);
      }
      setNodes([...nodes(), created]);
      showToast(`Created [[${clean}]]`);
      if (inNewTab) openNodeInNewTab(created);
      else setOpenNodeId(created.id);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function applyBlockState(wsId: number, containerId: number, b: ContainerBlock) {
    setAllBlocks(allBlocks().map((x) => (x.id === b.id ? b : x)));
    const saved = await client().upsertBlock(wsId, b.container_id || containerId, {
      id: b.id,
      kind: b.kind,
      config_dcf: b.config_dcf,
      x: b.x,
      y: b.y,
      w: b.w,
      h: b.h,
    });
    const cur = allBlocks().find((x) => x.id === saved.id);
    if (
      !cur ||
      cur.container_id !== saved.container_id ||
      cur.x !== saved.x ||
      cur.y !== saved.y ||
      cur.w !== saved.w ||
      cur.h !== saved.h ||
      cur.config_dcf !== saved.config_dcf ||
      cur.kind !== saved.kind
    ) {
      setAllBlocks(allBlocks().map((x) => (x.id === saved.id ? saved : x)));
    }
  }

  async function applyBlocksState(
    wsId: number,
    fallbackContainerId: number,
    updates: ContainerBlock[],
  ) {
    const byId = new Map(updates.map((b) => [b.id, b]));
    setAllBlocks(allBlocks().map((x) => byId.get(x.id) ?? x));
    const saved = await Promise.all(
      updates.map((b) =>
        client().upsertBlock(wsId, b.container_id || fallbackContainerId, {
          id: b.id,
          kind: b.kind,
          config_dcf: b.config_dcf,
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
        }),
      ),
    );
    const curMap = new Map(allBlocks().map((x) => [x.id, x]));
    const changed = saved.some((s) => {
      const cur = curMap.get(s.id);
      return (
        !cur ||
        cur.container_id !== s.container_id ||
        cur.x !== s.x ||
        cur.y !== s.y ||
        cur.w !== s.w ||
        cur.h !== s.h ||
        cur.config_dcf !== s.config_dcf ||
        cur.kind !== s.kind
      );
    });
    if (changed) {
      const savedMap = new Map(saved.map((b) => [b.id, b]));
      setAllBlocks(allBlocks().map((x) => savedMap.get(x.id) ?? x));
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
        setNodes(nodes().map((n) => (n.id === nodeId ? { ...n, body_md: body } : n)));
        const updated = await client().updateNode(ws.id, nodeId, { body_md: body });
        setNodes(nodes().map((n) => (n.id === updated.id ? updated : n)));
        pushHistory({
          label: `Edit "${cfg.title || "Doc"}"`,
          undo: async () => {
            setNodes(nodes().map((n) => (n.id === nodeId ? { ...n, body_md: prevBody } : n)));
            const r = await client().updateNode(ws.id, nodeId, { body_md: prevBody });
            setNodes(nodes().map((n) => (n.id === r.id ? r : n)));
          },
          redo: async () => {
            setNodes(nodes().map((n) => (n.id === nodeId ? { ...n, body_md: body } : n)));
            const r = await client().updateNode(ws.id, nodeId, { body_md: body });
            setNodes(nodes().map((n) => (n.id === r.id ? r : n)));
          },
        });
      } else {
        const created = await client().createNode(ws.id, {
          title: cfg.title || "Notes",
          kind: "doc",
          parent_id: hostId,
          body_md: body,
        });
        setNodes([...nodes(), created]);
        cfg.node_id = String(created.id);
        await commitBlock({ ...b, config_dcf: encodeFlatDcf(cfg) }, false);
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleAddBlock(input: {
    kind: string;
    title: string;
    config_dcf: string;
    w: number;
    h: number;
    existingContainerId?: number;
  }) {
    const ws = workspace();
    const cur = activeLayoutHostNode();
    if (!ws || !cur) return;

    let finalCfg = input.config_dcf;

    if (input.kind === "doc") {
      const docNode = await client().createNode(ws.id, {
        title: input.title || "Notes",
        kind: "doc",
        parent_id: cur.id,
        body_md: "",
      });
      setNodes([...nodes(), docNode]);
      const parsed = parseFlatDcf(finalCfg);
      parsed.node_id = String(docNode.id);
      finalCfg = encodeFlatDcf(parsed);
    } else if (input.kind === "container" && !input.existingContainerId) {
      const subNode = await client().createNode(ws.id, {
        title: input.title || "New Container",
        kind: "container",
        parent_id: cur.id,
      });
      setNodes([...nodes(), subNode]);
      const parsed = parseFlatDcf(finalCfg);
      parsed.container_id = String(subNode.id);
      finalCfg = encodeFlatDcf(parsed);
    }

    const targetSecId = addBlockTargetSectionId();
    if (targetSecId) {
      const parsed = parseFlatDcf(finalCfg);
      parsed.section_id = String(targetSecId);
      finalCfg = encodeFlatDcf(parsed);
      setAddBlockTargetSectionId(null);
    }

    const nextRowY = canvasBlocksForNode(cur.id).reduce((acc, b) => Math.max(acc, b.y + 1), 0);
    const created = await client().upsertBlock(ws.id, cur.id, {
      kind: input.kind,
      config_dcf: finalCfg,
      x: 0,
      y: nextRowY,
      w: 12,
      h: input.h,
    });
    setAllBlocks([...allBlocks(), created]);
    setAddBlockKind(null);
  }

  async function handleDeleteBlock(blockId: number) {
    const ws = workspace();
    const prevBlocks = allBlocks();
    const deleted = prevBlocks.find((b) => b.id === blockId);
    const hostContainerId = deleted?.container_id ?? activeContainer()?.id ?? null;
    if (!ws || hostContainerId === null || !deleted) return;

    // Collect this block + ALL nested child blocks if deleting a collapsible Section!
    const sectionChildBlocks =
      deleted.kind === "section"
        ? prevBlocks.filter(
            (b) =>
              b.container_id === hostContainerId &&
              Number(parseFlatDcf(b.config_dcf).section_id || 0) === blockId,
          )
        : [];
    const blocksToDelete: ContainerBlock[] = [deleted, ...sectionChildBlocks];
    const deleteBlockIds = new Set(blocksToDelete.map((b) => b.id));

    // Collect every underlying item / collection / nested child container owned by any deleted block
    const trashIds = new Set<number>();
    const containersToCascade: TrackrNode[] = [];
    let linkedDocNode: TrackrNode | null = null;

    for (const blk of blocksToDelete) {
      const cfg = parseFlatDcf(blk.config_dcf);

      // 1. Page / Doc tile -> trash its underlying node if not referenced by another surviving block
      if (blk.kind === "doc") {
        const nid = Number(cfg.node_id || 0);
        const otherRef =
          nid > 0 &&
          prevBlocks.some(
            (x) =>
              !deleteBlockIds.has(x.id) &&
              x.kind === "doc" &&
              Number(parseFlatDcf(x.config_dcf).node_id || 0) === nid,
          );
        if (nid > 0 && !otherRef) {
          trashIds.add(nid);
          if (blk.id === blockId) {
            linkedDocNode = nodes().find((n) => n.id === nid && n.kind !== "container") ?? null;
          }
        }
      }

      // 2. Collection block -> trash all templates & items belonging exclusively to this collection
      if (blk.kind === "collection") {
        const tag = (cfg.collection_tag || "").trim();
        const otherUsesTag =
          Boolean(tag) &&
          prevBlocks.some(
            (x) =>
              !deleteBlockIds.has(x.id) &&
              x.kind === "collection" &&
              (parseFlatDcf(x.config_dcf).collection_tag || "").trim() === tag,
          );
        const otherColInHost = prevBlocks.some(
          (x) =>
            !deleteBlockIds.has(x.id) &&
            x.container_id === blk.container_id &&
            x.kind === "collection",
        );
        const isEmbeddedElsewhere = (nid: number) =>
          prevBlocks.some(
            (x) =>
              !deleteBlockIds.has(x.id) &&
              (x.kind === "node" || x.kind === "doc") &&
              Number(parseFlatDcf(x.config_dcf).node_id || 0) === nid,
          );
        for (const n of rawNodes()) {
          if (isTrashedNode(n)) continue;
          if (collectionTemplateBlockId(n) === blk.id) {
            trashIds.add(n.id);
          } else if (
            tag &&
            !otherUsesTag &&
            String(n.props?._collection ?? "").trim() === tag &&
            !isEmbeddedElsewhere(n.id)
          ) {
            trashIds.add(n.id);
          }
        }
        if (!tag && !otherColInHost) {
          for (const n of resolveCollectionNodes(blk, nodes(), prevBlocks)) {
            if (n.kind !== "container" && !isEmbeddedElsewhere(n.id)) trashIds.add(n.id);
          }
        }
      }

      // 3. Linked child Container tile -> if it's a direct child container with no other block references, cascade-delete it too!
      if (blk.kind === "container") {
        const cid = Number(cfg.container_id || 0);
        const otherRef =
          cid > 0 &&
          prevBlocks.some(
            (x) =>
              !deleteBlockIds.has(x.id) &&
              x.kind === "container" &&
              Number(parseFlatDcf(x.config_dcf).container_id || 0) === cid,
          );
        const childCont =
          cid > 0 && !otherRef
            ? nodes().find(
                (n) => n.id === cid && n.kind === "container" && n.parent_id === hostContainerId,
              )
            : undefined;
        if (childCont) containersToCascade.push(childCont);
      }
    }

    // Cascade any nested descendants of trashed nodes as well
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of rawNodes()) {
        if (n.parent_id !== null && trashIds.has(n.parent_id) && !trashIds.has(n.id)) {
          trashIds.add(n.id);
          grew = true;
        }
      }
    }

    const nodesToTrash = rawNodes().filter((n) => trashIds.has(n.id) && !isTrashedNode(n));

    if (
      deleted.kind === "section" &&
      (sectionChildBlocks.length > 0 || nodesToTrash.length > 0 || containersToCascade.length > 0)
    ) {
      const ok = await askConfirm({
        title: "Delete Section",
        message: `Delete section "${parseFlatDcf(deleted.config_dcf).title || "Section"}" and everything inside it (${sectionChildBlocks.length} ${sectionChildBlocks.length === 1 ? "block" : "blocks"}${nodesToTrash.length > 0 ? `, ${nodesToTrash.length} ${nodesToTrash.length === 1 ? "item" : "items"}` : ""})?`,
        confirmLabel: "Delete section",
        danger: true,
      });
      if (!ok) return;
    }

    setAllBlocks(prevBlocks.filter((b) => !deleteBlockIds.has(b.id)));
    const nowIso = new Date().toISOString();
    if (trashIds.size > 0) {
      setRawNodes(
        rawNodes().map((n) =>
          trashIds.has(n.id)
            ? { ...n, props: { ...n.props, _trashed: "true", _trashed_at: nowIso } }
            : n,
        ),
      );
      setTabs(
        tabs().map((t) =>
          (t.openNodeId !== null && trashIds.has(t.openNodeId)) ||
          (t.expandedBlockId !== null && deleteBlockIds.has(t.expandedBlockId))
            ? { ...t, openNodeId: null, expandedBlockId: null }
            : t,
        ),
      );
      pruneNodeIdsFromHistory(trashIds);
    }

    const undoableBlockDelete =
      Boolean(deleted) && sectionChildBlocks.length === 0 && containersToCascade.length === 0;
    if (deleted.kind === "section" && sectionChildBlocks.length > 0) {
      showToast(
        `Deleted section & ${sectionChildBlocks.length} nested block${sectionChildBlocks.length === 1 ? "" : "s"}`,
      );
    } else if (linkedDocNode) {
      showToast(`Moved "${linkedDocNode.title}" to Trash`, undoableBlockDelete);
    } else if (nodesToTrash.length > 0) {
      showToast(
        `Removed ${deleted.kind} & moved ${nodesToTrash.length} item${nodesToTrash.length === 1 ? "" : "s"} to Trash`,
        undoableBlockDelete,
      );
    }

    try {
      await Promise.all(
        blocksToDelete.map((b) => client().deleteBlock(ws.id, b.container_id, b.id)),
      );
      if (nodesToTrash.length > 0) {
        await Promise.all(
          nodesToTrash.map((n) =>
            client().updateNode(ws.id, n.id, {
              props: { _trashed: "true", _trashed_at: nowIso },
            }),
          ),
        );
      }
      for (const childCont of containersToCascade) {
        await deleteContainer(childCont, true);
      }
      if (deleted && sectionChildBlocks.length === 0 && containersToCascade.length === 0) {
        let restoredId = deleted.id;
        pushHistory({
          label: linkedDocNode
            ? `Move "${linkedDocNode.title}" to Trash`
            : `Delete ${deleted.kind} block`,
          undo: async () => {
            if (nodesToTrash.length > 0) {
              const restoredNodes = await Promise.all(
                nodesToTrash.map((n) =>
                  client().updateNode(ws.id, n.id, {
                    props: { _trashed: "", _trashed_at: "" },
                  }),
                ),
              );
              const byId = new Map(restoredNodes.map((n) => [n.id, n]));
              setRawNodes(rawNodes().map((n) => byId.get(n.id) ?? n));
            }
            const recreated = await client().upsertBlock(ws.id, hostContainerId, {
              kind: deleted.kind,
              config_dcf: deleted.config_dcf,
              x: deleted.x,
              y: deleted.y,
              w: deleted.w,
              h: deleted.h,
            });
            restoredId = recreated.id;
            setAllBlocks([...allBlocks().filter((x) => x.id !== recreated.id), recreated]);
          },
          redo: async () => {
            setAllBlocks(allBlocks().filter((x) => x.id !== restoredId));
            await client().deleteBlock(ws.id, hostContainerId, restoredId);
            if (nodesToTrash.length > 0) {
              setRawNodes(
                rawNodes().map((n) =>
                  trashIds.has(n.id)
                    ? { ...n, props: { ...n.props, _trashed: "true", _trashed_at: nowIso } }
                    : n,
                ),
              );
              await Promise.all(
                nodesToTrash.map((n) =>
                  client().updateNode(ws.id, n.id, {
                    props: { _trashed: "true", _trashed_at: nowIso },
                  }),
                ),
              );
              pruneNodeIdsFromHistory(trashIds);
            }
          },
        });
      }
    } catch {
      await refreshContainerBlocks(ws.id, hostContainerId);
    }
  }

  async function handleQuickPropChange(node: TrackrNode, key: string, val: PropValue) {
    const ws = workspace();
    if (!ws) return;
    const prevVal = node.props[key];
    const prevNode = node;
    // Optimistic UI update on frame 0!
    setNodes(
      nodes().map((n) => (n.id === node.id ? { ...n, props: { ...n.props, [key]: val } } : n)),
    );
    try {
      const updated = await client().updateNode(ws.id, node.id, { props: { [key]: val } });
      setNodes(nodes().map((n) => (n.id === updated.id ? updated : n)));
      fireReactiveTriggers("prop.changed", updated, key, val);
      markLocalMutation();
      if (prevVal !== val) {
        const undoVal: PropValue = prevVal !== undefined ? prevVal : "";
        pushHistory({
          label: `Set ${key} on "${node.title}"`,
          undo: async () => {
            setNodes(
              nodes().map((n) =>
                n.id === node.id ? { ...n, props: { ...n.props, [key]: undoVal } } : n,
              ),
            );
            const r = await client().updateNode(ws.id, node.id, { props: { [key]: undoVal } });
            setNodes(nodes().map((n) => (n.id === r.id ? r : n)));
          },
          redo: async () => {
            setNodes(
              nodes().map((n) =>
                n.id === node.id ? { ...n, props: { ...n.props, [key]: val } } : n,
              ),
            );
            const r = await client().updateNode(ws.id, node.id, { props: { [key]: val } });
            setNodes(nodes().map((n) => (n.id === r.id ? r : n)));
          },
        });
      }
    } catch (e) {
      // Rollback cleanly if validation failed
      setNodes(nodes().map((n) => (n.id === prevNode.id ? prevNode : n)));
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleQuickRename(node: TrackrNode, nextTitle: string) {
    const ws = workspace();
    if (!ws || !nextTitle.trim() || nextTitle.trim() === node.title) return;
    const prevTitle = node.title;
    const clean = nextTitle.trim();

    // Find all vault nodes containing [[prevTitle]] / ![[prevTitle]] wikilinks to keep links intact
    const linkUpdates: { id: number; prevBody: string; nextBody: string; count: number }[] = [];
    let totalLinksUpdated = 0;
    for (const candidate of rawNodes()) {
      if (isTrashedNode(candidate) || !candidate.body_md || !candidate.body_md.includes("[[")) {
        continue;
      }
      const res = rewriteWikilinksInMarkdown(candidate.body_md, prevTitle, clean);
      if (res.count > 0) {
        linkUpdates.push({
          id: candidate.id,
          prevBody: candidate.body_md,
          nextBody: res.next,
          count: res.count,
        });
        totalLinksUpdated += res.count;
      }
    }
    const linkUpdateById = new Map(linkUpdates.map((u) => [u.id, u]));

    // Optimistic UI update (renamed node + all rewritten backlinks)
    setRawNodes(
      rawNodes().map((n) => {
        const lu = linkUpdateById.get(n.id);
        if (n.id === node.id) {
          return { ...n, title: clean, ...(lu ? { body_md: lu.nextBody } : {}) };
        }
        return lu ? { ...n, body_md: lu.nextBody } : n;
      }),
    );

    try {
      const selfLinkUpdate = linkUpdateById.get(node.id);
      const updatedSelf = await client().updateNode(ws.id, node.id, {
        title: clean,
        ...(selfLinkUpdate ? { body_md: selfLinkUpdate.nextBody } : {}),
      });
      const updatedOthers = await Promise.all(
        linkUpdates
          .filter((u) => u.id !== node.id)
          .map((u) => client().updateNode(ws.id, u.id, { body_md: u.nextBody })),
      );
      const serverById = new Map<number, TrackrNode>([
        [updatedSelf.id, updatedSelf],
        ...updatedOthers.map((n) => [n.id, n] as const),
      ]);
      setRawNodes(rawNodes().map((n) => serverById.get(n.id) ?? n));

      pushHistory({
        label:
          totalLinksUpdated > 0
            ? `Rename "${prevTitle}" (${totalLinksUpdated} links)`
            : `Rename "${prevTitle}"`,
        undo: async () => {
          setRawNodes(
            rawNodes().map((n) => {
              const lu = linkUpdateById.get(n.id);
              if (n.id === node.id) {
                return { ...n, title: prevTitle, ...(lu ? { body_md: lu.prevBody } : {}) };
              }
              return lu ? { ...n, body_md: lu.prevBody } : n;
            }),
          );
          const rSelf = await client().updateNode(ws.id, node.id, {
            title: prevTitle,
            ...(selfLinkUpdate ? { body_md: selfLinkUpdate.prevBody } : {}),
          });
          const rOthers = await Promise.all(
            linkUpdates
              .filter((u) => u.id !== node.id)
              .map((u) => client().updateNode(ws.id, u.id, { body_md: u.prevBody })),
          );
          const restoredById = new Map<number, TrackrNode>([
            [rSelf.id, rSelf],
            ...rOthers.map((n) => [n.id, n] as const),
          ]);
          setRawNodes(rawNodes().map((n) => restoredById.get(n.id) ?? n));
        },
        redo: async () => {
          setRawNodes(
            rawNodes().map((n) => {
              const lu = linkUpdateById.get(n.id);
              if (n.id === node.id) {
                return { ...n, title: clean, ...(lu ? { body_md: lu.nextBody } : {}) };
              }
              return lu ? { ...n, body_md: lu.nextBody } : n;
            }),
          );
          const rSelf = await client().updateNode(ws.id, node.id, {
            title: clean,
            ...(selfLinkUpdate ? { body_md: selfLinkUpdate.nextBody } : {}),
          });
          const rOthers = await Promise.all(
            linkUpdates
              .filter((u) => u.id !== node.id)
              .map((u) => client().updateNode(ws.id, u.id, { body_md: u.nextBody })),
          );
          const redoneById = new Map<number, TrackrNode>([
            [rSelf.id, rSelf],
            ...rOthers.map((n) => [n.id, n] as const),
          ]);
          setRawNodes(rawNodes().map((n) => redoneById.get(n.id) ?? n));
        },
      });

      if (totalLinksUpdated > 0) {
        showToast(
          `Renamed to "${clean}" · updated ${totalLinksUpdated} link${totalLinksUpdated === 1 ? "" : "s"}`,
          true,
        );
      }
    } catch (e) {
      setRawNodes(
        rawNodes().map((n) => {
          const lu = linkUpdateById.get(n.id);
          if (n.id === node.id) {
            return { ...n, title: prevTitle, ...(lu ? { body_md: lu.prevBody } : {}) };
          }
          return lu ? { ...n, body_md: lu.prevBody } : n;
        }),
      );
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  let nextOptimisticId = -1;

  async function handleQuickCreate(opts: {
    title: string;
    kind: "container" | "doc" | "item";
    parentId?: number;
    model?: string;
    models?: string[];
    body_md?: string;
    props?: Record<string, PropValue>;
    templateNodeId?: number;
  }) {
    const ws = workspace();
    const cur = activeContainer();
    if (!ws || !cur || !opts.title.trim()) return;
    const cleanTitle = opts.title.trim();
    const targetParent = opts.parentId ?? cur.id;
    const finalModels =
      opts.models && opts.models.length > 0 ? opts.models : opts.model ? [opts.model] : [];
    const finalProps = opts.props ?? {};
    const tempId = nextOptimisticId--;
    const optimistic: TrackrNode = {
      id: tempId,
      workspace_id: ws.id,
      parent_id: targetParent,
      kind: opts.kind,
      title: cleanTitle,
      body_md: opts.body_md ?? "",
      view_mode: "grid",
      updated_at: new Date().toISOString(),
      models: finalModels,
      props: finalProps,
    };
    // Optimistic frame-0 insertion!
    setNodes([...nodes(), optimistic]);
    markLocalMutation();
    try {
      let created = await client().createNode(ws.id, {
        title: cleanTitle,
        kind: opts.kind,
        parent_id: targetParent,
        models: finalModels,
        body_md: opts.body_md ?? "",
        props: finalProps,
      });
      let extraNodes: TrackrNode[] = [];
      if (opts.templateNodeId) {
        const cloned = await cloneNodeLayoutBlocks({
          client: client(),
          workspaceId: ws.id,
          sourceNodeId: opts.templateNodeId,
          targetNodeId: created.id,
          allBlocks: allBlocks(),
          allNodes: nodes(),
        });
        if (cloned.createdBlocks.length > 0) {
          setAllBlocks([...allBlocks(), ...cloned.createdBlocks]);
        }
        extraNodes = cloned.createdNodes;
        if (cloned.blockIdMap.size > 0 && created.body_md) {
          const remappedBody = remapEmbedMarkersInBody(created.body_md, cloned.blockIdMap);
          if (remappedBody !== created.body_md) {
            created = await client().updateNode(ws.id, created.id, { body_md: remappedBody });
          }
        }
      }
      setNodes([
        ...nodes().map((n) => (n.id === tempId ? created : n)),
        ...extraNodes,
      ]);
      showToast(`Added "${created.title}"`);
      fireReactiveTriggers("node.created", created);
    } catch (e) {
      setNodes(nodes().filter((n) => n.id !== tempId));
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function saveCurrentContainerAsTemplate(name: string, description = "") {
    const ws = workspace();
    const cur = activeContainer();
    const hostContainer =
      rootContainers()[0] ?? cur ?? nodes().find((n) => n.kind === "container");
    if (!ws || !cur || !hostContainer) return;
    const cleanName = name.trim() || `${cur.title} Template`;
    const specs: TemplateBlockSpec[] = blocks().map((b) => {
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
    setAllBlocks([...allBlocks(), saved]);
    showToast(`Saved template "${cleanName}" (${specs.length} blocks)`);
  }

  async function deleteTemplate(tpl: ContainerTemplate) {
    const ws = workspace();
    const blk = allBlocks().find((b) => b.id === tpl.id);
    if (!ws || !blk) return;
    setAllBlocks(allBlocks().filter((b) => b.id !== tpl.id));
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
    if (cloned.createdNodes.length > 0) setNodes([...nodes(), ...cloned.createdNodes]);
    if (cloned.createdBlocks.length > 0) setAllBlocks([...allBlocks(), ...cloned.createdBlocks]);
  }

  async function runAutomationNow(
    auto: AutomationDef,
    inputs: Record<string, string> = {},
    triggerNode?: TrackrNode,
  ): Promise<AutomationRunLog> {
    const ws = workspace();
    if (!ws) {
      return {
        id: `run_${Date.now().toString(36)}`,
        automationId: auto.id,
        automationName: auto.name,
        ranAt: new Date().toLocaleTimeString(),
        ok: false,
        summary: "No workspace connected",
        outputs: [],
        createdNodes: [],
      };
    }
    const log = await executeAutomation({
      automation: auto,
      client: client(),
      workspaceId: ws.id,
      activeContainerId: activeContainerId(),
      allNodes: nodes(),
      inputs,
      triggerNode,
      onNodesChanged: (next) => setNodes(next),
      onNotify: (msg) => showToast(msg),
      applyTemplate: (cid, tid) => instantiateTemplateIntoContainer(cid, tid),
    });
    setAutoRunLogs([log, ...autoRunLogs().slice(0, 24)]);
    return log;
  }

  function triggerAutomationById(autoId: number) {
    const auto = automations().find((a) => a.id === autoId);
    if (!auto) {
      showToast("Automation not found — check Button settings");
      return;
    }
    if (auto.inputs.length > 0) {
      setRunAutoPrompt(auto);
    } else {
      void runAutomationNow(auto);
    }
  }

  async function saveAutomation(def: Omit<AutomationDef, "id">, existingId?: number) {
    const ws = workspace();
    const hostContainer =
      rootContainers()[0] ?? activeContainer() ?? nodes().find((n) => n.kind === "container");
    if (!ws || !hostContainer) return;
    const existingBlock = existingId ? allBlocks().find((b) => b.id === existingId) : undefined;
    const saved = await client().upsertBlock(ws.id, existingBlock?.container_id ?? hostContainer.id, {
      id: existingId,
      kind: "automation",
      config_dcf: encodeAutomationConfig(def),
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    });
    if (existingId) {
      setAllBlocks(allBlocks().map((b) => (b.id === saved.id ? saved : b)));
    } else {
      setAllBlocks([...allBlocks(), saved]);
    }
    setAutoModal(null);
    showToast(`Saved automation "${def.name}"`);
  }

  async function deleteAutomation(a: AutomationDef) {
    const ws = workspace();
    const blk = allBlocks().find((b) => b.id === a.id);
    if (!ws || !blk) return;
    setAllBlocks(allBlocks().filter((b) => b.id !== a.id));
    try {
      await client().deleteBlock(ws.id, blk.container_id, blk.id);
      showToast(`Deleted "${a.name}"`);
    } catch {
      await refreshContainerBlocks(ws.id, blk.container_id);
    }
  }

  function fireReactiveTriggers(
    kind: "node.created" | "prop.changed",
    node: TrackrNode,
    changedKey?: string,
    changedVal?: PropValue,
  ) {
    for (const a of automations()) {
      if (!a.enabled || a.trigger.kind !== kind) continue;
      if (a.trigger.model && !node.models.includes(a.trigger.model)) continue;
      if (kind === "prop.changed") {
        if (a.trigger.field && a.trigger.field !== changedKey) continue;
        if (
          a.trigger.equals &&
          String(changedVal ?? "").toLowerCase() !== a.trigger.equals.toLowerCase()
        ) {
          continue;
        }
      }
      void runAutomationNow(a, {}, node);
    }

    // Also fire any enabled Container Outputs (Webhooks / Discord / Slack) scoped to this container!
    if (node.parent_id !== null) {
      const parentCont = nodes().find((n) => n.id === node.parent_id);
      const outs = allBlocks()
        .filter((b) => b.container_id === node.parent_id)
        .map(parseOutputBlock)
        .filter((o): o is ContainerOutputDef => o !== null);
      for (const out of outs) {
        if (!out.enabled || isDocumentOutputKind(out.kind) || out.event !== kind) continue;
        if (kind === "prop.changed") {
          if (out.filterField && out.filterField !== changedKey) continue;
          if (
            out.filterEquals &&
            String(changedVal ?? "").toLowerCase() !== out.filterEquals.toLowerCase()
          ) {
            continue;
          }
        }
        void fireOutputWebhook(out, parentCont?.title ?? "Container", node);
      }
    }
  }

  async function saveContainerInput(
    def: Omit<ContainerInputDef, "id" | "containerId">,
    existingId?: number,
  ) {
    const ws = workspace();
    const cur = settingsHostNode();
    if (!ws || !cur) return;
    const saved = await client().upsertBlock(ws.id, cur.id, {
      id: existingId,
      kind: "input",
      config_dcf: encodeInputConfig(def),
      x: 0,
      y: 0,
      w: 0,
      h: 0,
    });
    if (existingId) {
      setAllBlocks(allBlocks().map((b) => (b.id === saved.id ? saved : b)));
    } else {
      setAllBlocks([...allBlocks(), saved]);
    }
    showToast(`Saved input "${def.name}"`);
  }

  async function deleteContainerInput(inp: ContainerInputDef) {
    const ws = workspace();
    if (!ws) return;
    await client().deleteBlock(ws.id, inp.containerId, inp.id);
    setAllBlocks(allBlocks().filter((b) => b.id !== inp.id));
    showToast(`Deleted input "${inp.name}"`);
  }

  async function runInputSubmission(
    inp: ContainerInputDef,
    payload: { title: string; body_md: string; props: Record<string, PropValue> },
  ) {
    const ws = workspace();
    const cur = settingsHostNode();
    if (!ws || !cur) return;
    const propsOut: Record<string, PropValue> = {
      ...payload.props,
      ...(inp.targetCollectionTag ? { _collection: inp.targetCollectionTag } : {}),
    };
    const created = await client().createNode(ws.id, {
      title: payload.title,
      kind: "item",
      parent_id: cur.id,
      models: inp.targetModel ? [inp.targetModel] : [],
      props: propsOut,
      body_md: payload.body_md,
    });
    setNodes([...nodes(), created]);
    fireReactiveTriggers("node.created", created);
    showToast(`Added "${created.title}" via ${inp.name}`);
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
    setNodes([...nodes(), ...createdList]);
    showToast(`Imported ${createdList.length} ${createdList.length === 1 ? "entry" : "entries"}`);
  }

  async function saveContainerOutput(
    def: Omit<ContainerOutputDef, "id" | "containerId">,
    existingId?: number,
  ) {
    const ws = workspace();
    const cur = settingsHostNode();
    if (!ws || !cur) return;
    const saved = await client().upsertBlock(ws.id, cur.id, {
      id: existingId,
      kind: "output",
      config_dcf: encodeOutputConfig(def),
      x: 0,
      y: 0,
      w: 0,
      h: 0,
    });
    if (existingId) {
      setAllBlocks(allBlocks().map((b) => (b.id === saved.id ? saved : b)));
    } else {
      setAllBlocks([...allBlocks(), saved]);
    }
    showToast(`Saved output "${def.name}"`);
  }

  async function deleteContainerOutput(out: ContainerOutputDef) {
    const ws = workspace();
    if (!ws) return;
    await client().deleteBlock(ws.id, out.containerId, out.id);
    setAllBlocks(allBlocks().filter((b) => b.id !== out.id));
    showToast(`Deleted output "${out.name}"`);
  }

  async function handleRunOutputById(outputId: number) {
    const blk = allBlocks().find((b) => b.id === outputId && b.kind === "output");
    if (!blk) {
      showToast("Output not found");
      return;
    }
    const out = parseOutputBlock(blk);
    if (!out) return;
    const container =
      nodes().find((n) => n.id === out.containerId) ?? activeContainer();
    if (!container) return;

    if (isDocumentOutputKind(out.kind)) {
      if (out.docSpec?.version === 2 && out.docSpec.params.length > 0) {
        setRunOutputModal({ output: out, container });
        return;
      }
      const { executeDocumentOutput } = await import("./outputRunner");
      const res = executeDocumentOutput(out, container, nodes(), allBlocks());
      showToast(res.detail);
      return;
    }
    const res = await fireOutputWebhook(out, container.title);
    showToast(`${out.name}: ${res.detail}`);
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
          nodes().map((n) =>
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

  async function saveContainerIntegration(
    def: Omit<ContainerIntegrationDef, "id" | "containerId">,
    existingId?: number,
  ) {
    const ws = workspace();
    const cur = settingsHostNode();
    if (!ws || !cur) return;
    const saved = await client().upsertBlock(ws.id, cur.id, {
      id: existingId,
      kind: "integration",
      config_dcf: encodeIntegrationConfig(def),
      x: 0,
      y: 0,
      w: 0,
      h: 0,
    });
    if (existingId) {
      setAllBlocks(allBlocks().map((b) => (b.id === saved.id ? saved : b)));
    } else {
      setAllBlocks([...allBlocks(), saved]);
    }
    showToast(`Saved integration "${def.name}"`);
  }

  async function deleteContainerIntegration(integ: ContainerIntegrationDef) {
    const ws = workspace();
    if (!ws) return;
    await client().deleteBlock(ws.id, integ.containerId, integ.id);
    setAllBlocks(allBlocks().filter((b) => b.id !== integ.id));
    showToast(`Deleted integration "${integ.name}"`);
  }

  async function handleSyncIntegration(integ: ContainerIntegrationDef) {
    const ws = workspace();
    const cur = settingsHostNode();
    if (!ws || !cur) return;
    const res = await runIntegrationSync(integ, {
      client: client(),
      workspaceId: ws.id,
      container: cur,
      existingNodes: nodes(),
    });
    if (res.created.length > 0) {
      setNodes([...nodes(), ...res.created]);
    }
    await saveContainerIntegration(
      {
        name: integ.name,
        provider: integ.provider,
        direction: integ.direction,
        enabled: integ.enabled,
        endpoint: integ.endpoint,
        authToken: integ.authToken,
        targetModel: integ.targetModel,
        targetCollectionTag: integ.targetCollectionTag,
        lastSyncAt: new Date().toISOString(),
        lastStatus: res.ok ? `✓ ${res.detail}` : `✕ ${res.detail}`,
      },
      integ.id,
    );
    showToast(`${integ.name}: ${res.detail}`);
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

  async function deleteContainer(target: TrackrNode, skipConfirm = false) {
    const ws = workspace();
    if (!ws) return;
    // Collect target + ALL nested descendants (across rawNodes so even hidden/trashed/orphaned children are cleaned up!)
    const prevRaw = rawNodes();
    const prevBlocks = allBlocks();
    const toRemove = new Set<number>([target.id]);
    const depthById = new Map<number, number>([[target.id, 0]]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of prevRaw) {
        if (n.parent_id !== null && toRemove.has(n.parent_id) && !toRemove.has(n.id)) {
          toRemove.add(n.id);
          depthById.set(n.id, (depthById.get(n.parent_id) ?? 0) + 1);
          grew = true;
        }
      }
    }
    // Also collect any collection template nodes or doc-tile nodes belonging to blocks inside any removed container
    const ownedAllBlocks = prevBlocks.filter((b) => toRemove.has(b.container_id));
    const ownedBlockIds = new Set(ownedAllBlocks.map((b) => b.id));
    for (const n of prevRaw) {
      const tplBid = collectionTemplateBlockId(n);
      if (tplBid !== null && ownedBlockIds.has(tplBid) && !toRemove.has(n.id)) {
        toRemove.add(n.id);
        depthById.set(n.id, 99);
      }
    }

    const ownedCanvasBlocks = ownedAllBlocks.filter((b) => isCanvasBlock(b));
    const liveChildCount = nodes().filter((n) => n.id !== target.id && toRemove.has(n.id)).length;
    if (!skipConfirm && (liveChildCount > 0 || ownedCanvasBlocks.length > 0)) {
      const ok = await askConfirm({
        title: "Delete Container",
        message: `Delete container "${target.title}" and everything inside it (${liveChildCount} ${liveChildCount === 1 ? "item" : "items"}, ${ownedCanvasBlocks.length} ${ownedCanvasBlocks.length === 1 ? "block" : "blocks"})?`,
        confirmLabel: "Delete container",
        danger: true,
      });
      if (!ok) return;
    }

    const prevTabs = tabs();
    const prevActiveTab = activeTabId();

    const linkedContainerBlocks = prevBlocks.filter(
      (b) =>
        !toRemove.has(b.container_id) &&
        b.kind === "container" &&
        toRemove.has(Number(parseFlatDcf(b.config_dcf).container_id || 0)),
    );
    const linkedDocBlocksOutside = prevBlocks.filter(
      (b) =>
        !toRemove.has(b.container_id) &&
        b.kind === "doc" &&
        toRemove.has(Number(parseFlatDcf(b.config_dcf).node_id || 0)),
    );
    const extraBlocksToDelete = [...linkedContainerBlocks, ...linkedDocBlocksOutside];
    const extraBlockIds = new Set(extraBlocksToDelete.map((b) => b.id));

    const remainingRaw = prevRaw.filter((n) => !toRemove.has(n.id));
    setRawNodes(remainingRaw);
    pruneNodeIdsFromHistory(toRemove);
    setAllBlocks(
      prevBlocks.filter((b) => !toRemove.has(b.container_id) && !extraBlockIds.has(b.id)),
    );
    const next = remainingRaw.find((n) => n.kind === "container" && !isTrashedNode(n)) ?? null;
    const keptTabs = prevTabs
      .filter((t) => !toRemove.has(t.containerId))
      .map((t) =>
        t.openNodeId !== null && toRemove.has(t.openNodeId) ? { ...t, openNodeId: null } : t,
      );
    if (keptTabs.length > 0) {
      setTabs(keptTabs);
      if (!keptTabs.some((t) => t.id === prevActiveTab)) {
        setActiveTabId(keptTabs[0].id);
      }
    } else if (next) {
      const tid = makeTabId();
      setTabs([
        {
          id: tid,
          containerId: next.id,
          containerTab: "layout",
          expandedBlockId: null,
          openNodeId: null,
          browseBaseModel: "",
        },
      ]);
      setActiveTabId(tid);
    } else {
      setTabs([]);
      setActiveTabId("");
    }
    if (!skipConfirm) {
      showToast(
        liveChildCount > 0
          ? `Deleted "${target.title}" + ${liveChildCount} nested item${liveChildCount === 1 ? "" : "s"}`
          : `Deleted "${target.title}"`,
      );
    }

    try {
      // Delete all blocks inside removed containers & external links first
      await Promise.all(
        [...ownedAllBlocks, ...extraBlocksToDelete].map((blk) =>
          client()
            .deleteBlock(ws.id, blk.container_id, blk.id)
            .catch(() => undefined),
        ),
      );
      // Delete all descendant nodes deepest-first, then the container itself
      const orderedIds = Array.from(toRemove).sort(
        (a, b) => (depthById.get(b) ?? 0) - (depthById.get(a) ?? 0),
      );
      for (const nid of orderedIds) {
        await client()
          .deleteNode(ws.id, nid)
          .catch(() => undefined);
      }
    } catch (e) {
      setRawNodes(prevRaw);
      setAllBlocks(prevBlocks);
      setTabs(prevTabs);
      setActiveTabId(prevActiveTab);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <Show
      when={intakeFormId() === null}
      fallback={
        <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading form...</span></div>}>
          <IntakeFormView
            automation={automations().find((a) => a.id === intakeFormId()) ?? null}
            workspaceName={workspace()?.name ?? "Trackr"}
            onSubmit={(auto, inputs) => runAutomationNow(auto, inputs)}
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
        onToggleExpanded={(id) => setExpanded({ ...expanded(), [id]: !expanded()[id] })}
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
          if (parentId !== null) setExpanded({ ...expanded(), [parentId]: true });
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
                pinnedNodes={pinnedIds()
                  .map((id) => nodesById().get(id))
                  .filter((n): n is TrackrNode => Boolean(n && !isTemplateNode(n)))}
                recentNodes={recentIds()
                  .map((id) => nodesById().get(id))
                  .filter((n): n is TrackrNode => Boolean(n && !isTemplateNode(n)))}
                rootContainers={rootContainers()}
                nodeIconOf={nodeIconOf}
                onOpenNode={(n, inNewTab) => {
                  if (inNewTab) openNodeInNewTab(n);
                  else openNode(n);
                }}
                onOpenQuickOpen={() => setPaletteMode("open")}
                onOpenQuickCapture={() => setQuickCaptureOpen(true)}
                onNewPage={() => void instantCreateDoc()}
                onNewContainer={() => {
                  setModalError("");
                  setContainerModal({
                    parentId: null,
                    parentLabel: workspace()?.name ?? "Workspace",
                  });
                }}
                onOpenDailyNote={() => void openDailyNote()}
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
                          container={displayedNode()}
                          workspaceId={workspace()?.id ?? 1}
                          apiBaseUrl={activeUrl()}
                          section={settingsSection()}
                          onChangeSection={setSettingsSection}
                          onBackToContainer={() => setNodeSettingsId(null)}
                          onNotify={showToast}
                          canvasBlocks={canvasBlocksForNode(displayedNode().id)}
                          allBlocks={allBlocks()}
                          allNodes={nodes()}
                          templates={templates()}
                          models={modelsForScope(displayedNode().id)}
                          formsByModel={formsForScope(displayedNode().id)}
                          onRenameContainer={async (nextTitle) => {
                            await handleQuickRename(displayedNode(), nextTitle);
                          }}
                          onToggleFullWidth={(fw) => {
                            void handleQuickPropChange(displayedNode(), "full_width", fw);
                          }}
                          onMoveContainer={() => {
                            setMoveParentTarget({ kind: "container", node: displayedNode() });
                          }}
                          onSaveLayoutTemplate={async (name) => {
                            const target = displayedNode();
                            if (target.kind === "container") {
                              await saveCurrentContainerAsTemplate(name);
                            } else {
                              await handleSavePageAsTemplate(target);
                            }
                          }}
                          onDeleteLayoutTemplate={async (tpl) => {
                            await deleteTemplate(tpl);
                          }}
                          onExportBlueprint={() => openBlueprint()}
                          onDeleteContainer={async () => {
                            const target = displayedNode();
                            setNodeSettingsId(null);
                            await handleDeletePageNode(target);
                          }}
                          onNewModel={() => {
                            setModalError("");
                            setModelModal({ open: true, initial: null, scopeNode: displayedNode() });
                          }}
                          onEditModel={(m) => {
                            const target = displayedNode();
                            const sc =
                              m.scope_node_id != null
                                ? (nodesById().get(m.scope_node_id) ?? target)
                                : target;
                            setModalError("");
                            setModelModal({ open: true, initial: m, scopeNode: sc });
                          }}
                          onBrowseModel={(mName) => {
                            setNodeSettingsId(null);
                            setOpenNodeId(null);
                            setBrowseBaseModel(mName);
                            setContainerTab("base");
                          }}
                          onDeleteModel={handleDeleteModel}
                          inputs={containerInputs()}
                          onSaveInput={saveContainerInput}
                          onDeleteInput={deleteContainerInput}
                          onRunInputSubmission={runInputSubmission}
                          onBulkImport={handleBulkImport}
                          outputs={containerOutputs()}
                          onSaveOutput={saveContainerOutput}
                          onDeleteOutput={deleteContainerOutput}
                          onTestOutput={(out) =>
                            fireOutputWebhook(out, displayedNode().title)
                          }
                          automations={automations()}
                          runLogs={autoRunLogs()}
                          onNewAutomation={() => setAutoModal({ open: true, initial: null })}
                          onEditAutomation={(a) => setAutoModal({ open: true, initial: a })}
                          onRunAutomation={(a) => triggerAutomationById(a.id)}
                          onOpenIntakeForm={openIntakeForm}
                          onToggleAutomation={(a) =>
                            void saveAutomation(
                              {
                                name: a.name,
                                description: a.description,
                                enabled: !a.enabled,
                                trigger: a.trigger,
                                inputs: a.inputs,
                                steps: a.steps,
                              },
                              a.id,
                            )
                          }
                          onDeleteAutomation={(a) => void deleteAutomation(a)}
                          onOpenNode={(n) => {
                            setNodeSettingsId(null);
                            openNode(n);
                          }}
                          integrations={containerIntegrations()}
                          onSaveIntegration={saveContainerIntegration}
                          onDeleteIntegration={deleteContainerIntegration}
                          onSyncIntegration={handleSyncIntegration}
                        />
                      </Loading>
                    }
                  >
                  <>
                    {/* Daily Note "Due Today" Live Strip */}
                    <Show
                      when={
                        displayedNode().title.trim() === todayIsoDate() &&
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
                      node={displayedNode()}
                      allNodes={nodes()}
                      availableModels={modelsForScope(displayedNode().id)}
                      formsByModel={formsForScope(displayedNode().id)}
                      collectionFields={collectionFieldsForNode(displayedNode())}
                      pageTemplates={pageTemplates()}
                      defaultFullWidth={collectionDefaultFullWidthForNode(displayedNode())}
                      paneActive={splitTabId() ? activePane() === "primary" : true}
                      siblingNodes={siblingsForNode(displayedNode())}
                      onSelectSibling={(next) => openNode(next)}
                      onChangeDisplayMode={(m) => {
                        const target = displayedNode();
                        if (target.kind === "container") return;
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
                        if (target.kind === "container") {
                          if (parent) openNode(parent);
                          return;
                        }
                        if (parent && parent.kind !== "container") {
                          setOpenNodeId(parent.id);
                        } else {
                          setOpenNodeId(null);
                        }
                      }}
                      onOpenNode={openNode}
                      onOpenNodeNewTab={openNodeInNewTab}
                      onOpenWikilink={(t, inNewTab) => void openWikilink(t, inNewTab)}
                      onClickTag={openTagSearch}
                      scrollToHeading={
                        pendingHeadingTarget()?.nodeId === displayedNode().id
                          ? pendingHeadingTarget()!.heading
                          : null
                      }
                      vimMode={vimMode()}
                      onEditModel={(mName) =>
                        openModelEditorByName(mName, false, displayedNode().id)
                      }
                      onUpdateModels={(n, nextModels) => void handleUpdateNodeModels(n, nextModels)}
                      onUpdateTitle={(n, t) => void handleQuickRename(n, t)}
                      onUpdateBody={(n, b) => void handleQuickBodyChange(n, b)}
                      onUpdateProp={(n, k, v) => void handleQuickPropChange(n, k, v)}
                      onSaveAsTemplate={(n) => void handleSavePageAsTemplate(n)}
                      templateContextLabel={templateContextLabelForNode(displayedNode())}
                      isDefaultTemplate={isTemplateNodeDefault(displayedNode())}
                      onToggleDefaultTemplate={(n) => void handleToggleDefaultTemplateNode(n)}
                      onUseTemplate={(n) => void handleUseTemplateNode(n)}
                      isPinned={isPinned(displayedNode().id)}
                      onTogglePin={(n) => togglePin(n.id, n.title)}
                      onSwitchToLayout={(n) => void handleSwitchSurface(n, "grid")}
                      onOpenNodeSettings={(n) => {
                        setSettingsSection("models");
                        setNodeSettingsId(n.id);
                      }}
                      nodeWorkflowCount={workflowCountForNode(displayedNode().id)}
                      onPromoteChecklistLine={(n, txt, idx) =>
                        void handlePromoteChecklistLine(n, txt, idx)
                      }
                      onAddCollectionProperty={
                        owningCollectionsForNode(displayedNode()).length > 0
                          ? handleAddCollectionPropertyFromPage
                          : undefined
                      }
                      collectionBadgeLabel={collectionBadgeLabelForNode(displayedNode())}
                      onMoveToCollection={(n) => setMoveNodeTarget(n)}
                      blobBaseUrl={activeUrl()}
                      onUploadFile={handleUploadFile}
                      onListAttachments={handleListAttachments}
                      onDeleteAttachment={handleDeleteAttachment}
                      docBlocks={docBlocksForNode(displayedNode().id)}
                      allBlocks={allBlocks()}
                      expandedDocBlockId={activeTab()?.expandedBlockId ?? null}
                      onExpandDocBlock={(blk) =>
                        patchActiveTab({ expandedBlockId: blk ? blk.id : null })
                      }
                      onAddDocCollection={handleAddDocCollection}
                      onAddDocContainer={handleAddDocContainer}
                      onAddDocNode={handleAddDocNode}
                      onCreateSubPage={handleCreateSubPageInNode}
                      onAddDocColumns={handleAddDocColumns}
                      onAddDocSection={handleAddDocSection}
                      onAddDocButton={handleAddDocButton}
                      onAddDocCanvas={handleAddDocCanvas}
                      onRunButtonBlock={handleRunButtonBlock}
                      onCommitBlock={(b) => void commitBlock(b)}
                      onEditBlock={(b) => setEditBlockModal(b)}
                      onMoveBlock={(b) => setMoveParentTarget({ kind: "block", block: b })}
                      onDeleteBlock={(id) => void handleDeleteBlock(id)}
                      onQuickCreateItem={handleQuickCreate}
                      onDeleteItem={(n) => void handleDeletePageNode(n)}
                      onDuplicateItem={(n) => void handleDuplicateNode(n)}
                      onUpsertCollectionField={(b, spec, prevName, choiceRenames) =>
                        void upsertCollectionField(b, spec, prevName, choiceRenames)
                      }
                      onRenameExtraField={(b, oldN, newN) =>
                        void renameExtraFieldOnBlock(b, oldN, newN)
                      }
                      onDeleteExtraField={(b, fn) => void deleteExtraFieldOnBlock(b, fn)}
                      onCreateItemFromTemplate={(b, tpl) => void handleCreateItemFromTemplate(b, tpl)}
                      onNewCollectionTemplate={(b) => void handleNewCollectionTemplate(b)}
                      onEditCollectionTemplate={(b, tpl) => void handleEditCollectionTemplate(b, tpl)}
                      onDeleteCollectionTemplate={(b, tpl) => void handleDeleteCollectionTemplate(b, tpl)}
                      onSaveCollectionTemplates={(b, list) => void handleSaveCollectionTemplates(b, list)}
                      onDropNodesToCollectionBlock={(ids, blk) =>
                        void handleDropNodesToCollectionBlock(ids, blk)
                      }
                      onDropNodesToContainer={(ids, cid) =>
                        void handleDropNodesToContainer(ids, cid)
                      }
                      onDropNodesToHostPage={(ids, host) => handleDropNodesToHostPage(ids, host)}
                      onOpenCreateModal={(opts) => {
                        setModalError("");
                        setCreateModal(opts);
                      }}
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
                    container={displayedNode()}
                    defaultFullWidth={collectionDefaultFullWidthForNode(displayedNode())}
                    blocks={canvasBlocksForNode(displayedNode().id)}
                    allBlocks={allBlocks()}
                    allNodes={nodes()}
                    formsByModel={formsForScope(displayedNode().id)}
                    collectionFields={collectionFieldsForNode(displayedNode())}
                    onAddCollectionProperty={
                      owningCollectionsForNode(displayedNode()).length > 0
                        ? handleAddCollectionPropertyFromPage
                        : undefined
                    }
                    onSaveContainerBody={(nextBody) =>
                      void handleQuickBodyChange(displayedNode(), nextBody)
                    }
                    onSwitchToPage={() => void handleSwitchSurface(displayedNode(), "doc")}
                    onSaveAsTemplate={() => void handleSavePageAsTemplate(displayedNode())}
                    templateContextLabel={templateContextLabelForNode(displayedNode())}
                    isDefaultTemplate={isTemplateNodeDefault(displayedNode())}
                    onToggleDefaultTemplate={() =>
                      void handleToggleDefaultTemplateNode(displayedNode())
                    }
                    onUseTemplate={() => void handleUseTemplateNode(displayedNode())}
                    onDoneTemplate={() => {
                      const target = displayedNode();
                      if (openNodeId() === target.id) {
                        setOpenNodeId(null);
                      } else if (target.parent_id !== null) {
                        const parent = nodesById().get(target.parent_id);
                        if (parent) openNode(parent);
                      }
                    }}
                    editMode={editLayout()}
                    vimMode={vimMode()}
                    paneActive={splitTabId() ? activePane() === "primary" : true}
                    expandedBlockId={expandedBlockId()}
                    onExpandBlock={(id) => setExpandedBlockId(id)}
                    onOpenNode={openNode}
                    onOpenCollectionNode={openNodeFromCollection}
                    onOpenNodeNewTab={openNodeInNewTab}
                    onOpenDocTile={(blk, inNewTab) => void openDocTileAsPage(blk, inNewTab)}
                    onQuickNewDoc={(secId) => void instantCreateDoc(undefined, secId)}
                    onQuickNewCanvas={(secId) => void instantCreateCanvasDiagram(undefined, secId)}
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
                    onToggleEditMode={() => setEditLayout(!editLayout())}
                    isPinned={pinnedIds().includes(displayedNode().id)}
                    onTogglePin={() => togglePin(displayedNode().id, displayedNode().title)}
                    onOpenBlockNewTab={(blk) =>
                      openInNewTab({
                        containerId: blk.container_id,
                        containerTab: "layout",
                        expandedBlockId: blk.id,
                      })
                    }
                    onMaterializeAutoBase={(nextViews, nextActiveId) =>
                      void handleMaterializeAutoBase(nextViews, nextActiveId)
                    }
                    onOpenWikilink={(t, inNewTab) => void openWikilink(t, inNewTab)}
                    onSaveDocBlock={(b, body) => void handleSaveDocBlock(b, body)}
                    onCommitBlock={(b) => void commitBlock(b)}
                    onCommitBlocks={(bs, lbl) => void commitBlocks(bs, lbl)}
                    onEditBlock={(b) => setEditBlockModal(b)}
                    onDeleteBlock={(id) => void handleDeleteBlock(id)}
                    onAddBlockKind={(k, secId) => {
                      setAddBlockTargetSectionId(secId ?? null);
                      setAddBlockKind(k);
                    }}
                    onCreateFullPageDb={() => {
                      const host = displayedNode();
                      setModalError("");
                      setContainerModal({
                        parentId: host.id,
                        parentLabel: host.title,
                        initialKind: "database",
                      });
                    }}
                    onCreateChild={(opts) => {
                      const host = displayedNode();
                      setModalError("");
                      const targetParentId = opts.parentId ?? host.id;
                      const targetParent =
                        nodes().find((n) => n.id === targetParentId) ?? host;
                      if (opts.kind === "container") {
                        setContainerModal({
                          parentId: targetParent.id,
                          parentLabel: targetParent.title,
                        });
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
                        });
                      }
                    }}
                    onDeleteNode={(n) => void handleDeletePageNode(n)}
                    blobBaseUrl={activeUrl()}
                    onUploadFile={handleUploadFile}
                    onQuickCreate={handleQuickCreate}
                    onQuickRename={(n, t) => void handleQuickRename(n, t)}
                    onQuickPropChange={handleQuickPropChange}
                    onRunAutomation={triggerAutomationById}
                    onRunOutputById={(id) => void handleRunOutputById(id)}
                    onEditModel={(mName, autoAdd) =>
                      openModelEditorByName(mName, autoAdd, displayedNode().id)
                    }
                    onAddExtraField={addExtraFieldToBlock}
                    onUpsertCollectionField={(b, spec, prevName, choiceRenames) =>
                      void upsertCollectionField(b, spec, prevName, choiceRenames)
                    }
                    onRenameExtraField={(b, oldN, newN) => void renameExtraFieldOnBlock(b, oldN, newN)}
                    onDeleteExtraField={(b, fn) => void deleteExtraFieldOnBlock(b, fn)}
                    pageTemplates={pageTemplates()}
                    defaultPageTemplateId={defaultPageTemplateId()}
                    onSetDefaultPageTemplate={setDefaultPageTemplate}
                    onCreateDocFromTemplate={(tpl) => void handleCreateDocFromTemplate(tpl)}
                    onNewPageTemplate={() => void handleNewPageTemplate()}
                    onEditPageTemplate={(tpl) => void handleEditPageTemplate(tpl)}
                    onDeletePageTemplate={(tpl) => void handleDeletePageTemplate(tpl)}
                    onDuplicateNode={(n) => void handleDuplicateNode(n)}
                    onCopyNodes={handleCopyNodes}
                    onPasteNodes={handlePasteNodes}
                    copiedItemCount={itemClipboard()?.items.length ?? 0}
                    onMoveNode={(n, targetCid) => void handleMoveNode(n, targetCid)}
                    onMoveToCollection={(n) => setMoveNodeTarget(n)}
                    onOpenQuickCapture={() => setQuickCaptureOpen(true)}
                    onBulkDeleteNodes={(list) => void handleBulkDeleteNodes(list)}
                    onCreateItemFromTemplate={(b, tpl, extraProps) =>
                      void handleCreateItemFromTemplate(b, tpl, extraProps)
                    }
                    onNewCollectionTemplate={(b) => void handleNewCollectionTemplate(b)}
                    onEditCollectionTemplate={(b, tpl) => void handleEditCollectionTemplate(b, tpl)}
                    onDeleteCollectionTemplate={(b, tpl) => void handleDeleteCollectionTemplate(b, tpl)}
                    onSaveCollectionTemplates={(b, list) => void handleSaveCollectionTemplates(b, list)}
                    onQuickInsertBlock={(p, sid) => void handleQuickInsertBlock(p, sid)}
                    onPromoteCollectionToModel={(b) => void handlePromoteCollectionToModel(b)}
                    onMoveCollectionBlock={(b) => setMoveParentTarget({ kind: "block", block: b })}
                    onDropNodesToContainer={(ids, cid, opts) =>
                      void handleDropNodesToContainer(ids, cid, opts)
                    }
                    onDropNodesToCollectionBlock={(ids, blk) =>
                      void handleDropNodesToCollectionBlock(ids, blk)
                    }
                    onMoveContainerNode={(c) => setMoveParentTarget({ kind: "container", node: c })}
                    onOpenDailyNote={() => void openDailyNote()}
                    onSyncIntegrationById={handleSyncIntegrationById}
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
                            setGlobalBaseViews({
                              ...globalBaseViews(),
                              [browseBaseModel()]: { views: nextViews, activeId: nextActiveId },
                            })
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
                          onQuickCreate={(title, initialProps) =>
                            handleQuickCreate({
                              title,
                              kind: "item",
                              model: browseBaseModel(),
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

                {/* TAB 3: AUTOMATIONS (Triggers -> Inputs -> Actions -> Outputs) */}
                <Show when={containerTab() === "automations"}>
                  <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading automations...</span></div>}>
                  <AutomationsTab
                    automations={automations()}
                    runLogs={autoRunLogs()}
                    serverBaseUrl={activeUrl()}
                    workspaceId={workspace()?.id}
                    onNotify={showToast}
                    onOpenIntakeForm={openIntakeForm}
                    onCreateNew={() => setAutoModal({ open: true, initial: null })}
                    onEdit={(a) => setAutoModal({ open: true, initial: a })}
                    onRun={(a) => triggerAutomationById(a.id)}
                    onToggleEnabled={(a) =>
                      void saveAutomation(
                        {
                          name: a.name,
                          description: a.description,
                          enabled: !a.enabled,
                          trigger: a.trigger,
                          inputs: a.inputs,
                          steps: a.steps,
                        },
                        a.id,
                      )
                    }
                    onDelete={(a) => void deleteAutomation(a)}
                    onOpenNode={openNode}
                  />
                  </Loading>
                </Show>

                {/* TAB 4: CONTAINER SETTINGS HUB (General, Models, Inputs, Outputs, Automations, Integrations) */}
                <Show when={containerTab() === "settings"}>
                  <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading settings...</span></div>}>
                  <ContainerSettingsView
                    container={cur()}
                    workspaceId={workspace()?.id ?? 1}
                    apiBaseUrl={activeUrl()}
                    section={settingsSection()}
                    onChangeSection={setSettingsSection}
                    onBackToContainer={() => setContainerTab("layout")}
                    onNotify={showToast}
                    canvasBlocks={blocks()}
                    allBlocks={allBlocks()}
                    allNodes={nodes()}
                    templates={templates()}
                    models={modelsForScope(cur().id)}
                    formsByModel={formsForScope(cur().id)}
                    onRenameContainer={async (nextTitle) => {
                      const ws = workspace();
                      if (!ws) return;
                      const updated = await client().updateNode(ws.id, cur().id, {
                        title: nextTitle,
                      });
                      setNodes(nodes().map((n) => (n.id === updated.id ? updated : n)));
                      showToast(`Renamed to "${nextTitle}"`);
                    }}
                    onToggleFullWidth={(fw) => void handleQuickPropChange(cur(), "full_width", fw)}
                    onMoveContainer={() => setMoveParentTarget({ kind: "container", node: cur() })}
                    onSaveLayoutTemplate={async (name) => {
                      await saveCurrentContainerAsTemplate(name);
                    }}
                    onDeleteLayoutTemplate={async (tpl) => {
                      await deleteTemplate(tpl);
                    }}
                    onExportBlueprint={() => openBlueprint()}
                    onDeleteContainer={() => deleteContainer(cur())}
                    onNewModel={() => {
                      setModalError("");
                      setModelModal({ open: true, initial: null, scopeNode: cur() });
                    }}
                    onEditModel={(m) => {
                      setModalError("");
                      const sc =
                        m.scope_node_id != null
                          ? (nodesById().get(m.scope_node_id) ?? cur())
                          : cur();
                      setModelModal({ open: true, initial: m, scopeNode: sc });
                    }}
                    onBrowseModel={(mName) => {
                      setBrowseBaseModel(mName);
                      setContainerTab("base");
                    }}
                    onDeleteModel={handleDeleteModel}
                    inputs={containerInputs()}
                    onSaveInput={saveContainerInput}
                    onDeleteInput={deleteContainerInput}
                    onRunInputSubmission={runInputSubmission}
                    onBulkImport={handleBulkImport}
                    outputs={containerOutputs()}
                    onSaveOutput={saveContainerOutput}
                    onDeleteOutput={deleteContainerOutput}
                    onTestOutput={(out) => fireOutputWebhook(out, cur().title)}
                    automations={automations()}
                    runLogs={autoRunLogs()}
                    onNewAutomation={() => setAutoModal({ open: true, initial: null })}
                    onEditAutomation={(a) => setAutoModal({ open: true, initial: a })}
                    onRunAutomation={(a) => triggerAutomationById(a.id)}
                    onOpenIntakeForm={openIntakeForm}
                    onToggleAutomation={(a) =>
                      void saveAutomation(
                        {
                          name: a.name,
                          description: a.description,
                          enabled: !a.enabled,
                          trigger: a.trigger,
                          inputs: a.inputs,
                          steps: a.steps,
                        },
                        a.id,
                      )
                    }
                    onDeleteAutomation={(a) => void deleteAutomation(a)}
                    onOpenNode={openNode}
                    integrations={containerIntegrations()}
                    onSaveIntegration={saveContainerIntegration}
                    onDeleteIntegration={deleteContainerIntegration}
                    onSyncIntegration={handleSyncIntegration}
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
                          pinnedNodes={pinnedIds()
                            .map((id) => nodesById().get(id))
                            .filter((n): n is TrackrNode => Boolean(n && !isTemplateNode(n)))}
                          recentNodes={recentIds()
                            .map((id) => nodesById().get(id))
                            .filter((n): n is TrackrNode => Boolean(n && !isTemplateNode(n)))}
                          rootContainers={rootContainers()}
                          nodeIconOf={nodeIconOf}
                          onOpenQuickCapture={() => setQuickCaptureOpen(true)}
                          onOpenNode={(n, inNewTab) => {
                            if (inNewTab) {
                              openNodeInNewTab(n);
                              return;
                            }
                            if (isSidebarContainer(n)) {
                              setTabs(
                                tabs().map((t) =>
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
                                tabs().map((t) =>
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
                          onOpenQuickOpen={() => setPaletteMode("open")}
                          onNewPage={() => void instantCreateDoc()}
                          onNewContainer={() => {
                            setModalError("");
                            setContainerModal({
                              parentId: null,
                              parentLabel: workspace()?.name ?? "Workspace",
                            });
                          }}
                          onOpenDailyNote={() => void openDailyNote()}
                          onOpenGraph={() =>
                            setTabs(
                              tabs().map((t) =>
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
                            container={sDisplayedNode()!}
                            workspaceId={workspace()?.id ?? 1}
                            apiBaseUrl={activeUrl()}
                            section={settingsSection()}
                            onChangeSection={setSettingsSection}
                            onBackToContainer={() =>
                              patchTabById(sTab().id, { containerTab: "layout" })
                            }
                            onNotify={showToast}
                            canvasBlocks={canvasBlocksForNode(sDisplayedNode()!.id)}
                            allBlocks={allBlocks()}
                            allNodes={nodes()}
                            templates={templates()}
                            models={modelsForScope(sDisplayedNode()!.id)}
                            formsByModel={formsForScope(sDisplayedNode()!.id)}
                            onRenameContainer={async (nextTitle) => {
                              await handleQuickRename(sDisplayedNode()!, nextTitle);
                            }}
                            onToggleFullWidth={(fw) => {
                              void handleQuickPropChange(sDisplayedNode()!, "full_width", fw);
                            }}
                            onMoveContainer={() => {
                              setMoveParentTarget({ kind: "container", node: sDisplayedNode()! });
                            }}
                            onSaveLayoutTemplate={async (name) => {
                              const target = sDisplayedNode()!;
                              if (target.kind === "container") {
                                await saveCurrentContainerAsTemplate(name);
                              } else {
                                await handleSavePageAsTemplate(target);
                              }
                            }}
                            onDeleteLayoutTemplate={async (tpl) => {
                              await deleteTemplate(tpl);
                            }}
                            onExportBlueprint={() => openBlueprint()}
                            onDeleteContainer={async () => {
                              const target = sDisplayedNode()!;
                              patchTabById(sTab().id, { containerTab: "layout" });
                              await handleDeletePageNode(target);
                            }}
                            onNewModel={() => {
                              setModalError("");
                              setModelModal({
                                open: true,
                                initial: null,
                                scopeNode: sDisplayedNode()!,
                              });
                            }}
                            onEditModel={(m) => {
                              const target = sDisplayedNode()!;
                              const sc =
                                m.scope_node_id != null
                                  ? (nodesById().get(m.scope_node_id) ?? target)
                                  : target;
                              setModalError("");
                              setModelModal({ open: true, initial: m, scopeNode: sc });
                            }}
                            onBrowseModel={(mName) => {
                              setBrowseBaseModel(mName);
                              setContainerTab("base");
                            }}
                            onDeleteModel={handleDeleteModel}
                            inputs={containerInputs()}
                            onSaveInput={saveContainerInput}
                            onDeleteInput={deleteContainerInput}
                            onRunInputSubmission={runInputSubmission}
                            onBulkImport={handleBulkImport}
                            outputs={containerOutputs()}
                            onSaveOutput={saveContainerOutput}
                            onDeleteOutput={deleteContainerOutput}
                            onTestOutput={(out) => fireOutputWebhook(out, sDisplayedNode()!.title)}
                            automations={automations()}
                            runLogs={autoRunLogs()}
                            onNewAutomation={() => setAutoModal({ open: true, initial: null })}
                            onEditAutomation={(a) => setAutoModal({ open: true, initial: a })}
                            onRunAutomation={(a) => triggerAutomationById(a.id)}
                            onOpenIntakeForm={openIntakeForm}
                            onToggleAutomation={(a) =>
                              void saveAutomation(
                                {
                                  name: a.name,
                                  description: a.description,
                                  enabled: !a.enabled,
                                  trigger: a.trigger,
                                  inputs: a.inputs,
                                  steps: a.steps,
                                },
                                a.id,
                              )
                            }
                            onDeleteAutomation={(a) => void deleteAutomation(a)}
                            onOpenNode={openNode}
                            integrations={containerIntegrations()}
                            onSaveIntegration={saveContainerIntegration}
                            onDeleteIntegration={deleteContainerIntegration}
                            onSyncIntegration={handleSyncIntegration}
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
                              container={sc()}
                              defaultFullWidth={collectionDefaultFullWidthForNode(sc())}
                              blocks={sBlocks()}
                              allBlocks={allBlocks()}
                              allNodes={nodes()}
                              formsByModel={formsForScope(sc().id)}
                              collectionFields={collectionFieldsForNode(sc())}
                              onAddCollectionProperty={
                                owningCollectionsForNode(sc()).length > 0
                                  ? handleAddCollectionPropertyFromPage
                                  : undefined
                              }
                              onSaveContainerBody={(nextBody) =>
                                void handleQuickBodyChange(sc(), nextBody)
                              }
                              onSwitchToPage={() => {
                                setActivePane("split");
                                void handleSwitchSurface(sc(), "doc");
                              }}
                              onSaveAsTemplate={() => void handleSavePageAsTemplate(sc())}
                              templateContextLabel={templateContextLabelForNode(sc())}
                              isDefaultTemplate={isTemplateNodeDefault(sc())}
                              onToggleDefaultTemplate={() =>
                                void handleToggleDefaultTemplateNode(sc())
                              }
                              onUseTemplate={() => void handleUseTemplateNode(sc())}
                              onDoneTemplate={() =>
                                patchTabById(sTab().id, { openNodeId: null })
                              }
                              onOpenContainerSettings={() => {
                                setActivePane("split");
                                setSettingsSection("general");
                                patchTabById(sTab().id, { containerTab: "settings" });
                              }}
                              onOpenLocalGraph={() => openGraphView(sc().id, { inSplit: true })}
                              onToggleEditMode={() => setEditLayout(!editLayout())}
                              isPinned={pinnedIds().includes(sc().id)}
                              onTogglePin={() => togglePin(sc().id, sc().title)}
                              editMode={editLayout()}
                              vimMode={vimMode()}
                              paneActive={activePane() === "split"}
                              expandedBlockId={sTab().expandedBlockId}
                              onExpandBlock={(id) =>
                                patchTabById(sTab().id, { expandedBlockId: id })
                              }
                              onOpenNode={(n) => {
                                if (isSidebarContainer(n)) {
                                  patchTabById(sTab().id, {
                                    containerId: n.id,
                                    containerTab: "layout",
                                    openNodeId: null,
                                    expandedBlockId: null,
                                  });
                                } else {
                                  patchTabById(sTab().id, {
                                    containerTab: "layout",
                                    openNodeId: n.id,
                                  });
                                }
                              }}
                              onOpenCollectionNode={(n) =>
                                patchTabById(sTab().id, {
                                  containerTab: "layout",
                                  openNodeId: n.id,
                                })
                              }
                              onOpenNodeNewTab={openNodeInNewTab}
                              onOpenBlockNewTab={openCollectionInNewTab}
                              onQuickNewDoc={(secId) => void instantCreateDoc(undefined, secId)}
                              onQuickNewCanvas={(secId) => void instantCreateCanvasDiagram(undefined, secId)}
                              onOpenDocTile={(blk, inNewTab) => void openDocTileAsPage(blk, inNewTab)}
                              onOpenWikilink={(t, inNewTab) => void openWikilink(t, inNewTab)}
                              onSaveDocBlock={(b, body) => void handleSaveDocBlock(b, body)}
                              onCommitBlock={(b) => void commitBlock(b)}
                              onCommitBlocks={(bs, lbl) => void commitBlocks(bs, lbl)}
                              onEditBlock={(b) => setEditBlockModal(b)}
                              onDeleteBlock={(id) => void handleDeleteBlock(id)}
                              onAddBlockKind={(k, secId) => {
                                setAddBlockTargetSectionId(secId ?? null);
                                setAddBlockKind(k);
                              }}
                              onCreateChild={(opts) => {
                                setModalError("");
                                const targetParentId = opts.parentId ?? sc().id;
                                const targetParent =
                                  nodes().find((n) => n.id === targetParentId) ?? sc();
                                if (opts.kind === "container") {
                                  setContainerModal({
                                    parentId: targetParent.id,
                                    parentLabel: targetParent.title,
                                  });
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
                                  });
                                }
                              }}
                              onQuickCreate={handleQuickCreate}
                              onQuickRename={(n, t) => void handleQuickRename(n, t)}
                              onQuickPropChange={handleQuickPropChange}
                              onDeleteNode={(n) => void handleDeletePageNode(n)}
                              onDuplicateNode={(n) => void handleDuplicateNode(n)}
                              blobBaseUrl={activeUrl()}
                              onUploadFile={handleUploadFile}
                              onCopyNodes={handleCopyNodes}
                              onPasteNodes={handlePasteNodes}
                              copiedItemCount={itemClipboard()?.items.length ?? 0}
                              onMoveNode={(n, targetCid) => void handleMoveNode(n, targetCid)}
                              onMoveToCollection={(n) => setMoveNodeTarget(n)}
                              onOpenQuickCapture={() => setQuickCaptureOpen(true)}
                              onBulkDeleteNodes={(ns) => void handleBulkDeleteNodes(ns)}
                              onRunAutomation={triggerAutomationById}
                              onRunOutputById={(id) => void handleRunOutputById(id)}
                              onMoveCollectionBlock={(b) =>
                                setMoveParentTarget({ kind: "block", block: b })
                              }
                              onDropNodesToContainer={(ids, cid, opts) =>
                                void handleDropNodesToContainer(ids, cid, opts)
                              }
                              onDropNodesToCollectionBlock={(ids, blk) =>
                                void handleDropNodesToCollectionBlock(ids, blk)
                              }
                              onMoveContainerNode={(c) =>
                                setMoveParentTarget({ kind: "container", node: c })
                              }
                            />
                          )}
                        </Show>
                      }
                    >
                      {(spn) => (
                        <NodePageView
                          node={spn()}
                          allNodes={nodes()}
                          availableModels={modelsForScope(spn().id)}
                          formsByModel={formsForScope(spn().id)}
                          collectionFields={collectionFieldsForNode(spn())}
                          pageTemplates={pageTemplates()}
                          defaultFullWidth={collectionDefaultFullWidthForNode(
                            spn(),
                            sTab().expandedBlockId ?? undefined,
                          )}
                          paneActive={activePane() === "split"}
                          siblingNodes={siblingsForNode(spn(), sTab().expandedBlockId ?? undefined)}
                          onSelectSibling={(next) =>
                            setTabs(
                              tabs().map((t) =>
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
                              parent && parent.kind !== "container" ? parent.id : null;
                            setTabs(
                              tabs().map((t) =>
                                t.id === sTab().id ? { ...t, openNodeId: nextId } : t,
                              ),
                            );
                          }}
                          onOpenNode={(n) => {
                            if (n.kind === "container") {
                              setTabs(
                                tabs().map((t) =>
                                  t.id === sTab().id
                                    ? { ...t, containerId: n.id, openNodeId: null }
                                    : t,
                                ),
                              );
                            } else {
                              setTabs(
                                tabs().map((t) =>
                                  t.id === sTab().id ? { ...t, openNodeId: n.id } : t,
                                ),
                              );
                            }
                          }}
                          onOpenNodeNewTab={openNodeInNewTab}
                          onOpenWikilink={(t, inNewTab) => void openWikilink(t, inNewTab)}
                          onClickTag={openTagSearch}
                          scrollToHeading={
                            pendingHeadingTarget()?.nodeId === spn().id
                              ? pendingHeadingTarget()!.heading
                              : null
                          }
                          vimMode={vimMode()}
                          onEditModel={(mName) => openModelEditorByName(mName, false, spn().id)}
                          onOpenNodeSettings={() => {
                            setActivePane("split");
                            setSettingsSection("general");
                            patchTabById(sTab().id, { containerTab: "settings" });
                          }}
                          onSwitchToLayout={(n) => {
                            setActivePane("split");
                            void handleSwitchSurface(n, "grid");
                          }}
                          isPinned={pinnedIds().includes(spn().id)}
                          onTogglePin={(n) => togglePin(n.id, n.title)}
                          nodeWorkflowCount={workflowCountForNode(spn().id)}
                          onUpdateModels={(n, nextModels) =>
                            void handleUpdateNodeModels(n, nextModels)
                          }
                          onUpdateTitle={(n, t) => void handleQuickRename(n, t)}
                          onUpdateBody={(n, b) => void handleQuickBodyChange(n, b)}
                          onUpdateProp={(n, k, v) => void handleQuickPropChange(n, k, v)}
                          onSaveAsTemplate={(n) => void handleSavePageAsTemplate(n)}
                          templateContextLabel={templateContextLabelForNode(spn())}
                          isDefaultTemplate={isTemplateNodeDefault(spn())}
                          onToggleDefaultTemplate={(n) =>
                            void handleToggleDefaultTemplateNode(n)
                          }
                          onUseTemplate={(n) => void handleUseTemplateNode(n)}
                          collectionBadgeLabel={collectionBadgeLabelForNode(spn())}
                          onMoveToCollection={(n) => setMoveNodeTarget(n)}
                          blobBaseUrl={activeUrl()}
                          onUploadFile={handleUploadFile}
                          onListAttachments={handleListAttachments}
                          onDeleteAttachment={handleDeleteAttachment}
                          docBlocks={docBlocksForNode(spn().id)}
                          allBlocks={allBlocks()}
                          expandedDocBlockId={sTab().expandedBlockId ?? null}
                          onExpandDocBlock={(blk) =>
                            setTabs(
                              tabs().map((t) =>
                                t.id === sTab().id
                                  ? { ...t, expandedBlockId: blk ? blk.id : null }
                                  : t,
                              ),
                            )
                          }
                          onAddDocCollection={handleAddDocCollection}
                          onAddDocContainer={handleAddDocContainer}
                          onAddDocNode={handleAddDocNode}
                          onCreateSubPage={handleCreateSubPageInNode}
                          onAddDocColumns={handleAddDocColumns}
                          onAddDocSection={handleAddDocSection}
                          onAddDocButton={handleAddDocButton}
                          onAddDocCanvas={handleAddDocCanvas}
                          onRunButtonBlock={handleRunButtonBlock}
                          onCommitBlock={(b) => void commitBlock(b)}
                          onEditBlock={(b) => setEditBlockModal(b)}
                          onMoveBlock={(b) => setMoveParentTarget({ kind: "block", block: b })}
                          onDeleteBlock={(id) => void handleDeleteBlock(id)}
                          onQuickCreateItem={handleQuickCreate}
                          onDeleteItem={(n) => void handleDeletePageNode(n)}
                          onDuplicateItem={(n) => void handleDuplicateNode(n)}
                          onUpsertCollectionField={(b, spec, prevName, choiceRenames) =>
                            void upsertCollectionField(b, spec, prevName, choiceRenames)
                          }
                          onRenameExtraField={(b, oldN, newN) =>
                            void renameExtraFieldOnBlock(b, oldN, newN)
                          }
                          onDeleteExtraField={(b, fn) => void deleteExtraFieldOnBlock(b, fn)}
                          onCreateItemFromTemplate={(b, tpl) => void handleCreateItemFromTemplate(b, tpl)}
                          onNewCollectionTemplate={(b) => void handleNewCollectionTemplate(b)}
                          onEditCollectionTemplate={(b, tpl) => void handleEditCollectionTemplate(b, tpl)}
                          onDeleteCollectionTemplate={(b, tpl) => void handleDeleteCollectionTemplate(b, tpl)}
                          onSaveCollectionTemplates={(b, list) => void handleSaveCollectionTemplates(b, list)}
                          onDropNodesToCollectionBlock={(ids, blk) =>
                            void handleDropNodesToCollectionBlock(ids, blk)
                          }
                          onDropNodesToContainer={(ids, cid) =>
                            void handleDropNodesToContainer(ids, cid)
                          }
                          onDropNodesToHostPage={(ids, host) =>
                            handleDropNodesToHostPage(ids, host)
                          }
                          onOpenCreateModal={(opts) => {
                            setModalError("");
                            setCreateModal(opts);
                          }}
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
              node={peekNode()!}
              allNodes={nodes()}
              availableModels={modelsForScope(peekNode()!.id)}
              formsByModel={formsForScope(peekNode()!.id)}
              collectionFields={collectionFieldsForNode(peekNode()!)}
              pageTemplates={pageTemplates()}
              displayMode={peekState()!.mode}
              defaultFullWidth={collectionDefaultFullWidthForNode(
                peekNode()!,
                peekState()!.sourceBlockId,
              )}
              onChangeDisplayMode={handleChangePeekMode}
              siblingNodes={siblingsForNode(peekNode()!, peekState()!.sourceBlockId)}
              onSelectSibling={(next) => {
                const ps = peekState();
                if (ps) setPeekState({ ...ps, nodeId: next.id });
              }}
              onBack={() => setPeekState(null)}
              onOpenNode={(n) => {
                setPeekState(null);
                openNode(n);
              }}
              onOpenNodeNewTab={openNodeInNewTab}
              onOpenWikilink={(t, inNewTab) => {
                if (!inNewTab) setPeekState(null);
                void openWikilink(t, inNewTab);
              }}
              onClickTag={openTagSearch}
              scrollToHeading={
                pendingHeadingTarget()?.nodeId === peekNode()!.id
                  ? pendingHeadingTarget()!.heading
                  : null
              }
              vimMode={vimMode()}
              onEditModel={(mName) => openModelEditorByName(mName, false, peekNode()?.id ?? null)}
              onOpenNodeSettings={(n) => {
                setPeekState(null);
                openNode(n);
                setSettingsSection("models");
                setNodeSettingsId(n.id);
              }}
              nodeWorkflowCount={workflowCountForNode(peekNode()!.id)}
              onUpdateModels={(n, nextModels) => void handleUpdateNodeModels(n, nextModels)}
              onUpdateTitle={(n, t) => void handleQuickRename(n, t)}
              onUpdateBody={(n, b) => void handleQuickBodyChange(n, b)}
              onUpdateProp={(n, k, v) => void handleQuickPropChange(n, k, v)}
              onSaveAsTemplate={(n) => void handleSavePageAsTemplate(n)}
              templateContextLabel={templateContextLabelForNode(peekNode()!)}
              isDefaultTemplate={isTemplateNodeDefault(peekNode()!)}
              onToggleDefaultTemplate={(n) => void handleToggleDefaultTemplateNode(n)}
              onUseTemplate={(n) => void handleUseTemplateNode(n)}
              isPinned={isPinned(peekNode()!.id)}
              onTogglePin={(n) => togglePin(n.id, n.title)}
              onPromoteChecklistLine={(n, txt, idx) =>
                void handlePromoteChecklistLine(n, txt, idx)
              }
              onAddCollectionProperty={
                owningCollectionsForNode(peekNode()!).length > 0
                  ? handleAddCollectionPropertyFromPage
                  : undefined
              }
              collectionBadgeLabel={collectionBadgeLabelForNode(peekNode()!)}
              onMoveToCollection={(n) => setMoveNodeTarget(n)}
              blobBaseUrl={activeUrl()}
              onUploadFile={handleUploadFile}
              onListAttachments={handleListAttachments}
              onDeleteAttachment={handleDeleteAttachment}
              docBlocks={docBlocksForNode(peekNode()!.id)}
              allBlocks={allBlocks()}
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
              onAddDocCollection={handleAddDocCollection}
              onAddDocContainer={handleAddDocContainer}
              onAddDocNode={handleAddDocNode}
              onCreateSubPage={handleCreateSubPageInNode}
              onAddDocColumns={handleAddDocColumns}
              onAddDocSection={handleAddDocSection}
              onAddDocButton={handleAddDocButton}
              onAddDocCanvas={handleAddDocCanvas}
              onRunButtonBlock={handleRunButtonBlock}
              onSwitchToLayout={(n) => {
                setPeekState(null);
                openNode(n);
                void handleSwitchSurface(n, "grid");
              }}
              onCommitBlock={(b) => void commitBlock(b)}
              onEditBlock={(b) => setEditBlockModal(b)}
              onMoveBlock={(b) => setMoveParentTarget({ kind: "block", block: b })}
              onDeleteBlock={(id) => void handleDeleteBlock(id)}
              onQuickCreateItem={handleQuickCreate}
              onDeleteItem={(n) => void handleDeletePageNode(n)}
              onDuplicateItem={(n) => void handleDuplicateNode(n)}
              onUpsertCollectionField={(b, spec, prevName, choiceRenames) =>
                void upsertCollectionField(b, spec, prevName, choiceRenames)
              }
              onRenameExtraField={(b, oldN, newN) =>
                void renameExtraFieldOnBlock(b, oldN, newN)
              }
              onDeleteExtraField={(b, fn) => void deleteExtraFieldOnBlock(b, fn)}
              onCreateItemFromTemplate={(b, tpl) => void handleCreateItemFromTemplate(b, tpl)}
              onNewCollectionTemplate={(b) => void handleNewCollectionTemplate(b)}
              onEditCollectionTemplate={(b, tpl) => void handleEditCollectionTemplate(b, tpl)}
              onDeleteCollectionTemplate={(b, tpl) => void handleDeleteCollectionTemplate(b, tpl)}
              onSaveCollectionTemplates={(b, list) => void handleSaveCollectionTemplates(b, list)}
              onDropNodesToCollectionBlock={(ids, blk) =>
                void handleDropNodesToCollectionBlock(ids, blk)
              }
              onDropNodesToContainer={(ids, cid) =>
                void handleDropNodesToContainer(ids, cid)
              }
              onDropNodesToHostPage={(ids, host) => handleDropNodesToHostPage(ids, host)}
              onOpenCreateModal={(opts) => {
                setModalError("");
                setCreateModal(opts);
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
            onSubmit={async (title, opts) => {
              const ws = workspace();
              if (!ws) return;
              setModalError("");
              try {
                const isDb = Boolean(opts?.isDatabase);
                const created = await client().createNode(ws.id, {
                  title,
                  kind: "container",
                  parent_id: cm().parentId,
                  view_mode: isDb ? "database" : "grid",
                });
                setNodes([...nodes(), created]);

                const addedBlocks: ContainerBlock[] = [];
                if (isDb) {
                  const chosenPreset = opts?.presetId
                    ? COLLECTION_PRESETS.find((p) => p.id === opts.presetId)
                    : undefined;
                  const starterViews =
                    chosenPreset?.views && chosenPreset.views.length > 0
                      ? chosenPreset.views
                      : [
                          {
                            id: "default",
                            name: "Table",
                            type: "table" as const,
                            filters: [],
                            sortField: "title",
                            sortDir: "asc" as const,
                          },
                        ];
                  const dbBlock = await client().upsertBlock(ws.id, created.id, {
                    kind: "collection",
                    config_dcf: encodeFlatDcf({
                      title,
                      scope: "local",
                      model: opts?.model ?? "",
                      models: opts?.model ?? "",
                      view: starterViews[0].type,
                      active_view: starterViews[0].id,
                      open_in: opts?.openIn ?? chosenPreset?.defaultOpenIn ?? "center",
                      views_json: JSON.stringify(starterViews),
                      fields_json:
                        chosenPreset && chosenPreset.fields.length > 0
                          ? JSON.stringify(chosenPreset.fields)
                          : "",
                      item_templates_json:
                        chosenPreset?.templates && chosenPreset.templates.length > 0
                          ? JSON.stringify(chosenPreset.templates)
                          : "",
                    }),
                    x: 0,
                    y: 0,
                    w: 12,
                    h: 8,
                  });
                  addedBlocks.push(dbBlock);
                } else if (opts?.templateId) {
                  await instantiateTemplateIntoContainer(created.id, opts.templateId);
                } else if (opts?.blueprintId) {
                  const bp = opts.blueprintId;
                  const newDocs: TrackrNode[] = [];
                  const makeNoteBlock = async (noteTitle: string, md: string, y: number) => {
                    const doc = await client().createNode(ws.id, {
                      title: noteTitle,
                      kind: "doc",
                      parent_id: created.id,
                      body_md: md,
                      models: [],
                      props: {},
                    });
                    newDocs.push(doc);
                    const blk = await client().upsertBlock(ws.id, created.id, {
                      kind: "doc",
                      x: 0,
                      y,
                      w: 12,
                      h: 4,
                      config_dcf: encodeFlatDcf({ title: noteTitle, node_id: String(doc.id) }),
                    });
                    addedBlocks.push(blk);
                  };
                  const makePresetColBlock = async (
                    presetKey: string,
                    colTitle: string,
                    y: number,
                    openInMode?: "center" | "side" | "full",
                  ) => {
                    const pr =
                      COLLECTION_PRESETS.find((p) => p.id === presetKey) ?? COLLECTION_PRESETS[1];
                    const views = pr.views ?? [];
                    const blk = await client().upsertBlock(ws.id, created.id, {
                      kind: "collection",
                      x: 0,
                      y,
                      w: 12,
                      h: 6,
                      config_dcf: encodeFlatDcf({
                        title: colTitle,
                        scope: "local",
                        view: views[0]?.type ?? "table",
                        active_view: views[0]?.id ?? "default",
                        open_in: openInMode ?? pr.defaultOpenIn ?? "center",
                        views_json: views.length > 0 ? JSON.stringify(views) : "",
                        fields_json: pr.fields.length > 0 ? JSON.stringify(pr.fields) : "",
                        item_templates_json:
                          pr.templates && pr.templates.length > 0
                            ? JSON.stringify(pr.templates)
                            : "",
                      }),
                    });
                    addedBlocks.push(blk);
                  };

                  if (bp === "project_hub") {
                    addedBlocks.push(
                      await client().upsertBlock(ws.id, created.id, {
                        kind: "button",
                        x: 0,
                        y: 0,
                        w: 4,
                        h: 1,
                        config_dcf: encodeFlatDcf({
                          label: "＋ New Task",
                          action: "create",
                          kind: "item",
                        }),
                      }),
                    );
                    await makePresetColBlock("tasks", "Tasks", 1, "center");
                    await makeNoteBlock(
                      "Project Brief",
                      "## Goals\n- [ ] Define milestones\n- [ ] Ship v1\n\n## Key Links & Notes\n",
                      7,
                    );
                  } else if (bp === "personal_hq") {
                    addedBlocks.push(
                      await client().upsertBlock(ws.id, created.id, {
                        kind: "button",
                        x: 0,
                        y: 0,
                        w: 4,
                        h: 1,
                        config_dcf: encodeFlatDcf({
                          label: "◷ Open Today's Note",
                          action: "daily",
                        }),
                      }),
                    );
                    await makeNoteBlock(
                      "Daily Focus",
                      "## Top 3 Today\n- [ ] \n- [ ] \n- [ ] \n",
                      1,
                    );
                    await makePresetColBlock("tasks", "Priorities", 5, "center");
                  } else if (bp === "wiki") {
                    await makeNoteBlock(
                      "Index & Overview",
                      "Welcome to your Wiki. Type `[[` to link entries or `/` to insert callouts, tables, and templates.\n",
                      0,
                    );
                    await makePresetColBlock("characters", "Entries", 4, "full");
                  } else if (bp === "crm_pipeline") {
                    addedBlocks.push(
                      await client().upsertBlock(ws.id, created.id, {
                        kind: "button",
                        x: 0,
                        y: 0,
                        w: 4,
                        h: 1,
                        config_dcf: encodeFlatDcf({
                          label: "＋ New Lead",
                          action: "create",
                          kind: "item",
                        }),
                      }),
                    );
                    await makePresetColBlock("crm", "Pipeline", 1, "side");
                    await makeNoteBlock(
                      "Outreach Playbook",
                      "## Follow-up Cadence\n- [ ] Day 1: Intro note\n- [ ] Day 4: Check-in\n",
                      7,
                    );
                  }
                  if (newDocs.length > 0) {
                    setNodes([...nodes(), ...newDocs]);
                  }
                }

                // If created inside a parent Space (like Home), also place it right on that Space's canvas!
                if (cm().parentId !== null) {
                  const parentNode = nodes().find((n) => n.id === cm().parentId);
                  if (parentNode && parentNode.view_mode !== "database") {
                    const parentBlocks = allBlocks().filter(
                      (b) => b.container_id === parentNode.id && isCanvasBlock(b),
                    );
                    const nextRowY = parentBlocks.reduce((acc, b) => Math.max(acc, b.y + 1), 0);
                    const linkBlock = await client().upsertBlock(ws.id, parentNode.id, {
                      kind: "container",
                      config_dcf: encodeFlatDcf({ title, container_id: String(created.id) }),
                      x: 0,
                      y: nextRowY,
                      w: 12,
                      h: 2,
                    });
                    addedBlocks.push(linkBlock);
                  }
                  setExpanded({ ...expanded(), [cm().parentId!]: true });
                }

                if (addedBlocks.length > 0) {
                  setAllBlocks([...allBlocks(), ...addedBlocks]);
                }
                setContainerModal(null);
                openContainer(created);
              } catch (e) {
                setModalError(e instanceof Error ? e.message : String(e));
              }
            }}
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
            onSubmit={async (data, opts) => {
              const ws = workspace();
              if (!ws) return;
              setModalError("");
              try {
                const tpl = data.template ?? null;
                const liveTplNode = tpl?.nodeId
                  ? nodes().find((n) => n.id === tpl.nodeId)
                  : undefined;
                const tplMetaProps: Record<string, PropValue> = {};
                if (tpl) {
                  const srcProps = liveTplNode ? liveTplNode.props : (tpl.props ?? {});
                  for (const key of [
                    "_surface",
                    "full_width",
                    "icon",
                    "page_view",
                    "source_format",
                  ]) {
                    if (srcProps[key] !== undefined) tplMetaProps[key] = srcProps[key];
                  }
                  if (tpl.icon && tplMetaProps.icon === undefined) {
                    tplMetaProps.icon = tpl.icon;
                  }
                }
                const finalProps: Record<string, PropValue> = {
                  ...tplMetaProps,
                  ...data.props,
                };
                delete finalProps._collection_template;
                delete finalProps._page_template;

                const finalModels = data.model
                  ? [data.model]
                  : liveTplNode && liveTplNode.models.length > 0
                    ? liveTplNode.models
                    : [];

                let created = await client().createNode(ws.id, {
                  title: data.title,
                  kind: data.kind,
                  parent_id: cm().parentId,
                  body_md: data.body_md,
                  models: finalModels,
                  props: finalProps,
                });

                let extraNodes: TrackrNode[] = [];
                if (liveTplNode) {
                  const cloned = await cloneNodeLayoutBlocks({
                    client: client(),
                    workspaceId: ws.id,
                    sourceNodeId: liveTplNode.id,
                    targetNodeId: created.id,
                    allBlocks: allBlocks(),
                    allNodes: nodes(),
                  });
                  if (cloned.createdBlocks.length > 0) {
                    setAllBlocks([...allBlocks(), ...cloned.createdBlocks]);
                  }
                  extraNodes = cloned.createdNodes;
                  if (cloned.blockIdMap.size > 0 && created.body_md) {
                    const remappedBody = remapEmbedMarkersInBody(
                      created.body_md,
                      cloned.blockIdMap,
                    );
                    if (remappedBody !== created.body_md) {
                      created = await client().updateNode(ws.id, created.id, {
                        body_md: remappedBody,
                      });
                    }
                  }
                }

                setNodes([...nodes(), created, ...extraNodes]);
                if (!opts?.keepOpen) setCreateModal(null);
                showToast(
                  tpl
                    ? `Created "${created.title}" from "${tpl.name}"`
                    : `Created "${created.title}"`,
                );
                fireReactiveTriggers("node.created", created);
              } catch (e) {
                setModalError(e instanceof Error ? e.message : String(e));
              }
            }}
          />
          );
        }}
      </Show>

      <Show when={addBlockKind()}>
        {(bk) => (
          <AddBlockModal
            initialKind={bk()}
            models={models()}
            subContainers={
              activeContainer()
                ? nodes().filter(
                    (n) => n.kind === "container" && n.parent_id === activeContainer()!.id,
                  )
                : []
            }
            allContainers={allContainers()}
            allCollections={workspaceCollections()}
            automations={automations()}
            outputs={containerOutputs()}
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
              (n) => n.kind === "container" && n.id !== activeContainerId(),
            )}
            allContainers={allContainers()}
            otherCollections={workspaceCollections(blk().id)}
            automations={automations()}
            outputs={containerOutputs()}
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
            onSave={async (name, schemaDcf, scopeNodeId) => {
              const ws = workspace();
              if (!ws) return;
              setModalError("");
              try {
                const prevInitial = mm().initial;
                const saved = await client().upsertModel(ws.id, name, schemaDcf, scopeNodeId);
                const oldName =
                  prevInitial && prevInitial.name !== saved.name ? prevInitial.name : null;
                const scopeChanged =
                  prevInitial &&
                  (prevInitial.scope_node_id ?? null) !== (saved.scope_node_id ?? null);

                let form: ModelForm | null = null;
                try {
                  form = await client().getModelForm(ws.id, saved.name, saved.scope_node_id);
                } catch {
                  // Older server binary without %20 URL decoding or scope query -> ignore
                }

                // If renamed, migrate nodes & blocks referencing the old model name and delete old model
                if (oldName) {
                  const affectedNodes = nodes().filter((n) => n.models.includes(oldName));
                  for (const n of affectedNodes) {
                    const nextModels = Array.from(
                      new Set(n.models.map((m) => (m === oldName ? saved.name : m))),
                    );
                    await client().updateNode(ws.id, n.id, { models: nextModels });
                  }
                  if (affectedNodes.length > 0) {
                    const byId = new Set(affectedNodes.map((n) => n.id));
                    setNodes(
                      nodes().map((n) =>
                        byId.has(n.id)
                          ? {
                              ...n,
                              models: Array.from(
                                new Set(n.models.map((m) => (m === oldName ? saved.name : m))),
                              ),
                            }
                          : n,
                      ),
                    );
                  }
                  const affectedBlocks = allBlocks().filter((b) => {
                    if (b.kind !== "collection" && b.kind !== "hoist" && b.kind !== "button") {
                      return false;
                    }
                    const cfg = parseFlatDcf(b.config_dcf);
                    return (
                      cfg.model === oldName ||
                      (cfg.models || "")
                        .split(",")
                        .map((s) => s.trim())
                        .includes(oldName)
                    );
                  });
                  for (const b of affectedBlocks) {
                    const cfg = parseFlatDcf(b.config_dcf);
                    if (cfg.model === oldName) cfg.model = saved.name;
                    if (cfg.models) {
                      cfg.models = cfg.models
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean)
                        .map((s) => (s === oldName ? saved.name : s))
                        .join(",");
                    }
                    await commitBlock({ ...b, config_dcf: encodeFlatDcf(cfg) }, false);
                  }
                }

                if ((oldName || scopeChanged) && prevInitial && prevInitial.id !== saved.id) {
                  await client()
                    .deleteModelById(ws.id, prevInitial.id)
                    .catch(() =>
                      client()
                        .deleteModel(ws.id, prevInitial.name, prevInitial.scope_node_id)
                        .catch(() => undefined),
                    );
                }

                const rest = models().filter(
                  (m) => m.id !== saved.id && (!prevInitial || m.id !== prevInitial.id),
                );
                setModels([...rest, saved].sort((a, b) => a.name.localeCompare(b.name)));
                const nextFormsById = { ...formsByModelId() };
                if (prevInitial && prevInitial.id !== saved.id) {
                  delete nextFormsById[prevInitial.id];
                }
                if (form) nextFormsById[saved.id] = form;
                setFormsByModelId(nextFormsById);
                setModelModal(null);
                showToast(
                  oldName
                    ? `Renamed model "${oldName}" → "${saved.name}"`
                    : `Saved model "${saved.name}"`,
                );
              } catch (e) {
                setModalError(e instanceof Error ? e.message : String(e));
              }
            }}
            onDelete={handleDeleteModel}
          />
        )}
      </Show>

      <Show when={autoModal()}>
        {(am) => (
          <Loading fallback={null}>
            <AutomationEditorModal
              initial={am().initial}
              models={models()}
              containers={allContainers()}
              templates={templates()}
              onClose={() => setAutoModal(null)}
              onSave={saveAutomation}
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
              onRun={async (inputs) => {
                await runAutomationNow(auto(), inputs);
              }}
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
              setNodes([...nodes(), created]);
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
          onNewAutomation={() => setAutoModal({ open: true, initial: null })}
          onAddBlockKind={(k) => {
            setContainerTab("layout");
            setAddBlockKind(k);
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
            return target && target.kind !== "container"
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
              setTabs([...tabs(), next]);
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
              setExpanded({ ...expanded(), [c.id]: true });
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
            const count = downloadMarkdownVaultZip(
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
            setRawNodes(prevRaw.filter((n) => !ids.has(n.id)));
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

      <Show when={runOutputModal()}>
        {(rm) => (
          <Loading fallback={null}>
            <RunOutputModal
              output={rm().output}
              container={rm().container}
              allNodes={nodes()}
              allBlocks={allBlocks()}
              onClose={() => setRunOutputModal(null)}
              onEditInStudio={() => {
                openContainer(rm().container);
                setSettingsSection("outputs");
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
          nodes={nodes()}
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
              setNodes([...nodes(), ...createdAll]);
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
