import { createSignal, onSettled, Show, type Accessor } from "solid-js";
import type { JSX } from "@solidjs/web";
import type {
  Attachment,
  CollectionItemTemplate,
  CollectionFieldSpec,
  ContainerBlock,
  ModelForm,
  PageTemplate,
  PropValue,
  TrackrNode,
} from "../api";
import type { DropZone } from "../gridLayout";
import type { OpenDisplayMode } from "../NodePageView";
import type { PageKeyActions } from "../pageKeys";
import type { PageView } from "../pageView";
import { BlockContextMenu } from "./BlockContextMenu";
import { createBlockRenderers } from "./blockRenderers";
import { createCanvasDragDrop } from "./canvasDragDrop";
import type { CanvasModel } from "./canvasModel";
import { createCollectionBaseRenderer } from "./collectionBase";
import { createCollectionBlockActions } from "./collectionBlocks";

// The one place a page's blocks are drawn: the block renderers, their card and
// context menu, the rows with their drag and drop, and the expanded block. A
// layout page arranges its blocks in its grid and a text page in the rows of
// its text; each passes its own BlockArrangement.

/** What drawing a page's blocks needs from the app. */
export interface BlockSurfaceProps {
  page: TrackrNode;
  blocks: ContainerBlock[];
  allBlocks: ContainerBlock[];
  allNodes: TrackrNode[];
  formsByModel: Record<string, ModelForm>;
  /** Blocks can be dragged and resized. */
  editMode: boolean;
  paneActive?: boolean;
  vimMode?: boolean;
  blobBaseUrl?: string;
  pageTemplates?: PageTemplate[];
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
  onOpenWikilink: (targetTitle: string, inNewTab?: boolean) => void;
  /** Saves the text of the page a tile shows. */
  onSaveDocBlock: (block: ContainerBlock, body: string) => void;
  /** Saves a page's body (a diagram drawn in a tile). */
  onUpdateBody: (node: TrackrNode, body: string) => void;
  onCommitBlock: (block: ContainerBlock) => void;
  onCommitBlocks?: (blocks: ContainerBlock[], label?: string) => void;
  onEditBlock: (block: ContainerBlock) => void;
  onDeleteBlock: (blockId: number) => void;
  onRunButtonBlock: (block: ContainerBlock) => void;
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
  onDuplicateNode?: (node: TrackrNode) => void;
  onQuickPropChange: (node: TrackrNode, key: string, val: PropValue) => void;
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
  onCreateItemFromTemplate?: (
    block: ContainerBlock,
    tpl: CollectionItemTemplate,
    extraProps?: Record<string, PropValue>,
  ) => void;
  onNewCollectionTemplate?: (block: ContainerBlock) => void;
  onEditCollectionTemplate?: (block: ContainerBlock, tpl: CollectionItemTemplate) => void;
  onDeleteCollectionTemplate?: (block: ContainerBlock, tpl: CollectionItemTemplate) => void;
  onSaveCollectionTemplates?: (block: ContainerBlock, templates: CollectionItemTemplate[]) => void;
  onCopyNodes?: (nodes: TrackrNode[], mode?: "copy" | "cut") => void;
  onPasteNodes?: (opts: {
    parentId?: number;
    view?: PageView;
    model?: string;
    collectionTag?: string;
    defaultProps?: Record<string, PropValue>;
    overrideProps?: Record<string, PropValue>;
  }) => Promise<TrackrNode[]>;
  copiedItemCount?: number;
  onMoveNode?: (node: TrackrNode, targetPageId: number) => void;
  onBulkDeleteNodes?: (nodes: TrackrNode[]) => void;
  onQuickInsertBlock?: (
    preset: "tasks" | "notes" | "checklist" | "button_new" | "button_daily" | "section" | "container",
    sectionId?: number,
  ) => void;
  onPromoteCollectionToModel?: (block: ContainerBlock) => void;
  onMoveCollectionBlock?: (block: ContainerBlock) => void;
  /** Turns a collection block into its own collection page. */
  onPromoteCollectionBlock?: (block: ContainerBlock) => void;
  onMovePageNode?: (container: TrackrNode) => void;
  onDropNodesOnPage?: (nodeIds: number[], targetPageId: number, opts?: { sectionId?: number }) => void;
  onDropNodesToCollectionBlock?: (nodeIds: number[], targetBlock: ContainerBlock) => void;
  onUploadFile?: (file: File, nodeId?: number) => Promise<Attachment | null>;
}

/** The block handlers the app gives every page; each page view adds its page, blocks and navigation. */
export type BlockHandlers = Omit<
  BlockSurfaceProps,
  "page" | "blocks" | "editMode" | "paneActive" | "onExpandBlock" | "onOpenNode" | "onOpenCollectionNode"
>;

/** Where a block sits: its row and column, and how many columns the next row over has. */
export interface BlockPlace {
  rowIdx: number;
  rowCount: number;
  colIdx: number;
  colCount: number;
  /** Columns in the row above (or below, for the first row), or null when there is none. */
  neighborCols: number | null;
}

