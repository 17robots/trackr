import { matchesSavedFilters } from "./filterEval";
import {
  resolveFieldValueForFilter,
  type CollectionFieldEvalContext,
} from "./formulas";
import type { BaseFilterOp, TrackrNode } from "./types";

export type ViewHighlightColor = "red" | "amber" | "green" | "blue" | "purple" | "gray";

export type CollectionLabelCondition =
  | "always"
  | "all_match"
  | "any_match"
  | "none_match"
  | "count_eq"
  | "count_lt"
  | "count_gte"
  | "sum_lt"
  | "sum_gte";

export interface CollectionLabelSpec {
  id: string;
  text: string;
  color: ViewHighlightColor;
  condition: CollectionLabelCondition;
  field?: string;
  op?: BaseFilterOp;
  value?: string;
}

const VALID_COLORS = new Set<ViewHighlightColor>(["red", "amber", "green", "blue", "purple", "gray"]);
const VALID_CONDITIONS = new Set<CollectionLabelCondition>([
  "always",
  "all_match",
  "any_match",
  "none_match",
  "count_eq",
  "count_lt",
  "count_gte",
  "sum_lt",
  "sum_gte",
]);

export const LABEL_CONDITION_OPTIONS: { value: CollectionLabelCondition; label: string }[] = [
  { value: "always", label: "Always show (manual)" },
  { value: "all_match", label: "When all rows match" },
  { value: "any_match", label: "When any row matches" },
  { value: "none_match", label: "When no rows match" },
  { value: "count_eq", label: "When row count equals" },
  { value: "count_lt", label: "When row count is below" },
  { value: "count_gte", label: "When row count is at least" },
  { value: "sum_lt", label: "When column sum is below" },
  { value: "sum_gte", label: "When column sum is at least" },
];

export const LABEL_FILTER_OPS: { value: BaseFilterOp; label: string }[] = [
  { value: "is", label: "is" },
  { value: "is_not", label: "is not" },
  { value: "is_any_of", label: "is any of" },
  { value: "is_none_of", label: "is none of" },
  { value: "contains", label: "contains" },
  { value: "is_empty", label: "is empty" },
  { value: "is_not_empty", label: "is not empty" },
  { value: "gt", label: ">" },
  { value: "lt", label: "<" },
];

