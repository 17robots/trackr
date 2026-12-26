// Detection and line-by-line diffing for sync conflict copies created by
// replica.dyn ("<Title> (conflicted copy from <device>)").

import { isTrashedNode, type TrackrNode } from "./api";

const CONFLICT_TITLE_RE = /^(.+?)\s+\(conflicted copy from ([^)]+)\)$/i;

export interface ParsedConflictTitle {
  baseTitle: string;
  source: string;
}

export function parseConflictCopyTitle(title: string): ParsedConflictTitle | null {
  const m = (title || "").trim().match(CONFLICT_TITLE_RE);
  if (!m) return null;
  const baseTitle = m[1].trim();
  const source = m[2].trim();
  if (!baseTitle || !source) return null;
  return { baseTitle, source };
}

export interface ConflictInfo {
  role: "copy" | "original";
  original: TrackrNode | null;
  copy: TrackrNode;
  source: string;
  allCopies: TrackrNode[];
  /** True when this conflict represents an unsynced offline edit (no separate server copy node). */
  isOffline?: boolean;
  /** Optional common ancestor body for 3-way line merge when available. */
  baseBody?: string;
}

export interface ConflictFieldDiff {
  field: "title" | "icon" | "prop";
  key: string;
  label: string;
  left: string;
  right: string;
}

function formatConflictFieldValue(val: unknown): string {
  if (val === undefined || val === null || val === "") return "(empty)";
  if (typeof val === "string") return val;
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

function propValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if ((a === undefined || a === null || a === "") && (b === undefined || b === null || b === "")) {
    return true;
  }
  if (typeof a === "object" && typeof b === "object" && a !== null && b !== null) {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Computes explicit field-level diffs (`title`, `icon`, and user `props`) between
 * an original node and a conflicted copy / offline edit.
 */
export function computeNodeFieldDiffs(
  original: TrackrNode | null,
  copy: TrackrNode,
): ConflictFieldDiff[] {
  if (!original) return [];
  const diffs: ConflictFieldDiff[] = [];

  const origTitle = (original.title ?? "").trim();
  const parsedCopy = parseConflictCopyTitle(copy.title ?? "");
  const copyTitle = (parsedCopy ? parsedCopy.baseTitle : copy.title ?? "").trim();
  if (origTitle !== copyTitle) {
    diffs.push({
      field: "title",
      key: "title",
      label: "Title",
      left: formatConflictFieldValue(origTitle),
      right: formatConflictFieldValue(copyTitle),
    });
  }

  const origProps = original.props ?? {};
  const copyProps = copy.props ?? {};

  const origIcon = origProps._icon;
  const copyIcon = copyProps._icon;
  if (!propValuesEqual(origIcon, copyIcon)) {
    diffs.push({
      field: "icon",
      key: "_icon",
      label: "Icon",
      left: formatConflictFieldValue(origIcon),
      right: formatConflictFieldValue(copyIcon),
    });
  }

  const ignoredKeys = new Set(["_icon", "_trashed", "_trashed_at"]);
  const allKeys = Array.from(new Set([...Object.keys(origProps), ...Object.keys(copyProps)])).sort();
  for (const k of allKeys) {
    if (ignoredKeys.has(k)) continue;
    const lv = origProps[k];
    const rv = copyProps[k];
    if (!propValuesEqual(lv, rv)) {
      diffs.push({
        field: "prop",
        key: k,
        label: k,
        left: formatConflictFieldValue(lv),
        right: formatConflictFieldValue(rv),
      });
    }
  }

  return diffs;
}

/**
 * Finds sync conflict counterparts for `node`:
 * - If `node` itself is a "(conflicted copy from X)" page, locates its original page.
 * - If `node` is an original page, locates any active conflicted copy pages matching its title.
 */
export function findConflictsForNode(node: TrackrNode, allNodes: TrackrNode[]): ConflictInfo | null {
  const active = allNodes.filter((n) => !isTrashedNode(n));
  const parsed = parseConflictCopyTitle(node.title);
  if (parsed) {
    const lowBase = parsed.baseTitle.toLowerCase();
    const original =
      active.find(
        (n) => n.id !== node.id && n.parent_id === node.parent_id && n.title.trim().toLowerCase() === lowBase,
      ) ??
      active.find((n) => n.id !== node.id && n.title.trim().toLowerCase() === lowBase) ??
      null;
    return {
      role: "copy",
      original,
      copy: node,
      source: parsed.source,
      allCopies: [node],
    };
  }

  const lowTitle = node.title.trim().toLowerCase();
  if (!lowTitle) return null;
  const copies = active.filter((n) => {
    if (n.id === node.id) return false;
    const p = parseConflictCopyTitle(n.title);
    return p !== null && p.baseTitle.toLowerCase() === lowTitle;
  });
  if (copies.length === 0) return null;
  const first = copies[0];
  const firstParsed = parseConflictCopyTitle(first.title)!;
  return {
    role: "original",
    original: node,
    copy: first,
    source: firstParsed.source,
    allCopies: copies,
  };
}

export interface DiffLine {
  kind: "same" | "del" | "add";
  text: string;
  leftNum?: number;
  rightNum?: number;
}

export interface LineDiffResult {
  lines: DiffLine[];
  added: number;
  removed: number;
  same: number;
}

/** Clean LCS-based line diff (bounded gracefully for huge notes). */
export function computeLineDiff(leftBody: string, rightBody: string): LineDiffResult {
  const a = (leftBody || "").replace(/\r\n/g, "\n").split("\n");
  const b = (rightBody || "").replace(/\r\n/g, "\n").split("\n");

  // Trim shared prefix and suffix so LCS stays tiny even on long notes with localized edits.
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

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const out: DiffLine[] = [];
  let added = 0;
  let removed = 0;
  let same = 0;

  for (let i = 0; i < prefix; i++) {
    out.push({ kind: "same", text: a[i], leftNum: i + 1, rightNum: i + 1 });
    same++;
  }

  // Exact LCS when the changed region is reasonable; simple fallback if > 800x800 changed lines.
  if (midA.length * midB.length <= 250_000) {
    const n = midA.length;
    const m = midB.length;
    const dp = new Int32Array((n + 1) * (m + 1));
    const stride = m + 1;
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        out.push({ kind: "same", text: midA[i], leftNum: prefix + i + 1, rightNum: prefix + j + 1 });
        same++;
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        out.push({ kind: "del", text: midA[i], leftNum: prefix + i + 1 });
        removed++;
        i++;
      } else {
        out.push({ kind: "add", text: midB[j], rightNum: prefix + j + 1 });
        added++;
        j++;
      }
    }
    while (i < n) {
      out.push({ kind: "del", text: midA[i], leftNum: prefix + i + 1 });
      removed++;
      i++;
    }
    while (j < m) {
      out.push({ kind: "add", text: midB[j], rightNum: prefix + j + 1 });
      added++;
      j++;
    }
  } else {
    for (let i = 0; i < midA.length; i++) {
      out.push({ kind: "del", text: midA[i], leftNum: prefix + i + 1 });
      removed++;
    }
    for (let j = 0; j < midB.length; j++) {
      out.push({ kind: "add", text: midB[j], rightNum: prefix + j + 1 });
      added++;
    }
  }

  for (let s = 0; s < suffix; s++) {
    const li = a.length - suffix + s;
    const ri = b.length - suffix + s;
    out.push({ kind: "same", text: a[li], leftNum: li + 1, rightNum: ri + 1 });
    same++;
  }

  return { lines: out, added, removed, same };
}