/** How a page arranges its blocks: a layout's grid, or the rows in a text page's body. */
export interface BlockArrangement {
  place: (blockId: number) => BlockPlace | null;
  dropOnBlock: (srcId: number, targetId: number, zone: DropZone) => void;
  moveVertical: (b: ContainerBlock, dir: -1 | 1) => void;
  moveHorizontal: (b: ContainerBlock, dir: -1 | 1) => void;
  makeFullWidth: (b: ContainerBlock) => void;
  equalizeRow: (b: ContainerBlock) => void;
  moveToSection: (b: ContainerBlock, sectionId: number | null) => void;
  /** Takes a block off the page. */
  remove: (blockId: number) => void;
  /** Puts a page tile's text into the page in its place (text pages). */
  mergeTile?: (b: ContainerBlock, target: TrackrNode) => void;
}

export function createBlockSurface(deps: BlockSurfaceDeps) {
  const { props, model, arrangement, setFocusedBlockId, isFullPageDb } = deps;
  const { nodesByIdMap, blocksByIdMap, resolvedCollectionNodesMap, cfgOf, blocksInSection } = model;

  const collections = createCollectionBlockActions({ props, cfgOf, nodesByIdMap });

  // The floating ⋯ / right-click block menu.
  const [blockMenu, setBlockMenu] = createSignal<{ block: ContainerBlock; left: number; top: number } | null>(
    null,
  );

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

  onSettled(() => {
    const closeOnPointer = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (blockMenu() !== null && (!t || !t.closest(".block-context-menu, .block-dots-btn"))) setBlockMenu(null);
    };
    window.addEventListener("pointerdown", closeOnPointer);
    return () => window.removeEventListener("pointerdown", closeOnPointer);
  });

  const rows = createCanvasDragDrop({
    props,
    blocksByIdMap,
    isBlockFocused: (id) => deps.isBlockFocused(id),
    setFocusedBlockId,
    renderBlockInner: (blockId, initialBlock) => renderBlockInner(blockId, initialBlock),
  });

  const { renderCollectionBase } = createCollectionBaseRenderer({
    props,
    cfgOf,
    resolvedCollectionNodesMap,
    isFullPageDb,
    openBlockMenuAt,
    openBlockMenuFromButton,
    collections,
    blockExit: deps.blockExit,
    pageKeys: deps.pageKeys,
  });

  const { renderBlockInner, renderExpandedBlock } = createBlockRenderers({
    props,
    blocksByIdMap,
    nodesByIdMap,
    resolvedCollectionNodesMap,
    cfgOf,
    blocksInSection,
    isBlockFocused: (id) => deps.isBlockFocused(id),
    setFocusedBlockId,
    expandedBlock: deps.expandedBlock,
    openBlockMenuFromButton,
    openBlockMenuFromContext,
    renderCollectionBase,
    collections,
    arrangement,
    draggingBlockId: rows.draggingBlockId,
    clearDragState: rows.clearDragState,
    renderGutterGrip: rows.renderGutterGrip,
  });

  /** The open block menu. */
  function Menu(): JSX.Element {
    return (
      <Show when={blockMenu()}>
        {(bm) => (
          <BlockContextMenu
            block={bm().block}
            left={bm().left}
            top={bm().top}
            blocks={props.blocks}
            allBlocks={props.allBlocks}
            isFullPageDb={isFullPageDb()}
            arrangement={arrangement}
            cfgOf={cfgOf}
            linkedPageForBlock={collections.linkedPageForBlock}
            collectionBlockForPage={collections.collectionBlockForPage}
            onClose={() => setBlockMenu(null)}
            onCommitBlock={props.onCommitBlock}
            onPromoteCollectionToModel={props.onPromoteCollectionToModel}
            onToggleCollectionPageMode={collections.toggleCollectionPageMode}
            onTogglePageInlineMode={collections.togglePageInlineMode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onOpenDocTile={props.onOpenDocTile}
            onOpenBlockNewTab={props.onOpenBlockNewTab}
            onMoveCollectionBlock={props.onMoveCollectionBlock}
            onMovePageNode={props.onMovePageNode}
            onEditBlock={props.onEditBlock}
          />
        )}
      </Show>
    );
  }

  return {
    collections,
    blockMenu,
    setBlockMenu,
    openBlockMenuAt,
    renderCollectionBase,
    renderBlockInner,
    renderExpandedBlock,
    renderRow: rows.renderRow,
    renderRowGap: rows.renderRowGap,
    draggingBlockId: rows.draggingBlockId,
    Menu,
  };
}

export type BlockSurface = ReturnType<typeof createBlockSurface>;

interface BlockSurfaceDeps {
  props: BlockSurfaceProps;
  model: CanvasModel;
  arrangement: BlockArrangement;
  isBlockFocused: (id: number) => boolean;
  setFocusedBlockId: (id: number | null) => void;
  isFullPageDb: () => boolean;
  expandedBlock: Accessor<ContainerBlock | null>;
  /** What j past a collection's last row (or k past its first) does, if anything. */
  blockExit: (blockId: number, dir: 1 | -1) => (() => void) | undefined;
  pageKeys?: () => PageKeyActions;
}
