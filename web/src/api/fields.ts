import { todayIso } from "../dates";
import type { FormField, ModelForm, PropValue } from "./types";

// Field values: pill colors, flat DCF configs, collection-local fields, the DCF doc
// annotations (@relation, @colors, @multiselect, @default, @formula, @rollup) and dates.

export type NotionColor =
  | "gray"
  | "brown"
  | "orange"
  | "yellow"
  | "green"
  | "blue"
  | "purple"
  | "pink"
  | "red";

export const ALL_NOTION_COLORS: NotionColor[] = [
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
];

const NOTION_PALETTE_CYCLE: NotionColor[] = [
  "blue",
  "purple",
  "green",
  "orange",
  "pink",
  "yellow",
  "brown",
  "red",
];

// Notion-style semantic pill coloring for statuses, priorities & tags (respecting custom model option colors!).
export function notionColorForValue(
  raw: string,
  customColors?: Record<string, NotionColor>,
): NotionColor {
  const trimmed = raw.trim();
  if (customColors) {
    if (customColors[trimmed]) return customColors[trimmed];
    const lowerKey = trimmed.toLowerCase();
    for (const [k, c] of Object.entries(customColors)) {
      if (k.trim().toLowerCase() === lowerKey) return c;
    }
  }
  const s = trimmed.toLowerCase().replace(/[\s-]+/g, "_");
  if (!s) return "gray";
  if (
    s === "done" ||
    s === "complete" ||
    s === "completed" ||
    s === "shipped" ||
    s === "approved" ||
    s === "active" ||
    s === "success" ||
    s === "published" ||
    s === "low" ||
    s === "resolved"
  ) {
    return "green";
  }
  if (
    s === "in_progress" ||
    s === "doing" ||
    s === "working" ||
    s === "review" ||
    s === "in_review" ||
    s === "testing" ||
    s === "open" ||
    s === "next"
  ) {
    return "blue";
  }
  if (
    s === "todo" ||
    s === "to_do" ||
    s === "backlog" ||
    s === "draft" ||
    s === "pending" ||
    s === "planned" ||
    s === "not_started" ||
    s === "unassigned" ||
    s === "archived"
  ) {
    return "gray";
  }
  if (
    s === "medium" ||
    s === "waiting" ||
    s === "paused" ||
    s === "on_hold" ||
    s === "hold" ||
    s === "warning" ||
    s === "soon"
  ) {
    return "yellow";
  }
  if (
    s === "high" ||
    s === "urgent" ||
    s === "critical" ||
    s === "blocked" ||
    s === "bug" ||
    s === "error" ||
    s === "failed" ||
    s === "cancelled" ||
    s === "canceled" ||
    s === "overdue"
  ) {
    return "red";
  }
  if (s === "idea" || s === "design" || s === "research" || s === "epic" || s === "feature") {
    return "purple";
  }
  if (s === "personal" || s === "home" || s === "health") {
    return "pink";
  }
  if (s === "work" || s === "finance" || s === "ops") {
    return "orange";
  }
  let hash = 0;
  for (let i = 0; i < s.length; i++) {
    hash = (hash * 31 + s.charCodeAt(i)) | 0;
  }
  return NOTION_PALETTE_CYCLE[Math.abs(hash) % NOTION_PALETTE_CYCLE.length];
}

const FLAT_DCF_CACHE_MAX = 512;
const flatDcfCache = new Map<string, Record<string, string>>();

// Lossless flat key = value parser for block `config_dcf`.
export function parseFlatDcf(text: string): Record<string, string> {
  if (!text) return {};
  const hit = flatDcfCache.get(text);
  if (hit) return { ...hit };
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("//")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const rawVal = line.slice(eq + 1).trim();
    if (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) {
      let decoded = "";
      for (let i = 1; i < rawVal.length - 1; i++) {
        const ch = rawVal[i];
        if (ch === "\\" && i + 1 < rawVal.length - 1) {
          const next = rawVal[++i];
          if (next === "n") decoded += "\n";
          else if (next === "t") decoded += "\t";
          else decoded += next;
        } else {
          decoded += ch;
        }
      }
      out[key] = decoded;
    } else {
      out[key] = rawVal;
    }
  }
  if (flatDcfCache.size >= FLAT_DCF_CACHE_MAX) {
    const first = flatDcfCache.keys().next().value;
    if (first !== undefined) flatDcfCache.delete(first);
  }
  flatDcfCache.set(text, out);
  return { ...out };
}

