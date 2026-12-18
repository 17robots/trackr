import * as SecureStore from "expo-secure-store";
import type { SavedServer, ServerMeta } from "./types";

const SERVERS_KEY = "trackr.mobile.servers.v1";
const ACTIVE_SERVER_KEY = "trackr.mobile.activeServer.v1";
const FAVORITES_KEY = "trackr.mobile.favorites.v1";
const RECENTS_KEY = "trackr.mobile.recents.v1";

export async function loadSavedServers(): Promise<{
  servers: SavedServer[];
  activeId: string | null;
}> {
  try {
    const raw = await SecureStore.getItemAsync(SERVERS_KEY);
    const activeId = await SecureStore.getItemAsync(ACTIVE_SERVER_KEY);
    const servers = raw ? (JSON.parse(raw) as SavedServer[]) : [];
    const list = Array.isArray(servers) ? servers : [];
    return {
      servers: list,
      activeId: activeId && list.some((s) => s.id === activeId) ? activeId : list[0]?.id ?? null,
    };
  } catch {
    return { servers: [], activeId: null };
  }
}

export async function saveSavedServers(
  servers: SavedServer[],
  activeId: string | null,
): Promise<void> {
  await SecureStore.setItemAsync(SERVERS_KEY, JSON.stringify(servers));
  if (activeId) {
    await SecureStore.setItemAsync(ACTIVE_SERVER_KEY, activeId);
  } else {
    await SecureStore.deleteItemAsync(ACTIVE_SERVER_KEY);
  }
}

export async function loadFavoriteIds(scopeKey: string): Promise<number[]> {
  try {
    const raw = await SecureStore.getItemAsync(FAVORITES_KEY);
    if (!raw) return [];
    const map = JSON.parse(raw) as Record<string, number[]>;
    const list = map?.[scopeKey];
    return Array.isArray(list) ? list.filter((n) => typeof n === "number") : [];
  } catch {
    return [];
  }
}

export async function saveFavoriteIds(scopeKey: string, ids: number[]): Promise<void> {
  try {
    const raw = await SecureStore.getItemAsync(FAVORITES_KEY);
    const map: Record<string, number[]> = raw ? (JSON.parse(raw) as Record<string, number[]>) : {};
    map[scopeKey] = ids;
    await SecureStore.setItemAsync(FAVORITES_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export async function loadRecentIds(scopeKey: string): Promise<number[]> {
  try {
    const raw = await SecureStore.getItemAsync(RECENTS_KEY);
    if (!raw) return [];
    const map = JSON.parse(raw) as Record<string, number[]>;
    const list = map?.[scopeKey];
    return Array.isArray(list) ? list.filter((n) => typeof n === "number") : [];
  } catch {
    return [];
  }
}

export async function saveRecentIds(scopeKey: string, ids: number[]): Promise<void> {
  try {
    const raw = await SecureStore.getItemAsync(RECENTS_KEY);
    const map: Record<string, number[]> = raw ? (JSON.parse(raw) as Record<string, number[]>) : {};
    map[scopeKey] = ids.slice(0, 12);
    await SecureStore.setItemAsync(RECENTS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function normalizeServerUrl(raw: string): string {
  let u = raw.trim().replace(/\/+$/, "");
  if (!u) return "";
  if (!/^https?:\/\//i.test(u)) {
    const isLocalOrIp =
      /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.|\[?::1\]?)/i.test(u) ||
      /:\d+$/.test(u);
    u = isLocalOrIp ? `http://${u}` : `https://${u}`;
  }
  // Strip trailing /v/<vault> if the user pasted a vault URL; preserve origin
  try {
    const parsed = new URL(u);
    return parsed.origin;
  } catch {
    return u.replace(/\/v\/[^/]+.*$/, "");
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

export async function probeServerUrl(
  url: string,
  token?: string,
  timeoutMs = 6000,
): Promise<{ url: string; latencyMs: number; meta: ServerMeta } | null> {
  const clean = normalizeServerUrl(url);
  if (!clean) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = Date.now();
  try {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${clean}/api/v1/meta?_live=1`, {
      method: "GET",
      headers,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const meta = (await res.json()) as ServerMeta;
    if (!meta || typeof meta !== "object") return null;
    return { url: clean, latencyMs: Date.now() - start, meta };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function pickReachableServerUrl(
  urls: string[],
  token?: string,
): Promise<{ url: string; latencyMs: number; meta: ServerMeta } | null> {
  const unique = Array.from(new Set(urls.map(normalizeServerUrl).filter(Boolean)));
  if (unique.length === 0) return null;
  const results = await Promise.all(unique.map((u) => probeServerUrl(u, token)));
  const ok = results.filter(
    (r): r is { url: string; latencyMs: number; meta: ServerMeta } => r !== null,
  );
  if (ok.length === 0) return null;
  ok.sort((a, b) => a.latencyMs - b.latencyMs);
  return ok[0];
}