export function parseCollectionLabels(cfg: Record<string, string>): CollectionLabelSpec[] {
  const raw = cfg.labels_json;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: CollectionLabelSpec[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Partial<CollectionLabelSpec>;
      const text = typeof rec.text === "string" ? rec.text.trim() : "";
      if (!text) continue;
      const color: ViewHighlightColor =
        rec.color && VALID_COLORS.has(rec.color) ? rec.color : "blue";
      const condition: CollectionLabelCondition =
        rec.condition && VALID_CONDITIONS.has(rec.condition) ? rec.condition : "always";
      out.push({
        id:
          typeof rec.id === "string" && rec.id.trim()
            ? rec.id.trim()
            : `lbl_${out.length + 1}`,
        text,
        color,
        condition,
        field: typeof rec.field === "string" ? rec.field : undefined,
        op: typeof rec.op === "string" ? (rec.op as BaseFilterOp) : undefined,
        value: typeof rec.value === "string" ? rec.value : undefined,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function encodeCollectionLabels(labels: readonly CollectionLabelSpec[]): string {
  const cleaned = labels
    .map((l) => ({
      ...l,
      text: l.text.trim(),
    }))
    .filter((l) => l.text.length > 0);
  return cleaned.length > 0 ? JSON.stringify(cleaned) : "";
}

/** Parses numbers and human durations ("2h 30m" -> 2.5, "90m" -> 1.5, "$12.50" -> 12.5). */
export function parseSummaryNumber(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return NaN;
  const cleaned = trimmed.replace(/[$€£¥,%\s]/g, "");
  if (cleaned) {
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

export interface CollectionLabelEvalOpts extends CollectionFieldEvalContext {
  resolveFieldValue?: (
    node: TrackrNode,
    field: string,
  ) => { raw: string; has: boolean } | undefined;
}

export function labelMatchesRows(
  label: CollectionLabelSpec,
  rows: readonly TrackrNode[],
  opts?: CollectionLabelEvalOpts,
): boolean {
  if (label.condition === "always") return true;
  if (label.condition === "count_eq") {
    const n = Number(label.value ?? "0");
    return Number.isFinite(n) && rows.length === n;
  }
  if (label.condition === "count_lt") {
    const n = Number(label.value ?? "0");
    return Number.isFinite(n) && rows.length < n;
  }
  if (label.condition === "count_gte") {
    const n = Number(label.value ?? "0");
    return Number.isFinite(n) && rows.length >= n;
  }
  const resolveField =
    opts?.resolveFieldValue ??
    ((n: TrackrNode, f: string) =>
      resolveFieldValueForFilter(n, f, {
        ...opts,
        allNodes: opts?.allNodes ?? rows,
      }));
  if (label.condition === "sum_lt" || label.condition === "sum_gte") {
    const field = (label.field ?? "").trim();
    const threshold = Number(label.value ?? "0");
    if (!field || !Number.isFinite(threshold)) return false;
    let total = 0;
    for (const r of rows) {
      const resolved = resolveField(r, field);
      const raw = resolved !== undefined ? resolved.raw : r.props?.[field];
      const txt = raw !== undefined && raw !== null ? String(raw) : "";
      const v = parseSummaryNumber(txt);
      if (Number.isFinite(v)) total += v;
    }
    return label.condition === "sum_lt" ? total < threshold : total >= threshold;
  }

  const field = (label.field ?? "").trim();
  const op: BaseFilterOp = label.op ?? "is";
  if (!field) return false;
  const filter = [{ id: label.id, field, op, value: label.value ?? "" }];
  const rowMatches = (r: TrackrNode) =>
    matchesSavedFilters(r, filter, {
      allNodes: opts?.allNodes ?? rows,
      nodesById: opts?.nodesById,
      collectionNameByNodeId: opts?.collectionNameByNodeId,
      currentUsername: opts?.currentUsername ?? "",
      resolveFieldValue: resolveField,
    });

  if (label.condition === "all_match") {
    return rows.length > 0 && rows.every(rowMatches);
  }
  if (label.condition === "any_match") {
    return rows.some(rowMatches);
  }
  if (label.condition === "none_match") {
    return rows.every((r) => !rowMatches(r));
  }
  return false;
}

export function activeCollectionLabels(
  labels: readonly CollectionLabelSpec[],
  rows: readonly TrackrNode[],
  opts?: CollectionLabelEvalOpts,
): CollectionLabelSpec[] {
  if (labels.length === 0) return [];
  return labels.filter((l) => labelMatchesRows(l, rows, opts));
}

export function describeCollectionLabelRule(label: CollectionLabelSpec): string {
  switch (label.condition) {
    case "always":
      return "Always shown";
    case "all_match":
      return `All rows: ${label.field || "?"} ${label.op || "is"} ${label.value || ""}`.trim();
    case "any_match":
      return `Any row: ${label.field || "?"} ${label.op || "is"} ${label.value || ""}`.trim();
    case "none_match":
      return `No rows: ${label.field || "?"} ${label.op || "is"} ${label.value || ""}`.trim();
    case "count_eq":
      return `Count = ${label.value || "0"}`;
    case "count_lt":
      return `Count < ${label.value || "0"}`;
    case "count_gte":
      return `Count ≥ ${label.value || "0"}`;
    case "sum_lt":
      return `Sum(${label.field || "?"}) < ${label.value || "0"}`;
    case "sum_gte":
      return `Sum(${label.field || "?"}) ≥ ${label.value || "0"}`;
  }
}
