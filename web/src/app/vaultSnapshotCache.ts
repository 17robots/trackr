// Normalized per-entity IndexedDB vault snapshot cache for instant cold-open hydration
// (stale-while-revalidate), O(k) incremental SSE/body patches, and offline read fallback.

import type { Model, ModelForm, PageBlock, TrackrNode, Workspace } from "../api";
import { shallowArrayEqual, shallowRecordEqual } from "../reactive";

const DB_NAME = "trackr-vault-cache-v1";
const DB_VERSION = 2;
const LEGACY_STORE_NAME = "snapshots";
const META_STORE = "snapshot_meta";
const NODES_STORE = "snapshot_nodes";
const BLOCKS_STORE = "snapshot_blocks";

export interface VaultSnapshot {
  key: string;
  url: string;
  workspaceId: number;
  version: string;
  workspace: Workspace;
  serverWorkspaces: Workspace[];
  models: Model[];
  nodes: TrackrNode[];
  blocks: PageBlock[];
  formsByModelId: Record<number, ModelForm>;
  seq?: number;
  metaSig?: string;
  attachmentNodeIds?: number[];
  savedAt: number;
  approxBytes?: number;
}

interface VaultSnapshotMeta {
  key: string;
  url: string;
  workspaceId: number;
  version: string;
  workspace: Workspace;
  serverWorkspaces: Workspace[];
  models: Model[];
  formsByModelId: Record<number, ModelForm>;
  seq?: number;
  metaSig?: string;
  attachmentNodeIds?: number[];
  savedAt: number;
  approxBytes: number;
  nodeCount: number;
  blockCount: number;
}

interface VaultSnapshotPointer {
  key: string;
  pointerKey: string;
  savedAt: number;
}

type StoredMetaRecord = VaultSnapshotMeta | VaultSnapshotPointer;
type StoredLegacyRecord = VaultSnapshot | VaultSnapshotPointer;

function isPointer(rec: StoredMetaRecord | StoredLegacyRecord | undefined): rec is VaultSnapshotPointer {
  return !!rec && typeof (rec as VaultSnapshotPointer).pointerKey === "string" && !("workspace" in rec);
}

const USER_SCOPE_CACHE_MAX = 64;
let activeSnapshotUserScope = "";
const userScopeByOrigin = new Map<string, string>();

function extractUrlOrigin(url: string): string {
  const clean = url.trim();
  if (!clean) return "";
  try {
    return new URL(clean).origin.toLowerCase();
  } catch {
    return "";
  }
}

export function setSnapshotUserScope(username: string): void;
export function setSnapshotUserScope(origin: string, username: string): void;
export function setSnapshotUserScope(first: string, second?: string): void {
  if (second !== undefined) {
    const origin = extractUrlOrigin(first) || first.trim().replace(/\/+$/, "").toLowerCase();
    const user = second.trim().toLowerCase();
    if (!origin) {
      activeSnapshotUserScope = user;
      return;
    }
    if (user) {
      userScopeByOrigin.delete(origin);
      if (userScopeByOrigin.size >= USER_SCOPE_CACHE_MAX) {
        const oldest = userScopeByOrigin.keys().next().value;
        if (oldest !== undefined) userScopeByOrigin.delete(oldest);
      }
      userScopeByOrigin.set(origin, user);
    } else userScopeByOrigin.delete(origin);
    return;
  }
  activeSnapshotUserScope = first.trim().toLowerCase();
}

export function resolveSnapshotUserScope(url: string, explicitScope?: string): string {
  if (explicitScope !== undefined) return explicitScope.trim().toLowerCase();
  const origin = extractUrlOrigin(url);
  if (origin && userScopeByOrigin.has(origin)) {
    return userScopeByOrigin.get(origin)!;
  }
  return activeSnapshotUserScope;
}

export function snapshotKeyFor(url: string, workspaceId?: number, userScope?: string): string {
  const effectiveScope = resolveSnapshotUserScope(url, userScope);
  const scopePart = effectiveScope ? `u:${effectiveScope}::` : "";
  return `${url}::${scopePart}${workspaceId ?? "default"}`;
}

/** Fast O(N) approximate UTF-16 byte estimate without running JSON.stringify on the main thread. */
export function estimateSnapshotBytes(
  snap: Pick<VaultSnapshot, "nodes" | "blocks" | "models" | "formsByModelId" | "workspace" | "serverWorkspaces">,
): number {
  let chars = 256;
  if (snap.workspace) {
    chars += (snap.workspace.name?.length ?? 0) + (snap.workspace.settings_dcf?.length ?? 0) + 64;
  }
  for (const w of snap.serverWorkspaces ?? []) {
    chars += (w.name?.length ?? 0) + (w.settings_dcf?.length ?? 0) + 48;
  }
  for (const n of snap.nodes ?? []) {
    chars += 128 + (n.title?.length ?? 0) + (n.body_md?.length ?? 0);
    if (n.props) {
      for (const [k, v] of Object.entries(n.props)) {
        chars += k.length + (typeof v === "string" ? v.length : 12) + 8;
      }
    }
    if (n.models) {
      for (const m of n.models) chars += m.length + 4;
    }
  }
  for (const b of snap.blocks ?? []) {
    chars += 96 + (b.config_dcf?.length ?? 0) + (b.kind?.length ?? 0);
  }
  for (const m of snap.models ?? []) {
    chars += 96 + (m.name?.length ?? 0) + (m.schema_dcf?.length ?? 0);
  }
  for (const f of Object.values(snap.formsByModelId ?? {})) {
    chars += 64 + (f?.fields?.length ?? 0) * 64;
  }
  return chars * 2;
}

