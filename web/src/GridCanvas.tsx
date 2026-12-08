import { createEffect, createMemo, createSignal, For, lazy, Loading, onSettled, Show } from "solid-js";
import {
  computeBacklinks,
  encodeFlatDcf,
  isTemplateNode,
  mergeCollectionForm,
  parseCollectionFields,
  parseCsvIds,
  parseCsvStrings,
  parseFlatDcf,
  parseSavedViews,
  resolveCollectionNodes,
  resolveDefaultProps,
  type Attachment,
  type BaseViewStyle,
  type CollectionFieldSpec,
  type CollectionItemTemplate,
  type ContainerBlock,
  type ModelForm,
  type PageTemplate,
  type PropValue,
  type SavedBaseView,
  type TrackrNode,
} from "./api";
import { CollectionViews } from "./CollectionViews";
import { BlockContextMenu } from "./canvas/BlockContextMenu";
import { CanvasAddBar } from "./canvas/CanvasAddBar";
import { ContainerHeroHeader } from "./canvas/ContainerHeroHeader";
import { NodePropertiesPanel } from "./canvas/NodePropertiesPanel";
import { SlashInsertPopover, type SlashInsertItem } from "./canvas/SlashInsertPopover";
import { createCanvasModel } from "./canvas/canvasModel";
import { createCanvasKeyboard } from "./canvas/canvasKeyboard";
import { createCollectionBlockActions } from "./canvas/collectionBlocks";
import { createLayoutActions } from "./canvas/layoutActions";
import { findBlockCoords } from "./canvas/layoutOps";
import { slashInsertItems as buildSlashInsertItems } from "./canvas/slashInsertItems";
import { UnfiledTray } from "./UnfiledTray";
import type { OpenDisplayMode } from "./NodePageView";
import { createKeySelector, shallowArrayEqual } from "./reactive";
import { activeNodeDrag, clearNodeDrag, readDraggedNodeIds } from "./dragTransfer";
import {
  parseCsvList,
  type DropZone,
  type LayoutColumn,
} from "./gridLayout";
import type { ObsidianMode } from "./ObsidianEditor";
import { mergeProseWithPreservedEmbeds, stripAllEmbedMarkers } from "./docEmbeds";
const ObsidianEditor = lazy(() => import("./ObsidianEditor"), { export: "ObsidianEditor" });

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
  onOpenCollectionNode?: (node: TrackrNode, block: ContainerBlock, mode: OpenDisplayMode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenBlockNewTab?: (block: ContainerBlock) => void;
  onOpenDocTile?: (block: ContainerBlock, inNewTab?: boolean) => void;
  onQuickNewDoc?: (sectionId?: number) => void;
  onQuickNewCanvas?: (sectionId?: number) => void;
  onOpenContainerSettings?: () => void;
  onOpenLocalGraph?: () => void;
  onToggleEditMode?: () => void;
  isPinned?: boolean;
  onTogglePin?: () => void;
  onSwitchToPage?: () => void;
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
  onAddBlockKind: (
    kind: "collection" | "doc" | "container" | "button" | "hoist",
    sectionId?: number,
  ) => void;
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
  onRunOutputById?: (outputId: number) => void;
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
  onMoveContainerNode?: (container: TrackrNode) => void;
  onOpenDailyNote?: () => void;
  onSyncIntegrationById?: (blockId: number) => void;
  onDropNodesToContainer?: (
    nodeIds: number[],
    targetContainerId: number,
    opts?: { sectionId?: number },
  ) => void;
  onDropNodesToCollectionBlock?: (nodeIds: number[], targetBlock: ContainerBlock) => void;
  slashMenuTrigger?: number;
}

