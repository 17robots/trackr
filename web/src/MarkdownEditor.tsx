import { defaultKeymap, history, redo as cmRedo, undo as cmUndo } from "@codemirror/commands";
import { Compartment, EditorState, Prec, Transaction } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  keymap,
  placeholder as cmPlaceholder,
} from "@codemirror/view";
import {
  createEffect,
  createMemo,
  createSignal,
  flush as flushSignals,
  For,
  lazy,
  Loading,
  onCleanup,
  onSettled,
  Show,
} from "solid-js";
import { Portal } from "@solidjs/web";
import {
  activeLayoutDrag,
  activeNodeDrag,
  activeProseDrag,
  BLOCK_DRAG_TYPE,
  clearNodeDrag,
  clearProseDrag,
  PROSE_DRAG_TYPE,
  readDraggedNodeIds,
  readDraggedProseLine,
  registerLayoutDropHandler,
  startLayoutPointerDrag,
  type LayoutDragPayload,
} from "./dragTransfer";
import { todayIso } from "./dates";
import { IconGripVertical } from "./Icons";
import { bodyRows, utf8Offset } from "./docEmbeds";
import {
  computeSelectionWrap,
  extractBlockById,
  extractDocumentHeadings,
  formatSmartUrlPaste,
  parseWikilinkRef,
  slugifyHeading,
  toggleCalloutFoldLine,
  toggleMarkdownTaskLine,
} from "./markdownHelpers";
import { getAiBridge } from "./aiBridge";
import { AiPromptPopover, type InlineAiMode } from "./editor/AiPromptPopover";
import { writeClipboardText } from "./clipboardText";
import {
  parseSinglePastedUrl,
  resolveExternalEmbed,
  type ExternalEmbedInfo,
} from "./mediaEmbeds";
import {
  applyInlineColor,
  deleteLineRange,
  duplicateLineRange,
  ensureLineBlockId,
  insertSlashLineAfter,
  turnLineRangeInto,
} from "./editor/commands";
import {
  addPageComment,
  OPEN_INLINE_COMMENT_EVENT,
  PAGE_COMMENTS_PROP_KEY,
  parsePageComments,
  serializePageComments,
  type OpenInlineCommentDetail,
} from "./pageComments";
import {
  createEditorAutocomplete,
  SlashMenu,
  TokenSuggestMenu,
  WikilinkSuggestMenu,
} from "./editor/autocomplete";
import {
  FOCUS_MODE_CHANGE_EVENT,
  loadFocusModeEnabled,
  loadSpellcheckEnabled,
  loadTypewriterScrollEnabled,
  SPELLCHECK_CHANGE_EVENT,
  TYPEWRITER_CHANGE_EVENT,
} from "./workspacePrefs";
import { DocStatsBar } from "./editor/DocStatsBar";
const BacklinksPanel = lazy(() => import("./editor/DocPanels"), { export: "BacklinksPanel" });
const DocOutline = lazy(() => import("./editor/DocPanels"), { export: "DocOutline" });
const OutgoingLinksPanel = lazy(() => import("./editor/DocPanels"), { export: "OutgoingLinksPanel" });
const PageCommentsPanel = lazy(() => import("./editor/DocPanels"), { export: "PageCommentsPanel" });
const ReverseRelationsPanel = lazy(() => import("./editor/DocPanels"), { export: "ReverseRelationsPanel" });
const UnlinkedMentionsPanel = lazy(() => import("./editor/DocPanels"), { export: "UnlinkedMentionsPanel" });
import { createFindReplace, FindReplaceBar } from "./editor/findReplace";
import { isTouchOnlyDevice } from "./app/mobile";
import {
  docRows,
  makeEmbedBlockExtension,
  makeSourceLayoutGuardExtension,
  rowAtLine,
  rowEndingAt,
  rowStartingAt,
} from "./editor/embedBlocks";
import { createEmbedSlots } from "./editor/embedSlots";
import {
  currentTimeFormatted,
  findLinkAtPos,
  findWikilinkAtPos,
  formatAttachmentMarkdown,
} from "./editor/editorHelpers";
import {
  createPersistedFoldExtension,
  foldAll,
  foldedHeadingEndLine,
  foldLess,
  foldMore,
  headingFolding,
  isLineInCodeFence,
  toggleFoldAtCursor,
  unfoldAll,
} from "./editor/headingFold";
import { handleAutoPairKey } from "./editor/autoPairs";
import { convertClipboardHtmlToMarkdown, tsvToMarkdownTable } from "./editor/htmlPaste";
import {
  COLLAB_CRDT_LOCAL_OPS_EVENT,
  COLLAB_CRDT_REMOTE_EVENT,
  COLLAB_CRDT_STATE_REPLY_EVENT,
  COLLAB_CURSORS_EVENT,
  getLocalCollabClientId,
  isCollabActiveForNode,
  remoteCursorsField,
  setRemoteCursorsEffect,
  type CollabCrdtLocalOpsDetail,
  type CollabCrdtRemoteDetail,
  type CollabCrdtStateReplyDetail,
  type CollabCursorsEventDetail,
} from "./editor/collabCursors";
import { type CrdtOp, minimalStringDiff, TextCrdt } from "./editor/textCrdt";
import {
  CURSOR_POS_EVENT,
  EDITOR_COMMAND_EVENT,
  EDITOR_FOLD_EVENT,
  insertTemplateIntoView,
  OPEN_EXTRACT_EVENT,
  type CursorPosDetail,
  type EditorCommandDetail,
  type EditorFoldDetail,
  type OpenExtractDetail,
} from "./editor/editorCommands";
import { planHeadingExtractSafe, planSelectionExtractSafe } from "./editor/noteComposer";
import { createEditorKeymap } from "./editor/keymap";
import type { LivePreviewCallbacks } from "./editor/inlineWidgets";
import { createLivePreviewPlugin } from "./editor/livePreview";
import {
  ImageLightbox,
  ProseBlockMenu,
  SelectionToolbar,
  TouchFormatToolbar,
} from "./editor/Overlays";
const MarkdownPreview = lazy(() => import("./editor/ReadingView"), { export: "MarkdownPreview" });
import { makeRichBlockExtension, refreshRichBlocksEffect } from "./editor/richBlocks";
import { bodyVersion } from "./app/nodeBodyStore";
import type { MarkdownEditorProps, EditorMode } from "./editor/types";
import { ensureVimExCommands, exitVimInsertIfLoaded, getLoadedVim, loadVimRuntime } from "./editor/vim";
import { setActiveVimWriteHandler } from "./editor/vimWrite";
import { canEdit, currentUser } from "./app/access";
import type { HistoryEntry } from "./app/modalState";
import { isSameLogicalNode } from "./app/optimisticNodes";
import { undoHost, undoKeyOf } from "./undoHost";

export type { MarkdownEditorProps, EditorMode } from "./editor/types";

/* ============================================================================
 * Main MarkdownEditor Component (Live Preview + Source + Reading + Backlinks)
 * ============================================================================ */