interface NodeFingerprint {
  updated_at: string;
  title: string;
  body_md: string;
  body_omitted: boolean;
  parent_id: number | null;
  view_mode: string;
  models: string[];
  props: TrackrNode["props"];
}

interface BlockFingerprint {
  container_id: number;
  kind: string;
  config_dcf: string;
}

interface ScopePersistedIndex {
  nodes: Map<number, NodeFingerprint>;
  blocks: Map<number, BlockFingerprint>;
}

const persistedByScope = new Map<string, ScopePersistedIndex>();

function fingerprintNode(n: TrackrNode): NodeFingerprint {
  return {
    updated_at: n.updated_at,
    title: n.title,
    body_md: n.body_md,
    body_omitted: Boolean(n.body_omitted),
    parent_id: n.parent_id,
    view_mode: n.view_mode,
    models: n.models,
    props: n.props,
  };
}

function nodeMatchesFingerprint(n: TrackrNode, fp: NodeFingerprint): boolean {
  return (
    fp.updated_at === n.updated_at &&
    fp.title === n.title &&
    fp.body_md === n.body_md &&
    fp.body_omitted === Boolean(n.body_omitted) &&
    fp.parent_id === n.parent_id &&
    fp.view_mode === n.view_mode &&
    shallowArrayEqual(fp.models, n.models) &&
    shallowRecordEqual(fp.props, n.props)
  );
}

function fingerprintBlock(b: PageBlock): BlockFingerprint {
  return {
    container_id: b.container_id,
    kind: b.kind,
    config_dcf: b.config_dcf,
  };
}

function blockMatchesFingerprint(b: PageBlock, fp: BlockFingerprint): boolean {
  return fp.container_id === b.container_id && fp.kind === b.kind && fp.config_dcf === b.config_dcf;
}

export interface SnapshotEntityDiff {
  putNodes: TrackrNode[];
  deleteNodeIds: number[];
  putBlocks: PageBlock[];
  deleteBlockIds: number[];
}

/**
 * Pure incremental diff helper comparing previously persisted node/block states against
 * a newly bootstrapped workspace snapshot so unchanged entities are never rewritten to IDB.
 */
export function diffSnapshotEntities(
  prevNodes: ReadonlyMap<number, Pick<TrackrNode, "updated_at" | "title" | "body_md" | "body_omitted" | "parent_id" | "view_mode" | "models" | "props">> | null,
  nextNodes: readonly TrackrNode[],
  prevBlocks: ReadonlyMap<number, Pick<PageBlock, "container_id" | "kind" | "config_dcf">> | null,
  nextBlocks: readonly PageBlock[],
): SnapshotEntityDiff {
  const putNodes: TrackrNode[] = [];
  const deleteNodeIds: number[] = [];
  const nextNodeIds = new Set<number>();

  for (let i = 0; i < nextNodes.length; i++) {
    const n = nextNodes[i];
    nextNodeIds.add(n.id);
    const prev = prevNodes?.get(n.id);
    if (
      !prev ||
      !nodeMatchesFingerprint(n, {
        updated_at: prev.updated_at,
        title: prev.title,
        body_md: prev.body_md,
        body_omitted: Boolean(prev.body_omitted),
        parent_id: prev.parent_id,
        view_mode: prev.view_mode,
        models: prev.models,
        props: prev.props,
      })
    ) {
      putNodes.push(n);
    }
  }
  if (prevNodes) {
    for (const oldId of prevNodes.keys()) {
      if (!nextNodeIds.has(oldId)) deleteNodeIds.push(oldId);
    }
  }

  const putBlocks: PageBlock[] = [];
  const deleteBlockIds: number[] = [];
  const nextBlockIds = new Set<number>();

  for (let i = 0; i < nextBlocks.length; i++) {
    const b = nextBlocks[i];
    nextBlockIds.add(b.id);
    const prev = prevBlocks?.get(b.id);
    if (!prev || !blockMatchesFingerprint(b, prev)) {
      putBlocks.push(b);
    }
  }
  if (prevBlocks) {
    for (const oldId of prevBlocks.keys()) {
      if (!nextBlockIds.has(oldId)) deleteBlockIds.push(oldId);
    }
  }

  return { putNodes, deleteNodeIds, putBlocks, deleteBlockIds };
}

