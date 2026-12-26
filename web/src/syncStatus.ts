// Sync state of the vault this page has open (GET /api/v1/sync/status), and
// of offline copies listed by a local server (/api/v1/vaults "sync"). Only a
// synced copy shows one: home and unsynced vaults have nothing to say. The
// status also carries the page's access to the vault, which sets canEdit.

import { createEffect, createSignal } from "solid-js";
import type { RelaySyncStatus, TrackrClient } from "./api";
import { setVaultAccess } from "./app/access";
import { foreignBearerFor, isForeignUrl } from "./servers";

export interface MirrorStatus {
  workspace_id: number;
  dir_path: string;
  last_ok: number;
  last_error: string;
  last_error_at: number;
}

export interface SyncStatus {
  role: "home" | "device";
  device: number;
  name: string;
  remote: string;
  pending: number;
  rejected?: number;
  last_ok: number;
  last_try: number;
  last_error: string;
  conflicts: number;
  /** Home turned this copy away (member removed, account disabled). */
  refused?: boolean;
  /** "owner", "editor", "viewer", or "" (no accounts). */
  access?: string;
  login_required: boolean;
  /** Live folder mirror status per workspace reported by the server. */
  mirrors?: MirrorStatus[];
}

/** An offline copy's sync state as a local server lists it. */
export interface CopySync {
  pending: number;
  last_ok: number;
  last_try: number;
  error: string;
  conflicts: number;
  refused: boolean;
  access: string;
}

export type SyncPillState = { label: string; title: string; tone: "quiet" | "busy" | "error" };

