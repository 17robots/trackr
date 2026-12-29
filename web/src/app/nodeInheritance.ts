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

/**
 * Resolve all collection blocks that own `node` (explicit collection template,
 * `_collection` tag match, or untagged local container collection match).
 */
export function owningCollectionsForNode(
  node: TrackrNode,
  allBlocks: PageBlock[],
): PageBlock[] {
  const tplBlkId = templateCollectionId(node);
  if (tplBlkId !== null) {
    const tplBlk = allBlocks.find((b) => b.id === tplBlkId);
    return tplBlk ? [tplBlk] : [];
  }
  const colTag = String(node.props._collection ?? "").trim();
  if (colTag) {
    return allBlocks.filter(
      (b) => b.kind === "collection" && parseFlatDcfReadonly(b.config_dcf).collection_tag === colTag,
    );
  }
  // A page shown as a tile on its parent stands on its own: it never takes
  // fields from an untagged collection on the same page.
  if (listsInUntaggedCollection(node)) {
    const hasTile = allBlocks.some((b) => pageTileTarget(b) === node.id);
    if (hasTile) return [];
  }
  return allBlocks.filter((b) => {
    if (b.kind !== "collection" || b.container_id !== node.parent_id) return false;
    // The Templates folder itself is an organizer, not a schema-imposing collection over independent templates.
    if (isTemplatesFolderNode(b.container_id)) return false;
    const cfg = parseFlatDcfReadonly(b.config_dcf);
    if ((cfg.collection_tag || "").trim()) return false;
    if (!listsInUntaggedCollection(node, collectionRowView(cfg))) return false;
    const modelsFilter = (cfg.models || cfg.model || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (modelsFilter.length > 0 && !modelsFilter.some((m) => node.models.includes(m))) {
      return false;
    }
    return true;
  });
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
    const srcBlk = allBlocks.find((b) => b.id === sourceBlockId);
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
    const srcBlk = allBlocks.find((b) => b.id === sourceBlockId);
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
    const blk = allBlocks.find((b) => b.id === tplBlkId);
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
    ? allBlocks.find((b) => b.id === sourceBlockId && b.kind === "collection")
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
