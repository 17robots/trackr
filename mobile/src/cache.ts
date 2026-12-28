import { Directory, File, Paths } from "expo-file-system";
import { migrateServerMetaRecords } from "./hosts";
import {
  clearMutationQueue,
  clearOfflineAttachments,
  migrateMutationQueueServerId,
  migrateOfflineAttachmentsServerId,
} from "./syncEngine";
import { fnv1aHex, type TrackrNode, type WorkspaceBootstrapResponse } from "./types";

const VAULT_CACHE_DIR_NAME = "trackr-vault-cache";
const LEGACY_CACHE_DIR_NAME = "trackr-offline-cache";
const HISTORY_DIR_NAME = "trackr-page-history";
const TEMP_EXPORTS_DIR_NAME = "trackr-temp-exports";
const IMG_CACHE_DIR_NAME = "trackr-img-cache";
const OFFLINE_BLOBS_DIR_NAME = "trackr-offline-blobs";
const META_DIR_NAME = "trackr-meta";
const MAX_CACHED_BODIES = 250;
const MAX_PER_NODE_BODY_FILES = 150;
const MAX_CACHED_BODY_BYTES = 512 * 1024;
const MAX_CACHED_IMAGES = 200;
const MAX_CACHED_IMAGE_BYTES = 25 * 1024 * 1024;
const BODY_READ_BATCH_SIZE = 20;

const imageCacheLru = new Map<string, number>();
const offlineBlobFallbackUris = new Map<string, string>();

export function offlineCacheDir(): Directory {
  return new Directory(Paths.document, VAULT_CACHE_DIR_NAME);
}

function cacheDir(): Directory {
  return offlineCacheDir();
}

function legacyCacheDirs(): Directory[] {
  return [
    new Directory(Paths.cache, LEGACY_CACHE_DIR_NAME),
    new Directory(Paths.document, LEGACY_CACHE_DIR_NAME),
  ];
}

function historyDir(): Directory {
  return new Directory(Paths.cache, HISTORY_DIR_NAME);
}

function legacyHistoryDir(): Directory {
  return new Directory(Paths.document, HISTORY_DIR_NAME);
}

export function tempExportsDir(): Directory {
  return new Directory(Paths.cache, TEMP_EXPORTS_DIR_NAME);
}

function imgCacheDir(): Directory {
  return new Directory(Paths.document, IMG_CACHE_DIR_NAME);
}

function ensureImgCacheDir(): Directory {
  const dir = imgCacheDir();
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function offlineBlobsDir(): Directory {
  return new Directory(Paths.document, OFFLINE_BLOBS_DIR_NAME);
}

function ensureOfflineBlobsDir(): Directory {
  const dir = offlineBlobsDir();
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function tabsMetaDir(): Directory {
  return new Directory(Paths.document, META_DIR_NAME);
}

function ensureTabsMetaDir(): Directory {
  const dir = tabsMetaDir();
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function ensureTempExportsDir(): Directory {
  const dir = tempExportsDir();
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    const ric = (
      globalThis as {
        requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => unknown;
      }
    ).requestIdleCallback;
    if (typeof ric === "function") {
      ric(() => resolve(), { timeout: 100 });
      return;
    }
    setTimeout(resolve, 0);
  });
}

async function writeFileAtomicAsync(dir: Directory, name: string, content: string): Promise<void> {
  const target = new File(dir, name);
  const tmp = new File(
    dir,
    `${name}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`,
  );
  try {
    await tmp.write(content);
    await tmp.move(target, { overwrite: true });
    return;
  } catch (err) {
    try {
      if (tmp.exists) tmp.delete();
    } catch {
      // ignore temp cleanup failure
    }
    try {
      await target.write(content);
      return;
    } catch (fallbackErr) {
      console.warn(
        "[Trackr cache] Failed to write cache file:",
        name,
        fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr ?? err),
      );
    }
  }
}

export async function writeTempExportFile(
  prefix: string,
  rawFilename: string,
  bytes: Uint8Array | string,
): Promise<File> {
  const dir = ensureTempExportsDir();
  const safePrefix = safePart(prefix, 16);
  const cleanName = (rawFilename || "export.bin")
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 96) || "export.bin";
  const out = new File(dir, `${safePrefix}_${Date.now()}_${cleanName}`);
  await out.write(bytes);
  return out;
}

export function cleanupTempExportFile(file: File | null | undefined): void {
  if (!file) return;
  try {
    if (file.exists) file.delete();
  } catch {
    // non-fatal
  }
}

