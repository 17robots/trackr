import { useCallback, useSyncExternalStore } from "react";

export const MAX_RAM_BODIES = 64;
export const MAX_RAM_BODY_BYTES = 8 * 1024 * 1024; // 8M UTF-16 chars (~16 MB worst-case heap)

export interface NodeBodyEntry {
  body: string;
  updatedAt: string;
  bytes: number;
}

let maxRamBodiesLimit = MAX_RAM_BODIES;
let maxRamBodyBytesLimit = MAX_RAM_BODY_BYTES;

const entries = new Map<number, NodeBodyEntry>();
let totalBytes = 0;
let pinnedIds = new Set<number>();
const listenersById = new Map<number, Set<() => void>>();

function notifyId(id: number): void {
  const set = listenersById.get(id);
  if (!set || set.size === 0) return;
  for (const fn of Array.from(set)) {
    fn();
  }
}

function evictIfNeeded(): number[] {
  const evicted: number[] = [];
  while (entries.size > maxRamBodiesLimit || totalBytes > maxRamBodyBytesLimit) {
    let victimId: number | null = null;
    for (const key of entries.keys()) {
      if (!pinnedIds.has(key)) {
        victimId = key;
        break;
      }
    }
    if (victimId === null) break;
    const victim = entries.get(victimId);
    entries.delete(victimId);
    if (victim) {
      totalBytes = Math.max(0, totalBytes - victim.bytes);
    }
    evicted.push(victimId);
  }
  return evicted;
}

function touchEntryLru(id: number, entry: NodeBodyEntry): void {
  entries.delete(id);
  entries.set(id, entry);
}

/**
 * Subscribe to updates for a single nodeId. Only listeners registered for that exact
 * nodeId are notified when its body changes or is evicted.
 */
export function subscribeNodeBody(id: number, listener: () => void): () => void {
  let set = listenersById.get(id);
  if (!set) {
    set = new Set();
    listenersById.set(id, set);
  }
  set.add(listener);
  return () => {
    const cur = listenersById.get(id);
    if (!cur) return;
    cur.delete(listener);
    if (cur.size === 0) {
      listenersById.delete(id);
    }
  };
}

/**
 * Store or update a single node body in the external LRU-capped RAM store.
 * Returns without notifying subscribers if both `body` and `updatedAt` are unchanged.
 */
export function setNodeBody(id: number, body: string, updatedAt = ""): void {
  const nextBody = typeof body === "string" ? body : "";
  const nextUpdatedAt = typeof updatedAt === "string" ? updatedAt : "";
  const existing = entries.get(id);
  if (existing && existing.body === nextBody && existing.updatedAt === nextUpdatedAt) {
    touchEntryLru(id, existing);
    return;
  }

  const nextBytes = nextBody.length;
  if (existing) {
    totalBytes = Math.max(0, totalBytes - existing.bytes);
    entries.delete(id);
  }
  const entry: NodeBodyEntry = {
    body: nextBody,
    updatedAt: nextUpdatedAt,
    bytes: nextBytes,
  };
  entries.set(id, entry);
  totalBytes += nextBytes;

  const evicted = evictIfNeeded();
  const toNotify = new Set<number>(evicted);
  toNotify.add(id);
  for (const nid of toNotify) {
    notifyId(nid);
  }
}

/**
 * Batch-insert/update node bodies with a single LRU eviction pass and per-nodeId notifications.
 */
export function setNodeBodiesBatch(
  batch: ReadonlyArray<{ id: number; body: string; updatedAt?: string }>,
): void {
  if (batch.length === 0) return;
  const changed = new Set<number>();
  for (const item of batch) {
    const nextBody = typeof item.body === "string" ? item.body : "";
    const nextUpdatedAt = typeof item.updatedAt === "string" ? item.updatedAt : "";
    const existing = entries.get(item.id);
    if (existing && existing.body === nextBody && existing.updatedAt === nextUpdatedAt) {
      touchEntryLru(item.id, existing);
      continue;
    }
    const nextBytes = nextBody.length;
    if (existing) {
      totalBytes = Math.max(0, totalBytes - existing.bytes);
      entries.delete(item.id);
    }
    entries.set(item.id, {
      body: nextBody,
      updatedAt: nextUpdatedAt,
      bytes: nextBytes,
    });
    totalBytes += nextBytes;
    changed.add(item.id);
  }
  const evicted = evictIfNeeded();
  for (const nid of evicted) changed.add(nid);
  for (const nid of changed) {
    notifyId(nid);
  }
}

