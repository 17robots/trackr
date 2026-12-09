import {
  isComputedField,
  isInternalPropKey,
  isMultiSelectField,
  relationTargetOf,
  resolveRelationNode,
  type BaseFilter,
  type BaseViewStyle,
  type ChartKind,
  type CollectionFieldType,
  type FormField,
  type ModelForm,
  type TrackrNode,
} from "./api";
import { evaluateComputedField } from "./formulas";
import { addDays, isoDate, isoDayPrefix, todayIso } from "./dates";
import { pageViewOf, VIEW_LABELS } from "./pageView";

export const CORE_PROPERTY_TYPES: {
  type: CollectionFieldType;
  label: string;
  icon: string;
}[] = [
  { type: "text", label: "Text", icon: "Aa" },
  { type: "number", label: "Number", icon: "#" },
  { type: "select", label: "Select", icon: "◉" },
  { type: "multiselect", label: "Multi-Select", icon: "▤" },
  { type: "checkbox", label: "Checkbox", icon: "✓" },
  { type: "date", label: "Date", icon: "◷" },
  { type: "url", label: "URL", icon: "↗" },
  { type: "email", label: "Email", icon: "@" },
  { type: "relation", label: "Relation", icon: "⇄" },
];
const PROPERTY_TYPES = CORE_PROPERTY_TYPES;

export function inferFieldType(f?: FormField): CollectionFieldType {
  if (!f) return "text";
  if (relationTargetOf(f)) return "relation";
  if (isMultiSelectField(f)) return "multiselect";
  if (f.widget === "select") return "select";
  if (f.widget === "checkbox") return "checkbox";
  if (f.widget === "date" || f.widget === "datetime") return "date";
  if (f.widget === "number") return "number";
  if (f.widget === "url") return "url";
  if (f.widget === "email") return "email";
  return "text";
}

export function propTypeIcon(f?: FormField): string {
  const t = inferFieldType(f);
  return PROPERTY_TYPES.find((p) => p.type === t)?.icon ?? "Aa";
}

export function parseHttpUrl(raw: string): { href: string; label: string } | null {
  const trimmed = raw.trim();
  if (!/^https?:\/\/\S+$/i.test(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname) return null;
    const host = u.hostname.replace(/^www\./i, "");
    let path = u.pathname;
    try {
      path = decodeURIComponent(path);
    } catch {
      // Keep raw pathname if percent-encoding is malformed
    }
    path = path.replace(/\/+$/, "");
    const label = path && path !== "/" ? `${host}${path}` : host;
    return { href: u.href, label };
  } catch {
    return null;
  }
}

export const VIEW_TYPES: { type: BaseViewStyle; label: string; icon: string }[] = [
  { type: "table", label: "Table", icon: "⊞" },
  { type: "cards", label: "Cards", icon: "◫" },
  { type: "board", label: "Board", icon: "▥" },
  { type: "list", label: "List", icon: "≡" },
  { type: "calendar", label: "Calendar", icon: "◷" },
  { type: "timeline", label: "Timeline", icon: "▬" },
  { type: "tracker", label: "Tracker", icon: "✓" },
  { type: "chart", label: "Chart", icon: "◔" },
];

export const CHART_KINDS: { kind: ChartKind; label: string }[] = [
  { kind: "bar", label: "Bar" },
  { kind: "hbar", label: "H-Bar" },
  { kind: "line", label: "Line" },
  { kind: "donut", label: "Donut" },
];

export function iconForViewType(t: BaseViewStyle): string {
  return VIEW_TYPES.find((v) => v.type === t)?.icon ?? "⊞";
}

export function collectColumns(
  nodes: TrackrNode[],
  modelForm?: ModelForm,
  extraColumns?: string[],
  showContainerColumn?: boolean,
): string[] {
  const cols: string[] = [];
  const seen = new Set<string>();
  if (showContainerColumn) {
    seen.add("container");
    cols.push("container");
  }
  // Rows can be any kind of page; once they differ, a view column says which.
  if (nodes.some((n) => pageViewOf(n) !== "text") && !nodes.some((n) => n.props.view !== undefined)) {
    seen.add("view");
    cols.push("view");
  }
  if (modelForm) {
    for (const f of modelForm.fields) {
      if (!isInternalPropKey(f.name) && !seen.has(f.name)) {
        seen.add(f.name);
        cols.push(f.name);
      }
    }
  }
  if (extraColumns) {
    for (const c of extraColumns) {
      const name = c.trim();
      if (name && !isInternalPropKey(name) && !seen.has(name)) {
        seen.add(name);
        cols.push(name);
      }
    }
  }
  for (const n of nodes) {
    for (const k of Object.keys(n.props)) {
      if (isInternalPropKey(k)) {
        continue;
      }
      if (n.props[k] === "" && !seen.has(k)) continue;
      if (!seen.has(k)) {
        seen.add(k);
        cols.push(k);
      }
    }
  }
  return cols;
}

function containerNameOf(node: TrackrNode, allNodes?: TrackrNode[]): string {
  if (node.parent_id === null || !allNodes) return "Root";
  return allNodes.find((x) => x.id === node.parent_id)?.title ?? "Workspace";
}