function recordScopePersistedIndex(
  scopeKey: string,
  nodes: readonly TrackrNode[],
  blocks: readonly PageBlock[],
): void {
  const nodeMap = new Map<number, NodeFingerprint>();
  for (let i = 0; i < nodes.length; i++) {
    nodeMap.set(nodes[i].id, fingerprintNode(nodes[i]));
  }
  const blockMap = new Map<number, BlockFingerprint>();
  for (let i = 0; i < blocks.length; i++) {
    blockMap.set(blocks[i].id, fingerprintBlock(blocks[i]));
  }
  persistedByScope.set(scopeKey, { nodes: nodeMap, blocks: blockMap });
}

function scopeKeyRange(scopeKey: string): IDBKeyRange | undefined {
  if (typeof IDBKeyRange === "undefined") return undefined;
  return IDBKeyRange.bound([scopeKey, -Infinity], [scopeKey, Infinity]);
}

let cachedDbPromise: Promise<IDBDatabase | null> | null = null;

/** Resets cached IDB handle and in-memory persisted fingerprints (used by unit tests). */
export function resetVaultSnapshotCacheForTests(): void {
  cachedDbPromise = null;
  persistedByScope.clear();
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(LEGACY_STORE_NAME)) {
          db.createObjectStore(LEGACY_STORE_NAME, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(META_STORE)) {
          db.createObjectStore(META_STORE, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(NODES_STORE)) {
          db.createObjectStore(NODES_STORE);
        }
        if (!db.objectStoreNames.contains(BLOCKS_STORE)) {
          db.createObjectStore(BLOCKS_STORE);
        }
        // Automatically migrate v1 monolithic snapshot records into normalized per-entity stores.
        const tx = req.transaction;
        if (tx && db.objectStoreNames.contains(LEGACY_STORE_NAME)) {
          const legacyStore = tx.objectStore(LEGACY_STORE_NAME);
          const metaStore = tx.objectStore(META_STORE);
          const nodesStore = tx.objectStore(NODES_STORE);
          const blocksStore = tx.objectStore(BLOCKS_STORE);
          const cursorReq = legacyStore.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (!cursor) return;
            const rec = cursor.value as StoredLegacyRecord | undefined;
            if (rec) {
              if (isPointer(rec)) {
                metaStore.put(rec);
              } else {
                const nodes = Array.isArray(rec.nodes) ? rec.nodes : [];
                const blocks = Array.isArray(rec.blocks) ? rec.blocks : [];
                const meta: VaultSnapshotMeta = {
                  key: rec.key,
                  url: rec.url,
                  workspaceId: rec.workspaceId,
                  version: rec.version,
                  workspace: rec.workspace,
                  serverWorkspaces: rec.serverWorkspaces,
                  models: rec.models,
                  formsByModelId: rec.formsByModelId,
                  seq: rec.seq,
                  savedAt: rec.savedAt,
                  approxBytes:
                    typeof rec.approxBytes === "number" ? rec.approxBytes : estimateSnapshotBytes(rec),
                  nodeCount: nodes.length,
                  blockCount: blocks.length,
                };
                metaStore.put(meta);
                for (let i = 0; i < nodes.length; i++) {
                  nodesStore.put(nodes[i], [rec.key, nodes[i].id]);
                }
                for (let i = 0; i < blocks.length; i++) {
                  blocksStore.put(blocks[i], [rec.key, blocks[i].id]);
                }
              }
              cursor.delete();
            }
            cursor.continue();
          };
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          cachedDbPromise = null;
        };
        db.onversionchange = () => {
          db.close();
          cachedDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        cachedDbPromise = null;
        resolve(null);
      };
    } catch {
      cachedDbPromise = null;
      resolve(null);
    }
  });
  return cachedDbPromise;
}

function readAllForScope<T>(store: IDBObjectStore, scopeKey: string): Promise<T[]> {
  return new Promise((resolve) => {
    try {
      const range = scopeKeyRange(scopeKey);
      if (range && typeof store.getAll === "function") {
        const req = store.getAll(range);
        req.onsuccess = () => resolve((req.result as T[] | undefined) ?? []);
        req.onerror = () => resolve([]);
        return;
      }
      const out: T[] = [];
      const req = range ? store.openCursor(range) : store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(out);
          return;
        }
        const key = cursor.key;
        if (Array.isArray(key) && key[0] === scopeKey) {
          out.push(cursor.value as T);
        }
        cursor.continue();
      };
      req.onerror = () => resolve(out);
    } catch {
      resolve([]);
    }
  });
}

function deleteRangeForScope(store: IDBObjectStore, scopeKey: string): void {
  const range = scopeKeyRange(scopeKey);
  if (range) {
    store.delete(range);
    return;
  }
  const req = store.openCursor();
  req.onsuccess = () => {
    const cursor = req.result;
    if (!cursor) return;
    if (Array.isArray(cursor.key) && cursor.key[0] === scopeKey) {
      cursor.delete();
    }
    cursor.continue();
  };
}

