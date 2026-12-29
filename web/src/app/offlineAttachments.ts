// Offline Attachment Queue: stores queued photo/file uploads in IndexedDB when
// the browser/PWA is offline, keeps synchronous metadata in localStorage for
// instant UI badges, and uploads + rewrites inline markdown URLs on reconnect.

import { HttpError, type Attachment, type TrackrClient, type TrackrNode } from "../api";
import { normUrl } from "./localVaults";
import {
  isPermanentClientRejectError,
  recordRejectedOfflineOp,
  rewriteOfflineEditUrls,
  type OfflineRejectedOp,
} from "./offlineEdits";
import { peekRelayBlobObjectUrl, RELAY_BLOB_SCHEME } from "./relayBlobCache";

const DB_NAME = "trackr-offline-attachments-v1";
const STORE_NAME = "blobs";
const META_KEY = "trackr.offlineAttachmentMeta.v1";
export const OFFLINE_ATTACHMENT_SCHEME = "trackr-offline://";

export interface OfflineAttachmentMeta {
  id: string;
  url: string;
  wsId: number;
  nodeId: number | null;
  filename: string;
  mimeType: string;
  size: number;
  createdAt: number;
}

interface StoredOfflineAttachment extends OfflineAttachmentMeta {
  blob: Blob;
}

const listeners = new Set<() => void>();
function notifyListeners() {
  for (const fn of listeners) fn();
}

export function subscribeOfflineAttachments(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const OFFLINE_OBJECT_URL_CACHE_MAX = 64;
const objectUrlCache = new Map<string, string>();

function cacheOfflineObjectUrl(id: string, objUrl: string): void {
  const existing = objectUrlCache.get(id);
  if (existing && existing !== objUrl) {
    try {
      if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(existing);
      }
    } catch {
      // ignore
    }
  }
  objectUrlCache.delete(id);
  objectUrlCache.set(id, objUrl);
  while (objectUrlCache.size > OFFLINE_OBJECT_URL_CACHE_MAX) {
    const oldest = objectUrlCache.entries().next().value as [string, string] | undefined;
    if (!oldest) break;
    objectUrlCache.delete(oldest[0]);
    try {
      if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(oldest[1]);
      }
    } catch {
      // ignore
    }
  }
}

export function listOfflineAttachmentMeta(): OfflineAttachmentMeta[] {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is OfflineAttachmentMeta =>
        Boolean(x) && typeof x.id === "string" && typeof x.url === "string" && typeof x.wsId === "number",
    );
  } catch {
    return [];
  }
}

