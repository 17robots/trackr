/**
 * Three-way line merge and field-level property merge for real-time co-editing
 * and offline conflict resolution (mirrors `core/merge3.dyn`).
 *
 * Non-overlapping line edits from two concurrent editors merge cleanly without
 * losing either side's changes. Overlapping edits to the same line(s) report a
 * conflict (`clean: false`) with deterministic conflict markers or fallback text.
 */

export interface TextMergeResult {
  text: string;
  clean: boolean;
  /** Conflict-annotated text when `clean` is false (preserves both sides). */
  annotatedText?: string;
}

function splitLinesKeepNewline(text: string): string[] {
  if (!text) return [];
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      out.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}

interface DiffHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
}

/**
 * Computes line-level diff hunks between `a` and `b` using an LCS table
 * bounded to reasonable document sizes (falls back to single full-file hunk
 * above `maxCells` to keep UI responsive).
 */
function diffLineHunks(a: string[], b: string[], maxCells = 400_000): DiffHunk[] | null {
  // Trim common prefix & suffix first so large docs with small edits stay O(delta^2).
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);
  const n = aMid.length;
  const m = bMid.length;

  if (n === 0 && m === 0) return [];
  if (n === 0 || m === 0) {
    return [{ oldStart: prefix, oldCount: n, newStart: prefix, newCount: m }];
  }
  if (n * m > maxCells) return null;

  // Classic DP LCS over trimmed middle slices.
  const stride = m + 1;
  const dp = new Int32Array((n + 1) * stride);
  for (let i = n - 1; i >= 0; i--) {
    const rowOff = i * stride;
    const nextOff = (i + 1) * stride;
    for (let j = m - 1; j >= 0; j--) {
      if (aMid[i] === bMid[j]) {
        dp[rowOff + j] = dp[nextOff + j + 1] + 1;
      } else {
        const down = dp[nextOff + j];
        const right = dp[rowOff + j + 1];
        dp[rowOff + j] = down >= right ? down : right;
      }
    }
  }

  // Extract maximal contiguous change hunks.
  const hunks: DiffHunk[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && aMid[i] === bMid[j]) {
      i++;
      j++;
      continue;
    }
    const oldStart = prefix + i;
    const newStart = prefix + j;
    while (i < n || j < m) {
      if (i < n && j < m && aMid[i] === bMid[j]) break;
      if (i < n && (j >= m || dp[(i + 1) * stride + j] >= dp[i * stride + j + 1])) {
        i++;
      } else {
        j++;
      }
    }
    hunks.push({
      oldStart,
      oldCount: prefix + i - oldStart,
      newStart,
      newCount: prefix + j - newStart,
    });
  }
  return hunks;
}

/**
 * Three-way line merge of `ours` and `theirs` against their common ancestor `base`.
 */