/** A DCF string literal: quoted, with backslashes and quotes escaped. */
export function quoteDcfString(v: string): string {
  return `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function encodeFlatDcf(map: Record<string, string>): string {
  return Object.entries(map)
    .filter(([, v]) => v !== "")
    .map(([k, v]) => {
      const bare = /^[A-Za-z0-9_./-]+$/.test(v);
      if (bare) return `${k} = ${v}`;
      const escaped = v
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\n/g, "\\n");
      return `${k} = "${escaped}"`;
    })
    .join("\n");
}

export type CollectionFieldType =
  | "text"
  | "number"
  | "currency"
  | "rating"
  | "progress"
  | "select"
  | "multiselect"
  | "checkbox"
  | "date"
  | "url"
  | "email"
  | "relation";

export interface CollectionFieldSpec {
  name: string;
  type: CollectionFieldType;
  choices?: string[];
  choiceColors?: Record<string, NotionColor>;
  sourceCollectionId?: number;
  relationTarget?: string;
  twoWay?: boolean;
  reverseField?: string;
  reverseBlockId?: number;
  currencySymbol?: string;
  defaultValue?: string;
}

/** Page-level display/metadata props that are hidden from user property forms, search, hover cards, and exports. */
export const SYSTEM_PROP_KEYS = [
  "full_width",
  "icon",
  "cover",
  "description",
  "completed_dates",
  "source_format",
] as const;

/** Props hidden from Create/Template forms that a template still carries onto pages made from it. */
export const FORM_HIDDEN_PROP_KEYS = ["icon", "cover", "full_width", "source_format"] as const;

const SYSTEM_PROP_SET = new Set<string>(SYSTEM_PROP_KEYS);

export function isInternalPropKey(key: string): boolean {
  const k = key.trim();
  return !k || k.startsWith("_") || SYSTEM_PROP_SET.has(k);
}

export function parseCollectionFields(cfg: Record<string, string>): CollectionFieldSpec[] {
  if (!cfg.fields_json) return [];
  try {
    const parsed = JSON.parse(cfg.fields_json) as CollectionFieldSpec[];
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (f) => f && typeof f.name === "string" && f.name.trim().length > 0 && !isInternalPropKey(f.name),
      );
    }
  } catch {
    // ignore malformed json
  }
  return [];
}

export function collectionFieldToFormField(spec: CollectionFieldSpec): FormField {
  const cleanChoices = (spec.choices ?? []).map((c) => c.trim()).filter(Boolean);
  const defVal = (spec.defaultValue ?? "").trim();
  const colorEntries = Object.entries(spec.choiceColors ?? {}).filter(
    ([k, v]) => k.trim() && ALL_NOTION_COLORS.includes(v),
  );
  const colorsTag =
    colorEntries.length > 0
      ? `@colors(${colorEntries.map(([k, v]) => `${k.trim()}:${v}`).join(",")})`
      : "";
  const sourceTag =
    typeof spec.sourceCollectionId === "number" &&
    Number.isFinite(spec.sourceCollectionId) &&
    spec.sourceCollectionId > 0
      ? `@source(${Math.trunc(spec.sourceCollectionId)})`
      : "";
  switch (spec.type) {
    case "number":
      return {
        name: spec.name,
        dcf_type: "float",
        widget: "number",
        required: false,
        default: defVal,
        format: "",
        min: "",
        max: "",
        choices: [],
        doc: "",
      };
    case "currency": {
      const sym = (spec.currencySymbol || "$").trim() || "$";
      return {
        name: spec.name,
        dcf_type: "float",
        widget: "number",
        required: false,
        default: defVal,
        format: "currency",
        min: "",
        max: "",
        choices: [],
        doc: `@currency(${sym})`,
      };
    }
    case "rating":
      return {
        name: spec.name,
        dcf_type: "int",
        widget: "number",
        required: false,
        default: defVal,
        format: "rating",
        min: "0",
        max: "5",
        choices: [],
        doc: "@rating(5)",
      };
    case "progress":
      return {
        name: spec.name,
        dcf_type: "float",
        widget: "number",
        required: false,
        default: defVal,
        format: "progress",
        min: "0",
        max: "100",
        choices: [],
        doc: "@progress",
      };
    case "checkbox":
      return {
        name: spec.name,
        dcf_type: "bool",
        widget: "checkbox",
        required: false,
        default: defVal === "true" ? "true" : "false",
        format: "",
        min: "",
        max: "",
        choices: [],
        doc: "",
      };
    case "date":
      return {
        name: spec.name,
        dcf_type: "string",
        widget: "date",
        required: false,
        default: defVal,
        format: "date",
        min: "",
        max: "",
        choices: [],
        doc: "",
      };
    case "url":
      return {
        name: spec.name,
        dcf_type: "string",
        widget: "url",
        required: false,
        default: defVal,
        format: "url",
        min: "",
        max: "",
        choices: [],
        doc: "",
      };
    case "email":
      return {
        name: spec.name,
        dcf_type: "string",
        widget: "email",
        required: false,
        default: defVal,
        format: "email",
        min: "",
        max: "",
        choices: [],
        doc: "",
      };
    case "select":
      return {
        name: spec.name,
        dcf_type: "string",
        widget: "select",
        required: false,
        default: defVal,
        format: "",
        min: "",
        max: "",
        choices: cleanChoices,
        doc: [colorsTag, sourceTag].filter(Boolean).join(" "),
      };
    case "multiselect":
      return {
        name: spec.name,
        dcf_type: "list<string>",
        widget: "text",
        required: false,
        default: defVal,
        format: "",
        min: "",
        max: "",
        choices: cleanChoices,
        doc: [
          `@multiselect(${cleanChoices.join(",")})`,
          colorsTag,
          sourceTag,
        ]
          .filter(Boolean)
          .join(" "),
      };
    case "relation":
      return {
        name: spec.name,
        dcf_type: "int",
        widget: "number",
        required: false,
        default: defVal,
        format: "",
        min: "",
        max: "",
        choices: [],
        doc: `@relation(${spec.relationTarget || "any"})`,
      };
    default:
      return {
        name: spec.name,
        dcf_type: "string",
        widget: "text",
        required: false,
        default: defVal,
        format: "",
        min: "",
        max: "",
        choices: [],
        doc: "",
      };
  }
}

/** Parse a checkbox property value safely (never treating the string "false" as true). */
export function parseCheckboxValue(raw: unknown): boolean {
  if (raw === true) return true;
  if (typeof raw === "string") return raw.trim().toLowerCase() === "true";
  return false;
}

/** Coerce a form field value into a typed PropValue (or undefined when blank). */
export function coerceFieldValue(
  field: FormField,
  raw: string | boolean,
): PropValue | undefined {
  if (field.widget === "checkbox") return parseCheckboxValue(raw);
  const s = String(raw).trim();
  if (s === "") return undefined;
  if (field.widget === "number" || field.widget === "relation" || relationTargetOf(field)) {
    const n = Number(s);
    return Number.isNaN(n) ? s : n;
  }
  return s;
}

export function resolveDefaultProps(form?: ModelForm): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  if (!form) return out;
  const today = todayIso();

  for (const f of form.fields) {
    if (isComputedField(f)) continue;
    const raw = ((f.default ?? "").trim() || defaultAnnotationOf(f)).trim();
    if (!raw) continue;
    if (f.widget === "checkbox") {
      if (raw === "true") out[f.name] = true;
      continue;
    }
    if (isMultiSelectField(f)) {
      const vals = parseMultiValue(raw);
      if (vals.length > 0) out[f.name] = formatMultiValue(vals, f.dcf_type);
      continue;
    }
    if (relationTargetOf(f)) {
      const id = Number(raw);
      out[f.name] = !Number.isNaN(id) && id > 0 ? id : raw;
      continue;
    }
    if (f.widget === "number") {
      const num = Number(raw);
      if (!Number.isNaN(num)) out[f.name] = num;
      continue;
    }
    if (f.widget === "date") {
      out[f.name] = raw.toLowerCase() === "today" ? today : raw;
      continue;
    }
    out[f.name] = raw;
  }
  return out;
}

export function mergeCollectionForm(
  modelForm: ModelForm | undefined,
  localFields: CollectionFieldSpec[],
  fallbackName = "Collection",
): ModelForm | undefined {
  if (!modelForm && localFields.length === 0) return undefined;
  const outFields: FormField[] = [...(modelForm?.fields ?? [])];
  const byName = new Map(outFields.map((f, idx) => [f.name, idx]));
  for (const spec of localFields) {
    const converted = collectionFieldToFormField(spec);
    const existingIdx = byName.get(spec.name);
    if (existingIdx !== undefined) {
      // Allow local overrides only if not model-defined
      continue;
    }
    byName.set(spec.name, outFields.length);
    outFields.push(converted);
  }
  return {
    model: modelForm?.model ?? fallbackName,
    version: modelForm?.version ?? 1,
    fields: outFields,
  };
}

// --- Field annotations ---

export function relationTargetOf(field: FormField): string | null {
  if (field.relation_model && field.relation_model.trim()) {
    return field.relation_model.trim();
  }
  const m = (field.doc || "").match(/@relation\(([^)]+)\)/);
  return m ? m[1].trim() : null;
}

export function choiceColorsOf(field: FormField): Record<string, NotionColor> {
  const out: Record<string, NotionColor> = {};
  const m = (field.doc || "").match(/@colors\(([^)]+)\)/);
  if (!m) return out;
  for (const part of m[1].split(",")) {
    const colon = part.lastIndexOf(":");
    if (colon <= 0) continue;
    const key = part.slice(0, colon).trim();
    const col = part.slice(colon + 1).trim() as NotionColor;
    if (key && ALL_NOTION_COLORS.includes(col)) {
      out[key] = col;
    }
  }
  return out;
}

export function multiSelectChoicesOf(field: FormField): string[] {
  const m = (field.doc || "").match(/@multiselect\(([^)]*)\)/);
  if (!m) return [];
  return m[1]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function isMultiSelectField(field: FormField): boolean {
  return /@multiselect\(/.test(field.doc || "");
}

/** Collection block ID backing a dynamic Select / Multi-select field (`@source(123)`), or null. */
export function selectSourceCollectionIdOf(
  field?: Pick<FormField, "doc"> | Pick<CollectionFieldSpec, "sourceCollectionId"> | null,
): number | null {
  if (!field) return null;
  if ("sourceCollectionId" in field && typeof field.sourceCollectionId === "number") {
    return Number.isFinite(field.sourceCollectionId) && field.sourceCollectionId > 0
      ? Math.trunc(field.sourceCollectionId)
      : null;
  }
  if ("doc" in field && field.doc) {
    const m = field.doc.match(/@source\((\d+)\)/);
    if (m) {
      const id = Number(m[1]);
      if (Number.isFinite(id) && id > 0) return Math.trunc(id);
    }
  }
  return null;
}

export function isCurrencyField(field?: FormField): boolean {
  if (!field) return false;
  return field.format === "currency" || /@currency\(/.test(field.doc || "");
}

export function currencySymbolOf(field?: FormField): string {
  if (!field) return "$";
  const m = (field.doc || "").match(/@currency\(([^)]+)\)/);
  return (m?.[1] || "$").trim() || "$";
}

export function formatCurrencyValue(raw: PropValue | undefined, symbol = "$"): string {
  if (raw === undefined || raw === "" || typeof raw === "boolean") return "";
  const cleaned = String(raw).replace(/[$€£¥,\s]/g, "");
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return String(raw);
  const abs = Math.abs(num);
  const formatted = abs.toLocaleString(undefined, {
    minimumFractionDigits: Number.isInteger(abs) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-${symbol}${formatted}` : `${symbol}${formatted}`;
}

