// Note Composer pure helpers: extract a selection or heading section into a
// new page (leaving [[Link]] or ![[Embed]]), and merge one page into another.
// All extract/merge planners are collection- and row-aware via `docEmbeds.ts`
// so embedded collections, canvas diagrams, and backing lists are never broken.

import {
  isBackingList,
  isTemplateNode,
  isTrashedNode,
  type PageBlock,
  type TrackrNode,
} from "../api";
import { isCanvasPageNode } from "../canvasDiagram";
import { bodyRows, isBlockMarkerLine } from "../docEmbeds";
import { isCollectionPage } from "../pageView";

export interface ExtractPlan {
  kind: "selection" | "heading";
  from: number;
  to: number;
  suggestedTitle: string;
  extractedBody: string;
}

export type ExtractPlanResult =
  | { ok: true; plan: ExtractPlan }
  | { ok: false; reason: string };

const HEADING_LINE_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE_RE = /^\s*(`{3,}|~{3,})/;

const EMBED_BLOCK_EXTRACT_GUARD =
  "This range includes an embedded collection or column layout. Extract prose outside embedded blocks so they aren't detached.";

/** Derives a clean, wikilink-safe default title from selected or extracted Markdown. */
export function deriveExtractTitle(rawText: string, fallback = "Extracted Note"): string {
  const lines = rawText.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || isBlockMarkerLine(line)) continue;
    const cleaned = line
      .replace(/^#{1,6}\s+/, "")
      .replace(/^[-*+]\s+\[[ xX]\]\s+/, "")
      .replace(/^[-*+]\s+/, "")
      .replace(/^\d+\.\s+/, "")
      .replace(/^>\s*/, "")
      .replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g, (_, t: string, a?: string) => a || t)
      .replace(/[*_`~]/g, "")
      .replace(/[\[\]|#^\\\/]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned) {
      return cleaned.length > 72 ? cleaned.slice(0, 72).trimEnd() : cleaned;
    }
  }
  return fallback;
}

function lineOffsetsOf(doc: string): { lines: string[]; starts: number[] } {
  const lines = doc.split("\n");
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  return { lines, starts };
}

function lineIndexAt(lines: string[], starts: number[], pos: number): number {
  const clamped = Math.max(0, Math.min(pos, starts[lines.length - 1] + lines[lines.length - 1].length));
  for (let i = 0; i < lines.length; i++) {
    if (clamped <= starts[i] + lines[i].length) return i;
  }
  return lines.length - 1;
}

/**
 * True when `[from, to]` overlaps any Trackr embedded block or column row (`:::trackr-embed` /
 * `:::trackr-row ... :::`) in `doc`, using `bodyRows` from `docEmbeds.ts` as single source of truth.
 */
export function spanTouchesEmbedRow(doc: string, from: number, to: number): boolean {
  const rows = bodyRows(doc);
  if (rows.length === 0) return false;
  const { lines, starts } = lineOffsetsOf(doc);
  const start = Math.max(0, Math.min(from, to));
  const end = Math.max(start, Math.min(doc.length, Math.max(from, to)));
  const startLine = lineIndexAt(lines, starts, start);
  const endPos = end > start && doc[end - 1] === "\n" ? end - 1 : end;
  const endLine = lineIndexAt(lines, starts, endPos);
  return rows.some((r) => startLine <= r.end && endLine >= r.line);
}

/**
 * Returns a character offset safe for inserting template Markdown into `doc`.
 * If `pos` falls on a `:::trackr-embed` line or anywhere inside a multi-line
 * `:::trackr-row ... :::` block (e.g. cursor in Source mode), snaps cleanly to
 * the end of that row's closing line so embedded blocks are never split.
 */
export function safeTemplateInsertPos(doc: string, pos: number): number {
  const clamped = Math.max(0, Math.min(doc.length, pos));
  const rows = bodyRows(doc);
  if (rows.length === 0) return clamped;
  const { lines, starts } = lineOffsetsOf(doc);
  const line = lineIndexAt(lines, starts, clamped);
  const hit = rows.find((r) => line >= r.line && line <= r.end);
  if (!hit) return clamped;
  return starts[hit.end] + lines[hit.end].length;
}

