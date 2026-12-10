import { createEffect, createMemo, createSignal, onSettled, Show } from "solid-js";
import {
  encodeFlatDcf,
  isTemplateNode,
  parseFlatDcf,
  type Attachment,
  type CollectionFieldSpec,
  type CollectionItemTemplate,
  type ContainerBlock,
  type Model,
  type ModelForm,
  type PageTemplate,
  type PropValue,
  type SavedBaseView,
  type TrackrNode,
} from "./api";
import { CollectionViews } from "./CollectionViews";
import { BlockContextMenu } from "./canvas/BlockContextMenu";
import { createBlockRenderers } from "./canvas/blockRenderers";
import { CanvasAddBar } from "./canvas/CanvasAddBar";
import { createCanvasDragDrop } from "./canvas/canvasDragDrop";
import { createCanvasKeyboard } from "./canvas/canvasKeyboard";
import { createCanvasModel } from "./canvas/canvasModel";
import { createCollectionBaseRenderer } from "./canvas/collectionBase";
import { createCollectionBlockActions } from "./canvas/collectionBlocks";
import { createLayoutActions } from "./canvas/layoutActions";
import { findBlockCoords } from "./canvas/layoutOps";
import { slashInsertItems as buildSlashInsertItems } from "./canvas/slashInsertItems";
import { SlashInsertPopover, type SlashInsertItem } from "./canvas/SlashInsertPopover";
import { SpaceIntroEditor } from "./canvas/SpaceIntroEditor";
import { TemplateEditBanner } from "./canvas/TemplateEditBanner";
import { UnfiledTray } from "./UnfiledTray";
import type { OpenDisplayMode } from "./NodePageView";
import { createKeySelector, shallowArrayEqual } from "./reactive";
import type { ObsidianMode } from "./ObsidianEditor";
import { mergeProseWithPreservedEmbeds, stripAllEmbedMarkers } from "./docEmbeds";
import { isCollectionPage, isRow, viewSwitchBlocked, type PageView } from "./pageView";
import type { AddBlockKind } from "./app/modalState";
import { isPageTile, pageTileTargetId } from "./pageTile";
import { PageHeader } from "./PageHeader";
import { PageMenu } from "./PageMenu";
import { siblingStep, type PageKeyActions } from "./pageKeys";
import { loadPropsCollapsed, PagePropertiesPanel, savePropsCollapsed } from "./PagePropertiesPanel";

