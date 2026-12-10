import { createEffect, createMemo, createSignal, For, lazy, Loading, onCleanup, onSettled, Show } from "solid-js";
import {
  computeBacklinks,
  formatFileSize,
  isComputedField,
  isImageMime,
  isTemplateNode,
  isTrashedNode,
  resolveBlobUrl,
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
import type { ObsidianMode } from "./ObsidianEditor";
const DocEmbeddedBlock = lazy(() => import("./DocEmbeddedCollections"), {
  export: "DocEmbeddedBlock",
});
const ObsidianEditor = lazy(() => import("./ObsidianEditor"), { export: "ObsidianEditor" });
import {
  ensureEmbedMarkersInBody,
  stripAllEmbedMarkers,
  stripEmbedMarker,
} from "./docEmbeds";
import { shallowArrayEqual } from "./reactive";
import { savePageSnapshot } from "./pageHistory";
import { runPageKey, type PageKeyActions } from "./pageKeys";
import { replaceEmbedMarkerWithText, swapUploadPlaceholder } from "./markdownHelpers";
import { downloadCanvasFile, isCanvasPageNode, parseCanvasDocument } from "./canvasDiagram";
import {
  isCollectionPage,
  isHub,
  isRow,
  isStandaloneHub,
  pageIcon,
  VIEW_LABELS,
  pageViewOf,
  viewSwitchBlocked,
  type PageView,
} from "./pageView";
import { PageHeader } from "./PageHeader";
import { PageMenu } from "./PageMenu";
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
const PageHistoryModal = lazy(() => import("./modals/PageHistoryModal"), {
  export: "PageHistoryModal",
});

export type OpenDisplayMode = "center" | "side" | "full";

export function checklistStatsOf(md: string): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const line of md.split(/\r?\n/)) {
    const m = line.match(/^\s*[-*]\s+\[([ xX])\]\s*/);
    if (m) {
      total += 1;
      if (m[1].toLowerCase() === "x") done += 1;
    }
  }
  return { done, total };
}

export interface NodePageViewProps {
  node: TrackrNode;
  allNodes: TrackrNode[];
  availableModels?: Model[];
  formsByModel: Record<string, ModelForm>;
  collectionFields?: CollectionFieldSpec[];
  pageTemplates?: PageTemplate[];
  displayMode?: OpenDisplayMode;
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
  onDropNodesToContainer?: (nodeIds: number[], targetContainerId: number) => void;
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
  const mode = (): OpenDisplayMode => props.displayMode ?? "full";
  const isPeek = () => mode() !== "full";

  const [titleDraft, setTitleDraft] = createSignal<string | null>(null);
  const [bodyDraft, setBodyDraft] = createSignal<string | null>(null);
  const [historyOpen, setHistoryOpen] = createSignal(false);
  const [vimBarInfo, setVimBarInfo] = createSignal<{ mode: string; line: number; col: number }>({
    mode: "NORMAL",
    line: 1,
    col: 1,
  });
  const [noteMode, setNoteMode] = createSignal<ObsidianMode>("live");
  const [noteModeMenuOpen, setNoteModeMenuOpen] = createSignal(false);
  // Bumped to toggle the header's model picker (m) and to open the add-property box (Shift+A, +).
  const [modelPickerTick, setModelPickerTick] = createSignal(0);
  const [startAddTick, setStartAddTick] = createSignal(0);
  const [promoteMenuOpen, setPromoteMenuOpen] = createSignal(false);
  const [embedMenuOpen, setEmbedMenuOpen] = createSignal(false);
  const [embedContainerFilter, setEmbedContainerFilter] = createSignal("");
  const [embedNodeFilter, setEmbedNodeFilter] = createSignal("");

  const embeddableContainers = () => {
    const q = embedContainerFilter().trim().toLowerCase();
    return props.allNodes
      .filter(
        (n) =>
          isHub(n) &&
          n.id !== props.node.id &&
          !isTrashedNode(n) &&
          !isTemplateNode(n) &&
          (!q || n.title.toLowerCase().includes(q)),
      )
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
  };

  const embeddableItems = () => {
    const q = embedNodeFilter().trim().toLowerCase();
    return props.allNodes
      .filter(
        (n) =>
          !isStandaloneHub(n) &&
          n.id !== props.node.id &&
          !isTrashedNode(n) &&
          !isTemplateNode(n) &&
          (!q || n.title.toLowerCase().includes(q)),
      )
      .sort((a, b) => {
        // Diagrams & docs first when query is empty so key hubs/charts are quick to spot
        if (!q) {
          const aPri = isCanvasPageNode(a) ? 0 : !isRow(a) ? 1 : 2;
          const bPri = isCanvasPageNode(b) ? 0 : !isRow(b) ? 1 : 2;
          if (aPri !== bPri) return aPri - bPri;
        }
        return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
      });
  };

  async function embedCollectionAndScroll(
    opts?: {
      title?: string;
      model?: string;
      viewType?: BaseViewStyle;
      scope?: "local" | "global";
    },
    insertIntoEditor = true,
  ): Promise<number | null> {
    setEmbedMenuOpen(false);
    if (!props.onAddDocCollection) return null;
    const created = await props.onAddDocCollection(props.node, opts);
    if (!created) return null;
    if (insertIntoEditor) {
      queueMicrotask(() => {
        const host = pageRootEl?.querySelector(".obsidian-cm-host");
        if (host instanceof HTMLElement) {
          host.dispatchEvent(
            new CustomEvent("trackr:editor-insert-embed", { detail: { blockId: created.id } }),
          );
        }
      });
    }
    return created.id;
  }

  async function embedContainerAndScroll(
    opts?: { containerId?: number; title?: string },
    insertIntoEditor = true,
  ): Promise<number | null> {
    setEmbedMenuOpen(false);
    setEmbedContainerFilter("");
    if (!props.onAddDocContainer) return null;
    const created = await props.onAddDocContainer(props.node, opts);
    if (!created) return null;
    if (insertIntoEditor) {
      queueMicrotask(() => {
        const host = pageRootEl?.querySelector(".obsidian-cm-host");
        if (host instanceof HTMLElement) {
          host.dispatchEvent(
            new CustomEvent("trackr:editor-insert-embed", { detail: { blockId: created.id } }),
          );
        }
      });
    }
    return created.id;
  }

  async function embedNodeAndScroll(
    targetNode: TrackrNode,
    insertIntoEditor = true,
  ): Promise<number | null> {
    setEmbedMenuOpen(false);
    setEmbedNodeFilter("");
    if (!props.onAddDocNode) return null;
    const created = await props.onAddDocNode(props.node, targetNode);
    if (!created) return null;
    if (insertIntoEditor) {
      queueMicrotask(() => {
        const host = pageRootEl?.querySelector(".obsidian-cm-host");
        if (host instanceof HTMLElement) {
          host.dispatchEvent(
            new CustomEvent("trackr:editor-insert-embed", { detail: { blockId: created.id } }),
          );
        }
      });
    }
    return created.id;
  }

