// The open workspace's data: its models and forms, every page and block, and
// the views over them the rest of the app reads (the sidebar tree, trash,
// templates, blocks per page and collection inheritance).

import { createMemo, createSignal, onCleanup, type Accessor } from "solid-js";
import {
  collectReferencedBackingNodeIds,
  getVaultStructureIndex,
  templateCollectionId,
  isCanvasBlock,
  isBackingList,
  isLegacyTemplateNode,
  isSidebarHidden,
  isTemplateNode,
  isTrashedNode,
  linkStructuralNodes,
  parseFlatDcf,
  setActiveTemplatesFolder,
  setTemplatesFolderTracker,
  templateList,
  resolveCollectionNodes,
  resolveModelsForScope,
  type PageBlock,
  type Model,
  type ModelForm,
  type PageTemplate,
  type TrackrNode,
} from "../api";
import { evictBodyLowEntry } from "../searchEngine";
import { todayIso } from "../dates";
import { isRow, pageViewOf } from "../pageView";
import { shallowArrayEqual, shallowRecordEqual } from "../reactive";
import { isReportBlock } from "../reports";
import {
  getSearchIndex,
  parseSearchQuery,
  searchWorkspaceMatches,
  type GlobalSearchOptions,
  type SearchNodeHit,
} from "../searchEngine";
import {
  collectionBadgeLabelForNode as resolveCollectionBadgeLabel,
  collectionDefaultFullWidthForNode as resolveCollectionDefaultFullWidth,
  collectionFieldsForNode as resolveCollectionFields,
  effectiveFullWidthForNode as resolveEffectiveFullWidth,
  owningCollectionsForNode as resolveOwningCollections,
  siblingsForNode as resolveSiblingsForNode,
} from "./nodeInheritance";
import { sortNodesBySidebarOrder, type NodesUpdate } from "./workspaceHelpers";
import { syncNodeBodyStoreWithMap } from "./nodeBodyStore";

export interface WorkspaceDataDeps {
  sidebarOrder: Accessor<number[]>;
  templatesNodeId?: Accessor<number | null>;
}

const EMPTY_DOC_BLOCKS: PageBlock[] = [];

/** Minimum vault size before lazily-loaded cold page bodies are evicted from JS heap. */
export const BODY_LRU_NODE_THRESHOLD = 500;
/** Maximum non-dirty, non-pinned hydrated page bodies retained in JS heap on large vaults. */
export const BODY_LRU_MAX_HYDRATED = 200;

export interface HydratedBodyItem {
  id: number;
  body_md: string;
  updated_at?: string;
  node?: TrackrNode;
}

const activeViewPinnedBodies = new Map<string, Set<number>>();

/** Registers the visible/active card IDs for a mounted view so cold-body LRU eviction never evicts them. */
export function setPinnedViewBodyIds(scope: string, ids: Iterable<number>): void {
  const next = new Set<number>();
  for (const id of ids) {
    if (id > 0) next.add(id);
  }
  if (next.size === 0) activeViewPinnedBodies.delete(scope);
  else activeViewPinnedBodies.set(scope, next);
}

/** Releases a mounted view's pinned body IDs on unmount or view switch. */
export function clearPinnedViewBodyIds(scope: string): void {
  activeViewPinnedBodies.delete(scope);
}

/** Collects all currently pinned body IDs across active views plus optional caller pins. */
export function collectPinnedBodyIds(extra?: Iterable<number>): Set<number> {
  const out = new Set<number>();
  if (extra) {
    for (const id of extra) {
      if (id > 0) out.add(id);
    }
  }
  for (const set of activeViewPinnedBodies.values()) {
    for (const id of set) out.add(id);
  }
  return out;
}

export interface BatchedBodyHydratorDeps {
  getWorkspaceId: () => number | null;
  isConnected: () => boolean;
  getNodeById: (id: number) => TrackrNode | undefined;
  fetchBodies: (wsId: number, ids: number[]) => Promise<HydratedBodyItem[]>;
  applyBatch: (
    wsId: number,
    bodies: ReadonlyMap<number, HydratedBodyItem>,
    extraPinnedIds: ReadonlySet<number>,
  ) => void;
  maxBatchSize?: number;
}

/**
 * Coalesces same-tick `hydrate(nodeId)` requests into batched `fetchBodies` calls and applies
 * each batch in a single state update instead of N× full-vault `.map()` sweeps.
 */
