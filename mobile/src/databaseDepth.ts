import {
  encodeFlatDcf,
  isBackingList,
  isCollectionBlock,
  isTemplateNode,
  isTrashedNode,
  parseCheckboxValue,
  parseCollectionFields,
  parseFlatDcf,
  parseRelationIds,
  type CollectionFieldSpec,
  type PageBlock,
  type PropValue,
  type TrackrNode,
} from "./types";

export interface MobileSubItemRow {
  node: TrackrNode;
  depth: number;
  childCount: number;
  doneCount: number;
}

export interface SelectableCollectionTarget {
  blockId: number;
  containerId: number;
  label: string;
  itemCount: number;
}

/**
 * Matches desktop `isRowCompleted`: checks boolean `done`/`completed`/`complete`
 * props or terminal `status` strings (`done`, `completed`, `closed`, `shipped`).
 */
export function isSubItemCompleted(node: TrackrNode): boolean {
  for (const [k, v] of Object.entries(node.props ?? {})) {
    const kl = k.toLowerCase();
    if (kl === "done" || kl === "completed" || kl === "complete") {
      return parseCheckboxValue(v);
    }
    if (kl === "status") {
      const sv = String(v ?? "").trim().toLowerCase();
      if (sv === "done" || sv === "completed" || sv === "closed" || sv === "shipped") {
        return true;
      }
    }
  }
  return false;
}

export function formatSubItemBadge(childCount: number, doneCount: number): string {
  if (childCount <= 0) return "";
  return doneCount > 0 ? `${doneCount}/${childCount}` : String(childCount);
}

/**
 * Organizes `rows` into an expandable sub-item hierarchy using either `"_parent"` (`node.parent_id`)
 * or a self-relation property field name. Cycle-safe and preserves input row order among siblings.
 */
export function buildMobileSubItemTree(
  rows: readonly TrackrNode[],
  subItemField: string,
  expandedParents: Readonly<Record<number, boolean>>,
): MobileSubItemRow[] {
  const field = subItemField.trim();
  if (!field) {
    return rows.map((node) => ({ node, depth: 0, childCount: 0, doneCount: 0 }));
  }

  const rowById = new Map<number, TrackrNode>();
  for (const r of rows) rowById.set(r.id, r);

  const parentOf = (n: TrackrNode): number | null => {
    if (field === "_parent") {
      return n.parent_id !== null && n.parent_id !== n.id && rowById.has(n.parent_id)
        ? n.parent_id
        : null;
    }
    const ids = parseRelationIds(n.props?.[field]);
    for (const pid of ids) {
      if (pid !== n.id && rowById.has(pid)) return pid;
    }
    return null;
  };

  const childrenByParent = new Map<number, TrackrNode[]>();
  const roots: TrackrNode[] = [];
  for (const r of rows) {
    const pid = parentOf(r);
    if (pid === null) {
      roots.push(r);
    } else {
      let arr = childrenByParent.get(pid);
      if (!arr) {
        arr = [];
        childrenByParent.set(pid, arr);
      }
      arr.push(r);
    }
  }

  const out: MobileSubItemRow[] = [];
  const emitted = new Set<number>();

  // Mark nodes reachable from roots so collapsed descendants aren't re-emitted as root cycles
  const reachable = new Set<number>();
  const markReachable = (id: number) => {
    if (reachable.has(id)) return;
    reachable.add(id);
    for (const kid of childrenByParent.get(id) ?? []) markReachable(kid.id);
  };
  for (const root of roots) markReachable(root.id);

  const walk = (node: TrackrNode, depth: number) => {
    if (emitted.has(node.id) || depth > 6) return;
    emitted.add(node.id);
    const kids = childrenByParent.get(node.id) ?? [];
    const doneCount = kids.filter(isSubItemCompleted).length;
    out.push({ node, depth, childCount: kids.length, doneCount });
    if (kids.length > 0 && expandedParents[node.id]) {
      for (const kid of kids) walk(kid, depth + 1);
    }
  };

  for (const root of roots) walk(root, 0);
  for (const r of rows) {
    if (!reachable.has(r.id) && !emitted.has(r.id)) {
      markReachable(r.id);
      walk(r, 0);
    }
  }
  return out;
}

/**
 * Lists non-trashed, non-backing-list collections in the workspace for two-way relation target selection.
 */
export function listSelectableTargetCollections(
  allNodes: readonly TrackrNode[] | undefined,
  allBlocks: readonly PageBlock[] | undefined,
  excludeBlockId?: number,
): SelectableCollectionTarget[] {
  if (!allBlocks || allBlocks.length === 0) return [];
  const nodeById = new Map<number, TrackrNode>();
  for (const n of allNodes ?? []) nodeById.set(n.id, n);

  const out: SelectableCollectionTarget[] = [];
  const seen = new Set<number>();
  for (const blk of allBlocks) {
    if (!isCollectionBlock(blk) || seen.has(blk.id)) continue;
    if (excludeBlockId !== undefined && blk.id === excludeBlockId) continue;
    const host = nodeById.get(blk.container_id);
    if (host && (isTrashedNode(host) || isTemplateNode(host) || isBackingList(host))) continue;
    seen.add(blk.id);
    const cfg = parseFlatDcf(blk.config_dcf);
    const label = (cfg.title || host?.title || `Collection #${blk.id}`).trim();
    const tag = (cfg.collection_tag || "").trim();
    const model = (cfg.model || "").trim();
    let itemCount = 0;
    for (const n of allNodes ?? []) {
      if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) continue;
      if (tag) {
        if (String(n.props?._collection ?? "").trim() === tag) itemCount += 1;
      } else if (model) {
        if ((n.models ?? []).includes(model)) itemCount += 1;
      } else if (n.parent_id === blk.container_id) {
        itemCount += 1;
      }
    }
    out.push({
      blockId: blk.id,
      containerId: blk.container_id,
      label,
      itemCount,
    });
  }
  out.sort((a, b) => a.label.localeCompare(b.label));
  return out;
}

