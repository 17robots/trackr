import { Directory, File, Paths } from "expo-file-system";
import { migrateServerMetaRecords } from "./hosts";
import {
  clearMutationQueue,
  clearOfflineAttachments,
  migrateMutationQueueServerId,
  migrateOfflineAttachmentsServerId,
} from "./syncEngine";
import {
  fnv1aHex,
  type PageBlock,
  type TrackrNode,
  type WorkspaceBootstrapResponse,
} from "./types";

const VAULT_CACHE_DIR_NAME = "trackr-vault-cache";
const LEGACY_CACHE_DIR_NAME = "trackr-offline-cache";
const HISTORY_DIR_NAME = "trackr-page-history";
const TEMP_EXPORTS_DIR_NAME = "trackr-temp-exports";
const IMG_CACHE_DIR_NAME = "trackr-img-cache";
const OFFLINE_BLOBS_DIR_NAME = "trackr-offline-blobs";
const META_DIR_NAME = "trackr-meta";
const MAX_PER_NODE_BODY_FILES = 150;
const MAX_CACHED_BODY_BYTES = 512 * 1024;
const MAX_CACHED_IMAGES = 200;
const MAX_CACHED_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_CACHED_IMAGE_TOTAL_BYTES = 120 * 1024 * 1024;
const IMAGE_EVICT_INTERVAL = 10;
const BODY_READ_BATCH_SIZE = 20;
const BODY_PRUNE_INTERVAL = 20;
export const DELTA_COMPACT_THRESHOLD = 64;

const imageCacheLru = new Map<string, number>();
const cachedImageUriMap = new Map<string, string>();
const cachedImageNameToUrl = new Map<string, string>();
const inFlightImageDownloads = new Map<string, Promise<string | null>>();
let imageWritesSinceEvict = 0;
let estimatedImageCacheBytes = 0;
const bodyWritesSincePrune = new Map<string, number>();
const persistedBodyHashesByScope = new Map<string, Map<string, string>>();
const lastKnownLiveCountByScope = new Map<string, number>();
const legacyCleanedScopes = new Set<string>();
const tabsWriteChains = new Map<string, Promise<void>>();
const deltaWriteChains = new Map<string, Promise<void>>();
const deltaCountByScope = new Map<string, number>();
const offlineBlobFallbackUris = new Map<string, string>();

export interface CachedDeltaEntry {
  upsertNodes?: TrackrNode[];
  deleteNodeIds?: number[];
  upsertBlocks?: PageBlock[];
  deleteBlockIds?: number[];
  eventSeq?: number;
  metaSig?: string;
  updatedAt: string;
}

function bodyContentFingerprint(content: string): string {
  return `${content.length}:${fnv1aHex(content)}`;
}

function recordPersistedBody(scope: string, nodeIdStr: string, content: string): void {
  let map = persistedBodyHashesByScope.get(scope);
  if (!map) {
    map = new Map();
    persistedBodyHashesByScope.set(scope, map);
  }
  map.set(nodeIdStr, bodyContentFingerprint(content));
}

function isBodyAlreadyPersisted(scope: string, nodeIdStr: string, content: string): boolean {
  const map = persistedBodyHashesByScope.get(scope);
  if (!map) return false;
  return map.get(nodeIdStr) === bodyContentFingerprint(content);
}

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

export function buildCacheScopeKey(
  serverId: string,
  vaultName: string,
  wsId: number,
  username?: string,
): string {
  return scopeKey(serverId, vaultName, wsId, username);
}

function deltaFileName(sKey: string): string {
  return `delta_${sKey}.jsonl`;
}

function stripNodeBodyForMeta(n: TrackrNode): TrackrNode {
  return {
    ...n,
    body_md: "",
    body_omitted: true,
  };
}