export async function readVaultSnapshot(
  url: string,
  workspaceId?: number,
  userScope?: string,
): Promise<VaultSnapshot | null> {
  const db = await openCacheDb();
  if (!db) return null;
  const key = snapshotKeyFor(url, workspaceId, userScope);

  if (
    db.objectStoreNames.contains(META_STORE) &&
    db.objectStoreNames.contains(NODES_STORE) &&
    db.objectStoreNames.contains(BLOCKS_STORE)
  ) {
    const meta = await new Promise<VaultSnapshotMeta | null>((resolve) => {
      try {
        const tx = db.transaction(META_STORE, "readonly");
        const store = tx.objectStore(META_STORE);
        const req = store.get(key);
        req.onsuccess = () => {
          const rec = req.result as StoredMetaRecord | undefined;
          if (!rec) {
            resolve(null);
            return;
          }
          if (isPointer(rec)) {
            const targetReq = store.get(rec.pointerKey);
            targetReq.onsuccess = () => {
              const target = targetReq.result as StoredMetaRecord | undefined;
              resolve(target && !isPointer(target) ? target : null);
            };
            targetReq.onerror = () => resolve(null);
            return;
          }
          resolve(rec);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });

    if (meta) {
      const [nodes, blocks] = await new Promise<[TrackrNode[], PageBlock[]]>((resolve) => {
        try {
          const tx = db.transaction([NODES_STORE, BLOCKS_STORE], "readonly");
          const nodesP = readAllForScope<TrackrNode>(tx.objectStore(NODES_STORE), meta.key);
          const blocksP = readAllForScope<PageBlock>(tx.objectStore(BLOCKS_STORE), meta.key);
          void Promise.all([nodesP, blocksP]).then(resolve, () => resolve([[], []]));
        } catch {
          resolve([[], []]);
        }
      });
      recordScopePersistedIndex(meta.key, nodes, blocks);
      return {
        key: meta.key,
        url: meta.url,
        workspaceId: meta.workspaceId,
        version: meta.version,
        workspace: meta.workspace,
        serverWorkspaces: meta.serverWorkspaces,
        models: meta.models,
        nodes,
        blocks,
        formsByModelId: meta.formsByModelId,
        seq: meta.seq,
        metaSig: meta.metaSig,
        attachmentNodeIds: meta.attachmentNodeIds,
        savedAt: meta.savedAt,
        approxBytes: meta.approxBytes,
      };
    }
  }

  // Fallback to legacy v1 store if an un-migrated record exists.
  if (!db.objectStoreNames.contains(LEGACY_STORE_NAME)) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(LEGACY_STORE_NAME, "readonly");
      const store = tx.objectStore(LEGACY_STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const rec = req.result as StoredLegacyRecord | undefined;
        if (!rec) {
          resolve(null);
          return;
        }
        if (isPointer(rec)) {
          const targetReq = store.get(rec.pointerKey);
          targetReq.onsuccess = () => {
            const target = targetReq.result as StoredLegacyRecord | undefined;
            resolve(target && !isPointer(target) ? target : null);
          };
          targetReq.onerror = () => resolve(null);
          return;
        }
        resolve(rec);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: unknown }).name;
  return name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED";
}

function putNormalizedSnapshot(
  db: IDBDatabase,
  meta: VaultSnapshotMeta,
  fallbackPointer: VaultSnapshotPointer,
  diff: SnapshotEntityDiff,
  isFullReplace: boolean,
): Promise<"ok" | "quota" | "error"> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([META_STORE, NODES_STORE, BLOCKS_STORE], "readwrite");
      const metaStore = tx.objectStore(META_STORE);
      const nodesStore = tx.objectStore(NODES_STORE);
      const blocksStore = tx.objectStore(BLOCKS_STORE);

      if (isFullReplace) {
        deleteRangeForScope(nodesStore, meta.key);
        deleteRangeForScope(blocksStore, meta.key);
      } else {
        for (let i = 0; i < diff.deleteNodeIds.length; i++) {
          nodesStore.delete([meta.key, diff.deleteNodeIds[i]]);
        }
        for (let i = 0; i < diff.deleteBlockIds.length; i++) {
          blocksStore.delete([meta.key, diff.deleteBlockIds[i]]);
        }
      }

      for (let i = 0; i < diff.putNodes.length; i++) {
        const n = diff.putNodes[i];
        nodesStore.put(n, [meta.key, n.id]);
      }
      for (let i = 0; i < diff.putBlocks.length; i++) {
        const b = diff.putBlocks[i];
        blocksStore.put(b, [meta.key, b.id]);
      }

      metaStore.put(meta);
      metaStore.put(fallbackPointer);

      tx.oncomplete = () => resolve("ok");
      tx.onerror = () => resolve(isQuotaError(tx.error) ? "quota" : "error");
      tx.onabort = () => resolve(isQuotaError(tx.error) ? "quota" : "error");
    } catch (err) {
      resolve(isQuotaError(err) ? "quota" : "error");
    }
  });
}

