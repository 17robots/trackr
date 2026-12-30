// The peek: a page shown over the one on screen, as a centered card or a side
// panel. It has the page's header, ⋯ menu and properties, all editable, and a
// short read-only preview of the body. Enter or ⤢ opens the full page, where
// the body is edited.

import "./styles/04-page-peek.css";
import { createEffect, createMemo, createSignal, For, lazy, Loading, Match, merge, onCleanup, onSettled, Show, Switch } from "solid-js";
import {
  isCanvasBlock,
  isComputedField,
  isImageMime,
  isTemplateNode,
  parseFlatDcf,
  type Attachment,
  type CollectionFieldSpec,
  type PageBlock,
  type Model,
  type ModelForm,
  type PropValue,
  type TrackrNode,
} from "./api";
import {
  createBlockSurface,
  type BlockArrangement,
  type BlockHandlers,
  type BlockSurfaceProps,
} from "./canvas/blockSurface";
import { createCanvasModel } from "./canvas/canvasModel";
import { isPageTile, pageTileTargetId } from "./pageTile";
import { downloadCanvasFile, parseCanvasDocument } from "./canvasDiagram";
import { bodyRows, normalizeBlockMarkers, stripAllEmbedMarkers } from "./docEmbeds";
import { PageHeader } from "./PageHeader";
import { PageMenu } from "./PageMenu";
import { IconPaperclip } from "./Icons";
import { runPageKey, type PageKeyActions } from "./pageKeys";
import {
  loadPropsCollapsed,
  pageCustomKeys,
  pageModelFields,
  pageVisibleModelFields,
  PagePropertiesPanel,
  savePropsCollapsed,
} from "./PagePropertiesPanel";
import { peekBlockItem, peekCanvasSummary, peekCollectionRows } from "./pagePeekPreview";
import { isCollectionPage, viewSwitchBlocked, type PageView } from "./pageView";
import { EDITOR_COMMAND_EVENT, type EditorCommandDetail } from "./editor/editorCommands";
import { applyTranscludedBodyEditPreservingEmbeds } from "./editor/transclusion";
import { canEdit } from "./app/access";
import { isSameLogicalNode } from "./app/optimisticNodes";

const MarkdownPreview = lazy(() => import("./editor/ReadingView"), { export: "MarkdownPreview" });
const MarkdownEditor = lazy(() => import("./MarkdownEditor"), { export: "MarkdownEditor" });

/** A key the full page should act on once the peek has opened it. */
export type PeekEditKey = "i" | "a" | "o" | "c";

export interface PagePeekProps {
  node: TrackrNode;
  /** How the page shows in full; the preview follows it. */
  view: PageView;
  mode: "center" | "side";
  allNodes: TrackrNode[];
  allBlocks?: PageBlock[];
  docBlocks?: PageBlock[];
  blockHandlers?: BlockHandlers;
  formsByModel: Record<string, ModelForm>;
  availableModels?: Model[];
  collectionFields?: CollectionFieldSpec[];
  blobBaseUrl?: string;
  siblingNodes?: TrackrNode[];
  onSelectSibling?: (node: TrackrNode) => void;
  isPinned?: boolean;
  onTogglePin?: (node: TrackrNode) => void;
  defaultFullWidth?: boolean;
  nodeWorkflowCount?: number;
  collectionBadgeLabel?: string;
  onMoveToCollection?: (node: TrackrNode) => void;
  onUpdateTitle: (node: TrackrNode, title: string) => void;
  onUpdateBody: (node: TrackrNode, body: string) => void;
  onUploadFile?: (file: File, nodeId: number) => Promise<Attachment | null>;
  onUpdateProp: (node: TrackrNode, key: string, val: PropValue) => void;
  onAddCollectionProperty?: (node: TrackrNode, spec: CollectionFieldSpec) => void;
  onQuickCreateInSourceCollection?: (sourceBlockId: number, title: string) => Promise<void>;
  onUpdateModels?: (node: TrackrNode, nextModels: string[]) => void;
  onEditModel?: (modelName: string) => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenWikilink: (targetTitle: string, inNewTab?: boolean) => void;
  onClickTag?: (tag: string) => void;
  onRunReportById?: (reportId: number) => void;
  onSaveAsTemplate?: (node: TrackrNode) => void;
  onChangeView?: (node: TrackrNode, view: PageView) => void;
  onOpenNodeSettings?: (node: TrackrNode) => void;
  onOpenLocalGraph?: (node: TrackrNode) => void;
  onDelete: (node: TrackrNode) => Promise<void>;
  onNewChildPage?: (parent: TrackrNode) => Promise<TrackrNode | null>;
  /** Opens the full page in the current tab, passing on a key to act on there. */
  onOpenFull: (edit?: PeekEditKey) => void;
  onChangeMode: (mode: "center" | "side") => void;
  onClose: () => void;
  onToast?: (msg: string, canUndo?: boolean, durationMs?: number) => void;
  askConfirm?: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
}