async function replayDeltaJournalOnSnapshot(
  dir: Directory,
  sKey: string,
  baseSnap: CachedSnapshot,
): Promise<{ snap: CachedSnapshot; appliedCount: number }> {
  try {
    const file = new File(dir, deltaFileName(sKey));
    if (!file.exists) {
      deltaCountByScope.set(sKey, 0);
      return { snap: baseSnap, appliedCount: 0 };
    }
    const raw = await file.text();
    if (!raw) {
      deltaCountByScope.set(sKey, 0);
      return { snap: baseSnap, appliedCount: 0 };
    }
    const lines = raw.split("\n");
    const nodeMap = new Map<number, TrackrNode>();
    for (const n of baseSnap.bootstrap.nodes ?? []) {
      nodeMap.set(n.id, n);
    }
    const blockMap = new Map<number, PageBlock>();
    for (const b of baseSnap.bootstrap.blocks ?? []) {
      blockMap.set(b.id, b);
    }
    const nextBodiesById: Record<string, string> = { ...(baseSnap.bodiesById ?? {}) };
    let appliedCount = 0;
    let latestUpdatedMs = baseSnap.savedAt ?? 0;
    let latestEventSeq = baseSnap.bootstrap.event_seq ?? 0;
    let latestMetaSig = baseSnap.bootstrap.meta_sig;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      let entry: CachedDeltaEntry;
      try {
        entry = JSON.parse(line) as CachedDeltaEntry;
      } catch {
        // Crash-safe WAL semantics: ignore truncated or corrupt trailing/partial lines
        continue;
      }
      if (!entry || typeof entry !== "object") continue;

      if (Array.isArray(entry.deleteNodeIds)) {
        for (const id of entry.deleteNodeIds) {
          if (typeof id === "number") {
            nodeMap.delete(id);
            delete nextBodiesById[String(id)];
          }
        }
      }
      if (Array.isArray(entry.upsertNodes)) {
        for (const n of entry.upsertNodes) {
          if (n && typeof n.id === "number") {
            nodeMap.set(n.id, stripNodeBodyForMeta(n));
          }
        }
      }
      if (Array.isArray(entry.deleteBlockIds)) {
        for (const id of entry.deleteBlockIds) {
          if (typeof id === "number") {
            blockMap.delete(id);
          }
        }
      }
      if (Array.isArray(entry.upsertBlocks)) {
        for (const b of entry.upsertBlocks) {
          if (b && typeof b.id === "number") {
            blockMap.set(b.id, b);
          }
        }
      }
      if (typeof entry.eventSeq === "number" && Number.isFinite(entry.eventSeq) && entry.eventSeq >= 0) {
        latestEventSeq = entry.eventSeq;
      }
      if (typeof entry.metaSig === "string" && entry.metaSig.length > 0) {
        latestMetaSig = entry.metaSig;
      }
      if (typeof entry.updatedAt === "string") {
        const ms = Date.parse(entry.updatedAt);
        if (Number.isFinite(ms) && ms > latestUpdatedMs) {
          latestUpdatedMs = ms;
        }
      }
      appliedCount += 1;
    }

    deltaCountByScope.set(sKey, appliedCount);
    if (appliedCount === 0) {
      return { snap: baseSnap, appliedCount: 0 };
    }
    return {
      appliedCount,
      snap: {
        ...baseSnap,
        savedAt: latestUpdatedMs || baseSnap.savedAt,
        bodiesById: nextBodiesById,
        bootstrap: {
          ...baseSnap.bootstrap,
          event_seq: latestEventSeq,
          ...(latestMetaSig !== undefined ? { meta_sig: latestMetaSig } : {}),
          nodes: Array.from(nodeMap.values()),
          blocks: Array.from(blockMap.values()),
        },
      },
    };
  } catch {
    return { snap: baseSnap, appliedCount: 0 };
  }
}

