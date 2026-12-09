import { createEffect, createMemo, createSignal, For, lazy, Loading, onCleanup, onSettled, Show } from "solid-js";
import {
  choiceColorsOf,
  cleanFieldDoc,
  collectionFieldToFormField,
  computeBacklinks,
  formatFileSize,
  formatMultiValue,
  formulaExprOf,
  isComputedField,
  isImageMime,
  isInternalPropKey,
  isMultiSelectField,
  isTemplateNode,
  isTrashedNode,
  multiSelectChoicesOf,
  notionColorForValue,
  parseMultiValue,
  relationCandidates,
  relationTargetOf,
  resolveBlobUrl,
  resolveRelationNode,
  rollupSpecOf,
  type Attachment,
  type BaseViewStyle,
  type CollectionFieldSpec,
  type CollectionFieldType,
  type CollectionItemTemplate,
  type ContainerBlock,
  type FormField,
  type Model,
  type ModelForm,
  type PageTemplate,
  type PropValue,
  type TrackrNode,
} from "./api";
import { evaluateComputedField } from "./formulas";
import type { ObsidianMode } from "./ObsidianEditor";
const DocEmbeddedBlock = lazy(() => import("./DocEmbeddedCollections"), {
  export: "DocEmbeddedBlock",
});
const ObsidianEditor = lazy(() => import("./ObsidianEditor"), { export: "ObsidianEditor" });
import {
  CORE_PROPERTY_TYPES,
  DefaultValueEditor,
  optionDraftsToResult,
  SelectOptionsEditor,
  type OptionDraft,
} from "./PropertyEditorParts";
import { DateRangeInput } from "./InlineCellEditors";
import {
  ensureEmbedMarkersInBody,
  stripAllEmbedMarkers,
  stripEmbedMarker,
} from "./docEmbeds";
import { shallowArrayEqual } from "./reactive";
import { parseHttpUrl } from "./collectionEngine";
import { exportPage } from "./exporting";
import { savePageSnapshot } from "./pageHistory";
import { replaceEmbedMarkerWithText, swapUploadPlaceholder } from "./markdownHelpers";
import { WikilinkPropField } from "./WikilinkText";
import { downloadCanvasFile, isCanvasPageNode, parseCanvasDocument } from "./canvasDiagram";
import { isCollectionPage } from "./pageView";
const CanvasDiagramView = lazy(() => import("./CanvasDiagramView"), {
  export: "CanvasDiagramView",
});
const PageHistoryModal = lazy(() => import("./modals/PageHistoryModal"), {
  export: "PageHistoryModal",
});

export const CURATED_ICONS = [
  "▣",
  "⊞",
  "¶",
  "◈",
  "◇",
  "◉",
  "◎",
  "✦",
  "★",
  "❖",
  "◷",
  "⇄",
  "↗",
  "≡",
  "▤",
  "◫",
  "✓",
  "ƒ",
  "Σ",
  "#",
];

export type OpenDisplayMode = "center" | "side" | "full";

const PROPS_COLLAPSED_STORAGE_KEY = "trackr.propsCollapsed.v1";

function loadPropsCollapsed(): boolean {
  try {
    return window.localStorage.getItem(PROPS_COLLAPSED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function savePropsCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(PROPS_COLLAPSED_STORAGE_KEY, collapsed ? "1" : "0");
  } catch {
    // ignore storage quota errors
  }
}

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
  onSwitchToLayout?: (node: TrackrNode) => void;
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
}

/** How far one j/k scrolls the page in reading view. */
const READING_STEP_PX = 80;