export interface GridCanvasProps {
  container: TrackrNode;
  blocks: ContainerBlock[];
  allBlocks: ContainerBlock[];
  allNodes: TrackrNode[];
  formsByModel: Record<string, ModelForm>;
  collectionFields?: CollectionFieldSpec[];
  onAddCollectionProperty?: (node: TrackrNode, spec: CollectionFieldSpec) => void;
  editMode: boolean; // true = unlocked (default), false = locked
  defaultFullWidth?: boolean;
  paneActive?: boolean;
  expandedBlockId: number | null;
  onExpandBlock: (blockId: number | null) => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenCollectionNode?: (
    node: TrackrNode,
    block: ContainerBlock,
    mode: OpenDisplayMode,
    rowOrder?: number[],
  ) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenBlockNewTab?: (block: ContainerBlock) => void;
  onOpenDocTile?: (block: ContainerBlock, inNewTab: boolean) => void;
  onQuickNewDoc?: (sectionId?: number) => void;
  onQuickNewCanvas?: (sectionId?: number) => void;
  onOpenContainerSettings?: () => void;
  onOpenLocalGraph?: () => void;
  onToggleEditMode?: () => void;
  isPinned?: boolean;
  onTogglePin?: () => void;
  /** Switches this page to another view (the view picker). */
  onChangeView?: (view: PageView) => void;
  /** Automations and reports kept on this page, shown beside Page settings. */
  settingsCount?: number;
  availableModels?: Model[];
  onUpdateModels?: (node: TrackrNode, nextModels: string[]) => void;
  onSaveAsTemplate?: () => void;
  templateContextLabel?: string;
  isDefaultTemplate?: boolean;
  onToggleDefaultTemplate?: () => void;
  onUseTemplate?: () => void;
  onDoneTemplate?: () => void;
  onMaterializeAutoBase?: (views: SavedBaseView[], activeViewId: string) => void;
  onOpenWikilink: (targetTitle: string, inNewTab?: boolean) => void;
  onSaveDocBlock: (block: ContainerBlock, body: string) => void;
  onSaveContainerBody?: (nextBody: string) => void;
  onCommitBlock: (block: ContainerBlock) => void;
  onCommitBlocks?: (blocks: ContainerBlock[], label?: string) => void;
  onEditBlock: (block: ContainerBlock) => void;
  onDeleteBlock: (blockId: number) => void;
  onAddBlockKind: (kind: AddBlockKind, sectionId?: number) => void;
  onCreateFullPageDb?: () => void;
  onCreateChild: (opts: {
    kind: "container" | "doc" | "item";
    parentId?: number;
    parentLabel?: string;
    model?: string;
    collectionFields?: CollectionFieldSpec[];
    extraFields?: string[];
    initialProps?: Record<string, PropValue>;
    itemTemplates?: CollectionItemTemplate[];
    defaultTemplateId?: string;
    startBlank?: boolean;
    collectionBlockId?: number;
    initialView?: PageView;
  }) => void;
  onQuickCreate: (opts: {
    title: string;
    kind: "container" | "doc" | "item";
    parentId?: number;
    model?: string;
    models?: string[];
    body_md?: string;
    props?: Record<string, PropValue>;
    templateNodeId?: number;
  }) => Promise<void>;
  onQuickRename: (node: TrackrNode, title: string) => void;
  onDeleteNode?: (node: TrackrNode) => void;
  onQuickPropChange: (node: TrackrNode, key: string, val: PropValue) => void;
  onRunAutomation: (automationId: number) => void;
  onRunReportById?: (reportId: number) => void;
  onEditModel?: (modelName: string, autoAddField?: boolean) => void;
  onAddExtraField?: (block: ContainerBlock, fieldName: string) => void;
  onUpsertCollectionField?: (
    block: ContainerBlock,
    spec: CollectionFieldSpec,
    prevName?: string,
    choiceRenames?: Record<string, string>,
  ) => void;
  onRenameExtraField?: (block: ContainerBlock, oldName: string, newName: string) => void;
  onDeleteExtraField?: (block: ContainerBlock, fieldName: string) => void;
  pageTemplates?: PageTemplate[];
  defaultPageTemplateId?: string;
  onSetDefaultPageTemplate?: (tplId: string | null) => void;
  onCreateDocFromTemplate?: (tpl: PageTemplate) => void;
  onNewPageTemplate?: () => void;
  onEditPageTemplate?: (tpl: PageTemplate) => void;
  onDeletePageTemplate?: (tpl: PageTemplate) => void;
  onDuplicateNode?: (node: TrackrNode) => void;
  vimMode?: boolean;
  blobBaseUrl?: string;
  onUploadFile?: (file: File, nodeId?: number) => Promise<Attachment | null>;
  onCopyNodes?: (nodes: TrackrNode[], mode?: "copy" | "cut") => void;
  onPasteNodes?: (opts: {
    parentId?: number;
    kind?: "container" | "doc" | "item";
    model?: string;
    collectionTag?: string;
    defaultProps?: Record<string, PropValue>;
    overrideProps?: Record<string, PropValue>;
  }) => Promise<TrackrNode[]>;
  copiedItemCount?: number;
  onMoveNode?: (node: TrackrNode, targetContainerId: number) => void;
  onMoveToCollection?: (node: TrackrNode) => void;
  onOpenQuickCapture?: () => void;
  onBulkDeleteNodes?: (nodes: TrackrNode[]) => void;
  onCreateItemFromTemplate?: (
    block: ContainerBlock,
    tpl: CollectionItemTemplate,
    extraProps?: Record<string, PropValue>,
  ) => void;
  onNewCollectionTemplate?: (block: ContainerBlock) => void;
  onEditCollectionTemplate?: (block: ContainerBlock, tpl: CollectionItemTemplate) => void;
  onDeleteCollectionTemplate?: (block: ContainerBlock, tpl: CollectionItemTemplate) => void;
  onSaveCollectionTemplates?: (block: ContainerBlock, templates: CollectionItemTemplate[]) => void;
  onQuickInsertBlock?: (
    preset:
      | "tasks"
      | "notes"
      | "checklist"
      | "button_new"
      | "button_daily"
      | "section"
      | "container",
    sectionId?: number,
  ) => void;
  onPromoteCollectionToModel?: (block: ContainerBlock) => void;
  onMoveCollectionBlock?: (block: ContainerBlock) => void;
  /** Turns a collection block into its own collection page. */
  onPromoteCollectionBlock?: (block: ContainerBlock) => void;
  onMoveContainerNode?: (container: TrackrNode) => void;
  onOpenDailyNote?: () => void;
  onDropNodesToContainer?: (
    nodeIds: number[],
    targetContainerId: number,
    opts?: { sectionId?: number },
  ) => void;
  onDropNodesToCollectionBlock?: (nodeIds: number[], targetBlock: ContainerBlock) => void;
  slashMenuTrigger?: number;
  /** The pages [ and ] step through. */
  siblingNodes?: TrackrNode[];
  /** 1 / 2 / 3: show this page in a peek over its parent. */
  onChangeDisplayMode?: (mode: OpenDisplayMode) => void;
  /** Makes a child page (n) with a tile on this page. */
  onNewChildPage?: (parent: TrackrNode) => Promise<{ page: TrackrNode; tiled: boolean } | null>;
}

