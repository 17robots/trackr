import { createEffect, createMemo, createSignal, lazy, Loading, onCleanup, onSettled, Show } from "solid-js";
import {
  isComputedField,
  isTemplateNode,
  type Attachment,
  type BaseViewStyle,
  type CollectionFieldSpec,
  type CollectionItemTemplate,
  type ContainerBlock,
  type Model,
  type ModelForm,
  type PageTemplate,
  type PropValue,
  type TrackrNode,
} from "./api";
const DocEmbeddedBlock = lazy(() => import("./DocEmbeddedCollections"), {
  export: "DocEmbeddedBlock",
});
import { runPageKey, type PageKeyActions } from "./pageKeys";
import {
  downloadCanvasFile,
  isCanvasPageNode,
  joinCanvasBody,
  parseCanvasDocument,
  splitCanvasBody,
} from "./canvasDiagram";
import { viewSwitchBlocked, type PageView } from "./pageView";
import { PageHeader } from "./PageHeader";
import { PageMenu } from "./PageMenu";
import { createDraftOwner, createPageBody } from "./PageBody";
import {
  loadPropsCollapsed,
  pageCustomKeys,
  pageModelFields,
  PagePropertiesPanel,
  savePropsCollapsed,
} from "./PagePropertiesPanel";
const CanvasDiagramView = lazy(() => import("./CanvasDiagramView"), {
  export: "CanvasDiagramView",
});

export type OpenDisplayMode = "center" | "side" | "full";

export interface NodePageViewProps {
  node: TrackrNode;
  allNodes: TrackrNode[];
  availableModels?: Model[];
  formsByModel: Record<string, ModelForm>;
  collectionFields?: CollectionFieldSpec[];
  pageTemplates?: PageTemplate[];
  paneActive?: boolean;
  defaultFullWidth?: boolean;
  onChangeDisplayMode?: (mode: OpenDisplayMode) => void;
  siblingNodes?: TrackrNode[];
  onSelectSibling?: (node: TrackrNode) => void;
  onBack: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenWikilink: (targetTitle: string, inNewTab?: boolean) => void;
  onClickTag?: (tag: string) => void;
  scrollToHeading?: string | null;
  /** A key a peek passed on when it opened this page: start typing (i / a / o) or add a checklist line (c). */
  startEdit?: "i" | "a" | "o" | "c" | null;
  onStartedEdit?: () => void;
  vimMode?: boolean;
  onEditModel?: (modelName: string) => void;
  onUpdateModels?: (node: TrackrNode, nextModels: string[]) => void;
  onUpdateTitle: (node: TrackrNode, title: string) => void;
  onUpdateBody: (node: TrackrNode, body: string) => void;
  onUpdateProp: (node: TrackrNode, key: string, val: PropValue) => void;
  onSaveAsTemplate?: (node: TrackrNode) => void;
  templateContextLabel?: string;
  isDefaultTemplate?: boolean;
  onToggleDefaultTemplate?: (node: TrackrNode) => void;
  onUseTemplate?: (node: TrackrNode) => void;
  isPinned?: boolean;
  onTogglePin?: (node: TrackrNode) => void;
  onPromoteChecklistLine?: (node: TrackrNode, lineText: string, lineIdx: number) => void;
  onAddCollectionProperty?: (node: TrackrNode, spec: CollectionFieldSpec) => void;
  collectionBadgeLabel?: string;
  onMoveToCollection?: (node: TrackrNode) => void;
  blobBaseUrl?: string;
  onUploadFile?: (file: File, nodeId: number) => Promise<Attachment | null>;
  /** Finishes an upload in a page this view no longer shows (or after it closed). */
  onFinishUploadInNode?: (nodeId: number, placeholder: string, replacement: string) => void;
  onListAttachments?: (nodeId: number) => Promise<Attachment[]>;
  onDeleteAttachment?: (attachmentId: number) => Promise<boolean>;
  docBlocks?: ContainerBlock[];
  allBlocks?: ContainerBlock[];
  /** Runs a report kept on this page (Export menu). */
  onRunReportById?: (reportId: number) => void;
  expandedDocBlockId?: number | null;
  onExpandDocBlock?: (block: ContainerBlock | null) => void;
  onAddDocCollection?: (
    hostNode: TrackrNode,
    opts?: {
      title?: string;
      model?: string;
      viewType?: BaseViewStyle;
      scope?: "local" | "global";
    },
  ) => Promise<ContainerBlock | null>;
  onAddDocContainer?: (
    hostNode: TrackrNode,
    opts?: {
      containerId?: number;
      title?: string;
    },
  ) => Promise<ContainerBlock | null>;
  onAddDocNode?: (
    hostNode: TrackrNode,
    targetNode: TrackrNode,
  ) => Promise<ContainerBlock | null>;
  onCreateSubPage?: (
    hostNode: TrackrNode,
    title?: string,
  ) => Promise<ContainerBlock | null>;
  onAddDocColumns?: (hostNode: TrackrNode) => Promise<ContainerBlock | null>;
  onAddDocSection?: (hostNode: TrackrNode, title?: string) => Promise<ContainerBlock | null>;
  onAddDocButton?: (hostNode: TrackrNode) => Promise<ContainerBlock | null>;
  onAddDocCanvas?: (hostNode: TrackrNode) => Promise<ContainerBlock | null>;
  onRunButtonBlock?: (block: ContainerBlock) => void;
  /** Switches the page to another view (the view picker). */
  onChangeView?: (node: TrackrNode, view: PageView) => void;
  onOpenNodeSettings?: (node: TrackrNode) => void;
  nodeWorkflowCount?: number;
  onCommitBlock?: (block: ContainerBlock) => void;
  onEditBlock?: (block: ContainerBlock) => void;
  onMoveBlock?: (block: ContainerBlock) => void;
  onDeleteBlock?: (blockId: number) => void;
  onQuickCreateItem?: (opts: {
    title: string;
    kind: "container" | "doc" | "item";
    parentId?: number;
    model?: string;
    models?: string[];
    body_md?: string;
    props?: Record<string, PropValue>;
    templateNodeId?: number;
  }) => Promise<void>;
  onDeleteItem?: (node: TrackrNode) => void;
  onDuplicateItem?: (node: TrackrNode) => void;
  onUpsertCollectionField?: (
    block: ContainerBlock,
    spec: CollectionFieldSpec,
    prevName?: string,
    choiceRenames?: Record<string, string>,
  ) => void;
  onRenameExtraField?: (block: ContainerBlock, oldName: string, newName: string) => void;
  onDeleteExtraField?: (block: ContainerBlock, fieldName: string) => void;
  onCreateItemFromTemplate?: (block: ContainerBlock, tpl: CollectionItemTemplate) => void;
  onNewCollectionTemplate?: (block: ContainerBlock) => void;
  onEditCollectionTemplate?: (block: ContainerBlock, tpl: CollectionItemTemplate) => void;
  onDeleteCollectionTemplate?: (block: ContainerBlock, tpl: CollectionItemTemplate) => void;
  onSaveCollectionTemplates?: (block: ContainerBlock, templates: CollectionItemTemplate[]) => void;
  onDropNodesToCollectionBlock?: (nodeIds: number[], targetBlock: ContainerBlock) => void;
  onDropNodesOnPage?: (nodeIds: number[], targetPageId: number) => void;
  onDropNodesToHostPage?: (nodeIds: number[], hostNode: TrackrNode) => Promise<number[]>;
  onOpenCreateModal?: (opts: {
    parentId: number;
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
  }) => void;
  onOpenLocalGraph?: (node: TrackrNode) => void;
  onDelete: (node: TrackrNode) => Promise<void>;
  /** Makes a child page (n); tiled when the page shows as a layout and got a tile for it. */
  onNewChildPage?: (parent: TrackrNode) => Promise<{ page: TrackrNode; tiled: boolean } | null>;
}

