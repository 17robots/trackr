// A page's body: its Markdown text in the page editor, with the attachments
// strip, the checklist bar, the history and the embed menu. Every page draws
// this same body. A text page shows its blocks in rows at their marker lines.
// A collection page has its rows below and a canvas page its diagram, so their
// body shows the prose only and keeps the markers (and a canvas page's
// diagram) in place when it saves.

import { createEffect, createMemo, createSignal, flush as flushSignals, For, lazy, Loading, merge, onCleanup, onSettled, Show, type Accessor } from "solid-js";
import { Portal, type JSX } from "@solidjs/web";
import { computeAnchoredPopoverStyle } from "./anchoredPopover";
import { MobileSheetPortal } from "./MobileSheetPortal";
import { IconChevronsUpDown, IconPaperclip } from "./Icons";
import { safeMediaUrl } from "./urlSafety";
import {
  appendRelationTarget,
  computeBacklinks,
  computeIncomingRelations,
  formatFileSize,
  isImageMime,
  isTemplateNode,
  isTrashedNode,
  removeRelationTarget,
  resolveBlobUrl,
  TrackrClient,
  type Attachment,
  type BaseViewStyle,
  type BlockPlace,
  type IncomingRelationGroup,
  type PageBlock,
  type Model,
  type ModelForm,
  type PageTemplate,
  type PropValue,
  type TrackrNode,
} from "./api";
import type { EditorMode } from "./MarkdownEditor";
import {
  addTextCell,
  addTextCellBelow,
  bodyRows,
  dropBlockAtColumnEnd,
  dropBlockAtLine,
  dropBlockOnBlock,
  dropBlockOnTextLine,
  dropTextLineAtColumnEnd,
  dropTextLineOnBlock,
  dropTextLineOnTextLine,
  equalizeRow,
  insertTextRow,
  landingAfterDelete,
  makeBlockFullWidth,
  mergeProseWithPreservedEmbeds,
  moveBlockVertically,
  moveItemHorizontally,
  moveItemVertically,
  moveTextIntoRow,
  normalizeBlockMarkers,
  pairRowColumns,
  placeBlockAtTextCell,
  proseOutsideRows,
  removeBlockFromBody,
  replaceBlockWithText,
  resizeRowColumns,
  setTextCell,
  stripAllEmbedMarkers,
  utf8Offset,
  type BodyRow,
  type MoveResult,
} from "./docEmbeds";
import {
  createBlockSurface,
  type BlockArrangement,
  type BlockHandlers,
  type BlockSurfaceProps,
} from "./canvas/blockSurface";
import { createCanvasModel } from "./canvas/canvasModel";
import type { RowColumnSpec } from "./canvas/canvasDragDrop";
import { shallowArrayEqual } from "./reactive";
import { todayIso } from "./dates";
import { currentTimeFormatted } from "./editor/editorHelpers";
import { savePageSnapshot } from "./pageHistory";
import { canEdit } from "./app/access";
import { queueOfflineBodyEdit } from "./app/offlineEdits";
import { checklistStatsOf } from "./checklistStatsCache";
import { swapUploadPlaceholder } from "./markdownLeaf";

export { checklistStatsOf };
import { joinCanvasBody, splitCanvasBody } from "./canvasBody";
import { isCanvasPageNode } from "./pageView";
const BacklinksPanel = lazy(() => import("./editor/DocPanels"), { export: "BacklinksPanel" });
const OutgoingLinksPanel = lazy(() => import("./editor/DocPanels"), { export: "OutgoingLinksPanel" });
const PageCommentsPanel = lazy(() => import("./editor/DocPanels"), { export: "PageCommentsPanel" });
const ReverseRelationsPanel = lazy(() => import("./editor/DocPanels"), { export: "ReverseRelationsPanel" });
const UnlinkedMentionsPanel = lazy(() => import("./editor/DocPanels"), { export: "UnlinkedMentionsPanel" });
import { PAGE_COMMENTS_PROP_KEY } from "./pageComments";
import { EDITOR_COMMAND_EVENT, type EditorCommandDetail } from "./editor/editorCommands";
import {
  loadDefaultEditorMode,
  loadShowPageFooterLinks,
  PAGE_FOOTER_LINKS_CHANGE_EVENT,
  saveDefaultEditorMode,
} from "./workspacePrefs";
import { isCollectionPage, isRow, pageIcon, pageViewOf, VIEW_LABELS } from "./pageView";
import type { NodePageViewProps } from "./NodePageView";
import type { BodyChangeHow } from "./app/modalState";
import { BLOCK_PLACE_REQUEST, type BlockPlaceRequest } from "./app/blockAdd";
import { isSameLogicalNode } from "./app/optimisticNodes";
import {
  getCachedAttachmentsEntry,
  invalidateAttachmentCache,
  isNodeKnownAttachmentFree,
  markNodeHasAttachments,
  setCachedAttachments,
} from "./app/viewStateMemory";
import { bodyLinksVersion, isNodeBodyOmitted, peekNodeBodyEntry, resolveNodeBody } from "./app/nodeBodyStore";

const MarkdownEditor = lazy(() => import("./MarkdownEditor"), { export: "MarkdownEditor" });
const PageHistoryModal = lazy(() => import("./modals/PageHistoryModal"), {
  export: "PageHistoryModal",
});

/** Where the cursor goes in a text cell's editor: ready to type (Vim: Insert mode), or a spot in its text. */
type CellCursor = "insert" | { line: number; col: number };

// The block creators the text's menus use.
type BodyBlockHandlers = Partial<Pick<
  NodePageViewProps,
  | "onAddDocCollection"
  | "onAddDocPageLink"
  | "onAddDocNode"
  | "onCreateSubPage"
  | "onAddDocButton"
  | "onAddDocCanvas"
  | "onAddDocMetric"
  | "onAddDocQuery"
  | "onAddDocTasks"
  | "onAddDocForm"
  | "onInsertTemplate"
  | "onDropNodesToHostPage"
>>;

export interface PageBodyProps extends BodyBlockHandlers {
  node: TrackrNode;
  allNodes: TrackrNode[];
  structuralNodes?: TrackrNode[];
  allBlocks?: PageBlock[];
  formsByModel: Record<string, ModelForm>;
  availableModels?: Model[];
  pageTemplates?: PageTemplate[];
  /** The blocks a text page draws in rows at their markers. */
  docBlocks?: PageBlock[];
  /** The handlers a text page's blocks use; without them its blocks aren't drawn. */
  blockHandlers?: BlockHandlers;
  /** The block shown on its own over the page, if any. */
  expandedBlockId?: number | null;
  onExpandBlock?: (blockId: number | null) => void;
  paneActive?: boolean;
  vimMode?: boolean;
  locked?: boolean;
  scrollToHeading?: string | null;
  blobBaseUrl?: string;
  /** The title as typed, for the history view. */
  currentTitle: string;
  /** The keyboard slot number the host gives the text. */
  slot?: number;
  onClickTag?: (tag: string) => void;
  onOpenNode: (node: TrackrNode) => void;
  /** Opens a collection's row the way the collection says (peek, side or full page). */
  onOpenCollectionNode?: BlockSurfaceProps["onOpenCollectionNode"];
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenWikilink: (targetTitle: string, inNewTab?: boolean) => void;
  onUpdateTitle: (node: TrackrNode, title: string) => void;
  /** `how`: typed in the page's editor, or its rows changed outside the text (app/modalState.ts). */
  onUpdateBody: (node: TrackrNode, body: string, how?: BodyChangeHow) => void;
  onUploadFile?: (file: File, nodeId: number) => Promise<Attachment | null>;
  onFinishUploadInNode?: (nodeId: number, placeholder: string, replacement: string) => void;
  onListAttachments?: (nodeId: number) => Promise<Attachment[]>;
  onDeleteAttachment?: (attachmentId: number) => Promise<boolean>;
  onPromoteChecklistLine?: (node: TrackrNode, lineText: string, lineIdx: number) => void;
  /** Leave the text upward; left out when nothing is above, so the editor keeps focus. */
  onExitUp?: () => void;
  /** Leave the text downward; left out when nothing is below. */
  onExitDown?: () => void;
  /** The text was clicked or focused, so the host lets go of its own highlight. */
  onFocusBody?: () => void;
  /** A history restore replaced the text, so the host drops its title draft. */
  onRestored?: () => void;
  askConfirm?: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  onToast?: (msg: string, canUndo?: boolean, durationMs?: number) => void;
}

/**
 * Follows the page a view shows, so drafts are saved to the page they were typed
 * on. onLeave runs before the page changes; owner() is the page the drafts belong to.
 */
export function createDraftOwner(
  node: () => TrackrNode,
  allNodes: () => TrackrNode[] | undefined,
  onLeave: () => void,
  onEnter: (nodeId: number) => void,
) {
  let loadedId: number | null = null;
  let loaded: TrackrNode | null = null;
  function owner(): TrackrNode | null {
    // The node can already be null while a closing peek panel is torn down.
    const cur = node() as TrackrNode | null;
    if (cur && (loadedId === null || loadedId === cur.id)) return cur;
    return allNodes()?.find((n) => n.id === loadedId) ?? loaded;
  }
  // A plain copy of the loaded page: props can't be read any more while the view is
  // torn down, but its drafts still have to be saved then.
  createEffect(
    () => node() as TrackrNode | null,
    (n) => {
      if (n && n.id === loadedId) loaded = n;
    },
  );
  createEffect(
    () => node().id,
    (nodeId) => {
      if (nodeId === loadedId) return;
      if (loadedId !== null && isSameLogicalNode(loadedId, nodeId)) {
        loadedId = nodeId;
        loaded = node();
        return;
      }
      if (loadedId !== null) onLeave();
      loadedId = nodeId;
      loaded = node();
      onEnter(nodeId);
    },
  );
  return { owner, last: () => loaded, loadedId: () => loadedId };
}

