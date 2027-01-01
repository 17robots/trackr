import { Directory, File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { fnv1aHex, type SavedServer, type ServerMeta } from "./types";

// Legacy SecureStore keys (migrated transparently into Paths.document metadata + per-server SecureStore tokens)
const LEGACY_SERVERS_KEY = "trackr.mobile.servers.v1";
const LEGACY_ACTIVE_SERVER_KEY = "trackr.mobile.activeServer.v1";
const LEGACY_FAVORITES_KEY = "trackr.mobile.favorites.v1";
const LEGACY_RECENTS_KEY = "trackr.mobile.recents.v1";

const TOKEN_KEY_PREFIX = "trackr.token.";
const META_DIR_NAME = "trackr-meta";
const SERVERS_META_FILE = "servers_v2.json";
const FAVORITES_META_FILE = "favorites_v2.json";
const RECENTS_META_FILE = "recents_v2.json";
const LAST_WS_META_FILE = "last_ws_v1.json";

export const LOCAL_SERVER_ID = "local-device";
export const LOCAL_SERVER_URL = "local://device";

export function isLocalServer(srv: SavedServer | null | undefined): boolean {
  return Boolean(srv && (srv.id === LOCAL_SERVER_ID || srv.activeUrl === LOCAL_SERVER_URL));
}

const SECURE_STORE_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export function legacyTokenKeyFor(serverId: string): string {
  const safe = (serverId || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "default";
  return `${TOKEN_KEY_PREFIX}${safe}`;
}

/**
 * Collision-free SecureStore key for a serverId, even when long Tailscale/MagicDNS
 * hostnames (>= 55 chars) share a common prefix.
 */
export function tokenKeyFor(serverId: string): string {
  const raw = serverId || "";
  const safe = raw.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 48) || "default";
  return `${TOKEN_KEY_PREFIX}${safe}_${fnv1aHex(raw)}`;
}

function metaDir(): Directory {
  const dir = new Directory(Paths.document, META_DIR_NAME);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function metaFile(name: string): File {
  return new File(metaDir(), name);
}

async function readJsonFile<T>(name: string, fallback: T): Promise<T> {
  try {
    const file = metaFile(name);
    if (!file.exists) return fallback;
    const raw = await file.text();
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

let serversLockChain: Promise<unknown> = Promise.resolve();
const metaFileLocks = new Map<string, Promise<unknown>>();

function withServersLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = serversLockChain.then(fn, fn);
  serversLockChain = next.catch(() => {});
  return next;
}

function withMetaFileLock<T>(fileName: string, fn: () => Promise<T>): Promise<T> {
  const prev = metaFileLocks.get(fileName) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const settled = next.catch(() => {});
  metaFileLocks.set(fileName, settled);
  void settled.finally(() => {
    if (metaFileLocks.get(fileName) === settled) {
      metaFileLocks.delete(fileName);
    }
  });
  return next;
}

async function writeJsonFileAsync(name: string, value: unknown): Promise<void> {
  const json = JSON.stringify(value);
  const dir = metaDir();
  const target = new File(dir, name);
  const tmp = new File(
    dir,
    `${name}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`,
  );
  if (
    typeof (tmp as { write?: unknown }).write === "function" &&
    typeof (tmp as { move?: unknown }).move === "function"
  ) {
    try {
      await tmp.write(json);
      await tmp.move(target, { overwrite: true });
      return;
    } catch {
      try {
        if (tmp.exists) tmp.delete();
      } catch {
        // ignore temp cleanup failure
      }
    }
  }
  if (typeof (target as { write?: unknown }).write === "function") {
    try {
      await target.write(json);
    } catch {
      // non-fatal
    }
    return;
  }
  try {
    tmp.writeSync(json);
    tmp.moveSync(target, { overwrite: true });
    return;
  } catch {
    try {
      if (tmp.exists) tmp.delete();
    } catch {
      // ignore temp cleanup failure
    }
  }
  try {
    target.writeSync(json);
  } catch {
    // non-fatal
  }
}

type StoredServerMeta = Omit<SavedServer, "token">;

interface StoredServersPayload {
  servers: StoredServerMeta[];
  activeId: string | null;
}

async function loadSavedServersUnlocked(): Promise<{
  servers: SavedServer[];
  activeId: string | null;
}> {
  try {
    const file = metaFile(SERVERS_META_FILE);
    if (file.exists) {
      const payload = await readJsonFile<StoredServersPayload>(SERVERS_META_FILE, {
        servers: [],
        activeId: null,
      });
      const metaList = Array.isArray(payload.servers) ? payload.servers : [];
      const servers: SavedServer[] = await Promise.all(
        metaList.map(async (m) => {
          let token = "";
          const key = tokenKeyFor(m.id);
          try {
            token = (await SecureStore.getItemAsync(key)) ?? "";
            if (!token) {
              const legacyKey = legacyTokenKeyFor(m.id);
              if (legacyKey !== key) {
                const legacyToken = (await SecureStore.getItemAsync(legacyKey)) ?? "";
                if (legacyToken) {
                  token = legacyToken;
                  // Transparently migrate token to collision-free hashed key without deleting
                  // legacy key yet (another pre-upgrade colliding account may still read it).
                  await SecureStore.setItemAsync(key, legacyToken, SECURE_STORE_OPTS).catch(
                    () => {},
                  );
                }
              }
            }
          } catch {
            token = "";
          }
          return { ...m, token };
        }),
      );
      const activeId =
        payload.activeId && servers.some((s) => s.id === payload.activeId)
          ? payload.activeId
          : servers[0]?.id ?? null;
      return { servers, activeId };
    }

    // Transparent one-time migration from legacy SecureStore blob
    const raw = await SecureStore.getItemAsync(LEGACY_SERVERS_KEY);
    const legacyActiveId = await SecureStore.getItemAsync(LEGACY_ACTIVE_SERVER_KEY);
    if (!raw) return { servers: [], activeId: null };
    const parsed = JSON.parse(raw) as SavedServer[];
    const list = Array.isArray(parsed) ? parsed : [];
    const activeId =
      legacyActiveId && list.some((s) => s.id === legacyActiveId)
        ? legacyActiveId
        : list[0]?.id ?? null;

    await saveSavedServersUnlocked(list, activeId);
    // Clean up legacy SecureStore entries once migrated
    await SecureStore.deleteItemAsync(LEGACY_SERVERS_KEY).catch(() => {});
    await SecureStore.deleteItemAsync(LEGACY_ACTIVE_SERVER_KEY).catch(() => {});
    return { servers: list, activeId };
  } catch {
    return { servers: [], activeId: null };
  }
}

export async function loadSavedServers(): Promise<{
  servers: SavedServer[];
  activeId: string | null;
}> {
  return withServersLock(() => loadSavedServersUnlocked());
}

async function saveSavedServersUnlocked(
  servers: SavedServer[],
  activeId: string | null,
): Promise<void> {
  // Identify removed servers so we can delete their SecureStore tokens
  const prev = await readJsonFile<StoredServersPayload>(SERVERS_META_FILE, {
    servers: [],
    activeId: null,
  });
  const nextIds = new Set(servers.map((s) => s.id));
  const remainingLegacyKeys = new Set(servers.map((s) => legacyTokenKeyFor(s.id)));
  for (const old of prev.servers ?? []) {
    if (!nextIds.has(old.id)) {
      const oldKey = tokenKeyFor(old.id);
      await SecureStore.deleteItemAsync(oldKey).catch(() => {});
      const oldLegacyKey = legacyTokenKeyFor(old.id);
      if (oldLegacyKey !== oldKey && !remainingLegacyKeys.has(oldLegacyKey)) {
        await SecureStore.deleteItemAsync(oldLegacyKey).catch(() => {});
      }
    }
  }

  // Write per-server tokens to SecureStore (each well under the 2048-byte limit)
  const legacyCleanupBlocklist = new Set<string>();
  for (const srv of servers) {
    const key = tokenKeyFor(srv.id);
    const legacyKey = legacyTokenKeyFor(srv.id);
    if (srv.token && srv.token.trim()) {
      try {
        await SecureStore.setItemAsync(key, srv.token, SECURE_STORE_OPTS);
      } catch {
        // Keep legacy key intact if writing the hashed key failed
        legacyCleanupBlocklist.add(legacyKey);
      }
    } else {
      await SecureStore.deleteItemAsync(key).catch(() => {});
    }
  }
  // Clean up migrated legacy keys once all active servers sharing them are stored under hashed keys
  for (const srv of servers) {
    const key = tokenKeyFor(srv.id);
    const legacyKey = legacyTokenKeyFor(srv.id);
    if (legacyKey !== key && !legacyCleanupBlocklist.has(legacyKey)) {
      await SecureStore.deleteItemAsync(legacyKey).catch(() => {});
    }
  }

  // Write non-secret metadata atomically to Paths.document JSON
  const stripped: StoredServerMeta[] = servers.map(({ token: _tok, ...rest }) => rest);
  await writeJsonFileAsync(SERVERS_META_FILE, {
    servers: stripped,
    activeId: activeId && nextIds.has(activeId) ? activeId : stripped[0]?.id ?? null,
  });
}

export async function saveSavedServers(
  servers: SavedServer[],
  activeId: string | null,
): Promise<void> {
  return withServersLock(() => saveSavedServersUnlocked(servers, activeId));
}

export async function ensureLocalServer(): Promise<SavedServer> {
  return withServersLock(async () => {
    const { servers, activeId } = await loadSavedServersUnlocked();
    const existing = servers.find((s) => isLocalServer(s));
    if (existing) return existing;

    const localServer: SavedServer = {
      id: LOCAL_SERVER_ID,
      name: "On This Device",
      urls: [LOCAL_SERVER_URL],
      activeUrl: LOCAL_SERVER_URL,
      mode: "vaults",
      activeVault: "local",
      activeVaultTitle: "Local Vault",
      vaults: [
        {
          name: "local",
          title: "Local Vault",
          path: "/v/local",
          role: "owner",
        },
      ],
      token: "",
      username: "local",
      addedAt: Date.now(),
    };

    const nextServers = [...servers, localServer];
    await saveSavedServersUnlocked(nextServers, activeId ?? localServer.id);
    return localServer;
  });
}

export async function updateServerUrls(
  serverId: string,
  urls: string[],
): Promise<SavedServer[]> {
  return withServersLock(async () => {
    const { servers, activeId } = await loadSavedServersUnlocked();
    if (serverId === LOCAL_SERVER_ID) {
      return servers;
    }
    const cleanUrls = Array.from(new Set(urls.map(normalizeServerUrl).filter(Boolean)));
    if (cleanUrls.length === 0) {
      return servers;
    }
    let changed = false;
    const next = servers.map((srv) => {
      if (srv.id !== serverId) return srv;
      changed = true;
      const nextActiveUrl = cleanUrls.includes(srv.activeUrl) ? srv.activeUrl : cleanUrls[0];
      return {
        ...srv,
        urls: cleanUrls,
        activeUrl: nextActiveUrl,
      };
    });
    if (changed) {
      await saveSavedServersUnlocked(next, activeId);
    }
    return next;
  });
}

function legacySingleColonKey(scopeKey: string): string | null {
  const idx = scopeKey.indexOf("::");
  if (idx < 0) return null;
  return `${scopeKey.slice(0, idx)}:${scopeKey.slice(idx + 2)}`;
}

export async function loadFavoriteIds(scopeKey: string): Promise<number[]> {
  return withMetaFileLock(FAVORITES_META_FILE, async () => {
    try {
      const file = metaFile(FAVORITES_META_FILE);
      if (!file.exists) {
        const legacy = await SecureStore.getItemAsync(LEGACY_FAVORITES_KEY).catch(() => null);
        if (legacy) {
          const map = JSON.parse(legacy) as Record<string, number[]>;
          await writeJsonFileAsync(FAVORITES_META_FILE, map);
          await SecureStore.deleteItemAsync(LEGACY_FAVORITES_KEY).catch(() => {});
          const legacyKey = legacySingleColonKey(scopeKey);
          const list = map?.[scopeKey] ?? (legacyKey ? map?.[legacyKey] : undefined);
          return Array.isArray(list) ? list.filter((n) => typeof n === "number") : [];
        }
        return [];
      }
      const map = await readJsonFile<Record<string, number[]>>(FAVORITES_META_FILE, {});
      let list = map?.[scopeKey];
      if (!Array.isArray(list)) {
        const legacyKey = legacySingleColonKey(scopeKey);
        if (legacyKey && Array.isArray(map?.[legacyKey])) {
          list = map[legacyKey];
          map[scopeKey] = list;
          delete map[legacyKey];
          await writeJsonFileAsync(FAVORITES_META_FILE, map);
        }
      }
      return Array.isArray(list) ? list.filter((n) => typeof n === "number") : [];
    } catch {
      return [];
    }
  });
}

export async function saveFavoriteIds(scopeKey: string, ids: number[]): Promise<void> {
  return withMetaFileLock(FAVORITES_META_FILE, async () => {
    try {
      const map = await readJsonFile<Record<string, number[]>>(FAVORITES_META_FILE, {});
      map[scopeKey] = ids;
      const legacyKey = legacySingleColonKey(scopeKey);
      if (legacyKey && legacyKey in map) delete map[legacyKey];
      await writeJsonFileAsync(FAVORITES_META_FILE, map);
    } catch {
      // ignore storage errors
    }
  });
}

export async function loadRecentIds(scopeKey: string): Promise<number[]> {
  return withMetaFileLock(RECENTS_META_FILE, async () => {
    try {
      const file = metaFile(RECENTS_META_FILE);
      if (!file.exists) {
        const legacy = await SecureStore.getItemAsync(LEGACY_RECENTS_KEY).catch(() => null);
        if (legacy) {
          const map = JSON.parse(legacy) as Record<string, number[]>;
          await writeJsonFileAsync(RECENTS_META_FILE, map);
          await SecureStore.deleteItemAsync(LEGACY_RECENTS_KEY).catch(() => {});
          const legacyKey = legacySingleColonKey(scopeKey);
          const list = map?.[scopeKey] ?? (legacyKey ? map?.[legacyKey] : undefined);
          return Array.isArray(list) ? list.filter((n) => typeof n === "number") : [];
        }
        return [];
      }
      const map = await readJsonFile<Record<string, number[]>>(RECENTS_META_FILE, {});
      let list = map?.[scopeKey];
      if (!Array.isArray(list)) {
        const legacyKey = legacySingleColonKey(scopeKey);
        if (legacyKey && Array.isArray(map?.[legacyKey])) {
          list = map[legacyKey];
          map[scopeKey] = list;
          delete map[legacyKey];
          await writeJsonFileAsync(RECENTS_META_FILE, map);
        }
      }
      return Array.isArray(list) ? list.filter((n) => typeof n === "number") : [];
    } catch {
      return [];
    }
  });
}

export async function saveRecentIds(scopeKey: string, ids: number[]): Promise<void> {
  return withMetaFileLock(RECENTS_META_FILE, async () => {
    try {
      const map = await readJsonFile<Record<string, number[]>>(RECENTS_META_FILE, {});
      map[scopeKey] = ids.slice(0, 12);
      const legacyKey = legacySingleColonKey(scopeKey);
      if (legacyKey && legacyKey in map) delete map[legacyKey];
      await writeJsonFileAsync(RECENTS_META_FILE, map);
    } catch {
      // ignore storage errors
    }
  });
}

function lastWsKey(serverId: string, vaultName: string): string {
  return `${serverId}::${vaultName || "single"}`;
}

export async function loadLastWorkspaceId(
  serverId: string,
  vaultName: string,
): Promise<number | undefined> {
  return withMetaFileLock(LAST_WS_META_FILE, async () => {
    const map = await readJsonFile<Record<string, number>>(LAST_WS_META_FILE, {});
    const val = map[lastWsKey(serverId, vaultName)];
    return typeof val === "number" && Number.isFinite(val) && val > 0 ? val : undefined;
  });
}

export async function saveLastWorkspaceId(
  serverId: string,
  vaultName: string,
  wsId: number,
): Promise<void> {
  if (!Number.isFinite(wsId) || wsId <= 0) return;
  return withMetaFileLock(LAST_WS_META_FILE, async () => {
    const map = await readJsonFile<Record<string, number>>(LAST_WS_META_FILE, {});
    map[lastWsKey(serverId, vaultName)] = wsId;
    await writeJsonFileAsync(LAST_WS_META_FILE, map);
  });
}

export async function clearServerMetaRecords(serverId: string): Promise<void> {
  const prefix = `${serverId}::`;
  const legacyPrefix = `${serverId}:`;
  await Promise.all(
    [FAVORITES_META_FILE, RECENTS_META_FILE, LAST_WS_META_FILE].map((fileName) =>
      withMetaFileLock(fileName, async () => {
        try {
          const map = await readJsonFile<Record<string, unknown>>(fileName, {});
          let changed = false;
          for (const k of Object.keys(map)) {
            if (k === serverId || k.startsWith(prefix) || k.startsWith(legacyPrefix)) {
              delete map[k];
              changed = true;
            }
          }
          if (changed) await writeJsonFileAsync(fileName, map);
        } catch {
          // ignore
        }
      }),
    ),
  );
}

export async function migrateServerMetaRecords(
  oldServerId: string,
  newServerId: string,
): Promise<number> {
  if (!oldServerId || !newServerId || oldServerId === newServerId) return 0;
  const prefix = `${oldServerId}::`;
  const legacyPrefix = `${oldServerId}:`;
  const counts = await Promise.all(
    [FAVORITES_META_FILE, RECENTS_META_FILE, LAST_WS_META_FILE].map((fileName) =>
      withMetaFileLock(fileName, async () => {
        let migrated = 0;
        try {
          const map = await readJsonFile<Record<string, unknown>>(fileName, {});
          let changed = false;
          for (const k of Object.keys(map)) {
            let nextKey: string | null = null;
            if (k === oldServerId) {
              nextKey = newServerId;
            } else if (k.startsWith(prefix)) {
              nextKey = `${newServerId}::${k.slice(prefix.length)}`;
            } else if (k.startsWith(legacyPrefix)) {
              nextKey = `${newServerId}::${k.slice(legacyPrefix.length)}`;
            }
            if (!nextKey) continue;
            if (!(nextKey in map)) {
              map[nextKey] = map[k];
            }
            delete map[k];
            migrated += 1;
            changed = true;
          }
          if (changed) await writeJsonFileAsync(fileName, map);
        } catch {
          // ignore
        }
        return migrated;
      }),
    ),
  );
  return counts.reduce((sum, n) => sum + n, 0);
}

export function isLocalOrPrivateHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return (
    h === "localhost" ||
    h === "::1" ||
    /^127\./.test(h) ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h)
  );
}

export function isCleartextHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:";
  } catch {
    return /^http:\/\//i.test(url.trim());
  }
}

