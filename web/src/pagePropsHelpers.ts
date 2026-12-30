import { isComputedField, parseCheckboxValue, type FormField, type TrackrNode } from "./api";

export function isModelFieldFilled(node: TrackrNode, f: FormField): boolean {
  if (isComputedField(f)) return true;
  const raw = node.props[f.name];
  if (f.widget === "checkbox" || typeof raw === "boolean") return parseCheckboxValue(raw);
  return raw !== undefined && raw !== null && String(raw).trim() !== "";
}

export function pageVisibleModelFields(
  node: TrackrNode,
  fields: FormField[],
  customKeys: string[],
  showEmpty: boolean,
): FormField[] {
  if (showEmpty) return fields;
  const filled = fields.filter((f) => isModelFieldFilled(node, f));
  const hasAnyFilled = filled.length + customKeys.length > 0;
  if (!hasAnyFilled || filled.length === fields.length) return fields;
  return filled;
}
