// Lightweight in-memory scroll & cursor state cache per (pane/tab, page),
// plus attachment cache per node to eliminate flicker and layout shift on page switch.

import type { Attachment } from "../api";
import { resolveNodeId } from "./optimisticNodes";

export interface PageViewState {
  scrollTop: number;
  cursorHead?: number;
}

const MAX_VIEW_STATES = 200;
const viewStates = new Map<string, PageViewState>();

function stateKey(scopeId: string, nodeId: number): string {
  return `${scopeId}:${resolveNodeId(nodeId)}`;
}

export function savePageViewState(
  scopeId: string,
  nodeId: number,
  state: PageViewState,
): void {
  const key = stateKey(scopeId, nodeId);
  viewStates.delete(key);
  viewStates.set(key, state);
  if (viewStates.size > MAX_VIEW_STATES) {
    const oldest = viewStates.keys().next().value;
    if (oldest !== undefined) viewStates.delete(oldest);
  }
}

export function loadPageViewState(
  scopeId: string,
  nodeId: number,
): PageViewState | undefined {
  return viewStates.get(stateKey(scopeId, nodeId));
}

export function clearPageViewStateForTab(scopeId: string): void {
  const prefix = `${scopeId}:`;
  for (const key of Array.from(viewStates.keys())) {
    if (key.startsWith(prefix)) viewStates.delete(key);
  }
}

export function reconcileViewStateNodeId(oldId: number, newId: number): void {
  if (oldId === newId) return;
  const suffix = `:${oldId}`;
  for (const [key, value] of Array.from(viewStates.entries())) {
    if (key.endsWith(suffix)) {
      const nextKey = `${key.slice(0, -suffix.length)}:${newId}`;
      viewStates.delete(key);
      if (!viewStates.has(nextKey)) viewStates.set(nextKey, value);
    }
  }
}

/* --- Per-node attachment cache (zero-flicker page switches + freshness TTL) --- */

const MAX_ATTACHMENT_CACHE = 300;
export const ATTACHMENT_CACHE_TTL_MS = 45_000;

interface AttachmentCacheEntry {
  items: Attachment[];
  fetchedAt: number;
}

const attachmentCache = new Map<number, AttachmentCacheEntry>();
let knownAttachmentNodeIds: Set<number> | null = null;

/** Seeds the known set of node IDs that have ≥1 attachment (from `/bootstrap`). */
export function setKnownAttachmentNodeIds(ids: readonly number[] | null | undefined): void {
  if (!Array.isArray(ids)) {
    knownAttachmentNodeIds = null;
    return;
  }
  knownAttachmentNodeIds = new Set(ids.filter((id) => Number.isFinite(id) && id > 0));
}

/** Marks a node as potentially having attachments (e.g. after an upload or external event). */
export function markNodeHasAttachments(nodeId: number): void {
  if (!knownAttachmentNodeIds) return;
  const id = resolveNodeId(nodeId);
  if (id > 0) knownAttachmentNodeIds.add(id);
}

/** True when bootstrap confirmed this vault's attachment index and `nodeId` has 0 attachments. */
export function isNodeKnownAttachmentFree(nodeId: number): boolean {
  if (!knownAttachmentNodeIds) return false;
  const id = resolveNodeId(nodeId);
  return id > 0 && !knownAttachmentNodeIds.has(id);
}

export function getCachedAttachments(nodeId: number): Attachment[] | undefined {
  return attachmentCache.get(resolveNodeId(nodeId))?.items;
}

export function getCachedAttachmentsEntry(
  nodeId: number,
  now = Date.now(),
  ttlMs = ATTACHMENT_CACHE_TTL_MS,
): { items: Attachment[]; fresh: boolean } | undefined {
  const entry = attachmentCache.get(resolveNodeId(nodeId));
  if (!entry) return undefined;
  return {
    items: entry.items,
    fresh: now - entry.fetchedAt < ttlMs,
  };
}

export function setCachedAttachments(
  nodeId: number,
  list: Attachment[],
  now = Date.now(),
): void {
  const id = resolveNodeId(nodeId);
  if (id <= 0) return;
  attachmentCache.delete(id);
  attachmentCache.set(id, { items: list, fetchedAt: now });
  if (attachmentCache.size > MAX_ATTACHMENT_CACHE) {
    const oldest = attachmentCache.keys().next().value;
    if (oldest !== undefined) attachmentCache.delete(oldest);
  }
}

export function invalidateAttachmentCache(nodeId?: number): void {
  if (nodeId === undefined) {
    attachmentCache.clear();
    knownAttachmentNodeIds = null;
  } else {
    const id = resolveNodeId(nodeId);
    attachmentCache.delete(id);
    if (knownAttachmentNodeIds && id > 0) knownAttachmentNodeIds.add(id);
  }
}

export function resetViewStateMemoryForTests(): void {
  viewStates.clear();
  attachmentCache.clear();
  knownAttachmentNodeIds = null;
}
