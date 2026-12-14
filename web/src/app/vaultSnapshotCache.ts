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

export async function writeVaultSnapshot(snap: Omit<VaultSnapshot, "key" | "savedAt">): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  const savedAt = Date.now();
  const specificKey = snapshotKeyFor(snap.url, snap.workspaceId);
  const specific: VaultSnapshot = {
    ...snap,
    key: specificKey,
    savedAt,
  };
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
