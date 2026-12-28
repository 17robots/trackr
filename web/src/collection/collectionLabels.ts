import type {
  BaseFilterOp,
  CollectionLabelSpec,
  ModelForm,
  TrackrNode,
} from "../api";
import { fieldValueOf, matchesFilters } from "../collectionEngine";
import {
  LABEL_CONDITION_OPTIONS,
  describeCollectionLabelRule,
  encodeCollectionLabels,
  evaluateCollectionLabel,
  parseCollectionLabels,
  parseSummaryNumber,
} from "../../../packages/shared/collectionLabels";

export {
  LABEL_CONDITION_OPTIONS,
  describeCollectionLabelRule,
  encodeCollectionLabels,
  parseCollectionLabels,
  parseSummaryNumber,
};

export const LABEL_FILTER_OPS: { value: BaseFilterOp; label: string }[] = [
  { value: "is", label: "is" },
  { value: "is_not", label: "is not" },
  { value: "contains", label: "contains" },
  { value: "is_empty", label: "is empty" },
  { value: "is_not_empty", label: "is not empty" },
  { value: "gt", label: ">" },
  { value: "lt", label: "<" },
];

export function labelMatchesRows(
  label: CollectionLabelSpec,
  rows: readonly TrackrNode[],
  opts?: {
    allNodes?: TrackrNode[];
    form?: ModelForm;
    formsByModel?: Record<string, ModelForm>;
    collectionNameByNodeId?: ReadonlyMap<number, string>;
    currentUsername?: string;
  },
): boolean {
  return evaluateCollectionLabel(label, rows, {
    readFieldText: (r, field) =>
      fieldValueOf(
        r,
        field,
        opts?.allNodes,
        opts?.form,
        opts?.formsByModel,
        opts?.collectionNameByNodeId,
      ),
    rowMatchesFilter: (r, filter) =>
      matchesFilters(
        r,
        [filter],
        opts?.allNodes,
        opts?.form,
        opts?.formsByModel,
        undefined,
        opts?.collectionNameByNodeId,
        opts?.currentUsername ?? "",
      ),
  });
}

export function activeCollectionLabels(
  labels: readonly CollectionLabelSpec[],
  rows: readonly TrackrNode[],
  opts?: {
    allNodes?: TrackrNode[];
    form?: ModelForm;
    formsByModel?: Record<string, ModelForm>;
    collectionNameByNodeId?: ReadonlyMap<number, string>;
    currentUsername?: string;
  },
): CollectionLabelSpec[] {
  if (labels.length === 0) return [];
  return labels.filter((l) => labelMatchesRows(l, rows, opts));
}
