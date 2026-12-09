import { createMemo, createSignal, For, lazy, Loading, Show } from "solid-js";
import {
  encodeFlatDcf,
  getNodeByIdMap,
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  mergeCollectionForm,
  parseCollectionFields,
  parseCollectionTemplates,
  parseCsvStrings,
  parseFlatDcf,
  parseSavedViews,
  resolveCollectionNodes,
  type CollectionFieldSpec,
  type CollectionItemTemplate,
  type ContainerBlock,
  type ModelForm,
  type PropValue,
  type SavedBaseView,
  type TrackrNode,
} from "./api";
import { CollectionViews } from "./CollectionViews";
import { isCanvasPageNode } from "./canvasDiagram";
import { stripAllEmbedMarkers } from "./docEmbeds";
import { shallowArrayEqual } from "./reactive";
import { activeNodeDrag, clearNodeDrag, readDraggedNodeIds } from "./dragTransfer";
import { WikilinkText } from "./WikilinkText";
import { isCollectionPage, pageIcon, type PageView } from "./pageView";

const CanvasDiagramView = lazy(() => import("./CanvasDiagramView"), {
  export: "CanvasDiagramView",
});

export interface DocEmbeddedBlockProps {
  hostNode: TrackrNode;
  block: ContainerBlock;
  allBlocks: ContainerBlock[];
  allNodes: TrackrNode[];
  formsByModel: Record<string, ModelForm>;
  slotNum?: number;
  isSlotFocused?: boolean;
  onFocusSlot?: (slot: number) => void;
  onExitUp?: () => void;
  onExitDown?: () => void;
  onCommitBlock: (block: ContainerBlock) => void;
  onExpandBlock?: (block: ContainerBlock) => void;
  fullPage?: boolean;
  onEditBlock?: (block: ContainerBlock) => void;
  onMoveBlock?: (block: ContainerBlock) => void;
  onDeleteBlock?: (blockId: number) => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenWikilink: (targetTitle: string, inNewTab?: boolean) => void;
  onQuickCreate?: (opts: {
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
  onQuickPropChange: (node: TrackrNode, key: string, val: PropValue) => void;
  onUpdateNodeBody?: (node: TrackrNode, body: string) => void;
  onDeleteNode?: (node: TrackrNode) => void;
  onDuplicateNode?: (node: TrackrNode) => void;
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
  onFlattenNodeBlock?: (blockId: number, node: TrackrNode) => void;
  onRunButtonBlock?: (block: ContainerBlock) => void;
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
    initialView?: PageView;
  }) => void;
}

export function DocEmbeddedBlock(props: DocEmbeddedBlockProps) {
  return (
    <DocEmbeddedCollections
      hostNode={props.hostNode}
      blocks={[props.block]}
      allBlocks={props.allBlocks}
      allNodes={props.allNodes}
      formsByModel={props.formsByModel}
      slotOffset={props.slotNum}
      focusedSlot={props.isSlotFocused ? props.slotNum : -999}
      onFocusSlot={props.onFocusSlot}
      onExitBlockUp={() => props.onExitUp?.()}
      onExitBlockDown={() => props.onExitDown?.()}
      onCommitBlock={props.onCommitBlock}
      onExpandBlock={props.onExpandBlock}
      fullPage={props.fullPage}
      onEditBlock={props.onEditBlock}
      onMoveBlock={props.onMoveBlock}
      onDeleteBlock={props.onDeleteBlock}
      onOpenNode={props.onOpenNode}
      onOpenNodeNewTab={props.onOpenNodeNewTab}
      onOpenWikilink={props.onOpenWikilink}
      onQuickCreate={props.onQuickCreate}
      onQuickRename={props.onQuickRename}
      onQuickPropChange={props.onQuickPropChange}
      onUpdateNodeBody={props.onUpdateNodeBody}
      onDeleteNode={props.onDeleteNode}
      onDuplicateNode={props.onDuplicateNode}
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
      onFlattenNodeBlock={props.onFlattenNodeBlock}
      onRunButtonBlock={props.onRunButtonBlock}
      onOpenCreateModal={props.onOpenCreateModal}
    />
  );
}

export interface DocEmbeddedCollectionsProps {
  hostNode: TrackrNode;
  blocks: ContainerBlock[];
  allBlocks: ContainerBlock[];
  allNodes: TrackrNode[];
  formsByModel: Record<string, ModelForm>;
  slotOffset?: number;
  focusedSlot?: number;
  onFocusSlot?: (slot: number) => void;
  onExitBlockUp?: (blockIdx: number) => void;
  onExitBlockDown?: (blockIdx: number) => void;
  onCommitBlock: (block: ContainerBlock) => void;
  onExpandBlock?: (block: ContainerBlock) => void;
  fullPage?: boolean;
  onEditBlock?: (block: ContainerBlock) => void;
  onMoveBlock?: (block: ContainerBlock) => void;
  onDeleteBlock?: (blockId: number) => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenWikilink: (targetTitle: string, inNewTab?: boolean) => void;
  onQuickCreate?: (opts: {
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
  onQuickPropChange: (node: TrackrNode, key: string, val: PropValue) => void;
  onUpdateNodeBody?: (node: TrackrNode, body: string) => void;
  onDeleteNode?: (node: TrackrNode) => void;
  onDuplicateNode?: (node: TrackrNode) => void;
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
  onFlattenNodeBlock?: (blockId: number, node: TrackrNode) => void;
  onRunButtonBlock?: (block: ContainerBlock) => void;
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
    initialView?: PageView;
  }) => void;
}

