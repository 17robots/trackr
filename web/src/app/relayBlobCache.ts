// Lightweight in-memory Object URL LRU cache for `relay-blob://<vaultUid>/<hash>` URLs.
// Split out of `relayLocalStore.ts` so eager boot code (`offlineAttachments.ts`) never pulls
// IndexedDB, WebCrypto AES-GCM, or DirectRelayClient into the initial bundle.

export const RELAY_BLOB_SCHEME = "relay-blob://";
export const MAX_RELAY_OBJECT_URLS = 100;

export function blobStoreKey(vaultUid: string, hash: string): string {
  return `${vaultUid}:${hash}`;
}

export function relayBlobUrl(vaultUid: string, hash: string): string {
  return `${RELAY_BLOB_SCHEME}${vaultUid}/${hash}`;
}

export function parseRelayBlobUrl(rawUrl: string): { vaultUid: string; hash: string } | null {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed.startsWith(RELAY_BLOB_SCHEME)) return null;
  const rest = trimmed.slice(RELAY_BLOB_SCHEME.length);
  const slash = rest.lastIndexOf("/");
  if (slash <= 0 || slash >= rest.length - 1) return null;
  const vaultUid = rest.slice(0, slash);
  const hash = rest.slice(slash + 1);
  if (!vaultUid || !hash) return null;
  return { vaultUid, hash };
}

const relayBlobObjectUrls = new Map<string, string>();
const relayBlobOwnedObjectUrls = new Set<string>();
const relayBlobResolving = new Set<string>();

let blobHydrator: ((rawUrl: string) => void) | null = null;

/** Registered by `relayLocalStore.ts` when loaded so cache misses hydrate lazily from IndexedDB. */
export function registerRelayBlobHydrator(fn: (rawUrl: string) => void): void {
  blobHydrator = fn;
}

export function isRelayBlobResolving(key: string): boolean {
  return relayBlobResolving.has(key);
}

export function markRelayBlobResolving(key: string): void {
  relayBlobResolving.add(key);
}

export function unmarkRelayBlobResolving(key: string): void {
  relayBlobResolving.delete(key);
}

export function getCachedRelayBlobObjectUrl(key: string): string | undefined {
  const hit = relayBlobObjectUrls.get(key);
  if (hit) {
    relayBlobObjectUrls.delete(key);
    relayBlobObjectUrls.set(key, hit);
  }
  return hit;
}

function isRelayObjectUrlReferenced(url: string): boolean {
  for (const val of relayBlobObjectUrls.values()) {
    if (val === url) return true;
  }
  return false;
}

function safeRevokeRelayObjectUrl(url: string | undefined): void {
  if (!url || !url.startsWith("blob:")) return;
  if (!relayBlobOwnedObjectUrls.has(url)) return;
  if (isRelayObjectUrlReferenced(url)) return;
  relayBlobOwnedObjectUrls.delete(url);
  if (typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // ignore revoke errors
  }
}

export function clearRelayBlobObjectUrls(): void {
  if (relayBlobObjectUrls.size === 0 && relayBlobOwnedObjectUrls.size === 0) return;
  const urls = new Set([...relayBlobObjectUrls.values(), ...relayBlobOwnedObjectUrls]);
  relayBlobObjectUrls.clear();
  for (const url of urls) {
    safeRevokeRelayObjectUrl(url);
  }
}

export function cacheRelayBlobObjectUrl(
  vaultUid: string,
  hash: string,
  objectUrl: string,
  owned = false,
): void {
  const key = blobStoreKey(vaultUid, hash);
  if (owned && objectUrl.startsWith("blob:")) {
    relayBlobOwnedObjectUrls.add(objectUrl);
  }
  const existing = relayBlobObjectUrls.get(key);
  if (existing === objectUrl) {
    relayBlobObjectUrls.delete(key);
    relayBlobObjectUrls.set(key, existing);
    return;
  }
  if (existing) {
    relayBlobObjectUrls.delete(key);
  }
  relayBlobObjectUrls.set(key, objectUrl);
  if (existing) {
    safeRevokeRelayObjectUrl(existing);
  }
  while (relayBlobObjectUrls.size > MAX_RELAY_OBJECT_URLS) {
    const oldest = relayBlobObjectUrls.entries().next().value as [string, string] | undefined;
    if (!oldest) break;
    relayBlobObjectUrls.delete(oldest[0]);
    safeRevokeRelayObjectUrl(oldest[1]);
  }
}

export function uncacheRelayBlobObjectUrl(vaultUid: string, hash?: string): void {
  if (hash !== undefined) {
    const key = blobStoreKey(vaultUid, hash);
    const existing = relayBlobObjectUrls.get(key);
    if (existing !== undefined) {
      relayBlobObjectUrls.delete(key);
      safeRevokeRelayObjectUrl(existing);
    }
    return;
  }
  const prefix = `${vaultUid}:`;
  const removed: string[] = [];
  for (const [k, url] of Array.from(relayBlobObjectUrls.entries())) {
    if (k.startsWith(prefix)) {
      relayBlobObjectUrls.delete(k);
      removed.push(url);
    }
  }
  for (const url of new Set(removed)) {
    safeRevokeRelayObjectUrl(url);
  }
}

/** Synchronous lookup of a cached browser Object URL for `relay-blob://<vaultUid>/<hash>`. */
export function peekRelayBlobObjectUrl(rawUrl: string): string | null {
  const parsed = parseRelayBlobUrl(rawUrl);
  if (!parsed) return null;
  const key = blobStoreKey(parsed.vaultUid, parsed.hash);
  const hit = getCachedRelayBlobObjectUrl(key);
  if (hit) return hit;
  if (!relayBlobResolving.has(key) && blobHydrator) {
    blobHydrator(rawUrl);
  }
  return null;
}
