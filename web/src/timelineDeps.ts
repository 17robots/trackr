// Pure finish-to-start Timeline dependency & cascade-shift helpers.

import { parseRelationIds, type TrackrNode } from "./api";
import { addDays, diffDays } from "./dates";

export interface TimelineScheduledItem {
  node: TrackrNode;
  start: Date;
  end: Date;
}

export interface TimelineDepEdge {
  fromId: number;
  toId: number;
  fromIdx: number;
  toIdx: number;
  conflict: boolean;
}

/** Computes finish-to-start dependency edges and detects schedule conflicts (`dependent.start < blocker.end`). */
export function computeTimelineDependencies(
  scheduled: readonly TimelineScheduledItem[],
  depField: string,
): { edges: TimelineDepEdge[]; conflictNodeIds: Set<number> } {
  const field = depField.trim();
  const edges: TimelineDepEdge[] = [];
  const conflictNodeIds = new Set<number>();
  if (!field || scheduled.length === 0) return { edges, conflictNodeIds };

  const idxById = new Map<number, number>();
  scheduled.forEach((s, i) => idxById.set(s.node.id, i));

  for (let toIdx = 0; toIdx < scheduled.length; toIdx++) {
    const dep = scheduled[toIdx];
    const blockerIds = parseRelationIds(dep.node.props[field]);
    for (const bid of blockerIds) {
      if (bid === dep.node.id) continue;
      const fromIdx = idxById.get(bid);
      if (fromIdx === undefined) continue;
      const blocker = scheduled[fromIdx];
      const conflict = diffDays(dep.start, blocker.end) < 0;
      if (conflict) conflictNodeIds.add(dep.node.id);
      edges.push({ fromId: bid, toId: dep.node.id, fromIdx, toIdx, conflict });
    }
  }
  return { edges, conflictNodeIds };
}

/**
 * Given a moved/resized blocker (`movedId` -> `newEnd`), computes transitive shifts for downstream
 * dependent items whose start would fall on or before their blocker's new end date.
 */
export function computeDependencyCascadeShifts(
  scheduled: readonly TimelineScheduledItem[],
  movedId: number,
  newEnd: Date,
  depField: string,
): { node: TrackrNode; nextStart: Date; nextEnd: Date }[] {
  const field = depField.trim();
  if (!field) return [];
  const byId = new Map<number, { node: TrackrNode; start: Date; end: Date }>();
  const dependentsOf = new Map<number, number[]>();
  for (const s of scheduled) {
    byId.set(s.node.id, { node: s.node, start: s.start, end: s.end });
  }
  for (const s of scheduled) {
    for (const bid of parseRelationIds(s.node.props[field])) {
      if (bid === s.node.id || !byId.has(bid)) continue;
      let list = dependentsOf.get(bid);
      if (!list) {
        list = [];
        dependentsOf.set(bid, list);
      }
      list.push(s.node.id);
    }
  }

  const shifted = new Map<number, { node: TrackrNode; nextStart: Date; nextEnd: Date }>();
  const endById = new Map<number, Date>([[movedId, newEnd]]);
  const queue: number[] = [movedId];
  let safety = 0;

  while (queue.length > 0 && safety < 256) {
    safety += 1;
    const curId = queue.shift()!;
    const curEnd = endById.get(curId);
    if (!curEnd) continue;
    for (const depId of dependentsOf.get(curId) ?? []) {
      const entry = byId.get(depId);
      if (!entry) continue;
      const curDep = shifted.get(depId);
      const depStart = curDep ? curDep.nextStart : entry.start;
      const depEnd = curDep ? curDep.nextEnd : entry.end;
      const minStart = addDays(curEnd, 1);
      if (diffDays(depStart, minStart) < 0) {
        const delta = diffDays(minStart, depStart);
        const nextStart = addDays(depStart, delta);
        const nextEnd = addDays(depEnd, delta);
        shifted.set(depId, { node: entry.node, nextStart, nextEnd });
        endById.set(depId, nextEnd);
        queue.push(depId);
      }
    }
  }
  return Array.from(shifted.values());
}
