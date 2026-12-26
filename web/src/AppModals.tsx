// Everything App draws over the workspace: the peek card, the modals and
// dialogs, the vim ex line, the toast, and the drop dock shown while dragging.

import { createEffect, createSignal, lazy, Loading, onCleanup, Show, type Accessor, type Setter } from "solid-js";
import {
  descendantIdSet,
  isBackingList,
  isCanvasBlock,
  isSidebarHidden,
  isTemplateNode,
  parseFlatDcf,
  type CollectionFieldSpec,
  type PageTemplate,
  type PageBlock,
  type Attachment,
  type Model,
  type ModelForm,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type TrashedBlock,
  type VaultConnection,
  type Workspace,
  type MatchPreview,
} from "./api";
import { canEdit } from "./app/access";
import type { createAutomationActions } from "./app/automationActions";
import type { SavedSearch } from "./app/workspaceSettings";
import { exLine } from "./app/keyboard";
import type {
  AddBlockKind,
  AddBlockScope,
  AutoModalState,
  NewPageModalState,
  CreateModalState,
  HistoryEntry,
  ModelModalState,
  MoveParentTarget,
  PeekState,
} from "./app/modalState";
import type { createPageProps } from "./app/pageProps";
import { nodeIconOf, type NodesUpdate } from "./app/workspaceHelpers";
import type { Automation } from "./automations/model";
import type { PaletteMode } from "./CommandPalette";
import type { PageSettingsTab } from "./PageSettingsView";
import { activeNodeDrag, clearNodeDrag, readDraggedNodeIds } from "./dragTransfer";
import { backdropCloser, useDialogA11y } from "./modals/backdropCloser";
import { ConfirmModal } from "./modals/ConfirmModal";
import type { NewPageChoice } from "./modals/NewPageModal";
import { BUILTIN_TEMPLATES, templatesInContext } from "./api";
import type { OpenDisplayMode } from "./NodePageView";
import type { PeekEditKey } from "./PagePeek";
import { isCanvasPageNode } from "./canvasDiagram";
import { dispatchPaneEditorCommand, type EditorCommand } from "./editor/editorCommands";
import { formatPageMarkdownForCopy } from "./editor/editorHelpers";
import { checkMergeSourceSafety, type ExtractPlan } from "./editor/noteComposer";
import { parseWikilinkRef } from "./markdownHelpers";
import {
  applyTemplatePromptValues,
  insertableTemplatesForNode,
  OPEN_INSERT_TEMPLATE_EVENT,
  planTemplateFieldMerge,
  type OpenInsertTemplateDetail,
} from "./editor/templateInsert";
import { hotkeyHint } from "./hotkeys";
import type { InsertTemplateModalState } from "./modals/InsertTemplateModal";
import type { NoteComposerState } from "./modals/NoteComposerModal";
import { pageModelFields } from "./PagePropertiesPanel";
import { extractVaultOpenTasks, extractVaultUnresolvedLinks } from "./vaultGraph";
import type { ReportOption } from "./AutomationsView";
import type { CaptureCollectionTarget } from "./paletteHelpers";
import { isCollectionPage, type PageView } from "./pageView";
import type { ReportDef } from "./reports";
import {
  THEMES,
  type ContainerTab,
  type ScaleId,
  type ThemeId,
  type WorkspaceTab,
} from "./workspacePrefs";

