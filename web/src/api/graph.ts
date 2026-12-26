import { parseWikilinkRef } from "../markdownHelpers";
import { isPageTile, pageTileTargetId } from "../pageTile";
import { collectionRowView, explicitView, isCollectionPage, listsInUntaggedCollection } from "../pageView";
import { extractCanvasLinkedTitles } from "../canvasDiagram";
import { parseCollectionFields, parseFlatDcf, relationTargetOf, selectSourceCollectionIdOf } from "./fields";
import { isTemplateNode } from "./templates";
import { isBackingList, isSidebarHidden, isTrashedNode, type BaseViewStyle, type FormField, type PageBlock, type ModelForm, type PropValue, type SavedBaseView, type TrackrNode } from "./types";

// Queries over the node graph: which pages a collection lists, relations, wikilinks and backlinks.

export function isCanvasBlock(b: PageBlock): boolean {
  return b.kind !== "automation" && b.kind !== "report";
}

export function parseSavedViews(cfg: Record<string, string>, fallbackType: BaseViewStyle = "table"): SavedBaseView[] {
  if (cfg.views_json) {
    try {
      const parsed = JSON.parse(cfg.views_json) as SavedBaseView[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((v) => ({
          ...v,
          filters: Array.isArray(v.filters) ? v.filters : [],
        }));
      }
    } catch {
      // fall through to default
    }
  }
  const validTypes: BaseViewStyle[] = [
    "table",
    "cards",
    "board",
    "list",
    "split",
    "feed",
    "calendar",
    "timeline",
    "chronicle",
    "atlas",
    "matrix",
    "tree",
    "graph",
    "heatmap",
    "lightbox",
    "chart",
    "tracker",
  ];
  const initialType = validTypes.includes((cfg.view || "") as BaseViewStyle)
    ? (cfg.view as BaseViewStyle)
    : fallbackType;
  return [
    {
      id: "default",
      name: initialType[0].toUpperCase() + initialType.slice(1),
      type: initialType,
      filters: [],
      sortField: "title",
      sortDir: "asc",
    },
  ];
}

// --- Multi-source collection resolver (source pages, models and linked collections) ---

export function parseCsvIds(raw: string | undefined): number[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
}

export function parseCsvStrings(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** rootId plus the ids of every page under it. */
export function descendantIdSet(rootId: number, all: readonly TrackrNode[]): Set<number> {
  const byParent = getNodesByParentMap(all);
  const out = new Set<number>([rootId]);
  const queue: number[] = [rootId];
  for (let head = 0; head < queue.length; head++) {
    const children = byParent.get(queue[head]);
    if (!children) continue;
    for (const child of children) {
      if (!out.has(child.id)) {
        out.add(child.id);
        queue.push(child.id);
      }
    }
  }
  return out;
}

export function descendantsOfPage(allNodes: readonly TrackrNode[], rootId: number): TrackrNode[] {
  const byParent = getNodesByParentMap(allNodes);
  const visited = new Set<number>([rootId]);
  const out: TrackrNode[] = [];
  const queue: number[] = [rootId];
  for (let head = 0; head < queue.length; head++) {
    const children = byParent.get(queue[head]);
    if (!children) continue;
    for (const child of children) {
      if (!visited.has(child.id)) {
        visited.add(child.id);
        out.push(child);
        queue.push(child.id);
      }
    }
  }
  return out;
}

// Links a live `nodes()` snapshot whose only changes are non-structural (body_md / updated_at /
// body_omitted) to its stable `structuralNodes()` snapshot so structural WeakMap caches stay warm
// across 600ms body autosaves without losing fresh bodies on nodes that actually changed.
interface StructuralLink {
  structural: readonly TrackrNode[];
  bodyDiff: ReadonlyMap<number, TrackrNode>;
}
const structuralLinkMap = new WeakMap<readonly TrackrNode[], StructuralLink>();

export function linkStructuralNodes(
  nodes: readonly TrackrNode[],
  structural: readonly TrackrNode[],
  bodyDiff?: ReadonlyMap<number, TrackrNode>,
): void {
  if (nodes === structural) return;
  let diff = bodyDiff;
  if (!diff) {
    const computed = new Map<number, TrackrNode>();
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i] !== structural[i]) computed.set(nodes[i].id, nodes[i]);
    }
    diff = computed;
  }
  structuralLinkMap.set(nodes, { structural, bodyDiff: diff });
}

export function structuralKeyOf(allNodes: readonly TrackrNode[]): readonly TrackrNode[] {
  return structuralLinkMap.get(allNodes)?.structural ?? allNodes;
}

const nodesByParentCache = new WeakMap<readonly TrackrNode[], Map<number | null, TrackrNode[]>>();
const blocksIndexCache = new WeakMap<
  readonly PageBlock[],
  { byId: Map<number, PageBlock>; pinnedDocIds: Set<number> }
>();
interface ResolvedCollectionEntry {
  nodes: TrackrNode[];
  idSet: Set<number>;
}
const resolvedCollectionCache = new WeakMap<
  readonly TrackrNode[],
  WeakMap<readonly PageBlock[], Map<string, ResolvedCollectionEntry>>
>();

export function getNodesByParentMap(allNodes: readonly TrackrNode[]): Map<number | null, TrackrNode[]> {
  const key = structuralKeyOf(allNodes);
  let cached = nodesByParentCache.get(key);
  if (!cached) {
    cached = new Map();
    for (const n of key) {
      let list = cached.get(n.parent_id);
      if (!list) {
        list = [];
        cached.set(n.parent_id, list);
      }
      list.push(n);
    }
    nodesByParentCache.set(key, cached);
  }
  return cached;
}

function getBlocksIndex(allBlocks: readonly PageBlock[]) {
  let cached = blocksIndexCache.get(allBlocks);
  if (!cached) {
    const byId = new Map<number, PageBlock>();
    const pinnedDocIds = new Set<number>();
    for (const blk of allBlocks) {
      byId.set(blk.id, blk);
      // A page shown as a tile shows there, not again in its host's collections.
      if (isPageTile(blk)) {
        const nid = pageTileTargetId(parseFlatDcf(blk.config_dcf));
        if (nid > 0) pinnedDocIds.add(nid);
      }
    }
    cached = { byId, pinnedDocIds };
    blocksIndexCache.set(allBlocks, cached);
  }
  return cached;
}

