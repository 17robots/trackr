import { createEffect, createMemo, createSignal, lazy, Loading, merge, onCleanup, onSettled, Show } from "solid-js";
import {
  encodeFlatDcf,
  getNodeByIdMap,
  getNodesByParentMap,
  isBackingList,
  isComputedField,
  isTemplateNode,
  isTemplatesFolderNode,
  isTrashedNode,
  parseFlatDcf,
  type Attachment,
  type BaseViewStyle,
  type BlockPlace,
  type CollectionFieldSpec,
  type PageBlock,
  type Model,
  type ModelForm,
  type PageTemplate,
  type PresenceViewer,
  type PropValue,
  type TrackrNode,
} from "./api";
import { runPageKey, type PageKeyActions } from "./pageKeys";
import { canEdit, VIEW_ONLY_MESSAGE } from "./app/access";
import { isTypingTarget } from "./shortcuts";
import { canvasQuickStats, joinCanvasBody, splitCanvasBody } from "./canvasBody";
import { isCanvasPageNode, isCollectionPage, viewSwitchBlocked, type PageView } from "./pageView";
import { PageHeader } from "./PageHeader";
import { PageMenu, type PageShareActions } from "./PageMenu";
import {
  extractOutlineHeadings,
  extractPageSections,
  PageOutline,
  type PageSectionItem,
} from "./PageOutline";
import { createDraftOwner, createPageBody } from "./PageBody";
import { createBlockSurface, type BlockArrangement, type BlockHandlers, type BlockSurfaceProps } from "./canvas/blockSurface";
import { createCanvasModel } from "./canvas/canvasModel";
import {
  loadPropsCollapsed,
  pageCustomKeys,
  pageModelFields,
  pageVisibleModelFields,
  PagePropertiesPanel,
  savePropsCollapsed,
} from "./PagePropertiesPanel";
import type { BodyChangeHow } from "./app/modalState";
import { ACTIVE_HEADING_EVENT, EDITOR_COMMAND_EVENT, type ActiveHeadingDetail, type EditorCommandDetail } from "./editor/editorCommands";
import { hotkeyHint } from "./hotkeys";
import { findConflictsForNode } from "./conflicts";
import { getBlocksForContainer } from "./app/nodeInheritance";
import { consumeFreshNamedPage, isSameLogicalNode } from "./app/optimisticNodes";
import { loadPageViewState, savePageViewState } from "./app/viewStateMemory";
import { peekNodeBodyEntry, resolveNodeBody } from "./app/nodeBodyStore";
const ConflictDiffModal = lazy(() => import("./modals/ConflictDiffModal"), {
  export: "ConflictDiffModal",
});
const CanvasDiagramView = lazy(() => import("./CanvasDiagramView"), {
  export: "CanvasDiagramView",
});
const SectionJumpModal = lazy(() => import("./SectionJumpModal"), {
  export: "SectionJumpModal",
});

export type OpenDisplayMode = "center" | "side" | "full";

export interface NodePageViewProps {
  node: TrackrNode;
  /** Tab ID hosting this page view, used to persist per-tab scroll & cursor state. */
  tabId?: string;
  allNodes: TrackrNode[];
  structuralNodes?: TrackrNode[];
  availableModels?: Model[];
  formsByModel: Record<string, ModelForm>;
  collectionFields?: CollectionFieldSpec[];
  pageTemplates?: PageTemplate[];
  paneActive?: boolean;
  defaultFullWidth?: boolean;
  onChangeDisplayMode?: (mode: OpenDisplayMode) => void;
  siblingNodes?: TrackrNode[];
  onSelectSibling?: (node: TrackrNode) => void;
  /** Other live viewers currently on this page. */
  presenceViewers?: PresenceViewer[];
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
  onNewModel?: () => void;
  onCreatePresetModel?: (presetId: string, node: TrackrNode) => Promise<void> | void;
  onUpdateModels?: (node: TrackrNode, nextModels: string[]) => void;
  onUpdateTitle: (node: TrackrNode, title: string) => void;
  onUpdateBody: (node: TrackrNode, body: string, how?: BodyChangeHow) => void;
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
  onSurfaceCollection?: (node: TrackrNode, mode: "here" | "root" | "private") => void;
  onQuickCreateInSourceCollection?: (sourceBlockId: number, title: string) => Promise<void>;
  onToast?: (msg: string, canUndo?: boolean, durationMs?: number) => void;
  askConfirm?: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  blobBaseUrl?: string;
  onUploadFile?: (file: File, nodeId: number) => Promise<Attachment | null>;
  /** Finishes an upload in a page this view no longer shows (or after it closed). */
  onFinishUploadInNode?: (nodeId: number, placeholder: string, replacement: string) => void;
  onListAttachments?: (nodeId: number) => Promise<Attachment[]>;
  onDeleteAttachment?: (attachmentId: number) => Promise<boolean>;
  docBlocks?: PageBlock[];
  allBlocks?: PageBlock[];
  /** Runs a report kept on this page (Export menu). */
  onRunReportById?: (reportId: number) => void;
  expandedDocBlockId?: number | null;
  onExpandDocBlock?: (block: PageBlock | null) => void;
  // Block adders (core add_block): `place` says where in the text, else the
  // page on screen does (app/blockAdd.ts).
  onAddDocCollection?: (
    hostNode: TrackrNode,
    opts?: {
      title?: string;
      model?: string;
      viewType?: BaseViewStyle;
      scope?: "local" | "global" | "subtree";
    },
    place?: BlockPlace,
  ) => Promise<PageBlock | null>;
  onAddDocPageLink?: (
    hostNode: TrackrNode,
    opts?: {
      containerId?: number;
      title?: string;
    },
    place?: BlockPlace,
  ) => Promise<PageBlock | null>;
  onAddDocNode?: (
    hostNode: TrackrNode,
    targetNode: TrackrNode,
    place?: BlockPlace,
  ) => Promise<PageBlock | null>;
  onCreateSubPage?: (
    hostNode: TrackrNode,
    title?: string,
    place?: BlockPlace,
  ) => Promise<PageBlock | null>;
  onAddDocButton?: (hostNode: TrackrNode, place?: BlockPlace) => Promise<PageBlock | null>;
  onAddDocCanvas?: (hostNode: TrackrNode, place?: BlockPlace) => Promise<PageBlock | null>;
  onAddDocMetric?: (hostNode: TrackrNode, opts?: Record<string, string>, place?: BlockPlace) => Promise<PageBlock | null>;
  onAddDocQuery?: (hostNode: TrackrNode, opts?: Record<string, string>, place?: BlockPlace) => Promise<PageBlock | null>;
  onAddDocTasks?: (hostNode: TrackrNode, opts?: Record<string, string>, place?: BlockPlace) => Promise<PageBlock | null>;
  onAddDocForm?: (hostNode: TrackrNode, opts?: Record<string, string>, place?: BlockPlace) => Promise<PageBlock | null>;
  /** Puts a template into the page at `place` (app/templateActions.ts). */
  onInsertTemplate?: (tpl: PageTemplate, hostNode: TrackrNode, place: BlockPlace) => Promise<boolean>;
  /** Switches the page to another view (the view picker). */
  onChangeView?: (node: TrackrNode, view: PageView) => void;
  /** Creates a new vault page (used by Canvas "Convert card to Vault Page"). */
  onCreateVaultPage?: (title: string, bodyMd: string, parentId?: number) => Promise<TrackrNode | null>;
  onOpenNodeSettings?: (node: TrackrNode) => void;
  nodeWorkflowCount?: number;
  /** The handlers the page's blocks use. */
  blockHandlers?: BlockHandlers;
  /** Opens a row of the page's collection (in a peek or in full). */
  onOpenCollectionNode?: BlockSurfaceProps["onOpenCollectionNode"];
  /** Saves the views of a collection page that has no collection block yet as its block. */
  onDropNodesToHostPage?: (nodeIds: number[], hostNode: TrackrNode, place?: BlockPlace) => Promise<number[]>;
  onOpenLocalGraph?: (node: TrackrNode) => void;
  onRevealInSidebar?: (node: TrackrNode) => void;
  onDelete: (node: TrackrNode) => Promise<void>;
  /** Public read-only share link actions for this page. */
  shareActions?: PageShareActions;
  /** Makes a child page (n). */
  onNewChildPage?: (parent: TrackrNode) => Promise<TrackrNode | null>;
}