/**
 * Builds the updated target collection PageBlock with the reciprocal two-way relation field
 * when a user creates/updates a two-way relation on `sourceBlock`.
 */
export function buildReciprocalRelationBlockUpdate(
  sourceBlock: PageBlock,
  spec: CollectionFieldSpec,
  allBlocks: readonly PageBlock[] | undefined,
): PageBlock | null {
  if (spec.type !== "relation" || !spec.twoWay || !spec.reverseField?.trim() || !spec.reverseBlockId) {
    return null;
  }
  if (!allBlocks || spec.reverseBlockId === sourceBlock.id) return null;
  const targetBlk = allBlocks.find(
    (blk) => isCollectionBlock(blk) && blk.id === spec.reverseBlockId && blk.id !== sourceBlock.id,
  );
  if (!targetBlk) return null;

  const tCfg = parseFlatDcf(targetBlk.config_dcf);
  const tFields = parseCollectionFields(tCfg);
  const revName = spec.reverseField.trim().replace(/,/g, "");
  if (!revName) return null;

  const reciprocal: CollectionFieldSpec = {
    name: revName,
    type: "relation",
    relationTarget: "any",
    twoWay: true,
    reverseField: spec.name.trim(),
    reverseBlockId: sourceBlock.id,
  };
  const tIdx = tFields.findIndex((f) => f.name.toLowerCase() === revName.toLowerCase());
  const nextTFields =
    tIdx >= 0
      ? tFields.map((f, i) => (i === tIdx ? { ...f, ...reciprocal } : f))
      : [...tFields, reciprocal];
  tCfg.fields_json = JSON.stringify(nextTFields);
  return { ...targetBlk, config_dcf: encodeFlatDcf(tCfg) };
}

function formatRelationIds(ids: number[]): PropValue {
  return ids.length === 0 ? "" : ids.length === 1 ? ids[0] : ids.join(",");
}

/**
 * Computes frame-0 optimistic property deltas for reciprocal target nodes when a
 * two-way relation field is edited on `sourceNode` (matching desktop `nodeEdits.ts`).
 */
export function computeTwoWayMirrorDeltas(
  sourceNode: TrackrNode,
  propsPatch: Record<string, PropValue | null>,
  nodesById: ReadonlyMap<number, TrackrNode>,
  allBlocks: readonly PageBlock[],
): Map<number, Record<string, PropValue>> {
  const mirrorDeltas = new Map<number, Record<string, PropValue>>();
  const twoWayRules = new Map<string, string[]>();

  for (const blk of allBlocks) {
    if (!isCollectionBlock(blk)) continue;
    const rawFields = parseFlatDcf(blk.config_dcf).fields_json;
    if (!rawFields || !rawFields.includes("twoWay")) continue;
    for (const f of parseCollectionFields({ fields_json: rawFields })) {
      if (f.type === "relation" && f.twoWay && f.reverseField?.trim()) {
        const rev = f.reverseField.trim();
        const list = twoWayRules.get(f.name) ?? [];
        if (!list.includes(rev)) list.push(rev);
        twoWayRules.set(f.name, list);
      }
    }
  }

  if (twoWayRules.size === 0) return mirrorDeltas;

  for (const [k, rawNext] of Object.entries(propsPatch)) {
    const revFields = twoWayRules.get(k);
    if (!revFields) continue;
    const prevIds = new Set(parseRelationIds(sourceNode.props?.[k]));
    const nextIds = new Set(rawNext === null ? [] : parseRelationIds(rawNext));
    for (const rev of revFields) {
      for (const tid of nextIds) {
        if (prevIds.has(tid) || (tid === sourceNode.id && rev === k)) continue;
        const target = nodesById.get(tid);
        if (!target) continue;
        const cur = parseRelationIds(mirrorDeltas.get(tid)?.[rev] ?? target.props?.[rev]);
        if (!cur.includes(sourceNode.id)) cur.push(sourceNode.id);
        mirrorDeltas.set(tid, { ...(mirrorDeltas.get(tid) ?? {}), [rev]: formatRelationIds(cur) });
      }
      for (const tid of prevIds) {
        if (nextIds.has(tid) || (tid === sourceNode.id && rev === k)) continue;
        const target = nodesById.get(tid);
        if (!target) continue;
        const cur = parseRelationIds(mirrorDeltas.get(tid)?.[rev] ?? target.props?.[rev]).filter(
          (id) => id !== sourceNode.id,
        );
        mirrorDeltas.set(tid, { ...(mirrorDeltas.get(tid) ?? {}), [rev]: formatRelationIds(cur) });
      }
    }
  }

  return mirrorDeltas;
}
