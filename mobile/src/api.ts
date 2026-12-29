import { Linking } from "react-native";
import { File } from "expo-file-system";
import { getOfflineAttachmentLocalUri } from "./cache";
import { normalizeServerUrl } from "./hosts";
import type {
  AiProvidersResponse,
  AiResponse,
  Attachment,
  AutomationRun,
  CommunityRegistryResponse,
  ConnectionInfo,
  ConnectionInputDef,
  ConnectionOutputDef,
  ConnectionResources,
  IntegrationPackInfo,
  IntegrationPackManifest,
  SaveConnectionInputPayload,
  SaveConnectionOutputPayload,
  TestConnectionInputResult,
  TestConnectionOutputResult,
  MadePage,
  Model,
  MoveTo,
  MovedPages,
  NewPageInput,
  PageBlock,
  PageShareConfig,
  PageSharePatch,
  PresenceViewer,
  PropValue,
  PublicAuthProvider,
  PublishPushResult,
  SavedServer,
  SecretInfo,
  ServerMeta,
  ServerUser,
  ServerVault,
  SyncDeviceInfo,
  TrackrNode,
  TrashRestored,
  TrashStep,
  TrashedBlock,
  UpsertConnectionInput,
  Workspace,
  WorkspaceBootstrapResponse,
} from "./types";

export class TrackrHttpError extends Error {
  readonly status: number;
  readonly login?: string;
  readonly viewOnly?: boolean;

  constructor(message: string, status: number, login?: string, viewOnly?: boolean) {
    super(message);
    this.name = "TrackrHttpError";
    this.status = status;
    this.login = login;
    this.viewOnly = viewOnly;
  }
}

function throwHttpError(text: string, status: number): never {
  try {
    const parsed = JSON.parse(text) as {
      error?: string;
      login?: string;
      view_only?: boolean;
    };
    throw new TrackrHttpError(
      parsed.error || text || `HTTP ${status}`,
      status,
      parsed.login,
      Boolean(parsed.view_only),
    );
  } catch (e) {
    if (e instanceof TrackrHttpError) throw e;
    throw new TrackrHttpError(text || `HTTP ${status}`, status);
  }
}

/**
 * Returns the base URL for vault-scoped API endpoints:
 * - Multi-vault server (`mode === "vaults"`): `<origin>/v/<activeVault>`
 * - Single-vault server (`mode === "single"`): `<origin>`
 */
export function vaultApiBase(server: SavedServer): string {
  const origin = server.activeUrl.replace(/\/+$/, "");
  if (server.mode === "vaults" && server.activeVault) {
    return `${origin}/v/${encodeURIComponent(server.activeVault)}`;
  }
  return origin;
}