/** How far one j/k scrolls the page in reading view. */
const READING_STEP_PX = 80;


export function NodePageView(props: NodePageViewProps) {
  const [titleDraft, setTitleDraft] = createSignal<string | null>(null);
  // Bumped to toggle the header's model picker (m), cover picker, and to open the add-property box (Shift+A, +).
  const [modelPickerTick, setModelPickerTick] = createSignal(0);
  const [coverPickerTick, setCoverPickerTick] = createSignal(0);
  const [iconPickerTick, setIconPickerTick] = createSignal(0);
  const [descEditTick, setDescEditTick] = createSignal(0);
  const [startAddTick, setStartAddTick] = createSignal(0);
  const [outlineOpen, setOutlineOpen] = createSignal(false);
  const [sectionJumpOpen, setSectionJumpOpen] = createSignal(false);
  const [outlineJumpHeading, setOutlineJumpHeading] = createSignal<string | null>(null);
  let pendingPageG = 0;

  const isEditingTemplate = () => isTemplateNode(props.node);
  const isPageLocked = () => props.node.props._page_locked === "true";
  function togglePageLock() {
    const next = !isPageLocked();
    props.onUpdateProp(props.node, "_page_locked", next ? "true" : "");
    props.onToast?.(next ? "Page locked (read-only)" : "Page unlocked");
  }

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
    get structuralNodes() { return props.structuralNodes; },
    get allBlocks() { return props.allBlocks; },
    get formsByModel() { return props.formsByModel; },
    get availableModels() { return props.availableModels; },
    get pageTemplates() { return props.pageTemplates; },
    get docBlocks() { return props.docBlocks; },
    get paneActive() { return props.paneActive; },
    get vimMode() { return props.vimMode; },
    get locked() { return isPageLocked(); },
    get scrollToHeading() { return outlineJumpHeading() ?? props.scrollToHeading; },
    get blobBaseUrl() { return props.blobBaseUrl; },
    get currentTitle() { return titleDraft() ?? props.node.title; },
    get slot() { return notesSlotIdx(); },
    get onClickTag() { return props.onClickTag; },
    get onOpenNode() { return props.onOpenNode; },
    get onOpenCollectionNode() { return props.onOpenCollectionNode; },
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
    get onAddDocPageLink() { return props.onAddDocPageLink; },
    get onAddDocNode() { return props.onAddDocNode; },
    get onCreateSubPage() { return props.onCreateSubPage; },
    get onAddDocButton() { return props.onAddDocButton; },
    get onInsertTemplate() { return props.onInsertTemplate; },
    get onAddDocCanvas() { return props.onAddDocCanvas; },
    get onAddDocMetric() { return props.onAddDocMetric; },
    get onAddDocQuery() { return props.onAddDocQuery; },
    get onAddDocTasks() { return props.onAddDocTasks; },
    get onAddDocForm() { return props.onAddDocForm; },
    get blockHandlers() { return props.blockHandlers; },
    get expandedBlockId() { return props.expandedDocBlockId ?? null; },
    onExpandBlock: (id) => {
      const blk = id === null ? null : (props.docBlocks ?? []).find((b) => b.id === id);
      props.onExpandDocBlock?.(blk ?? null);
    },
    get onDropNodesToHostPage() { return props.onDropNodesToHostPage; },
    get askConfirm() { return props.askConfirm; },
    get onToast() { return props.onToast; },
    onExitUp: () => {
      if (notesSlotIdx() <= 1 && titleInputEl) {
        setFocusedSlot(0);
        pageScroller()?.scrollTo({ top: 0 });
        titleInputEl.focus();
        const len = titleInputEl.value.length;
        titleInputEl.setSelectionRange(len, len);
      } else {
        focusSlot(Math.max(0, notesSlotIdx() - 1));
      }
    },
    // A canvas page's diagram is below its text, a collection page's rows.
    get onExitDown() {
      if (isCanvasPageNode(props.node)) return () => void focusDiagram();
      return isCollectionPage(props.node) ? () => focusCollectionEdge("start") : undefined;
    },
    onFocusBody: () => setFocusedSlot(notesSlotIdx()),
    onRestored: () => setTitleDraft(null),
  });
  const displayBody = body.displayBody;
  const noteMode = body.noteMode;
  const [debouncedSectionBody, setDebouncedSectionBody] = createSignal(displayBody());
  let sectionBodyTimer: number | undefined;
  let lastSectionNodeId: number | null = props.node.id;
  let lastPanelOpen = false;
  createEffect(
    () => ({
      body: displayBody(),
      nodeId: props.node.id,
      panelOpen: outlineOpen() || sectionJumpOpen(),
    }),
    ({ body: nextBody, nodeId, panelOpen }) => {
      if (sectionBodyTimer !== undefined) {
        window.clearTimeout(sectionBodyTimer);
        sectionBodyTimer = undefined;
      }
      const panelJustOpened = panelOpen && !lastPanelOpen;
      lastPanelOpen = panelOpen;
      if (nodeId !== lastSectionNodeId || panelJustOpened) {
        lastSectionNodeId = nodeId;
        setDebouncedSectionBody(nextBody);
        return;
      }
      sectionBodyTimer = window.setTimeout(() => {
        sectionBodyTimer = undefined;
        setDebouncedSectionBody(nextBody);
      }, 200);
    },
  );
  onCleanup(() => {
    if (sectionBodyTimer !== undefined) {
      window.clearTimeout(sectionBodyTimer);
      sectionBodyTimer = undefined;
    }
  });
  const outlineHeadings = createMemo(() => {
    if (!outlineOpen() && !sectionJumpOpen()) return [];
    return extractOutlineHeadings(debouncedSectionBody());
  });
  const pageSections = createMemo(() => {
    if (!outlineOpen() && !sectionJumpOpen()) return [];
    return extractPageSections(debouncedSectionBody(), props.docBlocks ?? [], props.allNodes);
  });
  // Cheap bounded scan on debounced body to decide whether the Jump button should show
  // without parsing the full document into outline/section structures on every keystroke.
  const hasMultipleSections = createMemo(() => {
    if (outlineOpen()) return true;
    const blockCount = (props.docBlocks ?? []).length;
    if (blockCount >= 2) return true;
    const text = debouncedSectionBody();
    let count = blockCount;
    const re = /^#{1,6}\s+\S/gm;
    while (re.exec(text) !== null) {
      count++;
      if (count >= 2) return true;
    }
    return false;
  });
  const hasAnyJumpableSection = createMemo(
    () => (props.docBlocks ?? []).length > 0 || /^#{1,6}\s+\S/m.test(debouncedSectionBody()),
  );

  function jumpToOutlineHeading(text: string) {
    // Toggle through null so clicking the same heading twice still triggers scroll.
    setOutlineJumpHeading(null);
    queueMicrotask(() => setOutlineJumpHeading(text));
  }

  function jumpToBlockSection(blockId: number) {
    setFocusedSlot(notesSlotIdx());
    body.selectBlock(blockId, "start");
    requestAnimationFrame(() => {
      const el = pageRootEl?.querySelector<HTMLElement>(`[data-block-id="${blockId}"]`);
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  function jumpToSection(item: PageSectionItem) {
    if (item.kind === "heading") jumpToOutlineHeading(item.heading.text);
    else jumpToBlockSection(item.blockId);
  }

  // The title draft belongs to the page it was typed on, as the body's does.
  const titlePage = createDraftOwner(
    () => props.node,
    () => props.allNodes,
    () => flushTitle(),
    () => {
      setTitleDraft(null);
      setFocusedSlot(-1);
      // Clear stale editor/input focus from the previous page in this tab so the newly opened
      // page (especially a Collection Page) receives movement keys right away.
      if (
        !props.startEdit &&
        document.activeElement instanceof HTMLElement &&
        pageRootEl?.contains(document.activeElement)
      ) {
        document.activeElement.blur();
      }
    },
  );

  function flushDrafts(owner = titlePage.owner()) {
    body.flush(owner);
    flushTitle(owner);
  }

  function readEditorCursorHead(): number | undefined {
    const host = pageRootEl?.querySelector(".md-cm-host");
    if (!(host instanceof HTMLElement)) return undefined;
    const detail: { cursorHead: number | null } = { cursorHead: null };
    host.dispatchEvent(new CustomEvent("trackr:editor-get-state", { detail }));
    return detail.cursorHead ?? undefined;
  }

  function restoreEditorCursorHead(cursorHead: number) {
    const host = pageRootEl?.querySelector(".md-cm-host");
    if (!(host instanceof HTMLElement)) return;
    host.dispatchEvent(new CustomEvent("trackr:editor-restore-state", { detail: { cursorHead } }));
  }

  let activeViewScope: { tabId: string; nodeId: number } | null = null;
  function captureCurrentViewState() {
    if (!activeViewScope) return;
    const scroller = pageScroller();
    if (!scroller) return;
    savePageViewState(activeViewScope.tabId, activeViewScope.nodeId, {
      scrollTop: scroller.scrollTop,
      cursorHead: readEditorCursorHead(),
    });
  }

  let scrollRestoreRaf = 0;
  createEffect(
    () => ({ tabId: props.tabId ?? "default", nodeId: props.node.id }),
    ({ tabId, nodeId }) => {
      if (
        activeViewScope &&
        activeViewScope.tabId === tabId &&
        isSameLogicalNode(activeViewScope.nodeId, nodeId)
      ) {
        activeViewScope = { tabId, nodeId };
        return;
      }
      if (activeViewScope) captureCurrentViewState();
      activeViewScope = { tabId, nodeId };
      if (scrollRestoreRaf) {
        cancelAnimationFrame(scrollRestoreRaf);
        scrollRestoreRaf = 0;
      }
      const saved = loadPageViewState(tabId, nodeId);
      const targetScroll = saved ? saved.scrollTop : 0;
      // Apply scroll position synchronously before paint so switching from a scrolled page
      // never flashes 1 frame at the previous page's scrollTop.
      if (!props.scrollToHeading && !outlineJumpHeading()) {
        const scroller = pageScroller();
        if (scroller) scroller.scrollTop = targetScroll;
      }
      if (targetScroll > 0 || saved?.cursorHead !== undefined) {
        scrollRestoreRaf = requestAnimationFrame(() => {
          scrollRestoreRaf = 0;
          if (!activeViewScope || activeViewScope.tabId !== tabId || !isSameLogicalNode(activeViewScope.nodeId, nodeId)) {
            return;
          }
          if (props.scrollToHeading || outlineJumpHeading()) return;
          const scroller = pageScroller();
          if (scroller && targetScroll > 0 && Math.abs(scroller.scrollTop - targetScroll) > 1) {
            scroller.scrollTop = targetScroll;
          }
          if (saved?.cursorHead !== undefined) {
            restoreEditorCursorHead(saved.cursorHead);
          }
        });
      }
    },
  );

  // Outline scroll-spy: track the currently visible heading in `.node-page-scroll`
  // and emit `trackr:active-heading` for the Right Sidebar Outline without causing App re-renders.
  let scrollSpyRaf = 0;
  let lastSpyKey = "";
  let cachedSpyBody = "";
  let cachedSpyHeadings: ReturnType<typeof extractOutlineHeadings> = [];

  function isOutlineVisible(): boolean {
    if (outlineOpen()) return true;
    if (typeof document === "undefined") return false;
    return document.getElementsByClassName("right-outline-row").length > 0;
  }

  function getSpyHeadings(): ReturnType<typeof extractOutlineHeadings> {
    if (outlineOpen()) return outlineHeadings();
    const body = debouncedSectionBody();
    if (body !== cachedSpyBody) {
      cachedSpyBody = body;
      cachedSpyHeadings = extractOutlineHeadings(body);
    }
    return cachedSpyHeadings;
  }

  function emitActiveHeadingNow() {
    if (props.paneActive === false || typeof window === "undefined") return;
    if (!isOutlineVisible()) return;
    const node = props.node;
    const headings = getSpyHeadings();
    if (headings.length === 0) {
      const key = `${node.id}:none`;
      if (lastSpyKey !== key) {
        lastSpyKey = key;
        window.dispatchEvent(
          new CustomEvent<ActiveHeadingDetail>(ACTIVE_HEADING_EVENT, {
            detail: { nodeId: node.id, lineIdx: null, text: null, slug: null },
          }),
        );
      }
      return;
    }
    const scroller = pageScroller();
    const scrollerTop = scroller ? scroller.getBoundingClientRect().top : 0;
    const thresholdY = scrollerTop + 88;
    let active: { lineIdx: number; text: string; slug: string } | null = null;

    if (noteMode() === "preview") {
      const els = pageRootEl?.querySelectorAll<HTMLElement>("[data-heading-slug]");
      if (els && els.length > 0) {
        for (const el of Array.from(els)) {
          const rect = el.getBoundingClientRect();
          if (rect.top <= thresholdY) {
            const slug = el.dataset.headingSlug ?? "";
            const hit = headings.find((h) => h.slug === slug);
            if (hit) active = hit;
          } else {
            break;
          }
        }
      }
      if (!active) active = headings[0] ?? null;
    } else {
      const host = pageRootEl?.querySelector(".md-cm-host");
      if (host instanceof HTMLElement) {
        const detail = {
          thresholdY,
          headings: headings.map((h) => ({ lineIdx: h.lineIdx, text: h.text, slug: h.slug })),
          result: null as { lineIdx: number; text: string; slug: string } | null,
        };
        host.dispatchEvent(new CustomEvent("trackr:editor-active-heading", { detail }));
        active = detail.result;
      }
      if (!active) active = headings[0] ?? null;
    }

    const key = `${node.id}:${active?.lineIdx ?? "none"}`;
    if (lastSpyKey === key) return;
    lastSpyKey = key;
    window.dispatchEvent(
      new CustomEvent<ActiveHeadingDetail>(ACTIVE_HEADING_EVENT, {
        detail: {
          nodeId: node.id,
          lineIdx: active?.lineIdx ?? null,
          text: active?.text ?? null,
          slug: active?.slug ?? null,
        },
      }),
    );
  }

  function scheduleScrollSpy() {
    if (scrollSpyRaf || !isOutlineVisible()) return;
    scrollSpyRaf = requestAnimationFrame(() => {
      scrollSpyRaf = 0;
      emitActiveHeadingNow();
    });
  }

  createEffect(
    () => [props.node.id, outlineHeadings().length, props.paneActive, noteMode()] as const,
    () => {
      lastSpyKey = "";
      scheduleScrollSpy();
    },
  );

  onSettled(() => {
    const scroller = pageScroller();
    if (!scroller) return;
    const onScroll = () => scheduleScrollSpy();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    scheduleScrollSpy();
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (scrollSpyRaf) {
        cancelAnimationFrame(scrollSpyRaf);
        scrollSpyRaf = 0;
      }
    };
  });

  onCleanup(() => {
    if (scrollRestoreRaf) {
      cancelAnimationFrame(scrollRestoreRaf);
      scrollRestoreRaf = 0;
    }
    if (scrollSpyRaf) {
      cancelAnimationFrame(scrollSpyRaf);
      scrollSpyRaf = 0;
    }
    captureCurrentViewState();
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

  const [panelVisibleModelFields, setPanelVisibleModelFields] = createSignal<ReturnType<typeof pageModelFields> | null>(null);
  function visibleModelFields() {
    return (
      panelVisibleModelFields() ??
      pageVisibleModelFields(props.node, modelFields(), customKeys(), false)
    );
  }

  function visiblePropCount(): number {
    return propsCollapsed() ? 0 : visibleModelFields().length + customKeys().length;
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
    // The page scrolls past long text, so bring the whole board into view.
    vp.closest(".cd-page-body")?.scrollIntoView({ block: "nearest" });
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
    if (isCollectionPage(props.node) && !showCollectionNotes()) {
      setCollectionNotesOpen(true);
    }
    if (isCanvasPageNode(props.node) && !showCanvasNotes()) {
      setCanvasNotesOpen(true);
    }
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
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest(".page-header, .page-props-section")) {
      active.blur();
    }
    const maxSlot = totalNavSlots() - 1;
    if (diagramSlotIdx() >= 0 && idx >= diagramSlotIdx()) {
      if (!focusDiagram()) setFocusedSlot(diagramSlotIdx());
      return;
    }
    if (isCollectionPage(props.node) && idx > notesSlotIdx()) {
      focusCollectionEdge("start");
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
      if (clamped === 0) {
        pageScroller()?.scrollTo({ top: 0 });
        return;
      }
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
    if (document.querySelector(".subitem-popover")) return;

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
          t.closest("[contenteditable='true'], .cm-editor")),
    );

    // Alt+← / Alt+→: step to the previous / next sibling page (works anytime outside
    // an editor, text cell, selected block or collection, where they move text/columns/blocks).
    if (e.altKey && !mod && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      if (t?.closest(".cm-embed-slot, .base-wrap, .cm-editor")) return;
      if (stepSibling(e.key === "ArrowLeft" ? -1 : 1)) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
      return;
    }

    // Ctrl/⌘+Shift+O: open Quick Jump to Section (headings + embedded blocks/collections).
    if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === "o") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      setSectionJumpOpen((v) => !v);
      return;
    }

    // Half-page jump (Ctrl+U / PageUp / PageDown) when outside typing inputs.
    if (!typing && !e.altKey && !e.shiftKey) {
      if ((e.key === "PageDown" || e.key === "PageUp") && !mod) {
        const scroller = pageScroller();
        if (scroller && !t?.closest(".calendar-view")) {
          e.preventDefault();
          const step = Math.max(240, Math.round(scroller.clientHeight * 0.72));
          scroller.scrollBy({ top: e.key === "PageDown" ? step : -step, behavior: "smooth" });
          return;
        }
      }
      if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "u") {
        const scroller = pageScroller();
        if (scroller) {
          e.preventDefault();
          e.stopPropagation();
          const step = Math.max(200, Math.round(scroller.clientHeight * 0.5));
          scroller.scrollBy({ top: -step, behavior: "smooth" });
          return;
        }
      }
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

    if (mod || e.altKey) return;

    // Backspace bumps back to the parent page even when focus is on an inline embed slot or
    // inside an embedded collection (unless typing, in a popover, diagram, or calendar event).
    if (
      e.key === "Backspace" &&
      !e.shiftKey &&
      expandedDocBlock() === null &&
      !isCollectionPage(props.node) &&
      !isTypingTarget(t) &&
      !t?.closest(".base-popover, .cd-viewport, .calendar-view[data-cal-focus='event']") &&
      !(isCanvasPageNode(props.node) && document.activeElement instanceof HTMLElement && document.activeElement.closest(".cd-viewport"))
    ) {
      e.preventDefault();
      e.stopPropagation();
      pageKeyActions().openParent();
      return;
    }

    if (typing) return;

    // `gs` (go section) opens Quick Jump to Section even from an embed slot or page surface.
    if (!e.shiftKey && e.key.toLowerCase() === "g" && !t?.closest(".base-wrap")) {
      pendingPageG = Date.now();
    } else if (!e.shiftKey && e.key.toLowerCase() === "s" && Date.now() - pendingPageG < 700) {
      pendingPageG = 0;
      if (hasAnyJumpableSection()) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setSectionJumpOpen(true);
        return;
      }
    } else {
      pendingPageG = 0;
    }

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

    // A collection page's rows own the keys while no header/property/text slot above is
    // focused, or whenever focus/event is already inside `.base-wrap` (including
    // synchronously during edge handoff before Solid flushes `setFocusedSlot(-1)`).
    if (isCollectionPage(props.node)) {
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (focusedSlot() < 0 || t?.closest(".base-wrap") || active?.closest(".base-wrap")) return;
    }

    // Escape on a highlighted title, property, or blurred notes slot clears the highlight
    // (app/keyboard.ts waits while a row is highlighted).
    if (e.key === "Escape" && focusedSlot() >= 0 && focusedSlot() <= notesSlotIdx()) {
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
      // A canvas or collection page's reading text is one step: j goes on to the diagram/rows.
      if (readingTextFocused() && isCollectionPage(props.node)) {
        focusCollectionEdge("start");
        return;
      }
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
      const visModel = visibleModelFields();
      const mLen = visModel.length;
      if (!propsCollapsed() && slot >= 1 && slot <= mLen) {
        // Clear the value of the highlighted typed property.
        const f = visModel[slot - 1];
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
      openModelPicker: props.onUpdateModels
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
      togglePin: props.onTogglePin
        ? () => props.onTogglePin?.(props.node)
        : !canEdit()
          ? () => props.onToast?.(VIEW_ONLY_MESSAGE)
          : undefined,
      rename: () => {
        setFocusedSlot(0);
        titleInputEl?.focus();
        titleInputEl?.select();
      },
      deletePage: () => void props.onDelete(props.node),
      newChildPage: isCollectionPage(props.node) || props.onNewChildPage ? () => void newChildPage() : undefined,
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
  // is found where it was made. A collection page's new child is a row, named in
  // place on its New line. When invoked via Ctrl/⌘+N (`inNewTab`), always open the
  // new document in a fresh tab instead of overwriting the current tab.
  async function newChildPage(inNewTab = false) {
    if (isCollectionPage(props.node) && !inNewTab) {
      collectionRoot()?.dispatchEvent(new CustomEvent("trackr:collection-add", { detail: { mode: "quick" } }));
      return;
    }
    flushDrafts();
    const parent = props.node;
    const made = await props.onNewChildPage?.(parent);
    if (!made) return;
    if (!isCollectionPage(parent) && parent.id === props.node.id) body.appendLine(`[[${made.title}]]`);
    if (inNewTab && props.onOpenNodeNewTab) props.onOpenNodeNewTab(made);
    else props.onOpenNode(made);
  }
  onSettled(() => {
    // Ctrl/⌘+N / Alt+N (app/keyboard.ts): create a new document in a new tab without overwriting the current one.
    const onNewChildRequest = (e: Event) => {
      if (e.defaultPrevented || (!props.onNewChildPage && !isCollectionPage(props.node))) return;
      if (props.paneActive === false || document.querySelector(".peek-backdrop")) return;
      e.preventDefault();
      const inNewTab = Boolean((e as CustomEvent<{ inNewTab?: boolean }>).detail?.inNewTab);
      void newChildPage(inNewTab);
    };
    const onPageEditorCommand = (ev: Event) => {
      const detail = (ev as CustomEvent<EditorCommandDetail>).detail;
      if (!detail || detail.handled) return;
      if (detail.command === "page:history") {
        body.openHistory();
        detail.handled = true;
      } else if (detail.command === "page:toggle-outline") {
        const next = !outlineOpen();
        setOutlineOpen(next);
        detail.handled = true;
        detail.message = next ? "Outline shown" : "Outline hidden";
      } else if (detail.command === "page:toggle-width") {
        if (!isCanvasPageNode(props.node)) {
          const next = !isFullWidth();
          setItemFullWidth(next);
          detail.handled = true;
          detail.message = next ? "Full width" : "Standard width";
        }
      } else if (detail.command === "page:toggle-title") {
        const next = !isTitleHidden();
        setTitleHidden(next);
        detail.handled = true;
        detail.message = next ? "Page title hidden" : "Page title shown";
      } else if (detail.command === "page:toggle-props") {
        const next = !propsCollapsed();
        setPropsCollapsed(next);
        detail.handled = true;
        detail.message = next ? "Properties hidden" : "Properties shown";
      } else if (detail.command === "page:add-prop") {
        if (canEdit()) {
          if (propsCollapsed()) setPropsCollapsed(false);
          detail.handled = true;
          requestAnimationFrame(() => {
            pageRootEl?.querySelector<HTMLButtonElement>('[data-add-prop-btn="true"]')?.click();
          });
        }
      }
    };
    const onOpenSectionJump = () => {
      if (props.paneActive === false || document.querySelector(".peek-backdrop, .modal-backdrop")) return;
      if (hasAnyJumpableSection()) setSectionJumpOpen(true);
    };
    const rootEl = pageRootEl;
    rootEl?.addEventListener(EDITOR_COMMAND_EVENT, onPageEditorCommand);
    window.addEventListener("keydown", onPageKeyDown);
    window.addEventListener("trackr:new-child-page", onNewChildRequest);
    window.addEventListener("trackr:open-section-jump", onOpenSectionJump);
    return () => {
      rootEl?.removeEventListener(EDITOR_COMMAND_EVENT, onPageEditorCommand);
      window.removeEventListener("trackr:new-child-page", onNewChildRequest);
      window.removeEventListener("trackr:open-section-jump", onOpenSectionJump);
      window.removeEventListener("keydown", onPageKeyDown);
    };
  });

  const primaryDbBlock = createMemo(
    () => (props.docBlocks ?? []).find((b) => b.kind === "collection") ?? null,
  );
  const primaryDbItemWidth = () => {
    const db = primaryDbBlock();
    return db ? parseFlatDcf(db.config_dcf).item_width : undefined;
  };

  const isCollectionFullBleed = () => {
    if (!isCollectionPage(props.node)) return false;
    const raw = props.node.props.full_width;
    if (raw === true || raw === "true") return true;
    if (raw === false || raw === "false") return false;
    return primaryDbItemWidth() === "full";
  };

  const isFullWidth = () => {
    if (isCollectionPage(props.node)) return isCollectionFullBleed();
    const raw = props.node.props.full_width;
    if (raw === true || raw === "true") return true;
    if (raw === false || raw === "false") return false;
    return Boolean(props.defaultFullWidth);
  };

  const isExplicitStandardWidth = () => {
    const raw = props.node.props.full_width;
    return raw === false || raw === "false";
  };

  function setItemFullWidth(nextFull: boolean) {
    if (isCollectionPage(props.node)) {
      props.onUpdateProp(props.node, "full_width", nextFull ? true : "");
      const db = primaryDbBlock();
      if (db && props.blockHandlers?.onCommitBlock) {
        const nextCfg = parseFlatDcf(db.config_dcf);
        nextCfg.item_width = nextFull ? "full" : "standard";
        props.blockHandlers.onCommitBlock({ ...db, config_dcf: encodeFlatDcf(nextCfg) });
      }
      return;
    }
    const colDefault = Boolean(props.defaultFullWidth);
    props.onUpdateProp(props.node, "full_width", nextFull === colDefault ? "" : nextFull);
  }

  const isTitleHidden = () =>
    props.node.props._hide_title === true || props.node.props._hide_title === "true";

  function setTitleHidden(nextHidden: boolean) {
    props.onUpdateProp(props.node, "_hide_title", nextHidden ? "true" : "");
  }

  const parentPage = () =>
    props.node.parent_id !== null
      ? (getNodeByIdMap(props.structuralNodes ?? props.allNodes).get(props.node.parent_id) ?? null)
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

  // Auto-focus and select the title on freshly created untitled notes, OR auto-focus
  // the body editor immediately on freshly created named notes (e.g. from Quick Open / [[Wikilink]] / Daily Note).
  let lastAutoFocusedNodeId: number | null = null;
  createEffect(
    () => props.node.id,
    (nodeId) => {
      if (isSameLogicalNode(lastAutoFocusedNodeId, nodeId)) {
        lastAutoFocusedNodeId = nodeId;
        return;
      }
      lastAutoFocusedNodeId = nodeId;
      if (
        props.paneActive === false ||
        isCanvasPageNode(props.node) ||
        isCollectionPage(props.node)
      ) {
        return;
      }
      if (consumeFreshNamedPage(nodeId)) {
        const hasInitialText = (peekNodeBodyEntry(props.node.id)?.body_md ?? props.node.body_md).trim().length > 0;
        queueMicrotask(() => {
          if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;
          if (noteMode() === "preview") return;
          enterTextSegment(hasInitialText ? "end" : "start", hasInitialText ? "a" : "i", 40);
        });
        return;
      }
      if (
        !(props.node.title.startsWith("Untitled") || props.node.title === "New Template") ||
        (peekNodeBodyEntry(props.node.id)?.body_md ?? props.node.body_md).trim().length > 0
      ) {
        return;
      }
      queueMicrotask(() => {
        if (!titleInputEl || document.querySelector(".modal-backdrop, .peek-backdrop")) return;
        titleInputEl.focus();
        titleInputEl.select();
      });
    },
  );

  function flushTitle(owner = titlePage.owner()) {
    const d = titleDraft();
    setTitleDraft(null);
    if (owner && d !== null && d.trim() && d.trim() !== owner.title) {
      props.onUpdateTitle(owner, d.trim());
    }
  }

  // A canvas page's diagram, without its text.
  const diagramJson = () => splitCanvasBody(displayBody()).diagram;
  const canvasProseText = () => splitCanvasBody(displayBody()).prose.trim();
  const [canvasNotesOpen, setCanvasNotesOpen] = createSignal(false);
  const [canvasPropsOpen, setCanvasPropsOpen] = createSignal(false);
  const [canvasBacklinksOpen, setCanvasBacklinksOpen] = createSignal(false);
  const [collectionNotesOpen, setCollectionNotesOpen] = createSignal(false);

  createEffect(
    () => props.node.id,
    () => {
      setCanvasNotesOpen(false);
      setCanvasPropsOpen(false);
      setCanvasBacklinksOpen(false);
      setCollectionNotesOpen(false);
    },
  );

  const showCanvasNotes = () => canvasNotesOpen() || canvasProseText().length > 0;
  const showCanvasProps = () => canvasPropsOpen() || visiblePropCount() > 0;
  const showCollectionNotes = () => collectionNotesOpen() || body.hasProse();

  // The diagram saves its JSON; the page's stored text goes with it. The
  // diagram pushes its own undo steps, so the save is "typed".
  // Always resolve against the explicit targetNodeId (not reactive props.node)
  // so a debounced flush on page switch never overwrites the destination page.
  function diagramOwnerNode(targetNodeId?: number): TrackrNode | undefined {
    if (targetNodeId === undefined || targetNodeId === props.node.id) return props.node;
    return props.allNodes.find((n) => n.id === targetNodeId);
  }
  function diagramBody(json: string, targetNodeId?: number) {
    const owner = diagramOwnerNode(targetNodeId);
    const ownerBody = owner ? (peekNodeBodyEntry(owner.id)?.body_md ?? owner.body_md) : "";
    return joinCanvasBody(splitCanvasBody(ownerBody).prose, json);
  }
  function saveDiagram(json: string, targetNodeId?: number) {
    const owner = diagramOwnerNode(targetNodeId);
    if (!owner) return;
    const ownerBody = peekNodeBodyEntry(owner.id)?.body_md ?? owner.body_md;
    const next = joinCanvasBody(splitCanvasBody(ownerBody).prose, json);
    if (next !== ownerBody) props.onUpdateBody(owner, next, "typed");
  }

  // The view this screen shows the page in.
  const currentView = (): PageView =>
    isCanvasPageNode(props.node) ? "canvas" : isCollectionPage(props.node) ? "collection" : "text";
  const conflictInfo = createMemo(() => findConflictsForNode(props.node, props.allNodes));
  const [conflictModalOpen, setConflictModalOpen] = createSignal(false);

  // --- A collection page's rows: its collection block, drawn full page ---

  const collectionModel = createCanvasModel({
    get blocks() { return props.docBlocks ?? []; },
    get allBlocks() { return props.allBlocks ?? []; },
    get allNodes() { return props.allNodes; },
  });
  // A collection page arranges nothing: its one block fills the page.
  const noArrangement: BlockArrangement = {
    place: () => null,
    dropOnBlock: () => {},
    moveVertical: () => {},
    moveHorizontal: () => {},
    makeFullWidth: () => {},
    equalizeRow: () => {},
    remove: (blockId) => props.blockHandlers?.onDeleteBlock(blockId),
  };
  const collectionSurface = props.blockHandlers
    ? createBlockSurface({
        props: merge(props.blockHandlers, {
          get page() { return props.node; },
          get blocks() { return props.docBlocks ?? []; },
          editMode: true,
          get paneActive() { return props.paneActive !== false && focusedSlot() < 0; },
          onExpandBlock: (id: number | null) => {
            const blk = id === null ? null : (props.docBlocks ?? []).find((b) => b.id === id);
            props.onExpandDocBlock?.(blk ?? null);
          },
          onOpenNode: (n: TrackrNode) => props.onOpenNode(n),
          get onOpenCollectionNode() { return props.onOpenCollectionNode; },
        }) as BlockSurfaceProps,
        model: collectionModel,
        arrangement: noArrangement,
        isBlockFocused: () => false,
        setFocusedBlockId: () => {},
        isFullPageDb: () => true,
        expandedBlock: () => expandedDocBlock(),
        // k past the first row goes up into the page text.
        blockExit: (_id, dir) => (dir === -1 ? () => enterTextSegment("end") : undefined),
        pageKeys: () => pageKeyActions(),
      })
    : null;
  const primaryDbBlockId = createMemo(() => primaryDbBlock()?.id ?? null);
  function collectionRoot(): HTMLElement | null {
    const el = pageRootEl?.querySelector(".collection-block.fullpage .base-wrap");
    return el instanceof HTMLElement ? el : null;
  }

  /** Gives the rows the keys, at their first or last row. */
  function focusCollectionEdge(edge: "start" | "end") {
    setFocusedSlot(-1);
    collectionRoot()?.dispatchEvent(new CustomEvent("trackr:collection-focus-edge", { detail: { edge } }));
  }

  function renderCollection() {
    return (
      <Show when={primaryDbBlockId()} keyed>
        {(dbId) => {
          const initialDb = (props.docBlocks ?? []).find((b) => b.id === dbId) ?? primaryDbBlock();
          return (
            <Show when={initialDb && collectionSurface}>
              <div class="collection-block fullpage">{collectionSurface!.renderCollectionBase(initialDb!, false)}</div>
            </Show>
          );
        }}
      </Show>
    );
  }

  const [dismissedChildBannerFor, setDismissedChildBannerFor] = createSignal<number | null>(null);
  const hiddenCollectionInfo = createMemo(() => {
    if (
      currentView() !== "text" ||
      isEditingTemplate() ||
      isTemplatesFolderNode(props.node) ||
      dismissedChildBannerFor() === props.node.id
    ) {
      return null;
    }
    const bodyStr = debouncedSectionBody();
    const placedIds = new Set<number>();
    for (const m of bodyStr.matchAll(/:::trackr-(?:block|embed)\s+(\d+):::/g)) {
      placedIds.add(Number(m[1]));
    }
    for (const m of bodyStr.matchAll(/:::trackr-row\b[^\n]*/g)) {
      for (const idMatch of m[0].matchAll(/:(\d+)\b/g)) {
        placedIds.add(Number(idMatch[1]));
      }
    }
    const isPlaced = (id: number) => placedIds.has(id);
    const nodeBlocks = getBlocksForContainer(props.allBlocks ?? [], props.node.id);
    const placedBlocks = nodeBlocks.filter((b) => isPlaced(b.id));
    if (placedBlocks.some((b) => b.kind === "collection")) return null;
    const unplacedCol = nodeBlocks.find((b) => b.kind === "collection" && !isPlaced(b.id));
    const directKids = (getNodesByParentMap(props.structuralNodes ?? props.allNodes).get(props.node.id) ?? []).filter(
      (n) => !isTrashedNode(n) && !isTemplateNode(n),
    );
    if (directKids.length === 0) return null;
    const placedPageIds = new Set(
      placedBlocks
        .filter((b) => b.kind === "page")
        .map((b) => Number(parseFlatDcf(b.config_dcf).node_id ?? 0))
        .filter((id) => id > 0),
    );
    const unplacedKids = directKids.filter((k) => !placedPageIds.has(k.id));
    if (unplacedKids.length === 0 && !unplacedCol) return null;
    return {
      count: unplacedKids.length || directKids.length,
      hasUnplacedCollection: Boolean(unplacedCol),
    };
  });

  function changeView(view: PageView) {
    flushDrafts();
    props.onChangeView?.(props.node, view);
  }

  // Escape in the title drops the draft. A plain flag, because the blur handler runs
  // before a signal write lands.
  let titleCancelled = false;

  function renderCanvasStats() {
    const stats = createMemo(() => canvasQuickStats(diagramJson()));
    return (
      <div class="cd-page-meta-bar">
        <span class="cd-page-stats">
          {stats().cards} {stats().cards === 1 ? "card" : "cards"}
          {stats().groups > 0 ? ` · ${stats().groups} ${stats().groups === 1 ? "group" : "groups"}` : ""}
          {" · "}
          {stats().edges} {stats().edges === 1 ? "link" : "links"}
        </span>
        <button
          type="button"
          class={showCanvasNotes() ? "cd-meta-pill active" : "cd-meta-pill"}
          title="Toggle Markdown notes above canvas"
          onClick={() => {
            const next = !showCanvasNotes();
            setCanvasNotesOpen(next);
            if (next) queueMicrotask(() => enterTextSegment("start"));
          }}
        >
          Notes{canvasProseText() ? " ●" : ""}
        </button>
        <button
          type="button"
          class={showCanvasProps() ? "cd-meta-pill active" : "cd-meta-pill"}
          title="Toggle page properties"
          onClick={() => setCanvasPropsOpen((v) => !v)}
        >
          Props{visiblePropCount() > 0 ? ` (${visiblePropCount()})` : ""}
        </button>
        <button
          type="button"
          class={canvasBacklinksOpen() ? "cd-meta-pill active" : "cd-meta-pill"}
          title="Toggle backlinks & mentions"
          onClick={() => setCanvasBacklinksOpen((v) => !v)}
        >
          Backlinks
        </button>
      </div>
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
      <Show when={props.onMoveToCollection && props.collectionBadgeLabel && !isEditingTemplate()}>
        <button
          type="button"
          class="ghost-tool toolbar-truncate-btn edit-only"
          title={`Move or assign to a Collection (${hotkeyHint("movePage")})`}
          onClick={() => {
            flushDrafts();
            props.onMoveToCollection?.(props.node);
          }}
        >
          {`⊞ ${props.collectionBadgeLabel}`}
        </button>
      </Show>
      </>
    );
  }

  function renderBarRight() {
    return (
      <>
        <Show when={isCollectionPage(props.node)}>
          <button
            type="button"
            class={showCollectionNotes() ? "ghost-tool active" : "ghost-tool"}
            title="Toggle description notes above this collection"
            onClick={() => {
              const next = !showCollectionNotes();
              setCollectionNotesOpen(next);
              if (next) queueMicrotask(() => enterTextSegment("start"));
            }}
          >
            Notes{body.hasProse() ? " ●" : ""}
          </button>
        </Show>
        <Show when={hasMultipleSections()}>
          <button
            type="button"
            class={sectionJumpOpen() ? "ghost-tool active" : "ghost-tool"}
            title="Jump to heading or section (Ctrl+Shift+O · gs)"
            onClick={() => setSectionJumpOpen(true)}
          >
            ≡ Jump
          </button>
        </Show>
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
        onRevealInSidebar={props.onRevealInSidebar ? () => props.onRevealInSidebar?.(props.node) : undefined}
        onOpenSettings={props.onOpenNodeSettings ? () => props.onOpenNodeSettings?.(props.node) : undefined}
        settingsCount={props.nodeWorkflowCount}
        onOpenGraph={props.onOpenLocalGraph ? () => props.onOpenLocalGraph?.(props.node) : undefined}
        onOpenHistory={body.openHistory}
        onAttach={props.onUploadFile ? body.openAttach : undefined}
        attachBusy={body.attUploading()}
        onOpenCoverPicker={() => setCoverPickerTick((n) => n + 1)}
        hasCover={typeof props.node.props.cover === "string" && props.node.props.cover.trim().length > 0}
        onOpenIconPicker={() => setIconPickerTick((n) => n + 1)}
        hasIcon={typeof props.node.props.icon === "string" && props.node.props.icon.trim().length > 0}
        onAddDescription={() => setDescEditTick((n) => n + 1)}
        hasDescription={typeof props.node.props.description === "string" && props.node.props.description.trim().length > 0}
        onOpenModelPicker={props.onUpdateModels ? () => setModelPickerTick((n) => n + 1) : undefined}
        hasModels={props.node.models.length > 0}
        onMoveToCollection={
          props.onMoveToCollection
            ? () => props.onMoveToCollection?.(props.node)
            : undefined
        }
        collectionBadgeLabel={props.collectionBadgeLabel}
        onToggleOutline={() => setOutlineOpen(!outlineOpen())}
        outlineOpen={outlineOpen()}
        isPinned={props.isPinned}
        onTogglePin={props.onTogglePin ? () => props.onTogglePin?.(props.node) : undefined}
        fullWidth={isFullWidth()}
        onSetFullWidth={isCanvasPageNode(props.node) ? undefined : setItemFullWidth}
        hideTitle={isTitleHidden()}
        onSetHideTitle={setTitleHidden}
        pageFont={
          props.node.props._page_font === "serif" || props.node.props._page_font === "mono"
            ? props.node.props._page_font
            : "sans"
        }
        onSetPageFont={(font) =>
          props.onUpdateProp(props.node, "_page_font", font === "sans" ? "" : font)
        }
        smallText={props.node.props._small_text === "true"}
        onSetSmallText={(small) =>
          props.onUpdateProp(props.node, "_small_text", small ? "true" : "")
        }
        pageLocked={isPageLocked()}
        onToggleLock={togglePageLock}
        editorMode={noteMode()}
        onSetEditorMode={body.setNoteMode}
        onSaveAsTemplate={props.onSaveAsTemplate ? () => props.onSaveAsTemplate?.(props.node) : undefined}
        onUseTemplate={props.onUseTemplate ? () => props.onUseTemplate?.(props.node) : undefined}
        isDefaultTemplate={props.isDefaultTemplate}
        onToggleDefaultTemplate={props.onToggleDefaultTemplate ? () => props.onToggleDefaultTemplate?.(props.node) : undefined}
        shareActions={props.shareActions}
        onDelete={() => void props.onDelete(props.node)}
        headerControls={{
          view: Boolean(props.onChangeView),
          pin: Boolean(props.onTogglePin),
          model: Boolean(props.onUpdateModels && (props.node.models.length > 0 || !isCanvasPageNode(props.node))),
          unlock: isPageLocked(),
        }}
        exportExtra={
          isCanvasPageNode(props.node)
            ? (close) => {
                const exportTheme = () => {
                  const t = document.documentElement.dataset.theme ?? "dark";
                  return t === "light" || t === "paper" ? ("light" as const) : ("dark" as const);
                };
                return (
                  <>
                    <button
                      type="button"
                      class="popover-item"
                      onClick={() => {
                        close();
                        const title = titleDraft() ?? props.node.title;
                        const raw = diagramJson();
                        void import("./canvasDiagram").then(({ downloadCanvasFile, parseCanvasDocument }) => {
                          downloadCanvasFile(title, parseCanvasDocument(raw));
                        });
                      }}
                    >
                      <span class="base-view-icon">❖</span>
                      <span class="popover-item-label">Canvas (.canvas)</span>
                    </button>
                    <button
                      type="button"
                      class="popover-item"
                      onClick={() => {
                        close();
                        const title = titleDraft() ?? props.node.title;
                        const raw = diagramJson();
                        const theme = exportTheme();
                        void import("./canvasDiagram").then(({ downloadCanvasSvg, parseCanvasDocument }) => {
                          downloadCanvasSvg(title, parseCanvasDocument(raw), theme);
                        });
                      }}
                    >
                      <span class="base-view-icon">◇</span>
                      <span class="popover-item-label">Vector (.svg)</span>
                    </button>
                    <button
                      type="button"
                      class="popover-item"
                      onClick={() => {
                        close();
                        const title = titleDraft() ?? props.node.title;
                        const raw = diagramJson();
                        const theme = exportTheme();
                        void import("./canvasDiagram").then(({ downloadCanvasPng, parseCanvasDocument }) => {
                          downloadCanvasPng(title, parseCanvasDocument(raw), theme);
                        });
                      }}
                    >
                      <span class="base-view-icon">▣</span>
                      <span class="popover-item-label">Image (.png)</span>
                    </button>
                  </>
                );
              }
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
            props.paneActive !== false &&
            canEdit() &&
            (props.node.title.startsWith("Untitled") || props.node.title === "New Template") &&
            (!isCanvasPageNode(props.node)
              ? !resolveNodeBody(props.node).trim()
              : canvasQuickStats(diagramJson()).totalNodes === 0 && !canvasProseText())
          ) {
            queueMicrotask(() => {
              if (!el.isConnected || props.paneActive === false) return;
              if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;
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
          if (e.key === "Enter") {
            e.preventDefault();
            flushTitle();
            if (isCanvasPageNode(props.node) && !showCanvasNotes()) {
              focusDiagram();
            } else {
              enterTextSegment("start");
            }
            return;
          }
          if (e.key === "ArrowDown") {
            e.preventDefault();
            flushTitle();
            const descEl = pageRootEl?.querySelector(".page-desc-input.has-desc");
            if (descEl instanceof HTMLInputElement) {
              descEl.focus();
              descEl.setSelectionRange(descEl.value.length, descEl.value.length);
            } else if (visiblePropCount() > 0) {
              focusSlot(1);
            } else if (isCanvasPageNode(props.node) && !showCanvasNotes()) {
              focusDiagram();
            } else {
              enterTextSegment("start");
            }
          }
        }}
        onDescriptionEnter={() => {
          if (isCanvasPageNode(props.node) && !showCanvasNotes()) {
            focusDiagram();
          } else {
            enterTextSegment("start");
          }
        }}
        onDescriptionArrowDown={() => {
          if (visiblePropCount() > 0) {
            focusSlot(1);
          } else if (isCanvasPageNode(props.node) && !showCanvasNotes()) {
            focusDiagram();
          } else {
            enterTextSegment("start");
          }
        }}
        titleFocused={focusedSlot() === 0}
        titleSlot={0}
        viewers={props.presenceViewers}
        onTitleRowClick={() => setFocusedSlot(0)}
        titleExtra={isCanvasPageNode(props.node) ? renderCanvasStats() : undefined}
        onUpdateProp={(n, k, v) => {
          if (isPageLocked()) {
            props.onToast?.("Page is locked — click 🔒 Locked to unlock");
            return;
          }
          props.onUpdateProp(n, k, v);
        }}
        blobBaseUrl={props.blobBaseUrl}
        onUploadCover={
          props.onUploadFile
            ? (file) => props.onUploadFile!(file, props.node.id)
            : undefined
        }
        coverPickerTick={coverPickerTick()}
        iconPickerTick={iconPickerTick()}
        descEditTick={descEditTick()}
        availableModels={props.availableModels}
        onEditModel={props.onEditModel}
        onNewModel={props.onNewModel}
        onCreatePresetModel={props.onCreatePresetModel}
        onUpdateModels={props.onUpdateModels}
        onModelAttached={() => setPropsCollapsed(false)}
        modelPickerTick={modelPickerTick()}
        onChangeView={props.onChangeView ? changeView : undefined}
        viewBlockedReason={(v) => viewSwitchBlocked(currentView(), v, displayBody())}
        isPinned={props.isPinned}
        onTogglePin={props.onTogglePin ? () => props.onTogglePin?.(props.node) : undefined}
        locked={isPageLocked()}
        onUnlock={togglePageLock}
        barLeft={renderBarLeft()}
        barRight={renderBarRight()}
        menu={renderMenu()}
        hideTitle={isTitleHidden()}
        askConfirm={props.askConfirm}
        onToast={props.onToast}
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
        allBlocks={props.allBlocks}
        formsByModel={props.formsByModel}
        availableModels={props.availableModels}
        collectionFields={props.collectionFields}
        onUpdateProp={(n, k, v) => {
          if (isPageLocked()) {
            props.onToast?.("Page is locked — click 🔒 Locked to unlock");
            return;
          }
          props.onUpdateProp(n, k, v);
        }}
        onAddCollectionProperty={props.onAddCollectionProperty}
        onOpenNode={props.onOpenNode}
        onOpenNodeNewTab={props.onOpenNodeNewTab}
        onOpenWikilink={props.onOpenWikilink}
        onQuickCreateInSourceCollection={props.onQuickCreateInSourceCollection}
        collapsed={propsCollapsed()}
        onSetCollapsed={setPropsCollapsed}
        focusedSlot={panelSlot()}
        onFocusSlot={(s) => setFocusedSlot(s < 0 ? -1 : s + 1)}
        slotBase={1}
        startAddTick={startAddTick()}
        onExitUp={() => focusSlot(0)}
        onExitDown={() => focusSlot(notesSlotIdx())}
        onOpenModelPicker={
          props.onUpdateModels ? () => setModelPickerTick((t) => t + 1) : undefined
        }
        onVisibleModelFieldsChange={setPanelVisibleModelFields}
        onToast={props.onToast}
        askConfirm={props.askConfirm}
        paneActive={props.paneActive}
      />
    );
  }

  return (
    <Show
      when={!expandedDocBlock() || !props.blockHandlers}
      fallback={
        isCollectionPage(props.node) && collectionSurface
          ? collectionSurface.renderExpandedBlock(() => expandedDocBlock()!.id)
          : body.renderExpandedBlock(() => expandedDocBlock()!.id)
      }
    >
    <div
      ref={(el) => {
        pageRootEl = el;
      }}
      class={[
        "node-page-shell",
        isFullWidth() ? "full-width" : "",
        isExplicitStandardWidth() ? "standard-width" : "",
        props.node.props._page_font === "serif" ? "page-font-serif" : "",
        props.node.props._page_font === "mono" ? "page-font-mono" : "",
        props.node.props._small_text === "true" ? "page-small-text" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {/* Sync conflict resolution banner */}
      <Show when={conflictInfo()}>
        {(info) => (
          <div class="conflict-banner" role="status">
            <span class="conflict-banner-text">
              <strong>Sync conflict:</strong>{" "}
              {info().role === "copy"
                ? `This is a conflicted copy from ${info().source}.`
                : `Conflicted copy from ${info().source} detected.`}
            </span>
            <button
              type="button"
              class="btn compact primary"
              onClick={() => setConflictModalOpen(true)}
            >
              Compare &amp; resolve…
            </button>
          </div>
        )}
      </Show>

      <Show when={conflictModalOpen() && conflictInfo()}>
        {(info) => (
          <Loading>
            <ConflictDiffModal
              conflict={info()}
              askConfirm={props.askConfirm}
              onKeepOriginal={(_orig, copy) => {
                void props.onDelete(copy);
                if (info().role === "copy" && info().original) {
                  props.onOpenNode(info().original!);
                }
              }}
              onUseCopy={(orig, copy) => {
                props.onUpdateBody(orig, copy.body_md);
                void props.onDelete(copy);
                if (info().role === "copy") props.onOpenNode(orig);
              }}
              onMergeBoth={(orig, copy, mergedBody) => {
                props.onUpdateBody(orig, mergedBody);
                void props.onDelete(copy);
                if (info().role === "copy") props.onOpenNode(orig);
              }}
              onOpenOther={(target) => props.onOpenNode(target)}
              onClose={() => setConflictModalOpen(false)}
            />
          </Loading>
        )}
      </Show>

      {/* A canvas page keeps the spatial board full-bleed, with collapsible Props tray and slide-over Page Notes drawer. */}
      <Show
        when={!isCanvasPageNode(props.node)}
        fallback={
          <div class="cd-page-shell">
            <div class="cd-page-top">
              {renderHeader()}
              <Show when={showCanvasProps()}>
                <div class="cd-page-props-tray">
                  {renderProps()}
                </div>
              </Show>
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
                  readOnly={isPageLocked()}
                  blobBaseUrl={props.blobBaseUrl}
                  onUploadFile={
                    props.onUploadFile
                      ? (file) => props.onUploadFile!(file, props.node.id)
                      : undefined
                  }
                  onCreateVaultPage={
                    props.onCreateVaultPage
                      ? (title, bodyMd) => props.onCreateVaultPage!(title, bodyMd, props.node.id)
                      : undefined
                  }
                  onToast={props.onToast}
                  onSaveBody={saveDiagram}
                  bodyFor={diagramBody}
                  onExit={leaveDiagram}
                  onOpenNode={(target, inNewTab) => {
                    if (inNewTab && props.onOpenNodeNewTab) props.onOpenNodeNewTab(target);
                    else props.onOpenNode(target);
                  }}
                  onOpenWikilink={props.onOpenWikilink}
                  onSaveLinkedNodeBody={props.onUpdateBody}
                  onHydrateNode={props.blockHandlers?.onHydrateNode}
                />
              </Loading>
              <Show when={showCanvasNotes()}>
                <aside
                  class="cd-page-notes-drawer"
                  onPointerDown={(e) => e.stopPropagation()}
                  onWheel={(e) => e.stopPropagation()}
                >
                  <div class="cd-note-drawer-head">
                    <span class="cd-note-drawer-title">📝 Page Notes</span>
                    <button
                      type="button"
                      class="cd-ctrl-btn"
                      title="Close notes drawer"
                      onClick={() => setCanvasNotesOpen(false)}
                    >
                      ×
                    </button>
                  </div>
                  <div class="cd-page-notes-drawer-body">
                    <body.View />
                  </div>
                </aside>
              </Show>
            </div>
            <Show when={canvasBacklinksOpen()}>
              <div class="cd-page-foot">
                <body.Links force={true} />
              </div>
            </Show>
          </div>
        }
      >
      <div
        class={[
          "node-page-scroll",
          isCollectionPage(props.node) ? "node-page-scroll-fullpage-db" : "",
          isCollectionFullBleed() ? "full-bleed" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <div
          class={[
            "node-page-inner",
            isFullWidth() ? "full-width" : "",
            isCollectionPage(props.node) ? "fullpage-db" : "",
            isCollectionFullBleed() ? "full-bleed" : "",
            isTitleHidden() ? "hide-title" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          onFocusIn={(e) => {
            // Stepping into the rows lets go of the title highlight.
            if (e.target instanceof HTMLElement && e.target.closest(".base-wrap")) setFocusedSlot(-1);
          }}
        >
          {renderHeader()}
          {renderProps()}
          <Show when={isBackingList(props.node) && !isEditingTemplate()}>
            <div class="hidden-children-banner" role="status">
              <div class="hidden-children-banner-text">
                <span class="base-view-icon">◌</span>
                <span>
                  <strong>Private backing list</strong>
                  {parentPage() ? ` under "${parentPage()!.title}"` : ""}
                  {" · hidden from sidebar, used by Select columns"}
                </span>
              </div>
              <Show when={props.onSurfaceCollection}>
                <div class="hidden-children-banner-actions">
                  <button
                    type="button"
                    class="btn compact primary"
                    title={
                      parentPage()
                        ? `Surface in sidebar tree right under "${parentPage()!.title}"`
                        : "Surface in sidebar"
                    }
                    onClick={() => props.onSurfaceCollection?.(props.node, "here")}
                  >
                    ⊞ Surface in sidebar
                  </button>
                  <Show when={props.node.parent_id !== null}>
                    <button
                      type="button"
                      class="btn compact"
                      title="Surface in sidebar and move to top level"
                      onClick={() => props.onSurfaceCollection?.(props.node, "root")}
                    >
                      ↑ Top level
                    </button>
                  </Show>
                </div>
              </Show>
            </div>
          </Show>
          <Show when={hiddenCollectionInfo()}>
            {(info) => (
              <div class="hidden-children-banner" role="status">
                <div class="hidden-children-banner-text">
                  <span class="base-view-icon">⊞</span>
                  <span>
                    {info().count === 1 ? "1 child page is" : `${info().count} child pages are`} in Collection view
                  </span>
                </div>
                <div class="hidden-children-banner-actions">
                  <Show when={props.onChangeView}>
                    <button
                      type="button"
                      class="btn compact primary"
                      onClick={() => changeView("collection")}
                    >
                      Switch to Collection
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="icon-btn"
                    aria-label="Dismiss notice"
                    title="Dismiss"
                    onClick={() => setDismissedChildBannerFor(props.node.id)}
                  >
                    ×
                  </button>
                </div>
              </div>
            )}
          </Show>
          <Show when={outlineOpen()}>
            <PageOutline
              headings={outlineHeadings()}
              sections={pageSections()}
              onJump={(h) => jumpToOutlineHeading(h.text)}
              onJumpBlock={(id) => jumpToBlockSection(id)}
              onClose={() => setOutlineOpen(false)}
            />
          </Show>
          <div
            class="node-page-body-slot"
            style={{ display: !isCollectionPage(props.node) || showCollectionNotes() ? undefined : "none" }}
          >
            <body.View />
          </div>
          <Show when={isCollectionPage(props.node)}>
            {renderCollection()}
            <body.Links />
          </Show>
        </div>
      </div>
      </Show>

      <Show when={sectionJumpOpen()}>
        <Loading fallback={null}>
          <SectionJumpModal
            sections={pageSections()}
            onJump={jumpToSection}
            onClose={() => setSectionJumpOpen(false)}
          />
        </Loading>
      </Show>
      {collectionSurface && isCollectionPage(props.node) ? <collectionSurface.Menu /> : null}
      <body.Overlays />
    </div>
    </Show>
  );
}