/** Plans an extract from an explicit character selection `[from, to]`, blocking embedded rows. */
export function planSelectionExtractSafe(
  doc: string,
  from: number,
  to: number,
): ExtractPlanResult {
  const start = Math.max(0, Math.min(from, to));
  const end = Math.min(doc.length, Math.max(from, to));
  if (end <= start) {
    return { ok: false, reason: "Select text or place the cursor under a heading to extract." };
  }
  const slice = doc.slice(start, end);
  if (!slice.trim()) {
    return { ok: false, reason: "Select text or place the cursor under a heading to extract." };
  }
  if (spanTouchesEmbedRow(doc, start, end)) {
    return { ok: false, reason: EMBED_BLOCK_EXTRACT_GUARD };
  }

  const lines = slice.split(/\r?\n/);
  const firstNonEmptyIdx = lines.findIndex((l) => l.trim().length > 0);
  const firstLine = firstNonEmptyIdx >= 0 ? lines[firstNonEmptyIdx] : "";
  const headingMatch = firstLine.match(HEADING_LINE_RE);

  let suggestedTitle: string;
  let extractedBody: string;
  if (headingMatch) {
    suggestedTitle = deriveExtractTitle(headingMatch[2]);
    const rest = lines.slice(firstNonEmptyIdx + 1).join("\n").replace(/^\n+/, "");
    extractedBody = rest.trimEnd();
  } else {
    suggestedTitle = deriveExtractTitle(slice);
    extractedBody = slice.trim();
  }

  return {
    ok: true,
    plan: {
      kind: "selection",
      from: start,
      to: end,
      suggestedTitle,
      extractedBody,
    },
  };
}

/** Back-compat convenience wrapper returning `ExtractPlan | null`. */
export function planSelectionExtract(
  doc: string,
  from: number,
  to: number,
): ExtractPlan | null {
  const res = planSelectionExtractSafe(doc, from, to);
  return res.ok ? res.plan : null;
}

/**
 * Plans an extract for the Markdown heading section enclosing `cursorPos`,
 * refusing if the section spans any embedded collection/block or column row.
 */
export function planHeadingExtractSafe(doc: string, cursorPos: number): ExtractPlanResult {
  if (!doc.trim()) {
    return { ok: false, reason: "Select text or place the cursor under a heading to extract." };
  }
  const { lines, starts: lineStarts } = lineOffsetsOf(doc);

  // Track fenced code blocks and embedded rows so neither is mistaken for headings
  const skipLine: boolean[] = new Array(lines.length).fill(false);
  for (const r of bodyRows(doc)) {
    for (let i = r.line; i <= r.end && i < lines.length; i++) skipLine[i] = true;
  }
  let fenceChar = "";
  for (let i = 0; i < lines.length; i++) {
    if (skipLine[i]) continue;
    const m = lines[i].match(FENCE_RE);
    if (m) {
      if (!fenceChar) {
        fenceChar = m[1][0];
        skipLine[i] = true;
      } else if (lines[i].trim().startsWith(fenceChar.repeat(3))) {
        skipLine[i] = true;
        fenceChar = "";
      } else {
        skipLine[i] = true;
      }
    } else if (fenceChar) {
      skipLine[i] = true;
    }
  }

  const curLine = lineIndexAt(lines, lineStarts, cursorPos);

  // Walk backward to find the enclosing heading line
  let headIdx = -1;
  let headLevel = 0;
  let headTitle = "";
  for (let i = curLine; i >= 0; i--) {
    if (skipLine[i]) continue;
    const m = lines[i].match(HEADING_LINE_RE);
    if (m) {
      headIdx = i;
      headLevel = m[1].length;
      headTitle = m[2];
      break;
    }
  }
  if (headIdx < 0) {
    return { ok: false, reason: "Select text or place the cursor under a heading to extract." };
  }

  // Walk forward until next heading of same or higher level
  let endLine = lines.length - 1;
  for (let i = headIdx + 1; i < lines.length; i++) {
    if (skipLine[i]) continue;
    const m = lines[i].match(HEADING_LINE_RE);
    if (m && m[1].length <= headLevel) {
      endLine = i - 1;
      break;
    }
  }
  while (endLine > headIdx && lines[endLine].trim() === "") {
    endLine--;
  }

  const from = lineStarts[headIdx];
  const to = lineStarts[endLine] + lines[endLine].length;
  if (spanTouchesEmbedRow(doc, from, to)) {
    return { ok: false, reason: EMBED_BLOCK_EXTRACT_GUARD };
  }

  const bodyLines = lines.slice(headIdx + 1, endLine + 1);
  const extractedBody = bodyLines.join("\n").replace(/^\n+/, "").trimEnd();

  return {
    ok: true,
    plan: {
      kind: "heading",
      from,
      to,
      suggestedTitle: deriveExtractTitle(headTitle),
      extractedBody,
    },
  };
}