export function isRatingField(field?: FormField): boolean {
  if (!field) return false;
  return field.format === "rating" || /@rating\b/.test(field.doc || "");
}

export function ratingMaxOf(field?: FormField): number {
  if (!field) return 5;
  const m = (field.doc || "").match(/@rating\((\d+)\)/);
  const n = m ? Number(m[1]) : Number(field.max || 5);
  return Number.isFinite(n) && n >= 1 && n <= 10 ? Math.round(n) : 5;
}

export function parseRatingValue(raw: PropValue | undefined, max = 5): number {
  if (raw === undefined || raw === "" || typeof raw === "boolean") return 0;
  const num = Number(String(raw).trim());
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(max, Math.round(num)));
}

export function isProgressField(field?: FormField): boolean {
  if (!field) return false;
  return field.format === "progress" || /@progress\b/.test(field.doc || "");
}

export function parseProgressValue(raw: PropValue | undefined): number | null {
  if (raw === undefined || raw === "" || typeof raw === "boolean") return null;
  const cleaned = String(raw).trim().replace(/%$/, "");
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function parseMultiValue(raw: PropValue | undefined): string[] {
  if (raw === undefined || raw === "" || typeof raw === "boolean") return [];
  const s = String(raw).trim();
  if (!s) return [];
  if (s.startsWith("[") && s.endsWith("]")) {
    return s
      .slice(1, -1)
      .split(",")
      .map((x) => x.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
  }
  return s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

export function formatMultiValue(items: string[], dcfType?: string): string {
  const clean = items.map((s) => s.trim()).filter(Boolean);
  if (dcfType === "list") {
    return `[${clean.map((x) => `"${x.replace(/"/g, '\\"')}"`).join(", ")}]`;
  }
  return clean.join(", ");
}

export function defaultAnnotationOf(field: FormField): string {
  const m = (field.doc || "").match(/@default\(([^)]+)\)/);
  return m ? m[1].trim() : "";
}

