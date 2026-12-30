import { createMemo, lazy, Loading, Show, type Accessor } from "solid-js";
import {
  encodeFlatDcf,
  mergeCollectionForm,
  parseCollectionFields,
  parseCsvIds,
  parseCsvStrings,
  parseFlatDcf,
  parseSavedViews,
  resolveCollectionNodes,
  resolveCollectionSources,
  resolveDefaultProps,
  type BaseViewStyle,
  type PageTemplate,
  type PageBlock,
  type PropValue,
  type TrackrNode,
} from "../api";
const CollectionViews = lazy(() => import("../CollectionViews"), { export: "CollectionViews" });
import type { BlockSurfaceProps } from "./blockSurface";
import type { OpenDisplayMode } from "../NodePageView";
import { shallowArrayEqual } from "../reactive";
import type { CollectionBlockActions } from "./collectionBlocks";
import { type PageView } from "../pageView";
import type { PageKeyActions } from "../pageKeys";
import { IconGripVertical, IconLock } from "../Icons";
import {
  canEdit,
  collectionCanCreate,
  collectionCanEditNode,
  currentUser,
  formatCollectionPermsSummary,
  resolveCollectionPerms,
} from "../app/access";
import { parseRowActionIds, resolveContextRowAutomations, resolveRowActionAutomations } from "../collection/rowActions";
import { encodeCollectionLabels, parseCollectionLabels } from "../collection/collectionLabels";