export function GridCanvas(props: GridCanvasProps) {
  // Drag-and-drop block reordering + multi-block Notion columns + between-row full-width drop
  const [draggingBlockId, setDraggingBlockId] = createSignal<number | null>(null);
  const [dropHint, setDropHint] = createSignal<{ targetId: number; zone: DropZone } | null>(null);
  const [nodeDropBlockId, setNodeDropBlockId] = createSignal<number | null>(null);
  const [rowGapHint, setRowGapHint] = createSignal<number | null>(null);
  const [colTailHint, setColTailHint] = createSignal<{ rowIdx: number; colIdx: number } | null>(
    null,
  );

  // Live horizontal column width resize preview (keyed by first block id in each column)
  const [widthOverrides, setWidthOverrides] = createSignal<Record<number, number>>({});

  // Per-block independent doc draft & editor mode maps
  const [docDrafts, setDocDrafts] = createSignal<Record<number, string>>({});
  const [docModes, setDocModes] = createSignal<Record<number, ObsidianMode>>({});

  // Quiet optional inline Markdown body on any Space/Hub (unified parity with Docs)
  const [spaceIntroOpen, setSpaceIntroOpen] = createSignal(false);
  const [spaceBodyDraft, setSpaceBodyDraft] = createSignal<string | null>(null);
  const [spaceBodyMode, setSpaceBodyMode] = createSignal<ObsidianMode>("live");
  const [propsCollapsed, setPropsCollapsed] = createSignal(
    (() => {
      try {
        return localStorage.getItem("trackr_props_collapsed_v1") === "1";
      } catch {
        return false;
      }
    })(),
  );
  const [focusedPropSlot, setFocusedPropSlot] = createSignal<number>(-1);
  function togglePropsCollapsed() {
    const next = !propsCollapsed();
    setPropsCollapsed(next);
    if (next) setFocusedPropSlot(-1);
    try {
      localStorage.setItem("trackr_props_collapsed_v1", next ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }
  function focusProperties(edge: "first" | "last" = "last"): boolean {
    const wrap = canvasRootEl?.querySelector(".layout-props-wrap");
    if (!(wrap instanceof HTMLElement)) return false;
    setFocusedBlockId(null);
    if (propsCollapsed()) {
      setPropsCollapsed(false);
      try {
        localStorage.setItem("trackr_props_collapsed_v1", "0");
      } catch {
        // ignore storage errors
      }
    }
    queueMicrotask(() => {
      const freshWrap = canvasRootEl?.querySelector(".layout-props-wrap");
      const count = Number(freshWrap?.getAttribute("data-layout-prop-count") ?? "0");
      const targetSlot = edge === "first" ? 0 : Math.max(0, count - 1);
      setFocusedPropSlot(targetSlot);
      queueMicrotask(() => {
        freshWrap
          ?.querySelector(`[data-layout-prop-slot="${targetSlot}"]`)
          ?.scrollIntoView({ block: "nearest" });
      });
    });
    return true;
  }
  let spaceIntroWrapEl: HTMLDivElement | undefined;
  const spaceIntroProse = () => stripAllEmbedMarkers(props.container.body_md);
  const hasSpaceIntro = () => spaceIntroOpen() || spaceIntroProse().trim().length > 0;
  function closeSpaceIntroIfEmpty() {
    if (!(spaceBodyDraft() ?? spaceIntroProse()).trim()) {
      setSpaceIntroOpen(false);
      setSpaceBodyDraft(null);
    }
  }
  function focusSpaceIntro(edge: "start" | "end" = "start"): boolean {
    if (!props.onSaveContainerBody) return false;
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
        host.dispatchEvent(new CustomEvent("trackr:editor-focus-edge", { detail: { edge } }));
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
  }

  const [focusedBlockId, setFocusedBlockId] = createSignal<number | null>(null);
  const isBlockFocused = createKeySelector(focusedBlockId);
  const isBlockDragging = createKeySelector(draggingBlockId);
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

  const collections = createCollectionBlockActions({ props, cfgOf, nodesByIdMap });
  const {
    linkedContainerForBlock,
    dbBlockForContainer,
    pasteIntoCollectionBlock,
    collectionTemplatesFor,
    openCreateFormForCollection,
    toggleBlockCollapsed,
    toggleCollectionPageMode,
    toggleContainerInlineMode,
    updateBlockViews,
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
    commitMany,
    applyBlockDrop,
    applyRowGapDrop,
    applyColTailDrop,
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

  const [sectionDropId, setSectionDropId] = createSignal<number | null>(null);
  const [sectionTitleDrafts, setSectionTitleDrafts] = createSignal<Record<number, string>>({});

  function clearDragState() {
    setDraggingBlockId(null);
    setDropHint(null);
    setRowGapHint(null);
    setColTailHint(null);
  }

  function startColResize(
    ev: PointerEvent,
    rowEl: HTMLElement | null,
    leftCol: LayoutColumn,
    rightCol: LayoutColumn,
  ) {
    if (!props.editMode || ev.button !== 0 || !rowEl || !leftCol[0] || !rightCol[0]) return;
    ev.preventDefault();
    const startX = ev.clientX;
    const rowWidth = Math.max(200, rowEl.getBoundingClientRect().width);
    const unitPx = rowWidth / 12;
    const origLeft = Math.max(2, leftCol[0].w);
    const origRight = Math.max(2, rightCol[0].w);
    const pairSum = origLeft + origRight;
    const leftKey = leftCol[0].id;
    const rightKey = rightCol[0].id;

    const onMove = (e: PointerEvent) => {
      const deltaUnits = Math.round((e.clientX - startX) / unitPx);
      const nextLeft = Math.max(2, Math.min(pairSum - 2, origLeft + deltaUnits));
      const nextRight = pairSum - nextLeft;
      setWidthOverrides({ [leftKey]: nextLeft, [rightKey]: nextRight });
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const ov = widthOverrides();
      setWidthOverrides({});
      const finalLeft = ov[leftKey];
      const finalRight = ov[rightKey];
      if (
        finalLeft !== undefined &&
        finalRight !== undefined &&
        (finalLeft !== origLeft || finalRight !== origRight)
      ) {
        commitMany(
          [
            ...leftCol.map((b) => ({ ...b, w: finalLeft })),
            ...rightCol.map((b) => ({ ...b, w: finalRight })),
          ],
          "Resize columns",
        );
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function widthForCol(col: LayoutColumn): number {
    const first = col[0];
    if (!first) return 12;
    const ov = widthOverrides()[first.id];
    return ov !== undefined ? ov : Math.max(1, first.w);
  }

  function docTextForBlock(b: ContainerBlock, cfg: Record<string, string>): string {
    const draft = docDrafts()[b.id];
    if (draft !== undefined) return draft;
    const nodeId = Number(cfg.node_id || 0);
    if (nodeId > 0) {
      const target = nodesByIdMap().get(nodeId);
      if (target) return target.body_md;
    }
    return cfg.body ?? "";
  }

  function docModeForBlock(b: ContainerBlock): ObsidianMode {
    return docModes()[b.id] ?? "live";
  }

  function renderGutterGrip(blockId: number) {
    return (
      <Show when={props.editMode}>
        <span
          class="notion-gutter-grip"
          draggable="true"
          title="Drag to move or drop beside another block for columns"
          onClick={(e) => e.stopPropagation()}
          onDragStart={(e) => {
            setDraggingBlockId(blockId);
            e.dataTransfer?.setData("application/x-trackr-block", String(blockId));
            if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
          }}
          onDragEnd={() => {
            clearDragState();
          }}
        >
          ⋮⋮
        </span>
      </Show>
    );
  }

  function renderCollectionBase(
    initialBlock: ContainerBlock,
    expanded: boolean,
    hostBlock?: ContainerBlock,
  ) {
    const liveBlock = createMemo(
      () => props.allBlocks.find((x) => x.id === initialBlock.id) ?? initialBlock,
    );
    const menuTarget = createMemo(() =>
      hostBlock
        ? (props.allBlocks.find((x) => x.id === hostBlock.id) ?? hostBlock)
        : liveBlock(),
    );
    const cfg = () => cfgOf(liveBlock());
    const isLegacyContainers = () => liveBlock().kind === "containers";
    const fallbackType: BaseViewStyle = "table";

    const views = createMemo(() => parseSavedViews(cfg(), fallbackType));
    const activeViewId = () => cfg().active_view || views()[0].id;
    const extraFields = createMemo(() => parseCsvList(cfg().extra_fields));
    const localFieldSpecs = createMemo(() => parseCollectionFields(cfg()));

    const nodes = createMemo(
      () =>
        resolvedCollectionNodesMap().get(liveBlock().id) ??
        resolveCollectionNodes(liveBlock(), props.allNodes, props.allBlocks),
      { equals: shallowArrayEqual },
    );

    const linkedCols = createMemo(() => parseCsvIds(cfg().source_collections));
    const explicitConts = createMemo(() => parseCsvIds(cfg().source_containers));
    const modelNames = createMemo(() => parseCsvStrings(cfg().models || cfg().model));
    const primaryModel = () => modelNames()[0] || "";
    const colTag = () => (cfg().collection_tag || "").trim();
    const isContainerCollection = () => isLegacyContainers() || cfg().item_kind === "container";
    const isMultiSource = () =>
      linkedCols().length > 0 ||
      explicitConts().length > 1 ||
      cfg().scope === "global" ||
      cfg().scope === "subtree" ||
      liveBlock().kind === "hoist";

    const badgeText = () => {
      if (linkedCols().length > 0) return `${linkedCols().length} linked`;
      if (explicitConts().length > 0) return `${explicitConts().length} containers`;
      if (isContainerCollection()) return "containers";
      if (modelNames().length > 1) return modelNames().join(" + ");
      if (primaryModel()) return primaryModel();
      if (liveBlock().kind === "hoist" || cfg().scope === "subtree") return "subtree";
      if (cfg().scope === "global") return "global";
      return "";
    };

    const mergedForm = createMemo(() =>
      !isContainerCollection()
        ? mergeCollectionForm(
            primaryModel() ? props.formsByModel[primaryModel()] : undefined,
            localFieldSpecs(),
            cfg().title || "Collection",
          )
        : undefined,
    );

    const collectionTemplates = (): CollectionItemTemplate[] => collectionTemplatesFor(liveBlock());
    const defaultTplId = () => (cfg().default_template_id || "").trim();
    const defaultTpl = () => {
      const id = defaultTplId();
      return id ? (collectionTemplates().find((t) => t.id === id) ?? null) : null;
    };
    const openCreateModalForCollection = (
      extraInitialProps?: Record<string, PropValue>,
      opts?: { useDefaultTemplate?: boolean },
    ) => openCreateFormForCollection(liveBlock(), extraInitialProps, opts);

    const canCollapse = () => !expanded && !isFullPageDb();
    const isCollapsed = () => canCollapse() && cfgOf(menuTarget()).collapsed === "true";
    const colDisplayTitle = () =>
      cfg().title || (isLegacyContainers() ? "Containers" : liveBlock().kind);

    return (
      <Show
        when={!isCollapsed()}
        fallback={
          <div class="doc-embedded-collapsed-bar layout-col-collapsed-bar">
            <button
              type="button"
              class="doc-embedded-collapsed-main"
              title={`Expand "${colDisplayTitle()}" (z or Space)`}
              onClick={(e) => {
                e.stopPropagation();
                toggleBlockCollapsed(menuTarget());
              }}
            >
              <span class="doc-col-fold-caret">▸</span>
              <span class="base-view-icon" style="opacity: 0.78">
                {primaryModel() ? "❖" : "⊞"}
              </span>
              <span class="doc-embedded-container-title">{colDisplayTitle()}</span>
              <span class="muted" style="font-size: 11.5px; flex-shrink: 0">
                · {nodes().length} {nodes().length === 1 ? "item" : "items"}
              </span>
              <Show when={badgeText()}>
                <span class="subtle-tag">{badgeText()}</span>
              </Show>
            </button>
            <div class="block-actions" style="opacity: 0.75">
              <button
                type="button"
                class="icon-btn"
                title="Open full-page view (⌘-click for new tab)"
                onClick={(e) => {
                  e.stopPropagation();
                  const newTab = e.metaKey || e.ctrlKey;
                  if (hostBlock) {
                    const target = linkedContainerForBlock(cfgOf(menuTarget()));
                    if (target) {
                      if (newTab && props.onOpenNodeNewTab) props.onOpenNodeNewTab(target);
                      else props.onOpenNode(target);
                    }
                  } else if (newTab && props.onOpenBlockNewTab) {
                    props.onOpenBlockNewTab(liveBlock());
                  } else {
                    props.onExpandBlock(liveBlock().id);
                  }
                }}
              >
                ⤢
              </button>
              <button
                type="button"
                class="icon-btn block-dots-btn"
                title="Block actions"
                onClick={(e) => {
                  e.stopPropagation();
                  const rect = e.currentTarget.getBoundingClientRect();
                  openBlockMenuAt(menuTarget(), rect.right - 210, rect.bottom + 4);
                }}
              >
                ⋯
              </button>
            </div>
          </div>
        }
      >
      <CollectionViews
        sourceBlockId={liveBlock().id}
        nodes={nodes()}
        allNodes={props.allNodes}
        views={views()}
        activeViewId={activeViewId()}
        onChangeViews={(nextViews, nextActiveId) =>
          updateBlockViews(liveBlock(), nextViews, nextActiveId)
        }
        modelForm={mergedForm()}
        sharedModelName={!isContainerCollection() && primaryModel() ? primaryModel() : undefined}
        availableModels={Object.keys(props.formsByModel)}
        formsByModel={props.formsByModel}
        extraColumns={extraFields()}
        showContainerColumn={isMultiSource()}
        headerLeft={
          !expanded ? (
            <span class="block-title notion-db-title">
              <Show when={canCollapse()}>
                <button
                  type="button"
                  class="ghost-tool doc-col-fold-btn"
                  title="Collapse collection (z or Space)"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleBlockCollapsed(menuTarget());
                  }}
                >
                  ▾
                </button>
              </Show>
              <span>{colDisplayTitle()}</span>
              <Show when={badgeText()}>
                <Show
                  when={primaryModel() && !isContainerCollection() && props.onEditModel}
                  fallback={<span class="subtle-tag">{badgeText()}</span>}
                >
                  <button
                    type="button"
                    class="subtle-tag clickable"
                    title={`Edit "${primaryModel()}" model`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onEditModel?.(primaryModel());
                    }}
                  >
                    ❖ {badgeText()}
                  </button>
                </Show>
              </Show>
            </span>
          ) : undefined
        }
        headerRight={
          !expanded ? (
            <div class="block-actions">
              <Show when={!isFullPageDb()}>
                <button
                  type="button"
                  class="icon-btn"
                  title="Open full-page view (⌘-click for new tab)"
                  onClick={(e) => {
                    const newTab = e.metaKey || e.ctrlKey;
                    if (hostBlock) {
                      const target = linkedContainerForBlock(
                        cfgOf(menuTarget()),
                      );
                      if (target) {
                        if (newTab && props.onOpenNodeNewTab) props.onOpenNodeNewTab(target);
                        else props.onOpenNode(target);
                      }
                    } else if (newTab && props.onOpenBlockNewTab) {
                      props.onOpenBlockNewTab(liveBlock());
                    } else {
                      props.onExpandBlock(liveBlock().id);
                    }
                  }}
                  onAuxClick={(e) => {
                    if (e.button !== 1) return;
                    e.preventDefault();
                    if (hostBlock) {
                      const target = linkedContainerForBlock(
                        cfgOf(menuTarget()),
                      );
                      if (target) props.onOpenNodeNewTab?.(target);
                    } else {
                      props.onOpenBlockNewTab?.(liveBlock());
                    }
                  }}
                >
                  ⤢
                </button>
                <Show when={hostBlock ? !!props.onOpenNodeNewTab : !!props.onOpenBlockNewTab}>
                  <button
                    type="button"
                    class="icon-btn"
                    title="Open Collection in new tab (⌘⇧↵)"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (hostBlock) {
                        const target = linkedContainerForBlock(
                          cfgOf(menuTarget()),
                        );
                        if (target) props.onOpenNodeNewTab?.(target);
                      } else {
                        props.onOpenBlockNewTab?.(liveBlock());
                      }
                    }}
                  >
                    ↗
                  </button>
                </Show>
              </Show>
              <button
                type="button"
                class="icon-btn block-dots-btn"
                title="Options (Turn into full page, open in new tab, settings, delete)"
                onClick={(e) => openBlockMenuFromButton(menuTarget(), e)}
              >
                ⋯
              </button>
            </div>
          ) : undefined
        }
        addLabel={
          isContainerCollection()
            ? "Container"
            : cfg().model
              ? cfg().model
              : "Item"
        }
        onAddNew={
          liveBlock().kind === "collection" || isLegacyContainers()
            ? (extraInitialProps) => {
                openCreateModalForCollection(extraInitialProps, { useDefaultTemplate: true });
              }
            : undefined
        }
        onAddBlankNew={
          liveBlock().kind === "collection" || isLegacyContainers()
            ? () => openCreateModalForCollection(undefined, { useDefaultTemplate: false })
            : undefined
        }
        onQuickCreate={
          liveBlock().kind === "collection" || isLegacyContainers()
            ? (title, initialProps) => {
                const def = !isContainerCollection() ? defaultTpl() : null;
                const liveDefNode =
                  def?.nodeId ? props.allNodes.find((n) => n.id === def.nodeId) : undefined;
                const rawDefProps: Record<string, PropValue> = def
                  ? { ...(liveDefNode ? liveDefNode.props : (def.props ?? {})) }
                  : {};
                delete rawDefProps._collection_template;
                delete rawDefProps._page_template;
                delete rawDefProps._collection;
                const defModels =
                  liveDefNode && liveDefNode.models.length > 0 ? liveDefNode.models : undefined;
                const defBody = def ? (liveDefNode ? liveDefNode.body_md : def.body_md) : undefined;
                return props.onQuickCreate({
                  title: def?.titlePrefix ? `${def.titlePrefix}${title}` : title,
                  kind: isContainerCollection()
                    ? "container"
                    : cfg().item_kind === "doc"
                      ? "doc"
                      : "item",
                  parentId: liveBlock().container_id,
                  model: isContainerCollection() ? undefined : cfg().model || undefined,
                  models: defModels,
                  body_md: defBody,
                  templateNodeId: liveDefNode?.id,
                  props: {
                    ...resolveDefaultProps(mergedForm()),
                    ...(def?.icon && !rawDefProps.icon ? { icon: def.icon } : {}),
                    ...rawDefProps,
                    ...(!isContainerCollection() && colTag() ? { _collection: colTag() } : {}),
                    ...(initialProps ?? {}),
                  },
                });
              }
            : undefined
        }
        onQuickRename={props.onQuickRename}
        onDeleteNode={props.onDeleteNode}
        onAddProperty={(fieldName) => {
          if (primaryModel() && !isContainerCollection() && props.onEditModel) {
            props.onEditModel(primaryModel(), true);
          } else if (fieldName && props.onAddExtraField) {
            props.onAddExtraField(liveBlock(), fieldName);
          }
        }}
        onSaveFieldSpec={
          !isContainerCollection() && props.onUpsertCollectionField
            ? (spec, prevName, choiceRenames) =>
                props.onUpsertCollectionField?.(liveBlock(), spec, prevName, choiceRenames)
            : undefined
        }
        onRenameProperty={
          props.onRenameExtraField
            ? (oldName, newName) => props.onRenameExtraField?.(liveBlock(), oldName, newName)
            : undefined
        }
        onDeleteProperty={
          props.onDeleteExtraField
            ? (fieldName) => props.onDeleteExtraField?.(liveBlock(), fieldName)
            : undefined
        }
        onOpenNode={(n) => {
          const openMode: OpenDisplayMode =
            cfg().open_in === "side" || cfg().open_in === "full"
              ? (cfg().open_in as OpenDisplayMode)
              : "center";
          if (props.onOpenCollectionNode) {
            props.onOpenCollectionNode(n, liveBlock(), openMode);
          } else {
            props.onOpenNode(n);
          }
        }}
        openInMode={
          cfg().open_in === "side" || cfg().open_in === "full"
            ? (cfg().open_in as OpenDisplayMode)
            : "center"
        }
        onChangeOpenInMode={(nextMode) => {
          const fresh = liveBlock();
          const nextCfg = parseFlatDcf(fresh.config_dcf);
          nextCfg.open_in = nextMode;
          props.onCommitBlock({ ...fresh, config_dcf: encodeFlatDcf(nextCfg) });
        }}
        itemWidth={cfg().item_width === "full" ? "full" : "standard"}
        onToggleItemWidth={() => {
          const fresh = liveBlock();
          const nextCfg = parseFlatDcf(fresh.config_dcf);
          nextCfg.item_width = nextCfg.item_width === "full" ? "standard" : "full";
          props.onCommitBlock({ ...fresh, config_dcf: encodeFlatDcf(nextCfg) });
        }}
        onOpenNodeNewTab={props.onOpenNodeNewTab}
        onOpenWikilink={props.onOpenWikilink}
        onDuplicateNode={props.onDuplicateNode}
        onCopyNodes={props.onCopyNodes}
        onPasteNodes={
          (liveBlock().kind === "collection" || isLegacyContainers()) && props.onPasteNodes
            ? (overrideProps) => pasteIntoCollectionBlock(liveBlock(), overrideProps)
            : undefined
        }
        copiedItemCount={props.copiedItemCount}
        onMoveNode={props.onMoveNode}
        onBulkDeleteNodes={props.onBulkDeleteNodes}
        itemTemplates={collectionTemplates()}
        defaultTemplateId={defaultTplId()}
        onSetDefaultTemplate={
          liveBlock().kind === "collection" || isLegacyContainers()
            ? (nextId) => {
                const fresh = liveBlock();
                const nextCfg = parseFlatDcf(fresh.config_dcf);
                nextCfg.default_template_id = nextId ?? "";
                props.onCommitBlock({ ...fresh, config_dcf: encodeFlatDcf(nextCfg) });
              }
            : undefined
        }
        onCreateFromTemplate={
          (liveBlock().kind === "collection" || isLegacyContainers()) &&
          props.onCreateItemFromTemplate
            ? (tpl) => props.onCreateItemFromTemplate?.(liveBlock(), tpl)
            : undefined
        }
        onNewTemplate={
          (liveBlock().kind === "collection" || isLegacyContainers()) &&
          props.onNewCollectionTemplate
            ? () => props.onNewCollectionTemplate?.(liveBlock())
            : undefined
        }
        onEditTemplate={
          (liveBlock().kind === "collection" || isLegacyContainers()) &&
          props.onEditCollectionTemplate
            ? (tpl) => props.onEditCollectionTemplate?.(liveBlock(), tpl)
            : undefined
        }
        onDeleteTemplate={
          (liveBlock().kind === "collection" || isLegacyContainers()) &&
          props.onDeleteCollectionTemplate
            ? (tpl) => props.onDeleteCollectionTemplate?.(liveBlock(), tpl)
            : undefined
        }
        onSaveTemplates={
          (liveBlock().kind === "collection" || isLegacyContainers()) &&
          props.onSaveCollectionTemplates
            ? (templates) => props.onSaveCollectionTemplates?.(liveBlock(), templates)
            : undefined
        }
        onQuickPropChange={props.onQuickPropChange}
        keyboardActive={(expanded || isFullPageDb()) && props.paneActive !== false}
        onExpandCollection={
          !expanded && !isFullPageDb() ? () => props.onExpandBlock(liveBlock().id) : undefined
        }
        onOpenCollectionNewTab={
          props.onOpenBlockNewTab ? () => props.onOpenBlockNewTab?.(liveBlock()) : undefined
        }
      />
      </Show>
    );
  }

  function renderDocModeToggle(b: ContainerBlock, mode: ObsidianMode) {
    return (
      <div class="doc-mode-pills">
        <button
          type="button"
          class={mode === "live" ? "ghost-pill active" : "ghost-pill"}
          onClick={() => setDocModes({ ...docModes(), [b.id]: "live" })}
          title="Obsidian Live Preview"
        >
          Live
        </button>
        <button
          type="button"
          class={mode === "source" ? "ghost-pill active" : "ghost-pill"}
          onClick={() => setDocModes({ ...docModes(), [b.id]: "source" })}
          title="Raw Markdown source"
        >
          Source
        </button>
        <button
          type="button"
          class={mode === "preview" ? "ghost-pill active" : "ghost-pill"}
          onClick={() => setDocModes({ ...docModes(), [b.id]: "preview" })}
          title="Reading view (⌘E)"
        >
          Read
        </button>
      </div>
    );
  }

  const [slashInsertOpen, setSlashInsertOpen] = createSignal(false);
  const [slashFloating, setSlashFloating] = createSignal(false);
  const [slashTargetSectionId, setSlashTargetSectionId] = createSignal<number | null>(null);
  const [btnFlashId, setBtnFlashId] = createSignal<number | null>(null);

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
      props.allNodes.filter(
        (n) =>
          n.parent_id === props.container.id &&
          n.kind !== "container" &&
          !isTemplateNode(n),
      ),
    { equals: shallowArrayEqual },
  );

  // Surface any unfiled items or unplaced docs belonging to this container that aren't in a block/collection yet

  const unfiledItems = createMemo(
    () => {
      const placedDocIds = new Set<number>();
      const shownInLocalCollections = new Set<number>();
      const resolvedMap = resolvedCollectionNodesMap();
      for (const blk of props.blocks) {
        if (blk.kind === "doc" || blk.kind === "node") {
          const nid = Number(cfgOf(blk).node_id || 0);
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
            n.kind !== "container" &&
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
  const isFullPageDb = () => props.container.view_mode === "database";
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

  const { handleCanvasKeyDown } = createCanvasKeyboard({
    props,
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
    togglePropsCollapsed,
    focusedPropSlot,
    focusedBlockId,
    setFocusedBlockId,
    focusBlockById,
    expandedBlock,
    isFullPageDb,
    isFullWidth,
    orderedVisibleBlocks,
    visibleGridRows,
    cfgOf,
    collections,
    layout,
  });

  onSettled(() => {
    window.addEventListener("pointerdown", closeMenuOnDocPointer);
    window.addEventListener("keydown", handleCanvasKeyDown);
    return () => {
      window.removeEventListener("pointerdown", closeMenuOnDocPointer);
      window.removeEventListener("keydown", handleCanvasKeyDown);
    };
  });

  function renderContainerHeader() {
    return (
      <ContainerHeroHeader
        container={props.container}
        parentContainer={parentContainer()}
        isFullPageDb={isFullPageDb()}
        defaultFullWidth={props.defaultFullWidth}
        editMode={props.editMode}
        isPinned={props.isPinned}
        onOpenNode={props.onOpenNode}
        onQuickRename={props.onQuickRename}
        onQuickPropChange={props.onQuickPropChange}
        onOpenContainerSettings={props.onOpenContainerSettings}
        onOpenLocalGraph={props.onOpenLocalGraph}
        onToggleEditMode={props.onToggleEditMode}
        onTogglePin={props.onTogglePin}
        onSwitchToPage={props.onSwitchToPage}
        onSaveAsTemplate={props.onSaveAsTemplate}
      />
    );
  }

  function renderBlockInner(blockId: number, initialBlock: ContainerBlock) {
    const live = () => blocksByIdMap().get(blockId) ?? initialBlock;
    const cfg = () => cfgOf(live());

    if (initialBlock.kind === "section") {
      const isCollapsed = () => cfg().collapsed === "true";
      const children = () => blocksInSection(blockId);
      const childIds = createMemo(() => children().map((c) => c.id));
      const secTitle = () =>
        sectionTitleDrafts()[blockId] !== undefined
          ? sectionTitleDrafts()[blockId]
          : cfg().title || "Section";

      function toggleSectionCollapsed() {
        const cur = live();
        const nextCfg = parseFlatDcf(cur.config_dcf);
        nextCfg.collapsed = isCollapsed() ? "false" : "true";
        props.onCommitBlock({ ...cur, config_dcf: encodeFlatDcf(nextCfg) });
      }

      function commitSectionTitle(nextRaw: string) {
        const cur = live();
        const clean = nextRaw.trim() || "Section";
        const copy = { ...sectionTitleDrafts() };
        delete copy[blockId];
        setSectionTitleDrafts(copy);
        if (clean !== (cfg().title || "Section")) {
          const nextCfg = parseFlatDcf(cur.config_dcf);
          nextCfg.title = clean;
          props.onCommitBlock({ ...cur, config_dcf: encodeFlatDcf(nextCfg) });
        }
      }

      return (
        <section
          class={[
            "canvas-section-card",
            isCollapsed() ? "collapsed" : "",
            sectionDropId() === blockId ? "section-drop-target" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
          onDragOver={(e) => {
            const nd = activeNodeDrag();
            if (nd && nd.nodeIds.length > 0 && props.onDropNodesToContainer) {
              e.preventDefault();
              e.stopPropagation();
              if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
              setSectionDropId(blockId);
              return;
            }
            const src = draggingBlockId();
            if (src === null || src === blockId) return;
            const srcBlk = props.blocks.find((x) => x.id === src);
            if (!srcBlk || srcBlk.kind === "section") return;
            e.preventDefault();
            e.stopPropagation();
            setSectionDropId(blockId);
          }}
          onDragLeave={() => {
            if (sectionDropId() === blockId) setSectionDropId(null);
          }}
          onDrop={(e) => {
            const draggedIds = readDraggedNodeIds(e);
            if (
              draggedIds.length > 0 &&
              draggingBlockId() === null &&
              props.onDropNodesToContainer
            ) {
              e.preventDefault();
              e.stopPropagation();
              setSectionDropId(null);
              clearNodeDrag();
              props.onDropNodesToContainer(draggedIds, props.container.id, { sectionId: blockId });
              if (isCollapsed()) toggleSectionCollapsed();
              return;
            }
            const src = draggingBlockId();
            if (src === null || src === blockId) return;
            const srcBlk = props.blocks.find((x) => x.id === src);
            if (!srcBlk || srcBlk.kind === "section") return;
            e.preventDefault();
            e.stopPropagation();
            clearDragState();
            setSectionDropId(null);
            moveBlockToSection(srcBlk, blockId);
            if (isCollapsed()) toggleSectionCollapsed();
          }}
        >
          <div class="canvas-section-head">
            <button
              type="button"
              class="section-toggle-btn"
              title={isCollapsed() ? "Expand section" : "Collapse section"}
              onClick={toggleSectionCollapsed}
            >
              {isCollapsed() ? "▸" : "▾"}
            </button>
            <input
              class="section-title-input"
              value={secTitle()}
              placeholder="Section title..."
              onInput={(e) =>
                setSectionTitleDrafts({ ...sectionTitleDrafts(), [blockId]: e.currentTarget.value })
              }
              onBlur={(e) => commitSectionTitle(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.blur();
                } else if (e.key === "Escape") {
                  const copy = { ...sectionTitleDrafts() };
                  delete copy[blockId];
                  setSectionTitleDrafts(copy);
                  e.currentTarget.blur();
                }
              }}
            />
            <Show when={isCollapsed() && children().length > 0}>
              <span class="section-count-pill">{children().length}</span>
            </Show>
            <div class="section-head-actions" onPointerDown={(e) => e.stopPropagation()}>
              <button
                type="button"
                class="icon-btn block-dots-btn"
                title="Section options"
                onClick={(e) => openBlockMenuFromButton(live(), e)}
              >
                ⋯
              </button>
              <button
                type="button"
                class="icon-btn danger-hover"
                title="Remove section (keeps nested items on container)"
                onClick={() => props.onDeleteBlock(blockId)}
              >
                ×
              </button>
            </div>
          </div>

          <Show when={!isCollapsed()}>
            <div class="canvas-section-body">
              <Show
                when={childIds().length > 0}
                fallback={
                  <div class="section-empty-hint">
                    Drag blocks here or move via ⋯
                  </div>
                }
              >
                <div class="canvas-section-items">
                  <For each={childIds()}>
                    {(childId) => {
                      const initialChild = blocksByIdMap().get(childId);
                      return (
                        <Show when={initialChild}>
                          <div
                            data-block-id={childId}
                            class={
                              isBlockFocused(childId) && props.paneActive !== false
                                ? "canvas-section-child kbd-focused"
                                : "canvas-section-child"
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              setFocusedBlockId(childId);
                            }}
                          >
                            {renderGutterGrip(childId)}
                            {renderBlockInner(childId, initialChild!)}
                          </div>
                        </Show>
                      );
                    }}
                  </For>
                </div>
              </Show>

              <Show when={props.onQuickInsertBlock}>
                <div class="section-quick-add">
                  <button
                    type="button"
                    class="ghost-pill"
                    onClick={() => props.onQuickInsertBlock?.("tasks", blockId)}
                  >
                    + Collection
                  </button>
                  <button
                    type="button"
                    class="ghost-pill"
                    onClick={() => props.onQuickInsertBlock?.("notes", blockId)}
                  >
                    + Note
                  </button>
                  <button
                    type="button"
                    class="ghost-pill"
                    onClick={() => props.onQuickInsertBlock?.("button_new", blockId)}
                  >
                    + Button
                  </button>
                </div>
              </Show>
            </div>
          </Show>
        </section>
      );
    }

    if (initialBlock.kind === "button") {
      const action = () => cfg().action || "create";
      const isAuto = () => action() === "automation" && Number(cfg().automation_id || 0) > 0;
      const isOutput = () => action() === "output" && Number(cfg().output_id || 0) > 0;
      const isDaily = () => action() === "daily";
      const isInteg = () => action() === "integration" && Number(cfg().integration_id || 0) > 0;
      const isOpen = () => action() === "open" && Number(cfg().target_node_id || 0) > 0;
      const flashed = () => btnFlashId() === blockId;

      return (
        <div
          class="notion-btn-row"
          onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
        >
          <button
            type="button"
            class={flashed() ? "notion-inline-btn flashed" : "notion-inline-btn"}
            onClick={() => {
              setBtnFlashId(blockId);
              setTimeout(() => {
                if (btnFlashId() === blockId) setBtnFlashId(null);
              }, 850);
              if (isAuto()) {
                props.onRunAutomation(Number(cfg().automation_id));
                return;
              }
              if (isOutput()) {
                props.onRunOutputById?.(Number(cfg().output_id));
                return;
              }
              if (isDaily()) {
                props.onOpenDailyNote?.();
                return;
              }
              if (isInteg()) {
                props.onSyncIntegrationById?.(Number(cfg().integration_id));
                return;
              }
              if (isOpen()) {
                const target = props.allNodes.find(
                  (n) => n.id === Number(cfg().target_node_id),
                );
                if (target) props.onOpenNode(target);
                return;
              }
              props.onCreateChild({
                kind: (cfg().kind as "container" | "doc" | "item") || "item",
                model: cfg().model || undefined,
              });
            }}
          >
            <Show when={flashed()}>
              <span>✓</span>
            </Show>
            <Show when={!flashed() && isAuto() && !(cfg().label || "").includes("▷")}>
              <span>▷</span>
            </Show>
            <Show when={!flashed() && isOutput() && !(cfg().label || "").includes("↓")}>
              <span>↓</span>
            </Show>
            <Show when={!flashed() && isDaily() && !(cfg().label || "").includes("◷")}>
              <span>◷</span>
            </Show>
            <Show when={!flashed() && isInteg() && !(cfg().label || "").includes("↻")}>
              <span>↻</span>
            </Show>
            <span>{cfg().label || "+ Action"}</span>
          </button>
          <div class="notion-row-actions" onPointerDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              class="icon-btn block-dots-btn"
              title="Options"
              onClick={(e) => openBlockMenuFromButton(live(), e)}
            >
              ⋯
            </button>
          </div>
        </div>
      );
    }

    if (initialBlock.kind === "container") {
      const target = () => linkedContainerForBlock(cfg());
      const isDb = () => target()?.view_mode === "database";
      const linkedDbBlockId = createMemo(() => {
        if (!isDb() || cfg().inline !== "true") return null;
        const t = target();
        if (!t) return null;
        return dbBlockForContainer(t.id)?.id ?? null;
      });

      return (
        <Show
          when={!linkedDbBlockId()}
          fallback={
            <Show when={linkedDbBlockId()}>
              {(dbId) => {
                const initDb = props.allBlocks.find((x) => x.id === dbId());
                return (
                  <Show when={initDb}>
                    <section
                      class="notion-db-block"
                      onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
                    >
                      {renderCollectionBase(initDb!, false, initialBlock)}
                    </section>
                  </Show>
                );
              }}
            </Show>
          }
        >
          {(() => {
            const childCount = () => {
              const t = target();
              return t ? props.allNodes.filter((n) => n.parent_id === t.id).length : 0;
            };
            const iconStr = () => {
              const raw = target()?.props?.icon;
              if (typeof raw === "string" && raw.trim()) return raw.trim();
              return isDb() ? "⊞" : "▣";
            };
            return (
              <div
                class="notion-page-row"
                onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
              >
                <button
                  type="button"
                  class="notion-page-link"
                  onClick={(e) => {
                    const t = target();
                    if (!t) return;
                    if ((e.metaKey || e.ctrlKey) && props.onOpenNodeNewTab) {
                      e.preventDefault();
                      props.onOpenNodeNewTab(t);
                    } else {
                      props.onOpenNode(t);
                    }
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1 && props.onOpenNodeNewTab) {
                      const t = target();
                      if (t) {
                        e.preventDefault();
                        props.onOpenNodeNewTab(t);
                      }
                    }
                  }}
                >
                  <span class="notion-page-icon">{iconStr()}</span>
                  <span class="notion-page-title">
                    {target()?.title || cfg().title || "Container"}
                  </span>
                  <Show when={childCount() > 0}>
                    <span class="notion-page-meta">
                      {childCount()} {childCount() === 1 ? "item" : "items"}
                    </span>
                  </Show>
                </button>
                <div class="notion-row-actions" onPointerDown={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    class="icon-btn block-dots-btn"
                    title={isDb() ? "Options (Turn into inline, open in new tab, delete)" : "Options"}
                    onClick={(e) => openBlockMenuFromButton(live(), e)}
                  >
                    ⋯
                  </button>
                </div>
              </div>
            );
          })()}
        </Show>
      );
    }

    if (
      initialBlock.kind === "collection" ||
      initialBlock.kind === "hoist" ||
      initialBlock.kind === "containers"
    ) {
      const isPageMode = () => cfg().display === "page";
      return (
        <Show
          when={!isPageMode()}
          fallback={
            <div
              class="notion-page-row"
              onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
            >
              <button
                type="button"
                class="notion-page-link"
                onClick={(e) => {
                  if ((e.metaKey || e.ctrlKey) && props.onOpenBlockNewTab) {
                    e.preventDefault();
                    props.onOpenBlockNewTab(live());
                  } else {
                    props.onExpandBlock(blockId);
                  }
                }}
                onAuxClick={(e) => {
                  if (e.button === 1 && props.onOpenBlockNewTab) {
                    e.preventDefault();
                    props.onOpenBlockNewTab(live());
                  }
                }}
              >
                <span class="notion-page-icon">⊞</span>
                <span class="notion-page-title">{cfg().title || "Database"}</span>
                {(() => {
                  const cnt = () => (resolvedCollectionNodesMap().get(blockId) ?? []).length;
                  return (
                    <Show when={cnt() > 0}>
                      <span class="notion-page-meta">
                        {cnt()} {cnt() === 1 ? "item" : "items"}
                      </span>
                    </Show>
                  );
                })()}
              </button>
              <div class="notion-row-actions" onPointerDown={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  class="icon-btn block-dots-btn"
                  title="Options (Turn into inline, open in new tab, settings, delete)"
                  onClick={(e) => openBlockMenuFromButton(live(), e)}
                >
                  ⋯
                </button>
              </div>
            </div>
          }
        >
          <section
            class="notion-db-block"
            onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
          >
            {renderCollectionBase(initialBlock, false)}
          </section>
        </Show>
      );
    }

    // Document block — clean frameless Notion page link row
    const docText = () => docTextForBlock(live(), cfg());
    const wordCount = () => {
      const trimmed = docText().trim();
      return trimmed ? trimmed.split(/\s+/).length : 0;
    };
    const docNode = () => {
      const nid = Number(cfg().node_id || 0);
      return nid > 0 ? (props.allNodes.find((n) => n.id === nid) ?? null) : null;
    };
    const docIcon = () => {
      const raw = docNode()?.props?.icon;
      if (typeof raw === "string" && raw.trim()) return raw.trim();
      return docNode()?.props?.source_format === "obsidian_canvas" ||
        docNode()?.props?.page_view === "canvas"
        ? "❖"
        : docNode()?.kind === "item"
          ? "◇"
          : "¶";
    };
    const isDocInline = () => cfg().display === "inline";

    return (
      <Show
        when={!isDocInline()}
        fallback={
          <div
            class="notion-inline-doc-card"
            onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
          >
            <div class="notion-inline-doc-head">
              <button
                type="button"
                class="notion-page-link"
                onClick={(e) => {
                  const inNewTab = e.metaKey || e.ctrlKey;
                  if (props.onOpenDocTile) {
                    if (inNewTab) e.preventDefault();
                    props.onOpenDocTile(live(), inNewTab);
                  } else {
                    props.onExpandBlock(blockId);
                  }
                }}
              >
                <span class="notion-page-icon doc">{docIcon()}</span>
                <span class="notion-page-title">{docNode()?.title || cfg().title || "Notes"}</span>
              </button>
              <div class="notion-row-actions" onPointerDown={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  class="ghost-tool"
                  title="Turn into separate clickable page link"
                  onClick={() => {
                    const nextCfg = parseFlatDcf(live().config_dcf);
                    nextCfg.display = "";
                    props.onCommitBlock({ ...live(), config_dcf: encodeFlatDcf(nextCfg) });
                  }}
                >
                  ⊟ As page
                </button>
                <button
                  type="button"
                  class="ghost-tool"
                  title="Open full page"
                  onClick={() => {
                    if (props.onOpenDocTile) props.onOpenDocTile(live(), false);
                    else props.onExpandBlock(blockId);
                  }}
                >
                  ⤢
                </button>
                <button
                  type="button"
                  class="icon-btn block-dots-btn"
                  title="Options"
                  onClick={(e) => openBlockMenuFromButton(live(), e)}
                >
                  ⋯
                </button>
              </div>
            </div>
            <div class="notion-inline-doc-body">
              <Loading fallback={<div class="muted" style="padding: 8px 0">Loading note…</div>}>
                <ObsidianEditor
                  value={docText()}
                  mode={docModes()[blockId] ?? "live"}
                  compact={true}
                  vimMode={props.vimMode}
                  allNodes={props.allNodes}
                  currentNode={docNode() ?? undefined}
                  onOpenWikilink={props.onOpenWikilink}
                  onOpenNode={props.onOpenNode}
                  onOpenNodeNewTab={props.onOpenNodeNewTab}
                  onModeChange={(m) => setDocModes({ ...docModes(), [blockId]: m })}
                  onChange={(next) => setDocDrafts({ ...docDrafts(), [blockId]: next })}
                  onSave={(next) => {
                    props.onSaveDocBlock(live(), next);
                    const copy = { ...docDrafts() };
                    delete copy[blockId];
                    setDocDrafts(copy);
                  }}
                />
              </Loading>
            </div>
          </div>
        }
      >
      <div
        class="notion-page-row"
        onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
      >
        <button
          type="button"
          class="notion-page-link"
          onClick={(e) => {
            const inNewTab = e.metaKey || e.ctrlKey;
            if (props.onOpenDocTile) {
              if (inNewTab) e.preventDefault();
              props.onOpenDocTile(live(), inNewTab);
            } else if (inNewTab && props.onOpenBlockNewTab) {
              e.preventDefault();
              props.onOpenBlockNewTab(live());
            } else {
              props.onExpandBlock(blockId);
            }
          }}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              if (props.onOpenDocTile) props.onOpenDocTile(live(), true);
              else props.onOpenBlockNewTab?.(live());
            }
          }}
        >
          <span class="notion-page-icon doc">{docIcon()}</span>
          <span class="notion-page-title">{docNode()?.title || cfg().title || "Notes"}</span>
          <Show when={wordCount() > 0}>
            <span class="notion-page-meta">
              {wordCount()} {wordCount() === 1 ? "word" : "words"}
            </span>
          </Show>
        </button>
        <div class="notion-row-actions" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            class="icon-btn block-dots-btn"
            title="Options"
            onClick={(e) => openBlockMenuFromButton(live(), e)}
          >
            ⋯
          </button>
        </div>
      </div>
      </Show>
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
            <div class="notion-page-root full-width notion-fullpage-db">
              {renderContainerHeader()}

          {/* Optional inline Markdown notes on any Hub/Space (unified node parity with Docs) */}
          <Show when={props.onSaveContainerBody}>
            <Show
              when={spaceIntroOpen() || spaceIntroProse().trim().length > 0}
              fallback={
                <div class="space-intro-trigger-row">
                  <button
                    type="button"
                    class="space-intro-add-btn"
                    title="Add Markdown notes directly on this hub (Shift+T)"
                    onClick={() => focusSpaceIntro("start")}
                  >
                    + Add page text
                  </button>
                </div>
              }
            >
              <div
                class="space-intro-wrap"
                ref={(el) => {
                  spaceIntroWrapEl = el;
                }}
                onFocusOut={(e) => {
                  const wrap = spaceIntroWrapEl;
                  if (!wrap) return;
                  const nextFocused = e.relatedTarget;
                  if (nextFocused instanceof Node && wrap.contains(nextFocused)) return;
                  queueMicrotask(() => {
                    if (!wrap.contains(document.activeElement)) {
                      closeSpaceIntroIfEmpty();
                      if (spaceIntroProse().trim().length > 0) {
                        setSpaceBodyDraft(null);
                      }
                    }
                  });
                }}
              >
                <Loading fallback={<div class="muted" style="font-size:12px;padding:4px 0">Loading editor...</div>}>
                  <ObsidianEditor
                    value={spaceBodyDraft() ?? spaceIntroProse()}
                    mode={spaceBodyMode()}
                    compact={true}
                    vimMode={props.vimMode}
                    allNodes={props.allNodes}
                    currentNode={props.container}
                    onOpenWikilink={props.onOpenWikilink}
                    onOpenNode={props.onOpenNode}
                    onOpenNodeNewTab={props.onOpenNodeNewTab}
                    onExitUp={() => {
                      closeSpaceIntroIfEmpty();
                      focusProperties("last");
                    }}
                    onExitDown={() => {
                      closeSpaceIntroIfEmpty();
                      const first = orderedVisibleBlocks()[0];
                      if (first) focusBlockById(first.id);
                    }}
                    onModeChange={setSpaceBodyMode}
                    onBlur={() => {
                      queueMicrotask(() => {
                        if (!spaceIntroWrapEl?.contains(document.activeElement)) {
                          closeSpaceIntroIfEmpty();
                          if (spaceIntroProse().trim().length > 0) {
                            setSpaceBodyDraft(null);
                          }
                        }
                      });
                    }}
                    onChange={(next) => setSpaceBodyDraft(next)}
                    onSave={(next) => {
                      const merged = mergeProseWithPreservedEmbeds(next, props.container.body_md);
                      if (merged !== props.container.body_md) {
                        props.onSaveContainerBody?.(merged);
                      }
                      setSpaceBodyDraft(next);
                    }}
                    placeholder="Write notes, overview, or [[wikilinks]] directly on this hub…"
                  />
                </Loading>
              </div>
            </Show>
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
                      addLabel={autoBaseModel() || "Item"}
                      onAddNew={(extraProps) =>
                        props.onCreateChild({
                          kind: "item",
                          model: autoBaseModel() || undefined,
                          initialProps: extraProps,
                        })
                      }
                      onQuickCreate={(title, initialProps) =>
                        props.onQuickCreate({
                          title,
                          kind: "item",
                          model: autoBaseModel() || undefined,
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
            <div class="template-edit-banner" style="margin-bottom: 12px; border-radius: 9px">
              <div class="row" style="gap: 8px; min-width: 0">
                <span class="template-banner-badge">⊞ Layout Template</span>
                <span class="muted" style="font-size: 12.5px">
                  {props.templateContextLabel
                    ? `Editing template in "${props.templateContextLabel}" · Sub-collections, views & columns clone automatically`
                    : "Editing reusable layout template · Sub-collections, views & columns clone automatically"}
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
                        ? "Remove as default template for this collection"
                        : "Set as default template for this collection"
                    }
                    onClick={() => props.onToggleDefaultTemplate?.()}
                  >
                    {props.isDefaultTemplate ? "★ Default" : "☆ Set default"}
                  </button>
                </Show>
                <Show when={props.onUseTemplate}>
                  <button
                    type="button"
                    class="btn primary compact"
                    onClick={() => props.onUseTemplate?.()}
                  >
                    Use template
                  </button>
                </Show>
                <Show when={props.onDoneTemplate}>
                  <button
                    type="button"
                    class="btn compact"
                    onClick={() => props.onDoneTemplate?.()}
                  >
                    Done
                  </button>
                </Show>
              </div>
            </div>
          </Show>

          {renderContainerHeader()}

          {/* Properties strip for items, docs, and typed/collection nodes in Layout view */}
          <NodePropertiesPanel
            node={props.container}
            allNodes={props.allNodes}
            formsByModel={props.formsByModel}
            collectionFields={props.collectionFields}
            onUpdateProp={props.onQuickPropChange}
            onAddCollectionProperty={props.onAddCollectionProperty}
            onOpenNode={props.onOpenNode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onOpenWikilink={props.onOpenWikilink}
            collapsed={propsCollapsed()}
            onToggleCollapsed={togglePropsCollapsed}
            focusedSlot={focusedPropSlot()}
            onFocusSlot={(slot) => {
              if (slot >= 0) setFocusedBlockId(null);
              setFocusedPropSlot(slot);
            }}
            onExitDown={() => {
              setFocusedPropSlot(-1);
              if (hasSpaceIntro()) {
                focusSpaceIntro("start");
              } else {
                const first = orderedVisibleBlocks()[0];
                if (first) focusBlockById(first.id);
              }
            }}
            paneActive={props.paneActive}
          />

          {/* Optional inline Markdown notes on any Hub/Space (unified node parity with Docs) */}
          <Show when={props.onSaveContainerBody}>
            <Show
              when={spaceIntroOpen() || spaceIntroProse().trim().length > 0}
              fallback={
                <div class="space-intro-trigger-row">
                  <button
                    type="button"
                    class="space-intro-add-btn"
                    title="Add Markdown notes directly on this hub (Shift+T)"
                    onClick={() => focusSpaceIntro("start")}
                  >
                    + Add page text
                  </button>
                </div>
              }
            >
              <div
                class="space-intro-wrap"
                ref={(el) => {
                  spaceIntroWrapEl = el;
                }}
                onFocusOut={(e) => {
                  const wrap = spaceIntroWrapEl;
                  if (!wrap) return;
                  const nextFocused = e.relatedTarget;
                  if (nextFocused instanceof Node && wrap.contains(nextFocused)) return;
                  queueMicrotask(() => {
                    if (!wrap.contains(document.activeElement)) {
                      closeSpaceIntroIfEmpty();
                      if (spaceIntroProse().trim().length > 0) {
                        setSpaceBodyDraft(null);
                      }
                    }
                  });
                }}
              >
                <Loading fallback={<div class="muted" style="font-size:12px;padding:4px 0">Loading editor...</div>}>
                  <ObsidianEditor
                    value={spaceBodyDraft() ?? spaceIntroProse()}
                    mode={spaceBodyMode()}
                    compact={true}
                    vimMode={props.vimMode}
                    allNodes={props.allNodes}
                    currentNode={props.container}
                    onOpenWikilink={props.onOpenWikilink}
                    onOpenNode={props.onOpenNode}
                    onOpenNodeNewTab={props.onOpenNodeNewTab}
                    onExitUp={() => {
                      closeSpaceIntroIfEmpty();
                      focusProperties("last");
                    }}
                    onExitDown={() => {
                      closeSpaceIntroIfEmpty();
                      const first = orderedVisibleBlocks()[0];
                      if (first) focusBlockById(first.id);
                    }}
                    onModeChange={setSpaceBodyMode}
                    onBlur={() => {
                      queueMicrotask(() => {
                        if (!spaceIntroWrapEl?.contains(document.activeElement)) {
                          closeSpaceIntroIfEmpty();
                          if (spaceIntroProse().trim().length > 0) {
                            setSpaceBodyDraft(null);
                          }
                        }
                      });
                    }}
                    onChange={(next) => setSpaceBodyDraft(next)}
                    onSave={(next) => {
                      const merged = mergeProseWithPreservedEmbeds(next, props.container.body_md);
                      if (merged !== props.container.body_md) {
                        props.onSaveContainerBody?.(merged);
                      }
                      setSpaceBodyDraft(next);
                    }}
                    placeholder="Write notes, overview, or [[wikilinks]] directly on this hub…"
                  />
                </Loading>
              </div>
            </Show>
          </Show>

          <Show
            when={props.blocks.length > 0}
            fallback={
              <div class="notion-empty-hint">
                Empty container — press / or add a collection, document, or container below.
              </div>
            }
          >
            {/* PURE NOTION VERTICAL PAGE FLOW + TRUE MULTI-BLOCK FLEX COLUMNS (ZERO GRID!) */}
            <div class="notion-canvas">
              {/* Top full-width drop strip (only interactive while dragging) */}
              <div
                class={
                  draggingBlockId() !== null || activeNodeDrag() !== null
                    ? rowGapHint() === 0
                      ? "notion-row-gap active hovered"
                      : "notion-row-gap active"
                    : "notion-row-gap"
                }
                onDragOver={(e) => {
                  if (draggingBlockId() === null && activeNodeDrag() === null) return;
                  e.preventDefault();
                  if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                  setDropHint(null);
                  setColTailHint(null);
                  if (rowGapHint() !== 0) setRowGapHint(0);
                }}
                onDragLeave={() => {
                  if (rowGapHint() === 0) setRowGapHint(null);
                }}
                onDrop={(e) => {
                  const draggedIds = readDraggedNodeIds(e);
                  if (
                    draggedIds.length > 0 &&
                    draggingBlockId() === null &&
                    props.onDropNodesToContainer
                  ) {
                    e.preventDefault();
                    setRowGapHint(null);
                    clearNodeDrag();
                    props.onDropNodesToContainer(draggedIds, props.container.id);
                    return;
                  }
                  const srcId = draggingBlockId();
                  if (srcId === null) return;
                  e.preventDefault();
                  clearDragState();
                  applyRowGapDrop(srcId, 0);
                }}
              />

              <For each={rowLeadIds()}>
                {(_leadId, rowIdx) => {
                  let rowEl: HTMLDivElement | undefined;
                  const row = () => layoutRows()[rowIdx()] ?? [];
                  const colLeadIds = createMemo(() => row().map((c) => c[0].id));
                  const canSplitRow = () => {
                    const srcId = draggingBlockId();
                    const r = row();
                    if (r.length < 4) return true;
                    return (
                      srcId !== null &&
                      r.some((col) => col.length === 1 && col[0].id === srcId)
                    );
                  };

                  return (
                    <>
                      <div
                        ref={rowEl}
                        class={row().length > 1 ? "notion-row multi-col" : "notion-row"}
                      >
                        <For each={colLeadIds()}>
                          {(_colLeadId, colIdx) => {
                            const col = () => row()[colIdx()] ?? [];
                            const colBlockIds = createMemo(() => col().map((b) => b.id));
                            const isTailHovered = () =>
                              colTailHint()?.rowIdx === rowIdx() &&
                              colTailHint()?.colIdx === colIdx();

                            return (
                              <>
                                <div
                                  class={
                                    isTailHovered()
                                      ? "notion-col tail-drop"
                                      : "notion-col"
                                  }
                                  style={
                                    row().length > 1
                                      ? { flex: `${widthForCol(col())} 1 0%` }
                                      : { flex: "1 1 100%" }
                                  }
                                  onDragOver={(e) => {
                                    // If dragging over empty vertical space below blocks in a multi-col column, drop at column tail!
                                    const srcId = draggingBlockId();
                                    if (srcId === null || row().length <= 1) return;
                                    if (e.target !== e.currentTarget) return;
                                    e.preventDefault();
                                    setDropHint(null);
                                    setRowGapHint(null);
                                    const cur = colTailHint();
                                    if (!cur || cur.rowIdx !== rowIdx() || cur.colIdx !== colIdx()) {
                                      setColTailHint({ rowIdx: rowIdx(), colIdx: colIdx() });
                                    }
                                  }}
                                  onDragLeave={(e) => {
                                    if (
                                      !e.currentTarget.contains(e.relatedTarget as Node | null) &&
                                      isTailHovered()
                                    ) {
                                      setColTailHint(null);
                                    }
                                  }}
                                  onDrop={(e) => {
                                    const srcId = draggingBlockId();
                                    if (srcId === null || !isTailHovered()) return;
                                    e.preventDefault();
                                    const r = rowIdx();
                                    const c = colIdx();
                                    clearDragState();
                                    applyColTailDrop(srcId, r, c);
                                  }}
                                >
                                  <For each={colBlockIds()}>
                                    {(blockId) => {
                                      const initialBlk = blocksByIdMap().get(blockId);
                                      const isDragging = () => isBlockDragging(blockId);
                                      const hintZone = () =>
                                        dropHint()?.targetId === blockId ? dropHint()!.zone : null;
                                      const isFocused = () =>
                                        isBlockFocused(blockId) && props.paneActive !== false;

                                      return (
                                        <Show when={initialBlk}>
                                          <div
                                            data-block-id={blockId}
                                            class={`notion-block${isDragging() ? " is-dragging" : ""}${hintZone() ? ` drop-${hintZone()}` : ""}${isFocused() ? " kbd-focused" : ""}${nodeDropBlockId() === blockId ? " embed-drop-target" : ""}`}
                                            onClick={() => setFocusedBlockId(blockId)}
                                            onDragOver={(e) => {
                                              const nd = activeNodeDrag();
                                              const liveBlk = props.blocks.find((b) => b.id === blockId);
                                              if (nd && nd.nodeIds.length > 0 && draggingBlockId() === null && liveBlk) {
                                                if (
                                                  (liveBlk.kind === "collection" || liveBlk.kind === "hoist") &&
                                                  nd.sourceBlockId !== blockId &&
                                                  props.onDropNodesToCollectionBlock
                                                ) {
                                                  e.preventDefault();
                                                  e.stopPropagation();
                                                  if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                                                  if (nodeDropBlockId() !== blockId) setNodeDropBlockId(blockId);
                                                  return;
                                                }
                                                if (
                                                  liveBlk.kind === "container" &&
                                                  props.onDropNodesToContainer
                                                ) {
                                                  e.preventDefault();
                                                  e.stopPropagation();
                                                  if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                                                  if (nodeDropBlockId() !== blockId) setNodeDropBlockId(blockId);
                                                  return;
                                                }
                                              }
                                              const srcId = draggingBlockId();
                                              if (srcId === null || srcId === blockId) return;
                                              e.preventDefault();
                                              e.stopPropagation();
                                              if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                                              setRowGapHint(null);
                                              setColTailHint(null);
                                              const rect = e.currentTarget.getBoundingClientRect();
                                              const relX =
                                                (e.clientX - rect.left) / Math.max(1, rect.width);
                                              const relY =
                                                (e.clientY - rect.top) / Math.max(1, rect.height);
                                              let zone: DropZone;
                                              if (canSplitRow() && relX < 0.16) zone = "left";
                                              else if (canSplitRow() && relX > 0.84) zone = "right";
                                              else if (relY < 0.5) zone = "above";
                                              else zone = "below";
                                              const cur = dropHint();
                                              if (
                                                !cur ||
                                                cur.targetId !== blockId ||
                                                cur.zone !== zone
                                              ) {
                                                setDropHint({ targetId: blockId, zone });
                                              }
                                            }}
                                            onDragLeave={(e) => {
                                              if (
                                                !e.currentTarget.contains(
                                                  e.relatedTarget as Node | null,
                                                )
                                              ) {
                                                if (dropHint()?.targetId === blockId) {
                                                  setDropHint(null);
                                                }
                                                if (nodeDropBlockId() === blockId) {
                                                  setNodeDropBlockId(null);
                                                }
                                              }
                                            }}
                                            onDrop={(e) => {
                                              const liveBlk = props.blocks.find((b) => b.id === blockId);
                                              const draggedIds = readDraggedNodeIds(e);
                                              if (
                                                draggedIds.length > 0 &&
                                                draggingBlockId() === null &&
                                                liveBlk
                                              ) {
                                                if (
                                                  (liveBlk.kind === "collection" || liveBlk.kind === "hoist") &&
                                                  activeNodeDrag()?.sourceBlockId !== blockId &&
                                                  props.onDropNodesToCollectionBlock
                                                ) {
                                                  e.preventDefault();
                                                  e.stopPropagation();
                                                  setNodeDropBlockId(null);
                                                  clearNodeDrag();
                                                  props.onDropNodesToCollectionBlock(draggedIds, liveBlk);
                                                  return;
                                                }
                                                if (
                                                  liveBlk.kind === "container" &&
                                                  props.onDropNodesToContainer
                                                ) {
                                                  const cid = Number(parseFlatDcf(liveBlk.config_dcf).container_id || 0);
                                                  if (cid > 0) {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    setNodeDropBlockId(null);
                                                    clearNodeDrag();
                                                    props.onDropNodesToContainer(draggedIds, cid);
                                                    return;
                                                  }
                                                }
                                              }
                                              const srcId = draggingBlockId();
                                              const hint = dropHint();
                                              if (srcId === null || !hint || hint.targetId !== blockId) {
                                                return;
                                              }
                                              e.preventDefault();
                                              e.stopPropagation();
                                              clearDragState();
                                              applyBlockDrop(srcId, blockId, hint.zone);
                                            }}
                                          >
                                            {renderGutterGrip(blockId)}
                                            {renderBlockInner(blockId, initialBlk!)}
                                          </div>
                                        </Show>
                                      );
                                    }}
                                  </For>
                                </div>

                                {/* Subtle Notion draggable divider between side-by-side columns */}
                                <Show when={colIdx() < row().length - 1}>
                                  <div
                                    class={
                                      props.editMode
                                        ? "notion-col-divider"
                                        : "notion-col-divider locked"
                                    }
                                    title="Drag to adjust column widths · Double-click to equalize"
                                    onPointerDown={(e) =>
                                      startColResize(e, rowEl ?? null, col(), row()[colIdx() + 1])
                                    }
                                    onDblClick={(e) => {
                                      e.stopPropagation();
                                      if (props.editMode) equalizeRowColumns(rowIdx());
                                    }}
                                  />
                                </Show>
                              </>
                            );
                          }}
                        </For>
                      </div>

                      {/* Full-width drop strip below each row (drag out of columns onto a new full-width row!) */}
                      <div
                        class={
                          draggingBlockId() !== null || activeNodeDrag() !== null
                            ? rowGapHint() === rowIdx() + 1
                              ? "notion-row-gap active hovered"
                              : "notion-row-gap active"
                            : "notion-row-gap"
                        }
                        onDragOver={(e) => {
                          if (draggingBlockId() === null && activeNodeDrag() === null) return;
                          e.preventDefault();
                          if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                          setDropHint(null);
                          setColTailHint(null);
                          if (rowGapHint() !== rowIdx() + 1) setRowGapHint(rowIdx() + 1);
                        }}
                        onDragLeave={() => {
                          if (rowGapHint() === rowIdx() + 1) setRowGapHint(null);
                        }}
                        onDrop={(e) => {
                          const draggedIds = readDraggedNodeIds(e);
                          if (
                            draggedIds.length > 0 &&
                            draggingBlockId() === null &&
                            props.onDropNodesToContainer
                          ) {
                            e.preventDefault();
                            setRowGapHint(null);
                            clearNodeDrag();
                            props.onDropNodesToContainer(draggedIds, props.container.id);
                            return;
                          }
                          const srcId = draggingBlockId();
                          if (srcId === null) return;
                          e.preventDefault();
                          const targetIdx = rowIdx() + 1;
                          clearDragState();
                          applyRowGapDrop(srcId, targetIdx);
                        }}
                      />
                    </>
                  );
                }}
              </For>
            </div>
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
      {(expId) => {
        const initialExp = blocksByIdMap().get(expId()) ?? expandedBlock()!;
        const blk = () => blocksByIdMap().get(expId()) ?? initialExp;
        const cfg = () => cfgOf(blk());
        const isDoc = () => blk().kind === "doc";
        const docText = () => docTextForBlock(blk(), cfg());
        const docMode = () => docModeForBlock(blk());

        const closeExpanded = () => {
          if (isDoc()) {
            const draft = docDrafts()[blk().id];
            if (draft !== undefined) {
              props.onSaveDocBlock(blk(), draft);
              const copy = { ...docDrafts() };
              delete copy[blk().id];
              setDocDrafts(copy);
            }
          }
          props.onExpandBlock(null);
        };

        const docNode = () => {
          const id = Number(cfg().node_id || 0);
          return id > 0 ? (nodesByIdMap().get(id) ?? null) : null;
        };
        const docBacklinks = () => {
          const dn = docNode();
          return dn ? computeBacklinks(dn, props.allNodes, props.formsByModel) : [];
        };

        return (
          <div class="expanded-block">
            <div class="expanded-header">
              <div class="row" style="gap: 10px">
                <button type="button" class="ghost-tool" onClick={closeExpanded}>
                  ← Back to {props.container.title}
                </button>
                <strong style="font-size: 14px">
                  {cfg().title || cfg().label || blk().kind}
                </strong>
                <span class="subtle-tag">{blk().kind}</span>
              </div>
              <div class="row" style="gap: 8px">
                <Show when={isDoc()}>{renderDocModeToggle(blk(), docMode())}</Show>
                <Show
                  when={
                    !isDoc() &&
                    (blk().kind === "collection" ||
                      blk().kind === "hoist" ||
                      blk().kind === "containers") &&
                    cfg().display === "page"
                  }
                >
                  <button
                    type="button"
                    class="ghost-tool"
                    onClick={() => {
                      toggleCollectionPageMode(blk(), false);
                      props.onExpandBlock(null);
                    }}
                  >
                    ⊟ Turn into inline
                  </button>
                </Show>
                <Show
                  when={
                    !isDoc() &&
                    (blk().kind === "collection" ||
                      blk().kind === "hoist" ||
                      blk().kind === "containers") &&
                    props.onMoveCollectionBlock
                  }
                >
                  <button
                    type="button"
                    class="ghost-tool"
                    title="Move collection to another container or document"
                    onClick={() => props.onMoveCollectionBlock?.(blk())}
                  >
                    ⇄ Move
                  </button>
                </Show>
                <button
                  type="button"
                  class="ghost-tool"
                  onClick={() => props.onEditBlock(blk())}
                >
                  ≡ Settings
                </button>
                <button
                  type="button"
                  class="icon-btn"
                  title="Exit full view (Esc)"
                  onClick={closeExpanded}
                >
                  ↙
                </button>
              </div>
            </div>

            <div class={isDoc() ? "expanded-body" : "expanded-body flush"}>
              <Show when={isDoc()} fallback={renderCollectionBase(initialExp, true)}>
                <Loading fallback={<div class="muted" style="padding: 16px">Loading editor...</div>}>
                  <ObsidianEditor
                    value={docText()}
                    mode={docMode()}
                    expanded={true}
                    vimMode={props.vimMode}
                    allNodes={props.allNodes}
                    backlinks={docBacklinks()}
                    pageTemplates={props.pageTemplates}
                    blobBaseUrl={props.blobBaseUrl}
                    onUploadFile={
                      props.onUploadFile
                        ? (file) => props.onUploadFile!(file, docNode()?.id ?? props.container.id)
                        : undefined
                    }
                    onOpenWikilink={props.onOpenWikilink}
                    onOpenNode={props.onOpenNode}
                    onOpenNodeNewTab={props.onOpenNodeNewTab}
                    onModeChange={(m) => setDocModes({ ...docModes(), [blk().id]: m })}
                    onChange={(next) => setDocDrafts({ ...docDrafts(), [blk().id]: next })}
                    onSave={(next) => {
                      props.onSaveDocBlock(blk(), next);
                      const copy = { ...docDrafts() };
                      delete copy[blk().id];
                      setDocDrafts(copy);
                    }}
                  />
                </Loading>
              </Show>
            </div>
          </div>
        );
      }}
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