export function authHeaders(token?: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (token && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

/**
 * Strictly validates an external URL before handing it to `Linking.openURL`.
 * Allows only `https:`, `http:`, and clean single-address `mailto:` links
 * (no query params, CRLF, or header injection).
 */
export function isSafeExternalUrl(raw: string): string | null {
  const trimmed = (raw || "").trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return null;
  if (/^mailto:/i.test(trimmed)) {
    const addr = trimmed.slice("mailto:".length);
    // Reject query strings, fragments, commas/semicolons, whitespace, or suspicious chars
    if (!addr || /[?#,\s;<>()[\]\\]/.test(addr)) return null;
    if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(addr)) {
      return null;
    }
    return `mailto:${addr}`;
  }
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
    ? trimmed
    : trimmed.includes(".") && !trimmed.includes(" ")
      ? `https://${trimmed}`
      : "";
  if (!withScheme) return null;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export async function openSafeExternalUrl(raw: string): Promise<boolean> {
  const safe = isSafeExternalUrl(raw);
  if (!safe) return false;
  try {
    await Linking.openURL(safe);
    return true;
  } catch {
    return false;
  }
}

export const AI_REQUEST_TIMEOUT_MS = 95_000;
export const AUTOMATION_RUN_TIMEOUT_MS = 100_000;

export interface ConnectionTestResult {
  ok: boolean;
  status?: number;
  message?: string;
  error?: string;
  latency_ms?: number;
  model?: string;
  models?: string[];
  account_label?: string;
}

async function jsonRequest<T>(
  url: string,
  opts: {
    method?: string;
    token?: string;
    body?: unknown;
    timeoutMs?: number;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const controller = new AbortController();
  const extSignal = opts.signal;
  const onExtAbort = () => controller.abort(extSignal?.reason);
  if (extSignal) {
    if (extSignal.aborted) {
      controller.abort(extSignal.reason);
    } else {
      extSignal.addEventListener("abort", onExtAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15000);
  const headers = authHeaders(
    opts.token,
    opts.body !== undefined ? { "Content-Type": "application/json" } : undefined,
  );
  try {
    const res = await fetch(url, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) throwHttpError(text, res.status);
    if (res.status === 204 || !text.trim()) {
      return {} as T;
    }
    return JSON.parse(text) as T;
  } finally {
    clearTimeout(timer);
    if (extSignal) {
      extSignal.removeEventListener("abort", onExtAbort);
    }
  }
}

export function resolveBlobUrl(server: SavedServer, rawUrl: string): string {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return "";
  if (/^data:image\/(png|jpe?g|gif|webp|bmp|avif);base64,/i.test(trimmed)) {
    return trimmed;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.toString();
      }
      return "";
    } catch {
      return "";
    }
  }
  // Reject file:, javascript:, data:text/html, vbscript:, etc.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return "";
  if (trimmed.startsWith("/api/v1/blobs/")) {
    return `${vaultApiBase(server)}${trimmed}`;
  }
  if (trimmed.startsWith("/")) {
    return `${server.activeUrl.replace(/\/+$/, "")}${trimmed}`;
  }
  return "";
}

/**
 * Returns a React Native `<Image source={...} />` object that validates the URL scheme
 * (`http:`, `https:`, `data:image/*;base64,`, `trackr-offline://`, or `file://`) and ONLY
 * attaches the server's Bearer Authorization header when the resolved image URL shares the
 * exact origin of `server.activeUrl`.
 */
export function authenticatedImageSource(
  server: SavedServer,
  rawUrl: string,
): { uri: string; headers?: Record<string, string> } | null {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return null;
  if (trimmed.startsWith("trackr-offline://")) {
    const attId = trimmed.slice("trackr-offline://".length).trim();
    if (!attId) return null;
    const localUri = getOfflineAttachmentLocalUri(attId);
    return localUri ? { uri: localUri } : null;
  }
  if (trimmed.startsWith("file://")) {
    return { uri: trimmed };
  }
  const resolved = resolveBlobUrl(server, trimmed);
  if (!resolved) return null;
  if (/^data:image\//i.test(resolved)) {
    return { uri: resolved };
  }
  try {
    const parsed = new URL(resolved);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    let sameOrigin = false;
    try {
      const serverOrigin = new URL(server.activeUrl).origin;
      sameOrigin = parsed.origin === serverOrigin;
    } catch {
      sameOrigin = false;
    }
    if (sameOrigin && server.token && server.token.trim()) {
      return { uri: parsed.toString(), headers: authHeaders(server.token) };
    }
    return { uri: parsed.toString() };
  } catch {
    return null;
  }
}

export const MAX_BATCH_BODY_FETCH = 20;
export const FALLBACK_BODY_FETCH_CONCURRENCY = 4;

export interface BatchNodeBodyResult {
  id: number;
  body_md: string;
  node?: TrackrNode;
}

/**
 * Fetches bodies for up to `maxIds` (default 20) nodes in a single batch via
 * `POST /api/v1/workspaces/:ws/nodes/bodies`. If the server does not implement
 * the batch endpoint (e.g. 404/405/501), gracefully falls back to bounded
 * parallel `GET /nodes/:id` fetches (never firing hundreds of concurrent requests).
 */
export async function fetchNodeBodies(
  server: SavedServer,
  wsId: number,
  nodeIds: number[],
  opts?: {
    maxIds?: number;
    fallbackConcurrency?: number;
    postBatch?: (
      ids: number[],
    ) => Promise<
      | { nodes?: TrackrNode[]; bodies?: Record<string, string> }
      | TrackrNode[]
    >;
    fetchSingle?: (id: number) => Promise<TrackrNode>;
  },
): Promise<BatchNodeBodyResult[]> {
  const maxIds = Math.max(1, opts?.maxIds ?? MAX_BATCH_BODY_FETCH);
  const seen = new Set<number>();
  const cappedIds: number[] = [];
  for (const rawId of nodeIds) {
    if (typeof rawId !== "number" || !Number.isInteger(rawId) || rawId <= 0) continue;
    if (seen.has(rawId)) continue;
    seen.add(rawId);
    cappedIds.push(rawId);
    if (cappedIds.length >= maxIds) break;
  }
  if (cappedIds.length === 0) return [];

  const doPostBatch =
    opts?.postBatch ??
    ((ids: number[]) =>
      jsonRequest<{ nodes?: TrackrNode[]; bodies?: Record<string, string> } | TrackrNode[]>(
        `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/bodies`,
        {
          method: "POST",
          token: server.token,
          body: { ids },
          timeoutMs: 15000,
        },
      ));

  try {
    const res = await doPostBatch(cappedIds);
    if (Array.isArray(res)) {
      return res
        .filter((n): n is TrackrNode => Boolean(n && typeof n.id === "number"))
        .map((n) => ({ id: n.id, body_md: n.body_md ?? "", node: n }));
    }
    if (res && Array.isArray(res.nodes)) {
      return res.nodes
        .filter((n): n is TrackrNode => Boolean(n && typeof n.id === "number"))
        .map((n) => ({ id: n.id, body_md: n.body_md ?? "", node: n }));
    }
    if (res && Array.isArray(res.bodies)) {
      const out: BatchNodeBodyResult[] = [];
      for (const item of res.bodies as Array<{ id?: unknown; body_md?: unknown }>) {
        if (item && typeof item.id === "number" && Number.isInteger(item.id) && item.id > 0) {
          out.push({ id: item.id, body_md: typeof item.body_md === "string" ? item.body_md : "" });
        }
      }
      return out;
    }
    if (res && res.bodies && typeof res.bodies === "object") {
      const out: BatchNodeBodyResult[] = [];
      for (const [k, v] of Object.entries(res.bodies)) {
        const id = Number(k);
        if (Number.isInteger(id) && id > 0 && typeof v === "string") {
          out.push({ id, body_md: v });
        }
      }
      return out;
    }
    return [];
  } catch (err) {
    // Do not hammer individual GETs on auth failure
    if (err instanceof TrackrHttpError && (err.status === 401 || err.status === 403)) {
      return [];
    }
    // Fallback for servers without POST /nodes/bodies: bounded parallel GETs
    const concurrency = Math.max(1, opts?.fallbackConcurrency ?? FALLBACK_BODY_FETCH_CONCURRENCY);
    const doFetchSingle =
      opts?.fetchSingle ?? ((id: number) => trackrApi.getNode(server, wsId, id));
    const out: BatchNodeBodyResult[] = [];
    for (let i = 0; i < cappedIds.length; i += concurrency) {
      const chunk = cappedIds.slice(i, i + concurrency);
      const settled = await Promise.allSettled(chunk.map((id) => doFetchSingle(id)));
      for (const item of settled) {
        if (item.status === "fulfilled" && item.value && typeof item.value.id === "number") {
          out.push({
            id: item.value.id,
            body_md: item.value.body_md ?? "",
            node: item.value,
          });
        }
      }
    }
    return out;
  }
}

const MAX_BOOTSTRAP_ETAG_CACHE_ENTRIES = 2;

const bootstrapEtagCache = new Map<
  string,
  { etag: string; data: WorkspaceBootstrapResponse }
>();

const inFlightGetNodeRequests = new Map<string, Promise<TrackrNode>>();
const inFlightListBlobsRequests = new Map<string, Promise<{ attachments: Attachment[] }>>();

function setBootstrapEtagEntry(
  key: string,
  includeBodies: "auto" | "1" | "0",
  entry: { etag: string; data: WorkspaceBootstrapResponse },
): void {
  // Never retain full-body bootstrap responses (`include_bodies="1"`) in RAM ETag cache
  if (includeBodies === "1") return;
  bootstrapEtagCache.delete(key);
  bootstrapEtagCache.set(key, entry);
  while (bootstrapEtagCache.size > MAX_BOOTSTRAP_ETAG_CACHE_ENTRIES) {
    const oldest = bootstrapEtagCache.keys().next().value;
    if (oldest === undefined) break;
    bootstrapEtagCache.delete(oldest);
  }
}

function bootstrapCacheKey(
  server: SavedServer,
  wsId: number | undefined,
  includeBodies: "auto" | "1" | "0",
): string {
  return `${vaultApiBase(server)}|${server.username || ""}|${wsId ?? 0}|${includeBodies}`;
}

export function primeBootstrapEtagCache(
  server: SavedServer,
  wsId: number | undefined,
  includeBodies: "auto" | "1" | "0",
  etag: string | undefined,
  data: WorkspaceBootstrapResponse,
): void {
  if (includeBodies === "1") return;
  const clean = (etag || "").trim();
  if (!clean) return;
  setBootstrapEtagEntry(bootstrapCacheKey(server, wsId, includeBodies), includeBodies, {
    etag: clean,
    data,
  });
}

export function getLastBootstrapEtag(
  server: SavedServer,
  wsId: number | undefined,
  includeBodies: "auto" | "1" | "0",
): string | undefined {
  if (includeBodies === "1") return undefined;
  return bootstrapEtagCache.get(bootstrapCacheKey(server, wsId, includeBodies))?.etag;
}

export function clearBootstrapEtagCache(): void {
  bootstrapEtagCache.clear();
}

export function getBootstrapEtagCacheSize(): number {
  return bootstrapEtagCache.size;
}

export const trackrApi = {
  /** Root meta: detects vaults vs single-vault mode, auth requirements, and user/vault list. */
  fetchServerMeta(baseUrl: string, token?: string): Promise<ServerMeta> {
    const clean = baseUrl.replace(/\/+$/, "");
    return jsonRequest<ServerMeta>(`${clean}/api/v1/meta?_live=1`, { token, timeoutMs: 8000 });
  },

  /** Public list of enabled OIDC/SSO providers on the server. */
  listAuthProviders(baseUrl: string): Promise<{ providers: PublicAuthProvider[] }> {
    const clean = baseUrl.replace(/\/+$/, "");
    return jsonRequest<{ providers: PublicAuthProvider[] }>(`${clean}/api/v1/auth/providers`, {
      timeoutMs: 8000,
    });
  },

  oidcStartUrl(baseUrl: string, providerId: string): string {
    const clean = baseUrl.replace(/\/+$/, "");
    return `${clean}/api/v1/auth/oauth/${encodeURIComponent(providerId)}/start`;
  },

  /** Account login on a multi-vault server (`POST /api/v1/auth/login`). */
  loginAccount(
    baseUrl: string,
    username: string,
    password: string,
  ): Promise<{ token: string; user: ServerUser }> {
    const clean = baseUrl.replace(/\/+$/, "");
    return jsonRequest<{ token: string; user: ServerUser }>(`${clean}/api/v1/auth/login`, {
      method: "POST",
      body: { username: username.trim(), password },
    });
  },

  /** Self-registration on an open or invite-only server (`POST /api/v1/auth/register`). */
  registerAccount(
    baseUrl: string,
    username: string,
    password: string,
    invite?: string,
  ): Promise<{ token: string; user?: ServerUser; vault_path?: string }> {
    const clean = baseUrl.replace(/\/+$/, "");
    const body: Record<string, string> = { username: username.trim(), password };
    if (invite && invite.trim()) body.invite = invite.trim();
    return jsonRequest<{ token: string; user?: ServerUser; vault_path?: string }>(
      `${clean}/api/v1/auth/register`,
      {
        method: "POST",
        body,
      },
    );
  },

  /** Request a password reset email (`POST /api/v1/auth/forgot-password`). */
  forgotPassword(baseUrl: string, username: string): Promise<{ ok?: boolean }> {
    const clean = baseUrl.replace(/\/+$/, "");
    return jsonRequest<{ ok?: boolean }>(`${clean}/api/v1/auth/forgot-password`, {
      method: "POST",
      body: { username: username.trim() },
    });
  },

  /** Redeem a password reset token (`POST /api/v1/auth/reset-password`). */
  resetPassword(baseUrl: string, token: string, password: string): Promise<{ ok?: boolean }> {
    const clean = baseUrl.replace(/\/+$/, "");
    return jsonRequest<{ ok?: boolean }>(`${clean}/api/v1/auth/reset-password`, {
      method: "POST",
      body: { token: token.trim(), password },
    });
  },

  /** End the current account session on the server (`POST /api/v1/auth/logout`, best-effort). */
  async logout(server: SavedServer): Promise<{ ok?: boolean }> {
    const rootOrigin = normalizeServerUrl(server.activeUrl) || server.activeUrl.replace(/\/+$/, "");
    if (!rootOrigin) return {};
    try {
      return await jsonRequest<{ ok?: boolean }>(`${rootOrigin}/api/v1/auth/logout`, {
        method: "POST",
        token: server.token,
        timeoutMs: 5000,
      });
    } catch {
      return {};
    }
  },

  /** Fetch the signed-in user's account plan and recovery/billing email (`GET /api/v1/plans`). */
  getAccountPlan(server: SavedServer): Promise<{
    account_plan?: {
      user_id?: number;
      plan?: string;
      billing_email?: string;
      updated_at?: string;
    };
    email_enabled?: boolean;
  }> {
    const rootOrigin = normalizeServerUrl(server.activeUrl) || server.activeUrl.replace(/\/+$/, "");
    return jsonRequest(`${rootOrigin}/api/v1/plans`, {
      token: server.token,
      timeoutMs: 10000,
    });
  },

  /** Change the signed-in user's password (`POST /api/v1/auth/password`). */
  changePassword(
    server: SavedServer,
    current: string,
    password: string,
  ): Promise<{ ok?: boolean; signed_out?: boolean }> {
    const clean = server.activeUrl.replace(/\/+$/, "");
    return jsonRequest<{ ok?: boolean; signed_out?: boolean }>(`${clean}/api/v1/auth/password`, {
      method: "POST",
      token: server.token,
      body: { current, password },
    });
  },

  /** Update the signed-in user's account/recovery email (`PATCH /api/v1/auth/email`). */
  updateEmail(server: SavedServer, email: string): Promise<{ ok?: boolean }> {
    const clean = server.activeUrl.replace(/\/+$/, "");
    return jsonRequest<{ ok?: boolean }>(`${clean}/api/v1/auth/email`, {
      method: "PATCH",
      token: server.token,
      body: { email: email.trim() },
    });
  },

  /** Admin: directly reset a user's password (`POST /api/v1/users/:id/password`). */
  adminSetUserPassword(
    server: SavedServer,
    userId: number,
    password: string,
  ): Promise<{ ok?: boolean }> {
    const clean = server.activeUrl.replace(/\/+$/, "");
    return jsonRequest<{ ok?: boolean }>(`${clean}/api/v1/users/${userId}/password`, {
      method: "POST",
      token: server.token,
      body: { password },
    });
  },

  /** Admin: generate a one-time password reset link for a user (`POST /api/v1/users/:id/reset-link`). */
  adminCreateResetLink(
    server: SavedServer,
    userId: number,
  ): Promise<{ reset_url?: string; token?: string }> {
    const clean = server.activeUrl.replace(/\/+$/, "");
    return jsonRequest<{ reset_url?: string; token?: string }>(
      `${clean}/api/v1/users/${userId}/reset-link`,
      {
        method: "POST",
        token: server.token,
      },
    );
  },

  /** List synced devices for the current vault (`GET /api/v1/sync/status`). */
  async listSyncDevices(server: SavedServer): Promise<{ devices: SyncDeviceInfo[] }> {
    const res = await jsonRequest<{ devices?: SyncDeviceInfo[] }>(
      `${vaultApiBase(server)}/api/v1/sync/status`,
      { token: server.token },
    );
    return { devices: Array.isArray(res.devices) ? res.devices : [] };
  },

  /** Revoke a synced device (`DELETE /api/v1/sync/devices/:device`). */
  revokeSyncDevice(server: SavedServer, deviceId: number): Promise<{ revoked?: boolean; ok?: boolean }> {
    return jsonRequest<{ revoked?: boolean; ok?: boolean }>(
      `${vaultApiBase(server)}/api/v1/sync/devices/${deviceId}`,
      {
        method: "DELETE",
        token: server.token,
      },
    );
  },

  /** First-admin setup on an exposed fresh server (`POST /api/v1/setup`). */
  setupFirstAdmin(
    baseUrl: string,
    code: string,
    username: string,
    password: string,
  ): Promise<{ token: string; user: ServerUser }> {
    const clean = baseUrl.replace(/\/+$/, "");
    return jsonRequest<{ token: string; user: ServerUser }>(`${clean}/api/v1/setup`, {
      method: "POST",
      body: { code: code.trim(), username: username.trim(), password },
    });
  },

  /** List accessible vaults on a multi-vault server (`GET /api/v1/vaults`). */
  listVaults(baseUrl: string, token?: string): Promise<{ vaults: ServerVault[] }> {
    const clean = baseUrl.replace(/\/+$/, "");
    return jsonRequest<{ vaults: ServerVault[] }>(`${clean}/api/v1/vaults`, { token });
  },

  /** Workspace CRUD. */
  createWorkspace(server: SavedServer, name: string, slug?: string): Promise<Workspace> {
    return jsonRequest<Workspace>(`${vaultApiBase(server)}/api/v1/workspaces`, {
      method: "POST",
      token: server.token,
      body: { name: name.trim(), slug: slug?.trim() ?? "" },
    });
  },

  updateWorkspace(
    server: SavedServer,
    wsId: number,
    patch: { name?: string; settings_dcf?: string },
  ): Promise<Workspace> {
    return jsonRequest<Workspace>(`${vaultApiBase(server)}/api/v1/workspaces/${wsId}`, {
      method: "PATCH",
      token: server.token,
      body: patch,
    });
  },

  deleteWorkspace(server: SavedServer, wsId: number): Promise<{ deleted?: boolean }> {
    return jsonRequest<{ deleted?: boolean }>(`${vaultApiBase(server)}/api/v1/workspaces/${wsId}`, {
      method: "DELETE",
      token: server.token,
    });
  },

  /**
   * Single-round-trip vault bootstrap with HTTP ETag / `304 Not Modified` caching.
   * When the vault has not changed since the last fetch, the server replies 304
   * with zero payload and zero JSON parsing.
   */
  async bootstrap(
    server: SavedServer,
    wsId?: number,
    includeBodies: "auto" | "1" | "0" = "auto",
  ): Promise<WorkspaceBootstrapResponse> {
    const params = new URLSearchParams();
    if (wsId !== undefined && wsId > 0) params.set("ws", String(wsId));
    params.set("include_bodies", includeBodies);
    const url = `${vaultApiBase(server)}/api/v1/bootstrap?${params.toString()}`;
    const key = bootstrapCacheKey(server, wsId, includeBodies);
    const cached = includeBodies === "1" ? undefined : bootstrapEtagCache.get(key);
    if (cached) {
      // Refresh LRU recency on lookup
      bootstrapEtagCache.delete(key);
      bootstrapEtagCache.set(key, cached);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const headers = authHeaders(
      server.token,
      cached?.etag ? { "If-None-Match": cached.etag } : undefined,
    );
    try {
      const res = await fetch(url, {
        method: "GET",
        headers,
        signal: controller.signal,
      });
      if (res.status === 304 && cached) {
        return cached.data;
      }
      const text = await res.text();
      if (!res.ok) throwHttpError(text, res.status);
      const data = (text.trim() ? JSON.parse(text) : {}) as WorkspaceBootstrapResponse;
      const etag = res.headers?.get?.("etag") ?? res.headers?.get?.("ETag") ?? "";
      if (etag && includeBodies !== "1") {
        setBootstrapEtagEntry(key, includeBodies, { etag, data });
        if (data.workspace_id && data.workspace_id !== wsId) {
          setBootstrapEtagEntry(
            bootstrapCacheKey(server, data.workspace_id, includeBodies),
            includeBodies,
            { etag, data },
          );
        }
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  },

  getNode(server: SavedServer, wsId: number, nodeId: number): Promise<TrackrNode> {
    const url = `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}`;
    const dedupKey = `${url}|${server.token || ""}`;
    const existing = inFlightGetNodeRequests.get(dedupKey);
    if (existing) return existing;
    const req = jsonRequest<TrackrNode>(url, { token: server.token }).finally(() => {
      inFlightGetNodeRequests.delete(dedupKey);
    });
    inFlightGetNodeRequests.set(dedupKey, req);
    return req;
  },

  fetchNodeBodies(
    server: SavedServer,
    wsId: number,
    nodeIds: number[],
    opts?: { maxIds?: number; fallbackConcurrency?: number },
  ): Promise<BatchNodeBodyResult[]> {
    return fetchNodeBodies(server, wsId, nodeIds, opts);
  },

  async createPage(server: SavedServer, wsId: number, input: NewPageInput): Promise<MadePage> {
    const res = await jsonRequest<
      TrackrNode & { made?: { blocks: PageBlock[]; pages: TrackrNode[] } }
    >(`${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes`, {
      method: "POST",
      token: server.token,
      body: input,
    });
    const { made, ...node } = res;
    return {
      node: node as TrackrNode,
      blocks: made?.blocks ?? [],
      pages: made?.pages ?? [],
    };
  },

  async insertTemplate(
    server: SavedServer,
    wsId: number,
    pageId: number,
    templateId: number,
    atOffset?: number,
  ): Promise<MadePage> {
    const res = await jsonRequest<
      TrackrNode & { made?: { blocks: PageBlock[]; pages: TrackrNode[] } }
    >(`${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${pageId}/insert-template`, {
      method: "POST",
      token: server.token,
      body: { template: templateId, at_offset: atOffset ?? -1 },
    });
    const { made, ...node } = res;
    return {
      node: node as TrackrNode,
      blocks: made?.blocks ?? [],
      pages: made?.pages ?? [],
    };
  },

  movePages(
    server: SavedServer,
    wsId: number,
    ids: number[],
    to: MoveTo,
  ): Promise<MovedPages> {
    return jsonRequest<MovedPages>(`${vaultApiBase(server)}/api/v1/workspaces/${wsId}/move-pages`, {
      method: "POST",
      token: server.token,
      body: { ids, ...to },
    });
  },

  promoteBlock(server: SavedServer, wsId: number, blockId: number): Promise<TrackrNode> {
    return jsonRequest<TrackrNode>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/blocks/${blockId}/promote`,
      {
        method: "POST",
        token: server.token,
      },
    );
  },

  sendPresence(
    server: SavedServer,
    wsId: number,
    nodeId: number,
    clientId: string,
    name: string,
  ): Promise<{ viewers: PresenceViewer[] }> {
    return jsonRequest<{ viewers: PresenceViewer[] }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/presence`,
      {
        method: "POST",
        token: server.token,
        body: { node_id: nodeId, client_id: clientId, name },
        timeoutMs: 8000,
      },
    );
  },

  calendarIcsUrl(
    server: SavedServer,
    wsId: number,
    dateField = "Date",
    name = "Trackr Calendar",
  ): string {
    const qs = `?date_field=${encodeURIComponent(dateField)}&name=${encodeURIComponent(name)}`;
    return `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/calendar.ics${qs}`;
  },

  updateNode(
    server: SavedServer,
    wsId: number,
    nodeId: number,
    patch: {
      title?: string;
      body_md?: string;
      view_mode?: string;
      parent_id?: number | null;
      models?: string[];
      props?: Record<string, PropValue | null>;
    },
  ): Promise<TrackrNode> {
    return jsonRequest<TrackrNode>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}`,
      {
        method: "PATCH",
        token: server.token,
        body: patch,
      },
    );
  },

  trashNode(server: SavedServer, wsId: number, nodeId: number): Promise<TrashStep> {
    return jsonRequest<TrashStep>(`${vaultApiBase(server)}/api/v1/workspaces/${wsId}/trash`, {
      method: "POST",
      token: server.token,
      body: { node_ids: [nodeId], block_ids: [] },
    });
  },

  trashItems(
    server: SavedServer,
    wsId: number,
    items: { nodeIds?: number[]; blockIds?: number[] },
  ): Promise<TrashStep> {
    return jsonRequest<TrashStep>(`${vaultApiBase(server)}/api/v1/workspaces/${wsId}/trash`, {
      method: "POST",
      token: server.token,
      body: { node_ids: items.nodeIds ?? [], block_ids: items.blockIds ?? [] },
    });
  },

  restoreNode(server: SavedServer, wsId: number, nodeId: number): Promise<TrashRestored> {
    return jsonRequest<TrashRestored>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/trash/restore`,
      {
        method: "POST",
        token: server.token,
        body: { node_id: nodeId },
      },
    );
  },

  restoreBlock(server: SavedServer, wsId: number, blockId: number): Promise<TrashRestored> {
    return jsonRequest<TrashRestored>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/trash/restore`,
      {
        method: "POST",
        token: server.token,
        body: { block_id: blockId },
      },
    );
  },

  listTrashBlocks(server: SavedServer, wsId: number): Promise<{ blocks: TrashedBlock[] }> {
    return jsonRequest<{ blocks: TrashedBlock[] }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/trash`,
      { token: server.token },
    );
  },

  purgeNode(server: SavedServer, wsId: number, nodeId: number): Promise<{ deleted: number }> {
    return jsonRequest<{ deleted: number }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/trash/purge`,
      {
        method: "POST",
        token: server.token,
        body: { node_ids: [nodeId], block_ids: [] },
      },
    );
  },

  purgeBlock(server: SavedServer, wsId: number, blockId: number): Promise<{ deleted: number }> {
    return jsonRequest<{ deleted: number }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/trash/purge`,
      {
        method: "POST",
        token: server.token,
        body: { node_ids: [], block_ids: [blockId] },
      },
    );
  },

  emptyTrash(server: SavedServer, wsId: number): Promise<{ deleted: number }> {
    return jsonRequest<{ deleted: number }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/trash/empty`,
      { method: "POST", token: server.token },
    );
  },

  searchNodes(
    server: SavedServer,
    wsId: number,
    query: string,
    limit = 40,
    mode: "fts" | "hybrid" | "semantic" = "fts",
  ): Promise<{ nodes: TrackrNode[] }> {
    const params = new URLSearchParams({ q: query, limit: String(limit) });
    if (mode !== "fts") params.set("mode", mode);
    return jsonRequest<{ nodes: TrackrNode[] }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/search?${params.toString()}`,
      { token: server.token },
    );
  },

  collectionRows(
    server: SavedServer,
    wsId: number,
    blockId: number,
  ): Promise<{ nodes: TrackrNode[] }> {
    return jsonRequest<{ nodes: TrackrNode[] }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/blocks/${blockId}/rows`,
      { token: server.token },
    );
  },

  runAutomation(
    server: SavedServer,
    wsId: number,
    automationId: number,
    body: { item_id?: number; inputs?: Record<string, string>; token?: string } = {},
    opts?: { signal?: AbortSignal },
  ): Promise<AutomationRun> {
    return jsonRequest<AutomationRun>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/automations/${automationId}/run`,
      {
        method: "POST",
        token: server.token,
        body,
        timeoutMs: AUTOMATION_RUN_TIMEOUT_MS,
        signal: opts?.signal,
      },
    );
  },

  /** Renders a saved report on the server (PDF/HTML/CSV/etc.) and returns raw bytes. */
  async renderReport(
    server: SavedServer,
    wsId: number,
    reportId: number,
    body: { params?: Record<string, string>; filename?: string } = {},
  ): Promise<{ bytes: Uint8Array; filename: string; mime: string; itemCount: number; note: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    try {
      const res = await fetch(
        `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/reports/${reportId}/render`,
        {
          method: "POST",
          headers: authHeaders(server.token, { "Content-Type": "application/json" }),
          body: JSON.stringify(body),
          signal: controller.signal,
        },
      );
      if (!res.ok) {
        throwHttpError(await res.text(), res.status);
      }
      const buf = await res.arrayBuffer();
      const filename = res.headers.get("X-Trackr-Filename") || "report.pdf";
      const mime = res.headers.get("Content-Type") || "application/octet-stream";
      const itemCount = Number(res.headers.get("X-Trackr-Item-Count") || "0") || 0;
      const note = res.headers.get("X-Trackr-Note") || "";
      return { bytes: new Uint8Array(buf), filename, mime, itemCount, note };
    } finally {
      clearTimeout(timer);
    }
  },

  upsertBlock(
    server: SavedServer,
    wsId: number,
    block: { id?: number; container_id: number; kind: string; config_dcf: string },
  ): Promise<PageBlock & { page?: TrackrNode }> {
    const payload: Record<string, unknown> = {
      kind: block.kind,
      config_dcf: block.config_dcf,
    };
    if (block.id && block.id > 0) payload.id = block.id;
    return jsonRequest<PageBlock & { page?: TrackrNode }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/containers/${block.container_id}/blocks`,
      {
        method: "POST",
        token: server.token,
        body: payload,
      },
    );
  },

  trashBlock(server: SavedServer, wsId: number, blockId: number): Promise<TrashStep> {
    return jsonRequest<TrashStep>(`${vaultApiBase(server)}/api/v1/workspaces/${wsId}/trash`, {
      method: "POST",
      token: server.token,
      body: { node_ids: [], block_ids: [blockId] },
    });
  },

  listAutomationRuns(
    server: SavedServer,
    wsId: number,
    opts: { automationId?: number; limit?: number } = {},
  ): Promise<{ runs: AutomationRun[] }> {
    const q = new URLSearchParams();
    if (opts.automationId) q.set("automation", String(opts.automationId));
    if (opts.limit) q.set("limit", String(opts.limit));
    return jsonRequest<{ runs: AutomationRun[] }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/automation-runs?${q.toString()}`,
      { token: server.token },
    );
  },

  /** Secrets Manager (names only; values never come back from server). */
  listSecrets(server: SavedServer, wsId: number): Promise<{ secrets: SecretInfo[] }> {
    return jsonRequest<{ secrets: SecretInfo[] }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/secrets`,
      { token: server.token },
    );
  },

  setSecret(server: SavedServer, wsId: number, name: string, value: string): Promise<{ ok?: boolean }> {
    return jsonRequest<{ ok?: boolean }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/secrets/${encodeURIComponent(name)}`,
      {
        method: "PUT",
        token: server.token,
        body: { value },
      },
    );
  },

  deleteSecret(server: SavedServer, wsId: number, name: string): Promise<{ ok?: boolean }> {
    return jsonRequest<{ ok?: boolean }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/secrets/${encodeURIComponent(name)}`,
      {
        method: "DELETE",
        token: server.token,
      },
    );
  },

  listConnections(server: SavedServer, wsId: number): Promise<{ connections: ConnectionInfo[] }> {
    return jsonRequest<{ connections: ConnectionInfo[] }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connections`,
      { token: server.token },
    );
  },

  upsertConnection(
    server: SavedServer,
    wsId: number,
    name: string,
    input: UpsertConnectionInput,
  ): Promise<ConnectionInfo> {
    return jsonRequest<ConnectionInfo>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(name)}`,
      {
        method: "PUT",
        token: server.token,
        body: input,
      },
    );
  },

  deleteConnection(
    server: SavedServer,
    wsId: number,
    name: string,
  ): Promise<{ ok?: boolean; deleted?: boolean }> {
    return jsonRequest<{ ok?: boolean; deleted?: boolean }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(name)}`,
      {
        method: "DELETE",
        token: server.token,
      },
    );
  },

  refreshConnection(server: SavedServer, wsId: number, name: string): Promise<ConnectionInfo> {
    return jsonRequest<ConnectionInfo>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(name)}/refresh`,
      {
        method: "POST",
        token: server.token,
      },
    );
  },

  testConnection(
    server: SavedServer,
    wsId: number,
    connId: string | number,
    opts?: { signal?: AbortSignal },
  ): Promise<ConnectionTestResult> {
    return jsonRequest<ConnectionTestResult>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(String(connId))}/test`,
      {
        method: "POST",
        token: server.token,
        timeoutMs: 25_000,
        signal: opts?.signal,
      },
    );
  },

  /**
   * Authenticated POST to initiate OAuth2+PKCE without leaking Bearer tokens in URLs.
   * Returns `{ authorize_url }` to open in the system browser via `openSafeExternalUrl`.
   */
  startConnectionOAuth(
    server: SavedServer,
    wsId: number,
    name: string,
    returnTo = "/",
  ): Promise<{ authorize_url: string }> {
    return jsonRequest<{ authorize_url: string }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(name)}/oauth/start`,
      {
        method: "POST",
        token: server.token,
        body: { return_to: returnTo },
      },
    );
  },

  getConnectionResources(
    server: SavedServer,
    wsId: number,
    name: string,
    refresh = false,
  ): Promise<ConnectionResources> {
    const q = refresh ? "?refresh=1" : "";
    return jsonRequest<ConnectionResources>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(name)}/resources${q}`,
      { token: server.token },
    );
  },

  listConnectionInputs(
    server: SavedServer,
    wsId: number,
    connectionName?: string,
  ): Promise<{ inputs: ConnectionInputDef[] }> {
    const q = connectionName ? `?connection=${encodeURIComponent(connectionName)}` : "";
    return jsonRequest<{ inputs: ConnectionInputDef[] }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connection-inputs${q}`,
      { token: server.token },
    );
  },

  createConnectionInput(
    server: SavedServer,
    wsId: number,
    payload: SaveConnectionInputPayload,
  ): Promise<ConnectionInputDef> {
    return jsonRequest<ConnectionInputDef>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connection-inputs`,
      {
        method: "POST",
        token: server.token,
        body: payload,
      },
    );
  },

  updateConnectionInput(
    server: SavedServer,
    wsId: number,
    id: number,
    payload: SaveConnectionInputPayload,
  ): Promise<ConnectionInputDef> {
    return jsonRequest<ConnectionInputDef>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connection-inputs/${id}`,
      {
        method: "PUT",
        token: server.token,
        body: payload,
      },
    );
  },

  deleteConnectionInput(
    server: SavedServer,
    wsId: number,
    id: number,
  ): Promise<{ ok: boolean }> {
    return jsonRequest<{ ok: boolean }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connection-inputs/${id}`,
      {
        method: "DELETE",
        token: server.token,
      },
    );
  },

  testConnectionInput(
    server: SavedServer,
    wsId: number,
    payload: {
      connection_name: string;
      event_kind: string;
      config: Record<string, unknown>;
      live?: boolean;
    },
  ): Promise<TestConnectionInputResult> {
    return jsonRequest<TestConnectionInputResult>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connection-inputs/test`,
      {
        method: "POST",
        token: server.token,
        body: payload,
      },
    );
  },

  listConnectionOutputs(
    server: SavedServer,
    wsId: number,
    connectionName?: string,
  ): Promise<{ outputs: ConnectionOutputDef[] }> {
    const q = connectionName ? `?connection=${encodeURIComponent(connectionName)}` : "";
    return jsonRequest<{ outputs: ConnectionOutputDef[] }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connection-outputs${q}`,
      { token: server.token },
    );
  },

  createConnectionOutput(
    server: SavedServer,
    wsId: number,
    payload: SaveConnectionOutputPayload,
  ): Promise<ConnectionOutputDef> {
    return jsonRequest<ConnectionOutputDef>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connection-outputs`,
      {
        method: "POST",
        token: server.token,
        body: payload,
      },
    );
  },

  updateConnectionOutput(
    server: SavedServer,
    wsId: number,
    id: number,
    payload: SaveConnectionOutputPayload,
  ): Promise<ConnectionOutputDef> {
    return jsonRequest<ConnectionOutputDef>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connection-outputs/${id}`,
      {
        method: "PUT",
        token: server.token,
        body: payload,
      },
    );
  },

  deleteConnectionOutput(
    server: SavedServer,
    wsId: number,
    id: number,
  ): Promise<{ ok: boolean }> {
    return jsonRequest<{ ok: boolean }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connection-outputs/${id}`,
      {
        method: "DELETE",
        token: server.token,
      },
    );
  },

  testConnectionOutput(
    server: SavedServer,
    wsId: number,
    payload: {
      connection_name: string;
      action_kind: string;
      config: Record<string, unknown>;
      params?: Record<string, string>;
      send?: boolean;
    },
  ): Promise<TestConnectionOutputResult> {
    return jsonRequest<TestConnectionOutputResult>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connection-outputs/test`,
      {
        method: "POST",
        token: server.token,
        body: payload,
      },
    );
  },

  listIntegrations(
    server: SavedServer,
    wsId: number,
  ): Promise<{ packs: IntegrationPackInfo[]; registry_url: string }> {
    return jsonRequest<{ packs: IntegrationPackInfo[]; registry_url: string }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/integrations`,
      { token: server.token },
    );
  },

  toggleOfficialIntegration(
    server: SavedServer,
    wsId: number,
    id: string,
    enabled: boolean,
  ): Promise<IntegrationPackInfo> {
    return jsonRequest<IntegrationPackInfo>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/integrations/official/${encodeURIComponent(id)}/toggle`,
      {
        method: "POST",
        token: server.token,
        body: { enabled },
      },
    );
  },

  saveIntegrationPack(
    server: SavedServer,
    wsId: number,
    id: string,
    payload: {
      tier: "community" | "custom";
      source_url?: string;
      enabled?: boolean;
      manifest: IntegrationPackManifest;
    },
  ): Promise<IntegrationPackInfo> {
    return jsonRequest<IntegrationPackInfo>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/integrations/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        token: server.token,
        body: payload,
      },
    );
  },

  installIntegrationFromUrl(
    server: SavedServer,
    wsId: number,
    url: string,
    preview = false,
  ): Promise<IntegrationPackInfo & { ok?: boolean; source_url?: string; manifest?: IntegrationPackManifest }> {
    return jsonRequest<IntegrationPackInfo & { ok?: boolean; source_url?: string; manifest?: IntegrationPackManifest }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/integrations/install-url`,
      {
        method: "POST",
        token: server.token,
        body: { url, preview },
      },
    );
  },

  deleteIntegrationPack(
    server: SavedServer,
    wsId: number,
    id: string,
  ): Promise<{ ok: boolean }> {
    return jsonRequest<{ ok: boolean }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/integrations/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        token: server.token,
      },
    );
  },

  listCommunityIntegrations(
    server: SavedServer,
    wsId: number,
    registryUrl?: string,
  ): Promise<CommunityRegistryResponse> {
    const q = registryUrl ? `?registry_url=${encodeURIComponent(registryUrl)}` : "";
    return jsonRequest<CommunityRegistryResponse>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/integrations/community${q}`,
      { token: server.token },
    );
  },

  listAiProviders(
    server: SavedServer,
    wsId: number,
  ): Promise<AiProvidersResponse> {
    return jsonRequest<AiProvidersResponse>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/ai/providers`,
      { token: server.token },
    );
  },

  aiComplete(
    server: SavedServer,
    wsId: number,
    payload: {
      connection?: string;
      model?: string;
      system?: string;
      prompt: string;
      context?: string;
      mode?: string;
    },
    opts?: { signal?: AbortSignal },
  ): Promise<AiResponse> {
    return jsonRequest<AiResponse>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/ai/complete`,
      {
        method: "POST",
        token: server.token,
        body: payload,
        timeoutMs: AI_REQUEST_TIMEOUT_MS,
        signal: opts?.signal,
      },
    );
  },

  aiAskVault(
    server: SavedServer,
    wsId: number,
    payload: {
      connection?: string;
      model?: string;
      question: string;
      active_node_id?: number;
      history?: Array<{ role: "user" | "assistant"; content: string }>;
    },
    opts?: { signal?: AbortSignal },
  ): Promise<AiResponse> {
    return jsonRequest<AiResponse>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/ai/ask-vault`,
      {
        method: "POST",
        token: server.token,
        body: payload,
        timeoutMs: AI_REQUEST_TIMEOUT_MS,
        signal: opts?.signal,
      },
    );
  },

  /** Callback URL users register in their OAuth app (Microsoft/Google/GitHub/Slack/etc.). */
  connectionOAuthCallbackUrl(server: SavedServer): string {
    const rootOrigin = normalizeServerUrl(server.activeUrl) || server.activeUrl.replace(/\/+$/, "");
    return `${rootOrigin}/api/v1/connections/oauth/callback`;
  },

  upsertModel(
    server: SavedServer,
    wsId: number,
    input: { name: string; schema_dcf: string; scope_node_id?: number | null },
  ): Promise<Model> {
    return jsonRequest<Model>(`${vaultApiBase(server)}/api/v1/workspaces/${wsId}/models`, {
      method: "POST",
      token: server.token,
      body: {
        name: input.name,
        schema_dcf: input.schema_dcf,
        scope_node_id: null,
      },
    });
  },

  deleteModelById(server: SavedServer, wsId: number, modelId: number): Promise<{ deleted: boolean }> {
    return jsonRequest<{ deleted: boolean }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/models/by-id/${modelId}`,
      {
        method: "DELETE",
        token: server.token,
      },
    );
  },

  renameModelField(
    server: SavedServer,
    wsId: number,
    model: string,
    old_key: string,
    new_key: string,
  ): Promise<{ migrated: number }> {
    return jsonRequest<{ migrated: number }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/models/rename-field`,
      {
        method: "POST",
        token: server.token,
        body: { model, old_key, new_key },
      },
    );
  },

  promoteModelsGlobal(server: SavedServer, wsId: number): Promise<{ promoted: number }> {
    return jsonRequest<{ promoted: number }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/models/promote-global`,
      {
        method: "POST",
        token: server.token,
      },
    );
  },

  getNodeShare(
    server: SavedServer,
    wsId: number,
    nodeId: number,
  ): Promise<{ shared: boolean; token?: string; created_at?: string }> {
    return jsonRequest<{ shared: boolean; token?: string; created_at?: string }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}/share`,
      { token: server.token },
    );
  },

  createNodeShare(
    server: SavedServer,
    wsId: number,
    nodeId: number,
  ): Promise<{ shared: boolean; token: string; created_at: string }> {
    return jsonRequest<{ shared: boolean; token: string; created_at: string }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}/share`,
      {
        method: "POST",
        token: server.token,
      },
    );
  },

  revokeNodeShare(
    server: SavedServer,
    wsId: number,
    nodeId: number,
  ): Promise<{ shared: boolean }> {
    return jsonRequest<{ shared: boolean }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}/share`,
      {
        method: "DELETE",
        token: server.token,
      },
    );
  },

  listBlobs(
    server: SavedServer,
    wsId: number,
    nodeId?: number | null,
  ): Promise<{ attachments: Attachment[] }> {
    const q = nodeId !== undefined && nodeId !== null && nodeId > 0 ? `?node_id=${nodeId}` : "";
    const url = `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/blobs${q}`;
    const dedupKey = `${url}|${server.token || ""}`;
    const existing = inFlightListBlobsRequests.get(dedupKey);
    if (existing) return existing;
    const req = jsonRequest<{ attachments: Attachment[] }>(url, { token: server.token }).finally(
      () => {
        inFlightListBlobsRequests.delete(dedupKey);
      },
    );
    inFlightListBlobsRequests.set(dedupKey, req);
    return req;
  },

  deleteBlob(
    server: SavedServer,
    wsId: number,
    attachmentId: number,
  ): Promise<{ deleted?: boolean }> {
    return jsonRequest<{ deleted?: boolean }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/blobs/${attachmentId}`,
      {
        method: "DELETE",
        token: server.token,
      },
    );
  },

  async uploadBlob(
    server: SavedServer,
    wsId: number,
    fileUri: string,
    filename: string,
    mimeType: string,
    nodeId?: number | null,
  ): Promise<{ attachment: Attachment }> {
    const params = new URLSearchParams({ filename });
    if (nodeId !== undefined && nodeId !== null && nodeId > 0) {
      params.set("node_id", String(nodeId));
    }
    const localFile = new File(fileUri);
    const bytes = await localFile.bytes();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const res = await fetch(
        `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/blobs?${params.toString()}`,
        {
          method: "POST",
          headers: authHeaders(server.token, {
            "Content-Type": mimeType || "application/octet-stream",
          }),
          body: bytes,
          signal: controller.signal,
        },
      );
      const text = await res.text();
      if (!res.ok) throwHttpError(text, res.status);
      return JSON.parse(text) as { attachment: Attachment };
    } finally {
      clearTimeout(timer);
    }
  },

  async downloadAuthenticatedBlob(
    server: SavedServer,
    rawUrl: string,
  ): Promise<Uint8Array> {
    const src = authenticatedImageSource(server, rawUrl);
    if (!src) throw new Error("Invalid or unsafe file URL");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const res = await fetch(src.uri, {
        method: "GET",
        headers: src.headers,
        signal: controller.signal,
      });
      if (!res.ok) throwHttpError(await res.text(), res.status);
      return new Uint8Array(await res.arrayBuffer());
    } finally {
      clearTimeout(timer);
    }
  },

  listWorkspaceShares(server: SavedServer, wsId: number): Promise<{ sites: PageShareConfig[] }> {
    return jsonRequest<{ sites: PageShareConfig[] }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/shares`,
      { token: server.token },
    );
  },

  getPageShare(server: SavedServer, wsId: number, nodeId: number): Promise<PageShareConfig> {
    return jsonRequest<PageShareConfig>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}/share`,
      { token: server.token },
    );
  },

  upsertPageShare(
    server: SavedServer,
    wsId: number,
    nodeId: number,
    patch: PageSharePatch,
  ): Promise<PageShareConfig> {
    return jsonRequest<PageShareConfig>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}/share`,
      { method: "PUT", token: server.token, body: patch },
    );
  },

  revokePageShare(server: SavedServer, wsId: number, nodeId: number): Promise<{ shared: boolean }> {
    return jsonRequest<{ shared: boolean }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}/share`,
      { method: "DELETE", token: server.token },
    );
  },

  pushPublishSite(server: SavedServer, wsId: number, nodeId: number): Promise<PublishPushResult> {
    return jsonRequest<PublishPushResult>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}/publish/push`,
      { method: "POST", token: server.token },
    );
  },

  publicSiteUrl(server: SavedServer, cfg: PageShareConfig): string {
    if (cfg.custom_domain) return `https://${cfg.custom_domain}`;
    if (cfg.remote_host_url && (cfg.remote_site_slug || cfg.slug)) {
      const rh = cfg.remote_host_url.replace(/\/+$/, "");
      return `${rh}/p/${encodeURIComponent(cfg.remote_site_slug || cfg.slug || "")}`;
    }
    const base = vaultApiBase(server).replace(/\/+$/, "");
    if (cfg.mode === "site" && cfg.slug) {
      return `${base}/p/${encodeURIComponent(cfg.slug)}`;
    }
    if (cfg.token) return `${base}/s/${encodeURIComponent(cfg.token)}`;
    return base;
  },

  queryCollectionBlock(
    server: SavedServer,
    wsId: number,
    blockId: number,
    input: {
      filters?: Array<{ field: string; op: string; value?: string; join?: "and" | "or"; disabled?: boolean }>;
      search?: string;
      sort_field?: string;
      sort_desc?: boolean;
      group_by?: string;
      agg_field?: string;
      offset?: number;
      limit?: number;
      omit_body?: boolean;
    },
    opts?: { signal?: AbortSignal },
  ): Promise<{
    total: number;
    offset: number;
    limit: number;
    has_more: boolean;
    summary: { count: number; num_count: number; sum?: number; avg?: number; min?: number; max?: number };
    groups: Array<{
      value: string;
      stats: { count: number; num_count: number; sum?: number; avg?: number; min?: number; max?: number };
    }>;
    nodes: TrackrNode[];
  }> {
    return jsonRequest(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/blocks/${blockId}/query`,
      { method: "POST", token: server.token, body: input, signal: opts?.signal },
    );
  },

  listNotifications(
    server: SavedServer,
    wsId: number,
    unreadOnly = false,
  ): Promise<{
    notifications: Array<{
      id: number;
      workspace_id: number;
      recipient: string;
      kind: string;
      node_id: number | null;
      actor: string;
      title: string;
      body: string;
      read_at: string;
      created_at: string;
    }>;
    unread_count: number;
  }> {
    const q = unreadOnly ? "?unread=1" : "";
    return jsonRequest(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/notifications${q}`,
      { token: server.token },
    );
  },

  markNotificationRead(server: SavedServer, wsId: number, id: number): Promise<{ ok: boolean }> {
    return jsonRequest(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/notifications/${id}/read`,
      { method: "POST", token: server.token },
    );
  },

  markAllNotificationsRead(server: SavedServer, wsId: number): Promise<{ ok: boolean }> {
    return jsonRequest(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/notifications/read-all`,
      { method: "POST", token: server.token },
    );
  },

  listPageAcl(
    server: SavedServer,
    wsId: number,
    nodeId: number,
  ): Promise<{
    rules: Array<{
      workspace_id: number;
      node_id: number;
      username: string;
      role: "none" | "view" | "edit" | "owner";
      updated_at: string;
    }>;
  }> {
    return jsonRequest(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}/acl`,
      { token: server.token },
    );
  },

  setPageAclRule(
    server: SavedServer,
    wsId: number,
    nodeId: number,
    username: string,
    role: "none" | "view" | "edit" | "owner",
  ): Promise<{
    rules: Array<{
      workspace_id: number;
      node_id: number;
      username: string;
      role: "none" | "view" | "edit" | "owner";
      updated_at: string;
    }>;
  }> {
    return jsonRequest(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}/acl`,
      { method: "PUT", token: server.token, body: { username, role } },
    );
  },

  deletePageAclRule(
    server: SavedServer,
    wsId: number,
    nodeId: number,
    username: string,
  ): Promise<{
    rules: Array<{
      workspace_id: number;
      node_id: number;
      username: string;
      role: "none" | "view" | "edit" | "owner";
      updated_at: string;
    }>;
  }> {
    return jsonRequest(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}/acl/${encodeURIComponent(username)}`,
      { method: "DELETE", token: server.token },
    );
  },

  listPublicForms(
    server: SavedServer,
    wsId: number,
  ): Promise<{
    forms: Array<{
      token: string;
      workspace_id: number;
      block_id: number;
      title: string;
      description: string;
      submit_label: string;
      success_message: string;
      enabled: boolean;
      expires_at: string;
      submissions_count: number;
      path: string;
      created_at: string;
      updated_at: string;
    }>;
  }> {
    return jsonRequest(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/forms`,
      { token: server.token },
    );
  },

  upsertPublicForm(
    server: SavedServer,
    wsId: number,
    blockId: number,
    patch: {
      title?: string;
      description?: string;
      submit_label?: string;
      success_message?: string;
      enabled?: boolean;
      expires_at?: string;
    },
  ): Promise<{
    form: {
      token: string;
      workspace_id: number;
      block_id: number;
      title: string;
      description: string;
      submit_label: string;
      success_message: string;
      enabled: boolean;
      expires_at: string;
      submissions_count: number;
      path: string;
    };
  }> {
    return jsonRequest(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/blocks/${blockId}/form`,
      { method: "PUT", token: server.token, body: patch },
    );
  },

  deletePublicForm(server: SavedServer, wsId: number, blockId: number): Promise<{ deleted: boolean }> {
    return jsonRequest(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/blocks/${blockId}/form`,
      { method: "DELETE", token: server.token },
    );
  },

  hybridSearch(
    server: SavedServer,
    wsId: number,
    query: string,
    limit = 30,
  ): Promise<{
    nodes: TrackrNode[];
    mode?: string;
    scores?: Record<number, number>;
  }> {
    return jsonRequest(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/search?q=${encodeURIComponent(query)}&mode=hybrid&limit=${limit}`,
      { token: server.token },
    );
  },
};
