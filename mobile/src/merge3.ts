/**
 * Three-way line merge and field-level property merge for Mobile offline sync
 * conflict resolution (mirrors `core/merge3.dyn` and `web/src/app/merge3.ts`).
 */

export interface TextMergeResult {
  text: string;
  clean: boolean;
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

function diffLineHunks(a: string[], b: string[], maxCells = 300_000): DiffHunk[] | null {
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
  const oursLabel = labels.ours ?? "Mobile";
  const theirsLabel = labels.theirs ?? "Server";
  if (!da || !db) {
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

    const aText = ol.slice(lo + aDelta, hi + aDelta + aIn).join("");
    const bText = tl.slice(lo + bDelta, hi + bDelta + bIn).join("");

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

function stableEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Field-level 3-way merge of patched properties against `baseProps` and `remoteProps`.
 * Returns merged patch keys that can be safely sent plus any keys where both sides
 * modified the same property to different values.
 */
export function mergePatchedProps<T>(
  baseProps: Record<string, T> | undefined,
  localPatch: Record<string, T | null>,
  remoteProps: Record<string, T> | undefined,
): { mergedPatch: Record<string, T | null>; conflictKeys: string[] } {
  const base = baseProps ?? {};
  const remote = remoteProps ?? {};
  const mergedPatch: Record<string, T | null> = {};
  const conflictKeys: string[] = [];

  for (const [k, lv] of Object.entries(localPatch)) {
    const bv = base[k];
    const rv = remote[k];
    const localNorm = lv === null ? undefined : lv;
    const remoteChanged = !stableEqual(bv, rv);
    if (!remoteChanged || stableEqual(localNorm, rv)) {
      mergedPatch[k] = lv;
    } else {
      conflictKeys.push(k);
    }
  }
  return { mergedPatch, conflictKeys };
}
