// IndexedDB-backed local-first Trackr Vault Store for Direct-to-Relay E2EE Sync.
//
// Runs directly inside any browser PWA or Capacitor mobile app with ZERO desktop
// server required. Stores the exact same 7 synced relational tables as SQLite
// (`workspaces`, `nodes`, `models`, `node_models`, `node_props`, `container_blocks`,
// `attachments`), tracks outgoing `pendingChanges` in `replica.dyn`'s wire format,
// assigns disjoint IDs in `deviceId * 2^40` spans, and syncs bidirectionally
// with `DirectRelayClient` using WebCrypto AES-256-GCM (`relayCrypto.ts`).

import type { Attachment, Model, PageBlock, PropValue, TrackrNode, Workspace } from "../api";
import {
  bytesToHex,
  fromStoredVaultKeys,
  toStoredVaultKeys,
  vaultKeysFromMasterHex,
  type StoredWebVaultKeys,
  type WebVaultKeys,
} from "./relayCrypto";
import { DirectRelayClient } from "./relayDirectClient";

export const DEVICE_SPAN = 1099511627776; // 2^40 — matches core/replica.dyn DeviceSpan

const IDB_NAME = "trackr-relay-local-v1";
const IDB_VERSION = 3;
const IDB_STORE = "vaults";
const IDB_BLOB_STORE = "relay_blobs";
const IDB_KEY_STORE = "relay_keys";
const PROFILES_KEY = "trackr.relayProfiles.v1";
export const MAX_RELAY_BLOB_CACHE_BYTES = 32 * 1024 * 1024; // 32 MB in-memory LRU cap

export interface RawWorkspaceRow {
  id: number;
  slug: string;
  name: string;
  settings_dcf: string;
  created_at: string;
}

export interface RawNodeRow {
  id: number;
  workspace_id: number;
  parent_id: number | null;
  kind: string;
  title: string;
  body_md: string;
  view_mode: string;
  updated_at: string;
}

export interface RawModelRow {
  id: number;
  workspace_id: number;
  scope_node_id: number | null;
  name: string;
  schema_dcf: string;
  version: number;
  updated_at: string;
}

export interface RawNodeModelRow {
  node_id: number;
  model_id: number;
}

export interface RawNodePropRow {
  node_id: number;
  workspace_id: number;
  key: string;
  val_type: string;
  val_text: string;
  val_num: number | null;
  val_bool: number | null;
  val_dcf: string;
}

export interface RawBlockRow {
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
}

export interface RawAttachmentRow {
  id: number;
  workspace_id: number;
  node_id: number | null;
  hash: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
}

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
}

const memFallback = new Map<string, LocalRelayVaultState>();
const memKeyFallback = new Map<string, StoredWebVaultKeys>();
const syncPromises = new Map<string, Promise<void>>();

// Bounded in-memory LRU cache for binary blobs (capped at 32 MB) so attachments
// never bloat the monolithic vault state or memFallback.
const blobLru = new Map<string, Uint8Array>();
let blobLruBytes = 0;

function blobStoreKey(vaultUid: string, hash: string): string {
  return `${vaultUid}:${hash}`;
}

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
}

export function getLocalRelayBlobCacheStats(): { count: number; bytes: number } {
  return { count: blobLru.size, bytes: blobLruBytes };
}

export function relayUrlFor(vaultUid: string): string {
  return `relay://${vaultUid}`;
}