export function createBatchedBodyHydrator(deps: BatchedBodyHydratorDeps) {
  const maxBatchSize = Math.max(1, deps.maxBatchSize ?? 100);
  const inflight = new Map<string, Promise<TrackrNode | null>>();
  const resolvers = new Map<string, (node: TrackrNode | null) => void>();
  const pendingByWs = new Map<number, { ids: Set<number>; pinned: Set<number> }>();
  let flushScheduled = false;

  const scheduleFlush = () => {
    if (flushScheduled) return;
    flushScheduled = true;
    queueMicrotask(() => {
      flushScheduled = false;
      const entries = Array.from(pendingByWs.entries());
      pendingByWs.clear();
      for (const [wsId, entry] of entries) {
        const allIds = Array.from(entry.ids);
        const batchPinned = entry.pinned;
        for (let offset = 0; offset < allIds.length; offset += maxBatchSize) {
          const chunk = allIds.slice(offset, offset + maxBatchSize);
          void runChunk(wsId, chunk, batchPinned);
        }
      }
    });
  };

  const runChunk = async (wsId: number, chunk: number[], extraPinned: ReadonlySet<number>) => {
    try {
      const items = await deps.fetchBodies(wsId, chunk);
      if (deps.getWorkspaceId() !== wsId) {
        for (const id of chunk) resolveKey(`${wsId}:${id}`, null);
        return;
      }
      const bodyMap = new Map<number, HydratedBodyItem>();
      for (const item of items) {
        if (item && item.id > 0) bodyMap.set(item.id, item);
      }
      if (bodyMap.size > 0) {
        deps.applyBatch(wsId, bodyMap, extraPinned);
      }
      for (const id of chunk) {
        const key = `${wsId}:${id}`;
        const item = bodyMap.get(id);
        if (!item) {
          resolveKey(key, null);
          continue;
        }
        const live = deps.getNodeById(id);
        const resolvedNode =
          live ??
          item.node ??
          null;
        resolveKey(key, resolvedNode);
      }
    } catch {
      for (const id of chunk) resolveKey(`${wsId}:${id}`, null);
    }
  };

  const resolveKey = (key: string, node: TrackrNode | null) => {
    const fn = resolvers.get(key);
    resolvers.delete(key);
    inflight.delete(key);
    fn?.(node);
  };

  function hydrate(nodeId: number, extraPinnedIds?: Iterable<number>): Promise<TrackrNode | null> {
    const wsId = deps.getWorkspaceId();
    if (!wsId || !deps.isConnected() || nodeId <= 0) return Promise.resolve(null);
    const existing = deps.getNodeById(nodeId);
    if (!existing) return Promise.resolve(null);
    if (!existing.body_omitted) return Promise.resolve(existing);

    const key = `${wsId}:${nodeId}`;
    const existingPromise = inflight.get(key);
    if (existingPromise) {
      if (extraPinnedIds) {
        let bucket = pendingByWs.get(wsId);
        if (bucket) {
          for (const pid of extraPinnedIds) {
            if (pid > 0) bucket.pinned.add(pid);
          }
        }
      }
      return existingPromise;
    }

    let resolveFn!: (node: TrackrNode | null) => void;
    const promise = new Promise<TrackrNode | null>((resolve) => {
      resolveFn = resolve;
    });
    inflight.set(key, promise);
    resolvers.set(key, resolveFn);

    let bucket = pendingByWs.get(wsId);
    if (!bucket) {
      bucket = { ids: new Set<number>(), pinned: new Set<number>() };
      pendingByWs.set(wsId, bucket);
    }
    bucket.ids.add(nodeId);
    if (extraPinnedIds) {
      for (const pid of extraPinnedIds) {
        if (pid > 0) bucket.pinned.add(pid);
      }
    }
    scheduleFlush();
    return promise;
  }

  return { hydrate };
}

/**
 * Evicts the coldest hydrated non-dirty, non-pinned page bodies on large vaults (>500 nodes)
 * back to `body_md: ""`, `body_omitted: true` so long sessions stay bounded in RAM.
 */