export interface SideBySideRow {
  leftNum?: number;
  leftText?: string;
  leftKind: "same" | "del" | "empty";
  rightNum?: number;
  rightText?: string;
  rightKind: "same" | "add" | "empty";
}

/** Pairs unified diff lines into aligned left/right rows for side-by-side display. */
export function computeSideBySideDiff(diff: LineDiffResult): SideBySideRow[] {
  const rows: SideBySideRow[] = [];
  const lines = diff.lines;
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i];
    if (cur.kind === "same") {
      rows.push({
        leftNum: cur.leftNum,
        leftText: cur.text,
        leftKind: "same",
        rightNum: cur.rightNum,
        rightText: cur.text,
        rightKind: "same",
      });
      i++;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].kind !== "same") {
      if (lines[i].kind === "del") dels.push(lines[i]);
      else adds.push(lines[i]);
      i++;
    }
    const span = Math.max(dels.length, adds.length);
    for (let k = 0; k < span; k++) {
      const d = dels[k];
      const a = adds[k];
      rows.push({
        leftNum: d?.leftNum,
        leftText: d?.text,
        leftKind: d ? "del" : "empty",
        rightNum: a?.rightNum,
        rightText: a?.text,
        rightKind: a ? "add" : "empty",
      });
    }
  }
  return rows;
}

export interface Merge3Result {
  merged: string;
  conflict: boolean;
}

function splitLinesForMerge(text: string): string[] {
  const norm = (text || "").replace(/\r\n/g, "\n");
  if (norm === "") return [];
  return norm.split("\n");
}

function linesEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Aligns `base` lines to `target` lines via LCS (with prefix/suffix trimming),
 * returning `baseToTarget[bi] = ti` (or `-1` if `base[bi]` was removed/modified).
 */
function alignLinesLcs(base: string[], target: string[]): Int32Array {
  const map = new Int32Array(base.length).fill(-1);
  let prefix = 0;
  const minLen = Math.min(base.length, target.length);
  while (prefix < minLen && base[prefix] === target[prefix]) {
    map[prefix] = prefix;
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    base[base.length - 1 - suffix] === target[target.length - 1 - suffix]
  ) {
    map[base.length - 1 - suffix] = target.length - 1 - suffix;
    suffix++;
  }

  const midB = base.slice(prefix, base.length - suffix);
  const midT = target.slice(prefix, target.length - suffix);
  const n = midB.length;
  const m = midT.length;
  if (n === 0 || m === 0 || n * m > 250_000) return map;

  const dp = new Int32Array((n + 1) * (m + 1));
  const stride = m + 1;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (midB[i] === midT[j]) {
        dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
      } else {
        const down = dp[(i + 1) * stride + j];
        const right = dp[i * stride + (j + 1)];
        dp[i * stride + j] = down >= right ? down : right;
      }
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (midB[i] === midT[j]) {
      map[prefix + i] = prefix + j;
      i++;
      j++;
    } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
      i++;
    } else {
      j++;
    }
  }
  return map;
}