  async function embedNewSubPageAndScroll(
    title?: string,
    insertIntoEditor = true,
  ): Promise<number | null> {
    setEmbedMenuOpen(false);
    setEmbedNodeFilter("");
    if (!props.onCreateSubPage) return null;
    const created = await props.onCreateSubPage(props.node, title);
    if (!created) return null;
    if (insertIntoEditor) {
      queueMicrotask(() => {
        const host = pageRootEl?.querySelector(".obsidian-cm-host");
        if (host instanceof HTMLElement) {
          host.dispatchEvent(
            new CustomEvent("trackr:editor-insert-embed", { detail: { blockId: created.id } }),
          );
        }
      });
    }
    return created.id;
  }

  async function embedColumnsAndScroll(insertIntoEditor = true): Promise<number | null> {
    setEmbedMenuOpen(false);
    if (!props.onAddDocColumns) return null;
    const created = await props.onAddDocColumns(props.node);
    if (!created) return null;
    if (insertIntoEditor) {
      queueMicrotask(() => {
        const host = pageRootEl?.querySelector(".obsidian-cm-host");
        if (host instanceof HTMLElement) {
          host.dispatchEvent(
            new CustomEvent("trackr:editor-insert-embed", { detail: { blockId: created.id } }),
          );
        }
      });
    }
    return created.id;
  }

  async function embedSectionAndScroll(
    title?: string,
    insertIntoEditor = true,
  ): Promise<number | null> {
    setEmbedMenuOpen(false);
    if (!props.onAddDocSection) return null;
    const created = await props.onAddDocSection(props.node, title);
    if (!created) return null;
    if (insertIntoEditor) {
      queueMicrotask(() => {
        const host = pageRootEl?.querySelector(".obsidian-cm-host");
        if (host instanceof HTMLElement) {
          host.dispatchEvent(
            new CustomEvent("trackr:editor-insert-embed", { detail: { blockId: created.id } }),
          );
        }
      });
    }
    return created.id;
  }

  async function embedButtonAndScroll(insertIntoEditor = true): Promise<number | null> {
    setEmbedMenuOpen(false);
    if (!props.onAddDocButton) return null;
    const created = await props.onAddDocButton(props.node);
    if (!created) return null;
    if (insertIntoEditor) {
      queueMicrotask(() => {
        const host = pageRootEl?.querySelector(".obsidian-cm-host");
        if (host instanceof HTMLElement) {
          host.dispatchEvent(
            new CustomEvent("trackr:editor-insert-embed", { detail: { blockId: created.id } }),
          );
        }
      });
    }
    return created.id;
  }

  async function embedCanvasAndScroll(insertIntoEditor = true): Promise<number | null> {
    setEmbedMenuOpen(false);
    if (!props.onAddDocCanvas) return null;
    const created = await props.onAddDocCanvas(props.node);
    if (!created) return null;
    if (insertIntoEditor) {
      queueMicrotask(() => {
        const host = pageRootEl?.querySelector(".obsidian-cm-host");
        if (host instanceof HTMLElement) {
          host.dispatchEvent(
            new CustomEvent("trackr:editor-insert-embed", { detail: { blockId: created.id } }),
          );
        }
      });
    }
    return created.id;
  }