const PageContextMenu = lazy(() => import("./modals/PageContextMenu"), {
  export: "PageContextMenu",
});
const PagePeek = lazy(() => import("./PagePeek"), {
  export: "PagePeek",
});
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
const ActivityFeedModal = lazy(() => import("./modals/ActivityFeedModal"), {
  export: "ActivityFeedModal",
});
const NoteComposerModal = lazy(() => import("./modals/NoteComposerModal"), {
  export: "NoteComposerModal",
});
const InsertTemplateModal = lazy(() => import("./modals/InsertTemplateModal"), {
  export: "InsertTemplateModal",
});
const OpenTasksModal = lazy(() => import("./modals/OpenTasksModal"), {
  export: "OpenTasksModal",
});
const UnresolvedLinksModal = lazy(() => import("./modals/UnresolvedLinksModal"), {
  export: "UnresolvedLinksModal",
});
const MoveParentModal = lazy(() => import("./modals/MoveParentModal"), {
  export: "MoveParentModal",
});
const AddBlockModal = lazy(() => import("./modals/AddBlockModal"), { export: "AddBlockModal" });
const AppSettingsModal = lazy(() => import("./modals/AppSettingsModal"), {
  export: "AppSettingsModal",
});
const PublishSiteModal = lazy(() => import("./modals/PublishSiteModal"), {
  export: "PublishSiteModal",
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
  setSettingsSection: Setter<PageSettingsTab>;
  setNodeSettingsId: Setter<number | null>;
  handleSwitchView: (node: TrackrNode, target: PageView) => Promise<void>;
  openGraphView: (focusNodeId: number | null, opts?: { inNewTab?: boolean; inSplit?: boolean; }) => void;
  handleDeletePageNode: (node: TrackrNode) => Promise<void>;
  handleDuplicateNode: (node: TrackrNode) => Promise<void>;
  newPageModal: Accessor<NewPageModalState | null>;
  models: Accessor<Model[]>;
  modalError: Accessor<string>;
  setNewPageModal: Setter<NewPageModalState | null>;
  submitNewPageModal: (cm: Accessor<NewPageModalState>, title: string, choice: NewPageChoice) => Promise<void>;
  createModal: Accessor<CreateModalState | null>;
  allBlocks: Accessor<PageBlock[]>;
  handleSetCollectionDefaultTemplate: (blockId: number, tplId: string | null) => Promise<void>;
  formsByModel: Accessor<Record<string, ModelForm>>;
  nodes: Accessor<TrackrNode[]>;
  setCreateModal: Setter<CreateModalState | null>;
  submitCreateNodeModal: (cm: Accessor<CreateModalState>, data: { title: string; model: string; props: Record<string, PropValue>; body_md: string; template?: PageTemplate | null; view?: PageView | null; }, opts?: { keepOpen?: boolean; } | undefined) => Promise<void>;
  addBlockKind: Accessor<AddBlockKind | null>;
  addBlockHostId: Accessor<number | null>;
  addBlockScope: Accessor<AddBlockScope | null>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  treePages: Accessor<TrackrNode[]>;
  workspaceCollections: (excludeBlockId?: number) => { block: PageBlock; containerTitle: string; title: string; }[];
  automations: Accessor<Automation[]>;
  hostReports: Accessor<ReportDef[]>;
  setAddBlockKind: Setter<AddBlockKind | null>;
  handleAddBlock: (input: { kind: string; title: string; config_dcf: string; existingPageId?: number; starter?: string; ownPage?: boolean }) => Promise<void>;
  editBlockModal: Accessor<PageBlock | null>;
  currentPageId: () => number | null;
  setEditBlockModal: Setter<PageBlock | null>;
  commitBlock: (b: PageBlock, recordHistory?: boolean) => Promise<void>;
  modelModal: Accessor<ModelModalState | null>;
  settingsHostNode: Accessor<TrackrNode | null>;
  formsByModelId: Accessor<Record<number, ModelForm>>;
  setModelModal: Setter<ModelModalState | null>;
  saveModelModal: (mm: Accessor<ModelModalState>, name: string, schemaDcf: string, scopeNodeId: number | null) => Promise<void>;
  handleDeleteModel: (m: Model) => Promise<void>;
  autoModal: Accessor<AutoModalState | null>;
  automationPageOptions: Accessor<{ value: string; label: string; }[]>;
  automationCollections: Accessor<{ value: string; label: string; }[]>;
  autoActions: ReturnType<typeof createAutomationActions>;
  automationReports: Accessor<ReportOption[]>;
  automationPages: Accessor<{ value: string; label: string; }[]>;
  automationCollectionBlocks: Accessor<{ value: string; label: string; }[]>;
  automationFields: Accessor<string[]>;
  automationPreview: (spec: Record<string, unknown>) => Promise<MatchPreview>;
  setAutoModal: Setter<AutoModalState | null>;
  rootPages: Accessor<TrackrNode[]>;
  showToast: (msg: string, canUndo?: boolean, durationMs?: number) => void;
  runAutoPrompt: Accessor<Automation | null>;
  setRunAutoPrompt: Setter<Automation | null>;
  globalSearchOpen: Accessor<boolean>;
  nonTemplateNodes: Accessor<TrackrNode[]>;
  workspace: Accessor<Workspace | null>;
  connected: Accessor<boolean>;
  client: () => TrackrClient;
  setGlobalSearchOpen: Setter<boolean>;
  globalSearchInitialQuery: Accessor<string>;
  setGlobalSearchInitialQuery: Setter<string>;
  globalSearchInitialTab: Accessor<"search" | "replace" | "tags">;
  onOpenPropertiesExplorer?: () => void;
  onTogglePinCurrentTab?: () => void;
  onOpenCurrentInNewWindow?: () => void;
  setGlobalSearchInitialTab: Setter<"search" | "replace" | "tags">;
  setPendingHeadingTarget: Setter<{ nodeId: number; heading: string; } | null>;
  openNodeInNewTab: (n: TrackrNode) => void;
  paletteMode: Accessor<PaletteMode | null>;
  paletteInitialQuery: Accessor<string>;
  vimMode: Accessor<boolean>;
  toggleVimMode: () => void;
  focusedTab: () => WorkspaceTab | null;
  openVaultHealthView: (opts?: { inNewTab?: boolean; inSplit?: boolean; }) => void;
  activityFeedOpen: Accessor<boolean>;
  setActivityFeedOpen: Setter<boolean>;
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
  sidebarCollapsed: Accessor<boolean>;
  rightSidebarOpen: Accessor<boolean>;
  setRightSidebarOpen: (next: boolean) => void;
  zenMode: Accessor<boolean>;
  setZenMode: (next: boolean) => void;
  toggleZenMode: () => void;
  theme: Accessor<ThemeId>;
  scale: Accessor<ScaleId>;
  readableLineLength: Accessor<boolean>;
  toggleReadableLineLength: () => void;
  setPaletteOpen: (open: boolean) => void;
  openNodeInSplit: (n: TrackrNode, replaceCurrentSplit?: boolean) => void;
  openCollectionInCurrentTab: (blk: PageBlock) => void;
  openCollectionInNewTab: (blk: PageBlock) => void;
  openCollectionInSplit: (blk: PageBlock, replaceCurrentSplit?: boolean) => void;
  setModalError: Setter<string>;
  openModelCollection: (name: string) => Promise<void>;
  setContainerTab: (next: ContainerTab) => void;
  triggerAutomationById: (id: number, itemId?: number) => void;
  openIntakeForm: (a: Automation) => void;
  instantCreateDoc: (title?: string, host?: TrackrNode | null, openMode?: "current" | "newTab" | "split") => Promise<void>;
  instantCreateCanvasDiagram: (title?: string, host?: TrackrNode | null, openMode?: "current" | "newTab" | "split") => Promise<void>;
  instantCreateItem: (title?: string, host?: TrackrNode | null) => Promise<void>;
  openPlayground: () => Promise<void>;
  setNodes: (next: NodesUpdate) => void;
  handleSavePageAsTemplate: (node: TrackrNode) => Promise<void>;
  openAutomationEditor: (initial: Automation | null, containerId?: number) => void;
  setStudioRequest: Setter<number | "new" | null>;
  openAddBlock: (kind: AddBlockKind, opts?: { hostId?: number; scope?: AddBlockScope }) => void;
  setSidebarCollapsed: (next: boolean) => void;
  setShortcutsOpen: Setter<boolean>;
  setAppSettingsSection: Setter<"general" | "vaults" | "integrations" | "publish">;
  setAppSettingsOpen: Setter<boolean>;
  openBlankTab: () => void;
  activeTab: () => WorkspaceTab | null;
  primaryTabs: () => WorkspaceTab[];
  closeTab: (tabId: string) => void;
  duplicateTab: (tabId: string) => void;
  closeOtherTabs: (keepTabId: string) => void;
  closeTabsToRight: (tabId: string) => void;
  canReopenClosedTab: () => boolean;
  handleReopenClosedTab: () => void;
  copyNodeDirectLink: (nodeId: number) => void;
  splitTabId: Accessor<string | null>;
  toggleActivePaneFocus: () => void;
  swapSplitPanes: () => void;
  openBlueprint: () => Promise<void>;
  setImportModalSource: Setter<"notion" | "obsidian" | null>;
  selectTheme: (next: ThemeId) => void;
  selectScale: (next: ScaleId) => void;
  setQuickCaptureOpen: Setter<boolean>;
  capturePrefill: Accessor<{ title: string; body: string } | null>;
  setCapturePrefill: Setter<{ title: string; body: string } | null>;
  openDailyNote: (targetIso?: string) => Promise<void>;
  dailyNotesEnabled?: Accessor<boolean>;
  openWeeklyNote: (targetKey?: string) => Promise<void>;
  openMonthlyNote: (targetKey?: string) => Promise<void>;
  openYesterdayDailyNote: () => Promise<void>;
  openTomorrowDailyNote: () => Promise<void>;
  stepDailyNote: (dir: -1 | 1) => Promise<void>;
  openRandomNote: () => void;
  revealNodeInSidebar: (node: TrackrNode) => void;
  toggleSplitView: (targetTabId?: string) => void;
  hydrateNodeBody: (nodeId: number) => void;
  composerModal: Accessor<NoteComposerState | null>;
  setComposerModal: Setter<NoteComposerState | null>;
  openTasksOpen: Accessor<boolean>;
  setOpenTasksOpen: Setter<boolean>;
  unresolvedLinksOpen: Accessor<boolean>;
  setUnresolvedLinksOpen: Setter<boolean>;
  createStubNotes: (
    items: { title: string; parentId: number | null; props?: Record<string, PropValue> }[],
    opts?: { openFirst?: boolean; quiet?: boolean },
  ) => Promise<TrackrNode[]>;
  createStubFromCursor: (sourceNode: TrackrNode, fromPeek: boolean) => Promise<void>;
  handleExtractToPage: (opts: {
    sourceNode: TrackrNode;
    plan: ExtractPlan;
    title: string;
    asEmbed: boolean;
    openAfter: boolean;
    fromPeek?: boolean;
  }) => Promise<void>;
  handleMergeIntoPage: (opts: {
    sourceNode: TrackrNode;
    targetNode: TrackrNode;
    addHeading: boolean;
    rewriteLinks: boolean;
    fromPeek?: boolean;
  }) => Promise<void>;
  handleQuickBodyChange: (node: TrackrNode, body: string) => Promise<void>;
  handleQuickPropsChange: (node: TrackrNode, patch: Record<string, PropValue>) => Promise<void>;
  setMoveNodeTarget: Setter<TrackrNode | null>;
  quickCaptureOpen: Accessor<boolean>;
  allCollectionTargets: () => CaptureCollectionTarget[];
  expandedBlockId: () => number | null;
  handleSaveTemplateFromQuickCapture: (opts: { name: string; body_md: string; props: Record<string, PropValue>; collectionBlockId: number | null; openInEditor: boolean; }) => Promise<string | null>;
  handleQuickCaptureSubmit: (opts: { title: string; body_md: string; view: PageView | null; containerId: number | null; collectionBlockId: number | null; props: Record<string, PropValue>; models?: string[]; templateId?: string | null; openAfter: boolean; }) => Promise<TrackrNode | null>;
  handleUploadFile: (file: File, nodeId?: number) => Promise<Attachment | null>;
  moveNodeTarget: Accessor<TrackrNode | null>;
  owningCollectionsForNode: (node: TrackrNode) => PageBlock[];
  collectionFieldsForNode: (node: TrackrNode) => CollectionFieldSpec[];
  handleAssignNodeToCollection: (node: TrackrNode, col: CaptureCollectionTarget) => Promise<void>;
  movePageUnder: (node: TrackrNode, target: TrackrNode | null) => Promise<void>;
  moveParentTarget: Accessor<MoveParentTarget | null>;
  rawNodes: Accessor<TrackrNode[]>;
  ownedLocalItemsForBlock: (block: PageBlock) => TrackrNode[];
  handleMoveCollectionBlock: (block: PageBlock, targetParentId: number) => Promise<void>;
  setMoveParentTarget: Setter<MoveParentTarget | null>;
  shortcutsOpen: Accessor<boolean>;
  pageMenu: Accessor<{ page: TrackrNode; left: number; top: number; } | null>;
  isPinned: (id: number) => boolean;
  setPageMenu: Setter<{ page: TrackrNode; left: number; top: number; } | null>;
  openInNewTab: (opts: { containerId: number; containerTab?: ContainerTab; expandedBlockId?: number | null; graphFocusNodeId?: number | null; }) => void;
  setTabs: Setter<WorkspaceTab[]>;
  setSplitTabId: Setter<string | null>;
  togglePin: (id: number, label?: string) => void;
  handleToggleSidebarHidden: (page: TrackrNode) => void;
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
  askConfirm: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  appSettingsOpen: Accessor<boolean>;
  appSettingsSection: Accessor<"general" | "vaults" | "integrations" | "publish">;
  publishNodeId: Accessor<number | null>;
  setPublishNodeId: Setter<number | null>;
  vaults: Accessor<VaultConnection[]>;
  activeUrl: Accessor<string>;
  serverWorkspaces: Accessor<Workspace[]>;
  setVimModeEnabled: (next: boolean) => void;
  setMirrorDir: (dir: string) => void;
  setMirrorGitAuto: (enabled: boolean) => void;
  savedSearches: () => SavedSearch[];
  saveSearch: (query: string, label?: string) => void;
  connectTo: (url: string, preferredWsId?: number, preferredPageId?: number) => Promise<void>;
  addServer: (label: string, url: string) => void;
  removeServer: (origin: string) => void;
  openAdminPortal: (origin: string, isAdmin: boolean) => void;
  handleCreateWorkspace: (rawName: string) => Promise<void>;
  handleRenameWorkspace: (ws: Workspace, rawName: string) => Promise<void>;
  handleDeleteWorkspace: (ws: Workspace) => Promise<void>;
  importModalSource: Accessor<"notion" | "obsidian" | null>;
  setRawNodes: Setter<TrackrNode[]>;
  setAllBlocks: Setter<PageBlock[]>;
  trashOpen: Accessor<boolean>;
  emptyTrash: () => Promise<void>;
  restoreTrashedNode: (node: TrackrNode) => Promise<void>;
  permanentlyDeleteNode: (node: TrackrNode) => Promise<void>;
  permanentlyDeleteNodes: (list: TrackrNode[]) => Promise<void>;
  trashedBlocks: Accessor<TrashedBlock[]>;
  refreshTrashedBlocks: () => Promise<void>;
  restoreTrashedBlock: (b: TrashedBlock) => Promise<void>;
  purgeTrashedBlock: (b: TrashedBlock) => Promise<void>;
  runReportModal: Accessor<{ output: ReportDef; container: TrackrNode; } | null>;
  formsForScope: (scopeNodeId: number | null) => Record<string, ModelForm>;
  setRunReportModal: Setter<{ output: ReportDef; container: TrackrNode; } | null>;
  blueprintModal: Accessor<string | null>;
  setBlueprintModal: Setter<string | null>;
  extractDockHover: Accessor<string | null>;
  setExtractDockHover: Setter<string | null>;
  handleDropNodesToHostPage: (nodeIds: number[], hostNode: TrackrNode) => Promise<number[]>;
  handleDropNodesOnPage: (nodeIds: number[], targetPageId: number) => Promise<void>;
}

export function AppModals(props: { ctx: AppModalsCtx }) {
  const {
    peekState, peekNode, setPeekState, effectiveFullWidthForNode, sharedPageProps,
    handleChangePeekMode, setPendingPageEdit, openNode, openWikilink, setSettingsSection, setNodeSettingsId,
    handleSwitchView, openGraphView, handleDeletePageNode, handleDuplicateNode, newPageModal,
    models, modalError, setNewPageModal, submitNewPageModal, createModal, allBlocks,
    handleSetCollectionDefaultTemplate, formsByModel, nodes, setCreateModal, submitCreateNodeModal,
    addBlockKind, addBlockHostId, addBlockScope, nodesById, treePages,
    workspaceCollections, automations, hostReports,
    setAddBlockKind, handleAddBlock, editBlockModal, currentPageId, setEditBlockModal,
    commitBlock, modelModal, settingsHostNode, formsByModelId, setModelModal, saveModelModal,
    handleDeleteModel, autoModal, automationPageOptions, automationCollections, autoActions,
    automationReports, automationPages, automationCollectionBlocks, automationFields, automationPreview,
    setAutoModal, rootPages, showToast, runAutoPrompt,
    globalSearchOpen, nonTemplateNodes, workspace, connected, client,
    setGlobalSearchOpen, globalSearchInitialQuery, setGlobalSearchInitialQuery,
    globalSearchInitialTab, setGlobalSearchInitialTab,
    onOpenPropertiesExplorer, onTogglePinCurrentTab, onOpenCurrentInNewWindow,
    setPendingHeadingTarget, openNodeInNewTab, paletteMode,
    paletteInitialQuery, vimMode, toggleVimMode, focusedTab,
    openVaultHealthView, activityFeedOpen, setActivityFeedOpen, trashedNodes, orphanedNodesList, setTrashOpen,
    confirmAndEmptyTrash, navJumpBack, navJumpForward, recentIds, pinnedIds, tabs, pageTemplates,
    currentPage, sidebarCollapsed, rightSidebarOpen, setRightSidebarOpen, zenMode, setZenMode, toggleZenMode, theme, scale, readableLineLength, toggleReadableLineLength, setPaletteOpen, openNodeInSplit,
    openCollectionInCurrentTab, openCollectionInNewTab, openCollectionInSplit, setModalError,
    openModelCollection, setContainerTab, triggerAutomationById, openIntakeForm, instantCreateDoc,
    instantCreateCanvasDiagram, instantCreateItem, openPlayground, setNodes,
    handleSavePageAsTemplate, openAutomationEditor, setStudioRequest, openAddBlock,
    setSidebarCollapsed, setShortcutsOpen, setAppSettingsSection, setAppSettingsOpen,
    openBlankTab, activeTab, primaryTabs, closeTab, duplicateTab, closeOtherTabs, closeTabsToRight,
    canReopenClosedTab, handleReopenClosedTab,
    copyNodeDirectLink, splitTabId, toggleActivePaneFocus, swapSplitPanes, openBlueprint, setImportModalSource,
    selectTheme, selectScale, setQuickCaptureOpen, openDailyNote, dailyNotesEnabled, openWeeklyNote, openMonthlyNote, openYesterdayDailyNote, openTomorrowDailyNote,
    stepDailyNote, openRandomNote, revealNodeInSidebar, toggleSplitView, hydrateNodeBody,
    composerModal, setComposerModal, openTasksOpen, setOpenTasksOpen,
    unresolvedLinksOpen, setUnresolvedLinksOpen, createStubNotes, createStubFromCursor,
    handleExtractToPage, handleMergeIntoPage, handleQuickBodyChange, handleQuickPropsChange,
    setMoveNodeTarget, quickCaptureOpen, capturePrefill, setCapturePrefill, allCollectionTargets, expandedBlockId,
    handleSaveTemplateFromQuickCapture, handleQuickCaptureSubmit, handleUploadFile, moveNodeTarget,
    owningCollectionsForNode, collectionFieldsForNode, handleAssignNodeToCollection, movePageUnder,
    moveParentTarget, rawNodes, ownedLocalItemsForBlock,
    handleMoveCollectionBlock, setMoveParentTarget, shortcutsOpen, pageMenu, isPinned,
    setPageMenu, openInNewTab, togglePin, handleToggleSidebarHidden, setSidebarRenameId,
    setSidebarRenameDraft, setExpanded, newChildPageOnScreen, stepTopLevelPage, toastMsg, toastCanUndo, undoStack,
    setToastMsg, setToastCanUndo, performUndo, confirmDialog, setConfirmDialog, askConfirm, appSettingsOpen,
    appSettingsSection, publishNodeId, setPublishNodeId, vaults, activeUrl, serverWorkspaces, setVimModeEnabled, setMirrorDir, setMirrorGitAuto,
    savedSearches, saveSearch, connectTo,
    addServer, removeServer, openAdminPortal, handleCreateWorkspace, handleRenameWorkspace,
    handleDeleteWorkspace, importModalSource, setRawNodes, setAllBlocks, trashOpen,
    restoreTrashedNode, permanentlyDeleteNode, permanentlyDeleteNodes, trashedBlocks, refreshTrashedBlocks,
    restoreTrashedBlock, purgeTrashedBlock,
    runReportModal, formsForScope, setRunReportModal, blueprintModal, setBlueprintModal,
    extractDockHover, setExtractDockHover, handleDropNodesToHostPage, handleDropNodesOnPage,
  } = props.ctx;

  // How the peeked page would show in full, which its preview follows.
  const [insertTemplateModal, setInsertTemplateModal] = createSignal<InsertTemplateModalState | null>(null);

  if (typeof window !== "undefined") {
    const onOpenInsertTemplate = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenInsertTemplateDetail>).detail;
      if (!detail?.template || detail.handled) return;
      const targetNode = detail.targetNode ?? peekNode() ?? currentPage();
      if (!targetNode) return;
      detail.handled = true;
      ev.preventDefault();
      const pk = peekNode();
      setInsertTemplateModal({
        targetNode,
        fromPeek: Boolean(pk && pk.id === targetNode.id),
        initialTemplateId: detail.template.id,
      });
    };
    window.addEventListener(OPEN_INSERT_TEMPLATE_EVENT, onOpenInsertTemplate);
    onCleanup(() => window.removeEventListener(OPEN_INSERT_TEMPLATE_EVENT, onOpenInsertTemplate));
  }

  const schemaFieldNamesForNode = (node: TrackrNode): Set<string> =>
    new Set(
      pageModelFields(node, formsByModel(), collectionFieldsForNode(node)).map((f) => f.name),
    );

  const insertableTemplatesForTarget = (node: TrackrNode): PageTemplate[] =>
    insertableTemplatesForNode(
      pageTemplates(),
      node,
      owningCollectionsForNode(node).map((b) => b.id),
    );

  async function runInsertTemplate(opts: {
    template: PageTemplate;
    propPatch: Record<string, PropValue>;
    targetNode: TrackrNode;
    fromPeek: boolean;
    promptValues?: Record<string, string>;
  }) {
    const patchKeys = Object.keys(opts.propPatch);
    // Apply property merge before inserting template body/blocks so server
    // prop update and server insert_template never race on the same node.
    if (patchKeys.length > 0) {
      await handleQuickPropsChange(opts.targetNode, opts.propPatch);
    }
    let effectiveTemplate = opts.template;
    const hasPromptValues = Boolean(opts.promptValues);
    const tplBlocksCount = effectiveTemplate.nodeId
      ? allBlocks().filter((b) => b.container_id === effectiveTemplate.nodeId).length
      : (effectiveTemplate.builtin?.blocks?.length ?? 0);
    if (hasPromptValues) {
      const resolvedBody = applyTemplatePromptValues(
        effectiveTemplate.body_md || "",
        opts.promptValues!,
        { title: opts.targetNode.title },
      );
      if (tplBlocksCount === 0) {
        effectiveTemplate = { ...effectiveTemplate, nodeId: undefined, body_md: resolvedBody };
      } else if (!effectiveTemplate.nodeId) {
        effectiveTemplate = { ...effectiveTemplate, body_md: resolvedBody };
      }
    }
    requestAnimationFrame(() => {
      dispatchPaneEditorCommand("insert:template", opts.fromPeek, { template: effectiveTemplate });
      if (hasPromptValues && effectiveTemplate.nodeId && tplBlocksCount > 0) {
        window.setTimeout(() => {
          const live = nodesById().get(opts.targetNode.id);
          if (!live || !live.body_md.includes("{{")) return;
          const replaced = applyTemplatePromptValues(live.body_md, opts.promptValues!, {
            title: live.title,
          });
          if (replaced !== live.body_md) {
            void handleQuickBodyChange(live, replaced);
          }
        }, 250);
      }
    });
    if (patchKeys.length > 0) {
      showToast(
        `Inserted "${opts.template.name}" & merged ${patchKeys.length} ${patchKeys.length === 1 ? "field" : "fields"}`,
        true,
      );
    } else {
      showToast(`Inserted template "${opts.template.name}"`);
    }
  }

  // A collection's title, for labelling its row templates in a template picker.
  const collectionTitle = (id: number): string => {
    const blk = allBlocks().find((b) => b.id === id);
    return blk ? parseFlatDcf(blk.config_dcf).title || "a collection" : "a collection";
  };
  const peekView = (n: TrackrNode): PageView => {
    if (isCanvasPageNode(n)) return "canvas";
    if (isCollectionPage(n)) return "collection";
    return "text";
  };

  // Every page a page can move under: not itself, its own child pages or a template.
  const moveTargetPages = (node: TrackrNode): TrackrNode[] => {
    const own = descendantIdSet(node.id, rawNodes());
    return nonTemplateNodes()
      .filter((n) => !own.has(n.id))
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
  };

  // Opens the in-place settings of the page this tab shows.
  function openCurrentPageSettings(section: PageSettingsTab) {
    const target = currentPage();
    if (!target) return;
    setContainerTab("page");
    setSettingsSection(section);
    setNodeSettingsId(target.id);
  }

  const [autoRemoteSites, setAutoRemoteSites] = createSignal<number[]>([]);
  let autoPushTimer: ReturnType<typeof setTimeout> | undefined;
  let lastAutoPushWsId: number | null = null;
  let autoPushPrimed = false;

  async function refreshAutoRemoteSites() {
    const ws = workspace();
    if (!ws || !connected()) {
      setAutoRemoteSites([]);
      return;
    }
    try {
      const res = await client().listWorkspaceShares(ws.id);
      const ids = (res.sites ?? [])
        .filter((s) => s.shared && s.auto_update !== false && Boolean(s.remote_host_url) && Boolean(s.has_remote_token) && typeof s.node_id === "number")
        .map((s) => s.node_id as number);
      setAutoRemoteSites(ids);
    } catch {
      setAutoRemoteSites([]);
    }
  }

  createEffect(
    () => [workspace()?.id ?? null, connected()] as const,
    ([wsId, isConn]) => {
      autoPushPrimed = false;
      if (wsId !== lastAutoPushWsId) {
        lastAutoPushWsId = wsId;
      }
      if (wsId && isConn) {
        void refreshAutoRemoteSites();
      } else {
        setAutoRemoteSites([]);
      }
    },
  );

  createEffect(
    () => rawNodes(),
    () => {
      const ids = autoRemoteSites();
      const ws = workspace();
      if (!ws || ids.length === 0) return;
      if (!autoPushPrimed) {
        autoPushPrimed = true;
        return;
      }
      if (autoPushTimer) clearTimeout(autoPushTimer);
      autoPushTimer = setTimeout(() => {
        for (const nid of autoRemoteSites()) {
          void client().pushPublishSite(ws.id, nid).catch(() => undefined);
        }
      }, 6000);
    },
  );

  onCleanup(() => {
    if (autoPushTimer) clearTimeout(autoPushTimer);
  });

  const publishModalPage = () => {
    const nid = publishNodeId();
    if (nid == null) return null;
    return rawNodes().find((n) => n.id === nid) ?? null;
  };

  return (
    <>
      {/* Center Peek (Trello Card Modal) & Side Peek (Notion Drawer) Overlay */}
      <Show when={peekState() && peekNode()}>
        {(() => {
          let peekPanelRef: HTMLDivElement | undefined;
          useDialogA11y(() => peekPanelRef, { restoreFocus: false });
          return (
        <div
          class={peekState()!.mode === "side" ? "peek-backdrop side" : "peek-backdrop center"}
          {...backdropCloser(() => setPeekState(null))}
        >
          <div
            tabindex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={peekNode()?.title || "Page peek"}
            ref={(el) => {
              peekPanelRef = el;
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
            <Loading fallback={null}>
              <PagePeek
                {...sharedPageProps(
                  () => peekNode()!,
                  () => peekState()!.sourceBlockId,
                  () => peekState()!.rowOrder,
                )}
                view={peekView(peekNode()!)}
                mode={peekState()!.mode}
                onChangeMode={handleChangePeekMode}
                onOpenFull={(edit) => {
                  const target = peekNode();
                  if (edit && target) setPendingPageEdit({ nodeId: target.id, how: edit });
                  handleChangePeekMode("full");
                }}
                onClose={() => setPeekState(null)}
                onSelectSibling={(next) => {
                  setPeekState((ps) => (ps ? { ...ps, nodeId: next.id } : null));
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
            </Loading>
          </div>
        </div>
          );
        })()}
      </Show>

      {/* MODALS */}
      <Loading fallback={null}>
      <Show when={newPageModal()}>
        {(cm) => (
          <NewPageModal
            parentLabel={cm().parentId === null ? null : cm().parentLabel}
            fromTemplate={cm().fromTemplate}
            models={models()}
            pageTemplates={pageTemplates()}
            collectionTitle={collectionTitle}
            error={modalError()}
            onClose={() => setNewPageModal(null)}
            onSubmit={(title, choice) => submitNewPageModal(cm, title, choice)}
          />
        )}
      </Show>

      <Show when={createModal()}>
        {(cm) => {
          const templates = () => templatesInContext(pageTemplates(), cm().collectionBlockId ?? null);
          const tplBlockCounts = () => {
            const out: Record<number, number> = {};
            const tpls = templates();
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
            collectionModel={cm().collectionModel}
            collectionFields={cm().collectionFields}
            extraFields={cm().extraFields}
            initialProps={cm().initialProps}
            itemTemplates={templates()}
            collectionBlockId={cm().collectionBlockId ?? null}
            collectionTitle={collectionTitle}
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
            askConfirm={askConfirm}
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
            initialScope={addBlockScope() ?? undefined}
            models={models()}
            subPages={(() => {
              const hostId = addBlockHostId();
              const host = (hostId !== null ? nodesById().get(hostId) : null) ?? currentPage();
              return host ? treePages().filter((n) => n.parent_id === host.id) : [];
            })()}
            sourcePages={treePages()}
            allCollections={workspaceCollections()}
            automations={automations()}
            reports={hostReports()}
            starters={BUILTIN_TEMPLATES.filter((b) => b.view === "collection" && b.collection)}
            onClose={() => setAddBlockKind(null)}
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
            allNodes={nodes()}
            sourcePages={treePages()}
            otherCollections={workspaceCollections(blk().id)}
            automations={automations()}
            reports={hostReports()}
            askConfirm={askConfirm}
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
            askConfirm={askConfirm}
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
              initialDraft={am().initialDraft}
              hostContainerId={am().initial?.containerId ?? am().containerId ?? currentPageId() ?? rootPages()[0]?.id ?? 0}
              allNodes={nodes()}
              containers={automationPageOptions()}
              collections={automationCollections()}
              models={[...new Set(models().map((m) => m.name))].sort()}
              secrets={autoActions.secrets().map((x) => x.name)}
              connections={autoActions.connections().map((x) => x.name)}
              connectionInputs={autoActions.connectionInputs()}
              connectionOutputs={autoActions.connectionOutputs()}
              reports={automationReports()}
              pages={automationPages()}
              collectionBlocks={automationCollectionBlocks()}
              fields={automationFields()}
              preview={automationPreview}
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
              itemCount={autoActions.runPromptItemCount()}
              reports={automationReports()}
              onClose={() => autoActions.closeRunPrompt()}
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
            initialQuery={globalSearchInitialQuery()}
            initialTab={globalSearchInitialTab()}
            savedQueries={savedSearches().map((s) => s.query)}
            onSaveSearch={(q) => saveSearch(q)}
            onUpdateBody={(node, nextBody) => handleQuickBodyChange(node, nextBody)}
            onUpdateProps={(node, patch) => handleQuickPropsChange(node, patch)}
            onToast={(msg) => showToast(msg)}
            onServerSearch={async (q) => {
              const ws = workspace();
              if (!ws || !connected()) return [];
              const res = await client().searchNodes(ws.id, q, 60);
              return res.nodes;
            }}
            onClose={() => {
              setGlobalSearchInitialQuery("");
              setGlobalSearchInitialTab("search");
              setGlobalSearchOpen(false);
            }}
            onOpenNode={(n, headingCtx) => {
              if (headingCtx) {
                setPendingHeadingTarget({ nodeId: n.id, heading: headingCtx });
              } else {
                setPendingHeadingTarget(null);
              }
              openNode(n);
            }}
            onOpenNodeNewTab={openNodeInNewTab}
            onOpenNodeInSplit={openNodeInSplit}
            onHydrateNode={hydrateNodeBody}
          />
        </Loading>
      </Show>

      <Show when={paletteMode()}>
        {(pm) => {
        const activePaletteTarget = () => {
          const peek = peekNode();
          if (peek) {
            const isTextPage = !isCanvasPageNode(peek) && !isCollectionPage(peek);
            return { node: peek, fromPeek: true, isPageSurface: true, isTextPage };
          }
          const ft = focusedTab();
          const page = ft
            ? ft.containerId > 0
              ? (nodesById().get(ft.containerId) ?? null)
              : null
            : currentPage();
          if (!page) return null;
          const isPageSurface = ft
            ? ft.containerTab === "page" && ft.expandedBlockId === null
            : true;
          const isTextPage = isPageSurface && !isCanvasPageNode(page) && !isCollectionPage(page);
          return { node: page, fromPeek: false, isPageSurface, isTextPage };
        };
        return (
        <Loading fallback={null}>
        <CommandPaletteModal
          initialMode={pm()}
          initialQuery={paletteInitialQuery()}
          vimMode={vimMode()}
          onToggleVimMode={toggleVimMode}
          readableLineLength={readableLineLength()}
          onToggleReadableLineLength={() => {
            const next = !readableLineLength();
            toggleReadableLineLength();
            showToast(next ? "Readable line length on" : "Full width on");
          }}
          onOpenGlobalSearch={(q) => {
            setGlobalSearchInitialQuery(q ?? "");
            setGlobalSearchInitialTab("search");
            setGlobalSearchOpen(true);
          }}
          onOpenGlobalReplace={() => {
            setGlobalSearchInitialTab("replace");
            setGlobalSearchOpen(true);
          }}
          onOpenPropertiesExplorer={onOpenPropertiesExplorer}
          onTogglePinCurrentTab={onTogglePinCurrentTab}
          currentTabPinned={Boolean(activeTab()?.pinned)}
          onOpenCurrentInNewWindow={onOpenCurrentInNewWindow}
          onOpenGraph={() => {
            openGraphView(null);
          }}
          onOpenLocalGraph={(() => {
            const t = activePaletteTarget();
            return t
              ? () => {
                  if (t.fromPeek) setPeekState(null);
                  openGraphView(t.node.id);
                }
              : undefined;
          })()}
          onOpenLocalGraphInSplit={(() => {
            const t = activePaletteTarget();
            return t
              ? () => {
                  if (t.fromPeek) setPeekState(null);
                  openGraphView(t.node.id, { inSplit: true });
                }
              : undefined;
          })()}
          onOpenRandomNote={() => {
            setPeekState(null);
            openRandomNote();
          }}
          onRevealActiveNodeInSidebar={(() => {
            const t = activePaletteTarget();
            return t
              ? () => {
                  if (t.fromPeek) setPeekState(null);
                  revealNodeInSidebar(t.node);
                }
              : undefined;
          })()}
          onOpenVaultHealth={() => openVaultHealthView()}
          onOpenActivityFeed={() => setActivityFeedOpen(true)}
          trashCount={trashedNodes().length + orphanedNodesList().length + trashedBlocks().length}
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
          hasActivePage={currentPage() !== null}
          canAddDocBlocks={
            currentPage() !== null &&
            !isCollectionPage(currentPage()!) &&
            !isCanvasPageNode(currentPage()!)
          }
          sidebarCollapsed={sidebarCollapsed()}
          rightSidebarOpen={rightSidebarOpen()}
          themes={THEMES}
          activeTheme={theme()}
          activeScale={scale()}
          onSaveSearch={(q) => saveSearch(q)}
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
          onOpenNodeAtHeading={(n, heading, mode) => {
            const t = activePaletteTarget();
            if (mode === "newTab") {
              openNodeInNewTab(n);
              setPendingHeadingTarget({ nodeId: n.id, heading });
              return;
            }
            if (mode === "split") {
              openNodeInSplit(n, false);
              setPendingHeadingTarget({ nodeId: n.id, heading });
              return;
            }
            if (t && t.isTextPage && t.node.id === n.id) {
              requestAnimationFrame(() => {
                dispatchPaneEditorCommand("jump:heading", t.fromPeek, { heading });
              });
              return;
            }
            openNode(n);
            setPendingHeadingTarget({ nodeId: n.id, heading });
          }}
          activeNode={(() => {
            const t = activePaletteTarget();
            return t?.isTextPage ? t.node : null;
          })()}
          pageTemplates={(() => {
            const t = activePaletteTarget();
            if (!t?.isTextPage || isTemplateNode(t.node)) return [];
            return insertableTemplatesForTarget(t.node);
          })()}
          openTasksCount={extractVaultOpenTasks(nonTemplateNodes()).length}
          onOpenTasksModal={() => setOpenTasksOpen(true)}
          unresolvedLinksCount={extractVaultUnresolvedLinks(nonTemplateNodes()).length}
          onOpenUnresolvedLinksModal={() => setUnresolvedLinksOpen(true)}
          onCreateStubFromCursor={(() => {
            if (!canEdit()) return undefined;
            const t = activePaletteTarget();
            if (!t?.isTextPage) return undefined;
            return () => {
              requestAnimationFrame(() => {
                void createStubFromCursor(t.node, t.fromPeek);
              });
            };
          })()}
          onOpenInsertTemplate={(() => {
            if (!canEdit()) return undefined;
            const t = activePaletteTarget();
            if (!t?.isTextPage || isTemplateNode(t.node)) return undefined;
            return () => {
              setInsertTemplateModal({ targetNode: t.node, fromPeek: t.fromPeek });
            };
          })()}
          onInsertTemplate={(() => {
            if (!canEdit()) return undefined;
            const t = activePaletteTarget();
            if (!t?.isTextPage || isTemplateNode(t.node)) return undefined;
            return (tpl: PageTemplate) => {
              const plan = planTemplateFieldMerge(tpl, t.node, schemaFieldNamesForNode(t.node));
              if (plan.matchingBlank.length > 0 || plan.adHocNew.length > 0) {
                setInsertTemplateModal({
                  targetNode: t.node,
                  fromPeek: t.fromPeek,
                  initialTemplateId: tpl.id,
                });
                return;
              }
              void runInsertTemplate({
                template: tpl,
                propPatch: {},
                targetNode: t.node,
                fromPeek: t.fromPeek,
              });
            };
          })()}
          onExtractActiveNode={(() => {
            if (!canEdit()) return undefined;
            const t = activePaletteTarget();
            if (!t?.isTextPage) return undefined;
            return () => {
              requestAnimationFrame(() => {
                const res = dispatchPaneEditorCommand("composer:extract", t.fromPeek);
                if (res.extractPlan) {
                  setComposerModal({
                    mode: "extract",
                    sourceNode: t.node,
                    plan: res.extractPlan,
                    fromPeek: t.fromPeek,
                  });
                } else {
                  showToast(
                    res.message ?? "Select text or place the cursor under a heading to extract",
                  );
                }
              });
            };
          })()}
          onMergeActiveNode={(() => {
            if (!canEdit()) return undefined;
            const t = activePaletteTarget();
            if (!t?.isTextPage || isBackingList(t.node)) return undefined;
            return () => {
              const safety = checkMergeSourceSafety(t.node, nonTemplateNodes(), allBlocks());
              if (!safety.ok) {
                showToast(safety.reason, false, 4500);
                return;
              }
              setComposerModal({
                mode: "merge",
                sourceNode: t.node,
                fromPeek: t.fromPeek,
              });
            };
          })()}
          onOpenCollection={openCollectionInCurrentTab}
          onOpenCollectionNewTab={openCollectionInNewTab}
          onOpenCollectionInSplit={(blk) => openCollectionInSplit(blk, false)}
          onEditModel={(m) => {
            setModalError("");
            setModelModal({ open: true, initial: m });
          }}
          onOpenModelBase={(mName) => void openModelCollection(mName)}
          onGoToModels={() => openCurrentPageSettings("models")}
          onOpenAutomations={() => setContainerTab("automations")}
          onRunAutomation={(a) => triggerAutomationById(a.id)}
          onOpenIntakeForm={openIntakeForm}
          onInstantNewDoc={(title, openMode) => void instantCreateDoc(title, undefined, openMode)}
          onInstantNewCanvas={(title, openMode) => void instantCreateCanvasDiagram(title, undefined, openMode)}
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
          onSaveAsTemplate={() => {
            const cur = currentPage();
            if (cur) void handleSavePageAsTemplate(cur);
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
          onAddBlockKind={(k, scope) => {
            setContainerTab("page");
            // The page on screen takes the block; a canvas page has no text for one.
            const cur = currentPage();
            openAddBlock(k, { ...(cur && !isCanvasPageNode(cur) ? { hostId: cur.id } : {}), ...(scope ? { scope } : {}) });
          }}
          onToggleSidebar={() => {
            if (zenMode()) {
              setZenMode(false);
              setSidebarCollapsed(false);
            } else {
              setSidebarCollapsed(!sidebarCollapsed());
            }
          }}
          onToggleRightSidebar={() => {
            if (zenMode()) {
              setZenMode(false);
              setRightSidebarOpen(true);
            } else {
              setRightSidebarOpen(!rightSidebarOpen());
            }
          }}
          zenMode={zenMode()}
          onToggleZenMode={() => {
            const next = !zenMode();
            toggleZenMode();
            showToast(next ? `Focus Mode on (${hotkeyHint("zenMode")} to exit)` : "Focus Mode off");
          }}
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
          onDuplicateCurrentTab={(() => {
            const curTab = activeTab();
            return curTab ? () => duplicateTab(curTab.id) : undefined;
          })()}
          onCloseOtherTabs={(() => {
            const curTab = activeTab();
            return curTab && primaryTabs().length > 1
              ? () => closeOtherTabs(curTab.id)
              : undefined;
          })()}
          onCloseTabsToRight={(() => {
            const curTab = activeTab();
            const prim = primaryTabs();
            const idx = curTab ? prim.findIndex((t) => t.id === curTab.id) : -1;
            return curTab && idx >= 0 && idx < prim.length - 1
              ? () => closeTabsToRight(curTab.id)
              : undefined;
          })()}
          onSwapSplitPanes={splitTabId() ? swapSplitPanes : undefined}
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
          onOpenDailyNote={dailyNotesEnabled?.() === false ? undefined : () => void openDailyNote()}
          onOpenWeeklyNote={dailyNotesEnabled?.() === false ? undefined : () => void openWeeklyNote()}
          onOpenMonthlyNote={dailyNotesEnabled?.() === false ? undefined : () => void openMonthlyNote()}
          onOpenYesterdayDailyNote={dailyNotesEnabled?.() === false ? undefined : () => void openYesterdayDailyNote()}
          onOpenTomorrowDailyNote={dailyNotesEnabled?.() === false ? undefined : () => void openTomorrowDailyNote()}
          onStepDailyNote={dailyNotesEnabled?.() === false ? undefined : (dir) => void stepDailyNote(dir)}
          onRunEditorCommand={(() => {
            const t = activePaletteTarget();
            if (!t?.isTextPage) return undefined;
            return (cmd: EditorCommand) => {
              requestAnimationFrame(() => {
                const res = dispatchPaneEditorCommand(cmd, t.fromPeek);
                if (cmd === "link:follow-split" && res.linkHit?.kind === "wikilink") {
                  const ref = parseWikilinkRef(res.linkHit.target);
                  const targetLower = ref.page.toLowerCase();
                  const hit = nonTemplateNodes().find(
                    (n) => (n.title || "").trim().toLowerCase() === targetLower,
                  );
                  if (hit) {
                    openNodeInSplit(hit, false);
                    if (ref.heading) setPendingHeadingTarget({ nodeId: hit.id, heading: ref.heading });
                  } else {
                    openWikilink(res.linkHit.target, true);
                  }
                  return;
                }
                if (res.message) showToast(res.message);
              });
            };
          })()}
          onRunPageCommand={(() => {
            const t = activePaletteTarget();
            if (!t) return undefined;
            return (cmd: EditorCommand) => {
              requestAnimationFrame(() => {
                const res = dispatchPaneEditorCommand(cmd, t.fromPeek);
                if (res.message) showToast(res.message);
              });
            };
          })()}
          canInsertDateTime={(() => {
            const t = activePaletteTarget();
            return Boolean(canEdit() && t?.isTextPage);
          })()}
          canOpenPageHistory={(() => {
            const t = activePaletteTarget();
            return Boolean(t && !t.fromPeek && t.isTextPage);
          })()}
          canToggleOutline={(() => {
            const t = activePaletteTarget();
            return Boolean(t && !t.fromPeek && t.isTextPage);
          })()}
          canToggleWidth={(() => {
            const t = activePaletteTarget();
            return Boolean(t && !isCollectionPage(t.node));
          })()}
          canAddProperty={(() => {
            const t = activePaletteTarget();
            return Boolean(canEdit() && t);
          })()}
          onCopyActiveWikilink={(() => {
            const t = activePaletteTarget();
            if (!t) return undefined;
            const title = (t.node.title || "Untitled").trim();
            return () => {
              const link = `[[${title}]]`;
              void navigator.clipboard?.writeText(link).then(
                () => showToast(`Copied ${link}`),
                () => showToast("Could not access clipboard"),
              );
            };
          })()}
          onCopyActiveMarkdown={(() => {
            const t = activePaletteTarget();
            if (!t?.isTextPage) return undefined;
            const node = t.node;
            return () => {
              const md = formatPageMarkdownForCopy(node);
              void navigator.clipboard?.writeText(md).then(
                () => showToast(`Copied Markdown for "${node.title || "Untitled"}"`),
                () => showToast("Could not access clipboard"),
              );
            };
          })()}
          onToggleSplitView={() => toggleSplitView()}
          activeNodeTitle={activePaletteTarget()?.node.title}
          activeNodePinned={(() => {
            const t = activePaletteTarget();
            return t ? isPinned(t.node.id) : false;
          })()}
          activeNodeHidden={(() => {
            const t = activePaletteTarget();
            return t ? isSidebarHidden(t.node) : false;
          })()}
          onMoveActiveNode={(() => {
            const t = activePaletteTarget();
            return t ? () => setMoveNodeTarget(t.node) : undefined;
          })()}
          onRenameActiveNode={(() => {
            if (!canEdit()) return undefined;
            const t = activePaletteTarget();
            if (!t) return undefined;
            return () => {
              requestAnimationFrame(() => {
                const input = t.fromPeek
                  ? document.querySelector<HTMLInputElement>(".peek-backdrop .page-title-input")
                  : (document.querySelector<HTMLInputElement>(
                      ".canvas-primary-pane.pane-active .page-title-input, .canvas-split-pane.pane-active .page-title-input",
                    ) ?? document.querySelector<HTMLInputElement>(".page-title-input"));
                if (input && input.isConnected) {
                  input.focus();
                  input.select();
                } else {
                  setSidebarRenameId(t.node.id);
                  setSidebarRenameDraft(t.node.title);
                }
              });
            };
          })()}
          onDuplicateActiveNode={(() => {
            if (!canEdit()) return undefined;
            const t = activePaletteTarget();
            return t ? () => void handleDuplicateNode(t.node) : undefined;
          })()}
          onTogglePinActiveNode={(() => {
            const t = activePaletteTarget();
            return t ? () => togglePin(t.node.id, t.node.title) : undefined;
          })()}
          onToggleHideActiveNode={(() => {
            if (!canEdit()) return undefined;
            const t = activePaletteTarget();
            return t ? () => handleToggleSidebarHidden(t.node) : undefined;
          })()}
          onDeleteActiveNode={(() => {
            if (!canEdit()) return undefined;
            const t = activePaletteTarget();
            if (!t) return undefined;
            return () => {
              if (t.fromPeek) setPeekState(null);
              void handleDeletePageNode(t.node);
            };
          })()}
        />
        </Loading>
        );
        }}
      </Show>

      <Show when={quickCaptureOpen()}>
        <Loading fallback={null}>
          <QuickCaptureModal
            containers={treePages()}
            nodes={nonTemplateNodes()}
            collections={allCollectionTargets()}
            pageTemplates={pageTemplates()}
            workspaceName={workspace()?.name}
            defaultPageId={focusedTab()?.containerId ?? currentPageId()}
            defaultCollectionBlockId={
              expandedBlockId() &&
              allBlocks().some((b) => b.id === expandedBlockId() && b.kind === "collection")
                ? expandedBlockId()
                : null
            }
            initialTitle={capturePrefill()?.title}
            initialBody={capturePrefill()?.body}
            askConfirm={askConfirm}
            onClose={() => {
              setCapturePrefill(null);
              setQuickCaptureOpen(false);
            }}
            onOpenNode={openNode}
            onMoveNode={(n) => setMoveNodeTarget(n)}
            onUploadFile={(file) => handleUploadFile(file)}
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
        <ShortcutsModal
          onClose={() => setShortcutsOpen(false)}
          onOpenPlayground={() => void openPlayground()}
        />
      </Show>

      <Show when={pageMenu()}>
        {(pm) => (
          <Loading fallback={null}>
            <PageContextMenu
              page={pm().page}
              left={pm().left}
              top={pm().top}
              pinned={isPinned(pm().page.id)}
              hidden={isSidebarHidden(pm().page)}
              onClose={() => setPageMenu(null)}
              onOpenNewTab={(p) => {
                setPageMenu(null);
                openInNewTab({ containerId: p.id });
              }}
              onOpenSplitView={(p) => {
                setPageMenu(null);
                openNodeInSplit(p);
              }}
              onTogglePin={(p) => {
                setPageMenu(null);
                togglePin(p.id, p.title);
              }}
              onToggleHidden={(p) => {
                setPageMenu(null);
                handleToggleSidebarHidden(p);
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
          </Loading>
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
          <div class="toast-pill" role="status" aria-live="polite">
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

      <Show when={appSettingsOpen()}>
        <AppSettingsModal
          initialSection={appSettingsSection()}
          integrationPacks={autoActions.integrationPacks()}
          integrationsHubActions={autoActions.integrationsHubActions}
          onRefreshIntegrations={() => void autoActions.refreshIntegrations()}
          publishPanelProps={{
            onListShares: async () => {
              const ws = workspace();
              if (!ws) return [];
              const res = await client().listWorkspaceShares(ws.id);
              return res.sites ?? [];
            },
            onRevokeShare: async (nodeId) => {
              const ws = workspace();
              if (!ws) return;
              await client().revokePageShare(ws.id, nodeId);
            },
            onConfigureSite: (nodeId) => {
              setAppSettingsOpen(false);
              setPublishNodeId(nodeId);
            },
            publicUrlFor: (cfg) => client().publicSiteUrl(cfg),
            onToast: (msg) => showToast(msg),
          }}
          askConfirm={askConfirm}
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
          onSetMirrorDir={setMirrorDir}
          onSetMirrorGitAuto={setMirrorGitAuto}
          onConnectTo={(url, wsId) => void connectTo(url, wsId)}
          onAddServer={(label, url) => addServer(label, url)}
          onRemoveServer={(origin) => removeServer(origin)}
          onOpenAdminPortal={(origin, isAdmin) => openAdminPortal(origin, isAdmin)}
          onCreateWorkspace={(name) => void handleCreateWorkspace(name)}
          onRenameWorkspace={(ws, name) => void handleRenameWorkspace(ws, name)}
          onDeleteWorkspace={(ws) => void handleDeleteWorkspace(ws)}
          onExportBlueprint={() => void openBlueprint()}
          onExportMarkdownVault={() => {
            void import("./exporting").then(({ exportWorkspaceZip }) => {
              const count = exportWorkspaceZip(
                nonTemplateNodes(),
                workspace()?.name ?? "Trackr Vault",
              );
              showToast(`Exported ${count} Markdown files (.zip)`);
            });
          }}
          onListBackups={() => client().listBackups()}
          onGetRelayStatus={() => client().getRelayStatus()}
          onConnectRelay={async (input) => {
            const st = await client().connectRelay(input);
            showToast(
              input.mode === "join"
                ? `Joined encrypted vault ${st.vault_uid}`
                : `Encrypted Relay Sync enabled (${st.vault_uid})`,
            );
            return st;
          }}
          onSyncRelayNow={async () => {
            const st = await client().syncRelayNow();
            if (!st.last_error) showToast("Encrypted Relay sync complete");
            return st;
          }}
          onDisconnectRelay={async () => {
            const st = await client().disconnectRelay();
            showToast("Disconnected from Encrypted Relay");
            return st;
          }}
          onListRelayVaults={(input) => client().listRelayVaults(input).then((r) => r.vaults ?? [])}
          onListRelayDevices={() => client().listRelayDevices().then((r) => r.devices ?? [])}
          onRevokeRelayDevice={async (deviceId) => {
            await client().revokeRelayDevice(deviceId);
            showToast(`Revoked Relay device #${deviceId}`);
          }}
          onCompactRelay={async () => {
            const res = await client().compactRelaySnapshot();
            showToast(`Compacted encrypted snapshot (pruned ${res.pruned} old delta${res.pruned === 1 ? "" : "s"})`);
            return res;
          }}
          onOpenDirectRelay={async (input) => {
            const { connectDirectRelayFromBrowser } = await import("./app/relayLocalClient");
            const opened = await connectDirectRelayFromBrowser(input);
            addServer(`${opened.label} (Relay)`, opened.url);
            setAppSettingsOpen(false);
            await connectTo(opened.url);
            showToast(`Opened offline-first E2EE vault "${opened.label}"`);
          }}
          onCreateBackup={async () => {
            const res = await client().createBackup();
            showToast(`Saved DB snapshot: ${res.backup.filename}`);
            return res.backup;
          }}
          onDownloadBackup={async (filename) => {
            try {
              const blob = await client().downloadBackupBlob(filename);
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = filename;
              document.body.appendChild(a);
              a.click();
              a.remove();
              window.setTimeout(() => URL.revokeObjectURL(url), 5000);
              showToast(`Downloaded ${filename}`);
            } catch (e) {
              showToast(`Download failed: ${e instanceof Error ? e.message : String(e)}`);
            }
          }}
          onOpenImport={(src) => setImportModalSource(src ?? "obsidian")}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />
      </Show>

      <Show when={publishModalPage()}>
        {(page) => (
          <Show when={workspace()}>
            {(ws) => (
              <Loading fallback={null}>
                <PublishSiteModal
                  page={page()}
                  allNodes={nonTemplateNodes()}
                  onClose={() => setPublishNodeId(null)}
                  onGetShare={() => client().getPageShare(ws().id, page().id)}
                  onSaveShare={(patch) => client().upsertPageShare(ws().id, page().id, patch)}
                  onRevokeShare={async () => {
                    await client().revokePageShare(ws().id, page().id);
                  }}
                  onPushRemote={() => client().pushPublishSite(ws().id, page().id)}
                  publicUrlFor={(cfg) => client().publicSiteUrl(cfg)}
                  exportUrl={client().publishExportUrl(ws().id, page().id)}
                  onToast={(msg) => showToast(msg)}
                  onChanged={() => void refreshAutoRemoteSites()}
                />
              </Loading>
            )}
          </Show>
        )}
      </Show>

      <Show when={importModalSource() && workspace()}>
        {(ws) => (
          <Loading fallback={null}>
            <ImportVaultModal
              initialSource={importModalSource()!}
              client={client()}
              workspaceId={ws().id}
              currentPage={currentPage() ?? null}
              onClose={() => setImportModalSource(null)}
              onCompleted={async (createdPageId, summary) => {
                const ws = workspace();
                if (!ws) return;
                const [nodesRes, blocksRes] = await Promise.all([
                  client().listNodes(ws.id),
                  client().listAllBlocks(ws.id),
                ]);
                setRawNodes(nodesRes.nodes);
                setAllBlocks(blocksRes.blocks);
                if (createdPageId !== null) {
                  const target = nodesRes.nodes.find((n) => n.id === createdPageId);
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
          onEmptyTrash={() => void confirmAndEmptyTrash()}
          onRestoreNode={(item) => void restoreTrashedNode(item)}
          onPermanentlyDeleteNode={(item) => void permanentlyDeleteNode(item)}
          onPermanentlyDeleteOrphans={(list) => void permanentlyDeleteNodes(list)}
          trashedBlocks={trashedBlocks()}
          onOpen={() => void refreshTrashedBlocks()}
          onRestoreBlock={(b) => void restoreTrashedBlock(b)}
          onPermanentlyDeleteBlock={(b) => void purgeTrashedBlock(b)}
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
              onDownloadPdf={
                workspace() && rm().output.id > 0
                  ? async (params) => {
                      const ws = workspace();
                      if (!ws) return;
                      showToast(`Generating PDF for “${rm().output.name}”…`, false, 30_000);
                      try {
                        const res = await client().renderReport(ws.id, rm().output.id, { params });
                        const { downloadFile } = await import("./exporting");
                        downloadFile(res.filename, res.bytes, res.mime);
                        showToast(
                          res.note
                            ? `Downloaded ${res.filename} (${res.note})`
                            : `Downloaded ${res.filename}`,
                          false,
                          4500,
                        );
                      } catch (e) {
                        const msg = e instanceof Error ? e.message : String(e);
                        showToast(`Could not render PDF (${msg}) — use Print to save as PDF`, false, 5000);
                      }
                    }
                  : undefined
              }
              onNotify={showToast}
            />
          </Loading>
        )}
      </Show>

      <Show when={insertTemplateModal()}>
        {(st) => (
          <Loading fallback={null}>
            <InsertTemplateModal
              state={st()}
              templates={insertableTemplatesForTarget(st().targetNode)}
              schemaFieldNames={schemaFieldNamesForNode(st().targetNode)}
              allBlocks={allBlocks()}
              onClose={() => setInsertTemplateModal(null)}
              onConfirm={runInsertTemplate}
            />
          </Loading>
        )}
      </Show>

      <Show when={composerModal()}>
        {(st) => (
          <Loading fallback={null}>
            <NoteComposerModal
              state={st()}
              allNodes={nonTemplateNodes()}
              onClose={() => setComposerModal(null)}
              onExtract={handleExtractToPage}
              onMerge={handleMergeIntoPage}
            />
          </Loading>
        )}
      </Show>

      <Show when={openTasksOpen()}>
        <Loading fallback={null}>
          <OpenTasksModal
            nodes={nonTemplateNodes()}
            onClose={() => setOpenTasksOpen(false)}
            onOpenNode={(n, heading) => {
              openNode(n);
              if (heading) setPendingHeadingTarget({ nodeId: n.id, heading });
            }}
            onOpenNodeNewTab={openNodeInNewTab}
            onToggleTask={(node, nextBody) => void handleQuickBodyChange(node, nextBody)}
          />
        </Loading>
      </Show>

      <Show when={unresolvedLinksOpen()}>
        <Loading fallback={null}>
          <UnresolvedLinksModal
            nodes={nonTemplateNodes()}
            allBlocks={allBlocks()}
            activeNode={
              peekNode() ??
              (focusedTab()?.containerId
                ? (nodesById().get(focusedTab()!.containerId) ?? null)
                : null) ??
              currentPage()
            }
            onClose={() => setUnresolvedLinksOpen(false)}
            onOpenNode={openNode}
            onOpenNodeNewTab={openNodeInNewTab}
            onCreateStubs={(items) => createStubNotes(items)}
          />
        </Loading>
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
            try {
              for (const note of notesToImport) {
                const created = await client().createNode(ws.id, {
                  title: note.title,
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
            } catch (e) {
              if (createdAll.length > 0) {
                setNodes((prev) => [...prev, ...createdAll]);
              }
              showToast(`Import failed: ${e instanceof Error ? e.message : String(e)}`, false, 5000);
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
            {/* A text page takes the rows into its text; a collection page as its rows. */}
            <Show when={currentPage() && !isCollectionPage(currentPage()!) ? currentPage() : null}>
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
            <Show when={currentPage() && isCollectionPage(currentPage()!) ? currentPage() : null}>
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
                    if (ids.length > 0) void handleDropNodesOnPage(ids, cont().id);
                  }}
                >
                  <span>▣</span>
                  <span>Move to {cont().title}</span>
                </div>
              )}
            </Show>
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
      <Show when={activityFeedOpen() && workspace()}>
        {(ws) => (
          <Loading>
            <ActivityFeedModal
              workspaceName={ws().name}
              nodesById={nodesById()}
              loadEvents={async () => (await client().listRecentEvents(ws().id, 120)).events ?? []}
              onOpenNode={(n) => openNode(n)}
              onClose={() => setActivityFeedOpen(false)}
            />
          </Loading>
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

    </>
  );
}
