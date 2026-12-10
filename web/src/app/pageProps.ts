// Props shared by every place that shows a page, container settings, an empty
// tab or a layout canvas; each call site adds its own navigation.

import type { Accessor, Setter } from "solid-js";
import {
  isTemplateNode,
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
  type TrackrNode,
  type Workspace,
} from "../api";
import type { AutomationsPageProps } from "../AutomationsView";
import type { PaletteMode } from "../CommandPalette";
import type { ContainerSettingsTab, ContainerSettingsViewProps } from "../ContainerSettingsView";
import type { GridCanvasProps } from "../GridCanvas";
import type { NodePageViewProps } from "../NodePageView";
import type { PeekEditKey } from "../PagePeek";
import { pageViewOf } from "../pageView";
import type { ContainerReportDef, ImportedEntry } from "../reports";
import type {
  AddBlockKind,
  NewPageModalState,
  CreateModalState,
  ModelModalState,
  MoveParentTarget,
} from "./modalState";
import { nodeIconOf } from "./workspaceHelpers";
import { rowOrderSiblings } from "./nodeInheritance";

export interface PagePropsDeps {
  nodes: Accessor<TrackrNode[]>;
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
  owningCollectionsForNode: (node: TrackrNode) => ContainerBlock[];
  handleAddCollectionPropertyFromPage: (node: TrackrNode, spec: CollectionFieldSpec) => void;
  activeUrl: Accessor<string>;
  docBlocksForNode: (nodeId: number) => ContainerBlock[];
  allBlocks: Accessor<ContainerBlock[]>;
  openNodeInNewTab: (n: TrackrNode) => void;
  openTagSearch: (tag: string) => void;
  openModelEditorByName: (modelName: string, autoAddField?: boolean, scopeNodeId?: number | null) => void;
  handleUpdateNodeModels: (node: TrackrNode, nextModels: string[]) => Promise<void>;
  handleQuickRename: (node: TrackrNode, nextTitle: string) => Promise<void>;
  handleQuickBodyChange: (node: TrackrNode, nextBody: string) => Promise<void>;
  finishUploadInNode: (nodeId: number, placeholder: string, replacement: string) => Promise<void>;
  handleQuickPropChange: (node: TrackrNode, key: string, val: PropValue) => Promise<void>;
  handleSavePageAsTemplate: (node: TrackrNode) => Promise<void>;
  handleToggleDefaultTemplateNode: (node: TrackrNode) => Promise<void>;
  handleUseTemplateNode: (tplNode: TrackrNode) => Promise<void>;
  togglePin: (id: number, label?: string) => void;
  handlePromoteChecklistLine: (node: TrackrNode, lineText: string, lineIdx: number) => Promise<void>;
  setMoveNodeTarget: Setter<TrackrNode | null>;
  handleUploadFile: (file: File, nodeId?: number) => Promise<Attachment | null>;
  handleListAttachments: (nodeId: number) => Promise<Attachment[]>;
  handleDeleteAttachment: (attachmentId: number) => Promise<boolean>;
  handleAddDocCollection: (hostNode: TrackrNode, opts?: { title?: string; model?: string; viewType?: BaseViewStyle; scope?: "local" | "global"; }) => Promise<ContainerBlock | null>;
  handleAddDocContainer: (hostNode: TrackrNode, opts?: { containerId?: number; title?: string; }) => Promise<ContainerBlock | null>;
  handleAddDocNode: (hostNode: TrackrNode, targetNode: TrackrNode) => Promise<ContainerBlock | null>;
  handleCreateSubPageInNode: (hostNode: TrackrNode, title?: string) => Promise<ContainerBlock | null>;
  handleAddDocColumns: (hostNode: TrackrNode) => Promise<ContainerBlock | null>;
  handleAddDocSection: (hostNode: TrackrNode, title?: string) => Promise<ContainerBlock | null>;
  handleAddDocButton: (hostNode: TrackrNode) => Promise<ContainerBlock | null>;
  handleAddDocCanvas: (hostNode: TrackrNode) => Promise<ContainerBlock | null>;
  handleRunButtonBlock: (blk: ContainerBlock) => void;
  commitBlock: (b: ContainerBlock, recordHistory?: boolean) => Promise<void>;
  setEditBlockModal: Setter<ContainerBlock | null>;
  setMoveParentTarget: Setter<MoveParentTarget | null>;
  handleDeleteBlock: (blockId: number) => Promise<void>;
  handleQuickCreate: (opts: { title: string; kind: "container" | "doc" | "item"; parentId?: number; model?: string; models?: string[]; body_md?: string; props?: Record<string, PropValue>; templateNodeId?: number; }) => Promise<void>;
  handleDeletePageNode: (node: TrackrNode) => Promise<void>;
  handleDuplicateNode: (node: TrackrNode) => Promise<void>;
  upsertCollectionField: (b: ContainerBlock, spec: CollectionFieldSpec, prevName?: string, choiceRenames?: Record<string, string>) => Promise<void>;
  renameExtraFieldOnBlock: (b: ContainerBlock, oldName: string, newName: string) => Promise<void>;
  deleteExtraFieldOnBlock: (b: ContainerBlock, fieldName: string) => Promise<void>;
  handleCreateItemFromTemplate: (b: ContainerBlock, tpl: CollectionItemTemplate, extraProps?: Record<string, PropValue>) => Promise<void>;
  handleNewCollectionTemplate: (b: ContainerBlock) => Promise<void>;
  handleEditCollectionTemplate: (b: ContainerBlock, tpl: CollectionItemTemplate) => Promise<void>;
  handleDeleteCollectionTemplate: (b: ContainerBlock, tpl: CollectionItemTemplate) => Promise<void>;
  handleSaveCollectionTemplates: (b: ContainerBlock, nextTemplates: CollectionItemTemplate[]) => Promise<void>;
  handleDropNodesToCollectionBlock: (nodeIds: number[], targetBlock: ContainerBlock) => Promise<void>;
  handleDropNodesToContainer: (nodeIds: number[], targetContainerId: number, opts?: { sectionId?: number; }) => Promise<void>;
  handleDropNodesToHostPage: (nodeIds: number[], hostNode: TrackrNode) => Promise<number[]>;
  setModalError: Setter<string>;
  setCreateModal: Setter<CreateModalState | null>;
  workspace: Accessor<Workspace | null>;
  settingsSection: Accessor<ContainerSettingsTab>;
  setSettingsSection: Setter<ContainerSettingsTab>;
  showToast: (msg: string, canUndo?: boolean) => void;
  canvasBlocksForNode: (nodeId: number) => ContainerBlock[];
  templates: Accessor<ContainerTemplate[]>;
  saveCurrentContainerAsTemplate: (name: string, description?: string, source?: TrackrNode | null) => Promise<void>;
  deleteTemplate: (tpl: ContainerTemplate) => Promise<void>;
  openBlueprint: () => Promise<void>;
  setModelModal: Setter<ModelModalState | null>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  handleDeleteModel: (m: Model) => Promise<void>;
  handleBulkImport: (entries: ImportedEntry[], opts: { targetModel?: string; targetCollectionTag?: string; }) => Promise<void>;
  containerReports: Accessor<ContainerReportDef[]>;
  saveContainerReport: (def: Omit<ContainerReportDef, "id" | "containerId">, existingId?: number) => Promise<void>;
  deleteContainerReport: (out: ContainerReportDef) => Promise<void>;
  studioRequest: Accessor<number | "new" | null>;
  setStudioRequest: Setter<number | "new" | null>;
  automationPageProps: (containerId: () => number | null) => AutomationsPageProps;
  pinnedIds: Accessor<number[]>;
  recentIds: Accessor<number[]>;
  rootPages: Accessor<TrackrNode[]>;
  setPaletteMode: Setter<PaletteMode | null>;
  setQuickCaptureOpen: Setter<boolean>;
  instantCreateDoc: (title?: string, sectionId?: number, host?: TrackrNode | null) => Promise<void>;
  setNewPageModal: Setter<NewPageModalState | null>;
  openDailyNote: () => Promise<void>;
  editLayout: Accessor<boolean>;
  setEditLayout: Setter<boolean>;
  openCollectionInNewTab: (blk: ContainerBlock) => void;
  openDocTileAsPage: (b: ContainerBlock, inNewTab?: boolean) => Promise<void>;
  openWikilink: (targetTitle: string, inNewTab?: boolean) => Promise<void>;
  instantCreateCanvasDiagram: (title?: string, sectionId?: number, host?: TrackrNode | null) => Promise<void>;
  handleQuickInsertBlock: (preset: "tasks" | "notes" | "checklist" | "button_new" | "button_daily" | "section" | "container", sectionId?: number, host?: TrackrNode | null) => Promise<void>;
  handleMaterializeAutoBase: (nextViews: SavedBaseView[], nextActiveId: string, host?: TrackrNode | null) => Promise<void>;
  handleSaveDocBlock: (b: ContainerBlock, body: string) => Promise<void>;
  commitBlocks: (updates: ContainerBlock[], label?: string) => Promise<void>;
  openAddBlock: (kind: AddBlockKind, opts?: { hostId?: number; sectionId?: number | null; }) => void;
  triggerAutomationById: (id: number) => void;
  addExtraFieldToBlock: (b: ContainerBlock, fieldName: string) => void;
  handlePromoteCollectionToModel: (block: ContainerBlock) => Promise<void>;
  defaultPageTemplateId: Accessor<string>;
  setDefaultPageTemplate: (tplId: string | null) => void;
  handleCreateDocFromTemplate: (tpl: PageTemplate, parent?: TrackrNode | null) => Promise<void>;
  createChildPage: (parent: TrackrNode | null) => Promise<{ page: TrackrNode; tiled: boolean } | null>;
  handleNewPageTemplate: () => Promise<void>;
  handleEditPageTemplate: (tpl: PageTemplate) => Promise<void>;
  handleDeletePageTemplate: (tpl: PageTemplate) => Promise<void>;
  handleCopyNodes: (list: TrackrNode[], mode?: "copy" | "cut") => void;
  handlePasteNodes: (opts: { parentId?: number; kind?: "container" | "doc" | "item"; model?: string; collectionTag?: string; defaultProps?: Record<string, PropValue>; overrideProps?: Record<string, PropValue>; }) => Promise<TrackrNode[]>;
  itemClipboard: Accessor<{ mode: "copy" | "cut"; items: TrackrNode[]; } | null>;
  handleMoveNode: (node: TrackrNode, targetContainerId: number) => Promise<void>;
  handleBulkDeleteNodes: (targets: TrackrNode[]) => Promise<void>;
  handlePromoteCollectionBlock: (b: ContainerBlock) => Promise<void>;
}