  const openChecklistItems = () => {
    const out: { lineIdx: number; text: string }[] = [];
    const lines = displayBody().split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      const m = lines[i].match(/^\s*[-*]\s+\[\s\]\s+(.+)$/);
      if (m && m[1].trim()) out.push({ lineIdx: i, text: m[1].trim() });
    }
    return out;
  };

  const isEditingTemplate = () => isTemplateNode(props.node);

  const [propsCollapsed, setPropsCollapsedRaw] = createSignal(loadPropsCollapsed());
  function setPropsCollapsed(next: boolean) {
    setPropsCollapsedRaw(next);
    savePropsCollapsed(next);
  }
  const [focusedSlot, setFocusedSlot] = createSignal<number>(-1);
  const [attachments, setAttachments] = createSignal<Attachment[]>([]);
  const [attUploading, setAttUploading] = createSignal(false);
  const [attLightbox, setAttLightbox] = createSignal<{ src: string; alt: string } | null>(null);
  let pageRootEl: HTMLDivElement | undefined;
  let titleInputEl: HTMLInputElement | undefined;
  let attachInputEl: HTMLInputElement | undefined;

  async function refreshAttachments(nodeId: number) {
    if (!props.onListAttachments) {
      setAttachments([]);
      return;
    }
    try {
      const list = await props.onListAttachments(nodeId);
      if (props.node.id === nodeId) {
        setAttachments(list);
      }
    } catch {
      if (props.node.id === nodeId) setAttachments([]);
    }
  }

  async function handleNodeFileUpload(file: File): Promise<Attachment | null> {
    if (!props.onUploadFile) return null;
    const nodeId = props.node.id;
    setAttUploading(true);
    try {
      const att = await props.onUploadFile(file, nodeId);
      if (att && props.node.id === nodeId) {
        setAttachments((prev) => [att, ...prev.filter((a) => a.id !== att.id)]);
      }
      return att;
    } finally {
      setAttUploading(false);
    }
  }

  function insertAttachmentIntoBody(att: Attachment) {
    const safeLabel = att.filename.replace(/[\[\]]/g, "");
    const md = isImageMime(att.mime_type, att.filename)
      ? `![${safeLabel}](${att.url})`
      : `[${safeLabel}](${att.url})`;
    const cur = editorBody();
    const next = cur.trim().length > 0 ? `${cur.replace(/\s+$/, "")}\n\n${md}\n` : `${md}\n`;
    setBodyDraft(next);
    flushBody(next);
  }

  async function handleDeleteAttachment(att: Attachment) {
    if (!props.onDeleteAttachment) return;
    const ok = await props.onDeleteAttachment(att.id);
    if (ok) {
      setAttachments((prev) => prev.filter((a) => a.id !== att.id));
    }
  }

  // Reset local drafts & slot highlight cleanly ONLY when stepping to a different node ID
  let lastLoadedNodeId: number | null = null;
  let lastLoadedNode: TrackrNode | null = null;

  // The page the title/body drafts belong to. Right after a page switch props.node is
  // already the next page while the drafts still hold the previous page's text.
  function draftOwner(): TrackrNode | null {
    // props.node can already be null while a closing peek panel is torn down.
    const cur = props.node as TrackrNode | null;
    if (cur && (lastLoadedNodeId === null || lastLoadedNodeId === cur.id)) return cur;
    return props.allNodes?.find((n) => n.id === lastLoadedNodeId) ?? lastLoadedNode;
  }

  function flushDrafts(owner = draftOwner()) {
    const body = bodyDraft();
    if (body !== null) flushBody(body, owner);
    flushTitle(owner);
  }

  // Keeps a plain copy of the loaded page: props can't be read any more while this view is
  // being torn down, but its drafts still have to be saved then.
  createEffect(
    () => props.node as TrackrNode | null,
    (n) => {
      if (n && n.id === lastLoadedNodeId) lastLoadedNode = n;
    },
  );

  // Unsaved edits are saved when the page closes or the window unloads, not just on blur.
  const flushOnUnload = () => flushDrafts();
  window.addEventListener("beforeunload", flushOnUnload);
  // Read once: an upload can finish after this view is gone, when props can't be read.
  const finishUploadInApp = props.onFinishUploadInNode;
  let disposed = false;
  onCleanup(() => {
    window.removeEventListener("beforeunload", flushOnUnload);
    flushDrafts(lastLoadedNode);
    disposed = true;
  });

  createEffect(
    () => props.node.id,
    (nodeId) => {
      if (nodeId === lastLoadedNodeId) return;
      // Save the previous page's unsaved title and text before the drafts are reset.
      if (lastLoadedNodeId !== null) flushDrafts();
      lastLoadedNodeId = nodeId;
      lastLoadedNode = props.node;
      setTitleDraft(null);
      setBodyDraft(null);
      setFocusedSlot(-1);
      setEmbedMenuOpen(false);
      setNoteModeMenuOpen(false);
      setAttLightbox(null);
      void refreshAttachments(nodeId);
    },
  );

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
    flushTitle();
    if (bodyDraft() !== null) flushBody(bodyDraft()!);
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
    // propCount+2 = Full-page document editor (text + inline embedded collections/containers)
    return visiblePropCount() + 3;
  }

  function enterTextSegment(
    _segIdx = 0,
    edge: "start" | "end" = "start",
    vimInsert?: "i" | "a" | "o",
  ) {
    setFocusedSlot(notesSlotIdx());
    if (vimInsert && noteMode() === "preview") {
      setNoteMode("live");
    }
    const focusNow = () => {
      const host = pageRootEl?.querySelector(".obsidian-cm-host");
      if (host instanceof HTMLElement) {
        host.dispatchEvent(
          new CustomEvent("trackr:editor-focus-edge", { detail: { edge, vimInsert } }),
        );
        return true;
      }
      const cm = pageRootEl?.querySelector(".cm-content");
      if (cm instanceof HTMLElement) {
        cm.focus();
        return true;
      }
      return false;
    };
    const tryFocus = (attemptsLeft: number) => {
      if (!focusNow() && attemptsLeft > 0) {
        requestAnimationFrame(() => tryFocus(attemptsLeft - 1));
      }
    };
    queueMicrotask(() => tryFocus(4));
  }

  // Reading view has no editor to put the cursor in, so its text is one slot that
  // j/k scroll through; k at the top goes back up to the properties.
  const readingTextFocused = () => noteMode() === "preview" && focusedSlot() === notesSlotIdx();
  function pageScroller(): HTMLElement | null {
    const el = pageRootEl?.querySelector(".node-page-scroll");
    return el instanceof HTMLElement ? el : null;
  }

  function focusSlot(idx: number) {
    const maxSlot = totalNavSlots() - 1;
    if (idx >= notesSlotIdx() && noteMode() === "preview") {
      setFocusedSlot(notesSlotIdx());
      return;
    }
    if (idx >= notesSlotIdx()) {
      // Stepping down from Properties (or pressing j again when focus dropped to body)
      // flows straight into the full-page editor
      enterTextSegment(0, "start");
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
    if (slotIdx >= notesSlotIdx()) {
      enterTextSegment(0, "start");
    }
  }

  function onPageKeyDown(e: KeyboardEvent) {
    if (e.defaultPrevented) return;
    if (!isPeek() && props.paneActive === false) return;
    // If a peek overlay is open above a full-page view, let the peek panel handle keys first
    if (!isPeek() && document.querySelector(".peek-backdrop")) return;
    if (document.querySelector(".modal-backdrop")) return;

    if (
      e.key === "Escape" &&
      (embedMenuOpen() || noteModeMenuOpen())
    ) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      setEmbedMenuOpen(false);
      setNoteModeMenuOpen(false);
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

    // Alt+← / Alt+→ or Alt+↑ / Alt+↓: step to prev/next sibling item in the collection (works anytime!)
    if (e.altKey && !mod && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      if (stepSibling(e.key === "ArrowLeft" ? -1 : 1)) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
      return;
    }

    // Ctrl/⌘+Shift+Enter: open current item in its own new tab
    if (mod && e.shiftKey && !e.altKey && e.key === "Enter" && props.onOpenNodeNewTab) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      flushTitle();
      if (bodyDraft() !== null) flushBody(bodyDraft()!);
      props.onOpenNodeNewTab(props.node);
      return;
    }

    if (mod || e.altKey || typing) return;

    // A canvas page's diagram owns the keys while it has focus; around it the page keys apply.
    if (isCanvasPageNode(props.node)) {
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (t?.closest(".cd-viewport") || active?.closest(".cd-viewport")) return;
      runPageKey(e, pageKeyActions());
      return;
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

    // ↑ / ↓ (or k / j): move cleanly across Title -> Properties -> Notes
    if (e.key === "ArrowDown" || low === "j") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (readingTextFocused()) {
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
    // here uses them (use [ / ] or Alt+←/→ to step sibling items).
    if (e.key === "ArrowLeft" || low === "h" || e.key === "ArrowRight" || low === "l") return;

    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (focusedSlot() >= 0) {
        activateSlot(focusedSlot());
      } else {
        // Default Enter focuses Notes editor
        enterTextSegment(0, "start");
      }
      return;
    }

    if (low === "p") {
      e.preventDefault();
      e.stopPropagation();
      setPropsCollapsed(!propsCollapsed());
      return;
    }
    if (e.shiftKey && low === "w") {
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
        // Clear value on focused typed property
        const f = modelFields()[slot - 1];
        if (f && !isComputedField(f)) {
          props.onUpdateProp(props.node, f.name, f.widget === "checkbox" ? false : "");
        }
        return;
      }
      if (!propsCollapsed() && slot > mLen && slot <= mLen + customKeys().length) {
        // Delete focused custom property
        const k = customKeys()[slot - mLen - 1];
        if (k) props.onUpdateProp(props.node, k, "");
        return;
      }
      if (slot === notesSlotIdx() && stripAllEmbedMarkers(displayBody()).length > 0 && docBlockIds().length === 0) {
        setBodyDraft(null);
        if (props.node.body_md !== "") props.onUpdateBody(props.node, "");
        return;
      }
      return;
    }
  }

  // The page keys (pageKeys.ts) as this page does them. A canvas page has no text to type in.
  function pageKeyActions(): PageKeyActions {
    const textPage = !isCanvasPageNode(props.node);
    return {
      editText: (how) => {
        if (textPage) enterTextSegment(0, how === "i" ? "start" : "end", how);
      },
      addChecklist: () => {
        if (!textPage) return;
        const cur = editorBody();
        const next = cur.trim() ? `${cur.trimEnd()}\n\n- [ ] ` : "- [ ] ";
        setBodyDraft(next);
        flushBody(next);
        enterTextSegment(0, "end", "a");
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

  // n: a child page. A text page links to it at the end of its text, so it is found
  // where it was made; a page shown as a layout gets a tile for it instead.
  async function newChildPage() {
    flushDrafts();
    const parent = props.node;
    const made = await props.onNewChildPage?.(parent);
    if (!made) return;
    if (!made.tiled && !isCanvasPageNode(parent) && parent.id === props.node.id) {
      const cur = editorBody();
      const link = `[[${made.page.title}]]`;
      const next = cur.trim() ? `${cur.trimEnd()}\n\n${link}\n` : `${link}\n`;
      setBodyDraft(next);
      flushBody(next);
    }
    props.onOpenNode(made.page);
  }
  onSettled(() => {
    const onPageCaptureKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !isPeek() || !props.onChangeDisplayMode) return;
      if (document.querySelector(".modal-backdrop")) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t?.closest(".base-popover, .page-prop-add-box")) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.shiftKey && !e.altKey && e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        flushTitle();
        if (bodyDraft() !== null) flushBody(bodyDraft()!);
        props.onChangeDisplayMode("full");
      }
    };
    const onOutsidePointer = (e: PointerEvent) => {
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (embedMenuOpen() && (!t || !t.closest(".embed-menu-anchor"))) {
        setEmbedMenuOpen(false);
      }
      if (noteModeMenuOpen() && (!t || !t.closest(".note-mode-anchor"))) {
        setNoteModeMenuOpen(false);
      }
    };
    // Alt+N (app/keyboard.ts): the page on screen makes the child page, as with n.
    const onNewChildRequest = (e: Event) => {
      if (e.defaultPrevented || !props.onNewChildPage) return;
      if (!isPeek() && (props.paneActive === false || document.querySelector(".peek-backdrop"))) return;
      e.preventDefault();
      void newChildPage();
    };
    window.addEventListener("keydown", onPageCaptureKeyDown, { capture: true });
    window.addEventListener("keydown", onPageKeyDown);
    window.addEventListener("pointerdown", onOutsidePointer);
    window.addEventListener("trackr:new-child-page", onNewChildRequest);
    return () => {
      window.removeEventListener("trackr:new-child-page", onNewChildRequest);
      window.removeEventListener("keydown", onPageCaptureKeyDown, { capture: true });
      window.removeEventListener("keydown", onPageKeyDown);
      window.removeEventListener("pointerdown", onOutsidePointer);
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

  const parentContainer = () =>
    props.node.parent_id !== null
      ? (props.allNodes.find((n) => n.id === props.node.parent_id) ?? null)
      : null;

  const modelFields = createMemo(() =>
    pageModelFields(props.node, props.formsByModel, props.collectionFields),
  );

  const customKeys = createMemo(() => pageCustomKeys(props.node, modelFields()));

  const backlinks = createMemo(() =>
    computeBacklinks(props.node, props.allNodes, props.formsByModel),
  );

  const displayBody = () => (bodyDraft() !== null ? bodyDraft()! : props.node.body_md);

  const docBlockIds = createMemo(() => (props.docBlocks ?? []).map((b) => b.id), {
    equals: shallowArrayEqual,
  });
  const docBlockById = createMemo(() => {
    const m = new Map<number, ContainerBlock>();
    for (const b of props.docBlocks ?? []) m.set(b.id, b);
    return m;
  });
  const editorBody = createMemo(() => ensureEmbedMarkersInBody(displayBody(), props.docBlocks ?? []));

  function removeEmbeddedBlock(blockId: number) {
    const cleaned = stripEmbedMarker(editorBody(), blockId);
    if (cleaned !== displayBody()) {
      setBodyDraft(cleaned);
      flushBody(cleaned);
    }
    props.onDeleteBlock?.(blockId);
  }

  function flattenEmbeddedNodeBlock(blockId: number, targetNode: TrackrNode) {
    const cleanTargetBody = stripAllEmbedMarkers(targetNode.body_md || "").trim();
    const inlinedText = cleanTargetBody
      ? `### ${targetNode.title}\n\n${cleanTargetBody}`
      : `### ${targetNode.title}`;
    const nextBody = replaceEmbedMarkerWithText(editorBody(), blockId, inlinedText);
    setBodyDraft(nextBody);
    flushBody(nextBody);
    props.onDeleteBlock?.(blockId);
  }

  const expandedDocBlock = createMemo(() => {
    const id = props.expandedDocBlockId;
    if (!id) return null;
    return docBlockById().get(id) ?? null;
  });

  const checklist = () => checklistStatsOf(displayBody());

  function flushTitle(owner = draftOwner()) {
    const d = titleDraft();
    setTitleDraft(null);
    if (owner && d !== null && d.trim() && d.trim() !== owner.title) {
      props.onUpdateTitle(owner, d.trim());
    }
  }

  function flushBody(next: string, owner = draftOwner()) {
    setBodyDraft(null);
    if (owner && next !== owner.body_md) {
      if (owner.body_md.trim().length > 0) {
        savePageSnapshot(owner.id, owner.title, owner.body_md);
      }
      props.onUpdateBody(owner, next);
    }
  }

  // An upload pasted into a page that is no longer open lands in that page's saved body.
  function finishUploadInNode(nodeId: number, placeholder: string, replacement: string) {
    const swap = (body: string) => swapUploadPlaceholder(body, placeholder, replacement);
    if (disposed) {
      finishUploadInApp?.(nodeId, placeholder, replacement);
      return;
    }
    if (nodeId === (props.node as TrackrNode | null)?.id && nodeId === lastLoadedNodeId) {
      const next = swap(displayBody());
      if (next !== displayBody()) {
        setBodyDraft(next);
        flushBody(next);
      }
      return;
    }
    if (finishUploadInApp) {
      finishUploadInApp(nodeId, placeholder, replacement);
      return;
    }
    const target = props.allNodes.find((n) => n.id === nodeId);
    if (!target) return;
    const next = swap(target.body_md);
    if (next !== target.body_md) props.onUpdateBody(target, next);
  }

  // The view this screen shows the page in.
  const currentView = (): PageView => (isCanvasPageNode(props.node) ? "canvas" : "text");

  function flushAllDrafts() {
    flushTitle();
    if (bodyDraft() !== null) flushBody(bodyDraft()!);
  }

  function changeView(view: PageView) {
    flushAllDrafts();
    props.onChangeView?.(props.node, view);
  }

  // Escape in the title drops the draft. A plain flag, because the blur handler runs
  // before a signal write lands.
  let titleCancelled = false;

  function renderCanvasStats() {
    const stats = createMemo(() => {
      const d = parseCanvasDocument(displayBody());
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
        <div class="item-sibling-nav" title="Previous / next item in collection ([ / ] or Alt+←/→)">
          <button
            type="button"
            class="ghost-tool"
            style="padding: 2px 6px"
            title="Previous item ([)"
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
            title="Next item (])"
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
            flushTitle();
            if (bodyDraft() !== null) flushBody(bodyDraft()!);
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
      <Show
        when={
          !isPeek() &&
          (props.onAddDocCollection || props.onAddDocContainer || props.onAddDocNode) &&
          !isEditingTemplate() &&
          !isCanvasPageNode(props.node)
        }
      >
        <div class="popover-anchor embed-menu-anchor">
          <button
            type="button"
            class={embedMenuOpen() ? "ghost-tool active" : "ghost-tool"}
            title="Embed an inline collection, page, item, or diagram in this page"
            onClick={() => setEmbedMenuOpen(!embedMenuOpen())}
          >
            + Embed
          </button>
          <Show when={embedMenuOpen()}>
            <div
              class="base-popover"
              style="right: 0; top: calc(100% + 4px); min-width: 240px; max-height: 70vh; overflow-y: auto"
              onClick={(e) => e.stopPropagation()}
            >
              <Show when={props.onAddDocCollection}>
                <div class="popover-label">Inline Collection</div>
                <div class="popover-list">
                  <button
                    type="button"
                    class="popover-item"
                    onClick={() => void embedCollectionAndScroll({ viewType: "table" })}
                  >
                    <span class="base-view-icon">⊞</span>
                    <span class="popover-item-label">Table</span>
                  </button>
                  <button
                    type="button"
                    class="popover-item"
                    onClick={() => void embedCollectionAndScroll({ viewType: "board" })}
                  >
                    <span class="base-view-icon">◫</span>
                    <span class="popover-item-label">Board</span>
                  </button>
                  <button
                    type="button"
                    class="popover-item"
                    onClick={() => void embedCollectionAndScroll({ viewType: "calendar" })}
                  >
                    <span class="base-view-icon">◷</span>
                    <span class="popover-item-label">Calendar</span>
                  </button>
                </div>
              </Show>
              <Show when={props.onAddDocContainer}>
                <div class="popover-divider" />
                <div class="popover-label">Page</div>
                <div class="popover-list">
                  <button
                    type="button"
                    class="popover-item"
                    onClick={() => void embedContainerAndScroll({ title: "New Page" })}
                  >
                    <span class="base-view-icon">+</span>
                    <span class="popover-item-label">New sub-page</span>
                  </button>
                </div>
                <Show when={props.allNodes.some((n) => isHub(n) && n.id !== props.node.id)}>
                  <input
                    class="input compact"
                    style="margin: 4px 6px 6px; width: calc(100% - 12px)"
                    placeholder="Embed existing page…"
                    value={embedContainerFilter()}
                    onInput={(e) => setEmbedContainerFilter(e.currentTarget.value)}
                  />
                  <div class="popover-list" style="max-height: 150px; overflow-y: auto">
                    <For each={embeddableContainers().slice(0, 20)}>
                      {(c) => (
                        <button
                          type="button"
                          class="popover-item"
                          onClick={() =>
                            void embedContainerAndScroll({
                              containerId: c.id,
                              title: c.title,
                            })
                          }
                        >
                          <span class="base-view-icon">
                            {typeof c.props.icon === "string" && c.props.icon.trim()
                              ? c.props.icon.trim()
                              : isCollectionPage(c)
                                ? "⊞"
                                : "▣"}
                          </span>
                          <span class="popover-item-label">{c.title}</span>
                          <span class="popover-item-meta">
                            {isCollectionPage(c) ? "collection" : "layout"}
                          </span>
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </Show>
              <Show when={props.onAddDocNode || props.onCreateSubPage}>
                <div class="popover-divider" />
                <div class="popover-label">Item / Page / Diagram</div>
                <Show when={props.onCreateSubPage}>
                  <div class="popover-list">
                    <button
                      type="button"
                      class="popover-item"
                      onClick={() => void embedNewSubPageAndScroll("Untitled Page")}
                    >
                      <span class="base-view-icon">+</span>
                      <span class="popover-item-label">New sub-page link</span>
                    </button>
                  </div>
                </Show>
                <Show when={props.onAddDocNode}>
                  <input
                    class="input compact"
                    style="margin: 4px 6px 6px; width: calc(100% - 12px)"
                    placeholder="Embed existing item, page, or diagram…"
                    value={embedNodeFilter()}
                    onInput={(e) => setEmbedNodeFilter(e.currentTarget.value)}
                  />
                  <div class="popover-list" style="max-height: 170px; overflow-y: auto">
                    <For each={embeddableItems().slice(0, 25)}>
                      {(item) => (
                        <button
                          type="button"
                          class="popover-item"
                          onClick={() => void embedNodeAndScroll(item)}
                        >
                          <span class="base-view-icon">
                            {pageIcon(item)}
                          </span>
                          <span class="popover-item-label">{item.title}</span>
                          <span class="popover-item-meta">
                            {isCanvasPageNode(item)
                              ? "diagram"
                              : typeof item.props.type === "string" && item.props.type
                                ? String(item.props.type)
                                : VIEW_LABELS[pageViewOf(item)]}
                          </span>
                        </button>
                      )}
                    </For>
                    <Show when={embeddableItems().length === 0}>
                      <div class="muted" style="padding: 6px 8px; font-size: 12px">
                        No matching items
                      </div>
                    </Show>
                  </div>
                </Show>
              </Show>
              <Show when={props.onAddDocColumns || props.onAddDocSection || props.onAddDocButton || props.onAddDocCanvas}>
                <div class="popover-divider" />
                <div class="popover-label">Layout & Blocks</div>
                <div class="popover-list">
                  <Show when={props.onAddDocColumns}>
                    <button
                      type="button"
                      class="popover-item"
                      onClick={() => void embedColumnsAndScroll()}
                    >
                      <span class="base-view-icon">◫</span>
                      <span class="popover-item-label">Side-by-side columns</span>
                    </button>
                  </Show>
                  <Show when={props.onAddDocSection}>
                    <button
                      type="button"
                      class="popover-item"
                      onClick={() => void embedSectionAndScroll("Section")}
                    >
                      <span class="base-view-icon">▾</span>
                      <span class="popover-item-label">Collapsible section</span>
                    </button>
                  </Show>
                  <Show when={props.onAddDocButton}>
                    <button
                      type="button"
                      class="popover-item"
                      onClick={() => void embedButtonAndScroll()}
                    >
                      <span class="base-view-icon">▷</span>
                      <span class="popover-item-label">Action button</span>
                    </button>
                  </Show>
                  <Show when={props.onAddDocCanvas}>
                    <button
                      type="button"
                      class="popover-item"
                      onClick={() => void embedCanvasAndScroll()}
                    >
                      <span class="base-view-icon">◇</span>
                      <span class="popover-item-label">Canvas diagram</span>
                    </button>
                  </Show>
                </div>
              </Show>
              <Show when={props.onAddDocCollection && (props.availableModels?.length ?? 0) > 0}>
                <div class="popover-divider" />
                <div class="popover-label">Linked Model Base</div>
                <div class="popover-list">
                  <For each={props.availableModels ?? []}>
                    {(m) => (
                      <button
                        type="button"
                        class="popover-item"
                        onClick={() =>
                          void embedCollectionAndScroll({
                            title: m.name,
                            model: m.name,
                            viewType: "table",
                            scope: "global",
                          })
                        }
                      >
                        <span class="base-view-icon">❖</span>
                        <span class="popover-item-label">{m.name}</span>
                        <span class="popover-item-meta">linked</span>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          </Show>
        </div>
      </Show>
      <Show when={!isPeek() && !isCanvasPageNode(props.node)}>
        <div class="popover-anchor note-mode-anchor">
          <button
            type="button"
            class={
              noteModeMenuOpen() || noteMode() !== "live"
                ? "ghost-tool active"
                : "ghost-tool"
            }
            title="Editor mode (Live preview, Source, Reading view · ⌘E)"
            aria-expanded={noteModeMenuOpen() ? "true" : "false"}
            onClick={(e) => {
              e.stopPropagation();
              setEmbedMenuOpen(false);
              setNoteModeMenuOpen(!noteModeMenuOpen());
            }}
          >
            {noteMode() === "live" ? "Live" : noteMode() === "source" ? "Source" : "Read"} ▾
          </button>
          <Show when={noteModeMenuOpen()}>
            <div
              class="base-popover"
              style="right: 0; top: calc(100% + 4px); min-width: 172px"
              onClick={(e) => e.stopPropagation()}
            >
              <div class="popover-list">
                <button
                  type="button"
                  class={noteMode() === "live" ? "popover-item active" : "popover-item"}
                  onClick={() => {
                    setNoteMode("live");
                    setNoteModeMenuOpen(false);
                  }}
                >
                  <span class="base-view-icon">¶</span>
                  <span class="popover-item-label">Live preview</span>
                  <Show when={noteMode() === "live"}>
                    <span class="popover-check">✓</span>
                  </Show>
                </button>
                <button
                  type="button"
                  class={noteMode() === "source" ? "popover-item active" : "popover-item"}
                  onClick={() => {
                    setNoteMode("source");
                    setNoteModeMenuOpen(false);
                  }}
                >
                  <span class="base-view-icon">≡</span>
                  <span class="popover-item-label">Source</span>
                  <Show when={noteMode() === "source"}>
                    <span class="popover-check">✓</span>
                  </Show>
                </button>
                <button
                  type="button"
                  class={noteMode() === "preview" ? "popover-item active" : "popover-item"}
                  onClick={() => {
                    setNoteMode("preview");
                    setNoteModeMenuOpen(false);
                  }}
                >
                  <span class="base-view-icon">◎</span>
                  <span class="popover-item-label">Reading view</span>
                  <span class="popover-item-meta">⌘E</span>
                </button>
              </div>
            </div>
          </Show>
        </div>
      </Show>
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
        onBeforeAction={flushAllDrafts}
        onChangeView={props.onChangeView ? changeView : undefined}
        viewBlockedReason={(v) => viewSwitchBlocked(currentView(), v, displayBody())}
        onOpenNewTab={props.onOpenNodeNewTab ? () => props.onOpenNodeNewTab?.(props.node) : undefined}
        onOpenSettings={props.onOpenNodeSettings ? () => props.onOpenNodeSettings?.(props.node) : undefined}
        settingsCount={props.nodeWorkflowCount}
        onOpenGraph={props.onOpenLocalGraph ? () => props.onOpenLocalGraph?.(props.node) : undefined}
        onOpenHistory={() => setHistoryOpen(true)}
        onAttach={props.onUploadFile ? () => attachInputEl?.click() : undefined}
        attachBusy={attUploading()}
        isPinned={props.isPinned}
        onTogglePin={props.onTogglePin ? () => props.onTogglePin?.(props.node) : undefined}
        fullWidth={isFullWidth()}
        onSetFullWidth={isCanvasPageNode(props.node) ? undefined : setItemFullWidth}
        editorMode={noteMode()}
        onSetEditorMode={isCanvasPageNode(props.node) ? undefined : setNoteMode}
        peekMode={mode() === "center" ? "center" : "side"}
        onTogglePeekMode={
          isPeek() && props.onChangeDisplayMode
            ? () => props.onChangeDisplayMode?.(mode() === "center" ? "side" : "center")
            : undefined
        }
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
                    downloadCanvasFile(titleDraft() ?? props.node.title, parseCanvasDocument(displayBody()));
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
        parent={parentContainer()}
        onBack={() => {
          flushAllDrafts();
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
          if (e.key === "Enter" || (e.key === "ArrowDown" && !isCanvasPageNode(props.node))) {
            e.preventDefault();
            flushTitle();
            if (isCanvasPageNode(props.node)) e.currentTarget.blur();
            else enterTextSegment(0, "start");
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
        isPeek={isPeek()}
        onExpandPeek={
          props.onChangeDisplayMode
            ? () => {
                flushAllDrafts();
                props.onChangeDisplayMode?.("full");
              }
            : undefined
        }
        onClosePeek={() => {
          flushAllDrafts();
          props.onBack();
        }}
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
        onExitDown={isCanvasPageNode(props.node) ? undefined : () => focusSlot(notesSlotIdx())}
        paneActive={isPeek() ? true : props.paneActive}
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
                    title="Move collection to another page or document"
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
                          removeEmbeddedBlock(id);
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
        mode() === "center" ? "peek-center" : mode() === "side" ? "peek-side" : "",
        isFullWidth() ? "full-width" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <Show when={props.onUploadFile && !isEditingTemplate()}>
        <input
          ref={(el) => {
            attachInputEl = el;
          }}
          type="file"
          multiple
          style="display: none"
          onChange={(e) => {
            const files = e.currentTarget.files ? Array.from(e.currentTarget.files) : [];
            e.currentTarget.value = "";
            if (files.length === 0) return;
            void (async () => {
              for (const f of files) {
                await handleNodeFileUpload(f);
              }
            })();
          }}
        />
      </Show>

      {/* Notion-Style Editing Template Banner */}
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
                  flushTitle();
                  if (bodyDraft() !== null) flushBody(bodyDraft()!);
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
                flushTitle();
                if (bodyDraft() !== null) flushBody(bodyDraft()!);
                props.onBack();
              }}
            >
              Done
            </button>
          </div>
        </div>
      </Show>

      {/* Full-bleed Obsidian-style Canvas Diagram View OR Standard Document Page */}
      <Show
        when={!isCanvasPageNode(props.node)}
        fallback={
          <div class="cd-page-shell">
            <div class="cd-page-top">
              {renderHeader()}
              {renderProps()}
            </div>
            <div class="cd-page-body">
              <Loading fallback={<div class="muted" style="padding: 24px">Loading diagram…</div>}>
                <CanvasDiagramView
                  nodeId={props.node.id}
                  title={titleDraft() ?? props.node.title}
                  bodyMd={displayBody()}
                  allNodes={props.allNodes}
                  onSaveBody={(next) => {
                    setBodyDraft(next);
                    props.onUpdateBody(props.node, next);
                  }}
                  onOpenNode={(target, inNewTab) => {
                    if (inNewTab && props.onOpenNodeNewTab) props.onOpenNodeNewTab(target);
                    else props.onOpenNode(target);
                  }}
                  onOpenWikilink={props.onOpenWikilink}
                />
              </Loading>
            </div>
          </div>
        }
      >
      {/* Spacious Centered (or Full-Width) Notion × Obsidian Page Body */}
      <div class="node-page-scroll">
        <div class={isFullWidth() ? "node-page-inner full-width" : "node-page-inner"}>
          {renderHeader()}

          {renderProps()}

          {/* Attachments Strip (images & local files attached to this page) */}
          <Show when={attachments().length > 0 || attUploading()}>
            <div class="attachments-strip">
              <div class="attachments-strip-head">
                <span class="attachments-strip-label">
                  Attachments ({attachments().length})
                </span>
                <Show when={props.onUploadFile && !isEditingTemplate()}>
                  <button
                    type="button"
                    class="popover-ghost"
                    style="font-size: 11.5px; padding: 2px 7px"
                    onClick={() => attachInputEl?.click()}
                  >
                    + Add file
                  </button>
                </Show>
              </div>
              <div class="attachments-grid">
                <For each={attachments()}>
                  {(att) => {
                    const url = () => resolveBlobUrl(props.blobBaseUrl, att.url);
                    const img = () => isImageMime(att.mime_type, att.filename);
                    return (
                      <div class="attachment-chip">
                        <Show
                          when={img()}
                          fallback={
                            <a
                              class="attachment-icon-box"
                              href={url()}
                              target="_blank"
                              rel="noreferrer"
                              title={`Open ${att.filename}`}
                            >
                              ⎙
                            </a>
                          }
                        >
                          <button
                            type="button"
                            class="attachment-thumb-btn"
                            title={`Preview ${att.filename}`}
                            onClick={() => setAttLightbox({ src: url(), alt: att.filename })}
                          >
                            <img src={url()} alt={att.filename} loading="lazy" />
                          </button>
                        </Show>
                        <div class="attachment-meta">
                          <a
                            class="attachment-name"
                            href={url()}
                            target="_blank"
                            rel="noreferrer"
                            title={att.filename}
                          >
                            {att.filename}
                          </a>
                          <span class="attachment-size">
                            {formatFileSize(att.size_bytes)}
                          </span>
                        </div>
                        <div class="attachment-actions">
                          <button
                            type="button"
                            class="attachment-act-btn"
                            title="Insert into note body"
                            onClick={() => insertAttachmentIntoBody(att)}
                          >
                            ↵
                          </button>
                          <Show when={props.onDeleteAttachment}>
                            <button
                              type="button"
                              class="attachment-act-btn danger"
                              title="Remove attachment"
                              onClick={() => void handleDeleteAttachment(att)}
                            >
                              ×
                            </button>
                          </Show>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </div>
            </div>
          </Show>

          {/* Single Full-Page Document Editor — Embedded Collections & Containers live inside the same CodeMirror document */}
          <div
            class="page-notes-wrap page-doc-flow"
            onClick={(e) => {
              if (window.getSelection()?.toString()) return;
              if (e.target === e.currentTarget) {
                enterTextSegment(0, "end");
              }
            }}
          >
            <Show when={checklist().total > 0}>
              <div class="card-checklist-bar">
                <span class="muted" style="font-size: 11.5px; font-weight: 600">
                  ✓ {checklist().done}/{checklist().total}
                </span>
                <div class="card-checklist-track">
                  <div
                    class={
                      checklist().done === checklist().total
                        ? "card-checklist-fill complete"
                        : "card-checklist-fill"
                    }
                    style={{
                      width: `${Math.round((checklist().done / checklist().total) * 100)}%`,
                    }}
                  />
                </div>
                <span class="muted" style="font-size: 11px">
                  {Math.round((checklist().done / checklist().total) * 100)}%
                </span>
                <Show
                  when={
                    props.onPromoteChecklistLine &&
                    openChecklistItems().length > 0 &&
                    !isEditingTemplate()
                  }
                >
                  <div class="popover-anchor" style="margin-left: 6px">
                    <button
                      type="button"
                      class="ghost-pill"
                      title="Turn a checklist line into a real Collection item"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPromoteMenuOpen(!promoteMenuOpen());
                      }}
                    >
                      ↗ Promote task
                    </button>
                    <Show when={promoteMenuOpen()}>
                      <div
                        class="base-popover"
                        style="right: 0; top: calc(100% + 4px); min-width: 240px; max-width: 320px"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div class="popover-label">Convert to Collection Item</div>
                        <div class="popover-list">
                          <For each={openChecklistItems()}>
                            {(ci) => (
                              <button
                                type="button"
                                class="popover-item"
                                onClick={() => {
                                  setPromoteMenuOpen(false);
                                  if (bodyDraft() !== null) flushBody(bodyDraft()!);
                                  props.onPromoteChecklistLine?.(props.node, ci.text, ci.lineIdx);
                                }}
                              >
                                <span>↗</span>
                                <span class="popover-item-label">{ci.text}</span>
                              </button>
                            )}
                          </For>
                        </div>
                      </div>
                    </Show>
                  </div>
                </Show>
              </div>
            </Show>

            <div
              class="page-editor-wrap page-flow-seg-tail"
              data-doc-seg={0}
              data-item-slot={notesSlotIdx()}
              onClick={() => setFocusedSlot(notesSlotIdx())}
            >
              <Loading fallback={<div class="muted" style="padding: 12px 0">Loading editor...</div>}>
                <ObsidianEditor
                  value={editorBody()}
                  mode={noteMode()}
                  expanded={!isPeek()}
                  scrollToHeading={props.scrollToHeading}
                  onClickTag={props.onClickTag}
                  vimMode={props.vimMode}
                  onVimStatusChange={setVimBarInfo}
                  placeholder="Start writing… Type / for commands, [[ to link a page, # for headings"
                  allNodes={props.allNodes}
                  currentNode={props.node}
                  backlinks={backlinks()}
                  onLinkUnlinkedMention={(srcNode, nextBody) => props.onUpdateBody(srcNode, nextBody)}
                  pageTemplates={props.pageTemplates}
                  blobBaseUrl={props.blobBaseUrl}
                  embedBlockIds={docBlockIds()}
                  renderEmbed={
                    props.onCommitBlock
                      ? (blockId, nav) => (
                          <Show when={docBlockById().get(blockId)}>
                            {(blk) => (
                              <div class="doc-embedded-inline-slot">
                                <DocEmbeddedBlock
                                  hostNode={props.node}
                                  block={blk()}
                                  allBlocks={props.allBlocks ?? []}
                                  allNodes={props.allNodes}
                                  formsByModel={props.formsByModel}
                                  onExitUp={nav.exitUp}
                                  onExitDown={nav.exitDown}
                                  onCommitBlock={props.onCommitBlock!}
                                  onExpandBlock={props.onExpandDocBlock}
                                  onEditBlock={props.onEditBlock}
                                  onMoveBlock={props.onMoveBlock}
                                  onDeleteBlock={
                                    props.onDeleteBlock ? removeEmbeddedBlock : undefined
                                  }
                                  onOpenNode={props.onOpenNode}
                                  onOpenNodeNewTab={props.onOpenNodeNewTab}
                                  onOpenWikilink={props.onOpenWikilink}
                                  onQuickCreate={props.onQuickCreateItem}
                                  onQuickRename={props.onUpdateTitle}
                                  onQuickPropChange={props.onUpdateProp}
                                  onUpdateNodeBody={props.onUpdateBody}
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
                                  onDropNodesToCollectionBlock={props.onDropNodesToCollectionBlock}
                                  onDropNodesToContainer={props.onDropNodesToContainer}
                                  onFlattenNodeBlock={flattenEmbeddedNodeBlock}
                                  onRunButtonBlock={props.onRunButtonBlock}
                                  onOpenCreateModal={props.onOpenCreateModal}
                                />
                              </div>
                            )}
                          </Show>
                        )
                      : undefined
                  }
                  onUploadFile={props.onUploadFile ? (file) => handleNodeFileUpload(file) : undefined}
                  onFinishUploadInNode={finishUploadInNode}
                  onEmbedCollection={
                    props.onAddDocCollection && !isEditingTemplate()
                      ? (viewType) => embedCollectionAndScroll({ viewType }, false)
                      : undefined
                  }
                  onEmbedContainer={
                    props.onAddDocContainer && !isEditingTemplate()
                      ? () => embedContainerAndScroll({ title: "New Page" }, false)
                      : undefined
                  }
                  onEmbedSubPage={
                    props.onCreateSubPage && !isEditingTemplate()
                      ? () => embedNewSubPageAndScroll("Untitled Page", false)
                      : undefined
                  }
                  onEmbedColumns={
                    props.onAddDocColumns && !isEditingTemplate()
                      ? () => embedColumnsAndScroll(false)
                      : undefined
                  }
                  onEmbedSection={
                    props.onAddDocSection && !isEditingTemplate()
                      ? () => embedSectionAndScroll("Section", false)
                      : undefined
                  }
                  onEmbedButton={
                    props.onAddDocButton && !isEditingTemplate()
                      ? () => embedButtonAndScroll(false)
                      : undefined
                  }
                  onEmbedCanvas={
                    props.onAddDocCanvas && !isEditingTemplate()
                      ? () => embedCanvasAndScroll(false)
                      : undefined
                  }
                  onOpenEmbedMenu={
                    (props.onAddDocNode || props.onAddDocContainer || props.onAddDocCollection) &&
                    !isEditingTemplate()
                      ? () => setEmbedMenuOpen(true)
                      : undefined
                  }
                  onDropNodesIntoEditor={
                    props.onDropNodesToHostPage && !isEditingTemplate()
                      ? (ids) => props.onDropNodesToHostPage!(ids, props.node)
                      : undefined
                  }
                  onExitUp={() => {
                    if (notesSlotIdx() <= 1 && titleInputEl) {
                      setFocusedSlot(0);
                      titleInputEl.focus();
                      const len = titleInputEl.value.length;
                      titleInputEl.setSelectionRange(len, len);
                    } else {
                      focusSlot(Math.max(0, notesSlotIdx() - 1));
                    }
                  }}
                  onOpenWikilink={props.onOpenWikilink}
                  onOpenNode={props.onOpenNode}
                  onOpenNodeNewTab={props.onOpenNodeNewTab}
                  onModeChange={setNoteMode}
                  onChange={(next) => setBodyDraft(next)}
                  onSave={(next) => flushBody(next)}
                />
              </Loading>
            </div>
          </div>
        </div>
      </div>
      </Show>

      <Show when={!isCanvasPageNode(props.node) && props.vimMode && noteMode() !== "preview"}>
        <div
          class={`vim-bottom-bar mode-${vimBarInfo().mode.toLowerCase()}`}
          title="Vim mode active · :w to save · / to search · Esc for Normal mode"
        >
          <div class="vim-bottom-left">
            <span class="vim-bottom-badge">{vimBarInfo().mode}</span>
          </div>
          <div class="vim-bottom-right">
            <span>
              Ln {vimBarInfo().line}, Col {vimBarInfo().col}
            </span>
          </div>
        </div>
      </Show>

      {/* Attachment Image Lightbox */}
      <Show when={attLightbox()}>
        {(lb) => (
          <div
            class="image-lightbox-backdrop"
            tabindex={-1}
            onClick={() => setAttLightbox(null)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setAttLightbox(null);
            }}
          >
            <div class="image-lightbox-card" onClick={(e) => e.stopPropagation()}>
              <div class="image-lightbox-head">
                <span class="image-lightbox-title">{lb().alt || "Image preview"}</span>
                <div class="row-actions" style="gap: 8px">
                  <a
                    class="ghost-btn small"
                    href={lb().src}
                    target="_blank"
                    rel="noreferrer"
                  >
                    ↗ Open
                  </a>
                  <button
                    type="button"
                    class="ghost-btn small"
                    onClick={() => setAttLightbox(null)}
                    aria-label="Close image preview"
                  >
                    ×
                  </button>
                </div>
              </div>
              <div class="image-lightbox-body">
                <img src={lb().src} alt={lb().alt || "Image"} />
              </div>
            </div>
          </div>
        )}
      </Show>

      <Show when={historyOpen()}>
        <Loading fallback={null}>
          <PageHistoryModal
            node={props.node}
            currentTitle={titleDraft() ?? props.node.title}
            currentBody={displayBody()}
            onRestore={(restoredTitle, restoredBody) => {
              setTitleDraft(null);
              setBodyDraft(null);
              if (restoredTitle && restoredTitle !== props.node.title) {
                props.onUpdateTitle(props.node, restoredTitle);
              }
              props.onUpdateBody(props.node, restoredBody);
            }}
            onClose={() => setHistoryOpen(false)}
          />
        </Loading>
      </Show>
    </div>
    </Show>
  );
}
