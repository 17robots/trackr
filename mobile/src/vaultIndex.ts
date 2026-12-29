import {
  isBackingList,
  isTemplateNode,
  isTrashedNode,
  parseNodeAliases,
  type TrackrNode,
  type VaultMetaIndex,
} from "./types";

export type { VaultMetaIndex };

export const EMPTY_VAULT_META_INDEX: VaultMetaIndex = {
  byId: new Map(),
  byParent: new Map(),
  byTitleLower: new Map(),
  resolvedLinkSet: new Set(),
};

const INCREMENTAL_DELTA_MAX = 8;

function isExcludedFromLinkIndex(n: TrackrNode): boolean {
  return isTrashedNode(n) || isTemplateNode(n) || isBackingList(n);
}

function rawAliasProp(n: TrackrNode): unknown {
  const p = n.props;
  if (!p) return undefined;
  return p.aliases ?? p.alias ?? p.Aliases ?? p.Alias;
}

function sameAliasValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }
  return false;
}

function addNodeToLinkIndices(
  n: TrackrNode,
  byTitleLower: Map<string, TrackrNode>,
  resolvedLinkSet: Set<string>,
): void {
  if (isExcludedFromLinkIndex(n)) return;
  const titleKey = (n.title || "").trim().toLowerCase();
  if (titleKey) {
    if (!byTitleLower.has(titleKey)) byTitleLower.set(titleKey, n);
    resolvedLinkSet.add(titleKey);
  }
  resolvedLinkSet.add(String(n.id));
  for (const al of parseNodeAliases(n)) {
    const k = al.trim().toLowerCase();
    if (k) resolvedLinkSet.add(k);
  }
}

function buildLinkIndices(nodes: readonly TrackrNode[]): {
  byTitleLower: Map<string, TrackrNode>;
  resolvedLinkSet: Set<string>;
} {
  const byTitleLower = new Map<string, TrackrNode>();
  const resolvedLinkSet = new Set<string>();
  for (let i = 0; i < nodes.length; i += 1) {
    addNodeToLinkIndices(nodes[i], byTitleLower, resolvedLinkSet);
  }
  return { byTitleLower, resolvedLinkSet };
}

/**
 * Builds the complete VaultMetaIndex in a single O(N) pass over `nodes`.
 */
export function buildVaultMetaIndex(nodes: readonly TrackrNode[]): VaultMetaIndex {
  if (nodes.length === 0) return EMPTY_VAULT_META_INDEX;

  const byId = new Map<number, TrackrNode>();
  const byParent = new Map<number | null, TrackrNode[]>();
  const byTitleLower = new Map<string, TrackrNode>();
  const resolvedLinkSet = new Set<string>();

  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i];
    byId.set(n.id, n);
    const pid = n.parent_id ?? null;
    const siblings = byParent.get(pid);
    if (siblings) {
      siblings.push(n);
    } else {
      byParent.set(pid, [n]);
    }
    addNodeToLinkIndices(n, byTitleLower, resolvedLinkSet);
  }

  return { byId, byParent, byTitleLower, resolvedLinkSet };
}

/**
 * Incrementally updates `prev` when `nextNodes` differs from `prevNodes` by at most
 * INCREMENTAL_DELTA_MAX (8) nodes. Reuses unchanged parent buckets and preserves the
 * exact `byTitleLower` and `resolvedLinkSet` references when no titles, aliases, or
 * exclusion flags changed. Falls back to a single-pass `buildVaultMetaIndex` on bulk changes.
 */
