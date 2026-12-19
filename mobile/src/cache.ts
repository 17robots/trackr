import { Directory, File, Paths } from "expo-file-system";
import { clearMutationQueue } from "./syncEngine";
import type { TrackrNode, WorkspaceBootstrapResponse } from "./types";

const CACHE_DIR_NAME = "trackr-offline-cache";
const HISTORY_DIR_NAME = "trackr-page-history";

function cacheDir(): Directory {
  return new Directory(Paths.cache, CACHE_DIR_NAME);
}

function legacyCacheDir(): Directory {
  return new Directory(Paths.document, CACHE_DIR_NAME);
}

function historyDir(): Directory {
  return new Directory(Paths.cache, HISTORY_DIR_NAME);
}

function legacyHistoryDir(): Directory {
  return new Directory(Paths.document, HISTORY_DIR_NAME);
}

function safePart(raw: string, maxLen = 40): string {
  return (raw || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, maxLen) || "default";
}

function ensureCacheDir(): Directory {
  const dir = cacheDir();
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

export interface CachedSnapshot {
  savedAt: number;
  bootstrap: WorkspaceBootstrapResponse;
  bodiesById: Record<string, string>;
}

function scopePrefix(serverId: string, vaultName: string, username?: string): string {
  const s = safePart(serverId, 32);
  const u = safePart(username || "anon", 24);
  const v = safePart(vaultName || "single", 32);
  return `${s}__${u}__${v}`;
}

function scopeKey(serverId: string, vaultName: string, wsId: number, username?: string): string {
  return `${scopePrefix(serverId, vaultName, username)}__${wsId}`;
}

function snapshotFile(
  serverId: string,
  vaultName: string,
  wsId: number,
  username?: string,
): File {
  return new File(ensureCacheDir(), `snap_${scopeKey(serverId, vaultName, wsId, username)}.json`);
}

function bodyFile(
  serverId: string,
  vaultName: string,
  wsId: number,
  nodeId: number,
  username?: string,
): File {
  return new File(
    ensureCacheDir(),
    `body_${scopeKey(serverId, vaultName, wsId, username)}__${nodeId}.txt`,
  );
}

async function overlayPerNodeBodies(
  serverId: string,
  vaultName: string,
  wsId: number,
  username: string | undefined,
  snap: CachedSnapshot,
): Promise<CachedSnapshot> {
  try {
    const dir = cacheDir();
    if (!dir.exists) return snap;
    const prefix = `body_${scopeKey(serverId, vaultName, wsId, username)}__`;
    const mergedBodies: Record<string, string> = { ...(snap.bodiesById ?? {}) };
    for (const entry of dir.list()) {
      const name = entry.name || "";
      if (!name.startsWith(prefix) || !name.endsWith(".txt")) continue;
      const idStr = name.slice(prefix.length, -".txt".length);
      if (!/^\d+$/.test(idStr)) continue;
      if (entry instanceof File) {
        try {
          const text = await entry.text();
          mergedBodies[idStr] = text;
        } catch {
          // ignore unreadable body file
        }
      }
    }
    const mergedNodes = snap.bootstrap.nodes.map((n) => {
      const b = mergedBodies[String(n.id)];
      if (b !== undefined) return { ...n, body_md: b, body_omitted: false };
      return n;
    });
    return {
      ...snap,
      bodiesById: mergedBodies,
      bootstrap: { ...snap.bootstrap, nodes: mergedNodes },
    };
  } catch {
    return snap;
  }
}

export async function loadCachedSnapshot(
  serverId: string,
  vaultName: string,
  wsId?: number,
  username?: string,
): Promise<CachedSnapshot | null> {
  try {
    const dir = cacheDir();
    if (!dir.exists) return null;

    if (wsId !== undefined && wsId > 0) {
      const file = snapshotFile(serverId, vaultName, wsId, username);
      if (!file.exists) return null;
      const raw = await file.text();
      if (!raw) return null;
      const parsed = JSON.parse(raw) as CachedSnapshot;
      if (!parsed || !parsed.bootstrap || !Array.isArray(parsed.bootstrap.nodes)) return null;
      return overlayPerNodeBodies(serverId, vaultName, wsId, username, parsed);
    }

    // MOB-BUG-01: When wsId is omitted on cold boot, scan for the latest matching snapshot
    // for (serverId, username, vaultName) instead of missing on wsId === 0.
    const prefix = `snap_${scopePrefix(serverId, vaultName, username)}__`;
    let best: CachedSnapshot | null = null;
    for (const entry of dir.list()) {
      const name = entry.name || "";
      if (!name.startsWith(prefix) || !name.endsWith(".json")) continue;
      if (!(entry instanceof File)) continue;
      try {
        const raw = await entry.text();
        if (!raw) continue;
        const parsed = JSON.parse(raw) as CachedSnapshot;
        if (!parsed || !parsed.bootstrap || !Array.isArray(parsed.bootstrap.nodes)) continue;
        if (!best || (parsed.savedAt ?? 0) > (best.savedAt ?? 0)) {
          best = parsed;
        }
      } catch {
        // skip corrupted snapshot
      }
    }
    if (!best) return null;
    const resolvedWsId = best.bootstrap.workspace_id || 0;
    return overlayPerNodeBodies(serverId, vaultName, resolvedWsId, username, best);
  } catch {
    return null;
  }
}

export async function saveCachedSnapshot(
  serverId: string,
  vaultName: string,
  bootstrap: WorkspaceBootstrapResponse,
  bodiesById: Record<string, string>,
  wsId?: number,
  username?: string,
): Promise<void> {
  try {
    const effectiveWsId = wsId && wsId > 0 ? wsId : bootstrap.workspace_id || 0;
    const file = snapshotFile(serverId, vaultName, effectiveWsId, username);
    const payload: CachedSnapshot = {
      savedAt: Date.now(),
      bootstrap,
      bodiesById,
    };
    file.write(JSON.stringify(payload));
  } catch {
    // Non-fatal: cache write failure should not block UX
  }
}

const debouncedSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Debounced metadata snapshot write (MOB-PERF-04 / MOB-BUG-09) so rapid edits
 * or delta bursts don't rewrite the full vault JSON synchronously every tick.
 */
export function scheduleCachedSnapshotSave(
  serverId: string,
  vaultName: string,
  bootstrap: WorkspaceBootstrapResponse,
  bodiesById: Record<string, string>,
  wsId?: number,
  username?: string,
  delayMs = 1500,
): void {
  const effectiveWsId = wsId && wsId > 0 ? wsId : bootstrap.workspace_id || 0;
  const key = scopeKey(serverId, vaultName, effectiveWsId, username);
  const existing = debouncedSaveTimers.get(key);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    debouncedSaveTimers.delete(key);
    void saveCachedSnapshot(serverId, vaultName, bootstrap, bodiesById, effectiveWsId, username);
  }, delayMs);
  debouncedSaveTimers.set(key, timer);
}