export function normalizeServerUrl(raw: string): string {
  let u = raw.trim().replace(/\/+$/, "");
  if (!u) return "";
  if (!/^https?:\/\//i.test(u)) {
    // Reject explicit non-http/https URI schemes (e.g. javascript:, file:, ftp:, data:)
    // while still allowing host:port (e.g. localhost:7331 or 192.168.1.10:7331/v/work).
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(u) && !/^[^/:]+:\d+(\/|$)/.test(u)) {
      return "";
    }
    const hostPart = u.split("/")[0].replace(/:\d+$/, "");
    const isLocalOrIp = isLocalOrPrivateHost(hostPart);
    u = isLocalOrIp ? `http://${u}` : `https://${u}`;
  }
  // Strip trailing /v/<vault> if the user pasted a vault URL; preserve origin
  try {
    const parsed = new URL(u);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (!parsed.hostname || parsed.origin === "null") return "";
    return parsed.origin;
  } catch {
    return "";
  }
}

export function extractVaultFromUrl(raw: string): string {
  const m = raw.trim().match(/\/v\/([a-z0-9][a-z0-9_-]*)/i);
  return m ? m[1].toLowerCase() : "";
}

export function serverDisplayName(url: string): string {
  try {
    const parsed = new URL(normalizeServerUrl(url));
    return parsed.hostname.replace(/\.tail[a-z0-9]+\.ts\.net$/i, "");
  } catch {
    return url.replace(/^https?:\/\//, "");
  }
}

export interface ParsedQrServer {
  urls: string[];
  token?: string;
  vault?: string;
  name?: string;
}

export function parseTrackrQr(raw: string): ParsedQrServer | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("{")) {
    try {
      const obj = JSON.parse(trimmed) as {
        url?: string;
        urls?: string[];
        token?: string;
        vault?: string;
        name?: string;
      };
      const rawUrls = Array.isArray(obj.urls)
        ? obj.urls
        : typeof obj.url === "string"
          ? [obj.url]
          : [];
      const urls = rawUrls.map(normalizeServerUrl).filter(Boolean);
      if (urls.length === 0) return null;
      return {
        urls,
        token: typeof obj.token === "string" ? obj.token.trim() : undefined,
        vault: typeof obj.vault === "string" ? obj.vault.trim().toLowerCase() : undefined,
        name: typeof obj.name === "string" ? obj.name.trim() : undefined,
      };
    } catch {
      return null;
    }
  }

  if (trimmed.startsWith("trackr://")) {
    try {
      const qIdx = trimmed.indexOf("?");
      if (qIdx < 0) return null;
      const params = new URLSearchParams(trimmed.slice(qIdx + 1));
      const rawUrls = (params.get("urls") || params.get("url") || "").trim();
      const urls = rawUrls
        .split(",")
        .map(normalizeServerUrl)
        .filter(Boolean);
      if (urls.length === 0) return null;
      return {
        urls,
        token: (params.get("token") || "").trim() || undefined,
        vault: (params.get("vault") || "").trim().toLowerCase() || undefined,
        name: (params.get("name") || "").trim() || undefined,
      };
    } catch {
      return null;
    }
  }

  // Plain http/https URL (optionally with #trackr-token=...)
  if (/^https?:\/\//i.test(trimmed)) {
    const hashIdx = trimmed.indexOf("#");
    const basePart = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
    const hashPart = hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : "";
    let token: string | undefined;
    if (hashPart) {
      const params = new URLSearchParams(hashPart);
      token = (params.get("trackr-token") || params.get("token") || "").trim() || undefined;
    }
    const norm = normalizeServerUrl(basePart);
    if (!norm) return null;
    const vault = extractVaultFromUrl(basePart) || undefined;
    return { urls: [norm], token, vault };
  }

  return null;
}

