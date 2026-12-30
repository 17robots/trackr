// Props shared by every place that shows a page, page settings or an empty
// tab; each call site adds its own navigation.

import { createMemo, type Accessor, type Setter } from "solid-js";
import {
  encodeFlatDcf,
  isTemplateNode,
  parseFlatDcf,
  type Attachment,
  type CollectionFieldSpec,
  type PageTemplate,
  type PageBlock,
  type Model,
  type ModelForm,
  type PresenceViewer,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import type { AutomationsPageProps } from "../AutomationsView";
import type { Automation } from "../automations/model";
import type { PaletteMode } from "../CommandPalette";
import type { PageSettingsTab, PageSettingsViewProps } from "../PageSettingsView";
import type { BlockHandlers } from "../canvas/blockSurface";
import type { NodePageViewProps } from "../NodePageView";
import type { PeekEditKey } from "../PagePeek";
import { isCollectionPage, type PageView } from "../pageView";
import type { ReportDef, ImportedEntry } from "../reports";
import type {
  NewPageModalState,
  CreateModalState,
  ModelModalState,
  MoveParentTarget,
  BodyChangeHow,
} from "./modalState";
import { nodeIconOf } from "./workspaceHelpers";
import { rowOrderSiblings } from "./nodeInheritance";
import { canEdit } from "./access";
import { shallowArrayEqual } from "../reactive";

export interface PagePropsDeps {
  nodes: Accessor<TrackrNode[]>;
  structuralNodes?: Accessor<TrackrNode[]>;
  handleRunReportById: (reportId: number) => Promise<void>;
  modelsForScope: (scopeNodeId: number | null) => Model[];
  formsForScope: (scopeNodeId: number | null) => Record<string, ModelForm>;
  collectionFieldsForNode: (node: TrackrNode) => CollectionFieldSpec[];
  pageTemplates: () => PageTemplate[];
  collectionDefaultFullWidthForNode: (node: TrackrNode | null | undefined, sourceBlockId?: number) => boolean;
  siblingsForNode: (node: TrackrNode, sourceBlockId?: number) => TrackrNode[];
  pendingHeadingTarget: Accessor<{ nodeId: number; heading: string; } | null>;
  pendingPageEdit: Accessor<{ nodeId: number; how: PeekEditKey; } | null>;
  setPendingPageEdit: (next: { nodeId: number; how: PeekEditKey } | null) => void;
  vimMode: Accessor<boolean>;
  templateContextLabelForNode: (node: TrackrNode) => string | undefined;
  isTemplateNodeDefault: (node: TrackrNode) => boolean;
  isPinned: (id: number) => boolean;
  workflowCountForNode: (nodeId: number) => number;
  collectionBadgeLabelForNode: (node: TrackrNode) => string;
  presenceViewersForNode: (nodeId: number) => PresenceViewer[];
  owningCollectionsForNode: (node: TrackrNode) => PageBlock[];
  handleAddCollectionPropertyFromPage: (node: TrackrNode, spec: CollectionFieldSpec) => void;
  activeUrl: Accessor<string>;
  docBlocksForNode: (nodeId: number) => PageBlock[];
  allBlocks: Accessor<PageBlock[]>;
  openNodeInNewTab: (n: TrackrNode) => void;
  setPublishNodeId?: Setter<number | null>;
  openTagSearch: (tag: string) => void;
  openModelEditorByName: (modelName: string, autoAddField?: boolean, scopeNodeId?: number | null) => void;
  handleUpdateNodeModels: (node: TrackrNode, nextModels: string[]) => Promise<void>;
  handleQuickRename: (node: TrackrNode, nextTitle: string) => Promise<void>;
  handleQuickBodyChange: (node: TrackrNode, nextBody: string, how?: BodyChangeHow) => Promise<void>;
  finishUploadInNode: (nodeId: number, placeholder: string, replacement: string) => Promise<void>;
  handleQuickPropChange: (node: TrackrNode, key: string, val: PropValue) => Promise<void>;
  handleBatchUpdateProps?: (
    updates: Array<{ node: TrackrNode; patch: Record<string, PropValue> }>,
    label?: string,
  ) => Promise<void>;
  handleSavePageAsTemplate: (node: TrackrNode) => Promise<void>;
  handleToggleDefaultTemplateNode: (node: TrackrNode) => Promise<void>;
  handleUseTemplateNode: (tplNode: TrackrNode) => Promise<void>;
  insertTemplate: NonNullable<NodePageViewProps["onInsertTemplate"]>;
  togglePin: (id: number, label?: string) => void;
  handlePromoteChecklistLine: (node: TrackrNode, lineText: string, lineIdx: number) => Promise<void>;
  setMoveNodeTarget: Setter<TrackrNode | null>;
  handleUploadFile: (file: File, nodeId?: number) => Promise<Attachment | null>;
  handleListAttachments: (nodeId: number) => Promise<Attachment[]>;
  handleDeleteAttachment: (attachmentId: number) => Promise<boolean>;
  handleAddDocCollection: NonNullable<NodePageViewProps["onAddDocCollection"]>;
  handleAddDocPageLink: NonNullable<NodePageViewProps["onAddDocPageLink"]>;
  handleAddDocNode: NonNullable<NodePageViewProps["onAddDocNode"]>;
  handleCreateSubPageInNode: NonNullable<NodePageViewProps["onCreateSubPage"]>;
  handleAddDocButton: NonNullable<NodePageViewProps["onAddDocButton"]>;
  handleAddDocCanvas: NonNullable<NodePageViewProps["onAddDocCanvas"]>;
  handleAddDocMetric: NonNullable<NodePageViewProps["onAddDocMetric"]>;
  handleAddDocQuery: NonNullable<NodePageViewProps["onAddDocQuery"]>;
  handleAddDocTasks: NonNullable<NodePageViewProps["onAddDocTasks"]>;
  handleAddDocForm: NonNullable<NodePageViewProps["onAddDocForm"]>;
  handleRunButtonBlock: (blk: PageBlock) => void;
  automations: Accessor<Automation[]>;
  triggerAutomationById: (id: number, itemId?: number) => void;
  triggerAutomationOnItems: (id: number, itemIds: number[]) => void;
  runAutomationWithInputs: (auto: Automation, inputs: Record<string, string>) => Promise<void> | void;
  commitBlock: (b: PageBlock, recordHistory?: boolean) => Promise<void>;
  setEditBlockModal: Setter<PageBlock | null>;
  setMoveParentTarget: Setter<MoveParentTarget | null>;
  handleDeleteBlock: (blockId: number, done?: (removed: boolean) => void) => Promise<void>;
  performUndo: () => Promise<void>;
  performRedo: () => Promise<void>;
  handleQuickCreate: (opts: { title: string; view?: PageView; parentId?: number; model?: string; models?: string[]; body_md?: string; props?: Record<string, PropValue> }) => Promise<void>;
  handleDeletePageNode: (node: TrackrNode) => Promise<void>;
  handleDuplicateNode: (node: TrackrNode) => Promise<void>;
  upsertCollectionField: (b: PageBlock, spec: CollectionFieldSpec, prevName?: string, choiceRenames?: Record<string, string>) => Promise<void>;
  renameExtraFieldOnBlock: (b: PageBlock, oldName: string, newName: string) => Promise<void>;
  deleteExtraFieldOnBlock: (b: PageBlock, fieldName: string) => Promise<void>;
  createFromTemplate: (tpl: PageTemplate, opts?: { collectionBlock?: PageBlock; extraProps?: Record<string, PropValue>; title?: string; open?: boolean }) => Promise<TrackrNode | null>;
  handleNewCollectionTemplate: (b: PageBlock) => Promise<void>;
  handleEditCollectionTemplate: (tpl: PageTemplate) => void;
  handleDeleteCollectionTemplate: (b: PageBlock, tpl: PageTemplate) => Promise<void>;
  handleDropNodesToCollectionBlock: (nodeIds: number[], targetBlock: PageBlock) => Promise<void>;
  handleDropNodesOnPage: (nodeIds: number[], targetPageId: number) => Promise<void>;
  handleDropNodesToHostPage: NonNullable<NodePageViewProps["onDropNodesToHostPage"]>;
  setModalError: Setter<string>;
  setCreateModal: Setter<CreateModalState | null>;
  client: () => TrackrClient;
  workspace: Accessor<Workspace | null>;
  settingsSection: Accessor<PageSettingsTab>;
  setSettingsSection: Setter<PageSettingsTab>;
  showToast: (msg: string, canUndo?: boolean) => void;
  askConfirm?: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  canvasBlocksForNode: (nodeId: number) => PageBlock[];
  openBlueprint: () => Promise<void>;
  setModelModal: Setter<ModelModalState | null>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  handleDeleteModel: (m: Model) => Promise<void>;
  handleBulkImport: (entries: ImportedEntry[], opts: { targetModel?: string; targetCollectionTag?: string; }) => Promise<void>;
  hostReports: Accessor<ReportDef[]>;
  savePageReport: (def: Omit<ReportDef, "id" | "containerId">, existingId?: number) => Promise<void>;
  deletePageReport: (out: ReportDef) => Promise<void>;
  studioRequest: Accessor<number | "new" | null>;
  setStudioRequest: Setter<number | "new" | null>;
  automationPageProps: (containerId: () => number | null) => AutomationsPageProps;
  pinnedIds: Accessor<number[]>;
  recentIds: Accessor<number[]>;
  rootPages: Accessor<TrackrNode[]>;
  setPaletteMode: Setter<PaletteMode | null>;
  setNewItemOpen: Setter<boolean>;
  instantCreateDoc: (title?: string, host?: TrackrNode | null, openMode?: "current" | "newTab" | "split") => Promise<void>;
  instantCreateCollectionPage: () => Promise<void>;
  instantCreateCanvasDiagram: (title?: string, host?: TrackrNode | null, openMode?: "current" | "newTab" | "split") => Promise<void>;
  setNewPageModal: Setter<NewPageModalState | null>;
  openDailyNote: () => Promise<void>;
  dailyNotesEnabled?: Accessor<boolean>;
  openCollectionInNewTab: (blk: PageBlock) => void;
  openDocTileAsPage: (b: PageBlock, inNewTab?: boolean) => Promise<void>;
  openWikilink: (targetTitle: string, inNewTab?: boolean) => Promise<void>;
  handleQuickInsertBlock: (preset: "tasks" | "notes" | "checklist" | "button_new" | "button_daily", host?: TrackrNode | null) => Promise<void>;
  handleSaveDocBlock: (b: PageBlock, body: string) => Promise<void>;
  commitBlocks: (updates: PageBlock[], label?: string) => Promise<void>;
  addExtraFieldToBlock: (b: PageBlock, fieldName: string) => void;
  handlePromoteCollectionToModel: (
    block: PageBlock,
    customName?: string,
    extraFieldsOverride?: { fields?: import("../api").FormField[]; extraCols?: string[] },
  ) => Promise<void>;
  handleCreatePresetModel: (presetId: string, node: TrackrNode) => Promise<void>;
  createChildPage: (parent: TrackrNode | null) => Promise<TrackrNode | null>;
  handleCopyNodes: (list: TrackrNode[], mode?: "copy" | "cut") => void;
  handlePasteNodes: (opts: { parentId?: number; view?: PageView; model?: string; collectionTag?: string; collectionBlock?: number; defaultProps?: Record<string, PropValue>; overrideProps?: Record<string, PropValue>; }) => Promise<TrackrNode[]>;
  itemClipboard: Accessor<{ mode: "copy" | "cut"; items: TrackrNode[]; } | null>;
  handleMoveNode: (node: TrackrNode, targetPageId: number) => Promise<void>;
  handleBatchMoveNodes?: (nodes: TrackrNode[], targetPageId: number) => Promise<void>;
  handleBulkDeleteNodes: (targets: TrackrNode[]) => Promise<void>;
  handlePromoteCollectionBlock: (b: PageBlock) => Promise<void>;
  handleCreateSourceCollection: (
    host: TrackrNode,
    opts: { title: string; visibility: "private" | "visible" },
  ) => Promise<PageBlock | null>;
  handleSurfaceCollection: (
    page: TrackrNode,
    mode: "here" | "root" | "private",
  ) => Promise<void>;
  discardUnusedBackingList: (sourceBlockId: number) => Promise<void>;
  revealNodeInSidebar?: (node: TrackrNode) => void;
  hydrateNodeBody?: (nodeId: number) => Promise<TrackrNode | null> | void;
  onImportObsidian?: () => void;
  onImportNotion?: () => void;
  onOpenMirrorSettings?: () => void;
}

export function createPageProps(deps: PagePropsDeps) {
  const {
    nodes, handleRunReportById, modelsForScope, formsForScope, collectionFieldsForNode,
    pageTemplates, collectionDefaultFullWidthForNode, siblingsForNode, pendingHeadingTarget, pendingPageEdit, setPendingPageEdit,
    vimMode, templateContextLabelForNode, isTemplateNodeDefault, isPinned, workflowCountForNode,
    collectionBadgeLabelForNode, owningCollectionsForNode, handleAddCollectionPropertyFromPage,
    activeUrl, docBlocksForNode, allBlocks, openNodeInNewTab, openTagSearch, openModelEditorByName,
    handleUpdateNodeModels, handleQuickRename, handleQuickBodyChange, finishUploadInNode,
    handleQuickPropChange, handleBatchUpdateProps, handleSavePageAsTemplate, handleToggleDefaultTemplateNode,
    handleUseTemplateNode, insertTemplate, togglePin, handlePromoteChecklistLine, setMoveNodeTarget,
    handleUploadFile, handleListAttachments, handleDeleteAttachment, handleAddDocCollection,
    handleAddDocPageLink, handleAddDocNode, handleCreateSubPageInNode,
    handleAddDocButton, handleAddDocCanvas, handleAddDocMetric, handleAddDocQuery, handleAddDocTasks, handleAddDocForm, handleRunButtonBlock, automations, triggerAutomationById, triggerAutomationOnItems, runAutomationWithInputs, commitBlock,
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
  } = deps;

  // NodePageView props shared by the main pane, the split pane and the Peek
  // Card. Everything here acts on `node`; `sourceBlockId` is the collection block
  // the page was opened from, when known. Each call site adds its own
  // navigation (back, open, siblings, settings, display mode).
  function sharedPageProps(
    node: () => TrackrNode,
    sourceBlockId: () => number | undefined = () => undefined,
    rowOrder: () => number[] | undefined = () => undefined,
  ) {
    const collectionFieldsMemo = createMemo(() => collectionFieldsForNode(node()));
    const siblingNodesMemo = createMemo(
      () => rowOrderSiblings(node(), rowOrder(), (deps.structuralNodes ?? nodes)()) ?? siblingsForNode(node(), sourceBlockId()),
      { equals: shallowArrayEqual },
    );
    return {
      get node() { return node(); },
      get allNodes() { return nodes(); },
      get structuralNodes() { return (deps.structuralNodes ?? nodes)(); },
      onRunReportById: (id: number) => void handleRunReportById(id),
      get availableModels() { return modelsForScope(node().id); },
      get formsByModel() { return formsForScope(node().id); },
      get collectionFields() { return collectionFieldsMemo(); },
      get pageTemplates() { return pageTemplates(); },
      get defaultFullWidth() { return collectionDefaultFullWidthForNode(node(), sourceBlockId()); },
      get siblingNodes() { return siblingNodesMemo(); },
      onNewChildPage: (parent: TrackrNode) => createChildPage(parent),
      get scrollToHeading() {
        const target = pendingHeadingTarget();
        return target?.nodeId === node().id ? target.heading : null;
      },
      get startEdit() {
        const pending = pendingPageEdit();
        return pending?.nodeId === node().id ? pending.how : null;
      },
      onStartedEdit: () => setPendingPageEdit(null),
      get vimMode() { return vimMode(); },
      get templateContextLabel() { return templateContextLabelForNode(node()); },
      get isDefaultTemplate() { return isTemplateNodeDefault(node()); },
      get isPinned() { return isPinned(node().id); },
      get nodeWorkflowCount() { return workflowCountForNode(node().id); },
      get collectionBadgeLabel() { return collectionBadgeLabelForNode(node()); },
      get onAddCollectionProperty() {
        return canEdit() && owningCollectionsForNode(node()).length > 0
          ? handleAddCollectionPropertyFromPage
          : undefined;
      },
      get presenceViewers() { return deps.presenceViewersForNode(node().id); },
      get blobBaseUrl() { return activeUrl(); },
      get docBlocks() { return docBlocksForNode(node().id); },
      get allBlocks() { return allBlocks(); },
      onOpenNodeNewTab: openNodeInNewTab,
      onClickTag: openTagSearch,
      get onEditModel() {
        return canEdit() ? (mName: string) => openModelEditorByName(mName, false, node().id) : undefined;
      },
      get onNewModel() {
        return canEdit()
          ? () => {
              setModalError("");
              setModelModal({ open: true, initial: null, scopeNode: node() });
            }
          : undefined;
      },
      get onCreatePresetModel() {
        return canEdit() ? (presetId: string, n: TrackrNode) => handleCreatePresetModel(presetId, n) : undefined;
      },
      get onUpdateModels() {
        return canEdit() ? (n: TrackrNode, nextModels: string[]) => void handleUpdateNodeModels(n, nextModels) : undefined;
      },
      onUpdateTitle: (n: TrackrNode, t: string) => { if (canEdit()) void handleQuickRename(n, t); },
      onUpdateBody: (n: TrackrNode, b: string, how?: BodyChangeHow) => { if (canEdit()) void handleQuickBodyChange(n, b, how); },
      onFinishUploadInNode: (id: number, ph: string, rep: string) => { if (canEdit()) void finishUploadInNode(id, ph, rep); },
      onUpdateProp: ((n, k, v) => { if (canEdit()) void handleQuickPropChange(n, k, v); }) satisfies NodePageViewProps["onUpdateProp"],
      get onSaveAsTemplate() {
        return canEdit() ? (n: TrackrNode) => void handleSavePageAsTemplate(n) : undefined;
      },
      get onToggleDefaultTemplate() {
        return canEdit() ? (n: TrackrNode) => void handleToggleDefaultTemplateNode(n) : undefined;
      },
      get onUseTemplate() {
        return canEdit() ? (n: TrackrNode) => void handleUseTemplateNode(n) : undefined;
      },
      get onTogglePin() {
        return canEdit() ? (n: TrackrNode) => togglePin(n.id, n.title) : undefined;
      },
      onRevealInSidebar: deps.revealNodeInSidebar,
      onToast: showToast,
      askConfirm,
      get onPromoteChecklistLine() {
        return canEdit() ? (((n, txt, idx) => void handlePromoteChecklistLine(n, txt, idx)) satisfies NodePageViewProps["onPromoteChecklistLine"]) : undefined;
      },
      get onMoveToCollection() {
        return canEdit() ? (n: TrackrNode) => setMoveNodeTarget(n) : undefined;
      },
      get onSurfaceCollection() {
        return canEdit()
          ? (n: TrackrNode, mode: "here" | "root" | "private") => void handleSurfaceCollection(n, mode)
          : undefined;
      },
      get onQuickCreateInSourceCollection() {
        return canEdit()
          ? (targetBlockId: number, title: string) => {
              const srcBlk = allBlocks().find(
                (b) => b.id === targetBlockId && b.kind === "collection",
              );
              if (!srcBlk) return Promise.resolve();
              const srcCfg = parseFlatDcf(srcBlk.config_dcf);
              const srcModel = srcCfg.model || undefined;
              const srcTag = (srcCfg.collection_tag || "").trim();
              return handleQuickCreate({
                title,
                parentId: srcBlk.container_id,
                model: srcModel,
                props: srcTag ? { _collection: srcTag } : {},
              });
            }
          : undefined;
      },
      get onUploadFile() {
        return canEdit() ? handleUploadFile : undefined;
      },
      onListAttachments: handleListAttachments,
      get onDeleteAttachment() {
        return canEdit() ? handleDeleteAttachment : undefined;
      },
      onAddDocCollection: handleAddDocCollection,
      onAddDocPageLink: handleAddDocPageLink,
      onAddDocNode: handleAddDocNode,
      onCreateSubPage: handleCreateSubPageInNode,
      onAddDocButton: handleAddDocButton,
      onAddDocCanvas: handleAddDocCanvas,
      onAddDocMetric: handleAddDocMetric,
      onAddDocQuery: handleAddDocQuery,
      onAddDocTasks: handleAddDocTasks,
      onAddDocForm: handleAddDocForm,
      onInsertTemplate: insertTemplate,
      onDropNodesToHostPage: handleDropNodesToHostPage,
      onCreateVaultPage: canEdit()
        ? async (title: string, bodyMd: string, parentId?: number) => {
            const ws = workspace();
            const clean = title.trim();
            if (!ws || !clean) return null;
            await handleQuickCreate({
              title: clean,
              view: "text",
              parentId: parentId ?? node().id,
              body_md: bodyMd,
            });
            return {
              id: -1,
              workspace_id: ws.id,
              parent_id: parentId ?? node().id,
              kind: "page" as const,
              title: clean,
              body_md: bodyMd,
              view_mode: "text",
              updated_at: new Date().toISOString(),
              models: [],
              props: {},
            };
          }
        : undefined,
      get shareActions() {
        const ws = workspace();
        const cur = node();
        if (!ws || isTemplateNode(cur)) return undefined;
        return {
          getShare: async () => {
            const r = await client().getPageShare(ws.id, cur.id);
            return { shared: r.shared, url: r.token ? client().publicShareUrl(r.token) : undefined };
          },
          createShare: async () => {
            const r = await client().createPageShare(ws.id, cur.id);
            return { shared: r.shared, url: r.token ? client().publicShareUrl(r.token) : undefined };
          },
          revokeShare: async () => {
            await client().revokePageShare(ws.id, cur.id);
          },
          openStudio: deps.setPublishNodeId ? () => deps.setPublishNodeId!(cur.id) : undefined,
          onToast: (msg: string) => showToast(msg),
        };
      },
      blockHandlers: sharedBlockProps(node),
    } satisfies Partial<NodePageViewProps>;
  }

  // PageSettingsView props shared by both panes' page settings. Everything
  // here acts on `page`; each call site adds its own back, delete, browse and
  // open navigation.
  function sharedSettingsProps(page: () => TrackrNode) {
    const settingsTemplates = createMemo(() => nodes().filter(isTemplateNode), {
      equals: shallowArrayEqual,
    });
    return {
      get page() { return page(); },
      get workspaceId() { return workspace()?.id ?? 1; },
      get apiBaseUrl() { return activeUrl(); },
      get section() { return settingsSection(); },
      onChangeSection: setSettingsSection,
      onNotify: showToast,
      get canvasBlocks() { return canvasBlocksForNode(page().id); },
      get allBlocks() { return allBlocks(); },
      get allNodes() { return nodes(); },
      get templates() { return settingsTemplates(); },
      get models() { return modelsForScope(page().id); },
      get formsByModel() { return formsForScope(page().id); },
      onRenamePage: async (nextTitle: string) => {
        await handleQuickRename(page(), nextTitle);
      },
      onToggleFullWidth: (fw: boolean) => {
        const cur = page();
        if (isCollectionPage(cur)) {
          void handleQuickPropChange(cur, "full_width", fw ? true : "");
          const db = canvasBlocksForNode(cur.id).find((b) => b.kind === "collection");
          if (db) {
            const nextCfg = parseFlatDcf(db.config_dcf);
            nextCfg.item_width = fw ? "full" : "standard";
            void commitBlock({ ...db, config_dcf: encodeFlatDcf(nextCfg) });
          }
          return;
        }
        void handleQuickPropChange(cur, "full_width", fw);
      },
      onToggleHideTitle: (hide: boolean) => void handleQuickPropChange(page(), "_hide_title", hide ? "true" : ""),
      onMovePage: () => setMoveNodeTarget(page()),
      onSaveAsTemplate: () => handleSavePageAsTemplate(page()),
      onDeleteTemplate: (tpl: TrackrNode) => handleDeletePageNode(tpl),
      onExportBlueprint: () => openBlueprint(),
      onNewModel: () => {
        setModalError("");
        setModelModal({ open: true, initial: null, scopeNode: page() });
      },
      onEditModel: (m: Model) => {
        const target = page();
        const sc = m.scope_node_id != null ? (nodesById().get(m.scope_node_id) ?? target) : target;
        setModalError("");
        setModelModal({ open: true, initial: m, scopeNode: sc });
      },
      onDeleteModel: handleDeleteModel,
      onBulkImport: handleBulkImport,
      get reports() { return hostReports(); },
      onSaveReport: savePageReport,
      onDeleteReport: deletePageReport,
      get openStudioFor() { return studioRequest(); },
      onStudioOpened: () => setStudioRequest(null),
      automationProps: automationPageProps(() => page().id),
      onSavePagePolicy: async (encodedJson: string) => {
        await handleQuickPropChange(page(), "_perm_policy", encodedJson);
      },
      onEditBlock: (blk: PageBlock) => setEditBlockModal(blk),
    } satisfies Partial<PageSettingsViewProps>;
  }

  // EmptyTabView props shared by both panes; each pane adds its own open and graph handlers.
  function sharedEmptyTabProps() {
    const liveNodes = (ids: number[]) =>
      ids
        .map((id) => nodesById().get(id))
        .filter((n): n is TrackrNode => Boolean(n && !isTemplateNode(n)));
    return {
      get allNodes() { return nodes(); },
      get pinnedNodes() { return liveNodes(pinnedIds()); },
      get recentNodes() { return liveNodes(recentIds()); },
      get rootPages() { return rootPages(); },
      nodeIconOf,
      onCreatePageWithTitle: (title: string, inNewTab?: boolean) =>
        void instantCreateDoc(title, null, inNewTab ? "newTab" : "current"),
      onOpenQuickOpen: () => setPaletteMode("open"),
      onNewPage: () => setNewItemOpen(true),
      onNewCollectionPage: () => void instantCreateCollectionPage(),
      onNewCanvasPage: () => void instantCreateCanvasDiagram(undefined, null),
      onNewFromTemplate: () => {
        setModalError("");
        setNewPageModal({ parentId: null, parentLabel: "", fromTemplate: true });
      },
      get onOpenDailyNote() {
        return dailyNotesEnabled && !dailyNotesEnabled() ? undefined : () => void openDailyNote();
      },
      onImportObsidian: deps.onImportObsidian,
      onImportNotion: deps.onImportNotion,
      onOpenMirrorSettings: deps.onOpenMirrorSettings,
    };
  }

  // The block handlers every page's blocks use, in the rows of a text page and
  // on a collection page. Everything here acts on `host`.
  function sharedBlockProps(host: () => TrackrNode) {
    return {
      get allBlocks() { return allBlocks(); },
      get allNodes() { return nodes(); },
      get structuralNodes() { return (deps.structuralNodes ?? nodes)(); },
      get formsByModel() { return formsForScope(host().id); },
      onUpdateBody: (n: TrackrNode, b: string, how?: BodyChangeHow) => void handleQuickBodyChange(n, b, how),
      get vimMode() { return vimMode(); },
      onOpenNodeNewTab: openNodeInNewTab,
      onOpenBlockNewTab: openCollectionInNewTab,
      onOpenDocTile: (blk: PageBlock, inNewTab: boolean) => void openDocTileAsPage(blk, inNewTab),
      onOpenWikilink: (t: string, inNewTab?: boolean) => void openWikilink(t, inNewTab),
      onQuickInsertBlock: ((preset) => void handleQuickInsertBlock(preset, host())) satisfies BlockHandlers["onQuickInsertBlock"],
      onSaveDocBlock: (b: PageBlock, body: string) => void handleSaveDocBlock(b, body),
      onCommitBlock: (b: PageBlock) => void commitBlock(b),
      onCommitBlocks: ((bs, lbl) => void commitBlocks(bs, lbl)) satisfies BlockHandlers["onCommitBlocks"],
      onEditBlock: (b: PageBlock) => setEditBlockModal(b),
      onDeleteBlock: (id: number, done?: (removed: boolean) => void) => void handleDeleteBlock(id, done),
      onUndo: () => void performUndo(),
      onRedo: () => void performRedo(),
      onCreateChild: ((opts) => {
        setModalError("");
        const targetParentId = opts.parentId ?? host().id;
        const targetParent = nodes().find((n) => n.id === targetParentId) ?? host();
        setCreateModal({
          parentId: targetParent.id,
          parentLabel: opts.parentLabel || targetParent.title,
          collectionModel: opts.model,
          collectionFields: opts.collectionFields,
          extraFields: opts.extraFields,
          initialProps: opts.initialProps,
          defaultTemplateId: opts.defaultTemplateId,
          startBlank: opts.startBlank,
          collectionBlockId: opts.collectionBlockId,
          initialView: opts.initialView,
        });
      }) satisfies BlockHandlers["onCreateChild"],
      onDeleteNode: (n: TrackrNode) => void handleDeletePageNode(n),
      get blobBaseUrl() { return activeUrl(); },
      onUploadFile: handleUploadFile,
      onQuickCreate: handleQuickCreate,
      onQuickRename: (n: TrackrNode, t: string) => void handleQuickRename(n, t),
      onQuickPropChange: handleQuickPropChange,
      onBatchUpdateProps: handleBatchUpdateProps
        ? (updates, label) => void handleBatchUpdateProps(updates, label)
        : undefined,
      onEditModel: ((mName, autoAdd) => openModelEditorByName(mName, autoAdd, host().id)) satisfies BlockHandlers["onEditModel"],
      onAddExtraField: addExtraFieldToBlock,
      onUpsertCollectionField: ((b, spec, prevName, choiceRenames) =>
        void upsertCollectionField(b, spec, prevName, choiceRenames)) satisfies BlockHandlers["onUpsertCollectionField"],
      onRenameExtraField: (b: PageBlock, oldN: string, newN: string) => void renameExtraFieldOnBlock(b, oldN, newN),
      onDeleteExtraField: (b: PageBlock, fn: string) => void deleteExtraFieldOnBlock(b, fn),
      onPromoteCollectionToModel: (b: PageBlock, customName?: string, extraFieldsOverride?: { fields?: import("../api").FormField[]; extraCols?: string[] }) =>
        handlePromoteCollectionToModel(b, customName, extraFieldsOverride),
      onCreateItemFromTemplate: ((b, tpl, extraProps, opts) =>
        createFromTemplate(tpl, { collectionBlock: b, extraProps, ...opts })) satisfies BlockHandlers["onCreateItemFromTemplate"],
      onNewCollectionTemplate: (b: PageBlock) => void handleNewCollectionTemplate(b),
      onEditCollectionTemplate: ((tpl) => handleEditCollectionTemplate(tpl)) satisfies BlockHandlers["onEditCollectionTemplate"],
      onDeleteCollectionTemplate: ((b, tpl) => void handleDeleteCollectionTemplate(b, tpl)) satisfies BlockHandlers["onDeleteCollectionTemplate"],
      onDuplicateNode: (n: TrackrNode) => void handleDuplicateNode(n),
      onCopyNodes: handleCopyNodes,
      onPasteNodes: handlePasteNodes,
      get copiedItemCount() { return itemClipboard()?.items.length ?? 0; },
      onMoveNode: (n: TrackrNode, targetCid: number) => void handleMoveNode(n, targetCid),
      onBatchMoveNodes: handleBatchMoveNodes
        ? (list: TrackrNode[], targetCid: number) => void handleBatchMoveNodes(list, targetCid)
        : undefined,
      onBulkDeleteNodes: (list: TrackrNode[]) => void handleBulkDeleteNodes(list),
      onMoveCollectionBlock: (b: PageBlock) => setMoveParentTarget({ kind: "block", block: b }),
      onPromoteCollectionBlock: (b: PageBlock) => void handlePromoteCollectionBlock(b),
      onMovePageNode: (c: TrackrNode) => setMoveNodeTarget(c),
      onDropNodesOnPage: ((ids, cid) => void handleDropNodesOnPage(ids, cid)) satisfies BlockHandlers["onDropNodesOnPage"],
      onDropNodesToCollectionBlock: (ids: number[], blk: PageBlock) => void handleDropNodesToCollectionBlock(ids, blk),
      onRunButtonBlock: handleRunButtonBlock,
      get automations() { return automations(); },
      onRunRowAutomation: (autoId: number, nodeId: number) => triggerAutomationById(autoId, nodeId),
      onRunRowAutomationBulk: (autoId: number, nodeIds: number[]) => triggerAutomationOnItems(autoId, nodeIds),
      onRunAutomationWithInputs: (auto: Automation, inputs: Record<string, string>) => runAutomationWithInputs(auto, inputs),
      onCreateSourceCollection: (opts) => handleCreateSourceCollection(host(), opts),
      onSurfaceCollection: (page, mode) => void handleSurfaceCollection(page, mode),
      onDiscardUnusedBackingList: (blockId) => void discardUnusedBackingList(blockId),
      onHydrateNode: deps.hydrateNodeBody,
    } satisfies BlockHandlers;
  }

  return {
    sharedPageProps, sharedSettingsProps, sharedEmptyTabProps,
  };
}