export function mergeText3(
  base: string,
  ours: string,
  theirs: string,
  labels: { ours?: string; theirs?: string } = {},
): TextMergeResult {
  if (ours === theirs) return { text: ours, clean: true };
  if (base === ours) return { text: theirs, clean: true };
  if (base === theirs) return { text: ours, clean: true };

  const bl = splitLinesKeepNewline(base);
  const ol = splitLinesKeepNewline(ours);
  const tl = splitLinesKeepNewline(theirs);

  const da = diffLineHunks(bl, ol);
  const db = diffLineHunks(bl, tl);
  if (!da || !db) {
    const oursLabel = labels.ours ?? "Local";
    const theirsLabel = labels.theirs ?? "Remote";
    return {
      text: ours,
      clean: false,
      annotatedText: `<<<<<<< ${oursLabel}\n${ours}\n=======\n${theirs}\n>>>>>>> ${theirsLabel}\n`,
    };
  }

  const out: string[] = [];
  let pos = 0;
  let ia = 0;
  let ib = 0;
  let aDelta = 0;
  let bDelta = 0;
  let clean = true;

  const oursLabel = labels.ours ?? "Local";
  const theirsLabel = labels.theirs ?? "Remote";

  while (ia < da.length || ib < db.length) {
    let start = bl.length + 1;
    if (ia < da.length) start = da[ia].oldStart;
    if (ib < db.length && db[ib].oldStart < start) start = db[ib].oldStart;

    for (let k = pos; k < start && k < bl.length; k++) out.push(bl[k]);

    const lo = start;
    let hi = start;
    const aFirst = ia;
    const bFirst = ib;
    let aIn = 0;
    let bIn = 0;

    while (true) {
      let grew = false;
      if (ia < da.length && da[ia].oldStart <= hi) {
        const h = da[ia];
        if (h.oldStart + h.oldCount > hi) hi = h.oldStart + h.oldCount;
        aIn += h.newCount - h.oldCount;
        ia++;
        grew = true;
      }
      if (ib < db.length && db[ib].oldStart <= hi) {
        const h = db[ib];
        if (h.oldStart + h.oldCount > hi) hi = h.oldStart + h.oldCount;
        bIn += h.newCount - h.oldCount;
        ib++;
        grew = true;
      }
      if (!grew) break;
    }

    const aSlice = ol.slice(lo + aDelta, hi + aDelta + aIn);
    const bSlice = tl.slice(lo + bDelta, hi + bDelta + bIn);
    const aText = aSlice.join("");
    const bText = bSlice.join("");

    if (ib === bFirst) {
      out.push(aText);
    } else if (ia === aFirst) {
      out.push(bText);
    } else if (aText === bText) {
      out.push(aText);
    } else {
      clean = false;
      const aNorm = aText.endsWith("\n") || !aText ? aText : `${aText}\n`;
      const bNorm = bText.endsWith("\n") || !bText ? bText : `${bText}\n`;
      out.push(`<<<<<<< ${oursLabel}\n${aNorm}=======\n${bNorm}>>>>>>> ${theirsLabel}\n`);
    }

    aDelta += aIn;
    bDelta += bIn;
    pos = hi;
  }

  for (let k = pos; k < bl.length; k++) out.push(bl[k]);
  const joined = out.join("");
  return clean ? { text: joined, clean: true } : { text: ours, clean: false, annotatedText: joined };
}

export interface PropMergeResult<T> {
  merged: Record<string, T>;
  conflicts: Array<{ key: string; base: T | undefined; ours: T | undefined; theirs: T | undefined }>;
  clean: boolean;
}

function stableEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Field-level 3-way merge of node properties.
 * - Fields changed on only one side take that side's value.
 * - Fields changed to the same value on both sides merge cleanly.
 * - Fields changed to different values on both sides prefer `ours` (local wins by default)
 *   while recording the conflict for optional user review / resolution.
 */
export function mergeNodeProps<T>(
  base: Record<string, T> | undefined,
  ours: Record<string, T> | undefined,
  theirs: Record<string, T> | undefined,
  prefer: "ours" | "theirs" = "ours",
): PropMergeResult<T> {
  const b = base ?? {};
  const o = ours ?? {};
  const t = theirs ?? {};
  const keys = new Set<string>([...Object.keys(b), ...Object.keys(o), ...Object.keys(t)]);
  const merged: Record<string, T> = {};
  const conflicts: PropMergeResult<T>["conflicts"] = [];

  for (const key of keys) {
    const bv = b[key];
    const ov = o[key];
    const tv = t[key];
    const oChanged = !stableEqual(bv, ov);
    const tChanged = !stableEqual(bv, tv);

    let chosen: T | undefined;
    if (!oChanged && !tChanged) {
      chosen = bv;
    } else if (oChanged && !tChanged) {
      chosen = ov;
    } else if (!oChanged && tChanged) {
      chosen = tv;
    } else if (stableEqual(ov, tv)) {
      chosen = ov;
    } else {
      conflicts.push({ key, base: bv, ours: ov, theirs: tv });
      chosen = prefer === "theirs" ? tv : ov;
    }
    if (chosen !== undefined) merged[key] = chosen;
  }

  return { merged, conflicts, clean: conflicts.length === 0 };
}