async function fetchMetaProbe(
  cleanUrl: string,
  token: string | undefined,
  timeoutMs: number,
): Promise<{ url: string; latencyMs: number; meta: ServerMeta } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = Date.now();
  try {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${cleanUrl}/api/v1/meta?_live=1`, {
      method: "GET",
      headers,
      signal: controller.signal,
    });
    if (res.status === 401) {
      // Exposed single-vault servers return 401 {"error":"log in with an access token","login":true}
      // on unauthenticated /api/v1/meta probes; treat recognized Trackr 401s as reachable.
      try {
        const body = (await res.json()) as { error?: string; login?: boolean | string };
        if (
          body &&
          typeof body === "object" &&
          (body.login === true ||
            body.login === "account" ||
            body.login === "setup" ||
            (typeof body.error === "string" && /access token|sign in|log in/i.test(body.error)))
        ) {
          const isVaults = body.login === "account" || body.login === "setup";
          return {
            url: cleanUrl,
            latencyMs: Date.now() - start,
            meta: {
              name: "trackr",
              mode: isVaults ? "vaults" : "single",
              auth: isVaults ? "account" : "token",
              authRequired: true,
              accounts: body.login === "account" ? true : undefined,
              setup_needed: body.login === "setup" ? true : undefined,
            },
          };
        }
      } catch {
        // Non-Trackr 401 (e.g. reverse-proxy HTML page)
      }
      return null;
    }
    if (!res.ok) return null;
    const meta = (await res.json()) as ServerMeta;
    if (!meta || typeof meta !== "object") return null;
    return { url: cleanUrl, latencyMs: Date.now() - start, meta };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reachability probe on `/api/v1/meta?_live=1`.
 * Defaults to unauthenticated discovery (never transmits a Bearer token unless explicitly passed).
 */
export async function probeServerUrl(
  url: string,
  timeoutMs = 6000,
  token?: string,
): Promise<{ url: string; latencyMs: number; meta: ServerMeta } | null> {
  const clean = normalizeServerUrl(url);
  if (!clean) return null;
  return fetchMetaProbe(clean, token?.trim() || undefined, timeoutMs);
}

export interface PickServerUrlOptions {
  /** Currently active server URL; prevents silent HTTPS -> HTTP downgrade when starting with https://. */
  currentUrl?: string;
  /** Explicitly opt in to falling back from HTTPS to cleartext HTTP. */
  allowHttpDowngrade?: boolean;
}

/**
 * Picks the fastest reachable URL:
 * 1. Always probes HTTPS URLs first (unauthenticated).
 * 2. SEC-19: Never silently downgrades from HTTPS to cleartext HTTP when a Bearer token is present
 *    or when `currentUrl` is `https://`, unless `allowHttpDowngrade` is explicitly enabled or the
 *    server has no HTTPS URLs at all.
 * 3. Only sends the optional Bearer token once to the single winning URL to hydrate user/vault metadata.
 */
export async function pickReachableServerUrl(
  urls: string[],
  token?: string,
  opts?: PickServerUrlOptions,
): Promise<{ url: string; latencyMs: number; meta: ServerMeta } | null> {
  const unique = Array.from(new Set(urls.map(normalizeServerUrl).filter(Boolean)));
  if (unique.length === 0) return null;

  const httpsUrls = unique.filter((u) => u.startsWith("https://"));
  const httpUrls = unique.filter((u) => u.startsWith("http://"));

  const trimmedToken = token?.trim() ?? "";
  const hasToken = trimmedToken.length > 0;
  const currentIsHttps = Boolean(
    opts?.currentUrl && normalizeServerUrl(opts.currentUrl).startsWith("https://"),
  );

  // Refuse automatic HTTPS -> HTTP fallback whenever credentials are present alongside HTTPS
  // or when the active URL is already HTTPS, unless explicitly permitted by the user.
  const disallowImplicitHttpFallback = (httpsUrls.length > 0 && hasToken) || currentIsHttps;
  const allowHttpFallback =
    opts?.allowHttpDowngrade === true ||
    (httpsUrls.length === 0 && !currentIsHttps) ||
    (!disallowImplicitHttpFallback && opts?.allowHttpDowngrade !== false);

  const pickFastest = async (candidates: string[]) => {
    if (candidates.length === 0) return null;
    const results = await Promise.all(candidates.map((u) => probeServerUrl(u)));
    const ok = results.filter(
      (r): r is { url: string; latencyMs: number; meta: ServerMeta } => r !== null,
    );
    if (ok.length === 0) return null;
    ok.sort((a, b) => a.latencyMs - b.latencyMs);
    return ok[0];
  };

  let winner = await pickFastest(httpsUrls);
  if (!winner && allowHttpFallback) {
    winner = await pickFastest(httpUrls);
  }
  if (!winner) return null;

  if (hasToken) {
    const authed = await fetchMetaProbe(winner.url, trimmedToken, 8000);
    if (authed) return authed;
  }
  return winner;
}
