import { Directory, File, Paths } from "expo-file-system";
import type { TrackrNode, WorkspaceBootstrapResponse } from "./types";

const CACHE_DIR_NAME = "trackr-offline-cache";

function cacheDir(): Directory {
  return new Directory(Paths.document, CACHE_DIR_NAME);
}

function safeKey(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 96) || "default";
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

function snapshotFile(serverId: string, vaultName: string, wsId?: number): File {
  const key = safeKey(`${serverId}__${vaultName || "single"}__${wsId ?? 0}`);
  return new File(ensureCacheDir(), `snap_${key}.json`);
}

export async function loadCachedSnapshot(
  serverId: string,
  vaultName: string,
  wsId?: number,
): Promise<CachedSnapshot | null> {
  try {
    const file = snapshotFile(serverId, vaultName, wsId);
    if (!file.exists) return null;
    const raw = await file.text();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedSnapshot;
    if (!parsed || !parsed.bootstrap || !Array.isArray(parsed.bootstrap.nodes)) return null;
    return parsed;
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
): Promise<void> {
  try {
    const file = snapshotFile(serverId, vaultName, wsId);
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

export async function updateCachedNodeBody(
  serverId: string,
  vaultName: string,
  wsId: number,
  node: TrackrNode,
): Promise<void> {
  try {
    const existing = await loadCachedSnapshot(serverId, vaultName, wsId);
    if (!existing) return;
    existing.bodiesById[String(node.id)] = node.body_md;
    const idx = existing.bootstrap.nodes.findIndex((n) => n.id === node.id);
    if (idx >= 0) {
      existing.bootstrap.nodes[idx] = { ...node, body_omitted: false };
    } else {
      existing.bootstrap.nodes.push({ ...node, body_omitted: false });
    }
    existing.savedAt = Date.now();
    const file = snapshotFile(serverId, vaultName, wsId);
    file.write(JSON.stringify(existing));
  } catch {
    // ignore cache update error
  }
}

export async function clearOfflineCache(): Promise<number> {
  try {
    const dir = cacheDir();
    if (!dir.exists) return 0;
    const entries = dir.list();
    let count = 0;
    for (const item of entries) {
      try {
        item.delete();
        count += 1;
      } catch {
        // ignore individual delete error
      }
    }
    return count;
  } catch {
    return 0;
  }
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
