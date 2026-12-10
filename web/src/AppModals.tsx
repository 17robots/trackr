// Everything App draws over the workspace: the peek card, the modals and
// dialogs, the vim ex line, the toast, and the drop dock shown while dragging.

import { lazy, Loading, Show, type Accessor, type Setter } from "solid-js";
import {
  isCanvasBlock,
  parseFlatDcf,
  type CollectionItemTemplate,
  type ContainerBlock,
  type ContainerTemplate,
  type Model,
  type ModelForm,
  type PageTemplate,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type VaultConnection,
  type Workspace,
} from "./api";
import type { createAutomationActions } from "./app/automationActions";
import { exLine } from "./app/keyboard";
import type {
  AddBlockKind,
  AutoModalState,
  NewPageModalState,
  CreateModalState,
  HistoryEntry,
  ModelModalState,
  MoveParentTarget,
  PeekState,
} from "./app/modalState";
import type { createPageProps } from "./app/pageProps";
import { descendantIdSet, nodeIconOf, type NodesUpdate } from "./app/workspaceHelpers";
import type { Automation } from "./automations/model";
import type { PaletteMode } from "./CommandPalette";
import type { ContainerSettingsTab } from "./ContainerSettingsView";
import { activeNodeDrag, clearNodeDrag, readDraggedNodeIds } from "./dragTransfer";
import { exportWorkspaceZip } from "./exporting";
import { ConfirmModal } from "./modals/ConfirmModal";
import { PageContextMenu } from "./modals/PageContextMenu";
import type { NewPageChoice } from "./modals/NewPageModal";
import type { OpenDisplayMode } from "./NodePageView";
import { PagePeek, type PeekEditKey } from "./PagePeek";
import { isCanvasPageNode } from "./canvasDiagram";
import type { ReportOption } from "./AutomationsView";
import type { CaptureCollectionTarget, CaptureCreateKind } from "./paletteHelpers";
import { isCollectionPage, type PageView } from "./pageView";
import type { ContainerReportDef } from "./reports";
import {
  makeTabId,
  THEMES,
  type ContainerTab,
  type ScaleId,
  type ThemeId,
  type WorkspaceTab,
} from "./workspacePrefs";

const CommandPaletteModal = lazy(() => import("./CommandPalette"), {
  export: "CommandPaletteModal",
});
const GlobalSearchModal = lazy(() => import("./modals/GlobalSearchModal"), {
  export: "GlobalSearchModal",
});
const QuickCaptureModal = lazy(() => import("./QuickCaptureModal"), {
  export: "QuickCaptureModal",
});
const MovePageModal = lazy(() => import("./QuickCaptureModal"), {
  export: "MovePageModal",
});
const AutomationEditorModal = lazy(() => import("./AutomationsView"), {
  export: "AutomationEditorModal",
});
const RunAutomationModal = lazy(() => import("./AutomationsView"), {
  export: "RunAutomationModal",
});
const RunReportModal = lazy(() => import("./ReportBuilderModal"), { export: "RunReportModal" });
const ImportVaultModal = lazy(() => import("./modals/ImportVaultModal"), {
  export: "ImportVaultModal",
});
const MoveParentModal = lazy(() => import("./modals/MoveParentModal"), {
  export: "MoveParentModal",
});
const AddBlockModal = lazy(() => import("./modals/AddBlockModal"), { export: "AddBlockModal" });
const AppSettingsModal = lazy(() => import("./modals/AppSettingsModal"), {
  export: "AppSettingsModal",
});
const BlockSettingsModal = lazy(() => import("./modals/BlockSettingsModal"), {
  export: "BlockSettingsModal",
});
const BlueprintModal = lazy(() => import("./modals/BlueprintModal"), { export: "BlueprintModal" });
const NewPageModal = lazy(() => import("./modals/NewPageModal"), {
  export: "NewPageModal",
});
const CreateNodeModal = lazy(() => import("./modals/CreateNodeModal"), {
  export: "CreateNodeModal",
});
const ModelEditorModal = lazy(() => import("./modals/ModelEditorModal"), {
  export: "ModelEditorModal",
});
const ShortcutsModal = lazy(() => import("./modals/ShortcutsModal"), { export: "ShortcutsModal" });
const TrashModal = lazy(() => import("./modals/TrashModal"), { export: "TrashModal" });