export function MarkdownEditor(props: MarkdownEditorProps) {
  let hostEl: HTMLDivElement | undefined;
  let cmView: EditorView | undefined;
  let saveTimer: number | undefined;
  let changeTimer: number | undefined;
  let pendingChange = false;
  let pendingChangeNodeId: number | undefined;
  let plainPastePending = false;
  let plainPasteTimer: number | undefined;
  let dirty = false;
  // The page the unsaved edit was made on. A pending save never goes out once the editor
  // shows another page: the parent saves its own draft against the right page instead.
  let dirtyNodeId: number | undefined;
  // Set while the editor text is swapped for a new external value, which is not an edit.
  let applyingExternalValue = false;
  let lastEmittedValue = props.value;
  // Lazily initialized only when another collaborator joins the page's WebSocket room,
  // keeping solo editing zero-overhead and zero-memory.
  let crdtDoc: TextCrdt | null = null;
  let crdtHasEdits = false;
  // Props can't be read once a parent <Show> is gone (teardown, late upload replies).
  const currentNodeId = (): number | undefined | null => {
    try {
      return props.currentNode?.id;
    } catch {
      return null;
    }
  };
  const editingSamePage = () => isSameLogicalNode(currentNodeId(), dirtyNodeId);
  const ON_CHANGE_DEBOUNCE_MS = 150;

  function cancelPendingChange() {
    pendingChange = false;
    if (changeTimer !== undefined) {
      window.clearTimeout(changeTimer);
      changeTimer = undefined;
    }
  }

  function flushPendingChange(): string | null {
    if (changeTimer !== undefined) {
      window.clearTimeout(changeTimer);
      changeTimer = undefined;
    }
    if (!pendingChange || !cmView) {
      pendingChange = false;
      return null;
    }
    const samePage = isSameLogicalNode(currentNodeId(), pendingChangeNodeId);
    pendingChange = false;
    if (!samePage) return null;
    const next = cmView.state.doc.toString();
    lastEmittedValue = next;
    props.onChange(next);
    return next;
  }

  function scheduleChange() {
    pendingChange = true;
    pendingChangeNodeId = currentNodeId() ?? undefined;
    if (changeTimer !== undefined) window.clearTimeout(changeTimer);
    changeTimer = window.setTimeout(() => {
      changeTimer = undefined;
      flushPendingChange();
    }, ON_CHANGE_DEBOUNCE_MS);
  }

  function isDebouncableTypingUpdate(transactions: readonly Transaction[]): boolean {
    let hasDocChange = false;
    for (const tr of transactions) {
      if (!tr.docChanged) continue;
      hasDocChange = true;
      const isTyping =
        tr.isUserEvent("input.type") ||
        tr.isUserEvent("delete.backward") ||
        tr.isUserEvent("delete.forward");
      if (!isTyping) return false;
    }
    return hasDocChange;
  }

  const liveCompartment = new Compartment();
  const embedCompartment = new Compartment();
  const vimCompartment = new Compartment();
  const selectionCompartment = new Compartment();
  const persistedFoldCompartment = new Compartment();
  const persistedFoldExtensionFor = (nodeId: number | null | undefined) =>
    props.foldHeadings && !props.compact && nodeId !== undefined && nodeId !== null
      ? createPersistedFoldExtension(nodeId)
      : [];
  // On touch-only mobile browsers (iOS Safari / Android), CodeMirror's synthetic
  // drawSelection() cursor layer flickers during autocorrect/IME & viewport pan.
  // Letting the OS draw the native hardware-composited caret eliminates flicker
  // unless Vim mode needs its block cursor.
  const selectionExtension = () => (!isTouchOnlyDevice() || props.vimMode ? drawSelection() : []);
  // Read only while the open vault is view only (app/access.ts).
  // Whether an event target sits in one of this editor's own embed slots (or panels).
  // An editor nested in a slot (a row's text cell) is inside the outer editor's slot,
  // and that slot is not its own.
  const inOwnSlot = (target: EventTarget | null, sel = ".cm-embed-slot") => {
    const slot = (target as HTMLElement | null)?.closest?.(sel);
    return !!slot && !!cmView && cmView.dom.contains(slot);
  };
  const readOnlyCompartment = new Compartment();
  const spellcheckCompartment = new Compartment();
  const placeholderCompartment = new Compartment();
  const resolvedPlaceholder = () =>
    props.placeholder !== undefined
      ? props.placeholder
      : "Start writing... Type / for commands, [[ to link a page, # for headings, - [ ] for tasks";
  const spellcheckExtension = (enabled: boolean) =>
    EditorView.contentAttributes.of({
      spellcheck: enabled ? "true" : "false",
      autocorrect: enabled ? "on" : "off",
      autocapitalize: enabled ? "sentences" : "off",
    });
  const readOnlyExtension = () =>
    canEdit() && !props.locked
      ? []
      : [EditorState.readOnly.of(true), EditorView.editable.of(false)];
  const [vimStatus, setVimStatus] = createSignal<string>("NORMAL");
  const [selectionText, setSelectionText] = createSignal("");
  const [editorFocused, setEditorFocused] = createSignal(false);
  const [typewriterOn, setTypewriterOn] = createSignal(loadTypewriterScrollEnabled());
  const [focusModeOn, setFocusModeOn] = createSignal(loadFocusModeEnabled());
  let focusBlurTimer: number | undefined;
  let popupBlurTimer: number | undefined;
  let focusAcRaf = 0;
  let cursorPosRaf = 0;
  let pendingVimOverride: string | undefined;
  const isEditorFocused = (v: EditorView) =>
    v.hasFocus ||
    (typeof document !== "undefined" &&
      document.activeElement !== null &&
      (v.contentDOM === document.activeElement || v.dom.contains(document.activeElement)));
  const scheduleCursorPosEmit = (view: EditorView | undefined = cmView, vimOverride?: string) => {
    if (!view || typeof window === "undefined") return;
    if (props.compact && !isEditorFocused(view)) return;
    if (vimOverride !== undefined) pendingVimOverride = vimOverride;
    if (cursorPosRaf) return;
    cursorPosRaf = window.requestAnimationFrame(() => {
      cursorPosRaf = 0;
      const override = pendingVimOverride;
      pendingVimOverride = undefined;
      const v = cmView;
      if (!v) return;
      if (props.compact && !isEditorFocused(v)) return;
      const sel = v.state.selection.main;
      const head = sel.head;
      const ln = v.state.doc.lineAt(head);
      const col = head - ln.from + 1;
      const resolvedVim = props.vimMode ? (override ?? readLiveVimMode(v)) : null;
      window.dispatchEvent(
        new CustomEvent<CursorPosDetail>(CURSOR_POS_EVENT, {
          detail: {
            line: ln.number,
            col,
            pos: head,
            anchor: sel.anchor,
            nodeId: currentNodeId() ?? null,
            vimMode: resolvedVim,
          },
        }),
      );
      if (props.vimMode && resolvedVim && props.onVimStatusChange) {
        props.onVimStatusChange({ mode: resolvedVim, line: ln.number, col });
      }
    });
  };
  const cancelPopupBlur = () => {
    if (popupBlurTimer !== undefined) {
      window.clearTimeout(popupBlurTimer);
      popupBlurTimer = undefined;
    }
  };
  const setFocusedDebounced = (focused: boolean) => {
    if (focusBlurTimer !== undefined) {
      window.clearTimeout(focusBlurTimer);
      focusBlurTimer = undefined;
    }
    if (focused) {
      setEditorFocused(true);
    } else {
      focusBlurTimer = window.setTimeout(() => {
        focusBlurTimer = undefined;
        if (!cmView?.hasFocus) setEditorFocused(false);
      }, 120);
    }
  };
  onCleanup(() => {
    if (focusBlurTimer !== undefined) window.clearTimeout(focusBlurTimer);
    cancelPopupBlur();
    if (focusAcRaf) window.cancelAnimationFrame(focusAcRaf);
    if (cursorPosRaf) window.cancelAnimationFrame(cursorPosRaf);
  });

  // In-page Find & Replace bar state (Ctrl+F / Ctrl+H)
  const find = createFindReplace(props, () => cmView);

  function isVimNormalLive(view: EditorView | undefined = cmView): boolean {
    if (!props.vimMode) return false;
    const runtime = getLoadedVim();
    // While the async Vim runtime is still loading, treat the editor as NORMAL
    // so Vim motions can never leak literal letters into the document.
    if (!runtime || !view) return true;
    const cm = runtime.getCM(view);
    const v = cm?.state?.vim as
      | { insertMode?: boolean; mode?: string }
      | undefined;
    if (!v) return true;
    return !v.insertMode && v.mode !== "replace";
  }

  function readLiveVimMode(view: EditorView | undefined): string {
    if (!view) return vimStatus();
    const runtime = getLoadedVim();
    if (!runtime) return vimStatus();
    const cm = runtime.getCM(view);
    const v = cm?.state?.vim as
      | {
          insertMode?: boolean;
          visualMode?: boolean;
          visualLine?: boolean;
          visualBlock?: boolean;
          mode?: string;
        }
      | undefined;
    if (!v) return vimStatus();
    if (v.mode === "replace") return "REPLACE";
    if (v.insertMode) return "INSERT";
    if (v.visualMode) return v.visualLine ? "V-LINE" : v.visualBlock ? "V-BLOCK" : "VISUAL";
    return "NORMAL";
  }

  function emitVimStatus(mode?: string) {
    const resolved = mode ?? readLiveVimMode(cmView);
    if (resolved !== vimStatus()) setVimStatus(resolved);
    scheduleCursorPosEmit(cmView, resolved);
  }

  let vimModeCm: { off?: (ev: string, fn: (ev: { mode?: string; subMode?: string }) => void) => void } | null = null;
  let vimModeHandler: ((ev: { mode?: string; subMode?: string }) => void) | null = null;

  function detachVimModeListener() {
    if (vimModeCm && vimModeHandler && typeof vimModeCm.off === "function") {
      vimModeCm.off("vim-mode-change", vimModeHandler);
    }
    vimModeCm = null;
    vimModeHandler = null;
  }

  function attachVimModeListener(view: EditorView) {
    detachVimModeListener();
    const runtime = getLoadedVim();
    if (!runtime) return;
    const cm = runtime.getCM(view);
    if (!cm) return;
    const handler = (ev: { mode?: string; subMode?: string }) => {
      const m = (ev.mode ?? "normal").toLowerCase();
      const sub = (ev.subMode ?? "").toLowerCase();
      let nextMode = "NORMAL";
      if (m === "insert") nextMode = "INSERT";
      else if (m === "replace") nextMode = "REPLACE";
      else if (m === "visual") {
        nextMode = sub === "linewise" ? "V-LINE" : sub === "blockwise" ? "V-BLOCK" : "VISUAL";
      }
      setVimStatus(nextMode);
      emitVimStatus(nextMode);
    };
    cm.on("vim-mode-change", handler);
    vimModeCm = cm as typeof vimModeCm;
    vimModeHandler = handler;
  }

  function applyLoadedVimExtension(view: EditorView) {
    const runtime = getLoadedVim();
    if (!runtime || !props.vimMode) return;
    ensureVimExCommands(runtime);
    view.dispatch({
      effects: vimCompartment.reconfigure(Prec.high(runtime.vim({ status: false }))),
    });
    setVimStatus("NORMAL");
    emitVimStatus("NORMAL");
    attachVimModeListener(view);
  }

  function syncVimExtension() {
    const view = cmView;
    if (!view) return;
    if (!props.vimMode) {
      detachVimModeListener();
      view.dispatch({ effects: vimCompartment.reconfigure([]) });
      setVimStatus("NORMAL");
      return;
    }
    if (getLoadedVim()) {
      applyLoadedVimExtension(view);
      return;
    }
    void loadVimRuntime().then(() => {
      if (cmView === view && props.vimMode) applyLoadedVimExtension(view);
    });
  }

  // Persistent DOM mount containers for inline embedded Collections & Containers inside CodeMirror
  const embeds = createEmbedSlots(props, () => cmView);
  const {
    embedMounts,
    setEmbedMounts,
    getOrCreateEmbedHost,
    syncEmbedMounts,
    clearEmbedDomCache,
    enterEmbedSlot,
    focusAroundEmbed,
    focusAtBottomOfEditor,
  } = embeds;

  type EditorDropHint =
    | { kind: "line"; y: number }
    | { kind: "tail" }
    | { kind: "side"; side: "left" | "right"; top: number; height: number };
  const [lightbox, setLightbox] = createSignal<{ src: string; alt: string } | null>(null);
  const [dropActive, setDropActive] = createSignal(false);
  const [blockDropHint, setBlockDropHint] = createSignal<EditorDropHint | null>(null);
  const [hoveredProse, setHoveredProse] = createSignal<{
    line: number;
    top: number;
    isHeading: boolean;
    label: string;
  } | null>(null);
  let tailPadEl: HTMLDivElement | undefined;
  const [uploadingCount, setUploadingCount] = createSignal(0);
  const [fileInputAccept, setFileInputAccept] = createSignal<string>("*/*");
  let fileInputEl: HTMLInputElement | undefined;
  let pendingUploadRange: { from: number; to: number } | null = null;

  async function uploadAndInsertFiles(
    files: File[],
    view: EditorView | undefined,
    replaceRange?: { from: number; to: number },
  ) {
    if (!props.onUploadFile || !view || files.length === 0) return;
    const uploadNodeId = props.currentNode?.id;
    // Read now: once the upload ends this editor may be gone and its props unreadable.
    const finishElsewhere = props.onFinishUploadInNode;
    const baseFrom = replaceRange ? replaceRange.from : view.state.selection.main.from;
    const baseTo = replaceRange ? replaceRange.to : view.state.selection.main.to;
    const placeholder =
      files.length === 1
        ? `*(uploading ${files[0].name || "file"}…)*`
        : `*(uploading ${files.length} files…)*`;

    view.dispatch({
      changes: { from: baseFrom, to: baseTo, insert: placeholder },
      selection: { anchor: baseFrom + placeholder.length },
    });

    setUploadingCount((c) => c + files.length);
    const insertedSnippets: string[] = [];
    try {
      for (const f of files) {
        try {
          const att = await props.onUploadFile(f);
          if (att) {
            insertedSnippets.push(formatAttachmentMarkdown(att));
          }
        } catch {
          // error is surfaced by parent toast
        }
      }
    } finally {
      setUploadingCount((c) => Math.max(0, c - files.length));
    }

    const replacement = insertedSnippets.join("\n");
    // The page may have changed (or the editor closed) while the upload ran: finish it in
    // the page it started on, not in whatever the editor shows now.
    if (!cmView || currentNodeId() !== uploadNodeId) {
      if (uploadNodeId !== undefined) {
        finishElsewhere?.(uploadNodeId, placeholder, replacement);
      }
      return;
    }
    const docText = cmView.state.doc.toString();
    const phIdx = docText.indexOf(placeholder);
    if (phIdx >= 0) {
      cmView.dispatch({
        changes: { from: phIdx, to: phIdx + placeholder.length, insert: replacement },
        selection: { anchor: phIdx + replacement.length },
      });
    } else if (replacement) {
      const pos = cmView.state.selection.main.head;
      cmView.dispatch({
        changes: { from: pos, to: pos, insert: replacement },
        selection: { anchor: pos + replacement.length },
      });
    }
    const nextDoc = cmView.state.doc.toString();
    cancelPendingChange();
    lastEmittedValue = nextDoc;
    props.onChange(nextDoc);
    dirty = false;
    props.onSave(nextDoc);
    cmView.focus();
  }

  function triggerFileUploadPicker(accept: string, range?: { from: number; to: number }) {
    if (!props.onUploadFile || !fileInputEl) return;
    pendingUploadRange = range ?? null;
    setFileInputAccept(accept);
    fileInputEl.value = "";
    fileInputEl.click();
  }

  const [pasteEmbedOffer, setPasteEmbedOffer] = createSignal<{
    url: string;
    from: number;
    to: number;
    left: number;
    top: number;
    embedInfo: ExternalEmbedInfo | null;
  } | null>(null);
  let pasteOfferTimer: number | undefined;
  const clearPasteOffer = () => {
    if (pasteOfferTimer !== undefined) {
      window.clearTimeout(pasteOfferTimer);
      pasteOfferTimer = undefined;
    }
    setPasteEmbedOffer(null);
  };
  const applyPasteOffer = (kind: "embed" | "bookmark") => {
    const offer = pasteEmbedOffer();
    clearPasteOffer();
    if (!offer || !cmView) return;
    const doc = cmView.state.doc;
    if (offer.from < 0 || offer.to > doc.length) return;
    const curSlice = doc.sliceString(offer.from, offer.to);
    if (curSlice !== offer.url) return;
    const tag = kind === "embed" ? "embed" : "bookmark";
    const line = doc.lineAt(offer.from);
    const hasFollowingLine = line.number < doc.lines;
    const insert = `![${tag}](${offer.url})${hasFollowingLine ? "" : "\n"}`;
    const nextAnchor = hasFollowingLine
      ? doc.line(line.number + 1).from + (insert.length - offer.url.length)
      : offer.from + insert.length;
    cmView.dispatch({
      changes: { from: offer.from, to: offer.to, insert },
      selection: { anchor: Math.min(nextAnchor, doc.length - offer.url.length + insert.length) },
    });
    cmView.focus();
  };
  onCleanup(clearPasteOffer);

  const [aiBarOpen, setAiBarOpen] = createSignal(false);
  const [aiBarMode, setAiBarMode] = createSignal<InlineAiMode>("");
  const [aiRange, setAiRange] = createSignal<{ from: number; to: number }>({ from: 0, to: 0 });
  const [aiSelectedText, setAiSelectedText] = createSignal("");
  const [aiSurroundingCtx, setAiSurroundingCtx] = createSignal("");

  function openInlineAi(initialMode: InlineAiMode = "") {
    const view = cmView;
    if (view) {
      const sel = view.state.selection.main;
      setAiRange({ from: sel.from, to: sel.to });
      setAiSelectedText(sel.empty ? "" : view.state.sliceDoc(sel.from, sel.to));
      const docText = view.state.doc.toString();
      const ctxStart = Math.max(0, sel.from - 2400);
      const ctxEnd = Math.min(docText.length, sel.to + 800);
      setAiSurroundingCtx(docText.slice(ctxStart, ctxEnd));
    } else {
      setAiRange({ from: 0, to: 0 });
      setAiSelectedText("");
      setAiSurroundingCtx((props.value || "").slice(0, 3000));
    }
    setAiBarMode(initialMode);
    setAiBarOpen(true);
  }

  function insertAiResult(text: string, replaceSelection: boolean) {
    const view = cmView;
    if (!view || !text.trim()) return;
    const docLen = view.state.doc.length;
    const r = aiRange();
    const from = Math.min(r.from, docLen);
    const to = Math.min(r.to, docLen);
    if (replaceSelection && to > from) {
      view.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length },
      });
    } else {
      const insertAt = Math.max(from, to);
      const needsPrefix = insertAt > 0 && view.state.sliceDoc(insertAt - 1, insertAt) !== "\n";
      const payload = needsPrefix ? `\n\n${text}\n` : `${text}\n`;
      view.dispatch({
        changes: { from: insertAt, to: insertAt, insert: payload },
        selection: { anchor: insertAt + payload.length },
      });
    }
    view.focus();
  }

  // Floating `[[wikilink]]` autocomplete, `/` slash menu and selection toolbar state
  const ac = createEditorAutocomplete(props, () => cmView, {
    triggerFileUploadPicker,
    openAiBar: (initialMode) => openInlineAi(initialMode),
  });
  const {
    wikiSuggest,
    setWikiSuggest,
    slashSuggest,
    setSlashSuggest,
    tokenSuggest,
    setTokenSuggest,
    selectionBar,
    setSelectionBar,
    detectAutocompleteInView,
  } = ac;

  function scheduleSave(docText?: string) {
    dirty = true;
    dirtyNodeId = currentNodeId() ?? undefined;
    if (saveTimer !== undefined) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = undefined;
      if (dirty) {
        dirty = false;
        if (editingSamePage()) {
          const text = cmView ? cmView.state.doc.toString() : docText;
          if (text !== undefined) {
            if (pendingChange && isSameLogicalNode(currentNodeId(), pendingChangeNodeId)) {
              cancelPendingChange();
              lastEmittedValue = text;
              props.onChange(text);
            }
            props.onSave(text);
          }
        }
      }
    }, 600);
  }

  function isBlockDrag(e: DragEvent): boolean {
    return !!props.onDropBlockAtLine && !!e.dataTransfer?.types.includes(BLOCK_DRAG_TYPE);
  }

  function isProseDrag(e: DragEvent): boolean {
    return (
      !!props.onDropProseAtLine &&
      (activeProseDrag() !== null || !!e.dataTransfer?.types.includes(PROSE_DRAG_TYPE))
    );
  }

  function computeEditorDropTargetAt(
    clientX: number,
    clientY: number,
    view: EditorView,
    dragSrcLine?: number | null,
    dragSrcEndLine?: number | null,
  ) {
    const hostRect = hostEl?.getBoundingClientRect();
    const sampleX = hostRect
      ? Math.max(hostRect.left + 8, Math.min(clientX, hostRect.right - 8))
      : clientX;
    const pos = view.posAtCoords({ x: sampleX, y: clientY }, false);
    const line = view.state.doc.lineAt(pos);
    const box = view.lineBlockAt(pos);
    const line0 = line.number - 1;
    const srcStart = dragSrcLine ?? -1;
    const srcEnd = dragSrcEndLine ?? srcStart;
    const insideDraggedRange = srcStart >= 0 && line0 >= srcStart && line0 <= srcEnd;
    const isProseLine =
      line.text.trim().length > 0 &&
      !insideDraggedRange &&
      rowAtLine(docRows(view.state.doc, props.embedBlockIds ?? []), line.number) === null;
    if (hostRect && isProseLine) {
      const relX = (clientX - hostRect.left) / Math.max(1, hostRect.width);
      if (relX < 0.26 || relX > 0.74) {
        const foldedEnd = foldedHeadingEndLine(view.state, line.number) ?? undefined;
        return {
          kind: "side" as const,
          side: (relX < 0.26 ? "left" : "right") as "left" | "right",
          line0,
          targetEndLine: foldedEnd,
          top: Math.max(0, Math.round(view.documentTop + box.top - hostRect.top)),
          height: Math.max(24, Math.round(box.height)),
        };
      }
    }
    const lowerHalf = clientY - view.documentTop > box.top + box.height / 2;
    const hostTop = hostRect?.top ?? 0;
    const y = Math.max(0, Math.round(view.documentTop + (lowerHalf ? box.bottom : box.top) - hostTop));
    return {
      kind: "line" as const,
      y,
      insertLine: lowerHalf ? line.number : line.number - 1,
      lowerHalf,
    };
  }

  function computeEditorDropTarget(e: DragEvent, view: EditorView) {
    return computeEditorDropTargetAt(e.clientX, e.clientY, view, activeProseDrag());
  }

  function pointInProseGutterZone(clientX: number, clientY: number): boolean {
    if (!hostEl) return false;
    const r = hostEl.getBoundingClientRect();
    return (
      clientX >= r.left - 62 &&
      clientX <= r.right &&
      clientY >= r.top - 4 &&
      clientY <= r.bottom + 4
    );
  }

  let hoverRafId = 0;
  let pendingHoverEvent: MouseEvent | null = null;

  function scheduleHoveredProse(e: MouseEvent) {
    pendingHoverEvent = e;
    if (hoverRafId) return;
    hoverRafId = requestAnimationFrame(() => {
      hoverRafId = 0;
      const ev = pendingHoverEvent;
      pendingHoverEvent = null;
      if (ev) updateHoveredProse(ev);
    });
  }

  onCleanup(() => {
    if (hoverRafId) {
      cancelAnimationFrame(hoverRafId);
      hoverRafId = 0;
    }
    pendingHoverEvent = null;
  });

  function updateHoveredProse(e: MouseEvent) {
    if (!canEdit() || props.mode !== "live" || props.compact || !props.onDropProseAtLine || !cmView || !hostEl) {
      if (hoveredProse() !== null) setHoveredProse(null);
      return;
    }
    if (activeProseDrag() !== null || activeLayoutDrag() !== null) return;
    const t = e.target as HTMLElement | null;
    if (t?.closest(".prose-gutter-controls, .prose-gutter-grip")) return;
    if (t?.closest(".cm-embed-slot")) {
      if (hoveredProse() !== null) setHoveredProse(null);
      return;
    }
    const hostRect = hostEl.getBoundingClientRect();
    const sampleX = Math.max(hostRect.left + 8, Math.min(e.clientX, hostRect.right - 8));
    const pos = cmView.posAtCoords({ x: sampleX, y: e.clientY }, false);
    const line = cmView.state.doc.lineAt(pos);
    if (
      line.text.trim().length === 0 ||
      rowAtLine(docRows(cmView.state.doc, props.embedBlockIds ?? []), line.number) !== null
    ) {
      if (hoveredProse() !== null) setHoveredProse(null);
      return;
    }
    const box = cmView.lineBlockAt(pos);
    const top = Math.max(
      0,
      Math.round(cmView.documentTop + box.top - hostRect.top + Math.min(10, Math.max(0, (box.height - 26) / 2))),
    );
    const isHeading = Boolean(props.foldHeadings && /^#{1,6}\s/.test(line.text));
    const label = line.text.trim();
    const prev = hoveredProse();
    if (
      !prev ||
      prev.line !== line.number - 1 ||
      prev.top !== top ||
      prev.isHeading !== isHeading ||
      prev.label !== label
    ) {
      setHoveredProse({ line: line.number - 1, top, isHeading, label });
    }
  }

  createEffect(
    () => hoveredProse() !== null,
    (active) => {
      if (!active) return;
      let winMoveRaf = 0;
      let lastX = 0;
      let lastY = 0;
      const onWinMove = (ev: MouseEvent) => {
        if (activeLayoutDrag() !== null || activeProseDrag() !== null) return;
        // Pointer inside hostEl (including .prose-gutter-controls) is always inside the gutter zone.
        if (hostEl && ev.target instanceof Node && hostEl.contains(ev.target)) {
          if (winMoveRaf) {
            cancelAnimationFrame(winMoveRaf);
            winMoveRaf = 0;
          }
          return;
        }
        lastX = ev.clientX;
        lastY = ev.clientY;
        if (winMoveRaf) return;
        winMoveRaf = requestAnimationFrame(() => {
          winMoveRaf = 0;
          if (activeLayoutDrag() !== null || activeProseDrag() !== null) return;
          if (!pointInProseGutterZone(lastX, lastY)) {
            setHoveredProse(null);
          }
        });
      };
      window.addEventListener("mousemove", onWinMove, { passive: true });
      return () => {
        window.removeEventListener("mousemove", onWinMove);
        if (winMoveRaf) {
          cancelAnimationFrame(winMoveRaf);
          winMoveRaf = 0;
        }
      };
    },
  );

  // Undo: the app's one undo order (undoHost.ts). Each undo step CodeMirror's
  // history makes here is an entry on the app's stack, pushed as it starts and
  // grown while typing joins it; CodeMirror joins typing into a step only
  // while that step is still the app's newest change. An entry is taken back
  // here by CodeMirror's own undo while this editor still shows that text
  // (so the cursor and text come back exactly, past changes made outside
  // it); else in the page's text (undoTarget).
  const historyCompartment = new Compartment();
  // Compact patch-based fallback per undo step (stores only `{ from, to, insert, deleted }`
  // deltas instead of cloning full before/after document strings on every keystroke).
  interface TextPatch {
    from: number;
    to: number;
    insert: string;
    deleted: string;
  }
  interface UndoPatchStep {
    pageId: number;
    bodyFor: (doc: string) => string;
    txPatches: TextPatch[][];
    session: UndoPatchSession;
    index: number;
  }
  interface UndoPatchSession {
    steps: UndoPatchStep[];
    cursor: number;
    anchorText: string | null;
    anchorCursor: number;
  }
  const createUndoPatchSession = (): UndoPatchSession => ({
    steps: [],
    cursor: 0,
    anchorText: null,
    anchorCursor: 0,
  });
  const applyTxForward = (text: string, patches: readonly TextPatch[]): string => {
    let out = text;
    // Patches from iterChanges are in ascending `from` order; apply right-to-left so offsets stay valid.
    for (let i = patches.length - 1; i >= 0; i--) {
      const p = patches[i];
      out = out.slice(0, p.from) + p.insert + out.slice(p.to);
    }
    return out;
  };
  const applyTxBackward = (text: string, patches: readonly TextPatch[]): string => {
    // Forward shifts each subsequent patch's start by the cumulative delta of earlier patches.
    let delta = 0;
    const mapped: Array<{ from: number; to: number; deleted: string }> = [];
    for (let i = 0; i < patches.length; i++) {
      const p = patches[i];
      const afterFrom = p.from + delta;
      const afterTo = afterFrom + p.insert.length;
      mapped.push({ from: afterFrom, to: afterTo, deleted: p.deleted });
      delta += p.insert.length - (p.to - p.from);
    }
    let out = text;
    for (let i = mapped.length - 1; i >= 0; i--) {
      const m = mapped[i];
      out = out.slice(0, m.from) + m.deleted + out.slice(m.to);
    }
    return out;
  };
  const applyStepForward = (text: string, step: UndoPatchStep): string => {
    let cur = text;
    for (let i = 0; i < step.txPatches.length; i++) {
      cur = applyTxForward(cur, step.txPatches[i]);
    }
    return cur;
  };
  const applyStepBackward = (text: string, step: UndoPatchStep): string => {
    let cur = text;
    for (let i = step.txPatches.length - 1; i >= 0; i--) {
      cur = applyTxBackward(cur, step.txPatches[i]);
    }
    return cur;
  };
  const extractTxPatches = (tr: Transaction): TextPatch[] => {
    const patches: TextPatch[] = [];
    tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      patches.push({
        from: fromA,
        to: toA,
        insert: inserted.toString(),
        deleted: tr.startState.doc.sliceString(fromA, toA),
      });
    });
    return patches;
  };
  const reconstructStepDocs = (step: UndoPatchStep): { before: string; after: string } | null => {
    const s = step.session;
    const baseText = s.anchorText ?? (cmView ? cmView.state.doc.toString() : null);
    if (baseText === null) return null;
    let cur = baseText;
    let curIdx = s.anchorText !== null ? s.anchorCursor : s.cursor;
    while (curIdx > step.index) {
      curIdx -= 1;
      cur = applyStepBackward(cur, s.steps[curIdx]);
    }
    while (curIdx < step.index) {
      cur = applyStepForward(cur, s.steps[curIdx]);
      curIdx += 1;
    }
    const before = cur;
    const after = applyStepForward(before, step);
    return { before, after };
  };

  let patchSession = createUndoPatchSession();
  const finalizePatchSession = (view: EditorView | undefined, snapshotText?: string) => {
    if (patchSession.steps.length > 0 && patchSession.anchorText === null) {
      patchSession.anchorText = snapshotText ?? (view ? view.state.doc.toString() : null);
      patchSession.anchorCursor = patchSession.cursor;
    }
    patchSession = createUndoPatchSession();
  };
  const stepFallback = new WeakMap<HistoryEntry, UndoPatchStep>();
  // Bumped when the editor starts showing another page or goes: steps from
  // before are no longer this editor's to take back.
  let undoSession = 0;
  let lastStep: HistoryEntry | null = null;
  // The transaction CodeMirror just joined into the step before it.
  let joinedTr: Transaction | null = null;
  const historyExtension = () =>
    history({
      joinToEvent: (tr, adjacent) => {
        const host = undoHost();
        const join = adjacent && (!host || (lastStep !== null && host.isNewest(lastStep)));
        if (join) joinedTr = tr;
        return join;
      },
    });

  /** Ends this editor's undo steps: CodeMirror's history starts afresh. */
  function resetUndoSession(view: EditorView | undefined) {
    finalizePatchSession(view);
    undoSession += 1;
    lastStep = null;
    if (!view) return;
    view.dispatch({ effects: historyCompartment.reconfigure([]) });
    view.dispatch({ effects: historyCompartment.reconfigure(historyExtension()) });
  }

  /** The new text steps of an update go on the app's stack; typing that CodeMirror joined grows the last one. */
  function recordTextSteps(view: EditorView, transactions: readonly Transaction[]) {
    const host = undoHost();
    if (!host) return;
    const target = props.undoTarget;
    for (const tr of transactions) {
      if (!tr.docChanged || tr.isUserEvent("undo") || tr.isUserEvent("redo")) continue;
      if (tr.annotation(Transaction.addToHistory) === false) {
        // Non-history external change shifts offsets; snapshot prior chain once and start a fresh chain.
        if (patchSession.steps.length > 0) {
          finalizePatchSession(view, tr.startState.doc.toString());
        }
        continue;
      }
      const txPatches = target ? extractTxPatches(tr) : [];
      // CodeMirror joins a composition's later parts without asking (exactly "input.type.compose").
      const joined = lastStep !== null &&
        (tr === joinedTr || (tr.annotation(Transaction.userEvent) === "input.type.compose" && host.isNewest(lastStep)));
      if (joined && lastStep) {
        const fb = stepFallback.get(lastStep);
        if (fb && txPatches.length > 0) fb.txPatches.push(txPatches);
        continue;
      }
      const session = undoSession;
      const alive = () => cmView === view && undoSession === session;
      const curPatchSession = patchSession;
      const entry: HistoryEntry = {
        label: target?.label ?? "Edit text",
        undo: async () => {
          if (alive()) {
            cmUndo(view);
            if (curPatchSession === patchSession && patchSession.cursor > 0) {
              patchSession.cursor -= 1;
            }
            settleVimAfterStep(view);
            // The page's own fix of the text (rows put at the end for a row
            // line an edit took, dropped again) lands before it is saved.
            flushSignals();
            flushSave();
            return;
          }
          const fb = stepFallback.get(entry);
          const docs = fb ? reconstructStepDocs(fb) : null;
          if (fb && docs) await host.restoreText(fb.pageId, fb.bodyFor(docs.after), fb.bodyFor(docs.before));
        },
        redo: async () => {
          if (alive()) {
            cmRedo(view);
            if (curPatchSession === patchSession && patchSession.cursor < patchSession.steps.length) {
              patchSession.cursor += 1;
            }
            settleVimAfterStep(view);
            // The page's own fix of the text (rows put at the end for a row
            // line an edit took, dropped again) lands before it is saved.
            flushSignals();
            flushSave();
            return;
          }
          const fb = stepFallback.get(entry);
          const docs = fb ? reconstructStepDocs(fb) : null;
          if (fb && docs) await host.restoreText(fb.pageId, fb.bodyFor(docs.before), fb.bodyFor(docs.after));
        },
      };
      if (target) {
        if (curPatchSession.cursor < curPatchSession.steps.length) {
          curPatchSession.steps.length = curPatchSession.cursor;
        }
        const step: UndoPatchStep = {
          pageId: target.pageId,
          bodyFor: target.bodyFor,
          txPatches: [txPatches],
          session: curPatchSession,
          index: curPatchSession.steps.length,
        };
        curPatchSession.steps.push(step);
        curPatchSession.cursor = curPatchSession.steps.length;
        stepFallback.set(entry, step);
      }
      lastStep = entry;
      host.push(entry);
    }
    joinedTr = null;
  }

  /**
   * After an undo or redo in Vim: the cursor at the change, no selection (as
   * Vim's own u), so a selection the step restored doesn't leave Visual mode on.
   */
  function settleVimAfterStep(view: EditorView) {
    if (!props.vimMode) return;
    const sel = view.state.selection.main;
    if (!sel.empty) view.dispatch({ selection: { anchor: sel.from } });
    const runtime = getLoadedVim();
    if (!runtime) return;
    const cm = runtime.getCM(view);
    if (cm?.state?.vim?.visualMode) {
      runtime.Vim.exitVisualMode(cm as Parameters<typeof runtime.Vim.exitVisualMode>[0], false);
    }
  }

  /** The undo keys in the text: the app's undo and redo, not CodeMirror's own. */
  function takeUndoKeys(view: EditorView): boolean {
    const host = undoHost();
    if (!host) return false;
    // Text typed and not saved yet goes in first, so the undo starts from it.
    if (view.hasFocus) flushSave();
    return true;
  }

  function flushSave() {
    if (saveTimer !== undefined) {
      window.clearTimeout(saveTimer);
      saveTimer = undefined;
    }
    const hadPending = pendingChange;
    const pendingSame = hadPending && isSameLogicalNode(currentNodeId(), pendingChangeNodeId);
    cancelPendingChange();
    if (!cmView) return;
    if ((pendingSame || (dirty && editingSamePage()))) {
      const text = cmView.state.doc.toString();
      if (pendingSame) {
        lastEmittedValue = text;
        props.onChange(text);
      }
      if (dirty) {
        dirty = false;
        if (editingSamePage()) props.onSave(text);
      }
    } else if (dirty) {
      dirty = false;
    }
  }

  let wrapEl: HTMLDivElement | undefined;
  const [headingsSource, setHeadingsSource] = createSignal(props.value);
  let headingsDebounceTimer: number | undefined;
  let lastHeadingsNodeId: number | null | undefined = currentNodeId();
  createEffect(
    () => ({ val: props.value, nodeId: currentNodeId(), mode: props.mode }),
    ({ val, nodeId, mode }) => {
      if (headingsDebounceTimer !== undefined) {
        window.clearTimeout(headingsDebounceTimer);
        headingsDebounceTimer = undefined;
      }
      if (!isSameLogicalNode(nodeId, lastHeadingsNodeId) || mode === "preview") {
        lastHeadingsNodeId = nodeId;
        setHeadingsSource(val);
        return;
      }
      headingsDebounceTimer = window.setTimeout(() => {
        headingsDebounceTimer = undefined;
        setHeadingsSource(val);
      }, 200);
    },
  );
  onCleanup(() => {
    if (headingsDebounceTimer !== undefined) {
      window.clearTimeout(headingsDebounceTimer);
      headingsDebounceTimer = undefined;
    }
  });
  const docHeadings = createMemo(() => extractDocumentHeadings(headingsSource()));

  function jumpToHeading(headingQuery: string, exactLineIdx?: number) {
    const trimmedQuery = headingQuery.trim();
    // Support `^block-id` jumps (e.g. `[[#^abc123]]` or `[[Page#^abc123]]`)
    if (trimmedQuery.startsWith("^") && trimmedQuery.length > 1) {
      const blk = extractBlockById(props.value, trimmedQuery.slice(1));
      if (blk && cmView && props.mode !== "preview") {
        exitVimInsertIfLoaded(cmView);
        const lineNum = Math.max(1, Math.min(cmView.state.doc.lines, blk.startLine + 1));
        const line = cmView.state.doc.line(lineNum);
        cmView.dispatch({
          selection: { anchor: line.from },
          effects: EditorView.scrollIntoView(line.from, { y: "center" }),
        });
        cmView.focus();
      }
      return;
    }

    const wantSlug = slugifyHeading(headingQuery);
    const wantLow = trimmedQuery.toLowerCase();
    const match =
      exactLineIdx !== undefined
        ? { lineIdx: exactLineIdx, slug: wantSlug }
        : extractDocumentHeadings(props.value).find(
            (h) => h.slug === wantSlug || h.text.trim().toLowerCase() === wantLow,
          );
    if (!match) return;

    if (props.mode === "preview") {
      const target = wrapEl?.querySelector(
        `[data-heading-slug="${CSS.escape(match.slug)}"]`,
      );
      if (target instanceof HTMLElement) {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      return;
    }

    if (cmView) {
      exitVimInsertIfLoaded(cmView);
      const lineNum = Math.max(1, Math.min(cmView.state.doc.lines, match.lineIdx + 1));
      const line = cmView.state.doc.line(lineNum);
      cmView.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: 48 }),
      });
      cmView.focus();
    }
  }

  const [blockMenu, setBlockMenu] = createSignal<{
    left: number;
    top: number;
    startLine: number;
    endLine: number;
  } | null>(null);
  const [copiedGutterLine, setCopiedGutterLine] = createSignal<number | null>(null);
  let gutterCopyTimer: number | undefined;

  const copyGutterBlockLink = (srcLine: number) => {
    if (!cmView) return;
    const blockId = ensureLineBlockId(cmView, srcLine);
    const title = props.currentNode?.title ?? "";
    const ref = title ? `[[${title}#^${blockId}]]` : `[[#^${blockId}]]`;
    void writeClipboardText(ref);
    setCopiedGutterLine(srcLine);
    if (gutterCopyTimer !== undefined) window.clearTimeout(gutterCopyTimer);
    gutterCopyTimer = window.setTimeout(() => setCopiedGutterLine(null), 1400);
  };

  const unresolvedInlineComments = createMemo(() => {
    const raw = props.currentNode?.props?.[PAGE_COMMENTS_PROP_KEY];
    return parsePageComments(raw)
      .filter((c) => !c.resolved && Boolean(c.quote))
      .map((c) => ({ id: c.id, quote: c.quote! }));
  });

  const liveCallbacks: LivePreviewCallbacks = {
    getAllNodes: () => props.allNodes ?? [],
    getBlobBaseUrl: () => props.blobBaseUrl,
    onOpenWikilink: (target, inNewTab) => {
      flushSave();
      props.onOpenWikilink?.(target, inNewTab);
    },
    onJumpToHeading: (heading) => jumpToHeading(heading),
    onClickTag: (tag) => props.onClickTag?.(tag),
    onOpenLightbox: (src, alt) => setLightbox({ src, alt }),
    getInlineComments: () => unresolvedInlineComments(),
    isFocusMode: () => focusModeOn() && !props.compact,
    onDocMutateSave: (nextDoc) => {
      cancelPendingChange();
      lastEmittedValue = nextDoc;
      props.onChange(nextDoc);
      dirty = false;
      if (saveTimer !== undefined) {
        window.clearTimeout(saveTimer);
        saveTimer = undefined;
      }
      props.onSave(nextDoc);
    },
  };

  const liveExtension = [
    createLivePreviewPlugin(liveCallbacks),
    makeRichBlockExtension(liveCallbacks),
  ];

  function mountCodeMirror() {
    if (!hostEl || cmView) return;

    const customKeys = createEditorKeymap(props, {
      vimStatus,
      isVimNormal: isVimNormalLive,
      embeds,
      ac,
      find,
      cancelPendingSave: () => {
        flushPendingChange();
        dirty = false;
        if (saveTimer !== undefined) {
          window.clearTimeout(saveTimer);
          saveTimer = undefined;
        }
      },
      markClean: () => {
        flushPendingChange();
        dirty = false;
        if (saveTimer !== undefined) {
          window.clearTimeout(saveTimer);
          saveTimer = undefined;
        }
      },
      flushBeforeNavigate: () => {
        flushSave();
      },
    });

    // The value may have changed since setup; the sync below compares against what the view holds.
    const initialDoc = props.value;
    lastEmittedValue = initialDoc;
    const state = EditorState.create({
      doc: initialDoc,
      extensions: [
        historyCompartment.of(historyExtension()),
        props.foldHeadings ? headingFolding() : [],
        persistedFoldCompartment.of(persistedFoldExtensionFor(currentNodeId())),
        selectionCompartment.of(selectionExtension()),
        EditorView.lineWrapping,
        placeholderCompartment.of(cmPlaceholder(resolvedPlaceholder())),
        liveCompartment.of(props.mode === "live" ? liveExtension : []),
        embedCompartment.of(
          props.mode === "live" && Boolean(props.renderEmbed)
            ? makeEmbedBlockExtension(props.embedBlockIds ?? [], getOrCreateEmbedHost)
            : props.mode === "source"
              ? makeSourceLayoutGuardExtension()
              : [],
        ),
        find.extension,
        vimCompartment.of(
          props.vimMode && getLoadedVim() ? Prec.high(getLoadedVim()!.vim({ status: false })) : [],
        ),
        readOnlyCompartment.of(readOnlyExtension()),
        spellcheckCompartment.of(spellcheckExtension(loadSpellcheckEnabled())),
        remoteCursorsField,
        // Guard CodeMirror & Vim from reacting to DOM events originating inside an inline
        // embed slot (while still letting SolidJS's document-level event delegation run),
        // and block stray browser text insertion while Vim is in Normal/Visual mode or loading.
        Prec.highest(
          EditorView.domEventHandlers({
            keydown: (e) => inOwnSlot(e.target),
            keypress: (e) => inOwnSlot(e.target),
            beforeinput: (e, view) => {
              if (inOwnSlot(e.target)) return true;
              if (
                props.vimMode &&
                isVimNormalLive(view) &&
                (e.inputType === "insertText" ||
                  e.inputType === "insertCompositionText" ||
                  e.inputType === "insertLineBreak")
              ) {
                e.preventDefault();
                return true;
              }
              return false;
            },
          }),
        ),
        customKeys,
        keymap.of(defaultKeymap),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            recordTextSteps(update.view, update.transactions);
            if (!applyingExternalValue) {
              if (isDebouncableTypingUpdate(update.transactions)) {
                // Keep CodeMirror's rope as live source of truth while typing: debounce
                // `doc.toString()` + `props.onChange` instead of flattening on every keystroke.
                scheduleChange();
                scheduleSave();
              } else {
                // Structural / programmatic / paste / autocomplete / undo edits flush immediately.
                cancelPendingChange();
                const next = update.state.doc.toString();
                lastEmittedValue = next;
                props.onChange(next);
                scheduleSave(next);
              }
              const nid = currentNodeId();
              if (nid && !props.compact && typeof window !== "undefined") {
                if (isCollabActiveForNode(nid)) {
                  if (!crdtDoc) {
                    crdtDoc = new TextCrdt(getLocalCollabClientId(), update.startState.doc.toString());
                  }
                  const crdtOps: CrdtOp[] = [];
                  let offsetDelta = 0;
                  update.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
                    const adjFrom = fromA + offsetDelta;
                    const adjTo = toA + offsetDelta;
                    const insStr = inserted.toString();
                    const ops = crdtDoc!.applyLocalChange(adjFrom, adjTo, insStr);
                    for (const op of ops) crdtOps.push(op);
                    offsetDelta += insStr.length - (toA - fromA);
                  });
                  if (crdtOps.length > 0) {
                    crdtHasEdits = true;
                    window.dispatchEvent(
                      new CustomEvent<CollabCrdtLocalOpsDetail>(COLLAB_CRDT_LOCAL_OPS_EVENT, {
                        detail: { nodeId: nid, baseHash: crdtDoc.getBaseHash(), ops: crdtOps },
                      }),
                    );
                  }
                } else if (crdtDoc) {
                  crdtDoc = null;
                  crdtHasEdits = false;
                }
              }
            }
            if (props.renderEmbed && (props.embedBlockIds?.length ?? 0) > 0) {
              syncEmbedMounts();
            }
            if (find.findOpen()) find.setDocTick((n) => n + 1);
          }
          if (update.focusChanged) {
            setFocusedDebounced(update.view.hasFocus);
            if (update.view.hasFocus) cancelPopupBlur();
          }
          if (update.docChanged || update.selectionSet || (update.focusChanged && update.view.hasFocus)) {
            detectAutocompleteInView(update.view);
            if (props.vimMode) emitVimStatus();
            else scheduleCursorPosEmit(update.view);
            if (!props.compact && props.expanded && props.linkPanels !== false) {
              const sel = update.state.selection.main;
              const nextSel = sel.empty ? "" : update.state.sliceDoc(sel.from, sel.to);
              if (nextSel !== selectionText()) setSelectionText(nextSel);
              if (typewriterOn() && update.view.hasFocus && (update.docChanged || update.selectionSet)) {
                const head = sel.head;
                window.requestAnimationFrame(() => {
                  if (!cmView || !cmView.hasFocus) return;
                  const coords = cmView.coordsAtPos(Math.min(head, cmView.state.doc.length));
                  if (!coords) return;
                  const scroller = cmView.dom.closest(".node-page-scroll") as HTMLElement | null;
                  if (!scroller) return;
                  const rect = scroller.getBoundingClientRect();
                  const targetY = rect.top + scroller.clientHeight * 0.45;
                  const diff = coords.top - targetY;
                  if (Math.abs(diff) > 24) {
                    scroller.scrollBy({ top: diff, behavior: "auto" });
                  }
                });
              }
            }
          }
        }),
        EditorView.domEventHandlers({
          focus: (_e, view) => {
            cancelPopupBlur();
            setFocusedDebounced(true);
            detectAutocompleteInView(view);
            if (focusAcRaf) window.cancelAnimationFrame(focusAcRaf);
            focusAcRaf = window.requestAnimationFrame(() => {
              focusAcRaf = 0;
              if (cmView?.hasFocus) detectAutocompleteInView(cmView);
            });
            setActiveVimWriteHandler(() => {
              if (!cmView) return;
              flushPendingChange();
              dirty = false;
              if (saveTimer !== undefined) {
                window.clearTimeout(saveTimer);
                saveTimer = undefined;
              }
              props.onSave(cmView.state.doc.toString());
            });
          },
          blur: () => {
            setFocusedDebounced(false);
            cancelPopupBlur();
            popupBlurTimer = window.setTimeout(() => {
              popupBlurTimer = undefined;
              if (!cmView?.hasFocus) {
                setWikiSuggest(null);
                setSlashSuggest(null);
                setTokenSuggest(null);
                setSelectionBar(null);
              }
            }, 150);
            flushSave();
            props.onBlur?.();
          },
          click: (e, view) => {
            if (inOwnSlot(e.target)) return false;
            if (view.hasFocus && !slashSuggest() && !wikiSuggest() && !tokenSuggest()) {
              detectAutocompleteInView(view);
            }
            return false;
          },
          keydown: (e, view) => {
            if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "v") {
              plainPastePending = true;
              if (plainPasteTimer !== undefined) window.clearTimeout(plainPasteTimer);
              plainPasteTimer = window.setTimeout(() => {
                plainPastePending = false;
                plainPasteTimer = undefined;
              }, 200);
              return false;
            }
            if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return false;
            if (inOwnSlot(e.target)) return false;
            if (props.vimMode && isVimNormalLive(view)) return false;
            const sel = view.state.selection.main;
            if (sel.empty) {
              if (handleAutoPairKey(view, e.key)) {
                e.preventDefault();
                return true;
              }
              return false;
            }
            const selectedText = view.state.doc.sliceString(sel.from, sel.to);
            const wrapped = computeSelectionWrap(selectedText, sel.from, sel.to, e.key);
            if (!wrapped) return false;
            e.preventDefault();
            view.dispatch({
              changes: { from: sel.from, to: sel.to, insert: wrapped.insert },
              selection: { anchor: wrapped.nextFrom, head: wrapped.nextTo },
            });
            return true;
          },
          paste: (e, view) => {
            const isPlainPaste = plainPastePending;
            plainPastePending = false;
            if (plainPasteTimer !== undefined) {
              window.clearTimeout(plainPasteTimer);
              plainPasteTimer = undefined;
            }
            const dt = e.clipboardData;
            if (!dt) return false;
            // 1) Smart URL paste: pasting an http(s) URL over selected text creates [text](url)
            const sel = view.state.selection.main;
            const files: File[] = [];
            if (dt.files && dt.files.length > 0) {
              for (const f of Array.from(dt.files)) {
                files.push(f);
              }
            } else if (dt.items) {
              for (const item of Array.from(dt.items)) {
                if (item.kind === "file") {
                  const f = item.getAsFile();
                  if (f) files.push(f);
                }
              }
            }
            if (files.length === 0 && !sel.empty && !isPlainPaste) {
              const pastedText = dt.getData("text/plain");
              const selectedText = view.state.doc.sliceString(sel.from, sel.to);
              const mdLink = formatSmartUrlPaste(selectedText, pastedText);
              if (mdLink) {
                e.preventDefault();
                view.dispatch({
                  changes: { from: sel.from, to: sel.to, insert: mdLink },
                  selection: { anchor: sel.from + mdLink.length },
                  annotations: Transaction.userEvent.of("input.paste"),
                });
                return true;
              }
            }
            // 1b) Standalone URL paste: insert the URL cleanly and offer Create Embed / Create Bookmark pill
            if (files.length === 0 && sel.empty && !isPlainPaste) {
              const pastedUrl = parseSinglePastedUrl(dt.getData("text/plain") ?? "");
              if (pastedUrl) {
                const line = view.state.doc.lineAt(sel.from);
                const lineBlank = line.text.trim().length === 0;
                if (lineBlank) {
                  e.preventDefault();
                  const from = sel.from;
                  const to = from + pastedUrl.length;
                  view.dispatch({
                    changes: { from, to: from, insert: pastedUrl },
                    selection: { anchor: to },
                    annotations: Transaction.userEvent.of("input.paste"),
                  });
                  const embedInfo = resolveExternalEmbed(pastedUrl, "");
                  requestAnimationFrame(() => {
                    if (!cmView) return;
                    const coords = cmView.coordsAtPos(Math.min(to, cmView.state.doc.length));
                    const vw = window.innerWidth;
                    const vh = window.innerHeight;
                    const left = Math.max(12, Math.min((coords?.left ?? 160), vw - 310));
                    const top = Math.max(12, Math.min((coords?.bottom ?? 200) + 6, vh - 56));
                    clearPasteOffer();
                    setPasteEmbedOffer({ url: pastedUrl, from, to, left, top, embedInfo });
                    pasteOfferTimer = window.setTimeout(() => clearPasteOffer(), 9000);
                  });
                  return true;
                }
              }
            }
            // 1c) Rich HTML-to-Markdown paste & TSV tabular paste (skipped on Mod+Shift+V or inside code fences)
            if (files.length === 0 && !isPlainPaste) {
              const curLineNum = view.state.doc.lineAt(sel.from).number;
              if (!isLineInCodeFence(view.state.doc, curLineNum)) {
                const html = dt.getData("text/html") ?? "";
                const plain = dt.getData("text/plain") ?? "";
                const mdFromHtml = html ? convertClipboardHtmlToMarkdown(html, plain) : null;
                const converted = mdFromHtml ?? (plain.includes("\t") ? tsvToMarkdownTable(plain) : null);
                if (converted !== null) {
                  e.preventDefault();
                  view.dispatch({
                    changes: { from: sel.from, to: sel.to, insert: converted },
                    selection: { anchor: sel.from + converted.length },
                    annotations: Transaction.userEvent.of("input.paste"),
                    scrollIntoView: true,
                  });
                  return true;
                }
              }
            }
            if (!props.onUploadFile || files.length === 0) return false;
            e.preventDefault();
            void uploadAndInsertFiles(files, view);
            return true;
          },
          dragover: (e, view) => {
            const t = e.target as HTMLElement | null;
            if ((isBlockDrag(e) || isProseDrag(e)) && !t?.closest(".cm-embed-slot")) {
              e.preventDefault();
              e.dataTransfer!.dropEffect = "move";
              if (hostEl) {
                const target = computeEditorDropTarget(e, view);
                if (target.kind === "side") {
                  setBlockDropHint({ kind: "side", side: target.side, top: target.top, height: target.height });
                } else {
                  setBlockDropHint({ kind: "line", y: target.y });
                }
              }
              return true;
            }
            if (blockDropHint() !== null) setBlockDropHint(null);
            if (
              activeNodeDrag() &&
              props.onDropNodesIntoEditor &&
              !t?.closest(".cm-embed-slot")
            ) {
              e.preventDefault();
              if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
              setDropActive(true);
              return true;
            }
            if (!props.onUploadFile) return false;
            if (e.dataTransfer?.types?.includes("Files")) {
              e.preventDefault();
              setDropActive(true);
              return true;
            }
            return false;
          },
          dragleave: (e) => {
            const rel = e.relatedTarget as Node | null;
            if (!wrapEl?.contains(rel)) {
              setDropActive(false);
              setBlockDropHint(null);
            }
            return false;
          },
          drop: (e, view) => {
            setDropActive(false);
            setBlockDropHint(null);
            const t = e.target as HTMLElement | null;
            // A block dragged onto text: left/right pairs beside that prose chunk; middle drops on its own row.
            if (isBlockDrag(e) && !t?.closest(".cm-embed-slot")) {
              e.preventDefault();
              e.stopPropagation();
              const blockId = Number(e.dataTransfer!.getData(BLOCK_DRAG_TYPE));
              // A text cell's id is negative (see docEmbeds BodyRow).
              if (!Number.isFinite(blockId) || blockId === 0) return true;
              const target = computeEditorDropTarget(e, view);
              if (target.kind === "side") {
                props.onDropBlockAtLine!(blockId, target.line0, target.side);
              } else {
                props.onDropBlockAtLine!(blockId, target.insertLine);
              }
              return true;
            }
            if (isProseDrag(e) && !t?.closest(".cm-embed-slot")) {
              const srcLine = readDraggedProseLine(e);
              clearProseDrag();
              if (srcLine !== null && props.onDropProseAtLine) {
                e.preventDefault();
                e.stopPropagation();
                const target = computeEditorDropTarget(e, view);
                if (target.kind === "side") {
                  props.onDropProseAtLine(srcLine, target.line0, target.side);
                } else {
                  props.onDropProseAtLine(srcLine, target.insertLine, target.lowerHalf ? "below" : "above");
                }
                return true;
              }
            }
            if (activeNodeDrag() && !t?.closest(".cm-embed-slot")) {
              const ids = readDraggedNodeIds(e);
              if (ids.length > 0 && props.onDropNodesIntoEditor) {
                e.preventDefault();
                e.stopPropagation();
                clearNodeDrag();
                // The tiles go on rows of their own between lines, as a dropped block does:
                // before the line dropped on (its upper half) or after it (core add_block).
                const at = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
                const line = view.state.doc.lineAt(at);
                const box = view.lineBlockAt(at);
                const lowerHalf = e.clientY - view.documentTop > box.top + box.height / 2;
                const pos = lowerHalf ? line.to : line.from;
                void props.onDropNodesIntoEditor(ids, { at_offset: utf8Offset(view.state.doc.toString(), pos) });
                return true;
              }
            }
            if (!props.onUploadFile) return false;
            const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
            if (files.length === 0) return false;
            e.preventDefault();
            e.stopPropagation();
            const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
            const range = pos !== null ? { from: pos, to: pos } : undefined;
            void uploadAndInsertFiles(files, view, range);
            return true;
          },
        }),
      ],
    });

    if (props.vimMode && getLoadedVim()) ensureVimExCommands();
    cmView = new EditorView({ state, parent: hostEl });
    syncEmbedMounts();
    scheduleCursorPosEmit(cmView);
    let hadRenderedRemoteCursors = false;
    const onCollabCursors = (ev: Event) => {
      if (!cmView) return;
      const detail = (ev as CustomEvent<CollabCursorsEventDetail>).detail;
      const nid = currentNodeId();
      if (!detail || detail.nodeId !== nid) return;
      if (detail.cursors.length === 0 && !isCollabActiveForNode(nid)) {
        crdtDoc = null;
        crdtHasEdits = false;
      }
      if (detail.cursors.length === 0 && !hadRenderedRemoteCursors) return;
      hadRenderedRemoteCursors = detail.cursors.length > 0;
      cmView.dispatch({ effects: setRemoteCursorsEffect.of(detail.cursors) });
    };
    const onCollabCrdtRemote = (ev: Event) => {
      if (!cmView || props.compact) return;
      const detail = (ev as CustomEvent<CollabCrdtRemoteDetail>).detail;
      const nid = currentNodeId();
      if (!detail || !nid || detail.nodeId !== nid) return;
      if (!crdtDoc) {
        crdtDoc = new TextCrdt(getLocalCollabClientId(), cmView.state.doc.toString());
      }
      if (detail.syncRequestFrom) {
        if (crdtHasEdits) {
          window.dispatchEvent(
            new CustomEvent<CollabCrdtStateReplyDetail>(COLLAB_CRDT_STATE_REPLY_EVENT, {
              detail: {
                nodeId: nid,
                targetClientId: detail.syncRequestFrom,
                snapshot: crdtDoc.exportSnapshot(),
              },
            }),
          );
        }
        return;
      }
      const docChanges = detail.snapshot
        ? crdtDoc.mergeSnapshot(detail.snapshot)
        : detail.ops
          ? crdtDoc.applyRemoteOps(detail.ops)
          : [];
      if (docChanges.length === 0) return;
      crdtHasEdits = true;
      applyingExternalValue = true;
      try {
        for (const ch of docChanges) {
          const docLen = cmView.state.doc.length;
          const from = Math.max(0, Math.min(docLen, ch.from));
          const to = Math.max(from, Math.min(docLen, ch.to));
          cmView.dispatch({
            changes: { from, to, insert: ch.insert },
            annotations: Transaction.addToHistory.of(false),
          });
        }
        const mergedText = cmView.state.doc.toString();
        cancelPendingChange();
        lastEmittedValue = mergedText;
        props.onChange(mergedText);
        if (dirty) {
          scheduleSave(mergedText);
        }
      } finally {
        applyingExternalValue = false;
      }
    };
    cleanupCollabListeners?.();
    window.addEventListener(COLLAB_CURSORS_EVENT, onCollabCursors);
    window.addEventListener(COLLAB_CRDT_REMOTE_EVENT, onCollabCrdtRemote);
    cleanupCollabListeners = () => {
      window.removeEventListener(COLLAB_CURSORS_EVENT, onCollabCursors);
      window.removeEventListener(COLLAB_CRDT_REMOTE_EVENT, onCollabCrdtRemote);
    };
    if (props.vimMode) {
      if (getLoadedVim()) {
        setVimStatus("NORMAL");
        emitVimStatus("NORMAL");
        attachVimModeListener(cmView);
      } else {
        const mountedView = cmView;
        void loadVimRuntime().then(() => {
          if (cmView === mountedView && props.vimMode) applyLoadedVimExtension(mountedView);
        });
      }
    }
  }

  let cleanupCollabListeners: (() => void) | undefined;

  function destroyCodeMirror() {
    cleanupCollabListeners?.();
    cleanupCollabListeners = undefined;
    flushSave();
    detachVimModeListener();
    setEmbedMounts([]);
    clearEmbedDomCache();
    finalizePatchSession(cmView);
    undoSession += 1;
    lastStep = null;
    if (cmView) {
      cmView.destroy();
      cmView = undefined;
    }
  }

  onSettled(() => {
    if (props.mode !== "preview") {
      mountCodeMirror();
    }
    const onFocusEdge = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ edge?: "start" | "end"; vimInsert?: "i" | "a" | "o" }>
      ).detail;
      const edge = detail?.edge ?? "start";
      const vimInsert = detail?.vimInsert;
      if (!cmView) return;
      if (vimInsert === "o") {
        const doc = cmView.state.doc;
        if (doc.length > 0) {
          const end = doc.length;
          cmView.dispatch({
            changes: { from: end, to: end, insert: "\n" },
            selection: { anchor: end + 1 },
            scrollIntoView: true,
          });
          cmView.focus();
        } else {
          cmView.dispatch({ selection: { anchor: 0 }, scrollIntoView: true });
          cmView.focus();
        }
      } else if (edge === "end") {
        if (!vimInsert) exitVimInsertIfLoaded(cmView);
        focusAtBottomOfEditor();
      } else {
        // A page that opens with a row of blocks lands on the row, not on its marker line.
        const validIds = props.embedBlockIds ?? [];
        const lead = props.mode === "live" && !vimInsert ? (rowStartingAt(docRows(cmView.state.doc, validIds), 1)?.lead ?? null) : null;
        if (lead !== null) {
          enterEmbedSlot(lead, "start");
          return;
        }
        if (!vimInsert) exitVimInsertIfLoaded(cmView);
        cmView.dispatch({ selection: { anchor: 0 }, scrollIntoView: true });
        cmView.focus();
      }
      if (vimInsert && props.vimMode) {
        const enterInsert = (retries = 4) => {
          const runtime = getLoadedVim();
          if (!runtime || !cmView) return;
          let cm = runtime.getCM(cmView);
          if (!cm) {
            applyLoadedVimExtension(cmView);
            cm = runtime.getCM(cmView);
          }
          if (cm && cm.state.vim) {
            if (!cm.state.vim.insertMode) {
              try {
                const key = vimInsert === "a" && cmView.state.doc.length > 0 ? "A" : "i";
                runtime.Vim.handleKey(cm as Parameters<typeof runtime.Vim.handleKey>[0], key, "user");
                emitVimStatus();
              } catch {
                // ignore if Vim state is not ready
              }
            }
          } else if (retries > 0) {
            requestAnimationFrame(() => enterInsert(retries - 1));
          }
        };
        if (getLoadedVim()) enterInsert();
        else void loadVimRuntime().then(() => {
          if (cmView && props.vimMode) {
            applyLoadedVimExtension(cmView);
            enterInsert();
          }
        });
      }
    };
    // Where a new block goes (app/blockAdd.ts): the cursor's UTF-8 offset in the
    // text when it has focus, or had it when focus went to an overlay.
    const onCursorAsk = (ev: Event) => {
      const detail = (ev as CustomEvent<{ atCursor?: boolean; offset: number | null }>).detail;
      if (!detail || !cmView) return;
      if (!cmView.hasFocus && detail.atCursor !== true) return;
      detail.offset = utf8Offset(cmView.state.doc.toString(), cmView.state.selection.main.head);
    };
    // Selects the row holding an item, a block or a text cell by its item id (after a
    // move gave the row a new lead, or an item inside a row hands the keys back).
    const onSelectBlock = (ev: Event) => {
      const detail = (ev as CustomEvent<{ blockId?: number; edge?: "start" | "end" }>).detail;
      if (!detail?.blockId || !cmView) return;
      const row = docRows(cmView.state.doc, props.embedBlockIds ?? []).find((r) => r.ids.includes(detail.blockId!));
      if (row) enterEmbedSlot(row.lead, detail.edge ?? "start", detail.blockId);
    };
    // Puts the cursor on body line `line` (0-based), `col` characters in (else at its
    // start): where a text cell that left its row now is, or where the cursor was in
    // a paragraph that became a text cell.
    const onFocusLine = (ev: Event) => {
      const detail = (ev as CustomEvent<{ line?: number; col?: number }>).detail;
      const line = detail?.line;
      if (line === undefined || !cmView) return;
      exitVimInsertIfLoaded(cmView);
      const doc = cmView.state.doc;
      const target = doc.line(Math.max(1, Math.min(doc.lines, line + 1)));
      const at = target.from + Math.max(0, Math.min(target.length, detail?.col ?? 0));
      cmView.dispatch({ selection: { anchor: at }, scrollIntoView: true });
      cmView.focus();
    };
    const onGetCursorState = (ev: Event) => {
      const detail = (ev as CustomEvent<{ cursorHead: number | null }>).detail;
      if (!detail || !cmView) return;
      detail.cursorHead = cmView.state.selection.main.head;
    };
    const onRestoreCursorState = (ev: Event) => {
      const detail = (ev as CustomEvent<{ cursorHead?: number }>).detail;
      if (detail?.cursorHead === undefined || !cmView) return;
      const clamped = Math.max(0, Math.min(cmView.state.doc.length, detail.cursorHead));
      cmView.dispatch({ selection: { anchor: clamped } });
    };
    const onQueryActiveHeading = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          thresholdY: number;
          headings: Array<{ lineIdx: number; text: string; slug: string }>;
          result: { lineIdx: number; text: string; slug: string } | null;
        }>
      ).detail;
      if (!detail || !cmView || detail.headings.length === 0) return;
      const doc = cmView.state.doc;
      let active: { lineIdx: number; text: string; slug: string } | null = null;
      for (const h of detail.headings) {
        const lineNum = h.lineIdx + 1;
        if (lineNum < 1 || lineNum > doc.lines) continue;
        const line = doc.line(lineNum);
        const box = cmView.lineBlockAt(line.from);
        const absTop = cmView.documentTop + box.top;
        if (absTop <= detail.thresholdY) {
          active = h;
        } else {
          break;
        }
      }
      detail.result = active ?? detail.headings[0] ?? null;
    };
    let pendingVimG = 0;
    // Whether Vim is partway through a command (an operator, a motion or a count).
    const vimCommandPending = () => {
      const runtime = getLoadedVim();
      if (!cmView || !runtime) return false;
      const vimState = runtime.getCM(cmView)?.state?.vim as
        | { inputState?: { operator?: unknown; motion?: unknown; prefixRepeat?: unknown[] } }
        | undefined;
      const inp = vimState?.inputState;
      return Boolean(inp?.operator || inp?.motion || (Array.isArray(inp?.prefixRepeat) && inp.prefixRepeat.length > 0));
    };
    const onCaptureKeyDown = (e: KeyboardEvent) => {
      if (pasteEmbedOffer()) {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          clearPasteOffer();
          return;
        }
        if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key !== "Shift") {
          clearPasteOffer();
        }
      }
      if (!cmView || props.mode === "preview" || !cmView.hasFocus) return;
      // Flush pending debounced onChange before any modifier shortcut (Alt+Left, Cmd+K,
      // Ctrl+Tab, Cmd+S, etc.) so page/tab switches never drop in-flight typing.
      if (
        pendingChange &&
        (e.metaKey || e.ctrlKey || e.altKey) &&
        e.key !== "Meta" &&
        e.key !== "Control" &&
        e.key !== "Alt" &&
        e.key !== "Shift"
      ) {
        flushPendingChange();
      }
      if (e.altKey) return;
      if (wikiSuggest() || slashSuggest() || tokenSuggest()) return;
      if (inOwnSlot(e.target, ".cm-embed-slot, .cm-vim-panel")) return;

      const mod = e.metaKey || e.ctrlKey;
      const isVimNormal = Boolean(props.vimMode && vimStatus() === "NORMAL");

      // The undo keys (Ctrl/⌘+Z, Ctrl/⌘+Shift+Z, Ctrl/⌘+Y; u and Ctrl+R in
      // Vim's Normal mode) are the app's: its newest change, whatever made it.
      const vimKey = isVimNormal && !e.altKey && !e.metaKey && !vimCommandPending();
      const key = undoKeyOf(e) ??
        (vimKey && !e.ctrlKey && !e.shiftKey && e.key === "u" ? "undo" : null) ??
        (vimKey && e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "r" ? "redo" : null);
      if (key && takeUndoKeys(cmView)) {
        e.preventDefault();
        e.stopPropagation();
        if (key === "undo") undoHost()?.undo();
        else undoHost()?.redo();
        return;
      }

      // In clean Vim Normal mode (empty selection, no pending operator/count), Escape blurs the editor
      // so Page / Container / Peek Card Escape shortcuts work seamlessly (Insert/Visual still handled by Vim).
      if (
        isVimNormal &&
        !mod &&
        !e.shiftKey &&
        e.key === "Escape" &&
        cmView.state.selection.main.empty
      ) {
        if (!vimCommandPending()) {
          if (selectionBar()) {
            setSelectionBar(null);
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          cmView.contentDOM.blur();
          props.onBlur?.();
          props.onEscape?.();
          return;
        }
      }

      // Vim Normal mode: `gd`, `gf`, or `Enter` (or `Ctrl/⌘+Enter`) on a [[wikilink]] opens it!
      if (isVimNormal && props.onOpenWikilink) {
        if (!mod && e.key === "g") {
          pendingVimG = Date.now();
          return;
        }
        const isGotoCombo =
          !mod && (e.key === "d" || e.key === "f") && Date.now() - pendingVimG < 600;
        const isEnterLink = e.key === "Enter";
        if (isGotoCombo || isEnterLink) {
          pendingVimG = 0;
          const target = findWikilinkAtPos(cmView.state.doc, cmView.state.selection.main.head);
          if (target) {
            e.preventDefault();
            e.stopPropagation();
            const ref = parseWikilinkRef(target);
            if (!ref.page && ref.heading) {
              jumpToHeading(ref.heading);
            } else {
              flushSave();
              props.onOpenWikilink(target, mod);
            }
            return;
          }
        } else {
          pendingVimG = 0;
        }
      }

      if (mod) return;
      const wantDown = e.key === "ArrowDown" || (isVimNormal && e.key === "j");
      const wantUp = e.key === "ArrowUp" || (isVimNormal && e.key === "k");
      if (!wantDown && !wantUp) return;

      const sel = cmView.state.selection.main;
      if (!sel.empty) return;
      const doc = cmView.state.doc;
      const curLine = doc.lineAt(sel.head);

      // Exit up from the top visual line of line 1 into page Properties & Title (works with both `k` and `↑`)
      if (wantUp && curLine.number === 1 && props.onExitUp) {
        const upPos = cmView.moveVertically(sel, false);
        if (upPos.head === sel.head || upPos.head === curLine.from) {
          e.preventDefault();
          e.stopPropagation();
          exitVimInsertIfLoaded(cmView);
          cmView.contentDOM.blur();
          props.onExitUp();
          return;
        }
      }

      const validIds = props.embedBlockIds ?? [];
      const rows = props.mode === "live" ? docRows(doc, validIds) : [];
      if (rows.length === 0) {
        if (wantDown && curLine.number === doc.lines && props.onExitDown) {
          const downPos = cmView.moveVertically(sel, true);
          if (downPos.head === sel.head || downPos.head === curLine.to) {
            e.preventDefault();
            e.stopPropagation();
            exitVimInsertIfLoaded(cmView);
            cmView.contentDOM.blur();
            props.onExitDown();
            return;
          }
        }
        return;
      }
      const curId = rowAtLine(rows, curLine.number)?.lead ?? null;
      if (curId !== null) {
        e.preventDefault();
        e.stopPropagation();
        enterEmbedSlot(curId, wantDown ? "start" : "end");
        return;
      }

      if (wantDown) {
        const nextId = rowStartingAt(rows, curLine.number + 1)?.lead ?? null;
        if (nextId !== null) {
          e.preventDefault();
          e.stopPropagation();
          enterEmbedSlot(nextId, "start");
          return;
        }
        if (curLine.number === doc.lines && props.onExitDown) {
          const downPos = cmView.moveVertically(sel, true);
          if (downPos.head === sel.head || downPos.head === curLine.to) {
            e.preventDefault();
            e.stopPropagation();
            exitVimInsertIfLoaded(cmView);
            cmView.contentDOM.blur();
            props.onExitDown();
            return;
          }
        }
      } else if (wantUp) {
        const prevId = rowEndingAt(rows, curLine.number - 1)?.lead ?? null;
        if (prevId !== null) {
          e.preventDefault();
          e.stopPropagation();
          enterEmbedSlot(prevId, "end");
          return;
        }
      }
    };
    const onDocPointerDown = (e: PointerEvent) => {
      if (pendingChange && cmView && !(e.target instanceof Node && cmView.dom.contains(e.target))) {
        flushPendingChange();
      }
      embeds.handleDocPointerDown(e);
    };
    const host = hostEl;
    const wrap = wrapEl;
    const canAcceptLayout = (payload: LayoutDragPayload) =>
      props.mode !== "preview" &&
      !props.compact &&
      Boolean(cmView && hostEl) &&
      (payload.kind === "block" ? Boolean(props.onDropBlockAtLine) : Boolean(props.onDropProseAtLine));
    const pointInOwnEmbedSlot = (x: number, y: number): boolean => {
      if (!hostEl) return false;
      const slots = hostEl.querySelectorAll(".cm-embed-slot");
      for (const s of Array.from(slots)) {
        const r = s.getBoundingClientRect();
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
      }
      return false;
    };
    const unregisterDrop = registerLayoutDropHandler({
      priority: "editor",
      onMove(payload, x, y) {
        if (!canAcceptLayout(payload) || !cmView || !hostEl) return false;
        if (tailPadEl) {
          const tr = tailPadEl.getBoundingClientRect();
          if (x >= tr.left - 24 && x <= tr.right + 24 && y >= tr.top && y <= tr.bottom) {
            setBlockDropHint({ kind: "tail" });
            return true;
          }
        }
        const hr = hostEl.getBoundingClientRect();
        if (x < hr.left - 36 || x > hr.right + 36 || y < hr.top - 8 || y > hr.bottom + 8) {
          return false;
        }
        if (pointInOwnEmbedSlot(x, y)) return false;
        const target = computeEditorDropTargetAt(
          x,
          y,
          cmView,
          payload.kind === "prose" ? payload.line : null,
          payload.kind === "prose" ? payload.endLine : null,
        );
        if (target.kind === "side") {
          setBlockDropHint({ kind: "side", side: target.side, top: target.top, height: target.height });
        } else {
          setBlockDropHint({ kind: "line", y: target.y });
        }
        return true;
      },
      onDrop(payload, x, y) {
        if (!canAcceptLayout(payload) || !cmView || !hostEl) return false;
        if (tailPadEl) {
          const tr = tailPadEl.getBoundingClientRect();
          if (x >= tr.left - 24 && x <= tr.right + 24 && y >= tr.top && y <= tr.bottom) {
            const lineCount = cmView.state.doc.lines;
            if (payload.kind === "block") props.onDropBlockAtLine!(payload.blockId, lineCount);
            else props.onDropProseAtLine!(payload.line, lineCount, "below", payload.endLine);
            return true;
          }
        }
        const hr = hostEl.getBoundingClientRect();
        if (x < hr.left - 36 || x > hr.right + 36 || y < hr.top - 8 || y > hr.bottom + 8) {
          return false;
        }
        if (pointInOwnEmbedSlot(x, y)) return false;
        const target = computeEditorDropTargetAt(
          x,
          y,
          cmView,
          payload.kind === "prose" ? payload.line : null,
          payload.kind === "prose" ? payload.endLine : null,
        );
        if (payload.kind === "block") {
          if (target.kind === "side") {
            props.onDropBlockAtLine!(payload.blockId, target.line0, target.side, target.targetEndLine);
          } else {
            props.onDropBlockAtLine!(payload.blockId, target.insertLine);
          }
        } else {
          if (target.kind === "side") {
            props.onDropProseAtLine!(
              payload.line,
              target.line0,
              target.side,
              payload.endLine,
              target.targetEndLine,
            );
          } else {
            props.onDropProseAtLine!(
              payload.line,
              target.insertLine,
              target.lowerHalf ? "below" : "above",
              payload.endLine,
            );
          }
        }
        return true;
      },
      onClear() {
        if (blockDropHint() !== null) setBlockDropHint(null);
      },
    });
    window.addEventListener("pointerdown", onDocPointerDown, { capture: true });
    wrap?.addEventListener("keydown", onCaptureKeyDown, { capture: true });
    host?.addEventListener("trackr:editor-focus-edge", onFocusEdge);
    host?.addEventListener("trackr:editor-cursor", onCursorAsk);
    host?.addEventListener("trackr:editor-select-block", onSelectBlock);
    host?.addEventListener("trackr:editor-focus-line", onFocusLine);
    host?.addEventListener("trackr:editor-get-state", onGetCursorState);
    host?.addEventListener("trackr:editor-restore-state", onRestoreCursorState);
    host?.addEventListener("trackr:editor-active-heading", onQueryActiveHeading);
    return () => {
      unregisterDrop();
      host?.removeEventListener("trackr:editor-focus-line", onFocusLine);
      host?.removeEventListener("trackr:editor-get-state", onGetCursorState);
      host?.removeEventListener("trackr:editor-restore-state", onRestoreCursorState);
      host?.removeEventListener("trackr:editor-active-heading", onQueryActiveHeading);
      window.removeEventListener("pointerdown", onDocPointerDown, { capture: true });
      wrap?.removeEventListener("keydown", onCaptureKeyDown, { capture: true });
      host?.removeEventListener("trackr:editor-focus-edge", onFocusEdge);
      host?.removeEventListener("trackr:editor-cursor", onCursorAsk);
      host?.removeEventListener("trackr:editor-select-block", onSelectBlock);
      destroyCodeMirror();
    };
  });

  // A delete or a restore is about to change pages' text on the server: an
  // edit not yet saved goes first, so it never lands on top of the change.
  const onFlushText = () => flushSave();
  const onSpellcheckChange = (ev: Event) => {
    const enabled = (ev as CustomEvent<boolean>).detail;
    cmView?.dispatch({
      effects: spellcheckCompartment.reconfigure(spellcheckExtension(Boolean(enabled))),
    });
  };
  const onTypewriterChange = (ev: Event) => {
    setTypewriterOn(Boolean((ev as CustomEvent<boolean>).detail));
  };
  const onFocusModeChange = (ev: Event) => {
    setFocusModeOn(Boolean((ev as CustomEvent<boolean>).detail));
    // Trigger live-preview decoration refresh immediately
    cmView?.dispatch({ effects: [] });
  };
  window.addEventListener("trackr:flush-text", onFlushText);
  window.addEventListener("beforeunload", onFlushText);
  window.addEventListener("pagehide", onFlushText);
  window.addEventListener(SPELLCHECK_CHANGE_EVENT, onSpellcheckChange);
  window.addEventListener(TYPEWRITER_CHANGE_EVENT, onTypewriterChange);
  window.addEventListener(FOCUS_MODE_CHANGE_EVENT, onFocusModeChange);
  onCleanup(() => {
    cleanupCollabListeners?.();
    cleanupCollabListeners = undefined;
    window.removeEventListener("trackr:flush-text", onFlushText);
    window.removeEventListener("beforeunload", onFlushText);
    window.removeEventListener("pagehide", onFlushText);
    window.removeEventListener(SPELLCHECK_CHANGE_EVENT, onSpellcheckChange);
    window.removeEventListener(TYPEWRITER_CHANGE_EVENT, onTypewriterChange);
    window.removeEventListener(FOCUS_MODE_CHANGE_EVENT, onFocusModeChange);
    if (saveTimer !== undefined) window.clearTimeout(saveTimer);
    if (changeTimer !== undefined) window.clearTimeout(changeTimer);
    if (plainPasteTimer !== undefined) window.clearTimeout(plainPasteTimer);
  });

  createEffect(
    () => canEdit() && !props.locked,
    () => {
      cmView?.dispatch({ effects: readOnlyCompartment.reconfigure(readOnlyExtension()) });
    },
    { defer: true },
  );

  createEffect(
    () => resolvedPlaceholder(),
    (nextPlaceholder) => {
      cmView?.dispatch({
        effects: placeholderCompartment.reconfigure(cmPlaceholder(nextPlaceholder)),
      });
    },
    { defer: true },
  );

  createEffect(
    () => bodyVersion(),
    () => {
      if (!cmView || props.mode !== "live") return;
      if (!cmView.state.doc.toString().includes("![[")) return;
      cmView.dispatch({ effects: refreshRichBlocksEffect.of(null) });
    },
    { defer: true },
  );

  // React to mode transitions (live <-> source <-> preview) and embedded block list changes
  let lastEditorMode: EditorMode = props.mode;
  let lastEmbedIdsKey = (props.embedBlockIds ?? []).join(",");
  createEffect(
    () => ({ mode: props.mode, ids: props.embedBlockIds ?? [] }),
    ({ mode, ids }) => {
      const idsKey = ids.join(",");
      if (mode === lastEditorMode && idsKey === lastEmbedIdsKey) return;
      lastEditorMode = mode;
      lastEmbedIdsKey = idsKey;
      if (mode === "preview") {
        setWikiSuggest(null);
        setTokenSuggest(null);
        destroyCodeMirror();
      } else {
        const embedExt =
          mode === "live" && Boolean(props.renderEmbed)
            ? makeEmbedBlockExtension(ids, getOrCreateEmbedHost)
            : mode === "source"
              ? makeSourceLayoutGuardExtension()
              : [];
        if (!cmView) {
          queueMicrotask(() => {
            mountCodeMirror();
            cmView?.dispatch({
              effects: [
                liveCompartment.reconfigure(mode === "live" ? liveExtension : []),
                embedCompartment.reconfigure(embedExt),
              ],
            });
            syncEmbedMounts();
            cmView?.focus();
          });
        } else {
          cmView.dispatch({
            effects: [
              liveCompartment.reconfigure(mode === "live" ? liveExtension : []),
              embedCompartment.reconfigure(embedExt),
            ],
          });
          syncEmbedMounts();
        }
      }
    },
    { defer: true },
  );

  // Sync external value changes (e.g., switching to a different page)
  let valueNodeId = currentNodeId();
  let persistedFoldNodeId: number | null | undefined = valueNodeId;
  createEffect(
    () => props.value,
    (nextVal) => {
      const lastNodeId = valueNodeId;
      valueNodeId = currentNodeId();
      if (!cmView) {
        cancelPendingChange();
        lastEmittedValue = nextVal;
        return;
      }
      const samePage = isSameLogicalNode(lastNodeId, valueNodeId);
      if (!samePage) {
        // Switching to a different page: cancel any stale timers for the previous node
        // (live changes were already flushed on blur/pointerdown/shortcut) before syncing.
        cancelPendingChange();
        if (saveTimer !== undefined) {
          window.clearTimeout(saveTimer);
          saveTimer = undefined;
        }
        dirty = false;
      } else if (nextVal === lastEmittedValue) {
        return;
      }
      const cur = cmView.state.doc.toString();
      if (nextVal !== cur) {
        // Never clobber an active editor's open newline / trailing whitespace or in-flight
        // debounced local typing with a trimmed save echo of our previous emitted value.
        if (
          samePage &&
          cmView.hasFocus &&
          (nextVal.trim() === cur.trim() ||
            (pendingChange && nextVal.trim() === lastEmittedValue.trim()))
        ) {
          lastEmittedValue = nextVal;
          return;
        }
        cancelPendingChange();
        lastEmittedValue = nextVal;
        // Kept out of undo history so Ctrl+Z can't bring back the previous page's text.
        // On the same page only the part that differs is replaced, so the rest (a
        // row's widget with a text cell being typed in, the cursor, undo of other
        // edits) stays as it is, and an edit not yet saved still saves (the page's
        // own fix of it, such as a row put back at the end, included).
        if (!samePage) {
          dirty = false;
          resetUndoSession(cmView);
          crdtDoc = null;
          crdtHasEdits = false;
        } else if (!props.compact && crdtDoc) {
          if (!isCollabActiveForNode(currentNodeId()) || !dirty) {
            crdtDoc = null;
            crdtHasEdits = false;
          } else {
            const curCrdtText = crdtDoc.getText();
            if (curCrdtText !== nextVal) {
              for (const diff of minimalStringDiff(curCrdtText, nextVal)) {
                crdtDoc.applyLocalChange(diff.from, diff.to, diff.insert);
              }
            }
          }
        }
        applyingExternalValue = true;
        try {
          let head = 0;
          const max = samePage ? Math.min(cur.length, nextVal.length) : 0;
          while (head < max && cur.charCodeAt(head) === nextVal.charCodeAt(head)) head += 1;
          let tail = 0;
          while (
            tail < max - head &&
            cur.charCodeAt(cur.length - 1 - tail) === nextVal.charCodeAt(nextVal.length - 1 - tail)
          ) tail += 1;
          const needsFoldReconfigure = !samePage && !isSameLogicalNode(persistedFoldNodeId, valueNodeId);
          if (needsFoldReconfigure) persistedFoldNodeId = valueNodeId;
          cmView.dispatch({
            changes: { from: head, to: cur.length - tail, insert: nextVal.slice(head, nextVal.length - tail) },
            annotations: Transaction.addToHistory.of(false),
            ...(needsFoldReconfigure
              ? { effects: persistedFoldCompartment.reconfigure(persistedFoldExtensionFor(valueNodeId)) }
              : {}),
          });
        } finally {
          applyingExternalValue = false;
        }
      } else {
        cancelPendingChange();
        lastEmittedValue = nextVal;
        if (!isSameLogicalNode(persistedFoldNodeId, valueNodeId)) {
          persistedFoldNodeId = valueNodeId;
          cmView.dispatch({
            effects: persistedFoldCompartment.reconfigure(persistedFoldExtensionFor(valueNodeId)),
          });
        }
      }
    },
    { defer: true },
  );

  // Reset Vim back to NORMAL mode & sync persisted fold state ONLY when switching to a different node ID
  let lastVimNodeId: number | null = props.currentNode?.id ?? null;
  createEffect(
    () => props.currentNode?.id ?? null,
    (nextId) => {
      if (isSameLogicalNode(lastVimNodeId, nextId)) {
        lastVimNodeId = nextId;
        return;
      }
      lastVimNodeId = nextId;
      cancelPendingChange();
      if (saveTimer !== undefined) {
        window.clearTimeout(saveTimer);
        saveTimer = undefined;
      }
      dirty = false;
      if (!cmView) return;
      if (!isSameLogicalNode(persistedFoldNodeId, nextId)) {
        persistedFoldNodeId = nextId;
        cmView.dispatch({
          effects: persistedFoldCompartment.reconfigure(persistedFoldExtensionFor(nextId)),
        });
      }
      scheduleCursorPosEmit(cmView);
      if (!props.vimMode) return;
      exitVimInsertIfLoaded(cmView);
      setVimStatus("NORMAL");
      emitVimStatus("NORMAL");
    },
    { defer: true },
  );

  // React to Vim mode toggle dynamically (only when the boolean actually flips)
  let lastVimEnabled = Boolean(props.vimMode);
  createEffect(
    () => Boolean(props.vimMode),
    (nextEnabled) => {
      if (nextEnabled === lastVimEnabled) return;
      lastVimEnabled = nextEnabled;
      syncVimExtension();
    },
    { defer: true },
  );

  // Scroll to heading when navigated via [[Page#Heading]]
  createEffect(
    () => props.scrollToHeading,
    (target) => {
      if (!target) return;
      const rafId = window.requestAnimationFrame(() => jumpToHeading(target));
      onCleanup(() => window.cancelAnimationFrame(rafId));
    },
  );

  const endsWithEmbedRow = createMemo(() => {
    if (!props.renderEmbed) return false;
    const valid = props.embedBlockIds ?? [];
    if (valid.length === 0) return false;
    const value = props.value;
    const trimmed = value.trimEnd();
    if (!trimmed) return false;
    // Fast O(1) tail check: an embed row can only end the document if the last
    // non-empty line is itself a `:::` closing fence or `:::trackr-embed` line.
    const lastNl = trimmed.lastIndexOf("\n");
    const lastLine = trimmed.slice(lastNl + 1).trim();
    if (lastLine !== ":::" && !lastLine.startsWith(":::trackr-embed")) return false;
    const lastMarker = Math.max(value.lastIndexOf(":::trackr-embed"), value.lastIndexOf(":::trackr-row"));
    if (lastMarker === -1) return false;
    let lastLineIdx = 0;
    for (let i = 0; i < trimmed.length; i++) {
      if (trimmed.charCodeAt(i) === 10) lastLineIdx++;
    }
    return bodyRows(value, (id) => valid.includes(id)).some((r) => r.end === lastLineIdx);
  });

  function toggleTaskCheckboxInPreview(lineIdx: number) {
    if (!canEdit()) return;
    const next = toggleMarkdownTaskLine(props.value, lineIdx);
    if (next === props.value) return;
    lastEmittedValue = next;
    props.onChange(next);
    props.onSave(next);
  }

  function toggleCalloutFoldInPreview(lineIdx: number) {
    if (!canEdit()) return;
    const lines = props.value.split(/\r?\n/);
    if (lineIdx < 0 || lineIdx >= lines.length) return;
    const nextLine = toggleCalloutFoldLine(lines[lineIdx]);
    if (!nextLine) return;
    lines[lineIdx] = nextLine;
    const next = lines.join("\n");
    lastEmittedValue = next;
    props.onChange(next);
    props.onSave(next);
  }

  function jumpToNextOpenTask(): boolean {
    if (!cmView) return false;
    const doc = cmView.state.doc;
    const total = doc.lines;
    const curLine = doc.lineAt(cmView.state.selection.main.head).number;
    const taskRe = /^\s*[-*+]\s+\[ \]\s/;
    for (let offset = 1; offset <= total; offset++) {
      const ln = ((curLine - 1 + offset) % total) + 1;
      const line = doc.line(ln);
      if (taskRe.test(line.text)) {
        const textStart = line.from + line.text.search(/\[ \]/);
        const anchor = Math.min(line.to, textStart + 4);
        cmView.dispatch({
          selection: { anchor },
          effects: EditorView.scrollIntoView(anchor, { y: "center" }),
        });
        cmView.focus();
        return true;
      }
    }
    return false;
  }

  onSettled(() => {
    const el = wrapEl;
    if (!el || props.compact) return;
    const runFoldAction = (action: EditorFoldDetail["action"]): string | undefined => {
      if (!cmView) return undefined;
      if (action === "all") {
        const n = foldAll(cmView);
        return n > 0 ? `Folded ${n} section${n === 1 ? "" : "s"}` : "No open sections to fold";
      }
      if (action === "unfoldAll") {
        const n = unfoldAll(cmView);
        return n > 0 ? `Unfolded ${n} section${n === 1 ? "" : "s"}` : "No folded sections to unfold";
      }
      if (action === "more") {
        const n = foldMore(cmView);
        return n > 0 ? `Folded ${n} deeper section${n === 1 ? "" : "s"}` : "Already fully folded";
      }
      if (action === "less") {
        const n = foldLess(cmView);
        return n > 0 ? `Unfolded ${n} section${n === 1 ? "" : "s"}` : "Already fully unfolded";
      }
      const res = toggleFoldAtCursor(cmView);
      return res === "folded"
        ? "Folded section"
        : res === "unfolded"
          ? "Unfolded section"
          : "No foldable heading or list at cursor";
    };
    const onFoldEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<EditorFoldDetail>).detail;
      if (!detail || detail.handled || !cmView) return;
      const activePaneEl = document.querySelector(".canvas-primary-pane.pane-active, .canvas-split-pane.pane-active");
      if (activePaneEl && !activePaneEl.contains(el)) return;
      detail.handled = true;
      detail.message = runFoldAction(detail.action);
    };
    const onCmd = (ev: Event) => {
      const detail = (ev as CustomEvent<EditorCommandDetail>).detail;
      if (!detail || detail.handled) return;
      if (detail.command === "fold:all") {
        if (cmView) {
          detail.handled = true;
          detail.message = runFoldAction("all");
        }
      } else if (detail.command === "unfold:all") {
        if (cmView) {
          detail.handled = true;
          detail.message = runFoldAction("unfoldAll");
        }
      } else if (detail.command === "fold:more") {
        if (cmView) {
          detail.handled = true;
          detail.message = runFoldAction("more");
        }
      } else if (detail.command === "fold:less") {
        if (cmView) {
          detail.handled = true;
          detail.message = runFoldAction("less");
        }
      } else if (detail.command === "fold:toggle-current") {
        if (cmView) {
          detail.handled = true;
          detail.message = runFoldAction("toggle");
        }
      } else if (detail.command === "insert:date" || detail.command === "insert:time") {
        if (cmView && canEdit()) {
          const text = detail.command === "insert:date" ? todayIso() : currentTimeFormatted();
          const sel = cmView.state.selection.main;
          cmView.dispatch({
            changes: { from: sel.from, to: sel.to, insert: text },
            selection: { anchor: sel.from + text.length },
          });
          cmView.focus();
          detail.handled = true;
        }
      } else if (
        detail.command === "link:follow" ||
        detail.command === "link:follow-new-tab" ||
        detail.command === "link:follow-split" ||
        detail.command === "link:inspect"
      ) {
        if (cmView) {
          const hit = findLinkAtPos(cmView.state.doc, cmView.state.selection.main.head);
          detail.handled = true;
          detail.linkHit = hit;
          if (detail.command === "link:inspect") {
            return;
          }
          if (!hit) {
            detail.message = "Place the cursor on a [[wikilink]] or URL first";
          } else if (hit.kind === "url") {
            window.open(hit.url, "_blank", "noopener,noreferrer");
          } else if (detail.command === "link:follow") {
            props.onOpenWikilink?.(hit.target, false);
          } else if (detail.command === "link:follow-new-tab") {
            props.onOpenWikilink?.(hit.target, true);
          }
          // `link:follow-split` resolves & opens in split in AppModals using detail.linkHit.
        }
      } else if (detail.command === "jump:heading" && detail.payload?.heading) {
        jumpToHeading(detail.payload.heading);
        detail.handled = true;
      } else if (detail.command === "jump:next-task") {
        if (cmView) {
          const ok = jumpToNextOpenTask();
          detail.handled = true;
          if (!ok) detail.message = "No open tasks on this page";
        }
      } else if (detail.command === "insert:template" && detail.payload?.template) {
        if (cmView && props.onInsertTemplate && canEdit()) {
          const tpl = detail.payload.template;
          insertTemplateIntoView(cmView, tpl, cmView.state.selection.main.head, props.onInsertTemplate);
          detail.handled = true;
          detail.message = `Inserted template "${tpl.name}"`;
        }
      } else if (detail.command === "composer:extract") {
        if (cmView && canEdit()) {
          const docStr = cmView.state.doc.toString();
          const sel = cmView.state.selection.main;
          const res = !sel.empty
            ? planSelectionExtractSafe(docStr, sel.from, sel.to)
            : planHeadingExtractSafe(docStr, sel.head);
          detail.handled = true;
          if (res.ok) {
            detail.extractPlan = res.plan;
          } else {
            detail.extractPlan = null;
            detail.message = res.reason;
          }
        }
      } else if (detail.command === "composer:apply-extract" && detail.payload?.extractReplace) {
        if (cmView && canEdit()) {
          const { from, to, replacement } = detail.payload.extractReplace;
          const docLen = cmView.state.doc.length;
          const safeFrom = Math.max(0, Math.min(docLen, from));
          const safeTo = Math.max(safeFrom, Math.min(docLen, to));
          cmView.dispatch({
            changes: { from: safeFrom, to: safeTo, insert: replacement },
            selection: { anchor: safeFrom + replacement.length },
          });
          detail.handled = true;
        }
      }
    };
    el.addEventListener(EDITOR_COMMAND_EVENT, onCmd);
    window.addEventListener(EDITOR_FOLD_EVENT, onFoldEvent);
    return () => {
      el.removeEventListener(EDITOR_COMMAND_EVENT, onCmd);
      window.removeEventListener(EDITOR_FOLD_EVENT, onFoldEvent);
    };
  });

  return (
    <div
      ref={(el) => {
        wrapEl = el;
      }}
      data-main-editor={!props.compact ? "true" : undefined}
      class={`md-editor-wrap${dropActive() ? " editor-drop-active" : ""}${typewriterOn() && !props.compact && props.expanded ? " typewriter-mode" : ""}${focusModeOn() && !props.compact ? " focus-spotlight-mode" : ""}${props.locked ? " is-page-locked" : ""}`}
    >
      {/* Collapsible Document Outline / Table of Contents (auto-appears when doc has 2+ headings) */}
      <Show when={!props.hideOutline && !props.compact && docHeadings().length >= 2}>
        <Loading fallback={null}>
          <DocOutline
            compact={props.compact}
            headings={docHeadings()}
            onJump={(text, lineIdx) => jumpToHeading(text, lineIdx)}
          />
        </Loading>
      </Show>
      <input
        ref={(el) => {
          fileInputEl = el;
        }}
        type="file"
        multiple
        accept={fileInputAccept()}
        style="display: none"
        onChange={(e) => {
          const files = e.currentTarget.files ? Array.from(e.currentTarget.files) : [];
          const range = pendingUploadRange ?? undefined;
          pendingUploadRange = null;
          if (files.length > 0 && cmView) {
            void uploadAndInsertFiles(files, cmView, range);
          }
        }}
      />
      <Show when={uploadingCount() > 0}>
        <div class="editor-upload-pill">
          Uploading {uploadingCount()} {uploadingCount() === 1 ? "file" : "files"}…
        </div>
      </Show>

      {/* In-Page Find & Replace Bar (Ctrl+F / Ctrl+H) */}
      <FindReplaceBar find={find} />

      <Show when={props.mode === "preview"}>
        <Loading fallback={<div class="muted" style="padding: 12px 0">Loading preview…</div>}>
          <MarkdownPreview
            value={props.value}
            pageTitle={props.currentNode?.title}
            readOnly={!canEdit()}
            expanded={props.expanded}
            allNodes={props.allNodes}
            blobBaseUrl={props.blobBaseUrl}
            renderEmbed={props.renderEmbed}
            onModeChange={props.onModeChange}
            onOpenWikilink={props.onOpenWikilink}
            onClickTag={props.onClickTag}
            onJumpToHeading={(h) => jumpToHeading(h)}
            onOpenLightbox={(src, alt) => setLightbox({ src, alt })}
            onToggleTask={toggleTaskCheckboxInPreview}
            onToggleCalloutFold={toggleCalloutFoldInPreview}
          />
        </Loading>
      </Show>

      <Show when={props.mode !== "preview"}>
        <div
          class={[
            "md-cm-host",
            props.mode === "live" ? "mode-live" : "mode-source",
            props.expanded ? "expanded" : "",
            props.compact ? "compact" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          ref={(el) => {
            hostEl = el;
          }}
          onMouseMove={(e) => scheduleHoveredProse(e)}
          onMouseLeave={(e) => {
            if (hoverRafId) {
              cancelAnimationFrame(hoverRafId);
              hoverRafId = 0;
              pendingHoverEvent = null;
            }
            if (activeProseDrag() !== null || activeLayoutDrag() !== null) return;
            if (!pointInProseGutterZone(e.clientX, e.clientY)) setHoveredProse(null);
          }}
          onClick={(e) => {
            // Clicking an inline comment highlight opens/focuses that thread
            const commentEl = (e.target as HTMLElement | null)?.closest<HTMLElement>(".cm-md-comment-anchor[data-comment-id]");
            if (commentEl && props.currentNode) {
              const cid = commentEl.dataset.commentId;
              if (cid) {
                window.dispatchEvent(
                  new CustomEvent<OpenInlineCommentDetail>(OPEN_INLINE_COMMENT_EVENT, {
                    detail: { nodeId: props.currentNode.id, commentId: cid },
                  }),
                );
              }
            }
            // Clicking empty space below the last line or embed focuses at the end of the doc
            if (window.getSelection()?.toString()) return;
            if (!cmView || !cmView.state.selection.main.empty) return;
            if (inOwnSlot(e.target)) return;
            const lastChild = cmView.contentDOM.lastElementChild;
            const clickedBelowContent =
              !lastChild || e.clientY >= lastChild.getBoundingClientRect().bottom - 2;
            if (
              e.target === hostEl ||
              e.target === cmView.scrollDOM ||
              e.target === cmView.dom ||
              (e.target === cmView.contentDOM && clickedBelowContent)
            ) {
              focusAtBottomOfEditor();
            }
          }}
        >
          <Show when={hoveredProse()}>
            {(h) => {
              let didDragGrip = false;
              const resolveGutterRange = (cur: { line: number; label: string }) => {
                let srcLine = cur.line;
                let endLine = cur.line;
                let label = cur.label;
                if (cmView) {
                  const sel = cmView.state.selection.main;
                  const doc = cmView.state.doc;
                  if (!sel.empty) {
                    const from0 = doc.lineAt(sel.from).number - 1;
                    const toPos =
                      sel.to > sel.from && doc.lineAt(sel.to).from === sel.to ? sel.to - 1 : sel.to;
                    const to0 = doc.lineAt(toPos).number - 1;
                    if (to0 > from0 && cur.line >= from0 && cur.line <= to0) {
                      srcLine = from0;
                      endLine = to0;
                      label = `${doc.line(from0 + 1).text.trim()} (+${to0 - from0} lines)`;
                      return { srcLine, endLine, label };
                    }
                  }
                  const foldedEnd = foldedHeadingEndLine(cmView.state, cur.line + 1);
                  if (foldedEnd !== null) {
                    endLine = foldedEnd;
                    label = `${cur.label} (section)`;
                  }
                }
                return { srcLine, endLine, label };
              };
              return (
                <div
                  class={h().isHeading ? "prose-gutter-controls is-heading" : "prose-gutter-controls"}
                  style={{ top: `${h().top}px` }}
                >
                  <button
                    type="button"
                    class="prose-gutter-add"
                    title="Click to insert a block below"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!cmView) return;
                      insertSlashLineAfter(cmView, h().line);
                    }}
                  >
                    +
                  </button>
                  <button
                    type="button"
                    class={
                      copiedGutterLine() === resolveGutterRange(h()).srcLine
                        ? "prose-gutter-link copied"
                        : "prose-gutter-link"
                    }
                    title={
                      copiedGutterLine() === resolveGutterRange(h()).srcLine
                        ? "Copied block link!"
                        : "Copy block link [[Page#^id]]"
                    }
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      const { srcLine } = resolveGutterRange(h());
                      copyGutterBlockLink(srcLine);
                    }}
                  >
                    {copiedGutterLine() === resolveGutterRange(h()).srcLine ? (
                      "✓"
                    ) : (
                      <svg
                        width="11"
                        height="11"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                      </svg>
                    )}
                  </button>
                  <span
                    class={h().isHeading ? "prose-gutter-grip is-heading" : "prose-gutter-grip"}
                    title="Click for block menu · Drag to move or drop beside for columns"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      didDragGrip = false;
                      const cur = h();
                      const { srcLine, endLine, label } = resolveGutterRange(cur);
                      startLayoutPointerDrag(
                        e,
                        {
                          kind: "prose",
                          line: srcLine,
                          endLine: endLine > srcLine ? endLine : undefined,
                          label,
                        },
                        {
                          onStart: () => {
                            didDragGrip = true;
                            setBlockMenu(null);
                          },
                          onEnd: () => {
                            setBlockDropHint(null);
                            setHoveredProse(null);
                          },
                        },
                      );
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (didDragGrip) {
                        didDragGrip = false;
                        return;
                      }
                      const cur = h();
                      const { srcLine, endLine } = resolveGutterRange(cur);
                      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      setBlockMenu({
                        left: rect.left,
                        top: rect.bottom + 4,
                        startLine: srcLine,
                        endLine,
                      });
                    }}
                  >
                    <IconGripVertical size={14} />
                  </span>
                </div>
              );
            }}
          </Show>
          <Show when={blockDropHint()?.kind === "line"}>
            <div
              class="editor-block-drop-line"
              style={{ top: `${(blockDropHint() as { kind: "line"; y: number }).y}px` }}
            />
          </Show>
          <Show
            when={
              blockDropHint()?.kind === "side"
                ? (blockDropHint() as { kind: "side"; side: "left" | "right"; top: number; height: number })
                : null
            }
          >
            {(hint) => (
              <div
                class={`editor-block-drop-col ${hint().side}`}
                style={{ top: `${hint().top}px`, height: `${hint().height}px` }}
              />
            )}
          </Show>
        </div>
        <Show when={!props.compact && props.tailPad !== false}>
          <div
            ref={(el) => {
              tailPadEl = el;
            }}
            class={blockDropHint()?.kind === "tail" ? "md-tail-pad block-drop-tail" : "md-tail-pad"}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              focusAtBottomOfEditor();
            }}
            onDragOver={(e) => {
              if (isBlockDrag(e) || isProseDrag(e)) {
                e.preventDefault();
                e.stopPropagation();
                if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                setBlockDropHint({ kind: "tail" });
                return;
              }
              if (activeNodeDrag() && props.onDropNodesIntoEditor) {
                e.preventDefault();
                if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                setDropActive(true);
              }
            }}
            onDragLeave={() => {
              setDropActive(false);
              if (blockDropHint()?.kind === "tail") setBlockDropHint(null);
            }}
            onDrop={(e) => {
              setDropActive(false);
              setBlockDropHint(null);
              if (isBlockDrag(e)) {
                e.preventDefault();
                e.stopPropagation();
                const blockId = Number(e.dataTransfer!.getData(BLOCK_DRAG_TYPE));
                if (!Number.isFinite(blockId) || blockId === 0) return;
                const lineCount = cmView ? cmView.state.doc.lines : props.value.split("\n").length;
                props.onDropBlockAtLine!(blockId, lineCount);
                return;
              }
              if (isProseDrag(e)) {
                const srcLine = readDraggedProseLine(e);
                clearProseDrag();
                if (srcLine !== null && props.onDropProseAtLine) {
                  e.preventDefault();
                  e.stopPropagation();
                  const lineCount = cmView ? cmView.state.doc.lines : props.value.split("\n").length;
                  props.onDropProseAtLine(srcLine, lineCount, "below");
                  return;
                }
              }
              const ids = readDraggedNodeIds(e);
              if (ids.length > 0 && props.onDropNodesIntoEditor) {
                e.preventDefault();
                e.stopPropagation();
                clearNodeDrag();
                void props.onDropNodesIntoEditor(ids, {});
              }
            }}
          >
            <Show when={endsWithEmbedRow()}>
              <span class="md-tail-hint">Click here to continue writing below…</span>
            </Show>
          </div>
        </Show>
        <Show when={props.vimMode && !props.onVimStatusChange}>
          <div
            class={`vim-bottom-bar inline-vim-bar mode-${vimStatus().toLowerCase()}`}
            title="Vim mode active · :w to save · Esc for Normal mode"
          >
            <div class="vim-bottom-left">
              <span class="vim-bottom-badge">{vimStatus()}</span>
            </div>
          </div>
        </Show>
        <Show when={props.mode === "live" && props.renderEmbed}>
          <For each={embedMounts()}>
            {(m) => (
              <Portal mount={m.el}>
                {props.renderEmbed!(m.blockId, {
                  exitUp: () => focusAroundEmbed(m.blockId, "above"),
                  exitDown: () => focusAroundEmbed(m.blockId, "below"),
                })}
              </Portal>
            )}
          </For>
        </Show>
      </Show>

      {/* Floating Selection Formatting Toolbar */}
      <SelectionToolbar
        bar={selectionBar()}
        run={(command) => cmView && command(cmView)}
        onAddInlineComment={
          canEdit() && props.currentNode && props.onSaveComments
            ? (commentText) => {
                if (!cmView || !props.currentNode || !props.onSaveComments) return;
                const sel = cmView.state.selection.main;
                const quote = cmView.state.sliceDoc(sel.from, sel.to).trim();
                const existing = parsePageComments(props.currentNode.props[PAGE_COMMENTS_PROP_KEY]);
                const author = currentUser()?.username || "You";
                const next = addPageComment(existing, author, commentText, undefined, {
                  quote: quote || undefined,
                });
                const addedId = next[next.length - 1]?.id;
                props.onSaveComments(props.currentNode, serializePageComments(next));
                setSelectionBar(null);
                window.dispatchEvent(
                  new CustomEvent<OpenInlineCommentDetail>(OPEN_INLINE_COMMENT_EVENT, {
                    detail: { nodeId: props.currentNode.id, commentId: addedId, quote },
                  }),
                );
              }
            : undefined
        }
        onExtract={
          !props.compact && props.expanded && canEdit() && props.currentNode
            ? () => {
                if (!cmView || !props.currentNode) return;
                const sel = cmView.state.selection.main;
                const res = planSelectionExtractSafe(cmView.state.doc.toString(), sel.from, sel.to);
                if (!res.ok) return;
                setSelectionBar(null);
                window.dispatchEvent(
                  new CustomEvent<OpenExtractDetail>(OPEN_EXTRACT_EVENT, {
                    detail: {
                      nodeId: props.currentNode.id,
                      plan: res.plan,
                      fromPeek: Boolean(wrapEl?.closest(".peek-backdrop")),
                    },
                  }),
                );
              }
            : undefined
        }
      />

      {/* Prose Block Action Menu (opened by clicking ⋮⋮) */}
      <ProseBlockMenu
        menu={blockMenu()}
        onClose={() => setBlockMenu(null)}
        onTurnInto={(target) => {
          const m = blockMenu();
          if (!cmView || !m) return;
          turnLineRangeInto(cmView, m.startLine, m.endLine, target);
        }}
        onApplyColor={(kind, color) => {
          const m = blockMenu();
          if (!cmView || !m) return;
          applyInlineColor(cmView, kind, color, { start: m.startLine, end: m.endLine });
        }}
        onDuplicate={() => {
          const m = blockMenu();
          if (!cmView || !m) return;
          duplicateLineRange(cmView, m.startLine, m.endLine);
        }}
        onCopyBlockLink={() => {
          const m = blockMenu();
          if (!cmView || !m) return;
          const blockId = ensureLineBlockId(cmView, m.startLine);
          const title = props.currentNode?.title ?? "";
          const ref = title ? `[[${title}#^${blockId}]]` : `[[#^${blockId}]]`;
          void writeClipboardText(ref);
        }}
        onExtract={
          !props.compact && props.expanded && canEdit() && props.currentNode
            ? () => {
                const m = blockMenu();
                if (!cmView || !m || !props.currentNode) return;
                const doc = cmView.state.doc;
                const from = doc.line(Math.max(1, Math.min(doc.lines, m.startLine + 1))).from;
                const to = doc.line(Math.max(1, Math.min(doc.lines, m.endLine + 1))).to;
                const res = planSelectionExtractSafe(doc.toString(), from, to);
                if (!res.ok) return;
                window.dispatchEvent(
                  new CustomEvent<OpenExtractDetail>(OPEN_EXTRACT_EVENT, {
                    detail: {
                      nodeId: props.currentNode.id,
                      plan: res.plan,
                      fromPeek: Boolean(wrapEl?.closest(".peek-backdrop")),
                    },
                  }),
                );
              }
            : undefined
        }
        onDelete={() => {
          const m = blockMenu();
          if (!cmView || !m) return;
          deleteLineRange(cmView, m.startLine, m.endLine);
        }}
      />

      {/* Touch-Native Mobile Markdown Toolbar (CSS-shown on narrow/touch screens while focused) */}
      <TouchFormatToolbar
        visible={editorFocused() && props.mode !== "preview" && canEdit()}
        onAttach={props.onUploadFile ? () => triggerFileUploadPicker("*/*") : undefined}
        run={(command) => cmView && command(cmView)}
      />

      {/* Caret-Anchored Floating [[Wikilink]] Autocomplete Menu (+ Create on-the-fly!) */}
      <WikilinkSuggestMenu ac={ac} />

      {/* URL Paste Choice Pill (Keep as Link · Create Embed · Create Bookmark) */}
      <Show when={pasteEmbedOffer()}>
        {(offer) => (
          <Portal>
            <div
              class="paste-embed-popover"
              style={{
                position: "fixed",
                left: `${offer().left}px`,
                top: `${offer().top}px`,
                "z-index": "125",
              }}
              onMouseDown={(e) => e.preventDefault()}
            >
              <Show when={offer().embedInfo}>
                {(info) => (
                  <button
                    type="button"
                    class="paste-embed-btn is-primary"
                    onClick={() => applyPasteOffer("embed")}
                  >
                    ▶ Embed {info().providerLabel}
                  </button>
                )}
              </Show>
              <button
                type="button"
                class={offer().embedInfo ? "paste-embed-btn" : "paste-embed-btn is-primary"}
                onClick={() => applyPasteOffer("bookmark")}
              >
                🔖 Bookmark
              </button>
              <button
                type="button"
                class="paste-embed-btn muted"
                title="Keep as plain link (Esc)"
                onClick={() => clearPasteOffer()}
              >
                Link
              </button>
            </div>
          </Portal>
        )}
      </Show>

      {/* Caret-Anchored Floating / Slash Command Menu */}
      <SlashMenu ac={ac} />

      {/* Inline /ai Command Bar */}
      <AiPromptPopover
        open={aiBarOpen()}
        initialMode={aiBarMode()}
        selectedText={aiSelectedText()}
        surroundingContext={aiSurroundingCtx()}
        onLoadProviders={async () => {
          const b = getAiBridge();
          return b ? await b.listProviders() : { default_connection: "", connections: [], packs: [] };
        }}
        onRunAi={async (input) => {
          const b = getAiBridge();
          if (!b) return { ok: false, answer: "", text: "", model: "", connection: "", provider: "", error: "AI is unavailable offline", citations: [] };
          return await b.complete(input);
        }}
        onInsert={insertAiResult}
        onOpenAiSettings={() => {
          setAiBarOpen(false);
          getAiBridge()?.openSettings();
        }}
        onClose={() => {
          setAiBarOpen(false);
          cmView?.focus();
        }}
      />

      {/* Caret-Anchored Floating #tag / @date / !priority Menu */}
      <TokenSuggestMenu ac={ac} />

      {/* Quiet Word / Character / Reading-Time & Target Footer */}
      <DocStatsBar
        visible={Boolean(!props.compact && props.expanded)}
        text={props.value}
        selectionText={selectionText()}
        currentNode={props.currentNode}
        onSetWordGoal={props.onSetWordGoal}
      />

      <Show when={props.expanded && props.linkPanels !== false}>
        <Loading fallback={null}>
          {/* Backlinks Footer (visible in expanded docs when references exist) */}
          <BacklinksPanel
            expanded={true}
            backlinks={props.backlinks}
            onOpenNode={props.onOpenNode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
          />

          {/* Outgoing Links Footer (resolved & unresolved [[wikilinks]]) */}
          <OutgoingLinksPanel
            expanded={true}
            currentNode={props.currentNode}
            allNodes={props.allNodes}
            onOpenNode={props.onOpenNode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onOpenWikilink={props.onOpenWikilink}
          />

          {/* Unlinked Mentions Footer (computed lazily when expanded — 0ms cost on open/save) */}
          <UnlinkedMentionsPanel
            expanded={true}
            currentNode={props.currentNode}
            allNodes={props.allNodes}
            onOpenNode={props.onOpenNode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onLinkUnlinkedMention={props.onLinkUnlinkedMention}
          />

          {/* Reverse / Two-Way Relations Footer */}
          <ReverseRelationsPanel
            expanded={true}
            groups={props.incomingRelations}
            onOpenNode={props.onOpenNode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onLinkItem={props.onLinkRelationItem}
            onUnlinkItem={props.onUnlinkRelationItem}
            onCreateLinkedItem={props.onCreateRelationItem}
          />

          {/* Lightweight Page Discussion / Comments */}
          <PageCommentsPanel
            expanded={true}
            currentNode={props.currentNode}
            onSaveComments={props.onSaveComments}
            askConfirm={props.askConfirm}
            onToast={props.onToast}
          />
        </Loading>
      </Show>
      {/* Image Lightbox Modal */}
      <ImageLightbox lightbox={lightbox()} onClose={() => setLightbox(null)} />
    </div>
  );
}
