import { isTemplateNode, isTrashedNode, resolveBlobUrl, type TrackrNode } from "../api";
import { getNodeTitleMap } from "../api/graph";
import { isCanvasPageNode, parseCanvasDocument } from "../canvasDiagram";
import { stripAllEmbedMarkers } from "../docEmbeds";
import { extractBlockById, extractHeadingSection, parseWikilinkRef } from "../markdownHelpers";
import { isCollectionPage, pageIcon, pageViewOf, VIEW_LABELS } from "../pageView";

export const SAVE_TRANSCLUDED_NODE_EVENT = "trackr:save-transcluded-node";

export interface SaveTranscludedNodeDetail {
  node: TrackrNode;
  nextBody: string;
}

export const WIKI_IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i;
const WIKI_IMAGE_DIM_RE = /^(\d{1,4})(?:x(\d{1,4}))?$/i;

export interface ParsedWikiImageEmbed {
  /** Raw target path/URL before any `|` modifiers. */
  rawSrc: string;
  /** URL resolved via `resolveBlobUrl` ready for `<img src>`. */
  src: string;
  /** Display alt text (defaults to filename when no explicit alt is given). */
  alt: string;
  /** Optional width in px parsed from `|300`, `|300x200`, or `|Alt|400`. */
  width: number | null;
  /** Optional height in px parsed from `|300x200` or `|Alt|400x250`. */
  height: number | null;
}