async function evictOldestSnapshot(db: IDBDatabase, protectKeys: Set<string>): Promise<boolean> {
  const all = await new Promise<StoredMetaRecord[]>((resolve) => {
    try {
      const tx = db.transaction(META_STORE, "readonly");
      const req = tx.objectStore(META_STORE).getAll();
      req.onsuccess = () => resolve((req.result as StoredMetaRecord[] | undefined) ?? []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
  const candidates = all
    .filter((rec): rec is VaultSnapshotMeta => !isPointer(rec) && !protectKeys.has(rec.key))
    .sort((a, b) => (a.savedAt ?? 0) - (b.savedAt ?? 0));
  if (candidates.length === 0) return false;
  const victim = candidates[0]!;
  const keysToDelete = new Set<string>([victim.key]);
  for (const rec of all) {
    if (isPointer(rec) && rec.pointerKey === victim.key && !protectKeys.has(rec.key)) {
      keysToDelete.add(rec.key);
    }
  }
  persistedByScope.delete(victim.key);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([META_STORE, NODES_STORE, BLOCKS_STORE], "readwrite");
      const metaStore = tx.objectStore(META_STORE);
      const nodesStore = tx.objectStore(NODES_STORE);
      const blocksStore = tx.objectStore(BLOCKS_STORE);
      for (const k of keysToDelete) metaStore.delete(k);
      deleteRangeForScope(nodesStore, victim.key);
      deleteRangeForScope(blocksStore, victim.key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function writeVaultSnapshot(
  snap: Omit<VaultSnapshot, "key" | "savedAt" | "approxBytes">,
  userScope?: string,
): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  const savedAt = Date.now();
  const specificKey = snapshotKeyFor(snap.url, snap.workspaceId, userScope);
  const approxBytes = estimateSnapshotBytes(snap);
  const meta: VaultSnapshotMeta = {
    key: specificKey,
    url: snap.url,
    workspaceId: snap.workspaceId,
    version: snap.version,
    workspace: snap.workspace,
    serverWorkspaces: snap.serverWorkspaces,
    models: snap.models,
    formsByModelId: snap.formsByModelId,
    seq: snap.seq,
    metaSig: snap.metaSig,
    attachmentNodeIds: snap.attachmentNodeIds,
    savedAt,
    approxBytes,
    nodeCount: snap.nodes.length,
    blockCount: snap.blocks.length,
  };
  const fallbackKey = snapshotKeyFor(snap.url, undefined, userScope);
  const fallbackPointer: VaultSnapshotPointer = {
    key: fallbackKey,
    pointerKey: specificKey,
    savedAt,
  };

  const prevScope = persistedByScope.get(specificKey);
  const diff = diffSnapshotEntities(
    prevScope?.nodes ?? null,
    snap.nodes,
    prevScope?.blocks ?? null,
    snap.blocks,
  );
  const isFullReplace = !prevScope;
  const protectKeys = new Set([specificKey, fallbackKey]);

  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await putNormalizedSnapshot(db, meta, fallbackPointer, diff, isFullReplace);
    if (res === "ok") {
      recordScopePersistedIndex(specificKey, snap.nodes, snap.blocks);
      return;
    }
    if (res !== "quota") return;
    const evicted = await evictOldestSnapshot(db, protectKeys);
    if (!evicted) return;
  }
}

/**
 * Incrementally patches ONLY the 1..k changed/deleted nodes in IndexedDB (`O(k)`) for
 * SSE deltas and confirmed body saves without rewriting the full workspace snapshot.
 */
export async function patchVaultSnapshotNodes(
  origin: string,
  user: string | undefined,
  wsId: number,
  changedNodes: readonly TrackrNode[],
  deletedIds: readonly number[] = [],
  seq?: number,
): Promise<{ patched: number; deleted: number }> {
  if (changedNodes.length === 0 && deletedIds.length === 0) {
    if (typeof seq === "number" && seq > 0) {
      await updateVaultSnapshotSeq(origin, user, wsId, seq);
    }
    return { patched: 0, deleted: 0 };
  }
  const scopeKey = snapshotKeyFor(origin, wsId, user);
  const prevScope = persistedByScope.get(scopeKey);
  const toPut: TrackrNode[] = [];
  for (let i = 0; i < changedNodes.length; i++) {
    const n = changedNodes[i];
    const prevFp = prevScope?.nodes.get(n.id);
    if (!prevFp || !nodeMatchesFingerprint(n, prevFp)) {
      toPut.push(n);
    }
  }
  if (toPut.length === 0 && deletedIds.length === 0) {
    return { patched: 0, deleted: 0 };
  }

  const db = await openCacheDb();
  if (!db) return { patched: 0, deleted: 0 };

  const ok = await new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction([META_STORE, NODES_STORE], "readwrite");
      const metaStore = tx.objectStore(META_STORE);
      const nodesStore = tx.objectStore(NODES_STORE);
      const metaReq = metaStore.get(scopeKey);
      metaReq.onsuccess = () => {
        const rec = metaReq.result as StoredMetaRecord | undefined;
        // Only patch if a base snapshot already exists for this scope; otherwise wait for full bootstrap write.
        if (!rec || isPointer(rec)) return;
        for (let i = 0; i < toPut.length; i++) {
          const n = toPut[i];
          nodesStore.put(n, [scopeKey, n.id]);
        }
        for (let i = 0; i < deletedIds.length; i++) {
          nodesStore.delete([scopeKey, deletedIds[i]]);
        }
        let nextCount = rec.nodeCount;
        if (prevScope) {
          for (let i = 0; i < toPut.length; i++) {
            if (!prevScope.nodes.has(toPut[i].id)) nextCount += 1;
          }
          for (let i = 0; i < deletedIds.length; i++) {
            if (prevScope.nodes.has(deletedIds[i])) nextCount = Math.max(0, nextCount - 1);
          }
        }
        const nextSeq =
          typeof seq === "number" && seq > (rec.seq ?? 0) ? seq : rec.seq;
        metaStore.put({ ...rec, nodeCount: nextCount, seq: nextSeq, savedAt: Date.now() });
      };
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });

  if (ok && prevScope) {
    for (let i = 0; i < toPut.length; i++) {
      prevScope.nodes.set(toPut[i].id, fingerprintNode(toPut[i]));
    }
    for (let i = 0; i < deletedIds.length; i++) {
      prevScope.nodes.delete(deletedIds[i]);
    }
  }
  return ok ? { patched: toPut.length, deleted: deletedIds.length } : { patched: 0, deleted: 0 };
}

/**
 * Incrementally patches ONLY the changed/deleted blocks in IndexedDB (`O(k)`) for SSE block deltas.
 */
export async function patchVaultSnapshotBlocks(
  origin: string,
  user: string | undefined,
  wsId: number,
  changedBlocks: readonly PageBlock[],
  deletedBlockIds: readonly number[] = [],
  seq?: number,
): Promise<{ patched: number; deleted: number }> {
  if (changedBlocks.length === 0 && deletedBlockIds.length === 0) {
    if (typeof seq === "number" && seq > 0) {
      await updateVaultSnapshotSeq(origin, user, wsId, seq);
    }
    return { patched: 0, deleted: 0 };
  }
  const scopeKey = snapshotKeyFor(origin, wsId, user);
  const prevScope = persistedByScope.get(scopeKey);
  const toPut: PageBlock[] = [];
  for (let i = 0; i < changedBlocks.length; i++) {
    const b = changedBlocks[i];
    const prevFp = prevScope?.blocks.get(b.id);
    if (!prevFp || !blockMatchesFingerprint(b, prevFp)) {
      toPut.push(b);
    }
  }
  if (toPut.length === 0 && deletedBlockIds.length === 0) {
    return { patched: 0, deleted: 0 };
  }

  const db = await openCacheDb();
  if (!db) return { patched: 0, deleted: 0 };

  const ok = await new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction([META_STORE, BLOCKS_STORE], "readwrite");
      const metaStore = tx.objectStore(META_STORE);
      const blocksStore = tx.objectStore(BLOCKS_STORE);
      const metaReq = metaStore.get(scopeKey);
      metaReq.onsuccess = () => {
        const rec = metaReq.result as StoredMetaRecord | undefined;
        if (!rec || isPointer(rec)) return;
        for (let i = 0; i < toPut.length; i++) {
          const b = toPut[i];
          blocksStore.put(b, [scopeKey, b.id]);
        }
        for (let i = 0; i < deletedBlockIds.length; i++) {
          blocksStore.delete([scopeKey, deletedBlockIds[i]]);
        }
        const nextSeq =
          typeof seq === "number" && seq > (rec.seq ?? 0) ? seq : rec.seq;
        metaStore.put({ ...rec, seq: nextSeq, savedAt: Date.now() });
      };
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });

  if (ok && prevScope) {
    for (let i = 0; i < toPut.length; i++) {
      prevScope.blocks.set(toPut[i].id, fingerprintBlock(toPut[i]));
    }
    for (let i = 0; i < deletedBlockIds.length; i++) {
      prevScope.blocks.delete(deletedBlockIds[i]);
    }
  }
  return ok ? { patched: toPut.length, deleted: deletedBlockIds.length } : { patched: 0, deleted: 0 };
}

