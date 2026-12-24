// Rich media & external link embed detection (audio, video, PDF, YouTube, Vimeo, Spotify, Loom, Figma, CodePen, SoundCloud, web bookmarks)
// for Reading View & Live Preview.

import { resolveBlobUrl } from "./api";
import { isTrackrBlobUrl, safeMediaUrl } from "./urlSafety";

export type RichMediaKind = "audio" | "video" | "pdf";
export type ExternalEmbedProvider =
  | "youtube"
  | "vimeo"
  | "spotify"
  | "loom"
  | "figma"
  | "codepen"
  | "soundcloud"
  | "maps"
  | "web";

export interface ExternalEmbedInfo {
  kind: "iframe" | "bookmark";
  provider: ExternalEmbedProvider;
  providerLabel: string;
  embedUrl: string;
  sourceUrl: string;
  title: string;
  hasCustomTitle?: boolean;
  hostname: string;
  aspect: "16/9" | "compact" | "tall" | "card";
}

export interface BookmarkUnfurl {
  url: string;
  title: string;
  description: string;
  site_name: string;
  image: string;
  favicon: string;
}

const AUDIO_EXT_RE = /\.(?:mp3|wav|m4a|ogg|oga|flac|aac|opus)(?:[?#].*)?$/i;
const VIDEO_EXT_RE = /\.(?:mp4|webm|mov|m4v|ogv)(?:[?#].*)?$/i;
const PDF_EXT_RE = /\.pdf(?:[?#].*)?$/i;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp)(?:[?#].*)?$/i;

export function classifyRichMediaUrl(url: string, label?: string): RichMediaKind | null {
  // Never classify an unsafe URL scheme as audio/video/pdf (even if label ends in .pdf).
  if (!safeMediaUrl(url, "audio")) return null;
  const target = `${url} ${label ?? ""}`;
  if (AUDIO_EXT_RE.test(url) || (label && AUDIO_EXT_RE.test(label))) return "audio";
  if (VIDEO_EXT_RE.test(url) || (label && VIDEO_EXT_RE.test(label))) return "video";
  // Do not promote arbitrary external URLs to embedded PDF iframes solely from alt text;
  // require the URL path itself to end in `.pdf` or be a Trackr blob/proxy URL.
  if (PDF_EXT_RE.test(url) || (label && PDF_EXT_RE.test(label) && isTrackrBlobUrl(url))) {
    return "pdf";
  }
  if (target.includes("audio/")) return "audio";
  return null;
}

function parseYouTubeStartSeconds(raw: string | null): number {
  if (!raw) return 0;
  if (/^\d+$/.test(raw)) return Math.max(0, Number(raw));
  const m = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i);
  if (!m) return 0;
  return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
}

/**
 * Resolve an external `https://` URL into an interactive iframe embed
 * (YouTube, Vimeo, Spotify, Loom, Figma, CodePen, SoundCloud, Google Maps)
 * or a clean web bookmark card when explicitly requested (`![embed](url)` / `![bookmark](url)`).
 */
export function resolveExternalEmbed(
  rawUrl: string,
  label = "",
  opts?: { allowBookmarkFallback?: boolean },
): ExternalEmbedInfo | null {
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const cleanLabel = label.trim();
  const isBookmarkExplicit = /^bookmark(?:\s*\||$)/i.test(cleanLabel);
  const isEmbedExplicit = /^embed(?:\s*\||$)/i.test(cleanLabel);
  const displayLabel = cleanLabel
    .replace(/^(?:embed|bookmark)\s*(?:\|\s*)?/i, "")
    .trim();

  if (!isBookmarkExplicit) {
    // 1. YouTube (watch, youtu.be, shorts, live, embed)
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com" || host === "youtu.be") {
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
        const start = parseYouTubeStartSeconds(u.searchParams.get("t") ?? u.searchParams.get("start"));
        const embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}${start > 0 ? `?start=${start}` : ""}`;
        return {
          kind: "iframe",
          provider: "youtube",
          providerLabel: "YouTube",
          embedUrl,
          sourceUrl: trimmed,
          title: displayLabel || "YouTube Video",
          hostname: host,
          aspect: "16/9",
        };
      }
    }

    // 2. Vimeo
    if (host === "vimeo.com" || host === "player.vimeo.com") {
      const m = u.pathname.match(/^\/(?:video\/)?(\d{5,15})/);
      if (m) {
        return {
          kind: "iframe",
          provider: "vimeo",
          providerLabel: "Vimeo",
          embedUrl: `https://player.vimeo.com/video/${m[1]}`,
          sourceUrl: trimmed,
          title: displayLabel || "Vimeo Video",
          hostname: host,
          aspect: "16/9",
        };
      }
    }

    // 3. Spotify (track, album, playlist, episode, show)
    if (host === "open.spotify.com") {
      const m = u.pathname.match(/^\/(?:intl-[a-z-]+\/)?(?:embed\/)?(track|album|playlist|episode|show)\/([A-Za-z0-9]+)/);
      if (m) {
        const mediaType = m[1];
        return {
          kind: "iframe",
          provider: "spotify",
          providerLabel: "Spotify",
          embedUrl: `https://open.spotify.com/embed/${mediaType}/${m[2]}`,
          sourceUrl: trimmed,
          title: displayLabel || `Spotify ${mediaType[0].toUpperCase()}${mediaType.slice(1)}`,
          hostname: host,
          aspect: mediaType === "track" || mediaType === "episode" ? "compact" : "tall",
        };
      }
    }

    // 4. Loom
    if (host === "loom.com") {
      const m = u.pathname.match(/^\/(?:share|embed)\/([A-Za-z0-9]+)/);
      if (m) {
        return {
          kind: "iframe",
          provider: "loom",
          providerLabel: "Loom",
          embedUrl: `https://www.loom.com/embed/${m[1]}`,
          sourceUrl: trimmed,
          title: displayLabel || "Loom Recording",
          hostname: host,
          aspect: "16/9",
        };
      }
    }

    // 5. Figma
    if (host === "figma.com") {
      const isEmbedAlready = u.pathname === "/embed";
      if (isEmbedAlready || /^\/(?:file|design|proto|board|deck|slides)\//.test(u.pathname)) {
        return {
          kind: "iframe",
          provider: "figma",
          providerLabel: "Figma",
          embedUrl: isEmbedAlready
            ? trimmed
            : `https://www.figma.com/embed?embed_host=trackr&url=${encodeURIComponent(trimmed)}`,
          sourceUrl: trimmed,
          title: displayLabel || "Figma Design",
          hostname: host,
          aspect: "16/9",
        };
      }
    }

    // 6. CodePen
    if (host === "codepen.io") {
      const m = u.pathname.match(/^\/([^/]+)\/(?:pen|embed)\/([A-Za-z0-9]+)/);
      if (m) {
        return {
          kind: "iframe",
          provider: "codepen",
          providerLabel: "CodePen",
          embedUrl: `https://codepen.io/${m[1]}/embed/${m[2]}?default-tab=result`,
          sourceUrl: trimmed,
          title: displayLabel || `CodePen · ${m[1]}`,
          hostname: host,
          aspect: "16/9",
        };
      }
    }

    // 7. SoundCloud
    if (host === "soundcloud.com" && u.pathname.split("/").filter(Boolean).length >= 2) {
      return {
        kind: "iframe",
        provider: "soundcloud",
        providerLabel: "SoundCloud",
        embedUrl: `https://w.soundcloud.com/player/?url=${encodeURIComponent(trimmed)}&visual=true`,
        sourceUrl: trimmed,
        title: displayLabel || "SoundCloud",
        hostname: host,
        aspect: "compact",
      };
    }

    // 8. Google Maps embed URL
    if ((host === "google.com" || host === "maps.google.com") && u.pathname.startsWith("/maps/embed")) {
      return {
        kind: "iframe",
        provider: "maps",
        providerLabel: "Google Maps",
        embedUrl: trimmed,
        sourceUrl: trimmed,
        title: displayLabel || "Google Maps",
        hostname: host,
        aspect: "16/9",
      };
    }
  }

  // Fallback: Web Bookmark card when explicitly marked (`![bookmark](...)` / `![embed](...)` or caller allows it).
  if (isBookmarkExplicit || isEmbedExplicit || opts?.allowBookmarkFallback) {
    if (!isBookmarkExplicit && IMAGE_EXT_RE.test(u.pathname)) return null;
    const pathPreview = u.pathname === "/" ? "" : decodeURIComponent(u.pathname).replace(/\/+$/, "");
    const fallbackTitle =
      displayLabel ||
      (pathPreview ? `${host}${pathPreview.length > 52 ? `${pathPreview.slice(0, 49)}…` : pathPreview}` : host);
    return {
      kind: "bookmark",
      provider: "web",
      providerLabel: host,
      embedUrl: trimmed,
      sourceUrl: trimmed,
      title: fallbackTitle,
      hasCustomTitle: Boolean(displayLabel),
      hostname: host,
      aspect: "card",
    };
  }

  return null;
}

/** True when a pasted bare string is a single clean HTTP(S) URL. */
export function parseSinglePastedUrl(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (!/^https?:\/\/[^\s<>"{}|\\^`[\]]+$/i.test(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    return u.protocol === "https:" || u.protocol === "http:" ? trimmed : null;
  } catch {
    return null;
  }
}

export interface StandaloneMediaLine {
  kind: RichMediaKind;
  label: string;
  url: string;
  rawUrl: string;
}

/** Matches a standalone markdown embed/link line pointing to audio, video, or PDF. */
export function parseStandaloneMediaLine(
  lineText: string,
  blobBaseUrl?: string,
): StandaloneMediaLine | null {
  const trimmed = lineText.trim();
  const m = trimmed.match(/^!?\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/);
  if (!m) return null;
  const label = m[1].trim();
  const rawUrl = m[2].trim();
  if (!rawUrl || !safeMediaUrl(rawUrl, "audio")) return null;
  if (!(rawUrl.startsWith("/") || /^https?:\/\//i.test(rawUrl))) return null;
  const kind = classifyRichMediaUrl(rawUrl, label);
  if (!kind) return null;
  const resolved = resolveBlobUrl(blobBaseUrl, rawUrl);
  const safeResolved = safeMediaUrl(resolved, kind);
  if (!safeResolved) return null;
  const fallbackName = rawUrl.split("/").pop()?.split(/[?#]/)[0] || kind.toUpperCase();
  return {
    kind,
    label: label || fallbackName,
    url: safeResolved,
    rawUrl,
  };
}

/**
 * Matches a standalone `![...](https://...)` line that resolves to an external
 * embed (YouTube, Vimeo, Spotify, Loom, Figma, CodePen, SoundCloud, Maps) or
 * explicit web bookmark (`![bookmark](url)` / `![embed](url)`).
 * Plain hyperlinks `[label](url)` without `!` stay hyperlinks.
 */
export function parseStandaloneExternalEmbedLine(lineText: string): ExternalEmbedInfo | null {
  const trimmed = lineText.trim();
  const m = trimmed.match(/^!\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)$/i);
  if (!m) return null;
  const label = m[1].trim();
  const rawUrl = m[2].trim();
  if (classifyRichMediaUrl(rawUrl, label)) return null;
  return resolveExternalEmbed(rawUrl, label);
}

const bookmarkUnfurlCache = new Map<string, BookmarkUnfurl | null>();
const bookmarkUnfurlInflight = new Map<string, Promise<BookmarkUnfurl | null>>();

function resolveUnfurlApiBase(explicitBase?: string): string {
  if (explicitBase && explicitBase.trim()) {
    return explicitBase.trim().replace(/\/+$/, "");
  }
  if (typeof window !== "undefined") {
    const m = window.location.pathname.match(/^(\/v\/[^/]+)/);
    if (m) return m[1];
  }
  return "";
}

export function getCachedBookmarkUnfurl(url: string): BookmarkUnfurl | null | undefined {
  return bookmarkUnfurlCache.get(url);
}

export async function fetchBookmarkUnfurl(
  url: string,
  apiBaseUrl?: string,
): Promise<BookmarkUnfurl | null> {
  if (!url || typeof fetch !== "function") return null;
  if (bookmarkUnfurlCache.has(url)) return bookmarkUnfurlCache.get(url) ?? null;
  const existing = bookmarkUnfurlInflight.get(url);
  if (existing) return existing;

  const promise = (async (): Promise<BookmarkUnfurl | null> => {
    try {
      const base = resolveUnfurlApiBase(apiBaseUrl);
      const res = await fetch(`${base}/api/v1/unfurl?url=${encodeURIComponent(url)}`, {
        method: "GET",
        credentials: "same-origin",
      });
      if (!res.ok) {
        bookmarkUnfurlCache.set(url, null);
        return null;
      }
      const data = (await res.json()) as Partial<BookmarkUnfurl>;
      const result: BookmarkUnfurl = {
        url: typeof data.url === "string" ? data.url : url,
        title: typeof data.title === "string" ? data.title : "",
        description: typeof data.description === "string" ? data.description : "",
        site_name: typeof data.site_name === "string" ? data.site_name : "",
        image: typeof data.image === "string" ? data.image : "",
        favicon: typeof data.favicon === "string" ? data.favicon : "",
      };
      if (bookmarkUnfurlCache.size > 128) {
        const oldest = bookmarkUnfurlCache.keys().next().value;
        if (oldest !== undefined) bookmarkUnfurlCache.delete(oldest);
      }
      bookmarkUnfurlCache.set(url, result);
      return result;
    } catch {
      return null;
    } finally {
      bookmarkUnfurlInflight.delete(url);
    }
  })();

  bookmarkUnfurlInflight.set(url, promise);
  return promise;
}