async function performDeltaCompaction(dir: Directory, sKey: string): Promise<boolean> {
  try {
    const snapFile = new File(dir, `snap_${sKey}.json`);
    const dFile = new File(dir, deltaFileName(sKey));
    if (!dFile.exists) {
      deltaCountByScope.set(sKey, 0);
      return false;
    }
    if (!snapFile.exists) {
      return false;
    }
    const raw = await snapFile.text();
    if (!raw) return false;
    const baseSnap = JSON.parse(raw) as CachedSnapshot;
    if (!baseSnap || !baseSnap.bootstrap || !Array.isArray(baseSnap.bootstrap.nodes)) {
      return false;
    }
    const { snap: merged } = await replayDeltaJournalOnSnapshot(dir, sKey, baseSnap);
    const compacted: CachedSnapshot = {
      savedAt: Date.now(),
      ...(merged.etag ? { etag: merged.etag } : {}),
      bootstrap: {
        ...merged.bootstrap,
        nodes: merged.bootstrap.nodes.map(stripNodeBodyForMeta),
      },
      bodiesById: {},
    };
    if (compacted.bootstrap.nodes.length > 500) {
      await yieldToMainThread();
    }
    await writeFileAtomicAsync(dir, `snap_${sKey}.json`, JSON.stringify(compacted));
    try {
      if (dFile.exists) dFile.delete();
    } catch {
      // ignore delta cleanup failure
    }
    deltaCountByScope.set(sKey, 0);
    return true;
  } catch (err) {
    console.warn(
      "[Trackr cache] Failed to compact delta journal:",
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
}

/**
 * WAL-style append-only metadata delta persistence. Strips `body_md` from nodes and appends
 * a single compact JSON line (~250 bytes) to `delta_<scope>.jsonl` serialized on the scope's
 * write chain, avoiding full-vault JSON.stringify on every SSE delta or single-node edit.
 * Automatically compacts into `snap_<scope>.json` once `DELTA_COMPACT_THRESHOLD` (64) entries
 * have accumulated.
 */
export function appendCachedDelta(
  serverId: string,
  vaultName: string,
  wsId: number,
  entry: CachedDeltaEntry,
  username?: string,
): Promise<void> {
  if (!serverId || !Number.isFinite(wsId) || wsId <= 0) return Promise.resolve();
  const hasNodes = Boolean(entry.upsertNodes && entry.upsertNodes.length > 0);
  const hasDelNodes = Boolean(entry.deleteNodeIds && entry.deleteNodeIds.length > 0);
  const hasBlocks = Boolean(entry.upsertBlocks && entry.upsertBlocks.length > 0);
  const hasDelBlocks = Boolean(entry.deleteBlockIds && entry.deleteBlockIds.length > 0);
  const hasSeq = typeof entry.eventSeq === "number" && Number.isFinite(entry.eventSeq) && entry.eventSeq >= 0;
  const hasMetaSig = typeof entry.metaSig === "string" && entry.metaSig.length > 0;
  if (!hasNodes && !hasDelNodes && !hasBlocks && !hasDelBlocks && !hasSeq && !hasMetaSig) {
    return Promise.resolve();
  }

  const sKey = scopeKey(serverId, vaultName, wsId, username);
  const compactEntry: CachedDeltaEntry = {
    ...(hasNodes ? { upsertNodes: entry.upsertNodes!.map(stripNodeBodyForMeta) } : {}),
    ...(hasDelNodes ? { deleteNodeIds: entry.deleteNodeIds } : {}),
    ...(hasBlocks ? { upsertBlocks: entry.upsertBlocks } : {}),
    ...(hasDelBlocks ? { deleteBlockIds: entry.deleteBlockIds } : {}),
    ...(hasSeq ? { eventSeq: entry.eventSeq } : {}),
    ...(hasMetaSig ? { metaSig: entry.metaSig } : {}),
    updatedAt: entry.updatedAt || new Date().toISOString(),
  };
  const line = `${JSON.stringify(compactEntry)}\n`;

  const prev = deltaWriteChains.get(sKey) ?? Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(async () => {
      try {
        const dir = ensureCacheDir();
        const file = new File(dir, deltaFileName(sKey));
        if (file.exists) {
          await file.write(line, { append: true });
        } else {
          await file.write(line);
        }
        const nextCount = (deltaCountByScope.get(sKey) ?? 0) + 1;
        deltaCountByScope.set(sKey, nextCount);
        if (nextCount >= DELTA_COMPACT_THRESHOLD) {
          await performDeltaCompaction(dir, sKey);
        }
      } catch (err) {
        console.warn(
          "[Trackr cache] Failed to append delta journal:",
          err instanceof Error ? err.message : String(err),
        );
      }
    });
  deltaWriteChains.set(sKey, next);
  return next;
}

/**
 * Compacts `delta_<scope>.jsonl` into `snap_<scope>.json` and removes the journal file.
 * Ideal for AppState background transitions or explicit compaction checks.
 */
export function compactCachedSnapshot(
  serverId: string,
  vaultName: string,
  wsId: number,
  username?: string,
): Promise<boolean> {
  if (!serverId || !Number.isFinite(wsId) || wsId <= 0) return Promise.resolve(false);
  const sKey = scopeKey(serverId, vaultName, wsId, username);
  const prev = deltaWriteChains.get(sKey) ?? Promise.resolve();
  let compacted = false;
  const next = prev
    .catch(() => undefined)
    .then(async () => {
      const dir = cacheDir();
      if (!dir.exists) return;
      compacted = await performDeltaCompaction(dir, sKey);
    });
  deltaWriteChains.set(sKey, next);
  return next.then(() => compacted);
}

export function getPendingDeltaCount(
  serverId: string,
  vaultName: string,
  wsId: number,
  username?: string,
): number {
  return deltaCountByScope.get(scopeKey(serverId, vaultName, wsId, username)) ?? 0;
}

export function resetDeltaJournalForTests(): void {
  deltaWriteChains.clear();
  deltaCountByScope.clear();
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

export async function loadCachedNodeBody(
  serverId: string,
  vaultName: string,
  wsId: number,
  nodeId: number,
  username?: string,
): Promise<string | null> {
  try {
    const fileName = `body_${scopeKey(serverId, vaultName, wsId, username)}__${nodeId}.txt`;
    const primary = new File(cacheDir(), fileName);
    if (primary.exists) {
      return await primary.text();
    }
    for (const legacyDir of legacyCacheDirs()) {
      if (!legacyDir.exists) continue;
      const legacyFile = new File(legacyDir, fileName);
      if (legacyFile.exists) {
        return await legacyFile.text();
      }
    }
    return null;
  } catch {
    return null;
  }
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
    if (wsId !== undefined && wsId > 0) {
      const pendingDelta = deltaWriteChains.get(scopeKey(serverId, vaultName, wsId, username));
      if (pendingDelta) {
        await pendingDelta;
      }
    }
    const primaryHit = await readSnapshotFromDir(primary, serverId, vaultName, wsId, username);
    if (primaryHit) {
      const hitScopeKey = scopeKey(serverId, vaultName, primaryHit.resolvedWsId, username);
      const pendingHitDelta = deltaWriteChains.get(hitScopeKey);
      if (pendingHitDelta) {
        await pendingHitDelta;
      }
      const { snap: replayedSnap } = await replayDeltaJournalOnSnapshot(
        primary,
        hitScopeKey,
        primaryHit.snap,
      );
      if (opts?.deferPerNodeBodies) {
        return replayedSnap;
      }
      return overlayPerNodeBodies(
        serverId,
        vaultName,
        primaryHit.resolvedWsId,
        username,
        replayedSnap,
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

  // Keep snap_<scope>.json strictly metadata-only (bodiesById: {}) so JSON.stringify
  // stays tiny and fast instead of re-folding 250 full markdown bodies on every edit/delta.
  const strippedNodes = nodes.map((n) => ({
    ...n,
    body_md: "",
    body_omitted: true,
  }));

  const payload: CachedSnapshot = {
    savedAt: Date.now(),
    ...(etag ? { etag } : {}),
    bootstrap: { ...bootstrap, nodes: strippedNodes },
    bodiesById: {},
  };

  if (nodes.length > 500) {
    await yieldToMainThread();
  }
  // Wait for any in-flight delta append on this scope before replacing snap_<scope>.json
  const pendingDelta = deltaWriteChains.get(sKey);
  if (pendingDelta) {
    await pendingDelta.catch(() => undefined);
  }
  const serialized = JSON.stringify(payload);
  await writeFileAtomicAsync(dir, `snap_${sKey}.json`, serialized);

  // Full snapshot supersedes any prior WAL delta journal for this scope
  const staleDeltaFile = new File(dir, deltaFileName(sKey));
  try {
    if (staleDeltaFile.exists) staleDeltaFile.delete();
  } catch {
    // ignore stale delta cleanup error
  }
  deltaCountByScope.set(sKey, 0);

  // Persist any dirty/new bodies provided to saveCachedSnapshot as individual body_<scope>__<id>.txt files.
  const bodyPrefix = `body_${sKey}__`;
  const dirtyEntries: Array<[string, string]> = [];
  for (const [idStr, content] of Object.entries(bodiesById)) {
    if (!liveNodeIds.has(idStr)) continue;
    if (typeof content !== "string" || content.length > MAX_CACHED_BODY_BYTES) continue;
    if (isBodyAlreadyPersisted(sKey, idStr, content)) continue;
    dirtyEntries.push([idStr, content]);
  }
  if (dirtyEntries.length > 0) {
    const cappedDirty =
      dirtyEntries.length > MAX_PER_NODE_BODY_FILES
        ? dirtyEntries.slice(-MAX_PER_NODE_BODY_FILES)
        : dirtyEntries;
    for (let i = 0; i < cappedDirty.length; i += BODY_READ_BATCH_SIZE) {
      const batch = cappedDirty.slice(i, i + BODY_READ_BATCH_SIZE);
      await Promise.all(
        batch.map(async ([idStr, content]) => {
          try {
            const target = new File(dir, `${bodyPrefix}${idStr}.txt`);
            await target.write(content);
            recordPersistedBody(sKey, idStr, content);
          } catch {
            // ignore individual body write failure
          }
        }),
      );
    }
    const writes = (bodyWritesSincePrune.get(sKey) ?? 0) + cappedDirty.length;
    if (writes >= BODY_PRUNE_INTERVAL) {
      pruneCachedNodeBodies(serverId, vaultName, effectiveWsId, username);
    } else {
      bodyWritesSincePrune.set(sKey, writes);
    }
  }

  // Only scan cacheDir() to clean up orphaned body files when node count actually dropped.
  const prevLiveCount = lastKnownLiveCountByScope.get(sKey);
  lastKnownLiveCountByScope.set(sKey, liveNodeIds.size);
  if (prevLiveCount !== undefined && liveNodeIds.size < prevLiveCount) {
    const persistedMap = persistedBodyHashesByScope.get(sKey);
    for (const entry of dir.list()) {
      if (!(entry instanceof File)) continue;
      const name = entry.name || "";
      if (!name.startsWith(bodyPrefix) || !name.endsWith(".txt")) continue;
      const idStr = name.slice(bodyPrefix.length, -".txt".length);
      if (!liveNodeIds.has(idStr)) {
        try {
          entry.delete();
          persistedMap?.delete(idStr);
        } catch {
          // ignore
        }
      }
    }
  }

  // Gate legacyCacheDirs() cleanup behind a one-time per-session Set so legacy dirs
  // are never synchronously scanned on every edit/delta snapshot write.
  if (!legacyCleanedScopes.has(sKey)) {
    legacyCleanedScopes.add(sKey);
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
 * Prunes excess per-node body files for a given scope so disk usage stays bounded.
 */
export function pruneCachedNodeBodies(
  serverId: string,
  vaultName: string,
  wsId: number,
  username?: string,
): void {
  try {
    const dir = cacheDir();
    if (!dir.exists) return;
    const scope = scopeKey(serverId, vaultName, wsId, username);
    bodyWritesSincePrune.set(scope, 0);
    const prefix = `body_${scope}__`;
    const bodyFiles: File[] = [];
    for (const entry of dir.list()) {
      if (
        entry instanceof File &&
        (entry.name || "").startsWith(prefix) &&
        (entry.name || "").endsWith(".txt")
      ) {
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
    // ignore prune error
  }
}

/**
 * MOB-PERF-04: Writes ONLY the single per-node body file (`body_<scope>__<nodeId>.txt`)
 * instead of reading, parsing, stringifying, and rewriting the entire vault snapshot JSON.
 * Throttles `dir.list()` pruning to every BODY_PRUNE_INTERVAL writes (or caller-controlled
 * via `opts.skipPrune`) to avoid synchronous directory enumeration on every body write.
 */
export async function updateCachedNodeBody(
  serverId: string,
  vaultName: string,
  wsId: number,
  node: TrackrNode,
  username?: string,
  opts?: { skipPrune?: boolean },
): Promise<void> {
  try {
    const content = node.body_md ?? "";
    if (content.length > MAX_CACHED_BODY_BYTES) return;
    const file = bodyFile(serverId, vaultName, wsId, node.id, username);
    await file.write(content);
    const scope = scopeKey(serverId, vaultName, wsId, username);
    recordPersistedBody(scope, String(node.id), content);

    if (opts?.skipPrune) return;
    const writes = (bodyWritesSincePrune.get(scope) ?? 0) + 1;
    if (writes >= BODY_PRUNE_INTERVAL) {
      pruneCachedNodeBodies(serverId, vaultName, wsId, username);
    } else {
      bodyWritesSincePrune.set(scope, writes);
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
    const scope = scopeKey(serverId, vaultName, wsId, username);
    persistedBodyHashesByScope.get(scope)?.delete(String(nodeId));
    const fileName = `body_${scope}__${nodeId}.txt`;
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
  for (const key of Array.from(persistedBodyHashesByScope.keys())) {
    if (key.startsWith(`${safeSrv}__`) || key.startsWith(`${legacySafeSrv}__`)) {
      persistedBodyHashesByScope.delete(key);
      lastKnownLiveCountByScope.delete(key);
      legacyCleanedScopes.delete(key);
    }
  }
  for (const key of Array.from(deltaCountByScope.keys())) {
    if (key.startsWith(`${safeSrv}__`) || key.startsWith(`${legacySafeSrv}__`)) {
      deltaCountByScope.delete(key);
      deltaWriteChains.delete(key);
    }
  }

  // Delete snapshot, delta journal & per-node body files for this server from Paths.document (and legacy Paths.cache)
  for (const dir of [cacheDir(), ...legacyCacheDirs()]) {
    try {
      if (!dir.exists) continue;
      for (const item of dir.list()) {
        const name = item.name || "";
        if (
          name.startsWith(`snap_${safeSrv}__`) ||
          name.startsWith(`delta_${safeSrv}__`) ||
          name.startsWith(`body_${safeSrv}__`) ||
          name.startsWith(`snap_${legacySafeSrv}__`) ||
          name.startsWith(`delta_${legacySafeSrv}__`) ||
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
  cachedImageUriMap.clear();
  cachedImageNameToUrl.clear();
  bodyWritesSincePrune.clear();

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

function evictImageCacheIfNeeded(
  dir: Directory,
  maxBytes = MAX_CACHED_IMAGE_TOTAL_BYTES,
): void {
  try {
    const files: Array<{ file: File; size: number }> = [];
    let totalBytes = 0;
    for (const entry of dir.list()) {
      if (entry instanceof File) {
        const size = Number((entry as { size?: number }).size) || 0;
        totalBytes += size;
        files.push({ file: entry, size });
      }
    }
    estimatedImageCacheBytes = totalBytes;
    if (files.length <= MAX_CACHED_IMAGES && totalBytes <= maxBytes) return;
    files.sort((a, b) => {
      const ta = imageCacheLru.get(a.file.name) ?? (a.file.lastModified ?? 0);
      const tb = imageCacheLru.get(b.file.name) ?? (b.file.lastModified ?? 0);
      return ta - tb;
    });
    let remainingCount = files.length;
    for (let i = 0; i < files.length; i++) {
      if (remainingCount <= MAX_CACHED_IMAGES && totalBytes <= maxBytes) break;
      const { file, size } = files[i];
      try {
        const evictedName = file.name;
        imageCacheLru.delete(evictedName);
        const mappedUrl = cachedImageNameToUrl.get(evictedName);
        if (mappedUrl) {
          cachedImageUriMap.delete(mappedUrl);
          cachedImageNameToUrl.delete(evictedName);
        }
        file.delete();
        remainingCount -= 1;
        totalBytes = Math.max(0, totalBytes - size);
      } catch {
        // ignore eviction error
      }
    }
    estimatedImageCacheBytes = totalBytes;
  } catch {
    // ignore
  }
}

export function pruneImageCacheNow(maxBytes = MAX_CACHED_IMAGE_TOTAL_BYTES): void {
  const dir = imgCacheDir();
  if (!dir.exists) return;
  imageWritesSinceEvict = 0;
  evictImageCacheIfNeeded(dir, maxBytes);
}

export function resetImageCacheMemoryForTests(): void {
  imageCacheLru.clear();
  cachedImageUriMap.clear();
  cachedImageNameToUrl.clear();
  inFlightImageDownloads.clear();
  imageWritesSinceEvict = 0;
  estimatedImageCacheBytes = 0;
  bodyWritesSincePrune.clear();
  persistedBodyHashesByScope.clear();
  lastKnownLiveCountByScope.clear();
  legacyCleanedScopes.clear();
}

export function getCachedImageUriSync(remoteUrl: string): string | null {
  try {
    const trimmed = (remoteUrl || "").trim();
    if (!trimmed) return null;
    const memHit = cachedImageUriMap.get(trimmed);
    if (memHit) {
      const name = imageCacheFilename(trimmed);
      imageCacheLru.set(name, Date.now());
      return memHit;
    }
    const dir = imgCacheDir();
    if (!dir.exists) return null;
    const name = imageCacheFilename(trimmed);
    const file = new File(dir, name);
    if (!file.exists) return null;
    cachedImageUriMap.set(trimmed, file.uri);
    cachedImageNameToUrl.set(name, trimmed);
    imageCacheLru.set(name, Date.now());
    return file.uri;
  } catch {
    return null;
  }
}

export async function getCachedImageUri(remoteUrl: string): Promise<string | null> {
  return getCachedImageUriSync(remoteUrl);
}

export async function cacheImageLocally(
  remoteUrl: string,
  token?: string,
): Promise<string | null> {
  const trimmed = (remoteUrl || "").trim();
  if (!trimmed) return null;

  const syncHit = getCachedImageUriSync(trimmed);
  if (syncHit) return syncHit;

  const existing = inFlightImageDownloads.get(trimmed);
  if (existing) return existing;

  const downloadPromise = (async (): Promise<string | null> => {
    try {
      const dir = ensureImgCacheDir();
      const name = imageCacheFilename(trimmed);
      const target = new File(dir, name);
      if (target.exists) {
        cachedImageUriMap.set(trimmed, target.uri);
        cachedImageNameToUrl.set(name, trimmed);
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

      cachedImageUriMap.set(trimmed, target.uri);
      cachedImageNameToUrl.set(name, trimmed);
      imageCacheLru.set(name, Date.now());
      imageWritesSinceEvict += 1;
      estimatedImageCacheBytes += bytes.byteLength;
      if (
        imageWritesSinceEvict >= IMAGE_EVICT_INTERVAL ||
        estimatedImageCacheBytes > MAX_CACHED_IMAGE_TOTAL_BYTES
      ) {
        imageWritesSinceEvict = 0;
        evictImageCacheIfNeeded(dir);
      }
      return target.uri;
    } catch {
      return null;
    }
  })();

  inFlightImageDownloads.set(trimmed, downloadPromise);
  try {
    return await downloadPromise;
  } finally {
    if (inFlightImageDownloads.get(trimmed) === downloadPromise) {
      inFlightImageDownloads.delete(trimmed);
    }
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
    const name = tabsFileName(serverId, vault, wsId);
    const json = JSON.stringify({
      tabs: Array.isArray(state.tabs) ? state.tabs : [],
      activeTabId: typeof state.activeTabId === "string" ? state.activeTabId : "",
    });
    const prev = tabsWriteChains.get(name) ?? Promise.resolve();
    const next = prev
      .then(async () => {
        try {
          const dir = ensureTabsMetaDir();
          const target = new File(dir, name);
          if (typeof (target as { write?: unknown }).write === "function") {
            await writeFileAtomicAsync(dir, name, json);
            return;
          }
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
          target.writeSync(json);
        } catch {
          // non-fatal
        }
      })
      .catch(() => {});
    tabsWriteChains.set(name, next);
    void next.finally(() => {
      if (tabsWriteChains.get(name) === next) {
        tabsWriteChains.delete(name);
      }
    });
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
    const name = tabsFileName(serverId, vault, wsId);
    const pendingWrite = tabsWriteChains.get(name);
    if (pendingWrite) {
      await pendingWrite;
    }
    const dir = tabsMetaDir();
    if (!dir.exists) return null;
    const file = new File(dir, name);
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
