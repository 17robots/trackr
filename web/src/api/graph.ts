import { parseWikilinkRef } from "../markdownHelpers";
import { peekBodyLinksRev } from "../reactive";
import { isPageTile, pageTileTargetId } from "../pageTile";
import { collectionRowView, explicitView, isCollectionPage, listsInUntaggedCollection } from "../pageView";
import { extractCanvasLinkedTitles } from "../canvasBody";
import { parseCollectionFields, parseFlatDcfReadonly, relationTargetOf, selectSourceCollectionIdOf } from "./fields";
import { getTemplatesFolderRevision, isTemplateDescendantId, isTemplateNode, isTemplatesFolderNode } from "./templates";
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

/** Ancestor title breadcrumb starting at `startId` (e.g. `node.parent_id`), cycle-safe. */
export function buildBreadcrumb(
  startId: number | null,
  byId: Map<number, TrackrNode>,
  opts?: { sep?: string; maxDepth?: number; excludeId?: number; fallbackTitle?: string },
): string {
  if (startId === null) return "";
  const sep = opts?.sep ?? " / ";
  const maxDepth = opts?.maxDepth ?? Infinity;
  const parts: string[] = [];
  const seen = new Set<number>(opts?.excludeId !== undefined ? [opts.excludeId] : []);
  let cur: number | null = startId;
  while (cur !== null && !seen.has(cur) && parts.length < maxDepth) {
    seen.add(cur);
    const n = byId.get(cur);
    if (!n) break;
    parts.unshift(opts?.fallbackTitle ? n.title || opts.fallbackTitle : n.title);
    cur = n.parent_id;
  }
  return parts.join(sep);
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
export interface StructuralLink {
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

export function structuralLinkOf(allNodes: readonly TrackrNode[]): StructuralLink | undefined {
  return structuralLinkMap.get(allNodes);
}

export interface VaultStructureIndex {
  byId: Map<number, TrackrNode>;
  byParent: Map<number | null, TrackrNode[]>;
  titleMap: Map<string, TrackrNode>;
  titleSet: Set<string>;
  /** Active (`!isTrashedNode && !isTemplateNode`) lowercased title + alias -> node map. Shares `titleMap` when no trashed nodes are present. */
  aliasIndex: Map<string, TrackrNode>;
}

const vaultStructureIndexCache = new WeakMap<readonly TrackrNode[], VaultStructureIndex>();
const nodeByIdDiffCache = new WeakMap<readonly TrackrNode[], Map<number, TrackrNode>>();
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

/**
 * Unified single-pass structural index shared across `api/graph.ts`, `vaultGraph.ts`,
 * `formulas.ts`, and `workspaceData.ts` — eliminates 6-9 duplicate ID, parent, and title/alias Maps.
 */
export function getVaultStructureIndex(
  allNodes: readonly TrackrNode[] | undefined,
): VaultStructureIndex {
  if (!allNodes || allNodes.length === 0) {
    const emptyMap = new Map<string, TrackrNode>();
    return {
      byId: new Map(),
      byParent: new Map(),
      titleMap: emptyMap,
      titleSet: new Set(),
      aliasIndex: emptyMap,
    };
  }
  const key = structuralKeyOf(allNodes);
  let cached = vaultStructureIndexCache.get(key);
  if (cached) return cached;

  const byId = new Map<number, TrackrNode>();
  const byParent = new Map<number | null, TrackrNode[]>();
  const titleMap = new Map<string, TrackrNode>();
  const titleSet = new Set<string>();
  const nodesWithAliases: Array<{ node: TrackrNode; aliases: string[]; trashed: boolean }> = [];
  let hasTrashed = false;

  for (let i = 0; i < key.length; i++) {
    const n = key[i];
    byId.set(n.id, n);
    let kids = byParent.get(n.parent_id);
    if (!kids) {
      kids = [];
      byParent.set(n.parent_id, kids);
    }
    kids.push(n);

    if (isTemplateNode(n)) continue;
    const trashed = isTrashedNode(n);
    if (trashed) hasTrashed = true;

    const titleKey = n.title.trim().toLowerCase();
    if (titleKey) {
      titleSet.add(titleKey);
      if (!titleMap.has(titleKey)) titleMap.set(titleKey, n);
    }
    const aliases = parseNodeAliases(n);
    if (aliases.length > 0) {
      nodesWithAliases.push({ node: n, aliases, trashed });
    }
  }

  for (let i = 0; i < nodesWithAliases.length; i++) {
    const { node, aliases } = nodesWithAliases[i];
    for (let j = 0; j < aliases.length; j++) {
      const aliasKey = aliases[j].toLowerCase();
      if (!aliasKey) continue;
      titleSet.add(aliasKey);
      if (!titleMap.has(aliasKey)) titleMap.set(aliasKey, node);
    }
  }

  let aliasIndex: Map<string, TrackrNode>;
  if (!hasTrashed) {
    aliasIndex = titleMap;
  } else {
    aliasIndex = new Map<string, TrackrNode>();
    for (let i = 0; i < key.length; i++) {
      const n = key[i];
      if (isTemplateNode(n) || isTrashedNode(n)) continue;
      const titleKey = n.title.trim().toLowerCase();
      if (titleKey && !aliasIndex.has(titleKey)) aliasIndex.set(titleKey, n);
    }
    for (let i = 0; i < nodesWithAliases.length; i++) {
      const { node, aliases, trashed } = nodesWithAliases[i];
      if (trashed) continue;
      for (let j = 0; j < aliases.length; j++) {
        const aliasKey = aliases[j].toLowerCase();
        if (aliasKey && !aliasIndex.has(aliasKey)) aliasIndex.set(aliasKey, node);
      }
    }
  }

  cached = { byId, byParent, titleMap, titleSet, aliasIndex };
  vaultStructureIndexCache.set(key, cached);
  return cached;
}

export function getNodesByParentMap(allNodes: readonly TrackrNode[]): Map<number | null, TrackrNode[]> {
  return getVaultStructureIndex(allNodes).byParent;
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
        const nid = pageTileTargetId(parseFlatDcfReadonly(blk.config_dcf));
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
  const cacheKey = `${block.id}:${block.container_id}:${block.kind}:${block.config_dcf}:tpl=${getTemplatesFolderRevision()}`;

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

  const cfg = parseFlatDcfReadonly(block.config_dcf);
  const byId = new Map<number, TrackrNode>();
  const { byId: blocksById, pinnedDocIds } = getBlocksIndex(allBlocks);

  // 1. Pull in items from any tied-in Collection blocks (cycle-safe union!)
  const linkedBlockIds = parseCsvIds(cfg.source_collections);
  for (const bid of linkedBlockIds) {
    const srcBlock = blocksById.get(bid);
    if (!srcBlock) continue;
    // Reuse root cache for non-cyclic children when possible
    const subKey = `${srcBlock.id}:${srcBlock.container_id}:${srcBlock.kind}:${srcBlock.config_dcf}:tpl=${getTemplatesFolderRevision()}`;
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

    // Never include saved Page or Collection Template nodes in regular collections.
    // Collections that themselves live inside the Templates folder (such as a
    // Collection template with sample rows, or Templates switched to Collection view)
    // still list their own local/subtree children.
    const inTemplatesSubtree =
      scope !== "global" &&
      explicitPages.length === 0 &&
      (isTemplatesFolderNode(block.container_id) || isTemplateDescendantId(block.container_id));
    list = list.filter((n) => !isTrashedNode(n) && (inTemplatesSubtree || !isTemplateNode(n)));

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
  const cfg = parseFlatDcfReadonly(blk.config_dcf);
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
  const cacheKey = `${block.id}:${block.container_id}:${block.kind}:${block.config_dcf}:tpl=${getTemplatesFolderRevision()}`;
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
  const cfg = parseFlatDcfReadonly(block.config_dcf);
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
      const cbCfg = parseFlatDcfReadonly(cb.config_dcf);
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
    const cfg = parseFlatDcfReadonly(blk.config_dcf);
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
  const cfg = parseFlatDcfReadonly(sourceBlock.config_dcf);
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
      const cfg = parseFlatDcfReadonly(blk.config_dcf);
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

interface NodeUnresolvedTargetsEntry {
  body: string;
  props: TrackrNode["props"];
  bodyTargets: Array<{ clean: string; low: string }>;
  propTargets: Array<{ propCol: string; clean: string; low: string }>;
}

const nodeUnresolvedTargetsCache = new WeakMap<TrackrNode, NodeUnresolvedTargetsEntry>();

function getNodeUnresolvedTargets(n: TrackrNode): NodeUnresolvedTargetsEntry {
  const body = n.body_md ?? "";
  const props = n.props;
  const hit = nodeUnresolvedTargetsCache.get(n);
  if (hit && hit.body === body && hit.props === props) return hit;

  const bodyTargets: Array<{ clean: string; low: string }> = [];
  if (body && body.includes("[[")) {
    const seenBody = new Set<string>();
    for (const t of extractWikilinks(body)) {
      const clean = t.trim();
      if (!clean || UNRESOLVED_IGNORED_EXT_RE.test(clean)) continue;
      const low = clean.toLowerCase();
      if (seenBody.has(low)) continue;
      seenBody.add(low);
      bodyTargets.push({ clean, low });
    }
  }

  const propTargets: Array<{ propCol: string; clean: string; low: string }> = [];
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith("_") || typeof v !== "string" || !v.includes("[[")) continue;
      const seenProp = new Set<string>();
      for (const t of extractWikilinks(v)) {
        const clean = t.trim();
        if (!clean || UNRESOLVED_IGNORED_EXT_RE.test(clean)) continue;
        const low = clean.toLowerCase();
        if (seenProp.has(low)) continue;
        seenProp.add(low);
        propTargets.push({ propCol: k, clean, low });
      }
    }
  }

  const entry: NodeUnresolvedTargetsEntry = { body, props, bodyTargets, propTargets };
  nodeUnresolvedTargetsCache.set(n, entry);
  return entry;
}

function sameWikilinkTargetList(
  a: readonly { low: string }[],
  b: readonly { low: string }[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].low !== b[i].low) return false;
  }
  return true;
}