export function createPageProps(deps: PagePropsDeps) {
  const {
    nodes, handleRunReportById, modelsForScope, formsForScope, collectionFieldsForNode,
    pageTemplates, collectionDefaultFullWidthForNode, siblingsForNode, pendingHeadingTarget, pendingPageEdit, setPendingPageEdit,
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
    automationPageProps, pinnedIds, recentIds, rootPages, setPaletteMode, setQuickCaptureOpen,
    instantCreateDoc, setNewPageModal, openDailyNote, editLayout, setEditLayout,
    openCollectionInNewTab, openDocTileAsPage, openWikilink, instantCreateCanvasDiagram,
    handleQuickInsertBlock, handleMaterializeAutoBase, handleSaveDocBlock, commitBlocks,
    openAddBlock, triggerAutomationById, addExtraFieldToBlock, handlePromoteCollectionToModel,
    defaultPageTemplateId, setDefaultPageTemplate, handleCreateDocFromTemplate,
    handleNewPageTemplate, handleEditPageTemplate, handleDeletePageTemplate, handleCopyNodes,
    handlePasteNodes, itemClipboard, handleMoveNode, handleBulkDeleteNodes,
    handlePromoteCollectionBlock, createChildPage,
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
    return {
      get node() { return node(); },
      get allNodes() { return nodes(); },
      onRunReportById: (id: number) => void handleRunReportById(id),
      get availableModels() { return modelsForScope(node().id); },
      get formsByModel() { return formsForScope(node().id); },
      get collectionFields() { return collectionFieldsForNode(node()); },
      get pageTemplates() { return pageTemplates(); },
      get defaultFullWidth() { return collectionDefaultFullWidthForNode(node(), sourceBlockId()); },
      get siblingNodes() {
        return rowOrderSiblings(node(), rowOrder(), nodes()) ?? siblingsForNode(node(), sourceBlockId());
      },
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
      onMoveContainer: () => setMoveNodeTarget(container()),
      onSaveLayoutTemplate: async (name: string) => {
        const target = container();
        // A layout keeps its blocks as a layout template; a text page its text as a page template.
        const view = pageViewOf(target);
        if (view === "layout" || view === "collection") {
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
      get rootPages() { return rootPages(); },
      nodeIconOf,
      onOpenQuickOpen: () => setPaletteMode("open"),
      onOpenQuickCapture: () => setQuickCaptureOpen(true),
      onNewPage: () => void instantCreateDoc(),
      onNewContainer: () => {
        setModalError("");
        setNewPageModal({ parentId: null, parentLabel: "" });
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
      get siblingNodes() { return siblingsForNode(host()); },
      onNewChildPage: (parent: TrackrNode) => createChildPage(parent),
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
      onUpdateBody: (n: TrackrNode, b: string) => void handleQuickBodyChange(n, b),
      onFinishUploadInNode: (id: number, ph: string, rep: string) => void finishUploadInNode(id, ph, rep),
      onListAttachments: handleListAttachments,
      onDeleteAttachment: handleDeleteAttachment,
      onClickTag: openTagSearch,
      onPromoteChecklistLine: ((n, txt, idx) => void handlePromoteChecklistLine(n, txt, idx)) satisfies GridCanvasProps["onPromoteChecklistLine"],
      onAddDocCollection: handleAddDocCollection,
      onAddDocContainer: handleAddDocContainer,
      onCreateSubPage: handleCreateSubPageInNode,
      onAddDocButton: handleAddDocButton,
      onAddDocCanvas: handleAddDocCanvas,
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
      get settingsCount() { return workflowCountForNode(host().id); },
      get availableModels() { return modelsForScope(host().id); },
      onUpdateModels: (n: TrackrNode, nextModels: string[]) => void handleUpdateNodeModels(n, nextModels),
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
        setNewPageModal({ parentId: target.id, parentLabel: target.title, initialView: "collection" });
      },
      onCreateChild: ((opts) => {
        setModalError("");
        const targetParentId = opts.parentId ?? host().id;
        const targetParent = nodes().find((n) => n.id === targetParentId) ?? host();
        if (opts.kind === "container") {
          setNewPageModal({ parentId: targetParent.id, parentLabel: targetParent.title });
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
      onCreateDocFromTemplate: (tpl: PageTemplate) => void handleCreateDocFromTemplate(tpl, host()),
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
      onMoveContainerNode: (c: TrackrNode) => setMoveNodeTarget(c),
      onDropNodesToContainer: ((ids, cid, opts) => void handleDropNodesToContainer(ids, cid, opts)) satisfies GridCanvasProps["onDropNodesToContainer"],
      onDropNodesToCollectionBlock: (ids: number[], blk: ContainerBlock) => void handleDropNodesToCollectionBlock(ids, blk),
    } satisfies Partial<GridCanvasProps>;
  }

  return {
    sharedPageProps, sharedSettingsProps, sharedEmptyTabProps, sharedCanvasProps,
  };
}