export function fieldValueOf(
  node: TrackrNode,
  field: string,
  allNodes?: TrackrNode[],
  form?: ModelForm,
  formsByModel?: Record<string, ModelForm>,
): string {
  if (field === "title") return node.title;
  if (field === "kind" || field === "view") return VIEW_LABELS[pageViewOf(node)];
  if (field === "updated_at") return node.updated_at;
  if (field === "container") return containerNameOf(node, allNodes);
  const f = form?.fields.find((x) => x.name === field);
  if (f && isComputedField(f)) {
    const res = evaluateComputedField(node, f, allNodes ?? [], formsByModel);
    return res ? res.display : "";
  }
  const v = node.props[field];
  if (v === undefined) return "";
  if (f && relationTargetOf(f) && allNodes) {
    const target = resolveRelationNode(allNodes, v);
    if (target) return target.title;
  }
  return String(v);
}

export function isStatusLikeCol(col: string, field?: FormField): boolean {
  if (field?.widget === "select") return true;
  const low = col.toLowerCase();
  return low === "status" || low === "priority" || low === "stage" || low === "state" || low === "tag";
}

export function isZeroArgFilterOp(op: BaseFilter["op"]): boolean {
  return (
    op === "is_today" ||
    op === "is_overdue" ||
    op === "this_week" ||
    op === "is_empty" ||
    op === "is_not_empty"
  );
}

function comparableNumber(v: string): number | null {
  const t = v.trim().replace(/%$/, "");
  if (t === "") return null;
  const n = Number(t);
  return Number.isNaN(n) ? null : n;
}

export function matchesFilters(
  node: TrackrNode,
  filters: BaseFilter[],
  allNodes?: TrackrNode[],
  form?: ModelForm,
  formsByModel?: Record<string, ModelForm>,
): boolean {
  const today = todayIso();
  const weekEnd = isoDate(addDays(new Date(), 7));

  for (const f of filters) {
    if (f.disabled) continue;
    const rawActual = fieldValueOf(node, f.field, allNodes, form, formsByModel);
    const actual = rawActual.trim().toLowerCase();

    if (f.op === "is_empty") {
      if (actual !== "") return false;
      continue;
    }
    if (f.op === "is_not_empty") {
      if (actual === "") return false;
      continue;
    }
    if (f.op === "is_today") {
      const day = isoDayPrefix(rawActual);
      if (day !== today) return false;
      continue;
    }
    if (f.op === "is_overdue") {
      const day = isoDayPrefix(rawActual);
      if (!day || day >= today) return false;
      continue;
    }
    if (f.op === "this_week") {
      const day = isoDayPrefix(rawActual);
      if (!day || day < today || day > weekEnd) return false;
      continue;
    }

    const expected = f.value.trim().toLowerCase();
    if (!expected) continue;
    if (f.op === "is" && actual !== expected) return false;
    if (f.op === "is_not" && actual === expected) return false;
    if (f.op === "contains" && !actual.includes(expected)) return false;
    if (f.op === "gt" || f.op === "lt") {
      // Blank values never match a comparison; numbers (a trailing % is
      // allowed, as in sorting) compare numerically, other values as text.
      if (actual === "") return false;
      const a = comparableNumber(actual);
      const b = comparableNumber(expected);
      const cmp = a !== null && b !== null ? a - b : actual < expected ? -1 : actual > expected ? 1 : 0;
      if (f.op === "gt" ? !(cmp > 0) : !(cmp < 0)) return false;
    }
  }
  return true;
}

/** Board / group-by label for items with no value in the grouped property. */
export const UNASSIGNED_GROUP = "Unassigned";

/** The property value a card gets when it lands in a board column: empty for the Unassigned column. */
export function groupValueForColumn(colName: string): string {
  return colName === UNASSIGNED_GROUP ? "" : colName;
}

export function boardGrouping(
  nodes: TrackrNode[],
  modelForm?: ModelForm,
  customGroupBy?: string,
  allNodes?: TrackrNode[],
) {
  const defaultSelect = modelForm?.fields.find((f) => f.widget === "select");
  const groupKey = customGroupBy?.trim() || defaultSelect?.name || "status";
  const matchedField = modelForm?.fields.find((f) => f.name === groupKey);
  const choices = matchedField?.widget === "select" ? matchedField.choices : [];

  const buckets = new Map<string, TrackrNode[]>();
  for (const c of choices) buckets.set(c, []);

  for (const n of nodes) {
    let bucket: string;
    if (groupKey === "kind" || groupKey === "view") {
      bucket = VIEW_LABELS[pageViewOf(n)];
    } else if (groupKey === "container") {
      bucket = containerNameOf(n, allNodes);
    } else {
      const raw = n.props[groupKey];
      bucket = raw !== undefined && String(raw) !== "" ? String(raw) : UNASSIGNED_GROUP;
    }
    const list = buckets.get(bucket) ?? [];
    list.push(n);
    buckets.set(bucket, list);
  }

  return {
    groupKey,
    choices,
    isEditableProp: groupKey !== "kind" && groupKey !== "view" && groupKey !== "container",
    columns: Array.from(buckets.entries()),
  };
}

export function makeViewId(): string {
  return `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