export function resolveCollectionNodes(
  block: PageBlock,
  allNodes: TrackrNode[],
  allBlocks: PageBlock[],
  visited = new Set<number>(),
): TrackrNode[] {
  if (visited.has(block.id)) return [];

  // Shared O(1) cache per (structuralNodes, allBlocks, block.id + config_dcf) — huge speedup
  // on pages with multiple collections and rollup unions (source_collections), staying warm
  // across 600ms body autosaves while overlaying fresh bodies only for edited rows in this collection.
  const isRootCall = visited.size === 0;
  const link = structuralLinkMap.get(allNodes);
  const structNodes = link ? link.structural : allNodes;
  let blockCache: Map<string, ResolvedCollectionEntry> | undefined;
  const cacheKey = `${block.id}:${block.container_id}:${block.kind}:${block.config_dcf}`;

  const overlayBodyDiff = (entry: ResolvedCollectionEntry): TrackrNode[] => {
    if (!link || link.bodyDiff.size === 0) return entry.nodes;
    let hasOverlap = false;
    if (link.bodyDiff.size <= entry.idSet.size) {
      for (const id of link.bodyDiff.keys()) {
        if (entry.idSet.has(id)) {
          hasOverlap = true;
          break;
        }
      }
    } else {
      for (const id of entry.idSet) {
        if (link.bodyDiff.has(id)) {
          hasOverlap = true;
          break;
        }
      }
    }
    if (!hasOverlap) return entry.nodes;
    return entry.nodes.map((n) => link.bodyDiff.get(n.id) ?? n);
  };

  if (isRootCall) {
    let byBlocks = resolvedCollectionCache.get(structNodes);
    if (!byBlocks) {
      byBlocks = new WeakMap();
      resolvedCollectionCache.set(structNodes, byBlocks);
    }
    blockCache = byBlocks.get(allBlocks);
    if (!blockCache) {
      blockCache = new Map();
      byBlocks.set(allBlocks, blockCache);
    }
    const hit = blockCache.get(cacheKey);
    if (hit) return overlayBodyDiff(hit);
  }

  visited.add(block.id);
  const byParent = getNodesByParentMap(structNodes);

  const cfg = parseFlatDcf(block.config_dcf);
  const byId = new Map<number, TrackrNode>();
  const { byId: blocksById, pinnedDocIds } = getBlocksIndex(allBlocks);

  // 1. Pull in items from any tied-in Collection blocks (cycle-safe union!)
  const linkedBlockIds = parseCsvIds(cfg.source_collections);
  for (const bid of linkedBlockIds) {
    const srcBlock = blocksById.get(bid);
    if (!srcBlock) continue;
    // Reuse root cache for non-cyclic children when possible
    const subKey = `${srcBlock.id}:${srcBlock.container_id}:${srcBlock.kind}:${srcBlock.config_dcf}`;
    const cachedSub = !visited.has(srcBlock.id) ? blockCache?.get(subKey)?.nodes : undefined;
    const subNodes =
      cachedSub ??
      resolveCollectionNodes(srcBlock, structNodes as TrackrNode[], allBlocks, new Set(visited));
    for (const n of subNodes) byId.set(n.id, n);
  }

  // 2. Own source query (if no linked collections OR own scope/source pages explicitly set)
  const explicitPages = parseCsvIds(cfg.source_containers);
  const scope = cfg.scope || "local";
  const hasOwnQuery = linkedBlockIds.length === 0 || explicitPages.length > 0 || scope !== "none";

  if (hasOwnQuery && (linkedBlockIds.length === 0 || cfg.include_own !== "false")) {
    let list: TrackrNode[];
    if (explicitPages.length > 0) {
      const includeSubs = cfg.include_subtrees === "true";
      const gathered = new Map<number, TrackrNode>();
      for (const cid of explicitPages) {
        const subset = includeSubs
          ? descendantsOfPage(structNodes, cid)
          : (byParent.get(cid) ?? []);
        for (const n of subset) gathered.set(n.id, n);
      }
      list = Array.from(gathered.values());
    } else if (scope === "global") {
      list = structNodes as TrackrNode[];
    } else if (scope === "subtree") {
      list = descendantsOfPage(structNodes, block.container_id);
    } else {
      list = byParent.get(block.container_id) ?? [];
    }

    const models = parseCsvStrings(cfg.models || cfg.model);
    const collectionTag = (cfg.collection_tag || "").trim();

    // Never include saved Page or Collection Template nodes in regular collections
    list = list.filter((n) => !isTemplateNode(n) && !isTrashedNode(n));

    const rowView = collectionRowView(cfg);
    if (models.length === 0) {
      list = list.filter((n) => listsInUntaggedCollection(n, rowView) && !pinnedDocIds.has(n.id));
    } else {
      list = list.filter((n) => !pinnedDocIds.has(n.id));
    }

    if (models.length > 0) {
      list = list.filter((n) => models.some((m) => n.models.includes(m)));
    }

    if (collectionTag && scope === "local" && explicitPages.length === 0) {
      list = list.filter((n) => String(n.props._collection ?? "") === collectionTag);
    }

    for (const n of list) byId.set(n.id, n);
  }

  const entry: ResolvedCollectionEntry = {
    nodes: Array.from(byId.values()),
    idSet: new Set(byId.keys()),
  };
  blockCache?.set(cacheKey, entry);
  return isRootCall ? overlayBodyDiff(entry) : entry.nodes;
}

const resolvedSourcesCache = new WeakMap<
  readonly TrackrNode[],
  WeakMap<readonly PageBlock[], Map<string, Map<number, string>>>
>();

function baseLabelForCollectionBlock(
  blk: PageBlock,
  nodesById: ReadonlyMap<number, TrackrNode>,
): string {
  const cfg = parseFlatDcf(blk.config_dcf);
  const title = (cfg.title || "").trim();
  const containerTitle = nodesById.get(blk.container_id)?.title?.trim() ?? "";
  return title || containerTitle || "Collection";
}

function disambiguatedLabels(
  blocks: PageBlock[],
  nodesById: ReadonlyMap<number, TrackrNode>,
): Map<number, string> {
  const baseCount = new Map<string, number>();
  const baseById = new Map<number, string>();
  for (const blk of blocks) {
    const base = baseLabelForCollectionBlock(blk, nodesById);
    baseById.set(blk.id, base);
    baseCount.set(base, (baseCount.get(base) ?? 0) + 1);
  }
  const out = new Map<number, string>();
  for (const blk of blocks) {
    const base = baseById.get(blk.id) ?? "Collection";
    const containerTitle = nodesById.get(blk.container_id)?.title?.trim() ?? "";
    if ((baseCount.get(base) ?? 0) > 1 && containerTitle && containerTitle !== base) {
      out.set(blk.id, `${containerTitle} › ${base}`);
    } else {
      out.set(blk.id, base);
    }
  }
  return out;
}

/**
 * Maps each resolved node id in a collection to its human-readable source
 * collection name. For rollup collections (`source_collections`), attributes
 * items to the tied-in collection they came from (disambiguating duplicate
 * titles with `Parent › Title`). For local/subtree/global collections, resolves
 * from `_collection` tag -> collection block title, container collection block,
 * or parent page title.
 */