export function NodePageView(props: NodePageViewProps) {
  const mode = (): OpenDisplayMode => props.displayMode ?? "full";
  const isPeek = () => mode() !== "full";

  const [titleDraft, setTitleDraft] = createSignal<string | null>(null);
  const [bodyDraft, setBodyDraft] = createSignal<string | null>(null);
  const [moreMenuOpen, setMoreMenuOpen] = createSignal(false);
  const [historyOpen, setHistoryOpen] = createSignal(false);
  const [vimBarInfo, setVimBarInfo] = createSignal<{ mode: string; line: number; col: number }>({
    mode: "NORMAL",
    line: 1,
    col: 1,
  });
  const [noteMode, setNoteMode] = createSignal<ObsidianMode>("live");
  const [noteModeMenuOpen, setNoteModeMenuOpen] = createSignal(false);
  const [openPropPicker, setOpenPropPicker] = createSignal<string | null>(null);
  const [relPickerFilter, setRelPickerFilter] = createSignal("");
  const [iconPickerOpen, setIconPickerOpen] = createSignal(false);
  const [modelPickerOpen, setModelPickerOpen] = createSignal(false);
  const [addingProp, setAddingProp] = createSignal(false);
  const [newPropMode, setNewPropMode] = createSignal<"typed" | "custom">("custom");
  const [newPropKey, setNewPropKey] = createSignal("");
  const [newPropVal, setNewPropVal] = createSignal("");
  const [newPropType, setNewPropType] = createSignal<CollectionFieldType>("text");
  const [newPropOpts, setNewPropOpts] = createSignal<OptionDraft[]>([]);
  const [newPropRel, setNewPropRel] = createSignal("any");
  const [newPropDef, setNewPropDef] = createSignal("");
  const [promoteMenuOpen, setPromoteMenuOpen] = createSignal(false);
  const [embedMenuOpen, setEmbedMenuOpen] = createSignal(false);
  const [embedContainerFilter, setEmbedContainerFilter] = createSignal("");
  const [embedNodeFilter, setEmbedNodeFilter] = createSignal("");

  const embeddableContainers = () => {
    const q = embedContainerFilter().trim().toLowerCase();
    return props.allNodes
      .filter(
        (n) =>
          n.kind === "container" &&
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
          (n.kind === "item" || n.kind === "doc") &&
          n.id !== props.node.id &&
          !isTrashedNode(n) &&
          !isTemplateNode(n) &&
          (!q || n.title.toLowerCase().includes(q)),
      )
      .sort((a, b) => {
        // Diagrams & docs first when query is empty so key hubs/charts are quick to spot
        if (!q) {
          const aPri = isCanvasPageNode(a) ? 0 : a.kind === "doc" ? 1 : 2;
          const bPri = isCanvasPageNode(b) ? 0 : b.kind === "doc" ? 1 : 2;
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
  // On the "+ Add property" row, l moves the highlight to the Hide / Show button.
  const [footerOnToggle, setFooterOnToggle] = createSignal(false);
  createEffect(
    () => focusedSlot(),
    (slot) => {
      if (slot < 0) setFooterOnToggle(false);
    },
  );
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
      setAddingProp(false);
      setIconPickerOpen(false);
      setModelPickerOpen(false);
      setEmbedMenuOpen(false);
      setMoreMenuOpen(false);
      setNoteModeMenuOpen(false);
      setOpenPropPicker(null);
      setRelPickerFilter("");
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

  function activateSlot(slotIdx: number) {
    if (slotIdx === 0) {
      titleInputEl?.focus();
      titleInputEl?.select();
      return;
    }
    const propCount = visiblePropCount();
    if (slotIdx === addPropSlotIdx()) {
      setPropsCollapsed(false);
      if (props.onAddCollectionProperty) setNewPropMode("typed");
      setAddingProp(true);
      return;
    }
    if (slotIdx >= notesSlotIdx()) {
      enterTextSegment(0, "start");
      return;
    }
    const mFields = modelFields();
    if (slotIdx >= 1 && slotIdx <= mFields.length) {
      const f = mFields[slotIdx - 1];
      if (f && (f.widget === "checkbox" || typeof props.node.props[f.name] === "boolean")) {
        props.onUpdateProp(props.node, f.name, !Boolean(props.node.props[f.name]));
        return;
      }
    }
    if (slotIdx >= 1 && slotIdx <= propCount) {
      const rowEl = pageRootEl?.querySelector(`[data-item-slot="${slotIdx}"]`);
      if (rowEl instanceof HTMLElement) {
        const pickerTrigger = rowEl.querySelector(".prop-picker-trigger");
        if (pickerTrigger instanceof HTMLElement) {
          pickerTrigger.click();
          return;
        }
        const wikiView = rowEl.querySelector(".page-prop-wikilink-view");
        if (wikiView instanceof HTMLElement) {
          wikiView.click();
          return;
        }
        const focusable = rowEl.querySelector("input, select, textarea, button");
        if (focusable instanceof HTMLElement) {
          focusable.focus();
          if (focusable instanceof HTMLInputElement && focusable.type !== "checkbox") {
            focusable.select();
          }
        }
      }
    }
  }

  function cycleFocusedProperty(dir: -1 | 1): boolean {
    const slotIdx = focusedSlot();
    if (propsCollapsed() || slotIdx < 1) return false;
    const mFields = modelFields();
    if (slotIdx > mFields.length) return false;
    const f = mFields[slotIdx - 1];
    if (!f) return false;
    if (f.widget === "checkbox" || typeof props.node.props[f.name] === "boolean") {
      props.onUpdateProp(props.node, f.name, !Boolean(props.node.props[f.name]));
      return true;
    }
    if (f.widget === "select" && !isMultiSelectField(f) && f.choices.length > 0) {
      const cur = String(props.node.props[f.name] ?? "");
      const idx = f.choices.indexOf(cur);
      const nextIdx =
        idx < 0
          ? dir > 0
            ? 0
            : f.choices.length - 1
          : (idx + dir + f.choices.length) % f.choices.length;
      props.onUpdateProp(props.node, f.name, f.choices[nextIdx]);
      return true;
    }
    return false;
  }

  function onPageKeyDown(e: KeyboardEvent) {
    if (e.defaultPrevented) return;
    if (!isPeek() && props.paneActive === false) return;
    // If a peek overlay is open above a full-page view, let the peek panel handle keys first
    if (!isPeek() && document.querySelector(".peek-backdrop")) return;
    if (document.querySelector(".modal-backdrop")) return;

    if (
      e.key === "Escape" &&
      (moreMenuOpen() ||
        embedMenuOpen() ||
        iconPickerOpen() ||
        modelPickerOpen() ||
        noteModeMenuOpen() ||
        openPropPicker() !== null)
    ) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      setMoreMenuOpen(false);
      setEmbedMenuOpen(false);
      setIconPickerOpen(false);
      setModelPickerOpen(false);
      setNoteModeMenuOpen(false);
      setOpenPropPicker(null);
      setRelPickerFilter("");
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

    if (mod || e.altKey || typing || isCanvasPageNode(props.node)) return;

    if (expandedDocBlock() !== null) {
      if (e.key === "Backspace" || e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        props.onExpandDocBlock?.(null);
      }
      return;
    }

    // Escape on a highlighted title or property row clears the highlight first; the next
    // Escape closes the page (app/keyboard.ts waits while a row is highlighted).
    if (e.key === "Escape" && focusedSlot() >= 0 && focusedSlot() < notesSlotIdx()) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      setFocusedSlot(-1);
      return;
    }

    if (e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      flushTitle();
      if (bodyDraft() !== null) flushBody(bodyDraft()!);
      props.onBack();
      return;
    }

    const low = e.key.toLowerCase();

    // [ / ] step previous / next item in the collection!
    if (e.key === "[" || e.key === "]") {
      if (stepSibling(e.key === "[" ? -1 : 1)) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
      return;
    }

    // ↑ / ↓ (or k / j): move cleanly across Title -> Properties -> Notes
    if (e.key === "ArrowDown" || low === "j") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      setFooterOnToggle(false);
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
      setFooterOnToggle(false);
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

    // ← / → (or h / l): cycle focused Select/Checkbox property (use [ / ] or Alt+←/→ to step sibling items)
    if (e.key === "ArrowLeft" || low === "h" || e.key === "ArrowRight" || low === "l") {
      const dir = e.key === "ArrowLeft" || low === "h" ? -1 : 1;
      if (focusedSlot() === addPropSlotIdx() && modelFields().length + customKeys().length > 0) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setFooterOnToggle(dir > 0);
        return;
      }
      if (cycleFocusedProperty(dir)) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
      return;
    }

    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (focusedSlot() >= 0 && focusedSlot() === addPropSlotIdx() && footerOnToggle()) {
        // Hide or show the properties and stay on the button. The footer row follows the
        // properties, so its slot is computed here rather than read back after the toggle.
        const collapse = !propsCollapsed();
        setPropsCollapsed(collapse);
        setFocusedSlot(collapse ? 1 : modelFields().length + customKeys().length + 1);
      } else if (focusedSlot() >= 0) {
        activateSlot(focusedSlot());
      } else {
        // Default Enter focuses Notes editor
        enterTextSegment(0, "start");
      }
      return;
    }

    if (!e.shiftKey && low === "i") {
      e.preventDefault();
      e.stopPropagation();
      enterTextSegment(0, "start", "i");
      return;
    }
    if (!e.shiftKey && low === "a") {
      e.preventDefault();
      e.stopPropagation();
      enterTextSegment(0, "end", "a");
      return;
    }
    if (!e.shiftKey && low === "o") {
      e.preventDefault();
      e.stopPropagation();
      enterTextSegment(0, "end", "o");
      return;
    }
    if (e.shiftKey && (low === "t" || low === "r")) {
      e.preventDefault();
      e.stopPropagation();
      setFocusedSlot(0);
      titleInputEl?.focus();
      titleInputEl?.select();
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
    if ((e.shiftKey && low === "a") || e.key === "+") {
      e.preventDefault();
      e.stopPropagation();
      setPropsCollapsed(false);
      if (props.onAddCollectionProperty) setNewPropMode("typed");
      setAddingProp(true);
      return;
    }
    if (low === "m" && props.onUpdateModels && (props.availableModels?.length ?? 0) > 0) {
      e.preventDefault();
      e.stopPropagation();
      setModelPickerOpen(!modelPickerOpen());
      return;
    }
    if ((low === "s" || e.key === "*") && props.onTogglePin) {
      e.preventDefault();
      e.stopPropagation();
      props.onTogglePin(props.node);
      return;
    }
    if (low === "c") {
      e.preventDefault();
      e.stopPropagation();
      const cur = editorBody();
      const next = cur.trim() ? `${cur.trimEnd()}\n\n- [ ] ` : "- [ ] ";
      setBodyDraft(next);
      flushBody(next);
      enterTextSegment(0, "end", "a");
      return;
    }
    if (e.key === "Delete") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (e.shiftKey || focusedSlot() === 0) {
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
    if (props.onChangeDisplayMode) {
      if (e.key === "1") {
        e.preventDefault();
        e.stopPropagation();
        props.onChangeDisplayMode("center");
      } else if (e.key === "2") {
        e.preventDefault();
        e.stopPropagation();
        props.onChangeDisplayMode("side");
      } else if (e.key === "3") {
        e.preventDefault();
        e.stopPropagation();
        flushTitle();
        if (bodyDraft() !== null) flushBody(bodyDraft()!);
        props.onChangeDisplayMode("full");
      }
    }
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
      if (moreMenuOpen() && (!t || !t.closest(".page-more-anchor"))) {
        setMoreMenuOpen(false);
      }
      if (embedMenuOpen() && (!t || !t.closest(".embed-menu-anchor"))) {
        setEmbedMenuOpen(false);
      }
      if (noteModeMenuOpen() && (!t || !t.closest(".note-mode-anchor"))) {
        setNoteModeMenuOpen(false);
      }
      if (openPropPicker() !== null && (!t || !t.closest(".prop-picker-anchor"))) {
        setOpenPropPicker(null);
        setRelPickerFilter("");
      }
      if (iconPickerOpen() && (!t || !t.closest(".icon-picker-anchor"))) {
        setIconPickerOpen(false);
      }
      if (modelPickerOpen() && (!t || !t.closest(".model-picker-anchor"))) {
        setModelPickerOpen(false);
      }
    };
    window.addEventListener("keydown", onPageCaptureKeyDown, { capture: true });
    window.addEventListener("keydown", onPageKeyDown);
    window.addEventListener("pointerdown", onOutsidePointer);
    return () => {
      window.removeEventListener("keydown", onPageCaptureKeyDown, { capture: true });
      window.removeEventListener("keydown", onPageKeyDown);
      window.removeEventListener("pointerdown", onOutsidePointer);
    };
  });

  const currentIcon = () => {
    const raw = props.node.props.icon;
    return typeof raw === "string" && raw.trim() ? raw.trim() : "";
  };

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

  const modelFields = createMemo(() => {
    const seen = new Set<string>();
    const out: FormField[] = [];
    for (const m of props.node.models) {
      for (const f of props.formsByModel[m]?.fields ?? []) {
        if (!seen.has(f.name)) {
          seen.add(f.name);
          out.push(f);
        }
      }
    }
    for (const spec of props.collectionFields ?? []) {
      if (!spec.name || seen.has(spec.name)) continue;
      seen.add(spec.name);
      out.push(collectionFieldToFormField(spec));
    }
    return out;
  });

  const customKeys = createMemo(() => {
    const mkeys = new Set(modelFields().map((f) => f.name));
    return Object.keys(props.node.props).filter(
      (k) => !mkeys.has(k) && !isInternalPropKey(k) && props.node.props[k] !== "",
    );
  });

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

  function handleAddCustomProp(ev: SubmitEvent) {
    ev.preventDefault();
    const k = newPropKey().trim();
    const v = newPropVal().trim();
    if (!k) return;
    props.onUpdateProp(props.node, k, v);
    setNewPropKey("");
    setNewPropVal("");
    setAddingProp(false);
  }

  function renderFieldControl(f: FormField) {
    if (isComputedField(f)) {
      const res = evaluateComputedField(props.node, f, props.allNodes, props.formsByModel);
      if (!res) return <span class="muted">—</span>;
      if (res.percent !== undefined) {
        const pct = Math.max(0, Math.min(100, res.percent));
        return (
          <span class="rollup-progress" style="min-width: 140px">
            <span class="rollup-bar-track" style="width: 96px">
              <span class="rollup-bar-fill" style={{ width: `${pct}%` }} />
            </span>
            <span class="rollup-pct">{pct}%</span>
          </span>
        );
      }
      return (
        <span class="computed-pill">
          <span class="computed-glyph">{res.kind === "formula" ? "ƒ" : "Σ"}</span>
          <span>{res.display || "—"}</span>
        </span>
      );
    }

    const raw = props.node.props[f.name];
    const relTarget = relationTargetOf(f);
    if (relTarget) {
      const linked = () => resolveRelationNode(props.allNodes, props.node.props[f.name]);
      const candidates = () => relationCandidates(props.allNodes, relTarget, props.node.id);
      const pickerOpen = () => openPropPicker() === f.name;
      const filteredCandidates = () => {
        const q = relPickerFilter().trim().toLowerCase();
        const list = candidates();
        return q ? list.filter((c) => c.title.toLowerCase().includes(q)) : list;
      };
      return (
        <div class="popover-anchor prop-picker-anchor row" style="gap: 6px; flex: 1; min-width: 0">
          <Show
            when={linked()}
            fallback={
              <button
                type="button"
                class="prop-picker-trigger"
                aria-expanded={pickerOpen() ? "true" : "false"}
                onClick={(e) => {
                  e.stopPropagation();
                  setRelPickerFilter("");
                  setOpenPropPicker(pickerOpen() ? null : f.name);
                }}
              >
                <span class="prop-pill-empty">+ Link {relTarget}</span>
              </button>
            }
          >
            {(target) => (
              <>
                <button
                  type="button"
                  class="relation-pill"
                  title={`Open "${target().title}" (⌘/Ctrl+Click for new tab)`}
                  onClick={(e) => {
                    if ((e.metaKey || e.ctrlKey) && props.onOpenNodeNewTab) {
                      props.onOpenNodeNewTab(target());
                    } else {
                      props.onOpenNode(target());
                    }
                  }}
                >
                  <span>⇄</span>
                  <span>{target().title}</span>
                </button>
                <button
                  type="button"
                  class="prop-picker-change-btn"
                  title={`Change linked ${relTarget}`}
                  aria-label={`Change linked ${relTarget}`}
                  aria-expanded={pickerOpen() ? "true" : "false"}
                  onClick={(e) => {
                    e.stopPropagation();
                    setRelPickerFilter("");
                    setOpenPropPicker(pickerOpen() ? null : f.name);
                  }}
                >
                  ▾
                </button>
              </>
            )}
          </Show>
          <Show when={pickerOpen()}>
            <div
              class="base-popover prop-picker-popover"
              style="left: 0; top: calc(100% + 4px); min-width: 220px"
              onClick={(e) => e.stopPropagation()}
            >
              <Show when={candidates().length > 6}>
                <input
                  class="input compact"
                  style="margin: 4px 6px 6px; width: calc(100% - 12px)"
                  placeholder={`Filter ${relTarget}…`}
                  value={relPickerFilter()}
                  ref={(el) => queueMicrotask(() => el.focus())}
                  onInput={(e) => setRelPickerFilter(e.currentTarget.value)}
                />
              </Show>
              <div class="popover-list" style="max-height: 220px; overflow-y: auto">
                <For each={filteredCandidates()}>
                  {(cand) => {
                    const isCurrent = () => linked()?.id === cand.id;
                    return (
                      <button
                        type="button"
                        class={isCurrent() ? "popover-item active" : "popover-item"}
                        onClick={() => {
                          props.onUpdateProp(props.node, f.name, cand.id);
                          setOpenPropPicker(null);
                          setRelPickerFilter("");
                        }}
                      >
                        <span class="base-view-icon">⇄</span>
                        <span class="popover-item-label">{cand.title}</span>
                        <Show when={isCurrent()}>
                          <span class="popover-check">✓</span>
                        </Show>
                      </button>
                    );
                  }}
                </For>
                <Show when={filteredCandidates().length === 0}>
                  <div class="muted" style="padding: 6px 8px; font-size: 12px">
                    No matching {relTarget}
                  </div>
                </Show>
              </div>
              <Show when={linked()}>
                <div class="popover-sep" />
                <div class="popover-list">
                  <button
                    type="button"
                    class="popover-item"
                    onClick={() => {
                      props.onUpdateProp(props.node, f.name, "");
                      setOpenPropPicker(null);
                      setRelPickerFilter("");
                    }}
                  >
                    <span class="base-view-icon">×</span>
                    <span class="popover-item-label">Clear link</span>
                  </button>
                </div>
              </Show>
            </div>
          </Show>
        </div>
      );
    }

    if (isMultiSelectField(f)) {
      const opts = multiSelectChoicesOf(f);
      const colMap = choiceColorsOf(f);
      const selected = () => parseMultiValue(raw);
      return (
        <div class="source-chip-list">
          <For each={opts}>
            {(opt) => {
              const active = () => selected().includes(opt);
              const color = notionColorForValue(opt, colMap);
              return (
                <button
                  type="button"
                  class={`npill npill-${color} clickable ${active() ? "multi-on" : "multi-off"}`}
                  onClick={() => {
                    const cur = selected();
                    const next = cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt];
                    props.onUpdateProp(props.node, f.name, formatMultiValue(next, f.dcf_type));
                  }}
                >
                  <span>{active() ? "✓" : "+"}</span>
                  <span>{opt}</span>
                </button>
              );
            }}
          </For>
        </div>
      );
    }

    if (f.widget === "select") {
      const colMap = choiceColorsOf(f);
      const val = () => String(props.node.props[f.name] ?? f.default ?? "");
      const color = () => notionColorForValue(val(), colMap);
      const pickerOpen = () => openPropPicker() === f.name;
      return (
        <div class="popover-anchor prop-picker-anchor">
          <button
            type="button"
            class="prop-picker-trigger"
            aria-expanded={pickerOpen() ? "true" : "false"}
            onClick={(e) => {
              e.stopPropagation();
              setOpenPropPicker(pickerOpen() ? null : f.name);
            }}
          >
            <Show
              when={val()}
              fallback={<span class="prop-pill-empty">Empty</span>}
            >
              <span class={`npill npill-${color()} clickable prop-select-pill`}>
                <span class={`status-mini-dot ndot-${color()}`} />
                <span>{val()}</span>
                <span class="prop-pill-caret">▾</span>
              </span>
            </Show>
          </button>
          <Show when={pickerOpen()}>
            <div
              class="base-popover prop-picker-popover"
              style="left: 0; top: calc(100% + 4px); min-width: 176px"
              onClick={(e) => e.stopPropagation()}
            >
              <div class="popover-list" style="max-height: 240px; overflow-y: auto">
                <For each={f.choices}>
                  {(c) => {
                    const cColor = notionColorForValue(c, colMap);
                    const active = () => val() === c;
                    return (
                      <button
                        type="button"
                        class={active() ? "popover-item active" : "popover-item"}
                        onClick={() => {
                          props.onUpdateProp(props.node, f.name, c);
                          setOpenPropPicker(null);
                        }}
                      >
                        <span class={`npill npill-${cColor}`}>
                          <span class={`status-mini-dot ndot-${cColor}`} />
                          <span>{c}</span>
                        </span>
                        <Show when={active()}>
                          <span class="popover-check">✓</span>
                        </Show>
                      </button>
                    );
                  }}
                </For>
                <Show when={val()}>
                  <div class="popover-sep" />
                  <button
                    type="button"
                    class="popover-item"
                    onClick={() => {
                      props.onUpdateProp(props.node, f.name, "");
                      setOpenPropPicker(null);
                    }}
                  >
                    <span class="base-view-icon">×</span>
                    <span class="popover-item-label">Clear</span>
                  </button>
                </Show>
              </div>
            </div>
          </Show>
        </div>
      );
    }

    if (f.widget === "checkbox") {
      return (
        <label class="row" style="gap: 8px; cursor: pointer">
          <input
            type="checkbox"
            checked={Boolean(raw)}
            onChange={(e) => props.onUpdateProp(props.node, f.name, e.currentTarget.checked)}
          />
          <span class="muted">{raw ? "Checked" : "Unchecked"}</span>
        </label>
      );
    }

    if (f.widget === "date") {
      return (
        <DateRangeInput
          value={String(raw ?? "")}
          onChange={(nextVal) => props.onUpdateProp(props.node, f.name, nextVal)}
        />
      );
    }

    const inputType =
      f.widget === "number"
        ? "number"
        : f.widget === "url"
          ? "url"
          : f.widget === "email"
            ? "email"
            : "text";

    if (inputType === "text") {
      return (
        <WikilinkPropField
          value={String(raw ?? "")}
          placeholder={f.default || f.format || "Empty"}
          allNodes={props.allNodes}
          onOpenWikilink={props.onOpenWikilink}
          onCommit={(val) => props.onUpdateProp(props.node, f.name, val)}
        />
      );
    }

    if (inputType === "url") {
      const parsedUrl = parseHttpUrl(String(raw ?? ""));
      return (
        <div class="row" style="gap: 6px; width: 100%; min-width: 0">
          <input
            class="page-prop-input"
            style="flex: 1; min-width: 0"
            type="url"
            value={String(raw ?? "")}
            placeholder={f.default || f.format || "https://..."}
            onBlur={(e) => {
              const val = e.currentTarget.value.trim();
              if (val === String(raw ?? "")) return;
              props.onUpdateProp(props.node, f.name, val);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.currentTarget.blur();
              }
            }}
          />
          <Show when={parsedUrl}>
            {(u) => (
              <a
                class="chip-url-open page-prop-url-open"
                href={u().href}
                target="_blank"
                rel="noreferrer"
                title={`Open ${u().href}`}
                onClick={(e) => e.stopPropagation()}
              >
                ↗
              </a>
            )}
          </Show>
        </div>
      );
    }

    return (
      <input
        class="page-prop-input"
        type={inputType}
        value={String(raw ?? "")}
        placeholder={f.default || f.format || "Empty"}
        onBlur={(e) => {
          const val = e.currentTarget.value.trim();
          if (val === String(raw ?? "")) return;
          if (f.widget === "number") {
            const num = Number(val);
            if (!Number.isNaN(num)) props.onUpdateProp(props.node, f.name, num);
          } else if (val !== "") {
            props.onUpdateProp(props.node, f.name, val);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.currentTarget.blur();
          }
        }}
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
                    title="Move collection to another container or document"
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
      {/* Quiet Top Bar */}
      <div class="node-page-toolbar">
        <div class="row node-page-toolbar-left" style="gap: 6px">
          <Show
            when={!isPeek()}
            fallback={
              <Show when={props.onChangeDisplayMode}>
                <button
                  type="button"
                  class="ghost-tool peek-expand-btn"
                  title="Open temporarily in full page (⌘↵ / Ctrl+Enter)"
                  aria-label="Open temporarily in full page"
                  onClick={() => {
                    flushTitle();
                    if (bodyDraft() !== null) flushBody(bodyDraft()!);
                    props.onChangeDisplayMode?.("full");
                  }}
                >
                  ⤢
                </button>
              </Show>
            }
          >
            <button
              type="button"
              class="ghost-tool toolbar-truncate-btn"
              onClick={() => {
                flushTitle();
                if (bodyDraft() !== null) flushBody(bodyDraft()!);
                props.onBack();
              }}
            >
              ← Back{parentContainer() ? ` to ${parentContainer()!.title}` : ""}
            </button>
          </Show>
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
          <Show when={!isPeek()}>
            <For each={props.node.models}>
              {(m) => (
                <span class="subtle-tag" style="gap: 4px">
                  <button
                    type="button"
                    style="background: transparent; border: none; color: inherit; font: inherit; cursor: pointer; padding: 0"
                    title={`Edit "${m}" model`}
                    onClick={() => props.onEditModel?.(m)}
                  >
                    ❖ {m}
                  </button>
                  <Show when={props.onUpdateModels}>
                    <button
                      type="button"
                      class="filter-x"
                      title={`Detach "${m}" model`}
                      onClick={() =>
                        props.onUpdateModels?.(
                          props.node,
                          props.node.models.filter((x) => x !== m),
                        )
                      }
                    >
                      ×
                    </button>
                  </Show>
                </span>
              )}
            </For>
            <Show when={props.onUpdateModels && (props.availableModels?.length ?? 0) > 0}>
              <div class="popover-anchor model-picker-anchor">
                <button
                  type="button"
                  class="ghost-tool"
                  style="font-size: 12px"
                  onClick={() => setModelPickerOpen(!modelPickerOpen())}
                >
                  + Model
                </button>
                <Show when={modelPickerOpen()}>
                  <div class="base-popover" style="left: 0; top: calc(100% + 4px); min-width: 190px">
                    <div class="popover-label">Attach Model</div>
                    <div class="popover-list">
                      <For each={props.availableModels ?? []}>
                        {(m) => {
                          const attached = () => props.node.models.includes(m.name);
                          return (
                            <button
                              type="button"
                              class={attached() ? "popover-item active" : "popover-item"}
                              onClick={() => {
                                const next = attached()
                                  ? props.node.models.filter((x) => x !== m.name)
                                  : [...props.node.models, m.name];
                                props.onUpdateModels?.(props.node, next);
                                setPropsCollapsed(false);
                                setModelPickerOpen(false);
                              }}
                            >
                              <span class="base-view-icon">❖</span>
                              <span class="popover-item-label">{m.name}</span>
                              <Show when={attached()}>
                                <span class="popover-check">✓</span>
                              </Show>
                            </button>
                          );
                        }}
                      </For>
                    </div>
                  </div>
                </Show>
              </div>
            </Show>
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
        </div>

        <div class="row node-page-toolbar-right" style="gap: 6px">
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
                title="Embed an inline collection, container, item, page, or diagram in this page"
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
                    <div class="popover-label">Container</div>
                    <div class="popover-list">
                      <button
                        type="button"
                        class="popover-item"
                        onClick={() => void embedContainerAndScroll({ title: "New Container" })}
                      >
                        <span class="base-view-icon">+</span>
                        <span class="popover-item-label">New sub-container</span>
                      </button>
                    </div>
                    <Show when={props.allNodes.some((n) => n.kind === "container" && n.id !== props.node.id)}>
                      <input
                        class="input compact"
                        style="margin: 4px 6px 6px; width: calc(100% - 12px)"
                        placeholder="Embed existing container…"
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
                                {isCollectionPage(c) ? "collection" : "container"}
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
                                {typeof item.props.icon === "string" && item.props.icon.trim()
                                  ? item.props.icon.trim()
                                  : isCanvasPageNode(item)
                                    ? "❖"
                                    : item.kind === "doc"
                                      ? "¶"
                                      : "◇"}
                              </span>
                              <span class="popover-item-label">{item.title}</span>
                              <span class="popover-item-meta">
                                {isCanvasPageNode(item)
                                  ? "diagram"
                                  : typeof item.props.type === "string" && item.props.type
                                    ? String(item.props.type)
                                    : item.kind}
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
                  setMoreMenuOpen(false);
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
          <Show when={!isPeek() && !isEditingTemplate() && props.onSwitchToLayout && !isCanvasPageNode(props.node)}>
            <button
              type="button"
              class="ghost-tool"
              title="Switch to Container / Layout view — drag-and-drop multi-column canvas (Alt+Shift+L)"
              onClick={() => {
                flushTitle();
                if (bodyDraft() !== null) flushBody(bodyDraft()!);
                props.onSwitchToLayout?.(props.node);
              }}
            >
              ⊞ Layout
            </button>
          </Show>
          <Show when={props.onTogglePin && !isEditingTemplate()}>
            <button
              type="button"
              class={props.isPinned ? "ghost-tool active" : "ghost-tool"}
              title={props.isPinned ? "Unpin from Favorites" : "Pin to Favorites"}
              onClick={() => props.onTogglePin?.(props.node)}
            >
              {props.isPinned ? "★" : "☆"}
            </button>
          </Show>
          <div class="popover-anchor page-more-anchor">
            <button
              type="button"
              class={moreMenuOpen() ? "ghost-tool active" : "ghost-tool"}
              title="Page options, view settings, graph, history & export"
              onClick={(e) => {
                e.stopPropagation();
                setEmbedMenuOpen(false);
                setMoreMenuOpen(!moreMenuOpen());
              }}
            >
              ⋯
            </button>
            <Show when={moreMenuOpen()}>
              <div
                class="base-popover page-more-popover"
                style="right: 0; top: calc(100% + 4px); min-width: 235px; max-height: 76vh; overflow-y: auto"
                onClick={(e) => e.stopPropagation()}
              >
                <Show when={!isEditingTemplate()}>
                  <div class="popover-label">Page & Hub</div>
                  <div class="popover-list">
                    <Show when={props.onOpenNodeNewTab}>
                      <button
                        type="button"
                        class="popover-item"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          flushTitle();
                          if (bodyDraft() !== null) flushBody(bodyDraft()!);
                          props.onOpenNodeNewTab?.(props.node);
                        }}
                      >
                        <span class="base-view-icon">↗</span>
                        <span class="popover-item-label">Open in new tab</span>
                        <span class="popover-item-meta">⌘⇧↵</span>
                      </button>
                    </Show>
                    <Show when={props.onOpenNodeSettings}>
                      <button
                        type="button"
                        class="popover-item"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          flushTitle();
                          if (bodyDraft() !== null) flushBody(bodyDraft()!);
                          props.onOpenNodeSettings?.(props.node);
                        }}
                      >
                        <span class="base-view-icon">⚙</span>
                        <span class="popover-item-label">Hub Settings</span>
                        <Show when={(props.nodeWorkflowCount ?? 0) > 0}>
                          <span class="popover-item-meta">{props.nodeWorkflowCount}</span>
                        </Show>
                      </button>
                    </Show>
                    <Show when={props.onOpenLocalGraph}>
                      <button
                        type="button"
                        class="popover-item"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          props.onOpenLocalGraph?.(props.node);
                        }}
                      >
                        <span class="base-view-icon">◈</span>
                        <span class="popover-item-label">Knowledge Graph</span>
                        <span class="popover-item-meta">⌘⇧G</span>
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="popover-item"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        flushTitle();
                        if (bodyDraft() !== null) flushBody(bodyDraft()!);
                        setHistoryOpen(true);
                      }}
                    >
                      <span class="base-view-icon">◷</span>
                      <span class="popover-item-label">Page History</span>
                    </button>
                    <Show when={props.onUploadFile}>
                      <button
                        type="button"
                        class="popover-item"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          attachInputEl?.click();
                        }}
                      >
                        <span class="base-view-icon">+</span>
                        <span class="popover-item-label">
                          {attUploading() ? "Uploading…" : "Attach image or file"}
                        </span>
                      </button>
                    </Show>
                  </div>

                  <div class="popover-sep" />
                  <div class="popover-label">View & Editor</div>
                  <div class="popover-list">
                    <Show when={!isCanvasPageNode(props.node)}>
                      <div class="popover-mode-row">
                        <span class="popover-mode-label">Editor</span>
                        <div class="doc-mode-pills">
                          <button
                            type="button"
                            class={noteMode() === "live" ? "ghost-pill active" : "ghost-pill"}
                            onClick={() => setNoteMode("live")}
                          >
                            Live
                          </button>
                          <button
                            type="button"
                            class={noteMode() === "source" ? "ghost-pill active" : "ghost-pill"}
                            onClick={() => setNoteMode("source")}
                          >
                            Source
                          </button>
                          <button
                            type="button"
                            class={noteMode() === "preview" ? "ghost-pill active" : "ghost-pill"}
                            title="Reading view (⌘E)"
                            onClick={() => setNoteMode("preview")}
                          >
                            Read
                          </button>
                        </div>
                      </div>
                    </Show>
                    <Show when={isPeek() && props.onChangeDisplayMode}>
                      <button
                        type="button"
                        class="popover-item"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          props.onChangeDisplayMode?.(mode() === "center" ? "side" : "center");
                        }}
                      >
                        <span class="base-view-icon">{mode() === "center" ? "◧" : "◫"}</span>
                        <span class="popover-item-label">
                          {mode() === "center" ? "Switch to Side peek" : "Switch to Center card"}
                        </span>
                      </button>
                    </Show>
                    <Show when={isPeek() && props.onSwitchToLayout && !isCanvasPageNode(props.node)}>
                      <button
                        type="button"
                        class="popover-item"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          flushTitle();
                          if (bodyDraft() !== null) flushBody(bodyDraft()!);
                          props.onSwitchToLayout?.(props.node);
                        }}
                      >
                        <span class="base-view-icon">⊞</span>
                        <span class="popover-item-label">Switch to Layout view</span>
                        <span class="popover-item-meta">Alt+Shift+L</span>
                      </button>
                    </Show>
                    <Show when={!isCanvasPageNode(props.node)}>
                      <div class="popover-mode-row">
                        <span class="popover-mode-label">Width</span>
                        <div class="doc-mode-pills">
                          <button
                            type="button"
                            class={!isFullWidth() ? "ghost-pill active" : "ghost-pill"}
                            title="Standard centered width (Shift+W)"
                            onClick={() => {
                              if (isFullWidth()) setItemFullWidth(false);
                            }}
                          >
                            Standard
                          </button>
                          <button
                            type="button"
                            class={isFullWidth() ? "ghost-pill active" : "ghost-pill"}
                            title="Full width layout (Shift+W)"
                            onClick={() => {
                              if (!isFullWidth()) setItemFullWidth(true);
                            }}
                          >
                            Full
                          </button>
                        </div>
                      </div>
                    </Show>
                  </div>

                  <div class="popover-sep" />
                  <div class="popover-label">Export & Template</div>
                  <div class="popover-list">
                    <Show when={isCanvasPageNode(props.node)}>
                      <button
                        type="button"
                        class="popover-item"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          flushTitle();
                          downloadCanvasFile(
                            titleDraft() ?? props.node.title,
                            parseCanvasDocument(displayBody()),
                          );
                        }}
                      >
                        <span class="base-view-icon">❖</span>
                        <span class="popover-item-label">Export Canvas (.canvas)</span>
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="popover-item"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        flushTitle();
                        if (bodyDraft() !== null) flushBody(bodyDraft()!);
                        exportPage(
                          { ...props.node, title: titleDraft() ?? props.node.title, body_md: displayBody() },
                          "md",
                        );
                      }}
                    >
                      <span class="base-view-icon">⤓</span>
                      <span class="popover-item-label">Export Markdown (.md)</span>
                    </button>
                    <button
                      type="button"
                      class="popover-item"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        flushTitle();
                        if (bodyDraft() !== null) flushBody(bodyDraft()!);
                        exportPage(
                          { ...props.node, title: titleDraft() ?? props.node.title, body_md: displayBody() },
                          "html",
                        );
                      }}
                    >
                      <span class="base-view-icon">◇</span>
                      <span class="popover-item-label">Export HTML (.html)</span>
                    </button>
                    <button
                      type="button"
                      class="popover-item"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        flushTitle();
                        if (bodyDraft() !== null) flushBody(bodyDraft()!);
                        exportPage(
                          { ...props.node, title: titleDraft() ?? props.node.title, body_md: displayBody() },
                          "pdf",
                        );
                      }}
                    >
                      <span class="base-view-icon">⊞</span>
                      <span class="popover-item-label">Print / Save as PDF</span>
                    </button>
                    <Show when={props.onSaveAsTemplate}>
                      <button
                        type="button"
                        class="popover-item"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          flushTitle();
                          if (bodyDraft() !== null) flushBody(bodyDraft()!);
                          props.onSaveAsTemplate?.(props.node);
                        }}
                      >
                        <span class="base-view-icon">✦</span>
                        <span class="popover-item-label">Save as template</span>
                      </button>
                    </Show>
                  </div>
                  <div class="popover-sep" />
                </Show>
                <div class="popover-list">
                  <button
                    type="button"
                    class="popover-item danger-text"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void props.onDelete(props.node);
                    }}
                  >
                    <span class="base-view-icon">×</span>
                    <span class="popover-item-label">
                      {isEditingTemplate() ? "Delete template" : "Delete page"}
                    </span>
                  </button>
                </div>
              </div>
            </Show>
          </div>
          <Show when={isPeek()}>
            <button
              type="button"
              class="icon-btn"
              title="Close (Esc)"
              onClick={() => {
                flushTitle();
                if (bodyDraft() !== null) flushBody(bodyDraft()!);
                props.onBack();
              }}
            >
              ×
            </button>
          </Show>
        </div>
      </div>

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
            <div class="cd-page-header">
              <div class="popover-anchor icon-picker-anchor">
                <button
                  type="button"
                  class="cd-page-icon-btn"
                  title="Set icon"
                  onClick={() => setIconPickerOpen(!iconPickerOpen())}
                >
                  {currentIcon() || "❖"}
                </button>
                <Show when={iconPickerOpen()}>
                  <div class="base-popover icon-picker-popover">
                    <div class="popover-label">Choose Icon</div>
                    <div class="icon-picker-grid">
                      <For each={CURATED_ICONS}>
                        {(ic) => (
                          <button
                            type="button"
                            class="icon-pick-cell"
                            onClick={() => {
                              props.onUpdateProp(props.node, "icon", ic);
                              setIconPickerOpen(false);
                            }}
                          >
                            {ic}
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>
              </div>
              <input
                class="cd-page-title-input"
                ref={(el) => {
                  titleInputEl = el;
                }}
                value={titleDraft() !== null ? titleDraft()! : props.node.title}
                placeholder="Untitled diagram"
                onInput={(e) => setTitleDraft(e.currentTarget.value)}
                onBlur={() => flushTitle()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === "Escape") {
                    e.preventDefault();
                    flushTitle();
                    e.currentTarget.blur();
                  }
                }}
              />
              {(() => {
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
              })()}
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
          {/* Icon + Editable Page Title */}
          <div
            data-item-slot={0}
            class={focusedSlot() === 0 ? "page-hero item-row-focused" : "page-hero"}
            onClick={() => setFocusedSlot(0)}
          >
            <div class="popover-anchor icon-picker-anchor">
              <button
                type="button"
                class={currentIcon() ? "page-icon-btn has-icon" : "page-icon-btn"}
                title="Set icon"
                onClick={() => setIconPickerOpen(!iconPickerOpen())}
              >
                {currentIcon() || (displayBody().trim() ? "¶" : "✦")}
              </button>
              <Show when={iconPickerOpen()}>
                <div class="base-popover icon-picker-popover">
                  <div class="popover-label">Choose Icon</div>
                  <div class="icon-picker-grid">
                    <For each={CURATED_ICONS}>
                      {(ic) => (
                        <button
                          type="button"
                          class="icon-pick-cell"
                          onClick={() => {
                            props.onUpdateProp(props.node, "icon", ic);
                            setIconPickerOpen(false);
                          }}
                        >
                          {ic}
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>

            <input
              class="page-title-input"
              ref={(el) => {
                titleInputEl = el;
                if (
                  (props.node.title.startsWith("Untitled") || props.node.title === "New Template") &&
                  !props.node.body_md.trim()
                ) {
                  queueMicrotask(() => {
                    el.focus();
                    el.select();
                  });
                }
              }}
              value={titleDraft() !== null ? titleDraft()! : props.node.title}
              placeholder={isEditingTemplate() ? "Template name..." : "Untitled"}
              onInput={(e) => setTitleDraft(e.currentTarget.value)}
              onBlur={() => flushTitle()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === "ArrowDown") {
                  e.preventDefault();
                  flushTitle();
                  enterTextSegment(0, "start");
                }
              }}
            />
          </div>

          {/* Minimal Borderless Properties List (Notion / Linear style) */}
          <div
            class={[
              "page-props-section",
              !propsCollapsed() && (modelFields().length > 0 || customKeys().length > 0)
                ? "has-props"
                : "",
              propsCollapsed() ? "props-collapsed" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <Show when={!propsCollapsed() && (modelFields().length > 0 || customKeys().length > 0)}>
              <div class="page-props-rows">
                <For each={modelFields()}>
                  {(f, idx) => {
                    const slotIdx = () => idx() + 1;
                    return (
                      <div
                        data-item-slot={slotIdx()}
                        class={
                          focusedSlot() === slotIdx()
                            ? "page-prop-row item-row-focused"
                            : "page-prop-row"
                        }
                        title={cleanFieldDoc(f)}
                        onClick={() => setFocusedSlot(slotIdx())}
                      >
                        <div class="page-prop-key">
                          <Show when={formulaExprOf(f) !== null}>
                            <span class="computed-glyph">ƒ </span>
                          </Show>
                          <Show when={rollupSpecOf(f) !== null}>
                            <span class="computed-glyph">Σ </span>
                          </Show>
                          <span>{f.name}</span>
                        </div>
                        <div class="page-prop-val">{renderFieldControl(f)}</div>
                      </div>
                    );
                  }}
                </For>

                <For each={customKeys()}>
                  {(k, idx) => {
                    const slotIdx = () => modelFields().length + idx() + 1;
                    return (
                      <div
                        data-item-slot={slotIdx()}
                        class={
                          focusedSlot() === slotIdx()
                            ? "page-prop-row item-row-focused"
                            : "page-prop-row"
                        }
                        onClick={() => setFocusedSlot(slotIdx())}
                      >
                        <div class="page-prop-key">{k}</div>
                        <div class="page-prop-val row" style="gap: 4px">
                          <div style="flex: 1; min-width: 0">
                            <WikilinkPropField
                              value={String(props.node.props[k] ?? "")}
                              allNodes={props.allNodes}
                              onOpenWikilink={props.onOpenWikilink}
                              onCommit={(val) => props.onUpdateProp(props.node, k, val)}
                            />
                          </div>
                          <button
                            type="button"
                            class="icon-btn danger-hover page-prop-del"
                            title={`Delete "${k}" property`}
                            onClick={() => props.onUpdateProp(props.node, k, "")}
                          >
                            ×
                          </button>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>

            <Show when={!addingProp()}>
              <div class="page-props-footer">
                <button
                  type="button"
                  data-item-slot={addPropSlotIdx()}
                  class={
                    focusedSlot() === addPropSlotIdx() && !footerOnToggle()
                      ? "page-add-prop-quiet item-row-focused"
                      : "page-add-prop-quiet"
                  }
                  onClick={() => {
                    setFocusedSlot(addPropSlotIdx());
                    setPropsCollapsed(false);
                    if (props.onAddCollectionProperty) setNewPropMode("typed");
                    setAddingProp(true);
                  }}
                >
                  + Add property
                </button>
                <Show when={modelFields().length + customKeys().length > 0}>
                  <button
                    type="button"
                    // Same slot as "+ Add property": the Escape ladder looks for a highlighted slot.
                    data-item-slot={addPropSlotIdx()}
                    class={
                      focusedSlot() === addPropSlotIdx() && footerOnToggle()
                        ? "page-add-prop-quiet page-props-toggle item-row-focused"
                        : "page-add-prop-quiet page-props-toggle"
                    }
                    title="Show / hide properties (P)"
                    onClick={() => setPropsCollapsed(!propsCollapsed())}
                  >
                    {propsCollapsed()
                      ? `Show ${modelFields().length + customKeys().length} ${
                          modelFields().length + customKeys().length === 1
                            ? "property"
                            : "properties"
                        }`
                      : "Hide"}
                  </button>
                </Show>
              </div>
            </Show>

            <Show when={addingProp()}>
              <div
                class="page-prop-add-box"
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    setAddingProp(false);
                  }
                }}
              >
                    <Show when={props.onAddCollectionProperty}>
                      <div class="segmented" style="align-self: flex-start">
                        <button
                          type="button"
                          class={newPropMode() === "typed" ? "active" : ""}
                          onClick={() => setNewPropMode("typed")}
                        >
                          Collection Property
                        </button>
                        <button
                          type="button"
                          class={newPropMode() === "custom" ? "active" : ""}
                          onClick={() => setNewPropMode("custom")}
                        >
                          Page Field
                        </button>
                      </div>
                    </Show>

                    <Show
                      when={newPropMode() === "typed" && props.onAddCollectionProperty}
                      fallback={
                        <form class="page-prop-add-form" onSubmit={handleAddCustomProp}>
                          <input
                            class="input compact"
                            style="width: 150px"
                            ref={(el) => queueMicrotask(() => el.focus())}
                            value={newPropKey()}
                            onInput={(e) => setNewPropKey(e.currentTarget.value)}
                            placeholder="property_name"
                          />
                          <input
                            class="input compact"
                            style="flex: 1"
                            value={newPropVal()}
                            onInput={(e) => setNewPropVal(e.currentTarget.value)}
                            placeholder="value..."
                          />
                          <button type="submit" class="btn primary compact">
                            Add
                          </button>
                          <button
                            type="button"
                            class="popover-ghost"
                            onClick={() => setAddingProp(false)}
                          >
                            Cancel
                          </button>
                        </form>
                      }
                    >
                      <form
                        class="add-prop-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const clean = newPropKey().trim().replace(/,/g, "");
                          if (!clean) return;
                          const t = newPropType();
                          const optRes =
                            t === "select" || t === "multiselect"
                              ? optionDraftsToResult(newPropOpts())
                              : null;
                          props.onAddCollectionProperty?.(props.node, {
                            name: clean,
                            type: t,
                            ...(optRes
                              ? { choices: optRes.choices, choiceColors: optRes.choiceColors }
                              : {}),
                            ...(t === "relation" ? { relationTarget: newPropRel() || "any" } : {}),
                            ...(newPropDef().trim() ? { defaultValue: newPropDef().trim() } : {}),
                          });
                          setNewPropKey("");
                          setNewPropOpts([]);
                          setNewPropDef("");
                          setAddingProp(false);
                        }}
                      >
                        <input
                          class="input compact"
                          ref={(el) => queueMicrotask(() => el.focus())}
                          value={newPropKey()}
                          onInput={(e) => setNewPropKey(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                              e.preventDefault();
                              e.stopPropagation();
                              const idx = CORE_PROPERTY_TYPES.findIndex(
                                (pt) => pt.type === newPropType(),
                              );
                              const delta = e.key === "ArrowDown" ? 1 : -1;
                              const next =
                                CORE_PROPERTY_TYPES[
                                  (idx + delta + CORE_PROPERTY_TYPES.length) %
                                    CORE_PROPERTY_TYPES.length
                                ];
                              if (next) setNewPropType(next.type);
                            }
                          }}
                          type="search"
                          name="search"
                          autocomplete="off"
                          data-bwignore="true"
                          data-1p-ignore="true"
                          data-lpignore="true"
                          data-protonpass-ignore="true"
                          data-form-type="other"
                          placeholder="e.g. Status, Priority (↑↓ type · ↵ add · Esc)"
                        />
                        <div class="prop-type-grid cols-3">
                          <For each={CORE_PROPERTY_TYPES}>
                            {(pt) => (
                              <button
                                type="button"
                                class={
                                  newPropType() === pt.type
                                    ? "prop-type-btn active"
                                    : "prop-type-btn"
                                }
                                onClick={() => setNewPropType(pt.type)}
                              >
                                <span class="prop-type-glyph">{pt.icon}</span>
                                <span>{pt.label}</span>
                              </button>
                            )}
                          </For>
                        </div>
                        <Show when={newPropType() === "select" || newPropType() === "multiselect"}>
                          <SelectOptionsEditor items={newPropOpts()} onChange={setNewPropOpts} />
                        </Show>
                        <Show when={newPropType() === "relation"}>
                          <select
                            class="input compact"
                            value={newPropRel()}
                            onChange={(e) => setNewPropRel(e.currentTarget.value)}
                          >
                            <option value="any">Link to: Any page / item</option>
                            <option value="doc">Link to: Documents</option>
                            <option value="container">Link to: Containers</option>
                            <For each={props.availableModels ?? []}>
                              {(m) => <option value={m.name}>Link to: ❖ {m.name}</option>}
                            </For>
                          </select>
                        </Show>
                        <DefaultValueEditor
                          type={newPropType()}
                          value={newPropDef()}
                          options={newPropOpts()}
                          relationTarget={newPropRel()}
                          allNodes={props.allNodes}
                          onChange={setNewPropDef}
                        />
                        <div class="row" style="justify-content: flex-end; gap: 6px">
                          <button
                            type="button"
                            class="popover-ghost"
                            onClick={() => setAddingProp(false)}
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            class="btn primary compact"
                            disabled={!newPropKey().trim()}
                          >
                            Add Property
                          </button>
                        </div>
                      </form>
                    </Show>
                  </div>
                </Show>
          </div>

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
                      ? () => embedContainerAndScroll({ title: "New Container" }, false)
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
