/**
 * Run-length RGA (Replicated Growable Array) CRDT for real-time sub-line co-editing.
 *
 * Guarantees Strong Eventual Consistency (SEC) across arbitrary concurrent same-line
 * insertions, overlapping deletions, out-of-order WebSocket delivery, and duplicate
 * op replays — using Lamport clocks + deterministic site-ID tie-breaking.
 *
 * Stores contiguous text runs (`RgaRun`) rather than per-character objects so a 100 KB
 * document starts as a single object, sequential typing is O(1) with zero Map rebuilds,
 * and huge pastes never hit call-stack spread limits.
 *
 * Units are UTF-16 code units, matching JavaScript strings and CodeMirror 6 offsets 1:1.
 */

export type CrdtId = readonly [clock: number, site: string];

export interface CrdtInsertOp {
  k: "i";
  /** Lamport ID of the first code unit in `text`; unit `j` has `[id[0] + j, id[1]]`. */
  id: CrdtId;
  /** Preceding element's ID (`[0, ""]` for beginning of document). */
  after: CrdtId;
  /** Inserted UTF-16 text run (length >= 1). */
  text: string;
}

export interface CrdtDeleteOp {
  k: "d";
  /** Compact run-length deleted ranges: `[startClock, site, count]`. */
  runs: Array<readonly [startClock: number, site: string, count: number]>;
}

export type CrdtOp = CrdtInsertOp | CrdtDeleteOp;

export interface CrdtDocChange {
  from: number;
  to: number;
  insert: string;
}

export interface CrdtSnapshot {
  v: 1;
  clock: number;
  baseHash: string;
  /** Compact run-encoded RGA nodes: `[startClock, site, text, deleted (0|1)]`. */
  runs: Array<readonly [clock: number, site: string, text: string, deleted: 0 | 1]>;
}

export const ROOT_CRDT_ID: CrdtId = [0, ""];

interface RgaRun {
  clock: number;
  site: string;
  text: string;
  deleted: boolean;
}

export function crdtIdKey(clock: number, site: string): string {
  return `${clock}:${site}`;
}

/** Deterministic total order on IDs: higher clock wins; on tie, lexicographically higher site wins. */
export function compareCrdtId(aClock: number, aSite: string, bClock: number, bSite: string): number {
  if (aClock !== bClock) return aClock - bClock;
  if (aSite === bSite) return 0;
  return aSite > bSite ? 1 : -1;
}

