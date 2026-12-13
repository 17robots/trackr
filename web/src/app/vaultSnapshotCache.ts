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

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readVaultSnapshot(url: string, workspaceId?: number): Promise<VaultSnapshot | null> {
  const db = await openCacheDb();
  if (!db) return null;
  const key = snapshotKeyFor(url, workspaceId);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as VaultSnapshot | undefined) ?? null);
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
  const specific: VaultSnapshot = {
    ...snap,
    key: snapshotKeyFor(snap.url, snap.workspaceId),
    savedAt,
  };
  const fallback: VaultSnapshot = {
    ...snap,
    key: snapshotKeyFor(snap.url, undefined),
    savedAt,
  };
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(specific);
      store.put(fallback);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
