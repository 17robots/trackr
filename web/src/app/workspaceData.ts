// The open workspace's data: its models and forms, every page and block, and
// the views over them the rest of the app reads (the sidebar tree, trash,
// templates, blocks per page and collection inheritance).

import { createMemo, createSignal, type Accessor } from "solid-js";
import {
  collectReferencedBackingNodeIds,
  templateCollectionId,
  isCanvasBlock,
  isBackingList,
  isSidebarHidden,
  isTemplateNode,
  isTrashedNode,
  linkStructuralNodes,
  parseFlatDcf,
  templateList,
  resolveCollectionNodes,
  resolveModelsForScope,
  type PageBlock,
  type Model,
  type ModelForm,
  type PageTemplate,
  type TrackrNode,
} from "../api";
import { todayIso } from "../dates";
import { isRow } from "../pageView";
import { shallowArrayEqual, shallowRecordEqual } from "../reactive";
import { isReportBlock } from "../reports";
import {
  collectionBadgeLabelForNode as resolveCollectionBadgeLabel,
  collectionDefaultFullWidthForNode as resolveCollectionDefaultFullWidth,
  collectionFieldsForNode as resolveCollectionFields,
  effectiveFullWidthForNode as resolveEffectiveFullWidth,
  owningCollectionsForNode as resolveOwningCollections,
  siblingsForNode as resolveSiblingsForNode,
} from "./nodeInheritance";
import { sortNodesBySidebarOrder, type NodesUpdate } from "./workspaceHelpers";

export interface WorkspaceDataDeps {
  sidebarOrder: Accessor<number[]>;
}

const EMPTY_DOC_BLOCKS: PageBlock[] = [];

/** Minimum vault size before lazily-loaded cold page bodies are evicted from JS heap. */
export const BODY_LRU_NODE_THRESHOLD = 500;
/** Maximum non-dirty, non-pinned hydrated page bodies retained in JS heap on large vaults. */
export const BODY_LRU_MAX_HYDRATED = 80;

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
  const next = nodes.map((n) => {
    if (toEvict.has(n.id) && !n.body_omitted) {
      changed = true;
      return { ...n, body_md: "", body_omitted: true };
    }
    return n;
  });
  return changed ? next : nodes;
}

export function createWorkspaceData(deps: WorkspaceDataDeps) {
  const { sidebarOrder } = deps;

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

  const nodes = createMemo(() =>
    rawNodes().filter((n) => !isTrashedNode(n) && !isOrphanedNode(n)),
  );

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

  const nodesById = createMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (const n of nodes()) m.set(n.id, n);
    return m;
  });
  const structuralNodesById = createMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (const n of structuralNodes()) m.set(n.id, n);
    return m;
  });
  function modelsForScope(scopeNodeId: number | null): Model[] {
    return resolveModelsForScope(models(), scopeNodeId, structuralNodesById());
  }
  function formsForScope(scopeNodeId: number | null): Record<string, ModelForm> {
    const resolved = modelsForScope(scopeNodeId);
    const byId = formsByModelId();
    const fallback = formsByModel();
    const out: Record<string, ModelForm> = {};
    for (const m of resolved) {
      const f = byId[m.id] ?? fallback[m.name];
      if (f) out[m.name] = f;
    }
    return out;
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
    () => nodes().filter((n) => !isTemplateNode(n)),
    { equals: shallowArrayEqual },
  );
  const orphanedNodesList = createMemo(() =>
    rawNodes().filter((n) => !isTrashedNode(n) && isOrphanedNode(n)),
  );
  const trashedNodes = createMemo(() =>
    rawNodes()
      .filter((n) => isTrashedNode(n))
      .sort((a, b) =>
        String(b.props?._trashed_at || b.updated_at).localeCompare(
          String(a.props?._trashed_at || a.updated_at),
        ),
      ),
  );
  // Replaces the active (visible) nodes, keeping trashed and orphaned ones.
  // Pass an updater to build on the latest pending list: writes made earlier in
  // the same tick are not visible through nodes() until the next flush.
  function setNodes(next: NodesUpdate) {
    setRawNodes((prevRaw) => {
      const hidden = (n: TrackrNode) => isTrashedNode(n) || isOrphanedNode(n);
      const nextActive = typeof next === "function" ? next(prevRaw.filter((n) => !hidden(n))) : next;
      const nextIds = new Set(nextActive.map((n) => n.id));
      const preserved = prevRaw.filter((n) => !nextIds.has(n.id) && hidden(n));
      return [...nextActive, ...preserved];
    });
  }

  const dueTodayNodes = createMemo(
    (): TrackrNode[] => {
      const today = todayIso();
      return structuralNodes().filter((n) => {
        if (n.props._page_template) return false;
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
  // under them), templates, and sidebar-hidden pages stay out; a page whose
  // parent is gone sits at the top.
  const pagesByParentId = createMemo(() => {
    const grouped = new Map<number | null, TrackrNode[]>();
    const byId = structuralNodesById();
    const hidden = (n: TrackrNode) => isRow(n) || isTemplateNode(n) || isSidebarHidden(n);
    for (const n of structuralNodes()) {
      if (hidden(n)) continue;
      let underHidden = false;
      let walk = n.parent_id;
      let guard = 0;
      while (walk !== null && guard < 32) {
        const anc = byId.get(walk);
        if (!anc) break;
        if (hidden(anc)) {
          underHidden = true;
          break;
        }
        walk = anc.parent_id;
        guard++;
      }
      if (underHidden) continue;
      const pid = n.parent_id !== null && byId.has(n.parent_id) ? n.parent_id : null;
      let list = grouped.get(pid);
      if (!list) {
        list = [];
        grouped.set(pid, list);
      }
      list.push(n);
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
  const pageTemplates = createMemo((): PageTemplate[] => templateList(nodes()));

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
    // Pages outside a collection step through their sidebar siblings.
    if (isRow(node)) return [];
    return sortBySidebarOrder(
      structuralNodes().filter((n) => n.parent_id === node.parent_id && !isRow(n) && !isTemplateNode(n)),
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