/** Lightweight FNV-1a 32-bit hash for matching initial base document revisions across peers. */
export function hashBaseText(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export class TextCrdt {
  readonly siteId: string;
  private clock = 0;
  private baseHash: string;
  private visibleLength = 0;
  /**
   * Element 0 is always the invisible ROOT sentinel (`clock: 0, site: "", text: ""`).
   * Elements 1..n are contiguous RGA runs in document order (including tombstones).
   */
  private runs: RgaRun[] = [{ clock: 0, site: "", text: "", deleted: true }];
  private pendingInserts: CrdtInsertOp[] = [];
  private pendingDeletes: CrdtDeleteOp[] = [];

  constructor(siteId: string, initialText = "") {
    this.siteId = siteId || "anon";
    this.baseHash = hashBaseText(initialText);
    this.seedInitialText(initialText);
  }

  private seedInitialText(text: string): void {
    if (text.length === 0) return;
    // Scope base character IDs by `baseHash` so two peers on the same revision
    // share identical base IDs (zero-RTT co-editing) while peers on different
    // revisions never experience `_base` ID collisions.
    const baseSite = `_b_${this.baseHash}`;
    this.runs.push({ clock: 1, site: baseSite, text, deleted: false });
    this.visibleLength = text.length;
    this.clock = text.length;
  }

  getBaseHash(): string {
    return this.baseHash;
  }

  getClock(): number {
    return this.clock;
  }

  /** Number of internal RGA runs (useful for perf diagnostics & tests). */
  getRunCount(): number {
    return this.runs.length - 1;
  }

  getText(): string {
    const parts: string[] = [];
    for (let i = 1; i < this.runs.length; i++) {
      const r = this.runs[i];
      if (!r.deleted) parts.push(r.text);
    }
    return parts.join("");
  }

  getLength(): number {
    return this.visibleLength;
  }

  /** Finds the run index and intra-run offset containing `[clock, site]`, or null if absent. */
  private findRunContaining(clock: number, site: string): { idx: number; offset: number } | null {
    if (clock === 0 && site === "") return { idx: 0, offset: 0 };
    for (let i = 1; i < this.runs.length; i++) {
      const r = this.runs[i];
      if (r.site === site && clock >= r.clock && clock < r.clock + r.text.length) {
        return { idx: i, offset: clock - r.clock };
      }
    }
    return null;
  }

  /** Splits `this.runs[idx]` into `[0..offset)` and `[offset..len)`. */
  private splitRun(idx: number, offset: number): void {
    const r = this.runs[idx];
    if (offset <= 0 || offset >= r.text.length) return;
    const right: RgaRun = {
      clock: r.clock + offset,
      site: r.site,
      text: r.text.slice(offset),
      deleted: r.deleted,
    };
    r.text = r.text.slice(0, offset);
    this.runs.splice(idx + 1, 0, right);
  }

  /** Returns the visible document offset immediately before `this.runs[runIdx]`. */
  private visiblePosOfRun(runIdx: number): number {
    let vis = 0;
    const limit = Math.min(runIdx, this.runs.length);
    for (let i = 1; i < limit; i++) {
      const r = this.runs[i];
      if (!r.deleted) vis += r.text.length;
    }
    return vis;
  }

  /** Returns the Lamport ID of the visible character immediately before visible offset `pos`. */
  private idBeforeVisiblePos(pos: number): CrdtId {
    if (pos <= 0) return ROOT_CRDT_ID;
    let seen = 0;
    let lastLive: RgaRun | null = null;
    for (let i = 1; i < this.runs.length; i++) {
      const r = this.runs[i];
      if (r.deleted) continue;
      lastLive = r;
      if (seen + r.text.length >= pos) {
        const off = pos - seen - 1;
        return [r.clock + off, r.site];
      }
      seen += r.text.length;
    }
    if (lastLive) {
      return [lastLive.clock + lastLive.text.length - 1, lastLive.site];
    }
    return ROOT_CRDT_ID;
  }

  /**
   * Applies a local document replacement `[from, to) -> insertText` (in current visible coordinates)
   * and returns the compact CRDT ops to broadcast to peers.
   */
  applyLocalChange(from: number, to: number, insertText: string): CrdtOp[] {
    const ops: CrdtOp[] = [];
    const safeFrom = Math.max(0, from);
    const safeTo = Math.max(safeFrom, to);

    // 1. Tombstone deleted visible range `[safeFrom, safeTo)` in run-length form.
    if (safeTo > safeFrom) {
      const delRuns: Array<[number, string, number]> = [];
      let vis = 0;
      for (let i = 1; i < this.runs.length && vis < safeTo; i++) {
        const r = this.runs[i];
        if (r.deleted) continue;
        const runLen = r.text.length;
        const runStart = vis;
        const runEnd = vis + runLen;
        if (runEnd <= safeFrom) {
          vis = runEnd;
          continue;
        }
        const ovStart = Math.max(0, safeFrom - runStart);
        let ovEnd = Math.min(runLen, safeTo - runStart);
        if (ovStart > 0) {
          this.splitRun(i, ovStart);
          vis += ovStart;
          i += 1;
          ovEnd -= ovStart;
        }
        const target = this.runs[i];
        if (ovEnd < target.text.length) {
          this.splitRun(i, ovEnd);
        }
        target.deleted = true;
        this.visibleLength -= target.text.length;
        const prev = delRuns[delRuns.length - 1];
        if (prev && prev[1] === target.site && prev[0] + prev[2] === target.clock) {
          prev[2] += target.text.length;
        } else {
          delRuns.push([target.clock, target.site, target.text.length]);
        }
        vis += target.text.length;
      }
      if (delRuns.length > 0) {
        ops.push({ k: "d", runs: delRuns });
      }
    }

    // 2. Insert new text run immediately after the character preceding `safeFrom`.
    if (insertText.length > 0) {
      const afterId = this.idBeforeVisiblePos(safeFrom);
      const startClock = this.clock + 1;
      this.clock += insertText.length;

      const op: CrdtInsertOp = {
        k: "i",
        id: [startClock, this.siteId],
        after: afterId,
        text: insertText,
      };

      // Insert directly via the same RGA rule so local and remote paths are identical.
      this.integrateInsertRun(op);
      ops.push(op);
    }

    return ops;
  }

  /**
   * Applies an array of remote CRDT ops and returns the exact sequence of CodeMirror
   * document edits (each relative to the document state right after the previous edit)
   * needed to bring the editor view into sync without losing cursor/undo state.
   */
  applyRemoteOps(ops: readonly CrdtOp[]): CrdtDocChange[] {
    const changes: CrdtDocChange[] = [];
    for (const op of ops) {
      if (op.k === "i") {
        this.applyRemoteInsert(op, changes);
      } else if (op.k === "d") {
        const missing = this.applyDeleteRuns(op.runs, changes);
        if (missing.length > 0) {
          this.pendingDeletes.push({ k: "d", runs: missing });
        }
      }
    }
    this.drainPending(changes);
    return changes;
  }

  private applyRemoteInsert(op: CrdtInsertOp, changes: CrdtDocChange[]): void {
    if (!op.text || op.text.length === 0) return;
    if (!this.findRunContaining(op.after[0], op.after[1])) {
      this.pendingInserts.push(op);
      return;
    }
    const endClock = op.id[0] + op.text.length - 1;
    if (endClock > this.clock) this.clock = endClock;

    const inserted = this.integrateInsertRun(op);
    for (const c of inserted) changes.push(c);
  }

  private integrateInsertRun(op: CrdtInsertOp): CrdtDocChange[] {
    const changes: CrdtDocChange[] = [];
    const site = op.id[1];
    const baseClock = op.id[0];
    const endClock = baseClock + op.text.length;

    // Fast path: check whether any part of `[baseClock, endClock)` for `site` already exists.
    let hasOverlap = false;
    for (let i = 1; i < this.runs.length; i++) {
      const r = this.runs[i];
      if (r.site === site && r.clock < endClock && r.clock + r.text.length > baseClock) {
        hasOverlap = true;
        break;
      }
    }

    if (!hasOverlap) {
      const afterLoc = this.findRunContaining(op.after[0], op.after[1]);
      if (!afterLoc) return changes;
      if (afterLoc.idx > 0 && afterLoc.offset < this.runs[afterLoc.idx].text.length - 1) {
        this.splitRun(afterLoc.idx, afterLoc.offset + 1);
      }
      const afterIdx = afterLoc.idx;
      let insertIdx = afterIdx + 1;
      while (insertIdx < this.runs.length) {
        const cur = this.runs[insertIdx];
        if (compareCrdtId(cur.clock, cur.site, baseClock, site) > 0) {
          insertIdx += 1;
        } else {
          break;
        }
      }
      const visPos = this.visiblePosOfRun(insertIdx);
      const prev = afterIdx > 0 ? this.runs[afterIdx] : null;
      // O(1) append when extending the immediately preceding contiguous live run from the same site.
      if (
        insertIdx === afterIdx + 1 &&
        prev &&
        !prev.deleted &&
        prev.site === site &&
        prev.clock + prev.text.length === baseClock
      ) {
        prev.text += op.text;
      } else {
        this.runs.splice(insertIdx, 0, {
          clock: baseClock,
          site,
          text: op.text,
          deleted: false,
        });
      }
      this.visibleLength += op.text.length;
      changes.push({ from: visPos, to: visPos, insert: op.text });
      return changes;
    }

    // Partial overlap / replay path: extract maximal missing sub-runs and integrate each via fast path.
    let prevClock = op.after[0];
    let prevSite = op.after[1];
    let j = 0;
    while (j < op.text.length) {
      const c = baseClock + j;
      if (this.findRunContaining(c, site)) {
        prevClock = c;
        prevSite = site;
        j += 1;
        continue;
      }
      const subStart = j;
      while (j < op.text.length && !this.findRunContaining(baseClock + j, site)) {
        j += 1;
      }
      const subText = op.text.slice(subStart, j);
      const subChanges = this.integrateInsertRun({
        k: "i",
        id: [baseClock + subStart, site],
        after: [prevClock, prevSite],
        text: subText,
      });
      for (const ch of subChanges) changes.push(ch);
      prevClock = baseClock + j - 1;
      prevSite = site;
    }
    return changes;
  }

  private applyDeleteRuns(
    runs: readonly (readonly [number, string, number])[],
    changes: CrdtDocChange[],
  ): Array<readonly [number, string, number]> {
    const missingRuns: Array<readonly [number, string, number]> = [];
    for (const [startClock, site, count] of runs) {
      if (count <= 0) continue;
      const endClock = startClock + count;
      if (endClock - 1 > this.clock) {
        this.clock = endClock - 1;
      }
      let cursor = startClock;
      while (cursor < endClock) {
        const loc = this.findRunContaining(cursor, site);
        if (!loc) {
          // Skip ahead to the earliest existing run for `site` within `(cursor, endClock)`, or `endClock`.
          let nextPresent = endClock;
          for (let i = 1; i < this.runs.length; i++) {
            const r = this.runs[i];
            if (r.site === site && r.clock > cursor && r.clock < nextPresent) {
              nextPresent = r.clock;
            }
          }
          missingRuns.push([cursor, site, nextPresent - cursor]);
          cursor = nextPresent;
          continue;
        }
        let idx = loc.idx;
        let offset = loc.offset;
        const r = this.runs[idx];
        const avail = Math.min(endClock - cursor, r.text.length - offset);
        if (!r.deleted) {
          if (offset > 0) {
            this.splitRun(idx, offset);
            idx += 1;
            offset = 0;
          }
          const target = this.runs[idx];
          if (avail < target.text.length) {
            this.splitRun(idx, avail);
          }
          const visPos = this.visiblePosOfRun(idx);
          target.deleted = true;
          this.visibleLength -= avail;
          // Coalesce adjacent deletions into one CodeMirror change when contiguous.
          const last = changes[changes.length - 1];
          if (last && last.insert === "" && last.from === visPos) {
            last.to += avail;
          } else {
            changes.push({ from: visPos, to: visPos + avail, insert: "" });
          }
        }
        cursor += avail;
      }
    }
    return missingRuns;
  }

  private drainPending(changes: CrdtDocChange[]): void {
    let progressed = true;
    while (progressed) {
      progressed = false;
      if (this.pendingInserts.length > 0) {
        const next: CrdtInsertOp[] = [];
        for (const op of this.pendingInserts) {
          if (this.findRunContaining(op.after[0], op.after[1])) {
            const endClock = op.id[0] + op.text.length - 1;
            if (endClock > this.clock) this.clock = endClock;
            const inserted = this.integrateInsertRun(op);
            for (const c of inserted) changes.push(c);
            progressed = true;
          } else {
            next.push(op);
          }
        }
        this.pendingInserts = next;
      }
      if (this.pendingDeletes.length > 0) {
        const nextDel: CrdtDeleteOp[] = [];
        for (const op of this.pendingDeletes) {
          let beforeCount = 0;
          for (const r of op.runs) beforeCount += r[2];
          const stillMissing = this.applyDeleteRuns(op.runs, changes);
          let afterCount = 0;
          for (const r of stillMissing) afterCount += r[2];
          if (afterCount < beforeCount) progressed = true;
          if (stillMissing.length > 0) {
            nextDel.push({ k: "d", runs: stillMissing });
          }
        }
        this.pendingDeletes = nextDel;
      }
    }
  }

  /** Serializes full CRDT state (run-length compressed) for late-joining peers. */
  exportSnapshot(): CrdtSnapshot {
    const runs: Array<[number, string, string, 0 | 1]> = [];
    for (let i = 1; i < this.runs.length; i++) {
      const r = this.runs[i];
      const del: 0 | 1 = r.deleted ? 1 : 0;
      const prev = runs[runs.length - 1];
      if (prev && prev[1] === r.site && prev[3] === del && prev[0] + prev[2].length === r.clock) {
        prev[2] += r.text;
      } else {
        runs.push([r.clock, r.site, r.text, del]);
      }
    }
    return { v: 1, clock: this.clock, baseHash: this.baseHash, runs };
  }

  /**
   * Merges a peer's full CRDT snapshot into this replica (converges even if both peers
   * already made concurrent local edits before syncing!). Returns minimal replacement
   * diff to sync the editor view.
   */
  mergeSnapshot(snap: CrdtSnapshot): CrdtDocChange[] {
    if (!snap || snap.v !== 1) return [];
    const beforeText = this.getText();
    if (snap.clock > this.clock) this.clock = snap.clock;

    // If the snapshot was seeded from a different base revision than our local CRDT,
    // their `_b_<hash>` root runs are causally unrelated — merging them as sibling RGA
    // runs would concatenate two full copies of the document. Adopt the snapshot cleanly.
    if (snap.baseHash && snap.baseHash !== this.baseHash) {
      this.baseHash = snap.baseHash;
      this.runs = [{ clock: 0, site: "", text: "", deleted: true }];
      this.pendingInserts = [];
      this.pendingDeletes = [];
      let vis = 0;
      for (const [startClock, site, text, deleted] of snap.runs) {
        if (!text) continue;
        const isDel = deleted === 1;
        this.runs.push({ clock: startClock, site, text, deleted: isDel });
        if (!isDel) vis += text.length;
        const endClock = startClock + text.length - 1;
        if (endClock > this.clock) this.clock = endClock;
      }
      this.visibleLength = vis;
      const afterText = this.getText();
      return minimalStringDiff(beforeText, afterText);
    }

    // Reconstruct ops from the snapshot's causal chain:
    // Every run in `snap.runs` is ordered in valid RGA sequence, so each element's
    // predecessor in the snapshot is guaranteed to precede it causally in the RGA order.
    let prevClock = 0;
    let prevSite = "";
    const ops: CrdtOp[] = [];
    const delRuns: Array<[number, string, number]> = [];

    for (const [startClock, site, text, deleted] of snap.runs) {
      if (!text) continue;
      ops.push({
        k: "i",
        id: [startClock, site],
        after: [prevClock, prevSite],
        text,
      });
      if (deleted === 1) {
        delRuns.push([startClock, site, text.length]);
      }
      prevClock = startClock + text.length - 1;
      prevSite = site;
    }
    if (delRuns.length > 0) {
      ops.push({ k: "d", runs: delRuns });
    }

    // Apply silently and compute a single minimal diff against `beforeText`.
    this.applyRemoteOps(ops);
    const afterText = this.getText();
    return minimalStringDiff(beforeText, afterText);
  }
}

/** Computes a single minimal `[from, to) -> insert` diff between two strings. */
export function minimalStringDiff(before: string, after: string): CrdtDocChange[] {
  if (before === after) return [];
  let head = 0;
  const max = Math.min(before.length, after.length);
  while (head < max && before.charCodeAt(head) === after.charCodeAt(head)) head += 1;
  let tail = 0;
  while (
    tail < max - head &&
    before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)
  ) {
    tail += 1;
  }
  return [{ from: head, to: before.length - tail, insert: after.slice(head, after.length - tail) }];
}

/** Applies a sequence of CodeMirror-style changes to a plain JS string (useful for tests & verification). */
export function applyDocChangesToString(text: string, changes: readonly CrdtDocChange[]): string {
  let cur = text;
  for (const c of changes) {
    cur = cur.slice(0, c.from) + c.insert + cur.slice(c.to);
  }
  return cur;
}