export function cleanFieldDoc(field: FormField): string {
  let s = field.doc || "";
  s = stripBalancedAnnotation(s, "@formula");
  s = stripBalancedAnnotation(s, "@rollup");
  return s
    .replace(/@relation\([^)]+\)/g, "")
    .replace(/@colors\([^)]*\)/g, "")
    .replace(/@source\([^)]*\)/g, "")
    .replace(/@multiselect\([^)]*\)/g, "")
    .replace(/@currency\([^)]*\)/g, "")
    .replace(/@rating(?:\([^)]*\))?/g, "")
    .replace(/@progress\b/g, "")
    .replace(/@default\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// --- Computed Properties: Formulas & Rollups (DCF 0.6 doc annotations) ---

export type RollupAgg = "count" | "sum" | "avg" | "min" | "max" | "percent_done";

export interface RollupSpec {
  relation: string;
  agg: RollupAgg;
  prop?: string;
}

// Where `tag(` starts and where its matching `)` sits; quotes may hold parens.
function annotationSpan(doc: string, tag: string): { at: number; close: number } | null {
  const at = doc.indexOf(`${tag}(`);
  if (at < 0) return null;
  let depth = 0;
  let inQuote: string | null = null;
  for (let i = at + tag.length; i < doc.length; i++) {
    const ch = doc[i];
    if (inQuote) {
      if (ch === "\\" && i + 1 < doc.length) {
        i++;
        continue;
      }
      if (ch === inQuote) inQuote = null;
      continue;
    }
    if (ch === '"' || ch === "'") inQuote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return { at, close: i };
    }
  }
  return null;
}

