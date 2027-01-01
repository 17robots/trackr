// Servers in the vault switcher: which server a vault URL belongs to, the
// tokens this browser holds for other servers, and the handoff that signs a
// page on another server in.
//
// Another server is another origin. The switcher calls it with its token in
// the Authorization header and never with cookies (the server only lets a
// foreign origin in with a bearer token). Switching to one of its vaults
// opens that server's page with the token in the URL fragment, which the
// page takes, strips from the address at once, and turns into its own
// session cookie.

import type { VaultConnection, Workspace } from "./api";
import type { CopySync } from "./syncStatus";
import { normalizeVaultUrl, pageVaultPrefix, VAULTS_STORAGE_KEY } from "./workspacePrefs";

export const SERVER_TOKENS_KEY = "trackr.serverTokens.v1";
const HANDOFF_KEY = "trackr-token";
const HOME_HANDOFF_KEY = "trackr-home";
const DESKTOP_REMOTE_KEY = "trackr.desktopRemote.v1";

export interface ServerUser {
  id: number;
  username: string;
  is_admin: boolean;
  can_create_vaults: boolean;
  mcp_allowed: boolean;
  disabled: boolean;
  created_at?: string;
}

export interface ServerVault {
  name: string;
  title: string;
  path: string;
  /** The account's role: owner, editor, viewer, or "" (an admin who isn't a member). */
  role?: string;
  /** More than one member. */
  shared?: boolean;
  /** An offline copy kept by this (local) server: its home vault's address. */
  copy_of?: string;
  /** An offline copy's sync state. */
  sync?: CopySync;
  /** A local vault opened from outside the default vaults folder. */
  external?: boolean;
  /** Absolute file path for an external local vault. */
  file_path?: string;
}

export interface PublicAuthProvider {
  id: string;
  label: string;
  kind: string;
  allow_linking: boolean;
}

/** GET /api/v1/meta: a vault server (mode "vaults") or a single vault. */
export interface ServerMeta {
  mode?: string;
  version?: string;
  desktop?: boolean;
  accounts?: boolean;
  setup_needed?: boolean;
  registration?: "open" | "invite" | "closed";
  sso_only?: boolean;
  email_enabled?: boolean;
  auth_providers?: PublicAuthProvider[];
  user?: ServerUser | null;
  vaults?: ServerVault[];
  workspaces?: Workspace[];
}

/** The origin (scheme://host:port) a vault or server URL lives on, or "". */
export function serverOrigin(url: string): string {
  const norm = normalizeVaultUrl(url);
  if (!norm) return "";
  try {
    return new URL(norm).origin;
  } catch {
    return "";
  }
}

/** Extracts and strips an `#invite=<code>` fragment param if present. */
export function takeInviteFromHash(loc: { hash: string; pathname: string; search: string } = window.location): string {
  const raw = loc.hash.replace(/^#/, "");
  if (!raw) return "";
  const parts = raw.split("&");
  let code = "";
  const kept: string[] = [];
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq) === "invite") {
      try {
        code = decodeURIComponent(part.slice(eq + 1)).trim();
      } catch {
        code = "";
      }
    } else if (part) {
      kept.push(part);
    }
  }
  if (code && typeof window !== "undefined" && loc === window.location) {
    const nextHash = kept.length > 0 ? `#${kept.join("&")}` : "";
    window.history.replaceState(null, "", `${loc.pathname}${loc.search}${nextHash}`);
  }
  return code;
}

/** Extracts and strips `#auth-error=...` or `#linked=...` returned from an OAuth callback. */
export function takeAuthFeedbackFromHash(
  loc: { hash: string; pathname: string; search: string } = window.location,
): { error: string; linked: string } {
  const raw = loc.hash.replace(/^#/, "");
  if (!raw) return { error: "", linked: "" };
  const parts = raw.split("&");
  let error = "";
  let linked = "";
  const kept: string[] = [];
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq > 0) {
      const k = part.slice(0, eq);
      let v = "";
      try {
        v = decodeURIComponent(part.slice(eq + 1)).trim();
      } catch {
        v = "";
      }
      if (k === "auth-error") {
        error = v;
        continue;
      }
      if (k === "linked") {
        linked = v;
        continue;
      }
    }
    if (part) kept.push(part);
  }
  if ((error || linked) && typeof window !== "undefined" && loc === window.location) {
    const nextHash = kept.length > 0 ? `#${kept.join("&")}` : "";
    window.history.replaceState(null, "", `${loc.pathname}${loc.search}${nextHash}`);
  }
  return { error, linked };
}