export interface AppModalsCtx {
  peekState: Accessor<PeekState | null>;
  peekNode: () => TrackrNode | null;
  setPeekState: Setter<PeekState | null>;
  effectiveFullWidthForNode: (node: TrackrNode | null | undefined, sourceBlockId?: number) => boolean;
  sharedPageProps: ReturnType<typeof createPageProps>["sharedPageProps"];
  handleChangePeekMode: (nextMode: OpenDisplayMode) => void;
  setPendingPageEdit: (next: { nodeId: number; how: PeekEditKey } | null) => void;
  openNode: (n: TrackrNode) => void;
  openWikilink: (targetTitle: string, inNewTab?: boolean) => Promise<void>;
  setSettingsSection: Setter<ContainerSettingsTab>;
  setNodeSettingsId: Setter<number | null>;
  handleSwitchView: (node: TrackrNode, target: PageView) => Promise<void>;
  openGraphView: (focusNodeId: number | null, opts?: { inNewTab?: boolean; inSplit?: boolean; }) => void;
  handleDeletePageNode: (node: TrackrNode) => Promise<void>;
  newPageModal: Accessor<NewPageModalState | null>;
  models: Accessor<Model[]>;
  templates: Accessor<ContainerTemplate[]>;
  modalError: Accessor<string>;
  setNewPageModal: Setter<NewPageModalState | null>;
  submitNewPageModal: (cm: Accessor<NewPageModalState>, title: string, choice: NewPageChoice) => Promise<void>;
  createModal: Accessor<CreateModalState | null>;
  allBlocks: Accessor<ContainerBlock[]>;
  handleSetCollectionDefaultTemplate: (blockId: number, tplId: string | null) => Promise<void>;
  formsByModel: Accessor<Record<string, ModelForm>>;
  nodes: Accessor<TrackrNode[]>;
  setCreateModal: Setter<CreateModalState | null>;
  submitCreateNodeModal: (cm: Accessor<CreateModalState>, data: { title: string; kind: "doc" | "item"; model: string; props: Record<string, PropValue>; body_md: string; template?: CollectionItemTemplate | null; view?: PageView | null; }, opts?: { keepOpen?: boolean; } | undefined) => Promise<void>;
  addBlockKind: Accessor<AddBlockKind | null>;
  addBlockHostId: Accessor<number | null>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  activeLayoutHostNode: Accessor<TrackrNode | null>;
  treePages: Accessor<TrackrNode[]>;
  workspaceCollections: (excludeBlockId?: number) => { block: ContainerBlock; containerTitle: string; title: string; }[];
  automations: Accessor<Automation[]>;
  containerReports: Accessor<ContainerReportDef[]>;
  setAddBlockTargetSectionId: Setter<number | null>;
  setAddBlockKind: Setter<AddBlockKind | null>;
  handleAddBlock: (input: { kind: string; title: string; config_dcf: string; w: number; h: number; existingContainerId?: number; }) => Promise<void>;
  editBlockModal: Accessor<ContainerBlock | null>;
  currentPageId: () => number | null;
  setEditBlockModal: Setter<ContainerBlock | null>;
  commitBlock: (b: ContainerBlock, recordHistory?: boolean) => Promise<void>;
  modelModal: Accessor<ModelModalState | null>;
  settingsHostNode: Accessor<TrackrNode | null>;
  formsByModelId: Accessor<Record<number, ModelForm>>;
  setModelModal: Setter<ModelModalState | null>;
  saveModelModal: (mm: Accessor<ModelModalState>, name: string, schemaDcf: string, scopeNodeId: number | null) => Promise<void>;
  handleDeleteModel: (m: Model) => Promise<void>;
  autoModal: Accessor<AutoModalState | null>;
  automationContainers: Accessor<{ value: string; label: string; }[]>;
  automationCollections: Accessor<{ value: string; label: string; }[]>;
  autoActions: ReturnType<typeof createAutomationActions>;
  automationReports: Accessor<ReportOption[]>;
  automationPages: Accessor<{ value: string; label: string; }[]>;
  setAutoModal: Setter<AutoModalState | null>;
  rootPages: Accessor<TrackrNode[]>;
  showToast: (msg: string, canUndo?: boolean) => void;
  runAutoPrompt: Accessor<Automation | null>;
  setRunAutoPrompt: Setter<Automation | null>;
  globalSearchOpen: Accessor<boolean>;
  nonTemplateNodes: Accessor<TrackrNode[]>;
  workspace: Accessor<Workspace | null>;
  connected: Accessor<boolean>;
  client: () => TrackrClient;
  setGlobalSearchOpen: Setter<boolean>;
  setPendingHeadingTarget: Setter<{ nodeId: number; heading: string; } | null>;
  openNodeInNewTab: (n: TrackrNode) => void;
  paletteMode: Accessor<PaletteMode | null>;
  paletteInitialQuery: Accessor<string>;
  vimMode: Accessor<boolean>;
  toggleVimMode: () => void;
  focusedTab: () => WorkspaceTab | null;
  isLayoutSurface: (n: TrackrNode, sourceBlockId?: number) => boolean;
  toggleCurrentNodeSurface: () => void;
  openVaultHealthView: (opts?: { inNewTab?: boolean; inSplit?: boolean; }) => void;
  trashedNodes: Accessor<TrackrNode[]>;
  orphanedNodesList: Accessor<TrackrNode[]>;
  setTrashOpen: Setter<boolean>;
  confirmAndEmptyTrash: () => Promise<void>;
  navJumpBack: () => void;
  navJumpForward: () => void;
  recentIds: Accessor<number[]>;
  pinnedIds: Accessor<number[]>;
  tabs: Accessor<WorkspaceTab[]>;
  pageTemplates: () => PageTemplate[];
  currentPage: Accessor<TrackrNode | null>;
  editLayout: Accessor<boolean>;
  sidebarCollapsed: Accessor<boolean>;
  theme: Accessor<ThemeId>;
  scale: Accessor<ScaleId>;
  setPaletteOpen: (open: boolean) => void;
  openNodeInSplit: (n: TrackrNode, replaceCurrentSplit?: boolean) => void;
  openCollectionInCurrentTab: (blk: ContainerBlock) => void;
  openCollectionInNewTab: (blk: ContainerBlock) => void;
  openCollectionInSplit: (blk: ContainerBlock, replaceCurrentSplit?: boolean) => void;
  setModalError: Setter<string>;
  setBrowseBaseModel: (next: string) => void;
  setContainerTab: (next: ContainerTab) => void;
  triggerAutomationById: (id: number) => void;
  openIntakeForm: (a: Automation) => void;
  instantCreateDoc: (title?: string, sectionId?: number, host?: TrackrNode | null) => Promise<void>;
  instantCreateCanvasDiagram: (title?: string, sectionId?: number, host?: TrackrNode | null) => Promise<void>;
  instantCreateItem: (title?: string, host?: TrackrNode | null) => Promise<void>;
  setNodes: (next: NodesUpdate) => void;
  instantiateTemplateIntoContainer: (containerId: number, templateId: number) => Promise<void>;
  handleCreateDocFromTemplate: (tpl: PageTemplate, parent?: TrackrNode | null) => Promise<void>;
  saveCurrentContainerAsTemplate: (name: string, description?: string, source?: TrackrNode | null) => Promise<void>;
  openAutomationEditor: (initial: Automation | null, containerId?: number) => void;
  setStudioRequest: Setter<number | "new" | null>;
  openAddBlock: (kind: AddBlockKind, opts?: { hostId?: number; sectionId?: number | null; }) => void;
  setEditLayout: Setter<boolean>;
  setSidebarCollapsed: (next: boolean) => void;
  setShortcutsOpen: Setter<boolean>;
  setAppSettingsSection: Setter<"general" | "vaults">;
  setAppSettingsOpen: Setter<boolean>;
  openBlankTab: () => void;
  activeTab: () => WorkspaceTab | null;
  closeTab: (tabId: string) => void;
  canReopenClosedTab: () => boolean;
  handleReopenClosedTab: () => void;
  copyNodeDirectLink: (nodeId: number) => void;
  splitTabId: Accessor<string | null>;
  toggleActivePaneFocus: () => void;
  openBlueprint: () => Promise<void>;
  setImportModalSource: Setter<"notion" | "obsidian" | null>;
  selectTheme: (next: ThemeId) => void;
  selectScale: (next: ScaleId) => void;
  setQuickCaptureOpen: Setter<boolean>;
  openDailyNote: () => Promise<void>;
  toggleSplitView: (targetTabId?: string) => void;
  setMoveNodeTarget: Setter<TrackrNode | null>;
  quickCaptureOpen: Accessor<boolean>;
  allCollectionTargets: () => CaptureCollectionTarget[];
  expandedBlockId: () => number | null;
  handleSaveTemplateFromQuickCapture: (opts: { name: string; body_md: string; props: Record<string, PropValue>; collectionBlockId: number | null; openInEditor: boolean; }) => Promise<string | null>;
  handleQuickCaptureSubmit: (opts: { title: string; body_md: string; kind: "item" | "doc" | "container"; createKind?: CaptureCreateKind; containerId: number | null; collectionBlockId: number | null; props: Record<string, PropValue>; models?: string[]; templateId?: string | null; openAfter: boolean; }) => Promise<TrackrNode | null>;
  moveNodeTarget: Accessor<TrackrNode | null>;
  owningCollectionsForNode: (node: TrackrNode) => ContainerBlock[];
  handleAssignNodeToCollection: (node: TrackrNode, col: CaptureCollectionTarget) => Promise<void>;
  movePageUnder: (node: TrackrNode, target: TrackrNode | null) => Promise<void>;
  moveParentTarget: Accessor<MoveParentTarget | null>;
  rawNodes: Accessor<TrackrNode[]>;
  ownedLocalItemsForBlock: (block: ContainerBlock) => TrackrNode[];
  handleMoveCollectionBlock: (block: ContainerBlock, targetParentId: number) => Promise<void>;
  setMoveParentTarget: Setter<MoveParentTarget | null>;
  shortcutsOpen: Accessor<boolean>;
  pageMenu: Accessor<{ page: TrackrNode; left: number; top: number; } | null>;
  isPinned: (id: number) => boolean;
  setPageMenu: Setter<{ page: TrackrNode; left: number; top: number; } | null>;
  openInNewTab: (opts: { containerId: number; containerTab?: ContainerTab; expandedBlockId?: number | null; browseBaseModel?: string; graphFocusNodeId?: number | null; }) => void;
  setTabs: Setter<WorkspaceTab[]>;
  setSplitTabId: Setter<string | null>;
  togglePin: (id: number, label?: string) => void;
  setSidebarRenameId: Setter<number | null>;
  setSidebarRenameDraft: Setter<string>;
  setExpanded: Setter<Record<number, boolean>>;
  newChildPageOnScreen: () => void;
  stepTopLevelPage: (delta: 1 | -1) => void;
  toastMsg: Accessor<string>;
  toastCanUndo: Accessor<boolean>;
  undoStack: Accessor<HistoryEntry[]>;
  setToastMsg: Setter<string>;
  setToastCanUndo: Setter<boolean>;
  performUndo: () => Promise<void>;
  confirmDialog: Accessor<{ title: string; message: string; confirmLabel: string; danger?: boolean; resolve: (ok: boolean) => void; } | null>;
  setConfirmDialog: Setter<{ title: string; message: string; confirmLabel: string; danger?: boolean; resolve: (ok: boolean) => void; } | null>;
  appSettingsOpen: Accessor<boolean>;
  appSettingsSection: Accessor<"general" | "vaults">;
  vaults: Accessor<VaultConnection[]>;
  activeUrl: Accessor<string>;
  serverWorkspaces: Accessor<Workspace[]>;
  setVimModeEnabled: (next: boolean) => void;
  connectTo: (url: string, preferredWsId?: number, preferredContainerId?: number) => Promise<void>;
  renameVault: (url: string, nextLabel: string) => void;
  removeVault: (url: string) => void;
  addAndConnectVault: (rawLabel: string, rawUrl: string, closePopover?: boolean) => void;
  handleCreateWorkspace: (rawName: string) => Promise<void>;
  handleRenameWorkspace: (ws: Workspace, rawName: string) => Promise<void>;
  handleDeleteWorkspace: (ws: Workspace) => Promise<void>;
  importModalSource: Accessor<"notion" | "obsidian" | null>;
  setRawNodes: Setter<TrackrNode[]>;
  setAllBlocks: Setter<ContainerBlock[]>;
  trashOpen: Accessor<boolean>;
  emptyTrash: () => Promise<void>;
  restoreTrashedNode: (node: TrackrNode) => Promise<void>;
  permanentlyDeleteNode: (node: TrackrNode) => Promise<void>;
  pruneNodeIdsFromHistory: (removedIds: Set<number>) => void;
  setGlobalError: Setter<string>;
  runReportModal: Accessor<{ output: ContainerReportDef; container: TrackrNode; } | null>;
  formsForScope: (scopeNodeId: number | null) => Record<string, ModelForm>;
  setRunReportModal: Setter<{ output: ContainerReportDef; container: TrackrNode; } | null>;
  blueprintModal: Accessor<string | null>;
  setBlueprintModal: Setter<string | null>;
  extractDockHover: Accessor<string | null>;
  setExtractDockHover: Setter<string | null>;
  handleDropNodesToHostPage: (nodeIds: number[], hostNode: TrackrNode) => Promise<number[]>;
  handleDropNodesToContainer: (nodeIds: number[], targetContainerId: number, opts?: { sectionId?: number; }) => Promise<void>;
  handleDropNodesToUnfiled: (nodeIds: number[]) => Promise<void>;
}

