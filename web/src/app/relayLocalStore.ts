// IndexedDB-backed local-first Trackr Vault Store for Direct-to-Relay E2EE Sync.
//
// Runs directly inside any browser PWA or Capacitor mobile app with ZERO desktop
// server required. Stores the exact same 7 synced relational tables as SQLite
// (`workspaces`, `nodes`, `models`, `node_models`, `node_props`, `container_blocks`,
// `attachments`), tracks outgoing `pendingChanges` in `replica.dyn`'s wire format,
// assigns disjoint IDs in `deviceId * 2^40` spans, and syncs bidirectionally
// with `DirectRelayClient` using WebCrypto AES-256-GCM (`relayCrypto.ts`).

import type { Attachment, Model, PageBlock, PropValue, TrackrNode, Workspace } from "../api";
import { merge3 } from "../conflicts";
import {
  bytesToHex,
  fromStoredVaultKeys,
  toStoredVaultKeys,
  vaultKeysFromMasterHex,
  type StoredWebVaultKeys,
  type WebVaultKeys,
} from "./relayCrypto";
import { registerLocalRelayVaultDeleter } from "./localVaults";
import { DirectRelayClient } from "./relayDirectClient";

import {
  blobStoreKey,
  cacheRelayBlobObjectUrl,
  clearRelayBlobObjectUrls,
  getCachedRelayBlobObjectUrl,
  isRelayBlobResolving,
  markRelayBlobResolving,
  MAX_RELAY_OBJECT_URLS,
  parseRelayBlobUrl,
  peekRelayBlobObjectUrl,
  registerRelayBlobHydrator,
  RELAY_BLOB_SCHEME,
  relayBlobUrl,
  uncacheRelayBlobObjectUrl,
  unmarkRelayBlobResolving,
} from "./relayBlobCache";

export {
  cacheRelayBlobObjectUrl,
  clearRelayBlobObjectUrls,
  MAX_RELAY_OBJECT_URLS,
  parseRelayBlobUrl,
  peekRelayBlobObjectUrl,
  RELAY_BLOB_SCHEME,
  relayBlobUrl,
  uncacheRelayBlobObjectUrl,
};

export const DEVICE_SPAN = 1099511627776; // 2^40 — matches core/replica.dyn DeviceSpan

const IDB_NAME = "trackr-relay-local-v1";
const IDB_VERSION = 4;
const IDB_STORE = "vaults"; // Legacy v1-v3 monolithic store (auto-migrated to normalized stores on v4 open)
const IDB_META_STORE = "relay_meta";
const IDB_NODES_STORE = "relay_nodes";
const IDB_BLOCKS_STORE = "relay_blocks";
const IDB_NODE_PROPS_STORE = "relay_node_props";
const IDB_MODELS_STORE = "relay_models";
const IDB_EVENTS_STORE = "relay_events";
const IDB_BLOB_STORE = "relay_blobs";
const IDB_KEY_STORE = "relay_keys";
const PROFILES_KEY = "trackr.relayProfiles.v1";
const IDB_REV_PREFIX = "trackr.idbRev.v1.";
export const MAX_RELAY_BLOB_CACHE_BYTES = 32 * 1024 * 1024; // 32 MB in-memory LRU cap

interface RelayVaultMetaRecord {
  profile: RelayProfile;
  pulledSeq: number;
  lastOk: number;
  lastError: string;
  eventSeq: number;
  nextSeq: number;
  nextIdCounter: number;
  workspaces: Record<string, RawWorkspaceRow>;
  node_models: Record<string, RawNodeModelRow>;
  attachments: Record<string, RawAttachmentRow>;
  pendingChanges: PendingChange[];
  pendingBlobHashes: string[];
  lastDeviceBatchSeq?: Record<string, number>;
  rev?: number;
}

export interface RelayDirtySet {
  dirtyNodeIds: Set<string>;
  deletedNodeIds: Set<string>;
  dirtyBlockIds: Set<string>;
  deletedBlockIds: Set<string>;
  dirtyPropKeys: Set<string>;
  deletedPropKeys: Set<string>;
  dirtyModelIds: Set<string>;
  deletedModelIds: Set<string>;
  metaDirty: boolean;
}

export interface RelayWriteDiff {
  putNodes: Array<[string, RawNodeRow]>;
  delNodes: string[];
  putBlocks: Array<[string, RawBlockRow]>;
  delBlocks: string[];
  putProps: Array<[string, RawNodePropRow]>;
  delProps: string[];
  putModels: Array<[string, RawModelRow]>;
  delModels: string[];
  isFullWrite: boolean;
}

interface PersistedRelayEntities {
  nodes: Map<string, RawNodeRow>;
  blocks: Map<string, RawBlockRow>;
  props: Map<string, RawNodePropRow>;
  models: Map<string, RawModelRow>;
}

export type RawWorkspaceRow = {
  id: number;
  slug: string;
  name: string;
  settings_dcf: string;
  created_at: string;
};

export type RawNodeRow = {
  id: number;
  workspace_id: number;
  parent_id: number | null;
  kind: string;
  title: string;
  body_md: string;
  view_mode: string;
  updated_at: string;
};

export type RawModelRow = {
  id: number;
  workspace_id: number;
  scope_node_id: number | null;
  name: string;
  schema_dcf: string;
  version: number;
  updated_at: string;
};

export type RawNodeModelRow = {
  node_id: number;
  model_id: number;
};

export type RawNodePropRow = {
  node_id: number;
  workspace_id: number;
  key: string;
  val_type: string;
  val_text: string;
  val_num: number | null;
  val_bool: number | null;
  val_dcf: string;
};

export type RawBlockRow = {
  id: number;
  workspace_id: number;
  container_id: number;
  kind: string;
  config_dcf: string;
  x: number;
  y: number;
  w: number;
  h: number;
  trashed: string;
  trash_before: string;
  trash_after: string;
};

export type RawAttachmentRow = {
  id: number;
  workspace_id: number;
  node_id: number | null;
  hash: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
};

export interface PendingChange {
  tbl: string;
  pk: (number | string)[];
  seq: number;
  at: number;
  row: Record<string, unknown> | null;
  base: Record<string, unknown> | null;
  new: boolean;
}

export interface RelayProfile {
  vaultUid: string;
  name: string;
  relayUrl: string;
  token: string;
  deviceId: number;
  saltHex: string;
  keyCheckHex: string;
  masterKeyHex: string;
}

export interface LocalRelayVaultState {
  profile: RelayProfile;
  pulledSeq: number;
  lastOk: number;
  lastError: string;
  eventSeq: number;
  nextSeq: number;
  nextIdCounter: number;
  workspaces: Record<string, RawWorkspaceRow>;
  nodes: Record<string, RawNodeRow>;
  models: Record<string, RawModelRow>;
  node_models: Record<string, RawNodeModelRow>;
  node_props: Record<string, RawNodePropRow>;
  container_blocks: Record<string, RawBlockRow>;
  attachments: Record<string, RawAttachmentRow>;
  pendingChanges: PendingChange[];
  pendingBlobHashes: string[];
  blobs: Record<string, Uint8Array>;
  lastDeviceBatchSeq?: Record<string, number>;
  /** Monotonic IndexedDB write revision for cross-tab cache invalidation. */
  rev?: number;
}

const memFallback = new Map<string, LocalRelayVaultState>();
const memKeyFallback = new Map<string, StoredWebVaultKeys>();
const syncPromises = new Map<string, Promise<void>>();
const dirtyTrackers = new Map<string, RelayDirtySet>();
const persistedRelayEntities = new Map<string, PersistedRelayEntities>();

function getOrCreateDirtySet(vaultUid: string): RelayDirtySet {
  let set = dirtyTrackers.get(vaultUid);
  if (!set) {
    set = {
      dirtyNodeIds: new Set(),
      deletedNodeIds: new Set(),
      dirtyBlockIds: new Set(),
      deletedBlockIds: new Set(),
      dirtyPropKeys: new Set(),
      deletedPropKeys: new Set(),
      dirtyModelIds: new Set(),
      deletedModelIds: new Set(),
      metaDirty: false,
    };
    dirtyTrackers.set(vaultUid, set);
  }
  return set;
}

/** Returns the current dirty-entity tracker for `vaultUid` (if any mutations are pending). */
export function getRelayDirtySet(vaultUid: string): RelayDirtySet | undefined {
  return dirtyTrackers.get(vaultUid);
}

/** Records an entity mutation in the per-vault dirty tracker for O(k) incremental IDB writes. */
export function markRelayEntityMutation(
  vaultUid: string,
  tbl: string,
  rowKey: string,
  deleted: boolean,
): void {
  const dirty = getOrCreateDirtySet(vaultUid);
  dirty.metaDirty = true;
  if (tbl === "nodes") {
    if (deleted) {
      dirty.dirtyNodeIds.delete(rowKey);
      dirty.deletedNodeIds.add(rowKey);
    } else {
      dirty.deletedNodeIds.delete(rowKey);
      dirty.dirtyNodeIds.add(rowKey);
    }
  } else if (tbl === "container_blocks") {
    if (deleted) {
      dirty.dirtyBlockIds.delete(rowKey);
      dirty.deletedBlockIds.add(rowKey);
    } else {
      dirty.deletedBlockIds.delete(rowKey);
      dirty.dirtyBlockIds.add(rowKey);
    }
  } else if (tbl === "node_props") {
    if (deleted) {
      dirty.dirtyPropKeys.delete(rowKey);
      dirty.deletedPropKeys.add(rowKey);
    } else {
      dirty.deletedPropKeys.delete(rowKey);
      dirty.dirtyPropKeys.add(rowKey);
    }
  } else if (tbl === "models") {
    if (deleted) {
      dirty.dirtyModelIds.delete(rowKey);
      dirty.deletedModelIds.add(rowKey);
    } else {
      dirty.deletedModelIds.delete(rowKey);
      dirty.dirtyModelIds.add(rowKey);
    }
  }
}

