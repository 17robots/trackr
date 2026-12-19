import { parseWikilinkRef } from "../markdownHelpers";
import { isPageTile, pageTileTargetId } from "../pageTile";
import { collectionRowView, listsInUntaggedCollection } from "../pageView";
import { parseFlatDcf, relationTargetOf } from "./fields";
import { isTemplateNode } from "./templates";
import { isTrashedNode, type BaseViewStyle, type PageBlock, type ModelForm, type PropValue, type SavedBaseView, type TrackrNode } from "./types";

// Queries over the node graph: which pages a collection lists, relations, wikilinks and backlinks.

export function isCanvasBlock(b: PageBlock): boolean {
  return b.kind !== "automation" && b.kind !== "report";
}

export function parseSavedViews(cfg: Record<string, string>, fallbackType: BaseViewStyle = "table"): SavedBaseView[] {
  if (cfg.views_json) {
    try {
      const parsed = JSON.parse(cfg.views_json) as SavedBaseView[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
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

function descendantsOfPage(allNodes: readonly TrackrNode[], rootId: number): TrackrNode[] {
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

// --- Relations, wikilinks and backlinks ---

export function relationCandidates(
  allNodes: TrackrNode[],
  target: string,
  excludeId?: number,
): TrackrNode[] {
  return allNodes.filter((n) => {
    if (excludeId !== undefined && n.id === excludeId) return false;
    if (target === "any" || target === "page") return true;
    return n.models.includes(target);
  });
}

export function resolveRelationNode(
  allNodes: TrackrNode[] | ReadonlyMap<number, TrackrNode>,
  rawVal: PropValue | undefined,
): TrackrNode | null {
  if (rawVal === undefined || rawVal === "" || rawVal === false) return null;
  const id = Number(rawVal);
  if (!Number.isFinite(id) || id <= 0) return null;
  if (allNodes instanceof Map) return allNodes.get(id) ?? null;
  return getNodeByIdMap(allNodes as TrackrNode[]).get(id) ?? null;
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

export interface BacklinkEntry {
  node: TrackrNode;
  via: "wikilink" | "relation";
  detail: string;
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

/** O(1) cached set of lowercased non-template node titles, shared across all cells & editors. */
export function getNodeTitleSet(allNodes: readonly TrackrNode[] | undefined): Set<string> {
  if (!allNodes || allNodes.length === 0) return new Set();
  const key = structuralKeyOf(allNodes);
  let cached = nodeTitleSetCache.get(key);
  if (!cached) {
    cached = new Set<string>();
    for (const n of key) {
      if (isTemplateNode(n)) continue;
      cached.add(n.title.trim().toLowerCase());
    }
    nodeTitleSetCache.set(key, cached);
  }
  return cached;
}

/** O(1) cached map from lowercased non-template node title -> TrackrNode. */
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
  if (!n.body_md || !n.body_md.includes("[[")) {
    nodeBodyLinksCache.set(n, []);
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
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

export function computeBacklinks(
  target: TrackrNode,
  allNodes: TrackrNode[],
  formsByModel: Record<string, ModelForm>,
): BacklinkEntry[] {
  const out: BacklinkEntry[] = [];
  const targetTitleLower = target.title.trim().toLowerCase();

  // 1. O(1) lookup of body & property wikilink mentions from structurally-cached reverse index
  //    plus incremental overlay for any nodes whose body changed since the structural snapshot.
  if (targetTitleLower) {
    const link = structuralLinkMap.get(allNodes);
    const baseKey = link ? link.structural : allNodes;
    const baseIndex = getWikilinkBacklinkIndex(baseKey);
    const bodyDiff = link?.bodyDiff;
    const hits = baseIndex.get(targetTitleLower);
    if (hits) {
      for (const h of hits) {
        if (h.node.id === target.id) continue;
        if (bodyDiff && bodyDiff.has(h.node.id)) continue;
        out.push({
          node: h.node,
          via: "wikilink",
          detail: h.propKey ? `${h.propKey}: [[${target.title}]]` : `[[${target.title}]]`,
        });
      }
    }
    if (bodyDiff && bodyDiff.size > 0) {
      for (const fresh of bodyDiff.values()) {
        if (fresh.id === target.id) continue;
        if (bodyWikilinksFor(fresh).includes(targetTitleLower)) {
          out.push({ node: fresh, via: "wikilink", detail: `[[${target.title}]]` });
        }
        const propsObj = fresh.props;
        if (propsObj) {
          for (const [k, v] of Object.entries(propsObj)) {
            if (k.startsWith("_") || typeof v !== "string" || !v.includes("[[")) continue;
            if (extractWikilinks(v).some((l) => l.toLowerCase() === targetTitleLower)) {
              out.push({ node: fresh, via: "wikilink", detail: `${k}: [[${target.title}]]` });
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
