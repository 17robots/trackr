import { createContext, useContext, type Accessor, type Setter } from "solid-js";
import type {
  CollectionFieldSpec,
  MatchPreview,
  Model,
  ModelForm,
  PageBlock,
  PageTemplate,
  PropValue,
  TrackrClient,
  TrackrNode,
  TrashedBlock,
  VaultConnection,
  Workspace,
} from "../api";
import type { createAutomationActions } from "../app/automationActions";
import type {
  AddBlockKind,
  AddBlockScope,
  AutoModalState,
  CreateModalState,
  HistoryEntry,
  ModelModalState,
  MoveParentTarget,
  NewPageModalState,
  PeekState,
} from "../app/modalState";
import type { createPageProps } from "../app/pageProps";
import type { NodesUpdate } from "../app/workspaceHelpers";
import type { SavedSearch } from "../app/workspaceSettings";
import type { Automation } from "../automations/model";
import type { ReportOption } from "../AutomationsView";
import type { PaletteMode } from "../CommandPalette";
import type { ExtractPlan } from "../editor/noteComposer";
import type { OpenDisplayMode } from "../NodePageView";
import type { PeekEditKey } from "../PagePeek";
import type { PageSettingsTab } from "../PageSettingsView";
import type { PageView } from "../pageView";
import type { CaptureCollectionTarget } from "../paletteHelpers";
import type { ReportDef } from "../reports";
import type { ContainerTab, ScaleId, ThemeId, WorkspaceTab } from "../workspacePrefs";
import type { ModelFieldRename } from "./ModelEditorModal";
import type { InsertTemplateModalState } from "./InsertTemplateModal";
import type { NewPageChoice } from "./NewPageModal";
import type { NoteComposerState } from "./NoteComposerModal";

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
  openGraphView: (focusNodeId: number | null, opts?: { inNewTab?: boolean; inSplit?: boolean }) => void;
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
  submitCreateNodeModal: (
    cm: Accessor<CreateModalState>,
    data: {
      title: string;
      model: string;
      props: Record<string, PropValue>;
      body_md: string;
      template?: PageTemplate | null;
      view?: PageView | null;
    },
    opts?: { keepOpen?: boolean } | undefined,
  ) => Promise<void>;
  addBlockKind: Accessor<AddBlockKind | null>;
  addBlockHostId: Accessor<number | null>;
  addBlockScope: Accessor<AddBlockScope | null>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  treePages: Accessor<TrackrNode[]>;
  workspaceCollections: (excludeBlockId?: number) => { block: PageBlock; containerTitle: string; title: string }[];
  automations: Accessor<Automation[]>;
  hostReports: Accessor<ReportDef[]>;
  setAddBlockKind: Setter<AddBlockKind | null>;
  handleAddBlock: (input: {
    kind: string;
    title: string;
    config_dcf: string;
    existingPageId?: number;
    starter?: string;
    ownPage?: boolean;
  }) => Promise<void>;
  editBlockModal: Accessor<PageBlock | null>;
  currentPageId: () => number | null;
  setEditBlockModal: Setter<PageBlock | null>;
  commitBlock: (b: PageBlock, recordHistory?: boolean) => Promise<void>;
  modelModal: Accessor<ModelModalState | null>;
  settingsHostNode: Accessor<TrackrNode | null>;
  formsByModelId: Accessor<Record<number, ModelForm>>;
  setModelModal: Setter<ModelModalState | null>;
  saveModelModal: (
    mm: Accessor<ModelModalState>,
    name: string,
    schemaDcf: string,
    scopeNodeId: number | null,
    fieldRenames?: ModelFieldRename[],
  ) => Promise<void>;
  handleDeleteModel: (m: Model) => Promise<void>;
  handleUpdateNodeModels: (node: TrackrNode, nextModels: string[]) => Promise<void>;
  templatesNodeId: Accessor<number | null>;
  ensureTemplatesFolder: () => Promise<number | null>;
  autoModal: Accessor<AutoModalState | null>;
  automationPageOptions: Accessor<{ value: string; label: string }[]>;
  automationCollections: Accessor<{ value: string; label: string }[]>;
  autoActions: ReturnType<typeof createAutomationActions>;
  automationReports: Accessor<ReportOption[]>;
  automationPages: Accessor<{ value: string; label: string }[]>;
  automationCollectionBlocks: Accessor<{ value: string; label: string }[]>;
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
  setPendingHeadingTarget: Setter<{ nodeId: number; heading: string } | null>;
  openNodeInNewTab: (n: TrackrNode) => void;
  paletteMode: Accessor<PaletteMode | null>;
  paletteInitialQuery: Accessor<string>;
  vimMode: Accessor<boolean>;
  toggleVimMode: () => void;
  focusedTab: () => WorkspaceTab | null;
  openVaultHealthView: (opts?: { inNewTab?: boolean; inSplit?: boolean }) => void;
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
  setNodes: (next: NodesUpdate) => void;
  handleSavePageAsTemplate: (node: TrackrNode) => Promise<void>;
  openAutomationEditor: (initial: Automation | null, containerId?: number) => void;
  setStudioRequest: Setter<number | "new" | null>;
  openAddBlock: (kind: AddBlockKind, opts?: { hostId?: number; scope?: AddBlockScope }) => void;
  setSidebarCollapsed: (next: boolean) => void;
  setShortcutsOpen: Setter<boolean>;
  setAppSettingsSection: Setter<import("../app/overlayState").AppSettingsSection>;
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
  setNewItemOpen: Setter<boolean>;
  newItemPrefill: Accessor<{ title: string; body: string } | null>;
  setNewItemPrefill: Setter<{ title: string; body: string } | null>;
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
  runHistoryGroup?: <T>(label: string, fn: () => Promise<T>) => Promise<T>;
  setMoveNodeTarget: Setter<TrackrNode | null>;
  newItemOpen: Accessor<boolean>;
  allCollectionTargets: () => CaptureCollectionTarget[];
  expandedBlockId: () => number | null;
  handleNewItemSubmit: (opts: {
    title: string;
    body_md: string;
    containerId: number | null;
    collectionBlockId: number | null;
    openAfter?: boolean;
  }) => Promise<TrackrNode | null>;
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
  pageMenu: Accessor<{ page: TrackrNode; left: number; top: number } | null>;
  isPinned: (id: number) => boolean;
  setPageMenu: Setter<{ page: TrackrNode; left: number; top: number } | null>;
  openInNewTab: (opts: {
    containerId: number;
    containerTab?: ContainerTab;
    expandedBlockId?: number | null;
    graphFocusNodeId?: number | null;
  }) => void;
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
  confirmDialog: Accessor<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    resolve: (ok: boolean) => void;
  } | null>;
  setConfirmDialog: Setter<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    resolve: (ok: boolean) => void;
  } | null>;
  askConfirm: (opts: {
    title: string;
    message: string;
    confirmLabel?: string;
    danger?: boolean;
  }) => Promise<boolean>;
  appSettingsOpen: Accessor<boolean>;
  appSettingsSection: Accessor<import("../app/overlayState").AppSettingsSection>;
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
  removeSavedSearch: (id: string) => void;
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
  runReportModal: Accessor<{ output: ReportDef; container: TrackrNode } | null>;
  formsForScope: (scopeNodeId: number | null) => Record<string, ModelForm>;
  setRunReportModal: Setter<{ output: ReportDef; container: TrackrNode } | null>;
  blueprintModal: Accessor<string | null>;
  setBlueprintModal: Setter<string | null>;
  extractDockHover: Accessor<string | null>;
  setExtractDockHover: Setter<string | null>;
  handleDropNodesToHostPage: (nodeIds: number[], hostNode: TrackrNode) => Promise<number[]>;
  handleDropNodesOnPage: (nodeIds: number[], targetPageId: number) => Promise<void>;
}

export interface AppModalsRuntimeCtx {
  ctx: AppModalsCtx;
  insertTemplateModal: Accessor<InsertTemplateModalState | null>;
  setInsertTemplateModal: Setter<InsertTemplateModalState | null>;
  modelsManagerOpen: Accessor<boolean>;
  setModelsManagerOpen: Setter<boolean>;
  schemaFieldNamesForNode: (node: TrackrNode) => Set<string>;
  insertableTemplatesForTarget: (node: TrackrNode) => PageTemplate[];
  runInsertTemplate: (opts: {
    template: PageTemplate;
    propPatch: Record<string, PropValue>;
    attachModels?: string[];
    targetNode: TrackrNode;
    fromPeek: boolean;
    promptValues?: Record<string, string>;
  }) => Promise<void>;
}

export const AppModalsContext = createContext<AppModalsRuntimeCtx>();

export function useAppModals(): AppModalsRuntimeCtx {
  return useContext(AppModalsContext);
}