function extractBalancedAnnotation(doc: string, tag: string): string | null {
  const span = annotationSpan(doc, tag);
  return span ? doc.slice(span.at + tag.length + 1, span.close).trim() : null;
}

function stripBalancedAnnotation(doc: string, tag: string): string {
  let out = doc;
  for (let span = annotationSpan(out, tag); span; span = annotationSpan(out, tag)) {
    out = out.slice(0, span.at) + out.slice(span.close + 1);
  }
  return out;
}

export function formulaExprOf(field: FormField): string | null {
  return extractBalancedAnnotation(field.doc || "", "@formula");
}

const VALID_ROLLUP_AGGS: RollupAgg[] = ["count", "sum", "avg", "min", "max", "percent_done"];

export function rollupSpecOf(field: FormField): RollupSpec | null {
  const raw = extractBalancedAnnotation(field.doc || "", "@rollup");
  if (raw === null) return null;
  let relation = "";
  let agg: RollupAgg = "count";
  let prop: string | undefined;
  for (const part of raw.split(",")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim().toLowerCase();
    const v = part.slice(eq + 1).trim();
    if (k === "relation") relation = v;
    else if (k === "agg" && VALID_ROLLUP_AGGS.includes(v as RollupAgg)) agg = v as RollupAgg;
    else if (k === "prop") prop = v;
  }
  return { relation, agg, prop };
}

