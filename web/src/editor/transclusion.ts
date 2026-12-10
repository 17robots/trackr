import { isTemplateNode, isTrashedNode, type TrackrNode } from "../api";
import { isCanvasPageNode, parseCanvasDocument } from "../canvasDiagram";
import { EMBED_MARKER_RE } from "../docEmbeds";
import { extractHeadingSection, parseWikilinkRef } from "../markdownHelpers";
import { isLayoutOrCollection, pageIcon, pageViewOf, VIEW_LABELS } from "../pageView";

/** What an `![[Page]]` transclusion shows: resolved title and a short excerpt. */
export function resolveTransclusionData(
  target: string,
  alias: string,
  allNodes: TrackrNode[],
): { exists: boolean; resolvedTitle: string; excerptLines: string[] } {
  const ref = parseWikilinkRef(target);
  const node = ref.page
    ? allNodes.find((n) => n.title.trim().toLowerCase() === ref.page.toLowerCase())
    : undefined;
  if (!node) {
    return { exists: false, resolvedTitle: alias || target, excerptLines: [] };
  }
  const titleLabel =
    alias && alias !== target
      ? alias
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
    return { exists: true, resolvedTitle: titleLabel, excerptLines: lines };
  }
  // A layout or collection embeds as a list of its pages.
  if (isLayoutOrCollection(node)) {
    const kids = allNodes.filter(
      (n) => n.parent_id === node.id && !isTrashedNode(n) && !isTemplateNode(n),
    );
    const lines: string[] = [
      `${pageIcon(node)} ${VIEW_LABELS[pageViewOf(node)]} · ${kids.length} ${kids.length === 1 ? "page" : "pages"}`,
      ...kids.slice(0, 6).map((k) => `• [[${k.title}]]`),
    ];
    return { exists: true, resolvedTitle: titleLabel, excerptLines: lines };
  }
  const rawBody = ref.heading
    ? extractHeadingSection(node.body_md, ref.heading)
    : node.body_md;
  const excerptLines = rawBody
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !EMBED_MARKER_RE.test(l) && !/^!\[\[/.test(l) && !/^%%/.test(l))
    .slice(0, 8);
  return { exists: true, resolvedTitle: titleLabel, excerptLines };
}
