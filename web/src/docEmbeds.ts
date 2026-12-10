import type { ContainerBlock } from "./api";

export const EMBED_MARKER_RE = /^:::trackr-embed\s+(\d+):::$/;

export function formatEmbedMarker(blockId: number): string {
  return `:::trackr-embed ${blockId}:::`;
}

interface ParsedDocFlow {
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

// Matches equal lines of a and b in order (a longest common subsequence), as
// partner[i] = the index in b of a[i], or -1. The common head and tail are matched
// first, so a local edit costs little; a large middle falls back to a greedy match.
function matchLines(a: readonly string[], b: readonly string[]): number[] {
  const partner = new Array<number>(a.length).fill(-1);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) {
    partner[head] = head;
    head += 1;
  }
  let tailA = a.length - 1;
  let tailB = b.length - 1;
  while (tailA >= head && tailB >= head && a[tailA] === b[tailB]) {
    partner[tailA] = tailB;
    tailA -= 1;
    tailB -= 1;
  }
  const n = tailA - head + 1;
  const m = tailB - head + 1;
  if (n <= 0 || m <= 0) return partner;
  if (n * m > 4_000_000) {
    let from = head;
    for (let i = head; i <= tailA; i += 1) {
      for (let j = from; j <= tailB; j += 1) {
        if (a[i] === b[j]) {
          partner[i] = j;
          from = j + 1;
          break;
        }
      }
    }
    return partner;
  }
  // lcs[i * (m + 1) + j]: the common length of a[head + i..] and b[head + j..].
  const lcs = new Uint32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i * (m + 1) + j] =
        a[head + i] === b[head + j]
          ? lcs[(i + 1) * (m + 1) + j + 1] + 1
          : Math.max(lcs[(i + 1) * (m + 1) + j], lcs[i * (m + 1) + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[head + i] === b[head + j]) {
      partner[head + i] = head + j;
      i += 1;
      j += 1;
    } else if (lcs[(i + 1) * (m + 1) + j] >= lcs[i * (m + 1) + j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return partner;
}

interface KeptMarker {
  line: string;
  /** Where it was among the stored lines, for its order and its blank lines. */
  at: number;
  /** The paragraph just before it (-1 at the start) and just after it (-1 at the end). */
  before: number;
  after: number;
  blankBefore: boolean;
  blankAfter: boolean;
}

/**
 * Merges prose edited without its markers (a layout, canvas or collection page's
 * body) with the `:::trackr-embed <id>:::` markers stored in `originalBodyMd`, so
 * the blocks keep their places in the text view. Each marker is anchored to the
 * paragraph just before it, else the one just after it, and goes back next to it
 * while that paragraph is still there, however the text around it changed. A
 * marker whose paragraphs are both gone goes to the end.
 */
export function mergeProseWithPreservedEmbeds(
  nextProse: string,
  originalBodyMd: string,
): string {
  const cleanProse = stripAllEmbedMarkers(nextProse).trimEnd();
  const oldLines = originalBodyMd.split("\n");
  const isMarker = (l: string) => EMBED_MARKER_RE.test(l.trim());
  if (!oldLines.some(isMarker)) return cleanProse;
  // Saving the same prose again leaves the stored text exactly as it was.
  if (cleanProse === stripAllEmbedMarkers(originalBodyMd)) return originalBodyMd;

  // The stored prose lines by paragraph: a blank line or a marker ends one.
  const paraOf = new Array<number>(oldLines.length).fill(-1);
  let para = -1;
  let inPara = false;
  for (let i = 0; i < oldLines.length; i += 1) {
    const prose = oldLines[i].trim() !== "" && !isMarker(oldLines[i]);
    if (prose && !inPara) para += 1;
    inPara = prose;
    if (prose) paraOf[i] = para;
  }

  const markers: KeptMarker[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < oldLines.length; i += 1) {
    if (!isMarker(oldLines[i])) continue;
    const line = oldLines[i].trim();
    if (seen.has(line)) continue;
    seen.add(line);
    let before = -1;
    for (let k = i - 1; k >= 0 && before < 0; k -= 1) before = paraOf[k];
    let after = -1;
    for (let k = i + 1; k < oldLines.length && after < 0; k += 1) after = paraOf[k];
    markers.push({
      line,
      at: i,
      before,
      after,
      blankBefore: i > 0 && oldLines[i - 1].trim() === "",
      blankAfter: i + 1 < oldLines.length && oldLines[i + 1].trim() === "",
    });
  }

  // Match the prose lines old to new, blank lines left out.
  const newLines = cleanProse.length > 0 ? cleanProse.split("\n") : [];
  const oldIdx: number[] = [];
  for (let i = 0; i < oldLines.length; i += 1) if (paraOf[i] >= 0) oldIdx.push(i);
  const newIdx: number[] = [];
  for (let j = 0; j < newLines.length; j += 1) if (newLines[j].trim() !== "") newIdx.push(j);
  const partner = matchLines(
    oldIdx.map((i) => oldLines[i].trim()),
    newIdx.map((j) => newLines[j].trim()),
  );
  const newToOld = new Array<number>(newLines.length).fill(-1);
  const oldToNew = new Map<number, number>();
  partner.forEach((p, k) => {
    if (p < 0) return;
    newToOld[newIdx[p]] = oldIdx[k];
    oldToNew.set(oldIdx[k], newIdx[p]);
  });
  const prose = (j: number) => j >= 0 && j < newLines.length && newLines[j].trim() !== "";
  // A new line belongs to the stored paragraph p when it is that paragraph's own
  // line or a line typed into it.
  const joins = (j: number, p: number) => prose(j) && (newToOld[j] < 0 || paraOf[newToOld[j]] === p);

  // The gap (0..newLines.length) each marker goes back into.
  const gapOf = (mk: KeptMarker): number => {
    if (mk.before < 0) return 0;
    let last = -1;
    let first = -1;
    for (let i = 0; i < oldLines.length; i += 1) {
      const j = oldToNew.get(i);
      if (j === undefined) continue;
      if (paraOf[i] === mk.before) last = j;
      if (paraOf[i] === mk.after && first < 0) first = j;
    }
    // A marker a blank line away from its paragraph goes after any line typed into
    // that paragraph; one right against it stays right against that line.
    if (last >= 0) {
      while (mk.blankBefore && joins(last + 1, mk.before)) last += 1;
      return last + 1;
    }
    if (first >= 0) {
      while (mk.blankAfter && joins(first - 1, mk.after)) first -= 1;
      return first;
    }
    return newLines.length;
  };
  const byGap = new Map<number, KeptMarker[]>();
  for (const mk of markers) {
    const g = gapOf(mk);
    byGap.set(g, [...(byGap.get(g) ?? []), mk]);
  }

  const out: string[] = [];
  let blankDue = false;
  const lastBlank = () => out.length > 0 && out[out.length - 1].trim() === "";
  const putMarkers = (group: KeptMarker[]) => {
    group.sort((x, y) => x.at - y.at);
    group.forEach((mk, k) => {
      if (k === 0) {
        if (out.length > 0 && !lastBlank() && mk.blankBefore) out.push("");
      } else {
        // Markers that sat together keep the blank lines between them.
        const prev = group[k - 1];
        const between = oldLines.slice(prev.at + 1, mk.at);
        if (between.every((l) => l.trim() === "")) out.push(...between);
        else out.push("");
      }
      out.push(mk.line);
    });
    blankDue = group[group.length - 1].blankAfter;
  };
  for (let j = 0; j <= newLines.length; j += 1) {
    const group = byGap.get(j);
    if (group) putMarkers(group);
    if (j === newLines.length) break;
    const line = newLines[j];
    if (line.trim() === "") {
      if (!lastBlank()) out.push(line);
    } else {
      if (blankDue && out.length > 0 && !lastBlank()) out.push("");
      out.push(line);
    }
    blankDue = false;
  }
  if (blankDue) out.push("");
  return out.join("\n");
}
