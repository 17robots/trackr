import { isTemplateNode, isTrashedNode, type TrackrNode } from "../api";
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
