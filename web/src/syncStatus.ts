// Sync state of the vault this page has open (GET /api/v1/sync/status), and
// of offline copies listed by a local server (/api/v1/vaults "sync"). Only a
// synced copy shows one: home and unsynced vaults have nothing to say. The
// status also carries the page's access to the vault, which sets canEdit.

import { createEffect, createSignal } from "solid-js";
import { setVaultAccess } from "./app/access";
import { foreignBearerFor, isForeignUrl } from "./servers";

export interface SyncStatus {
  role: "home" | "device";
  device: number;
  name: string;
  remote: string;
  pending: number;
  last_ok: number;
  last_try: number;
  last_error: string;
  conflicts: number;
  /** Home turned this copy away (member removed, account disabled). */
  refused?: boolean;
  /** "owner", "editor", "viewer", or "" (no accounts). */
  access?: string;
  login_required: boolean;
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

/** Polls the sync status of the vault at baseUrl() every few seconds. */
export function createSyncStatus(baseUrl: () => string, everyMs = 4000) {
  const [status, setStatus] = createSignal<SyncStatus | null>(null);
  createEffect(
    () => baseUrl().replace(/\/+$/, ""),
    (url) => {
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      setStatus(null);
      if (!url) return;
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
