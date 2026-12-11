import { isTemplateNode, isTrashedNode, type TrackrNode } from "./api";
import { isBlockMarkerLine } from "./docEmbeds";
import { pageViewOf, type PageView } from "./pageView";

export interface SearchMatchLine {
  kind: "title" | "prop" | "body";
  lineNum?: number; // 1-based for body
  propKey?: string;
  headingContext?: string;
  text: string;
  matchStart: number;
  matchEnd: number;
}

interface SearchNodeHit {
  node: TrackrNode;
  breadcrumb: string;
  matches: SearchMatchLine[];
  totalMatches: number;
}

interface GlobalSearchOptions {
  caseSensitive?: boolean;
  modelFilter?: string;
  /** Only pages that show in this view. */
  viewFilter?: "all" | PageView;
  maxNodes?: number;
  maxLinesPerNode?: number;
}

function buildBreadcrumb(parentId: number | null, byId: Map<number, TrackrNode>): string {
  if (parentId === null) return "";
  const parts: string[] = [];
  const seen = new Set<number>();
  let cur: number | null = parentId;
  while (cur !== null && !seen.has(cur)) {
    seen.add(cur);
    const n = byId.get(cur);
    if (!n) break;
    parts.unshift(n.title);
    cur = n.parent_id;
  }
  return parts.join(" / ");
}

function snippetAround(
  line: string,
  matchStart: number,
  matchLen: number,
  maxLen = 140,
): { text: string; start: number; end: number } {
  if (line.length <= maxLen) {
    return { text: line, start: matchStart, end: matchStart + matchLen };
  }
  const half = Math.floor((maxLen - matchLen) / 2);
  let from = Math.max(0, matchStart - half);
  let to = Math.min(line.length, from + maxLen);
  if (to - from < maxLen) from = Math.max(0, to - maxLen);
  const prefix = from > 0 ? "…" : "";
  const suffix = to < line.length ? "…" : "";
  const slice = line.slice(from, to);
  return {
    text: `${prefix}${slice}${suffix}`,
    start: matchStart - from + prefix.length,
    end: matchStart - from + matchLen + prefix.length,
  };
}

export function searchWorkspaceMatches(
  nodes: TrackrNode[],
  rawQuery: string,
  opts: GlobalSearchOptions = {},
): SearchNodeHit[] {
  const q = rawQuery.trim();
  if (!q) return [];
  const caseSensitive = Boolean(opts.caseSensitive);
  const needle = caseSensitive ? q : q.toLowerCase();
  const maxNodes = opts.maxNodes ?? 60;
  const maxLinesPerNode = opts.maxLinesPerNode ?? 6;
  const viewFilter = opts.viewFilter ?? "all";
  const modelFilter = (opts.modelFilter ?? "").trim().toLowerCase();

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const hits: SearchNodeHit[] = [];

  for (const n of nodes) {
    if (isTemplateNode(n) || isTrashedNode(n)) continue;
    if (viewFilter !== "all" && pageViewOf(n) !== viewFilter) continue;
    if (modelFilter && !(n.models ?? []).some((m) => m.toLowerCase() === modelFilter)) continue;

    const matches: SearchMatchLine[] = [];
    let totalMatches = 0;

    // 1. Title match
    const titleHay = caseSensitive ? n.title : n.title.toLowerCase();
    const tIdx = titleHay.indexOf(needle);
    if (tIdx >= 0) {
      totalMatches++;
      matches.push({
        kind: "title",
        text: n.title,
        matchStart: tIdx,
        matchEnd: tIdx + needle.length,
      });
    }

    // 2. Property matches
    for (const [k, v] of Object.entries(n.props ?? {})) {
      if (k.startsWith("_") || k === "icon" || k === "full_width") {
        continue;
      }
      const valStr = String(v ?? "");
      if (!valStr) continue;
      const hay = caseSensitive ? valStr : valStr.toLowerCase();
      const idx = hay.indexOf(needle);
      if (idx >= 0) {
        totalMatches++;
        if (matches.length < maxLinesPerNode) {
          const snip = snippetAround(valStr, idx, needle.length, 110);
          matches.push({
            kind: "prop",
            propKey: k,
            text: snip.text,
            matchStart: snip.start,
            matchEnd: snip.end,
          });
        }
      }
    }

    // 3. Body line-by-line matches with nearest heading context
    if (n.body_md) {
      const lines = n.body_md.split(/\r?\n/);
      let currentHeading = "";
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();
        // A row's marker lines aren't text; its text cells are.
        if (isBlockMarkerLine(trimmed) || trimmed === ":::") continue;
        const hm = trimmed.match(/^#{1,6}\s+(.+)$/);
        if (hm) currentHeading = hm[1].trim();

        const hay = caseSensitive ? line : line.toLowerCase();
        const idx = hay.indexOf(needle);
        if (idx >= 0) {
          totalMatches++;
          if (matches.length < maxLinesPerNode) {
            const snip = snippetAround(line, idx, needle.length);
            matches.push({
              kind: "body",
              lineNum: i + 1,
              headingContext: currentHeading || undefined,
              text: snip.text,
              matchStart: snip.start,
              matchEnd: snip.end,
            });
          }
        }
      }
    }

    if (totalMatches > 0) {
      hits.push({
        node: n,
        breadcrumb: buildBreadcrumb(n.parent_id, byId),
        matches,
        totalMatches,
      });
    }
  }

  // Rank: title matches first, then higher match count, then alphabetical
  hits.sort((a, b) => {
    const aTitle = a.matches[0]?.kind === "title" ? 0 : 1;
    const bTitle = b.matches[0]?.kind === "title" ? 0 : 1;
    if (aTitle !== bTitle) return aTitle - bTitle;
    if (b.totalMatches !== a.totalMatches) return b.totalMatches - a.totalMatches;
    return a.node.title.localeCompare(b.node.title);
  });

  return hits.slice(0, maxNodes);
}