function sameNodeRow(a: RawNodeRow, b: RawNodeRow): boolean {
  return (
    a.id === b.id &&
    a.workspace_id === b.workspace_id &&
    a.parent_id === b.parent_id &&
    a.kind === b.kind &&
    a.title === b.title &&
    a.body_md === b.body_md &&
    a.view_mode === b.view_mode &&
    a.updated_at === b.updated_at
  );
}

function sameBlockRow(a: RawBlockRow, b: RawBlockRow): boolean {
  return (
    a.id === b.id &&
    a.workspace_id === b.workspace_id &&
    a.container_id === b.container_id &&
    a.kind === b.kind &&
    a.config_dcf === b.config_dcf &&
    a.x === b.x &&
    a.y === b.y &&
    a.w === b.w &&
    a.h === b.h &&
    a.trashed === b.trashed &&
    a.trash_before === b.trash_before &&
    a.trash_after === b.trash_after
  );
}

function samePropRow(a: RawNodePropRow, b: RawNodePropRow): boolean {
  return (
    a.node_id === b.node_id &&
    a.workspace_id === b.workspace_id &&
    a.key === b.key &&
    a.val_type === b.val_type &&
    a.val_text === b.val_text &&
    a.val_num === b.val_num &&
    a.val_bool === b.val_bool &&
    a.val_dcf === b.val_dcf
  );
}

function sameModelRow(a: RawModelRow, b: RawModelRow): boolean {
  return (
    a.id === b.id &&
    a.workspace_id === b.workspace_id &&
    a.scope_node_id === b.scope_node_id &&
    a.name === b.name &&
    a.schema_dcf === b.schema_dcf &&
    a.version === b.version &&
    a.updated_at === b.updated_at
  );
}

function snapshotRelayEntities(state: LocalRelayVaultState): PersistedRelayEntities {
  const nodes = new Map<string, RawNodeRow>();
  for (const [k, v] of Object.entries(state.nodes)) nodes.set(k, { ...v });
  const blocks = new Map<string, RawBlockRow>();
  for (const [k, v] of Object.entries(state.container_blocks)) blocks.set(k, { ...v });
  const props = new Map<string, RawNodePropRow>();
  for (const [k, v] of Object.entries(state.node_props)) props.set(k, { ...v });
  const models = new Map<string, RawModelRow>();
  for (const [k, v] of Object.entries(state.models)) models.set(k, { ...v });
  return { nodes, blocks, props, models };
}

function applyDiffToPersistedEntities(
  vaultUid: string,
  state: LocalRelayVaultState,
  diff: RelayWriteDiff,
): void {
  const existing = persistedRelayEntities.get(vaultUid);
  if (!existing || diff.isFullWrite) {
    persistedRelayEntities.set(vaultUid, snapshotRelayEntities(state));
  } else {
    for (const [k, v] of diff.putNodes) existing.nodes.set(k, { ...v });
    for (const k of diff.delNodes) existing.nodes.delete(k);
    for (const [k, v] of diff.putBlocks) existing.blocks.set(k, { ...v });
    for (const k of diff.delBlocks) existing.blocks.delete(k);
    for (const [k, v] of diff.putProps) existing.props.set(k, { ...v });
    for (const k of diff.delProps) existing.props.delete(k);
    for (const [k, v] of diff.putModels) existing.models.set(k, { ...v });
    for (const k of diff.delModels) existing.models.delete(k);
  }
  dirtyTrackers.delete(vaultUid);
}

/**
 * Computes the minimal O(k) entity diff to persist to normalized IndexedDB stores
 * relative to the last persisted state for `vaultUid`.
 */
export function computeRelayWriteDiff(
  vaultUid: string,
  state: LocalRelayVaultState,
): RelayWriteDiff {
  const prev = persistedRelayEntities.get(vaultUid);
  if (!prev) {
    return {
      putNodes: Object.entries(state.nodes),
      delNodes: [],
      putBlocks: Object.entries(state.container_blocks),
      delBlocks: [],
      putProps: Object.entries(state.node_props),
      delProps: [],
      putModels: Object.entries(state.models),
      delModels: [],
      isFullWrite: true,
    };
  }

  const putNodes: Array<[string, RawNodeRow]> = [];
  const delNodes: string[] = [];
  for (const [k, row] of Object.entries(state.nodes)) {
    const old = prev.nodes.get(k);
    if (!old || !sameNodeRow(old, row)) putNodes.push([k, row]);
  }
  for (const k of prev.nodes.keys()) {
    if (!(k in state.nodes)) delNodes.push(k);
  }

  const putBlocks: Array<[string, RawBlockRow]> = [];
  const delBlocks: string[] = [];
  for (const [k, row] of Object.entries(state.container_blocks)) {
    const old = prev.blocks.get(k);
    if (!old || !sameBlockRow(old, row)) putBlocks.push([k, row]);
  }
  for (const k of prev.blocks.keys()) {
    if (!(k in state.container_blocks)) delBlocks.push(k);
  }

  const putProps: Array<[string, RawNodePropRow]> = [];
  const delProps: string[] = [];
  for (const [k, row] of Object.entries(state.node_props)) {
    const old = prev.props.get(k);
    if (!old || !samePropRow(old, row)) putProps.push([k, row]);
  }
  for (const k of prev.props.keys()) {
    if (!(k in state.node_props)) delProps.push(k);
  }

  const putModels: Array<[string, RawModelRow]> = [];
  const delModels: string[] = [];
  for (const [k, row] of Object.entries(state.models)) {
    const old = prev.models.get(k);
    if (!old || !sameModelRow(old, row)) putModels.push([k, row]);
  }
  for (const k of prev.models.keys()) {
    if (!(k in state.models)) delModels.push(k);
  }

  return {
    putNodes,
    delNodes,
    putBlocks,
    delBlocks,
    putProps,
    delProps,
    putModels,
    delModels,
    isFullWrite: false,
  };
}

function toRelayMetaRecord(state: LocalRelayVaultState): RelayVaultMetaRecord {
  return {
    profile: state.profile,
    pulledSeq: state.pulledSeq,
    lastOk: state.lastOk,
    lastError: state.lastError,
    eventSeq: state.eventSeq,
    nextSeq: state.nextSeq,
    nextIdCounter: state.nextIdCounter,
    workspaces: state.workspaces,
    node_models: state.node_models,
    attachments: state.attachments,
    pendingChanges: state.pendingChanges,
    pendingBlobHashes: state.pendingBlobHashes,
    lastDeviceBatchSeq: state.lastDeviceBatchSeq,
    rev: state.rev,
  };
}

function vaultKeyRange(vaultUid: string): IDBKeyRange | undefined {
  if (typeof IDBKeyRange === "undefined") return undefined;
  return IDBKeyRange.bound([vaultUid, ""], [vaultUid, "\uffff"]);
}

function deleteVaultRangeInStore(store: IDBObjectStore, vaultUid: string): void {
  const range = vaultKeyRange(vaultUid);
  if (range) {
    store.delete(range);
    return;
  }
  const req = store.openCursor();
  req.onsuccess = () => {
    const cursor = req.result;
    if (!cursor) return;
    if (Array.isArray(cursor.key) && cursor.key[0] === vaultUid) {
      cursor.delete();
    }
    cursor.continue();
  };
}

function readRecordMapFromStore<T>(store: IDBObjectStore, vaultUid: string): Promise<Record<string, T>> {
  return new Promise((resolve) => {
    const out: Record<string, T> = {};
    try {
      const range = vaultKeyRange(vaultUid);
      const req = range ? store.openCursor(range) : store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(out);
          return;
        }
        const key = cursor.key;
        if (Array.isArray(key) && key[0] === vaultUid && typeof key[1] === "string") {
          out[key[1]] = cursor.value as T;
        }
        cursor.continue();
      };
      req.onerror = () => resolve(out);
    } catch {
      resolve(out);
    }
  });
}

// Bounded in-memory LRU cache for binary blobs (capped at 32 MB) so attachments
// never bloat the monolithic vault state or memFallback.
const blobLru = new Map<string, Uint8Array>();
let blobLruBytes = 0;

function lruPutBlob(key: string, bytes: Uint8Array): void {
  const existing = blobLru.get(key);
  if (existing) {
    blobLruBytes -= existing.byteLength;
    blobLru.delete(key);
  }
  // If a single blob exceeds the entire LRU budget, only cache it when IDB is unavailable.
  if (bytes.byteLength > MAX_RELAY_BLOB_CACHE_BYTES && typeof indexedDB !== "undefined") {
    return;
  }
  blobLru.set(key, bytes);
  blobLruBytes += bytes.byteLength;
  while (blobLruBytes > MAX_RELAY_BLOB_CACHE_BYTES && blobLru.size > 1) {
    const oldest = blobLru.entries().next().value as [string, Uint8Array] | undefined;
    if (!oldest) break;
    blobLru.delete(oldest[0]);
    blobLruBytes -= oldest[1].byteLength;
  }
}

