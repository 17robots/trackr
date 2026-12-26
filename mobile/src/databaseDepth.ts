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

/* ============================================================================
 * Collection Export Helpers (CSV / JSON / Markdown) & Extended Column Summaries
 * ============================================================================ */

export type MobileCellResolver = (
  row: TrackrNode,
  col: string,
) => PropValue | string | null | undefined;

function resolveExportCellString(
  row: TrackrNode,
  col: string,
  resolver?: MobileCellResolver,
): string {
  if (resolver) {
    const custom = resolver(row, col);
    if (custom !== undefined && custom !== null) return String(custom);
    return "";
  }
  if (col === "title") return row.title || "";
  if (col === "updated_at") return row.updated_at || "";
  const raw = row.props?.[col];
  if (raw === undefined || raw === null) return "";
  return String(raw);
}

function escapeCsvCell(val: string): string {
  let safe = val;
  if (
    (/^[\s\u0000-\u001f]*[=+\-@]/.test(safe) || /^[\t\r\n]/.test(safe)) &&
    !/^-\d+(?:\.\d+)?$/.test(safe)
  ) {
    safe = `'${safe}`;
  }
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function normalizeExportCols(cols: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of cols) {
    const clean = c.trim();
    if (!clean || clean === "page" || clean.startsWith("_") || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

/** Export collection rows to RFC-4180 CSV with spreadsheet formula-injection neutralization. */
export function exportCollectionToCsv(
  rows: readonly TrackrNode[],
  cols: readonly string[],
  resolver?: MobileCellResolver,
): string {
  const cleanCols = normalizeExportCols(cols);
  const hasTitleCol = cleanCols.some((c) => c.toLowerCase() === "title");
  const header = hasTitleCol ? cleanCols : ["Title", ...cleanCols];
  const lines: string[] = [header.map(escapeCsvCell).join(",")];
  for (const row of rows) {
    const cells = hasTitleCol
      ? cleanCols.map((c) => resolveExportCellString(row, c, resolver))
      : [row.title || "", ...cleanCols.map((c) => resolveExportCellString(row, c, resolver))];
    lines.push(cells.map(escapeCsvCell).join(","));
  }
  return lines.join("\n");
}

/** Export collection rows to pretty-printed JSON. */
export function exportCollectionToJson(
  rows: readonly TrackrNode[],
  cols: readonly string[],
  resolver?: MobileCellResolver,
): string {
  const cleanCols = normalizeExportCols(cols);
  const items = rows.map((row) => {
    const properties: Record<string, string> = {};
    for (const c of cleanCols) {
      if (c.toLowerCase() === "title") continue;
      properties[c] = resolveExportCellString(row, c, resolver);
    }
    return {
      id: row.id,
      title: row.title || "",
      updated_at: row.updated_at || "",
      properties,
    };
  });
  return JSON.stringify(items, null, 2);
}

function escapeMdTableCell(val: string): string {
  return val
    .replace(/\r?\n/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
}

/** Export collection rows to a GitHub-Flavored Markdown table. */
export function exportCollectionToMarkdown(
  rows: readonly TrackrNode[],
  cols: readonly string[],
  resolver?: MobileCellResolver,
): string {
  const cleanCols = normalizeExportCols(cols);
  const hasTitleCol = cleanCols.some((c) => c.toLowerCase() === "title");
  const header = hasTitleCol ? cleanCols : ["Title", ...cleanCols];
  const lines: string[] = [
    `| ${header.map(escapeMdTableCell).join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
  ];
  for (const row of rows) {
    const cells = hasTitleCol
      ? cleanCols.map((c) => escapeMdTableCell(resolveExportCellString(row, c, resolver)))
      : [
          escapeMdTableCell(row.title || ""),
          ...cleanCols.map((c) => escapeMdTableCell(resolveExportCellString(row, c, resolver))),
        ];
    lines.push(`| ${cells.join(" | ")} |`);
  }
  return lines.join("\n");
}

export type MobileColSummaryAgg =
  | "none"
  | "count"
  | "filled"
  | "empty"
  | "pct_filled"
  | "unique"
  | "sum"
  | "avg"
  | "min"
  | "max"
  | "median"
  | "range"
  | "checked"
  | "unchecked"
  | "pct_checked"
  | "pct_unchecked"
  | "earliest_date"
  | "latest_date"
  | "date_range";

function parseSummaryNumber(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return NaN;
  const cleaned = trimmed.replace(/[$€£¥,%\s]/g, "");
  if (cleaned !== "") {
    const plain = Number(cleaned);
    if (Number.isFinite(plain)) return plain;
  }
  const hm =
    /^(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?(?:\s*(\d+(?:\.\d+)?)\s*m(?:ins?|inutes?)?)?$/i.exec(
      trimmed,
    );
  if (hm) {
    const hrs = Number(hm[1]);
    const mins = hm[2] ? Number(hm[2]) : 0;
    if (Number.isFinite(hrs) && Number.isFinite(mins)) return hrs + mins / 60;
  }
  const mm = /^(\d+(?:\.\d+)?)\s*m(?:ins?|inutes?)?$/i.exec(trimmed);
  if (mm) {
    const mins = Number(mm[1]);
    if (Number.isFinite(mins)) return mins / 60;
  }
  return NaN;
}

function fmtSummaryNum(n: number): string {
  if (!Number.isFinite(n)) return "--";
  const rounded = Math.round(n * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, "");
}

function diffIsoSummaryDays(startIso: string, endIso: string): number {
  const s = startIso.split("-").map(Number);
  const e = endIso.split("-").map(Number);
  const t0 = Date.UTC(s[0], s[1] - 1, s[2]);
  const t1 = Date.UTC(e[0], e[1] - 1, e[2]);
  return Math.round((t1 - t0) / 86_400_000);
}

/**
 * Compute mobile column summary aggregations including numeric (`sum`, `avg`, `min`, `max`,
 * `median`, `range`), checkbox (`checked`, `unchecked`, `pct_checked`, `pct_unchecked`),
 * date (`earliest_date`, `latest_date`, `date_range`), and general counts (`count`, `filled`,
 * `empty`, `pct_filled`, `unique`).
 */
export function computeMobileColSummary(
  rows: readonly TrackrNode[],
  col: string,
  agg: MobileColSummaryAgg,
  resolver?: MobileCellResolver,
): string {
  if (agg === "none") return "";
  if (agg === "count") return `${rows.length}`;

  const rawVals = rows.map((row) => {
    if (resolver) return resolver(row, col);
    if (col === "title") return row.title;
    if (col === "updated_at") return row.updated_at;
    return row.props?.[col];
  });
  const strVals = rawVals.map((v) => (v === undefined || v === null ? "" : String(v).trim()));

  if (agg === "filled") return `${strVals.filter((v) => v !== "").length} filled`;
  if (agg === "empty") return `${strVals.filter((v) => v === "").length} empty`;
  if (agg === "pct_filled") {
    const cnt = strVals.filter((v) => v !== "").length;
    const pct = rows.length > 0 ? Math.round((cnt / rows.length) * 100) : 0;
    return `${pct}% filled`;
  }
  if (agg === "unique") {
    return `${new Set(strVals.filter((v) => v !== "")).size} unique`;
  }

  if (
    agg === "checked" ||
    agg === "unchecked" ||
    agg === "pct_checked" ||
    agg === "pct_unchecked"
  ) {
    const checked = rawVals.filter((v) => parseCheckboxValue(v === null ? undefined : v)).length;
    const unchecked = rows.length - checked;
    if (agg === "checked") return `${checked}/${rows.length} checked`;
    if (agg === "unchecked") return `${unchecked}/${rows.length} unchecked`;
    if (agg === "pct_checked") {
      const pct = rows.length > 0 ? Math.round((checked / rows.length) * 100) : 0;
      return `${pct}% checked`;
    }
    const pct = rows.length > 0 ? Math.round((unchecked / rows.length) * 100) : 0;
    return `${pct}% unchecked`;
  }

  if (agg === "earliest_date" || agg === "latest_date" || agg === "date_range") {
    const dates: string[] = [];
    for (const s of strVals) {
      const m = s.match(/(\d{4}-\d{2}-\d{2})/);
      if (m) dates.push(m[1]);
    }
    if (dates.length === 0) return "--";
    dates.sort();
    const earliest = dates[0];
    const latest = dates[dates.length - 1];
    if (agg === "earliest_date") return earliest;
    if (agg === "latest_date") return latest;
    const spanDays = Math.max(0, diffIsoSummaryDays(earliest, latest));
    return `${spanDays}d`;
  }

  const nums = strVals.map(parseSummaryNumber).filter((n) => Number.isFinite(n));
  if (nums.length === 0) return "--";

  if (agg === "sum") {
    return `Sum ${fmtSummaryNum(nums.reduce((a, b) => a + b, 0))}`;
  }
  if (agg === "avg") {
    const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
    return `Avg ${fmtSummaryNum(avg)}`;
  }
  if (agg === "min") {
    return `Min ${fmtSummaryNum(Math.min(...nums))}`;
  }
  if (agg === "max") {
    return `Max ${fmtSummaryNum(Math.max(...nums))}`;
  }
  if (agg === "median") {
    const sorted = [...nums].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const med = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    return `Med ${fmtSummaryNum(med)}`;
  }
  if (agg === "range") {
    const mn = Math.min(...nums);
    const mx = Math.max(...nums);
    return `Range ${fmtSummaryNum(mx - mn)}`;
  }
  return "";
}