export function resolveCollectionSources(
  block: PageBlock,
  allNodes: TrackrNode[],
  allBlocks: PageBlock[],
): Map<number, string> {
  const cacheKey = `${block.id}:${block.container_id}:${block.kind}:${block.config_dcf}`;
  const structNodes = structuralKeyOf(allNodes);
  let byBlocks = resolvedSourcesCache.get(structNodes);
  if (!byBlocks) {
    byBlocks = new WeakMap();
    resolvedSourcesCache.set(structNodes, byBlocks);
  }
  let blockCache = byBlocks.get(allBlocks);
  if (!blockCache) {
    blockCache = new Map();
    byBlocks.set(allBlocks, blockCache);
  }
  const hit = blockCache.get(cacheKey);
  if (hit) return hit;

  const nodesById = getNodeByIdMap(structNodes);
  const { byId: blocksById } = getBlocksIndex(allBlocks);
  const cfg = parseFlatDcf(block.config_dcf);
  const result = new Map<number, string>();

  // 1. Attribute items pulled from tied-in Collection blocks
  const linkedBlockIds = parseCsvIds(cfg.source_collections);
  const linkedBlocks = linkedBlockIds
    .map((bid) => blocksById.get(bid))
    .filter((b): b is PageBlock => Boolean(b));
  const linkedLabels = disambiguatedLabels(linkedBlocks, nodesById);
  for (const srcBlock of linkedBlocks) {
    const label = linkedLabels.get(srcBlock.id) ?? baseLabelForCollectionBlock(srcBlock, nodesById);
    const subNodes = resolveCollectionNodes(srcBlock, structNodes as TrackrNode[], allBlocks, new Set([block.id]));
    for (const n of subNodes) {
      if (!result.has(n.id)) result.set(n.id, label);
    }
  }

  // 2. Attribute any remaining resolved items (own query, subtree, global, source_containers)
  const resolved = resolveCollectionNodes(block, structNodes as TrackrNode[], allBlocks);
  if (resolved.some((n) => !result.has(n.id))) {
    const colBlocks = allBlocks.filter((b) => b.kind === "collection");
    const allColLabels = disambiguatedLabels(colBlocks, nodesById);
    const labelByTag = new Map<string, string>();
    const labelByContainer = new Map<number, string>();
    const containerCounts = new Map<number, number>();
    for (const cb of colBlocks) {
      containerCounts.set(cb.container_id, (containerCounts.get(cb.container_id) ?? 0) + 1);
    }
    for (const cb of colBlocks) {
      const cbCfg = parseFlatDcf(cb.config_dcf);
      const lbl = allColLabels.get(cb.id) ?? baseLabelForCollectionBlock(cb, nodesById);
      const tag = (cbCfg.collection_tag || "").trim();
      if (tag && !labelByTag.has(tag)) labelByTag.set(tag, lbl);
      if (containerCounts.get(cb.container_id) === 1 && !labelByContainer.has(cb.container_id)) {
        labelByContainer.set(cb.container_id, lbl);
      }
    }
    const ownLabel = baseLabelForCollectionBlock(block, nodesById);
    for (const n of resolved) {
      if (result.has(n.id)) continue;
      const tag = String(n.props._collection ?? "").trim();
      if (tag && labelByTag.has(tag)) {
        result.set(n.id, labelByTag.get(tag)!);
      } else if (n.parent_id !== null && labelByContainer.has(n.parent_id)) {
        result.set(n.id, labelByContainer.get(n.parent_id)!);
      } else if (n.parent_id !== null) {
        result.set(n.id, nodesById.get(n.parent_id)?.title ?? ownLabel);
      } else {
        result.set(n.id, ownLabel);
      }
    }
  }

  blockCache.set(cacheKey, result);
  return result;
}

export interface SelectableCollectionOption {
  blockId: number;
  containerId: number;
  label: string;
  shortTitle: string;
  embedded: boolean;
  hidden: boolean;
  backing: boolean;
  itemCount: number;
}

/**
 * Lists every active collection block in the workspace (full-page, sidebar-hidden, and inline
 * embedded collections) for Select / Multi-select dynamic source lists.
 */
