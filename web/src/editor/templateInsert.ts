// Pure helpers for inserting templates into an existing text page and
// optionally merging the template's properties into matching model/collection
// fields or ad-hoc page-local fields (without ever changing `node.models` or
// overwriting existing populated values).

import {
  FORM_HIDDEN_PROP_KEYS,
  isInternalPropKey,
  isTextTemplate,
  TEMPLATE_MARKER_PROPS,
  type PageTemplate,
  type PropValue,
  type TrackrNode,
} from "../api";

const SKIPPED_MERGE_KEYS = new Set<string>([
  ...TEMPLATE_MARKER_PROPS,
  ...FORM_HIDDEN_PROP_KEYS,
]);

export interface TemplateFieldEntry {
  key: string;
  value: PropValue;
}

export interface TemplateFieldMergePlan {
  /** True when the target page belongs to at least one Model or Collection schema. */
  hasSchema: boolean;
  /** Template fields that match a Model/Collection field and are currently blank on the target page. */
  matchingBlank: TemplateFieldEntry[];
  /** Template fields not in the target page's Model/Collection schema (merged as ad-hoc page properties). */
  adHocNew: TemplateFieldEntry[];
  /** Template fields whose key already has a non-empty value on the target page (never overwritten). */
  skippedExisting: TemplateFieldEntry[];
}

function isBlankPropValue(val: PropValue | undefined): boolean {
  if (val === undefined || val === null) return true;
  if (typeof val === "string") return val.trim().length === 0;
  if (Array.isArray(val)) return val.length === 0;
  return false;
}

/** Formats a template PropValue concisely for preview chips. */
export function formatTemplatePropValue(val: PropValue): string {
  if (Array.isArray(val)) return val.join(", ");
  if (typeof val === "boolean") return val ? "Yes" : "No";
  return String(val);
}

/**
 * Returns templates that can safely be inserted into `targetNode`:
 * 1. Row templates belonging to `targetNode`'s owning collection(s) (non-canvas/collection view)
 * 2. Vault text templates (`isTextTemplate && !builtin`)
 * 3. Built-in text templates (`isTextTemplate && builtin`)
 */
export function insertableTemplatesForNode(
  allTemplates: readonly PageTemplate[],
  targetNode: TrackrNode,
  owningCollectionIds: readonly number[],
): PageTemplate[] {
  const ownerSet = new Set(owningCollectionIds);
  const rowTpls: PageTemplate[] = [];
  const vaultTpls: PageTemplate[] = [];
  const builtinTpls: PageTemplate[] = [];

  for (const t of allTemplates) {
    if (t.nodeId === targetNode.id) continue;
    if ((t.view ?? "") === "canvas" || t.view === "collection") continue;
    if (t.collectionBlockId !== undefined) {
      if (ownerSet.has(t.collectionBlockId)) rowTpls.push(t);
      continue;
    }
    if (!isTextTemplate(t)) continue;
    if (t.builtin) builtinTpls.push(t);
    else vaultTpls.push(t);
  }

  return [...rowTpls, ...vaultTpls, ...builtinTpls];
}

/**
 * Computes which non-internal, non-layout fields from `tpl` can be merged onto
 * `targetNode`, partitioned into matching Model/Collection fields vs ad-hoc
 * page-local properties, while preserving any existing non-empty values.
 */
export function planTemplateFieldMerge(
  tpl: PageTemplate,
  targetNode: TrackrNode,
  schemaFieldNames: ReadonlySet<string>,
): TemplateFieldMergePlan {
  const hasSchema = schemaFieldNames.size > 0;
  const matchingBlank: TemplateFieldEntry[] = [];
  const adHocNew: TemplateFieldEntry[] = [];
  const skippedExisting: TemplateFieldEntry[] = [];

  const rawProps = tpl.props;
  if (!rawProps) {
    return { hasSchema, matchingBlank, adHocNew, skippedExisting };
  }

  for (const [key, value] of Object.entries(rawProps)) {
    if (!key || SKIPPED_MERGE_KEYS.has(key) || isInternalPropKey(key)) continue;
    if (isBlankPropValue(value)) continue;

    const existing = targetNode.props[key];
    if (!isBlankPropValue(existing)) {
      skippedExisting.push({ key, value });
      continue;
    }

    if (schemaFieldNames.has(key)) {
      matchingBlank.push({ key, value });
    } else {
      adHocNew.push({ key, value });
    }
  }

  return { hasSchema, matchingBlank, adHocNew, skippedExisting };
}

/** Builds the property patch to apply based on the user's merge choices. */
export function buildTemplatePropPatch(
  plan: TemplateFieldMergePlan,
  opts: { mergeMatching: boolean; mergeAdHoc: boolean },
): Record<string, PropValue> {
  const patch: Record<string, PropValue> = {};
  if (opts.mergeMatching) {
    for (const f of plan.matchingBlank) patch[f.key] = f.value;
  }
  if (opts.mergeAdHoc) {
    for (const f of plan.adHocNew) patch[f.key] = f.value;
  }
  return patch;
}
