// Trackr PWA Service Worker: instant app-shell loading + offline read fallback.
// Never caches auth endpoints or non-GET mutations.

const SHELL_CACHE = "trackr-shell-v79";
const DATA_CACHE = "trackr-data-v79";
const APP_SHELL_KEY = "/__trackr_app_shell__";
const PRECACHE = ["/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/apple-touch-icon.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((c) => c.addAll(PRECACHE).catch(() => undefined)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  } else if (event.data && event.data.type === "CLEAR_DATA_CACHE") {
    const replyPort = event.ports && event.ports[0];
    event.waitUntil(
      caches
        .delete(DATA_CACHE)
        .catch(() => false)
        .finally(() => {
          if (replyPort) replyPort.postMessage({ ok: true });
        }),
    );
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE && k !== DATA_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isCacheableReadApi(pathname) {
  if (pathname.includes("/api/v1/auth/")) return false;
  if (pathname.includes("/api/v1/sync/")) return false;
  return (
    pathname.endsWith("/api/v1/bootstrap") ||
    pathname.endsWith("/api/v1/meta") ||
    pathname.endsWith("/api/v1/workspaces") ||
    /\/api\/v1\/workspaces\/\d+\/(nodes|blocks|models)$/.test(pathname)
  );
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Hashed Vite assets & static icons: cache-first.
  if (url.pathname.startsWith("/assets/") || PRECACHE.includes(url.pathname)) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  // Read-only workspace JSON: network-first, fall back to last cached snapshot offline.
  // Live reachability and auth checks (`?_live=1` or `cache: "no-store"`) must always hit
  // the real network so an expired session or dead server isn't masked by a stale 200.
  if (isCacheableReadApi(url.pathname)) {
    if (req.cache === "no-store" || url.searchParams.has("_live")) return;
    event.respondWith(
      caches.open(DATA_CACHE).then(async (cache) => {
        try {
          const res = await fetch(req);
          if (res.ok) {
            cache.put(req, res.clone());
          } else if (res.status === 401 || res.status === 403) {
            // Never retain authenticated API data after a 401/403.
            await cache.delete(req).catch(() => undefined);
            if (res.status === 401) {
              await caches.delete(DATA_CACHE).catch(() => undefined);
            }
          }
          return res;
        } catch {
          const hit = await cache.match(req);
          if (hit) return hit;
          return new Response(JSON.stringify({ error: "Offline" }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          });
        }
      }),
    );
    return;
  }

  // Navigation requests: network-first with resilient cached app-shell fallback for offline open.
  if (req.mode === "navigate") {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        try {
          const res = await fetch(req);
          if (res.ok && res.headers.get("content-type")?.includes("text/html")) {
            cache.put(req, res.clone());
            cache.put(APP_SHELL_KEY, res.clone());
          }
          return res;
        } catch {
          return (
            (await cache.match(req)) ||
            (await cache.match(APP_SHELL_KEY)) ||
            (await cache.match("/")) ||
            Response.error()
          );
        }
      }),
    );
  }
});