export function listSelectableCollections(
  allNodes: TrackrNode[] | undefined,
  allBlocks: PageBlock[] | undefined,
  excludeBlockId?: number,
): SelectableCollectionOption[] {
  if (!allNodes || !allBlocks) return [];
  const nodesById = getNodeByIdMap(allNodes);
  const activeColBlocks = allBlocks.filter((b) => {
    if (b.kind !== "collection") return false;
    if (excludeBlockId !== undefined && b.id === excludeBlockId) return false;
    const host = nodesById.get(b.container_id);
    if (!host || isTrashedNode(host) || isTemplateNode(host)) return false;
    return true;
  });
  const labels = disambiguatedLabels(activeColBlocks, nodesById);
  const out: SelectableCollectionOption[] = [];
  for (const blk of activeColBlocks) {
    const host = nodesById.get(blk.container_id);
    if (!host) continue;
    const cfg = parseFlatDcf(blk.config_dcf);
    const shortTitle = (cfg.title || "").trim() || host.title || "Collection";
    const baseLabel = labels.get(blk.id) ?? shortTitle;
    const embedded = !isCollectionPage(host);
    const backing = isBackingList(host);
    const hidden = isSidebarHidden(host);
    const tags: string[] = [];
    if (embedded) tags.push("embedded");
    if (backing) tags.push("private");
    else if (hidden) tags.push("hidden");
    const suffix = tags.length > 0 ? ` (${tags.join(", ")})` : "";
    const itemCount = resolveCollectionNodes(blk, allNodes, allBlocks).length;
    out.push({
      blockId: blk.id,
      containerId: blk.container_id,
      label: `${baseLabel}${suffix}`,
      shortTitle,
      embedded,
      hidden,
      backing,
      itemCount,
    });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
}

/**
 * Resolves dynamic linkable `[[Title]]` choices for a Select / Multi-select field backed by a
 * source collection (`@source(<blockId>)`).
 */
export function resolveDynamicSelectChoices(
  field: Pick<FormField, "doc"> | number | null | undefined,
  allNodes: TrackrNode[] | undefined,
  allBlocks: PageBlock[] | undefined,
): { sourceBlock: PageBlock | null; sourceTitle: string; choices: string[] } {
  const sourceId = typeof field === "number" ? field : selectSourceCollectionIdOf(field);
  if (!sourceId || !allNodes || !allBlocks) {
    return { sourceBlock: null, sourceTitle: "", choices: [] };
  }
  const nodesById = getNodeByIdMap(allNodes);
  const sourceBlock =
    allBlocks.find((b) => b.id === sourceId && b.kind === "collection") ??
    allBlocks.find((b) => b.container_id === sourceId && b.kind === "collection") ??
    null;
  if (!sourceBlock) return { sourceBlock: null, sourceTitle: "", choices: [] };
  const host = nodesById.get(sourceBlock.container_id);
  if (host && (isTrashedNode(host) || isTemplateNode(host))) {
    return { sourceBlock: null, sourceTitle: "", choices: [] };
  }
  const cfg = parseFlatDcf(sourceBlock.config_dcf);
  const sourceTitle = (cfg.title || "").trim() || host?.title || "Collection";
  const items = resolveCollectionNodes(sourceBlock, allNodes, allBlocks);
  const seen = new Set<string>();
  const choices: string[] = [];
  for (const item of items) {
    const title = (item.title || "").trim();
    if (!title) continue;
    const opt = formatWikilinkOption(title);
    if (!opt) continue;
    const low = opt.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    choices.push(opt);
  }
  return { sourceBlock, sourceTitle, choices };
}

/**
 * Returns the set of collection block IDs currently referenced as a dynamic Select / Multi-select
 * source list by any active (non-trashed) collection block or workspace model field.
 */
export function collectReferencedSourceBlockIds(
  allNodes: TrackrNode[] | undefined,
  allBlocks: PageBlock[] | undefined,
  formsByModel?: Record<string, ModelForm> | null,
): Set<number> {
  const out = new Set<number>();
  if (allBlocks && allBlocks.length > 0) {
    const nodesById = allNodes ? getNodeByIdMap(allNodes) : null;
    for (const blk of allBlocks) {
      if (blk.kind !== "collection") continue;
      if (nodesById) {
        const host = nodesById.get(blk.container_id);
        if (host && isTrashedNode(host)) continue;
      }
      const cfg = parseFlatDcf(blk.config_dcf);
      for (const spec of parseCollectionFields(cfg)) {
        const srcId = selectSourceCollectionIdOf(spec);
        if (srcId) out.add(srcId);
      }
    }
  }
  if (formsByModel) {
    for (const form of Object.values(formsByModel)) {
      for (const field of form.fields) {
        const srcId = selectSourceCollectionIdOf(field);
        if (srcId) out.add(srcId);
      }
    }
  }
  return out;
}

/**
 * Returns the set of container page IDs whose collection block is currently referenced by at least
 * one active Select / Multi-select property or model field.
 */
export function collectReferencedBackingNodeIds(
  allNodes: TrackrNode[] | undefined,
  allBlocks: PageBlock[] | undefined,
  formsByModel?: Record<string, ModelForm> | null,
): Set<number> {
  const refBlockIds = collectReferencedSourceBlockIds(allNodes, allBlocks, formsByModel);
  const out = new Set<number>();
  if (refBlockIds.size === 0 || !allBlocks) return out;
  for (const blk of allBlocks) {
    if (blk.kind !== "collection") continue;
    if (refBlockIds.has(blk.id) || refBlockIds.has(blk.container_id)) {
      out.add(blk.container_id);
    }
  }
  return out;
}

/**
 * True when a private backing list page has no active items, no active child pages, no user-written
 * body text, and no extra blocks besides its own primary collection block.
 */
export function isBackingListNodeEmpty(
  sourceBlock: PageBlock,
  backingNode: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: PageBlock[],
): boolean {
  if (resolveCollectionNodes(sourceBlock, allNodes, allBlocks).length > 0) return false;
  if (allNodes.some((n) => n.parent_id === backingNode.id && !isTrashedNode(n))) return false;
  if (allBlocks.some((b) => b.container_id === backingNode.id && b.id !== sourceBlock.id)) return false;
  const cleanedBody = (backingNode.body_md || "")
    .replace(/^\s*::block\[\d+\]\s*$/gm, "")
    .trim();
  return cleanedBody.length === 0;
}

// --- Relations, wikilinks and backlinks ---

export function parseRelationIds(rawVal: PropValue | undefined): number[] {
  if (rawVal === undefined || rawVal === null || rawVal === "" || rawVal === false) return [];
  if (typeof rawVal === "number") {
    return Number.isFinite(rawVal) && rawVal > 0 ? [rawVal] : [];
  }
  const seen = new Set<number>();
  const out: number[] = [];
  for (const part of String(rawVal).split(/[\s,]+/)) {
    const id = Number(part.trim());
    if (Number.isFinite(id) && id > 0 && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export function formatRelationIds(ids: readonly number[]): PropValue {
  const clean: number[] = [];
  const seen = new Set<number>();
  for (const id of ids) {
    if (Number.isFinite(id) && id > 0 && !seen.has(id)) {
      seen.add(id);
      clean.push(id);
    }
  }
  if (clean.length === 0) return "";
  if (clean.length === 1) return clean[0];
  return clean.join(",");
}

export function relationCandidates(
  allNodes: TrackrNode[],
  target: string,
  excludeId?: number,
): TrackrNode[] {
  return allNodes.filter((n) => {
    if (excludeId !== undefined && n.id === excludeId) return false;
    if (isTrashedNode(n) || isTemplateNode(n)) return false;
    if (!target || target === "any" || target === "page" || target === "*") return true;
    return n.models.includes(target);
  });
}

/**
 * Returns every active page in the workspace (pages, collections, canvases, rows)
 * so relations can link to anything. If a preferred model name is given, pages with
 * that model are sorted to the top while all other pages remain linkable below.
 */
export function relationCandidatesAny(
  allNodes: TrackrNode[],
  preferredTarget?: string,
  excludeId?: number,
): TrackrNode[] {
  const pref = (preferredTarget || "").trim().toLowerCase();
  const hasPref = Boolean(pref && pref !== "any" && pref !== "page" && pref !== "*");
  const active = allNodes.filter((n) => {
    if (excludeId !== undefined && n.id === excludeId) return false;
    if (isTrashedNode(n) || isTemplateNode(n)) return false;
    return true;
  });
  return active.sort((a, b) => {
    if (hasPref) {
      const am = a.models.some((m) => m.toLowerCase() === pref) ? 0 : 1;
      const bm = b.models.some((m) => m.toLowerCase() === pref) ? 0 : 1;
      if (am !== bm) return am - bm;
    }
    return (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" });
  });
}

export function resolveRelationNodes(
  allNodes: TrackrNode[] | ReadonlyMap<number, TrackrNode>,
  rawVal: PropValue | undefined,
): TrackrNode[] {
  const ids = parseRelationIds(rawVal);
  if (ids.length === 0) return [];
  const map = allNodes instanceof Map ? allNodes : getNodeByIdMap(allNodes as TrackrNode[]);
  const out: TrackrNode[] = [];
  for (const id of ids) {
    const hit = map.get(id);
    if (hit) out.push(hit);
  }
  return out;
}

export function resolveRelationNode(
  allNodes: TrackrNode[] | ReadonlyMap<number, TrackrNode>,
  rawVal: PropValue | undefined,
): TrackrNode | null {
  return resolveRelationNodes(allNodes, rawVal)[0] ?? null;
}

/**
 * Page titles linked from `md`: `[[Page]]`, `[[Page|Alias]]`, `[[Page#Heading]]` and
 * `[[Page#^block]]` all count as links to "Page"; same-page `[[#Heading]]` refs are skipped.
 */
export function extractWikilinks(md: string): string[] {
  const out: string[] = [];
  const regex = /\[\[([^\[\]|\n]+)(?:\|[^\]\n]*)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(md)) !== null) {
    const page = parseWikilinkRef(m[1]).page;
    if (page) out.push(page);
  }
  return out;
}

/**
 * If `raw` is a standalone wikilink value like `[[Acme Corp]]` or `[[Acme Corp|Acme]]`,
 * returns `{ target, label }`. Otherwise returns null.
 */
export function parseWikilinkValue(raw: string): { target: string; label: string } | null {
  const s = (raw || "").trim();
  const m = s.match(/^\[\[([^\[\]\n]+)\]\]$/);
  if (!m) return null;
  const inner = m[1].trim();
  if (!inner) return null;
  const pipeIdx = inner.indexOf("|");
  const rawTarget = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
  const target = parseWikilinkRef(rawTarget).page || rawTarget;
  const label = (pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : target).trim();
  if (!target) return null;
  return { target, label: label || target };
}

/** Formats a title or partial `[[title]]` as a canonical `[[Title]]` option string. */
export function formatWikilinkOption(raw: string): string {
  const clean = (raw || "")
    .trim()
    .replace(/^\[\[/, "")
    .replace(/\]\]$/, "")
    .replace(/,/g, "")
    .trim();
  return clean ? `[[${clean}]]` : "";
}

/** Strips `[[Target]]` / `[[Target|Alias]]` brackets for clean display in headers, bands, and pills. */
export function displayWikilinkLabel(raw: string): string {
  if (!raw || !raw.includes("[[")) return raw;
  return raw.replace(/\[\[([^\[\]\n]+)\]\]/g, (_m, inner: string) => {
    const trimmed = inner.trim();
    const pipeIdx = trimmed.indexOf("|");
    if (pipeIdx >= 0) {
      const alias = trimmed.slice(pipeIdx + 1).trim();
      if (alias) return alias;
    }
    const rawTarget = (pipeIdx >= 0 ? trimmed.slice(0, pipeIdx) : trimmed).trim();
    return parseWikilinkRef(rawTarget).page || rawTarget;
  });
}

export interface UnresolvedWikilinkEntry {
  title: string;
  count: number;
  propCols: Set<string>;
}

const UNRESOLVED_IGNORED_EXT_RE =
  /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico|pdf|mp3|wav|mp4|webm|mov|csv|json|zip)$/i;

const unresolvedWikilinksCache = new WeakMap<
  readonly TrackrNode[],
  UnresolvedWikilinkEntry[]
>();

/**
 * Collects every `[[Target]]` referenced in any active node's body or properties that
 * does NOT yet have a matching page (Obsidian-style phantom / uncreated references).
 * Cached per `allNodes` snapshot so `[[` autocomplete stays O(1) after first lookup.
 */
export function getUnresolvedWikilinkTargets(
  allNodes: readonly TrackrNode[] | undefined,
): UnresolvedWikilinkEntry[] {
  if (!allNodes || allNodes.length === 0) return [];
  const link = structuralLinkMap.get(allNodes);
  if (link && link.bodyDiff.size === 0) {
    return getUnresolvedWikilinkTargets(link.structural);
  }
  const cached = unresolvedWikilinksCache.get(allNodes);
  if (cached) return cached;

  const existingTitles = getNodeTitleSet(allNodes);
  const byLow = new Map<string, UnresolvedWikilinkEntry>();

  const record = (rawTitle: string, propCol: string | null) => {
    const clean = rawTitle.trim();
    if (!clean || UNRESOLVED_IGNORED_EXT_RE.test(clean)) return;
    const low = clean.toLowerCase();
    if (existingTitles.has(low)) return;
    let entry = byLow.get(low);
    if (!entry) {
      entry = { title: clean, count: 0, propCols: new Set<string>() };
      byLow.set(low, entry);
    }
    entry.count += 1;
    if (propCol) entry.propCols.add(propCol);
  };

  for (const n of allNodes) {
    if (isTrashedNode(n) || isTemplateNode(n)) continue;
    if (n.body_md && n.body_md.includes("[[")) {
      const seenBody = new Set<string>();
      for (const t of extractWikilinks(n.body_md)) {
        const low = t.toLowerCase();
        if (seenBody.has(low)) continue;
        seenBody.add(low);
        record(t, null);
      }
    }
    if (n.props) {
      for (const [k, v] of Object.entries(n.props)) {
        if (k.startsWith("_") || typeof v !== "string" || !v.includes("[[")) continue;
        const seenProp = new Set<string>();
        for (const t of extractWikilinks(v)) {
          const low = t.toLowerCase();
          if (seenProp.has(low)) continue;
          seenProp.add(low);
          record(t, k);
        }
      }
    }
  }

  const result = Array.from(byLow.values()).sort(
    (a, b) => b.count - a.count || a.title.localeCompare(b.title, undefined, { sensitivity: "base" }),
  );
  unresolvedWikilinksCache.set(allNodes, result);
  return result;
}

export interface BacklinkSnippet {
  snippet: string;
  /** 1-based line number in the source node's body (0 for property links). */
  line: number;
  matchedText: string;
}

export interface BacklinkEntry {
  node: TrackrNode;
  via: "wikilink" | "relation";
  detail: string;
  /** Context snippet around the first occurrence of the link in the source node. */
  snippet?: string;
  /** All context snippets for every link occurrence in the source node. */
  snippets?: BacklinkSnippet[];
  /** Canonical title or alias that was matched by the wikilink. */
  matchedTarget?: string;
}

export interface OutgoingUnlinkedMention {
  targetNode: TrackrNode;
  matchedText: string;
  snippet: string;
  /** 1-based line number in `node.body_md`. */
  line: number;
  /** 0-based character offset in `node.body_md`. */
  offset: number;
}

const nodeTitleSetCache = new WeakMap<readonly TrackrNode[], Set<string>>();
const nodeTitleMapCache = new WeakMap<readonly TrackrNode[], Map<string, TrackrNode>>();
const nodeByIdMapCache = new WeakMap<readonly TrackrNode[], Map<number, TrackrNode>>();

/** O(1) cached map from node.id -> TrackrNode, shared across all collections on a page. */
export function getNodeByIdMap(
  allNodes: readonly TrackrNode[] | undefined,
): Map<number, TrackrNode> {
  if (!allNodes || allNodes.length === 0) return new Map();
  let cached = nodeByIdMapCache.get(allNodes);
  if (!cached) {
    cached = new Map<number, TrackrNode>();
    for (const n of allNodes) cached.set(n.id, n);
    nodeByIdMapCache.set(allNodes, cached);
  }
  return cached;
}

/** Parse Obsidian-style `aliases` / `alias` property on a node into clean alias strings. */
export function parseNodeAliases(node: TrackrNode): string[] {
  const raw =
    node.props?.aliases ??
    node.props?.alias ??
    node.props?.Aliases ??
    node.props?.Alias;
  if (raw === undefined || raw === null || typeof raw === "boolean") return [];
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v).trim()).filter(Boolean);
  }
  const text = String(raw).trim();
  if (!text) return [];
  if (text.startsWith("[") && text.endsWith("]")) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v).trim()).filter(Boolean);
      }
    } catch {
      // fall through to delimiter split
    }
  }
  return text
    .split(/[,\n;|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** O(1) cached set of lowercased non-template node titles + aliases, shared across all cells & editors. */
export function getNodeTitleSet(allNodes: readonly TrackrNode[] | undefined): Set<string> {
  if (!allNodes || allNodes.length === 0) return new Set();
  const key = structuralKeyOf(allNodes);
  let cached = nodeTitleSetCache.get(key);
  if (!cached) {
    cached = new Set<string>();
    for (const n of key) {
      if (isTemplateNode(n)) continue;
      const t = n.title.trim().toLowerCase();
      if (t) cached.add(t);
      for (const alias of parseNodeAliases(n)) {
        const a = alias.toLowerCase();
        if (a) cached.add(a);
      }
    }
    nodeTitleSetCache.set(key, cached);
  }
  return cached;
}

/** O(1) cached map from lowercased non-template node title or alias -> TrackrNode (titles take priority). */
export function getNodeTitleMap(
  allNodes: readonly TrackrNode[] | undefined,
): Map<string, TrackrNode> {
  if (!allNodes || allNodes.length === 0) return new Map();
  const key = structuralKeyOf(allNodes);
  let cached = nodeTitleMapCache.get(key);
  if (!cached) {
    cached = new Map<string, TrackrNode>();
    for (const n of key) {
      if (isTemplateNode(n)) continue;
      const titleKey = n.title.trim().toLowerCase();
      if (titleKey && !cached.has(titleKey)) cached.set(titleKey, n);
    }
    for (const n of key) {
      if (isTemplateNode(n)) continue;
      for (const alias of parseNodeAliases(n)) {
        const aliasKey = alias.toLowerCase();
        if (aliasKey && !cached.has(aliasKey)) cached.set(aliasKey, n);
      }
    }
    nodeTitleMapCache.set(key, cached);
  }
  return cached;
}

export type WikilinkBacklinkIndex = Map<string, { node: TrackrNode; propKey: string | null }[]>;
const wikilinkBacklinkIndexCache = new WeakMap<readonly TrackrNode[], WikilinkBacklinkIndex>();
const nodeBodyLinksCache = new WeakMap<TrackrNode, string[]>();
type RelationBacklinkIndex = Map<number, { node: TrackrNode; detail: string }[]>;
const relationBacklinkIndexCache = new WeakMap<
  readonly TrackrNode[],
  WeakMap<Record<string, ModelForm>, RelationBacklinkIndex>
>();

function bodyWikilinksFor(n: TrackrNode): string[] {
  const cached = nodeBodyLinksCache.get(n);
  if (cached) return cached;
  if (!n.body_md) {
    nodeBodyLinksCache.set(n, []);
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  if (explicitView(n) === "canvas") {
    for (const title of extractCanvasLinkedTitles(n.body_md)) {
      const low = title.toLowerCase();
      if (!seen.has(low)) {
        seen.add(low);
        out.push(low);
      }
    }
    nodeBodyLinksCache.set(n, out);
    return out;
  }
  if (!n.body_md.includes("[[")) {
    nodeBodyLinksCache.set(n, []);
    return [];
  }
  for (const l of extractWikilinks(n.body_md)) {
    const low = l.toLowerCase();
    if (!seen.has(low)) {
      seen.add(low);
      out.push(low);
    }
  }
  nodeBodyLinksCache.set(n, out);
  return out;
}

function buildWikilinkBacklinkIndex(nodes: readonly TrackrNode[]): WikilinkBacklinkIndex {
  const index: WikilinkBacklinkIndex = new Map();
  const push = (targetLow: string, node: TrackrNode, propKey: string | null) => {
    let list = index.get(targetLow);
    if (!list) {
      list = [];
      index.set(targetLow, list);
    }
    list.push({ node, propKey });
  };
  for (const n of nodes) {
    for (const low of bodyWikilinksFor(n)) {
      push(low, n, null);
    }
    const propsObj = n.props;
    if (propsObj) {
      for (const [k, v] of Object.entries(propsObj)) {
        if (k.startsWith("_") || typeof v !== "string" || !v.includes("[[")) continue;
        const seenProp = new Set<string>();
        for (const l of extractWikilinks(v)) {
          const low = l.toLowerCase();
          if (!seenProp.has(low)) {
            seenProp.add(low);
            push(low, n, k);
          }
        }
      }
    }
  }
  return index;
}

export function getWikilinkBacklinkIndex(allNodes: readonly TrackrNode[]): WikilinkBacklinkIndex {
  const link = structuralLinkMap.get(allNodes);
  if (link && link.bodyDiff.size === 0) {
    return getWikilinkBacklinkIndex(link.structural);
  }
  let index = wikilinkBacklinkIndexCache.get(allNodes);
  if (index) return index;
  index = buildWikilinkBacklinkIndex(allNodes);
  wikilinkBacklinkIndexCache.set(allNodes, index);
  return index;
}

function parseRelationTargetIds(rawVal: PropValue | undefined): number[] {
  if (rawVal === undefined || rawVal === null || rawVal === "" || rawVal === false) return [];
  if (typeof rawVal === "number") {
    return Number.isFinite(rawVal) && rawVal > 0 ? [rawVal] : [];
  }
  const parts = String(rawVal).split(/[\s,]+/);
  const ids: number[] = [];
  for (const p of parts) {
    if (!p) continue;
    const n = Number(p);
    if (Number.isFinite(n) && n > 0 && !ids.includes(n)) ids.push(n);
  }
  return ids;
}

function getRelationBacklinkIndex(
  allNodes: readonly TrackrNode[],
  formsByModel: Record<string, ModelForm>,
): RelationBacklinkIndex {
  const key = structuralKeyOf(allNodes);
  let byForm = relationBacklinkIndexCache.get(key);
  if (!byForm) {
    byForm = new WeakMap();
    relationBacklinkIndexCache.set(key, byForm);
  }
  let index = byForm.get(formsByModel);
  if (index) return index;
  index = new Map();
  const relFieldsByModel = new Map<string, string[]>();
  for (const [mName, form] of Object.entries(formsByModel)) {
    const rels = form.fields.filter((f) => Boolean(relationTargetOf(f))).map((f) => f.name);
    if (rels.length > 0) relFieldsByModel.set(mName, rels);
  }
  if (relFieldsByModel.size > 0) {
    for (const n of key) {
      if (n.models.length === 0) continue;
      for (const mName of n.models) {
        const rels = relFieldsByModel.get(mName);
        if (!rels) continue;
        for (const fName of rels) {
          const ids = parseRelationTargetIds(n.props[fName]);
          for (const targetId of ids) {
            if (targetId === n.id) continue;
            let list = index.get(targetId);
            if (!list) {
              list = [];
              index.set(targetId, list);
            }
            list.push({ node: n, detail: `${mName}.${fName}` });
          }
        }
      }
    }
  }
  byForm.set(formsByModel, index);
  return index;
}

function clipLineSnippet(text: string, offset: number, matchLen: number, maxLen = 150): string {
  const lineStart = text.lastIndexOf("\n", offset) + 1;
  const rawEnd = text.indexOf("\n", offset);
  const lineEnd = rawEnd < 0 ? text.length : rawEnd;
  const line = text.slice(lineStart, lineEnd);
  const trimmed = line.trim();
  if (trimmed.length <= maxLen) return trimmed;
  const rel = Math.max(0, offset - lineStart);
  const half = Math.floor((maxLen - matchLen) / 2);
  let sliceStart = Math.max(0, rel - half);
  let sliceEnd = Math.min(line.length, sliceStart + maxLen);
  if (sliceEnd - sliceStart < maxLen) {
    sliceStart = Math.max(0, sliceEnd - maxLen);
  }
  const prefix = sliceStart > 0 ? "…" : "";
  const suffix = sliceEnd < line.length ? "…" : "";
  return `${prefix}${line.slice(sliceStart, sliceEnd).trim()}${suffix}`;
}

function lineNumberAtOffset(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function extractBodyBacklinkSnippets(
  bodyMd: string | undefined,
  matchKeys: ReadonlySet<string>,
): BacklinkSnippet[] {
  if (!bodyMd || !bodyMd.includes("[[")) return [];
  const out: BacklinkSnippet[] = [];
  const regex = /\[\[([^\[\]|\n]+)(?:\|[^\]\n]*)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(bodyMd)) !== null) {
    const page = parseWikilinkRef(m[1]).page;
    if (!page || !matchKeys.has(page.toLowerCase())) continue;
    out.push({
      snippet: clipLineSnippet(bodyMd, m.index, m[0].length),
      line: lineNumberAtOffset(bodyMd, m.index),
      matchedText: m[0],
    });
  }
  return out;
}

export function computeBacklinks(
  target: TrackrNode,
  allNodes: TrackrNode[],
  formsByModel: Record<string, ModelForm>,
): BacklinkEntry[] {
  const out: BacklinkEntry[] = [];
  const targetTitleLower = target.title.trim().toLowerCase();

  // Build lookup set of canonical title + unambiguous aliases for `target`.
  // Canonical titles of other active pages always take precedence over aliases.
  const matchKeys = new Map<string, string>(); // lowerKey -> display label
  if (targetTitleLower) {
    matchKeys.set(targetTitleLower, target.title.trim());
  }
  const aliases = parseNodeAliases(target);
  if (aliases.length > 0) {
    const titleMap = getNodeTitleMap(allNodes);
    for (const alias of aliases) {
      const low = alias.toLowerCase();
      if (!low || matchKeys.has(low)) continue;
      const owner = titleMap.get(low);
      if (!owner || owner.id === target.id) {
        matchKeys.set(low, alias);
      }
    }
  }

  // 1. O(1) lookup of body & property wikilink mentions (matching title AND aliases)
  //    from structurally-cached reverse index plus incremental overlay for bodyDiff.
  if (matchKeys.size > 0) {
    const matchKeySet = new Set(matchKeys.keys());
    const link = structuralLinkMap.get(allNodes);
    const baseKey = link ? link.structural : allNodes;
    const baseIndex = getWikilinkBacklinkIndex(baseKey);
    const bodyDiff = link?.bodyDiff;

    const seenWikilinkSources = new Set<string>();
    const addWikilinkHit = (srcNode: TrackrNode, propKey: string | null, matchedLow: string) => {
      if (srcNode.id === target.id) return;
      const dedupeKey = `${srcNode.id}:${propKey ?? ""}`;
      if (seenWikilinkSources.has(dedupeKey)) return;
      seenWikilinkSources.add(dedupeKey);

      const matchedLabel = matchKeys.get(matchedLow) ?? target.title;
      const isAliasMatch = matchedLow !== targetTitleLower;
      const linkDisplay = isAliasMatch ? `[[${matchedLabel}]]` : `[[${target.title}]]`;

      if (propKey) {
        const rawProp = String(srcNode.props?.[propKey] ?? "");
        const propSnippet = `${propKey}: ${rawProp}`.trim();
        out.push({
          node: srcNode,
          via: "wikilink",
          detail: `${propKey}: ${linkDisplay}`,
          snippet: propSnippet,
          snippets: [{ snippet: propSnippet, line: 0, matchedText: linkDisplay }],
          matchedTarget: matchedLabel,
        });
        return;
      }

      const snippets = extractBodyBacklinkSnippets(srcNode.body_md, matchKeySet);
      out.push({
        node: srcNode,
        via: "wikilink",
        detail: linkDisplay,
        snippet: snippets[0]?.snippet,
        snippets: snippets.length > 0 ? snippets : undefined,
        matchedTarget: matchedLabel,
      });
    };

    for (const key of matchKeys.keys()) {
      const hits = baseIndex.get(key);
      if (!hits) continue;
      for (const h of hits) {
        if (h.node.id === target.id) continue;
        if (bodyDiff && bodyDiff.has(h.node.id)) continue;
        addWikilinkHit(h.node, h.propKey, key);
      }
    }

    if (bodyDiff && bodyDiff.size > 0) {
      for (const fresh of bodyDiff.values()) {
        if (fresh.id === target.id) continue;
        for (const low of bodyWikilinksFor(fresh)) {
          if (matchKeySet.has(low)) {
            addWikilinkHit(fresh, null, low);
            break;
          }
        }
        const propsObj = fresh.props;
        if (propsObj) {
          for (const [k, v] of Object.entries(propsObj)) {
            if (k.startsWith("_") || typeof v !== "string" || !v.includes("[[")) continue;
            for (const l of extractWikilinks(v)) {
              const low = l.toLowerCase();
              if (matchKeySet.has(low)) {
                addWikilinkHit(fresh, k, low);
                break;
              }
            }
          }
        }
      }
    }
  }

  // 2. O(1) lookup of typed Model relation fields (including comma/space-separated multi-relations)
  const relHits = getRelationBacklinkIndex(allNodes, formsByModel).get(target.id);
  if (relHits) {
    for (const h of relHits) {
      if (h.node.id === target.id) continue;
      out.push({ node: h.node, via: "relation", detail: h.detail });
    }
  }

  return out;
}

const OUTGOING_MENTION_EXCLUDED_RE =
  /^(?:---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))|```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|%%[\s\S]*?%%|!?\[\[[^\]\n]+\]\]|!?\[[^\]\n]*\]\([^)\n]+\)|https?:\/\/\S+|:::trackr-(?:embed|row)\b[^\n]*:::|^:::trackr-row\b[^\n]*$|^:::$|^\s*::block\[\d+\]\s*$/gm;

function escapeMentionRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /[A-Za-z0-9_]/.test(ch));
}

/**
 * Finds plain-text occurrences of OTHER active nodes' titles or aliases inside
 * `node.body_md` that are NOT already inside `[[...]]`, markdown links/images,
 * code blocks, inline code, comments, URLs, embed markers, or YAML frontmatter.
 */
export function computeOutgoingUnlinkedMentions(
  node: TrackrNode,
  allNodes: readonly TrackrNode[],
  limit = 100,
): OutgoingUnlinkedMention[] {
  const body = node.body_md;
  if (!body || body.length < 3 || explicitView(node) === "canvas") return [];
  const lowerBody = body.toLowerCase();

  // Map lowercased term -> targetNode (canonical titles take precedence over aliases).
  const termToNode = new Map<string, { term: string; node: TrackrNode }>();
  for (const cand of allNodes) {
    if (
      cand.id === node.id ||
      isTrashedNode(cand) ||
      isTemplateNode(cand) ||
      isBackingList(cand)
    ) {
      continue;
    }
    const title = cand.title.trim();
    if (title.length >= 3) {
      const low = title.toLowerCase();
      if (lowerBody.includes(low) && !termToNode.has(low)) {
        termToNode.set(low, { term: title, node: cand });
      }
    }
  }
  for (const cand of allNodes) {
    if (
      cand.id === node.id ||
      isTrashedNode(cand) ||
      isTemplateNode(cand) ||
      isBackingList(cand)
    ) {
      continue;
    }
    for (const alias of parseNodeAliases(cand)) {
      if (alias.length < 3) continue;
      const low = alias.toLowerCase();
      if (lowerBody.includes(low) && !termToNode.has(low)) {
        termToNode.set(low, { term: alias, node: cand });
      }
    }
  }

  if (termToNode.size === 0) return [];

  // Longest terms first so multi-word titles win over shorter prefixes/substrings.
  const sortedTerms = Array.from(termToNode.values())
    .map((entry) => entry.term)
    .sort((a, b) => b.length - a.length);

  // Collect excluded spans (frontmatter, code blocks, inline code, links, comments, URLs, embeds).
  const excluded: [number, number][] = [];
  const fmMatch = body.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
  if (fmMatch) excluded.push([0, fmMatch[0].length]);
  OUTGOING_MENTION_EXCLUDED_RE.lastIndex = 0;
  let ex: RegExpExecArray | null;
  while ((ex = OUTGOING_MENTION_EXCLUDED_RE.exec(body)) !== null) {
    excluded.push([ex.index, ex.index + ex[0].length]);
  }
  const isExcluded = (start: number, end: number) =>
    excluded.some(([a, b]) => start < b && end > a);

  const pattern = new RegExp(`(${sortedTerms.map(escapeMentionRegExp).join("|")})`, "gi");
  const results: OutgoingUnlinkedMention[] = [];
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(body)) !== null) {
    const start = m.index;
    const matchedText = m[0];
    const end = start + matchedText.length;
    if (isExcluded(start, end)) continue;

    // Respect word boundaries for alphanumeric edges while still matching punctuation titles (e.g. C++, Node.js).
    const firstCh = matchedText[0];
    const lastCh = matchedText[matchedText.length - 1];
    if (isWordChar(firstCh) && isWordChar(body[start - 1])) continue;
    if (isWordChar(lastCh) && isWordChar(body[end])) continue;

    const entry = termToNode.get(matchedText.toLowerCase());
    if (!entry) continue;

    results.push({
      targetNode: entry.node,
      matchedText,
      snippet: clipLineSnippet(body, start, matchedText.length),
      line: lineNumberAtOffset(body, start),
      offset: start,
    });
    if (results.length >= limit) break;
  }

  return results;
}

/**
 * Replaces one or more outgoing unlinked mentions in `body` with `[[Target]]`
 * (or `[[Target|matchedText]]` when matched text differs from canonical title),
 * applying edits from highest offset to lowest so indices stay valid.
 */
export function linkOutgoingUnlinkedMentions(
  body: string,
  mentions: ReadonlyArray<Pick<OutgoingUnlinkedMention, "offset" | "matchedText" | "targetNode">>,
): string {
  if (!body || mentions.length === 0) return body;
  const sorted = [...mentions].sort((a, b) => b.offset - a.offset);
  let next = body;
  let lastStart = Infinity;
  for (const m of sorted) {
    const end = m.offset + m.matchedText.length;
    if (m.offset < 0 || end > next.length || end > lastStart) continue;
    const actual = next.slice(m.offset, end);
    if (actual.toLowerCase() !== m.matchedText.toLowerCase()) continue;
    const canonical = m.targetNode.title.trim();
    const replacement =
      actual === canonical ? `[[${canonical}]]` : `[[${canonical}|${actual}]]`;
    next = `${next.slice(0, m.offset)}${replacement}${next.slice(end)}`;
    lastStart = m.offset;
  }
  return next;
}

// --- Reverse / Two-Way Relations ---

export interface IncomingRelationGroup {
  key: string;
  sourceLabel: string;
  fieldName: string;
  sourceModel?: string;
  sourceBlock?: PageBlock;
  /** Parent container where newly created linked items should be created. */
  createParentId?: number;
  /** Extra props applied when creating a linked item in a collection block (e.g. `_collection_tag`). */
  createExtraProps?: Record<string, PropValue>;
  /** Relation target hint (e.g. "Project", "any"). */
  relationTarget: string;
  /** Active pages pointing to `target.id` via `fieldName`. */
  items: TrackrNode[];
  /** Active unlinked candidates in the same source collection/model that can be attached. */
  candidates: TrackrNode[];
}

/** Appends `targetId` to a single or comma-separated multi-relation property value. */
export function appendRelationTarget(
  rawVal: PropValue | undefined,
  targetId: number,
): PropValue {
  const ids = parseRelationIds(rawVal);
  if (!ids.includes(targetId)) ids.push(targetId);
  return formatRelationIds(ids);
}

/** Removes `targetId` from a single or comma-separated multi-relation property value. */
export function removeRelationTarget(
  rawVal: PropValue | undefined,
  targetId: number,
): PropValue {
  const next = parseRelationIds(rawVal).filter((id) => id !== targetId);
  return formatRelationIds(next);
}

function relationTargetMatchesNode(relationTarget: string, target: TrackrNode): boolean {
  const want = relationTarget.trim().toLowerCase();
  if (!want || want === "any" || want === "page" || want === "*") return false;
  return target.models.some((m) => m.trim().toLowerCase() === want);
}

/**
 * Computes structured incoming / reverse relation groups pointing at `target`,
 * spanning both typed Model relation fields and Collection-scoped relation columns.
 *
 * Includes any relation source that either already links to `target` OR explicitly
 * targets one of `target`'s models (so users can attach or create linked items
 * right from a fresh target page).
 */
export function computeIncomingRelations(
  target: TrackrNode,
  allNodes: TrackrNode[],
  formsByModel: Record<string, ModelForm>,
  allBlocks: PageBlock[] = [],
  opts?: { sortCandidates?: boolean },
): IncomingRelationGroup[] {
  const sortCandidates = opts?.sortCandidates ?? true;
  if (isTrashedNode(target) || isTemplateNode(target)) return [];
  const groups: IncomingRelationGroup[] = [];
  const coveredModelFields = new Set<string>();
  const nodesById = getNodeByIdMap(allNodes);

  // 1. Collection-scoped relation fields (checked first so collection title + container win for create!)
  for (const blk of allBlocks) {
    if (blk.kind !== "collection") continue;
    const cfg = parseFlatDcf(blk.config_dcf);
    const fields = parseCollectionFields(cfg);
    const relSpecs = fields.filter((f) => f.type === "relation" && f.name.trim());
    if (relSpecs.length === 0) continue;

    const host = nodesById.get(blk.container_id);
    if (host && (isTrashedNode(host) || isTemplateNode(host) || isBackingList(host))) continue;

    const sourceLabel = (cfg.title || host?.title || "Collection").trim();
    const cfgModels = parseCsvStrings(cfg.models);
    const sourceModel = cfgModels.length === 1 ? cfgModels[0] : undefined;
    const srcContainers = parseCsvIds(cfg.source_containers);
    const createParentId = srcContainers[0] ?? blk.container_id;
    const createExtraProps: Record<string, PropValue> = {};
    if (cfg.collection_tag && cfg.collection_tag.trim()) {
      createExtraProps._collection_tag = cfg.collection_tag.trim();
    }

    const pool = resolveCollectionNodes(blk, allNodes, allBlocks).filter(
      (n) => n.id !== target.id && !isTrashedNode(n) && !isTemplateNode(n),
    );

    for (const spec of relSpecs) {
      const fieldName = spec.name.trim();
      const relTarget = (spec.relationTarget || "any").trim() || "any";
      const items: TrackrNode[] = [];
      const candidates: TrackrNode[] = [];
      for (const n of pool) {
        if (parseRelationIds(n.props[fieldName]).includes(target.id)) {
          items.push(n);
        } else {
          candidates.push(n);
        }
      }
      const matchesSchema = relationTargetMatchesNode(relTarget, target);
      if (items.length === 0 && !matchesSchema) continue;

      if (sourceModel) {
        coveredModelFields.add(`${sourceModel.toLowerCase()}::${fieldName.toLowerCase()}`);
      }
      items.sort((a, b) => (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" }));
      if (sortCandidates) {
        candidates.sort((a, b) => (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" }));
      }
      groups.push({
        key: `col:${blk.id}:${fieldName}`,
        sourceLabel,
        fieldName,
        sourceModel,
        sourceBlock: blk,
        createParentId,
        createExtraProps: Object.keys(createExtraProps).length > 0 ? createExtraProps : undefined,
        relationTarget: relTarget,
        items,
        candidates,
      });
    }
  }

  // 2. Typed Model relation fields not already represented by a single-model collection column
  const activeNodes = allNodes.filter((n) => n.id !== target.id && !isTrashedNode(n) && !isTemplateNode(n));
  for (const [modelName, form] of Object.entries(formsByModel)) {
    for (const field of form.fields) {
      const relTarget = relationTargetOf(field);
      if (!relTarget) continue;
      const sig = `${modelName.toLowerCase()}::${field.name.toLowerCase()}`;
      if (coveredModelFields.has(sig)) continue;

      const items: TrackrNode[] = [];
      const candidates: TrackrNode[] = [];
      for (const n of activeNodes) {
        if (!n.models.includes(modelName)) continue;
        if (parseRelationIds(n.props[field.name]).includes(target.id)) {
          items.push(n);
        } else {
          candidates.push(n);
        }
      }
      const matchesSchema = relationTargetMatchesNode(relTarget, target);
      if (items.length === 0 && !matchesSchema) continue;

      items.sort((a, b) => (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" }));
      if (sortCandidates) {
        candidates.sort((a, b) => (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" }));
      }
      groups.push({
        key: `model:${modelName}:${field.name}`,
        sourceLabel: modelName,
        fieldName: field.name,
        sourceModel: modelName,
        relationTarget: relTarget,
        items,
        candidates,
      });
    }
  }

  groups.sort(
    (a, b) =>
      b.items.length - a.items.length ||
      a.sourceLabel.localeCompare(b.sourceLabel, undefined, { sensitivity: "base" }),
  );
  return groups;
}
