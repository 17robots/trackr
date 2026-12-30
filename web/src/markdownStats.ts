// Tiny leaf helper for Markdown word/char/reading-time stats, extracted out of
// `vaultGraph.ts` so `StatusBar.tsx` does not pull `markdown-core` into boot.

import { stripAllEmbedMarkers } from "./docEmbeds";

export interface MarkdownStats {
  words: number;
  chars: number;
  readingMinutes: number;
}

/**
 * Computes word count, character count (stripping Trackr embed/row directives via
 * `stripAllEmbedMarkers` while preserving text inside row cells), and estimated
 * reading time (~200 wpm) for a Markdown body or selection.
 */
export function computeMarkdownStats(raw: string): MarkdownStats {
  if (!raw) return { words: 0, chars: 0, readingMinutes: 0 };
  const cleaned = stripAllEmbedMarkers(raw).trim();
  if (!cleaned) return { words: 0, chars: 0, readingMinutes: 0 };
  const chars = cleaned.length;
  const words = cleaned
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[^\n]*/g, " "))
    .replace(
      /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g,
      (_, target: string, alias?: string) => alias || target,
    )
    .replace(/[#*_~`>]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const readingMinutes = words > 0 ? Math.max(1, Math.round(words / 200)) : 0;
  return { words, chars, readingMinutes };
}
