import type { Accessor } from "solid-js";
import {
  collectionTemplateBlockId,
  encodeFlatDcf,
  mergeCollectionForm,
  parseCollectionFields,
  parseCollectionTemplates,
  parseCsvStrings,
  parseFlatDcf,
  resolveDefaultProps,
  type CollectionItemTemplate,
  type ContainerBlock,
  type PropValue,
  type SavedBaseView,
  type TrackrNode,
} from "../api";
import { parseCsvList } from "../gridLayout";
import type { GridCanvasProps } from "../GridCanvas";
import { isCollectionPage, type PageView } from "../pageView";
import { isPageTile, pageTileTargetId } from "../pageTile";

// Collection-block helpers for the Layout canvas: item templates, the Create
// form options, paste targets, collapse and display toggles. Extracted from
// GridCanvas.

export type CreateChildOpts = Parameters<GridCanvasProps["onCreateChild"]>[0];

/** A collection's item templates: template nodes bound to the block, then templates in its config. */
export function collectionItemTemplates(
  colBlk: ContainerBlock,
  cfg: Record<string, string>,
  allNodes: TrackrNode[],
): CollectionItemTemplate[] {
  const nodeTpls: CollectionItemTemplate[] = allNodes
    .filter((n) => collectionTemplateBlockId(n) === colBlk.id)
    .map((n) => ({
      id: `node_${n.id}`,
      name: n.title,
      icon: typeof n.props.icon === "string" && n.props.icon.trim() ? n.props.icon.trim() : "¶",
      props: n.props,
      body_md: n.body_md,
      nodeId: n.id,
      view: n.view_mode,
    }));
  return [...nodeTpls, ...parseCollectionTemplates(cfg)];
}

/** The options for the Create form that adds an item (or container) to a collection block. */
export function collectionCreateOpts(
  colBlk: ContainerBlock,
  c: Record<string, string>,
  allNodes: TrackrNode[],
  extraInitialProps?: Record<string, PropValue>,
  opts?: { useDefaultTemplate?: boolean; view?: PageView },
): CreateChildOpts {
  const isContCol = colBlk.kind === "containers" || c.item_kind === "container";
  const colTag = (c.collection_tag || "").trim();
  const mergedInit: Record<string, PropValue> = {
    ...(extraInitialProps ?? {}),
    ...(!isContCol && colTag ? { _collection: colTag } : {}),
  };
  const defId = (c.default_template_id || "").trim();
  return {
    kind: isContCol ? "container" : c.item_kind === "doc" ? "doc" : "item",
    parentId: colBlk.container_id,
    parentLabel: c.title || undefined,
    model: isContCol ? undefined : c.model || undefined,
    collectionFields: isContCol ? undefined : parseCollectionFields(c),
    extraFields: parseCsvList(c.extra_fields),
    initialProps: Object.keys(mergedInit).length > 0 ? mergedInit : undefined,
    itemTemplates: isContCol ? undefined : collectionItemTemplates(colBlk, c, allNodes),
    defaultTemplateId: !isContCol ? defId || undefined : undefined,
    startBlank: opts?.useDefaultTemplate === false,
    collectionBlockId: isContCol ? undefined : colBlk.id,
    initialView: opts?.view,
  };
}