const unresolvedWikilinksCache = new WeakMap<
  readonly TrackrNode[],
  { rev: number; entries: UnresolvedWikilinkEntry[] }
>();

/**
 * Collects every `[[Target]]` referenced in any active node's body or properties that
 * does NOT yet have a matching page (phantom / uncreated references).
 * Uses per-node WeakMap caching + structural diff fast-path so editing one note never
 * re-parses the entire vault.
 */
export function getUnresolvedWikilinkTargets(
  allNodes: readonly TrackrNode[] | undefined,
): UnresolvedWikilinkEntry[] {
  if (!allNodes || allNodes.length === 0) return [];
  const rev = peekBodyLinksRev();
  const cached = unresolvedWikilinksCache.get(allNodes);
  if (cached && cached.rev === rev) return cached.entries;

  const link = structuralLinkMap.get(allNodes);
  if (link) {
    if (link.bodyDiff.size === 0) {
      const base = getUnresolvedWikilinkTargets(link.structural);
      unresolvedWikilinksCache.set(allNodes, { rev, entries: base });
      return base;
    }
    const baseById = getNodeByIdMap(link.structural);
    let bodyLinksChanged = false;
    for (const fresh of link.bodyDiff.values()) {
      if (isTrashedNode(fresh) || isTemplateNode(fresh)) continue;
      const prev = baseById.get(fresh.id);
      if (
        !prev ||
        !sameWikilinkTargetList(
          getNodeUnresolvedTargets(fresh).bodyTargets,
          getNodeUnresolvedTargets(prev).bodyTargets,
        )
      ) {
        bodyLinksChanged = true;
        break;
      }
    }
    if (!bodyLinksChanged) {
      const base = getUnresolvedWikilinkTargets(link.structural);
      unresolvedWikilinksCache.set(allNodes, { rev, entries: base });
      return base;
    }
  }

  const existingTitles = getNodeTitleSet(allNodes);
  const byLow = new Map<string, UnresolvedWikilinkEntry>();

  const record = (clean: string, low: string, propCol: string | null) => {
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
    const targets = getNodeUnresolvedTargets(n);
    const bt = targets.bodyTargets;
    for (let i = 0; i < bt.length; i++) {
      record(bt[i].clean, bt[i].low, null);
    }
    const pt = targets.propTargets;
    for (let i = 0; i < pt.length; i++) {
      record(pt[i].clean, pt[i].low, pt[i].propCol);
    }
  }

  const result = Array.from(byLow.values()).sort(
    (a, b) => b.count - a.count || a.title.localeCompare(b.title, undefined, { sensitivity: "base" }),
  );
  unresolvedWikilinksCache.set(allNodes, { rev, entries: result });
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

/** O(1) cached map from node.id -> TrackrNode, shared via `getVaultStructureIndex`. */
export function getNodeByIdMap(
  allNodes: readonly TrackrNode[] | undefined,
): Map<number, TrackrNode> {
  if (!allNodes || allNodes.length === 0) return new Map();
  const link = structuralLinkMap.get(allNodes);
  if (!link || link.bodyDiff.size === 0) {
    return getVaultStructureIndex(allNodes).byId;
  }
  let cached = nodeByIdDiffCache.get(allNodes);
  if (!cached) {
    cached = new Map(getVaultStructureIndex(link.structural).byId);
    for (const [id, n] of link.bodyDiff) cached.set(id, n);
    nodeByIdDiffCache.set(allNodes, cached);
  }
  return cached;
}

/** Parse `aliases` / `alias` property on a node into clean alias strings. */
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

/** O(1) cached set of lowercased non-template node titles + aliases, shared via `getVaultStructureIndex`. */
export function getNodeTitleSet(allNodes: readonly TrackrNode[] | undefined): Set<string> {
  return getVaultStructureIndex(allNodes).titleSet;
}

/** O(1) cached map from lowercased non-template node title or alias -> TrackrNode (titles take priority). */
export function getNodeTitleMap(
  allNodes: readonly TrackrNode[] | undefined,
): Map<string, TrackrNode> {
  return getVaultStructureIndex(allNodes).titleMap;
}

export type WikilinkBacklinkIndex = Map<string, { node: TrackrNode; propKey: string | null }[]>;
const wikilinkBacklinkIndexCache = new WeakMap<
  readonly TrackrNode[],
  { rev: number; index: WikilinkBacklinkIndex }
>();
const nodeBodyLinksCache = new WeakMap<TrackrNode, { body: string; links: string[] }>();
type RelationBacklinkIndex = Map<number, { node: TrackrNode; detail: string }[]>;
const relationBacklinkIndexCache = new WeakMap<
  readonly TrackrNode[],
  WeakMap<Record<string, ModelForm>, RelationBacklinkIndex>
>();

function bodyWikilinksFor(n: TrackrNode): string[] {
  const body = n.body_md ?? "";
  const cached = nodeBodyLinksCache.get(n);
  if (cached && cached.body === body) return cached.links;
  if (!body) {
    nodeBodyLinksCache.set(n, { body, links: [] });
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  if (explicitView(n) === "canvas") {
    for (const title of extractCanvasLinkedTitles(body)) {
      const low = title.toLowerCase();
      if (!seen.has(low)) {
        seen.add(low);
        out.push(low);
      }
    }
    nodeBodyLinksCache.set(n, { body, links: out });
    return out;
  }
  if (!body.includes("[[")) {
    nodeBodyLinksCache.set(n, { body, links: [] });
    return [];
  }
  for (const l of extractWikilinks(body)) {
    const low = l.toLowerCase();
    if (!seen.has(low)) {
      seen.add(low);
      out.push(low);
    }
  }
  nodeBodyLinksCache.set(n, { body, links: out });
  return out;
}

const nodePropLinksCache = new WeakMap<TrackrNode["props"], Array<readonly [string, string]>>();

function propWikilinksFor(propsObj: TrackrNode["props"]): Array<readonly [string, string]> {
  const cached = nodePropLinksCache.get(propsObj);
  if (cached) return cached;
  const out: Array<readonly [string, string]> = [];
  for (const [k, v] of Object.entries(propsObj)) {
    if (k.startsWith("_") || typeof v !== "string" || !v.includes("[[")) continue;
    const seenProp = new Set<string>();
    for (const l of extractWikilinks(v)) {
      const low = l.toLowerCase();
      if (!seenProp.has(low)) {
        seenProp.add(low);
        out.push([low, k] as const);
      }
    }
  }
  nodePropLinksCache.set(propsObj, out);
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
      const propLinks = propWikilinksFor(propsObj);
      for (let i = 0; i < propLinks.length; i++) {
        push(propLinks[i][0], n, propLinks[i][1]);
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
  const rev = peekBodyLinksRev();
  const cached = wikilinkBacklinkIndexCache.get(allNodes);
  if (cached && cached.rev === rev) return cached.index;
  const index = buildWikilinkBacklinkIndex(allNodes);
  wikilinkBacklinkIndexCache.set(allNodes, { rev, index });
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

/**
 * Fast backlink counter matching `computeBacklinks(...).length` without extracting
 * body snippets, computing line numbers, or allocating BacklinkEntry objects.
 */
export function countBacklinks(
  target: TrackrNode,
  allNodes: TrackrNode[],
  formsByModel: Record<string, ModelForm>,
): number {
  let count = 0;
  const targetTitleLower = target.title.trim().toLowerCase();

  const matchKeys = new Set<string>();
  if (targetTitleLower) matchKeys.add(targetTitleLower);
  const aliases = parseNodeAliases(target);
  if (aliases.length > 0) {
    const titleMap = getNodeTitleMap(allNodes);
    for (const alias of aliases) {
      const low = alias.toLowerCase();
      if (!low || matchKeys.has(low)) continue;
      const owner = titleMap.get(low);
      if (!owner || owner.id === target.id) {
        matchKeys.add(low);
      }
    }
  }

  if (matchKeys.size > 0) {
    const link = structuralLinkMap.get(allNodes);
    const baseKey = link ? link.structural : allNodes;
    const baseIndex = getWikilinkBacklinkIndex(baseKey);
    const bodyDiff = link?.bodyDiff;

    const seenWikilinkSources = new Set<string>();
    const addHit = (srcId: number, propKey: string | null) => {
      if (srcId === target.id) return;
      const dedupeKey = propKey ? `${srcId}:${propKey}` : `${srcId}:`;
      if (seenWikilinkSources.has(dedupeKey)) return;
      seenWikilinkSources.add(dedupeKey);
      count += 1;
    };

    for (const key of matchKeys) {
      const hits = baseIndex.get(key);
      if (!hits) continue;
      for (const h of hits) {
        if (h.node.id === target.id) continue;
        if (bodyDiff && bodyDiff.has(h.node.id)) continue;
        addHit(h.node.id, h.propKey);
      }
    }

    if (bodyDiff && bodyDiff.size > 0) {
      for (const fresh of bodyDiff.values()) {
        if (fresh.id === target.id) continue;
        for (const low of bodyWikilinksFor(fresh)) {
          if (matchKeys.has(low)) {
            addHit(fresh.id, null);
            break;
          }
        }
        const propsObj = fresh.props;
        if (propsObj) {
          for (const [k, v] of Object.entries(propsObj)) {
            if (k.startsWith("_") || typeof v !== "string" || !v.includes("[[")) continue;
            for (const l of extractWikilinks(v)) {
              if (matchKeys.has(l.toLowerCase())) {
                addHit(fresh.id, k);
                break;
              }
            }
          }
        }
      }
    }
  }

  const relHits = getRelationBacklinkIndex(allNodes, formsByModel).get(target.id);
  if (relHits) {
    for (const h of relHits) {
      if (h.node.id !== target.id) count += 1;
    }
  }

  return count;
}

const OUTGOING_MENTION_EXCLUDED_RE =
  /^(?:---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))|```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|%%[\s\S]*?%%|!?\[\[[^\]\n]+\]\]|!?\[[^\]\n]*\]\([^)\n]+\)|https?:\/\/\S+|:::trackr-(?:embed|row)\b[^\n]*:::|^:::trackr-row\b[^\n]*$|^:::$|^\s*::block\[\d+\]\s*$/gm;

function isWordCharCode(code: number): boolean {
  return (
    (code >= 97 && code <= 122) || // a-z
    (code >= 48 && code <= 57) || // 0-9
    code === 95 || // _
    (code >= 65 && code <= 90) // A-Z
  );
}

interface MentionCandidate {
  term: string;
  low: string;
  node: TrackrNode;
  /** Secondary node sharing the exact same lowercased term (used if `sourceNode.id === node.id`). */
  altNode?: TrackrNode;
  lastIsWord: boolean;
  /** Length of leading word token when `low[0]` is a word char. */
  firstWordLen: number;
}

interface VaultMentionTokenIndex {
  byFirstWord: Map<string, MentionCandidate[]>;
  byNonWordFirstChar: Map<string, MentionCandidate[]>;
}

const vaultMentionIndexCache = new WeakMap<readonly TrackrNode[], VaultMentionTokenIndex>();

function getVaultMentionTokenIndex(allNodes: readonly TrackrNode[]): VaultMentionTokenIndex {
  const key = structuralKeyOf(allNodes);
  const cached = vaultMentionIndexCache.get(key);
  if (cached) return cached;

  const byLow = new Map<string, MentionCandidate>();
  const register = (term: string, cand: TrackrNode) => {
    const low = term.toLowerCase();
    const existing = byLow.get(low);
    if (existing) {
      if (!existing.altNode && existing.node.id !== cand.id) {
        existing.altNode = cand;
      }
      return;
    }
    let firstWordLen = 0;
    while (firstWordLen < low.length && isWordCharCode(low.charCodeAt(firstWordLen))) {
      firstWordLen++;
    }
    byLow.set(low, {
      term,
      low,
      node: cand,
      lastIsWord: isWordCharCode(low.charCodeAt(low.length - 1)),
      firstWordLen,
    });
  };

  // Canonical titles first, then aliases (titles always take precedence over aliases).
  const eligible: TrackrNode[] = [];
  for (let i = 0; i < key.length; i++) {
    const cand = key[i];
    if (isTrashedNode(cand) || isTemplateNode(cand) || isBackingList(cand)) continue;
    eligible.push(cand);
    const title = cand.title.trim();
    if (title.length >= 3) register(title, cand);
  }
  for (let i = 0; i < eligible.length; i++) {
    const cand = eligible[i];
    const aliases = parseNodeAliases(cand);
    for (let j = 0; j < aliases.length; j++) {
      if (aliases[j].length >= 3) register(aliases[j], cand);
    }
  }

  const byFirstWord = new Map<string, MentionCandidate[]>();
  const byNonWordFirstChar = new Map<string, MentionCandidate[]>();
  for (const entry of byLow.values()) {
    if (entry.firstWordLen > 0) {
      const firstWord = entry.low.slice(0, entry.firstWordLen);
      let bucket = byFirstWord.get(firstWord);
      if (!bucket) {
        bucket = [];
        byFirstWord.set(firstWord, bucket);
      }
      bucket.push(entry);
    } else {
      const firstChar = entry.low[0];
      let bucket = byNonWordFirstChar.get(firstChar);
      if (!bucket) {
        bucket = [];
        byNonWordFirstChar.set(firstChar, bucket);
      }
      bucket.push(entry);
    }
  }

  // Sort every bucket longest-first so multi-word titles win over shorter prefixes/substrings.
  for (const bucket of byFirstWord.values()) {
    if (bucket.length > 1) bucket.sort((a, b) => b.low.length - a.low.length);
  }
  for (const bucket of byNonWordFirstChar.values()) {
    if (bucket.length > 1) bucket.sort((a, b) => b.low.length - a.low.length);
  }

  const built: VaultMentionTokenIndex = { byFirstWord, byNonWordFirstChar };
  vaultMentionIndexCache.set(key, built);
  return built;
}

/**
 * Finds plain-text occurrences of OTHER active nodes' titles or aliases inside
 * `node.body_md` that are NOT already inside `[[...]]`, markdown links/images,
 * code blocks, inline code, comments, URLs, embed markers, or YAML frontmatter.
 *
 * Uses a cached first-token inverted index on `allNodes` and scans `body_md` in a single
 * O(bodyLen) pass — turning O(N × bodyLen) into O(bodyLen) on large vaults.
 */
export function computeOutgoingUnlinkedMentions(
  node: TrackrNode,
  allNodes: readonly TrackrNode[],
  limit = 100,
): OutgoingUnlinkedMention[] {
  const body = node.body_md;
  if (!body || body.length < 3 || explicitView(node) === "canvas" || limit <= 0) return [];

  const index = getVaultMentionTokenIndex(allNodes);
  if (index.byFirstWord.size === 0 && index.byNonWordFirstChar.size === 0) return [];

  // Collect excluded spans (frontmatter, code blocks, inline code, links, comments, URLs, embeds).
  const excluded: [number, number][] = [];
  const fmMatch = body.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
  if (fmMatch) excluded.push([0, fmMatch[0].length]);
  OUTGOING_MENTION_EXCLUDED_RE.lastIndex = 0;
  let ex: RegExpExecArray | null;
  while ((ex = OUTGOING_MENTION_EXCLUDED_RE.exec(body)) !== null) {
    excluded.push([ex.index, ex.index + ex[0].length]);
  }
  if (excluded.length > 1) excluded.sort((a, b) => a[0] - b[0]);

  const lowerBody = body.toLowerCase();
  const sameLen = lowerBody.length === body.length;
  const bodyLen = body.length;
  const results: OutgoingUnlinkedMention[] = [];

  let pos = 0;
  let exIdx = 0;
  let curLine = 1;
  let lastLineScanOffset = 0;
  const hasNonWordIndex = index.byNonWordFirstChar.size > 0;

  const advanceLineTo = (target: number) => {
    for (let i = lastLineScanOffset; i < target; i++) {
      if (body.charCodeAt(i) === 10) curLine++;
    }
    lastLineScanOffset = target;
  };

  while (pos < bodyLen && results.length < limit) {
    while (exIdx < excluded.length && excluded[exIdx][1] <= pos) {
      exIdx++;
    }
    if (exIdx < excluded.length && excluded[exIdx][0] <= pos) {
      pos = excluded[exIdx][1];
      continue;
    }

    const code = body.charCodeAt(pos);
    if (isWordCharCode(code)) {
      let wordEnd = pos + 1;
      while (wordEnd < bodyLen && isWordCharCode(body.charCodeAt(wordEnd))) {
        wordEnd++;
      }
      const word = sameLen
        ? lowerBody.slice(pos, wordEnd)
        : body.slice(pos, wordEnd).toLowerCase();
      const bucket = index.byFirstWord.get(word);
      let matchedEnd = -1;
      if (bucket) {
        for (let i = 0; i < bucket.length; i++) {
          const cand = bucket[i];
          const targetNode = cand.node.id !== node.id ? cand.node : cand.altNode;
          if (!targetNode) continue;
          const end = pos + cand.low.length;
          if (end > bodyLen) continue;
          if (exIdx < excluded.length && excluded[exIdx][0] < end) continue;
          if (cand.lastIsWord && end < bodyLen && isWordCharCode(body.charCodeAt(end))) continue;

          const matched =
            cand.low.length === wordEnd - pos
              ? true
              : sameLen
                ? lowerBody.startsWith(cand.low, pos)
                : body.slice(pos, end).toLowerCase() === cand.low;
          if (!matched) continue;

          advanceLineTo(pos);
          const matchedText = body.slice(pos, end);
          results.push({
            targetNode,
            matchedText,
            snippet: clipLineSnippet(body, pos, matchedText.length),
            line: curLine,
            offset: pos,
          });
          matchedEnd = end;
          break;
        }
      }
      pos = matchedEnd > 0 ? matchedEnd : wordEnd;
      continue;
    }

    if (hasNonWordIndex) {
      const chLow = sameLen ? lowerBody[pos] : body[pos].toLowerCase();
      const bucket = index.byNonWordFirstChar.get(chLow);
      if (bucket) {
        let matchedEnd = -1;
        for (let i = 0; i < bucket.length; i++) {
          const cand = bucket[i];
          const targetNode = cand.node.id !== node.id ? cand.node : cand.altNode;
          if (!targetNode) continue;
          const end = pos + cand.low.length;
          if (end > bodyLen) continue;
          if (exIdx < excluded.length && excluded[exIdx][0] < end) continue;
          if (cand.lastIsWord && end < bodyLen && isWordCharCode(body.charCodeAt(end))) continue;

          const matched = sameLen
            ? lowerBody.startsWith(cand.low, pos)
            : body.slice(pos, end).toLowerCase() === cand.low;
          if (!matched) continue;

          advanceLineTo(pos);
          const matchedText = body.slice(pos, end);
          results.push({
            targetNode,
            matchedText,
            snippet: clipLineSnippet(body, pos, matchedText.length),
            line: curLine,
            offset: pos,
          });
          matchedEnd = end;
          break;
        }
        if (matchedEnd > 0) {
          pos = matchedEnd;
          continue;
        }
      }
    }

    pos += 1;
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

const EMPTY_BLOCKS_KEY: readonly PageBlock[] = [];

const nodeRelationIdsCache = new WeakMap<
  TrackrNode,
  { props: TrackrNode["props"]; byField: Map<string, number[]> }
>();

function getCachedRelationIds(node: TrackrNode, fieldName: string): number[] {
  const props = node.props;
  let entry = nodeRelationIdsCache.get(node);
  if (!entry || entry.props !== props) {
    entry = { props, byField: new Map() };
    nodeRelationIdsCache.set(node, entry);
  }
  let ids = entry.byField.get(fieldName);
  if (!ids) {
    ids = parseRelationIds(props[fieldName]);
    entry.byField.set(fieldName, ids);
  }
  return ids;
}

interface CollectionRelBlockMeta {
  configDcf: string;
  cfgTitle: string;
  relSpecs: Array<{ fieldName: string; relationTarget: string }>;
  sourceModel?: string;
  srcContainers: number[];
  createExtraProps?: Record<string, PropValue>;
}

const collectionRelBlockMetaCache = new WeakMap<PageBlock, CollectionRelBlockMeta>();

function getCollectionRelBlockMeta(blk: PageBlock): CollectionRelBlockMeta {
  const hit = collectionRelBlockMetaCache.get(blk);
  if (hit && hit.configDcf === blk.config_dcf) return hit;

  const cfg = parseFlatDcfReadonly(blk.config_dcf);
  const fields = parseCollectionFields(cfg);
  const relSpecs = fields
    .filter((f) => f.type === "relation" && f.name.trim())
    .map((f) => ({
      fieldName: f.name.trim(),
      relationTarget: (f.relationTarget || "any").trim() || "any",
    }));
  const cfgModels = parseCsvStrings(cfg.models);
  const sourceModel = cfgModels.length === 1 ? cfgModels[0] : undefined;
  const srcContainers = parseCsvIds(cfg.source_containers);
  const extraProps: Record<string, PropValue> = {};
  if (cfg.collection_tag && cfg.collection_tag.trim()) {
    extraProps._collection_tag = cfg.collection_tag.trim();
  }
  const meta: CollectionRelBlockMeta = {
    configDcf: blk.config_dcf,
    cfgTitle: cfg.title || "",
    relSpecs,
    sourceModel,
    srcContainers,
    createExtraProps: Object.keys(extraProps).length > 0 ? extraProps : undefined,
  };
  collectionRelBlockMetaCache.set(blk, meta);
  return meta;
}

interface IndexedCollectionRelSpec {
  fieldName: string;
  relationTarget: string;
  itemsByTargetId: Map<number, TrackrNode[]>;
}

interface IndexedCollectionRelSource {
  blk: PageBlock;
  sourceLabel: string;
  sourceModel?: string;
  createParentId: number;
  createExtraProps?: Record<string, PropValue>;
  pool: TrackrNode[];
  specs: IndexedCollectionRelSpec[];
}

interface IndexedModelRelSource {
  modelName: string;
  fieldName: string;
  sig: string;
  relationTarget: string;
  modelNodes: TrackrNode[];
  itemsByTargetId: Map<number, TrackrNode[]>;
}

interface IncomingRelationsIndex {
  collectionSources: IndexedCollectionRelSource[];
  modelSources: IndexedModelRelSource[];
  targetCache: Map<string, IncomingRelationGroup[]>;
}

const incomingRelationsIndexCache = new WeakMap<
  readonly TrackrNode[],
  WeakMap<Record<string, ModelForm>, WeakMap<readonly PageBlock[], IncomingRelationsIndex>>
>();

function getIncomingRelationsIndex(
  baseNodes: readonly TrackrNode[],
  formsByModel: Record<string, ModelForm>,
  blocksKey: readonly PageBlock[],
): IncomingRelationsIndex {
  let byForms = incomingRelationsIndexCache.get(baseNodes);
  if (!byForms) {
    byForms = new WeakMap();
    incomingRelationsIndexCache.set(baseNodes, byForms);
  }
  let byBlocks = byForms.get(formsByModel);
  if (!byBlocks) {
    byBlocks = new WeakMap();
    byForms.set(formsByModel, byBlocks);
  }
  let index = byBlocks.get(blocksKey);
  if (index) return index;

  const nodesById = getNodeByIdMap(baseNodes);
  const collectionSources: IndexedCollectionRelSource[] = [];

  for (const blk of blocksKey) {
    if (blk.kind !== "collection") continue;
    const meta = getCollectionRelBlockMeta(blk);
    if (meta.relSpecs.length === 0) continue;

    const host = nodesById.get(blk.container_id);
    if (host && (isTrashedNode(host) || isTemplateNode(host) || isBackingList(host))) continue;

    const sourceLabel = (meta.cfgTitle || host?.title || "Collection").trim();
    const createParentId = meta.srcContainers[0] ?? blk.container_id;
    const pool = resolveCollectionNodes(
      blk,
      baseNodes as TrackrNode[],
      blocksKey as PageBlock[],
    ).filter((n) => !isTrashedNode(n) && !isTemplateNode(n));

    const specs: IndexedCollectionRelSpec[] = meta.relSpecs.map((spec) => {
      const itemsByTargetId = new Map<number, TrackrNode[]>();
      for (const n of pool) {
        const ids = getCachedRelationIds(n, spec.fieldName);
        for (let i = 0; i < ids.length; i++) {
          const tid = ids[i];
          if (tid === n.id) continue;
          let list = itemsByTargetId.get(tid);
          if (!list) {
            list = [];
            itemsByTargetId.set(tid, list);
          }
          list.push(n);
        }
      }
      return {
        fieldName: spec.fieldName,
        relationTarget: spec.relationTarget,
        itemsByTargetId,
      };
    });

    collectionSources.push({
      blk,
      sourceLabel,
      sourceModel: meta.sourceModel,
      createParentId,
      createExtraProps: meta.createExtraProps,
      pool,
      specs,
    });
  }

  const activeByModel = new Map<string, TrackrNode[]>();
  for (const n of baseNodes) {
    if (isTrashedNode(n) || isTemplateNode(n) || n.models.length === 0) continue;
    for (const m of n.models) {
      let list = activeByModel.get(m);
      if (!list) {
        list = [];
        activeByModel.set(m, list);
      }
      list.push(n);
    }
  }

  const modelSources: IndexedModelRelSource[] = [];
  for (const [modelName, form] of Object.entries(formsByModel)) {
    for (const field of form.fields) {
      const relTarget = relationTargetOf(field);
      if (!relTarget) continue;
      const modelNodes = activeByModel.get(modelName) ?? [];
      const itemsByTargetId = new Map<number, TrackrNode[]>();
      for (const n of modelNodes) {
        const ids = getCachedRelationIds(n, field.name);
        for (let i = 0; i < ids.length; i++) {
          const tid = ids[i];
          if (tid === n.id) continue;
          let list = itemsByTargetId.get(tid);
          if (!list) {
            list = [];
            itemsByTargetId.set(tid, list);
          }
          list.push(n);
        }
      }
      modelSources.push({
        modelName,
        fieldName: field.name,
        sig: `${modelName.toLowerCase()}::${field.name.toLowerCase()}`,
        relationTarget: relTarget,
        modelNodes,
        itemsByTargetId,
      });
    }
  }

  index = {
    collectionSources,
    modelSources,
    targetCache: new Map(),
  };
  byBlocks.set(blocksKey, index);
  return index;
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

  const link = structuralLinkMap.get(allNodes);
  const baseNodes = link ? link.structural : allNodes;
  const bodyDiff = link?.bodyDiff;
  const blocksKey = allBlocks.length === 0 ? EMPTY_BLOCKS_KEY : allBlocks;
  const index = getIncomingRelationsIndex(baseNodes, formsByModel, blocksKey);

  // If no node OTHER than `target` has a body-diff overlay, every item/candidate reference
  // in the structural index is already identical to `allNodes` and we can reuse targetCache.
  const hasOtherBodyDiff = Boolean(
    bodyDiff && (bodyDiff.size > 1 || (bodyDiff.size === 1 && !bodyDiff.has(target.id))),
  );
  const targetCacheKey = `${target.id}:${sortCandidates ? 1 : 0}:${target.models.join("\0")}`;
  if (!hasOtherBodyDiff) {
    const cachedGroups = index.targetCache.get(targetCacheKey);
    if (cachedGroups) return cachedGroups;
  }

  const resolveFresh = (n: TrackrNode): TrackrNode =>
    hasOtherBodyDiff ? (bodyDiff!.get(n.id) ?? n) : n;

  const groups: IncomingRelationGroup[] = [];
  const coveredModelFields = new Set<string>();

  // 1. Collection-scoped relation fields (checked first so collection title + container win for create!)
  for (const src of index.collectionSources) {
    for (const spec of src.specs) {
      const rawItems = spec.itemsByTargetId.get(target.id);
      const matchesSchema = relationTargetMatchesNode(spec.relationTarget, target);
      if ((!rawItems || rawItems.length === 0) && !matchesSchema) continue;

      const items: TrackrNode[] = [];
      const itemIdSet = new Set<number>();
      if (rawItems) {
        for (let i = 0; i < rawItems.length; i++) {
          const n = rawItems[i];
          if (n.id === target.id) continue;
          itemIdSet.add(n.id);
          items.push(resolveFresh(n));
        }
      }
      if (items.length === 0 && !matchesSchema) continue;

      const candidates: TrackrNode[] = [];
      for (let i = 0; i < src.pool.length; i++) {
        const n = src.pool[i];
        if (n.id === target.id || itemIdSet.has(n.id)) continue;
        candidates.push(resolveFresh(n));
      }

      if (src.sourceModel) {
        coveredModelFields.add(`${src.sourceModel.toLowerCase()}::${spec.fieldName.toLowerCase()}`);
      }
      items.sort((a, b) => (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" }));
      if (sortCandidates) {
        candidates.sort((a, b) => (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" }));
      }
      groups.push({
        key: `col:${src.blk.id}:${spec.fieldName}`,
        sourceLabel: src.sourceLabel,
        fieldName: spec.fieldName,
        sourceModel: src.sourceModel,
        sourceBlock: src.blk,
        createParentId: src.createParentId,
        createExtraProps: src.createExtraProps,
        relationTarget: spec.relationTarget,
        items,
        candidates,
      });
    }
  }

  // 2. Typed Model relation fields not already represented by a single-model collection column
  for (const src of index.modelSources) {
    if (coveredModelFields.has(src.sig)) continue;
    const rawItems = src.itemsByTargetId.get(target.id);
    const matchesSchema = relationTargetMatchesNode(src.relationTarget, target);
    if ((!rawItems || rawItems.length === 0) && !matchesSchema) continue;

    const items: TrackrNode[] = [];
    const itemIdSet = new Set<number>();
    if (rawItems) {
      for (let i = 0; i < rawItems.length; i++) {
        const n = rawItems[i];
        if (n.id === target.id) continue;
        itemIdSet.add(n.id);
        items.push(resolveFresh(n));
      }
    }
    if (items.length === 0 && !matchesSchema) continue;

    const candidates: TrackrNode[] = [];
    for (let i = 0; i < src.modelNodes.length; i++) {
      const n = src.modelNodes[i];
      if (n.id === target.id || itemIdSet.has(n.id)) continue;
      candidates.push(resolveFresh(n));
    }

    items.sort((a, b) => (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" }));
    if (sortCandidates) {
      candidates.sort((a, b) => (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" }));
    }
    groups.push({
      key: `model:${src.modelName}:${src.fieldName}`,
      sourceLabel: src.modelName,
      fieldName: src.fieldName,
      sourceModel: src.modelName,
      relationTarget: src.relationTarget,
      items,
      candidates,
    });
  }

  groups.sort(
    (a, b) =>
      b.items.length - a.items.length ||
      a.sourceLabel.localeCompare(b.sourceLabel, undefined, { sensitivity: "base" }),
  );
  if (!hasOtherBodyDiff) {
    index.targetCache.set(targetCacheKey, groups);
  }
  return groups;
}
