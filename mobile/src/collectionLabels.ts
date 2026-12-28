import { matchesSavedFilters } from "./filterEval";
import {
  resolveFieldValueForFilter,
  type CollectionFieldEvalContext,
} from "./formulas";
import type { TrackrNode } from "./types";
import {
  LABEL_CONDITION_OPTIONS,
  LABEL_FILTER_OPS,
  describeCollectionLabelRule,
  encodeCollectionLabels,
  evaluateCollectionLabel,
  parseCollectionLabels,
  parseSummaryNumber,
  type CollectionLabelCondition,
  type CollectionLabelSpec,
  type ViewHighlightColor,
} from "../../packages/shared/collectionLabels";

export {
  LABEL_CONDITION_OPTIONS,
  LABEL_FILTER_OPS,
  describeCollectionLabelRule,
  encodeCollectionLabels,
  parseCollectionLabels,
  parseSummaryNumber,
  type CollectionLabelCondition,
  type CollectionLabelSpec,
  type ViewHighlightColor,
};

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
  const resolveField =
    opts?.resolveFieldValue ??
    ((n: TrackrNode, f: string) =>
      resolveFieldValueForFilter(n, f, {
        ...opts,
        allNodes: opts?.allNodes ?? rows,
      }));
  return evaluateCollectionLabel(label, rows, {
    readFieldText: (r, field) => {
      const resolved = resolveField(r, field);
      const raw = resolved !== undefined ? resolved.raw : r.props?.[field];
      return raw !== undefined && raw !== null ? String(raw) : "";
    },
    rowMatchesFilter: (r, filter) =>
      matchesSavedFilters(r, [filter], {
        allNodes: opts?.allNodes ?? rows,
        nodesById: opts?.nodesById,
        collectionNameByNodeId: opts?.collectionNameByNodeId,
        currentUsername: opts?.currentUsername ?? "",
        resolveFieldValue: resolveField,
      }),
  });
}

export function activeCollectionLabels(
  labels: readonly CollectionLabelSpec[],
  rows: readonly TrackrNode[],
  opts?: CollectionLabelEvalOpts,
): CollectionLabelSpec[] {
  if (labels.length === 0) return [];
  return labels.filter((l) => labelMatchesRows(l, rows, opts));
}
