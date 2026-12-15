import type { BaseFilterOp, ModelForm, TrackrNode, ViewHighlightColor, ViewHighlightRule } from "../api";
import { fieldValueOf } from "../collectionEngine";
import { rowHolds, systemClock, type FilterClock } from "../filterEval";

export const HIGHLIGHT_COLORS: { color: ViewHighlightColor; label: string; dot: string }[] = [
  { color: "red", label: "Red", dot: "#e06c75" },
  { color: "amber", label: "Amber", dot: "#e5b567" },
  { color: "green", label: "Green", dot: "#7ec699" },
  { color: "blue", label: "Blue", dot: "#6ca6f5" },
  { color: "purple", label: "Purple", dot: "#b78bfa" },
  { color: "gray", label: "Gray", dot: "#8c93a0" },
];

export const HIGHLIGHT_OPS: { op: BaseFilterOp; label: string; needsValue: boolean }[] = [
  { op: "is", label: "=", needsValue: true },
  { op: "is_not", label: "≠", needsValue: true },
  { op: "contains", label: "has", needsValue: true },
  { op: "gt", label: ">", needsValue: true },
  { op: "lt", label: "<", needsValue: true },
  { op: "is_overdue", label: "overdue", needsValue: false },
  { op: "is_today", label: "today", needsValue: false },
  { op: "is_empty", label: "empty", needsValue: false },
  { op: "is_not_empty", label: "filled", needsValue: false },
];

export function highlightOpNeedsValue(op: BaseFilterOp): boolean {
  return HIGHLIGHT_OPS.find((o) => o.op === op)?.needsValue ?? true;
}

export function matchHighlightColor(
  node: TrackrNode,
  rules: readonly ViewHighlightRule[] | undefined,
  allNodes?: TrackrNode[],
  form?: ModelForm,
  formsByModel?: Record<string, ModelForm>,
  clock: FilterClock = systemClock(),
): ViewHighlightColor | null {
  if (!rules || rules.length === 0) return null;
  for (const r of rules) {
    if (!r.field) continue;
    const raw = fieldValueOf(node, r.field, allNodes, form, formsByModel);
    if (
      rowHolds(
        raw,
        { field: r.field, op: r.op, value: r.value ?? "" },
        clock,
      )
    ) {
      return r.color;
    }
  }
  return null;
}

export function highlightClass(color: ViewHighlightColor | null | undefined): string {
  return color ? `hl-item hl-${color}` : "";
}