function lruGetBlob(key: string): Uint8Array | undefined {
  const hit = blobLru.get(key);
  if (!hit) return undefined;
  // Refresh LRU recency
  blobLru.delete(key);
  blobLru.set(key, hit);
  return hit;
}

export function clearLocalRelayBlobCache(): void {
  blobLru.clear();
  blobLruBytes = 0;
  clearRelayBlobObjectUrls();
}

/** Resolves a `relay-blob://<vaultUid>/<hash>` URL from IndexedDB into a browser Object URL. */
export async function resolveRelayBlobUrl(
  rawUrl: string,
  mimeType?: string,
): Promise<string | null> {
  const parsed = parseRelayBlobUrl(rawUrl);
  if (!parsed) return null;
  const key = blobStoreKey(parsed.vaultUid, parsed.hash);
  const cached = getCachedRelayBlobObjectUrl(key);
  if (cached) return cached;
  if (isRelayBlobResolving(key)) return null;
  markRelayBlobResolving(key);
  try {
    const bytes = await getLocalRelayBlob(parsed.vaultUid, parsed.hash);
    if (!bytes) return null;
    const alreadyCached = getCachedRelayBlobObjectUrl(key);
    if (alreadyCached) return alreadyCached;
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;
    const blob = new Blob([bytes as BlobPart], { type: mimeType || "application/octet-stream" });
    const objUrl = URL.createObjectURL(blob);
    cacheRelayBlobObjectUrl(parsed.vaultUid, parsed.hash, objUrl, true);
    return objUrl;
  } catch {
    return null;
  } finally {
    unmarkRelayBlobResolving(key);
  }
}

registerRelayBlobHydrator((rawUrl) => {
  void resolveRelayBlobUrl(rawUrl);
});

registerLocalRelayVaultDeleter((vaultUid) => {
  void deleteLocalRelayVaultData(vaultUid);
});

/** Pre-warms browser Object URLs for attachments in a local/relay vault state. */
export async function hydrateRelayBlobUrls(state: LocalRelayVaultState): Promise<void> {
  const atts = Object.values(state.attachments).slice(0, MAX_RELAY_OBJECT_URLS);
  if (atts.length === 0) return;
  await Promise.all(
    atts.map((a) =>
      resolveRelayBlobUrl(relayBlobUrl(state.profile.vaultUid, a.hash), a.mime_type),
    ),
  );
}

export function getIdbRevStorageKey(vaultUid: string): string {
  return `${IDB_REV_PREFIX}${vaultUid}`;
}

export function getStoredRelayStateRev(vaultUid: string): number {
  try {
    if (typeof localStorage === "undefined") return 0;
    const raw = localStorage.getItem(getIdbRevStorageKey(vaultUid));
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function setStoredRelayStateRev(vaultUid: string, rev: number): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(getIdbRevStorageKey(vaultUid), String(rev));
  } catch {
    // ignore storage errors
  }
}

export { isRelayVaultUrl } from "./localVaults";

export function vaultUidFromRelayUrl(url: string): string {
  return url.trim().replace(/^relay:\/\//i, "").replace(/\/+$/, "");
}

export function loadRelayProfiles(): RelayProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RelayProfile[]) : [];
  } catch {
    return [];
  }
}

export function saveRelayProfile(profile: RelayProfile): void {
  const list = loadRelayProfiles().filter((p) => p.vaultUid !== profile.vaultUid);
  list.unshift(profile);
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

export function removeRelayProfile(vaultUid: string): void {
  const list = loadRelayProfiles().filter((p) => p.vaultUid !== vaultUid);
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
  void deleteLocalRelayVaultData(vaultUid);
}

let cachedRelayDbPromise: Promise<IDBDatabase | null> | null = null;

function openRelayIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (cachedRelayDbPromise) return cachedRelayDbPromise;
  cachedRelayDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_META_STORE)) {
          db.createObjectStore(IDB_META_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_NODES_STORE)) {
          db.createObjectStore(IDB_NODES_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_BLOCKS_STORE)) {
          db.createObjectStore(IDB_BLOCKS_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_NODE_PROPS_STORE)) {
          db.createObjectStore(IDB_NODE_PROPS_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_MODELS_STORE)) {
          db.createObjectStore(IDB_MODELS_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_EVENTS_STORE)) {
          db.createObjectStore(IDB_EVENTS_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_BLOB_STORE)) {
          db.createObjectStore(IDB_BLOB_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_KEY_STORE)) {
          db.createObjectStore(IDB_KEY_STORE);
        }
        // Automatically migrate v1-v3 monolithic vault records out of `vaults` into per-entity stores
        // and split any legacy inline `state.blobs` into `relay_blobs`.
        const tx = req.transaction;
        if (tx && db.objectStoreNames.contains(IDB_STORE)) {
          const vaultStore = tx.objectStore(IDB_STORE);
          const metaStore = tx.objectStore(IDB_META_STORE);
          const nodesStore = tx.objectStore(IDB_NODES_STORE);
          const blocksStore = tx.objectStore(IDB_BLOCKS_STORE);
          const propsStore = tx.objectStore(IDB_NODE_PROPS_STORE);
          const modelsStore = tx.objectStore(IDB_MODELS_STORE);
          const blobStore = tx.objectStore(IDB_BLOB_STORE);
          const cursorReq = vaultStore.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (!cursor) return;
            const rec = cursor.value as LocalRelayVaultState | undefined;
            const vaultUid = String(cursor.key);
            if (rec && rec.profile) {
              if (rec.blobs && typeof rec.blobs === "object") {
                for (const [hash, bytes] of Object.entries(rec.blobs)) {
                  if (bytes instanceof Uint8Array) {
                    blobStore.put(bytes, blobStoreKey(vaultUid, hash));
                  }
                }
              }
              metaStore.put(toRelayMetaRecord(rec), vaultUid);
              for (const [k, row] of Object.entries(rec.nodes ?? {})) {
                nodesStore.put(row, [vaultUid, k]);
              }
              for (const [k, row] of Object.entries(rec.container_blocks ?? {})) {
                blocksStore.put(row, [vaultUid, k]);
              }
              for (const [k, row] of Object.entries(rec.node_props ?? {})) {
                propsStore.put(row, [vaultUid, k]);
              }
              for (const [k, row] of Object.entries(rec.models ?? {})) {
                modelsStore.put(row, [vaultUid, k]);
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
          cachedRelayDbPromise = null;
        };
        db.onversionchange = () => {
          db.close();
          cachedRelayDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        cachedRelayDbPromise = null;
        resolve(null);
      };
    } catch {
      cachedRelayDbPromise = null;
      resolve(null);
    }
  });
  return cachedRelayDbPromise;
}

