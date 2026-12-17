// Detects when the connected Trackr server is running a newer version than the
// currently loaded web bundle (or when a Service Worker update is waiting) and
// offers a one-tap clean reload that flushes stale caches.

declare const __TRACKR_APP_VERSION__: string | undefined;

export function currentClientVersion(): string {
  try {
    return typeof __TRACKR_APP_VERSION__ === "string" ? __TRACKR_APP_VERSION__ : "";
  } catch {
    return "";
  }
}

export function parseSemver(v: string): [number, number, number] | null {
  const m = v.trim().replace(/^v/i, "").match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** True when `serverVer` is strictly newer than `clientVer`. */
export function isNewerServerVersion(clientVer: string, serverVer: string): boolean {
  const c = parseSemver(clientVer);
  const s = parseSemver(serverVer);
  if (!c || !s) return false;
  if (s[0] !== c[0]) return s[0] > c[0];
  if (s[1] !== c[1]) return s[1] > c[1];
  return s[2] > c[2];
}

/** Clears Service Worker caches and performs a fresh reload. */
export async function reloadFreshApp(): Promise<void> {
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg?.update().catch(() => {});
      if (reg?.waiting) {
        reg.waiting.postMessage({ type: "SKIP_WAITING" });
      }
    }
  } catch {
    // proceed to reload anyway
  }
  window.location.reload();
}

/** Watches Service Worker updates and visibility returns; invokes `onUpdate` when ready. */
export function startServiceWorkerUpdateWatcher(onUpdate: () => void): () => void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return () => {};
  let active = true;
  let attachedReg: ServiceWorkerRegistration | null = null;

  const onUpdateFound = () => {
    const sw = attachedReg?.installing;
    if (!sw) return;
    sw.addEventListener("statechange", () => {
      if (sw.state === "installed" && navigator.serviceWorker.controller && active) {
        onUpdate();
      }
    });
  };

  const checkReg = async () => {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg || !active) return;
      if (reg.waiting) {
        onUpdate();
        return;
      }
      if (attachedReg !== reg) {
        attachedReg?.removeEventListener("updatefound", onUpdateFound);
        attachedReg = reg;
        reg.addEventListener("updatefound", onUpdateFound);
      }
      await reg.update().catch(() => {});
    } catch {
      // ignore SW registration errors
    }
  };

  void checkReg();
  const onVis = () => {
    if (document.visibilityState === "visible") void checkReg();
  };
  document.addEventListener("visibilitychange", onVis);
  return () => {
    active = false;
    document.removeEventListener("visibilitychange", onVis);
    attachedReg?.removeEventListener("updatefound", onUpdateFound);
    attachedReg = null;
  };
}

export interface GithubReleaseCheck {
  version: string;
  url: string;
  newer: boolean;
}

/**
 * Checks GitHub Releases on demand to see if a newer Trackr binary/release exists.
 */
export async function checkLatestGithubRelease(): Promise<GithubReleaseCheck | null> {
  try {
    const res = await fetch("https://api.github.com/repos/17robots/trackr/releases/latest", {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { tag_name?: string; html_url?: string };
    const latest = String(data.tag_name ?? "").replace(/^v/i, "").trim();
    if (!latest) return null;
    const cur = currentClientVersion();
    return {
      version: latest,
      url: data.html_url || `https://github.com/17robots/trackr/releases/tag/v${latest}`,
      newer: cur ? isNewerServerVersion(cur, latest) : false,
    };
  } catch {
    return null;
  }
}
