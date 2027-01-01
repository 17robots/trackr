// Shared URL validation helpers for links, media embeds, and PDF iframes.

const SCHEME_CONTROL_RE = /[\u0000-\u0020\u007f]/g;
const PROTOCOL_RELATIVE_RE = /^(?:\/\/|\/\\|\\)/;
const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpe?g|gif|webp|avif|bmp);/i;
const SAFE_BLOB_PATH_RE = /^\/(?:v\/[^/?#]+\/)?api\/v1\/blobs\/[^?#]+$/;
const SAFE_REMOTE_BLOB_PATHNAME = "/api/v1/remote/blob";
const LOOPBACK_HTTP_RE = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i;
const PATH_TRAVERSAL_RE = /(?:^|\/)\.\.(?:\/|$)|%2e/i;
const PDF_PATH_RE = /\.pdf$/i;

function normalizeProbe(raw: string): string {
  return raw.trim().replace(SCHEME_CONTROL_RE, "");
}

function extractScheme(probe: string): string | null {
  const m = probe.match(/^([a-z][a-z0-9+.-]*):/i);
  return m ? m[1].toLowerCase() : null;
}

function hasPathTraversal(rawPath: string): boolean {
  return PATH_TRAVERSAL_RE.test(rawPath);
}

function isSafeBlobPathname(pathname: string, search: string, rawPathPart: string): boolean {
  if (hasPathTraversal(rawPathPart) || hasPathTraversal(pathname)) return false;
  if (SAFE_BLOB_PATH_RE.test(pathname)) return true;
  if (pathname === SAFE_REMOTE_BLOB_PATHNAME && search.length > 1) {
    try {
      const params = new URLSearchParams(search);
      const innerPath = params.get("path");
      if (innerPath !== null) {
        if (hasPathTraversal(innerPath)) return false;
        const innerNorm = new URL(innerPath, "https://trackr.invalid").pathname;
        if (!SAFE_BLOB_PATH_RE.test(innerNorm)) return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function parseCandidateUrl(raw: string): { url: string; probe: string; scheme: string | null } | null {
  const url = (raw || "").trim();
  if (!url) return null;
  const probe = normalizeProbe(url);
  if (!probe || PROTOCOL_RELATIVE_RE.test(probe)) return null;
  return { url, probe, scheme: extractScheme(probe) };
}

/**
 * Returns true if `raw` points to a Trackr-hosted blob/proxy endpoint (relative or http(s))
 * or an in-memory `blob:` URL, without any `..` or `%2e` path traversal segments.
 */
export function isTrackrBlobUrl(raw: string): boolean {
  const parsedUrl = parseCandidateUrl(raw);
  if (!parsedUrl) return false;
  const { url, probe, scheme } = parsedUrl;
  if (scheme === "blob") return true;
  if (!scheme) {
    const rawPathPart = url.split(/[?#]/)[0] ?? "";
    try {
      const parsed = new URL(url, "https://trackr.invalid");
      return isSafeBlobPathname(parsed.pathname, parsed.search, rawPathPart);
    } catch {
      return false;
    }
  }
  if (scheme === "https" || (scheme === "http" && LOOPBACK_HTTP_RE.test(probe))) {
    try {
      const parsed = new URL(url);
      const afterOrigin = url.slice(parsed.origin.length).split(/[?#]/)[0] ?? "";
      return isSafeBlobPathname(parsed.pathname, parsed.search, afterOrigin);
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Validates a URL for use in links (`image = false`) or images (`image = true`).
 * Rejects `javascript:`, `vbscript:`, `data:text/html`, `file:`, protocol-relative
 * `//` (and `/\`, `\`), and control-character obfuscated schemes.
 */
export function safeUrl(raw: string, image = false): string | null {
  const parsedUrl = parseCandidateUrl(raw);
  if (!parsedUrl) return null;
  const { url, probe, scheme } = parsedUrl;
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
  const parsedUrl = parseCandidateUrl(raw);
  if (!parsedUrl) return null;
  const { url, probe, scheme } = parsedUrl;
  if (!scheme) return url;
  if (scheme === "http" || scheme === "https" || scheme === "blob") return url;
  if (kind === "image" && SAFE_DATA_IMAGE_RE.test(probe)) return url;
  return null;
}

/**
 * Strict check for embedding a PDF inside an `<iframe>`.
 * Allows only same-origin Trackr blob URLs (`/api/v1/blobs/...`, `/v/<vault>/api/v1/blobs/...`,
 * `/api/v1/remote/blob?...` — normalized and checked against `..`/`%2e` traversal),
 * `blob:` URLs, `https:` URLs whose path ends in `.pdf` or points to a Trackr blob/proxy,
 * or loopback `http:` URLs matching the same rules.
 */
export function isSafeEmbedPdfUrl(raw: string): boolean {
  const parsedUrl = parseCandidateUrl(raw);
  if (!parsedUrl) return false;
  const { url, probe, scheme } = parsedUrl;
  if (!scheme) {
    const rawPathPart = url.split(/[?#]/)[0] ?? "";
    try {
      const parsed = new URL(url, "https://trackr.invalid");
      return isSafeBlobPathname(parsed.pathname, parsed.search, rawPathPart);
    } catch {
      return false;
    }
  }
  if (scheme === "blob") return true;
  if (scheme === "https" || (scheme === "http" && LOOPBACK_HTTP_RE.test(probe))) {
    try {
      const parsed = new URL(url);
      const afterOrigin = url.slice(parsed.origin.length).split(/[?#]/)[0] ?? "";
      if (isSafeBlobPathname(parsed.pathname, parsed.search, afterOrigin)) return true;
      return !hasPathTraversal(afterOrigin) && PDF_PATH_RE.test(parsed.pathname);
    } catch {
      return false;
    }
  }
  return false;
}