/** Builds the OAuth2/OIDC start URL on a Trackr server. */
export function oauthStartUrl(
  origin: string,
  providerId: string,
  opts: { mode: "login" | "register" | "link"; invite?: string; returnTo?: string },
): string {
  const base = origin ? origin.replace(/\/+$/, "") : "";
  const params = new URLSearchParams();
  params.set("mode", opts.mode);
  if (opts.invite?.trim()) params.set("invite", opts.invite.trim());
  if (opts.returnTo) params.set("return_to", opts.returnTo);
  return `${base}/api/v1/auth/oauth/${encodeURIComponent(providerId)}/start?${params.toString()}`;
}

/** Whether origin is this computer: 127.0.0.1, localhost or [::1]. */
export function isLoopbackOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}

/** How the switcher names a server: "This computer" for a loopback one, else its host. */
export function serverLabel(origin: string): string {
  if (isLoopbackOrigin(origin)) return "This computer";
  return origin.replace(/^https?:\/\//, "");
}

/** Display name for a server origin, preferring the user's saved label if set. */
export function savedServerLabel(saved: VaultConnection[], origin: string): string {
  if (isLoopbackOrigin(origin)) return "This computer";
  const found = saved.find((v) => serverOrigin(v.url) === origin && v.label.trim());
  return found ? found.label.trim() : serverLabel(origin);
}

/**
 * Whether a page on pageProtocol can't call origin: an https page may not
 * fetch plain http (mixed content), except from this computer, which
 * browsers treat as secure.
 */
export function blockedByMixedContent(pageProtocol: string, origin: string): boolean {
  return pageProtocol === "https:" && origin.startsWith("http:") && !isLoopbackOrigin(origin);
}

/** The saved servers other than current, one per origin, in saved order. */
export function otherServers(saved: VaultConnection[], currentOrigin: string): { label: string; origin: string }[] {
  const seen = new Set<string>([currentOrigin]);
  const out: { label: string; origin: string }[] = [];
  for (const v of saved) {
    const origin = serverOrigin(v.url);
    if (!origin || seen.has(origin)) continue;
    seen.add(origin);
    out.push({ label: v.label, origin });
  }
  return out;
}

/** The page address of a vault on origin, carrying token (and optional home origin) in the fragment. */
export function handoffUrl(origin: string, vaultPath: string, token = "", homeOrigin = ""): string {
  const path = `${vaultPath.replace(/\/+$/, "")}/`;
  const base = `${origin}${path.startsWith("/") ? path : `/${path}`}`;
  const parts: string[] = [];
  if (token) parts.push(`${HANDOFF_KEY}=${encodeURIComponent(token)}`);
  if (homeOrigin && serverOrigin(homeOrigin) && serverOrigin(homeOrigin) !== serverOrigin(origin)) {
    parts.push(`${HOME_HANDOFF_KEY}=${encodeURIComponent(serverOrigin(homeOrigin))}`);
  }
  return parts.length > 0 ? `${base}#${parts.join("&")}` : base;
}

/**
 * The handed-over token and optional home origin in a location hash, and the
 * hash left once they are removed (other fragment parts are kept); null when
 * neither is present.
 */
export function takeHandoff(hash: string): { token: string; home: string; rest: string } | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw) return null;
  const parts = raw.split("&");
  let token = "";
  let home = "";
  let found = false;
  const kept: string[] = [];
  for (const p of parts) {
    if (p.startsWith(`${HANDOFF_KEY}=`)) {
      found = true;
      try {
        token = decodeURIComponent(p.slice(HANDOFF_KEY.length + 1));
      } catch {
        token = "";
      }
    } else if (p.startsWith(`${HOME_HANDOFF_KEY}=`)) {
      found = true;
      try {
        home = serverOrigin(decodeURIComponent(p.slice(HOME_HANDOFF_KEY.length + 1)));
      } catch {
        home = "";
      }
    } else if (p) {
      kept.push(p);
    }
  }
  if (!found) return null;
  return { token, home, rest: kept.length > 0 ? `#${kept.join("&")}` : "" };
}