function saveOfflineAttachmentMeta(list: OfflineAttachmentMeta[]) {
  try {
    if (list.length === 0) localStorage.removeItem(META_KEY);
    else localStorage.setItem(META_KEY, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
  notifyListeners();
}

export function countOfflineAttachmentsFor(url: string, wsId?: number | null): number {
  const u = normUrl(url);
  if (!u) return 0;
  return listOfflineAttachmentMeta().filter((m) => m.url === u && (wsId == null || m.wsId === wsId)).length;
}

/**
 * Immediately remaps persisted `OfflineAttachmentMeta` entries (and their IndexedDB records)
 * from a negative offline `tempNodeId` to the server-assigned `realNodeId` so a reload
 * mid-flush never orphans `trackr-offline://` links.
 */
export function remapOfflineAttachmentNodeId(
  serverUrl: string,
  tempNodeId: number,
  realNodeId: number,
): boolean {
  const u = normUrl(serverUrl);
  if (!u || tempNodeId === realNodeId) return false;
  const metas = listOfflineAttachmentMeta();
  const remappedIds: string[] = [];
  const next = metas.map((m) => {
    if (m.url === u && m.nodeId === tempNodeId) {
      remappedIds.push(m.id);
      return { ...m, nodeId: realNodeId };
    }
    return m;
  });
  if (remappedIds.length === 0) return false;
  saveOfflineAttachmentMeta(next);
  // Best-effort update of the corresponding IndexedDB records as well.
  void (async () => {
    for (const id of remappedIds) {
      const rec = await getRecord(id);
      if (rec && rec.nodeId === tempNodeId) {
        await putRecord({ ...rec, nodeId: realNodeId });
      }
    }
  })();
  return true;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
function openAttachmentsDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => { dbPromise = null; };
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

async function putRecord(rec: StoredOfflineAttachment): Promise<boolean> {
  const db = await openAttachmentsDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(rec);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function getRecord(id: string): Promise<StoredOfflineAttachment | null> {
  const db = await openAttachmentsDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as StoredOfflineAttachment | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function deleteRecord(id: string): Promise<void> {
  const db = await openAttachmentsDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Queues a file/photo upload in IndexedDB and returns a synthetic Attachment pointing to `trackr-offline://<id>`. */
export async function queueOfflineAttachment(
  url: string,
  wsId: number,
  file: File,
  nodeId?: number | null,
): Promise<Attachment | null> {
  const u = normUrl(url);
  const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const meta: OfflineAttachmentMeta = {
    id,
    url: u,
    wsId,
    nodeId: nodeId ?? null,
    filename: file.name || "attachment",
    mimeType: file.type || "application/octet-stream",
    size: file.size,
    createdAt: Date.now(),
  };
  const ok = await putRecord({ ...meta, blob: file });
  if (!ok) return null;
  saveOfflineAttachmentMeta([...listOfflineAttachmentMeta(), meta]);
  try {
    if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      cacheOfflineObjectUrl(id, URL.createObjectURL(file));
    }
  } catch {
    // ignore in non-browser test environments
  }
  const syntheticUrl = `${OFFLINE_ATTACHMENT_SCHEME}${id}`;
  return {
    id: -Math.floor(Date.now() % 1_000_000_000),
    workspace_id: wsId,
    node_id: nodeId ?? null,
    hash: id,
    filename: meta.filename,
    mime_type: meta.mimeType,
    size_bytes: meta.size,
    url: syntheticUrl,
    created_at: new Date(meta.createdAt).toISOString(),
  };
}

/** Synchronous lookup of a cached Object URL for `trackr-offline://<id>` or `relay-blob://<uid>/<hash>`. */
export function peekOfflineAttachmentUrl(rawUrl: string): string | null {
  if (rawUrl.startsWith(RELAY_BLOB_SCHEME)) {
    return peekRelayBlobObjectUrl(rawUrl);
  }
  if (!rawUrl.startsWith(OFFLINE_ATTACHMENT_SCHEME)) return null;
  const id = rawUrl.slice(OFFLINE_ATTACHMENT_SCHEME.length);
  const hit = objectUrlCache.get(id);
  if (!hit) return null;
  objectUrlCache.delete(id);
  objectUrlCache.set(id, hit);
  return hit;
}

/** Pre-warms in-memory Object URLs for queued offline attachments so offline photos preview after reload. */
export async function hydrateOfflineAttachmentUrls(): Promise<void> {
  const metas = listOfflineAttachmentMeta();
  if (metas.length === 0) return;
  await Promise.all(metas.map((m) => resolveOfflineAttachmentUrl(`${OFFLINE_ATTACHMENT_SCHEME}${m.id}`)));
}

/** Resolves a `trackr-offline://<id>` URL into a browser object URL if available. */
export async function resolveOfflineAttachmentUrl(rawUrl: string): Promise<string | null> {
  if (!rawUrl.startsWith(OFFLINE_ATTACHMENT_SCHEME)) return null;
  const id = rawUrl.slice(OFFLINE_ATTACHMENT_SCHEME.length);
  const cached = objectUrlCache.get(id);
  if (cached) {
    objectUrlCache.delete(id);
    objectUrlCache.set(id, cached);
    return cached;
  }
  const rec = await getRecord(id);
  if (!rec) return null;
  try {
    const obj = URL.createObjectURL(rec.blob);
    cacheOfflineObjectUrl(id, obj);
    return obj;
  } catch {
    return null;
  }
}

function revokeCachedObjectUrl(id: string) {
  const cachedObj = objectUrlCache.get(id);
  if (!cachedObj) return;
  try {
    URL.revokeObjectURL(cachedObj);
  } catch {
    // ignore
  }
  objectUrlCache.delete(id);
}

const inFlightAttachmentFlushes = new Map<string, Promise<number>>();

/**
 * Uploads queued offline attachments for `(url, wsId)` and rewrites any
 * `trackr-offline://<id>` links in the target page's body (both on the server
 * and in queued offline edits if still pending).
 */
export async function flushOfflineAttachmentsFor(
  url: string,
  wsId: number,
  client: TrackrClient,
  onNodeRewritten?: (node: TrackrNode) => void,
  tempIdMap?: Map<number, number>,
  onPlaceholderRewritten?: (placeholder: string, realUrl: string, targetNodeId: number | null) => void,
  onRejected?: (rejected: OfflineRejectedOp) => void,
): Promise<number> {
  const u = normUrl(url);
  const flightKey = `${u}::${wsId}`;
  const existing = inFlightAttachmentFlushes.get(flightKey);
  if (existing) return existing;

  const run = (async () => {
    const metas = listOfflineAttachmentMeta().filter((m) => m.url === u && m.wsId === wsId);
    if (metas.length === 0) return 0;

    let uploaded = 0;
    const completedIds = new Set<string>();

    for (const meta of metas) {
      const rec = await getRecord(meta.id);
      if (!rec) {
        revokeCachedObjectUrl(meta.id);
        completedIds.add(meta.id);
        continue;
      }
      if (meta.nodeId !== null && meta.nodeId < 0 && !tempIdMap?.has(meta.nodeId)) {
        // Target offline page hasn't been created on the server yet; wait so we don't orphan it.
        continue;
      }
      const targetNodeId =
        meta.nodeId !== null && meta.nodeId < 0
          ? (tempIdMap?.get(meta.nodeId) ?? null)
          : meta.nodeId;
      try {
        const file =
          typeof File !== "undefined"
            ? new File([rec.blob], rec.filename, { type: rec.mimeType })
            : (rec.blob as unknown as File);
        const res = await client.uploadBlob(wsId, file, rec.filename, targetNodeId);
        const placeholder = `${OFFLINE_ATTACHMENT_SCHEME}${meta.id}`;
        const realUrl = res.attachment.url;

        // Rewrite in server node body if targetNodeId exists
        if (targetNodeId && targetNodeId > 0) {
          try {
            const live = await client.getNode(wsId, targetNodeId);
            if (live.body_md && live.body_md.includes(placeholder)) {
              const nextBody = live.body_md.split(placeholder).join(realUrl);
              const updated = await client.updateNode(wsId, targetNodeId, { body_md: nextBody });
              onNodeRewritten?.(updated);
            }
          } catch {
            // Best-effort rewrite; if a queued edit still holds the placeholder, rewrite it below.
          }
        }

        // Also rewrite any pending localStorage offline edit via offlineEdits so its cache stays coherent,
        // and notify caller so in-memory conflict drafts update their URLs too.
        rewriteOfflineEditUrls(u, wsId, placeholder, realUrl);
        onPlaceholderRewritten?.(placeholder, realUrl, targetNodeId);

        await deleteRecord(meta.id);
        revokeCachedObjectUrl(meta.id);
        completedIds.add(meta.id);
        uploaded += 1;
      } catch (err) {
        if (!isPermanentClientRejectError(err)) break;
        // Permanent server rejection (e.g. 413 too large, 415/422): record & surface error instead of silently dropping.
        const status =
          err instanceof HttpError
            ? err.status
            : err && typeof err === "object" && "status" in err && typeof (err as { status?: unknown }).status === "number"
              ? (err as { status: number }).status
              : undefined;
        const rejected = recordRejectedOfflineOp({
          kind: "attachment",
          url: u,
          wsId,
          nodeId: targetNodeId ?? undefined,
          filename: meta.filename,
          reason: err instanceof Error ? err.message : String(err),
          status,
        });
        onRejected?.(rejected);
        await deleteRecord(meta.id);
        revokeCachedObjectUrl(meta.id);
        completedIds.add(meta.id);
      }
    }

    if (completedIds.size > 0) {
      saveOfflineAttachmentMeta(listOfflineAttachmentMeta().filter((m) => !completedIds.has(m.id)));
    }
    return uploaded;
  })();

  inFlightAttachmentFlushes.set(flightKey, run);
  try {
    return await run;
  } finally {
    if (inFlightAttachmentFlushes.get(flightKey) === run) {
      inFlightAttachmentFlushes.delete(flightKey);
    }
  }
}

export async function clearOfflineAttachmentsFor(url: string): Promise<void> {
  const u = normUrl(url);
  const all = listOfflineAttachmentMeta();
  const mine = all.filter((m) => m.url === u);
  for (const m of mine) {
    await deleteRecord(m.id);
    revokeCachedObjectUrl(m.id);
  }
  saveOfflineAttachmentMeta(all.filter((m) => m.url !== u));
}

export async function clearOfflineAttachmentsForOrigin(origin: string): Promise<void> {
  const clean = normUrl(origin);
  if (!clean) return;
  const all = listOfflineAttachmentMeta();
  const mine = all.filter((m) => m.url === clean || m.url.startsWith(`${clean}/`));
  for (const m of mine) {
    await deleteRecord(m.id);
    revokeCachedObjectUrl(m.id);
  }
  saveOfflineAttachmentMeta(all.filter((m) => !(m.url === clean || m.url.startsWith(`${clean}/`))));
}

export async function clearAllOfflineAttachments(): Promise<void> {
  const all = listOfflineAttachmentMeta();
  for (const m of all) {
    revokeCachedObjectUrl(m.id);
  }
  for (const id of [...objectUrlCache.keys()]) {
    revokeCachedObjectUrl(id);
  }
  saveOfflineAttachmentMeta([]);
  const db = await openAttachmentsDb();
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