/**
 * MOB-PERF-04: Writes ONLY the single per-node body file (`body_<scope>__<nodeId>.txt`)
 * instead of reading, parsing, stringifying, and rewriting the entire vault snapshot JSON.
 */
export async function updateCachedNodeBody(
  serverId: string,
  vaultName: string,
  wsId: number,
  node: TrackrNode,
  username?: string,
): Promise<void> {
  try {
    const file = bodyFile(serverId, vaultName, wsId, node.id, username);
    file.write(node.body_md ?? "");
  } catch {
    // ignore cache update error
  }
}

/**
 * MOB-SEC-04: Purges all offline cache snapshots, per-node body files, local page history,
 * and queued offline mutations belonging to a specific server (on sign-out / server removal).
 */
export async function clearServerOfflineData(serverId: string): Promise<number> {
  let deleted = 0;
  const safeSrv = safePart(serverId, 32);

  // Cancel any pending debounced snapshot writes for this server
  for (const [key, timer] of debouncedSaveTimers.entries()) {
    if (key.startsWith(`${safeSrv}__`)) {
      clearTimeout(timer);
      debouncedSaveTimers.delete(key);
    }
  }

  // Delete snapshot & per-node body files for this server from Paths.cache (and legacy Paths.document)
  for (const dir of [cacheDir(), legacyCacheDir()]) {
    try {
      if (!dir.exists) continue;
      for (const item of dir.list()) {
        const name = item.name || "";
        if (
          name.startsWith(`snap_${safeSrv}__`) ||
          name.startsWith(`body_${safeSrv}__`)
        ) {
          try {
            item.delete();
            deleted += 1;
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
  }

  // Delete local page history files for this server from Paths.cache (and legacy Paths.document)
  const histPrefix = `hist_${safePart(serverId, 96)}`;
  const histPrefixShort = `hist_${safeSrv}__`;
  for (const dir of [historyDir(), legacyHistoryDir()]) {
    try {
      if (!dir.exists) continue;
      for (const item of dir.list()) {
        const name = item.name || "";
        if (name.startsWith(histPrefixShort) || name.startsWith(histPrefix)) {
          try {
            item.delete();
            deleted += 1;
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
  }

  // Clear queued offline mutations for this server
  try {
    deleted += await clearMutationQueue({ serverId });
  } catch {
    // ignore
  }

  return deleted;
}

export async function clearOfflineCache(): Promise<number> {
  for (const timer of debouncedSaveTimers.values()) {
    clearTimeout(timer);
  }
  debouncedSaveTimers.clear();

  let count = 0;
  for (const dir of [cacheDir(), legacyCacheDir(), historyDir(), legacyHistoryDir()]) {
    try {
      if (!dir.exists) continue;
      for (const item of dir.list()) {
        try {
          item.delete();
          count += 1;
        } catch {
          // ignore individual delete error
        }
      }
    } catch {
      // ignore
    }
  }
  return count;
}

export function getOfflineCacheStats(): { fileCount: number } {
  try {
    const dir = cacheDir();
    if (!dir.exists) return { fileCount: 0 };
    return { fileCount: dir.list().length };
  } catch {
    return { fileCount: 0 };
  }
}
