import type { ContainerBlock } from "./api";

export const EMBED_MARKER_RE = /^:::trackr-embed\s+(\d+):::$/;

export function formatEmbedMarker(blockId: number): string {
  return `:::trackr-embed ${blockId}:::`;
}

export interface ParsedDocFlow {
  /** Ordered embedded block IDs appearing in the document flow. */
  embedIds: number[];
  /** Always has length === embedIds.length + 1 (text segment before each embed, plus trailing segment). */
  textSegments: string[];
}

/**
 * Splits a document's `body_md` into interleaved Markdown text segments and embedded block IDs.
 * - Valid `:::trackr-embed <id>:::` lines whose block exists in `docBlocks` split the text inline.
 * - Any `docBlocks` not yet referenced by a marker in `body_md` are appended at the end
 *   (preserving backwards compatibility with existing docs & imported Obsidian hubs).
 * - Markers referencing deleted/moved blocks are silently omitted so no broken syntax leaks.
 */
export function splitBodyByEmbeds(bodyMd: string, docBlocks: ContainerBlock[]): ParsedDocFlow {
  const validIds = new Set(docBlocks.map((b) => b.id));
  const embedIds: number[] = [];
  const seen = new Set<number>();
  const textSegments: string[] = [];

  if (docBlocks.length === 0) {
    // Strip any orphaned embed markers cleanly if all blocks were removed
    const cleaned = bodyMd
      .split("\n")
      .filter((line) => !EMBED_MARKER_RE.test(line.trim()))
      .join("\n");
    return { embedIds: [], textSegments: [cleaned] };
  }

  const lines = bodyMd.split("\n");
  let buf: string[] = [];

  const trimBoundaryBlankLines = (chunk: string, isFirst: boolean, isLast: boolean): string => {
    let s = chunk;
    if (!isFirst) s = s.replace(/^\n+/, "");
    if (!isLast) s = s.replace(/\n+$/, "");
    return s;
  };

  for (const line of lines) {
    const m = line.trim().match(EMBED_MARKER_RE);
    if (m) {
      const id = Number(m[1]);
      if (validIds.has(id) && !seen.has(id)) {
        seen.add(id);
        textSegments.push(buf.join("\n"));
        buf = [];
        embedIds.push(id);
      }
      // If unknown or duplicate marker, skip it cleanly
      continue;
    }
    buf.push(line);
  }
  textSegments.push(buf.join("\n"));

  // Trim separator blank lines around markers so editors stay crisp
  for (let i = 0; i < textSegments.length; i += 1) {
    textSegments[i] = trimBoundaryBlankLines(
      textSegments[i],
      i === 0,
      i === textSegments.length - 1,
    );
  }

  // Append any unplaced blocks (e.g. legacy / imported docs) after the last segment
  for (const b of docBlocks) {
    if (!seen.has(b.id)) {
      seen.add(b.id);
      embedIds.push(b.id);
      textSegments.push("");
    }
  }

  return { embedIds, textSegments };
}

/**
 * Joins interleaved text segments and embed IDs back into a single portable `body_md` string.
 * Omits trailing markers only if there are no embeds; preserves exact inline order for all embeds
 * whenever any text exists after an embed or when markers were explicitly placed.
 */
export function joinBodyWithEmbeds(embedIds: number[], textSegments: string[]): string {
  if (embedIds.length === 0) {
    return textSegments[0] ?? "";
  }
  const parts: string[] = [];
  for (let i = 0; i < embedIds.length; i += 1) {
    const seg = (textSegments[i] ?? "").replace(/\n+$/, "");
    if (seg.length > 0 || i > 0) {
      if (seg.length > 0) parts.push(seg);
    }
    parts.push(formatEmbedMarker(embedIds[i]));
  }
  const tail = (textSegments[embedIds.length] ?? "").replace(/^\n+/, "");
  if (tail.length > 0) {
    parts.push(tail);
  }
  return parts.join("\n\n");
}

/**
 * Splits a specific text segment at a cursor split (`before`, `after`) and inserts `newBlockId` right there.
 */