/**
 * Imperative read of a node body string. Promotes the entry to MRU on hit.
 */
export function getNodeBody(id: number): string | undefined {
  const entry = entries.get(id);
  if (!entry) return undefined;
  touchEntryLru(id, entry);
  return entry.body;
}

/**
 * Pure snapshot read of a node body entry (safe for React useSyncExternalStore).
 */
export function getNodeBodyEntry(id: number): NodeBodyEntry | undefined {
  return entries.get(id);
}

/**
 * Checks whether `id` has a hydrated body in RAM (optionally validating `updatedAt` freshness).
 */
export function hasNodeBody(id: number, requiredUpdatedAt?: string): boolean {
  const entry = entries.get(id);
  if (!entry) return false;
  if (requiredUpdatedAt && entry.updatedAt && entry.updatedAt < requiredUpdatedAt) {
    return false;
  }
  return true;
}

export function deleteNodeBody(id: number): void {
  const existing = entries.get(id);
  if (!existing) return;
  entries.delete(id);
  totalBytes = Math.max(0, totalBytes - existing.bytes);
  notifyId(id);
}

export function clearNodeBodies(): void {
  if (entries.size === 0) return;
  const clearedIds = Array.from(entries.keys());
  entries.clear();
  totalBytes = 0;
  for (const id of clearedIds) {
    notifyId(id);
  }
}

/**
 * Pins the given node IDs (active tab pages + top Back/Forward targets) so LRU
 * eviction never drops currently viewed or adjacent-history bodies while viewed.
 */
export function pinNodeIds(ids: Iterable<number>): void {
  const next = new Set<number>();
  for (const id of ids) {
    if (typeof id === "number" && Number.isFinite(id)) {
      next.add(id);
    }
  }
  pinnedIds = next;
  const evicted = evictIfNeeded();
  for (const nid of evicted) {
    notifyId(nid);
  }
}

/**
 * Resolves the freshest available body and omitted status for a node by preferring
 * the external `nodeBodyStore` when present and fresh, falling back to `node.body_md`.
 */
export function resolveNodeBodyState(
  node: { id: number; body_md?: string; body_omitted?: boolean; updated_at?: string } | null | undefined,
  storeEntry?: NodeBodyEntry | undefined,
): { body: string; bodyOmitted: boolean } {
  if (!node) return { body: "", bodyOmitted: false };
  const entry = storeEntry !== undefined ? storeEntry : entries.get(node.id);
  if (entry) {
    const isFresh = !node.updated_at || !entry.updatedAt || entry.updatedAt >= node.updated_at;
    if (isFresh) {
      return { body: entry.body, bodyOmitted: false };
    }
    if (!node.body_omitted) {
      return { body: node.body_md ?? "", bodyOmitted: false };
    }
    // Stale cached body: show immediately while background fetch refreshes it
    return { body: entry.body, bodyOmitted: true };
  }
  return {
    body: node.body_md ?? "",
    bodyOmitted: Boolean(node.body_omitted),
  };
}

/**
 * React hook subscribing ONLY to the exact `nodeId`'s body entry.
 * Background hydrations of other nodes never trigger a re-render here.
 */
export function useNodeBody(id: number | null | undefined): NodeBodyEntry | undefined {
  const validId = typeof id === "number" && Number.isFinite(id) ? id : null;
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (validId === null) return () => {};
      return subscribeNodeBody(validId, onStoreChange);
    },
    [validId],
  );
  const getSnapshot = useCallback(
    () => (validId === null ? undefined : entries.get(validId)),
    [validId],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Diagnostics & test helpers */
export function getNodeBodyStoreStats(): {
  count: number;
  totalBytes: number;
  pinnedCount: number;
} {
  return {
    count: entries.size,
    totalBytes,
    pinnedCount: pinnedIds.size,
  };
}

export function resetNodeBodyStoreForTests(opts?: {
  maxBodies?: number;
  maxBytes?: number;
}): void {
  maxRamBodiesLimit = opts?.maxBodies ?? MAX_RAM_BODIES;
  maxRamBodyBytesLimit = opts?.maxBytes ?? MAX_RAM_BODY_BYTES;
  pinnedIds = new Set();
  clearNodeBodies();
}