export function isComputedField(field: FormField): boolean {
  return formulaExprOf(field) !== null || rollupSpecOf(field) !== null;
}

export interface DateRangeValue {
  start: string;
  end: string;
  startTime?: string;
  endTime?: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIME_RE = /^\d{2}:\d{2}$/;

/**
 * Parse a single ISO date ("2026-12-10"), date+time ("2026-12-10T09:00"),
 * or date/time range ("2026-12-10T09:00 -> 2026-12-14T17:30").
 */
export function parseDateRange(raw: unknown): DateRangeValue | null {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const rangeMatch = s.match(
    /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2})?)?(?:\s*(?:->|→|\.\.|\/)\s*(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2})?)?)?/,
  );
  if (!rangeMatch) return null;
  const start = rangeMatch[1];
  const startTime = rangeMatch[2] || "";
  const rawEnd = rangeMatch[3] || "";
  const rawEndTime = rangeMatch[4] || "";
  let end = "";
  let endTime = "";
  if (rawEnd) {
    if (rawEnd > start) {
      end = rawEnd;
      endTime = rawEndTime;
    } else if (rawEnd === start && rawEndTime && (!startTime || rawEndTime > startTime)) {
      end = rawEnd;
      endTime = rawEndTime;
    }
  }
  return {
    start,
    end,
    ...(startTime ? { startTime } : {}),
    ...(endTime ? { endTime } : {}),
  };
}

/** Serialize start + optional end date and optional HH:MM times back into a property string. */
export function formatDateRangeValue(
  start: string,
  end?: string,
  startTime?: string,
  endTime?: string,
): string {
  const s = (start || "").trim();
  if (!ISO_DATE_RE.test(s)) return "";
  const st = (startTime || "").trim();
  const validSt = ISO_TIME_RE.test(st) ? st : "";
  const startPart = validSt ? `${s}T${validSt}` : s;

  const e = (end || "").trim();
  const et = (endTime || "").trim();
  const validEt = ISO_TIME_RE.test(et) ? et : "";

  if (e && ISO_DATE_RE.test(e)) {
    if (e > s) {
      return `${startPart} -> ${validEt ? `${e}T${validEt}` : e}`;
    }
    if (e === s && validEt && (!validSt || validEt > validSt)) {
      return `${startPart} -> ${e}T${validEt}`;
    }
  } else if (!e && validEt && (!validSt || validEt > validSt)) {
    // Same-day end time without repeating an explicit end date
    return `${startPart} -> ${s}T${validEt}`;
  }
  return startPart;
}

/** Pretty display string for table cells, chips, and badges. */
export function formatDateRangeDisplay(raw: unknown): string {
  const parsed = parseDateRange(raw);
  if (!parsed) return raw !== undefined && raw !== null ? String(raw) : "";
  const startLabel = parsed.startTime ? `${parsed.start} ${parsed.startTime}` : parsed.start;
  if (!parsed.end) return startLabel;
  if (parsed.end === parsed.start && parsed.endTime) {
    return `${startLabel} → ${parsed.endTime}`;
  }
  const endLabel = parsed.endTime ? `${parsed.end} ${parsed.endTime}` : parsed.end;
  return `${startLabel} → ${endLabel}`;
}
