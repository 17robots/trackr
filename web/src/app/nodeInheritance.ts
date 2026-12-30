import {
  getNodeByIdMap,
  getNodesByParentMap,
  templateCollectionId,
  isTemplateNode,
  isTemplatesFolderNode,
  parseCollectionFields,
  parseFlatDcfReadonly,
  type CollectionFieldSpec,
  type PageBlock,
  type TrackrNode,
} from "../api";
import { collectionRowView, listsInUntaggedCollection, type PageView } from "../pageView";
import { pageTileTarget } from "../pageTile";

interface BlockInheritanceIndex {
  byId: Map<number, PageBlock>;
  byContainer: Map<number, PageBlock[]>;
  collectionsByTag: Map<string, PageBlock[]>;
  untaggedCollectionsByContainer: Map<number, { block: PageBlock; rowView: PageView | null; modelsFilter: string[] }[]>;
  tileTargetIds: Set<number>;
}

const blockInheritanceCache = new WeakMap<PageBlock[], BlockInheritanceIndex>();
const EMPTY_BLOCKS: PageBlock[] = [];

function getBlockInheritanceIndex(allBlocks: PageBlock[]): BlockInheritanceIndex {
  let cached = blockInheritanceCache.get(allBlocks);
  if (cached) return cached;
  const byId = new Map<number, PageBlock>();
  const byContainer = new Map<number, PageBlock[]>();
  const collectionsByTag = new Map<string, PageBlock[]>();
  const untaggedCollectionsByContainer = new Map<
    number,
    { block: PageBlock; rowView: PageView | null; modelsFilter: string[] }[]
  >();
  const tileTargetIds = new Set<number>();

  for (let i = 0; i < allBlocks.length; i++) {
    const b = allBlocks[i];
    byId.set(b.id, b);
    let containerList = byContainer.get(b.container_id);
    if (!containerList) {
      containerList = [];
      byContainer.set(b.container_id, containerList);
    }
    containerList.push(b);

    const tileTarget = pageTileTarget(b);
    if (tileTarget !== null) tileTargetIds.add(tileTarget);

    if (b.kind === "collection") {
      const cfg = parseFlatDcfReadonly(b.config_dcf);
      const colTag = (cfg.collection_tag || "").trim();
      if (colTag) {
        let tagList = collectionsByTag.get(colTag);
        if (!tagList) {
          tagList = [];
          collectionsByTag.set(colTag, tagList);
        }
        tagList.push(b);
      } else {
        const modelsFilter = (cfg.models || cfg.model || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        let untagged = untaggedCollectionsByContainer.get(b.container_id);
        if (!untagged) {
          untagged = [];
          untaggedCollectionsByContainer.set(b.container_id, untagged);
        }
        untagged.push({ block: b, rowView: collectionRowView(cfg), modelsFilter });
      }
    }
  }

  cached = {
    byId,
    byContainer,
    collectionsByTag,
    untaggedCollectionsByContainer,
    tileTargetIds,
  };
  blockInheritanceCache.set(allBlocks, cached);
  return cached;
}

export function getBlocksForContainer(allBlocks: PageBlock[], containerId: number): PageBlock[] {
  return getBlockInheritanceIndex(allBlocks).byContainer.get(containerId) ?? EMPTY_BLOCKS;
}

/**
 * Resolve all collection blocks that own `node` (explicit collection template,
 * `_collection` tag match, or untagged local container collection match).
 */
export function owningCollectionsForNode(
  node: TrackrNode,
  allBlocks: PageBlock[],
): PageBlock[] {
  const idx = getBlockInheritanceIndex(allBlocks);
  const tplBlkId = templateCollectionId(node);
  if (tplBlkId !== null) {
    const tplBlk = idx.byId.get(tplBlkId);
    return tplBlk ? [tplBlk] : [];
  }
  const colTag = String(node.props._collection ?? "").trim();
  if (colTag) {
    return idx.collectionsByTag.get(colTag) ?? EMPTY_BLOCKS;
  }
  // A page shown as a tile on its parent stands on its own: it never takes
  // fields from an untagged collection on the same page.
  if (listsInUntaggedCollection(node) && idx.tileTargetIds.has(node.id)) {
    return EMPTY_BLOCKS;
  }
  if (node.parent_id === null) return EMPTY_BLOCKS;
  // The Templates folder itself is an organizer, not a schema-imposing collection over independent templates.
  if (isTemplatesFolderNode(node.parent_id)) return EMPTY_BLOCKS;
  const candidates = idx.untaggedCollectionsByContainer.get(node.parent_id);
  if (!candidates || candidates.length === 0) return EMPTY_BLOCKS;
  const out: PageBlock[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const { block, rowView, modelsFilter } = candidates[i];
    if (!listsInUntaggedCollection(node, rowView)) continue;
    if (modelsFilter.length > 0 && !modelsFilter.some((m) => node.models.includes(m))) {
      continue;
    }
    out.push(block);
  }
  return out;
}

export function collectionFieldsForNode(
  node: TrackrNode,
  allBlocks: PageBlock[],
): CollectionFieldSpec[] {
  const out: CollectionFieldSpec[] = [];
  const seen = new Set<string>();
  for (const blk of owningCollectionsForNode(node, allBlocks)) {
    const cfg = parseFlatDcfReadonly(blk.config_dcf);
    for (const spec of parseCollectionFields(cfg)) {
      if (!seen.has(spec.name)) {
        seen.add(spec.name);
        out.push(spec);
      }
    }
  }
  return out;
}

/** The view the collection a page is a row of gives its rows, or null. */
export function collectionRowViewForNode(
  node: TrackrNode | null | undefined,
  allBlocks: PageBlock[],
  sourceBlockId?: number,
): PageView | null {
  if (!node) return null;
  if (sourceBlockId) {
    const srcBlk = getBlockInheritanceIndex(allBlocks).byId.get(sourceBlockId);
    if (srcBlk) {
      const v = collectionRowView(parseFlatDcfReadonly(srcBlk.config_dcf));
      if (v) return v;
    }
  }
  for (const blk of owningCollectionsForNode(node, allBlocks)) {
    const v = collectionRowView(parseFlatDcfReadonly(blk.config_dcf));
    if (v) return v;
  }
  return null;
}

export function collectionDefaultFullWidthForNode(
  node: TrackrNode | null | undefined,
  allBlocks: PageBlock[],
  sourceBlockId?: number,
): boolean {
  if (!node) return false;
  if (sourceBlockId) {
    const srcBlk = getBlockInheritanceIndex(allBlocks).byId.get(sourceBlockId);
    if (srcBlk) {
      const w = parseFlatDcfReadonly(srcBlk.config_dcf).item_width;
      if (w === "full") return true;
      if (w === "standard") return false;
    }
  }
  for (const blk of owningCollectionsForNode(node, allBlocks)) {
    const w = parseFlatDcfReadonly(blk.config_dcf).item_width;
    if (w === "full") return true;
    if (w === "standard") return false;
  }
  return false;
}

export function effectiveFullWidthForNode(
  node: TrackrNode | null | undefined,
  allBlocks: PageBlock[],
  sourceBlockId?: number,
): boolean {
  if (!node) return false;
  const raw = node.props.full_width;
  if (raw === true || raw === "true") return true;
  if (raw === false || raw === "false") return false;
  return collectionDefaultFullWidthForNode(node, allBlocks, sourceBlockId);
}

export function templateContextLabelForNode(
  node: TrackrNode,
  allBlocks: PageBlock[],
): string | undefined {
  const tplBlkId = templateCollectionId(node);
  if (tplBlkId !== null) {
    const blk = getBlockInheritanceIndex(allBlocks).byId.get(tplBlkId);
    if (blk) return parseFlatDcfReadonly(blk.config_dcf).title || "Collection";
  }
  return undefined;
}

export function collectionBadgeLabelForNode(
  node: TrackrNode,
  allBlocks: PageBlock[],
): string {
  const cols = owningCollectionsForNode(node, allBlocks);
  if (cols.length === 0) return "";
  const firstTitle = (parseFlatDcfReadonly(cols[0].config_dcf).title || "Collection").trim();
  return cols.length > 1 ? `${firstTitle} +${cols.length - 1}` : firstTitle;
}

export function siblingsForNode(
  node: TrackrNode,
  nodes: TrackrNode[],
  allBlocks: PageBlock[],
  sourceBlockId?: number,
): TrackrNode[] {
  const srcBlk = sourceBlockId
    ? (() => {
        const b = getBlockInheritanceIndex(allBlocks).byId.get(sourceBlockId);
        return b && b.kind === "collection" ? b : undefined;
      })()
    : owningCollectionsForNode(node, allBlocks)[0];
  if (!srcBlk) return [];
  const cfg = parseFlatDcfReadonly(srcBlk.config_dcf);
  const colTag = (cfg.collection_tag || "").trim() || String(node.props._collection ?? "").trim();
  const modelFilter = (cfg.model || "").trim();
  const rowView = collectionRowView(cfg);
  const sameParent = getNodesByParentMap(nodes).get(node.parent_id) ?? [];
  return sameParent.filter((n) => {
    if (!listsInUntaggedCollection(n, rowView) || isTemplateNode(n)) return false;
    if (colTag) return String(n.props._collection ?? "").trim() === colTag;
    if (modelFilter) return n.models.includes(modelFilter);
    return true;
  });
}

/**
 * The rows a peek steps through when it opened from a collection view: that view's
 * row order as it was when the peek opened. Null when the page is not in it, so the
 * caller falls back to sibling order.
 */
export function rowOrderSiblings(
  node: TrackrNode,
  rowOrder: number[] | undefined,
  nodes: TrackrNode[],
): TrackrNode[] | null {
  if (!rowOrder || !rowOrder.includes(node.id)) return null;
  const byId = getNodeByIdMap(nodes);
  return rowOrder.flatMap((id) => {
    const n = byId.get(id);
    return n ? [n] : [];
  });
}