/**
 * Atomically patches changed/deleted nodes, changed/deleted blocks, and `meta.seq` in
 * ONE IndexedDB readwrite transaction so `meta.seq` can never advance ahead of missing
 * blocks or nodes if the tab reloads or closes mid-sync.
 */
export async function patchVaultSnapshotDelta(
  origin: string,
  user: string | undefined,
  wsId: number,
  delta: {
    changedNodes?: readonly TrackrNode[];
    deletedNodeIds?: readonly number[];
    changedBlocks?: readonly PageBlock[];
    deletedBlockIds?: readonly number[];
    seq?: number;
  },
): Promise<boolean> {
  const changedNodes = delta.changedNodes ?? [];
  const deletedNodeIds = delta.deletedNodeIds ?? [];
  const changedBlocks = delta.changedBlocks ?? [];
  const deletedBlockIds = delta.deletedBlockIds ?? [];
  const seq = delta.seq;

  if (
    changedNodes.length === 0 &&
    deletedNodeIds.length === 0 &&
    changedBlocks.length === 0 &&
    deletedBlockIds.length === 0
  ) {
    if (typeof seq === "number" && seq > 0) {
      return updateVaultSnapshotSeq(origin, user, wsId, seq);
    }
    return true;
  }

  const scopeKey = snapshotKeyFor(origin, wsId, user);
  const prevScope = persistedByScope.get(scopeKey);
  const nodesToPut: TrackrNode[] = [];
  for (let i = 0; i < changedNodes.length; i++) {
    const n = changedNodes[i];
    const prevFp = prevScope?.nodes.get(n.id);
    if (!prevFp || !nodeMatchesFingerprint(n, prevFp)) nodesToPut.push(n);
  }
  const blocksToPut: PageBlock[] = [];
  for (let i = 0; i < changedBlocks.length; i++) {
    const b = changedBlocks[i];
    const prevFp = prevScope?.blocks.get(b.id);
    if (!prevFp || !blockMatchesFingerprint(b, prevFp)) blocksToPut.push(b);
  }

  const db = await openCacheDb();
  if (!db) return false;

  const ok = await new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction([META_STORE, NODES_STORE, BLOCKS_STORE], "readwrite");
      const metaStore = tx.objectStore(META_STORE);
      const nodesStore = tx.objectStore(NODES_STORE);
      const blocksStore = tx.objectStore(BLOCKS_STORE);
      const metaReq = metaStore.get(scopeKey);
      metaReq.onsuccess = () => {
        const rec = metaReq.result as StoredMetaRecord | undefined;
        if (!rec || isPointer(rec)) return;
        for (let i = 0; i < nodesToPut.length; i++) {
          nodesStore.put(nodesToPut[i], [scopeKey, nodesToPut[i].id]);
        }
        for (let i = 0; i < deletedNodeIds.length; i++) {
          nodesStore.delete([scopeKey, deletedNodeIds[i]]);
        }
        for (let i = 0; i < blocksToPut.length; i++) {
          blocksStore.put(blocksToPut[i], [scopeKey, blocksToPut[i].id]);
        }
        for (let i = 0; i < deletedBlockIds.length; i++) {
          blocksStore.delete([scopeKey, deletedBlockIds[i]]);
        }
        let nextNodeCount = rec.nodeCount;
        let nextBlockCount = rec.blockCount;
        if (prevScope) {
          for (let i = 0; i < nodesToPut.length; i++) {
            if (!prevScope.nodes.has(nodesToPut[i].id)) nextNodeCount += 1;
          }
          for (let i = 0; i < deletedNodeIds.length; i++) {
            if (prevScope.nodes.has(deletedNodeIds[i])) nextNodeCount = Math.max(0, nextNodeCount - 1);
          }
          for (let i = 0; i < blocksToPut.length; i++) {
            if (!prevScope.blocks.has(blocksToPut[i].id)) nextBlockCount += 1;
          }
          for (let i = 0; i < deletedBlockIds.length; i++) {
            if (prevScope.blocks.has(deletedBlockIds[i])) nextBlockCount = Math.max(0, nextBlockCount - 1);
          }
        }
        const nextSeq = typeof seq === "number" && seq > (rec.seq ?? 0) ? seq : rec.seq;
        metaStore.put({
          ...rec,
          nodeCount: nextNodeCount,
          blockCount: nextBlockCount,
          seq: nextSeq,
          savedAt: Date.now(),
        });
      };
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });

  if (ok && prevScope) {
    for (let i = 0; i < nodesToPut.length; i++) {
      prevScope.nodes.set(nodesToPut[i].id, fingerprintNode(nodesToPut[i]));
    }
    for (let i = 0; i < deletedNodeIds.length; i++) {
      prevScope.nodes.delete(deletedNodeIds[i]);
    }
    for (let i = 0; i < blocksToPut.length; i++) {
      prevScope.blocks.set(blocksToPut[i].id, fingerprintBlock(blocksToPut[i]));
    }
    for (let i = 0; i < deletedBlockIds.length; i++) {
      prevScope.blocks.delete(deletedBlockIds[i]);
    }
  }
  return ok;
}