/** True when a wikilink target points to an image file extension (ignoring query/hash). */
export function isWikiImageTarget(target: string): boolean {
  const trimmed = (target || "").trim();
  if (!trimmed || trimmed.startsWith("#")) return false;
  const pathPart = trimmed.split(/[?#]/)[0] ?? "";
  return WIKI_IMAGE_EXT_RE.test(pathPart);
}

function defaultImageAltFromTarget(target: string): string {
  const pathPart = (target.split(/[?#]/)[0] ?? target).trim();
  const segments = pathPart.split("/").filter(Boolean);
  return segments[segments.length - 1] || pathPart || "Image";
}

function parseDimNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 16 || n > 4000) return null;
  return Math.round(n);
}

/**
 * Parses Obsidian wiki-image embed syntax from pre-split `target` + `alias`
 * (e.g. `![[img.png]]`, `![[img.png|300]]`, `![[img.png|300x200]]`,
 * `![[path/to/photo.webp|Alt text|400]]`, `![[https://...|300]]`,
 * `![[/api/files/...|300]]`). Returns null if `target` is not an image.
 */
export function parseWikiImageEmbed(
  target: string,
  alias?: string,
  blobBaseUrl?: string,
): ParsedWikiImageEmbed | null {
  const rawSrc = (target || "").trim();
  if (!isWikiImageTarget(rawSrc)) return null;

  let width: number | null = null;
  let height: number | null = null;
  let alt = "";

  const cleanAlias = alias !== undefined ? alias.trim() : "";
  if (cleanAlias && cleanAlias !== rawSrc) {
    const parts = cleanAlias.split("|").map((p) => p.trim());
    const last = parts[parts.length - 1] ?? "";
    const dimMatch = last.match(WIKI_IMAGE_DIM_RE);
    if (dimMatch) {
      const w = parseDimNumber(dimMatch[1]);
      const h = parseDimNumber(dimMatch[2]);
      if (w !== null && (dimMatch[2] === undefined || h !== null)) {
        width = w;
        height = h;
        parts.pop();
      }
    }
    alt = parts.filter(Boolean).join(" | ").trim();
  }

  return {
    rawSrc,
    src: resolveBlobUrl(blobBaseUrl, rawSrc),
    alt: alt || defaultImageAltFromTarget(rawSrc),
    width,
    height,
  };
}

/** Parses the raw inner content of `![[...]]` as a wiki-image embed, or null for non-images. */
export function parseWikiImageEmbedInner(
  inner: string,
  blobBaseUrl?: string,
): ParsedWikiImageEmbed | null {
  const pipe = inner.indexOf("|");
  const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
  const alias = pipe >= 0 ? inner.slice(pipe + 1) : undefined;
  return parseWikiImageEmbed(target, alias, blobBaseUrl);
}

export interface TransclusionData {
  exists: boolean;
  resolvedTitle: string;
  excerptLines: string[];
  rawBody: string;
  sourceNode?: TrackrNode;
  editable?: boolean;
  blockId?: string;
}

/** Backwards-compatible summary helper for `![[Page]]` transclusions. */
export function resolveTransclusionData(
  target: string,
  alias: string,
  allNodes: TrackrNode[],
): { exists: boolean; resolvedTitle: string; excerptLines: string[] } {
  const full = resolveRichTransclusionData(target, alias, allNodes);
  return {
    exists: full.exists,
    resolvedTitle: full.resolvedTitle,
    excerptLines: full.excerptLines,
  };
}

/** Full transclusion resolver supporting `![[Page]]`, `![[Page#Heading]]`, and `![[Page#^blockId]]` with synced editing. */
export function resolveRichTransclusionData(
  target: string,
  alias: string,
  allNodes: TrackrNode[],
): TransclusionData {
  const ref = parseWikilinkRef(target);
  const node = ref.page ? getNodeTitleMap(allNodes).get(ref.page.toLowerCase()) : undefined;
  if (!node) {
    return { exists: false, resolvedTitle: alias || target, excerptLines: [], rawBody: "" };
  }
  const titleLabel =
    alias && alias !== target
      ? alias
      : ref.blockId
        ? `${node.title} › ^${ref.blockId}`
        : ref.heading
          ? `${node.title} › ${ref.heading}`
          : node.title;
  if (isCanvasPageNode(node)) {
    const parsed = parseCanvasDocument(node.body_md);
    const lines: string[] = [
      `❖ Spatial diagram · ${parsed.nodes.length} ${parsed.nodes.length === 1 ? "card" : "cards"}, ${parsed.edges.length} ${parsed.edges.length === 1 ? "link" : "links"}`,
    ];
    for (const cn of parsed.nodes.slice(0, 6)) {
      const firstLine = (cn.text || cn.label || cn.file || cn.url || "")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean);
      if (firstLine) lines.push(`• ${firstLine}`);
    }
    return { exists: true, resolvedTitle: titleLabel, excerptLines: lines, rawBody: lines.join("\n"), sourceNode: node, editable: false };
  }
  // A collection embeds as a list of its pages.
  if (isCollectionPage(node)) {
    const kids = allNodes.filter(
      (n) => n.parent_id === node.id && !isTrashedNode(n) && !isTemplateNode(n),
    );
    const lines: string[] = [
      `${pageIcon(node)} ${VIEW_LABELS[pageViewOf(node)]} · ${kids.length} ${kids.length === 1 ? "page" : "pages"}`,
      ...kids.slice(0, 8).map((k) => `• [[${k.title}]]`),
    ];
    return { exists: true, resolvedTitle: titleLabel, excerptLines: lines, rawBody: lines.join("\n"), sourceNode: node, editable: false };
  }
  let rawBody = node.body_md;
  if (ref.blockId) {
    const blk = extractBlockById(node.body_md, ref.blockId);
    rawBody = blk ? blk.text : "";
  } else if (ref.heading) {
    rawBody = extractHeadingSection(node.body_md, ref.heading);
  }
  const cleaned = stripAllEmbedMarkers(rawBody);
  const excerptLines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^!\[\[/.test(l) && !/^%%/.test(l))
    .slice(0, 24);
  return {
    exists: true,
    resolvedTitle: titleLabel,
    excerptLines,
    rawBody: cleaned,
    sourceNode: node,
    editable: !ref.heading || Boolean(ref.blockId),
    blockId: ref.blockId,
  };
}

/** Patch a source node's `body_md` when edited live inside a synced/transcluded embed. */
export function applyTranscludedBodyEdit(
  sourceBody: string,
  editedSlice: string,
  blockId?: string,
): string {
  if (!blockId) return editedSlice;
  const blk = extractBlockById(sourceBody, blockId);
  if (!blk) return sourceBody;
  const lines = sourceBody.split(/\r?\n/);
  const cleaned = editedSlice.replace(/\s+$/, "");
  if (blk.startLine === blk.endLine) {
    lines[blk.startLine] = cleaned ? `${cleaned} ^${blockId}` : `^${blockId}`;
  } else {
    lines.splice(blk.startLine, blk.endLine - blk.startLine, cleaned);
  }
  return lines.join("\n");
}
