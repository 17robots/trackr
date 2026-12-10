import { createMemo, Show, type Accessor } from "solid-js";
import {
  encodeFlatDcf,
  mergeCollectionForm,
  parseCollectionFields,
  parseCsvIds,
  parseCsvStrings,
  parseFlatDcf,
  parseSavedViews,
  resolveCollectionNodes,
  resolveDefaultProps,
  type BaseViewStyle,
  type CollectionItemTemplate,
  type ContainerBlock,
  type PropValue,
  type TrackrNode,
} from "../api";
import { CollectionViews } from "../CollectionViews";
import type { GridCanvasProps } from "../GridCanvas";
import { parseCsvList } from "../gridLayout";
import type { OpenDisplayMode } from "../NodePageView";
import { shallowArrayEqual } from "../reactive";
import type { CollectionBlockActions } from "./collectionBlocks";
import { type PageView } from "../pageView";
import type { PageKeyActions } from "../pageKeys";

// Renders a collection block's body on the Layout canvas: the CollectionViews
// with its header, actions and create/paste/template wiring, or the collapsed
// bar. Used for inline collections, inline database containers, the
// full-page database and the expanded block view. Extracted from GridCanvas.
export function createCollectionBaseRenderer(deps: CollectionBaseDeps) {
  const {
    props,
    cfgOf,
    resolvedCollectionNodesMap,
    isFullPageDb,
    openBlockMenuAt,
    openBlockMenuFromButton,
    collections,
    blockExit,
    pageKeys,
  } = deps;
  const {
    collectionTemplatesFor,
    openCreateFormForCollection,
    toggleBlockCollapsed,
    linkedContainerForBlock,
    updateBlockViews,
    pasteIntoCollectionBlock,
  } = collections;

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
      if (explicitConts().length > 0) return `${explicitConts().length} pages`;
      if (isContainerCollection()) return "pages";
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
      opts?: { useDefaultTemplate?: boolean; view?: PageView },
    ) => openCreateFormForCollection(liveBlock(), extraInitialProps, opts);

    const canCollapse = () => !expanded && !isFullPageDb();
    const isCollapsed = () => canCollapse() && cfgOf(menuTarget()).collapsed === "true";
    const colDisplayTitle = () =>
      cfg().title || (isLegacyContainers() ? "Pages" : liveBlock().kind);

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
        exportName={colDisplayTitle()}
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
            ? "Page"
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
        onAddWithView={
          liveBlock().kind === "collection" && !isContainerCollection()
            ? (view) => openCreateModalForCollection(undefined, { useDefaultTemplate: false, view })
            : undefined
        }
        onQuickCreate={
          liveBlock().kind === "collection" || isLegacyContainers()
            ? (title, initialProps, extra) => {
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
                  // An imported note brings its own body and models instead of the template's.
                  models: extra?.models?.length
                    ? [...new Set([...(defModels ?? (cfg().model ? [cfg().model] : [])), ...extra.models])]
                    : defModels,
                  body_md: extra?.body_md ?? defBody,
                  templateNodeId: extra?.body_md !== undefined ? undefined : liveDefNode?.id,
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
        pageKeys={isFullPageDb() && !expanded ? pageKeys : undefined}
        onExitUp={expanded || isFullPageDb() ? undefined : blockExit(menuTarget().id, -1)}
        onExitDown={expanded || isFullPageDb() ? undefined : blockExit(menuTarget().id, 1)}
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

  return { renderCollectionBase };
}

interface CollectionBaseDeps {
  props: GridCanvasProps;
  cfgOf: (b: ContainerBlock) => Record<string, string>;
  resolvedCollectionNodesMap: Accessor<Map<number, TrackrNode[]>>;
  isFullPageDb: () => boolean;
  openBlockMenuAt: (block: ContainerBlock, left: number, top: number) => void;
  openBlockMenuFromButton: (block: ContainerBlock, ev: MouseEvent) => void;
  collections: CollectionBlockActions;
  /**
   * Where j past a collection's last row (dir 1) or k past its first (dir -1) goes on
   * the canvas. Undefined when nothing is there, so the row keeps focus.
   */
  blockExit: (blockId: number, dir: 1 | -1) => (() => void) | undefined;
  /** The host page's keys, for a collection that is the page's whole body. */
  pageKeys: () => PageKeyActions;
}