/**
 * Line-level 3-way merge (`base` -> `ours` vs `theirs`).
 * Cleanly combines non-overlapping line edits (`conflict: false`) and marks
 * genuinely overlapping hunks (`conflict: true`) without losing either side.
 */
export function merge3(
  base: string,
  ours: string,
  theirs: string,
  labels?: { ours?: string; theirs?: string },
): Merge3Result {
  const normBase = (base || "").replace(/\r\n/g, "\n");
  const normOurs = (ours || "").replace(/\r\n/g, "\n");
  const normTheirs = (theirs || "").replace(/\r\n/g, "\n");

  if (normOurs === normTheirs) return { merged: normOurs, conflict: false };
  if (normOurs === normBase) return { merged: normTheirs, conflict: false };
  if (normTheirs === normBase) return { merged: normOurs, conflict: false };

  const B = splitLinesForMerge(normBase);
  const O = splitLinesForMerge(normOurs);
  const T = splitLinesForMerge(normTheirs);

  const bToO = alignLinesLcs(B, O);
  const bToT = alignLinesLcs(B, T);

  const out: string[] = [];
  let conflict = false;
  const oursLabel = labels?.ours ?? "Local";
  const theirsLabel = labels?.theirs ?? "Remote";

  let bi = 0;
  let oi = 0;
  let ti = 0;

  while (bi < B.length || oi < O.length || ti < T.length) {
    if (bi < B.length && bToO[bi] === oi && bToT[bi] === ti) {
      out.push(B[bi]);
      bi++;
      oi++;
      ti++;
      continue;
    }

    // Find the next base line aligned in both ours and theirs at or after current cursors.
    let syncBi = B.length;
    let syncOi = O.length;
    let syncTi = T.length;
    for (let k = bi; k < B.length; k++) {
      if (bToO[k] >= oi && bToT[k] >= ti) {
        syncBi = k;
        syncOi = bToO[k];
        syncTi = bToT[k];
        break;
      }
    }

    const baseChunk = B.slice(bi, syncBi);
    const oursChunk = O.slice(oi, syncOi);
    const theirsChunk = T.slice(ti, syncTi);

    if (linesEqual(oursChunk, theirsChunk)) {
      out.push(...oursChunk);
    } else if (linesEqual(oursChunk, baseChunk)) {
      out.push(...theirsChunk);
    } else if (linesEqual(theirsChunk, baseChunk)) {
      out.push(...oursChunk);
    } else {
      conflict = true;
      out.push(`<<<<<<< ${oursLabel}`);
      out.push(...oursChunk);
      out.push("=======");
      out.push(...theirsChunk);
      out.push(`>>>>>>> ${theirsLabel}`);
    }

    bi = syncBi;
    oi = syncOi;
    ti = syncTi;
  }

  return { merged: out.join("\n"), conflict };
}

export function mergeConflictBodies(
  originalBody: string,
  copyBody: string,
  sourceLabel: string,
  baseBody?: string,
): string {
  const normOrig = (originalBody || "").replace(/\r\n/g, "\n");
  const normCopy = (copyBody || "").replace(/\r\n/g, "\n");
  if (normOrig === normCopy) return normOrig;
  if (!normOrig.trim()) return normCopy.trim();
  if (!normCopy.trim()) return normOrig.trimEnd();

  if (baseBody !== undefined) {
    return merge3(baseBody, normOrig, normCopy, {
      ours: "Original",
      theirs: sourceLabel,
    }).merged;
  }

  // Without a common ancestor, perform a line-level merge when the versions share
  // common lines so unchanged sections aren't duplicated wholesale.
  const diff = computeLineDiff(normOrig, normCopy);
  if (diff.removed === 0) return normCopy;
  if (diff.added === 0) return normOrig;
  if (diff.same > 0) {
    const out: string[] = [];
    const lines = diff.lines;
    let i = 0;
    while (i < lines.length) {
      if (lines[i].kind === "same") {
        out.push(lines[i].text);
        i++;
        continue;
      }
      const dels: string[] = [];
      const adds: string[] = [];
      while (i < lines.length && lines[i].kind !== "same") {
        if (lines[i].kind === "del") dels.push(lines[i].text);
        else adds.push(lines[i].text);
        i++;
      }
      if (dels.length === 0) {
        out.push(...adds);
      } else if (adds.length === 0) {
        out.push(...dels);
      } else {
        out.push("<<<<<<< Original");
        out.push(...dels);
        out.push("=======");
        out.push(...adds);
        out.push(`>>>>>>> ${sourceLabel}`);
      }
    }
    return out.join("\n");
  }

  const left = normOrig.trimEnd();
  const right = normCopy.trim();
  return `${left}\n\n---\n\n> Merged from conflicted copy (${sourceLabel})\n\n${right}\n`;
}
