// Lightweight IndexedDB vault snapshot cache for instant cold-open hydration
// (stale-while-revalidate) and offline read fallback on mobile PWAs.

import type { Model, ModelForm, PageBlock, TrackrNode, Workspace } from "../api";

const DB_NAME = "trackr-vault-cache-v1";
const STORE_NAME = "snapshots";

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
  savedAt: number;
  approxBytes?: number;
}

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
    if (user) userScopeByOrigin.set(origin, user);
    else userScopeByOrigin.delete(origin);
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
export function estimateSnapshotBytes(snap: Pick<VaultSnapshot, "nodes" | "blocks" | "models" | "formsByModelId" | "workspace" | "serverWorkspaces">): number {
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

interface VaultSnapshotPointer {
  key: string;
  pointerKey: string;
  savedAt: number;
}

type StoredRecord = VaultSnapshot | VaultSnapshotPointer;

function isPointer(rec: StoredRecord | undefined): rec is VaultSnapshotPointer {
  return !!rec && typeof (rec as VaultSnapshotPointer).pointerKey === "string" && !("nodes" in rec);
}

let cachedDbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "key" });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => { cachedDbPromise = null; };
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

export async function readVaultSnapshot(
  url: string,
  workspaceId?: number,
  userScope?: string,
): Promise<VaultSnapshot | null> {
  const db = await openCacheDb();
  if (!db) return null;
  const key = snapshotKeyFor(url, workspaceId, userScope);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const rec = req.result as StoredRecord | undefined;
        if (!rec) {
          resolve(null);
          return;
        }
        if (isPointer(rec)) {
          const targetReq = store.get(rec.pointerKey);
          targetReq.onsuccess = () => {
            const target = targetReq.result as StoredRecord | undefined;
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

function putSnapshotRecords(
  db: IDBDatabase,
  specific: VaultSnapshot,
  fallbackPointer: VaultSnapshotPointer,
): Promise<"ok" | "quota" | "error"> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(specific);
      store.put(fallbackPointer);
      tx.oncomplete = () => resolve("ok");
      tx.onerror = () => resolve(isQuotaError(tx.error) ? "quota" : "error");
      tx.onabort = () => resolve(isQuotaError(tx.error) ? "quota" : "error");
    } catch (err) {
      resolve(isQuotaError(err) ? "quota" : "error");
    }
  });
}

async function evictOldestSnapshot(db: IDBDatabase, protectKeys: Set<string>): Promise<boolean> {
  const all = await new Promise<StoredRecord[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredRecord[] | undefined) ?? []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
  const candidates = all
    .filter((rec): rec is VaultSnapshot => !isPointer(rec) && !protectKeys.has(rec.key))
    .sort((a, b) => (a.savedAt ?? 0) - (b.savedAt ?? 0));
  if (candidates.length === 0) return false;
  const victim = candidates[0]!;
  const keysToDelete = new Set<string>([victim.key]);
  for (const rec of all) {
    if (isPointer(rec) && rec.pointerKey === victim.key && !protectKeys.has(rec.key)) {
      keysToDelete.add(rec.key);
    }
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const k of keysToDelete) store.delete(k);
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
  const specific: VaultSnapshot = {
    ...snap,
    key: specificKey,
    savedAt,
    approxBytes: estimateSnapshotBytes(snap),
  };
  // Store a tiny pointer for the default lookup instead of duplicating the full vault payload.
  const fallbackKey = snapshotKeyFor(snap.url, undefined, userScope);
  const fallbackPointer: VaultSnapshotPointer = {
    key: fallbackKey,
    pointerKey: specificKey,
    savedAt,
  };
  const protectKeys = new Set([specificKey, fallbackKey]);
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await putSnapshotRecords(db, specific, fallbackPointer);
    if (res !== "quota") return;
    const evicted = await evictOldestSnapshot(db, protectKeys);
    if (!evicted) return;
  }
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

/** Lists all cached full vault snapshots stored in IndexedDB with approximate byte sizes. */
export async function listVaultSnapshots(): Promise<VaultSnapshotSummary[]> {
  const db = await openCacheDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result as StoredRecord[] | undefined) ?? [];
        const out: VaultSnapshotSummary[] = [];
        for (const rec of rows) {
          if (isPointer(rec)) continue;
          let approxBytes = typeof rec.approxBytes === "number" ? rec.approxBytes : -1;
          if (approxBytes < 0) {
            approxBytes = estimateSnapshotBytes(rec);
          }
          out.push({
            key: rec.key,
            url: rec.url,
            workspaceId: rec.workspaceId,
            title: rec.workspace?.name || rec.url,
            nodeCount: rec.nodes?.length ?? 0,
            savedAt: rec.savedAt ?? 0,
            approxBytes,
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

/** Removes all cached snapshots and pointers for a vault URL. */
export async function deleteVaultSnapshotsForUrl(url: string): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  const norm = url.trim().replace(/\/+$/, "");
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAllKeys();
      req.onsuccess = () => {
        const keys = (req.result as string[] | undefined) ?? [];
        for (const k of keys) {
          if (k === `${norm}::default` || k.startsWith(`${norm}::`)) {
            store.delete(k);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Removes all cached snapshots and pointers whose URL belongs to `origin`. */
export async function deleteVaultSnapshotsForOrigin(origin: string): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  const norm = origin.trim().replace(/\/+$/, "");
  if (!norm) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAllKeys();
      req.onsuccess = () => {
        const keys = (req.result as string[] | undefined) ?? [];
        for (const k of keys) {
          if (k.startsWith(`${norm}::`) || k.startsWith(`${norm}/`)) {
            store.delete(k);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Clears every cached vault snapshot from IndexedDB. */
export async function clearAllVaultSnapshots(): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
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
  await Promise.all([clearAllVaultSnapshots(), purgeServiceWorkerDataCache()]);
}
