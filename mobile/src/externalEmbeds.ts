// External embed & Web Bookmark card resolver + cached unfurl client for Trackr Mobile.
// Mirrors web/src/mediaEmbeds.ts so `![embed](url)`, `![bookmark](url)`, and known
// video/audio/design URLs render crisp interactive cards on native mobile.

import { authHeaders, vaultApiBase } from "./api";
import type { SavedServer } from "./types";

export type MobileEmbedProvider =
  | "youtube"
  | "vimeo"
  | "spotify"
  | "loom"
  | "figma"
  | "codepen"
  | "soundcloud"
  | "maps"
  | "web";

export interface MobileExternalEmbedInfo {
  kind: "video" | "provider" | "bookmark";
  provider: MobileEmbedProvider;
  providerLabel: string;
  sourceUrl: string;
  title: string;
  hasCustomTitle: boolean;
  hostname: string;
  thumbnailUrl?: string;
  accentColor: string;
}

export interface UnfurlResult {
  url: string;
  title: string;
  description: string;
  site_name: string;
  image: string;
  favicon: string;
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp)(?:[?#].*)?$/i;

export function resolveMobileExternalEmbed(
  rawUrl: string,
  label = "",
): MobileExternalEmbedInfo | null {
  const trimmed = (rawUrl || "").trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;

  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const cleanLabel = (label || "").trim();
  const isBookmarkExplicit = /^bookmark(?:\s*\||$)/i.test(cleanLabel);
  const isEmbedExplicit = /^embed(?:\s*\||$)/i.test(cleanLabel);
  const displayLabel = cleanLabel
    .replace(/^(?:embed|bookmark)\s*(?:\|\s*)?/i, "")
    .trim();

  if (!isBookmarkExplicit) {
    // 1. YouTube (watch, youtu.be, shorts, live, embed)
    if (
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "youtube-nocookie.com" ||
      host === "youtu.be"
    ) {
      let videoId = "";
      if (host === "youtu.be") {
        videoId = u.pathname.replace(/^\/+/, "").split("/")[0] ?? "";
      } else if (u.pathname === "/watch") {
        videoId = u.searchParams.get("v") ?? "";
      } else {
        const seg = u.pathname.match(/^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{6,20})/);
        if (seg) videoId = seg[1];
      }
      if (/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) {
        return {
          kind: "video",
          provider: "youtube",
          providerLabel: "YouTube",
          sourceUrl: trimmed,
          title: displayLabel || "YouTube Video",
          hasCustomTitle: Boolean(displayLabel),
          hostname: host,
          thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          accentColor: "#e11d48",
        };
      }
    }

    // 2. Vimeo
    if (host === "vimeo.com" || host === "player.vimeo.com") {
      const m = u.pathname.match(/^\/(?:video\/)?(\d{5,15})/);
      if (m) {
        return {
          kind: "provider",
          provider: "vimeo",
          providerLabel: "Vimeo",
          sourceUrl: trimmed,
          title: displayLabel || "Vimeo Video",
          hasCustomTitle: Boolean(displayLabel),
          hostname: host,
          accentColor: "#1ab7ea",
        };
      }
    }

    // 3. Spotify
    if (host === "open.spotify.com") {
      const m = u.pathname.match(
        /^\/(?:intl-[a-z-]+\/)?(?:embed\/)?(track|album|playlist|episode|show)\/([A-Za-z0-9]+)/,
      );
      if (m) {
        const mediaType = m[1];
        return {
          kind: "provider",
          provider: "spotify",
          providerLabel: "Spotify",
          sourceUrl: trimmed,
          title: displayLabel || `Spotify ${mediaType[0].toUpperCase()}${mediaType.slice(1)}`,
          hasCustomTitle: Boolean(displayLabel),
          hostname: host,
          accentColor: "#1db954",
        };
      }
    }

    // 4. Loom
    if (host === "loom.com") {
      const m = u.pathname.match(/^\/(?:share|embed)\/([A-Za-z0-9]+)/);
      if (m) {
        return {
          kind: "provider",
          provider: "loom",
          providerLabel: "Loom",
          sourceUrl: trimmed,
          title: displayLabel || "Loom Recording",
          hasCustomTitle: Boolean(displayLabel),
          hostname: host,
          accentColor: "#625df5",
        };
      }
    }

    // 5. Figma
    if (host === "figma.com") {
      if (u.pathname === "/embed" || /^\/(?:file|design|proto|board|deck|slides)\//.test(u.pathname)) {
        return {
          kind: "provider",
          provider: "figma",
          providerLabel: "Figma",
          sourceUrl: trimmed,
          title: displayLabel || "Figma Design",
          hasCustomTitle: Boolean(displayLabel),
          hostname: host,
          accentColor: "#a259ff",
        };
      }
    }

    // 6. CodePen
    if (host === "codepen.io") {
      const m = u.pathname.match(/^\/([^/]+)\/(?:pen|embed)\/([A-Za-z0-9]+)/);
      if (m) {
        return {
          kind: "provider",
          provider: "codepen",
          providerLabel: "CodePen",
          sourceUrl: trimmed,
          title: displayLabel || `CodePen · ${m[1]}`,
          hasCustomTitle: Boolean(displayLabel),
          hostname: host,
          accentColor: "#76daff",
        };
      }
    }

    // 7. SoundCloud
    if (host === "soundcloud.com" && u.pathname.split("/").filter(Boolean).length >= 2) {
      return {
        kind: "provider",
        provider: "soundcloud",
        providerLabel: "SoundCloud",
        sourceUrl: trimmed,
        title: displayLabel || "SoundCloud",
        hasCustomTitle: Boolean(displayLabel),
        hostname: host,
        accentColor: "#ff5500",
      };
    }

    // 8. Google Maps embed
    if ((host === "google.com" || host === "maps.google.com") && u.pathname.startsWith("/maps/embed")) {
      return {
        kind: "provider",
        provider: "maps",
        providerLabel: "Google Maps",
        sourceUrl: trimmed,
        title: displayLabel || "Google Maps",
        hasCustomTitle: Boolean(displayLabel),
        hostname: host,
        accentColor: "#34a853",
      };
    }
  }

  if (isBookmarkExplicit || isEmbedExplicit) {
    if (!isBookmarkExplicit && IMAGE_EXT_RE.test(u.pathname)) return null;
    const pathPreview =
      u.pathname === "/" ? "" : safeDecodePath(u.pathname).replace(/\/+$/, "");
    const fallbackTitle =
      displayLabel ||
      (pathPreview
        ? `${host}${pathPreview.length > 52 ? `${pathPreview.slice(0, 49)}…` : pathPreview}`
        : host);
    return {
      kind: "bookmark",
      provider: "web",
      providerLabel: host,
      sourceUrl: trimmed,
      title: fallbackTitle,
      hasCustomTitle: Boolean(displayLabel),
      hostname: host,
      accentColor: "#3b82f6",
    };
  }

  return null;
}

function safeDecodePath(p: string): string {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
}

// Client-side in-memory cache + inflight dedupe for GET /api/v1/unfurl.
const unfurlCache = new Map<string, UnfurlResult | null>();
const unfurlInflight = new Map<string, Promise<UnfurlResult | null>>();

export function getCachedUnfurl(url: string): UnfurlResult | null | undefined {
  return unfurlCache.get(url);
}

export async function fetchMobileUnfurl(
  server: SavedServer | null | undefined,
  url: string,
): Promise<UnfurlResult | null> {
  if (!server || !url) return null;
  if (unfurlCache.has(url)) return unfurlCache.get(url) ?? null;
  const existing = unfurlInflight.get(url);
  if (existing) return existing;

  const p = (async (): Promise<UnfurlResult | null> => {
    try {
      const base = vaultApiBase(server);
      const res = await fetch(`${base}/api/v1/unfurl?url=${encodeURIComponent(url)}`, {
        method: "GET",
        headers: authHeaders(server.token),
      });
      if (!res.ok) {
        unfurlCache.set(url, null);
        return null;
      }
      const data = (await res.json()) as Partial<UnfurlResult>;
      const result: UnfurlResult = {
        url: typeof data.url === "string" ? data.url : url,
        title: typeof data.title === "string" ? data.title : "",
        description: typeof data.description === "string" ? data.description : "",
        site_name: typeof data.site_name === "string" ? data.site_name : "",
        image: typeof data.image === "string" ? data.image : "",
        favicon: typeof data.favicon === "string" ? data.favicon : "",
      };
      if (unfurlCache.size > 128) {
        const firstKey = unfurlCache.keys().next().value;
        if (firstKey !== undefined) unfurlCache.delete(firstKey);
      }
      unfurlCache.set(url, result);
      return result;
    } catch {
      return null;
    } finally {
      unfurlInflight.delete(url);
    }
  })();

  unfurlInflight.set(url, p);
  return p;
}
