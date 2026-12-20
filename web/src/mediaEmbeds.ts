// Rich media embed detection (audio, video, PDF) for Reading View & Live Preview.

import { resolveBlobUrl } from "./api";
import { isTrackrBlobUrl, safeMediaUrl } from "./urlSafety";

export type RichMediaKind = "audio" | "video" | "pdf";

const AUDIO_EXT_RE = /\.(?:mp3|wav|m4a|ogg|oga|flac|aac|opus)(?:[?#].*)?$/i;
const VIDEO_EXT_RE = /\.(?:mp4|webm|mov|m4v|ogv)(?:[?#].*)?$/i;
const PDF_EXT_RE = /\.pdf(?:[?#].*)?$/i;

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
