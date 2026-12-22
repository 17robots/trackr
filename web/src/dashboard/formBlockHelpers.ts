import {
  isComputedField,
  isMultiSelectField,
  multiSelectChoicesOf,
  parseCollectionFields,
  parseFlatDcf,
  type FormField,
  type ModelForm,
  type PageBlock,
  type PropValue,
} from "../api";
import type { Automation } from "../automations/model";
import { isoDate } from "../dates";

export interface EmbeddedFormFieldDef {
  key: string;
  label: string;
  widget: "text" | "textarea" | "number" | "date" | "checkbox" | "select" | "tags";
  choices?: string[];
  required?: boolean;
  defaultValue?: string;
}

/**
 * Resolves the editable fields for an embedded Form block bound to a Collection.
 * Supports optional `include_fields` comma-separated subset filter.
 */
export function resolveCollectionFormFields(
  collectionBlock: PageBlock | undefined,
  formsByModel: Record<string, ModelForm>,
  includeFieldsCsv = "",
): { fields: EmbeddedFormFieldDef[]; collectionTag: string; models: string[]; containerId: number } {
  if (!collectionBlock) {
    return { fields: [], collectionTag: "", models: [], containerId: 0 };
  }
  const cfg = parseFlatDcf(collectionBlock.config_dcf);
  const collectionTag = (cfg.collection_tag || "").trim();
  const models = (cfg.models || cfg.model || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const byKey = new Map<string, EmbeddedFormFieldDef>();
  const addField = (f: FormField) => {
    if (isComputedField(f)) return;
    if (f.name.startsWith("_")) return;
    const low = f.name.toLowerCase();
    if (byKey.has(low)) return;
    let widget: EmbeddedFormFieldDef["widget"] = "text";
    let choices = f.choices?.length ? [...f.choices] : undefined;
    if (f.widget === "checkbox") widget = "checkbox";
    else if (f.widget === "number" || f.widget === "duration") widget = "number";
    else if (f.widget === "date" || f.widget === "datetime") widget = "date";
    else if (f.widget === "select") widget = "select";
    else if (f.widget === "tags" || isMultiSelectField(f)) {
      widget = "tags";
      const ms = multiSelectChoicesOf(f);
      if (ms.length > 0) choices = ms;
    }
    byKey.set(low, {
      key: f.name,
      label: f.name,
      widget,
      choices,
      required: f.required,
      defaultValue: f.default || "",
    });
  };

  for (const mName of models) {
    const mf = formsByModel[mName];
    if (mf) {
      for (const f of mf.fields) addField(f);
    }
  }

  for (const spec of parseCollectionFields(cfg)) {
    const low = spec.name.toLowerCase();
    if (spec.name.startsWith("_")) continue;
    if (byKey.has(low)) continue;
    let widget: EmbeddedFormFieldDef["widget"] = "text";
    if (spec.type === "checkbox") widget = "checkbox";
    else if (spec.type === "number" || spec.type === "currency" || spec.type === "rating" || spec.type === "progress") widget = "number";
    else if (spec.type === "date") widget = "date";
    else if (spec.type === "select") widget = "select";
    else if (spec.type === "multiselect") widget = "tags";
    byKey.set(low, {
      key: spec.name,
      label: spec.name,
      widget,
      choices: spec.choices?.length ? [...spec.choices] : undefined,
      defaultValue: spec.defaultValue ?? "",
    });
  }

  for (const extra of (cfg.extra_fields || "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const low = extra.toLowerCase();
    if (extra.startsWith("_") || byKey.has(low)) continue;
    byKey.set(low, { key: extra, label: extra, widget: "text", defaultValue: "" });
  }

  let fields = Array.from(byKey.values());
  const allowList = includeFieldsCsv
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (allowList.length > 0) {
    const ordered: EmbeddedFormFieldDef[] = [];
    for (const want of allowList) {
      const hit = byKey.get(want);
      if (hit) ordered.push(hit);
    }
    fields = ordered;
  }

  return {
    fields,
    collectionTag,
    models,
    containerId: collectionBlock.container_id,
  };
}

/** Resolves fields for an embedded Form block bound to an Automation's declared inputs. */
export function resolveAutomationFormFields(auto: Automation | undefined): EmbeddedFormFieldDef[] {
  if (!auto) return [];
  return auto.inputs.map((inp) => ({
    key: inp.id,
    label: inp.label || inp.id,
    widget: inp.type,
    choices: inp.choices?.length ? [...inp.choices] : undefined,
    required: inp.required,
    defaultValue: inp.default ?? "",
  }));
}

/** Computes initial string/boolean draft values, expanding `today` / `{{today}}` / `{{self}}`. */
export function buildInitialFormDraft(
  fields: readonly EmbeddedFormFieldDef[],
  hostTitle = "",
  now = new Date(),
): Record<string, string | boolean> {
  const today = isoDate(now);
  const out: Record<string, string | boolean> = {};
  for (const f of fields) {
    if (f.widget === "checkbox") {
      out[f.key] = f.defaultValue === "true" || f.defaultValue === "1";
      continue;
    }
    let def = (f.defaultValue ?? "").trim();
    if (/^(today|\{\{today\}\})$/i.test(def)) def = today;
    else if (/^\{\{(self|page)\}\}$/i.test(def)) def = hostTitle;
    out[f.key] = def;
  }
  return out;
}

/** Converts draft form values to typed `PropValue` entries suitable for creating a page row. */
export function serializeCollectionFormProps(
  fields: readonly EmbeddedFormFieldDef[],
  draft: Record<string, string | boolean>,
  collectionTag: string,
): Record<string, PropValue> {
  const props: Record<string, PropValue> = {};
  if (collectionTag) props._collection = collectionTag;
  for (const f of fields) {
    const raw = draft[f.key];
    if (f.widget === "checkbox") {
      if (raw === true) props[f.key] = true;
      continue;
    }
    const str = String(raw ?? "").trim();
    if (!str) continue;
    if (f.widget === "number") {
      const n = Number(str);
      props[f.key] = Number.isFinite(n) ? n : str;
    } else {
      props[f.key] = str;
    }
  }
  return props;
}