// Renders a collection block's body on any page: the CollectionViews
// with its header, actions and create/paste/template wiring, or the collapsed
// bar. Used for inline collections, inline database containers, the
// full-page database and the expanded block view.
export function createCollectionBaseRenderer(deps: CollectionBaseDeps) {
  const {
    props,
    cfgOf,
    resolvedCollectionNodesMap,
    isFullPageDb,
    openBlockMenuAt,
    openBlockMenuFromButton,
    beginBlockPointerDrag,
    collections,
    blockExit,
    pageKeys,
  } = deps;
  const {
    collectionTemplatesFor,
    openCreateFormForCollection,
    toggleBlockCollapsed,
    linkedPageForBlock,
    updateBlockViews,
    pasteIntoCollectionBlock,
  } = collections;

  function renderCollectionBase(
    initialBlock: PageBlock,
    expanded: boolean,
    hostBlock?: PageBlock,
  ) {
    const liveBlock = createMemo(
      () => props.allBlocks.find((x) => x.id === initialBlock.id) ?? initialBlock,
    );
    const menuTarget = createMemo(() =>
      hostBlock
        ? (props.allBlocks.find((x) => x.id === hostBlock.id) ?? hostBlock)
        : liveBlock(),
    );
    const structNodes = () => props.structuralNodes ?? props.allNodes;
    const cfg = () => cfgOf(liveBlock());
    const resolvedPerms = createMemo(() =>
      resolveCollectionPerms(cfg(), liveBlock().container_id, structNodes()),
    );
    const colPerms = () => resolvedPerms().perms;
    const canCreateHere = () => liveBlock().kind === "collection" && collectionCanCreate(colPerms());
    const canEditAnyHere = () => collectionCanEditNode(colPerms());
    const permBadgeLabel = () => {
      const res = resolvedPerms();
      if (res.source === "default") return "";
      const summary = formatCollectionPermsSummary(res.perms);
      if (summary === "Editors & owners") return "";
      return summary;
    };
    const defaultOwnerProps = (): Record<string, PropValue> => {
      const field = colPerms().ownerField;
      const username = currentUser()?.username?.trim() ?? "";
      if (!field || !username) return {};
      return { [field]: username };
    };
    const rowActionIds = createMemo(() => parseRowActionIds(cfg()));
    const rowActions = createMemo(() =>
      resolveRowActionAutomations(rowActionIds(), props.automations ?? [], undefined, structNodes()),
    );
    const contextRowActions = createMemo(() =>
      resolveContextRowAutomations(rowActionIds(), props.automations ?? [], undefined, structNodes()),
    );
    const collectionLabels = createMemo(() => parseCollectionLabels(cfg()));
    const fallbackType: BaseViewStyle = "table";

    const viewOwnerBlock = () => (hostBlock ? menuTarget() : liveBlock());
    const viewOwnerCfg = () => cfgOf(viewOwnerBlock());

    const views = createMemo(() => {
      if (hostBlock) {
        const hostCfg = viewOwnerCfg();
        if (hostCfg.views_json) {
          return parseSavedViews(hostCfg, fallbackType);
        }
      }
      return parseSavedViews(cfg(), fallbackType);
    });
    const activeViewId = () => {
      if (hostBlock) {
        const hostCfg = viewOwnerCfg();
        if (hostCfg.active_view && views().some((v) => v.id === hostCfg.active_view)) {
          return hostCfg.active_view;
        }
        if (hostCfg.views_json) return views()[0].id;
      }
      return cfg().active_view || views()[0].id;
    };
    const extraFields = createMemo(() => parseCsvStrings(cfg().extra_fields));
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
    const isMultiSource = () =>
      linkedCols().length > 1 ||
      explicitConts().length > 1 ||
      cfg().scope === "global" ||
      cfg().scope === "subtree";
    const sourceCollectionNames = createMemo(() =>
      isMultiSource() ? resolveCollectionSources(liveBlock(), structNodes(), props.allBlocks) : undefined,
    );

    const badgeText = () => {
      if (linkedCols().length > 0) return `${linkedCols().length} linked`;
      if (explicitConts().length > 0) return `${explicitConts().length} pages`;
      if (modelNames().length > 1) return modelNames().join(" + ");
      if (primaryModel()) return primaryModel();
      if (cfg().scope === "subtree") return "subtree";
      if (cfg().scope === "global") return "global";
      return "";
    };

    const mergedForm = createMemo(() =>
      mergeCollectionForm(
        primaryModel() ? props.formsByModel[primaryModel()] : undefined,
        localFieldSpecs(),
        cfg().title || "Collection",
      ),
    );

    const collectionTemplates = (): PageTemplate[] => collectionTemplatesFor(liveBlock());
    const defaultTplId = () => (cfg().default_template_id || "").trim();
    const defaultTpl = () => {
      const id = defaultTplId();
      return id ? (collectionTemplates().find((t) => t.id === id) ?? null) : null;
    };
    const openCreateModalForCollection = (
      extraInitialProps?: Record<string, PropValue>,
      opts?: { useDefaultTemplate?: boolean; view?: PageView },
    ) =>
      openCreateFormForCollection(
        liveBlock(),
        { ...defaultOwnerProps(), ...(extraInitialProps ?? {}) },
        opts,
      );

    const canCollapse = () => !expanded && !isFullPageDb();
    const isCollapsed = () => canCollapse() && cfgOf(menuTarget()).collapsed === "true";
    const colDisplayTitle = () =>
      cfg().title || liveBlock().kind;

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
            <div class="block-actions">
              <button
                type="button"
                class="icon-btn"
                title="Open full-page view (⌘-click for new tab)"
                onClick={(e) => {
                  e.stopPropagation();
                  const newTab = e.metaKey || e.ctrlKey;
                  if (hostBlock) {
                    const target = linkedPageForBlock(cfgOf(menuTarget()));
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
      <Loading fallback={<div class="collection-loading muted" style="padding: 16px; font-size: 13px">Loading view…</div>}>
      <CollectionViews
        sourceBlockId={liveBlock().id}
        exportName={colDisplayTitle()}
        nodes={nodes()}
        allNodes={props.allNodes}
        allBlocks={props.allBlocks}
        onQuickCreateInSourceCollection={
          props.onQuickCreate
            ? (targetBlockId, title) => {
                const srcBlk = props.allBlocks.find(
                  (b) => b.id === targetBlockId && b.kind === "collection",
                );
                if (!srcBlk) return Promise.resolve();
                const srcCfg = parseFlatDcf(srcBlk.config_dcf);
                const srcModel = srcCfg.model || undefined;
                const srcTag = (srcCfg.collection_tag || "").trim();
                return props.onQuickCreate({
                  title,
                  parentId: srcBlk.container_id,
                  model: srcModel,
                  props: srcTag ? { _collection: srcTag } : {},
                });
              }
            : undefined
        }
        onCreateSourceCollection={props.onCreateSourceCollection}
        onSurfaceCollection={props.onSurfaceCollection}
        onDiscardUnusedBackingList={props.onDiscardUnusedBackingList}
        views={views()}
        hostNode={props.page}
        activeViewId={activeViewId()}
        onChangeViews={(nextViews, nextActiveId) =>
          updateBlockViews(viewOwnerBlock(), nextViews, nextActiveId)
        }
        modelForm={mergedForm()}
        sharedModelName={primaryModel() ? primaryModel() : undefined}
        availableModels={Object.keys(props.formsByModel)}
        formsByModel={props.formsByModel}
        extraColumns={extraFields()}
        showPageColumn={isMultiSource()}
        showCollectionColumn={isMultiSource()}
        collectionNameByNodeId={sourceCollectionNames()}
        headerLeft={
          !expanded ? (
            <span class="block-title collection-block-title">
              <Show when={props.editMode && !isFullPageDb()}>
                <span
                  class="block-inline-grip"
                  title="Drag collection to reorder or drop beside another block for columns"
                  onClick={(e) => e.stopPropagation()}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onPointerDown={(e) => beginBlockPointerDrag(menuTarget().id, e)}
                >
                  <IconGripVertical size={13} />
                </span>
              </Show>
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
              <Show when={permBadgeLabel()}>
                <span class="subtle-tag" style="display: inline-flex; align-items: center; gap: 4px" title="Collection write permissions enforced by server">
                  <IconLock size={11} /> {permBadgeLabel()}
                </span>
              </Show>
              <Show when={badgeText()}>
                <Show
                  when={primaryModel() && props.onEditModel}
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
                      const target = linkedPageForBlock(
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
                      const target = linkedPageForBlock(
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
                        const target = linkedPageForBlock(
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
        addLabel={cfg().model ? cfg().model : "Page"}
        onAddNew={
          canCreateHere()
            ? (extraInitialProps) => {
                openCreateModalForCollection(extraInitialProps, { useDefaultTemplate: true });
              }
            : undefined
        }
        onAddBlankNew={
          canCreateHere()
            ? () => openCreateModalForCollection(undefined, { useDefaultTemplate: false })
            : undefined
        }
        onAddWithView={
          canCreateHere()
            ? (view) => openCreateModalForCollection(undefined, { useDefaultTemplate: false, view })
            : undefined
        }
        onQuickCreate={
          canCreateHere()
            ? (title, initialProps, extra) => {
                const def = defaultTpl();
                // The collection's default template makes the row through the one
                // template path; an imported note brings its own body and models.
                if (def && extra?.body_md === undefined && extra?.parentId === undefined && props.onCreateItemFromTemplate) {
                  return props
                    .onCreateItemFromTemplate(
                      liveBlock(),
                      def,
                      { ...defaultOwnerProps(), ...(initialProps ?? {}) },
                      {
                        title: def.titlePrefix ? `${def.titlePrefix}${title}` : title,
                        open: false,
                      },
                    )
                    .then(() => undefined);
                }
                const model = cfg().model || undefined;
                return props.onQuickCreate({
                  title,
                  parentId: extra?.parentId ?? liveBlock().container_id,
                  model,
                  models: extra?.models?.length ? [...new Set([...(model ? [model] : []), ...extra.models])] : undefined,
                  body_md: extra?.body_md,
                  props: {
                    ...resolveDefaultProps(mergedForm()),
                    ...defaultOwnerProps(),
                    ...(colTag() ? { _collection: colTag() } : {}),
                    ...(initialProps ?? {}),
                  },
                });
              }
            : undefined
        }
        onQuickRename={
          canEditAnyHere()
            ? (node, title) => {
                if (!collectionCanEditNode(colPerms(), node)) return;
                props.onQuickRename?.(node, title);
              }
            : undefined
        }
        onDeleteNode={
          canEditAnyHere()
            ? (node) => {
                if (!collectionCanEditNode(colPerms(), node)) return;
                props.onDeleteNode?.(node);
              }
            : undefined
        }
        onAddProperty={(fieldName) => {
          if (primaryModel() && props.onEditModel) {
            props.onEditModel(primaryModel(), true);
          } else if (fieldName && props.onAddExtraField) {
            props.onAddExtraField(liveBlock(), fieldName);
          }
        }}
        onSaveFieldSpec={
          props.onUpsertCollectionField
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
        onOpenNode={(n, rowOrder) => {
          const openMode: OpenDisplayMode =
            cfg().open_in === "side" || cfg().open_in === "full"
              ? (cfg().open_in as OpenDisplayMode)
              : "center";
          if (props.onOpenCollectionNode) {
            props.onOpenCollectionNode(n, liveBlock(), openMode, rowOrder);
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
          const nextWidth = nextCfg.item_width === "full" ? "standard" : "full";
          nextCfg.item_width = nextWidth;
          props.onCommitBlock({ ...fresh, config_dcf: encodeFlatDcf(nextCfg) });
          if (isFullPageDb() && props.page) {
            props.onQuickPropChange?.(props.page, "full_width", nextWidth === "full" ? true : "");
          }
        }}
        onOpenNodeNewTab={props.onOpenNodeNewTab}
        onOpenWikilink={props.onOpenWikilink}
        onHydrateNode={props.onHydrateNode}
        onDuplicateNode={
          canCreateHere() ? props.onDuplicateNode : undefined
        }
        onCopyNodes={props.onCopyNodes}
        onPasteNodes={
          canCreateHere() && props.onPasteNodes
            ? (overrideProps) => pasteIntoCollectionBlock(liveBlock(), overrideProps)
            : undefined
        }
        copiedItemCount={props.copiedItemCount}
        onMoveNode={props.onMoveNode}
        onBatchMoveNodes={
          canEditAnyHere() && props.onBatchMoveNodes
            ? (nodes, targetCid) => {
                const editable = nodes.filter((n) => collectionCanEditNode(colPerms(), n));
                if (editable.length > 0) props.onBatchMoveNodes?.(editable, targetCid);
              }
            : undefined
        }
        onBulkDeleteNodes={
          canEditAnyHere() && props.onBulkDeleteNodes
            ? (nodes) => {
                const editable = nodes.filter((n) => collectionCanEditNode(colPerms(), n));
                if (editable.length > 0) props.onBulkDeleteNodes?.(editable);
              }
            : undefined
        }
        itemTemplates={collectionTemplates()}
        defaultTemplateId={defaultTplId()}
        onSetDefaultTemplate={
          liveBlock().kind === "collection"
            ? (nextId) => {
                const fresh = liveBlock();
                const nextCfg = parseFlatDcf(fresh.config_dcf);
                nextCfg.default_template_id = nextId ?? "";
                props.onCommitBlock({ ...fresh, config_dcf: encodeFlatDcf(nextCfg) });
              }
            : undefined
        }
        onCreateFromTemplate={
          canCreateHere() &&
          props.onCreateItemFromTemplate
            ? (tpl) => void props.onCreateItemFromTemplate?.(liveBlock(), tpl, defaultOwnerProps())
            : undefined
        }
        onNewTemplate={
          liveBlock().kind === "collection" &&
          props.onNewCollectionTemplate
            ? () => props.onNewCollectionTemplate?.(liveBlock())
            : undefined
        }
        onEditTemplate={
          liveBlock().kind === "collection" &&
          props.onEditCollectionTemplate
            ? (tpl) => props.onEditCollectionTemplate?.(tpl)
            : undefined
        }
        onDeleteTemplate={
          liveBlock().kind === "collection" &&
          props.onDeleteCollectionTemplate
            ? (tpl) => props.onDeleteCollectionTemplate?.(liveBlock(), tpl)
            : undefined
        }
        onQuickPropChange={
          canEditAnyHere()
            ? (node, key, val) => {
                if (!collectionCanEditNode(colPerms(), node)) return;
                props.onQuickPropChange?.(node, key, val);
              }
            : undefined
        }
        onBatchUpdateProps={
          canEditAnyHere() && props.onBatchUpdateProps
            ? (updates, label) => {
                const editable = updates.filter((u) => collectionCanEditNode(colPerms(), u.node));
                if (editable.length > 0) props.onBatchUpdateProps?.(editable, label);
              }
            : undefined
        }
        onUpdateBody={
          canEditAnyHere()
            ? (node, body) => {
                if (!collectionCanEditNode(colPerms(), node)) return;
                props.onUpdateBody(node, body, "typed");
              }
            : undefined
        }
        onUploadFile={props.onUploadFile}
        blobBaseUrl={props.blobBaseUrl}
        keyboardActive={(expanded || isFullPageDb()) && props.paneActive !== false}
        pageKeys={isFullPageDb() && !expanded ? pageKeys : undefined}
        onExitUp={expanded ? undefined : blockExit(menuTarget().id, -1)}
        onExitDown={expanded || isFullPageDb() ? undefined : blockExit(menuTarget().id, 1)}
        onExpandCollection={
          !expanded && !isFullPageDb() ? () => props.onExpandBlock(liveBlock().id) : undefined
        }
        onOpenCollectionNewTab={
          props.onOpenBlockNewTab ? () => props.onOpenBlockNewTab?.(liveBlock()) : undefined
        }
        rowActions={rowActions()}
        contextRowActions={contextRowActions()}
        onRunRowAction={
          props.onRunRowAutomation
            ? (a, node) => props.onRunRowAutomation?.(a.id, node.id)
            : undefined
        }
        onRunRowActionBulk={
          props.onRunRowAutomationBulk
            ? (a, items) => props.onRunRowAutomationBulk?.(a.id, items.map((n) => n.id))
            : undefined
        }
        collectionLabels={collectionLabels()}
        onChangeCollectionLabels={
          canEdit()
            ? (nextLabels) => {
                const live = liveBlock();
                const next = { ...parseFlatDcf(live.config_dcf) };
                const encoded = encodeCollectionLabels(nextLabels);
                if (encoded) next.labels_json = encoded;
                else delete next.labels_json;
                props.onCommitBlock({ ...live, config_dcf: encodeFlatDcf(next) });
              }
            : undefined
        }
        onPromoteToModel={
          canEdit() && !primaryModel() && props.onPromoteCollectionToModel
            ? (modelName, localCols) =>
                props.onPromoteCollectionToModel?.(liveBlock(), modelName, {
                  fields: mergedForm()?.fields,
                  extraCols: localCols,
                })
            : undefined
        }
      />
      </Loading>
      </Show>
    );
  }

  return { renderCollectionBase };
}

interface CollectionBaseDeps {
  props: BlockSurfaceProps;
  cfgOf: (b: PageBlock) => Record<string, string>;
  resolvedCollectionNodesMap: Accessor<Map<number, TrackrNode[]>>;
  isFullPageDb: () => boolean;
  openBlockMenuAt: (block: PageBlock, left: number, top: number) => void;
  openBlockMenuFromButton: (block: PageBlock, ev: MouseEvent) => void;
  beginBlockDrag: (blockId: number, e: DragEvent) => void;
  beginBlockPointerDrag: (blockId: number, e: PointerEvent, label?: string) => void;
  endBlockDrag: () => void;
  collections: CollectionBlockActions;
  /**
   * Where j past a collection's last row (dir 1) or k past its first (dir -1) goes on
   * the canvas. Undefined when nothing is there, so the row keeps focus.
   */
  blockExit: (blockId: number, dir: 1 | -1) => (() => void) | undefined;
  /** The host page's keys, for a collection that is the page's whole body. */
  pageKeys?: () => PageKeyActions;
}
