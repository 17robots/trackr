import {
  isComputedField,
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
  if (modelForm) {
    for (const f of modelForm.fields) {
      if (!seen.has(f.name)) {
        seen.add(f.name);
        cols.push(f.name);
      }
    }
  }
  if (extraColumns) {
    for (const c of extraColumns) {
      const name = c.trim();
      if (name && !seen.has(name)) {
        seen.add(name);
        cols.push(name);
      }
    }
  }
  for (const n of nodes) {
    for (const k of Object.keys(n.props)) {
      if (
        k === "layout_locked" ||
        k === "full_width" ||
        k === "icon" ||
        k === "description" ||
        k === "completed_dates" ||
        k === "_collection"
      ) {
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

export function containerNameOf(node: TrackrNode, allNodes?: TrackrNode[]): string {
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
  if (field === "kind") return node.kind;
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

export function localTodayIso(): string {
  const d = new Date();
  const p = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function parseIsoDayOnly(raw: string): string | null {
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

export function matchesFilters(
  node: TrackrNode,
  filters: BaseFilter[],
  allNodes?: TrackrNode[],
  form?: ModelForm,
  formsByModel?: Record<string, ModelForm>,
): boolean {
  const today = localTodayIso();
  const weekEndDate = new Date();
  weekEndDate.setDate(weekEndDate.getDate() + 7);
  const p = (n: number) => (n < 10 ? `0${n}` : String(n));
  const weekEnd = `${weekEndDate.getFullYear()}-${p(weekEndDate.getMonth() + 1)}-${p(weekEndDate.getDate())}`;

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
      const day = parseIsoDayOnly(rawActual);
      if (day !== today) return false;
      continue;
    }
    if (f.op === "is_overdue") {
      const day = parseIsoDayOnly(rawActual);
      if (!day || day >= today) return false;
      continue;
    }
    if (f.op === "this_week") {
      const day = parseIsoDayOnly(rawActual);
      if (!day || day < today || day > weekEnd) return false;
      continue;
    }

    const expected = f.value.trim().toLowerCase();
    if (!expected) continue;
    if (f.op === "is" && actual !== expected) return false;
    if (f.op === "is_not" && actual === expected) return false;
    if (f.op === "contains" && !actual.includes(expected)) return false;
    if (f.op === "gt") {
      const a = Number(actual);
      const b = Number(expected);
      if (!Number.isNaN(a) && !Number.isNaN(b)) {
        if (!(a > b)) return false;
      } else if (!(actual > expected)) {
        return false;
      }
    }
    if (f.op === "lt") {
      const a = Number(actual);
      const b = Number(expected);
      if (!Number.isNaN(a) && !Number.isNaN(b)) {
        if (!(a < b)) return false;
      } else if (!(actual < expected)) {
        return false;
      }
    }
  }
  return true;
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
    if (groupKey === "kind") {
      bucket = n.kind;
    } else if (groupKey === "container") {
      bucket = containerNameOf(n, allNodes);
    } else {
      const raw = n.props[groupKey];
      bucket = raw !== undefined && String(raw) !== "" ? String(raw) : "Unassigned";
    }
    const list = buckets.get(bucket) ?? [];
    list.push(n);
    buckets.set(bucket, list);
  }

  return {
    groupKey,
    choices,
    isEditableProp: groupKey !== "kind" && groupKey !== "container",
    columns: Array.from(buckets.entries()),
  };
}

export function makeViewId(): string {
  return `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

