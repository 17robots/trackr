// Shared URL validation helpers for links, media embeds, and PDF iframes.

const SCHEME_CONTROL_RE = /[\u0000-\u0020\u007f]/g;
const PROTOCOL_RELATIVE_RE = /^(?:\/\/|\/\\|\\)/;
const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpe?g|gif|webp|avif|bmp);/i;
const SAFE_BLOB_PATH_RE = /^\/(?:v\/[^/?#]+\/)?api\/v1\/blobs\/[^?#]+(?:[?#].*)?$/;
const SAFE_REMOTE_BLOB_PATH_RE = /^\/api\/v1\/remote\/blob\?/;
const LOOPBACK_HTTP_RE = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i;

function normalizeProbe(raw: string): string {
  return raw.trim().replace(SCHEME_CONTROL_RE, "");
}

function extractScheme(probe: string): string | null {
  const m = probe.match(/^([a-z][a-z0-9+.-]*):/i);
  return m ? m[1].toLowerCase() : null;
}

/**
 * Validates a URL for use in links (`image = false`) or images (`image = true`).
 * Rejects `javascript:`, `vbscript:`, `data:text/html`, `file:`, protocol-relative
 * `//` (and `/\`, `\`), and control-character obfuscated schemes.
 */
export function safeUrl(raw: string, image = false): string | null {
  const url = (raw || "").trim();
  if (!url) return null;
  const probe = normalizeProbe(url);
  if (!probe || PROTOCOL_RELATIVE_RE.test(probe)) return null;
  const scheme = extractScheme(probe);
  if (!scheme) return url;
  if (scheme === "http" || scheme === "https") return url;
  if (!image && scheme === "mailto") return url;
  if (image && SAFE_DATA_IMAGE_RE.test(probe)) return url;
  return null;
}

export type SafeMediaKind = "image" | "audio" | "video" | "pdf";

/**
 * Validates a URL for live UI media sinks (`<img>`, `<audio>`, `<video>`, PDF links/embeds,
 * lightbox). Permits `http:`, `https:`, `blob:`, safe relative paths (excluding `//`),
 * and `data:image/*` (for images only).
 */
export function safeMediaUrl(raw: string, kind: SafeMediaKind = "image"): string | null {
  const url = (raw || "").trim();
  if (!url) return null;
  const probe = normalizeProbe(url);
  if (!probe || PROTOCOL_RELATIVE_RE.test(probe)) return null;
  const scheme = extractScheme(probe);
  if (!scheme) return url;
  if (scheme === "http" || scheme === "https" || scheme === "blob") return url;
  if (kind === "image" && SAFE_DATA_IMAGE_RE.test(probe)) return url;
  return null;
}

/**
 * Strict check for embedding a PDF inside an `<iframe>`.
 * Allows only same-origin Trackr blob URLs (`/api/v1/blobs/...`, `/v/<vault>/api/v1/blobs/...`,
 * `/api/v1/remote/blob?...`), `blob:` URLs, `https:` URLs, or loopback `http:` URLs.
 */
export function isSafeEmbedPdfUrl(raw: string): boolean {
  const url = (raw || "").trim();
  if (!url) return false;
  const probe = normalizeProbe(url);
  if (!probe || PROTOCOL_RELATIVE_RE.test(probe)) return false;
  const scheme = extractScheme(probe);
  if (!scheme) {
    return SAFE_BLOB_PATH_RE.test(url) || SAFE_REMOTE_BLOB_PATH_RE.test(url);
  }
  if (scheme === "blob" || scheme === "https") return true;
  if (scheme === "http" && LOOPBACK_HTTP_RE.test(probe)) return true;
  return false;
}
