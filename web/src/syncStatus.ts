// Sync state of the server this page talks to (GET /api/v1/sync/status).
// Only a synced device shows it: home and unsynced vaults have nothing to say.

import { createSignal, onCleanup } from "solid-js";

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
  login_required: boolean;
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

/** What the sidebar footer says for a device's sync state; null when there is none. */
export function syncPillState(st: SyncStatus | null, nowMs: number = Date.now()): SyncPillState | null {
  if (!st || st.role !== "device") return null;
  const waiting = st.pending === 1 ? "1 change waiting" : `${st.pending} changes waiting`;
  const where = `Synced with ${st.remote} as "${st.name}". Last sync ${ago(st.last_ok, nowMs)}.`;
  if (st.last_error) {
    return {
      label: st.pending > 0 ? `⇅ Home offline · ${st.pending}` : "⇅ Home offline",
      title: `${where}\n${st.last_error}${st.pending > 0 ? `\n${waiting}; they sync when home is back.` : ""}`,
      tone: "error",
    };
  }
  if (st.pending > 0) return { label: `⇅ ${st.pending}`, title: `${where}\n${waiting}.`, tone: "busy" };
  return { label: "⇅ Synced", title: where, tone: "quiet" };
}

/** Polls the sync status of the server at baseUrl() every few seconds. */
export function createSyncStatus(baseUrl: () => string, everyMs = 4000) {
  const [status, setStatus] = createSignal<SyncStatus | null>(null);
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  async function poll() {
    let again = true;
    try {
      const res = await fetch(`${baseUrl().replace(/\/+$/, "")}/api/v1/sync/status`, { cache: "no-store" });
      const next = res.ok ? ((await res.json()) as SyncStatus) : null;
      setStatus(next);
      // A server without sync (404), or home, which never changes role while
      // running, has nothing more to say. (Solid 2 signal writes are not
      // visible synchronously, so this reads next, not status().)
      if (res.status === 404 || next?.role === "home") again = false;
    } catch {
      setStatus(null);
    }
    if (!stopped && again) timer = setTimeout(poll, everyMs);
  }
  void poll();
  onCleanup(() => {
    stopped = true;
    if (timer) clearTimeout(timer);
  });
  return status;
}
