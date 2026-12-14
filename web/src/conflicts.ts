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

export function mergeConflictBodies(originalBody: string, copyBody: string, sourceLabel: string): string {
  const left = (originalBody || "").trimEnd();
  const right = (copyBody || "").trim();
  if (!left) return right;
  if (!right) return left;
  return `${left}\n\n---\n\n> Merged from conflicted copy (${sourceLabel})\n\n${right}\n`;
}
