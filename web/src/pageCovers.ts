// Page cover banners (curated gradients, uploaded blobs, or image URLs)
// and Gallery card thumbnail extraction.

import { resolveBlobUrl, type TrackrNode } from "./api";

export interface CoverGradientPreset {
  id: string;
  label: string;
  css: string;
}

export const COVER_GRADIENTS: CoverGradientPreset[] = [
  { id: "gradient:aurora", label: "Aurora", css: "linear-gradient(135deg, #1e3a8a 0%, #7c3aed 50%, #0d9488 100%)" },
  { id: "gradient:sunset", label: "Sunset", css: "linear-gradient(135deg, #9a3412 0%, #db2777 52%, #7e22ce 100%)" },
  { id: "gradient:ocean", label: "Ocean", css: "linear-gradient(135deg, #0f172a 0%, #0369a1 55%, #06b6d4 100%)" },
  { id: "gradient:forest", label: "Forest", css: "linear-gradient(135deg, #14532d 0%, #0f766e 55%, #65a30d 100%)" },
  { id: "gradient:ember", label: "Ember", css: "linear-gradient(135deg, #450a0a 0%, #b91c1c 55%, #f59e0b 100%)" },
  { id: "gradient:slate", label: "Midnight", css: "linear-gradient(135deg, #0f172a 0%, #334155 55%, #475569 100%)" },
];

export type ResolvedCover =
  | { kind: "gradient"; css: string; raw: string }
  | { kind: "image"; url: string; raw: string };

export function resolveCoverValue(raw: unknown, blobBaseUrl?: string): ResolvedCover | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("gradient:")) {
    const preset = COVER_GRADIENTS.find((g) => g.id === trimmed);
    if (preset) return { kind: "gradient", css: preset.css, raw: trimmed };
    return null;
  }
  const safe = trimmed.startsWith("/") || /^https?:\/\//i.test(trimmed);
  if (!safe) return null;
  return { kind: "image", url: resolveBlobUrl(blobBaseUrl, trimmed), raw: trimmed };
}

/** Extracts the first markdown image URL ![alt](url) from a page body as a gallery fallback thumbnail. */
export function extractFirstBodyImage(bodyMd: string, blobBaseUrl?: string): string | null {
  if (!bodyMd) return null;
  const m = bodyMd.match(/!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/);
  if (!m) return null;
  const raw = m[1].trim();
  if (!raw || !(raw.startsWith("/") || /^https?:\/\//i.test(raw))) return null;
  return resolveBlobUrl(blobBaseUrl, raw);
}

const cardThumbnailCache = new WeakMap<TrackrNode, Map<string, ResolvedCover | null>>();

/** Resolves a cover or first-body-image thumbnail for a Gallery card (memoized per node). */
export function resolveCardThumbnail(node: TrackrNode, blobBaseUrl?: string): ResolvedCover | null {
  const baseKey = blobBaseUrl ?? "";
  let byBase = cardThumbnailCache.get(node);
  if (byBase && byBase.has(baseKey)) {
    return byBase.get(baseKey) ?? null;
  }
  const propCover = resolveCoverValue(node.props.cover, blobBaseUrl);
  let res: ResolvedCover | null = propCover;
  if (!res) {
    const bodyImg = extractFirstBodyImage(node.body_md, blobBaseUrl);
    if (bodyImg) res = { kind: "image", url: bodyImg, raw: bodyImg };
  }
  if (!byBase) {
    byBase = new Map();
    cardThumbnailCache.set(node, byBase);
  }
  byBase.set(baseKey, res);
  return res;
}