export function updateVaultMetaIndex(
  prev: VaultMetaIndex | null,
  prevNodes: readonly TrackrNode[],
  nextNodes: readonly TrackrNode[],
): VaultMetaIndex {
  if (nextNodes.length === 0) return EMPTY_VAULT_META_INDEX;
  if (!prev || prevNodes.length === 0) return buildVaultMetaIndex(nextNodes);
  if (prevNodes === nextNodes) return prev;

  // Fast path 1: Same length, same ID order, <= 8 updated nodes (prop/body/title/parent edits & SSE deltas)
  if (prevNodes.length === nextNodes.length) {
    const changedIndices: number[] = [];
    for (let i = 0; i < nextNodes.length; i += 1) {
      if (prevNodes[i] !== nextNodes[i]) {
        changedIndices.push(i);
        if (changedIndices.length > INCREMENTAL_DELTA_MAX) {
          return buildVaultMetaIndex(nextNodes);
        }
      }
    }
    if (changedIndices.length === 0) return prev;

    // Verify IDs match at changed slots before applying in-place incremental update
    for (const idx of changedIndices) {
      if (prevNodes[idx].id !== nextNodes[idx].id) {
        return buildVaultMetaIndex(nextNodes);
      }
    }

    const byId = new Map(prev.byId);
    const byParent = new Map(prev.byParent);
    const affectedParents = new Set<number | null>();
    const replacedById = new Map<number, { oldNode: TrackrNode; newNode: TrackrNode }>();
    let linkIndexDirty = false;
    let titleLowerValueDirty = false;

    for (const idx of changedIndices) {
      const oldNode = prevNodes[idx];
      const newNode = nextNodes[idx];
      byId.set(newNode.id, newNode);
      replacedById.set(newNode.id, { oldNode, newNode });
      const oldPid = oldNode.parent_id ?? null;
      const newPid = newNode.parent_id ?? null;
      affectedParents.add(oldPid);
      if (oldPid !== newPid) affectedParents.add(newPid);

      const oldExcl = isExcludedFromLinkIndex(oldNode);
      const newExcl = isExcludedFromLinkIndex(newNode);
      if (
        oldExcl !== newExcl ||
        (oldNode.title || "") !== (newNode.title || "") ||
        !sameAliasValue(rawAliasProp(oldNode), rawAliasProp(newNode))
      ) {
        linkIndexDirty = true;
      } else if (!newExcl) {
        const key = (newNode.title || "").trim().toLowerCase();
        if (key && prev.byTitleLower.get(key)?.id === newNode.id) {
          titleLowerValueDirty = true;
        }
      }
    }

    // Update only the 1-2 affected parent buckets; every other parent bucket array is reused as-is
    for (const pid of affectedParents) {
      const prevBucket = prev.byParent.get(pid) ?? [];
      const nextBucket: TrackrNode[] = [];
      for (let i = 0; i < prevBucket.length; i += 1) {
        const item = prevBucket[i];
        const rep = replacedById.get(item.id);
        if (!rep) {
          nextBucket.push(item);
        } else if ((rep.newNode.parent_id ?? null) === pid) {
          nextBucket.push(rep.newNode);
        }
      }
      for (const { oldNode, newNode } of replacedById.values()) {
        if ((oldNode.parent_id ?? null) !== pid && (newNode.parent_id ?? null) === pid) {
          nextBucket.push(newNode);
        }
      }
      if (nextBucket.length === 0) {
        byParent.delete(pid);
      } else {
        byParent.set(pid, nextBucket);
      }
    }

    if (linkIndexDirty) {
      const { byTitleLower, resolvedLinkSet } = buildLinkIndices(nextNodes);
      return { byId, byParent, byTitleLower, resolvedLinkSet };
    }

    if (titleLowerValueDirty) {
      // Refresh only the changed node reference inside byTitleLower while keeping resolvedLinkSet untouched
      const byTitleLower = new Map(prev.byTitleLower);
      for (const { newNode } of replacedById.values()) {
        if (isExcludedFromLinkIndex(newNode)) continue;
        const key = (newNode.title || "").trim().toLowerCase();
        if (key && byTitleLower.get(key)?.id === newNode.id) {
          byTitleLower.set(key, newNode);
        }
      }
      return { byId, byParent, byTitleLower, resolvedLinkSet: prev.resolvedLinkSet };
    }

    return {
      byId,
      byParent,
      byTitleLower: prev.byTitleLower,
      resolvedLinkSet: prev.resolvedLinkSet,
    };
  }

  // Fast path 2: Appended 1-8 brand-new nodes at the tail with untouched prefix (createPage / SSE insert)
  const deltaLen = nextNodes.length - prevNodes.length;
  if (deltaLen > 0 && deltaLen <= INCREMENTAL_DELTA_MAX) {
    let prefixMatch = true;
    for (let i = 0; i < prevNodes.length; i += 1) {
      if (prevNodes[i] !== nextNodes[i]) {
        prefixMatch = false;
        break;
      }
    }
    if (prefixMatch) {
      const addedNodes = nextNodes.slice(prevNodes.length);
      if (addedNodes.every((n) => !prev.byId.has(n.id))) {
        const byId = new Map(prev.byId);
        const byParent = new Map(prev.byParent);
        let byTitleLower = prev.byTitleLower;
        let resolvedLinkSet = prev.resolvedLinkSet;
        let clonedLinks = false;

        for (const n of addedNodes) {
          byId.set(n.id, n);
          const pid = n.parent_id ?? null;
          const prevBucket = byParent.get(pid);
          byParent.set(pid, prevBucket ? [...prevBucket, n] : [n]);
          if (!isExcludedFromLinkIndex(n)) {
            if (!clonedLinks) {
              byTitleLower = new Map(prev.byTitleLower);
              resolvedLinkSet = new Set(prev.resolvedLinkSet);
              clonedLinks = true;
            }
            addNodeToLinkIndices(n, byTitleLower, resolvedLinkSet);
          }
        }
        return { byId, byParent, byTitleLower, resolvedLinkSet };
      }
    }
  }

  return buildVaultMetaIndex(nextNodes);
}