export function DocEmbeddedCollections(props: DocEmbeddedCollectionsProps) {
  const [renamingBlockId, setRenamingBlockId] = createSignal<number | null>(null);
  const [renameDraft, setRenameDraft] = createSignal("");
  const [dropHoverBlockId, setDropHoverBlockId] = createSignal<number | null>(null);

  const nodesById = () => getNodeByIdMap(props.allNodes);

  const blockIds = createMemo(() => props.blocks.map((b) => b.id), {
    equals: shallowArrayEqual,
  });
  const blocksById = createMemo(() => {
    const m = new Map<number, ContainerBlock>();
    for (const b of props.blocks) m.set(b.id, b);
    return m;
  });

  return (
    <Show when={blockIds().length > 0}>
      <div class={props.fullPage ? "doc-embedded-collections doc-embedded-fullpage" : "doc-embedded-collections"}>
        <For each={blockIds()}>
          {(blockId, blockIdx) => {
            const initialBlock = blocksById().get(blockId)!;
            const block = () => blocksById().get(blockId) ?? initialBlock;
            const slotNum = () =>
              props.slotOffset !== undefined ? props.slotOffset + blockIdx() : undefined;
            const isSlotFocused = () =>
              slotNum() !== undefined && props.focusedSlot === slotNum();

            const cfg = createMemo(() => parseFlatDcf(block().config_dcf));

            // --- Embedded Container Block (links to an existing or child Container!) ---
            if (initialBlock.kind === "container") {
              const linkedContainer = createMemo(() => {
                const cid = Number(cfg().container_id || 0);
                return cid > 0 ? (nodesById().get(cid) ?? null) : null;
              });
              const containerTitle = () =>
                linkedContainer()?.title || cfg().title || "Container";
              const containerIcon = () => {
                const raw = linkedContainer()?.props.icon;
                if (typeof raw === "string" && raw.trim()) return raw.trim();
                return isCollectionPage(linkedContainer()) ? "⊞" : "▣";
              };
              const primaryDbBlock = createMemo(() => {
                const cont = linkedContainer();
                if (!cont) return null;
                return (
                  props.allBlocks.find(
                    (b) =>
                      b.container_id === cont.id &&
                      (b.kind === "collection" || b.kind === "hoist"),
                  ) ?? null
                );
              });
              const childNodes = createMemo(
                () => {
                  const cont = linkedContainer();
                  if (!cont) return [];
                  return props.allNodes.filter(
                    (n) =>
                      n.parent_id === cont.id &&
                      !isTrashedNode(n) &&
                      !isTemplateNode(n),
                  );
                },
                { equals: shallowArrayEqual },
              );
              const isInline = () => cfg().inline === "true";

              function toggleInline() {
                const nextCfg = { ...cfg(), inline: isInline() ? "false" : "true" };
                props.onCommitBlock({ ...block(), config_dcf: encodeFlatDcf(nextCfg) });
              }

              // Inline mode backed by the linked container's primary collection/database block
              const dbCfg = createMemo(() => {
                const db = primaryDbBlock();
                return db ? parseFlatDcf(db.config_dcf) : {};
              });
              const dbModelNames = createMemo(() =>
                parseCsvStrings(dbCfg().models || dbCfg().model),
              );
              const dbPrimaryModel = () => dbModelNames()[0] || "";
              const dbCustomFields = createMemo(() => parseCollectionFields(dbCfg()));
              const dbMergedForm = createMemo(() => {
                const base = dbPrimaryModel()
                  ? props.formsByModel[dbPrimaryModel()]
                  : undefined;
                return mergeCollectionForm(base, dbCustomFields(), dbCfg().extra_fields ?? "");
              });
              const dbItems = createMemo(
                () => {
                  const db = primaryDbBlock();
                  if (db) return resolveCollectionNodes(db, props.allNodes, props.allBlocks);
                  return childNodes();
                },
                { equals: shallowArrayEqual },
              );
              const dbSavedViews = createMemo(() => parseSavedViews(dbCfg()));
              const dbActiveViewId = () =>
                dbCfg().active_view || dbSavedViews()[0]?.id || "default";

              function saveDbViews(nextViews: SavedBaseView[], nextActiveId: string) {
                const db = primaryDbBlock();
                if (!db) return;
                const nextCfg = {
                  ...dbCfg(),
                  views_json: JSON.stringify(nextViews),
                  active_view: nextActiveId,
                };
                props.onCommitBlock({ ...db, config_dcf: encodeFlatDcf(nextCfg) });
              }

              return (
                <div
                  class={[
                    "doc-embedded-collection-card",
                    "doc-embedded-container-card",
                    isSlotFocused() ? "item-row-focused" : "",
                    dropHoverBlockId() === blockId ? "embed-drop-target" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  data-doc-block-id={blockId}
                  data-item-slot={slotNum()}
                  onDragOver={(e) => {
                    const nd = activeNodeDrag();
                    const cont = linkedContainer();
                    if (
                      !nd ||
                      nd.nodeIds.length === 0 ||
                      nd.sourceBlockId === blockId ||
                      !cont ||
                      !props.onDropNodesToContainer
                    ) {
                      return;
                    }
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                    if (dropHoverBlockId() !== blockId) setDropHoverBlockId(blockId);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      if (dropHoverBlockId() === blockId) setDropHoverBlockId(null);
                    }
                  }}
                  onDrop={(e) => {
                    const cont = linkedContainer();
                    const ids = readDraggedNodeIds(e);
                    if (
                      ids.length > 0 &&
                      cont &&
                      activeNodeDrag()?.sourceBlockId !== blockId &&
                      props.onDropNodesToContainer
                    ) {
                      e.preventDefault();
                      e.stopPropagation();
                      setDropHoverBlockId(null);
                      clearNodeDrag();
                      props.onDropNodesToContainer(ids, cont.id);
                    }
                  }}
                  onClick={() => {
                    const s = slotNum();
                    if (s !== undefined) props.onFocusSlot?.(s);
                  }}
                >
                  <Show
                    when={isInline() && linkedContainer()}
                    fallback={
                      <div class="doc-embedded-container-compact">
                        <button
                          type="button"
                          class="doc-embedded-container-main"
                          tabindex={0}
                          onKeyDown={(e) => {
                            if (e.key === "ArrowUp" || e.key === "k") {
                              e.preventDefault();
                              e.stopPropagation();
                              props.onExitBlockUp?.(blockIdx());
                            } else if (e.key === "ArrowDown" || e.key === "j") {
                              e.preventDefault();
                              e.stopPropagation();
                              props.onExitBlockDown?.(blockIdx());
                            } else if (e.key === " ") {
                              e.preventDefault();
                              e.stopPropagation();
                              toggleInline();
                            }
                          }}
                          onClick={(e) => {
                            const cont = linkedContainer();
                            if (!cont) return;
                            if ((e.metaKey || e.ctrlKey) && props.onOpenNodeNewTab) {
                              e.preventDefault();
                              props.onOpenNodeNewTab(cont);
                            } else {
                              props.onOpenNode(cont);
                            }
                          }}
                        >
                          <span class="doc-embedded-container-icon">{containerIcon()}</span>
                          <span class="doc-embedded-container-title">{containerTitle()}</span>
                          <span class="subtle-tag">
                            {dbItems().length} {dbItems().length === 1 ? "item" : "items"}
                          </span>
                        </button>
                        <div class="row" style="gap: 4px; flex-shrink: 0">
                          <Show when={linkedContainer()}>
                            <button
                              type="button"
                              class="ghost-tool"
                              title="Show container contents inline"
                              onClick={toggleInline}
                            >
                              ⊞ Inline
                            </button>
                            <button
                              type="button"
                              class="ghost-tool"
                              title={`Open "${containerTitle()}"`}
                              onClick={() => {
                                const cont = linkedContainer();
                                if (cont) props.onOpenNode(cont);
                              }}
                            >
                              ↗
                            </button>
                          </Show>
                          <Show when={props.onMoveBlock}>
                            <button
                              type="button"
                              class="ghost-tool"
                              title="Move embed to another parent"
                              onClick={() => props.onMoveBlock?.(block())}
                            >
                              ⇄
                            </button>
                          </Show>
                          <Show when={props.onDeleteBlock}>
                            <button
                              type="button"
                              class="ghost-tool danger"
                              title="Remove container embed from document"
                              onClick={() => props.onDeleteBlock?.(blockId)}
                            >
                              ×
                            </button>
                          </Show>
                        </div>
                      </div>
                    }
                  >
                    <CollectionViews
                      sourceBlockId={blockId}
                      exportName={dbCfg().title || linkedContainer()?.title || undefined}
                      keyboardActive={Boolean(props.fullPage)}
                      nodes={dbItems()}
                      allNodes={props.allNodes}
                      views={dbSavedViews()}
                      activeViewId={dbActiveViewId()}
                      onChangeViews={saveDbViews}
                      modelForm={dbMergedForm()}
                      sharedModelName={dbPrimaryModel() || undefined}
                      formsByModel={props.formsByModel}
                      addLabel={dbPrimaryModel() || "item"}
                      onExitUp={() => props.onExitBlockUp?.(blockIdx())}
                      onExitDown={() => props.onExitBlockDown?.(blockIdx())}
                      headerLeft={
                        <div class="row" style="gap: 6px; min-width: 0">
                          <span class="base-view-icon" style="opacity: 0.78">
                            {containerIcon()}
                          </span>
                          <button
                            type="button"
                            class="doc-col-title-btn"
                            title={`Open "${containerTitle()}"`}
                            onClick={() => {
                              const cont = linkedContainer();
                              if (cont) props.onOpenNode(cont);
                            }}
                          >
                            {containerTitle()}
                          </button>
                          <span class="subtle-tag">container</span>
                        </div>
                      }
                      headerRight={
                        <div class="row" style="gap: 4px">
                          <button
                            type="button"
                            class="ghost-tool"
                            title="Collapse to compact container card"
                            onClick={toggleInline}
                          >
                            ⊟
                          </button>
                          <Show when={linkedContainer()}>
                            <button
                              type="button"
                              class="ghost-tool"
                              title={`Open "${containerTitle()}" full page`}
                              onClick={() => {
                                const cont = linkedContainer();
                                if (cont) props.onOpenNode(cont);
                              }}
                            >
                              ↗
                            </button>
                          </Show>
                          <Show when={props.onMoveBlock}>
                            <button
                              type="button"
                              class="ghost-tool"
                              title="Move embed to another parent"
                              onClick={() => props.onMoveBlock?.(block())}
                            >
                              ⇄
                            </button>
                          </Show>
                          <Show when={props.onDeleteBlock}>
                            <button
                              type="button"
                              class="ghost-tool danger"
                              title="Remove container embed from document"
                              onClick={() => props.onDeleteBlock?.(blockId)}
                            >
                              ×
                            </button>
                          </Show>
                        </div>
                      }
                      onAddNew={
                        props.onOpenCreateModal && linkedContainer()
                          ? (initialProps) => {
                              const nextProps: Record<string, PropValue> = {
                                ...(initialProps ?? {}),
                              };
                              const tag = (dbCfg().collection_tag || "").trim();
                              if (tag && dbCfg().scope !== "global") {
                                nextProps._collection = tag;
                              }
                              props.onOpenCreateModal!({
                                parentId: linkedContainer()!.id,
                                parentLabel: containerTitle(),
                                defaultKind: "item",
                                collectionModel: dbPrimaryModel() || undefined,
                                collectionFields: dbCustomFields(),
                                extraFields: parseCsvStrings(dbCfg().extra_fields),
                                initialProps: nextProps,
                              });
                            }
                          : undefined
                      }
                      onQuickCreate={
                        props.onQuickCreate && linkedContainer()
                          ? (itemTitle, initialProps, extra) => {
                              const nextProps: Record<string, PropValue> = {
                                ...(initialProps ?? {}),
                              };
                              const tag = (dbCfg().collection_tag || "").trim();
                              if (tag && dbCfg().scope !== "global") {
                                nextProps._collection = tag;
                              }
                              const models = [...new Set([...dbModelNames(), ...(extra?.models ?? [])])];
                              return props.onQuickCreate!({
                                title: itemTitle,
                                kind: "item",
                                parentId: linkedContainer()!.id,
                                model: dbPrimaryModel() || undefined,
                                models: models.length > 0 ? models : undefined,
                                body_md: extra?.body_md,
                                props: nextProps,
                              });
                            }
                          : undefined
                      }
                      onQuickRename={props.onQuickRename}
                      onQuickPropChange={props.onQuickPropChange}
                      onDeleteNode={props.onDeleteNode}
                      onDuplicateNode={props.onDuplicateNode}
                      onOpenNode={props.onOpenNode}
                      onOpenNodeNewTab={props.onOpenNodeNewTab}
                      onOpenWikilink={props.onOpenWikilink}
                      onSaveFieldSpec={
                        props.onUpsertCollectionField && primaryDbBlock()
                          ? (spec, prevName, choiceRenames) =>
                              props.onUpsertCollectionField!(
                                primaryDbBlock()!,
                                spec,
                                prevName,
                                choiceRenames,
                              )
                          : undefined
                      }
                      onRenameProperty={
                        props.onRenameExtraField && primaryDbBlock()
                          ? (oldName, newName) =>
                              props.onRenameExtraField!(primaryDbBlock()!, oldName, newName)
                          : undefined
                      }
                      onDeleteProperty={
                        props.onDeleteExtraField && primaryDbBlock()
                          ? (fieldName) =>
                              props.onDeleteExtraField!(primaryDbBlock()!, fieldName)
                          : undefined
                      }
                    />
                  </Show>
                </div>
              );
            }

            // --- Collapsible Section Block (inline inside any Node/Page!) ---
            if (initialBlock.kind === "section") {
              const secTitle = () => cfg().title || "Section";
              const secBody = () => cfg().body || "";
              const isCollapsed = () => cfg().collapsed === "true";
              const [editingSec, setEditingSec] = createSignal(false);
              const [secDraft, setSecDraft] = createSignal("");
              const [secTitleDraft, setSecTitleDraft] = createSignal<string | null>(null);

              function toggleSec() {
                props.onCommitBlock({
                  ...block(),
                  config_dcf: encodeFlatDcf({
                    ...cfg(),
                    collapsed: isCollapsed() ? "false" : "true",
                  }),
                });
              }

              function commitSecTitle() {
                const d = secTitleDraft();
                setSecTitleDraft(null);
                if (d === null) return;
                const clean = d.trim() || "Section";
                if (clean !== secTitle()) {
                  props.onCommitBlock({
                    ...block(),
                    config_dcf: encodeFlatDcf({ ...cfg(), title: clean }),
                  });
                }
              }

              function commitSecBody() {
                if (!editingSec()) return;
                const next = secDraft();
                setEditingSec(false);
                if (next !== secBody()) {
                  props.onCommitBlock({
                    ...block(),
                    config_dcf: encodeFlatDcf({ ...cfg(), body: next }),
                  });
                }
              }

              return (
                <div
                  class={[
                    "doc-embedded-collection-card",
                    "doc-embedded-section-card",
                    isCollapsed() ? "is-collapsed" : "",
                    isSlotFocused() ? "item-row-focused" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  data-doc-block-id={blockId}
                  data-item-slot={slotNum()}
                  onClick={() => {
                    const s = slotNum();
                    if (s !== undefined) props.onFocusSlot?.(s);
                  }}
                >
                  <div class="doc-embedded-section-head">
                    <button
                      type="button"
                      class="doc-col-fold-btn"
                      title={isCollapsed() ? "Expand section" : "Collapse section"}
                      onClick={toggleSec}
                      onKeyDown={(e) => {
                        if (e.key === "ArrowUp" || e.key === "k") {
                          e.preventDefault();
                          e.stopPropagation();
                          props.onExitBlockUp?.(blockIdx());
                        } else if (e.key === "ArrowDown" || e.key === "j") {
                          e.preventDefault();
                          e.stopPropagation();
                          props.onExitBlockDown?.(blockIdx());
                        } else if (e.key === " ") {
                          e.preventDefault();
                          e.stopPropagation();
                          toggleSec();
                        }
                      }}
                    >
                      {isCollapsed() ? "▸" : "▾"}
                    </button>
                    <input
                      class="doc-embedded-section-title"
                      value={secTitleDraft() !== null ? secTitleDraft()! : secTitle()}
                      onInput={(e) => setSecTitleDraft(e.currentTarget.value)}
                      onBlur={commitSecTitle}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === "Escape") {
                          e.preventDefault();
                          commitSecTitle();
                          e.currentTarget.blur();
                        }
                      }}
                    />
                    <div class="row" style="gap: 4px; flex-shrink: 0">
                      <button
                        type="button"
                        class="ghost-tool"
                        title={editingSec() ? "Done editing" : "Edit section notes"}
                        onClick={() => {
                          if (editingSec()) {
                            commitSecBody();
                          } else {
                            if (isCollapsed()) toggleSec();
                            setSecDraft(secBody());
                            setEditingSec(true);
                          }
                        }}
                      >
                        {editingSec() ? "✓ Done" : "✎"}
                      </button>
                      <Show when={props.onDeleteBlock}>
                        <button
                          type="button"
                          class="ghost-tool danger"
                          title="Delete section"
                          onClick={() => props.onDeleteBlock?.(blockId)}
                        >
                          ×
                        </button>
                      </Show>
                    </div>
                  </div>
                  <Show when={!isCollapsed()}>
                    <div class="doc-embedded-section-body">
                      <Show
                        when={editingSec()}
                        fallback={
                          <div
                            class="doc-embedded-node-md"
                            style="cursor: text"
                            onDblClick={() => {
                              setSecDraft(secBody());
                              setEditingSec(true);
                            }}
                          >
                            <Show
                              when={secBody().trim().length > 0}
                              fallback={
                                <div
                                  class="muted"
                                  style="font-size: 12.5px"
                                  onClick={() => {
                                    setSecDraft("");
                                    setEditingSec(true);
                                  }}
                                >
                                  Click to add section notes…
                                </div>
                              }
                            >
                              <For each={secBody().split(/\r?\n/)}>
                                {(line) => (
                                  <div class="doc-embedded-md-line">
                                    <WikilinkText
                                      text={line}
                                      allNodes={props.allNodes}
                                      onOpenWikilink={props.onOpenWikilink}
                                    />
                                  </div>
                                )}
                              </For>
                            </Show>
                          </div>
                        }
                      >
                        <textarea
                          class="doc-embedded-node-editor"
                          value={secDraft()}
                          rows={Math.max(3, Math.min(18, secDraft().split("\n").length + 1))}
                          ref={(el) => queueMicrotask(() => el.focus())}
                          onInput={(e) => setSecDraft(e.currentTarget.value)}
                          onBlur={commitSecBody}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.preventDefault();
                              commitSecBody();
                            }
                          }}
                        />
                      </Show>
                    </div>
                  </Show>
                </div>
              );
            }

            // --- Side-by-Side Columns Block (2–4 multi-column layout inside any Node/Page!) ---
            if (initialBlock.kind === "columns") {
              const parseCols = (): { title: string; body: string }[] => {
                try {
                  const arr = JSON.parse(cfg().cols_json || "[]");
                  if (Array.isArray(arr) && arr.length > 0) {
                    return arr.map((c: Record<string, unknown>, idx: number) => ({
                      title: typeof c?.title === "string" ? c.title : `Column ${idx + 1}`,
                      body: typeof c?.body === "string" ? c.body : "",
                    }));
                  }
                } catch {
                  // fallback
                }
                return [
                  { title: "Column 1", body: "" },
                  { title: "Column 2", body: "" },
                ];
              };
              const cols = createMemo(parseCols);
              const [editingColIdx, setEditingColIdx] = createSignal<number | null>(null);
              const [colBodyDraft, setColBodyDraft] = createSignal("");

              function saveCols(next: { title: string; body: string }[]) {
                props.onCommitBlock({
                  ...block(),
                  config_dcf: encodeFlatDcf({ ...cfg(), cols_json: JSON.stringify(next) }),
                });
              }

              function commitColBody(idx: number) {
                if (editingColIdx() !== idx) return;
                const next = cols().map((c, i) => (i === idx ? { ...c, body: colBodyDraft() } : c));
                setEditingColIdx(null);
                saveCols(next);
              }

              return (
                <div
                  class={[
                    "doc-embedded-collection-card",
                    "doc-embedded-columns-card",
                    isSlotFocused() ? "item-row-focused" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  data-doc-block-id={blockId}
                  data-item-slot={slotNum()}
                  onClick={() => {
                    const s = slotNum();
                    if (s !== undefined) props.onFocusSlot?.(s);
                  }}
                >
                  <div class="doc-embedded-columns-bar">
                    <span class="muted" style="font-size: 11px">
                      ◫ {cols().length} columns
                    </span>
                    <div class="row" style="gap: 4px">
                      <Show when={cols().length < 4}>
                        <button
                          type="button"
                          class="ghost-tool"
                          title="Add column"
                          onClick={() =>
                            saveCols([
                              ...cols(),
                              { title: `Column ${cols().length + 1}`, body: "" },
                            ])
                          }
                        >
                          + Col
                        </button>
                      </Show>
                      <Show when={cols().length > 2}>
                        <button
                          type="button"
                          class="ghost-tool"
                          title="Remove last column"
                          onClick={() => saveCols(cols().slice(0, -1))}
                        >
                          − Col
                        </button>
                      </Show>
                      <Show when={props.onDeleteBlock}>
                        <button
                          type="button"
                          class="ghost-tool danger"
                          title="Remove columns block"
                          onClick={() => props.onDeleteBlock?.(blockId)}
                        >
                          ×
                        </button>
                      </Show>
                    </div>
                  </div>
                  <div
                    class="doc-embedded-columns-grid"
                    style={{ "grid-template-columns": `repeat(${cols().length}, minmax(0, 1fr))` }}
                  >
                    <For each={cols()}>
                      {(col, idx) => (
                        <div class="doc-embedded-col-pane">
                          <input
                            class="doc-embedded-col-title"
                            value={col.title}
                            onBlur={(e) => {
                              const clean = e.currentTarget.value.trim() || `Column ${idx() + 1}`;
                              if (clean !== col.title) {
                                saveCols(
                                  cols().map((c, i) => (i === idx() ? { ...c, title: clean } : c)),
                                );
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") e.currentTarget.blur();
                            }}
                          />
                          <Show
                            when={editingColIdx() === idx()}
                            fallback={
                              <div
                                class="doc-embedded-node-md"
                                style="min-height: 44px; cursor: text"
                                onClick={() => {
                                  setColBodyDraft(col.body);
                                  setEditingColIdx(idx());
                                }}
                              >
                                <Show
                                  when={col.body.trim().length > 0}
                                  fallback={
                                    <span class="muted" style="font-size: 12px">
                                      Click to write…
                                    </span>
                                  }
                                >
                                  <For each={col.body.split(/\r?\n/)}>
                                    {(line) => (
                                      <div class="doc-embedded-md-line">
                                        <WikilinkText
                                          text={line}
                                          allNodes={props.allNodes}
                                          onOpenWikilink={props.onOpenWikilink}
                                        />
                                      </div>
                                    )}
                                  </For>
                                </Show>
                              </div>
                            }
                          >
                            <textarea
                              class="doc-embedded-node-editor"
                              value={colBodyDraft()}
                              rows={Math.max(4, colBodyDraft().split("\n").length + 1)}
                              ref={(el) => queueMicrotask(() => el.focus())}
                              onInput={(e) => setColBodyDraft(e.currentTarget.value)}
                              onBlur={() => commitColBody(idx())}
                              onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                  e.preventDefault();
                                  commitColBody(idx());
                                }
                              }}
                            />
                          </Show>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              );
            }

            // --- Inline Action / Automation Button Block (`button`) ---
            if (initialBlock.kind === "button") {
              const [flashed, setFlashed] = createSignal(false);
              const action = () => cfg().action || "create";
              const label = () => cfg().label || "Action Button";
              const glyph = () =>
                action() === "automation"
                  ? "▷"
                  : action() === "report" || action() === "output"
                    ? "↓"
                    : action() === "daily"
                      ? "◷"
                      : action() === "integration"
                        ? "⇄"
                        : action() === "open"
                          ? "↗"
                          : "+";
              return (
                <div class="doc-embedded-button-row">
                  <button
                    type="button"
                    class={flashed() ? "notion-inline-btn flashed" : "notion-inline-btn"}
                    onClick={() => {
                      setFlashed(true);
                      setTimeout(() => setFlashed(false), 800);
                      props.onRunButtonBlock?.(block());
                    }}
                  >
                    <span>{flashed() ? "✓" : glyph()}</span>
                    <span>{label()}</span>
                  </button>
                  <div class="doc-embedded-button-tools">
                    <Show when={props.onEditBlock}>
                      <button
                        type="button"
                        class="icon-btn xs"
                        title="Configure button action"
                        onClick={() => props.onEditBlock?.(block())}
                      >
                        ✎
                      </button>
                    </Show>
                    <Show when={props.onDeleteBlock}>
                      <button
                        type="button"
                        class="icon-btn xs danger"
                        title="Remove button"
                        onClick={() => props.onDeleteBlock?.(block().id)}
                      >
                        ×
                      </button>
                    </Show>
                  </div>
                </div>
              );
            }

            // --- Unified Embedded Node / Page / Diagram Block (`embed`, legacy `node` & `doc`) ---
            if (
              initialBlock.kind === "embed" ||
              initialBlock.kind === "node" ||
              initialBlock.kind === "doc"
            ) {
              const linkedNode = createMemo(() => {
                const nid = Number(cfg().node_id || cfg().container_id || 0);
                return nid > 0 ? (nodesById().get(nid) ?? null) : null;
              });
              const nodeTitle = () => linkedNode()?.title || cfg().title || "Embedded item";
              const isDiagram = () => isCanvasPageNode(linkedNode());
              const nodeIcon = () => {
                const raw = linkedNode()?.props.icon;
                if (typeof raw === "string" && raw.trim()) return raw.trim();
                if (isDiagram()) return "❖";
                return pageIcon(linkedNode());
              };
              const displayMode = (): "compact" | "card" | "seamless" => {
                const raw = cfg().display;
                if (raw === "compact" || raw === "card" || raw === "seamless") return raw;
                return cfg().inline === "false" ? "compact" : "card";
              };
              const isInline = () => displayMode() !== "compact";
              const isSeamless = () => displayMode() === "seamless";

              function setDisplayMode(mode: "compact" | "card" | "seamless") {
                const nextCfg = {
                  ...cfg(),
                  display: mode,
                  inline: mode === "compact" ? "false" : "true",
                };
                props.onCommitBlock({ ...block(), config_dcf: encodeFlatDcf(nextCfg) });
              }

              function toggleInline() {
                setDisplayMode(isInline() ? "compact" : "card");
              }

              const [editingBody, setEditingBody] = createSignal(false);
              const [bodyEditDraft, setBodyEditDraft] = createSignal("");

              function startInlineEdit() {
                const n = linkedNode();
                if (!n || isDiagram()) return;
                setBodyEditDraft(n.body_md || "");
                setEditingBody(true);
                if (displayMode() === "compact") setDisplayMode("seamless");
              }

              function commitInlineEdit() {
                const n = linkedNode();
                if (n && editingBody()) {
                  const next = bodyEditDraft();
                  if (next !== (n.body_md || "")) {
                    props.onUpdateNodeBody?.(n, next);
                  }
                }
                setEditingBody(false);
              }

              const visibleProps = createMemo(() => {
                const n = linkedNode();
                if (!n?.props) return [];
                const out: [string, string][] = [];
                for (const [k, v] of Object.entries(n.props)) {
                  if (isInternalPropKey(k) || v === null || v === undefined || v === "") {
                    continue;
                  }
                  out.push([k, String(v)]);
                  if (out.length >= 6) break;
                }
                return out;
              });

              const previewLines = createMemo(() => {
                const n = linkedNode();
                if (!n || isDiagram()) return [];
                const clean = stripAllEmbedMarkers(n.body_md || "").trim();
                if (!clean) return [];
                return clean.split(/\r?\n/);
              });

              const nestedBlocksCount = createMemo(() => {
                const n = linkedNode();
                if (!n) return 0;
                return props.allBlocks.filter(
                  (b) =>
                    b.container_id === n.id &&
                    (b.kind === "collection" || b.kind === "hoist" || b.kind === "container" || b.kind === "node"),
                ).length;
              });

              const wordCount = createMemo(() => {
                const n = linkedNode();
                if (!n || isDiagram()) return 0;
                const clean = stripAllEmbedMarkers(n.body_md || "").trim();
                return clean ? clean.split(/\s+/).length : 0;
              });

              return (
                <div
                  class={[
                    "doc-embedded-collection-card",
                    "doc-embedded-node-card",
                    !isInline() ? "is-page-link" : "",
                    isSeamless() ? "is-seamless" : "",
                    isSlotFocused() ? "item-row-focused" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  data-doc-block-id={blockId}
                  data-item-slot={slotNum()}
                  onClick={() => {
                    const s = slotNum();
                    if (s !== undefined) props.onFocusSlot?.(s);
                  }}
                >
                  <Show
                    when={isInline() && linkedNode()}
                    fallback={
                      <div class="doc-embedded-node-page-row">
                        <button
                          type="button"
                          class="doc-embedded-container-main"
                          tabindex={0}
                          title={`Open "${nodeTitle()}" as full page (⌘-click for new tab · Space for inline)`}
                          onKeyDown={(e) => {
                            if (e.key === "ArrowUp" || e.key === "k") {
                              e.preventDefault();
                              e.stopPropagation();
                              props.onExitBlockUp?.(blockIdx());
                            } else if (e.key === "ArrowDown" || e.key === "j") {
                              e.preventDefault();
                              e.stopPropagation();
                              props.onExitBlockDown?.(blockIdx());
                            } else if (e.key === " ") {
                              e.preventDefault();
                              e.stopPropagation();
                              toggleInline();
                            }
                          }}
                          onClick={(e) => {
                            const target = linkedNode();
                            if (!target) return;
                            if ((e.metaKey || e.ctrlKey) && props.onOpenNodeNewTab) {
                              e.preventDefault();
                              props.onOpenNodeNewTab(target);
                            } else {
                              props.onOpenNode(target);
                            }
                          }}
                          onAuxClick={(e) => {
                            if (e.button === 1 && props.onOpenNodeNewTab) {
                              const target = linkedNode();
                              if (target) {
                                e.preventDefault();
                                props.onOpenNodeNewTab(target);
                              }
                            }
                          }}
                        >
                          <span class="doc-embedded-container-icon">{nodeIcon()}</span>
                          <span class="doc-embedded-container-title">{nodeTitle()}</span>
                          <Show when={linkedNode()} fallback={<span class="subtle-tag">missing</span>}>
                            <Show
                              when={!isDiagram() && wordCount() > 0}
                              fallback={
                                <span class="subtle-tag">
                                  {isDiagram() ? "diagram" : linkedNode()?.kind}
                                </span>
                              }
                            >
                              <span class="muted" style="font-size: 11.5px; flex-shrink: 0">
                                {wordCount()} {wordCount() === 1 ? "word" : "words"}
                              </span>
                            </Show>
                          </Show>
                        </button>
                        <div class="row doc-embedded-node-actions" style="gap: 4px; flex-shrink: 0">
                          <Show when={linkedNode()}>
                            <Show when={!isDiagram()}>
                              <button
                                type="button"
                                class="ghost-tool"
                                title="Show seamlessly inline in this document"
                                onClick={() => setDisplayMode("seamless")}
                              >
                                ¶ Inline
                              </button>
                            </Show>
                            <button
                              type="button"
                              class="ghost-tool"
                              title="Show as embedded card"
                              onClick={() => setDisplayMode("card")}
                            >
                              ⊞ Card
                            </button>
                            <Show when={!isDiagram() && props.onFlattenNodeBlock}>
                              <button
                                type="button"
                                class="ghost-tool"
                                title="Merge this note's text directly into the document"
                                onClick={() => {
                                  const target = linkedNode();
                                  if (target) props.onFlattenNodeBlock?.(blockId, target);
                                }}
                              >
                                ↙ Merge
                              </button>
                            </Show>
                            <button
                              type="button"
                              class="ghost-tool"
                              title={
                                props.onOpenNodeNewTab
                                  ? `Open "${nodeTitle()}" in new tab`
                                  : `Open "${nodeTitle()}" full page`
                              }
                              onClick={() => {
                                const target = linkedNode();
                                if (!target) return;
                                if (props.onOpenNodeNewTab) props.onOpenNodeNewTab(target);
                                else props.onOpenNode(target);
                              }}
                            >
                              ↗
                            </button>
                          </Show>
                          <Show when={props.onMoveBlock}>
                            <button
                              type="button"
                              class="ghost-tool"
                              title="Move embed to another parent"
                              onClick={() => props.onMoveBlock?.(block())}
                            >
                              ⇄
                            </button>
                          </Show>
                          <Show when={props.onDeleteBlock}>
                            <button
                              type="button"
                              class="ghost-tool danger"
                              title="Remove embed from page"
                              onClick={() => props.onDeleteBlock?.(blockId)}
                            >
                              ×
                            </button>
                          </Show>
                        </div>
                      </div>
                    }
                  >
                    <div class="doc-embedded-node-inline">
                      <div class="doc-embedded-node-head">
                        <button
                          type="button"
                          class="doc-embedded-container-main"
                          tabindex={0}
                          onKeyDown={(e) => {
                            if (e.key === "ArrowUp" || e.key === "k") {
                              e.preventDefault();
                              e.stopPropagation();
                              props.onExitBlockUp?.(blockIdx());
                            } else if (e.key === "ArrowDown" || e.key === "j") {
                              e.preventDefault();
                              e.stopPropagation();
                              props.onExitBlockDown?.(blockIdx());
                            } else if (e.key === " ") {
                              e.preventDefault();
                              e.stopPropagation();
                              toggleInline();
                            }
                          }}
                          onClick={(e) => {
                            const target = linkedNode();
                            if (!target) return;
                            if ((e.metaKey || e.ctrlKey) && props.onOpenNodeNewTab) {
                              e.preventDefault();
                              props.onOpenNodeNewTab(target);
                            } else {
                              props.onOpenNode(target);
                            }
                          }}
                        >
                          <span class="doc-embedded-container-icon">{nodeIcon()}</span>
                          <span class="doc-embedded-container-title">{nodeTitle()}</span>
                          <span class="subtle-tag">
                            {isDiagram()
                              ? "diagram"
                              : typeof linkedNode()?.props.type === "string" &&
                                  linkedNode()!.props.type
                                ? String(linkedNode()!.props.type)
                                : linkedNode()?.kind}
                          </span>
                        </button>
                        <div class="row doc-embedded-node-actions" style="gap: 4px; flex-shrink: 0">
                          <Show when={!isDiagram() && props.onUpdateNodeBody}>
                            <button
                              type="button"
                              class={editingBody() ? "ghost-tool active" : "ghost-tool"}
                              title={editingBody() ? "Done editing" : "Edit note inline"}
                              onClick={() => {
                                if (editingBody()) commitInlineEdit();
                                else startInlineEdit();
                              }}
                            >
                              {editingBody() ? "✓ Done" : "✎ Edit"}
                            </button>
                          </Show>
                          <Show when={!isDiagram()}>
                            <button
                              type="button"
                              class={isSeamless() ? "ghost-tool active" : "ghost-tool"}
                              title={
                                isSeamless()
                                  ? "Show inside card frame"
                                  : "Blend seamlessly inline with document"
                              }
                              onClick={() => setDisplayMode(isSeamless() ? "card" : "seamless")}
                            >
                              {isSeamless() ? "⊞ Card" : "¶ Inline"}
                            </button>
                          </Show>
                          <Show when={!isDiagram() && props.onFlattenNodeBlock}>
                            <button
                              type="button"
                              class="ghost-tool"
                              title="Merge this note's Markdown text directly into the document"
                              onClick={() => {
                                const target = linkedNode();
                                if (target) props.onFlattenNodeBlock?.(blockId, target);
                              }}
                            >
                              ↙ Merge into doc
                            </button>
                          </Show>
                          <button
                            type="button"
                            class="ghost-tool"
                            title="Turn into separate clickable page link"
                            onClick={() => setDisplayMode("compact")}
                          >
                            ⊟ As page
                          </button>
                          <button
                            type="button"
                            class="ghost-tool"
                            title={`Open "${nodeTitle()}" full page (⌘-click for new tab)`}
                            onClick={(e) => {
                              const target = linkedNode();
                              if (!target) return;
                              if ((e.metaKey || e.ctrlKey) && props.onOpenNodeNewTab) {
                                props.onOpenNodeNewTab(target);
                              } else {
                                props.onOpenNode(target);
                              }
                            }}
                          >
                            ⤢
                          </button>
                          <Show when={props.onMoveBlock}>
                            <button
                              type="button"
                              class="ghost-tool"
                              title="Move embed to another parent"
                              onClick={() => props.onMoveBlock?.(block())}
                            >
                              ⇄
                            </button>
                          </Show>
                          <Show when={props.onDeleteBlock}>
                            <button
                              type="button"
                              class="ghost-tool danger"
                              title="Remove embed from page"
                              onClick={() => props.onDeleteBlock?.(blockId)}
                            >
                              ×
                            </button>
                          </Show>
                        </div>
                      </div>

                      <Show
                        when={isDiagram()}
                        fallback={
                          <div class="doc-embedded-node-body">
                            <Show when={visibleProps().length > 0}>
                              <div class="doc-embedded-node-props">
                                <For each={visibleProps()}>
                                  {([k, v]) => (
                                    <span class="doc-embedded-prop-chip">
                                      <span class="doc-embedded-prop-key">{k}</span>
                                      <span class="doc-embedded-prop-val">
                                        <WikilinkText
                                          text={v}
                                          allNodes={props.allNodes}
                                          onOpenWikilink={props.onOpenWikilink}
                                        />
                                      </span>
                                    </span>
                                  )}
                                </For>
                              </div>
                            </Show>
                            <Show
                              when={editingBody()}
                              fallback={
                                <Show
                                  when={previewLines().length > 0}
                                  fallback={
                                    <Show when={visibleProps().length === 0 && nestedBlocksCount() === 0}>
                                      <div
                                        class="muted"
                                        style="font-size: 12.5px; cursor: text"
                                        onClick={startInlineEdit}
                                      >
                                        Empty note — click to write inline
                                      </div>
                                    </Show>
                                  }
                                >
                                  <div
                                    class="doc-embedded-node-md"
                                    onDblClick={() => {
                                      if (props.onUpdateNodeBody) startInlineEdit();
                                    }}
                                  >
                                    <For each={previewLines()}>
                                      {(line) => {
                                        const trimmed = line.trim();
                                        if (!trimmed) return <div class="doc-embedded-md-gap" />;
                                        const h = line.match(/^(#{1,4})\s+(.*)$/);
                                        if (h) {
                                          return (
                                            <div class={`doc-embedded-md-h doc-embedded-md-h${h[1].length}`}>
                                              <WikilinkText
                                                text={h[2]}
                                                allNodes={props.allNodes}
                                                onOpenWikilink={props.onOpenWikilink}
                                              />
                                            </div>
                                          );
                                        }
                                        const taskM = line.match(/^([ \t]*)[-*]\s+\[([ xX])\]\s+(.*)$/);
                                        if (taskM) {
                                          const indent =
                                            taskM[1].replace(/\t/g, "  ").length * 8;
                                          const done = taskM[2].toLowerCase() === "x";
                                          return (
                                            <div
                                              class={
                                                done
                                                  ? "doc-embedded-md-bullet done"
                                                  : "doc-embedded-md-bullet"
                                              }
                                              style={{ "padding-left": `${indent}px` }}
                                            >
                                              <span class="doc-embedded-md-dot">
                                                {done ? "☑" : "☐"}
                                              </span>
                                              <span>
                                                <WikilinkText
                                                  text={taskM[3]}
                                                  allNodes={props.allNodes}
                                                  onOpenWikilink={props.onOpenWikilink}
                                                />
                                              </span>
                                            </div>
                                          );
                                        }
                                        const bulletM = line.match(/^([ \t]*)[-*]\s+(.*)$/);
                                        if (bulletM) {
                                          const indent =
                                            bulletM[1].replace(/\t/g, "  ").length * 8;
                                          return (
                                            <div
                                              class="doc-embedded-md-bullet"
                                              style={{ "padding-left": `${indent}px` }}
                                            >
                                              <span class="doc-embedded-md-dot">•</span>
                                              <span>
                                                <WikilinkText
                                                  text={bulletM[2]}
                                                  allNodes={props.allNodes}
                                                  onOpenWikilink={props.onOpenWikilink}
                                                />
                                              </span>
                                            </div>
                                          );
                                        }
                                        return (
                                          <div class="doc-embedded-md-line">
                                            <WikilinkText
                                              text={line}
                                              allNodes={props.allNodes}
                                              onOpenWikilink={props.onOpenWikilink}
                                            />
                                          </div>
                                        );
                                      }}
                                    </For>
                                  </div>
                                </Show>
                              }
                            >
                              <textarea
                                class="doc-embedded-node-editor"
                                value={bodyEditDraft()}
                                rows={Math.max(6, Math.min(28, bodyEditDraft().split("\n").length + 1))}
                                ref={(el) => queueMicrotask(() => el.focus())}
                                onInput={(e) => setBodyEditDraft(e.currentTarget.value)}
                                onBlur={commitInlineEdit}
                                onKeyDown={(e) => {
                                  if (e.key === "Escape") {
                                    e.preventDefault();
                                    commitInlineEdit();
                                  } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
                                    e.preventDefault();
                                    commitInlineEdit();
                                  }
                                }}
                              />
                            </Show>
                            <Show when={nestedBlocksCount() > 0}>
                              <div class="doc-embedded-node-footer">
                                <button
                                  type="button"
                                  class="ghost-tool"
                                  onClick={() => {
                                    const target = linkedNode();
                                    if (target) props.onOpenNode(target);
                                  }}
                                >
                                  ⊞ {nestedBlocksCount()}{" "}
                                  {nestedBlocksCount() === 1 ? "embedded block" : "embedded blocks"} inside · Open ↗
                                </button>
                              </div>
                            </Show>
                          </div>
                        }
                      >
                        <div class="doc-embedded-diagram-wrap">
                          <Loading fallback={<div class="muted" style="padding: 16px">Loading diagram…</div>}>
                            <CanvasDiagramView
                              nodeId={linkedNode()!.id}
                              title={linkedNode()!.title}
                              bodyMd={linkedNode()!.body_md}
                              allNodes={props.allNodes}
                              onSaveBody={(next) => {
                                const target = linkedNode();
                                if (target) props.onUpdateNodeBody?.(target, next);
                              }}
                              onOpenNode={(target, inNewTab) => {
                                if (inNewTab && props.onOpenNodeNewTab) props.onOpenNodeNewTab(target);
                                else props.onOpenNode(target);
                              }}
                              onOpenWikilink={props.onOpenWikilink}
                            />
                          </Loading>
                        </div>
                      </Show>
                    </div>
                  </Show>
                </div>
              );
            }

            // --- Embedded Collection / Hoist Block ---
            const modelNames = createMemo(() => parseCsvStrings(cfg().models || cfg().model));
            const primaryModel = () => modelNames()[0] || "";
            const isLinkedModel = () => Boolean(primaryModel());
            const collectionTag = () => (cfg().collection_tag || "").trim();
            const title = () => cfg().title || primaryModel() || "Collection";

            const customFields = createMemo(() => parseCollectionFields(cfg()));
            const mergedForm = createMemo(() => {
              const base = primaryModel() ? props.formsByModel[primaryModel()] : undefined;
              return mergeCollectionForm(base, customFields(), cfg().extra_fields ?? "");
            });

            const items = createMemo(
              () => resolveCollectionNodes(block(), props.allNodes, props.allBlocks),
              { equals: shallowArrayEqual },
            );

            const savedViews = createMemo(() => parseSavedViews(cfg()));
            const activeViewId = () => cfg().active_view || savedViews()[0]?.id || "default";
            const isCollapsed = () => !props.fullPage && cfg().collapsed === "true";

            function toggleCollapsed() {
              const nextCfg = { ...cfg(), collapsed: isCollapsed() ? "false" : "true" };
              props.onCommitBlock({ ...block(), config_dcf: encodeFlatDcf(nextCfg) });
            }

            const collectionTemplates = createMemo<CollectionItemTemplate[]>(() => {
              if (isCollapsed()) return [];
              const cfgTpls = parseCollectionTemplates(cfg());
              const nodeTpls: CollectionItemTemplate[] = props.allNodes
                .filter(
                  (n) =>
                    !isTrashedNode(n) &&
                    Number(n.props._collection_template) === blockId,
                )
                .map((n) => ({
                  id: `node_${n.id}`,
                  nodeId: n.id,
                  name: n.title || "Template",
                  icon: typeof n.props.icon === "string" ? n.props.icon : undefined,
                  props: n.props,
                  body_md: n.body_md,
                  view: n.view_mode,
                }));
              return [...nodeTpls, ...cfgTpls];
            });
            const defaultTplId = () => cfg().default_template_id || undefined;

            function saveViews(nextViews: SavedBaseView[], nextActiveId: string) {
              const nextCfg = {
                ...cfg(),
                views_json: JSON.stringify(nextViews),
                active_view: nextActiveId,
              };
              props.onCommitBlock({ ...block(), config_dcf: encodeFlatDcf(nextCfg) });
            }

            function commitTitle(nextTitle: string) {
              setRenamingBlockId(null);
              const clean = nextTitle.trim();
              if (!clean || clean === title()) return;
              const nextCfg = { ...cfg(), title: clean };
              props.onCommitBlock({ ...block(), config_dcf: encodeFlatDcf(nextCfg) });
            }

            return (
              <div
                class={[
                  "doc-embedded-collection-card",
                  isCollapsed() ? "is-collapsed" : "",
                  isSlotFocused() ? "item-row-focused" : "",
                  dropHoverBlockId() === blockId ? "embed-drop-target" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                data-doc-block-id={blockId}
                data-item-slot={slotNum()}
                onDragOver={(e) => {
                  const nd = activeNodeDrag();
                  if (
                    !nd ||
                    nd.nodeIds.length === 0 ||
                    nd.sourceBlockId === blockId ||
                    !props.onDropNodesToCollectionBlock
                  ) {
                    return;
                  }
                  e.preventDefault();
                  e.stopPropagation();
                  if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                  if (dropHoverBlockId() !== blockId) setDropHoverBlockId(blockId);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    if (dropHoverBlockId() === blockId) setDropHoverBlockId(null);
                  }
                }}
                onDrop={(e) => {
                  const ids = readDraggedNodeIds(e);
                  if (
                    ids.length > 0 &&
                    activeNodeDrag()?.sourceBlockId !== blockId &&
                    props.onDropNodesToCollectionBlock
                  ) {
                    e.preventDefault();
                    e.stopPropagation();
                    setDropHoverBlockId(null);
                    clearNodeDrag();
                    props.onDropNodesToCollectionBlock(ids, block());
                  }
                }}
                onClick={() => {
                  const s = slotNum();
                  if (s !== undefined) props.onFocusSlot?.(s);
                }}
              >
                <Show
                  when={!isCollapsed()}
                  fallback={
                    <div class="doc-embedded-collapsed-bar">
                      <button
                        type="button"
                        class="doc-embedded-collapsed-main"
                        title={`Expand "${title()}"`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCollapsed();
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "ArrowUp" || e.key === "k") {
                            e.preventDefault();
                            e.stopPropagation();
                            props.onExitBlockUp?.(blockIdx());
                          } else if (e.key === "ArrowDown" || e.key === "j") {
                            e.preventDefault();
                            e.stopPropagation();
                            props.onExitBlockDown?.(blockIdx());
                          }
                        }}
                      >
                        <span class="doc-col-fold-caret">▸</span>
                        <span class="base-view-icon" style="opacity: 0.78">
                          {isLinkedModel() ? "❖" : "⊞"}
                        </span>
                        <span class="doc-embedded-container-title">{title()}</span>
                        <span class="muted" style="font-size: 11.5px; flex-shrink: 0">
                          · {items().length} {items().length === 1 ? "item" : "items"}
                        </span>
                        <Show when={cfg().scope === "global" && primaryModel()}>
                          <span class="subtle-tag">linked</span>
                        </Show>
                      </button>
                      <div class="row" style="gap: 4px; flex-shrink: 0">
                        <Show when={props.onExpandBlock}>
                          <button
                            type="button"
                            class="ghost-tool"
                            title="Expand collection to full page"
                            onClick={(e) => {
                              e.stopPropagation();
                              props.onExpandBlock?.(block());
                            }}
                          >
                            ⤢
                          </button>
                        </Show>
                        <Show when={props.onMoveBlock}>
                          <button
                            type="button"
                            class="ghost-tool"
                            title="Move collection to another container or document"
                            onClick={(e) => {
                              e.stopPropagation();
                              props.onMoveBlock?.(block());
                            }}
                          >
                            ⇄
                          </button>
                        </Show>
                        <Show when={props.onEditBlock}>
                          <button
                            type="button"
                            class="ghost-tool"
                            title="Collection settings & data source"
                            onClick={(e) => {
                              e.stopPropagation();
                              props.onEditBlock?.(block());
                            }}
                          >
                            ≡
                          </button>
                        </Show>
                        <Show when={props.onDeleteBlock}>
                          <button
                            type="button"
                            class="ghost-tool danger"
                            title="Remove collection from document"
                            onClick={(e) => {
                              e.stopPropagation();
                              props.onDeleteBlock?.(blockId);
                            }}
                          >
                            ×
                          </button>
                        </Show>
                      </div>
                    </div>
                  }
                >
                  <CollectionViews
                    sourceBlockId={blockId}
                    exportName={title()}
                    keyboardActive={Boolean(props.fullPage)}
                    nodes={items()}
                    allNodes={props.allNodes}
                    views={savedViews()}
                    activeViewId={activeViewId()}
                    onChangeViews={saveViews}
                    modelForm={mergedForm()}
                    sharedModelName={primaryModel() || undefined}
                    formsByModel={props.formsByModel}
                    showContainerColumn={cfg().scope === "global" || block().kind === "hoist"}
                    addLabel={primaryModel() || "item"}
                    onExitUp={() => props.onExitBlockUp?.(blockIdx())}
                    onExitDown={() => props.onExitBlockDown?.(blockIdx())}
                    headerLeft={
                      <div class="row" style="gap: 6px; min-width: 0">
                        <Show when={!props.fullPage}>
                          <button
                            type="button"
                            class="ghost-tool doc-col-fold-btn"
                            title={`Collapse "${title()}"`}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleCollapsed();
                            }}
                          >
                            ▾
                          </button>
                        </Show>
                        <span class="base-view-icon" style="opacity: 0.7">
                          {isLinkedModel() ? "❖" : "⊞"}
                        </span>
                      <Show
                        when={renamingBlockId() === blockId}
                        fallback={
                          <button
                            type="button"
                            class="doc-col-title-btn"
                            title="Click to rename collection"
                            onClick={() => {
                              setRenameDraft(title());
                              setRenamingBlockId(blockId);
                            }}
                          >
                            {title()}
                          </button>
                        }
                      >
                        <input
                          class="input compact"
                          style="width: 180px; font-weight: 600"
                          ref={(el) =>
                            queueMicrotask(() => {
                              el.focus();
                              el.select();
                            })
                          }
                          value={renameDraft()}
                          onInput={(e) => setRenameDraft(e.currentTarget.value)}
                          onBlur={(e) => commitTitle(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              commitTitle(e.currentTarget.value);
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              setRenamingBlockId(null);
                            }
                          }}
                        />
                      </Show>
                      <Show when={cfg().scope === "global" && primaryModel()}>
                        <span class="subtle-tag">linked</span>
                      </Show>
                    </div>
                  }
                  headerRight={
                    <div class="row" style="gap: 4px">
                      <Show when={props.onExpandBlock && !props.fullPage}>
                        <button
                          type="button"
                          class="ghost-tool"
                          title="Expand collection to full page"
                          onClick={() => props.onExpandBlock?.(block())}
                        >
                          ⤢
                        </button>
                      </Show>
                      <Show when={props.onMoveBlock}>
                        <button
                          type="button"
                          class="ghost-tool"
                          title="Move collection to another container or document"
                          onClick={() => props.onMoveBlock?.(block())}
                        >
                          ⇄
                        </button>
                      </Show>
                      <Show when={props.onEditBlock}>
                        <button
                          type="button"
                          class="ghost-tool"
                          title="Collection settings & data source"
                          onClick={() => props.onEditBlock?.(block())}
                        >
                          ≡
                        </button>
                      </Show>
                      <Show when={props.onDeleteBlock}>
                        <button
                          type="button"
                          class="ghost-tool danger"
                          title="Remove collection from document"
                          onClick={() => props.onDeleteBlock?.(blockId)}
                        >
                          ×
                        </button>
                      </Show>
                    </div>
                  }
                  onAddNew={
                    props.onOpenCreateModal
                      ? (initialProps) => {
                          const nextProps: Record<string, PropValue> = {
                            ...(initialProps ?? {}),
                          };
                          const tag = collectionTag();
                          if (tag && cfg().scope !== "global") {
                            nextProps._collection = tag;
                          }
                          props.onOpenCreateModal!({
                            parentId: props.hostNode.id,
                            parentLabel: title(),
                            defaultKind: "item",
                            collectionModel: primaryModel() || undefined,
                            collectionFields: customFields(),
                            extraFields: parseCsvStrings(cfg().extra_fields),
                            initialProps: nextProps,
                            itemTemplates: collectionTemplates(),
                            defaultTemplateId: defaultTplId(),
                            collectionBlockId: block().id,
                          });
                        }
                      : undefined
                  }
                  onAddBlankNew={
                    props.onOpenCreateModal
                      ? () => {
                          const nextProps: Record<string, PropValue> = {};
                          const tag = collectionTag();
                          if (tag && cfg().scope !== "global") {
                            nextProps._collection = tag;
                          }
                          props.onOpenCreateModal!({
                            parentId: props.hostNode.id,
                            parentLabel: title(),
                            defaultKind: "item",
                            collectionModel: primaryModel() || undefined,
                            collectionFields: customFields(),
                            extraFields: parseCsvStrings(cfg().extra_fields),
                            initialProps: nextProps,
                            itemTemplates: collectionTemplates(),
                            defaultTemplateId: defaultTplId(),
                            startBlank: true,
                            collectionBlockId: block().id,
                          });
                        }
                      : undefined
                  }
                  onAddWithView={
                    props.onOpenCreateModal
                      ? (view) => {
                          const nextProps: Record<string, PropValue> = {};
                          const tag = collectionTag();
                          if (tag && cfg().scope !== "global") {
                            nextProps._collection = tag;
                          }
                          props.onOpenCreateModal!({
                            parentId: props.hostNode.id,
                            parentLabel: title(),
                            defaultKind: "item",
                            collectionModel: primaryModel() || undefined,
                            collectionFields: customFields(),
                            extraFields: parseCsvStrings(cfg().extra_fields),
                            initialProps: nextProps,
                            itemTemplates: collectionTemplates(),
                            defaultTemplateId: defaultTplId(),
                            startBlank: true,
                            collectionBlockId: block().id,
                            initialView: view,
                          });
                        }
                      : undefined
                  }
                  onQuickCreate={
                    props.onQuickCreate
                      ? (itemTitle, initialProps, extra) => {
                          const defId = defaultTplId();
                          const def = defId
                            ? collectionTemplates().find((t) => t.id === defId) ?? null
                            : null;
                          const liveDefNode =
                            def?.nodeId
                              ? props.allNodes.find((n) => n.id === def.nodeId)
                              : undefined;
                          const rawDefProps: Record<string, PropValue> = def
                            ? { ...(liveDefNode ? liveDefNode.props : (def.props ?? {})) }
                            : {};
                          delete rawDefProps._collection_template;
                          delete rawDefProps._page_template;
                          delete rawDefProps._collection;
                          const defModels =
                            liveDefNode && liveDefNode.models.length > 0
                              ? liveDefNode.models
                              : undefined;
                          const defBody = def
                            ? liveDefNode
                              ? liveDefNode.body_md
                              : def.body_md
                            : undefined;
                          const nextProps: Record<string, PropValue> = {
                            ...(def?.icon && !rawDefProps.icon ? { icon: def.icon } : {}),
                            ...rawDefProps,
                            ...(initialProps ?? {}),
                          };
                          const tag = collectionTag();
                          if (tag && cfg().scope !== "global") {
                            nextProps._collection = tag;
                          }
                          // An imported note brings its own body and models instead of the template's.
                          const models = [...new Set([...(defModels ?? modelNames()), ...(extra?.models ?? [])])];
                          return props.onQuickCreate!({
                            title: def?.titlePrefix ? `${def.titlePrefix}${itemTitle}` : itemTitle,
                            kind: "item",
                            parentId: props.hostNode.id,
                            model: primaryModel() || undefined,
                            models: models.length > 0 ? models : undefined,
                            body_md: extra?.body_md ?? defBody,
                            templateNodeId: extra?.body_md !== undefined ? undefined : liveDefNode?.id,
                            props: nextProps,
                          });
                        }
                      : undefined
                  }
                  onQuickRename={props.onQuickRename}
                  onQuickPropChange={props.onQuickPropChange}
                  onDeleteNode={props.onDeleteNode}
                  onDuplicateNode={props.onDuplicateNode}
                  onOpenNode={props.onOpenNode}
                  onOpenNodeNewTab={props.onOpenNodeNewTab}
                  onOpenWikilink={props.onOpenWikilink}
                  onSaveFieldSpec={
                    props.onUpsertCollectionField
                      ? (spec, prevName, choiceRenames) =>
                          props.onUpsertCollectionField!(block(), spec, prevName, choiceRenames)
                      : undefined
                  }
                  onRenameProperty={
                    props.onRenameExtraField
                      ? (oldName, newName) => props.onRenameExtraField!(block(), oldName, newName)
                      : undefined
                  }
                  onDeleteProperty={
                    props.onDeleteExtraField
                      ? (fieldName) => props.onDeleteExtraField!(block(), fieldName)
                      : undefined
                  }
                  itemTemplates={collectionTemplates()}
                  defaultTemplateId={defaultTplId()}
                  onSetDefaultTemplate={(nextId) => {
                    const nextCfg = { ...cfg(), default_template_id: nextId ?? "" };
                    props.onCommitBlock({ ...block(), config_dcf: encodeFlatDcf(nextCfg) });
                  }}
                  onCreateFromTemplate={
                    props.onCreateItemFromTemplate
                      ? (tpl) => props.onCreateItemFromTemplate?.(block(), tpl)
                      : undefined
                  }
                  onNewTemplate={
                    props.onNewCollectionTemplate
                      ? () => props.onNewCollectionTemplate?.(block())
                      : undefined
                  }
                  onEditTemplate={
                    props.onEditCollectionTemplate
                      ? (tpl) => props.onEditCollectionTemplate?.(block(), tpl)
                      : undefined
                  }
                  onDeleteTemplate={
                    props.onDeleteCollectionTemplate
                      ? (tpl) => props.onDeleteCollectionTemplate?.(block(), tpl)
                      : undefined
                  }
                  onSaveTemplates={
                    props.onSaveCollectionTemplates
                      ? (tpls) => props.onSaveCollectionTemplates?.(block(), tpls)
                      : undefined
                  }
                  />
                </Show>
              </div>
            );
          }}
        </For>
      </div>
    </Show>
  );
}
