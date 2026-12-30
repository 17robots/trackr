// Lightweight registry for:
// 1. Pure local-only vaults stored in this device's IndexedDB (`local://<id>`)
//    with zero server and zero login (ideal for mobile PWAs & offline browsers).
// 2. Spotify-style "Available Offline" vaults on mobile/web browsers synced
//    directly against `trackr serve`.

let localRelayVaultDeleter: ((vaultUid: string) => void) | null = null;

/** Registered by `relayLocalStore.ts` when loaded so local vault removal runs synchronously without eager bundle coupling. */
export function registerLocalRelayVaultDeleter(fn: (vaultUid: string) => void): void {
  localRelayVaultDeleter = fn;
}

export interface LocalDeviceVault {
  id: string;
  title: string;
  url: string;
  createdAt: number;
}

export interface MobileOfflineMeta {
  url: string;
  title: string;
  enabledAt: number;
  lastSyncedAt: number;
  nodeCount: number;
}

const LOCAL_VAULTS_KEY = "trackr.localDeviceVaults.v1";
const MOBILE_OFFLINE_KEY = "trackr.mobileOfflineVaults.v1";

const localVaultListeners = new Set<() => void>();
const mobileOfflineListeners = new Set<() => void>();

function notifyLocalVaults() {
  for (const fn of localVaultListeners) fn();
}

function notifyMobileOffline() {
  for (const fn of mobileOfflineListeners) fn();
}

export function subscribeLocalDeviceVaults(fn: () => void): () => void {
  localVaultListeners.add(fn);
  return () => localVaultListeners.delete(fn);
}

export function subscribeMobileOffline(fn: () => void): () => void {
  mobileOfflineListeners.add(fn);
  return () => mobileOfflineListeners.delete(fn);
}

export function isLocalVaultUrl(url: string | undefined): boolean {
  return (url ?? "").trim().toLowerCase().startsWith("local://");
}

export function isRelayVaultUrl(url: string | undefined): boolean {
  return (url ?? "").trim().toLowerCase().startsWith("relay://");
}

export function localVaultIdFromUrl(url: string): string {
  return url.trim().replace(/^local:\/\//i, "").replace(/\/+$/, "");
}

export function normUrl(url: string | undefined): string {
  return (url ?? "").trim().replace(/\/+$/, "");
}

function makeLocalId(): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `lv_${hex}`;
}

export function loadLocalDeviceVaults(): LocalDeviceVault[] {
  try {
    const raw = localStorage.getItem(LOCAL_VAULTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (v): v is LocalDeviceVault =>
        Boolean(v) && typeof v.id === "string" && typeof v.title === "string" && typeof v.url === "string",
    );
  } catch {
    return [];
  }
}

function saveLocalDeviceVaults(list: LocalDeviceVault[]): void {
  try {
    if (list.length === 0) localStorage.removeItem(LOCAL_VAULTS_KEY);
    else localStorage.setItem(LOCAL_VAULTS_KEY, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
  notifyLocalVaults();
}

export function createLocalDeviceVault(rawTitle: string): LocalDeviceVault {
  const title = rawTitle.trim() || "Personal";
  const id = makeLocalId();
  const entry: LocalDeviceVault = {
    id,
    title,
    url: `local://${id}`,
    createdAt: Date.now(),
  };
  saveLocalDeviceVaults([...loadLocalDeviceVaults(), entry]);
  return entry;
}

export function renameLocalDeviceVault(id: string, rawTitle: string): void {
  const title = rawTitle.trim();
  if (!title) return;
  const list = loadLocalDeviceVaults();
  let changed = false;
  const next = list.map((v) => {
    if (v.id === id && v.title !== title) {
      changed = true;
      return { ...v, title };
    }
    return v;
  });
  if (changed) saveLocalDeviceVaults(next);
}

export function removeLocalDeviceVault(id: string): void {
  const list = loadLocalDeviceVaults();
  const next = list.filter((v) => v.id !== id);
  if (next.length !== list.length) saveLocalDeviceVaults(next);
  const uid = `local:${id}`;
  if (localRelayVaultDeleter) {
    localRelayVaultDeleter(uid);
  } else {
    void import("./relayLocalStore").then((m) => m.deleteLocalRelayVaultData(uid));
  }
}

/** Picks the next vault URL to switch to after removing an active local vault, or "" for a fresh empty state. */
export function selectFallbackVaultAfterLocalRemoval(opts: {
  removedUrl: string;
  remainingLocalVaults: ReadonlyArray<{ url: string }>;
  savedVaults: ReadonlyArray<{ url: string }>;
  hostOrigin?: string;
}): string {
  const removedNorm = normUrl(opts.removedUrl).toLowerCase();
  const nextLocal = opts.remainingLocalVaults.find(
    (v) => normUrl(v.url) && normUrl(v.url).toLowerCase() !== removedNorm,
  );
  if (nextLocal) return normUrl(nextLocal.url);
  const nextSaved = opts.savedVaults.find(
    (v) => normUrl(v.url) && normUrl(v.url).toLowerCase() !== removedNorm,
  );
  if (nextSaved) return normUrl(nextSaved.url);
  const host = normUrl(opts.hostOrigin);
  if (host && host.toLowerCase() !== removedNorm) return host;
  return "";
}

export function listMobileOfflineVaults(): Record<string, MobileOfflineMeta> {
  try {
    const raw = localStorage.getItem(MOBILE_OFFLINE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as Record<string, MobileOfflineMeta>;
  } catch {
    return {};
  }
}

export function isMobileOfflineEnabled(vaultUrl: string): boolean {
  const key = normUrl(vaultUrl);
  if (!key || isLocalVaultUrl(key) || key.toLowerCase().startsWith("relay://")) return false;
  return Boolean(listMobileOfflineVaults()[key]);
}

export function getMobileOfflineMeta(vaultUrl: string): MobileOfflineMeta | null {
  const key = normUrl(vaultUrl);
  return listMobileOfflineVaults()[key] ?? null;
}

export function setMobileOfflineMeta(vaultUrl: string, meta: MobileOfflineMeta | null): void {
  const key = normUrl(vaultUrl);
  if (!key) return;
  const all = listMobileOfflineVaults();
  if (!meta) {
    if (!(key in all)) return;
    delete all[key];
  } else {
    all[key] = { ...meta, url: key };
  }
  try {
    if (Object.keys(all).length === 0) localStorage.removeItem(MOBILE_OFFLINE_KEY);
    else localStorage.setItem(MOBILE_OFFLINE_KEY, JSON.stringify(all));
  } catch {
    // ignore quota errors
  }
  notifyMobileOffline();
}