/** Back-compat convenience wrapper returning `ExtractPlan | null`. */
export function planHeadingExtract(doc: string, cursorPos: number): ExtractPlan | null {
  const res = planHeadingExtractSafe(doc, cursorPos);
  return res.ok ? res.plan : null;
}

/** Replaces the extracted span in `doc` with `[[title]]` or `![[title]]`. */
export function applyExtractReplacement(
  doc: string,
  plan: Pick<ExtractPlan, "from" | "to">,
  newTitle: string,
  asEmbed: boolean,
): string {
  const cleanTitle = newTitle.trim();
  const ref = asEmbed ? `![[${cleanTitle}]]` : `[[${cleanTitle}]]`;
  return `${doc.slice(0, plan.from)}${ref}${doc.slice(plan.to)}`;
}

/** Appends `sourceBody` into `targetBody`, optionally preceded by `## <sourceTitle>`. */
export function buildMergedBody(
  targetBody: string,
  sourceTitle: string,
  sourceBody: string,
  addHeading = true,
): string {
  const base = targetBody.trimEnd();
  const incoming = sourceBody.trim();
  const heading = addHeading && sourceTitle.trim() ? `## ${sourceTitle.trim()}` : "";

  const parts: string[] = [];
  if (base) parts.push(base);
  if (heading && incoming) {
    parts.push(`${heading}\n\n${incoming}`);
  } else if (heading) {
    parts.push(heading);
  } else if (incoming) {
    parts.push(incoming);
  }
  return parts.join("\n\n");
}

/**
 * Checks whether `sourceNode` is safe to merge into another page without detaching
 * collections, embedded blocks, canvas diagrams, or child pages.
 */
export function checkMergeSourceSafety(
  sourceNode: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: PageBlock[],
): { ok: true } | { ok: false; reason: string } {
  if (isCanvasPageNode(sourceNode)) {
    return { ok: false, reason: "Canvas diagrams cannot be merged into text pages." };
  }
  if (isCollectionPage(sourceNode) || isBackingList(sourceNode)) {
    return { ok: false, reason: "Collections and backing lists cannot be merged into text pages." };
  }
  const ownedBlocks = allBlocks.filter((b) => b.container_id === sourceNode.id);
  if (ownedBlocks.length > 0) {
    return {
      ok: false,
      reason: `This page contains ${ownedBlocks.length} embedded block${ownedBlocks.length === 1 ? "" : "s"} (such as collections or buttons). Move or remove them before merging.`,
    };
  }
  const liveChildren = allNodes.filter(
    (n) => n.parent_id === sourceNode.id && !isTrashedNode(n) && !isTemplateNode(n),
  );
  if (liveChildren.length > 0) {
    return {
      ok: false,
      reason: `This page has ${liveChildren.length} child page${liveChildren.length === 1 ? "" : "s"}. Move them first so merging doesn't trash them.`,
    };
  }
  return { ok: true };
}

/** Whether `candidate` is a valid text-page merge destination. */
export function isValidMergeTarget(candidate: TrackrNode, sourceId: number): boolean {
  if (candidate.id === sourceId) return false;
  if (isTemplateNode(candidate) || isTrashedNode(candidate)) return false;
  if (isCanvasPageNode(candidate) || isCollectionPage(candidate) || isBackingList(candidate)) {
    return false;
  }
  return true;
}
