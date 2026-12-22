// Tracks optimistic negative node IDs while a page creation POST is in flight,
// plus freshly created named pages that should immediately focus the body editor.

const resolvedIds = new Map<number, number>();
const pendingCreates = new Map<number, Promise<number | null>>();
const freshNamedPages = new Set<number>();

/** Registers an in-flight createNode call for an optimistic negative ID. */
export function registerOptimisticCreate(
  tempId: number,
  promise: Promise<number | null>,
): void {
  if (tempId >= 0) return;
  const tracked = promise
    .then((realId) => {
      if (realId !== null && realId > 0) {
        resolvedIds.set(tempId, realId);
        if (freshNamedPages.delete(tempId)) {
          freshNamedPages.add(realId);
        }
        return realId;
      }
      freshNamedPages.delete(tempId);
      return null;
    })
    .catch(() => {
      freshNamedPages.delete(tempId);
      return null;
    })
    .finally(() => {
      if (pendingCreates.get(tempId) === tracked) {
        pendingCreates.delete(tempId);
      }
    });
  pendingCreates.set(tempId, tracked);
}

/** Resolves a tempId to its real server ID if creation has completed; otherwise returns id. */
export function resolveNodeId(id: number): number {
  if (id >= 0) return id;
  return resolvedIds.get(id) ?? id;
}

/** True when two IDs refer to the same logical page (including tempId -> realId swap). */
export function isSameLogicalNode(
  a: number | null | undefined,
  b: number | null | undefined,
): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;
  return resolveNodeId(a) === resolveNodeId(b);
}

/**
 * Waits for an optimistic tempId to resolve to a real server ID.
 * Positive IDs return immediately; failed or untracked temp IDs return null.
 */
export async function waitForRealNodeId(id: number): Promise<number | null> {
  if (id > 0) return id;
  const resolved = resolvedIds.get(id);
  if (resolved !== undefined) return resolved;
  const pending = pendingCreates.get(id);
  if (!pending) return null;
  return await pending;
}

/** Marks a freshly created named page so NodePageView focuses its editor body on open. */
export function markFreshNamedPage(nodeId: number): void {
  freshNamedPages.add(resolveNodeId(nodeId));
}

/** Consumes the fresh-named-page focus flag for a node (including resolved tempId). */
export function consumeFreshNamedPage(nodeId: number): boolean {
  const resolved = resolveNodeId(nodeId);
  if (freshNamedPages.delete(nodeId) || freshNamedPages.delete(resolved)) {
    return true;
  }
  for (const [tempId, realId] of resolvedIds.entries()) {
    if (realId === nodeId && freshNamedPages.delete(tempId)) {
      return true;
    }
  }
  return false;
}

/** Test helper to clear internal maps cleanly. */
export function resetOptimisticNodesForTests(): void {
  resolvedIds.clear();
  pendingCreates.clear();
  freshNamedPages.clear();
}