export function clearTempExports(): number {
  let deleted = 0;
  try {
    const dir = tempExportsDir();
    if (dir.exists) {
      for (const item of dir.list()) {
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
  // Sweep any legacy temp exports written directly into Paths.cache root
  try {
    const root = new Directory(Paths.cache);
    if (root.exists) {
      for (const item of root.list()) {
        if (!(item instanceof File)) continue;
        const name = item.name || "";
        if (
          name.startsWith("report_") ||
          name.startsWith("studio_") ||
          name.startsWith("run_")
        ) {
          try {
            item.delete();
            deleted += 1;
          } catch {
            // ignore
          }
        }
      }
    }
  } catch {
    // ignore
  }
  return deleted;
}

function safePart(raw: string, maxLen = 40): string {
  return (raw || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, maxLen) || "default";
}

/**
 * Collision-free cache key prefix for a serverId, even when long MagicDNS hostnames
 * share a common 32-char prefix.
 */
function safeServerKey(serverId: string): string {
  const raw = serverId || "";
  const cleaned = safePart(raw, 24);
  return `${cleaned}_${fnv1aHex(raw)}`;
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
  etag?: string;
  bootstrap: WorkspaceBootstrapResponse;
  bodiesById: Record<string, string>;
}

function scopePrefix(serverId: string, vaultName: string, username?: string): string {
  const s = safeServerKey(serverId);
  const u = safePart(username || "anon", 24);
  const v = safePart(vaultName || "single", 32);
  return `${s}__${u}__${v}`;
}

function scopeKey(serverId: string, vaultName: string, wsId: number, username?: string): string {
  return `${scopePrefix(serverId, vaultName, username)}__${wsId}`;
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
    const prefix = `body_${scopeKey(serverId, vaultName, wsId, username)}__`;
    const mergedBodies: Record<string, string> = { ...(snap.bodiesById ?? {}) };
    // Read legacy dirs first so primary Paths.document/trackr-vault-cache always wins.
    const dirsToScan = [...legacyCacheDirs(), cacheDir()];
    const filesByNodeId = new Map<string, File>();
    for (const dir of dirsToScan) {
      if (!dir.exists) continue;
      for (const entry of dir.list()) {
        const name = entry.name || "";
        if (!name.startsWith(prefix) || !name.endsWith(".txt")) continue;
        const idStr = name.slice(prefix.length, -".txt".length);
        if (!/^-?\d+$/.test(idStr)) continue;
        if (entry instanceof File) {
          filesByNodeId.set(idStr, entry);
        }
      }
    }
    const candidates = Array.from(filesByNodeId.entries());
    const capped =
      candidates.length > MAX_PER_NODE_BODY_FILES
        ? candidates
            .sort((a, b) => (b[1].lastModified ?? 0) - (a[1].lastModified ?? 0))
            .slice(0, MAX_PER_NODE_BODY_FILES)
        : candidates;
    for (let i = 0; i < capped.length; i += BODY_READ_BATCH_SIZE) {
      const batch = capped.slice(i, i + BODY_READ_BATCH_SIZE);
      const results = await Promise.all(
        batch.map(async ([idStr, file]) => {
          try {
            const text = await file.text();
            return { idStr, text };
          } catch {
            // ignore unreadable body file
            return null;
          }
        }),
      );
      for (const item of results) {
        if (item) mergedBodies[item.idStr] = item.text;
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

async function readSnapshotFromDir(
  dir: Directory,
  serverId: string,
  vaultName: string,
  wsId?: number,
  username?: string,
): Promise<{ snap: CachedSnapshot; file: File; resolvedWsId: number } | null> {
  if (!dir.exists) return null;

  if (wsId !== undefined && wsId > 0) {
    const file = new File(dir, `snap_${scopeKey(serverId, vaultName, wsId, username)}.json`);
    if (!file.exists) return null;
    const raw = await file.text();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedSnapshot;
    if (!parsed || !parsed.bootstrap || !Array.isArray(parsed.bootstrap.nodes)) return null;
    return { snap: parsed, file, resolvedWsId: wsId };
  }

  // MOB-BUG-01: When wsId is omitted on cold boot, scan for the latest matching snapshot
  // for (serverId, username, vaultName) instead of missing on wsId === 0.
  const prefix = `snap_${scopePrefix(serverId, vaultName, username)}__`;
  let best: { snap: CachedSnapshot; file: File } | null = null;
  for (const entry of dir.list()) {
    const name = entry.name || "";
    if (!name.startsWith(prefix) || !name.endsWith(".json")) continue;
    if (!(entry instanceof File)) continue;
    try {
      const raw = await entry.text();
      if (!raw) continue;
      const parsed = JSON.parse(raw) as CachedSnapshot;
      if (!parsed || !parsed.bootstrap || !Array.isArray(parsed.bootstrap.nodes)) continue;
      if (!best || (parsed.savedAt ?? 0) > (best.snap.savedAt ?? 0)) {
        best = { snap: parsed, file: entry };
      }
    } catch {
      // skip corrupted snapshot
    }
  }
  if (!best) return null;
  return {
    snap: best.snap,
    file: best.file,
    resolvedWsId: best.snap.bootstrap.workspace_id || 0,
  };
}

export async function loadDeferredPerNodeBodies(
  serverId: string,
  vaultName: string,
  wsId: number,
  username: string | undefined,
  baseSnap: CachedSnapshot,
): Promise<Record<string, string>> {
  const hydrated = await overlayPerNodeBodies(serverId, vaultName, wsId, username, baseSnap);
  return hydrated.bodiesById;
}

export async function loadCachedSnapshot(
  serverId: string,
  vaultName: string,
  wsId?: number,
  username?: string,
  opts?: { deferPerNodeBodies?: boolean },
): Promise<CachedSnapshot | null> {
  try {
    const primary = cacheDir();
    const primaryHit = await readSnapshotFromDir(primary, serverId, vaultName, wsId, username);
    if (primaryHit) {
      if (opts?.deferPerNodeBodies) {
        return primaryHit.snap;
      }
      return overlayPerNodeBodies(
        serverId,
        vaultName,
        primaryHit.resolvedWsId,
        username,
        primaryHit.snap,
      );
    }

    // Fallback & one-time migration from legacy Paths.cache/trackr-offline-cache (or old Paths.document/trackr-offline-cache)
    for (const legacyDir of legacyCacheDirs()) {
      const legacyHit = await readSnapshotFromDir(legacyDir, serverId, vaultName, wsId, username);
      if (!legacyHit) continue;
      const hydrated = await overlayPerNodeBodies(
        serverId,
        vaultName,
        legacyHit.resolvedWsId,
        username,
        legacyHit.snap,
      );
      try {
        const destDir = ensureCacheDir();
        const sKey = scopeKey(serverId, vaultName, legacyHit.resolvedWsId, username);
        await writeFileAtomicAsync(destDir, `snap_${sKey}.json`, JSON.stringify(legacyHit.snap));
        try {
          if (legacyHit.file.exists) legacyHit.file.delete();
        } catch {
          // ignore legacy cleanup error
        }
        // Migrate legacy per-node bodies for this scope into Paths.document
        const bodyPrefix = `body_${sKey}__`;
        if (legacyDir.exists) {
          for (const entry of legacyDir.list()) {
            if (!(entry instanceof File)) continue;
            const name = entry.name || "";
            if (!name.startsWith(bodyPrefix) || !name.endsWith(".txt")) continue;
            const destBody = new File(destDir, name);
            try {
              if (!destBody.exists) {
                const bodyText = await entry.text();
                await writeFileAtomicAsync(destDir, name, bodyText);
              }
              entry.delete();
            } catch {
              // ignore individual body migration error
            }
          }
        }
      } catch {
        // Non-fatal: still return the hydrated legacy snapshot
      }
      return hydrated;
    }

    return null;
  } catch {
    return null;
  }
}

interface PendingSnapshotWrite {
  serverId: string;
  vaultName: string;
  bootstrap: WorkspaceBootstrapResponse;
  bodiesById: Record<string, string>;
  effectiveWsId: number;
  username?: string;
  etag?: string;
  waiters: Array<() => void>;
}

const inFlightSnapshotWrites = new Set<string>();
const queuedSnapshotWrites = new Map<string, PendingSnapshotWrite>();

function cancelQueuedSnapshotWrites(predicate?: (key: string) => boolean): void {
  for (const [key, pending] of queuedSnapshotWrites.entries()) {
    if (predicate && !predicate(key)) continue;
    queuedSnapshotWrites.delete(key);
    for (const resolve of pending.waiters) resolve();
  }
}

async function performSnapshotWrite(
  serverId: string,
  vaultName: string,
  bootstrap: WorkspaceBootstrapResponse,
  bodiesById: Record<string, string>,
  effectiveWsId: number,
  username?: string,
  etag?: string,
): Promise<void> {
  const dir = ensureCacheDir();
  const sKey = scopeKey(serverId, vaultName, effectiveWsId, username);

  const nodes = Array.isArray(bootstrap.nodes) ? bootstrap.nodes : [];
  const liveNodeIds = new Set<string>(nodes.map((n) => String(n.id)));

  // Sort live nodes by updated_at desc (lexicographic ISO comparison avoids slow localeCompare)
  const sortedByRecency = [...nodes].sort((a, b) => {
    const au = a.updated_at || "";
    const bu = b.updated_at || "";
    return bu > au ? 1 : bu < au ? -1 : 0;
  });
  const dedupBodies: Record<string, string> = {};
  let keptCount = 0;
  for (const n of sortedByRecency) {
    if (keptCount >= MAX_CACHED_BODIES) break;
    const idStr = String(n.id);
    const body =
      bodiesById[idStr] !== undefined
        ? bodiesById[idStr]
        : !n.body_omitted && typeof n.body_md === "string"
          ? n.body_md
          : undefined;
    if (body === undefined || body.length > MAX_CACHED_BODY_BYTES) continue;
    dedupBodies[idStr] = body;
    keptCount += 1;
  }

  // Store each body ONCE in bodiesById (strip body_md from bootstrap.nodes to eliminate 2x/3x duplication)
  const strippedNodes = nodes.map((n) => ({
    ...n,
    body_md: "",
    body_omitted: dedupBodies[String(n.id)] === undefined,
  }));

  const payload: CachedSnapshot = {
    savedAt: Date.now(),
    ...(etag ? { etag } : {}),
    bootstrap: { ...bootstrap, nodes: strippedNodes },
    bodiesById: dedupBodies,
  };

  if (nodes.length > 500) {
    await yieldToMainThread();
  }
  const serialized = JSON.stringify(payload);
  await writeFileAtomicAsync(dir, `snap_${sKey}.json`, serialized);

  // Prune orphaned or already-folded per-node body_*.txt files for this scope
  const bodyPrefix = `body_${sKey}__`;
  for (const entry of dir.list()) {
    if (!(entry instanceof File)) continue;
    const name = entry.name || "";
    if (!name.startsWith(bodyPrefix) || !name.endsWith(".txt")) continue;
    const idStr = name.slice(bodyPrefix.length, -".txt".length);
    if (!liveNodeIds.has(idStr) || dedupBodies[idStr] !== undefined) {
      try {
        entry.delete();
      } catch {
        // ignore
      }
    }
  }

  // Clean up any superseded legacy snapshot/body files for this scope in Paths.cache
  const snapName = `snap_${sKey}.json`;
  for (const legacyDir of legacyCacheDirs()) {
    try {
      if (!legacyDir.exists) continue;
      for (const entry of legacyDir.list()) {
        if (!(entry instanceof File)) continue;
        const name = entry.name || "";
        if (name === snapName || (name.startsWith(bodyPrefix) && name.endsWith(".txt"))) {
          try {
            entry.delete();
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
  }
}

async function drainSnapshotWrites(key: string): Promise<void> {
  if (inFlightSnapshotWrites.has(key)) return;
  inFlightSnapshotWrites.add(key);
  try {
    while (true) {
      await yieldToMainThread();
      const next = queuedSnapshotWrites.get(key);
      if (!next) break;
      queuedSnapshotWrites.delete(key);
      const waiters = next.waiters;
      try {
        await performSnapshotWrite(
          next.serverId,
          next.vaultName,
          next.bootstrap,
          next.bodiesById,
          next.effectiveWsId,
          next.username,
          next.etag,
        );
      } catch (err) {
        console.warn(
          "[Trackr cache] Failed to persist snapshot:",
          err instanceof Error ? err.message : String(err),
        );
      } finally {
        for (const resolve of waiters) resolve();
      }
    }
  } finally {
    inFlightSnapshotWrites.delete(key);
    if (queuedSnapshotWrites.has(key)) {
      void drainSnapshotWrites(key);
    }
  }
}

export function saveCachedSnapshot(
  serverId: string,
  vaultName: string,
  bootstrap: WorkspaceBootstrapResponse,
  bodiesById: Record<string, string>,
  wsId?: number,
  username?: string,
  etag?: string,
): Promise<void> {
  const effectiveWsId = wsId && wsId > 0 ? wsId : bootstrap.workspace_id || 0;
  const key = scopeKey(serverId, vaultName, effectiveWsId, username);
  return new Promise<void>((resolve) => {
    const existing = queuedSnapshotWrites.get(key);
    const waiters = existing ? [...existing.waiters, resolve] : [resolve];
    queuedSnapshotWrites.set(key, {
      serverId,
      vaultName,
      bootstrap,
      bodiesById,
      effectiveWsId,
      username,
      etag: etag ?? existing?.etag,
      waiters,
    });
    void drainSnapshotWrites(key);
  });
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
  etag?: string,
): void {
  const effectiveWsId = wsId && wsId > 0 ? wsId : bootstrap.workspace_id || 0;
  const key = scopeKey(serverId, vaultName, effectiveWsId, username);
  const existing = debouncedSaveTimers.get(key);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    debouncedSaveTimers.delete(key);
    void saveCachedSnapshot(
      serverId,
      vaultName,
      bootstrap,
      bodiesById,
      effectiveWsId,
      username,
      etag,
    );
  }, delayMs);
  debouncedSaveTimers.set(key, timer);
}

/**
 * MOB-PERF-04: Writes ONLY the single per-node body file (`body_<scope>__<nodeId>.txt`)
 * instead of reading, parsing, stringifying, and rewriting the entire vault snapshot JSON.
 * Enforces per-scope body file count and size caps to bound disk usage (PERF-06).
 */
export async function updateCachedNodeBody(
  serverId: string,
  vaultName: string,
  wsId: number,
  node: TrackrNode,
  username?: string,
): Promise<void> {
  try {
    const content = node.body_md ?? "";
    if (content.length > MAX_CACHED_BODY_BYTES) return;
    const file = bodyFile(serverId, vaultName, wsId, node.id, username);
    await file.write(content);

    // Cap per-scope body_*.txt files so cache never grows unbounded
    const dir = cacheDir();
    if (!dir.exists) return;
    const prefix = `body_${scopeKey(serverId, vaultName, wsId, username)}__`;
    const bodyFiles: File[] = [];
    for (const entry of dir.list()) {
      if (entry instanceof File && (entry.name || "").startsWith(prefix) && (entry.name || "").endsWith(".txt")) {
        bodyFiles.push(entry);
      }
    }
    if (bodyFiles.length > MAX_PER_NODE_BODY_FILES) {
      bodyFiles.sort((a, b) => (a.lastModified ?? 0) - (b.lastModified ?? 0));
      const excess = bodyFiles.length - MAX_PER_NODE_BODY_FILES;
      for (let i = 0; i < excess; i++) {
        try {
          bodyFiles[i].delete();
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore cache update error
  }
}

export function deleteCachedNodeBody(
  serverId: string,
  vaultName: string,
  wsId: number,
  nodeId: number,
  username?: string,
): void {
  try {
    const fileName = `body_${scopeKey(serverId, vaultName, wsId, username)}__${nodeId}.txt`;
    for (const dir of [cacheDir(), ...legacyCacheDirs()]) {
      if (!dir.exists) continue;
      const file = new File(dir, fileName);
      if (file.exists) {
        try {
          file.delete();
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
}

/**
 * MOB-SEC-04: Purges offline cache snapshots, per-node body files, local page history,
 * temp exports, and (optionally) queued offline mutations belonging to a specific server.
 * Pass `{ includeMutations: false }` when clearing read cache without discarding unsynced edits.
 */
export async function clearServerOfflineData(
  serverId: string,
  opts?: { includeMutations?: boolean },
): Promise<number> {
  const includeMutations = opts?.includeMutations ?? true;
  let deleted = 0;
  const safeSrv = safeServerKey(serverId);
  const legacySafeSrv = safePart(serverId, 32);

  // Cancel any pending debounced or queued snapshot writes for this server
  for (const [key, timer] of debouncedSaveTimers.entries()) {
    if (key.startsWith(`${safeSrv}__`) || key.startsWith(`${legacySafeSrv}__`)) {
      clearTimeout(timer);
      debouncedSaveTimers.delete(key);
    }
  }
  cancelQueuedSnapshotWrites(
    (key) => key.startsWith(`${safeSrv}__`) || key.startsWith(`${legacySafeSrv}__`),
  );

  // Delete snapshot & per-node body files for this server from Paths.document (and legacy Paths.cache)
  for (const dir of [cacheDir(), ...legacyCacheDirs()]) {
    try {
      if (!dir.exists) continue;
      for (const item of dir.list()) {
        const name = item.name || "";
        if (
          name.startsWith(`snap_${safeSrv}__`) ||
          name.startsWith(`body_${safeSrv}__`) ||
          name.startsWith(`snap_${legacySafeSrv}__`) ||
          name.startsWith(`body_${legacySafeSrv}__`)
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
  const histPrefixLegacy = `hist_${legacySafeSrv}__`;
  for (const dir of [historyDir(), legacyHistoryDir()]) {
    try {
      if (!dir.exists) continue;
      for (const item of dir.list()) {
        const name = item.name || "";
        if (
          name.startsWith(histPrefixShort) ||
          name.startsWith(histPrefixLegacy) ||
          name.startsWith(histPrefix)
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

  // Delete persisted tabs for this server
  try {
    const tDir = tabsMetaDir();
    if (tDir.exists) {
      const tabPrefix = `tabs_${safeSrv}_`;
      const legacyTabPrefix = `tabs_${legacySafeSrv}_`;
      for (const item of tDir.list()) {
        const name = item.name || "";
        if (
          (name.startsWith(tabPrefix) || name.startsWith(legacyTabPrefix)) &&
          name.endsWith(".json")
        ) {
          try {
            item.delete();
            deleted += 1;
          } catch {
            // ignore
          }
        }
      }
    }
  } catch {
    // ignore
  }

  // Purge temp exported reports/attachments on sign-out / server removal
  deleted += clearTempExports();

  // Clear queued offline mutations and staged attachments for this server ONLY when explicitly requested (e.g. sign-out)
  if (includeMutations) {
    try {
      deleted += await clearMutationQueue({ serverId });
    } catch {
      // ignore
    }
    try {
      deleted += await clearOfflineAttachments({ serverId });
    } catch {
      // ignore
    }
  }

  return deleted;
}

/**
 * Migrates cached snapshots, per-node body files, local page history, queued offline
 * mutations, and server metadata (favorites, recents, last workspace) from `oldServerId`
 * to `newServerId` so re-authenticating after a 401 session expiry never wipes offline edits.
 */
export async function migrateServerOfflineData(
  oldServerId: string,
  newServerId: string,
): Promise<number> {
  if (!oldServerId || !newServerId || oldServerId === newServerId) return 0;

  let migrated = 0;
  const oldSafeSrv = safeServerKey(oldServerId);
  const oldLegacySafeSrv = safePart(oldServerId, 32);
  const newSafeSrv = safeServerKey(newServerId);

  // Cancel any pending debounced or queued snapshot writes targeting oldServerId
  for (const [key, timer] of debouncedSaveTimers.entries()) {
    if (key.startsWith(`${oldSafeSrv}__`) || key.startsWith(`${oldLegacySafeSrv}__`)) {
      clearTimeout(timer);
      debouncedSaveTimers.delete(key);
    }
  }
  cancelQueuedSnapshotWrites(
    (key) => key.startsWith(`${oldSafeSrv}__`) || key.startsWith(`${oldLegacySafeSrv}__`),
  );

  // Migrate snapshot & per-node body files into cacheDir() under newSafeSrv
  const targetCacheDir = ensureCacheDir();
  const cachePrefixes = [
    { from: `snap_${oldSafeSrv}__`, to: `snap_${newSafeSrv}__` },
    { from: `body_${oldSafeSrv}__`, to: `body_${newSafeSrv}__` },
    { from: `snap_${oldLegacySafeSrv}__`, to: `snap_${newSafeSrv}__` },
    { from: `body_${oldLegacySafeSrv}__`, to: `body_${newSafeSrv}__` },
  ];
  for (const dir of [cacheDir(), ...legacyCacheDirs()]) {
    try {
      if (!dir.exists) continue;
      for (const item of dir.list()) {
        if (!(item instanceof File)) continue;
        const name = item.name || "";
        const match = cachePrefixes.find((p) => name.startsWith(p.from));
        if (!match) continue;
        const nextName = `${match.to}${name.slice(match.from.length)}`;
        const dest = new File(targetCacheDir, nextName);
        try {
          if (dest.exists) {
            item.delete();
          } else {
            await item.move(dest);
            migrated += 1;
          }
        } catch {
          try {
            const content = await item.text();
            await writeFileAtomicAsync(targetCacheDir, nextName, content);
            item.delete();
            migrated += 1;
          } catch {
            // ignore individual migration error
          }
        }
      }
    } catch {
      // ignore
    }
  }

  // Migrate local page history files
  const targetHistDir = historyDir();
  if (!targetHistDir.exists) {
    try {
      targetHistDir.create({ intermediates: true, idempotent: true });
    } catch {
      // ignore
    }
  }
  const oldHistFull = `hist_${safePart(oldServerId, 96)}__`;
  const oldHistShort = `hist_${oldSafeSrv}__`;
  const oldHistLegacy = `hist_${oldLegacySafeSrv}__`;
  const newHistBase = safePart(newServerId, 96);
  for (const dir of [historyDir(), legacyHistoryDir()]) {
    try {
      if (!dir.exists) continue;
      for (const item of dir.list()) {
        if (!(item instanceof File)) continue;
        const name = item.name || "";
        let suffix = "";
        if (name.startsWith(oldHistFull)) suffix = name.slice(oldHistFull.length);
        else if (name.startsWith(oldHistShort)) suffix = name.slice(oldHistShort.length);
        else if (name.startsWith(oldHistLegacy)) suffix = name.slice(oldHistLegacy.length);
        else continue;
        const rawStem = suffix.endsWith(".json") ? suffix.slice(0, -".json".length) : suffix;
        const nextStem = `${newHistBase}__${rawStem}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 96);
        const nextName = `hist_${nextStem}.json`;
        const dest = new File(targetHistDir, nextName);
        try {
          if (dest.exists) {
            item.delete();
          } else {
            await item.move(dest);
            migrated += 1;
          }
        } catch {
          try {
            const content = await item.text();
            await writeFileAtomicAsync(targetHistDir, nextName, content);
            item.delete();
            migrated += 1;
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
  }

  // Migrate persisted tab files for this server
  try {
    const tDir = tabsMetaDir();
    if (tDir.exists) {
      const oldTabPrefix = `tabs_${oldSafeSrv}_`;
      const oldLegacyTabPrefix = `tabs_${oldLegacySafeSrv}_`;
      const newTabPrefix = `tabs_${newSafeSrv}_`;
      for (const item of tDir.list()) {
        if (!(item instanceof File)) continue;
        const name = item.name || "";
        let suffix = "";
        if (name.startsWith(oldTabPrefix)) suffix = name.slice(oldTabPrefix.length);
        else if (name.startsWith(oldLegacyTabPrefix)) suffix = name.slice(oldLegacyTabPrefix.length);
        else continue;
        if (!suffix.endsWith(".json")) continue;
        const nextName = `${newTabPrefix}${suffix}`;
        const dest = new File(tDir, nextName);
        try {
          if (dest.exists) {
            item.delete();
          } else {
            await item.move(dest);
            migrated += 1;
          }
        } catch {
          try {
            const content = await item.text();
            await writeFileAtomicAsync(tDir, nextName, content);
            item.delete();
            migrated += 1;
          } catch {
            // ignore
          }
        }
      }
    }
  } catch {
    // ignore
  }

  // Migrate queued offline mutations, queued offline attachments, and favorites/recents/last-workspace metadata
  try {
    migrated += await migrateMutationQueueServerId(oldServerId, newServerId);
  } catch {
    // ignore
  }
  try {
    migrated += await migrateOfflineAttachmentsServerId(oldServerId, newServerId);
  } catch {
    // ignore
  }
  try {
    migrated += await migrateServerMetaRecords(oldServerId, newServerId);
  } catch {
    // ignore
  }

  return migrated;
}

/**
 * Clears read-only offline caches (snapshots, per-node bodies, cached images, page history, temp exports).
 * UX-07: Never clears pending unsynced offline mutations or staged offline attachment blobs!
 */
export async function clearOfflineCache(): Promise<number> {
  for (const timer of debouncedSaveTimers.values()) {
    clearTimeout(timer);
  }
  debouncedSaveTimers.clear();
  cancelQueuedSnapshotWrites();
  imageCacheLru.clear();

  let count = 0;
  for (const dir of [
    cacheDir(),
    ...legacyCacheDirs(),
    imgCacheDir(),
    historyDir(),
    legacyHistoryDir(),
  ]) {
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
  count += clearTempExports();
  return count;
}

export interface OfflineCacheStats {
  fileCount: number;
  totalBytes: number;
  bodyCount: number;
  imageCount: number;
}

export function getOfflineCacheStats(): OfflineCacheStats {
  try {
    let fileCount = 0;
    let totalBytes = 0;
    let bodyCount = 0;
    let imageCount = 0;

    for (const dir of [cacheDir(), ...legacyCacheDirs()]) {
      if (!dir.exists) continue;
      for (const item of dir.list()) {
        fileCount += 1;
        totalBytes += Number((item as { size?: number }).size) || 0;
        const name = item.name || "";
        if (name.startsWith("body_")) {
          bodyCount += 1;
        }
      }
    }

    const iDir = imgCacheDir();
    if (iDir.exists) {
      for (const item of iDir.list()) {
        fileCount += 1;
        imageCount += 1;
        totalBytes += Number((item as { size?: number }).size) || 0;
      }
    }

    return { fileCount, totalBytes, bodyCount, imageCount };
  } catch {
    return { fileCount: 0, totalBytes: 0, bodyCount: 0, imageCount: 0 };
  }
}

// ---------------------------------------------------------------------------
// Local On-Device Image Cache (bounded to MAX_CACHED_IMAGES with LRU eviction)
// ---------------------------------------------------------------------------

function imageCacheFilename(remoteUrl: string): string {
  const trimmed = remoteUrl.trim();
  const h1 = fnv1aHex(trimmed);
  const h2 = fnv1aHex(`img|${trimmed}`);
  let ext = ".img";
  try {
    const pathname = new URL(trimmed).pathname;
    const match = pathname.match(/\.(png|jpe?g|gif|webp|avif|bmp)$/i);
    if (match) ext = `.${match[1].toLowerCase()}`;
  } catch {
    const match = trimmed.split(/[?#]/)[0].match(/\.(png|jpe?g|gif|webp|avif|bmp)$/i);
    if (match) ext = `.${match[1].toLowerCase()}`;
  }
  return `img_${h1}_${h2}${ext}`;
}

function evictImageCacheIfNeeded(dir: Directory): void {
  try {
    const files: File[] = [];
    for (const entry of dir.list()) {
      if (entry instanceof File) files.push(entry);
    }
    if (files.length <= MAX_CACHED_IMAGES) return;
    files.sort((a, b) => {
      const ta = imageCacheLru.get(a.name) ?? (a.lastModified ?? 0);
      const tb = imageCacheLru.get(b.name) ?? (b.lastModified ?? 0);
      return ta - tb;
    });
    const excess = files.length - MAX_CACHED_IMAGES;
    for (let i = 0; i < excess; i++) {
      try {
        imageCacheLru.delete(files[i].name);
        files[i].delete();
      } catch {
        // ignore eviction error
      }
    }
  } catch {
    // ignore
  }
}

export async function getCachedImageUri(remoteUrl: string): Promise<string | null> {
  try {
    const trimmed = (remoteUrl || "").trim();
    if (!trimmed) return null;
    const dir = imgCacheDir();
    if (!dir.exists) return null;
    const name = imageCacheFilename(trimmed);
    const file = new File(dir, name);
    if (!file.exists) return null;
    imageCacheLru.set(name, Date.now());
    return file.uri;
  } catch {
    return null;
  }
}

export async function cacheImageLocally(
  remoteUrl: string,
  token?: string,
): Promise<string | null> {
  try {
    const trimmed = (remoteUrl || "").trim();
    if (!trimmed) return null;

    const dir = ensureImgCacheDir();
    const name = imageCacheFilename(trimmed);
    const target = new File(dir, name);
    if (target.exists) {
      imageCacheLru.set(name, Date.now());
      return target.uri;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    let bytes: Uint8Array;
    try {
      const headers: Record<string, string> = {};
      if (token && token.trim()) {
        headers.Authorization = `Bearer ${token.trim()}`;
      }
      const res = await fetch(trimmed, {
        method: "GET",
        headers,
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      bytes = new Uint8Array(buf);
    } finally {
      clearTimeout(timer);
    }

    if (bytes.byteLength === 0 || bytes.byteLength > MAX_CACHED_IMAGE_BYTES) {
      return null;
    }

    const tmp = new File(
      dir,
      `${name}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`,
    );
    try {
      await tmp.write(bytes);
      await tmp.move(target, { overwrite: true });
    } catch {
      try {
        if (tmp.exists) tmp.delete();
      } catch {
        // ignore
      }
      await target.write(bytes);
    }

    imageCacheLru.set(name, Date.now());
    evictImageCacheIfNeeded(dir);
    return target.uri;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Offline Attachment File Staging (Paths.document/trackr-offline-blobs/)
// Never wiped by clearOfflineCache()!
// ---------------------------------------------------------------------------

function normalizeOfflineAttId(rawAttId: string): string {
  const trimmed = (rawAttId || "").trim();
  const stripped = trimmed.startsWith("trackr-offline://")
    ? trimmed.slice("trackr-offline://".length)
    : trimmed;
  return stripped.replace(/[^A-Za-z0-9_-]/g, "");
}

function extensionForMime(mimeType?: string): string {
  const m = (mimeType || "").toLowerCase().split(";")[0].trim();
  if (m === "image/jpeg" || m === "image/jpg") return ".jpg";
  if (m === "image/png") return ".png";
  if (m === "image/gif") return ".gif";
  if (m === "image/webp") return ".webp";
  if (m === "image/heic") return ".heic";
  if (m === "application/pdf") return ".pdf";
  if (m === "text/plain") return ".txt";
  return "";
}

export async function stageOfflineAttachmentFile(
  sourceUri: string,
  filename: string,
  mimeType?: string,
): Promise<{ attId: string; localUri: string; offlineUrl: string }> {
  const attId = `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const offlineUrl = `trackr-offline://${attId}`;
  let safeName =
    (filename || "attachment.bin")
      .replace(/[^A-Za-z0-9._-]/g, "_")
      .replace(/^\.+/, "")
      .slice(0, 80) || "attachment.bin";
  if (!safeName.includes(".")) {
    const ext = extensionForMime(mimeType);
    if (ext) safeName = `${safeName}${ext}`;
  }

  try {
    const dir = ensureOfflineBlobsDir();
    const dest = new File(dir, `${attId}_${safeName}`);
    const src = new File(sourceUri);

    let copied = false;
    if (typeof (src as { copy?: unknown }).copy === "function") {
      try {
        await src.copy(dest, { overwrite: true });
        copied = true;
      } catch {
        // fall through to byte copy
      }
    }
    if (!copied && typeof (src as { bytes?: unknown }).bytes === "function") {
      try {
        const bytes = await src.bytes();
        await dest.write(bytes);
        copied = true;
      } catch {
        // fall through to text copy
      }
    }
    if (!copied && typeof (src as { text?: unknown }).text === "function") {
      try {
        const text = await src.text();
        await dest.write(text);
        copied = true;
      } catch {
        // fall through to sourceUri fallback
      }
    }

    if (copied) {
      return { attId, localUri: dest.uri, offlineUrl };
    }
  } catch {
    // fallback to sourceUri below
  }

  offlineBlobFallbackUris.set(attId, sourceUri);
  return { attId, localUri: sourceUri, offlineUrl };
}

export function getOfflineAttachmentLocalUri(attId: string): string | null {
  try {
    const cleanId = normalizeOfflineAttId(attId);
    if (!cleanId) return null;
    const dir = offlineBlobsDir();
    if (dir.exists) {
      const prefix = `${cleanId}_`;
      for (const entry of dir.list()) {
        if (!(entry instanceof File)) continue;
        const name = entry.name || "";
        if (name.startsWith(prefix) || name === cleanId) {
          return entry.uri;
        }
      }
    }
    return offlineBlobFallbackUris.get(cleanId) ?? null;
  } catch {
    return null;
  }
}

export function removeOfflineAttachmentFile(attId: string): void {
  try {
    const cleanId = normalizeOfflineAttId(attId);
    if (!cleanId) return;
    offlineBlobFallbackUris.delete(cleanId);
    const dir = offlineBlobsDir();
    if (!dir.exists) return;
    const prefix = `${cleanId}_`;
    for (const entry of dir.list()) {
      if (!(entry instanceof File)) continue;
      const name = entry.name || "";
      if (name.startsWith(prefix) || name === cleanId) {
        try {
          entry.delete();
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Tab Persistence per server / vault / wsId (Paths.document/trackr-meta/)
// ---------------------------------------------------------------------------

export interface PersistedTabState {
  tabs: Array<{
    id: string;
    nodeId: number | null;
    backStack: number[];
    forwardStack?: number[];
    expandedBlockId?: number | null;
  }>;
  activeTabId: string;
}

function tabsFileName(serverId: string, vault: string, wsId: number): string {
  const srvKey = safeServerKey(serverId);
  const scopeHash = fnv1aHex(`${(vault || "single").trim()}::${wsId}`);
  return `tabs_${srvKey}_${scopeHash}.json`;
}

export function savePersistedTabs(
  serverId: string,
  vault: string,
  wsId: number,
  state: PersistedTabState,
): void {
  if (!serverId || !Number.isFinite(wsId) || wsId <= 0) return;
  try {
    const dir = ensureTabsMetaDir();
    const name = tabsFileName(serverId, vault, wsId);
    const json = JSON.stringify({
      tabs: Array.isArray(state.tabs) ? state.tabs : [],
      activeTabId: typeof state.activeTabId === "string" ? state.activeTabId : "",
    });
    const target = new File(dir, name);
    const tmp = new File(
      dir,
      `${name}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`,
    );
    try {
      tmp.writeSync(json);
      tmp.moveSync(target, { overwrite: true });
      return;
    } catch {
      try {
        if (tmp.exists) tmp.delete();
      } catch {
        // ignore
      }
    }
    try {
      target.writeSync(json);
    } catch {
      try {
        void target.write(json);
      } catch {
        // non-fatal
      }
    }
  } catch {
    // non-fatal
  }
}

export async function loadPersistedTabs(
  serverId: string,
  vault: string,
  wsId: number,
): Promise<PersistedTabState | null> {
  if (!serverId || !Number.isFinite(wsId) || wsId <= 0) return null;
  try {
    const dir = tabsMetaDir();
    if (!dir.exists) return null;
    const file = new File(dir, tabsFileName(serverId, vault, wsId));
    if (!file.exists) return null;
    const raw = await file.text();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedTabState;
    if (!parsed || !Array.isArray(parsed.tabs) || typeof parsed.activeTabId !== "string") {
      return null;
    }
    const tabs = parsed.tabs
      .filter(
        (t) =>
          Boolean(t) &&
          typeof t === "object" &&
          typeof t.id === "string" &&
          (t.nodeId === null || typeof t.nodeId === "number"),
      )
      .map((t) => ({
        id: t.id,
        nodeId: t.nodeId,
        backStack: Array.isArray(t.backStack)
          ? t.backStack.filter((n): n is number => typeof n === "number")
          : [],
        forwardStack: Array.isArray(t.forwardStack)
          ? t.forwardStack.filter((n): n is number => typeof n === "number")
          : [],
        expandedBlockId:
          t.expandedBlockId === null || typeof t.expandedBlockId === "number"
            ? t.expandedBlockId
            : undefined,
      }));
    if (tabs.length === 0) return null;
    const activeTabId = tabs.some((t) => t.id === parsed.activeTabId)
      ? parsed.activeTabId
      : tabs[0].id;
    return { tabs, activeTabId };
  } catch {
    return null;
  }
}