export function createCollectionBlockActions(deps: CollectionBlockDeps) {
  const { props, cfgOf, nodesByIdMap } = deps;

  /** The page a page tile's config points at. */
  function linkedContainerForBlock(cfg: Record<string, string>): TrackrNode | null {
    const id = pageTileTargetId(cfg);
    return id > 0 ? (nodesByIdMap().get(id) ?? null) : null;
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

  async function pasteIntoCollectionBlock(
    b: ContainerBlock,
    overrideProps?: Record<string, PropValue>,
  ): Promise<TrackrNode[]> {
    if (!props.onPasteNodes) return [];
    let colBlk: ContainerBlock | null = null;
    if (b.kind === "collection" || b.kind === "containers") {
      colBlk = props.allBlocks.find((x) => x.id === b.id) ?? b;
    } else if (isPageTile(b)) {
      const target = linkedContainerForBlock(cfgOf(b));
      if (target && isCollectionPage(target)) {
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

  function collectionTemplatesFor(colBlk: ContainerBlock): CollectionItemTemplate[] {
    return collectionItemTemplates(colBlk, cfgOf(colBlk), props.allNodes);
  }

  // One Create form for every "add to this collection" entry point (New button,
  // Shift+N inside the collection, Shift+N on a focused or collapsed block).
  function openCreateFormForCollection(
    colBlk: ContainerBlock,
    extraInitialProps?: Record<string, PropValue>,
    opts?: { useDefaultTemplate?: boolean; view?: PageView },
  ) {
    props.onCreateChild(
      collectionCreateOpts(colBlk, cfgOf(colBlk), props.allNodes, extraInitialProps, opts),
    );
  }

  function triggerAddNewForCollectionBlock(b: ContainerBlock): boolean {
    let colBlk: ContainerBlock | null = null;
    if (b.kind === "collection" || b.kind === "containers") {
      colBlk = props.allBlocks.find((x) => x.id === b.id) ?? b;
    } else if (isPageTile(b)) {
      const target = linkedContainerForBlock(cfgOf(b));
      if (target && isCollectionPage(target)) {
        colBlk = dbBlockForContainer(target.id) ?? null;
      }
    }
    if (!colBlk) return false;
    openCreateFormForCollection(colBlk);
    return true;
  }

  function isCollapsibleCollectionBlock(b: ContainerBlock): boolean {
    if (b.kind === "collection" || b.kind === "hoist" || b.kind === "containers") {
      return cfgOf(b).display !== "page";
    }
    if (isPageTile(b)) {
      const c = cfgOf(b);
      const linked = linkedContainerForBlock(c);
      return Boolean(linked && isCollectionPage(linked) && c.inline === "true");
    }
    return false;
  }

  /** The current copy of a block: callers may hold an object from before a later commit. */
  function freshBlock(b: ContainerBlock): ContainerBlock {
    return props.allBlocks.find((x) => x.id === b.id) ?? b;
  }

  function toggleBlockCollapsed(stale: ContainerBlock) {
    const b = freshBlock(stale);
    const nextCfg = parseFlatDcf(b.config_dcf);
    nextCfg.collapsed = nextCfg.collapsed === "true" ? "false" : "true";
    props.onCommitBlock({ ...b, config_dcf: encodeFlatDcf(nextCfg) });
  }

  function toggleCollectionPageMode(stale: ContainerBlock, toPage: boolean) {
    const b = freshBlock(stale);
    // A collection block becomes a real collection page; the server moves the
    // block and its rows there and leaves a link in this spot.
    if (toPage && b.kind === "collection" && props.onPromoteCollectionBlock) {
      props.onPromoteCollectionBlock(b);
      return;
    }
    const cfg = parseFlatDcf(b.config_dcf);
    cfg.display = toPage ? "page" : "";
    props.onCommitBlock({ ...b, config_dcf: encodeFlatDcf(cfg) });
  }

  function toggleContainerInlineMode(stale: ContainerBlock, toInline: boolean) {
    const b = freshBlock(stale);
    const cfg = parseFlatDcf(b.config_dcf);
    cfg.inline = toInline ? "true" : "";
    props.onCommitBlock({ ...b, config_dcf: encodeFlatDcf(cfg) });
  }

  function updateBlockViews(b: ContainerBlock, nextViews: SavedBaseView[], nextActiveId: string) {
    const fresh = freshBlock(b);
    const cfg = parseFlatDcf(fresh.config_dcf);
    const active = nextViews.find((v) => v.id === nextActiveId) ?? nextViews[0];
    cfg.views_json = JSON.stringify(nextViews);
    cfg.active_view = active.id;
    cfg.view = active.type;
    props.onCommitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) });
  }

  return {
    linkedContainerForBlock,
    dbBlockForContainer,
    pasteIntoCollectionBlock,
    collectionTemplatesFor,
    openCreateFormForCollection,
    triggerAddNewForCollectionBlock,
    isCollapsibleCollectionBlock,
    toggleBlockCollapsed,
    toggleCollectionPageMode,
    toggleContainerInlineMode,
    updateBlockViews,
  };
}

export type CollectionBlockActions = ReturnType<typeof createCollectionBlockActions>;

interface CollectionBlockDeps {
  props: GridCanvasProps;
  cfgOf: (b: ContainerBlock) => Record<string, string>;
  nodesByIdMap: Accessor<Map<number, TrackrNode>>;
}