export function loadServerTokens(): Record<string, string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(SERVER_TOKENS_KEY) ?? "{}") as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === "string" && v) out[k] = v;
      }
      return out;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

/** Keeps (or with "" forgets) this browser's token for origin. */
export function saveServerToken(origin: string, token: string) {
  const all = loadServerTokens();
  if (token) all[origin] = token;
  else delete all[origin];
  try {
    localStorage.setItem(SERVER_TOKENS_KEY, JSON.stringify(all));
  } catch {
    // ignore storage errors
  }
  syncDesktopServersFromStorage();
}

export interface DesktopSavedServer {
  label: string;
  url: string;
  token: string;
}

export interface DesktopSavedState {
  servers: DesktopSavedServer[];
  last_vault: string;
}

let desktopStateEnabled = false;

/** Builds the deduplicated remote server+token list for persisting to disk. */
export function buildSavedServersPayload(vaults: VaultConnection[]): DesktopSavedServer[] {
  const host = typeof window !== "undefined" && window.location?.origin ? window.location.origin : "";
  const tokens = loadServerTokens();
  const seen = new Set<string>();
  const out: DesktopSavedServer[] = [];
  for (const v of vaults) {
    const origin = serverOrigin(v.url);
    if (!origin || origin === host || seen.has(origin)) continue;
    seen.add(origin);
    out.push({ label: v.label || serverLabel(origin), url: origin, token: tokens[origin] ?? "" });
  }
  return out;
}

/** Reads saved desktop servers, tokens, and last open vault from the local --vaults server. */
export async function fetchDesktopState(): Promise<DesktopSavedState | null> {
  if (typeof window === "undefined" || !window.location?.origin) return null;
  if (!isLoopbackOrigin(window.location.origin) || !pageVaultPrefix()) return null;
  try {
    const res = await fetch("/api/v1/desktop/state", { cache: "no-store" });
    if (!res.ok) return null;
    desktopStateEnabled = true;
    const data = (await res.json()) as Partial<DesktopSavedState>;
    return {
      servers: Array.isArray(data.servers) ? data.servers : [],
      last_vault: typeof data.last_vault === "string" ? data.last_vault : "",
    };
  } catch {
    return null;
  }
}

/** Persists saved desktop servers/tokens and/or last open vault to .trackr-desktop.json on disk. */
export async function persistDesktopState(patch: Partial<DesktopSavedState>): Promise<void> {
  if (!desktopStateEnabled) return;
  if (typeof window === "undefined" || !window.location?.origin || !isLoopbackOrigin(window.location.origin)) return;
  try {
    await fetch("/api/v1/desktop/state", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
  } catch {
    // non-fatal
  }
}

/** Syncs the current saved vaults + tokens from localStorage to .trackr-desktop.json. */
function syncDesktopServersFromStorage() {
  if (!desktopStateEnabled) return;
  try {
    const raw = JSON.parse(localStorage.getItem(VAULTS_STORAGE_KEY) ?? "[]") as VaultConnection[];
    if (Array.isArray(raw)) {
      void persistDesktopState({ servers: buildSavedServersPayload(raw) });
    }
  } catch {
    // ignore
  }
}

/** Records the currently active vault (local /v/NAME or remote URL) on disk for next launch. */
export function persistLastVault(vaultUrl: string) {
  if (!desktopStateEnabled || typeof window === "undefined" || !window.location?.origin) return;
  if (!vaultUrl.trim()) {
    void persistDesktopState({ last_vault: "" });
    return;
  }
  const norm = normalizeVaultUrl(vaultUrl);
  if (!norm) return;
  const origin = serverOrigin(norm);
  if (origin === window.location.origin) {
    const rel = norm.slice(origin.length).replace(/\/+$/, "");
    if (rel.startsWith("/v/")) {
      void persistDesktopState({ last_vault: rel });
    }
  } else if (origin) {
    void persistDesktopState({ last_vault: norm });
  }
}

/** Whether url lives on a different origin than the page hosting this UI. */
export function isForeignUrl(url: string): boolean {
  if (typeof window === "undefined" || !window.location?.origin) return false;
  const origin = serverOrigin(url);
  return !!origin && origin !== window.location.origin;
}

/** Saved bearer/session token for any origin (including same-origin), or "". */
export function savedTokenFor(url: string): string {
  const origin = serverOrigin(url);
  return origin ? (loadServerTokens()[origin] ?? "") : "";
}

/** Bearer token for a foreign-origin server URL, or "" when same-origin / unknown. */
export function foreignBearerFor(url: string): string {
  if (!isForeignUrl(url)) return "";
  return savedTokenFor(url);
}

/** Registers a remote server's bearer token with the local loopback server so remote <img> blobs load without leaking tokens into URLs. */
export async function registerRemoteProxy(origin: string, token: string): Promise<void> {
  if (typeof window === "undefined" || !window.location?.origin || !isLoopbackOrigin(window.location.origin)) return;
  const clean = serverOrigin(origin);
  if (!clean || clean === window.location.origin) return;
  try {
    await fetch("/api/v1/remote/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ origin: clean, token }),
    });
  } catch {
    // non-fatal: API calls still work directly via Bearer header
  }
}