export function isRelayVaultUrl(url: string): boolean {
  return url.trim().toLowerCase().startsWith("relay://");
}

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
        if (!db.objectStoreNames.contains(IDB_BLOB_STORE)) {
          db.createObjectStore(IDB_BLOB_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_KEY_STORE)) {
          db.createObjectStore(IDB_KEY_STORE);
        }
        // Migrate any v1 inline `state.blobs` out of monolithic vault records into `relay_blobs`.
        const tx = req.transaction;
        if (tx && db.objectStoreNames.contains(IDB_STORE)) {
          const vaultStore = tx.objectStore(IDB_STORE);
          const blobStore = tx.objectStore(IDB_BLOB_STORE);
          const cursorReq = vaultStore.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (!cursor) return;
            const rec = cursor.value as LocalRelayVaultState | undefined;
            const vaultUid = String(cursor.key);
            if (rec && rec.blobs && typeof rec.blobs === "object") {
              const entries = Object.entries(rec.blobs);
              if (entries.length > 0) {
                for (const [hash, bytes] of entries) {
                  if (bytes instanceof Uint8Array) {
                    blobStore.put(bytes, blobStoreKey(vaultUid, hash));
                  }
                }
                cursor.update({ ...rec, blobs: {} });
              }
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

export async function deleteLocalRelayKeys(vaultUid: string): Promise<void> {
  memKeyFallback.delete(vaultUid);
  const db = await openRelayIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_KEY_STORE, "readwrite");
      tx.objectStore(IDB_KEY_STORE).delete(vaultUid);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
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
      const storeNames = [IDB_STORE, IDB_BLOB_STORE, IDB_KEY_STORE].filter((name) =>
        db.objectStoreNames.contains(name),
      );
      if (storeNames.length === 0) {
        resolve();
        return;
      }
      const tx = db.transaction(storeNames, "readwrite");
      if (db.objectStoreNames.contains(IDB_STORE)) {
        tx.objectStore(IDB_STORE).delete(vaultUid);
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

export async function writeLocalRelayState(state: LocalRelayVaultState): Promise<void> {
  // Never keep monolithic binary blobs inside the vault state record or memFallback.
  if (state.blobs && Object.keys(state.blobs).length > 0) {
    for (const [hash, bytes] of Object.entries(state.blobs)) {
      if (bytes instanceof Uint8Array) {
        await putLocalRelayBlob(state.profile.vaultUid, hash, bytes);
      }
    }
    state.blobs = {};
  }
  const leanState: LocalRelayVaultState = { ...state, blobs: {} };
  memFallback.set(state.profile.vaultUid, leanState);
  const db = await openRelayIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(leanState, state.profile.vaultUid);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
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

function normalizeTableRow(
  tbl: string,
  pk: (number | string)[],
  row: Record<string, unknown>,
): Record<string, unknown> | null {
  switch (tbl) {
    case "workspaces":
      return {
        id: asNum(row.id, Number(pk[0])),
        slug: asStr(row.slug, "default"),
        name: asStr(row.name, "Vault"),
        settings_dcf: asStr(row.settings_dcf, ""),
        created_at: asStr(row.created_at, new Date().toISOString()),
      } satisfies RawWorkspaceRow as unknown as Record<string, unknown>;
    case "nodes":
      return {
        id: asNum(row.id, Number(pk[0])),
        workspace_id: asNum(row.workspace_id, 1),
        parent_id: asNullableNum(row.parent_id),
        kind: asStr(row.kind, "page"),
        title: asStr(row.title, "Untitled"),
        body_md: asStr(row.body_md, ""),
        view_mode: asStr(row.view_mode, "text"),
        updated_at: asStr(row.updated_at, new Date().toISOString()),
      } satisfies RawNodeRow as unknown as Record<string, unknown>;
    case "models":
      return {
        id: asNum(row.id, Number(pk[0])),
        workspace_id: asNum(row.workspace_id, 1),
        scope_node_id: asNullableNum(row.scope_node_id),
        name: asStr(row.name, "model"),
        schema_dcf: asStr(row.schema_dcf, ""),
        version: asNum(row.version, 1),
        updated_at: asStr(row.updated_at, new Date().toISOString()),
      } satisfies RawModelRow as unknown as Record<string, unknown>;
    case "node_models":
      return {
        node_id: asNum(row.node_id, Number(pk[0])),
        model_id: asNum(row.model_id, Number(pk[1])),
      } satisfies RawNodeModelRow as unknown as Record<string, unknown>;
    case "node_props":
      return {
        node_id: asNum(row.node_id, Number(pk[0])),
        workspace_id: asNum(row.workspace_id, 1),
        key: asStr(row.key, String(pk[1])),
        val_type: asStr(row.val_type, "string"),
        val_text: asStr(row.val_text, ""),
        val_num: asNullableNum(row.val_num),
        val_bool: asNullableNum(row.val_bool),
        val_dcf: asStr(row.val_dcf, ""),
      } satisfies RawNodePropRow as unknown as Record<string, unknown>;
    case "container_blocks":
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
      } satisfies RawBlockRow as unknown as Record<string, unknown>;
    case "attachments":
      return {
        id: asNum(row.id, Number(pk[0])),
        workspace_id: asNum(row.workspace_id, 1),
        node_id: asNullableNum(row.node_id),
        hash: asStr(row.hash, ""),
        filename: asStr(row.filename, "file"),
        mime_type: asStr(row.mime_type, "application/octet-stream"),
        size_bytes: asNum(row.size_bytes, 0),
        created_at: asStr(row.created_at, new Date().toISOString()),
      } satisfies RawAttachmentRow as unknown as Record<string, unknown>;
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
      return state.workspaces[String(pk[0])] as unknown as Record<string, unknown> | undefined;
    case "nodes":
      return state.nodes[String(pk[0])] as unknown as Record<string, unknown> | undefined;
    case "models":
      return state.models[String(pk[0])] as unknown as Record<string, unknown> | undefined;
    case "node_models":
      return state.node_models[`${pk[0]}:${pk[1]}`] as unknown as Record<string, unknown> | undefined;
    case "node_props":
      return state.node_props[`${pk[0]}:${pk[1]}`] as unknown as Record<string, unknown> | undefined;
    case "container_blocks":
      return state.container_blocks[String(pk[0])] as unknown as Record<string, unknown> | undefined;
    case "attachments":
      return state.attachments[String(pk[0])] as unknown as Record<string, unknown> | undefined;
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
      else state.workspaces[id] = row as unknown as RawWorkspaceRow;
      return true;
    }
    case "nodes": {
      const id = String(pk[0]);
      if (!row) delete state.nodes[id];
      else state.nodes[id] = row as unknown as RawNodeRow;
      return true;
    }
    case "models": {
      const id = String(pk[0]);
      if (!row) delete state.models[id];
      else state.models[id] = row as unknown as RawModelRow;
      return true;
    }
    case "node_models": {
      const k = `${pk[0]}:${pk[1]}`;
      if (!row) delete state.node_models[k];
      else state.node_models[k] = row as unknown as RawNodeModelRow;
      return true;
    }
    case "node_props": {
      const k = `${pk[0]}:${pk[1]}`;
      if (!row) delete state.node_props[k];
      else state.node_props[k] = row as unknown as RawNodePropRow;
      return true;
    }
    case "container_blocks": {
      const id = String(pk[0]);
      if (!row) delete state.container_blocks[id];
      else state.container_blocks[id] = row as unknown as RawBlockRow;
      return true;
    }
    case "attachments": {
      const id = String(pk[0]);
      if (!row) delete state.attachments[id];
      else state.attachments[id] = row as unknown as RawAttachmentRow;
      return true;
    }
    default:
      return false;
  }
}

function mergeRowThreeWay(
  base: Record<string, unknown> | null,
  local: Record<string, unknown>,
  remote: Record<string, unknown>,
): { merged: Record<string, unknown>; changed: boolean } {
  const merged: Record<string, unknown> = { ...local };
  let changed = false;
  if (!base) return { merged, changed };
  for (const [k, remoteVal] of Object.entries(remote)) {
    const baseVal = base[k];
    const localVal = local[k];
    const remoteChanged = !Object.is(remoteVal, baseVal);
    const localChanged = !Object.is(localVal, baseVal);
    if (remoteChanged && !localChanged) {
      merged[k] = remoteVal;
      if (!Object.is(localVal, remoteVal)) changed = true;
    }
  }
  return { merged, changed };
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
      const { merged, changed } = mergeRowThreeWay(pending.base, localCurrent, remoteNorm);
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
      url: `relay-blob://${state.profile.vaultUid}/${a.hash}`,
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

  try {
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

    // 1. Fresh device: try compacted encrypted checkpoint snapshot first.
    if (state.pulledSeq === 0 && headInfo.snapshot_seq > 0) {
      const snap = await relay.getSnapshot(profile.vaultUid, keys);
      if (snap) {
        applyDecryptedBatch(state, snap.plaintext);
        if (snap.through_seq > state.pulledSeq) state.pulledSeq = snap.through_seq;
      }
    }

    // 2. Pull any deltas newer than pulledSeq using unfiltered rawCount / lastSeq.
    await pullRemoteDeltas(relay, state, keys);

    // 3. Download any missing attachments referenced by pulled rows.
    for (const h of Object.values(state.attachments).map((a) => a.hash)) {
      if (h.length !== 64 || (await hasLocalRelayBlob(profile.vaultUid, h))) continue;
      try {
        const bytes = await relay.getEncryptedBlob(profile.vaultUid, keys, h);
        await putLocalRelayBlob(profile.vaultUid, h, bytes);
      } catch {
        // retry on next sync round
      }
    }

    // 4. Upload any newly attached encrypted blobs.
    if (state.pendingBlobHashes.length > 0) {
      const remaining: string[] = [];
      for (const h of state.pendingBlobHashes) {
        const bytes = await getLocalRelayBlob(profile.vaultUid, h);
        if (!bytes) continue;
        try {
          await relay.putEncryptedBlob(profile.vaultUid, keys, h, bytes);
        } catch {
          remaining.push(h);
        }
      }
      state.pendingBlobHashes = remaining;
    }

    // 5. Push pending local edits as one encrypted delta envelope.
    if (state.pendingChanges.length > 0) {
      const batch = state.pendingChanges.slice();
      const maxSeq = batch[batch.length - 1]!.seq;
      const plaintext = JSON.stringify({
        kind: "delta",
        device_id: profile.deviceId,
        batch_seq: maxSeq,
        changes: batch,
        events: [],
      });
      const prevPulledSeq = state.pulledSeq;
      const seq = await relay.pushDelta(profile.vaultUid, keys, profile.deviceId, plaintext);
      if (seq === prevPulledSeq + 1) {
        state.pulledSeq = seq;
        state.pendingChanges = state.pendingChanges.filter((c) => c.seq > maxSeq);
      } else {
        // Another device committed delta(s) between our pull and push: keep `pulledSeq`
        // unchanged and pull immediately while `batch` stays visible for 3-way merge.
        try {
          await pullRemoteDeltas(relay, state, keys);
        } finally {
          state.pendingChanges = state.pendingChanges.filter((c) => c.seq > maxSeq);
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
      recordPendingChange(state, "workspaces", [wsId], ws as unknown as Record<string, unknown>, null, true);
    }

    state.lastOk = Math.floor(Date.now() / 1000);
    state.lastError = "";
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
