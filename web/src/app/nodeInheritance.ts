import {
  collectionTemplateBlockId,
  isTemplateNode,
  parseCollectionFields,
  parseFlatDcf,
  type CollectionFieldSpec,
  type ContainerBlock,
  type TrackrNode,
} from "../api";
import { isCanvasPageNode } from "../canvasDiagram";
import { explicitView, surfaceToView } from "../pageView";

/**
 * Resolve all collection blocks that own `node` (explicit collection template,
 * `_collection` tag match, or untagged local container collection match).
 */
export function owningCollectionsForNode(
  node: TrackrNode,
  allBlocks: ContainerBlock[],
): ContainerBlock[] {
  const tplBlkId = collectionTemplateBlockId(node);
  if (tplBlkId !== null) {
    const tplBlk = allBlocks.find((b) => b.id === tplBlkId);
    return tplBlk ? [tplBlk] : [];
  }
  const colTag = String(node.props._collection ?? "").trim();
  if (colTag) {
    return allBlocks.filter(
      (b) => b.kind === "collection" && parseFlatDcf(b.config_dcf).collection_tag === colTag,
    );
  }
  // Standalone container documents (with a canvas doc tile or without a matching doc-collection)
  // should never inherit properties from unrelated item tables in the same container.
  if (node.kind === "doc") {
    const hasDocTile = allBlocks.some(
      (b) => b.kind === "doc" && Number(parseFlatDcf(b.config_dcf).node_id || 0) === node.id,
    );
    if (hasDocTile) return [];
  }
  return allBlocks.filter((b) => {
    if (b.kind !== "collection" || b.container_id !== node.parent_id) return false;
    const cfg = parseFlatDcf(b.config_dcf);
    if ((cfg.collection_tag || "").trim()) return false;
    const expectedKind =
      cfg.item_kind === "doc"
        ? "doc"
        : cfg.item_kind === "container"
          ? "container"
          : "item";
    if (node.kind !== expectedKind) return false;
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
  allBlocks: ContainerBlock[],
): CollectionFieldSpec[] {
  const out: CollectionFieldSpec[] = [];
  const seen = new Set<string>();
  for (const blk of owningCollectionsForNode(node, allBlocks)) {
    const cfg = parseFlatDcf(blk.config_dcf);
    for (const spec of parseCollectionFields(cfg)) {
      if (!seen.has(spec.name)) {
        seen.add(spec.name);
        out.push(spec);
      }
    }
  }
  return out;
}

export function collectionDefaultSurfaceForNode(
  node: TrackrNode | null | undefined,
  allBlocks: ContainerBlock[],
  sourceBlockId?: number,
): "doc" | "grid" | null {
  if (!node) return null;
  if (sourceBlockId) {
    const srcBlk = allBlocks.find((b) => b.id === sourceBlockId);
    if (srcBlk) {
      const v = surfaceToView(parseFlatDcf(srcBlk.config_dcf).item_surface);
      if (v === "layout") return "grid";
      if (v === "text") return "doc";
    }
  }
  for (const blk of owningCollectionsForNode(node, allBlocks)) {
    const v = surfaceToView(parseFlatDcf(blk.config_dcf).item_surface);
    if (v === "layout") return "grid";
    if (v === "text") return "doc";
  }
  return null;
}

/**
 * Layout check from the node's own props only. Unlike isLayoutSurfaceForNode it
 * ignores the owning collection's default surface, so it needs no blocks.
 */
export function isLayoutNode(n: TrackrNode): boolean {
  const v = explicitView(n);
  if (v) return v === "layout" || v === "collection";
  return n.kind === "container";
}

export function isLayoutSurfaceForNode(
  node: TrackrNode,
  allBlocks: ContainerBlock[],
  sourceBlockId?: number,
): boolean {
  if (isCanvasPageNode(node)) return false;
  const v = explicitView(node);
  if (v) return v === "layout" || v === "collection";
  const colSurface = collectionDefaultSurfaceForNode(node, allBlocks, sourceBlockId);
  if (colSurface === "grid") return true;
  if (colSurface === "doc") return false;
  return node.kind === "container";
}

export function collectionDefaultFullWidthForNode(
  node: TrackrNode | null | undefined,
  allBlocks: ContainerBlock[],
  sourceBlockId?: number,
): boolean {
  if (!node) return false;
  if (sourceBlockId) {
    const srcBlk = allBlocks.find((b) => b.id === sourceBlockId);
    if (srcBlk) {
      const w = parseFlatDcf(srcBlk.config_dcf).item_width;
      if (w === "full") return true;
      if (w === "standard") return false;
    }
  }
  for (const blk of owningCollectionsForNode(node, allBlocks)) {
    const w = parseFlatDcf(blk.config_dcf).item_width;
    if (w === "full") return true;
    if (w === "standard") return false;
  }
  return false;
}

export function effectiveFullWidthForNode(
  node: TrackrNode | null | undefined,
  allBlocks: ContainerBlock[],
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
  allBlocks: ContainerBlock[],
): string | undefined {
  const tplBlkId = collectionTemplateBlockId(node);
  if (tplBlkId !== null) {
    const blk = allBlocks.find((b) => b.id === tplBlkId);
    if (blk) return parseFlatDcf(blk.config_dcf).title || "Collection";
  }
  return undefined;
}

export function collectionBadgeLabelForNode(
  node: TrackrNode,
  allBlocks: ContainerBlock[],
): string {
  const cols = owningCollectionsForNode(node, allBlocks);
  if (cols.length === 0) return "";
  const firstTitle = (parseFlatDcf(cols[0].config_dcf).title || "Collection").trim();
  return cols.length > 1 ? `${firstTitle} +${cols.length - 1}` : firstTitle;
}

export function siblingsForNode(
  node: TrackrNode,
  nodes: TrackrNode[],
  allBlocks: ContainerBlock[],
  sourceBlockId?: number,
): TrackrNode[] {
  const srcBlk = sourceBlockId
    ? allBlocks.find((b) => b.id === sourceBlockId && b.kind === "collection")
    : owningCollectionsForNode(node, allBlocks)[0];
  if (!srcBlk) return [];
  const cfg = parseFlatDcf(srcBlk.config_dcf);
  const colTag = (cfg.collection_tag || "").trim() || String(node.props._collection ?? "").trim();
  const modelFilter = (cfg.model || "").trim();
  const expectedKind =
    cfg.item_kind === "doc"
      ? "doc"
      : cfg.item_kind === "container"
        ? "container"
        : "item";
  return nodes.filter((n) => {
    if (n.kind === "container" || isTemplateNode(n)) return false;
    if (n.parent_id !== node.parent_id) return false;
    if (colTag) return String(n.props._collection ?? "").trim() === colTag;
    if (n.kind !== expectedKind) return false;
    if (modelFilter) return n.models.includes(modelFilter);
    return true;
  });
}