export function PagePeek(props: PagePeekProps) {
  const [titleDraft, setTitleDraft] = createSignal<string | null>(null);
  const [bodyDraft, setBodyDraft] = createSignal<string | null>(null);
  const [inlineEditing, setInlineEditing] = createSignal(false);
  const [uploadingFile, setUploadingFile] = createSignal(false);
  let peekRootEl: HTMLDivElement | undefined;
  let peekFileInputEl: HTMLInputElement | undefined;
  // -1 none, 0 the title, 1..n the property rows, n+1 "+ Add property".
  const [focusedSlot, setFocusedSlot] = createSignal(-1);
  const [propsCollapsed, setPropsCollapsedRaw] = createSignal(loadPropsCollapsed());
  const [modelPickerTick, setModelPickerTick] = createSignal(0);
  const [coverPickerTick, setCoverPickerTick] = createSignal(0);
  const [iconPickerTick, setIconPickerTick] = createSignal(0);
  const [descEditTick, setDescEditTick] = createSignal(0);
  const [startAddTick, setStartAddTick] = createSignal(0);
  const [cut, setCut] = createSignal(false);
  let titleInputEl: HTMLInputElement | undefined;
  let previewBox: HTMLDivElement | undefined;
  let previewInner: HTMLDivElement | undefined;
  // Escape in the title drops the draft; a plain flag because blur runs before the write lands.
  let titleCancelled = false;

  function setPropsCollapsed(next: boolean) {
    setPropsCollapsedRaw(next);
    savePropsCollapsed(next);
  }

  const modelFields = createMemo(() => pageModelFields(props.node, props.formsByModel, props.collectionFields));
  const customKeys = createMemo(() => pageCustomKeys(props.node, modelFields()));
  const [panelVisibleModelFields, setPanelVisibleModelFields] = createSignal<ReturnType<typeof pageModelFields> | null>(null);
  const visibleModelFields = createMemo(
    () =>
      panelVisibleModelFields() ??
      pageVisibleModelFields(props.node, modelFields(), customKeys(), false),
  );
  const visiblePropCount = () => (propsCollapsed() ? 0 : visibleModelFields().length + customKeys().length);
  const addPropSlot = () => visiblePropCount() + 1;

  // The page the drafts belong to; the peek can step to a sibling before blur.
  let draftOwner: TrackrNode = props.node;
  function flushTitle() {
    const d = titleDraft();
    setTitleDraft(null);
    if (d !== null && d.trim() && d.trim() !== draftOwner.title) props.onUpdateTitle(draftOwner, d.trim());
  }
  function mergeBodyWithPreservedEmbeds(owner: TrackrNode, nextProse: string): string {
    return applyTranscludedBodyEditPreservingEmbeds(owner.body_md, nextProse);
  }
  function flushBody() {
    const b = bodyDraft();
    setBodyDraft(null);
    if (b === null) return;
    const merged = mergeBodyWithPreservedEmbeds(draftOwner, b);
    if (merged !== draftOwner.body_md) props.onUpdateBody(draftOwner, merged);
  }
  async function handleInlineAttach(file: File) {
    if (!props.onUploadFile || uploadingFile()) return;
    setUploadingFile(true);
    try {
      const target = node();
      const att = await props.onUploadFile(file, target.id);
      if (!att) return;
      const md = isImageMime(att.mime_type, att.filename)
        ? `![${att.filename}](${att.url})`
        : `[${att.filename}](${att.url})`;
      const cur = bodyDraft() ?? stripAllEmbedMarkers(target.body_md);
      const nextDraft = cur.trim() ? `${cur.trimEnd()}\n\n${md}` : md;
      setBodyDraft(nextDraft);
      const merged = mergeBodyWithPreservedEmbeds(target, nextDraft);
      props.onUpdateBody(target, merged);
    } finally {
      setUploadingFile(false);
    }
  }
  function flushAll() {
    flushTitle();
    flushBody();
  }
  const node = () => props.node;
  createEffect(
    () => props.node,
    (n) => {
      if (!isSameLogicalNode(n.id, draftOwner.id)) {
        flushAll();
        setInlineEditing(false);
        setFocusedSlot(-1);
      }
      draftOwner = n;
    },
  );
  onCleanup(() => flushAll());

  const isFullWidth = () => {
    const raw = node().props.full_width;
    if (raw === true || raw === "true") return true;
    if (raw === false || raw === "false") return false;
    return Boolean(props.defaultFullWidth);
  };
  const isTitleHidden = () =>
    node().props._hide_title === true || node().props._hide_title === "true";

  function setTitleHidden(next: boolean) {
    safeUpdateProp(node(), "_hide_title", next ? "true" : "");
  }

  function setFullWidth(next: boolean) {
    props.onUpdateProp(node(), "full_width", next === Boolean(props.defaultFullWidth) ? "" : next);
  }

  const parent = () =>
    node().parent_id !== null ? (props.allNodes.find((n) => n.id === node().parent_id) ?? null) : null;
  const pageBlocks = createMemo(() =>
    (props.allBlocks ?? []).filter((b) => b.container_id === node().id && isCanvasBlock(b)),
  );

  function openFull(edit?: PeekEditKey) {
    flushAll();
    setInlineEditing(false);
    props.onOpenFull(props.view === "text" ? edit : undefined);
  }

  function close() {
    flushAll();
    setInlineEditing(false);
    props.onClose();
  }

  function stepSibling(delta: -1 | 1): boolean {
    const list = props.siblingNodes ?? [];
    if (list.length <= 1 || !props.onSelectSibling) return false;
    const idx = list.findIndex((n) => n.id === node().id);
    if (idx < 0) return false;
    const next = list[(idx + delta + list.length) % list.length];
    if (!next || next.id === node().id) return false;
    flushAll();
    setInlineEditing(false);
    props.onSelectSibling(next);
    return true;
  }

  function focusSlot(idx: number) {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest(".page-peek .page-header, .page-peek .page-props-section")) {
      active.blur();
    }
    const clamped = Math.max(0, Math.min(addPropSlot(), idx));
    setFocusedSlot(clamped);
    queueMicrotask(() => {
      document.querySelector(`.peek-panel [data-item-slot="${clamped}"]`)?.scrollIntoView({ block: "nearest" });
    });
  }

  function rename() {
    setFocusedSlot(0);
    titleInputEl?.focus();
    titleInputEl?.select();
  }

  // n: a child page. A text page links to it at the end of its text, as on its full page.
  async function newChildPage(inNewTab = false) {
    flushTitle();
    const host = node();
    const made = await props.onNewChildPage?.(host);
    if (!made) return;
    if (props.view === "text") {
      const link = `[[${made.title}]]`;
      const cur = host.body_md;
      props.onUpdateBody(host, cur.trim() ? `${cur.trimEnd()}\n\n${link}\n` : `${link}\n`);
    }
    if (inNewTab && props.onOpenNodeNewTab) props.onOpenNodeNewTab(made);
    else props.onOpenNode(made);
  }

  // The page keys (pageKeys.ts) as a peek does them: the body is edited on the full
  // page, so typing keys open it; u and Backspace close the peek.
  function pageKeyActions(): PageKeyActions {
    return {
      editText: (how) => openFull(how),
      addChecklist: () => openFull("c"),
      openModelPicker: props.onUpdateModels
        ? () => setModelPickerTick((t) => t + 1)
        : undefined,
      stepSibling,
      changeDisplayMode: (m) => (m === "full" ? openFull() : props.onChangeMode(m)),
      addProperty: () => setStartAddTick((t) => t + 1),
      togglePin: props.onTogglePin ? () => props.onTogglePin?.(node()) : undefined,
      rename,
      deletePage: () => void props.onDelete(node()),
      newChildPage: props.onNewChildPage ? () => void newChildPage() : undefined,
      openParent: close,
    };
  }

  function isTyping(t: HTMLElement | null): boolean {
    return Boolean(
      t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable ||
          t.closest("[contenteditable='true'], .cm-editor, .base-popover")),
    );
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.defaultPrevented) return;
    if (document.querySelector(".modal-backdrop")) return;
    const t = e.target instanceof HTMLElement ? e.target : null;
    const mod = e.metaKey || e.ctrlKey;
    const stop = () => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };

    if (
      e.altKey &&
      !mod &&
      (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown")
    ) {
      const dir = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1;
      if (stepSibling(dir)) stop();
      return;
    }
    if (mod && e.shiftKey && !e.altKey && e.key === "Enter" && props.onOpenNodeNewTab) {
      stop();
      flushTitle();
      props.onOpenNodeNewTab(node());
      return;
    }
    if (mod || e.altKey || isTyping(t)) return;

    if (e.key === "Escape" && focusedSlot() === 0) {
      stop();
      setFocusedSlot(-1);
      return;
    }
    if (runPageKey(e, pageKeyActions())) return;

    const low = e.key.toLowerCase();
    if (e.key === "ArrowDown" || low === "j") {
      stop();
      focusSlot(focusedSlot() < 0 ? 0 : focusedSlot() + 1);
      return;
    }
    if (e.key === "ArrowUp" || low === "k") {
      stop();
      focusSlot(focusedSlot() <= 0 ? 0 : focusedSlot() - 1);
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      stop();
      // The highlighted title renames, as on the full page; otherwise Enter opens the page.
      if (focusedSlot() === 0) {
        if (canEdit()) rename();
      } else if (focusedSlot() === addPropSlot()) {
        if (canEdit()) setStartAddTick((x) => x + 1);
      } else openFull();
      return;
    }
    if (low === "p") {
      stop();
      setPropsCollapsed(!propsCollapsed());
      return;
    }
    if (e.shiftKey && low === "w") {
      stop();
      setFullWidth(!isFullWidth());
      return;
    }
    if (e.key === "Delete") {
      stop();
      if (!canEdit()) return;
      const slot = focusedSlot();
      if (slot === 0) {
        void props.onDelete(node());
        return;
      }
      if (propsCollapsed() || isPageLocked()) return;
      const visModel = visibleModelFields();
      const mLen = visModel.length;
      if (slot >= 1 && slot <= mLen) {
        const f = visModel[slot - 1];
        if (f && !isComputedField(f)) safeUpdateProp(node(), f.name, f.widget === "checkbox" ? false : "");
      } else if (slot > mLen && slot <= mLen + customKeys().length) {
        const k = customKeys()[slot - mLen - 1];
        if (k) safeUpdateProp(node(), k, "");
      }
    }
  }

  onSettled(() => {
    // Ctrl/⌘+Enter opens the full page even from inside the title or a property box.
    const onCaptureKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector(".modal-backdrop")) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t?.closest(".base-popover, .page-prop-add-box")) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        openFull();
      }
    };
    // Ctrl/⌘+N / Alt+N (app/keyboard.ts) makes a child page of the page in the peek.
    const onNewChildRequest = (e: Event) => {
      if (e.defaultPrevented || !props.onNewChildPage) return;
      e.preventDefault();
      const inNewTab = Boolean((e as CustomEvent<{ inNewTab?: boolean }>).detail?.inNewTab);
      void newChildPage(inNewTab);
    };
    const measure = () => {
      if (previewBox && previewInner) setCut(previewInner.scrollHeight > previewBox.clientHeight + 2);
    };
    const ro = new ResizeObserver(measure);
    if (previewBox) ro.observe(previewBox);
    if (previewInner) ro.observe(previewInner);
    measure();
    window.addEventListener("keydown", onCaptureKeyDown, { capture: true });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("trackr:new-child-page", onNewChildRequest);
    return () => {
      ro.disconnect();
      window.removeEventListener("keydown", onCaptureKeyDown, { capture: true });
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("trackr:new-child-page", onNewChildRequest);
    };
  });

  const siblingIndex = () => (props.siblingNodes ?? []).findIndex((n) => n.id === node().id);
  const isTemplate = () => isTemplateNode(node());
  const viewBlocked = (v: PageView) => viewSwitchBlocked(props.view, v, node().body_md);

  const isPageLocked = () => node().props._page_locked === "true";
  function togglePageLock() {
    props.onUpdateProp(node(), "_page_locked", isPageLocked() ? "" : "true");
  }
  function safeUpdateProp(target: TrackrNode, key: string, val: PropValue) {
    if (isPageLocked() && key !== "_page_locked") return;
    props.onUpdateProp(target, key, val);
  }

  const canInlineEditBody = () =>
    props.view === "text" && canEdit() && !isPageLocked();

  function startInlineEdit() {
    if (!canInlineEditBody()) {
      openFull(props.view === "text" ? "i" : undefined);
      return;
    }
    const initialDraft =
      pageBlocks().length > 0 ? stripAllEmbedMarkers(node().body_md) : node().body_md;
    setBodyDraft(initialDraft);
    setInlineEditing(true);
    queueMicrotask(() => {
      const cm = previewBox?.querySelector(".cm-content") as HTMLElement | null;
      cm?.focus();
    });
  }

  function stopInlineEdit() {
    flushBody();
    setInlineEditing(false);
  }

  const textBody = createMemo(() =>
    normalizeBlockMarkers(bodyDraft() ?? node().body_md, props.docBlocks ?? []),
  );
  const collectionRows = createMemo(() =>
    peekCollectionRows(node(), pageBlocks(), props.allNodes, props.allBlocks ?? [], props.formsByModel),
  );
  const canvasSummary = createMemo(() => peekCanvasSummary(node().body_md));

  const peekBlockModel = createCanvasModel({
    get blocks() { return props.docBlocks ?? pageBlocks(); },
    get allBlocks() { return props.allBlocks ?? []; },
    get allNodes() { return props.allNodes; },
  });
  const peekNoArrangement: BlockArrangement = {
    place: () => null,
    dropOnBlock: () => {},
    moveVertical: () => {},
    moveHorizontal: () => {},
    makeFullWidth: () => {},
    equalizeRow: () => {},
    remove: (blockId) => props.blockHandlers?.onDeleteBlock(blockId),
  };
  const peekSurface = props.blockHandlers
    ? createBlockSurface({
        props: merge(props.blockHandlers, {
          get page() { return node(); },
          get blocks() { return props.docBlocks ?? pageBlocks(); },
          editMode: canEdit(),
          paneActive: true,
          onExpandBlock: () => openFull(),
          onOpenNode: (target: TrackrNode) => props.onOpenNode(target),
        }) as BlockSurfaceProps,
        model: peekBlockModel,
        arrangement: peekNoArrangement,
        isBlockFocused: () => false,
        setFocusedBlockId: () => {},
        isFullPageDb: () => false,
        expandedBlock: () => null,
        blockExit: () => undefined,
      })
    : null;

  // Embedded collections (and linked collection page tiles) render live inside Peek so
  // inline tables (like a Gifts table inside a Calendar event) work without leaving the popup.
  function embedChips(lead: number) {
    const row = bodyRows(textBody()).find((r) => r.lead === lead);
    const ids = row ? row.row.flatMap((c) => c.ids) : [lead];
    return (
      <For each={ids}>
        {(blockId) => {
          if (blockId < 0) {
            const text = row?.texts.get(blockId) ?? "";
            return (
              <Show when={text.trim()}>
                <div class="page-peek-item page-peek-embed page-peek-text-cell">
                  <span class="page-peek-item-icon">¶</span>
                  <span class="page-peek-item-title">{stripAllEmbedMarkers(text).replace(/\s+/g, " ").slice(0, 140)}</span>
                </div>
              </Show>
            );
          }
          const blk = (props.allBlocks ?? []).find((b) => b.id === blockId);
          if (!blk) return null;
          if (peekSurface) {
            if (blk.kind === "collection") {
              return (
                <div
                  class="page-peek-live-embed"
                  onClick={(e) => e.stopPropagation()}
                >
                  {peekSurface.renderCollectionBase(blk, false)}
                </div>
              );
            }
            if (isPageTile(blk)) {
              const targetId = pageTileTargetId(parseFlatDcf(blk.config_dcf));
              const targetNode = targetId > 0 ? props.allNodes.find((n) => n.id === targetId) : undefined;
              if (targetNode && isCollectionPage(targetNode)) {
                const linkedCol = (props.allBlocks ?? []).find(
                  (b) => b.container_id === targetNode.id && b.kind === "collection",
                );
                if (linkedCol) {
                  return (
                    <div
                      class="page-peek-live-embed"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {peekSurface.renderCollectionBase(linkedCol, false, blk)}
                    </div>
                  );
                }
              }
            }
          }
          const item = peekBlockItem(blk, props.allNodes, props.allBlocks ?? []);
          return (
            <div class="page-peek-item page-peek-embed">
              <span class="page-peek-item-icon">{item.icon}</span>
              <span class="page-peek-item-title">{item.title}</span>
              <span class="page-peek-item-meta">{item.meta}</span>
            </div>
          );
        }}
      </For>
    );
  }

  function renderMenu() {
    return (
      <PageMenu
        page={() => ({ ...node(), title: titleDraft() ?? node().title })}
        view={props.view}
        allNodes={props.allNodes}
        allBlocks={props.allBlocks ?? []}
        onRunReport={props.onRunReportById}
        onBeforeAction={flushTitle}
        onChangeView={props.onChangeView ? (v) => props.onChangeView?.(node(), v) : undefined}
        viewBlockedReason={viewBlocked}
        onOpenNewTab={props.onOpenNodeNewTab ? () => props.onOpenNodeNewTab?.(node()) : undefined}
        onOpenSettings={props.onOpenNodeSettings ? () => props.onOpenNodeSettings?.(node()) : undefined}
        settingsCount={props.nodeWorkflowCount}
        onOpenGraph={props.onOpenLocalGraph ? () => props.onOpenLocalGraph?.(node()) : undefined}
        onOpenCoverPicker={() => setCoverPickerTick((n) => n + 1)}
        hasCover={typeof node().props.cover === "string" && String(node().props.cover).trim().length > 0}
        onOpenIconPicker={() => setIconPickerTick((n) => n + 1)}
        hasIcon={typeof node().props.icon === "string" && String(node().props.icon).trim().length > 0}
        onAddDescription={() => setDescEditTick((n) => n + 1)}
        hasDescription={typeof node().props.description === "string" && String(node().props.description).trim().length > 0}
        onOpenModelPicker={props.onUpdateModels ? () => setModelPickerTick((n) => n + 1) : undefined}
        hasModels={node().models.length > 0}
        onMoveToCollection={
          props.onMoveToCollection
            ? () => props.onMoveToCollection?.(node())
            : undefined
        }
        collectionBadgeLabel={props.collectionBadgeLabel}
        isPinned={props.isPinned}
        onTogglePin={props.onTogglePin ? () => props.onTogglePin?.(node()) : undefined}
        fullWidth={isFullWidth()}
        onSetFullWidth={props.view === "canvas" ? undefined : setFullWidth}
        hideTitle={isTitleHidden()}
        onSetHideTitle={setTitleHidden}
        pageLocked={isPageLocked()}
        onToggleLock={togglePageLock}
        peekMode={props.mode}
        onTogglePeekMode={() => props.onChangeMode(props.mode === "center" ? "side" : "center")}
        onSaveAsTemplate={props.onSaveAsTemplate ? () => props.onSaveAsTemplate?.(node()) : undefined}
        onDelete={() => void props.onDelete(node())}
        headerControls={{
          model: Boolean(props.onUpdateModels),
          unlock: isPageLocked(),
          peekMode: true,
        }}
        exportExtra={
          props.view === "canvas"
            ? (closeMenu) => (
                <button
                  type="button"
                  class="popover-item"
                  onClick={() => {
                    closeMenu();
                    downloadCanvasFile(node().title, parseCanvasDocument(node().body_md));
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

  function renderBarLeft() {
    return (
      <>
        <Show when={siblingIndex() >= 0 && (props.siblingNodes?.length ?? 0) > 1 && props.onSelectSibling}>
          <div class="item-sibling-nav" title="Previous / next row (↑ / ↓, [ / ] or Alt+↑/↓)">
            <button type="button" class="ghost-tool" style="padding: 2px 6px" title="Previous row (Alt+↑ or [)" aria-label="Previous row" onClick={() => stepSibling(-1)}>
              ↑
            </button>
            <button type="button" class="ghost-tool" style="padding: 2px 6px" title="Next row (Alt+↓ or ])" aria-label="Next row" onClick={() => stepSibling(1)}>
              ↓
            </button>
            <span class="muted" style="font-size: 11.5px; font-variant-numeric: tabular-nums; padding-left: 2px">
              {siblingIndex() + 1} / {props.siblingNodes!.length}
            </span>
          </div>
        </Show>
        <Show when={props.onMoveToCollection && props.collectionBadgeLabel && !isTemplate() && canEdit()}>
          <button
            type="button"
            class="ghost-tool toolbar-truncate-btn"
            title="Move or assign to a collection (⌘M)"
            onClick={() => {
              flushTitle();
              props.onMoveToCollection?.(node());
            }}
          >
            {`⊞ ${props.collectionBadgeLabel}`}
          </button>
        </Show>
      </>
    );
  }

  onSettled(() => {
    const onPeekEditorCommand = (ev: Event) => {
      const detail = (ev as CustomEvent<EditorCommandDetail>).detail;
      if (!detail || detail.handled) return;
      if (detail.command === "page:toggle-width") {
        if (props.view !== "collection") {
          const next = !isFullWidth();
          setFullWidth(next);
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
            peekRootEl?.querySelector<HTMLButtonElement>('[data-add-prop-btn="true"]')?.click();
          });
        }
      }
    };
    const rootEl = peekRootEl;
    rootEl?.addEventListener(EDITOR_COMMAND_EVENT, onPeekEditorCommand);
    return () => rootEl?.removeEventListener(EDITOR_COMMAND_EVENT, onPeekEditorCommand);
  });

  return (
    <div
      ref={(el) => {
        peekRootEl = el;
      }}
      class={isFullWidth() ? "page-peek full-width" : "page-peek"}
      data-view={props.view}
    >
      <PageHeader
        node={node()}
        view={props.view}
        parent={parent()}
        onBack={close}
        titleValue={titleDraft() ?? node().title}
        titlePlaceholder={props.view === "canvas" ? "Untitled diagram" : "Untitled"}
        titleRef={(el) => {
          titleInputEl = el;
        }}
        onTitleInput={setTitleDraft}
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
            e.currentTarget.blur();
            setFocusedSlot(0);
            return;
          }
          if (e.key === "ArrowDown") {
            e.preventDefault();
            flushTitle();
            const descEl = peekRootEl?.querySelector(".page-desc-input.has-desc");
            if (descEl instanceof HTMLInputElement) {
              descEl.focus();
              descEl.setSelectionRange(descEl.value.length, descEl.value.length);
            } else if (visiblePropCount() > 0) {
              focusSlot(1);
            } else if (canInlineEditBody()) {
              setFocusedSlot(-1);
              startInlineEdit();
            }
          }
        }}
        onDescriptionEnter={() => {
          if (canInlineEditBody()) {
            setFocusedSlot(-1);
            startInlineEdit();
          } else {
            openFull(props.view === "text" ? "i" : undefined);
          }
        }}
        onDescriptionArrowDown={() => {
          if (visiblePropCount() > 0) {
            focusSlot(1);
          } else if (canInlineEditBody()) {
            setFocusedSlot(-1);
            startInlineEdit();
          }
        }}
        titleFocused={focusedSlot() === 0}
        titleSlot={0}
        onTitleRowClick={() => setFocusedSlot(0)}
        onUpdateProp={safeUpdateProp}
        blobBaseUrl={props.blobBaseUrl}
        onUploadCover={
          props.onUploadFile ? (file) => props.onUploadFile!(file, node().id) : undefined
        }
        coverPickerTick={coverPickerTick()}
        iconPickerTick={iconPickerTick()}
        descEditTick={descEditTick()}
        availableModels={props.availableModels}
        onEditModel={props.onEditModel}
        onUpdateModels={props.onUpdateModels}
        onModelAttached={() => setPropsCollapsed(false)}
        modelPickerTick={modelPickerTick()}
        onChangeView={props.onChangeView ? (v) => props.onChangeView?.(node(), v) : undefined}
        viewBlockedReason={viewBlocked}
        isPinned={props.isPinned}
        onTogglePin={props.onTogglePin ? () => props.onTogglePin?.(node()) : undefined}
        locked={isPageLocked()}
        hideTitle={isTitleHidden()}
        onUnlock={togglePageLock}
        barLeft={renderBarLeft()}
        menu={renderMenu()}
        isPeek={true}
        onExpandPeek={() => openFull()}
        peekMode={props.mode}
        onTogglePeekMode={() => props.onChangeMode(props.mode === "center" ? "side" : "center")}
        onClosePeek={close}
        askConfirm={props.askConfirm}
        onToast={props.onToast}
      />

      <PagePropertiesPanel
        node={node()}
        allNodes={props.allNodes}
        allBlocks={props.allBlocks}
        formsByModel={props.formsByModel}
        availableModels={props.availableModels}
        collectionFields={props.collectionFields}
        onUpdateProp={safeUpdateProp}
        onAddCollectionProperty={props.onAddCollectionProperty}
        onOpenNode={props.onOpenNode}
        onOpenNodeNewTab={props.onOpenNodeNewTab}
        onOpenWikilink={props.onOpenWikilink}
        onQuickCreateInSourceCollection={props.onQuickCreateInSourceCollection}
        collapsed={propsCollapsed()}
        onSetCollapsed={setPropsCollapsed}
        focusedSlot={focusedSlot() >= 1 && focusedSlot() <= addPropSlot() ? focusedSlot() - 1 : -1}
        onFocusSlot={(s) => setFocusedSlot(s < 0 ? -1 : s + 1)}
        slotBase={1}
        startAddTick={startAddTick()}
        onExitUp={() => focusSlot(0)}
        onExitDown={() => {
          if (canInlineEditBody()) {
            setFocusedSlot(-1);
            startInlineEdit();
          }
        }}
        onOpenModelPicker={
          props.onUpdateModels ? () => setModelPickerTick((t) => t + 1) : undefined
        }
        onVisibleModelFieldsChange={setPanelVisibleModelFields}
        onToast={props.onToast}
        askConfirm={props.askConfirm}
        paneActive={true}
      />

      <section class={cut() ? "page-peek-preview cut" : "page-peek-preview"} aria-label="Preview">
        <div
          class={[
            "page-peek-preview-box",
            props.view === "text" ? "editable-tap" : "",
            inlineEditing() ? "is-inline-editing" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          ref={(el) => (previewBox = el)}
          onClick={(e) => {
            if (inlineEditing()) return;
            const t = e.target as HTMLElement | null;
            if (t?.closest("a, button, input, textarea, .md-wikilink, .md-tag, .cm-editor, .page-peek-live-embed, .base-wrap")) return;
            if (canInlineEditBody()) startInlineEdit();
            else openFull(props.view === "text" ? "i" : undefined);
          }}
        >
          <div class="page-peek-preview-inner" ref={(el) => (previewInner = el)}>
            <Switch>
              <Match when={props.view === "text"}>
                <Show
                  when={!inlineEditing()}
                  fallback={
                    <div class="page-peek-inline-editor" onClick={(e) => e.stopPropagation()}>
                      <div class="page-peek-inline-bar">
                        <span class="muted" style="font-size: 11.5px">Editing notes</span>
                        <div class="row" style="gap: 6px">
                          <Show when={props.onUploadFile && canEdit()}>
                            <input
                              ref={(el) => (peekFileInputEl = el)}
                              type="file"
                              style="display: none"
                              onChange={(e) => {
                                const f = e.currentTarget.files?.[0];
                                e.currentTarget.value = "";
                                if (f) void handleInlineAttach(f);
                              }}
                            />
                            <button
                              type="button"
                              class="ghost-tool"
                              style="font-size: 11.5px"
                              disabled={uploadingFile()}
                              title="Attach photo or file"
                              onClick={() => peekFileInputEl?.click()}
                            >
                              {uploadingFile() ? "Uploading…" : <><IconPaperclip size={12} /> Attach</>}
                            </button>
                          </Show>
                          <button
                            type="button"
                            class="ghost-tool"
                            style="font-size: 11.5px"
                            onClick={() => openFull()}
                          >
                            ⤢ Full page
                          </button>
                          <button
                            type="button"
                            class="btn primary compact"
                            onClick={() => stopInlineEdit()}
                          >
                            Done
                          </button>
                        </div>
                      </div>
                      <Loading fallback={<div class="page-peek-empty">Loading editor…</div>}>
                        <MarkdownEditor
                          value={bodyDraft() ?? node().body_md}
                          mode="live"
                          compact={true}
                          tailPad={false}
                          linkPanels={false}
                          placeholder="Write notes…"
                          allNodes={props.allNodes}
                          currentNode={node()}
                          blobBaseUrl={props.blobBaseUrl}
                          onModeChange={() => {}}
                          onOpenWikilink={props.onOpenWikilink}
                          onClickTag={props.onClickTag}
                          onOpenNode={props.onOpenNode}
                          onOpenNodeNewTab={props.onOpenNodeNewTab}
                          onUploadFile={
                            props.onUploadFile
                              ? (file) => props.onUploadFile!(file, node().id)
                              : undefined
                          }
                          onEscape={() => stopInlineEdit()}
                          onChange={(next) => setBodyDraft(next)}
                          onSave={(next) => {
                            setBodyDraft(next);
                            const merged = mergeBodyWithPreservedEmbeds(node(), next);
                            if (merged !== node().body_md) props.onUpdateBody(node(), merged);
                          }}
                        />
                      </Loading>
                    </div>
                  }
                >
                  <Show
                    when={textBody().trim().length > 0}
                    fallback={
                      <Show
                        when={canEdit()}
                        fallback={<div class="page-peek-empty muted">No notes</div>}
                      >
                        <button
                          type="button"
                          class="page-peek-empty-edit"
                          onClick={(e) => {
                            e.stopPropagation();
                            startInlineEdit();
                          }}
                        >
                          Tap to write notes…
                        </button>
                      </Show>
                    }
                  >
                    <Loading fallback={<div class="page-peek-empty">Loading…</div>}>
                      <MarkdownPreview
                        value={textBody()}
                        readOnly={true}
                        allNodes={props.allNodes}
                        blobBaseUrl={props.blobBaseUrl}
                        renderEmbed={(id) => embedChips(id)}
                        onModeChange={() => {
                          if (canEdit()) startInlineEdit();
                        }}
                        onOpenWikilink={props.onOpenWikilink}
                        onClickTag={props.onClickTag}
                        onJumpToHeading={() => {}}
                        onOpenLightbox={() => {}}
                        onToggleTask={() => {}}
                        onToggleCalloutFold={() => {}}
                      />
                    </Loading>
                  </Show>
                </Show>
              </Match>
              <Match when={props.view === "collection"}>
                <Show when={collectionRows().rows.length > 0} fallback={<div class="page-peek-empty">No rows yet</div>}>
                  <table class="page-peek-rows">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <For each={collectionRows().fields}>{(f) => <th>{f}</th>}</For>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={collectionRows().rows}>
                        {(r) => (
                          <tr>
                            <td class="page-peek-row-title">{r.node.title || "Untitled"}</td>
                            <For each={r.values}>{(v) => <td>{v}</td>}</For>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                  <Show when={collectionRows().total > collectionRows().rows.length}>
                    <div class="page-peek-more-rows">
                      {collectionRows().total - collectionRows().rows.length} more
                    </div>
                  </Show>
                </Show>
              </Match>
              <Match when={props.view === "canvas"}>
                <div class="page-peek-canvas">
                  <Show when={canvasSummary().viewBox && canvasSummary().doc.nodes.length > 0}>
                    {(() => {
                      const doc = () => canvasSummary().doc;
                      const byId = () => new Map(doc().nodes.map((n) => [n.id, n]));
                      return (
                        <div class="page-peek-canvas-minimap">
                          <svg
                            viewBox={canvasSummary().viewBox!}
                            preserveAspectRatio="xMidYMid meet"
                            class="page-peek-canvas-svg"
                          >
                            <For each={doc().nodes.filter((n) => n.type === "group")}>
                              {(g) => (
                                <rect
                                  x={g.x}
                                  y={g.y}
                                  width={g.width}
                                  height={g.height}
                                  rx={14}
                                  fill="color-mix(in srgb, var(--accent) 8%, transparent)"
                                  stroke="var(--border)"
                                  stroke-width="6"
                                  stroke-dasharray="14 10"
                                />
                              )}
                            </For>
                            <For each={doc().edges}>
                              {(e) => {
                                const fn = byId().get(e.fromNode);
                                const tn = byId().get(e.toNode);
                                if (!fn || !tn) return null;
                                return (
                                  <line
                                    x1={fn.x + fn.width / 2}
                                    y1={fn.y + fn.height / 2}
                                    x2={tn.x + tn.width / 2}
                                    y2={tn.y + tn.height / 2}
                                    stroke="var(--muted)"
                                    stroke-width="5"
                                    stroke-opacity="0.55"
                                  />
                                );
                              }}
                            </For>
                            <For each={doc().nodes.filter((n) => n.type !== "group")}>
                              {(n) => (
                                <rect
                                  x={n.x}
                                  y={n.y}
                                  width={n.width}
                                  height={n.height}
                                  rx={12}
                                  fill={n.type === "file" ? "color-mix(in srgb, var(--accent) 22%, var(--surface))" : "var(--surface)"}
                                  stroke={n.type === "file" ? "var(--accent)" : "var(--border)"}
                                  stroke-width="6"
                                />
                              )}
                            </For>
                          </svg>
                        </div>
                      );
                    })()}
                  </Show>
                  <div class="page-peek-canvas-stats">
                    {canvasSummary().cards} {canvasSummary().cards === 1 ? "card" : "cards"}
                    {canvasSummary().groups > 0 ? ` · ${canvasSummary().groups} ${canvasSummary().groups === 1 ? "group" : "groups"}` : ""}
                    {" · "}
                    {canvasSummary().links} {canvasSummary().links === 1 ? "link" : "links"}
                  </div>
                  <ul class="page-peek-list">
                    <For each={canvasSummary().titles}>
                      {(t) => (
                        <li class="page-peek-item">
                          <span class="page-peek-item-icon">▭</span>
                          <span class="page-peek-item-title">{t}</span>
                        </li>
                      )}
                    </For>
                  </ul>
                </div>
              </Match>
            </Switch>
          </div>
        </div>
        <Show when={cut() && !inlineEditing()}>
          <button type="button" class="page-peek-more" title="Open the full page (Enter)" onClick={() => openFull()}>
            … Open full page
          </button>
        </Show>
        <button
          type="button"
          class="btn compact peek-mobile-open-btn"
          onClick={() => {
            if (inlineEditing()) stopInlineEdit();
            else openFull(props.view === "text" ? "i" : undefined);
          }}
        >
          {inlineEditing()
            ? "✓ Done editing"
            : props.view === "text"
              ? "⤢ Open full page"
              : "⤢ Open full page"}
        </button>
      </section>
      {peekSurface ? <peekSurface.Menu /> : null}
    </div>
  );
}