export function insertEmbedInSegment(
  bodyMd: string,
  docBlocks: ContainerBlock[],
  segmentIndex: number,
  newBlockId: number,
  split?: { before: string; after: string },
): string {
  const existingBlocks = docBlocks.filter((b) => b.id !== newBlockId);
  const parsed = splitBodyByEmbeds(bodyMd, existingBlocks);
  const idx = Math.max(0, Math.min(segmentIndex, parsed.textSegments.length - 1));
  const nextEmbeds = [...parsed.embedIds];
  const nextSegments = [...parsed.textSegments];

  const before = split ? split.before : nextSegments[idx];
  const after = split ? split.after : "";

  nextEmbeds.splice(idx, 0, newBlockId);
  nextSegments.splice(idx, 1, before, after);
  return joinBodyWithEmbeds(nextEmbeds, nextSegments);
}

/** Removes a block's embed marker from `body_md` cleanly without leaving extra blank lines. */
export function stripEmbedMarker(bodyMd: string, blockId: number): string {
  const target = formatEmbedMarker(blockId);
  const lines = bodyMd.split("\n");
  const out: string[] = [];
  let removed = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].trim() === target) {
      removed = true;
      // Avoid leaving a double blank line where the marker used to sit
      if (out.length > 0 && out[out.length - 1] === "" && lines[i + 1] === "") {
        out.pop();
      }
      continue;
    }
    out.push(lines[i]);
  }
  if (!removed) return bodyMd;
  return out.join("\n").replace(/^\n+|\n+$/g, "");
}

/** Removes all `:::trackr-embed N:::` lines for clean word-count / card snippets. */
export function stripAllEmbedMarkers(bodyMd: string): string {
  return bodyMd
    .split("\n")
    .filter((l) => !EMBED_MARKER_RE.test(l.trim()))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Ensures every block in `docBlocks` appears as a `:::trackr-embed <id>:::` line in `bodyMd`
 * (and drops any orphaned markers whose block no longer exists). Appends a trailing empty line
 * after trailing embeds so the user can always click or arrow below them in the single editor.
 */
export function ensureEmbedMarkersInBody(bodyMd: string, docBlocks: ContainerBlock[]): string {
  const validIds = new Set(docBlocks.map((b) => b.id));
  const seen = new Set<number>();
  const kept: string[] = [];

  for (const line of bodyMd.split("\n")) {
    const m = line.trim().match(EMBED_MARKER_RE);
    if (m) {
      const id = Number(m[1]);
      if (validIds.has(id) && !seen.has(id)) {
        seen.add(id);
        kept.push(formatEmbedMarker(id));
      }
      continue;
    }
    kept.push(line);
  }

  let out = kept.join("\n");
  const missing = docBlocks.filter((b) => !seen.has(b.id));
  if (missing.length > 0) {
    const trimmed = out.replace(/\n+$/, "");
    const markers = missing.map((b) => formatEmbedMarker(b.id)).join("\n\n");
    out = trimmed.length > 0 ? `${trimmed}\n\n${markers}\n` : `${markers}\n`;
  } else if (docBlocks.length > 0) {
    // If the very last line is an embed marker, guarantee a blank writable line below it
    const lastLine = out.split("\n").pop()?.trim() ?? "";
    if (EMBED_MARKER_RE.test(lastLine)) {
      out = `${out}\n`;
    }
  }
  return out;
}

/**
 * Merges edited prose from Layout/Container view with any `:::trackr-embed <id>:::` markers
 * already stored in `originalBodyMd`, so editing text in Layout view never exposes or loses embeds.
 */
export function mergeProseWithPreservedEmbeds(
  nextProse: string,
  originalBodyMd: string,
): string {
  const markers: string[] = [];
  const seen = new Set<string>();
  for (const line of originalBodyMd.split("\n")) {
    const trimmed = line.trim();
    if (EMBED_MARKER_RE.test(trimmed) && !seen.has(trimmed)) {
      seen.add(trimmed);
      markers.push(trimmed);
    }
  }
  const cleanProse = stripAllEmbedMarkers(nextProse).trimEnd();
  if (markers.length === 0) return cleanProse;
  const markerBlock = markers.join("\n");
  return cleanProse.length > 0 ? `${cleanProse}\n\n${markerBlock}\n` : `${markerBlock}\n`;
}