/** Advances the persisted `meta.seq` cursor on an existing IndexedDB snapshot without rewriting entities. */
export async function updateVaultSnapshotSeq(
  origin: string,
  user: string | undefined,
  wsId: number,
  seq: number,
): Promise<boolean> {
  if (!Number.isFinite(seq) || seq <= 0) return false;
  const db = await openCacheDb();
  if (!db) return false;
  const scopeKey = snapshotKeyFor(origin, wsId, user);
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(META_STORE, "readwrite");
      const metaStore = tx.objectStore(META_STORE);
      const req = metaStore.get(scopeKey);
      req.onsuccess = () => {
        const rec = req.result as StoredMetaRecord | undefined;
        if (!rec || isPointer(rec)) return;
        if (typeof rec.seq === "number" && rec.seq >= seq) return;
        metaStore.put({ ...rec, seq, savedAt: Date.now() });
      };
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export interface VaultSnapshotSummary {
  key: string;
  url: string;
  workspaceId: number;
  title: string;
  nodeCount: number;
  savedAt: number;
  approxBytes: number;
}

/** Lists all cached vault snapshots from lightweight `snapshot_meta` without loading node bodies. */
export async function listVaultSnapshots(): Promise<VaultSnapshotSummary[]> {
  const db = await openCacheDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(META_STORE, "readonly");
      const req = tx.objectStore(META_STORE).getAll();
      req.onsuccess = () => {
        const rows = (req.result as StoredMetaRecord[] | undefined) ?? [];
        const out: VaultSnapshotSummary[] = [];
        for (const rec of rows) {
          if (isPointer(rec)) continue;
          out.push({
            key: rec.key,
            url: rec.url,
            workspaceId: rec.workspaceId,
            title: rec.workspace?.name || rec.url,
            nodeCount: rec.nodeCount ?? 0,
            savedAt: rec.savedAt ?? 0,
            approxBytes: typeof rec.approxBytes === "number" ? rec.approxBytes : 0,
          });
        }
        out.sort((a, b) => b.savedAt - a.savedAt);
        resolve(out);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function deleteSnapshotsMatching(match: (key: string) => boolean): Promise<void> {
  for (const k of Array.from(persistedByScope.keys())) {
    if (match(k)) persistedByScope.delete(k);
  }
  const db = await openCacheDb();
  if (!db) return;
  const stores = [META_STORE, NODES_STORE, BLOCKS_STORE, LEGACY_STORE_NAME].filter((s) =>
    db.objectStoreNames.contains(s),
  );
  if (stores.length === 0) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(stores, "readwrite");
      const metaStore = db.objectStoreNames.contains(META_STORE) ? tx.objectStore(META_STORE) : null;
      const nodesStore = db.objectStoreNames.contains(NODES_STORE) ? tx.objectStore(NODES_STORE) : null;
      const blocksStore = db.objectStoreNames.contains(BLOCKS_STORE) ? tx.objectStore(BLOCKS_STORE) : null;
      const legacyStore = db.objectStoreNames.contains(LEGACY_STORE_NAME)
        ? tx.objectStore(LEGACY_STORE_NAME)
        : null;

      if (metaStore) {
        const req = metaStore.getAllKeys();
        req.onsuccess = () => {
          const keys = (req.result as string[] | undefined) ?? [];
          for (const k of keys) {
            if (match(k)) {
              metaStore.delete(k);
              if (nodesStore) deleteRangeForScope(nodesStore, k);
              if (blocksStore) deleteRangeForScope(blocksStore, k);
            }
          }
        };
      }
      if (legacyStore) {
        const req = legacyStore.getAllKeys();
        req.onsuccess = () => {
          const keys = (req.result as string[] | undefined) ?? [];
          for (const k of keys) {
            if (match(k)) legacyStore.delete(k);
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Removes all cached snapshots and pointers for a vault URL. */
export async function deleteVaultSnapshotsForUrl(url: string): Promise<void> {
  const norm = url.trim().replace(/\/+$/, "");
  await deleteSnapshotsMatching((k) => k === `${norm}::default` || k.startsWith(`${norm}::`));
}

/** Removes all cached snapshots and pointers whose URL belongs to `origin`. */
export async function deleteVaultSnapshotsForOrigin(origin: string): Promise<void> {
  const norm = origin.trim().replace(/\/+$/, "");
  if (!norm) return;
  await deleteSnapshotsMatching((k) => k.startsWith(`${norm}::`) || k.startsWith(`${norm}/`));
}

/** Clears every cached vault snapshot from IndexedDB. */
export async function clearAllVaultSnapshots(): Promise<void> {
  persistedByScope.clear();
  const db = await openCacheDb();
  if (!db) return;
  const stores = [META_STORE, NODES_STORE, BLOCKS_STORE, LEGACY_STORE_NAME].filter((s) =>
    db.objectStoreNames.contains(s),
  );
  if (stores.length === 0) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(stores, "readwrite");
      for (const s of stores) tx.objectStore(s).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Purges the Service Worker DATA_CACHE (both via SW message and direct CacheStorage deletion). */
export async function purgeServiceWorkerDataCache(): Promise<void> {
  if (typeof caches !== "undefined") {
    try {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith("trackr-data-")).map((k) => caches.delete(k).catch(() => false)),
      );
    } catch {
      // ignore CacheStorage errors
    }
  }
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const sw = navigator.serviceWorker.controller ?? (await navigator.serviceWorker.getRegistration())?.active;
      if (sw) {
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, 400);
          if (typeof MessageChannel !== "undefined") {
            const mc = new MessageChannel();
            mc.port1.onmessage = () => {
              window.clearTimeout(timer);
              resolve();
            };
            sw.postMessage({ type: "CLEAR_DATA_CACHE" }, [mc.port2]);
          } else {
            sw.postMessage({ type: "CLEAR_DATA_CACHE" });
            window.clearTimeout(timer);
            resolve();
          }
        });
      }
    } catch {
      // ignore SW messaging errors
    }
  }
}

/** Purges both IndexedDB vault snapshots and the Service Worker DATA_CACHE (used on sign-out and 401). */
export async function purgeAuthCaches(): Promise<void> {
  activeSnapshotUserScope = "";
  userScopeByOrigin.clear();
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem("trackr.lastSession.v1");
    }
  } catch {
    // ignore storage errors
  }
  await Promise.all([clearAllVaultSnapshots(), purgeServiceWorkerDataCache()]);
}
