// Lightweight LRU cache of lowercased page bodies, extracted out of `searchEngine.ts`
// so eager boot modules (`App.tsx`, `workspaceData.ts`, `nodeBodyStore.ts`) do not pull
// the 41 KB full-text search engine into the initial boot bundle.

import type { TrackrNode } from "../api";
import { extractCanvasSearchableText } from "../canvasBody";
import { isCanvasPageNode } from "../pageView";

export const BODY_LOW_CACHE_MAX = 1000;
const BODY_LOW_CACHE_MAX_CHARS = 4 * 1024 * 1024;
const BODY_LOW_SINGLE_MAX_CHARS = 256 * 1024;
const bodyLowCache = new Map<string, string>();
let bodyLowCacheChars = 0;

/** Clears cached lowercased page bodies (called on workspace switch and cold-body eviction). */
export function clearBodyLowCache(): void {
  bodyLowCache.clear();
  bodyLowCacheChars = 0;
}

/** Evicts a single cached lowercased body string when its node body is evicted from RAM. */
export function evictBodyLowEntry(body: string): void {
  if (!body) return;
  const hit = bodyLowCache.get(body);
  if (hit !== undefined) {
    bodyLowCache.delete(body);
    bodyLowCacheChars = Math.max(0, bodyLowCacheChars - hit.length);
  }
}

const canvasTextCache = new WeakMap<TrackrNode, { raw: string; text: string }>();

/** Returns human-readable searchable text for a node (strips JSON boilerplate from Canvas pages). */
export function searchableBodyOf(node: TrackrNode): string {
  const body = node.body_md;
  if (!body) return "";
  if (!isCanvasPageNode(node)) return body;
  const hit = canvasTextCache.get(node);
  if (hit && hit.raw === body) return hit.text;
  const text = extractCanvasSearchableText(body);
  canvasTextCache.set(node, { raw: body, text });
  return text;
}

/** Lazily lowercases a node's markdown body into a true LRU cache (refreshed on hit, bounded by count and chars). */
export function getBodyLow(node: TrackrNode, populateCache = true): string {
  const body = searchableBodyOf(node);
  if (!body) return "";
  const hit = bodyLowCache.get(body);
  if (hit !== undefined) {
    // True LRU recency refresh
    bodyLowCache.delete(body);
    bodyLowCache.set(body, hit);
    return hit;
  }
  const low = body.toLowerCase();
  if (!populateCache || body.length > BODY_LOW_SINGLE_MAX_CHARS) {
    return low;
  }
  while (
    bodyLowCache.size > 0 &&
    (bodyLowCache.size >= BODY_LOW_CACHE_MAX || bodyLowCacheChars + low.length > BODY_LOW_CACHE_MAX_CHARS)
  ) {
    const oldest = bodyLowCache.entries().next().value as [string, string] | undefined;
    if (!oldest) break;
    bodyLowCache.delete(oldest[0]);
    bodyLowCacheChars = Math.max(0, bodyLowCacheChars - oldest[1].length);
  }
  bodyLowCache.set(body, low);
  bodyLowCacheChars += low.length;
  return low;
}