export function createPageBody(props: PageBodyProps) {
  // A canvas page's body also holds its diagram, which the canvas edits.
  const canvas = createMemo(() => isCanvasPageNode(props.node));
  // A collection page's rows and a canvas page's diagram show below the text, so the
  // editor shows the prose only.
  const proseOnly = createMemo(() => canvas() || isCollectionPage(props.node));
  // Text page: the whole body as typed. Other pages: the prose as typed.
  const [draft, setDraft] = createSignal<string | null>(null);
  const [historyOpen, setHistoryOpen] = createSignal(false);
  const [vimBarInfo, setVimBarInfo] = createSignal<{ mode: string; line: number; col: number }>({
    mode: "NORMAL",
    line: 1,
    col: 1,
  });
  const [noteMode, setNoteModeRaw] = createSignal<EditorMode>(
    proseOnly() ? "live" : loadDefaultEditorMode(),
  );
  const setNoteMode = (next: EditorMode) => {
    setNoteModeRaw(next);
    if (!proseOnly()) saveDefaultEditorMode(next);
  };
  const [noteModeMenuOpen, setNoteModeMenuOpen] = createSignal(false);
  const [promoteMenuOpen, setPromoteMenuOpen] = createSignal(false);
  const [embedMenuOpen, setEmbedMenuOpen] = createSignal(false);
  const [embedPageFilter, setEmbedPageFilter] = createSignal("");
  const [embedInsertMode, setEmbedInsertMode] = createSignal<"link" | "card">("link");
  const [attachments, setAttachments] = createSignal<Attachment[]>([]);
  const [attUploading, setAttUploading] = createSignal(false);
  const [attLightbox, setAttLightbox] = createSignal<{ src: string; alt: string } | null>(null);
  const [showFooterLinks, setShowFooterLinks] = createSignal(loadShowPageFooterLinks());
  const [forceLinks, setForceLinks] = createSignal(false);
  const footerLinksVisible = () => showFooterLinks() || forceLinks();
  onSettled(() => {
    const onFooterEv = (ev: Event) => setShowFooterLinks(Boolean((ev as CustomEvent<boolean>).detail));
    window.addEventListener(PAGE_FOOTER_LINKS_CHANGE_EVENT, onFooterEv);
    return () => window.removeEventListener(PAGE_FOOTER_LINKS_CHANGE_EVENT, onFooterEv);
  });
  let bodyEl: HTMLDivElement | undefined;
  let attachInputEl: HTMLInputElement | undefined;
  // Where a new block goes (app/blockAdd.ts): below the row last selected, at
  // the text cursor, or (null) at the end. Kept while focus is away in an overlay (a
  // modal or the palette).
  let addAt: { row: number } | "cursor" | null = null;

  const loaded = createDraftOwner(
    () => props.node,
    () => props.allNodes,
    () => flush(),
    (nodeId) => {
      setDraft(null);
      setEmbedMenuOpen(false);
      setNoteModeMenuOpen(false);
      setNoteModeRaw(proseOnly() ? "live" : loadDefaultEditorMode());
      setAttLightbox(null);
      addAt = null;
      setRowSel(null);
      void refreshAttachments(nodeId);
    },
  );

  const docBlocks = () => (proseOnly() ? [] : (props.docBlocks ?? []));
  const model = createCanvasModel({
    get blocks() { return docBlocks(); },
    get allBlocks() { return props.allBlocks ?? []; },
    get allNodes() { return props.allNodes; },
  });
  // The blocks the text places in rows.
  const docBlockIds = createMemo(() => docBlocks().map((b) => b.id), { equals: shallowArrayEqual });

  // The stored text without a canvas page's diagram.
  const storedProse = (body: string) => (canvas() ? splitCanvasBody(body).prose : body);

  // The body to store for editor text. Prose only keeps the markers where they
  // were, and a canvas page's diagram.
  function toBody(text: string, ownerBody: string): string {
    if (!proseOnly()) return text;
    const merged = mergeProseWithPreservedEmbeds(text, storedProse(ownerBody));
    return canvas() ? joinCanvasBody(merged, splitCanvasBody(ownerBody).diagram) : merged;
  }

  /** The page the main editor's undo steps change, and its text for the editor's. */
  const mainUndoTarget = () => {
    const owner = loaded.owner() ?? props.node;
    return {
      pageId: owner.id,
      label: `Edit "${owner.title}"`,
      bodyFor: (doc: string) => {
        const cur = loaded.owner() ?? props.node;
        return toBody(doc, peekNodeBodyEntry(cur.id)?.body_md ?? cur.body_md);
      },
    };
  };

  /** The body with the markers, drafts included. */
  const displayBody = () => {
    const d = draft();
    const stored = resolveNodeBody(props.node);
    return d === null ? stored : toBody(d, stored);
  };
  /**
   * What the editor shows: a text page's body (core places every block in
   * it) with its rows written the clean way: a block that is gone (deleted
   * here, before the server has it) leaves its row at once, and a last row
   * gets a line after it to type on.
   */
  const editorText = createMemo(() => {
    const d = draft();
    const stored = resolveNodeBody(props.node);
    if (proseOnly()) return d ?? proseOutsideRows(storedProse(stored));
    const raw = d ?? stored;
    if (docBlocks().length === 0 && !raw.includes(":::trackr-")) return raw;
    return normalizeBlockMarkers(raw, docBlocks());
  });
  const [debouncedBody, setDebouncedBody] = createSignal(displayBody());
  let debouncedBodyTimer: number | undefined;
  let lastDebouncedNodeId: number | null = props.node.id;
  createEffect(
    () => ({ body: displayBody(), nodeId: props.node.id }),
    ({ body: nextBody, nodeId }) => {
      if (debouncedBodyTimer !== undefined) {
        window.clearTimeout(debouncedBodyTimer);
        debouncedBodyTimer = undefined;
      }
      if (nodeId !== lastDebouncedNodeId) {
        lastDebouncedNodeId = nodeId;
        setDebouncedBody(nextBody);
        return;
      }
      debouncedBodyTimer = window.setTimeout(() => {
        debouncedBodyTimer = undefined;
        setDebouncedBody(nextBody);
      }, 250);
    },
  );
  onCleanup(() => {
    if (debouncedBodyTimer !== undefined) {
      window.clearTimeout(debouncedBodyTimer);
      debouncedBodyTimer = undefined;
    }
  });
  const hasProse = createMemo(() => stripAllEmbedMarkers(storedProse(debouncedBody())).trim().length > 0);

  // Saves editor text. Prose only keeps its draft while the editor has focus: the
  // stored body drops trailing blank lines, which must not move the cursor.
  // `how`: typed in the editor, or rows changed outside the text (one undo step either way).
  function save(text: string, owner = loaded.owner(), keepDraft = false, how?: BodyChangeHow) {
    setDraft(keepDraft ? text : null);
    if (!owner) return;
    const entry = peekNodeBodyEntry(owner.id);
    if (entry !== undefined ? entry.body_omitted : owner.body_omitted) return;
    const ownerBody = entry !== undefined ? entry.body_md : owner.body_md;
    const next = toBody(text, ownerBody);
    if (next !== ownerBody) {
      if (ownerBody.trim().length > 0) savePageSnapshot(owner.id, owner.title, ownerBody);
      props.onUpdateBody(owner, next, how);
    }
  }

  function flush(owner = loaded.owner()) {
    const d = draft();
    if (d !== null) save(d, owner, false, "typed");
  }

  // Unsaved edits are persisted synchronously to offlineEdits on unload/pagehide
  // (so browser-aborted fetches inside the debounce window never drop text),
  // and flushed before a delete or restore changes pages' text on the server.
  const flushOnUnload = () => {
    const owner = loaded.owner();
    const d = draft();
    if (owner && d !== null) {
      const entry = peekNodeBodyEntry(owner.id);
      const omitted = entry !== undefined ? entry.body_omitted : Boolean(owner.body_omitted);
      if (!omitted) {
        const ownerBody = entry !== undefined ? entry.body_md : owner.body_md;
        const next = toBody(d, ownerBody);
        if (next !== ownerBody && owner.workspace_id > 0) {
          queueOfflineBodyEdit(
            props.blobBaseUrl ?? "",
            owner.workspace_id,
            owner.id,
            next,
            entry?.updated_at ?? owner.updated_at,
            ownerBody,
          );
        }
      }
    }
    flush();
  };
  // Before the server changes this page's text: the draft as last typed (writes
  // made in this tick, such as a slash command's query taken out, included).
  const flushNow = () => {
    flushSignals();
    flush();
  };
  window.addEventListener("beforeunload", flushOnUnload);
  window.addEventListener("pagehide", flushOnUnload);
  window.addEventListener("trackr:flush-text", flushNow);
  // Read once: an upload can finish after this view is gone, when props can't be read.
  const finishUploadInApp = props.onFinishUploadInNode;
  let disposed = false;
  onCleanup(() => {
    window.removeEventListener("beforeunload", flushOnUnload);
    window.removeEventListener("pagehide", flushOnUnload);
    window.removeEventListener("trackr:flush-text", flushNow);
    flush(loaded.last());
    disposed = true;
  });

  async function refreshAttachments(nodeId: number, force = false) {
    if (!props.onListAttachments || nodeId <= 0) {
      setAttachments([]);
      return;
    }
    const cached = getCachedAttachmentsEntry(nodeId);
    // Clear previous page's attachments immediately on cache miss to prevent layout flicker.
    setAttachments(cached?.items ?? []);
    if (!force && cached?.fresh) return;
    if (!force && !cached && isNodeKnownAttachmentFree(nodeId)) {
      setCachedAttachments(nodeId, []);
      return;
    }
    try {
      const list = await props.onListAttachments(nodeId);
      setCachedAttachments(nodeId, list);
      if (list.length > 0) markNodeHasAttachments(nodeId);
      if (isSameLogicalNode(props.node.id, nodeId)) setAttachments(list);
    } catch {
      if (isSameLogicalNode(props.node.id, nodeId) && !cached) setAttachments([]);
    }
  }

  async function uploadFile(file: File): Promise<Attachment | null> {
    if (!props.onUploadFile) return null;
    const nodeId = props.node.id;
    setAttUploading(true);
    try {
      const att = await props.onUploadFile(file, nodeId);
      if (att) {
        markNodeHasAttachments(nodeId);
        if (isSameLogicalNode(props.node.id, nodeId)) {
          setAttachments((prev) => {
            const next = [att, ...prev.filter((a) => a.id !== att.id)];
            setCachedAttachments(nodeId, next);
            return next;
          });
        } else {
          invalidateAttachmentCache(nodeId);
        }
      }
      return att;
    } finally {
      setAttUploading(false);
    }
  }

  function appendBlock(md: string) {
    const cur = editorText();
    const next = cur.trim().length > 0 ? `${cur.replace(/\s+$/, "")}\n\n${md}\n` : `${md}\n`;
    save(next);
  }

  function insertAttachment(att: Attachment) {
    const safeLabel = att.filename.replace(/[\[\]]/g, "");
    appendBlock(isImageMime(att.mime_type, att.filename) ? `![${safeLabel}](${att.url})` : `[${safeLabel}](${att.url})`);
  }

  async function deleteAttachment(att: Attachment) {
    if (!props.onDeleteAttachment) return;
    if (await props.onDeleteAttachment(att.id)) {
      const nodeId = props.node.id;
      setAttachments((prev) => {
        const next = prev.filter((a) => a.id !== att.id);
        setCachedAttachments(nodeId, next);
        return next;
      });
    }
  }

  // An upload pasted into a page that is no longer open lands in that page's saved body.
  function finishUploadInNode(nodeId: number, placeholder: string, replacement: string) {
    const swap = (body: string) => swapUploadPlaceholder(body, placeholder, replacement);
    if (disposed) {
      finishUploadInApp?.(nodeId, placeholder, replacement);
      return;
    }
    if (nodeId === (props.node as TrackrNode | null)?.id && nodeId === loaded.loadedId()) {
      const cur = editorText();
      const next = swap(cur);
      if (next !== cur) save(next);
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

  function editorHost(): HTMLElement | null {
    const host = bodyEl?.querySelector(".md-cm-host");
    return host instanceof HTMLElement ? host : null;
  }

  /** Puts the cursor in the text (i / a / o, Enter, j into it); false when it can't take one. */
  function focus(edge: "start" | "end" = "start", vimInsert?: "i" | "a" | "o", attempts = 4): boolean {
    if (noteMode() === "preview" && (vimInsert || proseOnly())) setNoteModeRaw("live");
    const focusNow = () => {
      const host = editorHost();
      if (host) {
        if (proseOnly()) host.scrollIntoView({ block: "nearest" });
        host.dispatchEvent(new CustomEvent("trackr:editor-focus-edge", { detail: { edge, vimInsert } }));
        return true;
      }
      const cm = bodyEl?.querySelector(".cm-content");
      if (cm instanceof HTMLElement) {
        cm.focus();
        return true;
      }
      return false;
    };
    const tryFocus = (attemptsLeft: number) => {
      if (!focusNow() && attemptsLeft > 0) requestAnimationFrame(() => tryFocus(attemptsLeft - 1));
    };
    queueMicrotask(() => tryFocus(attempts));
    return true;
  }

  function addChecklistLine(attempts = 4) {
    const cur = editorText();
    save(cur.trim() ? `${cur.trimEnd()}\n\n- [ ] ` : "- [ ] ", undefined, proseOnly());
    focus("end", "a", attempts);
  }

  /** Adds a line of Markdown at the end of the text (a link to a new child page). */
  function appendLine(md: string) {
    const cur = editorText();
    save(cur.trim() ? `${cur.trimEnd()}\n\n${md}\n` : `${md}\n`);
  }

  /** Clears the text; the blocks keep their markers and a canvas its diagram. */
  function clearText() {
    setDraft(null);
    const curBody = peekNodeBodyEntry(props.node.id)?.body_md ?? props.node.body_md;
    const next = proseOnly() ? toBody("", curBody) : "";
    if (curBody !== next) props.onUpdateBody(props.node, next);
  }

  /**
   * Where a new block goes on this page (app/blockAdd.ts): after the selected
   * row, at the text cursor (or where it was when focus went to an overlay),
   * else the end. A page with prose only has no rows: the end.
   */
  function blockPlace(): BlockPlace {
    if (proseOnly()) return {};
    const at = addAt;
    if (at !== null && at !== "cursor") {
      if (at.row > 0) return { after_block: at.row };
      const r = rows().find((x) => x.lead === at.row);
      if (r) {
        const text = editorText();
        const lines = text.split("\n");
        let charPos = 0;
        for (let i = 0; i <= r.end && i < lines.length; i += 1) {
          charPos += lines[i].length + (i < lines.length - 1 ? 1 : 0);
        }
        return { at_offset: utf8Offset(text, charPos) };
      }
      return {};
    }
    const host = editorHost();
    if (!host || noteMode() === "preview") return {};
    const detail: { atCursor: boolean; offset: number | null } = { atCursor: at === "cursor", offset: null };
    host.dispatchEvent(new CustomEvent("trackr:editor-cursor", { detail }));
    return detail.offset === null ? {} : { at_offset: detail.offset };
  }

  async function embedCollection(
    opts?: { title?: string; model?: string; viewType?: BaseViewStyle; scope?: "local" | "global" | "subtree" },
    place?: BlockPlace,
  ): Promise<number | null> {
    setEmbedMenuOpen(false);
    if (!props.onAddDocCollection) return null;
    return (await props.onAddDocCollection(props.node, opts, place))?.id ?? null;
  }

  async function embedPage(opts?: { containerId?: number; title?: string }) {
    setEmbedMenuOpen(false);
    setEmbedPageFilter("");
    if (!props.onAddDocPageLink) return null;
    return (await props.onAddDocPageLink(props.node, opts))?.id ?? null;
  }

  async function embedNode(targetNode: TrackrNode) {
    setEmbedMenuOpen(false);
    setEmbedPageFilter("");
    if (!props.onAddDocNode) return null;
    return (await props.onAddDocNode(props.node, targetNode))?.id ?? null;
  }

  async function embedNewSubPage(title?: string, place?: BlockPlace) {
    setEmbedMenuOpen(false);
    setEmbedPageFilter("");
    if (!props.onCreateSubPage) return null;
    return (await props.onCreateSubPage(props.node, title, place))?.id ?? null;
  }

  async function embedButton(place?: BlockPlace) {
    setEmbedMenuOpen(false);
    if (!props.onAddDocButton) return null;
    return (await props.onAddDocButton(props.node, place))?.id ?? null;
  }

  async function embedCanvas(place?: BlockPlace) {
    setEmbedMenuOpen(false);
    if (!props.onAddDocCanvas) return null;
    return (await props.onAddDocCanvas(props.node, place))?.id ?? null;
  }

  async function embedMetric(opts?: Record<string, string>, place?: BlockPlace) {
    setEmbedMenuOpen(false);
    if (!props.onAddDocMetric) return null;
    return (await props.onAddDocMetric(props.node, opts, place))?.id ?? null;
  }

  async function embedQuery(opts?: Record<string, string>, place?: BlockPlace) {
    setEmbedMenuOpen(false);
    if (!props.onAddDocQuery) return null;
    return (await props.onAddDocQuery(props.node, opts, place))?.id ?? null;
  }

  async function embedTasks(opts?: Record<string, string>, place?: BlockPlace) {
    setEmbedMenuOpen(false);
    if (!props.onAddDocTasks) return null;
    return (await props.onAddDocTasks(props.node, opts, place))?.id ?? null;
  }

  async function embedForm(opts?: Record<string, string>, place?: BlockPlace) {
    setEmbedMenuOpen(false);
    if (!props.onAddDocForm) return null;
    return (await props.onAddDocForm(props.node, opts, place))?.id ?? null;
  }

  /**
   * Deletes a block the way the app deletes blocks (app/deletion.ts: its row in
   * the text goes too, in the same undo step); `done` hears whether it went.
   */
  function removeEmbeddedBlock(blockId: number, done?: (removed: boolean) => void) {
    // Typed text first, so the delete reads the text as it is.
    flush();
    if (props.blockHandlers) props.blockHandlers.onDeleteBlock(blockId, done);
    else done?.(false);
  }

  function flattenEmbeddedNodeBlock(blockId: number, targetNode: TrackrNode) {
    const cleanTargetBody = stripAllEmbedMarkers(targetNode.body_md || "").trim();
    const inlinedText = cleanTargetBody ? `### ${targetNode.title}\n\n${cleanTargetBody}` : `### ${targetNode.title}`;
    save(replaceBlockWithText(editorText(), blockId, inlinedText));
    props.blockHandlers?.onDeleteBlock(blockId);
  }

  // --- Block rows: the text's marker lines, drawn by the block surface ---

  const EMPTY_BODY_ROWS: BodyRow[] = [];
  const rows = createMemo(
    () => {
      const text = editorText();
      if (!text.includes(":::trackr-")) return EMPTY_BODY_ROWS;
      const ids = docBlockIds();
      return bodyRows(text, (id) => ids.includes(id));
    },
    {
      equals: (a, b) => {
        if (a === b) return true;
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
          const ra = a[i];
          const rb = b[i];
          if (ra.lead !== rb.lead || ra.line !== rb.line || ra.end !== rb.end) return false;
          if (ra.row.length !== rb.row.length || ra.texts.size !== rb.texts.size) return false;
          for (const [tk, tv] of ra.texts) {
            if (rb.texts.get(tk) !== tv) return false;
          }
          for (let j = 0; j < ra.row.length; j++) {
            const ca = ra.row[j];
            const cb = rb.row[j];
            if (ca.ids.length !== cb.ids.length || ca.w !== cb.w) return false;
            for (let k = 0; k < ca.ids.length; k++) {
              if (ca.ids[k] !== cb.ids[k]) return false;
            }
          }
        }
        return true;
      },
    },
  );
  const rowOfBlock = (id: number): BodyRow | null =>
    rows().find((r) => r.row.some((c) => c.ids.includes(id))) ?? null;
  // The selected row and the block in it that the keys act on.
  const [rowSel, setRowSel] = createSignal<{ lead: number; cell: number } | null>(null);
  const navs = new Map<number, { exitUp: () => void; exitDown: () => void }>();

  function selectCell(lead: number, cell: number) {
    setRowSel({ lead, cell });
    addAt = { row: lead };
    queueMicrotask(() => bodyEl?.querySelector(`[data-block-id="${cell}"]`)?.scrollIntoView({ block: "nearest" }));
  }

  /** Hands the keys to the row holding item `id` (a block, or a text cell), on that item. */
  function selectBlock(id: number, edge: "start" | "end") {
    editorHost()?.dispatchEvent(new CustomEvent("trackr:editor-select-block", { detail: { blockId: id, edge } }));
  }

  /** Puts the text cursor on body line `line` (0-based), `col` characters in, as Vim's normal mode would. */
  function focusLine(line: number, col = 0) {
    editorHost()?.dispatchEvent(new CustomEvent("trackr:editor-focus-line", { detail: { line, col } }));
  }

  /**
   * Puts the cursor in text cell `cell`'s editor once it is drawn: ready to type
   * ("insert": Vim's Insert mode), or on its line `line`, `col` characters in
   * (Vim stays in Normal mode).
   */
  function enterCell(cell: number, at: CellCursor) {
    const enter = (tries: number) => {
      const host = bodyEl?.querySelector(`[data-block-id="${cell}"] .md-cm-host`);
      if (host instanceof HTMLElement && host.querySelector(".cm-content")) {
        if (at === "insert") {
          host.dispatchEvent(new CustomEvent("trackr:editor-focus-edge", { detail: { edge: "start", vimInsert: "i" } }));
        } else {
          host.dispatchEvent(new CustomEvent("trackr:editor-focus-line", { detail: at }));
        }
      } else if (tries > 0) {
        requestAnimationFrame(() => enter(tries - 1));
      }
    };
    requestAnimationFrame(() => enter(10));
  }

  /**
   * Delete on a selected item, the block menu's Remove from page and a text
   * cell's Delete text: a block goes the way the app deletes blocks (it may ask
   * first), a text cell just goes; one undo step brings either back. The keys
   * then go to the item next to it (landingAfterDelete), so they never fall to
   * the page. A viewer gets the one view-only toast and nothing changes.
   */
  function deleteItem(id: number) {
    if (!canEdit()) {
      TrackrClient.onViewOnly?.();
      return;
    }
    const before = editorText();
    const known = new Set(docBlockIds());
    // A block no row names: the keys stay where they are.
    const inRow = rowOfBlock(id) !== null;
    const land = () => {
      flushSignals();
      if (!inRow) return;
      const to = landingAfterDelete(before, editorText(), id, (x) => known.has(x));
      if ("item" in to) {
        selectBlock(to.item, "start");
        return;
      }
      focusLine(to.line);
    };
    if (id < 0) {
      const next = removeBlockFromBody(before, id);
      if (next === before) return;
      save(next, undefined, false, "placed");
      land();
      return;
    }
    removeEmbeddedBlock(id, (removed) => {
      if (removed) land();
      else if (inRow) selectBlock(id, "start");
    });
  }

  function onRowSelect(lead: number, edge: "start" | "end", cellId?: number) {
    const r = rows().find((x) => x.lead === lead);
    if (!r) return;
    const first = r.row[0].ids;
    const cell = cellId !== undefined && rowOfBlock(cellId)?.lead === lead
      ? cellId
      : edge === "end" ? first[first.length - 1] : first[0];
    selectCell(lead, cell);
  }

  // Alt+↑↓←→ / Alt+hjkl on a selected block: the moves the block menu makes. Letters
  // go by their key code, so Alt+j works where Alt types another character (macOS).
  function altMove(e: KeyboardEvent): { axis: "v" | "h"; dir: -1 | 1 } | null {
    if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return null;
    if (e.key === "ArrowUp" || e.code === "KeyK") return { axis: "v", dir: -1 };
    if (e.key === "ArrowDown" || e.code === "KeyJ") return { axis: "v", dir: 1 };
    if (e.key === "ArrowLeft" || e.code === "KeyH") return { axis: "h", dir: -1 };
    if (e.key === "ArrowRight" || e.code === "KeyL") return { axis: "h", dir: 1 };
    return null;
  }

  /**
   * Saves a move and follows the moved item: selected again on its new row (a text
   * cell's id can change), or the cursor at the plain text a text cell became, so
   * the key can be pressed again. Each move reads the text as the last one left it.
   * With `cursor`, text that was being edited stays in an editor: the cursor goes
   * into the moved cell's editor (or the text it became) at the same spot.
   */
  function applyMove(cur: string, res: MoveResult, cursor?: CellCursor) {
    if (res.body === cur) return;
    save(res.body);
    // Solid batches writes: apply this one now, so the editor holds the new rows
    // before the item is selected again and the next key reads the new text.
    flushSignals();
    if (res.item !== null) {
      selectBlock(res.item, "start");
      if (cursor) enterCell(res.item, cursor);
    } else if (res.line !== null) {
      focusLine(res.line + (cursor && cursor !== "insert" ? cursor.line : 0), cursor && cursor !== "insert" ? cursor.col : 0);
    }
  }

  /** Moves item `id` (a block or a text cell) the way the menu does. */
  function moveSelectedBlock(id: number, axis: "v" | "h", dir: -1 | 1) {
    const cur = editorText();
    applyMove(cur, axis === "v" ? moveItemVertically(cur, id, dir) : moveItemHorizontally(cur, id, dir));
  }

  /**
   * Alt+h / Alt+l (and Alt+← / Alt+→) in the text: the paragraph at the cursor goes
   * into the nearest row as a text cell, and the cursor with it, in the mode it was in.
   * On a blank line the row gets a new empty cell, ready to type in (Vim: Insert mode).
   */
  function moveParagraphIntoRow(
    text: string,
    line: number,
    dir: -1 | 1,
    col: number,
    endLine?: number,
  ): boolean {
    if (proseOnly()) return false;
    const res = moveTextIntoRow(text, line, dir, endLine);
    if (res.item === null) return false;
    const empty = bodyRows(res.body).some((r) => r.texts.get(res.item!) === "");
    applyMove(text, res, empty ? "insert" : { line: res.cellLine ?? 0, col });
    return true;
  }

  /** Alt+h / Alt+l (and Alt+← / Alt+→) with the cursor in text cell `id`: the cell moves, and the cursor stays in its text. */
  function moveCellSideways(id: number, line: number, dir: -1 | 1, col: number): boolean {
    const cur = editorText();
    const res = moveItemHorizontally(cur, id, dir);
    if (res.body === cur) return false;
    applyMove(cur, res, { line, col });
    return true;
  }

  /** Alt+↑ / Alt+↓ (and Alt+k / Alt+j) at the top/bottom edge of text cell `id`: moves the cell vertically. */
  function moveCellVertically(id: number, line: number, dir: -1 | 1, col: number): boolean {
    const cur = editorText();
    const res = moveItemVertically(cur, id, dir);
    if (res.body === cur) return false;
    applyMove(cur, res, { line, col });
    return true;
  }

  /** Adds an empty text cell beside item `id` and puts the cursor in it, ready to type (Vim: Insert mode). */
  function addTextBeside(id: number) {
    const cur = editorText();
    const res = addTextCell(cur, id);
    if (res.body === cur || res.item === null) return;
    applyMove(cur, res, "insert");
  }

  /** Stacks an empty text cell below item `id` in its column and puts the cursor in it. */
  function addTextBelow(id: number) {
    const cur = editorText();
    const res = addTextCellBelow(cur, id);
    if (res.body === cur || res.item === null) return;
    applyMove(cur, res, "insert");
  }

  /** Inserts a pure-text multi-column / multi-row layout and focuses its first cell. */
  function insertTextLayout(cols: number, rowsPerCol = 1, atLine?: number, baseBody?: string) {
    if (!canEdit() || proseOnly()) return;
    setEmbedMenuOpen(false);
    const cur = baseBody ?? editorText();
    let targetLine = atLine;
    if (targetLine === undefined) {
      const at = addAt;
      if (at !== null && at !== "cursor") {
        const r = rows().find((x) => x.lead === at.row);
        if (r) targetLine = r.end + 1;
      }
    }
    const res = insertTextRow(cur, cols, rowsPerCol, targetLine);
    if (res.body === cur || res.item === null) return;
    applyMove(cur, res, "insert");
  }

  /** Embeds a newly created block directly inside text cell `cellId`'s column (replacing it if blank, else stacking below). */
  async function embedInTextCell(
    cellId: number,
    create: () => Promise<number | null>,
  ): Promise<number | null> {
    const newId = await create();
    if (!newId) return null;
    flushSignals();
    const cur = editorText();
    const next = placeBlockAtTextCell(cur, newId, cellId, true);
    if (next !== cur) {
      save(next, undefined, false, "placed");
      flushSignals();
      selectBlock(newId, "start");
    }
    return newId;
  }

  // j/k move through a column's stack and h/l across columns; at the edge of the
  // row the keys fall through and leave it. With Alt they move the block instead.
  function onRowKey(lead: number, e: KeyboardEvent): boolean {
    const move = altMove(e);
    if (move) {
      if (!rows().some((r) => r.lead === lead)) return false;
      moveSelectedBlock(rowCell(lead), move.axis, move.dir);
      // A selected block owns these keys even when it can't move further: they
      // must not step to another page or let the browser go back.
      return true;
    }
    // Delete: the selected item goes (Shift+Delete stays "delete the page").
    if (e.key === "Delete" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (!rows().some((r) => r.lead === lead)) return false;
      deleteItem(rowCell(lead));
      return true;
    }
    if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "r" && props.vimMode && props.blockHandlers?.onRedo) {
      props.blockHandlers.onRedo();
      return true;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    // u in Vim, like Ctrl+Z on a selected row: the app's undo (Ctrl+R its redo, below).
    if (e.key === "u" && !e.shiftKey && props.vimMode && props.blockHandlers?.onUndo) {
      props.blockHandlers.onUndo();
      return true;
    }
    const r = rows().find((x) => x.lead === lead);
    if (!r) return false;
    const sel = rowSel();
    const cell = sel?.lead === lead ? sel.cell : lead;
    const c = r.row.findIndex((col) => col.ids.includes(cell));
    if (c < 0) return false;
    const s = r.row[c].ids.indexOf(cell);
    const stack = r.row[c].ids;
    let next: number | undefined;
    if (e.key === "j" || e.key === "ArrowDown") next = stack[s + 1];
    else if (e.key === "k" || e.key === "ArrowUp") next = stack[s - 1];
    else if (e.key === "h" || e.key === "ArrowLeft") {
      const col = r.row[c - 1]?.ids;
      next = col?.[Math.min(s, col.length - 1)];
    } else if (e.key === "l" || e.key === "ArrowRight") {
      const col = r.row[c + 1]?.ids;
      next = col?.[Math.min(s, col.length - 1)];
    }
    if (next === undefined) return false;
    selectCell(lead, next);
    return true;
  }

  const rowCell = (lead: number) => {
    const sel = rowSel();
    return sel?.lead === lead ? sel.cell : lead;
  };

  // The rows live in the text, so every change to them is a change to the text.
  const arrangement: BlockArrangement = {
    place: (blockId) => {
      const all = rows();
      const i = all.findIndex((r) => r.row.some((c) => c.ids.includes(blockId)));
      if (i < 0) return null;
      const text = editorText();
      return {
        rowIdx: i,
        rowCount: all.length,
        colIdx: all[i].row.findIndex((c) => c.ids.includes(blockId)),
        colCount: all[i].row.length,
        neighborCols: pairRowColumns(text, blockId),
        canMoveUp: moveBlockVertically(text, blockId, -1) !== text,
        canMoveDown: moveBlockVertically(text, blockId, 1) !== text,
      };
    },
    dropOnBlock: (src, target, zone) => save(dropBlockOnBlock(editorText(), src, target, zone)),
    moveVertical: (b, dir) => save(moveItemVertically(editorText(), b.id, dir).body),
    moveHorizontal: (b, dir) => save(moveItemHorizontally(editorText(), b.id, dir).body),
    addText: (b) => addTextBeside(b.id),
    addTextBelow: (b) => addTextBelow(b.id),
    makeFullWidth: (b) => save(makeBlockFullWidth(editorText(), b.id)),
    equalizeRow: (b) => {
      const r = rowOfBlock(b.id);
      if (r) save(equalizeRow(editorText(), r.lead));
    },
    setColumnWidth: (b, targetUnits) => {
      const r = rowOfBlock(b.id);
      if (!r || r.row.length < 2) return;
      const colIdx = r.row.findIndex((c) => c.ids.includes(b.id));
      if (colIdx < 0) return;
      const pairIdx = colIdx < r.row.length - 1 ? colIdx : colIdx - 1;
      const leftCol = r.row[pairIdx];
      const rightCol = r.row[pairIdx + 1];
      if (!leftCol || !rightCol) return;
      const pairSum = leftCol.w + rightCol.w;
      const clamped = Math.max(2, Math.min(pairSum - 2, Math.round(targetUnits)));
      const nextLeft = colIdx === pairIdx ? clamped : pairSum - clamped;
      const nextRight = pairSum - nextLeft;
      save(resizeRowColumns(editorText(), r.lead, pairIdx, nextLeft, nextRight));
    },
    remove: deleteItem,
    mergeTile: (b, target) => flattenEmbeddedNodeBlock(b.id, target),
  };

  const handlers = props.blockHandlers;
  const surface = handlers
    ? createBlockSurface({
        props: merge(handlers, {
          get page() { return props.node; },
          get blocks() { return docBlocks(); },
          editMode: true,
          get paneActive() { return props.paneActive; },
          onExpandBlock: (id: number | null) => props.onExpandBlock?.(id),
          onOpenNode: (n: TrackrNode) => props.onOpenNode(n),
          get onOpenCollectionNode() { return props.onOpenCollectionNode; },
          onUpdateBody: (target: TrackrNode, body: string, how?: BodyChangeHow) => {
            if (target.id === props.node.id) setDraft(null);
            handlers.onUpdateBody(target, body, how);
          },
        }) as BlockSurfaceProps,
        model,
        arrangement,
        // The highlight marks a block inside a row of several; a lone block's row shows it.
        isBlockFocused: (id) => {
          const sel = rowSel();
          if (sel?.cell !== id) return false;
          const r = rowOfBlock(id);
          return Boolean(r && r.row.flatMap((c) => c.ids).length > 1);
        },
        setFocusedBlockId: (id) => {
          const r = id === null ? null : rowOfBlock(id);
          if (r && id !== null) selectCell(r.lead, id);
        },
        isFullPageDb: () => false,
        expandedBlock: createMemo(() => docBlocks().find((b) => b.id === props.expandedBlockId) ?? null),
        // Past a collection's edge: the next block in its stack, else out of the row.
        blockExit: (blockId, dir) => () => {
          const r = rowOfBlock(blockId);
          if (!r) return;
          const stack = r.row.find((c) => c.ids.includes(blockId))!.ids;
          const next = stack[stack.indexOf(blockId) + dir];
          if (next !== undefined) {
            selectBlock(next, dir === 1 ? "start" : "end");
            return;
          }
          const nav = navs.get(r.lead);
          if (dir === 1) nav?.exitDown();
          else nav?.exitUp();
        },
      })
    : null;

  const checklist = createMemo(() => checklistStatsOf(debouncedBody()));
  const openChecklistItems = createMemo(() => {
    const stats = checklist();
    if (stats.total === 0 || stats.done >= stats.total) return [];
    const out: { lineIdx: number; text: string }[] = [];
    const lines = debouncedBody().split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      const m = lines[i].match(/^\s*[-*]\s+\[\s\]\s+(.+)$/);
      if (m && m[1].trim()) out.push({ lineIdx: i, text: m[1].trim() });
    }
    return out;
  });

  const incomingRelations = createMemo(() => {
    if (!footerLinksVisible()) return [];
    return computeIncomingRelations(
      props.node,
      props.allNodes,
      props.formsByModel,
      props.allBlocks ?? [],
    );
  });

  const backlinks = createMemo(() => {
    if (!footerLinksVisible()) return [];
    bodyLinksVersion();
    const raw = computeBacklinks(props.node, props.allNodes, props.formsByModel);
    const coveredRelIds = new Set<number>();
    for (const g of incomingRelations()) {
      for (const item of g.items) coveredRelIds.add(item.id);
    }
    return raw.filter((bl) => bl.via !== "relation" || !coveredRelIds.has(bl.node.id));
  });

  function handleLinkRelationItem(group: IncomingRelationGroup, item: TrackrNode) {
    const h = props.blockHandlers;
    if (!h?.onQuickPropChange) return;
    const nextVal = appendRelationTarget(item.props[group.fieldName], props.node.id);
    h.onQuickPropChange(item, group.fieldName, nextVal);
  }

  function handleUnlinkRelationItem(group: IncomingRelationGroup, item: TrackrNode) {
    const h = props.blockHandlers;
    if (!h?.onQuickPropChange) return;
    const nextVal = removeRelationTarget(item.props[group.fieldName], props.node.id);
    h.onQuickPropChange(item, group.fieldName, nextVal);
  }

  async function handleCreateRelationItem(group: IncomingRelationGroup, title: string) {
    const h = props.blockHandlers;
    if (!h?.onQuickCreate) return;
    const initProps: Record<string, PropValue> = {
      ...(group.createExtraProps ?? {}),
      [group.fieldName]: props.node.id,
    };
    await h.onQuickCreate({
      title,
      parentId: group.createParentId,
      model: group.sourceModel,
      props: initProps,
    });
  }

  const embeddableItems = () => {
    const q = embedPageFilter().trim().toLowerCase();
    return (props.structuralNodes ?? props.allNodes)
      .filter(
        (n) =>
          n.id !== props.node.id &&
          !isTrashedNode(n) &&
          !isTemplateNode(n) &&
          (!q || n.title.toLowerCase().includes(q)),
      )
      .sort((a, b) => {
        // Diagrams and pages first when there is no query, so they are quick to spot.
        if (!q) {
          const aPri = isCanvasPageNode(a) ? 0 : !isRow(a) ? 1 : 2;
          const bPri = isCanvasPageNode(b) ? 0 : !isRow(b) ? 1 : 2;
          if (aPri !== bPri) return aPri - bPri;
        }
        return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
      });
  };

  // The app asks where a block it adds to this page goes (app/blockAdd.ts).
  function onPlaceRequest(e: Event) {
    const detail = (e as CustomEvent<BlockPlaceRequest>).detail;
    if (!detail || detail.place !== null || detail.hostId !== props.node.id) return;
    if (props.paneActive === false) return;
    detail.place = blockPlace();
  }

  // Focus or a click somewhere else on the page means the cursor is no longer where a
  // new block should go. Overlays, and focus handed back to the document when one
  // closes, leave it.
  function onWindowFocusMove(e: Event) {
    const t = e.target instanceof Element ? e.target : null;
    if (!t || !bodyEl) return;
    if (bodyEl.querySelector(".md-editor-wrap")?.contains(t)) return;
    if (t.closest(".embed-menu-popover, .note-mode-popover, .block-context-menu, .text-cell-menu")) return;
    const page = bodyEl.closest(".node-page-shell");
    if (e.type === "pointerdown" ? t.closest(".modal-backdrop") : !page?.contains(t)) return;
    addAt = null;
    setRowSel(null);
  }

  onSettled(() => {
    const onOutsidePointer = (e: PointerEvent) => {
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (embedMenuOpen() && (!t || !t.closest(".embed-menu-anchor, .embed-menu-popover"))) {
        setEmbedMenuOpen(false);
      }
      if (noteModeMenuOpen() && (!t || !t.closest(".note-mode-anchor, .note-mode-popover"))) {
        setNoteModeMenuOpen(false);
      }
      if (textMenu() && (!t || !t.closest(".text-cell-menu, .row-text-dots, .collection-toolbar-portal"))) setTextMenu(null);
    };
    const onEditorCommand = (ev: Event) => {
      const detail = (ev as CustomEvent<EditorCommandDetail>).detail;
      if (!detail || detail.handled) return;
      if (detail.command === "mode:toggle") {
        const next: EditorMode = noteMode() === "preview" ? "live" : "preview";
        setNoteMode(next);
        detail.handled = true;
        detail.message = next === "preview" ? "Reading mode" : "Live Preview mode";
      } else if (detail.command === "mode:live") {
        setNoteMode("live");
        detail.handled = true;
        detail.message = "Live Preview mode";
      } else if (detail.command === "mode:source") {
        setNoteMode("source");
        detail.handled = true;
        detail.message = "Source mode";
      } else if (detail.command === "mode:preview") {
        setNoteMode("preview");
        detail.handled = true;
        detail.message = "Reading mode";
      } else if (detail.command === "insert:template" && detail.payload?.template) {
        if (props.onInsertTemplate && canEmbed() && !proseOnly() && canEdit()) {
          const tpl = detail.payload.template;
          if (!tpl.nodeId) {
            const text = tpl.body_md.trimEnd();
            if (text.length > 0) {
              const cur = displayBody().trimEnd();
              save(cur ? `${cur}\n\n${text}` : text, undefined, false, "typed");
            }
            if ((tpl.builtin?.blocks?.length ?? 0) > 0) {
              void props.onInsertTemplate(tpl, props.node, {});
            }
          } else {
            void props.onInsertTemplate(tpl, props.node, {});
          }
          detail.handled = true;
          detail.message = `Inserted template "${tpl.name}"`;
        }
      } else if (detail.command === "insert:date" || detail.command === "insert:time") {
        if (!proseOnly() && canEdit()) {
          const stamp = detail.command === "insert:date" ? todayIso() : currentTimeFormatted();
          const cur = displayBody().trimEnd();
          save(cur ? `${cur}\n${stamp}` : stamp, undefined, false, "typed");
          detail.handled = true;
          detail.message = `Appended ${stamp}`;
        }
      } else if (detail.command === "page:history") {
        setHistoryOpen(true);
        detail.handled = true;
      } else if (detail.command === "jump:next-task" && noteMode() === "preview") {
        setNoteModeRaw("live");
        detail.handled = true;
        requestAnimationFrame(() => {
          const wrap = bodyEl?.querySelector<HTMLElement>('.md-editor-wrap[data-main-editor="true"]');
          wrap?.dispatchEvent(
            new CustomEvent<EditorCommandDetail>(EDITOR_COMMAND_EVENT, {
              bubbles: true,
              detail: { command: "jump:next-task", handled: false },
            }),
          );
        });
      }
    };
    const hostBody = bodyEl;
    hostBody?.addEventListener(EDITOR_COMMAND_EVENT, onEditorCommand);
    window.addEventListener("pointerdown", onOutsidePointer);
    window.addEventListener(BLOCK_PLACE_REQUEST, onPlaceRequest);
    window.addEventListener("focusin", onWindowFocusMove);
    window.addEventListener("pointerdown", onWindowFocusMove);
    return () => {
      hostBody?.removeEventListener(EDITOR_COMMAND_EVENT, onEditorCommand);
      window.removeEventListener("pointerdown", onOutsidePointer);
      window.removeEventListener(BLOCK_PLACE_REQUEST, onPlaceRequest);
      window.removeEventListener("focusin", onWindowFocusMove);
      window.removeEventListener("pointerdown", onWindowFocusMove);
    };
  });

  const canEmbed = () => !isCanvasPageNode(props.node);

  // The text cell menu (its ⋯ button): moves, out of the row, delete.
  const [textMenu, setTextMenu] = createSignal<{ id: number; left: number; top: number } | null>(null);

  function openTextMenu(id: number, e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (textMenu()?.id === id) {
      setTextMenu(null);
      return;
    }
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setTextMenu({
      id,
      left: Math.max(12, Math.min(rect.right - 200, window.innerWidth - 215)),
      top: Math.max(12, Math.min(rect.bottom + 4, window.innerHeight - 230)),
    });
  }

  /** A text cell in a row: its Markdown in an editor of its own, saved into the body. */
  function renderTextCell(id: number): JSX.Element {
    const text = createMemo(() => {
      for (const r of rows()) {
        const t = r.texts.get(id);
        if (t !== undefined) return t;
      }
      return "";
    });
    const withText = (next: string) => setTextCell(editorText(), id, next);
    return (
      <div class="row-text-body" data-empty={text().trim() === "" ? "true" : undefined}>
        <Show when={canEdit()}>
          <div class="row-text-controls">
            <button
              type="button"
              class="row-text-dots"
              title="Text cell actions"
              aria-label="Text cell actions"
              onClick={(e) => openTextMenu(id, e)}
            >
              ⋯
            </button>
          </div>
        </Show>
        <Loading fallback={<div class="muted">Loading editor…</div>}>
          <MarkdownEditor
            value={text()}
            mode={noteMode() === "preview" ? "preview" : "live"}
            compact={true}
            locked={props.locked}
            tailPad={false}
            linkPanels={false}
            placeholder="Type here…"
            vimMode={props.vimMode}
            onVimStatusChange={setVimBarInfo}
            allNodes={props.allNodes}
            currentNode={props.node}
            blobBaseUrl={props.blobBaseUrl}
            onClickTag={props.onClickTag}
            onOpenWikilink={props.onOpenWikilink}
            onOpenNode={props.onOpenNode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onModeChange={setNoteMode}
            onExitUp={() => selectBlock(id, "start")}
            onExitDown={() => selectBlock(id, "start")}
            onEscape={() => selectBlock(id, "start")}
            onMoveTextSideways={(_text, line, dir, col) => moveCellSideways(id, line, dir, col)}
            onMoveTextVertically={(_text, line, dir, col) => moveCellVertically(id, line, dir, col)}
            onEmbedCollection={
              props.onAddDocCollection && canEmbed()
                ? (viewType) => embedInTextCell(id, () => embedCollection({ viewType }, {}))
                : undefined
            }
            onEmbedSubPage={
              props.onCreateSubPage && canEmbed()
                ? () => embedInTextCell(id, () => embedNewSubPage("Untitled Page", {}))
                : undefined
            }
            onEmbedButton={
              props.onAddDocButton && canEmbed()
                ? () => embedInTextCell(id, () => embedButton({}))
                : undefined
            }
            onEmbedCanvas={
              props.onAddDocCanvas && canEmbed()
                ? () => embedInTextCell(id, () => embedCanvas({}))
                : undefined
            }
            undoTarget={{ pageId: props.node.id, label: `Edit "${props.node.title}"`, bodyFor: (doc) => withText(doc) }}
            onChange={(next) => setDraft(withText(next))}
            onSave={(next) => save(withText(next))}
          />
        </Loading>
      </div>
    );
  }

  function TextCellMenu(): JSX.Element {
    const act = (fn: (id: number) => void) => () => {
      const m = textMenu();
      setTextMenu(null);
      if (m) fn(m.id);
    };
    const item = (icon: string, label: string, keys: string, fn: (id: number) => void) => (
      <button type="button" class="popover-item" onClick={act(fn)}>
        <span>{icon}</span>
        <span>{label}</span>
        <Show when={keys}>
          <span class="muted" style="margin-left: auto; font-size: 11px">{keys}</span>
        </Show>
      </button>
    );
    return (
      <Show when={textMenu()}>
        {(m) => (
          <MobileSheetPortal onClose={() => setTextMenu(null)}>
            <div
              class="base-popover text-cell-menu"
              style={{ position: "fixed", left: `${m().left}px`, top: `${m().top}px`, "min-width": "210px", "z-index": "95" }}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {item("◫", "Add text beside", "", (id) => addTextBeside(id))}
              {item("⬓", "Add text below", "", (id) => addTextBelow(id))}
              <div class="popover-divider" />
              {item("↑", "Move up", "Alt+↑", (id) => moveSelectedBlock(id, "v", -1))}
              {item("↓", "Move down", "Alt+↓", (id) => moveSelectedBlock(id, "v", 1))}
              {item("←", "Move left", "Alt+←", (id) => moveSelectedBlock(id, "h", -1))}
              {item("→", "Move right", "Alt+→", (id) => moveSelectedBlock(id, "h", 1))}
              {item("⤓", "Out of the row", "", (id) => save(makeBlockFullWidth(editorText(), id)))}
              <div class="popover-divider" />
              <button
                type="button"
                class="popover-item danger-text"
                onClick={act(deleteItem)}
              >
                <span>×</span>
                <span>Delete text</span>
                <span class="muted" style="margin-left: auto; font-size: 11px">Del</span>
              </button>
            </div>
          </MobileSheetPortal>
        )}
      </Show>
    );
  }

  function renderRow(lead: number, nav: { exitUp: () => void; exitDown: () => void }): JSX.Element {
    navs.set(lead, nav);
    const columns: Accessor<RowColumnSpec[]> = createMemo(
      () => rows().find((r) => r.lead === lead)?.row ?? [],
      { equals: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
    );
    return (
      <Show when={surface && columns().length > 0}>
        <div class="doc-embedded-inline-slot">
          {surface!.renderRow(columns, {
            dropOnBlock: arrangement.dropOnBlock,
            dropAtColumnEnd: (src, col) => save(dropBlockAtColumnEnd(editorText(), src, lead, col)),
            dropProseOnBlock: (srcLine, targetId, zone, srcEndLine) => {
              const cur = editorText();
              applyMove(cur, dropTextLineOnBlock(cur, srcLine, targetId, zone, srcEndLine));
            },
            dropProseAtColumnEnd: (srcLine, col, srcEndLine) => {
              const cur = editorText();
              applyMove(cur, dropTextLineAtColumnEnd(cur, srcLine, lead, col, srcEndLine));
            },
            resize: (col, leftW, rightW) => save(resizeRowColumns(editorText(), lead, col, leftW, rightW)),
            equalize: () => save(equalizeRow(editorText(), lead)),
            renderText: renderTextCell,
          })}
        </div>
      </Show>
    );
  }

  function renderAttachments() {
    return (
      <Show when={attachments().length > 0 || attUploading()}>
        <div class="attachments-strip">
          <div class="attachments-strip-head">
            <span class="attachments-strip-label">Attachments ({attachments().length})</span>
            <Show when={props.onUploadFile}>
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
                          <IconPaperclip size={15} />
                        </a>
                      }
                    >
                      <button
                        type="button"
                        class="attachment-thumb-btn"
                        title={`Preview ${att.filename}`}
                        onClick={() => setAttLightbox({ src: url(), alt: att.filename })}
                      >
                        <img src={url()} alt={att.filename} loading="lazy" decoding="async" />
                      </button>
                    </Show>
                    <div class="attachment-meta">
                      <a class="attachment-name" href={url()} target="_blank" rel="noreferrer" title={att.filename}>
                        {att.filename}
                      </a>
                      <span class="attachment-size">{formatFileSize(att.size_bytes)}</span>
                    </div>
                    <div class="attachment-actions">
                      <button
                        type="button"
                        class="attachment-act-btn"
                        title="Insert into the text"
                        onClick={() => insertAttachment(att)}
                      >
                        ↵
                      </button>
                      <Show when={props.onDeleteAttachment}>
                        <button
                          type="button"
                          class="attachment-act-btn danger"
                          title="Remove attachment"
                          onClick={() => void deleteAttachment(att)}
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
    );
  }

  function renderChecklistBar() {
    return (
      <Show when={checklist().total > 0}>
        <div class="card-checklist-bar">
          <span class="muted" style="font-size: 11.5px; font-weight: 600">
            ✓ {checklist().done}/{checklist().total}
          </span>
          <div class="card-checklist-track">
            <div
              class={checklist().done === checklist().total ? "card-checklist-fill complete" : "card-checklist-fill"}
              style={{ width: `${Math.round((checklist().done / checklist().total) * 100)}%` }}
            />
          </div>
          <span class="muted" style="font-size: 11px">
            {Math.round((checklist().done / checklist().total) * 100)}%
          </span>
          <Show when={openChecklistItems().length > 0}>
            <button
              type="button"
              class="ghost-pill"
              title="Jump to next unchecked task"
              onClick={() => {
                const wrap =
                  bodyEl?.querySelector<HTMLElement>('.md-editor-wrap[data-main-editor="true"]') ?? bodyEl;
                wrap?.dispatchEvent(
                  new CustomEvent<EditorCommandDetail>(EDITOR_COMMAND_EVENT, {
                    bubbles: true,
                    detail: { command: "jump:next-task", handled: false },
                  }),
                );
              }}
            >
              → Next open
            </button>
          </Show>
          <Show when={canEdit() && checklist().done > 0 && checklist().done < checklist().total}>
            <button
              type="button"
              class="ghost-pill"
              title="Move unchecked items to the top of each checklist"
              onClick={() => {
                void import("./markdownHelpers").then(({ sortChecklistLinesUncheckedFirst }) => {
                  const cur = editorText();
                  const next = sortChecklistLinesUncheckedFirst(cur);
                  if (next !== cur) save(next);
                });
              }}
            >
              ↑ Open first
            </button>
          </Show>
          <Show when={canEdit() && checklist().done > 0}>
            <button
              type="button"
              class="ghost-pill"
              title="Remove completed checklist items (Undo supported)"
              onClick={() => {
                void import("./markdownHelpers").then(({ clearCompletedChecklistLines }) => {
                  const cur = editorText();
                  const next = clearCompletedChecklistLines(cur);
                  if (next !== cur) save(next);
                });
              }}
            >
              × Clear done
            </button>
          </Show>
          <Show when={props.onPromoteChecklistLine && openChecklistItems().length > 0}>
            <div class="popover-anchor" style="margin-left: 6px">
              <button
                type="button"
                class="ghost-pill"
                title="Turn a checklist line into a page in a collection"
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
                  <div class="popover-label">Convert to a collection page</div>
                  <div class="popover-list">
                    <For each={openChecklistItems()}>
                      {(ci) => (
                        <button
                          type="button"
                          class="popover-item"
                          onClick={() => {
                            setPromoteMenuOpen(false);
                            flush();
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
    );
  }

  // Prose only saves when focus leaves it, so its draft goes back to following the
  // stored text.
  function onEditorFocusOut(e: FocusEvent) {
    if (!proseOnly()) return;
    const wrap = e.currentTarget as HTMLElement;
    const to = e.relatedTarget;
    if (to instanceof Node && wrap.contains(to)) return;
    queueMicrotask(() => {
      if (!wrap.contains(document.activeElement)) flush();
    });
  }

  /** The text: attachments, checklist bar and the editor. */
  function View(): JSX.Element {
    return (
      <div
        ref={(el) => {
          bodyEl = el;
        }}
        class={proseOnly() ? "page-body page-body-prose page-notes-wrap" : "page-body page-notes-wrap page-doc-flow"}
        onClick={(e) => {
          if (window.getSelection()?.toString()) return;
          if (e.target === e.currentTarget) {
            props.onFocusBody?.();
            focus("end");
          }
        }}
      >
        {renderAttachments()}
        {renderChecklistBar()}
        <div
          class="page-editor-wrap page-flow-seg-tail"
          data-doc-seg={0}
          data-item-slot={props.slot}
          onClick={() => props.onFocusBody?.()}
          onFocusIn={(e) => {
            // A row's slot sets addAt itself when it is selected.
            if (!(e.target instanceof Element && e.target.closest(".cm-embed-slot"))) {
              addAt = "cursor";
              setRowSel(null);
            }
            props.onFocusBody?.();
          }}
          onFocusOut={onEditorFocusOut}
        >
          <Loading fallback={<div class="muted" style="padding: 12px 0">Loading editor...</div>}>
            <MarkdownEditor
              value={editorText()}
              mode={noteMode()}
              expanded={true}
              locked={Boolean(props.locked || isNodeBodyOmitted(props.node))}
              foldHeadings={true}
              hideOutline={true}
              tailPad={!proseOnly()}
              scrollToHeading={props.scrollToHeading}
              onClickTag={props.onClickTag}
              vimMode={props.vimMode}
              onVimStatusChange={proseOnly() ? undefined : setVimBarInfo}
              undoTarget={mainUndoTarget()}
              placeholder={
                isNodeBodyOmitted(props.node)
                  ? "Loading page…"
                  : "Start writing… Type / for commands, [[ to link a page, # for headings"
              }
              allNodes={props.allNodes}
              currentNode={props.node}
              backlinks={backlinks()}
              incomingRelations={incomingRelations()}
              onLinkRelationItem={props.blockHandlers ? handleLinkRelationItem : undefined}
              onUnlinkRelationItem={props.blockHandlers ? handleUnlinkRelationItem : undefined}
              onCreateRelationItem={props.blockHandlers ? handleCreateRelationItem : undefined}
              onSaveComments={
                props.blockHandlers?.onQuickPropChange
                  ? (nd, nextJson) => props.blockHandlers!.onQuickPropChange(nd, PAGE_COMMENTS_PROP_KEY, nextJson)
                  : undefined
              }
              askConfirm={props.askConfirm}
              onToast={props.onToast}
              onSetWordGoal={
                props.blockHandlers?.onQuickPropChange
                  ? (nd, goal) => props.blockHandlers!.onQuickPropChange(nd, "_word_goal", goal)
                  : undefined
              }
              linkPanels={showFooterLinks() && !proseOnly()}
              onLinkUnlinkedMention={(srcNode, nextBody) => props.onUpdateBody(srcNode, nextBody)}
              pageTemplates={props.pageTemplates}
              onInsertTemplate={
                props.onInsertTemplate && canEmbed() && !proseOnly()
                  ? (tpl, place) => props.onInsertTemplate!(tpl, props.node, place)
                  : undefined
              }
              blobBaseUrl={props.blobBaseUrl}
              embedBlockIds={docBlockIds()}
              renderEmbed={surface && !proseOnly() ? renderRow : undefined}
              onRowKey={onRowKey}
              onMoveTextSideways={surface && !proseOnly() ? moveParagraphIntoRow : undefined}
              onRowSelect={onRowSelect}
              rowCell={rowCell}
              onDropBlockAtLine={
                surface && !proseOnly()
                  ? (id, line, side, targetEndLine) => {
                      const cur = editorText();
                      if (side) applyMove(cur, dropBlockOnTextLine(cur, id, line, side, targetEndLine));
                      else save(dropBlockAtLine(cur, id, line));
                    }
                  : undefined
              }
              onDropProseAtLine={
                surface && !proseOnly()
                  ? (srcLine, targetLine, zone, srcEndLine, targetEndLine) => {
                      const cur = editorText();
                      applyMove(cur, dropTextLineOnTextLine(cur, srcLine, targetLine, zone, srcEndLine, targetEndLine));
                    }
                  : undefined
              }
              onUploadFile={props.onUploadFile ? (file) => uploadFile(file) : undefined}
              onFinishUploadInNode={finishUploadInNode}
              onEmbedCollection={
                props.onAddDocCollection && canEmbed() && !proseOnly()
                  ? (viewType, place) => embedCollection({ viewType }, place)
                  : undefined
              }
              onEmbedSubPage={
                props.onCreateSubPage && canEmbed() && !proseOnly()
                  ? (place) => embedNewSubPage("Untitled Page", place)
                  : undefined
              }
              onEmbedButton={
                props.onAddDocButton && canEmbed() && !proseOnly() ? (place) => embedButton(place) : undefined
              }
              onEmbedCanvas={
                props.onAddDocCanvas && canEmbed() && !proseOnly() ? (place) => embedCanvas(place) : undefined
              }
              onInsertTextLayout={
                surface && canEdit() && !proseOnly()
                  ? (cols, rowsPerCol, atLine, baseBody) => insertTextLayout(cols, rowsPerCol, atLine, baseBody)
                  : undefined
              }
              onOpenEmbedMenu={
                (props.onAddDocNode || props.onAddDocPageLink || props.onAddDocCollection) && canEmbed() && !proseOnly()
                  ? () => setEmbedMenuOpen(true)
                  : undefined
              }
              onDropNodesIntoEditor={
                props.onDropNodesToHostPage && canEmbed() && !proseOnly()
                  ? (ids, place) => props.onDropNodesToHostPage!(ids, props.node, place)
                  : undefined
              }
              onExitUp={props.onExitUp}
              onExitDown={props.onExitDown}
              onOpenWikilink={props.onOpenWikilink}
              onOpenNode={props.onOpenNode}
              onOpenNodeNewTab={props.onOpenNodeNewTab}
              onModeChange={setNoteMode}
              onChange={(next) => setDraft(next)}
              onSave={(next) => save(next, undefined, proseOnly(), "typed")}
            />
          </Loading>
          <Show
            when={
              !proseOnly() &&
              !isNodeBodyOmitted(props.node) &&
              noteMode() === "live" &&
              !hasProse() &&
              docBlocks().length === 0 &&
              rows().length === 0 &&
              canEdit()
            }
          >
            <div class="blank-page-ghost" aria-label="Quick starting blocks">
              <span class="blank-page-ghost-hint">
                Just write, or press <kbd class="kbd">/</kbd> to add structure
              </span>
              <div class="blank-page-ghost-chips">
                <Show when={surface}>
                  <button
                    type="button"
                    class="blank-page-ghost-chip"
                    onClick={() => insertTextLayout(2, 1)}
                  >
                    <span>◫</span> Columns
                  </button>
                </Show>
                <Show when={props.onAddDocCollection}>
                  <button
                    type="button"
                    class="blank-page-ghost-chip"
                    onClick={() => void embedCollection({ viewType: "table" })}
                  >
                    <span>⊞</span> Table
                  </button>
                  <button
                    type="button"
                    class="blank-page-ghost-chip"
                    onClick={() => void embedCollection({ viewType: "board" })}
                  >
                    <span>◫</span> Board
                  </button>
                  <button
                    type="button"
                    class="blank-page-ghost-chip"
                    onClick={() => void embedCollection({ viewType: "calendar" })}
                  >
                    <span>◷</span> Calendar
                  </button>
                </Show>
                <Show when={props.onAddDocCanvas}>
                  <button
                    type="button"
                    class="blank-page-ghost-chip"
                    onClick={() => void embedCanvas()}
                  >
                    <span>◇</span> Canvas
                  </button>
                </Show>
              </div>
            </div>
          </Show>
        </div>
      </div>
    );
  }

  /**
   * Backlinks and unlinked mentions. A text page has them under its text; every
   * other page draws them after its grid, rows or diagram.
   */
  function Links(p?: { force?: boolean }): JSX.Element {
    createEffect(
      () => Boolean(p?.force),
      (forced) => {
        if (forced) setForceLinks(true);
      },
    );
    onCleanup(() => setForceLinks(false));
    return (
      <Show when={proseOnly() && (p?.force || showFooterLinks())}>
        <Loading fallback={null}>
        <div class="page-links-footer">
          <BacklinksPanel
            expanded={true}
            backlinks={backlinks()}
            onOpenNode={props.onOpenNode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
          />
          <OutgoingLinksPanel
            expanded={true}
            currentNode={props.node}
            allNodes={props.allNodes}
            onOpenNode={props.onOpenNode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onOpenWikilink={props.onOpenWikilink}
          />
          <UnlinkedMentionsPanel
            expanded={true}
            currentNode={props.node}
            allNodes={props.allNodes}
            onOpenNode={props.onOpenNode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onLinkUnlinkedMention={(srcNode, nextBody) => props.onUpdateBody(srcNode, nextBody)}
          />
          <ReverseRelationsPanel
            expanded={true}
            groups={incomingRelations()}
            onOpenNode={props.onOpenNode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onLinkItem={props.blockHandlers ? handleLinkRelationItem : undefined}
            onUnlinkItem={props.blockHandlers ? handleUnlinkRelationItem : undefined}
            onCreateLinkedItem={props.blockHandlers ? handleCreateRelationItem : undefined}
          />
          <PageCommentsPanel
            expanded={true}
            currentNode={props.node}
            onSaveComments={
              props.blockHandlers?.onQuickPropChange
                ? (nd, nextJson) => props.blockHandlers!.onQuickPropChange(nd, PAGE_COMMENTS_PROP_KEY, nextJson)
                : undefined
            }
            askConfirm={props.askConfirm}
            onToast={props.onToast}
          />
        </div>
        </Loading>
      </Show>
    );
  }

  /** The file picker, the vim bar, the image preview and the history. */
  function Overlays(): JSX.Element {
    return (
      <>
        <Show when={props.onUploadFile}>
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
                for (const f of files) await uploadFile(f);
              })();
            }}
          />
        </Show>

        <Show when={!proseOnly() && props.vimMode && noteMode() !== "preview"}>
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

        <Show when={attLightbox()}>
          {(lb) => {
            const safeSrc = () => safeMediaUrl(lb().src, "image");
            return (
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
                  <div class="row" style="gap: 8px">
                    <Show when={safeSrc()}>
                      {(href) => (
                        <a class="ghost-btn small" href={href()} target="_blank" rel="noreferrer">
                          ↗ Open
                        </a>
                      )}
                    </Show>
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
                  <Show when={safeSrc()} fallback={<span>Blocked unsafe image URL</span>}>
                    {(src) => <img src={src()} alt={lb().alt || "Image"} decoding="async" />}
                  </Show>
                </div>
              </div>
            </div>
            );
          }}
        </Show>

        <Show when={surface}>{(sf) => sf().Menu()}</Show>
        <TextCellMenu />

        <Show when={historyOpen()}>
          <Loading fallback={null}>
            <PageHistoryModal
              node={props.node}
              currentTitle={props.currentTitle}
              currentBody={displayBody()}
              onRestore={(restoredTitle, restoredBody) => {
                setDraft(null);
                props.onRestored?.();
                if (restoredTitle && restoredTitle !== props.node.title) {
                  props.onUpdateTitle(props.node, restoredTitle);
                }
                props.onUpdateBody(props.node, restoredBody);
              }}
              onClose={() => setHistoryOpen(false)}
            />
          </Loading>
        </Show>
      </>
    );
  }

  /** The header's "+ Embed" menu (text pages). */
  function EmbedMenu(): JSX.Element {
    let embedBtnEl: HTMLButtonElement | undefined;
    return (
      <Show
        when={
          (props.onAddDocCollection || props.onAddDocPageLink || props.onAddDocNode) && canEmbed() && !proseOnly()
        }
      >
        <div class="popover-anchor embed-menu-anchor edit-only">
          <button
            ref={(el) => {
              embedBtnEl = el;
            }}
            type="button"
            class={embedMenuOpen() ? "ghost-tool active" : "ghost-tool"}
            title="Embed an inline collection, page or diagram in this page"
            onClick={() => setEmbedMenuOpen(!embedMenuOpen())}
          >
            + Embed
          </button>
          <Show when={embedMenuOpen()}>
            <Portal>
              <div
                class="base-popover embed-menu-popover"
                style={computeAnchoredPopoverStyle(embedBtnEl, {
                  minWidth: 248,
                  maxHeight: 520,
                  align: "right",
                  mobileFullWidth: true,
                })}
                onClick={(e) => e.stopPropagation()}
              >
              <Show when={surface && canEdit()}>
                <div class="popover-label">Layout</div>
                <div class="popover-list">
                  <button type="button" class="popover-item" onClick={() => insertTextLayout(2, 1)}>
                    <span class="base-view-icon">◫</span>
                    <span class="popover-item-label">2 Columns</span>
                  </button>
                  <button type="button" class="popover-item" onClick={() => insertTextLayout(3, 1)}>
                    <span class="base-view-icon">⫼</span>
                    <span class="popover-item-label">3 Columns</span>
                  </button>
                  <button type="button" class="popover-item" onClick={() => insertTextLayout(2, 2)}>
                    <span class="base-view-icon">▦</span>
                    <span class="popover-item-label">2×2 Text Grid</span>
                  </button>
                </div>
                <div class="popover-divider" />
              </Show>
              <Show when={props.onAddDocCollection}>
                <div class="popover-label">Inline Collection</div>
                <div class="popover-list">
                  <button type="button" class="popover-item" onClick={() => void embedCollection({ viewType: "table" })}>
                    <span class="base-view-icon">⊞</span>
                    <span class="popover-item-label">Table</span>
                  </button>
                  <button type="button" class="popover-item" onClick={() => void embedCollection({ viewType: "board" })}>
                    <span class="base-view-icon">◫</span>
                    <span class="popover-item-label">Board</span>
                  </button>
                  <button
                    type="button"
                    class="popover-item"
                    onClick={() => void embedCollection({ viewType: "calendar" })}
                  >
                    <span class="base-view-icon">◷</span>
                    <span class="popover-item-label">Calendar</span>
                  </button>
                </div>
              </Show>
              <Show when={props.onAddDocPageLink || props.onAddDocNode || props.onCreateSubPage}>
                {(() => {
                  const activeMode = (): "link" | "card" => {
                    if (props.onAddDocPageLink && props.onAddDocNode) return embedInsertMode();
                    return props.onAddDocNode && !props.onAddDocPageLink ? "card" : "link";
                  };
                  return (
                    <>
                      <div class="popover-divider" />
                      <div class="embed-mode-header" style="display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 4px 8px 2px">
                        <div class="popover-label" style="padding: 0">Page / Diagram</div>
                        <Show when={props.onAddDocPageLink && props.onAddDocNode}>
                          <div class="segmented embed-mode-segmented" role="group" aria-label="Page embed style">
                            <button
                              type="button"
                              class={activeMode() === "link" ? "active" : ""}
                              title="Insert a compact page link"
                              onClick={() => setEmbedInsertMode("link")}
                            >
                              Link
                            </button>
                            <button
                              type="button"
                              class={activeMode() === "card" ? "active" : ""}
                              title="Embed an expanded preview card or live diagram"
                              onClick={() => setEmbedInsertMode("card")}
                            >
                              Embed Card
                            </button>
                          </div>
                        </Show>
                      </div>
                      <Show when={props.onCreateSubPage || props.onAddDocPageLink}>
                        <div class="popover-list">
                          <button
                            type="button"
                            class="popover-item"
                            onClick={() =>
                              void (props.onCreateSubPage
                                ? embedNewSubPage("Untitled Page")
                                : embedPage({ title: "New Page" }))
                            }
                          >
                            <span class="base-view-icon">+</span>
                            <span class="popover-item-label">New sub-page</span>
                          </button>
                        </div>
                      </Show>
                      <Show when={props.onAddDocPageLink || props.onAddDocNode}>
                        <input
                          class="input compact"
                          style="margin: 4px 6px 6px; width: calc(100% - 12px)"
                          placeholder={
                            activeMode() === "card"
                              ? "Embed an existing page or diagram…"
                              : "Link an existing page or diagram…"
                          }
                          value={embedPageFilter()}
                          onInput={(e) => setEmbedPageFilter(e.currentTarget.value)}
                        />
                        <div class="popover-list" style="max-height: 170px; overflow-y: auto">
                          <For each={embeddableItems().slice(0, 25)}>
                            {(item) => (
                              <button
                                type="button"
                                class="popover-item"
                                onClick={() =>
                                  void (activeMode() === "card" && props.onAddDocNode
                                    ? embedNode(item)
                                    : embedPage({ containerId: item.id, title: item.title }))
                                }
                              >
                                <span class="base-view-icon">{pageIcon(item)}</span>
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
                              No matching pages
                            </div>
                          </Show>
                        </div>
                      </Show>
                    </>
                  );
                })()}
              </Show>
              <Show when={props.onAddDocButton || props.onAddDocCanvas || props.onAddDocMetric || props.onAddDocQuery || props.onAddDocTasks || props.onAddDocForm}>
                <div class="popover-divider" />
                <div class="popover-label">Blocks &amp; Widgets</div>
                <div class="popover-list">
                  <Show when={props.onAddDocTasks}>
                    <button type="button" class="popover-item" onClick={() => void embedTasks()}>
                      <span class="base-view-icon">☑</span>
                      <span class="popover-item-label">Task rollup</span>
                    </button>
                  </Show>
                  <Show when={props.onAddDocForm}>
                    <button type="button" class="popover-item" onClick={() => void embedForm()}>
                      <span class="base-view-icon">▤</span>
                      <span class="popover-item-label">Inline form</span>
                    </button>
                  </Show>
                  <Show when={props.onAddDocMetric}>
                    <button type="button" class="popover-item" onClick={() => void embedMetric()}>
                      <span class="base-view-icon">Σ</span>
                      <span class="popover-item-label">Summary card</span>
                    </button>
                  </Show>
                  <Show when={props.onAddDocQuery}>
                    <button type="button" class="popover-item" onClick={() => void embedQuery()}>
                      <span class="base-view-icon">⌕</span>
                      <span class="popover-item-label">Saved search widget</span>
                    </button>
                  </Show>
                  <Show when={props.onAddDocButton}>
                    <button type="button" class="popover-item" onClick={() => void embedButton()}>
                      <span class="base-view-icon">▷</span>
                      <span class="popover-item-label">Action button</span>
                    </button>
                  </Show>
                  <Show when={props.onAddDocCanvas}>
                    <button type="button" class="popover-item" onClick={() => void embedCanvas()}>
                      <span class="base-view-icon">◇</span>
                      <span class="popover-item-label">Canvas diagram</span>
                    </button>
                  </Show>
                </div>
              </Show>
              <Show when={props.onAddDocCollection && (props.availableModels?.length ?? 0) > 0}>
                <div class="popover-divider" />
                <div class="popover-label">Linked Model Collection</div>
                <div class="popover-list">
                  <For each={props.availableModels ?? []}>
                    {(m) => (
                      <button
                        type="button"
                        class="popover-item"
                        onClick={() =>
                          void embedCollection({ title: m.name, model: m.name, viewType: "table", scope: "global" })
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
            </Portal>
          </Show>
        </div>
      </Show>
    );
  }

  /** The header's editor mode switch: Live preview, Source, Reading view. */
  function ModeMenu(): JSX.Element {
    let modeBtnEl: HTMLButtonElement | undefined;
    return (
      <>
        <div class="popover-anchor note-mode-anchor">
          <button
            ref={(el) => {
              modeBtnEl = el;
            }}
            type="button"
            class={noteModeMenuOpen() || noteMode() !== "live" ? "ghost-tool active" : "ghost-tool"}
            title="Editor mode (Live preview, Source, Reading view · ⌘E)"
            aria-expanded={noteModeMenuOpen() ? "true" : "false"}
            onClick={(e) => {
              e.stopPropagation();
              setEmbedMenuOpen(false);
              setNoteModeMenuOpen(!noteModeMenuOpen());
            }}
          >
            {noteMode() === "live" ? "Live" : noteMode() === "source" ? "Source" : "Read"}
            <span class="base-caret" aria-hidden="true">
              <IconChevronsUpDown size={12} />
            </span>
          </button>
          <Show when={noteModeMenuOpen()}>
            <Portal>
              <div
                class="base-popover note-mode-popover"
                style={computeAnchoredPopoverStyle(modeBtnEl, {
                  minWidth: 184,
                  maxHeight: 280,
                  align: "right",
                })}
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
            </Portal>
          </Show>
        </div>
      </>
    );
  }

  return {
    owner: loaded.owner,
    lastNode: loaded.last,
    displayBody,
    flush,
    focus,
    selectBlock,
    addChecklistLine,
    appendLine,
    clearText,
    hasProse,
    blockCount: () => docBlockIds().length,
    /** The expanded block's own view, for a text page. */
    renderExpandedBlock: (id: Accessor<number>) => surface?.renderExpandedBlock(id),
    noteMode,
    setNoteMode,
    menusOpen: () => embedMenuOpen() || noteModeMenuOpen() || textMenu() !== null || Boolean(surface?.blockMenu()),
    closeMenus: () => {
      setEmbedMenuOpen(false);
      setNoteModeMenuOpen(false);
      setTextMenu(null);
      surface?.setBlockMenu(null);
    },
    openHistory: () => setHistoryOpen(true),
    canAttach: () => Boolean(props.onUploadFile),
    openAttach: () => attachInputEl?.click(),
    attUploading,
    View,
    Links,
    Overlays,
    EmbedMenu,
    ModeMenu,
  };
}

export type PageBody = ReturnType<typeof createPageBody>;
