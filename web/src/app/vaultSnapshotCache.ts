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

export function snapshotKeyFor(url: string, workspaceId?: number): string {
  return `${url}::${workspaceId ?? "default"}`;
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

export async function readVaultSnapshot(url: string, workspaceId?: number): Promise<VaultSnapshot | null> {
  const db = await openCacheDb();
  if (!db) return null;
  const key = snapshotKeyFor(url, workspaceId);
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

export async function writeVaultSnapshot(snap: Omit<VaultSnapshot, "key" | "savedAt" | "approxBytes">): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  const savedAt = Date.now();
  const specificKey = snapshotKeyFor(snap.url, snap.workspaceId);
  const specific: VaultSnapshot = {
    ...snap,
    key: specificKey,
    savedAt,
  };
  try {
    specific.approxBytes = JSON.stringify(specific).length * 2;
  } catch {
    specific.approxBytes = 0;
  }
  // Store a tiny pointer for the default lookup instead of duplicating the full vault payload.
  const fallbackPointer: VaultSnapshotPointer = {
    key: snapshotKeyFor(snap.url, undefined),
    pointerKey: specificKey,
    savedAt,
  };
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(specific);
      store.put(fallbackPointer);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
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
            try {
              approxBytes = JSON.stringify(rec).length * 2;
            } catch {
              approxBytes = 0;
            }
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
