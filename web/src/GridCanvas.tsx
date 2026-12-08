import { createEffect, createMemo, createSignal, For, lazy, Loading, onSettled, Show } from "solid-js";
import {
  collectionTemplateBlockId,
  computeBacklinks,
  encodeFlatDcf,
  isTemplateNode,
  mergeCollectionForm,
  parseCollectionFields,
  parseCollectionTemplates,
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
import { SlashInsertPopover } from "./canvas/SlashInsertPopover";
import { UnfiledTray } from "./UnfiledTray";
import type { OpenDisplayMode } from "./NodePageView";
import { createKeySelector, shallowArrayEqual } from "./reactive";
import { activeNodeDrag, clearNodeDrag, readDraggedNodeIds } from "./dragTransfer";
import { hasOpenOverlayBackdrop, isTypingTarget } from "./shortcuts";
import {
  groupIntoLayout,
  normalizeLayout,
  parseCsvList,
  type DropZone,
  type LayoutColumn,
  type LayoutRow,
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
  let lastGridGAt = 0;
  const isBlockFocused = createKeySelector(focusedBlockId);
  const isBlockDragging = createKeySelector(draggingBlockId);
  let canvasRootEl: HTMLDivElement | undefined;

  const nodesByIdMap = createMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (const n of props.allNodes) m.set(n.id, n);
    return m;
  });

  const blocksByIdMap = createMemo(() => {
    const m = new Map<number, ContainerBlock>();
    for (const b of props.blocks) m.set(b.id, b);
    return m;
  });

  const parsedConfigMap = createMemo(() => {
    const m = new Map<number, Record<string, string>>();
    for (const b of props.allBlocks) m.set(b.id, parseFlatDcf(b.config_dcf));
    for (const b of props.blocks) {
      if (!m.has(b.id)) m.set(b.id, parseFlatDcf(b.config_dcf));
    }
    return m;
  });

  const resolvedCollectionNodesMap = createMemo(() => {
    const m = new Map<number, TrackrNode[]>();
    for (const b of props.blocks) {
      if (b.kind === "collection" || b.kind === "hoist" || b.kind === "containers") {
        m.set(b.id, resolveCollectionNodes(b, props.allNodes, props.allBlocks));
      }
    }
    return m;
  });

  function cfgOf(b: ContainerBlock): Record<string, string> {
    return parsedConfigMap().get(b.id) ?? parseFlatDcf(b.config_dcf);
  }

  const sectionIdSet = createMemo(
    () => new Set(props.blocks.filter((b) => b.kind === "section").map((b) => b.id)),
  );

  const blocksBySectionMap = createMemo(() => {
    const map = new Map<number, ContainerBlock[]>();
    const cfgMap = parsedConfigMap();
    for (const b of props.blocks) {
      if (b.kind === "section") continue;
      const sid = Number((cfgMap.get(b.id)?.section_id) || 0);
      if (sid > 0) {
        const list = map.get(sid);
        if (list) list.push(b);
        else map.set(sid, [b]);
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.y - b.y || a.id - b.id);
    }
    return map;
  });

  const topLevelBlocks = createMemo(() => {
    const validSecs = sectionIdSet();
    const cfgMap = parsedConfigMap();
    return props.blocks.filter((b) => {
      if (b.kind === "section") return true;
      const sid = Number((cfgMap.get(b.id)?.section_id) || 0);
      return !(sid > 0 && validSecs.has(sid));
    });
  });

  function blocksInSection(sectionId: number): ContainerBlock[] {
    return blocksBySectionMap().get(sectionId) ?? [];
  }

  const layoutRows = createMemo(() => groupIntoLayout(topLevelBlocks()));
  const rowLeadIds = createMemo(() =>
    layoutRows().map((row) => {
      let minId = Infinity;
      for (const col of row) {
        for (const b of col) {
          if (b.id < minId) minId = b.id;
        }
      }
      return minId;
    }),
  );

  const visibleGridRows = createMemo((): ContainerBlock[][][] =>
    layoutRows().map((row) =>
      row.map((col) => {
        const expandedCol: ContainerBlock[] = [];
        for (const b of col) {
          expandedCol.push(b);
          if (b.kind === "section" && cfgOf(b).collapsed !== "true") {
            for (const ch of blocksInSection(b.id)) {
              expandedCol.push(ch);
            }
          }
        }
        return expandedCol;
      }),
    ),
  );

  const orderedVisibleBlocks = createMemo((): ContainerBlock[] => {
    const out: ContainerBlock[] = [];
    for (const row of visibleGridRows()) {
      for (const col of row) {
        for (const b of col) out.push(b);
      }
    }
    return out;
  });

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

  async function pasteIntoCollectionBlock(
    b: ContainerBlock,
    overrideProps?: Record<string, PropValue>,
  ): Promise<TrackrNode[]> {
    if (!props.onPasteNodes) return [];
    let colBlk: ContainerBlock | null = null;
    if (b.kind === "collection" || b.kind === "containers") {
      colBlk = props.allBlocks.find((x) => x.id === b.id) ?? b;
    } else if (b.kind === "container") {
      const target = linkedContainerForBlock(cfgOf(b));
      if (target?.view_mode === "database") {
        colBlk = dbBlockForContainer(target.id) ?? null;
      }
    }
    if (!colBlk) return [];
    const c = cfgOf(colBlk);
    const isContCol = colBlk.kind === "containers" || c.item_kind === "container";
    const modelNames = parseCsvStrings(c.models || c.model);
    const primaryModel = modelNames[0] || "";
    const merged = !isContCol
      ? mergeCollectionForm(
          primaryModel ? props.formsByModel[primaryModel] : undefined,
          parseCollectionFields(c),
          c.title || "Collection",
        )
      : undefined;
    const colTag = (c.collection_tag || "").trim();
    return props.onPasteNodes({
      parentId: colBlk.container_id,
      kind: isContCol ? "container" : c.item_kind === "doc" ? "doc" : "item",
      model: isContCol ? undefined : primaryModel || undefined,
      collectionTag: !isContCol && colTag ? colTag : undefined,
      defaultProps: resolveDefaultProps(merged),
      overrideProps,
    });
  }

  function triggerAddNewForCollectionBlock(b: ContainerBlock): boolean {
    let colBlk: ContainerBlock | null = null;
    if (b.kind === "collection" || b.kind === "containers") {
      colBlk = props.allBlocks.find((x) => x.id === b.id) ?? b;
    } else if (b.kind === "container") {
      const target = linkedContainerForBlock(cfgOf(b));
      if (target?.view_mode === "database") {
        colBlk = dbBlockForContainer(target.id) ?? null;
      }
    }
    if (!colBlk) return false;
    const c = cfgOf(colBlk);
    const isContCol = colBlk.kind === "containers" || c.item_kind === "container";
    const defId = (c.default_template_id || "").trim();
    if (defId && !isContCol && props.onCreateItemFromTemplate) {
      const nodeTpls: CollectionItemTemplate[] = props.allNodes
        .filter((n) => collectionTemplateBlockId(n) === colBlk!.id)
        .map((n) => ({
          id: `node_${n.id}`,
          name: n.title,
          icon: typeof n.props.icon === "string" && n.props.icon.trim() ? n.props.icon.trim() : "¶",
          props: n.props,
          body_md: n.body_md,
          nodeId: n.id,
        }));
      const allTpls = [...nodeTpls, ...parseCollectionTemplates(c)];
      const def = allTpls.find((t) => t.id === defId) ?? null;
      if (def) {
        props.onCreateItemFromTemplate(colBlk, def);
        return true;
      }
    }
    const colTag = (c.collection_tag || "").trim();
    props.onCreateChild({
      kind: isContCol ? "container" : c.item_kind === "doc" ? "doc" : "item",
      parentId: colBlk.container_id,
      model: isContCol ? undefined : c.model || undefined,
      collectionFields: isContCol ? undefined : parseCollectionFields(c),
      extraFields: parseCsvList(c.extra_fields),
      initialProps: !isContCol && colTag ? { _collection: colTag } : undefined,
    });
    return true;
  }

  function isCollapsibleCollectionBlock(b: ContainerBlock): boolean {
    if (b.kind === "collection" || b.kind === "hoist" || b.kind === "containers") {
      return cfgOf(b).display !== "page";
    }
    if (b.kind === "container") {
      const c = cfgOf(b);
      const linked = linkedContainerForBlock(c);
      return Boolean(linked && linked.view_mode === "database" && c.inline === "true");
    }
    return false;
  }

  function toggleBlockCollapsed(b: ContainerBlock) {
    const nextCfg = parseFlatDcf(b.config_dcf);
    nextCfg.collapsed = nextCfg.collapsed === "true" ? "false" : "true";
    props.onCommitBlock({ ...b, config_dcf: encodeFlatDcf(nextCfg) });
  }

  function activateFocusedBlock(b: ContainerBlock, shiftKey = false) {
    const cfg = parseFlatDcf(b.config_dcf);
    if (b.kind === "section") {
      toggleBlockCollapsed(b);
      return;
    }
    if (isCollapsibleCollectionBlock(b) && !shiftKey && cfg.collapsed === "true") {
      toggleBlockCollapsed(b);
      return;
    }
    if (b.kind === "doc") {
      if (props.onOpenDocTile) props.onOpenDocTile(b, false);
      else props.onExpandBlock(b.id);
      return;
    }
    if (b.kind === "container") {
      const target = linkedContainerForBlock(cfg);
      if (target) props.onOpenNode(target);
      return;
    }
    if (b.kind === "collection" || b.kind === "hoist" || b.kind === "containers") {
      if (shiftKey || cfg.display === "page") {
        props.onExpandBlock(b.id);
      } else {
        // Focus directly into the inline collection so arrow keys + `n` work right away!
        const scope: ParentNode = canvasRootEl ?? document;
        const el = scope.querySelector(`[data-block-id="${b.id}"] .base-wrap`);
        if (el instanceof HTMLElement) {
          setFocusedBlockId(null);
          el.focus();
          if (el.querySelector(".calendar-view")) {
            el.dispatchEvent(new CustomEvent("trackr:enter-calendar"));
          } else {
            el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
          }
        } else {
          props.onExpandBlock(b.id);
        }
      }
      return;
    }
    if (b.kind === "button") {
      const action = cfg.action || "create";
      if (action === "automation" && Number(cfg.automation_id || 0) > 0) {
        props.onRunAutomation(Number(cfg.automation_id));
      } else if (action === "output" && Number(cfg.output_id || 0) > 0) {
        props.onRunOutputById?.(Number(cfg.output_id));
      } else if (action === "daily") {
        props.onOpenDailyNote?.();
      } else if (action === "integration" && Number(cfg.integration_id || 0) > 0) {
        props.onSyncIntegrationById?.(Number(cfg.integration_id));
      } else if (action === "open" && Number(cfg.target_node_id || 0) > 0) {
        const target = props.allNodes.find((n) => n.id === Number(cfg.target_node_id));
        if (target) props.onOpenNode(target);
      } else {
        props.onCreateChild({
          kind: (cfg.kind as "container" | "doc" | "item") || "item",
          model: cfg.model || undefined,
        });
      }
    }
  }

  function findBlockCoords(
    rows: LayoutRow[],
    blockId: number,
  ): { rowIdx: number; colIdx: number; stackIdx: number } | null {
    for (let r = 0; r < rows.length; r += 1) {
      for (let c = 0; c < rows[r].length; c += 1) {
        const s = rows[r][c].findIndex((x) => x.id === blockId);
        if (s >= 0) return { rowIdx: r, colIdx: c, stackIdx: s };
      }
    }
    return null;
  }

  function moveFocusedBlockVertical(b: ContainerBlock, dir: -1 | 1) {
    const parentSecId = Number(cfgOf(b).section_id || 0);
    if (parentSecId > 0 && sectionIdSet().has(parentSecId)) {
      const siblings = blocksInSection(parentSecId);
      const sIdx = siblings.findIndex((x) => x.id === b.id);
      const nextIdx = sIdx + dir;
      if (sIdx >= 0 && nextIdx >= 0 && nextIdx < siblings.length) {
        const reordered = [...siblings];
        const [moved] = reordered.splice(sIdx, 1);
        reordered.splice(nextIdx, 0, moved);
        commitMany(
          reordered.map((blk, i) => ({ ...blk, y: i })),
          "Reorder block in section",
        );
        return;
      }
      // At top/bottom edge of section -> pop right out onto a row above/below the section!
      const secPos = findBlockCoords(layoutRows(), parentSecId);
      if (secPos) {
        applyRowGapDrop(b.id, dir < 0 ? secPos.rowIdx : secPos.rowIdx + 1);
      } else {
        moveBlockToSection(b, null);
      }
      return;
    }

    const current: LayoutRow[] = layoutRows().map((row) => row.map((col) => [...col]));
    const pos = findBlockCoords(current, b.id);
    if (!pos) return;
    const col = current[pos.rowIdx][pos.colIdx];

    // If stacked with sibling blocks in the same column, move within that column first
    if (col.length > 1) {
      const targetStack = pos.stackIdx + dir;
      if (targetStack >= 0 && targetStack < col.length) {
        const [moved] = col.splice(pos.stackIdx, 1);
        col.splice(targetStack, 0, moved);
        commitMany(normalizeLayout(current, new Set()), "Reorder block");
        return;
      }
      // At top/bottom of column stack -> pop onto its own row above/below
      applyRowGapDrop(b.id, dir < 0 ? pos.rowIdx : pos.rowIdx + 1);
      return;
    }

    // Single block in its column of a multi-column row -> pop out onto its own full-width row above/below
    if (current[pos.rowIdx].length > 1) {
      applyRowGapDrop(b.id, dir < 0 ? pos.rowIdx : pos.rowIdx + 1);
      focusBlockById(b.id);
      return;
    }

    // Full-width single-column row -> move INTO adjacent row!
    // - If adjacent row has 1 column: split it into 2 columns with `b` in column 0!
    // - If adjacent row already has 2+ columns: enter column 0 (then Alt+→ steps across & adds another split!)
    const targetRowIdx = pos.rowIdx + dir;
    if (targetRowIdx < 0 || targetRowIdx >= current.length) return;
    const [movedRow] = current.splice(pos.rowIdx, 1);
    const movedBlock = movedRow[0][0];
    const adjTargetIdx = dir < 0 ? targetRowIdx : targetRowIdx - 1;
    const targetRow = current[adjTargetIdx];
    const rebalance = new Set<number>();
    if (targetRow.length === 1) {
      targetRow.unshift([movedBlock]);
      rebalance.add(adjTargetIdx);
      commitMany(normalizeLayout(current, rebalance), "Split row");
    } else {
      const col0 = targetRow[0];
      const nextBlk = { ...movedBlock, w: col0[0]?.w ?? movedBlock.w };
      if (dir < 0) col0.push(nextBlk);
      else col0.unshift(nextBlk);
      commitMany(normalizeLayout(current, rebalance), "Move into first column");
    }
    focusBlockById(b.id);
  }

  function moveFocusedBlockHorizontal(b: ContainerBlock, dir: -1 | 1) {
    const parentSecId = Number(cfgOf(b).section_id || 0);
    if (parentSecId > 0 && sectionIdSet().has(parentSecId)) {
      // Alt+← on a block inside a section pops it straight out of the section!
      if (dir < 0) {
        moveBlockToSection(b, null);
        focusBlockById(b.id);
      }
      return;
    }

    const current: LayoutRow[] = layoutRows().map((row) => row.map((col) => [...col]));
    const pos = findBlockCoords(current, b.id);
    if (!pos) return;
    const row = current[pos.rowIdx];

    // Case 1: Already in a multi-column row
    if (row.length > 1) {
      const nextCol = pos.colIdx + dir;
      if (nextCol >= 0 && nextCol < row.length) {
        if (row[pos.colIdx].length === 1) {
          // Swap column positions cleanly
          const [movedCol] = row.splice(pos.colIdx, 1);
          row.splice(nextCol, 0, movedCol);
          commitMany(normalizeLayout(current, new Set()), "Move column");
        } else {
          // Move just this stacked block into the adjacent column
          const [moved] = row[pos.colIdx].splice(pos.stackIdx, 1);
          row[nextCol].push({ ...moved, w: row[nextCol][0]?.w ?? moved.w });
          commitMany(normalizeLayout(current, new Set()), "Move block to column");
        }
        focusBlockById(b.id);
        return;
      }
      // Stacked block pushed past left/right edge -> ADD ANOTHER SPLIT COLUMN (up to 4 cols)!
      if (row[pos.colIdx].length > 1 && row.length < 4) {
        const [moved] = row[pos.colIdx].splice(pos.stackIdx, 1);
        if (dir < 0) row.unshift([moved]);
        else row.push([moved]);
        commitMany(normalizeLayout(current, new Set([pos.rowIdx])), "Add column split");
        focusBlockById(b.id);
        return;
      }
      // Otherwise un-split onto its own full-width row above/below
      applyRowGapDrop(b.id, dir < 0 ? pos.rowIdx : pos.rowIdx + 1);
      focusBlockById(b.id);
      return;
    }

    // Case 2: Full-width single-column row -> pair side-by-side with neighbor row (above, or below if row 0)
    const neighborRowIdx = pos.rowIdx > 0 ? pos.rowIdx - 1 : pos.rowIdx + 1;
    if (neighborRowIdx < 0 || neighborRowIdx >= current.length) return;
    if (current[neighborRowIdx].length >= 4) return;
    const neighborTarget =
      dir < 0
        ? current[neighborRowIdx][0]?.[0]
        : current[neighborRowIdx][current[neighborRowIdx].length - 1]?.[0];
    if (!neighborTarget) return;
    applyBlockDrop(b.id, neighborTarget.id, dir < 0 ? "left" : "right");
    focusBlockById(b.id);
  }

  function makeBlockFullWidth(b: ContainerBlock) {
    const current = layoutRows();
    const pos = findBlockCoords(current, b.id);
    if (!pos || current[pos.rowIdx].length <= 1) return;
    applyRowGapDrop(b.id, pos.rowIdx + 1);
  }

  function equalizeRowColumns(rowIdx: number) {
    const current: LayoutRow[] = layoutRows().map((row) => row.map((col) => [...col]));
    if (!current[rowIdx] || current[rowIdx].length <= 1) return;
    commitMany(normalizeLayout(current, new Set([rowIdx])), "Equalize column widths");
  }

  function closeMenuOnEsc(e: KeyboardEvent) {
    if (e.defaultPrevented) return;
    if (props.paneActive === false) return;

    if (e.key === "Escape") {
      if (slashInsertOpen()) {
        e.preventDefault();
        setSlashInsertOpen(false);
        return;
      }
      if (blockMenu() !== null) {
        e.preventDefault();
        setBlockMenu(null);
        return;
      }
      if (spaceIntroOpen() && !(spaceBodyDraft() ?? spaceIntroProse()).trim()) {
        e.preventDefault();
        setSpaceIntroOpen(false);
        setSpaceBodyDraft(null);
        return;
      }
      if (focusedBlockId() !== null) {
        setFocusedBlockId(null);
        return;
      }
    }

    // Container keyboard navigation (Arrow keys, Alt+Arrows to reorder, Enter to open/toggle, Delete to remove)
    if (
      expandedBlock() !== null ||
      isFullPageDb() ||
      slashInsertOpen() ||
      blockMenu() !== null ||
      hasOpenOverlayBackdrop()
    ) {
      return;
    }
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (isTypingTarget(target)) {
      return;
    }
    // Don't steal keys when user is inside a focused Collection, inline editor, or diagram
    if (
      (target && target.closest(".base-wrap, .cm-editor, .cd-viewport")) ||
      (document.activeElement instanceof HTMLElement &&
        document.activeElement.closest(".base-wrap, .cm-editor, .cd-viewport"))
    ) {
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      if (
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "v" &&
        (props.copiedItemCount ?? 0) > 0 &&
        props.onPasteNodes
      ) {
        const list = orderedVisibleBlocks();
        const curId = focusedBlockId();
        const curBlk = curId !== null ? list.find((x) => x.id === curId) ?? null : null;
        if (
          curBlk &&
          (curBlk.kind === "collection" ||
            curBlk.kind === "containers" ||
            (curBlk.kind === "container" &&
              linkedContainerForBlock(cfgOf(curBlk))?.view_mode === "database"))
        ) {
          e.preventDefault();
          e.stopPropagation();
          void pasteIntoCollectionBlock(curBlk);
          return;
        }
      }
      if (e.key === "Enter" && e.shiftKey && !e.altKey) {
        const list = orderedVisibleBlocks();
        const curId = focusedBlockId();
        const curBlk = curId !== null ? list.find((x) => x.id === curId) ?? null : null;
        if (curBlk) {
          e.preventDefault();
          if (curBlk.kind === "container") {
            const target = linkedContainerForBlock(cfgOf(curBlk));
            if (target && props.onOpenNodeNewTab) props.onOpenNodeNewTab(target);
            else if (target) props.onOpenNode(target);
          } else if (curBlk.kind === "doc" && props.onOpenDocTile) {
            props.onOpenDocTile(curBlk, true);
          } else if (props.onOpenBlockNewTab) {
            props.onOpenBlockNewTab(curBlk);
          } else {
            props.onExpandBlock(curBlk.id);
          }
        }
      }
      return;
    }

    const low = e.key.toLowerCase();

    // Shift+T -> Jump directly to the Container's Markdown text part (works even if empty!)
    if (e.shiftKey && !e.altKey && low === "t" && props.onSaveContainerBody) {
      e.preventDefault();
      e.stopPropagation();
      focusSpaceIntro("start");
      return;
    }

    // Shift+W -> Toggle Standard / Full width on Layout canvas
    if (e.shiftKey && !e.altKey && low === "w" && !isFullPageDb()) {
      e.preventDefault();
      e.stopPropagation();
      const nextFull = !isFullWidth();
      const colDefault = props.defaultFullWidth === true;
      props.onQuickPropChange(
        props.container,
        "full_width",
        nextFull === colDefault ? "" : nextFull,
      );
      return;
    }

    // p -> Toggle properties section visibility when this layout node has properties
    if (!e.shiftKey && !e.altKey && low === "p" && !isFullPageDb()) {
      if (canvasRootEl?.querySelector(".layout-props-wrap")) {
        e.preventDefault();
        e.stopPropagation();
        togglePropsCollapsed();
        return;
      }
    }

    // Shift+P -> Jump directly into Layout view properties
    if (e.shiftKey && !e.altKey && low === "p" && !isFullPageDb()) {
      if (focusProperties("first")) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }

    // When a property row is focused, NodePropertiesPanel handles j/k/h/l/Enter/Esc
    if (focusedPropSlot() >= 0) return;

    const list = orderedVisibleBlocks();
    if (list.length === 0) {
      if (!e.altKey && !e.shiftKey && (e.key === "ArrowUp" || low === "k")) {
        if (hasSpaceIntro()) {
          e.preventDefault();
          focusSpaceIntro("end");
        } else if (focusProperties("last")) {
          e.preventDefault();
        }
      } else if (!e.altKey && !e.shiftKey && (e.key === "ArrowDown" || low === "j")) {
        if (focusProperties("first")) {
          e.preventDefault();
        } else if (hasSpaceIntro()) {
          e.preventDefault();
          focusSpaceIntro("start");
        }
      }
      return;
    }
    const curId = focusedBlockId();
    const curIdx = curId !== null ? list.findIndex((x) => x.id === curId) : -1;
    const curBlk = curIdx >= 0 ? list[curIdx] : null;

    if (e.altKey && curBlk && (e.key === "ArrowUp" || e.key === "ArrowDown" || low === "k" || low === "j")) {
      e.preventDefault();
      moveFocusedBlockVertical(curBlk, e.key === "ArrowUp" || low === "k" ? -1 : 1);
      return;
    }
    if (e.altKey && curBlk && (e.key === "ArrowLeft" || e.key === "ArrowRight" || low === "h" || low === "l")) {
      e.preventDefault();
      moveFocusedBlockHorizontal(curBlk, e.key === "ArrowLeft" || low === "h" ? -1 : 1);
      return;
    }
    if (e.altKey) return;

    // G (jump to bottom block) and gg (jump to top block or intro text)
    if (e.key === "G" && e.shiftKey) {
      e.preventDefault();
      lastGridGAt = 0;
      const last = list[list.length - 1];
      if (last) focusBlockById(last.id);
      return;
    }
    if (e.key === "g" && !e.shiftKey) {
      const now = Date.now();
      if (now - lastGridGAt < 500) {
        e.preventDefault();
        lastGridGAt = 0;
        if (hasSpaceIntro() && (curId === null || curId === list[0]?.id)) {
          focusSpaceIntro("start");
        } else if (list[0]) {
          focusBlockById(list[0].id);
        }
      } else {
        lastGridGAt = now;
      }
      return;
    }
    lastGridGAt = 0;

    const grid = visibleGridRows();
    let gRow = -1;
    let gCol = -1;
    let gStack = -1;
    if (curId !== null) {
      outer: for (let r = 0; r < grid.length; r += 1) {
        for (let c = 0; c < grid[r].length; c += 1) {
          const s = grid[r][c].findIndex((x) => x.id === curId);
          if (s >= 0) {
            gRow = r;
            gCol = c;
            gStack = s;
            break outer;
          }
        }
      }
    }

    if (e.key === "ArrowDown" || (low === "j" && !e.shiftKey)) {
      e.preventDefault();
      if (gRow < 0) {
        if (list[0]) focusBlockById(list[0].id);
        return;
      }
      const curColArr = grid[gRow][gCol];
      if (gStack + 1 < curColArr.length) {
        focusBlockById(curColArr[gStack + 1].id);
      } else if (gRow + 1 < grid.length) {
        const nextRow = grid[gRow + 1];
        const targetCol = nextRow[Math.min(gCol, nextRow.length - 1)];
        if (targetCol?.[0]) focusBlockById(targetCol[0].id);
      }
      return;
    }
    if (e.key === "ArrowUp" || (low === "k" && !e.shiftKey)) {
      e.preventDefault();
      if (gRow < 0) {
        if (focusProperties("first")) return;
        if (hasSpaceIntro()) {
          focusSpaceIntro("start");
        } else if (list[0]) {
          focusBlockById(list[0].id);
        }
        return;
      }
      const curColArr = grid[gRow][gCol];
      if (gStack > 0) {
        focusBlockById(curColArr[gStack - 1].id);
      } else if (gRow > 0) {
        const prevRow = grid[gRow - 1];
        const targetCol = prevRow[Math.min(gCol, prevRow.length - 1)];
        if (targetCol && targetCol.length > 0) {
          focusBlockById(targetCol[targetCol.length - 1].id);
        }
      } else if (hasSpaceIntro()) {
        // Stepping up from the very top row flows seamlessly into the Container's Markdown text
        focusSpaceIntro("end");
      } else {
        focusProperties("last");
      }
      return;
    }
    if (!curBlk) return;

    if (e.key === "ArrowLeft" || (low === "h" && !e.shiftKey)) {
      if (gRow >= 0 && gCol > 0) {
        e.preventDefault();
        const leftCol = grid[gRow][gCol - 1];
        const target = leftCol[Math.min(gStack, leftCol.length - 1)];
        if (target) focusBlockById(target.id);
      } else if (
        (curBlk.kind === "section" || isCollapsibleCollectionBlock(curBlk)) &&
        cfgOf(curBlk).collapsed !== "true"
      ) {
        e.preventDefault();
        const cfg = parseFlatDcf(curBlk.config_dcf);
        cfg.collapsed = "true";
        props.onCommitBlock({ ...curBlk, config_dcf: encodeFlatDcf(cfg) });
      } else if (curIdx > 0) {
        e.preventDefault();
        focusBlockById(list[curIdx - 1].id);
      }
      return;
    }
    if (e.key === "ArrowRight" || (low === "l" && !e.shiftKey)) {
      if (gRow >= 0 && gCol + 1 < grid[gRow].length) {
        e.preventDefault();
        const rightCol = grid[gRow][gCol + 1];
        const target = rightCol[Math.min(gStack, rightCol.length - 1)];
        if (target) focusBlockById(target.id);
      } else if (
        (curBlk.kind === "section" || isCollapsibleCollectionBlock(curBlk)) &&
        cfgOf(curBlk).collapsed === "true"
      ) {
        e.preventDefault();
        const cfg = parseFlatDcf(curBlk.config_dcf);
        cfg.collapsed = "false";
        props.onCommitBlock({ ...curBlk, config_dcf: encodeFlatDcf(cfg) });
      } else if (curIdx < list.length - 1) {
        e.preventDefault();
        focusBlockById(list[curIdx + 1].id);
      }
      return;
    }
    // n / a / i -> inline quick-add in the focused collection; Shift+N -> its Create modal
    if (!e.altKey && (low === "n" || low === "a" || low === "i")) {
      const colRoot = document.querySelector(`[data-block-id="${curBlk.id}"] .base-wrap`);
      if (colRoot instanceof HTMLElement) {
        e.preventDefault();
        e.stopPropagation();
        colRoot.dispatchEvent(
          new CustomEvent("trackr:collection-add", { detail: { mode: e.shiftKey ? "modal" : "quick" } }),
        );
        return;
      }
      if (triggerAddNewForCollectionBlock(curBlk)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }
    if (
      !e.shiftKey &&
      !e.altKey &&
      (low === "z" || e.key === " ") &&
      (curBlk.kind === "section" || isCollapsibleCollectionBlock(curBlk))
    ) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      toggleBlockCollapsed(curBlk);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      activateFocusedBlock(curBlk, e.shiftKey);
      return;
    }
    if (e.key === "Delete") {
      e.preventDefault();
      const fallbackNext = list[curIdx + 1]?.id ?? list[curIdx - 1]?.id ?? null;
      props.onDeleteBlock(curBlk.id);
      setFocusedBlockId(fallbackNext);
    }
  }

  onSettled(() => {
    window.addEventListener("pointerdown", closeMenuOnDocPointer);
    window.addEventListener("keydown", closeMenuOnEsc);
    return () => {
      window.removeEventListener("pointerdown", closeMenuOnDocPointer);
      window.removeEventListener("keydown", closeMenuOnEsc);
    };
  });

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

  function dbBlockForContainer(containerId: number): ContainerBlock | null {
    return (
      props.allBlocks.find(
        (x) =>
          x.container_id === containerId &&
          (x.kind === "collection" || x.kind === "hoist" || x.kind === "containers"),
      ) ?? null
    );
  }

  function toggleCollectionPageMode(b: ContainerBlock, toPage: boolean) {
    const cfg = parseFlatDcf(b.config_dcf);
    cfg.display = toPage ? "page" : "";
    props.onCommitBlock({ ...b, config_dcf: encodeFlatDcf(cfg) });
  }

  function toggleContainerInlineMode(b: ContainerBlock, toInline: boolean) {
    const cfg = parseFlatDcf(b.config_dcf);
    cfg.inline = toInline ? "true" : "";
    props.onCommitBlock({ ...b, config_dcf: encodeFlatDcf(cfg) });
  }

  function moveBlockToSection(b: ContainerBlock, sectionId: number | null) {
    if (b.kind === "section") return;
    if (sectionId === null) {
      const prevSecId = Number(cfgOf(b).section_id || 0);
      const secPos = prevSecId > 0 ? findBlockCoords(layoutRows(), prevSecId) : null;
      if (secPos) {
        applyRowGapDrop(b.id, secPos.rowIdx + 1);
        return;
      }
      const cfg = parseFlatDcf(b.config_dcf);
      delete cfg.section_id;
      props.onCommitBlock({ ...b, config_dcf: encodeFlatDcf(cfg) });
      return;
    }
    const cfg = parseFlatDcf(b.config_dcf);
    cfg.section_id = String(sectionId);
    const nextY = blocksInSection(sectionId).reduce((m, x) => Math.max(m, x.y + 1), 0);
    props.onCommitBlock({ ...b, y: nextY, config_dcf: encodeFlatDcf(cfg) });
  }

  const [sectionDropId, setSectionDropId] = createSignal<number | null>(null);
  const [sectionTitleDrafts, setSectionTitleDrafts] = createSignal<Record<number, string>>({});

  function clearDragState() {
    setDraggingBlockId(null);
    setDropHint(null);
    setRowGapHint(null);
    setColTailHint(null);
  }

  function commitMany(nextBlocks: ContainerBlock[], label: string) {
    const prevById = new Map(props.blocks.map((b) => [b.id, b]));
    const changed = nextBlocks.filter((b) => {
      const prev = prevById.get(b.id);
      return (
        !prev ||
        prev.x !== b.x ||
        prev.y !== b.y ||
        prev.w !== b.w ||
        prev.h !== b.h ||
        prev.config_dcf !== b.config_dcf
      );
    });
    if (changed.length === 0) return;
    if (props.onCommitBlocks) {
      props.onCommitBlocks(changed, label);
    } else {
      for (const b of changed) props.onCommitBlock(b);
    }
  }

  function removeBlockFromLayout(
    current: LayoutRow[],
    srcId: number,
  ): { srcBlock: ContainerBlock | null; rebalance: Set<number> } {
    const rebalance = new Set<number>();
    for (let r = 0; r < current.length; r++) {
      for (let c = 0; c < current[r].length; c++) {
        const s = current[r][c].findIndex((b) => b.id === srcId);
        if (s >= 0) {
          const [srcBlock] = current[r][c].splice(s, 1);
          if (current[r][c].length === 0) {
            current[r].splice(c, 1);
            rebalance.add(r);
          }
          return { srcBlock, rebalance };
        }
      }
    }
    // Also support dragging/moving a block straight OUT of a collapsible Section!
    const nested = props.blocks.find((b) => b.id === srcId);
    if (nested) {
      const cfg = parseFlatDcf(nested.config_dcf);
      if (cfg.section_id) {
        delete cfg.section_id;
        return {
          srcBlock: { ...nested, config_dcf: encodeFlatDcf(cfg) },
          rebalance,
        };
      }
      return { srcBlock: { ...nested }, rebalance };
    }
    return { srcBlock: null, rebalance };
  }

  function applyBlockDrop(srcId: number, targetId: number, zone: DropZone) {
    if (srcId === targetId) return;
    const current: LayoutRow[] = layoutRows().map((row) => row.map((col) => [...col]));
    const { srcBlock, rebalance } = removeBlockFromLayout(current, srcId);
    if (!srcBlock) return;

    let tgtRowIdx = -1;
    let tgtColIdx = -1;
    let tgtStackIdx = -1;
    for (let r = 0; r < current.length; r++) {
      for (let c = 0; c < current[r].length; c++) {
        const s = current[r][c].findIndex((b) => b.id === targetId);
        if (s >= 0) {
          tgtRowIdx = r;
          tgtColIdx = c;
          tgtStackIdx = s;
          break;
        }
      }
      if (tgtRowIdx >= 0) break;
    }
    if (tgtRowIdx < 0) return;

    if (zone === "left" || zone === "right") {
      if (current[tgtRowIdx].length < 4) {
        const insertCol = zone === "left" ? tgtColIdx : tgtColIdx + 1;
        current[tgtRowIdx].splice(insertCol, 0, [srcBlock]);
        rebalance.add(tgtRowIdx);
      } else {
        current.splice(tgtRowIdx + 1, 0, [[srcBlock]]);
      }
    } else if (current[tgtRowIdx].length > 1) {
      // Target is inside a multi-column row: stack directly inside that column!
      const insertStack = zone === "above" ? tgtStackIdx : tgtStackIdx + 1;
      current[tgtRowIdx][tgtColIdx].splice(insertStack, 0, {
        ...srcBlock,
        w: current[tgtRowIdx][tgtColIdx][0]?.w ?? srcBlock.w,
      });
    } else {
      // Single-column row: insert as a new full-width row above/below
      const insertAt = zone === "above" ? tgtRowIdx : tgtRowIdx + 1;
      current.splice(insertAt, 0, [[srcBlock]]);
      const shifted = new Set<number>([insertAt]);
      for (const i of rebalance) shifted.add(i >= insertAt ? i + 1 : i);
      rebalance.clear();
      for (const i of shifted) rebalance.add(i);
    }

    const normalized = normalizeLayout(current, rebalance);
    const label = zone === "left" || zone === "right" ? "Arrange columns" : "Move block";
    commitMany(normalized, label);
  }

  function applyRowGapDrop(srcId: number, insertRowIdx: number) {
    const current: LayoutRow[] = layoutRows().map((row) => row.map((col) => [...col]));
    const { srcBlock, rebalance } = removeBlockFromLayout(current, srcId);
    if (!srcBlock) return;
    const clamped = Math.max(0, Math.min(current.length, insertRowIdx));
    current.splice(clamped, 0, [[srcBlock]]);
    const shifted = new Set<number>([clamped]);
    for (const i of rebalance) shifted.add(i >= clamped ? i + 1 : i);
    const normalized = normalizeLayout(current, shifted);
    commitMany(normalized, "Move block to row");
  }

  function applyColTailDrop(srcId: number, tgtRowIdx: number, tgtColIdx: number) {
    const current: LayoutRow[] = layoutRows().map((row) => row.map((col) => [...col]));
    const targetAnchor = current[tgtRowIdx]?.[tgtColIdx]?.[0];
    if (!targetAnchor) return;
    const { srcBlock, rebalance } = removeBlockFromLayout(current, srcId);
    if (!srcBlock) return;
    // Locate the target column by its anchor block in case an earlier column collapsed
    for (let r = 0; r < current.length; r++) {
      for (let c = 0; c < current[r].length; c++) {
        if (current[r][c].some((b) => b.id === targetAnchor.id)) {
          current[r][c].push({ ...srcBlock, w: current[r][c][0]?.w ?? srcBlock.w });
          const normalized = normalizeLayout(current, rebalance);
          commitMany(normalized, "Move block into column");
          return;
        }
      }
    }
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

  function linkedContainerForBlock(cfg: Record<string, string>): TrackrNode | null {
    const cid = Number(cfg.container_id || 0);
    if (cid > 0) {
      const n = nodesByIdMap().get(cid);
      return n && n.kind === "container" ? n : null;
    }
    return null;
  }

  function updateBlockViews(b: ContainerBlock, nextViews: SavedBaseView[], nextActiveId: string) {
    const fresh = props.allBlocks.find((x) => x.id === b.id) ?? b;
    const cfg = parseFlatDcf(fresh.config_dcf);
    const active = nextViews.find((v) => v.id === nextActiveId) ?? nextViews[0];
    cfg.views_json = JSON.stringify(nextViews);
    cfg.active_view = active.id;
    cfg.view = active.type;
    props.onCommitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) });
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

    const collectionTemplates = (): CollectionItemTemplate[] => {
      const blkId = liveBlock().id;
      const nodeTpls: CollectionItemTemplate[] = props.allNodes
        .filter((n) => collectionTemplateBlockId(n) === blkId)
        .map((n) => ({
          id: `node_${n.id}`,
          name: n.title,
          icon: typeof n.props.icon === "string" && n.props.icon.trim() ? n.props.icon.trim() : "¶",
          props: n.props,
          body_md: n.body_md,
          nodeId: n.id,
        }));
      const cfgTpls = parseCollectionTemplates(cfg());
      return [...nodeTpls, ...cfgTpls];
    };
    const defaultTplId = () => (cfg().default_template_id || "").trim();
    const defaultTpl = () => {
      const id = defaultTplId();
      return id ? (collectionTemplates().find((t) => t.id === id) ?? null) : null;
    };
    const openCreateModalForCollection = (
      extraInitialProps?: Record<string, PropValue>,
      opts?: { useDefaultTemplate?: boolean },
    ) => {
      const mergedInit: Record<string, PropValue> = {
        ...(extraInitialProps ?? {}),
        ...(!isContainerCollection() && colTag() ? { _collection: colTag() } : {}),
      };
      const tpls = isContainerCollection() ? undefined : collectionTemplates();
      return props.onCreateChild({
        kind: isContainerCollection()
          ? "container"
          : cfg().item_kind === "doc"
            ? "doc"
            : "item",
        parentId: liveBlock().container_id,
        parentLabel: cfg().title || undefined,
        model: isContainerCollection() ? undefined : cfg().model || undefined,
        collectionFields: isContainerCollection() ? undefined : localFieldSpecs(),
        extraFields: extraFields(),
        initialProps: Object.keys(mergedInit).length > 0 ? mergedInit : undefined,
        itemTemplates: tpls,
        defaultTemplateId: !isContainerCollection() ? defaultTplId() || undefined : undefined,
        startBlank: opts?.useDefaultTemplate === false,
        collectionBlockId: isContainerCollection() ? undefined : liveBlock().id,
      });
    };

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

  const slashInsertItems = (): {
    id: string;
    icon: string;
    label: string;
    desc: string;
    run: () => void;
  }[] => {
    const secId = slashTargetSectionId() ?? undefined;
    const base: {
      id: string;
      icon: string;
      label: string;
      desc: string;
      run: () => void;
    }[] = [
      {
        id: "collection",
        icon: "⊞",
        label: "Collection",
        desc: "Inline or own section — blank, template, or shared model",
        run: () => {
          ensureSectionExpanded(secId);
          props.onAddBlockKind("collection", secId);
        },
      },
      {
        id: "document",
        icon: "¶",
        label: "Document",
        desc: "Create & open a new document",
        run: () => {
          ensureSectionExpanded(secId);
          if (props.onQuickNewDoc) props.onQuickNewDoc(secId);
          else props.onAddBlockKind("doc", secId);
        },
      },
      {
        id: "container",
        icon: "▣",
        label: "Container",
        desc: "Nested container inside this one",
        run: () => {
          ensureSectionExpanded(secId);
          props.onAddBlockKind("container", secId);
        },
      },
      {
        id: "button",
        icon: "▷",
        label: "Button",
        desc: "1-click action, output, or automation button",
        run: () => {
          ensureSectionExpanded(secId);
          props.onAddBlockKind("button", secId);
        },
      },
      ...(props.onQuickNewCanvas
        ? [
            {
              id: "canvas",
              icon: "◇",
              label: "Canvas Diagram",
              desc: "Spatial whiteboard with cards & connectors",
              run: () => {
                ensureSectionExpanded(secId);
                props.onQuickNewCanvas?.(secId);
              },
            },
          ]
        : []),
    ];
    if (!secId) {
      base.splice(1, 0, {
        id: "section",
        icon: "▾",
        label: "Section",
        desc: "Collapsible section to group blocks",
        run: () => props.onQuickInsertBlock?.("section"),
      });
    }
    return base;
  };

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