export function AppModals(props: { ctx: AppModalsCtx }) {
  const {
    peekState, peekNode, setPeekState, effectiveFullWidthForNode, sharedPageProps,
    handleChangePeekMode, setPendingPageEdit, openNode, openWikilink, setSettingsSection, setNodeSettingsId,
    handleSwitchView, openGraphView, handleDeletePageNode, newPageModal,
    models, templates, modalError, setNewPageModal, submitNewPageModal, createModal, allBlocks,
    handleSetCollectionDefaultTemplate, formsByModel, nodes, setCreateModal, submitCreateNodeModal,
    addBlockKind, addBlockHostId, nodesById, activeLayoutHostNode, treePages,
    workspaceCollections, automations, containerReports, setAddBlockTargetSectionId,
    setAddBlockKind, handleAddBlock, editBlockModal, currentPageId, setEditBlockModal,
    commitBlock, modelModal, settingsHostNode, formsByModelId, setModelModal, saveModelModal,
    handleDeleteModel, autoModal, automationContainers, automationCollections, autoActions,
    automationReports, automationPages, setAutoModal, rootPages, showToast, runAutoPrompt,
    setRunAutoPrompt, globalSearchOpen, nonTemplateNodes, workspace, connected, client,
    setGlobalSearchOpen, setPendingHeadingTarget, openNodeInNewTab, paletteMode,
    paletteInitialQuery, vimMode, toggleVimMode, focusedTab, isLayoutSurface,
    toggleCurrentNodeSurface, openVaultHealthView, trashedNodes, orphanedNodesList, setTrashOpen,
    confirmAndEmptyTrash, navJumpBack, navJumpForward, recentIds, pinnedIds, tabs, pageTemplates,
    currentPage, editLayout, sidebarCollapsed, theme, scale, setPaletteOpen, openNodeInSplit,
    openCollectionInCurrentTab, openCollectionInNewTab, openCollectionInSplit, setModalError,
    setBrowseBaseModel, setContainerTab, triggerAutomationById, openIntakeForm, instantCreateDoc,
    instantCreateCanvasDiagram, instantCreateItem, setNodes,
    instantiateTemplateIntoContainer, handleCreateDocFromTemplate,
    saveCurrentContainerAsTemplate, openAutomationEditor, setStudioRequest, openAddBlock,
    setEditLayout, setSidebarCollapsed, setShortcutsOpen, setAppSettingsSection, setAppSettingsOpen,
    openBlankTab, activeTab, closeTab, canReopenClosedTab, handleReopenClosedTab,
    copyNodeDirectLink, splitTabId, toggleActivePaneFocus, openBlueprint, setImportModalSource,
    selectTheme, selectScale, setQuickCaptureOpen, openDailyNote, toggleSplitView,
    setMoveNodeTarget, quickCaptureOpen, allCollectionTargets, expandedBlockId,
    handleSaveTemplateFromQuickCapture, handleQuickCaptureSubmit, moveNodeTarget,
    owningCollectionsForNode, handleAssignNodeToCollection, movePageUnder,
    moveParentTarget, rawNodes, ownedLocalItemsForBlock,
    handleMoveCollectionBlock, setMoveParentTarget, shortcutsOpen, pageMenu, isPinned,
    setPageMenu, openInNewTab, setTabs, setSplitTabId, togglePin, setSidebarRenameId,
    setSidebarRenameDraft, setExpanded, newChildPageOnScreen, stepTopLevelPage, toastMsg, toastCanUndo, undoStack,
    setToastMsg, setToastCanUndo, performUndo, confirmDialog, setConfirmDialog, appSettingsOpen,
    appSettingsSection, vaults, activeUrl, serverWorkspaces, setVimModeEnabled, connectTo,
    renameVault, removeVault, addAndConnectVault, handleCreateWorkspace, handleRenameWorkspace,
    handleDeleteWorkspace, importModalSource, setRawNodes, setAllBlocks, trashOpen, emptyTrash,
    restoreTrashedNode, permanentlyDeleteNode, pruneNodeIdsFromHistory, setGlobalError,
    runReportModal, formsForScope, setRunReportModal, blueprintModal, setBlueprintModal,
    extractDockHover, setExtractDockHover, handleDropNodesToHostPage, handleDropNodesToContainer,
    handleDropNodesToUnfiled,
  } = props.ctx;

  // How the peeked page would show in full, which its preview follows.
  const peekView = (n: TrackrNode, sourceBlockId?: number): PageView => {
    if (isCanvasPageNode(n)) return "canvas";
    if (isCollectionPage(n)) return "collection";
    return isLayoutSurface(n, sourceBlockId) ? "layout" : "text";
  };

  // Every page a page can move under: not itself, its own child pages or a template.
  const moveTargetPages = (node: TrackrNode): TrackrNode[] => {
    const own = descendantIdSet(node.id, rawNodes());
    return nonTemplateNodes()
      .filter((n) => !own.has(n.id))
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
  };

  // Opens the in-place settings of the page this tab shows.
  function openCurrentPageSettings(section: ContainerSettingsTab) {
    const target = currentPage();
    if (!target) return;
    setContainerTab("layout");
    setSettingsSection(section);
    setNodeSettingsId(target.id);
  }

  return (
    <>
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
            <PagePeek
              {...sharedPageProps(
                () => peekNode()!,
                () => peekState()!.sourceBlockId,
                () => peekState()!.rowOrder,
              )}
              view={peekView(peekNode()!, peekState()!.sourceBlockId)}
              mode={peekState()!.mode}
              onChangeMode={handleChangePeekMode}
              onOpenFull={(edit) => {
                const target = peekNode();
                if (edit && target) setPendingPageEdit({ nodeId: target.id, how: edit });
                handleChangePeekMode("full");
              }}
              onClose={() => setPeekState(null)}
              onSelectSibling={(next) => {
                const ps = peekState();
                if (ps) setPeekState({ ...ps, nodeId: next.id });
              }}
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
              onChangeView={(n, v) => void handleSwitchView(n, v)}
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
      <Show when={newPageModal()}>
        {(cm) => (
          <NewPageModal
            parentLabel={cm().parentId === null ? null : cm().parentLabel}
            initialView={cm().initialView}
            initialTitle={cm().initialTitle}
            fromTemplate={cm().fromTemplate}
            models={models()}
            templates={templates()}
            pageTemplates={pageTemplates()}
            error={modalError()}
            onClose={() => setNewPageModal(null)}
            onSubmit={(title, choice) => submitNewPageModal(cm, title, choice)}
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
              return host ? treePages().filter((n) => n.parent_id === host.id) : [];
            })()}
            sourcePages={treePages()}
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
            docs={nonTemplateNodes().filter((n) => n.id !== blk().container_id)}
            sourcePages={treePages()}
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
                const saved = await autoActions.save(draft, existing, am().containerId ?? currentPageId() ?? rootPages()[0]?.id ?? 0);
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
            const target = ft ? (nodesById().get(ft.containerId) ?? null) : null;
            return target ? isLayoutSurface(target) : true;
          })()}
          onToggleSurfaceView={toggleCurrentNodeSurface}
          onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
          onOpenGraph={() => {
            const ft = focusedTab();
            const cur = ft ? ft.containerId : currentPageId();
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
            .map((t) => t.containerId)
            .filter((id) => id > 0)}
          nodes={nonTemplateNodes()}
          collections={workspaceCollections()}
          models={models()}
          automations={automations()}
          templates={templates()}
          pageTemplates={pageTemplates()}
          hasActiveContainer={currentPage() !== null}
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
          onGoToModels={() => openCurrentPageSettings("models")}
          onOpenAutomations={() => setContainerTab("automations")}
          onRunAutomation={(a) => triggerAutomationById(a.id)}
          onOpenIntakeForm={openIntakeForm}
          onInstantNewDoc={(title) => void instantCreateDoc(title)}
          onInstantNewCanvas={(title) => void instantCreateCanvasDiagram(title)}
          onNewLayoutPage={(title) => {
            setModalError("");
            const cur = currentPage();
            setNewPageModal({ parentId: cur?.id ?? null, parentLabel: cur?.title ?? "", initialView: "layout", initialTitle: title });
          }}
          onInstantNewItem={(title) => void instantCreateItem(title)}
          onNewChildPage={newChildPageOnScreen}
          onNewPage={() => {
            setModalError("");
            const cur = currentPage();
            setNewPageModal({ parentId: cur?.id ?? null, parentLabel: cur?.title ?? "" });
          }}
          onNewPageFromTemplate={() => {
            setModalError("");
            const cur = currentPage();
            setNewPageModal({ parentId: cur?.id ?? null, parentLabel: cur?.title ?? "", fromTemplate: true });
          }}
          onOpenPageSettings={currentPage() ? () => openCurrentPageSettings("general") : undefined}
          onStepTopLevelPage={stepTopLevelPage}
          onNewContainerFromTemplate={(tpl) => {
            const ws = workspace();
            if (!ws) return;
            void (async () => {
              const created = await client().createNode(ws.id, {
                title: tpl.name.replace(/\s*Template$/i, "").trim() || tpl.name,
                kind: "container",
                parent_id: currentPage()?.id ?? null,
              });
              setNodes((prev) => [...prev, created]);
              await instantiateTemplateIntoContainer(created.id, tpl.id);
              openNode(created);
              showToast(`Created "${created.title}" from template`);
            })();
          }}
          onCreateDocFromTemplate={(tpl) => void handleCreateDocFromTemplate(tpl, currentPage())}
          onSaveAsTemplate={() => {
            const cur = currentPage();
            if (cur) void saveCurrentContainerAsTemplate(`${cur.title} Template`);
          }}
          onNewModel={(initialName) => {
            setModalError("");
            setModelModal({ open: true, initial: null, initialName });
          }}
          onNewAutomation={() => openAutomationEditor(null)}
          onNewReport={() => {
            // A blank report in the Studio of this container's Reports section.
            if (!currentPage()) {
              showToast("Open a page first: reports belong to one");
              return;
            }
            setStudioRequest("new");
            openCurrentPageSettings("reports");
          }}
          onAddBlockKind={(k) => {
            setContainerTab("layout");
            // The page on screen takes the block; a canvas page has no text or grid for one.
            const cur = currentPage();
            openAddBlock(k, cur && !isCanvasPageNode(cur) ? { hostId: cur.id } : {});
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
            const nid = ft && ft.containerId > 0 ? ft.containerId : null;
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
            (peekNode() ?? currentPage())?.title
          }
          onMoveActiveNode={(() => {
            const target = peekNode() ?? currentPage();
            return target ? () => setMoveNodeTarget(target) : undefined;
          })()}
        />
        </Loading>
        )}
      </Show>

      <Show when={quickCaptureOpen()}>
        <Loading fallback={null}>
          <QuickCaptureModal
            containers={treePages()}
            nodes={nonTemplateNodes()}
            collections={allCollectionTargets()}
            pageTemplates={pageTemplates()}
            workspaceName={workspace()?.name}
            defaultContainerId={focusedTab()?.containerId ?? currentPageId()}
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
            <MovePageModal
              node={target()}
              pages={moveTargetPages(target())}
              collections={allCollectionTargets()}
              currentCollectionBlockIds={owningCollectionsForNode(target()).map((b) => b.id)}
              onClose={() => setMoveNodeTarget(null)}
              onSelectCollection={(col) => handleAssignNodeToCollection(target(), col)}
              onSelectPage={(page) => movePageUnder(target(), page)}
            />
          </Loading>
        )}
      </Show>

      <Show when={moveParentTarget()}>
        {(target) => {
          const info = () => {
            const t = target();
            const cfg = parseFlatDcf(t.block.config_dcf);
            const owned = ownedLocalItemsForBlock(t.block);
            const excluded = new Set<number>(owned.map((n) => n.id));
            return {
              subjectTitle: cfg.title || cfg.model || "Collection",
              subtitle:
                owned.length > 0
                  ? `${owned.length} ${owned.length === 1 ? "item" : "items"} will move with this collection.`
                  : "Move this collection block to any page or document.",
              currentParentId: t.block.container_id,
              excludedIds: excluded,
              onSelectParent: async (pid: number) => {
                await handleMoveCollectionBlock(t.block, pid);
              },
            };
          };
          return (
            <Loading fallback={null}>
              <MoveParentModal
                subjectTitle={info().subjectTitle}
                subtitle={info().subtitle}
                currentParentId={info().currentParentId}
                excludedIds={info().excludedIds}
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

      <Show when={pageMenu()}>
        {(pm) => (
          <PageContextMenu
            page={pm().page}
            left={pm().left}
            top={pm().top}
            pinned={isPinned(pm().page.id)}
            onOpenNewTab={(p) => {
              setPageMenu(null);
              openInNewTab({ containerId: p.id });
            }}
            onOpenSplitView={(p) => {
              setPageMenu(null);
              const id = makeTabId();
              const next: WorkspaceTab = {
                id,
                containerId: p.id,
                containerTab: "layout",
                expandedBlockId: null,
                openNodeId: null,
                browseBaseModel: "",
              };
              setTabs((prev) => [...prev, next]);
              setSplitTabId(id);
            }}
            onTogglePin={(p) => {
              setPageMenu(null);
              togglePin(p.id, p.title);
            }}
            onNewChildPage={(p) => {
              setPageMenu(null);
              setModalError("");
              setExpanded((prev) => ({ ...prev, [p.id]: true }));
              setNewPageModal({ parentId: p.id, parentLabel: p.title });
            }}
            onRename={(p) => {
              setPageMenu(null);
              setSidebarRenameId(p.id);
              setSidebarRenameDraft(p.title);
            }}
            onOpenSettings={(p) => {
              setPageMenu(null);
              openNode(p);
              setSettingsSection("general");
              setNodeSettingsId(p.id);
            }}
            onMove={(p) => {
              setPageMenu(null);
              setMoveNodeTarget(p);
            }}
            onDelete={(p) => {
              setPageMenu(null);
              void handleDeletePageNode(p);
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
              currentContainer={currentPage() ?? null}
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
                  if (target) openNode(target);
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
                `Permanently deleted ${list.length} unlinked page${list.length === 1 ? "" : "s"}`,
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
                openNode(rm().container);
                setSettingsSection("reports");
                setNodeSettingsId(rm().container.id);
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
            const cur = currentPage();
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
            {/* A text page takes the rows into its text; a layout page as its own pages. */}
            <Show when={currentPage() && !isLayoutSurface(currentPage()!) ? currentPage() : null}>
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
            <Show when={currentPage() && isLayoutSurface(currentPage()!) ? currentPage() : null}>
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
    </>
  );
}
