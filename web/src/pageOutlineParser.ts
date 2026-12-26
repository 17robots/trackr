import { parseFlatDcf, type PageBlock, type TrackrNode } from "./api";
import { bodyRows, isBlockMarkerLine } from "./docEmbeds";
import { slugifyHeading } from "./markdownHelpers";
import { isPageTile, pageTileTargetId } from "./pageTile";

export interface OutlineHeading {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  text: string;
  slug: string;
  lineIdx: number;
}

export type PageSectionItem =
  | {
      kind: "heading";
      key: string;
      label: string;
      level: number;
      lineIdx: number;
      heading: OutlineHeading;
    }
  | {
      kind: "block";
      key: string;
      label: string;
      icon: string;
      blockId: number;
      lineIdx: number;
    };

function blockSectionMeta(
  blk: PageBlock,
  allNodes: TrackrNode[],
): { icon: string; label: string } {
  const cfg = parseFlatDcf(blk.config_dcf);
  if (isPageTile(blk)) {
    const targetId = pageTileTargetId(cfg);
    const target = targetId > 0 ? allNodes.find((n) => n.id === targetId) : undefined;
    return { icon: "¶", label: target?.title || cfg.title || "Page" };
  }
  const title = (cfg.title || cfg.label || "").trim();
  if (blk.kind === "collection") return { icon: "⊞", label: title || "Collection" };
  if (blk.kind === "canvas") return { icon: "❖", label: title || "Canvas" };
  if (blk.kind === "metric") return { icon: "◎", label: title || "Summary" };
  if (blk.kind === "tasks") return { icon: "☑", label: title || "Tasks" };
  if (blk.kind === "form") return { icon: "▤", label: title || "Form" };
  if (blk.kind === "button") return { icon: "⚡", label: title || "Button" };
  return { icon: "▫", label: title || blk.kind };
}

/** Extracts both Markdown headings and embedded blocks/collections in document order. */
export function extractPageSections(
  bodyMd: string,
  blocks: PageBlock[] = [],
  allNodes: TrackrNode[] = [],
): PageSectionItem[] {
  const out: PageSectionItem[] = [];
  const headings = extractOutlineHeadings(bodyMd);
  for (const h of headings) {
    out.push({
      kind: "heading",
      key: `h:${h.lineIdx}:${h.text}`,
      label: h.text,
      level: h.level,
      lineIdx: h.lineIdx,
      heading: h,
    });
  }
  if (blocks.length > 0) {
    const byId = new Map(blocks.map((b) => [b.id, b]));
    const seen = new Set<number>();
    const rows = bodyRows(bodyMd);
    let orderOffset = 0;
    for (const r of rows) {
      for (const col of r.row) {
        for (const id of col.ids) {
          if (id <= 0 || seen.has(id)) continue;
          const blk = byId.get(id);
          if (!blk) continue;
          seen.add(id);
          const meta = blockSectionMeta(blk, allNodes);
          out.push({
            kind: "block",
            key: `b:${blk.id}`,
            label: meta.label,
            icon: meta.icon,
            blockId: blk.id,
            lineIdx: r.line + orderOffset * 0.001,
          });
          orderOffset += 1;
        }
      }
    }
    for (const blk of blocks) {
      if (seen.has(blk.id)) continue;
      const meta = blockSectionMeta(blk, allNodes);
      out.push({
        kind: "block",
        key: `b:${blk.id}`,
        label: meta.label,
        icon: meta.icon,
        blockId: blk.id,
        lineIdx: 1_000_000 + orderOffset,
      });
      orderOffset += 1;
    }
  }
  out.sort((a, b) => a.lineIdx - b.lineIdx);
  return out;
}

/** Extracts Markdown headings (h1-h6) skipping fenced code blocks, comments, and embed markers. */
export function extractOutlineHeadings(bodyMd: string): OutlineHeading[] {
  if (!bodyMd) return [];
  const lines = bodyMd.split(/\r?\n/);
  const out: OutlineHeading[] = [];
  let inCode = false;
  let inComment = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (trimmed.startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    if (trimmed === "%%") {
      inComment = !inComment;
      continue;
    }
    if (inComment) continue;
    if (isBlockMarkerLine(trimmed)) continue;
    const m = raw.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (!m) continue;
    const level = m[1].length as 1 | 2 | 3 | 4 | 5 | 6;
    const text = m[2]
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
      .replace(/\[\[([^\]]+)\]\]/g, "$1")
      .replace(/[*_`~]/g, "")
      .trim();
    if (!text) continue;
    out.push({
      level,
      text,
      slug: slugifyHeading(text),
      lineIdx: i,
    });
  }
  return out;
}