/** How far one j/k scrolls the page in reading view. */
const READING_STEP_PX = 80;


export function NodePageView(props: NodePageViewProps) {
  const [titleDraft, setTitleDraft] = createSignal<string | null>(null);
  // Bumped to toggle the header's model picker (m) and to open the add-property box (Shift+A, +).
  const [modelPickerTick, setModelPickerTick] = createSignal(0);
  const [startAddTick, setStartAddTick] = createSignal(0);

  const isEditingTemplate = () => isTemplateNode(props.node);

  const [propsCollapsed, setPropsCollapsedRaw] = createSignal(loadPropsCollapsed());
  function setPropsCollapsed(next: boolean) {
    setPropsCollapsedRaw(next);
    savePropsCollapsed(next);
  }
  const [focusedSlot, setFocusedSlot] = createSignal<number>(-1);
  let pageRootEl: HTMLDivElement | undefined;
  let titleInputEl: HTMLInputElement | undefined;

  // The text, its blocks, attachments and history: the body every page shares.
  const body = createPageBody({
    get node() { return props.node; },
    get allNodes() { return props.allNodes; },
    get allBlocks() { return props.allBlocks; },
    get formsByModel() { return props.formsByModel; },
    get availableModels() { return props.availableModels; },
    get pageTemplates() { return props.pageTemplates; },
    get docBlocks() { return props.docBlocks; },
    get paneActive() { return props.paneActive; },
    get vimMode() { return props.vimMode; },
    get scrollToHeading() { return props.scrollToHeading; },
    get blobBaseUrl() { return props.blobBaseUrl; },
    get currentTitle() { return titleDraft() ?? props.node.title; },
    get slot() { return notesSlotIdx(); },
    get onClickTag() { return props.onClickTag; },
    get onOpenNode() { return props.onOpenNode; },
    get onOpenNodeNewTab() { return props.onOpenNodeNewTab; },
    get onOpenWikilink() { return props.onOpenWikilink; },
    get onUpdateTitle() { return props.onUpdateTitle; },
    get onUpdateBody() { return props.onUpdateBody; },
    get onUploadFile() { return props.onUploadFile; },
    get onFinishUploadInNode() { return props.onFinishUploadInNode; },
    get onListAttachments() { return props.onListAttachments; },
    get onDeleteAttachment() { return props.onDeleteAttachment; },
    get onPromoteChecklistLine() { return props.onPromoteChecklistLine; },
    get onAddDocCollection() { return props.onAddDocCollection; },
    get onAddDocContainer() { return props.onAddDocContainer; },
    get onAddDocNode() { return props.onAddDocNode; },
    get onCreateSubPage() { return props.onCreateSubPage; },
    get onAddDocColumns() { return props.onAddDocColumns; },
    get onAddDocSection() { return props.onAddDocSection; },
    get onAddDocButton() { return props.onAddDocButton; },
    get onAddDocCanvas() { return props.onAddDocCanvas; },
    get onRunButtonBlock() { return props.onRunButtonBlock; },
    get onCommitBlock() { return props.onCommitBlock; },
    get onExpandDocBlock() { return props.onExpandDocBlock; },
    get onEditBlock() { return props.onEditBlock; },
    get onMoveBlock() { return props.onMoveBlock; },
    get onDeleteBlock() { return props.onDeleteBlock; },
    get onQuickCreateItem() { return props.onQuickCreateItem; },
    get onUpdateProp() { return props.onUpdateProp; },
    get onDeleteItem() { return props.onDeleteItem; },
    get onDuplicateItem() { return props.onDuplicateItem; },
    get onUpsertCollectionField() { return props.onUpsertCollectionField; },
    get onRenameExtraField() { return props.onRenameExtraField; },
    get onDeleteExtraField() { return props.onDeleteExtraField; },
    get onCreateItemFromTemplate() { return props.onCreateItemFromTemplate; },
    get onNewCollectionTemplate() { return props.onNewCollectionTemplate; },
    get onEditCollectionTemplate() { return props.onEditCollectionTemplate; },
    get onDeleteCollectionTemplate() { return props.onDeleteCollectionTemplate; },
    get onSaveCollectionTemplates() { return props.onSaveCollectionTemplates; },
    get onDropNodesToCollectionBlock() { return props.onDropNodesToCollectionBlock; },
    get onDropNodesOnPage() { return props.onDropNodesOnPage; },
    get onDropNodesToHostPage() { return props.onDropNodesToHostPage; },
    get onOpenCreateModal() { return props.onOpenCreateModal; },
    onExitUp: () => {
      if (notesSlotIdx() <= 1 && titleInputEl) {
        setFocusedSlot(0);
        titleInputEl.focus();
        const len = titleInputEl.value.length;
        titleInputEl.setSelectionRange(len, len);
      } else {
        focusSlot(Math.max(0, notesSlotIdx() - 1));
      }
    },
    // A canvas page's diagram is below its text.
    get onExitDown() {
      return isCanvasPageNode(props.node) ? () => void focusDiagram() : undefined;
    },
    onFocusBody: () => setFocusedSlot(notesSlotIdx()),
    onRestored: () => setTitleDraft(null),
  });
  const displayBody = body.displayBody;
  const noteMode = body.noteMode;

  // The title draft belongs to the page it was typed on, as the body's does.
  const titlePage = createDraftOwner(
    () => props.node,
    () => props.allNodes,
    () => flushTitle(),
    () => {
      setTitleDraft(null);
      setFocusedSlot(-1);
    },
  );

  function flushDrafts(owner = titlePage.owner()) {
    body.flush(owner);
    flushTitle(owner);
  }

  onCleanup(() => {
    flushTitle(titlePage.last());
  });

  const siblingIndex = () => {
    const list = props.siblingNodes ?? [];
    if (list.length <= 1) return -1;
    return list.findIndex((n) => n.id === props.node.id);
  };

  function stepSibling(delta: -1 | 1): boolean {
    const list = props.siblingNodes ?? [];
    if (list.length <= 1 || !props.onSelectSibling) return false;
    const idx = list.findIndex((n) => n.id === props.node.id);
    if (idx < 0) return false;
    const nextIdx = (idx + delta + list.length) % list.length;
    const nextNode = list[nextIdx];
    if (!nextNode || nextNode.id === props.node.id) return false;
    flushDrafts();
    props.onSelectSibling(nextNode);
    return true;
  }

  function visiblePropCount(): number {
    return propsCollapsed() ? 0 : modelFields().length + customKeys().length;
  }

  function addPropSlotIdx(): number {
    return visiblePropCount() + 1;
  }

  function notesSlotIdx(): number {
    return visiblePropCount() + 2;
  }

  function totalNavSlots(): number {
    // Slot 0 = Title, 1..propCount = visible property rows, propCount+1 = + Add property,
    // propCount+2 = the page text (with its blocks inline), and on a canvas page
    // propCount+3 = the diagram.
    return visiblePropCount() + (isCanvasPageNode(props.node) ? 4 : 3);
  }

  function diagramSlotIdx(): number {
    return isCanvasPageNode(props.node) ? notesSlotIdx() + 1 : -1;
  }

  function diagramViewport(): HTMLElement | null {
    const el = pageRootEl?.querySelector(".cd-viewport");
    return el instanceof HTMLElement ? el : null;
  }

  /** Gives the diagram the keys (j past the text, Enter on its highlight); false while it loads. */
  function focusDiagram(): boolean {
    const vp = diagramViewport();
    if (!vp) return false;
    setFocusedSlot(diagramSlotIdx());
    vp.focus({ preventScroll: true });
    return true;
  }

  // Escape in the diagram with nothing selected hands the keys back to the page,
  // with the diagram highlighted, so k reaches the text again.
  function leaveDiagram() {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest(".cd-viewport")) active.blur();
    setFocusedSlot(diagramSlotIdx());
  }

  function enterTextSegment(edge: "start" | "end" = "start", vimInsert?: "i" | "a" | "o", attempts = 4) {
    setFocusedSlot(notesSlotIdx());
    body.focus(edge, vimInsert, attempts);
  }

  // A peek's i / a / o / c open this page and land here. The editor may still be
  // loading, so the cursor waits for it a little longer than a key press does.
  createEffect(
    () => props.startEdit ?? null,
    (how) => {
      if (!how) return;
      props.onStartedEdit?.();
      if (how === "c") {
        addChecklistLine(60);
        return;
      }
      enterTextSegment(how === "i" ? "start" : "end", how, 60);
    },
  );

  // Reading view has no editor to put the cursor in, so its text is one slot that
  // j/k scroll through; k at the top goes back up to the properties.
  const readingTextFocused = () => noteMode() === "preview" && focusedSlot() === notesSlotIdx();
  function pageScroller(): HTMLElement | null {
    const el = pageRootEl?.querySelector(".node-page-scroll");
    return el instanceof HTMLElement ? el : null;
  }

  function focusSlot(idx: number) {
    const maxSlot = totalNavSlots() - 1;
    if (diagramSlotIdx() >= 0 && idx >= diagramSlotIdx()) {
      if (!focusDiagram()) setFocusedSlot(diagramSlotIdx());
      return;
    }
    if (idx >= notesSlotIdx() && noteMode() === "preview") {
      setFocusedSlot(notesSlotIdx());
      return;
    }
    if (idx >= notesSlotIdx()) {
      // Stepping down from the properties flows straight into the text.
      enterTextSegment("start");
      return;
    }
    const clamped = Math.max(0, Math.min(maxSlot, idx));
    setFocusedSlot(clamped);
    queueMicrotask(() => {
      const el = pageRootEl?.querySelector(`[data-item-slot="${clamped}"]`);
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ block: "nearest" });
      }
    });
  }

  // Property rows handle their own keys (PagePropertiesPanel); this covers the title,
  // the add-property row when reached from here, and the text.
  function activateSlot(slotIdx: number) {
    if (slotIdx === 0) {
      titleInputEl?.focus();
      titleInputEl?.select();
      return;
    }
    if (slotIdx === addPropSlotIdx()) {
      setStartAddTick((t) => t + 1);
      return;
    }
    if (slotIdx === diagramSlotIdx()) {
      focusDiagram();
      return;
    }
    if (slotIdx >= notesSlotIdx()) {
      enterTextSegment("start");
    }
  }

  function onPageKeyDown(e: KeyboardEvent) {
    if (e.defaultPrevented) return;
    if (props.paneActive === false) return;
    // A peek open above the page takes the keys.
    if (document.querySelector(".peek-backdrop")) return;
    if (document.querySelector(".modal-backdrop")) return;

    if (e.key === "Escape" && body.menusOpen()) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      body.closeMenus();
      if (document.activeElement instanceof HTMLElement && document.activeElement.closest(".base-popover")) {
        document.activeElement.blur();
      }
      return;
    }

    const mod = e.metaKey || e.ctrlKey;
    const t = e.target instanceof HTMLElement ? e.target : null;
    const typing = Boolean(
      t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable ||
          t.closest("[contenteditable='true'], .cm-editor, .doc-embedded-collection-card .base-wrap, .doc-embedded-container-main")),
    );

    // Alt+← / Alt+→: step to the previous / next sibling page (works anytime).
    if (e.altKey && !mod && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      if (stepSibling(e.key === "ArrowLeft" ? -1 : 1)) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
      return;
    }

    // Ctrl/⌘+Shift+Enter: open this page in its own new tab.
    if (mod && e.shiftKey && !e.altKey && e.key === "Enter" && props.onOpenNodeNewTab) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      flushDrafts();
      props.onOpenNodeNewTab(props.node);
      return;
    }

    if (mod || e.altKey || typing) return;

    // A canvas page's diagram owns the keys while it has focus; around it the page keys apply.
    if (isCanvasPageNode(props.node)) {
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (t?.closest(".cd-viewport") || active?.closest(".cd-viewport")) return;
      if (e.key === "Escape" && focusedSlot() === diagramSlotIdx()) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setFocusedSlot(-1);
        return;
      }
    }

    if (expandedDocBlock() !== null) {
      if (e.key === "Backspace" || e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        props.onExpandDocBlock?.(null);
      }
      return;
    }

    // Escape on a highlighted title or property row clears the highlight (app/keyboard.ts
    // waits while a row is highlighted).
    if (e.key === "Escape" && focusedSlot() >= 0 && focusedSlot() < notesSlotIdx()) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      setFocusedSlot(-1);
      return;
    }

    if (runPageKey(e, pageKeyActions())) return;

    const low = e.key.toLowerCase();

    // ↑ / ↓ (or k / j): move through the title, the properties and the text.
    if (e.key === "ArrowDown" || low === "j") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      // A canvas page's text in reading view sits in a short box: j goes on to the diagram.
      if (readingTextFocused() && !isCanvasPageNode(props.node)) {
        pageScroller()?.scrollBy({ top: READING_STEP_PX });
        return;
      }
      focusSlot(focusedSlot() < 0 ? 0 : focusedSlot() + 1);
      return;
    }
    if (e.key === "ArrowUp" || low === "k") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (readingTextFocused()) {
        const scroller = pageScroller();
        if (scroller && scroller.scrollTop > 0) {
          scroller.scrollBy({ top: -READING_STEP_PX });
          return;
        }
      }
      focusSlot(focusedSlot() <= 0 ? 0 : focusedSlot() - 1);
      return;
    }

    // ← / → (or h / l) cycle a highlighted property in PagePropertiesPanel; nothing else
    // here uses them (use [ / ] or Alt+←/→ to step sibling pages).
    if (e.key === "ArrowLeft" || low === "h" || e.key === "ArrowRight" || low === "l") return;

    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (focusedSlot() >= 0) {
        activateSlot(focusedSlot());
      } else {
        enterTextSegment("start");
      }
      return;
    }

    if (low === "p") {
      e.preventDefault();
      e.stopPropagation();
      setPropsCollapsed(!propsCollapsed());
      return;
    }
    if (e.shiftKey && low === "w" && !isCanvasPageNode(props.node)) {
      e.preventDefault();
      e.stopPropagation();
      setItemFullWidth(!isFullWidth());
      return;
    }
    if (e.key === "Delete") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (focusedSlot() === 0) {
        void props.onDelete(props.node);
        return;
      }
      const slot = focusedSlot();
      const mLen = modelFields().length;
      if (!propsCollapsed() && slot >= 1 && slot <= mLen) {
        // Clear the value of the highlighted typed property.
        const f = modelFields()[slot - 1];
        if (f && !isComputedField(f)) {
          props.onUpdateProp(props.node, f.name, f.widget === "checkbox" ? false : "");
        }
        return;
      }
      if (!propsCollapsed() && slot > mLen && slot <= mLen + customKeys().length) {
        // Delete the highlighted custom property.
        const k = customKeys()[slot - mLen - 1];
        if (k) props.onUpdateProp(props.node, k, "");
        return;
      }
      if (slot === notesSlotIdx() && body.hasProse() && body.blockCount() === 0) {
        body.clearText();
        return;
      }
      return;
    }
  }

  // The page keys (pageKeys.ts) as this page does them.
  function pageKeyActions(): PageKeyActions {
    return {
      editText: (how) => {
        enterTextSegment(how === "i" ? "start" : "end", how);
      },
      addChecklist: () => {
        addChecklistLine();
      },
      openModelPicker:
        props.onUpdateModels && (props.availableModels?.length ?? 0) > 0
          ? () => setModelPickerTick((t) => t + 1)
          : undefined,
      stepSibling,
      changeDisplayMode: props.onChangeDisplayMode
        ? (m) => {
            if (m === "full") flushDrafts();
            props.onChangeDisplayMode?.(m);
          }
        : undefined,
      addProperty: () => setStartAddTick((t) => t + 1),
      togglePin: props.onTogglePin ? () => props.onTogglePin?.(props.node) : undefined,
      rename: () => {
        setFocusedSlot(0);
        titleInputEl?.focus();
        titleInputEl?.select();
      },
      deletePage: () => void props.onDelete(props.node),
      newChildPage: props.onNewChildPage ? () => void newChildPage() : undefined,
      openParent: () => {
        flushDrafts();
        props.onBack();
      },
    };
  }

  function addChecklistLine(attempts = 4) {
    setFocusedSlot(notesSlotIdx());
    body.addChecklistLine(attempts);
  }

  // n: a child page. A text or canvas page links to it at the end of its text, so it
  // is found where it was made; a page shown as a layout gets a tile for it instead.
  async function newChildPage() {
    flushDrafts();
    const parent = props.node;
    const made = await props.onNewChildPage?.(parent);
    if (!made) return;
    if (!made.tiled && parent.id === props.node.id) {
      body.appendLine(`[[${made.page.title}]]`);
    }
    props.onOpenNode(made.page);
  }
  onSettled(() => {
    // Alt+N (app/keyboard.ts): the page on screen makes the child page, as with n.
    const onNewChildRequest = (e: Event) => {
      if (e.defaultPrevented || !props.onNewChildPage) return;
      if (props.paneActive === false || document.querySelector(".peek-backdrop")) return;
      e.preventDefault();
      void newChildPage();
    };
    window.addEventListener("keydown", onPageKeyDown);
    window.addEventListener("trackr:new-child-page", onNewChildRequest);
    return () => {
      window.removeEventListener("trackr:new-child-page", onNewChildRequest);
      window.removeEventListener("keydown", onPageKeyDown);
    };
  });

  const isFullWidth = () => {
    const raw = props.node.props.full_width;
    if (raw === true || raw === "true") return true;
    if (raw === false || raw === "false") return false;
    return Boolean(props.defaultFullWidth);
  };

  function setItemFullWidth(nextFull: boolean) {
    const colDefault = Boolean(props.defaultFullWidth);
    props.onUpdateProp(props.node, "full_width", nextFull === colDefault ? "" : nextFull);
  }

  const parentPage = () =>
    props.node.parent_id !== null
      ? (props.allNodes.find((n) => n.id === props.node.parent_id) ?? null)
      : null;

  const modelFields = createMemo(() =>
    pageModelFields(props.node, props.formsByModel, props.collectionFields),
  );

  const customKeys = createMemo(() => pageCustomKeys(props.node, modelFields()));

  const expandedDocBlock = createMemo(() => {
    const id = props.expandedDocBlockId;
    if (!id) return null;
    return (props.docBlocks ?? []).find((b) => b.id === id) ?? null;
  });

  function flushTitle(owner = titlePage.owner()) {
    const d = titleDraft();
    setTitleDraft(null);
    if (owner && d !== null && d.trim() && d.trim() !== owner.title) {
      props.onUpdateTitle(owner, d.trim());
    }
  }

  // A canvas page's diagram, without its text.
  const diagramJson = () => splitCanvasBody(displayBody()).diagram;

  // The diagram saves its JSON; the page's stored text goes with it.
  function saveDiagram(json: string) {
    const next = joinCanvasBody(splitCanvasBody(props.node.body_md).prose, json);
    if (next !== props.node.body_md) props.onUpdateBody(props.node, next);
  }

  // The view this screen shows the page in.
  const currentView = (): PageView => (isCanvasPageNode(props.node) ? "canvas" : "text");

  function changeView(view: PageView) {
    flushDrafts();
    props.onChangeView?.(props.node, view);
  }

  // Escape in the title drops the draft. A plain flag, because the blur handler runs
  // before a signal write lands.
  let titleCancelled = false;

  function renderCanvasStats() {
    const stats = createMemo(() => {
      const d = parseCanvasDocument(diagramJson());
      return { cards: d.nodes.length, edges: d.edges.length };
    });
    return (
      <span class="cd-page-stats">
        {stats().cards} {stats().cards === 1 ? "card" : "cards"} · {stats().edges}{" "}
        {stats().edges === 1 ? "link" : "links"}
      </span>
    );
  }

  function renderBarLeft() {
    return (
      <>
      <Show when={siblingIndex() >= 0 && (props.siblingNodes?.length ?? 0) > 1 && props.onSelectSibling}>
        <div class="item-sibling-nav" title="Previous / next page ([ / ] or Alt+←/→)">
          <button
            type="button"
            class="ghost-tool"
            style="padding: 2px 6px"
            title="Previous page ([)"
            onClick={() => stepSibling(-1)}
          >
            ‹
          </button>
          <span class="muted" style="font-size: 11.5px; font-variant-numeric: tabular-nums">
            {siblingIndex() + 1} / {props.siblingNodes!.length}
          </span>
          <button
            type="button"
            class="ghost-tool"
            style="padding: 2px 6px"
            title="Next page (])"
            onClick={() => stepSibling(1)}
          >
            ›
          </button>
        </div>
      </Show>
      <Show when={props.onMoveToCollection && !isEditingTemplate()}>
        <button
          type="button"
          class="ghost-tool toolbar-truncate-btn"
          title="Move or assign to a Collection / Base (Alt+M)"
          onClick={() => {
            flushDrafts();
            props.onMoveToCollection?.(props.node);
          }}
        >
          {props.collectionBadgeLabel
            ? `⊞ ${props.collectionBadgeLabel}`
            : "+ Collection"}
        </button>
      </Show>
      </>
    );
  }

  function renderBarRight() {
    return (
      <>
        <body.EmbedMenu />
        <body.ModeMenu />
      </>
    );
  }

  function renderMenu() {
    return (
      <PageMenu
        page={() => ({ ...props.node, title: titleDraft() ?? props.node.title, body_md: displayBody() })}
        view={currentView()}
        allNodes={props.allNodes}
        allBlocks={props.allBlocks ?? []}
        onRunReport={props.onRunReportById}
        onBeforeAction={() => flushDrafts()}
        onChangeView={props.onChangeView ? changeView : undefined}
        viewBlockedReason={(v) => viewSwitchBlocked(currentView(), v, displayBody())}
        onOpenNewTab={props.onOpenNodeNewTab ? () => props.onOpenNodeNewTab?.(props.node) : undefined}
        onOpenSettings={props.onOpenNodeSettings ? () => props.onOpenNodeSettings?.(props.node) : undefined}
        settingsCount={props.nodeWorkflowCount}
        onOpenGraph={props.onOpenLocalGraph ? () => props.onOpenLocalGraph?.(props.node) : undefined}
        onOpenHistory={body.openHistory}
        onAttach={props.onUploadFile ? body.openAttach : undefined}
        attachBusy={body.attUploading()}
        isPinned={props.isPinned}
        onTogglePin={props.onTogglePin ? () => props.onTogglePin?.(props.node) : undefined}
        fullWidth={isFullWidth()}
        onSetFullWidth={isCanvasPageNode(props.node) ? undefined : setItemFullWidth}
        editorMode={noteMode()}
        onSetEditorMode={body.setNoteMode}
        onSaveAsTemplate={props.onSaveAsTemplate ? () => props.onSaveAsTemplate?.(props.node) : undefined}
        onDelete={() => void props.onDelete(props.node)}
        exportExtra={
          isCanvasPageNode(props.node)
            ? (close) => (
                <button
                  type="button"
                  class="popover-item"
                  onClick={() => {
                    close();
                    downloadCanvasFile(titleDraft() ?? props.node.title, parseCanvasDocument(diagramJson()));
                  }}
                >
                  <span class="base-view-icon">❖</span>
                  <span class="popover-item-label">Canvas (.canvas)</span>
                </button>
              )
            : undefined
        }
      />
    );
  }

  function renderHeader() {
    return (
      <PageHeader
        node={props.node}
        view={currentView()}
        parent={parentPage()}
        onBack={() => {
          flushDrafts();
          props.onBack();
        }}
        titleValue={titleDraft() !== null ? titleDraft()! : props.node.title}
        titlePlaceholder={
          isCanvasPageNode(props.node) ? "Untitled diagram" : isEditingTemplate() ? "Template name..." : "Untitled"
        }
        titleRef={(el) => {
          titleInputEl = el;
          if (
            !isCanvasPageNode(props.node) &&
            (props.node.title.startsWith("Untitled") || props.node.title === "New Template") &&
            !props.node.body_md.trim()
          ) {
            queueMicrotask(() => {
              el.focus();
              el.select();
            });
          }
        }}
        onTitleInput={(v) => setTitleDraft(v)}
        onTitleBlur={() => {
          if (titleCancelled) {
            titleCancelled = false;
            setTitleDraft(null);
            return;
          }
          flushTitle();
        }}
        onTitleKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            titleCancelled = true;
            setTitleDraft(null);
            e.currentTarget.blur();
            setFocusedSlot(0);
            return;
          }
          if (e.key === "Enter" || e.key === "ArrowDown") {
            e.preventDefault();
            flushTitle();
            enterTextSegment("start");
          }
        }}
        titleFocused={focusedSlot() === 0}
        titleSlot={0}
        onTitleRowClick={() => setFocusedSlot(0)}
        titleExtra={isCanvasPageNode(props.node) ? renderCanvasStats() : undefined}
        onUpdateProp={props.onUpdateProp}
        availableModels={props.availableModels}
        onEditModel={props.onEditModel}
        onUpdateModels={props.onUpdateModels}
        onModelAttached={() => setPropsCollapsed(false)}
        modelPickerTick={modelPickerTick()}
        onChangeView={props.onChangeView && !isEditingTemplate() ? changeView : undefined}
        viewBlockedReason={(v) => viewSwitchBlocked(currentView(), v, displayBody())}
        isPinned={props.isPinned}
        onTogglePin={props.onTogglePin && !isEditingTemplate() ? () => props.onTogglePin?.(props.node) : undefined}
        barLeft={renderBarLeft()}
        barRight={renderBarRight()}
        menu={renderMenu()}
      />
    );
  }

  // The properties panel numbers its rows from 0; this page numbers them from 1, after the title.
  const panelSlot = () => {
    const s = focusedSlot();
    return s >= 1 && s <= addPropSlotIdx() ? s - 1 : -1;
  };

  function renderProps() {
    return (
      <PagePropertiesPanel
        node={props.node}
        allNodes={props.allNodes}
        formsByModel={props.formsByModel}
        availableModels={props.availableModels}
        collectionFields={props.collectionFields}
        onUpdateProp={props.onUpdateProp}
        onAddCollectionProperty={props.onAddCollectionProperty}
        onOpenNode={props.onOpenNode}
        onOpenNodeNewTab={props.onOpenNodeNewTab}
        onOpenWikilink={props.onOpenWikilink}
        collapsed={propsCollapsed()}
        onSetCollapsed={setPropsCollapsed}
        focusedSlot={panelSlot()}
        onFocusSlot={(s) => setFocusedSlot(s < 0 ? -1 : s + 1)}
        slotBase={1}
        startAddTick={startAddTick()}
        onExitUp={() => focusSlot(0)}
        onExitDown={() => focusSlot(notesSlotIdx())}
        paneActive={props.paneActive}
      />
    );
  }

  return (
    <Show
      when={!expandedDocBlock() || !props.onCommitBlock}
      fallback={(() => {
        const blk = () => expandedDocBlock()!;
        const blkTitle = () => {
          const m = blk().config_dcf.match(/^title:\s*(.+)$/m);
          return m ? m[1].trim().replace(/^["']|["']$/g, "") : "Collection";
        };
        return (
          <div class="expanded-block">
            <div class="expanded-header">
              <div class="row" style="gap: 10px">
                <button
                  type="button"
                  class="ghost-tool"
                  onClick={() => props.onExpandDocBlock?.(null)}
                >
                  ← Back to {props.node.title}
                </button>
                <strong style="font-size: 14px">{blkTitle()}</strong>
                <span class="subtle-tag">collection</span>
              </div>
              <div class="row" style="gap: 8px">
                <Show when={props.onMoveBlock}>
                  <button
                    type="button"
                    class="ghost-tool"
                    title="Move collection to another page"
                    onClick={() => props.onMoveBlock?.(blk())}
                  >
                    ⇄ Move
                  </button>
                </Show>
                <Show when={props.onEditBlock}>
                  <button
                    type="button"
                    class="ghost-tool"
                    onClick={() => props.onEditBlock?.(blk())}
                  >
                    ≡ Settings
                  </button>
                </Show>
                <button
                  type="button"
                  class="icon-btn"
                  title="Exit full page (Esc)"
                  onClick={() => props.onExpandDocBlock?.(null)}
                >
                  ↙
                </button>
              </div>
            </div>
            <div class="expanded-body flush">
              <Loading fallback={<div class="muted" style="padding: 12px">Loading…</div>}>
                <DocEmbeddedBlock
                  hostNode={props.node}
                  block={blk()}
                  allBlocks={props.allBlocks ?? []}
                  allNodes={props.allNodes}
                  formsByModel={props.formsByModel}
                  fullPage={true}
                  onCommitBlock={props.onCommitBlock!}
                  onEditBlock={props.onEditBlock}
                  onMoveBlock={props.onMoveBlock}
                  onDeleteBlock={
                    props.onDeleteBlock
                      ? (id) => {
                          props.onExpandDocBlock?.(null);
                          body.removeEmbeddedBlock(id);
                        }
                      : undefined
                  }
                  onOpenNode={props.onOpenNode}
                  onOpenNodeNewTab={props.onOpenNodeNewTab}
                  onOpenWikilink={props.onOpenWikilink}
                  onQuickCreate={props.onQuickCreateItem}
                  onQuickRename={props.onUpdateTitle}
                  onQuickPropChange={props.onUpdateProp}
                  onDeleteNode={props.onDeleteItem}
                  onDuplicateNode={props.onDuplicateItem}
                  onUpsertCollectionField={props.onUpsertCollectionField}
                  onRenameExtraField={props.onRenameExtraField}
                  onDeleteExtraField={props.onDeleteExtraField}
                  onCreateItemFromTemplate={props.onCreateItemFromTemplate}
                  onNewCollectionTemplate={props.onNewCollectionTemplate}
                  onEditCollectionTemplate={props.onEditCollectionTemplate}
                  onDeleteCollectionTemplate={props.onDeleteCollectionTemplate}
                  onSaveCollectionTemplates={props.onSaveCollectionTemplates}
                />
              </Loading>
            </div>
          </div>
        );
      })()}
    >
    <div
      ref={(el) => {
        pageRootEl = el;
      }}
      class={[
        "node-page-shell",
        isFullWidth() ? "full-width" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <Show when={isEditingTemplate()}>
        <div class="template-edit-banner">
          <div class="row" style="gap: 8px; min-width: 0">
            <span class="template-banner-badge">⊞ Template</span>
            <span class="muted" style="font-size: 12.5px">
              {props.templateContextLabel
                ? `Editing template in "${props.templateContextLabel}" · Name it and fill in properties & notes`
                : "Editing reusable template · Name it and fill in properties & notes"}
            </span>
          </div>
          <div class="row" style="gap: 6px; flex-shrink: 0">
            <Show when={props.onToggleDefaultTemplate}>
              <button
                type="button"
                class={props.isDefaultTemplate ? "btn compact active" : "btn compact"}
                style={props.isDefaultTemplate ? "color: var(--accent)" : undefined}
                title={
                  props.isDefaultTemplate
                    ? "Remove as default template"
                    : "Set as default template"
                }
                onClick={() => props.onToggleDefaultTemplate?.(props.node)}
              >
                {props.isDefaultTemplate ? "★ Default" : "☆ Set default"}
              </button>
            </Show>
            <Show when={props.onUseTemplate}>
              <button
                type="button"
                class="btn primary compact"
                onClick={() => {
                  flushDrafts();
                  props.onUseTemplate?.(props.node);
                }}
              >
                Use template
              </button>
            </Show>
            <button
              type="button"
              class="btn compact"
              onClick={() => {
                flushDrafts();
                props.onBack();
              }}
            >
              Done
            </button>
          </div>
        </div>
      </Show>

      {/* A canvas page draws its text above the diagram, which fills the rest of the pane. */}
      <Show
        when={!isCanvasPageNode(props.node)}
        fallback={
          <div class="cd-page-shell">
            <div class="cd-page-top">
              {renderHeader()}
              {renderProps()}
              <div class="cd-page-text">
                <body.View />
              </div>
            </div>
            <div
              class={focusedSlot() === diagramSlotIdx() ? "cd-page-body slot-focused" : "cd-page-body"}
              data-item-slot={diagramSlotIdx()}
              onFocusIn={() => setFocusedSlot(diagramSlotIdx())}
            >
              <Loading fallback={<div class="muted" style="padding: 24px">Loading diagram…</div>}>
                <CanvasDiagramView
                  nodeId={props.node.id}
                  title={titleDraft() ?? props.node.title}
                  bodyMd={diagramJson()}
                  allNodes={props.allNodes}
                  onSaveBody={saveDiagram}
                  onExit={leaveDiagram}
                  onOpenNode={(target, inNewTab) => {
                    if (inNewTab && props.onOpenNodeNewTab) props.onOpenNodeNewTab(target);
                    else props.onOpenNode(target);
                  }}
                  onOpenWikilink={props.onOpenWikilink}
                />
              </Loading>
            </div>
            <div class="cd-page-foot">
              <body.Links />
            </div>
          </div>
        }
      >
      <div class="node-page-scroll">
        <div class={isFullWidth() ? "node-page-inner full-width" : "node-page-inner"}>
          {renderHeader()}
          {renderProps()}
          <body.View />
        </div>
      </div>
      </Show>

      <body.Overlays />
    </div>
    </Show>
  );
}
