// Offline Edit Queue: persists pending body & property mutations in localStorage
// while the browser/PWA is offline or the server is unreachable, and flushes them
// cleanly on reconnect.

import type { PropValue, TrackrClient, TrackrNode } from "../api";

const STORAGE_KEY = "trackr.offlineEdits.v1";

export interface OfflineNodeEdit {
  url: string;
  wsId: number;
  nodeId: number;
  body_md?: string;
  props?: Record<string, PropValue>;
  updatedAt: number;
}

const listeners = new Set<() => void>();
function notifyListeners() {
  for (const fn of listeners) fn();
}

export function subscribeOfflineEdits(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function normUrl(url: string | undefined): string {
  return (url ?? "").trim().replace(/\/+$/, "");
}

export function isNetworkLikeError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  if (err instanceof TypeError) return true;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("load failed") ||
    msg.includes("offline") ||
    msg.includes("econnrefused") ||
    msg.includes("timeout")
  );
}

export function loadOfflineEdits(): OfflineNodeEdit[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OfflineNodeEdit =>
        Boolean(item) &&
        typeof item.url === "string" &&
        typeof item.wsId === "number" &&
        typeof item.nodeId === "number",
    );
  } catch {
    return [];
  }
}

function saveOfflineEdits(list: OfflineNodeEdit[]) {
  try {
    if (list.length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore storage quota errors
  }
  notifyListeners();
}

export function queueOfflineBodyEdit(url: string, wsId: number, nodeId: number, body_md: string): void {
  const u = normUrl(url);
  const list = loadOfflineEdits();
  const existing = list.find((e) => e.url === u && e.wsId === wsId && e.nodeId === nodeId);
  if (existing) {
    existing.body_md = body_md;
    existing.updatedAt = Date.now();
  } else {
    list.push({ url: u, wsId, nodeId, body_md, updatedAt: Date.now() });
  }
  saveOfflineEdits(list);
}

export function clearOfflineBodyEdit(url: string, wsId: number, nodeId: number): void {
  const u = normUrl(url);
  const list = loadOfflineEdits();
  let changed = false;
  const next: OfflineNodeEdit[] = [];
  for (const item of list) {
    if (item.url === u && item.wsId === wsId && item.nodeId === nodeId) {
      if (item.body_md !== undefined) {
        changed = true;
        const restProps = item.props && Object.keys(item.props).length > 0 ? item.props : undefined;
        if (restProps) next.push({ ...item, body_md: undefined, props: restProps });
        continue;
      }
    }
    next.push(item);
  }
  if (changed) saveOfflineEdits(next);
}

export function queueOfflinePropEdit(
  url: string,
  wsId: number,
  nodeId: number,
  key: string,
  val: PropValue,
): void {
  const u = normUrl(url);
  const list = loadOfflineEdits();
  const existing = list.find((e) => e.url === u && e.wsId === wsId && e.nodeId === nodeId);
  if (existing) {
    existing.props = { ...(existing.props ?? {}), [key]: val };
    existing.updatedAt = Date.now();
  } else {
    list.push({ url: u, wsId, nodeId, props: { [key]: val }, updatedAt: Date.now() });
  }
  saveOfflineEdits(list);
}

export function countOfflineEditsFor(url: string, wsId: number | null | undefined): number {
  if (!wsId) return 0;
  const u = normUrl(url);
  return loadOfflineEdits().filter((e) => e.url === u && e.wsId === wsId).length;
}

export async function flushOfflineEditsFor(
  url: string,
  wsId: number,
  client: TrackrClient,
  onNodeSynced: (node: TrackrNode) => void,
): Promise<number> {
  const u = normUrl(url);
  const all = loadOfflineEdits();
  const matching = all.filter((e) => e.url === u && e.wsId === wsId);
  if (matching.length === 0) return 0;

  const succeededIds = new Set<number>();
  for (const item of matching) {
    const patch: { body_md?: string; props?: Record<string, PropValue> } = {};
    if (item.body_md !== undefined) patch.body_md = item.body_md;
    if (item.props && Object.keys(item.props).length > 0) patch.props = item.props;
    if (patch.body_md === undefined && !patch.props) {
      succeededIds.add(item.nodeId);
      continue;
    }
    try {
      const updated = await client.updateNode(wsId, item.nodeId, patch);
      onNodeSynced(updated);
      succeededIds.add(item.nodeId);
    } catch (err) {
      if (isNetworkLikeError(err)) break;
      // Drop permanently rejected item (e.g. deleted node 404) so it doesn't wedge the queue
      succeededIds.add(item.nodeId);
    }
  }

  if (succeededIds.size > 0) {
    const remaining = loadOfflineEdits().filter(
      (e) => !(e.url === u && e.wsId === wsId && succeededIds.has(e.nodeId)),
    );
    saveOfflineEdits(remaining);
  }
  return succeededIds.size;
}