export function evictColdBodies(
  nodes: TrackrNode[],
  lruSet: Set<number>,
  pinnedIds: ReadonlySet<number>,
  isDirty: (id: number) => boolean,
  maxHydrated = BODY_LRU_MAX_HYDRATED,
  minVaultNodes = BODY_LRU_NODE_THRESHOLD,
): TrackrNode[] {
  if (nodes.length <= minVaultNodes) return nodes;
  let evictableCount = 0;
  for (const id of lruSet) {
    if (!pinnedIds.has(id) && !isDirty(id)) evictableCount++;
  }
  if (evictableCount <= maxHydrated) return nodes;

  const toEvict = new Set<number>();
  let remaining = evictableCount;
  for (const id of lruSet) {
    if (remaining <= maxHydrated) break;
    if (pinnedIds.has(id) || isDirty(id)) continue;
    toEvict.add(id);
    remaining--;
  }
  if (toEvict.size === 0) return nodes;
  for (const id of toEvict) lruSet.delete(id);

  let changed = false;
  const evictedBodies: string[] = [];
  const next = nodes.map((n) => {
    if (toEvict.has(n.id) && !n.body_omitted) {
      changed = true;
      if (n.body_md) evictedBodies.push(n.body_md);
      return { ...n, body_md: "", body_omitted: true };
    }
    return n;
  });
  if (evictedBodies.length > 0) {
    for (let i = 0; i < evictedBodies.length; i++) {
      evictBodyLowEntry(evictedBodies[i]);
    }
  }
  return changed ? next : nodes;
}

export type SearchMode = "fts" | "hybrid" | "semantic";