export function GridCanvas(props: GridCanvasProps) {
  // Quiet optional inline Markdown body on any Space/Hub (unified parity with Docs)
  const [spaceIntroOpen, setSpaceIntroOpen] = createSignal(false);
  const [spaceBodyDraft, setSpaceBodyDraft] = createSignal<string | null>(null);
  const [spaceBodyMode, setSpaceBodyMode] = createSignal<ObsidianMode>("live");
  const [propsCollapsed, setPropsCollapsed] = createSignal(loadPropsCollapsed());
  const [focusedPropSlot, setFocusedPropSlot] = createSignal<number>(-1);
  // Keyboard highlight on the title input in the header (k past the top of the page).
  const [titleFocused, setTitleFocused] = createSignal(false);
  const [editTitleTick, setEditTitleTick] = createSignal(0);
  const [titleDraft, setTitleDraft] = createSignal<string | null>(null);
  // Bumped to toggle the header's model picker (m) and to open the add-property box (Shift+A, +).
  const [modelPickerTick, setModelPickerTick] = createSignal(0);
  const [propAddTick, setPropAddTick] = createSignal(0);
  let titleInputEl: HTMLInputElement | undefined;
  // Escape drops the draft. A plain flag, because the blur handler runs before a signal write lands.
  let titleCancelled = false;
  createEffect(
    () => editTitleTick(),
    (tick) => {
      if (!tick) return;
      titleInputEl?.focus();
      titleInputEl?.select();
    },
  );
  const hasTitle = () => Boolean(canvasRootEl?.querySelector(".page-header .page-title-input"));
  function focusTitle(): boolean {
    const input = canvasRootEl?.querySelector(".page-header .page-title-input");
    if (!(input instanceof HTMLElement)) return false;
    setFocusedBlockId(null);
    setFocusedPropSlot(-1);
    const active = document.activeElement;
    if (active instanceof HTMLElement && canvasRootEl?.contains(active)) active.blur();
    setTitleFocused(true);
    input.scrollIntoView({ block: "nearest" });
    return true;
  }
  function editTitle(): boolean {
    if (!focusTitle()) return false;
    setEditTitleTick((t) => t + 1);
    return true;
  }
  const titleExitUp = () => (hasTitle() ? () => void focusTitle() : undefined);
  function togglePropsCollapsed() {
    const next = !propsCollapsed();
    setPropsCollapsed(next);
    // Hiding keeps a property highlight on the footer row (slot 0 once hidden).
    if (next && focusedPropSlot() >= 0) setFocusedPropSlot(0);
    savePropsCollapsed(next);
  }
  // The panel is always drawn, but an empty one on a page outside any collection
  // stays out of the j/k path so j still starts at the page's blocks.
  function propsInPath(): boolean {
    const wrap = canvasRootEl?.querySelector(".page-props-section");
    if (!(wrap instanceof HTMLElement)) return false;
    return wrap.matches(".has-props, .props-collapsed") || isRow(props.container) || Boolean(props.onAddCollectionProperty);
  }
  function focusProperties(edge: "first" | "last" = "last"): boolean {
    if (!propsInPath()) return false;
    setFocusedBlockId(null);
    // Hidden properties stay hidden: their count is 0, so both edges land on the footer
    // row, where l reaches the Show button.
    queueMicrotask(() => {
      const freshWrap = canvasRootEl?.querySelector(".page-props-section");
      const count = Number(freshWrap?.getAttribute("data-prop-count") ?? "0");
      // The "+ Add property" row is slot `count`, the last one, as on doc pages.
      const targetSlot = edge === "first" ? 0 : count;
      setFocusedPropSlot(targetSlot);
      queueMicrotask(() => {
        freshWrap
          ?.querySelector(`[data-prop-slot="${targetSlot}"]`)
          ?.scrollIntoView({ block: "nearest" });
      });
    });
    return true;
  }
  const spaceIntroProse = () => stripAllEmbedMarkers(props.container.body_md);
  const hasSpaceIntro = () => spaceIntroOpen() || spaceIntroProse().trim().length > 0;
  function closeSpaceIntroIfEmpty() {
    if (!(spaceBodyDraft() ?? spaceIntroProse()).trim()) {
      setSpaceIntroOpen(false);
      setSpaceBodyDraft(null);
    }
  }
  function focusSpaceIntro(edge: "start" | "end" = "start", vimInsert?: "i" | "a" | "o"): boolean {
    if (!props.onSaveContainerBody) return false;
    setTitleFocused(false);
    setFocusedBlockId(null);
    setFocusedPropSlot(-1);
    if (!hasSpaceIntro()) {
      setSpaceBodyDraft(spaceIntroProse());
      setSpaceIntroOpen(true);
    }
    const tryFocus = (attemptsLeft: number) => {
      const host = canvasRootEl?.querySelector(".space-intro-wrap .obsidian-cm-host");
      if (host instanceof HTMLElement) {
        host.scrollIntoView({ block: "nearest", behavior: "smooth" });
        host.dispatchEvent(new CustomEvent("trackr:editor-focus-edge", { detail: { edge, vimInsert } }));
        return;
      }
      const cm = canvasRootEl?.querySelector(".space-intro-wrap .cm-content");
      if (cm instanceof HTMLElement) {
        cm.scrollIntoView({ block: "nearest", behavior: "smooth" });
        cm.focus();
        return;
      }
      if (attemptsLeft > 0) {
        requestAnimationFrame(() => tryFocus(attemptsLeft - 1));
      }
    };
    queueMicrotask(() => tryFocus(6));
    return true;
  }
  let lastSpaceContainerId: number | null = props.container.id;
  createEffect(
    () => props.container.id,
    (nextId) => {
      if (nextId === lastSpaceContainerId) return;
      lastSpaceContainerId = nextId;
      setSpaceIntroOpen(false);
      setSpaceBodyDraft(null);
      setSpaceBodyMode("live");
      setFocusedPropSlot(-1);
      setTitleFocused(false);
      setTitleDraft(null);
    },
  );

  // Floating 3-dot / right-click block context menu
  const [blockMenu, setBlockMenu] = createSignal<{
    block: ContainerBlock;
    left: number;
    top: number;
  } | null>(null);

  function closeMenuOnDocPointer(e: PointerEvent) {
    const t = e.target as HTMLElement | null;
    if (blockMenu() !== null && (!t || !t.closest(".block-context-menu, .block-dots-btn"))) {
      setBlockMenu(null);
    }
    if (slashInsertOpen() && (!t || !t.closest(".slash-insert-popover, .slash-trigger-chip"))) {
      setSlashInsertOpen(false);
    }
    if (titleFocused() && !(t && t.closest(".page-header-hero"))) {
      setTitleFocused(false);
    }
  }

  const [focusedBlockId, setFocusedBlockId] = createSignal<number | null>(null);
  const isBlockFocused = createKeySelector(focusedBlockId);
  // Any block or property highlight replaces the title highlight.
  createEffect(
    () => focusedBlockId() !== null || focusedPropSlot() >= 0,
    (elsewhere) => {
      if (elsewhere) setTitleFocused(false);
    },
  );
  let canvasRootEl: HTMLDivElement | undefined;

  const {
    nodesByIdMap,
    blocksByIdMap,
    resolvedCollectionNodesMap,
    cfgOf,
    sectionIdSet,
    blocksInSection,
    layoutRows,
    rowLeadIds,
    visibleGridRows,
    orderedVisibleBlocks,
  } = createCanvasModel(props);

  function focusBlockById(id: number | null) {
    if (id !== null) setFocusedPropSlot(-1);
    setFocusedBlockId(id);
    if (id !== null) {
      queueMicrotask(() => {
        const scope: ParentNode = canvasRootEl ?? document;
        const el = scope.querySelector(`[data-block-id="${id}"]`);
        if (el instanceof HTMLElement) {
          el.scrollIntoView({ block: "nearest", behavior: "instant" });
        }
      });
    }
  }

  // Each exit returns undefined when there is nothing on that side. The editor or
  // panel then keeps focus instead of dropping it, which used to let the next j/k
  // restart from the top of the page.
  const spaceIntroExitUp = () => {
    if (propsInPath()) {
      return () => {
        closeSpaceIntroIfEmpty();
        focusProperties("last");
      };
    }
    if (!hasTitle()) return undefined;
    return () => {
      closeSpaceIntroIfEmpty();
      focusTitle();
    };
  };
  const propertiesExitDown = () => {
    const first = orderedVisibleBlocks()[0];
    if (!hasSpaceIntro() && !first) return undefined;
    return () => {
      setFocusedPropSlot(-1);
      if (hasSpaceIntro()) {
        focusSpaceIntro("start");
      } else if (first) {
        focusBlockById(first.id);
      }
    };
  };
  const spaceIntroExitDown = () => {
    const first = orderedVisibleBlocks()[0];
    if (!first) return undefined;
    return () => {
      closeSpaceIntroIfEmpty();
      focusBlockById(first.id);
    };
  };

  const collections = createCollectionBlockActions({ props, cfgOf, nodesByIdMap });
  const {
    linkedContainerForBlock,
    dbBlockForContainer,
    toggleCollectionPageMode,
    toggleContainerInlineMode,
  } = collections;

  const layout = createLayoutActions({
    props,
    layoutRows,
    cfgOf,
    sectionIdSet,
    blocksInSection,
    focusBlockById,
  });
  const {
    moveBlockToSection,
    moveFocusedBlockVertical,
    moveFocusedBlockHorizontal,
    makeBlockFullWidth,
    equalizeRowColumns,
  } = layout;

  function openBlockMenuAt(block: ContainerBlock, left: number, top: number) {
    setBlockMenu({
      block,
      left: Math.max(12, Math.min(left, window.innerWidth - 225)),
      top: Math.max(12, Math.min(top, window.innerHeight - 230)),
    });
  }

  function openBlockMenuFromButton(block: ContainerBlock, ev: MouseEvent) {
    ev.stopPropagation();
    if (blockMenu()?.block.id === block.id) {
      setBlockMenu(null);
      return;
    }
    const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    openBlockMenuAt(block, rect.right - 210, rect.bottom + 4);
  }

  function openBlockMenuFromContext(block: ContainerBlock, ev: MouseEvent) {
    ev.preventDefault();
    ev.stopPropagation();
    openBlockMenuAt(block, ev.clientX, ev.clientY);
  }

  const [slashInsertOpen, setSlashInsertOpen] = createSignal(false);
  const [slashFloating, setSlashFloating] = createSignal(false);
  const [slashTargetSectionId, setSlashTargetSectionId] = createSignal<number | null>(null);

  function resolveFocusedSectionId(): number | null {
    const fid = focusedBlockId();
    if (fid === null) return null;
    const blk = props.blocks.find((b) => b.id === fid);
    if (!blk) return null;
    if (blk.kind === "section") return blk.id;
    const parentSec = Number(cfgOf(blk).section_id || 0);
    return parentSec > 0 ? parentSec : null;
  }

  function ensureSectionExpanded(secId: number | undefined) {
    if (!secId) return;
    const sec = props.blocks.find((b) => b.id === secId && b.kind === "section");
    if (!sec) return;
    const cfg = parseFlatDcf(sec.config_dcf);
    if (cfg.collapsed === "true") {
      cfg.collapsed = "false";
      props.onCommitBlock({ ...sec, config_dcf: encodeFlatDcf(cfg) });
    }
  }

  let lastSlashTrigger = props.slashMenuTrigger ?? 0;
  createEffect(
    () => props.slashMenuTrigger ?? 0,
    (cur) => {
      if (cur > lastSlashTrigger) {
        lastSlashTrigger = cur;
        // Both panes get the trigger; only the focused one opens its menu.
        if (props.paneActive === false) return;
        setSlashTargetSectionId(resolveFocusedSectionId());
        setSlashFloating(true);
        setSlashInsertOpen(true);
      }
    },
  );

  const slashTargetSectionTitle = () => {
    const sid = slashTargetSectionId();
    if (!sid) return "";
    const sec = props.blocks.find((b) => b.id === sid);
    return sec ? cfgOf(sec).title || "Section" : "";
  };

  const slashInsertItems = (): SlashInsertItem[] =>
    buildSlashInsertItems(props, slashTargetSectionId() ?? undefined, ensureSectionExpanded);

  function renderAddBar() {
    return (
      <CanvasAddBar
        slashInsertOpen={slashInsertOpen()}
        slashFloating={slashFloating()}
        slashTargetSectionTitle={slashTargetSectionTitle()}
        slashItems={slashInsertItems()}
        pageTemplates={props.pageTemplates}
        defaultPageTemplateId={props.defaultPageTemplateId}
        hasQuickInsertBlock={Boolean(props.onQuickInsertBlock)}
        onToggleInlineSlash={() => {
          setSlashTargetSectionId(null);
          setSlashFloating(false);
          setSlashInsertOpen(!slashInsertOpen());
        }}
        onCloseSlash={() => setSlashInsertOpen(false)}
        onAddBlockKind={props.onAddBlockKind}
        onQuickInsertBlock={props.onQuickInsertBlock}
        onQuickNewDoc={props.onQuickNewDoc}
        onQuickNewCanvas={props.onQuickNewCanvas}
        onCreateDocFromTemplate={props.onCreateDocFromTemplate}
        onSetDefaultPageTemplate={props.onSetDefaultPageTemplate}
        onEditPageTemplate={props.onEditPageTemplate}
        onDeletePageTemplate={props.onDeletePageTemplate}
        onNewPageTemplate={props.onNewPageTemplate}
      />
    );
  }

  const expandedBlock = createMemo(() =>
    props.expandedBlockId !== null
      ? (blocksByIdMap().get(props.expandedBlockId) ?? null)
      : null,
  );
  const expandedBlockIdKey = createMemo(() => expandedBlock()?.id ?? null);

  const autoBaseNodes = createMemo(
    () =>
      props.allNodes.filter((n) => n.parent_id === props.container.id && !isTemplateNode(n)),
    { equals: shallowArrayEqual },
  );

  // Surface any unfiled items or unplaced docs belonging to this container that aren't in a block/collection yet

  const unfiledItems = createMemo(
    () => {
      const placedDocIds = new Set<number>();
      const shownInLocalCollections = new Set<number>();
      const resolvedMap = resolvedCollectionNodesMap();
      for (const blk of props.blocks) {
        if (isPageTile(blk)) {
          const nid = pageTileTargetId(cfgOf(blk));
          if (nid > 0) placedDocIds.add(nid);
        } else if (blk.kind === "collection" || blk.kind === "hoist") {
          for (const n of resolvedMap.get(blk.id) ?? []) {
            shownInLocalCollections.add(n.id);
          }
        }
      }
      return props.allNodes
        .filter(
          (n) =>
            n.parent_id === props.container.id &&
            !isTemplateNode(n) &&
            !placedDocIds.has(n.id) &&
            !shownInLocalCollections.has(n.id),
        )
        .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
    },
    { equals: shallowArrayEqual },
  );

  const autoBaseModel = createMemo(() => {
    for (const n of autoBaseNodes()) {
      const m = n.models[0];
      if (m && props.formsByModel[m]) return m;
    }
    return "";
  });

  const defaultAutoViews: SavedBaseView[] = [
    {
      id: "default",
      name: "Table",
      type: "table",
      filters: [],
      sortField: "title",
      sortDir: "asc",
    },
  ];

  const isFullWidth = () => {
    const raw = props.container.props.full_width;
    if (raw === true || raw === "true") return true;
    if (raw === false || raw === "false") return false;
    return props.defaultFullWidth === true;
  };
  const isFullPageDb = () => isCollectionPage(props.container);
  const primaryDbBlock = createMemo(
    () =>
      props.blocks.find(
        (b) => b.kind === "collection" || b.kind === "hoist" || b.kind === "containers",
      ) ?? null,
  );
  const primaryDbBlockId = createMemo(() => primaryDbBlock()?.id ?? null);

  const parentContainer = createMemo(() =>
    props.container.parent_id !== null
      ? (nodesByIdMap().get(props.container.parent_id) ?? null)
      : null,
  );

  const { draggingBlockId, clearDragState, renderGutterGrip, renderLayoutRows } =
    createCanvasDragDrop({
      props,
      layoutRows,
      rowLeadIds,
      blocksByIdMap,
      isBlockFocused,
      setFocusedBlockId,
      layout,
      renderBlockInner: (blockId, initialBlock) => renderBlockInner(blockId, initialBlock),
    });

  // j on a collection's last row (or k on its first) leaves for the next block up or
  // down, as collections embedded in docs leave for the text around them.
  function collectionBlockExit(id: number, dir: 1 | -1) {
    const list = orderedVisibleBlocks();
    const idx = list.findIndex((b) => b.id === id);
    if (idx < 0) return undefined;
    const next = list[idx + dir];
    if (next) return () => focusBlockById(next.id);
    if (dir === -1 && hasSpaceIntro()) return () => focusSpaceIntro("end");
    if (dir === -1 && propsInPath()) {
      return () => {
        focusProperties("last");
      };
    }
    if (dir === -1) return titleExitUp();
    return undefined;
  }

  const { renderCollectionBase } = createCollectionBaseRenderer({
    props,
    cfgOf,
    resolvedCollectionNodesMap,
    isFullPageDb,
    openBlockMenuAt,
    openBlockMenuFromButton,
    collections,
    blockExit: collectionBlockExit,
    pageKeys: () => pageKeyActions(),
  });

  const { renderBlockInner, renderExpandedBlock } = createBlockRenderers({
    props,
    blocksByIdMap,
    nodesByIdMap,
    resolvedCollectionNodesMap,
    cfgOf,
    blocksInSection,
    isBlockFocused,
    setFocusedBlockId,
    expandedBlock,
    openBlockMenuFromButton,
    openBlockMenuFromContext,
    renderCollectionBase,
    collections,
    moveBlockToSection,
    draggingBlockId,
    clearDragState,
    renderGutterGrip,
  });

  // The page keys (pageKeys.ts) as a layout page does them: its text is the page text
  // above the blocks, and a new child page gets a tile here.
  function pageKeyActions(): PageKeyActions {
    return {
      editText: (how) => {
        focusSpaceIntro(how === "i" ? "start" : "end", how);
      },
      addChecklist: () => {
        if (!props.onSaveContainerBody) return;
        const cur = spaceBodyDraft() ?? spaceIntroProse();
        const next = cur.trim() ? `${cur.trimEnd()}\n\n- [ ] ` : "- [ ] ";
        focusSpaceIntro("end", "a");
        setSpaceIntroOpen(true);
        setSpaceBodyDraft(next);
        const merged = mergeProseWithPreservedEmbeds(next, props.container.body_md);
        if (merged !== props.container.body_md) props.onSaveContainerBody(merged);
      },
      openModelPicker:
        props.onUpdateModels && (props.availableModels?.length ?? 0) > 0
          ? () => setModelPickerTick((t) => t + 1)
          : undefined,
      stepSibling: (delta) => {
        const next = siblingStep(props.siblingNodes ?? [], props.container.id, delta);
        if (!next) return false;
        commitTitle();
        props.onOpenNode(next);
        return true;
      },
      changeDisplayMode: props.onChangeDisplayMode,
      addProperty: () => {
        setFocusedBlockId(null);
        setPropAddTick((t) => t + 1);
      },
      togglePin: props.onTogglePin,
      rename: () => void editTitle(),
      deletePage: () => props.onDeleteNode?.(props.container),
      // A collection page's new child is a row, named in place on its New line.
      newChildPage: isFullPageDb()
        ? () => {
            canvasRootEl
              ?.querySelector(".base-wrap")
              ?.dispatchEvent(new CustomEvent("trackr:collection-add", { detail: { mode: "quick" } }));
          }
        : props.onNewChildPage
        ? () => {
            const parent = props.container;
            void props.onNewChildPage?.(parent).then((made) => {
              if (made) props.onOpenNode(made.page);
            });
          }
        : undefined,
      openParent: () => {
        const parent = parentContainer();
        if (parent) props.onOpenNode(parent);
      },
    };
  }

  const { handleCanvasKeyDown } = createCanvasKeyboard({
    props,
    pageKeys: pageKeyActions,
    canvasRoot: () => canvasRootEl,
    slashInsertOpen,
    setSlashInsertOpen,
    blockMenu,
    setBlockMenu,
    spaceIntroOpen,
    setSpaceIntroOpen,
    spaceBodyDraft,
    setSpaceBodyDraft,
    spaceIntroProse,
    hasSpaceIntro,
    focusSpaceIntro,
    focusProperties,
    propsInPath,
    togglePropsCollapsed,
    focusedPropSlot,
    focusedBlockId,
    setFocusedBlockId,
    focusBlockById,
    titleFocused,
    setTitleFocused,
    focusTitle,
    editTitle,
    expandedBlock,
    isFullPageDb,
    isFullWidth,
    orderedVisibleBlocks,
    visibleGridRows,
    cfgOf,
    collections,
    layout,
  });

  // Escape out of a collection on this canvas selects its block again, one level up,
  // the way a doc returns to the embedded collection's card.
  function onCollectionExitEscape(e: Event) {
    // A collection page has no block to go back to; Escape stays on the page.
    if (isFullPageDb()) return;
    const t = e.target instanceof HTMLElement ? e.target : null;
    if (!t || !canvasRootEl?.contains(t) || t.closest(".cm-embed-slot")) return;
    const blockId = Number(t.closest("[data-block-id]")?.getAttribute("data-block-id") ?? NaN);
    if (Number.isFinite(blockId)) focusBlockById(blockId);
  }

  // Alt+N (app/keyboard.ts): this page makes the child page, as with n.
  function onNewChildRequest(e: Event) {
    if (e.defaultPrevented || props.paneActive === false || document.querySelector(".peek-backdrop")) return;
    const make = pageKeyActions().newChildPage;
    if (!make) return;
    e.preventDefault();
    make();
  }

  onSettled(() => {
    window.addEventListener("pointerdown", closeMenuOnDocPointer);
    window.addEventListener("keydown", handleCanvasKeyDown);
    window.addEventListener("trackr:collection-exit-escape", onCollectionExitEscape);
    window.addEventListener("trackr:new-child-page", onNewChildRequest);
    return () => {
      window.removeEventListener("trackr:new-child-page", onNewChildRequest);
      window.removeEventListener("pointerdown", closeMenuOnDocPointer);
      window.removeEventListener("keydown", handleCanvasKeyDown);
      window.removeEventListener("trackr:collection-exit-escape", onCollectionExitEscape);
    };
  });

  const currentView = (): PageView => (isFullPageDb() ? "collection" : "layout");

  function commitTitle() {
    const d = titleCancelled ? null : titleDraft();
    titleCancelled = false;
    setTitleDraft(null);
    if (d !== null && d.trim() && d.trim() !== props.container.title) {
      props.onQuickRename(props.container, d.trim());
    }
  }

  function renderHeader() {
    return (
      <PageHeader
        node={props.container}
        view={currentView()}
        parent={parentContainer()}
        onBack={() => {
          const parent = parentContainer();
          if (parent) props.onOpenNode(parent);
        }}
        titleValue={titleDraft() !== null ? titleDraft()! : props.container.title}
        titleRef={(el) => {
          titleInputEl = el;
        }}
        onTitleInput={(v) => setTitleDraft(v)}
        onTitleBlur={commitTitle}
        onTitleKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
            setTitleFocused(true);
          } else if (e.key === "Escape") {
            e.preventDefault();
            titleCancelled = true;
            setTitleDraft(null);
            e.currentTarget.blur();
            setTitleFocused(true);
          }
        }}
        titleFocused={titleFocused()}
        onUpdateProp={props.onQuickPropChange}
        availableModels={props.availableModels}
        onEditModel={props.onEditModel ? (m) => props.onEditModel?.(m) : undefined}
        onUpdateModels={props.onUpdateModels}
        modelPickerTick={modelPickerTick()}
        onModelAttached={() => {
          if (propsCollapsed()) togglePropsCollapsed();
        }}
        onChangeView={props.onChangeView && !isTemplateNode(props.container) ? props.onChangeView : undefined}
        viewBlockedReason={(v) => viewSwitchBlocked(currentView(), v, props.container.body_md)}
        isPinned={props.isPinned}
        onTogglePin={props.onTogglePin}
        menu={
          <PageMenu
            page={() => ({ ...props.container, title: titleDraft() ?? props.container.title })}
            view={currentView()}
            allNodes={props.allNodes}
            allBlocks={props.allBlocks}
            onRunReport={props.onRunReportById}
            onBeforeAction={commitTitle}
            onChangeView={props.onChangeView}
            viewBlockedReason={(v) => viewSwitchBlocked(currentView(), v, props.container.body_md)}
            onOpenNewTab={props.onOpenNodeNewTab ? () => props.onOpenNodeNewTab?.(props.container) : undefined}
            onOpenSettings={props.onOpenContainerSettings}
            settingsCount={props.settingsCount}
            onOpenGraph={props.onOpenLocalGraph}
            isPinned={props.isPinned}
            onTogglePin={props.onTogglePin}
            fullWidth={isFullWidth()}
            onSetFullWidth={isFullPageDb() ? undefined : setWidthPref}
            layoutLocked={props.editMode === false}
            onToggleLayoutLock={isFullPageDb() ? undefined : props.onToggleEditMode}
            onSaveAsTemplate={props.onSaveAsTemplate}
            onDelete={props.onDeleteNode ? () => props.onDeleteNode?.(props.container) : undefined}
          />
        }
      />
    );
  }

  function setWidthPref(nextFull: boolean) {
    if (isFullWidth() === nextFull) return;
    const colDefault = props.defaultFullWidth === true;
    props.onQuickPropChange(props.container, "full_width", nextFull === colDefault ? "" : nextFull);
  }

  function renderProps(layout: boolean) {
    return (
      <PagePropertiesPanel
        node={props.container}
        allNodes={props.allNodes}
        formsByModel={props.formsByModel}
        availableModels={props.availableModels}
        collectionFields={props.collectionFields}
        onUpdateProp={props.onQuickPropChange}
        onAddCollectionProperty={props.onAddCollectionProperty}
        onOpenNode={props.onOpenNode}
        onOpenNodeNewTab={props.onOpenNodeNewTab}
        onOpenWikilink={props.onOpenWikilink}
        collapsed={propsCollapsed()}
        onSetCollapsed={(next) => {
          if (next !== propsCollapsed()) togglePropsCollapsed();
        }}
        focusedSlot={focusedPropSlot()}
        startAddTick={propAddTick()}
        onFocusSlot={(slot) => {
          if (slot >= 0) setFocusedBlockId(null);
          setFocusedPropSlot(slot);
        }}
        onExitDown={layout ? propertiesExitDown() : undefined}
        onExitUp={layout ? titleExitUp() : undefined}
        paneActive={props.paneActive}
      />
    );
  }

  return (
    <>
    <Show
      when={expandedBlockIdKey()}
      fallback={
        <Show
          when={!isFullPageDb()}
          fallback={
            <div
              ref={canvasRootEl}
              class="notion-page-root full-width notion-fullpage-db"
              onFocusIn={(e) => {
                // Stepping into the rows lets go of the title highlight.
                if (e.target instanceof HTMLElement && e.target.closest(".base-wrap")) setTitleFocused(false);
              }}
            >
              {renderHeader()}
              {renderProps(false)}

          {/* Optional inline Markdown notes on any Hub/Space (unified node parity with Docs) */}
          <Show when={props.onSaveContainerBody}>
            <SpaceIntroEditor
              container={props.container}
              open={spaceIntroOpen() || spaceIntroProse().trim().length > 0}
              value={spaceBodyDraft() ?? spaceIntroProse()}
              mode={spaceBodyMode()}
              vimMode={props.vimMode}
              allNodes={props.allNodes}
              onOpenWikilink={props.onOpenWikilink}
              onOpenNode={props.onOpenNode}
              onOpenNodeNewTab={props.onOpenNodeNewTab}
              onAddText={() => focusSpaceIntro("start")}
              onExitUp={spaceIntroExitUp()}
              onExitDown={spaceIntroExitDown()}
              onModeChange={setSpaceBodyMode}
              onLeave={() => {
                closeSpaceIntroIfEmpty();
                if (spaceIntroProse().trim().length > 0) {
                  setSpaceBodyDraft(null);
                }
              }}
              onChange={(next) => setSpaceBodyDraft(next)}
              onSave={(next) => {
                const merged = mergeProseWithPreservedEmbeds(next, props.container.body_md);
                if (merged !== props.container.body_md) {
                  props.onSaveContainerBody?.(merged);
                }
                setSpaceBodyDraft(next);
              }}
            />
          </Show>
              <Show
                when={primaryDbBlockId()}
                fallback={
                  <div class="notion-db-block fullpage">
                    <CollectionViews
                      nodes={autoBaseNodes()}
                      allNodes={props.allNodes}
                      views={defaultAutoViews}
                      activeViewId="default"
                      onChangeViews={(nextViews, nextActiveId) =>
                        props.onMaterializeAutoBase?.(nextViews, nextActiveId)
                      }
                      modelForm={autoBaseModel() ? props.formsByModel[autoBaseModel()] : undefined}
                      formsByModel={props.formsByModel}
                      addLabel={autoBaseModel() || "Page"}
                      onAddNew={(extraProps) =>
                        props.onCreateChild({
                          kind: "item",
                          model: autoBaseModel() || undefined,
                          initialProps: extraProps,
                        })
                      }
                      onQuickCreate={(title, initialProps, extra) =>
                        props.onQuickCreate({
                          title,
                          kind: "item",
                          model: autoBaseModel() || undefined,
                          models: extra?.models?.length
                            ? [...new Set([...(autoBaseModel() ? [autoBaseModel()] : []), ...extra.models])]
                            : undefined,
                          body_md: extra?.body_md,
                          props: initialProps,
                        })
                      }
                      onQuickRename={props.onQuickRename}
                      onDeleteNode={props.onDeleteNode}
                      onCopyNodes={props.onCopyNodes}
                      onPasteNodes={
                        props.onPasteNodes
                          ? (overrideProps) =>
                              props.onPasteNodes!({
                                parentId: props.container.id,
                                kind: "item",
                                model: autoBaseModel() || undefined,
                                overrideProps,
                              })
                          : undefined
                      }
                      copiedItemCount={props.copiedItemCount}
                      onOpenNode={props.onOpenNode}
                      onOpenWikilink={props.onOpenWikilink}
                      onQuickPropChange={props.onQuickPropChange}
                      keyboardActive={props.paneActive !== false}
                      pageKeys={pageKeyActions}
                    />
                  </div>
                }
              >
                {(dbId) => {
                  const initialDb = blocksByIdMap().get(dbId()) ?? primaryDbBlock();
                  return (
                    <Show when={initialDb}>
                      <div class="notion-db-block fullpage">
                        {renderCollectionBase(initialDb!, false)}
                      </div>
                    </Show>
                  );
                }}
              </Show>
            </div>
          }
        >
        <div
          ref={canvasRootEl}
          class={isFullWidth() ? "notion-page-root full-width" : "notion-page-root"}
        >
          <Show when={isTemplateNode(props.container)}>
            <TemplateEditBanner
              templateContextLabel={props.templateContextLabel}
              isDefaultTemplate={props.isDefaultTemplate}
              onToggleDefaultTemplate={props.onToggleDefaultTemplate}
              onUseTemplate={props.onUseTemplate}
              onDoneTemplate={props.onDoneTemplate}
            />
          </Show>

          {renderHeader()}

          {renderProps(true)}

          {/* Optional inline Markdown notes on any Hub/Space (unified node parity with Docs) */}
          <Show when={props.onSaveContainerBody}>
            <SpaceIntroEditor
              container={props.container}
              open={spaceIntroOpen() || spaceIntroProse().trim().length > 0}
              value={spaceBodyDraft() ?? spaceIntroProse()}
              mode={spaceBodyMode()}
              vimMode={props.vimMode}
              allNodes={props.allNodes}
              onOpenWikilink={props.onOpenWikilink}
              onOpenNode={props.onOpenNode}
              onOpenNodeNewTab={props.onOpenNodeNewTab}
              onAddText={() => focusSpaceIntro("start")}
              onExitUp={spaceIntroExitUp()}
              onExitDown={spaceIntroExitDown()}
              onModeChange={setSpaceBodyMode}
              onLeave={() => {
                closeSpaceIntroIfEmpty();
                if (spaceIntroProse().trim().length > 0) {
                  setSpaceBodyDraft(null);
                }
              }}
              onChange={(next) => setSpaceBodyDraft(next)}
              onSave={(next) => {
                const merged = mergeProseWithPreservedEmbeds(next, props.container.body_md);
                if (merged !== props.container.body_md) {
                  props.onSaveContainerBody?.(merged);
                }
                setSpaceBodyDraft(next);
              }}
            />
          </Show>

          <Show
            when={props.blocks.length > 0}
            fallback={
              <div class="notion-empty-hint">
                Empty page — press / or add a collection, page, or page tile below.
              </div>
            }
          >
            {renderLayoutRows()}
          </Show>

          {/* Unfiled Inbox Tray: shows fast-captured / unplaced items & notes in this container */}
          <UnfiledTray
            items={unfiledItems()}
            onOpenNode={props.onOpenNode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onOpenQuickCapture={props.onOpenQuickCapture}
            onMoveToCollection={props.onMoveToCollection}
            onDeleteNode={props.onDeleteNode}
          />

          <Show when={props.editMode && props.expandedBlockId === null}>{renderAddBar()}</Show>
        </div>
        </Show>
      }
    >
      {(expId) => renderExpandedBlock(expId)}
    </Show>

    {/* Floating 3-Dot / Right-Click Block Context Menu (Inline <-> Full Page, Open in Tab, Settings, Delete) */}
    <Show when={blockMenu()}>
      {(bm) => (
        <BlockContextMenu
          block={bm().block}
          left={bm().left}
          top={bm().top}
          blocks={props.blocks}
          allBlocks={props.allBlocks}
          isFullPageDb={isFullPageDb()}
          layoutRows={layoutRows()}
          cfgOf={cfgOf}
          linkedContainerForBlock={linkedContainerForBlock}
          dbBlockForContainer={dbBlockForContainer}
          findBlockCoords={findBlockCoords}
          onClose={() => setBlockMenu(null)}
          onCommitBlock={props.onCommitBlock}
          onPromoteCollectionToModel={props.onPromoteCollectionToModel}
          onToggleCollectionPageMode={toggleCollectionPageMode}
          onToggleContainerInlineMode={toggleContainerInlineMode}
          onOpenNodeNewTab={props.onOpenNodeNewTab}
          onOpenDocTile={props.onOpenDocTile}
          onOpenBlockNewTab={props.onOpenBlockNewTab}
          onMoveBlockToSection={moveBlockToSection}
          onMoveVertical={moveFocusedBlockVertical}
          onMoveHorizontal={moveFocusedBlockHorizontal}
          onMakeFullWidth={makeBlockFullWidth}
          onEqualizeRowColumns={equalizeRowColumns}
          onMoveCollectionBlock={props.onMoveCollectionBlock}
          onMoveContainerNode={props.onMoveContainerNode}
          onEditBlock={props.onEditBlock}
          onDeleteBlock={props.onDeleteBlock}
        />
      )}
    </Show>
      {/* Floating / Quick Insert Menu (triggered via `/` key anywhere on a Container!) */}
      <Show when={slashInsertOpen() && slashFloating()}>
        <SlashInsertPopover
          floating={true}
          targetSectionTitle={slashTargetSectionTitle()}
          items={slashInsertItems()}
          onClose={() => setSlashInsertOpen(false)}
        />
      </Show>
    </>
  );
}
