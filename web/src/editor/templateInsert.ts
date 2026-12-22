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
import { isoDate } from "../dates";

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

export type TemplatePromptKind = "text" | "choose" | "date";

export interface TemplatePromptDef {
  /** Normalized case-insensitive key for looking up answers. */
  key: string;
  label: string;
  kind: TemplatePromptKind;
  defaultValue: string;
  choices?: string[];
}

const TEMPLATE_PROMPT_RE = /\{\{\s*(prompt|choose|date)\s*:\s*([^}|]+?)(?:\|([^}]*))?\s*\}\}/gi;

/**
 * Extracts interactive template prompt tokens from a template's body and string
 * properties:
 * - `{{prompt:Client}}` or `{{prompt:Client|Acme}}`
 * - `{{choose:Priority|High,Medium,Low}}`
 * - `{{date:Due Date}}` or `{{date:Due Date|today}}`
 */
export function extractTemplatePrompts(
  tpl: Pick<PageTemplate, "body_md" | "props">,
  now = new Date(),
): TemplatePromptDef[] {
  const seen = new Map<string, TemplatePromptDef>();
  const today = isoDate(now);

  const scan = (src: string) => {
    if (!src || !src.includes("{{")) return;
    TEMPLATE_PROMPT_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TEMPLATE_PROMPT_RE.exec(src)) !== null) {
      const rawKind = m[1].toLowerCase();
      const label = m[2].trim();
      if (!label) continue;
      const key = label.toLowerCase();
      if (seen.has(key)) continue;
      const arg = (m[3] ?? "").trim();

      if (rawKind === "choose") {
        const choices = arg
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        seen.set(key, {
          key,
          label,
          kind: "choose",
          choices,
          defaultValue: choices[0] ?? "",
        });
      } else if (rawKind === "date") {
        seen.set(key, {
          key,
          label,
          kind: "date",
          defaultValue: !arg || arg.toLowerCase() === "today" ? today : arg,
        });
      } else {
        seen.set(key, {
          key,
          label,
          kind: "text",
          defaultValue: arg,
        });
      }
    }
  };

  scan(tpl.body_md || "");
  if (tpl.props) {
    for (const v of Object.values(tpl.props)) {
      if (typeof v === "string") scan(v);
    }
  }
  return Array.from(seen.values());
}

/**
 * Substitutes interactive `{{prompt:...}}`, `{{choose:...}}`, `{{date:...}}` tokens
 * plus built-in `{{date}}`, `{{today}}`, `{{title}}`, `{{weekday}}` placeholders.
 */
export function applyTemplatePromptValues(
  text: string,
  values: Record<string, string>,
  ctx?: { title?: string; now?: Date },
): string {
  if (!text || !text.includes("{{")) return text;
  const now = ctx?.now ?? new Date();
  const today = isoDate(now);
  const weekday = now.toLocaleDateString(undefined, { weekday: "long" });
  const title = ctx?.title ?? "";

  const replacedPrompts = text.replace(
    TEMPLATE_PROMPT_RE,
    (_full, rawKind: string, rawLabel: string, rawArg?: string) => {
      const key = rawLabel.trim().toLowerCase();
      const provided = values[key];
      if (provided !== undefined && provided !== "") return provided;
      const arg = (rawArg ?? "").trim();
      const kind = rawKind.toLowerCase();
      if (kind === "choose") {
        return arg.split(",").map((s) => s.trim()).filter(Boolean)[0] ?? "";
      }
      if (kind === "date") {
        return !arg || arg.toLowerCase() === "today" ? today : arg;
      }
      return arg;
    },
  );

  return replacedPrompts
    .replace(/\{\{\s*(?:date|today)\s*\}\}/gi, today)
    .replace(/\{\{\s*weekday\s*\}\}/gi, weekday)
    .replace(/\{\{\s*title\s*\}\}/gi, title);
}

/** Applies prompt values to every string property in a template merge patch. */
export function applyTemplatePromptsToProps(
  patch: Record<string, PropValue>,
  values: Record<string, string>,
  ctx?: { title?: string; now?: Date },
): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  for (const [k, v] of Object.entries(patch)) {
    out[k] = typeof v === "string" ? applyTemplatePromptValues(v, values, ctx) : v;
  }
  return out;
}
