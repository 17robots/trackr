// Dependency-free byte-capped LRU cache for markdown checklist counts,
// extracted from `markdownHelpers.ts` so eager boot modules (`App.tsx`) do not
// pull `markdown-core` into the initial boot chunk.

const CHECKLIST_STATS_CACHE_MAX_ENTRIES = 128;
const CHECKLIST_STATS_CACHE_MAX_CHARS = 512 * 1024;
const CHECKLIST_STATS_MAX_CACHED_DOC_CHARS = 64 * 1024;
const checklistStatsCache = new Map<string, { done: number; total: number }>();
let checklistStatsCacheChars = 0;
let lastLargeChecklistText: string | null = null;
let lastLargeChecklistStats: { done: number; total: number } | null = null;

/** Internal/test inspection helper for the byte-capped checklist stats cache. */
export function getChecklistStatsCacheUsage(): { entries: number; chars: number } {
  return { entries: checklistStatsCache.size, chars: checklistStatsCacheChars };
}

/** Clears cached checklist stats (e.g., on workspace switch or tests). */
export function clearChecklistStatsCache(): void {
  checklistStatsCache.clear();
  checklistStatsCacheChars = 0;
  lastLargeChecklistText = null;
  lastLargeChecklistStats = null;
}

/** Counts completed and total markdown checklist items, memoized in a byte-capped LRU. */
export function checklistStatsOf(md: string): { done: number; total: number } {
  if (!md) return { done: 0, total: 0 };
  if (md.length > CHECKLIST_STATS_MAX_CACHED_DOC_CHARS) {
    if (md === lastLargeChecklistText && lastLargeChecklistStats) {
      return lastLargeChecklistStats;
    }
  } else {
    const cached = checklistStatsCache.get(md);
    if (cached) {
      // Refresh LRU recency.
      checklistStatsCache.delete(md);
      checklistStatsCache.set(md, cached);
      return cached;
    }
  }
  let done = 0;
  let total = 0;
  for (const line of md.split(/\r?\n/)) {
    const m = line.match(/^\s*[-*]\s+\[([ xX])\]\s*/);
    if (m) {
      total += 1;
      if (m[1].toLowerCase() === "x") done += 1;
    }
  }
  const result = { done, total };
  if (md.length > CHECKLIST_STATS_MAX_CACHED_DOC_CHARS) {
    lastLargeChecklistText = md;
    lastLargeChecklistStats = result;
    return result;
  }
  while (
    checklistStatsCache.size >= CHECKLIST_STATS_CACHE_MAX_ENTRIES ||
    checklistStatsCacheChars + md.length > CHECKLIST_STATS_CACHE_MAX_CHARS
  ) {
    const oldest = checklistStatsCache.keys().next().value;
    if (oldest === undefined) break;
    checklistStatsCache.delete(oldest);
    checklistStatsCacheChars -= oldest.length;
  }
  checklistStatsCache.set(md, result);
  checklistStatsCacheChars += md.length;
  return result;
}