export function loadDesktopRemoteVault(): string {
  try {
    return sessionStorage.getItem(DESKTOP_REMOTE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveDesktopRemoteVault(url: string) {
  try {
    if (url) sessionStorage.setItem(DESKTOP_REMOTE_KEY, normalizeVaultUrl(url));
    else sessionStorage.removeItem(DESKTOP_REMOTE_KEY);
  } catch {
    // ignore
  }
}

/** Whether an account (or an open local server) may make vaults on a server. */
export function canCreateVaults(meta: ServerMeta | null | undefined): boolean {
  if (!meta || meta.mode !== "vaults") return false;
  if (!meta.accounts) return !meta.setup_needed;
  return !!meta.user && (meta.user.is_admin || meta.user.can_create_vaults);
}

/** The markers a vault row shows. */
export function vaultMarkers(
  v: Pick<ServerVault, "shared">,
  where: { thisComputer: boolean; offlineCopy: boolean },
): { offline: boolean; online: boolean; shared: boolean } {
  return { offline: where.offlineCopy, online: !where.thisComputer && !where.offlineCopy, shared: !!v.shared };
}

/** What the account may do in a vault: a copy's role on its home, else its role here. */
export function vaultAccessOf(v: Pick<ServerVault, "role" | "copy_of" | "sync">): string {
  return v.copy_of ? (v.sync?.access ?? "") : (v.role ?? "");
}

/** A vault's address on origin, the way a copy's copy_of names its home. */
export function vaultAddress(origin: string, vaultPath: string): string {
  const path = vaultPath.replace(/\/+$/, "");
  return `${origin}${path.startsWith("/") ? path : `/${path}`}`;
}

/** The copies a local server lists, by the address of the vault each copies. */
export function copiesByHome(vaults: ServerVault[]): Record<string, ServerVault> {
  const out: Record<string, ServerVault> = {};
  for (const v of vaults) {
    if (v.copy_of) out[v.copy_of.replace(/\/+$/, "")] = v;
  }
  return out;
}

/**
 * Whether the page's own server can keep offline copies: a --vaults server
 * on this computer, where this account may make vaults. Anywhere else there
 * is no "This computer" to keep them in.
 */
export function keepsCopies(currentOrigin: string, meta: ServerMeta | null | undefined): boolean {
  return isLoopbackOrigin(currentOrigin) && canCreateVaults(meta);
}

/**
 * The origin a typed server address names, or why it can't be added: the
 * one check the switcher's and the settings' Add server share.
 */
export function newServerOrigin(url: string, known: string[]): { origin: string } | { error: string } {
  const origin = serverOrigin(url);
  if (!origin) return { error: "That isn't a server address." };
  if (known.includes(origin)) return { error: "That server is already in the list." };
  return { origin };
}

export class ServerCallError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: unknown = null,
  ) {
    super(message);
  }
}

/**
 * Calls a server's root API. With a token it sends it as a bearer and no
 * cookies (another server); without, the page's own cookies (this server).
 */
export async function serverCall<T>(
  origin: string,
  method: string,
  path: string,
  opts: { token?: string; body?: unknown } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(`${origin}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    cache: "no-store",
    credentials: opts.token ? "omit" : "same-origin",
  });
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    const msg = (parsed as { error?: string } | null)?.error || `HTTP ${res.status}`;
    throw new ServerCallError(msg, res.status, parsed);
  }
  return parsed as T;
}
