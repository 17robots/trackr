// Rich media & external link embed detection (audio, video, PDF, YouTube, Vimeo, Spotify, Loom, Figma, CodePen, SoundCloud, web bookmarks)
// for Reading View & Live Preview.

import { resolveBlobUrl } from "./api";
import { isTrackrBlobUrl, safeMediaUrl } from "./urlSafety";
import {
  AUDIO_EXT_RE,
  PDF_EXT_RE,
  VIDEO_EXT_RE,
  parseSinglePastedUrl,
  resolveExternalEmbedCore,
  type BookmarkUnfurl,
  type ExternalEmbedInfo,
  type ExternalEmbedProvider,
  type RichMediaKind,
} from "../../packages/shared/mediaEmbeds";

export {
  parseSinglePastedUrl,
  type BookmarkUnfurl,
  type ExternalEmbedInfo,
  type ExternalEmbedProvider,
  type RichMediaKind,
};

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
  const res = resolveExternalEmbedCore(rawUrl, label, opts);
  if (!res) return null;
  return {
    kind: res.kind,
    provider: res.provider,
    providerLabel: res.providerLabel,
    embedUrl: res.embedUrl,
    sourceUrl: res.sourceUrl,
    title: res.title,
    hasCustomTitle: res.hasCustomTitle,
    hostname: res.hostname,
    aspect: res.aspect,
  };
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

function setBookmarkUnfurlCache(url: string, val: BookmarkUnfurl | null): void {
  bookmarkUnfurlCache.delete(url);
  if (bookmarkUnfurlCache.size >= 128) {
    const oldest = bookmarkUnfurlCache.keys().next().value;
    if (oldest !== undefined) bookmarkUnfurlCache.delete(oldest);
  }
  bookmarkUnfurlCache.set(url, val);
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
        setBookmarkUnfurlCache(url, null);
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
      setBookmarkUnfurlCache(url, result);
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
