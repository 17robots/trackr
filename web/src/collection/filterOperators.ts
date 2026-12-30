import {
  isMultiSelectField,
  relationTargetOf,
  type FormField,
  type TrackrNode,
} from "../api";

export const FILTER_OPERATOR_OPTIONS: { value: string; label: string }[] = [
  { value: "is", label: "is" },
  { value: "is_not", label: "is not" },
  { value: "is_any_of", label: "is any of" },
  { value: "is_none_of", label: "is none of" },
  { value: "contains", label: "contains" },
  { value: "does_not_contain", label: "does not contain" },
  { value: "gt", label: ">" },
  { value: "gte", label: "≥" },
  { value: "lt", label: "<" },
  { value: "lte", label: "≤" },
  { value: "is_today", label: "is today" },
  { value: "is_overdue", label: "is overdue" },
  { value: "is_today_or_overdue", label: "is today or overdue" },
  { value: "this_week", label: "next 7 days" },
  { value: "calendar_week", label: "this week (Mon–Sun)" },
  { value: "this_month", label: "this month" },
  { value: "last_week", label: "last week" },
  { value: "last_month", label: "last month" },
  { value: "within_last", label: "within last" },
  { value: "within_next", label: "within next" },
  { value: "before", label: "before" },
  { value: "after", label: "after" },
  { value: "is_empty", label: "is empty" },
  { value: "is_not_empty", label: "is not empty" },
];

export function filterOpLabel(op: string): string {
  return FILTER_OPERATOR_OPTIONS.find((o) => o.value === op)?.label ?? op.replace(/_/g, " ");
}

export function formatFilterValueDisplay(val: string | undefined): string {
  if (!val) return "";
  if (val === "{{self}}") return "This page";
  if (val === "{{user}}") return "Me";
  return val;
}

export type FilterFieldKind =
  | "checkbox"
  | "date"
  | "number"
  | "select"
  | "multi_select"
  | "relation"
  | "text";

export function inferFilterFieldKind(
  fieldName: string,
  fld: FormField | undefined,
  sampleNodes: TrackrNode[],
): FilterFieldKind {
  if (fld) {
    if (fld.widget === "checkbox") return "checkbox";
    if (fld.widget === "date" || fld.widget === "datetime") return "date";
    if (fld.widget === "number" || fld.widget === "duration" || fld.widget === "size") return "number";
    if (relationTargetOf(fld)) return "relation";
    if (isMultiSelectField(fld) || fld.widget === "tags") return "multi_select";
    if (fld.widget === "select") return "select";
  }
  if (/date|due|deadline|updated_at|created_at/i.test(fieldName)) return "date";
  if (fieldName === "title" || fieldName === "page" || fieldName === "collection" || fieldName === "view") {
    return "text";
  }
  const samples = sampleNodes
    .slice(0, 20)
    .map((n) => n.props?.[fieldName])
    .filter((v) => v !== undefined && v !== "");
  if (samples.length > 0) {
    if (samples.every((v) => typeof v === "boolean")) return "checkbox";
    if (samples.some((v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v.trim()))) return "date";
    if (!fld && samples.every((v) => typeof v === "number")) return "number";
  }
  return "text";
}

const OPS_BY_KIND: Record<FilterFieldKind, readonly string[]> = {
  checkbox: ["is", "is_not", "is_empty", "is_not_empty"],
  date: [
    "is",
    "is_not",
    "before",
    "after",
    "is_today",
    "is_overdue",
    "is_today_or_overdue",
    "this_week",
    "calendar_week",
    "this_month",
    "last_week",
    "last_month",
    "within_last",
    "within_next",
    "is_empty",
    "is_not_empty",
  ],
  number: ["is", "is_not", "gt", "gte", "lt", "lte", "is_empty", "is_not_empty"],
  select: ["is", "is_not", "is_any_of", "is_none_of", "is_empty", "is_not_empty"],
  multi_select: [
    "contains",
    "does_not_contain",
    "is",
    "is_not",
    "is_any_of",
    "is_none_of",
    "is_empty",
    "is_not_empty",
  ],
  relation: [
    "contains",
    "does_not_contain",
    "is",
    "is_not",
    "is_any_of",
    "is_none_of",
    "is_empty",
    "is_not_empty",
  ],
  text: [
    "contains",
    "does_not_contain",
    "is",
    "is_not",
    "is_any_of",
    "is_none_of",
    "is_empty",
    "is_not_empty",
  ],
};

export function filterOperatorsForField(
  fieldName: string,
  fld: FormField | undefined,
  sampleNodes: TrackrNode[],
  currentOp?: string,
): { value: string; label: string }[] {
  const kind = inferFilterFieldKind(fieldName, fld, sampleNodes);
  const allowed = new Set(OPS_BY_KIND[kind]);
  if (currentOp) allowed.add(currentOp);
  return FILTER_OPERATOR_OPTIONS.filter((opt) => allowed.has(opt.value));
}

export function defaultFilterOpForField(
  fieldName: string,
  fld: FormField | undefined,
  sampleNodes: TrackrNode[],
): string {
  const kind = inferFilterFieldKind(fieldName, fld, sampleNodes);
  if (kind === "checkbox" || kind === "select" || kind === "number" || kind === "date") {
    return "is";
  }
  return "contains";
}