function semanticExcerptForNode(node: TrackrNode): string {
  const raw = (node.body_md || "").trim();
  if (!raw) return "";
  for (const line of raw.split(/\r?\n/)) {
    const clean = line.replace(/^#+\s+/, "").replace(/^[-*+]\s+\[[ xX]\]\s+/, "").trim();
    if (clean && !clean.startsWith("```") && !clean.startsWith("<!--")) {
      return clean.length > 140 ? `${clean.slice(0, 137)}…` : clean;
    }
  }
  return "";
}

function matchesSearchFilters(node: TrackrNode, opts: GlobalSearchOptions): boolean {
  if (isTrashedNode(node) || isTemplateNode(node)) return false;
  if (opts.viewFilter && opts.viewFilter !== "all" && pageViewOf(node) !== opts.viewFilter) return false;
  const mf = (opts.modelFilter ?? "").trim().toLowerCase();
  if (mf && !(node.models ?? []).some((m) => m.toLowerCase() === mf)) return false;
  return true;
}

function makeSemanticHit(
  node: TrackrNode,
  localIndex: ReturnType<typeof getSearchIndex>,
  rank: number,
): SearchNodeHit {
  const entry = localIndex.byId.get(node.id);
  const breadcrumb = entry?.breadcrumb ?? "";
  const excerpt = semanticExcerptForNode(node);
  const matches = excerpt
    ? [
        {
          kind: "body" as const,
          lineNum: 1,
          lineNumber: 1,
          text: excerpt,
          matchStart: 0,
          matchEnd: 0,
          ranges: [] as Array<[number, number]>,
        },
      ]
    : [];
  const snippets = excerpt
    ? [
        {
          lineNumber: 1,
          kind: "body" as const,
          text: excerpt,
          ranges: [] as Array<[number, number]>,
        },
      ]
    : [];
  return {
    node: entry?.node && !entry.node.body_omitted ? entry.node : node,
    breadcrumb,
    matches,
    snippets,
    totalMatches: 0,
    score: Math.max(1, 100 - rank),
    semanticMatch: true,
  };
}

/**
 * Runs local search directly against `nodes` (preserving `searchEngine.ts`'s `WeakMap<TrackrNode[], ...>`
 * index cache!) and overlays server FTS / Hybrid / Semantic hits via a tiny separate pass.
 */
export function mergeSearchHitsWithServerFts(
  nodes: TrackrNode[],
  query: string,
  opts: GlobalSearchOptions,
  ftsExtraNodes: TrackrNode[],
  ftsRankMap: ReadonlyMap<number, number>,
  mode: SearchMode = "fts",
): SearchNodeHit[] {
  const local = mode === "semantic" && ftsExtraNodes.length > 0
    ? []
    : searchWorkspaceMatches(nodes, query, opts);
  let merged = local;

  if (ftsExtraNodes.length > 0) {
    const ftsBodyMap = new Map<number, string>();
    for (let i = 0; i < ftsExtraNodes.length; i++) {
      const fn = ftsExtraNodes[i];
      if (fn.body_md) ftsBodyMap.set(fn.id, fn.body_md);
    }
    const ftsHits = searchWorkspaceMatches(ftsExtraNodes, query, opts);
    const ftsById = new Map<number, SearchNodeHit>();
    for (let i = 0; i < ftsHits.length; i++) ftsById.set(ftsHits[i].node.id, ftsHits[i]);

    const next: SearchNodeHit[] = [];
    const seen = new Set<number>();

    if (mode === "semantic") {
      const localIndex = getSearchIndex(nodes);
      for (let i = 0; i < ftsExtraNodes.length; i++) {
        const fn = ftsExtraNodes[i];
        if (seen.has(fn.id) || !matchesSearchFilters(fn, opts)) continue;
        seen.add(fn.id);
        const literal = ftsById.get(fn.id);
        if (literal) {
          next.push(literal);
        } else {
          next.push(makeSemanticHit(fn, localIndex, ftsRankMap.get(fn.id) ?? i));
        }
      }
      merged = next;
    } else {
      for (let i = 0; i < local.length; i++) {
        const cur = local[i];
        seen.add(cur.node.id);
        const ftsMatch = ftsById.get(cur.node.id);
        if (cur.node.body_omitted && ftsMatch && ftsMatch.totalMatches >= cur.totalMatches) {
          next.push(ftsMatch);
        } else {
          next.push(cur);
        }
      }
      for (let i = 0; i < ftsHits.length; i++) {
        const fh = ftsHits[i];
        if (!seen.has(fh.node.id) && ftsBodyMap.has(fh.node.id)) {
          seen.add(fh.node.id);
          next.push(fh);
        }
      }
      if (mode === "hybrid") {
        const parsed = parseSearchQuery(query, Boolean(opts.caseSensitive));
        const hasStrictOperators =
          parsed.regexes.length > 0 ||
          parsed.negatedRegexes.length > 0 ||
          parsed.taskFilters.length > 0 ||
          parsed.negatedTasks.length > 0 ||
          parsed.negatedTerms.length > 0 ||
          parsed.negatedTags.length > 0 ||
          parsed.negatedPaths.length > 0 ||
          parsed.negatedModels.length > 0 ||
          parsed.negatedProps.length > 0 ||
          parsed.pathFilters.length > 0 ||
          parsed.propFilters.length > 0 ||
          parsed.tags.length > 0;
        if (!hasStrictOperators) {
          const localIndex = getSearchIndex(nodes);
          for (let i = 0; i < ftsExtraNodes.length; i++) {
            const fn = ftsExtraNodes[i];
            if (seen.has(fn.id) || !matchesSearchFilters(fn, opts)) continue;
            seen.add(fn.id);
            next.push(makeSemanticHit(fn, localIndex, ftsRankMap.get(fn.id) ?? i));
          }
        }
      }
      merged = next;
    }
  }

  if (ftsRankMap.size === 0) return merged;
  return [...merged].sort((a, b) => {
    const ra = ftsRankMap.get(a.node.id) ?? 9999;
    const rb = ftsRankMap.get(b.node.id) ?? 9999;
    return ra - rb;
  });
}

export function createWorkspaceData(deps: WorkspaceDataDeps) {
  const { sidebarOrder, templatesNodeId } = deps;

  const [models, setModels] = createSignal<Model[]>([]);
  const [formsByModelId, setFormsByModelId] = createSignal<Record<number, ModelForm>>({});
  const formsByModel = createMemo<Record<string, ModelForm>>(() => {
    const out: Record<string, ModelForm> = {};
    const byId = formsByModelId();
    // Global models first, then scoped fallbacks if no global shares the name
    for (const m of models()) {
      if ((m.scope_node_id ?? null) === null && byId[m.id]) {
        out[m.name] = byId[m.id];
      }
    }
    for (const m of models()) {
      if (!out[m.name] && byId[m.id]) {
        out[m.name] = byId[m.id];
      }
    }
    return out;
  });
  const [allBlocks, setAllBlocks] = createSignal<PageBlock[]>([]);
  const [blocksLoaded, setBlocksLoaded] = createSignal(false);
  const [rawNodes, setRawNodes] = createSignal<TrackrNode[]>([]);

  // Only hide stale internal collection-template utility nodes whose owning collection block was deleted.
  // Regular pages/items are NEVER hidden as "orphaned" under the unified node model.
  const activeBlockIdSet = createMemo(() => new Set(allBlocks().map((b) => b.id)));

  function isOrphanedNode(n: TrackrNode): boolean {
    if (!blocksLoaded()) return false;
    const tplBlkId = templateCollectionId(n);
    if (tplBlkId !== null) {
      return !activeBlockIdSet().has(tplBlkId);
    }
    return false;
  }

  const rawPartition = createMemo<{
    active: TrackrNode[];
    orphaned: TrackrNode[];
    trashed: TrackrNode[];
  }>((prev) => {
    const raw = rawNodes();
    const active: TrackrNode[] = [];
    const orphaned: TrackrNode[] = [];
    const trashed: TrackrNode[] = [];
    for (let i = 0; i < raw.length; i++) {
      const n = raw[i];
      if (isTrashedNode(n)) {
        trashed.push(n);
      } else if (isOrphanedNode(n)) {
        orphaned.push(n);
      } else {
        active.push(n);
      }
    }
    const nextActive = prev && shallowArrayEqual(prev.active, active) ? prev.active : active;
    const nextOrphaned = prev && shallowArrayEqual(prev.orphaned, orphaned) ? prev.orphaned : orphaned;
    let nextTrashed: TrackrNode[];
    if (prev && prev.trashed.length === trashed.length) {
      let same = true;
      if (trashed.length > 0) {
        const prevSet = new Set(prev.trashed);
        for (let i = 0; i < trashed.length; i++) {
          if (!prevSet.has(trashed[i])) {
            same = false;
            break;
          }
        }
      }
      nextTrashed = same
        ? prev.trashed
        : trashed.sort((a, b) =>
            String(b.props?._trashed_at || b.updated_at).localeCompare(
              String(a.props?._trashed_at || a.updated_at),
            ),
          );
    } else {
      nextTrashed = trashed.sort((a, b) =>
        String(b.props?._trashed_at || b.updated_at).localeCompare(
          String(a.props?._trashed_at || a.updated_at),
        ),
      );
    }
    return { active: nextActive, orphaned: nextOrphaned, trashed: nextTrashed };
  });

  const nodes = createMemo(() => rawPartition().active);

  // Structural view of nodes that ignores body_md / updated_at / body_omitted changes so typing,
  // autosave and cold-body eviction never force O(N log N) sidebar sorts, ancestor walks, due-today
  // scans or structural WeakMap cache rebuilds.
  const structuralNodes = createMemo<TrackrNode[]>((prev) => {
    const cur = nodes();
    if (!prev || prev.length !== cur.length) return cur;
    let bodyDiff: Map<number, TrackrNode> | null = null;
    for (let i = 0; i < cur.length; i++) {
      const a = prev[i];
      const b = cur[i];
      if (a === b) continue;
      if (
        a.id !== b.id ||
        a.title !== b.title ||
        a.kind !== b.kind ||
        a.parent_id !== b.parent_id ||
        a.view_mode !== b.view_mode ||
        !shallowArrayEqual(a.models, b.models) ||
        !shallowRecordEqual(a.props, b.props)
      ) {
        return cur;
      }
      if (!bodyDiff) bodyDiff = new Map();
      bodyDiff.set(b.id, b);
    }
    linkStructuralNodes(cur, prev, bodyDiff ?? undefined);
    return prev;
  });

  let prevNodesList: TrackrNode[] | null = null;
  const nodesById = createMemo<Map<number, TrackrNode>>((prevMap) => {
    const cur = nodes();
    const struct = structuralNodes();
    if (cur === struct) {
      prevNodesList = cur;
      const shared = getVaultStructureIndex(struct).byId;
      syncNodeBodyStoreWithMap(shared);
      return shared;
    }
    const prev = prevNodesList;
    prevNodesList = cur;
    if (prevMap && prev && prev.length === cur.length) {
      let changedCount = 0;
      const changed: TrackrNode[] = [];
      let structurallySame = true;
      for (let i = 0; i < cur.length; i++) {
        if (prev[i] === cur[i]) continue;
        if (prev[i].id !== cur[i].id) {
          structurallySame = false;
          break;
        }
        changedCount++;
        if (changedCount > 128) {
          structurallySame = false;
          break;
        }
        changed.push(cur[i]);
      }
      if (structurallySame) {
        if (changedCount === 0) return prevMap;
        const nextMap = new Map(prevMap);
        for (const n of changed) nextMap.set(n.id, n);
        syncNodeBodyStoreWithMap(nextMap);
        return nextMap;
      }
    }
    const m = new Map<number, TrackrNode>();
    for (const n of cur) m.set(n.id, n);
    syncNodeBodyStoreWithMap(m);
    return m;
  });
  const structuralNodesById = createMemo(() => getVaultStructureIndex(structuralNodes()).byId);
  const templateFolderVersion = createMemo(() => {
    const tid = templatesNodeId?.() ?? null;
    const list = structuralNodes();
    return setActiveTemplatesFolder(tid, list);
  });
  const trackTemplatesFolder = () => {
    templateFolderVersion();
  };
  setTemplatesFolderTracker(trackTemplatesFolder);
  onCleanup(() => {
    setTemplatesFolderTracker(null);
  });
  const templateNodeIds = createMemo(
    () => {
      templateFolderVersion();
      return structuralNodes().filter((n) => isTemplateNode(n)).map((n) => n.id);
    },
    { equals: shallowArrayEqual },
  );
  const hasScopedModels = createMemo(() => models().some((m) => m.scope_node_id != null));
  const emptyNodeMap = new Map<number, TrackrNode>();
  const globalResolvedModels = createMemo(() =>
    resolveModelsForScope(models(), null, emptyNodeMap),
  );
  const scopedModelsCache = createMemo(() => {
    models();
    structuralNodesById();
    return new Map<number | null, Model[]>();
  });
  const scopedFormsCache = createMemo(() => {
    models();
    formsByModelId();
    formsByModel();
    structuralNodesById();
    return new Map<number | null, Record<string, ModelForm>>();
  });
  function modelsForScope(scopeNodeId: number | null): Model[] {
    if (!hasScopedModels()) return globalResolvedModels();
    const cache = scopedModelsCache();
    let hit = cache.get(scopeNodeId);
    if (!hit) {
      hit = resolveModelsForScope(models(), scopeNodeId, structuralNodesById());
      cache.set(scopeNodeId, hit);
    }
    return hit;
  }
  function formsForScope(scopeNodeId: number | null): Record<string, ModelForm> {
    if (!hasScopedModels()) return formsByModel();
    const cache = scopedFormsCache();
    let hit = cache.get(scopeNodeId);
    if (!hit) {
      const resolved = modelsForScope(scopeNodeId);
      const byId = formsByModelId();
      const fallback = formsByModel();
      const out: Record<string, ModelForm> = {};
      for (const m of resolved) {
        const f = byId[m.id] ?? fallback[m.name];
        if (f) out[m.name] = f;
      }
      hit = out;
      cache.set(scopeNodeId, hit);
    }
    return hit;
  }
  // Every page in the sidebar tree (no collection rows or templates), by title.
  const treePages = createMemo(
    () =>
      structuralNodes()
        .filter((n) => !isRow(n) && !isTemplateNode(n))
        .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" })),
    { equals: shallowArrayEqual },
  );
  const nonTemplateNodes = createMemo(
    () => {
      if (templateNodeIds().length === 0) return nodes();
      return nodes().filter((n) => !isTemplateNode(n));
    },
    { equals: shallowArrayEqual },
  );
  const orphanedNodesList = createMemo(() => rawPartition().orphaned);
  const trashedNodes = createMemo(() => rawPartition().trashed);
  // Replaces the active (visible) nodes, keeping trashed and orphaned ones.
  // Pass an updater to build on the latest pending list: writes made earlier in
  // the same tick are not visible through nodes() until the next flush.
  function setNodes(next: NodesUpdate) {
    setRawNodes((prevRaw) => {
      const prevActive: TrackrNode[] = [];
      const prevHidden: TrackrNode[] = [];
      for (let i = 0; i < prevRaw.length; i++) {
        const n = prevRaw[i];
        if (isTrashedNode(n) || isOrphanedNode(n)) prevHidden.push(n);
        else prevActive.push(n);
      }
      const nextActive = typeof next === "function" ? next(prevActive) : next;
      if (prevHidden.length === 0) return nextActive;
      const hiddenIds = new Set<number>();
      for (let i = 0; i < prevHidden.length; i++) hiddenIds.add(prevHidden[i].id);
      for (let i = 0; i < nextActive.length; i++) {
        const id = nextActive[i].id;
        if (hiddenIds.has(id)) hiddenIds.delete(id);
      }
      if (hiddenIds.size === 0) return nextActive;
      const out = nextActive.slice();
      for (let i = 0; i < prevHidden.length; i++) {
        const h = prevHidden[i];
        if (hiddenIds.has(h.id)) out.push(h);
      }
      return out;
    });
  }

  const dueTodayNodes = createMemo(
    (): TrackrNode[] => {
      templateFolderVersion();
      const today = todayIso();
      return structuralNodes().filter((n) => {
        if (isTemplateNode(n)) return false;
        for (const [k, v] of Object.entries(n.props)) {
          if (k.startsWith("_")) continue;
          if (typeof v === "string" && v.slice(0, 10) === today) return true;
        }
        return false;
      });
    },
    { equals: shallowArrayEqual },
  );

  function canvasBlocksForNode(nodeId: number): PageBlock[] {
    return allBlocks().filter((b) => b.container_id === nodeId && isCanvasBlock(b));
  }

  const docBlocksByPageId = createMemo(() => {
    const grouped = new Map<number, PageBlock[]>();
    for (const b of allBlocks()) {
      if (!isCanvasBlock(b)) continue;
      let list = grouped.get(b.container_id);
      if (!list) {
        list = [];
        grouped.set(b.container_id, list);
      }
      list.push(b);
    }
    return grouped;
  });

  function docBlocksForNode(nodeId: number): PageBlock[] {
    return docBlocksByPageId().get(nodeId) ?? EMPTY_DOC_BLOCKS;
  }

  function sortBySidebarOrder(list: TrackrNode[]): TrackrNode[] {
    return sortNodesBySidebarOrder(list, sidebarOrder());
  }

  // The sidebar tree: every page by parent. Collection rows (and the pages
  // under them), unmigrated legacy `_page_template` pages, and sidebar-hidden
  // pages stay out; pages inside the `Templates` folder show normally in the tree.
  const pagesByParentId = createMemo(() => {
    templateFolderVersion();
    const structIdx = getVaultStructureIndex(structuralNodes());
    const byId = structIdx.byId;
    const grouped = new Map<number | null, TrackrNode[]>();
    const hidden = (n: TrackrNode) => isRow(n) || isLegacyTemplateNode(n) || isSidebarHidden(n);
    for (const [rawPid, children] of structIdx.byParent) {
      // Check once per parent bucket whether this parent chain is hidden instead of walking per child.
      let parentHidden = false;
      let walk = rawPid;
      let guard = 0;
      while (walk !== null && guard < 32) {
        const anc = byId.get(walk);
        if (!anc) break;
        if (hidden(anc)) {
          parentHidden = true;
          break;
        }
        walk = anc.parent_id;
        guard++;
      }
      if (parentHidden) continue;
      const pid = rawPid !== null && byId.has(rawPid) ? rawPid : null;
      let list = grouped.get(pid);
      for (let i = 0; i < children.length; i++) {
        const n = children[i];
        if (hidden(n)) continue;
        if (!list) {
          list = [];
          grouped.set(pid, list);
        }
        list.push(n);
      }
    }
    const sorted = new Map<number | null, TrackrNode[]>();
    for (const [pid, list] of grouped) {
      sorted.set(pid, sortBySidebarOrder(list));
    }
    return sorted;
  });

  const rootPages = createMemo(
    (): TrackrNode[] => pagesByParentId().get(null) ?? [],
    { equals: shallowArrayEqual },
  );

  const referencedBackingNodeIds = createMemo(() =>
    collectReferencedBackingNodeIds(structuralNodes(), allBlocks(), formsByModel()),
  );

  const hiddenPages = createMemo(
    (): TrackrNode[] => {
      const referenced = referencedBackingNodeIds();
      return sortBySidebarOrder(
        structuralNodes().filter((n) => {
          if (isRow(n) || isTemplateNode(n)) return false;
          if (isBackingList(n)) {
            // Active backing lists stay out of Hidden; orphaned ones surface automatically
            // so nothing can ever get stuck in invisible limbo.
            return !referenced.has(n.id);
          }
          return isSidebarHidden(n);
        }),
      );
    },
    { equals: shallowArrayEqual },
  );

  function childPages(parentId: number): TrackrNode[] {
    return pagesByParentId().get(parentId) ?? [];
  }

  // Every template, saved and built in: the one list the template pickers show.
  // Reads only the few template IDs via nodesById so editing a regular page's body
  // never scans 10k nodes or rebuilds pageTemplates.
  const savedTemplateNodes = createMemo(
    () => {
      const ids = templateNodeIds();
      if (ids.length === 0) return [] as TrackrNode[];
      const byId = nodesById();
      const out: TrackrNode[] = [];
      for (let i = 0; i < ids.length; i++) {
        const n = byId.get(ids[i]);
        if (n) out.push(n);
      }
      return out;
    },
    { equals: shallowArrayEqual },
  );
  const pageTemplates = createMemo((): PageTemplate[] => {
    templateFolderVersion();
    return templateList(savedTemplateNodes(), allBlocks());
  });

  const owningCollectionsForNode = (node: TrackrNode) =>
    resolveOwningCollections(node, allBlocks());

  const collectionFieldsForNode = (node: TrackrNode) =>
    resolveCollectionFields(node, allBlocks());

  const collectionDefaultFullWidthForNode = (
    node: TrackrNode | null | undefined,
    sourceBlockId?: number,
  ) => resolveCollectionDefaultFullWidth(node, allBlocks(), sourceBlockId);

  const effectiveFullWidthForNode = (
    node: TrackrNode | null | undefined,
    sourceBlockId?: number,
  ) => resolveEffectiveFullWidth(node, allBlocks(), sourceBlockId);

  function collectionBadgeLabelForNode(node: TrackrNode): string {
    return resolveCollectionBadgeLabel(node, allBlocks());
  }

  const siblingsForNode = (node: TrackrNode, sourceBlockId?: number) => {
    const inCollection = resolveSiblingsForNode(node, structuralNodes(), allBlocks(), sourceBlockId);
    if (inCollection.length > 0) return inCollection;
    // Pages outside a collection step through their sidebar siblings (including
    // sibling templates when browsing inside the Templates folder).
    if (isRow(node)) return [];
    const nodeIsTpl = isTemplateNode(node);
    return sortBySidebarOrder(
      structuralNodes().filter(
        (n) => n.parent_id === node.parent_id && !isRow(n) && isTemplateNode(n) === nodeIsTpl,
      ),
    );
  };

  function ownedLocalItemsForBlock(block: PageBlock): TrackrNode[] {
    if (block.kind !== "collection") return [];
    const cfg = parseFlatDcf(block.config_dcf);
    const scope = cfg.scope || "local";
    const explicitPages = (cfg.source_containers || "").trim();
    if (scope !== "local" || explicitPages.length > 0) return [];
    return resolveCollectionNodes(block, structuralNodes(), allBlocks()).filter(
      (n) => n.parent_id === block.container_id,
    );
  }

  function workflowCountForNode(nodeId: number): number {
    let count = 0;
    for (const m of models()) {
      if ((m.scope_node_id ?? null) === nodeId) count += 1;
    }
    for (const b of allBlocks()) {
      if (
        b.container_id === nodeId &&
        (isReportBlock(b) || b.kind === "automation")
      ) {
        count += 1;
      }
    }
    return count;
  }

  return {
    models, setModels, formsByModelId, setFormsByModelId, formsByModel, allBlocks, setAllBlocks,
    setBlocksLoaded, rawNodes, setRawNodes, nodes, setNodes, nodesById, structuralNodes,
    structuralNodesById, modelsForScope,
    formsForScope, treePages, nonTemplateNodes, orphanedNodesList, trashedNodes, dueTodayNodes,
    canvasBlocksForNode, docBlocksForNode, sortBySidebarOrder, rootPages, hiddenPages, childPages,
    pageTemplates, owningCollectionsForNode, collectionFieldsForNode,
    collectionDefaultFullWidthForNode, effectiveFullWidthForNode, collectionBadgeLabelForNode,
    siblingsForNode, ownedLocalItemsForBlock, workflowCountForNode,
  };
}