export async function putLocalRelayKeys(
  vaultUid: string,
  keys: WebVaultKeys | StoredWebVaultKeys,
): Promise<boolean> {
  const stored = toStoredVaultKeys(keys);
  memKeyFallback.set(vaultUid, stored);
  const db = await openRelayIdb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_KEY_STORE, "readwrite");
      tx.objectStore(IDB_KEY_STORE).put(stored, vaultUid);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function getLocalRelayKeys(vaultUid: string): Promise<WebVaultKeys | null> {
  const mem = memKeyFallback.get(vaultUid);
  if (mem) return fromStoredVaultKeys(mem);
  const db = await openRelayIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_KEY_STORE, "readonly");
      const req = tx.objectStore(IDB_KEY_STORE).get(vaultUid);
      req.onsuccess = () => {
        const stored = req.result as StoredWebVaultKeys | undefined;
        if (!stored || !stored.deltaKey || !stored.blobKey || !stored.blobHmacKey) {
          resolve(null);
          return;
        }
        memKeyFallback.set(vaultUid, stored);
        resolve(fromStoredVaultKeys(stored));
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Purges a vault's decrypted state (`vaults`), cached binary blobs (`relay_blobs`),
 * E2EE subkeys (`relay_keys`), and in-memory caches for `vaultUid` (or `local:<id>`).
 */
export async function deleteLocalRelayVaultData(vaultUid: string): Promise<void> {
  memFallback.delete(vaultUid);
  memKeyFallback.delete(vaultUid);
  dirtyTrackers.delete(vaultUid);
  persistedRelayEntities.delete(vaultUid);
  uncacheRelayBlobObjectUrl(vaultUid);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(getIdbRevStorageKey(vaultUid));
    }
  } catch {
    // ignore storage errors
  }
  const blobPrefix = `${vaultUid}:`;
  for (const [k, bytes] of Array.from(blobLru.entries())) {
    if (k.startsWith(blobPrefix)) {
      blobLru.delete(k);
      blobLruBytes = Math.max(0, blobLruBytes - bytes.byteLength);
    }
  }
  const db = await openRelayIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const storeNames = [
        IDB_STORE,
        IDB_META_STORE,
        IDB_NODES_STORE,
        IDB_BLOCKS_STORE,
        IDB_NODE_PROPS_STORE,
        IDB_MODELS_STORE,
        IDB_EVENTS_STORE,
        IDB_BLOB_STORE,
        IDB_KEY_STORE,
      ].filter((name) => db.objectStoreNames.contains(name));
      if (storeNames.length === 0) {
        resolve();
        return;
      }
      const tx = db.transaction(storeNames, "readwrite");
      if (db.objectStoreNames.contains(IDB_STORE)) {
        tx.objectStore(IDB_STORE).delete(vaultUid);
      }
      if (db.objectStoreNames.contains(IDB_META_STORE)) {
        tx.objectStore(IDB_META_STORE).delete(vaultUid);
      }
      if (db.objectStoreNames.contains(IDB_NODES_STORE)) {
        deleteVaultRangeInStore(tx.objectStore(IDB_NODES_STORE), vaultUid);
      }
      if (db.objectStoreNames.contains(IDB_BLOCKS_STORE)) {
        deleteVaultRangeInStore(tx.objectStore(IDB_BLOCKS_STORE), vaultUid);
      }
      if (db.objectStoreNames.contains(IDB_NODE_PROPS_STORE)) {
        deleteVaultRangeInStore(tx.objectStore(IDB_NODE_PROPS_STORE), vaultUid);
      }
      if (db.objectStoreNames.contains(IDB_MODELS_STORE)) {
        deleteVaultRangeInStore(tx.objectStore(IDB_MODELS_STORE), vaultUid);
      }
      if (db.objectStoreNames.contains(IDB_EVENTS_STORE)) {
        deleteVaultRangeInStore(tx.objectStore(IDB_EVENTS_STORE), vaultUid);
      }
      if (db.objectStoreNames.contains(IDB_KEY_STORE)) {
        tx.objectStore(IDB_KEY_STORE).delete(vaultUid);
      }
      if (db.objectStoreNames.contains(IDB_BLOB_STORE)) {
        const blobStore = tx.objectStore(IDB_BLOB_STORE);
        const range =
          typeof IDBKeyRange !== "undefined"
            ? IDBKeyRange.bound(blobPrefix, `${blobPrefix}\uffff`)
            : undefined;
        const cursorReq = range ? blobStore.openCursor(range) : blobStore.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          if (String(cursor.key).startsWith(blobPrefix)) {
            cursor.delete();
          }
          cursor.continue();
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Loads non-extractable WebCrypto subkeys for a relay vault from IndexedDB,
 * transparently migrating any legacy `masterKeyHex` still stored in localStorage.
 */
export async function resolveLocalRelayKeys(profile: RelayProfile): Promise<WebVaultKeys> {
  const stored = await getLocalRelayKeys(profile.vaultUid);
  if (stored && stored.saltHex === profile.saltHex) {
    return stored;
  }
  if (!profile.masterKeyHex) {
    throw new Error("E2EE keys for this relay vault are missing — please re-enter your passphrase.");
  }
  const derived = await vaultKeysFromMasterHex(profile.masterKeyHex, profile.saltHex);
  const persisted = await putLocalRelayKeys(profile.vaultUid, derived);
  if (persisted) {
    // Strip raw masterKeyHex from localStorage after safe non-extractable IDB migration.
    const existing = loadRelayProfiles();
    let changed = false;
    const scrubbed = existing.map((p) => {
      if (p.vaultUid === profile.vaultUid && p.masterKeyHex) {
        changed = true;
        return { ...p, masterKeyHex: "" };
      }
      return p;
    });
    if (changed) {
      try {
        localStorage.setItem(PROFILES_KEY, JSON.stringify(scrubbed));
      } catch {
        // ignore storage errors
      }
    }
  }
  return derived;
}

export async function putLocalRelayBlob(
  vaultUid: string,
  hash: string,
  bytes: Uint8Array,
): Promise<void> {
  const key = blobStoreKey(vaultUid, hash);
  lruPutBlob(key, bytes);
  const db = await openRelayIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_BLOB_STORE, "readwrite");
      tx.objectStore(IDB_BLOB_STORE).put(bytes, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getLocalRelayBlob(
  vaultUid: string,
  hash: string,
): Promise<Uint8Array | null> {
  const key = blobStoreKey(vaultUid, hash);
  const cached = lruGetBlob(key);
  if (cached) return cached;
  const db = await openRelayIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_BLOB_STORE, "readonly");
      const req = tx.objectStore(IDB_BLOB_STORE).get(key);
      req.onsuccess = () => {
        const bytes = (req.result as Uint8Array | undefined) ?? null;
        if (bytes) lruPutBlob(key, bytes);
        resolve(bytes);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function hasLocalRelayBlob(vaultUid: string, hash: string): Promise<boolean> {
  const key = blobStoreKey(vaultUid, hash);
  if (blobLru.has(key)) return true;
  const db = await openRelayIdb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_BLOB_STORE, "readonly");
      const req = tx.objectStore(IDB_BLOB_STORE).getKey(key);
      req.onsuccess = () => resolve(req.result !== undefined);
      req.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function readLocalRelayState(vaultUid: string): Promise<LocalRelayVaultState | null> {
  const db = await openRelayIdb();
  let rec: LocalRelayVaultState | null = null;
  if (!db) {
    rec = memFallback.get(vaultUid) ?? null;
  } else if (
    db.objectStoreNames.contains(IDB_META_STORE) &&
    db.objectStoreNames.contains(IDB_NODES_STORE) &&
    db.objectStoreNames.contains(IDB_BLOCKS_STORE) &&
    db.objectStoreNames.contains(IDB_NODE_PROPS_STORE) &&
    db.objectStoreNames.contains(IDB_MODELS_STORE)
  ) {
    const meta = await new Promise<RelayVaultMetaRecord | null>((resolve) => {
      try {
        const tx = db.transaction(IDB_META_STORE, "readonly");
        const req = tx.objectStore(IDB_META_STORE).get(vaultUid);
        req.onsuccess = () => resolve((req.result as RelayVaultMetaRecord | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (meta) {
      const [nodes, container_blocks, node_props, models] = await new Promise<
        [
          Record<string, RawNodeRow>,
          Record<string, RawBlockRow>,
          Record<string, RawNodePropRow>,
          Record<string, RawModelRow>,
        ]
      >((resolve) => {
        try {
          const tx = db.transaction(
            [IDB_NODES_STORE, IDB_BLOCKS_STORE, IDB_NODE_PROPS_STORE, IDB_MODELS_STORE],
            "readonly",
          );
          void Promise.all([
            readRecordMapFromStore<RawNodeRow>(tx.objectStore(IDB_NODES_STORE), vaultUid),
            readRecordMapFromStore<RawBlockRow>(tx.objectStore(IDB_BLOCKS_STORE), vaultUid),
            readRecordMapFromStore<RawNodePropRow>(tx.objectStore(IDB_NODE_PROPS_STORE), vaultUid),
            readRecordMapFromStore<RawModelRow>(tx.objectStore(IDB_MODELS_STORE), vaultUid),
          ]).then(resolve, () => resolve([{}, {}, {}, {}]));
        } catch {
          resolve([{}, {}, {}, {}]);
        }
      });
      rec = {
        profile: meta.profile,
        pulledSeq: meta.pulledSeq,
        lastOk: meta.lastOk,
        lastError: meta.lastError,
        eventSeq: meta.eventSeq,
        nextSeq: meta.nextSeq,
        nextIdCounter: meta.nextIdCounter,
        workspaces: meta.workspaces ?? {},
        nodes,
        models,
        node_models: meta.node_models ?? {},
        node_props,
        container_blocks,
        attachments: meta.attachments ?? {},
        pendingChanges: meta.pendingChanges ?? [],
        pendingBlobHashes: meta.pendingBlobHashes ?? [],
        blobs: {},
        lastDeviceBatchSeq: meta.lastDeviceBatchSeq,
        rev: meta.rev,
      };
      persistedRelayEntities.set(vaultUid, snapshotRelayEntities(rec));
    } else if (db.objectStoreNames.contains(IDB_STORE)) {
      // Fallback to legacy v1-v3 monolithic store if present (e.g., mid-upgrade).
      rec = await new Promise<LocalRelayVaultState | null>((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, "readonly");
          const req = tx.objectStore(IDB_STORE).get(vaultUid);
          req.onsuccess = () => resolve((req.result as LocalRelayVaultState | undefined) ?? null);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    }
  } else {
    rec = await new Promise<LocalRelayVaultState | null>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, "readonly");
        const req = tx.objectStore(IDB_STORE).get(vaultUid);
        req.onsuccess = () => resolve((req.result as LocalRelayVaultState | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  if (rec && rec.blobs && Object.keys(rec.blobs).length > 0) {
    // Lazily migrate any inline legacy blobs out of state into the dedicated blob store.
    for (const [hash, bytes] of Object.entries(rec.blobs)) {
      if (bytes instanceof Uint8Array) {
        await putLocalRelayBlob(vaultUid, hash, bytes);
      }
    }
    rec.blobs = {};
  }
  return rec;
}

const RELAY_PERSIST_DEBOUNCE_MS = 500;
const pendingIdbWrites = new Map<
  string,
  { state: LocalRelayVaultState; rev: number; timer: ReturnType<typeof setTimeout> | null }
>();
const lastIdbWriteAt = new Map<string, number>();
let flushHookRegistered = false;

async function commitLeanRelayStateToIdb(
  vaultUid: string,
  leanState: LocalRelayVaultState,
  rev: number,
): Promise<void> {
  const diff = computeRelayWriteDiff(vaultUid, leanState);
  const db = await openRelayIdb();
  if (!db) {
    applyDiffToPersistedEntities(vaultUid, leanState, diff);
    setStoredRelayStateRev(vaultUid, rev);
    return;
  }
  const hasNormalized =
    db.objectStoreNames.contains(IDB_META_STORE) &&
    db.objectStoreNames.contains(IDB_NODES_STORE) &&
    db.objectStoreNames.contains(IDB_BLOCKS_STORE) &&
    db.objectStoreNames.contains(IDB_NODE_PROPS_STORE) &&
    db.objectStoreNames.contains(IDB_MODELS_STORE);

  if (hasNormalized) {
    const storesToOpen = new Set<string>([IDB_META_STORE]);
    if (diff.isFullWrite || diff.putNodes.length > 0 || diff.delNodes.length > 0) {
      storesToOpen.add(IDB_NODES_STORE);
    }
    if (diff.isFullWrite || diff.putBlocks.length > 0 || diff.delBlocks.length > 0) {
      storesToOpen.add(IDB_BLOCKS_STORE);
    }
    if (diff.isFullWrite || diff.putProps.length > 0 || diff.delProps.length > 0) {
      storesToOpen.add(IDB_NODE_PROPS_STORE);
    }
    if (diff.isFullWrite || diff.putModels.length > 0 || diff.delModels.length > 0) {
      storesToOpen.add(IDB_MODELS_STORE);
    }
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(Array.from(storesToOpen), "readwrite");
        tx.objectStore(IDB_META_STORE).put(toRelayMetaRecord(leanState), vaultUid);

        if (storesToOpen.has(IDB_NODES_STORE)) {
          const s = tx.objectStore(IDB_NODES_STORE);
          if (diff.isFullWrite) deleteVaultRangeInStore(s, vaultUid);
          else for (const k of diff.delNodes) s.delete([vaultUid, k]);
          for (const [k, row] of diff.putNodes) s.put(row, [vaultUid, k]);
        }
        if (storesToOpen.has(IDB_BLOCKS_STORE)) {
          const s = tx.objectStore(IDB_BLOCKS_STORE);
          if (diff.isFullWrite) deleteVaultRangeInStore(s, vaultUid);
          else for (const k of diff.delBlocks) s.delete([vaultUid, k]);
          for (const [k, row] of diff.putBlocks) s.put(row, [vaultUid, k]);
        }
        if (storesToOpen.has(IDB_NODE_PROPS_STORE)) {
          const s = tx.objectStore(IDB_NODE_PROPS_STORE);
          if (diff.isFullWrite) deleteVaultRangeInStore(s, vaultUid);
          else for (const k of diff.delProps) s.delete([vaultUid, k]);
          for (const [k, row] of diff.putProps) s.put(row, [vaultUid, k]);
        }
        if (storesToOpen.has(IDB_MODELS_STORE)) {
          const s = tx.objectStore(IDB_MODELS_STORE);
          if (diff.isFullWrite) deleteVaultRangeInStore(s, vaultUid);
          else for (const k of diff.delModels) s.delete([vaultUid, k]);
          for (const [k, row] of diff.putModels) s.put(row, [vaultUid, k]);
        }

        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } else {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).put(leanState, vaultUid);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  applyDiffToPersistedEntities(vaultUid, leanState, diff);
  lastIdbWriteAt.set(vaultUid, Date.now());
  setStoredRelayStateRev(vaultUid, rev);
}

/** Immediately flushes any debounced IndexedDB relay state writes (called on pagehide/beforeunload). */
export function flushPendingRelayStateWrites(): void {
  if (pendingIdbWrites.size === 0) return;
  for (const [vaultUid, entry] of Array.from(pendingIdbWrites.entries())) {
    if (entry.timer !== null) clearTimeout(entry.timer);
    pendingIdbWrites.delete(vaultUid);
    void commitLeanRelayStateToIdb(vaultUid, entry.state, entry.rev);
  }
}

function ensureRelayPersistFlushHook(): void {
  if (flushHookRegistered || typeof window === "undefined") return;
  flushHookRegistered = true;
  window.addEventListener("pagehide", flushPendingRelayStateWrites);
  window.addEventListener("beforeunload", flushPendingRelayStateWrites);
}

export async function writeLocalRelayState(
  state: LocalRelayVaultState,
  opts?: { immediate?: boolean },
): Promise<void> {
  // Never keep monolithic binary blobs inside the vault state record or memFallback.
  if (state.blobs && Object.keys(state.blobs).length > 0) {
    for (const [hash, bytes] of Object.entries(state.blobs)) {
      if (bytes instanceof Uint8Array) {
        await putLocalRelayBlob(state.profile.vaultUid, hash, bytes);
      }
    }
    state.blobs = {};
  }
  const vaultUid = state.profile.vaultUid;
  const nextRev = Math.max(state.rev ?? 0, getStoredRelayStateRev(vaultUid)) + 1;
  state.rev = nextRev;
  const leanState: LocalRelayVaultState = { ...state, blobs: {} };
  memFallback.set(vaultUid, leanState);

  const now = Date.now();
  const prevWriteAt = lastIdbWriteAt.get(vaultUid) ?? 0;
  const shouldDebounce =
    !opts?.immediate &&
    typeof indexedDB !== "undefined" &&
    prevWriteAt > 0 &&
    now - prevWriteAt < RELAY_PERSIST_DEBOUNCE_MS;

  if (shouldDebounce) {
    ensureRelayPersistFlushHook();
    const existing = pendingIdbWrites.get(vaultUid);
    if (existing?.timer !== null && existing?.timer !== undefined) {
      clearTimeout(existing.timer);
    }
    const timer = setTimeout(() => {
      const cur = pendingIdbWrites.get(vaultUid);
      if (!cur) return;
      pendingIdbWrites.delete(vaultUid);
      void commitLeanRelayStateToIdb(vaultUid, cur.state, cur.rev);
    }, RELAY_PERSIST_DEBOUNCE_MS);
    pendingIdbWrites.set(vaultUid, { state: leanState, rev: nextRev, timer });
    return;
  }

  const existing = pendingIdbWrites.get(vaultUid);
  if (existing) {
    if (existing.timer !== null) clearTimeout(existing.timer);
    pendingIdbWrites.delete(vaultUid);
  }
  await commitLeanRelayStateToIdb(vaultUid, leanState, nextRev);
}

export function createEmptyLocalRelayState(profile: RelayProfile): LocalRelayVaultState {
  return {
    profile,
    pulledSeq: 0,
    lastOk: 0,
    lastError: "",
    eventSeq: 1,
    nextSeq: 1,
    nextIdCounter: 1,
    workspaces: {},
    nodes: {},
    models: {},
    node_models: {},
    node_props: {},
    container_blocks: {},
    attachments: {},
    pendingChanges: [],
    pendingBlobHashes: [],
    blobs: {},
  };
}

export function pkKey(pk: (number | string)[]): string {
  return JSON.stringify(pk);
}

export function allocDeviceId(state: LocalRelayVaultState): number {
  const id = state.profile.deviceId * DEVICE_SPAN + state.nextIdCounter;
  state.nextIdCounter += 1;
  return id;
}

export function recordPendingChange(
  state: LocalRelayVaultState,
  tbl: string,
  pk: (number | string)[],
  row: Record<string, unknown> | null,
  base: Record<string, unknown> | null,
  isNew: boolean,
): void {
  const key = pkKey(pk);
  const existingIdx = state.pendingChanges.findIndex((c) => c.tbl === tbl && pkKey(c.pk) === key);
  const seq = state.nextSeq++;
  const at = Date.now();
  if (existingIdx >= 0) {
    const prev = state.pendingChanges[existingIdx]!;
    state.pendingChanges[existingIdx] = {
      tbl,
      pk,
      seq,
      at,
      row,
      base: prev.base,
      new: prev.new,
    };
  } else {
    state.pendingChanges.push({ tbl, pk, seq, at, row, base, new: isNew });
  }
  state.eventSeq += 1;
  const rowKey =
    tbl === "node_props" || tbl === "node_models" ? `${pk[0]}:${pk[1]}` : String(pk[0]);
  markRelayEntityMutation(state.profile.vaultUid, tbl, rowKey, row === null);
}

function asNum(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : Number(v ?? fallback) || fallback;
}

function asNullableNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function asStr(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : v === null || v === undefined ? fallback : String(v);
}

function toWorkspaceRow(pk: (number | string)[], row: Record<string, unknown>): RawWorkspaceRow {
  return {
    id: asNum(row.id, Number(pk[0])),
    slug: asStr(row.slug, "default"),
    name: asStr(row.name, "Vault"),
    settings_dcf: asStr(row.settings_dcf, ""),
    created_at: asStr(row.created_at, new Date().toISOString()),
  };
}

function toNodeRow(pk: (number | string)[], row: Record<string, unknown>): RawNodeRow {
  return {
    id: asNum(row.id, Number(pk[0])),
    workspace_id: asNum(row.workspace_id, 1),
    parent_id: asNullableNum(row.parent_id),
    kind: asStr(row.kind, "page"),
    title: asStr(row.title, "Untitled"),
    body_md: asStr(row.body_md, ""),
    view_mode: asStr(row.view_mode, "text"),
    updated_at: asStr(row.updated_at, new Date().toISOString()),
  };
}

function toModelRow(pk: (number | string)[], row: Record<string, unknown>): RawModelRow {
  return {
    id: asNum(row.id, Number(pk[0])),
    workspace_id: asNum(row.workspace_id, 1),
    scope_node_id: asNullableNum(row.scope_node_id),
    name: asStr(row.name, "model"),
    schema_dcf: asStr(row.schema_dcf, ""),
    version: asNum(row.version, 1),
    updated_at: asStr(row.updated_at, new Date().toISOString()),
  };
}

function toNodeModelRow(pk: (number | string)[], row: Record<string, unknown>): RawNodeModelRow {
  return {
    node_id: asNum(row.node_id, Number(pk[0])),
    model_id: asNum(row.model_id, Number(pk[1])),
  };
}

function toNodePropRow(pk: (number | string)[], row: Record<string, unknown>): RawNodePropRow {
  return {
    node_id: asNum(row.node_id, Number(pk[0])),
    workspace_id: asNum(row.workspace_id, 1),
    key: asStr(row.key, String(pk[1])),
    val_type: asStr(row.val_type, "string"),
    val_text: asStr(row.val_text, ""),
    val_num: asNullableNum(row.val_num),
    val_bool: asNullableNum(row.val_bool),
    val_dcf: asStr(row.val_dcf, ""),
  };
}

function toBlockRow(pk: (number | string)[], row: Record<string, unknown>): RawBlockRow {
  return {
    id: asNum(row.id, Number(pk[0])),
    workspace_id: asNum(row.workspace_id, 1),
    container_id: asNum(row.container_id, 0),
    kind: asStr(row.kind, "collection"),
    config_dcf: asStr(row.config_dcf, ""),
    x: asNum(row.x, 0),
    y: asNum(row.y, 0),
    w: asNum(row.w, 6),
    h: asNum(row.h, 4),
    trashed: asStr(row.trashed, ""),
    trash_before: asStr(row.trash_before, ""),
    trash_after: asStr(row.trash_after, ""),
  };
}

function toAttachmentRow(pk: (number | string)[], row: Record<string, unknown>): RawAttachmentRow {
  return {
    id: asNum(row.id, Number(pk[0])),
    workspace_id: asNum(row.workspace_id, 1),
    node_id: asNullableNum(row.node_id),
    hash: asStr(row.hash, ""),
    filename: asStr(row.filename, "file"),
    mime_type: asStr(row.mime_type, "application/octet-stream"),
    size_bytes: asNum(row.size_bytes, 0),
    created_at: asStr(row.created_at, new Date().toISOString()),
  };
}

function normalizeTableRow(
  tbl: string,
  pk: (number | string)[],
  row: Record<string, unknown>,
): Record<string, unknown> | null {
  switch (tbl) {
    case "workspaces":
      return toWorkspaceRow(pk, row);
    case "nodes":
      return toNodeRow(pk, row);
    case "models":
      return toModelRow(pk, row);
    case "node_models":
      return toNodeModelRow(pk, row);
    case "node_props":
      return toNodePropRow(pk, row);
    case "container_blocks":
      return toBlockRow(pk, row);
    case "attachments":
      return toAttachmentRow(pk, row);
    default:
      return null;
  }
}

function getTableRow(
  state: LocalRelayVaultState,
  tbl: string,
  pk: (number | string)[],
): Record<string, unknown> | undefined {
  switch (tbl) {
    case "workspaces":
      return state.workspaces[String(pk[0])];
    case "nodes":
      return state.nodes[String(pk[0])];
    case "models":
      return state.models[String(pk[0])];
    case "node_models":
      return state.node_models[`${pk[0]}:${pk[1]}`];
    case "node_props":
      return state.node_props[`${pk[0]}:${pk[1]}`];
    case "container_blocks":
      return state.container_blocks[String(pk[0])];
    case "attachments":
      return state.attachments[String(pk[0])];
    default:
      return undefined;
  }
}

function setTableRow(
  state: LocalRelayVaultState,
  tbl: string,
  pk: (number | string)[],
  row: Record<string, unknown> | null,
): boolean {
  switch (tbl) {
    case "workspaces": {
      const id = String(pk[0]);
      if (!row) delete state.workspaces[id];
      else state.workspaces[id] = toWorkspaceRow(pk, row);
      return true;
    }
    case "nodes": {
      const id = String(pk[0]);
      if (!row) delete state.nodes[id];
      else state.nodes[id] = toNodeRow(pk, row);
      markRelayEntityMutation(state.profile.vaultUid, tbl, id, !row);
      return true;
    }
    case "models": {
      const id = String(pk[0]);
      if (!row) delete state.models[id];
      else state.models[id] = toModelRow(pk, row);
      markRelayEntityMutation(state.profile.vaultUid, tbl, id, !row);
      return true;
    }
    case "node_models": {
      const k = `${pk[0]}:${pk[1]}`;
      if (!row) delete state.node_models[k];
      else state.node_models[k] = toNodeModelRow(pk, row);
      markRelayEntityMutation(state.profile.vaultUid, tbl, k, !row);
      return true;
    }
    case "node_props": {
      const k = `${pk[0]}:${pk[1]}`;
      if (!row) delete state.node_props[k];
      else state.node_props[k] = toNodePropRow(pk, row);
      markRelayEntityMutation(state.profile.vaultUid, tbl, k, !row);
      return true;
    }
    case "container_blocks": {
      const id = String(pk[0]);
      if (!row) delete state.container_blocks[id];
      else state.container_blocks[id] = toBlockRow(pk, row);
      markRelayEntityMutation(state.profile.vaultUid, tbl, id, !row);
      return true;
    }
    case "attachments": {
      const id = String(pk[0]);
      if (!row) delete state.attachments[id];
      else state.attachments[id] = toAttachmentRow(pk, row);
      return true;
    }
    default:
      return false;
  }
}

function mergeRowThreeWay(
  tbl: string,
  base: Record<string, unknown> | null,
  local: Record<string, unknown>,
  remote: Record<string, unknown>,
): { merged: Record<string, unknown>; changed: boolean; conflicted: boolean } {
  const merged: Record<string, unknown> = { ...local };
  let changed = false;
  let conflicted = false;
  if (!base) {
    if (tbl === "nodes") {
      if (!Object.is(local.body_md, remote.body_md) || !Object.is(local.title, remote.title)) {
        conflicted = true;
      }
    } else {
      for (const [k, remoteVal] of Object.entries(remote)) {
        if (k === "updated_at") continue;
        if (!Object.is(local[k], remoteVal)) {
          conflicted = true;
          break;
        }
      }
    }
    return { merged, changed, conflicted };
  }
  for (const [k, remoteVal] of Object.entries(remote)) {
    const baseVal = base[k];
    const localVal = local[k];
    if (k === "updated_at") {
      if (typeof remoteVal === "string" && typeof localVal === "string" && remoteVal > localVal) {
        merged[k] = remoteVal;
        changed = true;
      }
      continue;
    }
    const remoteChanged = !Object.is(remoteVal, baseVal);
    const localChanged = !Object.is(localVal, baseVal);
    if (remoteChanged && !localChanged) {
      merged[k] = remoteVal;
      if (!Object.is(localVal, remoteVal)) changed = true;
    } else if (remoteChanged && localChanged && !Object.is(localVal, remoteVal)) {
      if (
        tbl === "nodes" &&
        k === "body_md" &&
        typeof baseVal === "string" &&
        typeof localVal === "string" &&
        typeof remoteVal === "string"
      ) {
        const res = merge3(baseVal, localVal, remoteVal);
        if (!res.conflict) {
          merged[k] = res.merged;
          if (res.merged !== localVal) changed = true;
        } else {
          conflicted = true;
        }
      } else {
        conflicted = true;
      }
    }
  }
  return { merged, changed, conflicted };
}

/**
 * Applies a decrypted `replica.dyn` delta batch (`{"changes":[...],"events":[...]}`)
 * or compacted checkpoint snapshot directly into the local IndexedDB state.
 */
export function applyDecryptedBatch(state: LocalRelayVaultState, plaintextJson: string): number {
  let doc: {
    kind?: string;
    device_id?: number;
    batch_seq?: number;
    changes?: Array<{ tbl: string; pk: (number | string)[]; row: Record<string, unknown> | null }>;
  };
  try {
    doc = JSON.parse(plaintextJson);
  } catch {
    return 0;
  }
  if (!doc || typeof doc !== "object") return 0;

  // Enforce monotonic per-device batch counters when present to block delta replay.
  if (
    doc.kind !== "snapshot" &&
    typeof doc.device_id === "number" &&
    Number.isFinite(doc.device_id) &&
    typeof doc.batch_seq === "number" &&
    Number.isFinite(doc.batch_seq)
  ) {
    if (!state.lastDeviceBatchSeq) state.lastDeviceBatchSeq = {};
    const devKey = String(doc.device_id);
    const prevBatchSeq = state.lastDeviceBatchSeq[devKey] ?? 0;
    if (doc.batch_seq <= prevBatchSeq) {
      return 0;
    }
    state.lastDeviceBatchSeq[devKey] = doc.batch_seq;
  }

  const changes = Array.isArray(doc.changes) ? doc.changes : [];
  let applied = 0;

  // Pre-index pending changes in O(P) to avoid O(C * P) scans and repeated JSON.stringify.
  const pendingByKey = new Map<string, PendingChange>();
  for (const p of state.pendingChanges) {
    pendingByKey.set(`${p.tbl}:${pkKey(p.pk)}`, p);
  }

  for (const ch of changes) {
    const tbl = ch.tbl;
    const pk = Array.isArray(ch.pk) ? ch.pk : [];
    const row = ch.row;
    if (!tbl || pk.length === 0) continue;

    const pendingKey = `${tbl}:${pkKey(pk)}`;
    const pending = pendingByKey.get(pendingKey);
    if (pending) {
      if (!row) {
        // Remote deleted the row while we have a local pending change.
        if (pending.row !== null) {
          // Preserve unpushed local edit; update base so push re-inserts cleanly.
          pending.base = null;
          pending.new = true;
        }
        continue;
      }
      const remoteNorm = normalizeTableRow(tbl, pk, row);
      if (!remoteNorm) continue;
      if (pending.row === null) {
        // Local deletion is pending; update base to latest remote row.
        pending.base = remoteNorm;
        continue;
      }
      const localCurrent = getTableRow(state, tbl, pk) ?? pending.row;
      const { merged, changed, conflicted } = mergeRowThreeWay(tbl, pending.base, localCurrent, remoteNorm);
      if (conflicted) {
        if (tbl === "nodes") {
          // Preserve both versions: keep local edits (+ clean non-conflicting remote fields) on
          // the primary node and save the remote edit as a synced conflicted copy node so no
          // device silently clobbers remote edits.
          const copyId = allocDeviceId(state);
          const remoteSource =
            typeof doc.device_id === "number" && Number.isFinite(doc.device_id)
              ? `device ${doc.device_id}`
              : "remote";
          const remoteTitle = asStr(remoteNorm.title, asStr(localCurrent.title, "Untitled"));
          const copyRow: RawNodeRow = {
            id: copyId,
            workspace_id: asNum(remoteNorm.workspace_id, asNum(localCurrent.workspace_id, 1)),
            parent_id: asNullableNum(remoteNorm.parent_id),
            kind: asStr(remoteNorm.kind, "page"),
            title: `${remoteTitle} (conflicted copy from ${remoteSource})`,
            body_md: asStr(remoteNorm.body_md, ""),
            view_mode: asStr(remoteNorm.view_mode, "text"),
            updated_at: asStr(remoteNorm.updated_at, new Date().toISOString()),
          };
          state.nodes[String(copyId)] = copyRow;
          recordPendingChange(
            state,
            "nodes",
            [copyId],
            copyRow,
            null,
            true,
          );
          if (changed) {
            setTableRow(state, tbl, pk, merged);
            pending.row = merged;
          }
          // Safe to advance base because remoteNorm is explicitly preserved in copyRow.
          pending.base = remoteNorm;
          applied++;
        } else if (changed) {
          // Non-node conflict: keep pending.base untouched so remote peer detects conflict
          // instead of being tricked into skipping conflict detection.
          setTableRow(state, tbl, pk, merged);
          pending.row = merged;
          applied++;
        }
        continue;
      }
      pending.base = remoteNorm;
      if (changed) {
        setTableRow(state, tbl, pk, merged);
        pending.row = merged;
        applied++;
      }
      continue;
    }

    if (!row) {
      if (setTableRow(state, tbl, pk, null)) applied++;
    } else {
      const norm = normalizeTableRow(tbl, pk, row);
      if (norm && setTableRow(state, tbl, pk, norm)) applied++;
    }
  }

  if (applied > 0) state.eventSeq += 1;
  return applied;
}

/**
 * Hydrates a compacted Relay snapshot into `state`, performing 3-way merge for any
 * locally pending rows and pruning rows deleted remotely while this device was offline.
 */
export function applyCompactedSnapshot(
  state: LocalRelayVaultState,
  plaintextJson: string,
  pruneMissing: boolean,
): number {
  let doc: {
    changes?: Array<{ tbl: string; pk: (number | string)[]; row: Record<string, unknown> | null }>;
  };
  try {
    doc = JSON.parse(plaintextJson);
  } catch {
    return 0;
  }
  const presentKeys = new Set<string>();
  const changes = Array.isArray(doc?.changes) ? doc.changes : [];
  for (const ch of changes) {
    if (ch.tbl && Array.isArray(ch.pk) && ch.pk.length > 0 && ch.row) {
      presentKeys.add(`${ch.tbl}:${pkKey(ch.pk)}`);
    }
  }

  let applied = applyDecryptedBatch(state, plaintextJson);

  if (pruneMissing) {
    const pendingKeys = new Set<string>();
    for (const p of state.pendingChanges) {
      pendingKeys.add(`${p.tbl}:${pkKey(p.pk)}`);
    }
    let pruned = 0;
    const pruneRecord = (
      tbl: string,
      map: Record<string, unknown>,
      pkOf: (row: Record<string, unknown>) => (number | string)[],
    ) => {
      for (const [key, row] of Object.entries(map)) {
        if (!row || typeof row !== "object") continue;
        const k = `${tbl}:${pkKey(pkOf(row as Record<string, unknown>))}`;
        if (!presentKeys.has(k) && !pendingKeys.has(k)) {
          delete map[key];
          markRelayEntityMutation(state.profile.vaultUid, tbl, key, true);
          pruned++;
        }
      }
    };
    pruneRecord("workspaces", state.workspaces, (r) => [asNum(r.id)]);
    pruneRecord("nodes", state.nodes, (r) => [asNum(r.id)]);
    pruneRecord("models", state.models, (r) => [asNum(r.id)]);
    pruneRecord("node_models", state.node_models, (r) => [asNum(r.node_id), asNum(r.model_id)]);
    pruneRecord("node_props", state.node_props, (r) => [asNum(r.node_id), asStr(r.key)]);
    pruneRecord("container_blocks", state.container_blocks, (r) => [asNum(r.id)]);
    pruneRecord("attachments", state.attachments, (r) => [asNum(r.id)]);
    if (pruned > 0) {
      applied += pruned;
      state.eventSeq += 1;
    }
  }
  return applied;
}

export function exportFullStateBatchJson(state: LocalRelayVaultState): string {
  const changes: PendingChange[] = [];
  let seq = 1;
  const pushRow = (tbl: string, pk: (number | string)[], row: object) => {
    changes.push({
      tbl,
      pk,
      seq: seq++,
      at: 1,
      row: row as Record<string, unknown>,
      base: null,
      new: true,
    });
  };
  for (const w of Object.values(state.workspaces)) pushRow("workspaces", [w.id], w);
  for (const n of Object.values(state.nodes)) pushRow("nodes", [n.id], n);
  for (const m of Object.values(state.models)) pushRow("models", [m.id], m);
  for (const nm of Object.values(state.node_models)) pushRow("node_models", [nm.node_id, nm.model_id], nm);
  for (const p of Object.values(state.node_props)) pushRow("node_props", [p.node_id, p.key], p);
  for (const b of Object.values(state.container_blocks)) pushRow("container_blocks", [b.id], b);
  for (const a of Object.values(state.attachments)) pushRow("attachments", [a.id], a);
  return JSON.stringify({ kind: "snapshot", through_seq: state.pulledSeq, changes, events: [] });
}

export function propRowToApiValue(p: RawNodePropRow): PropValue {
  const t = p.val_type.toLowerCase();
  if (t === "bool" || t === "boolean") {
    return p.val_bool === 1 || p.val_text === "true";
  }
  if (t === "number" || t === "int" || t === "float") {
    return p.val_num !== null ? p.val_num : Number(p.val_text) || 0;
  }
  return p.val_text;
}

export function apiValueToPropRow(
  wsId: number,
  nodeId: number,
  key: string,
  val: PropValue,
): RawNodePropRow {
  if (typeof val === "boolean") {
    return {
      node_id: nodeId,
      workspace_id: wsId,
      key,
      val_type: "bool",
      val_text: val ? "true" : "false",
      val_num: null,
      val_bool: val ? 1 : 0,
      val_dcf: val ? "true" : "false",
    };
  }
  if (typeof val === "number") {
    return {
      node_id: nodeId,
      workspace_id: wsId,
      key,
      val_type: "number",
      val_text: String(val),
      val_num: val,
      val_bool: null,
      val_dcf: String(val),
    };
  }
  const s = String(val);
  return {
    node_id: nodeId,
    workspace_id: wsId,
    key,
    val_type: "string",
    val_text: s,
    val_num: null,
    val_bool: null,
    val_dcf: s,
  };
}

export interface HydrateIndex {
  propsByNode: Map<number, RawNodePropRow[]>;
  modelsByNode: Map<number, string[]>;
}

/**
 * Builds an O(P + M) lookup index over `state.node_props` and `state.node_models`
 * so bulk node hydration (`hydrateNodes`, `listNodes`, `searchNodes`, `eventsDelta`)
 * runs in O(N + P + M) instead of O(N × (P + M)).
 */
export function buildHydrateIndex(state: LocalRelayVaultState): HydrateIndex {
  const propsByNode = new Map<number, RawNodePropRow[]>();
  for (const p of Object.values(state.node_props)) {
    let list = propsByNode.get(p.node_id);
    if (!list) {
      list = [];
      propsByNode.set(p.node_id, list);
    }
    list.push(p);
  }
  const modelsByNode = new Map<number, string[]>();
  for (const nm of Object.values(state.node_models)) {
    const m = state.models[String(nm.model_id)];
    if (!m) continue;
    let list = modelsByNode.get(nm.node_id);
    if (!list) {
      list = [];
      modelsByNode.set(nm.node_id, list);
    }
    if (!list.includes(m.name)) list.push(m.name);
  }
  return { propsByNode, modelsByNode };
}

export function hydrateNode(
  state: LocalRelayVaultState,
  raw: RawNodeRow,
  idx?: HydrateIndex,
): TrackrNode {
  let models: string[];
  const props: Record<string, PropValue> = {};
  if (idx) {
    const mList = idx.modelsByNode.get(raw.id);
    models = mList ? mList.slice() : [];
    const pList = idx.propsByNode.get(raw.id);
    if (pList) {
      for (const p of pList) props[p.key] = propRowToApiValue(p);
    }
  } else {
    models = [];
    for (const nm of Object.values(state.node_models)) {
      if (nm.node_id !== raw.id) continue;
      const m = state.models[String(nm.model_id)];
      if (m && !models.includes(m.name)) models.push(m.name);
    }
    for (const p of Object.values(state.node_props)) {
      if (p.node_id !== raw.id) continue;
      props[p.key] = propRowToApiValue(p);
    }
  }
  return {
    id: raw.id,
    workspace_id: raw.workspace_id,
    parent_id: raw.parent_id,
    kind: "page",
    title: raw.title,
    body_md: raw.body_md,
    view_mode: raw.view_mode || "text",
    updated_at: raw.updated_at,
    models,
    props,
  };
}

/** Hydrates a batch of raw node rows in O(N + P + M) time using a single shared index. */
export function hydrateNodes(
  state: LocalRelayVaultState,
  rawNodes: readonly RawNodeRow[],
): TrackrNode[] {
  if (rawNodes.length === 0) return [];
  const idx = buildHydrateIndex(state);
  return rawNodes.map((raw) => hydrateNode(state, raw, idx));
}

export function listWorkspacesFromState(state: LocalRelayVaultState): Workspace[] {
  return Object.values(state.workspaces).sort((a, b) => a.id - b.id);
}

export function listModelsFromState(state: LocalRelayVaultState, wsId: number): Model[] {
  return Object.values(state.models)
    .filter((m) => m.workspace_id === wsId)
    .sort((a, b) => a.id - b.id);
}

export function listBlocksFromState(state: LocalRelayVaultState, wsId: number): PageBlock[] {
  return Object.values(state.container_blocks)
    .filter((b) => b.workspace_id === wsId && !b.trashed)
    .map((b) => ({
      id: b.id,
      workspace_id: b.workspace_id,
      container_id: b.container_id,
      kind: b.kind,
      config_dcf: b.config_dcf,
    }))
    .sort((a, b) => a.id - b.id);
}

export function listAttachmentsFromState(
  state: LocalRelayVaultState,
  wsId: number,
  nodeId?: number | null,
): Attachment[] {
  return Object.values(state.attachments)
    .filter((a) => a.workspace_id === wsId && (nodeId == null || a.node_id === nodeId))
    .map((a) => ({
      ...a,
      url: relayBlobUrl(state.profile.vaultUid, a.hash),
    }));
}

async function pullRemoteDeltas(
  relay: DirectRelayClient,
  state: LocalRelayVaultState,
  keys: WebVaultKeys,
): Promise<void> {
  const { profile } = state;
  for (let page = 0; page < 200; page++) {
    const pulled = await relay.pullDeltas(profile.vaultUid, keys, state.pulledSeq, profile.deviceId);
    for (const d of pulled.deltas) {
      applyDecryptedBatch(state, d.plaintext);
      if (d.seq > state.pulledSeq) state.pulledSeq = d.seq;
    }
    if (pulled.lastSeq > state.pulledSeq) {
      state.pulledSeq = pulled.lastSeq;
    }
    if (pulled.rawCount < 50 || state.pulledSeq >= pulled.head) {
      break;
    }
  }
}

/**
 * Runs one bidirectional E2EE sync round directly from browser/mobile to Relay,
 * serialized per vault via `syncPromises` so concurrent callers never race:
 * 1) Fast /head check
 * 2) Snapshot hydration if pulledSeq === 0
 * 3) Pull & decrypt deltas -> apply locally
 * 4) Download & decrypt missing blobs
 * 5) Upload pending encrypted blobs & push encrypted local pendingChanges
 */
export async function syncLocalRelayState(state: LocalRelayVaultState): Promise<void> {
  const uid = state.profile.vaultUid;
  const prev = syncPromises.get(uid);
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = (prev ?? Promise.resolve()).then(() => current);
  syncPromises.set(uid, chained);
  try {
    if (prev) await prev;
    await runSyncLocalRelayState(state);
  } finally {
    release();
    if (syncPromises.get(uid) === chained) {
      syncPromises.delete(uid);
    }
  }
}

async function runSyncLocalRelayState(state: LocalRelayVaultState): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const { profile } = state;
  const relay = new DirectRelayClient(profile.relayUrl, profile.token);

  try {
    const keys: WebVaultKeys = await resolveLocalRelayKeys(profile);

    const attachmentHashes = Object.values(state.attachments)
      .map((a) => a.hash)
      .filter((h) => h.length === 64);
    const missingHashes: string[] = [];
    for (const h of attachmentHashes) {
      if (!(await hasLocalRelayBlob(profile.vaultUid, h))) {
        missingHashes.push(h);
      }
    }

    const headInfo = await relay.head(profile.vaultUid);
    if (
      headInfo.head <= state.pulledSeq &&
      state.pendingChanges.length === 0 &&
      state.pendingBlobHashes.length === 0 &&
      missingHashes.length === 0
    ) {
      state.lastOk = Math.floor(Date.now() / 1000);
      state.lastError = "";
      return;
    }

    // 1. Hydrate from compacted encrypted checkpoint snapshot when this device is fresh
    //    OR when the Relay compacted deltas past our `pulledSeq` while we were offline.
    if (headInfo.snapshot_seq > state.pulledSeq) {
      const snap = await relay.getSnapshot(profile.vaultUid, keys);
      if (snap && snap.through_seq > state.pulledSeq) {
        const hadPriorState = state.pulledSeq > 0;
        applyCompactedSnapshot(state, snap.plaintext, hadPriorState);
        state.pulledSeq = snap.through_seq;
      }
    }

    // 2. Pull any deltas newer than pulledSeq using unfiltered rawCount / lastSeq.
    await pullRemoteDeltas(relay, state, keys);

    // 3. Download any missing attachments referenced by pulled rows.
    for (const att of Object.values(state.attachments)) {
      const h = att.hash;
      if (h.length !== 64 || (await hasLocalRelayBlob(profile.vaultUid, h))) continue;
      try {
        const bytes = await relay.getEncryptedBlob(profile.vaultUid, keys, h);
        await putLocalRelayBlob(profile.vaultUid, h, bytes);
        void resolveRelayBlobUrl(relayBlobUrl(profile.vaultUid, h), att.mime_type);
      } catch {
        // retry on next sync round
      }
    }

    // 4. Upload any newly attached encrypted blobs.
    let blobUploadError = "";
    if (state.pendingBlobHashes.length > 0) {
      const remaining: string[] = [];
      for (const h of state.pendingBlobHashes) {
        const bytes = await getLocalRelayBlob(profile.vaultUid, h);
        if (!bytes) continue;
        try {
          await relay.putEncryptedBlob(profile.vaultUid, keys, h, bytes);
        } catch (err) {
          remaining.push(h);
          if (!blobUploadError) {
            blobUploadError = err instanceof Error ? err.message : String(err);
          }
        }
      }
      state.pendingBlobHashes = remaining;
    }

    // 5. Push pending local edits as one encrypted delta envelope.
    //    Skip `attachments` rows whose blob upload failed so peers never receive
    //    dangling attachment metadata before the encrypted blob exists on the relay.
    if (state.pendingChanges.length > 0) {
      const failedBlobHashes = new Set(state.pendingBlobHashes);
      const batch = state.pendingChanges.filter((c) => {
        if (c.tbl === "attachments" && c.row && typeof c.row.hash === "string") {
          return !failedBlobHashes.has(c.row.hash);
        }
        return true;
      });
      if (batch.length > 0) {
        const pushedSeqs = new Set(batch.map((c) => c.seq));
        const batchSeq = state.nextSeq++;
        const plaintext = JSON.stringify({
          kind: "delta",
          device_id: profile.deviceId,
          batch_seq: batchSeq,
          changes: batch,
          events: [],
        });
        const prevPulledSeq = state.pulledSeq;
        const seq = await relay.pushDelta(profile.vaultUid, keys, profile.deviceId, plaintext);
        if (seq === prevPulledSeq + 1) {
          state.pulledSeq = seq;
          state.pendingChanges = state.pendingChanges.filter((c) => !pushedSeqs.has(c.seq));
        } else {
          // Another device committed delta(s) between our pull and push: keep `pulledSeq`
          // unchanged and pull immediately while `batch` stays visible for 3-way merge.
          try {
            await pullRemoteDeltas(relay, state, keys);
          } finally {
            state.pendingChanges = state.pendingChanges.filter((c) => !pushedSeqs.has(c.seq));
          }
        }
      }
    }

    // Ensure at least one default workspace exists on a brand-new empty vault.
    if (Object.keys(state.workspaces).length === 0) {
      const wsId = allocDeviceId(state);
      const ws: RawWorkspaceRow = {
        id: wsId,
        slug: "default",
        name: profile.name || "Personal",
        settings_dcf: "",
        created_at: new Date().toISOString(),
      };
      state.workspaces[String(wsId)] = ws;
      recordPendingChange(state, "workspaces", [wsId], ws, null, true);
    }

    state.lastOk = Math.floor(Date.now() / 1000);
    state.lastError = blobUploadError ? `Attachment upload pending: ${blobUploadError}` : "";
    await writeLocalRelayState(state);
  } catch (e) {
    state.lastError = e instanceof Error ? e.message : String(e);
    await writeLocalRelayState(state);
  }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return bytesToHex(new Uint8Array(buf));
}