function ago(unixSeconds: number, nowMs: number): string {
  if (!unixSeconds) return "never";
  const s = Math.max(0, Math.round(nowMs / 1000 - unixSeconds));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

/** The host a copy's home address names ("http://10.0.0.2:7400/v/work" -> "10.0.0.2:7400"). */
export function homeHost(remote: string): string {
  try {
    return new URL(remote).host;
  } catch {
    return remote.replace(/^https?:\/\//, "").split("/")[0] ?? remote;
  }
}

/**
 * One copy's sync state in a few words: the footer of an open copy and the
 * switcher's rows of copies both say it this way.
 */
export function copyState(st: CopySync, home: string, nowMs: number = Date.now()): SyncPillState {
  const waiting = st.pending === 1 ? "1 change waiting" : `${st.pending} changes waiting`;
  const where = `Offline copy of ${home}. Last sync ${ago(st.last_ok, nowMs)}.`;
  const viewOnly = st.access === "viewer" ? "\nYour account can only view this vault: changes come in, none go out." : "";
  if (st.refused) {
    return { label: "Stopped", title: `${where}\n${st.error}${viewOnly}`, tone: "error" };
  }
  if (st.error) {
    return {
      label: st.pending > 0 ? `Home offline · ${st.pending}` : "Home offline",
      title: `${where}\n${st.error}${st.pending > 0 ? `\n${waiting}; they sync when home is back.` : ""}${viewOnly}`,
      tone: "error",
    };
  }
  if (st.pending > 0) return { label: `${st.pending} waiting`, title: `${where}\n${waiting}.${viewOnly}`, tone: "busy" };
  return { label: "Synced", title: `${where}${viewOnly}`, tone: "quiet" };
}

/** What the sidebar footer says for the open vault's sync state; null when it isn't a copy. */
export function syncPillState(st: SyncStatus | null, nowMs: number = Date.now()): SyncPillState | null {
  if (!st || st.role !== "device") return null;
  const state = copyState(
    {
      pending: st.pending,
      last_ok: st.last_ok,
      last_try: st.last_try,
      error: st.last_error,
      conflicts: st.conflicts,
      refused: !!st.refused,
      access: st.access ?? "",
    },
    homeHost(st.remote),
    nowMs,
  );
  const label = state.label === "Synced" ? "⇅ Synced" : state.label.endsWith("waiting") ? `⇅ ${st.pending}` : `⇅ ${state.label}`;
  return { ...state, label, title: `Synced as "${st.name}". ${state.title}` };
}

/** Returns true only for HTTP(S) vault URLs that can serve `/api/v1/sync/status`. */
export function isHttpSyncUrl(url: string): boolean {
  const trimmed = (url || "").trim().toLowerCase();
  if (!trimmed) return false;
  if (trimmed.startsWith("local://") || trimmed.startsWith("relay://")) return false;
  return true;
}

/** What the sidebar footer says for an E2EE Relay Sync vault; null when relay sync is disabled. */
export function relayPillState(
  st: RelaySyncStatus | null,
  nowMs: number = Date.now(),
): SyncPillState | null {
  if (!st || !st.enabled) return null;
  const host = st.relay_url ? homeHost(st.relay_url) : "relay";
  const where = `E2EE Relay Sync (${host}). Last sync ${ago(st.last_ok, nowMs)}.`;
  if (st.last_error) {
    return {
      label: st.pending > 0 ? `⇅ E2EE error · ${st.pending}` : "⇅ E2EE error",
      title: `${where}\n${st.last_error}${
        st.pending > 0 ? `\n${st.pending} pending change${st.pending === 1 ? "" : "s"}.` : ""
      }`,
      tone: "error",
    };
  }
  if (st.pending > 0) {
    return {
      label: `⇅ E2EE · ${st.pending}`,
      title: `${where}\n${st.pending} encrypted change${st.pending === 1 ? "" : "s"} waiting to sync.`,
      tone: "busy",
    };
  }
  return {
    label: "⇅ E2EE Synced",
    title: `${where}\nSeq #${st.pulled_seq} · Device #${st.device_id}.`,
    tone: "quiet",
  };
}

/**
 * Combines replica copy sync status and E2EE Relay Sync status into one sidebar pill,
 * prioritizing errors over pending work over quiet synced states.
 */
export function combinedSyncPillState(
  replica: SyncStatus | null,
  relay: RelaySyncStatus | null,
  nowMs: number = Date.now(),
): SyncPillState | null {
  const r = syncPillState(replica, nowMs);
  const e = relayPillState(relay, nowMs);
  if (!r) return e;
  if (!e) return r;
  const rank = (tone: SyncPillState["tone"]) => (tone === "error" ? 2 : tone === "busy" ? 1 : 0);
  const primary = rank(e.tone) >= rank(r.tone) ? e : r;
  return {
    ...primary,
    title: `${r.title}\n\n${e.title}`,
  };
}

/** Polls the sync status of the vault at baseUrl() every few seconds. */
export function createSyncStatus(baseUrl: () => string, everyMs = 4000) {
  const [status, setStatus] = createSignal<SyncStatus | null>(null);
  createEffect(
    () => baseUrl().replace(/\/+$/, ""),
    (url) => {
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      setStatus(null);
      if (!isHttpSyncUrl(url)) return;
      async function poll() {
        if (stopped) return;
        if (typeof document !== "undefined" && document.visibilityState === "hidden") {
          timer = setTimeout(poll, everyMs);
          return;
        }
        let again = true;
        try {
          const foreign = isForeignUrl(url);
          const token = foreign ? foreignBearerFor(url) : "";
          const headers: Record<string, string> = {};
          if (token) headers.Authorization = `Bearer ${token}`;
          const res = await fetch(`${url}/api/v1/sync/status`, {
            cache: "no-store",
            headers,
            ...(foreign ? { credentials: "omit" as RequestCredentials } : {}),
          });
          if (stopped) return;
          const next = res.ok ? ((await res.json()) as SyncStatus) : null;
          setStatus(next);
          if (res.ok) setVaultAccess(next?.access ?? "");
          // A server without sync (404), or home, which never changes role while
          // running, has nothing more to say.
          if (res.status === 404 || next?.role === "home") again = false;
        } catch {
          if (!stopped) setStatus(null);
        }
        if (!stopped && again) timer = setTimeout(poll, everyMs);
      }
      void poll();
      return () => {
        stopped = true;
        if (timer) clearTimeout(timer);
      };
    },
  );
  return status;
}

/**
 * Polls E2EE Relay Sync status for `relay://` vaults (in-memory/IDB) and connected
 * HTTP servers that have Relay Sync enabled. Never polls `local://` vaults.
 */
export function createRelaySyncStatus(
  baseUrl: () => string,
  getClient: () => TrackrClient,
  connected: () => boolean,
  everyMs = 4000,
) {
  const [relayStatus, setRelayStatus] = createSignal<RelaySyncStatus | null>(null);
  createEffect(
    () => [baseUrl().replace(/\/+$/, ""), connected()] as const,
    ([url, isConn]) => {
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      setRelayStatus(null);
      const lower = url.toLowerCase();
      if (!url || lower.startsWith("local://")) return;
      const isDirectRelay = lower.startsWith("relay://");
      if (!isDirectRelay && !isConn) return;

      async function poll() {
        if (stopped) return;
        if (typeof document !== "undefined" && document.visibilityState === "hidden") {
          timer = setTimeout(poll, everyMs);
          return;
        }
        let again = isDirectRelay;
        try {
          const st = await getClient().getRelayStatus();
          if (stopped) return;
          setRelayStatus(st?.enabled ? st : null);
          if (st?.enabled) again = true;
        } catch {
          if (!stopped && !isDirectRelay) setRelayStatus(null);
        }
        if (!stopped && again) timer = setTimeout(poll, everyMs);
      }
      void poll();
      return () => {
        stopped = true;
        if (timer) clearTimeout(timer);
      };
    },
  );
  return relayStatus;
}
