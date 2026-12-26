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

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const OBSIDIAN_DATE_FORMAT_TOKEN_RE =
  /\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|hh|h|mm|ss|A|a/g;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Formats a Date using Obsidian / Moment-compatible tokens:
 * `YYYY`, `YY`, `MMMM`, `MMM`, `MM`, `M`, `DD`, `D`, `dddd`, `ddd`,
 * `HH`, `H`, `hh`, `h`, `mm`, `ss`, `A`, `a`, plus `[escaped literal]`.
 */
export function formatObsidianDate(date: Date, format: string): string {
  const year = date.getFullYear();
  const monthIdx = date.getMonth();
  const day = date.getDate();
  const weekdayIdx = date.getDay();
  const hours24 = date.getHours();
  const hours12 = hours24 % 12 || 12;
  const minutes = date.getMinutes();
  const seconds = date.getSeconds();
  const isPm = hours24 >= 12;

  return format.replace(OBSIDIAN_DATE_FORMAT_TOKEN_RE, (token, escaped?: string) => {
    if (escaped !== undefined) return escaped;
    switch (token) {
      case "YYYY":
        return String(year);
      case "YY":
        return String(year).slice(-2);
      case "MMMM":
        return MONTH_NAMES[monthIdx];
      case "MMM":
        return MONTH_SHORT[monthIdx];
      case "MM":
        return pad2(monthIdx + 1);
      case "M":
        return String(monthIdx + 1);
      case "DD":
        return pad2(day);
      case "D":
        return String(day);
      case "dddd":
        return WEEKDAY_NAMES[weekdayIdx];
      case "ddd":
        return WEEKDAY_SHORT[weekdayIdx];
      case "HH":
        return pad2(hours24);
      case "H":
        return String(hours24);
      case "hh":
        return pad2(hours12);
      case "h":
        return String(hours12);
      case "mm":
        return pad2(minutes);
      case "ss":
        return pad2(seconds);
      case "A":
        return isPm ? "PM" : "AM";
      case "a":
        return isPm ? "pm" : "am";
      default:
        return token;
    }
  });
}

/**
 * Returns true when the argument of `{{date:...}}` is an Obsidian date/time format
 * string (e.g. `YYYY-MM-DD`, `MMMM D, YYYY`, `ddd, MMM D`, `HH:mm`) rather than
 * an interactive Trackr prompt label (e.g. `Due Date` or `Due Date|today`).
 */
export function isObsidianDateFormat(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("|")) return false;
  let hasToken = false;
  const remainder = trimmed.replace(OBSIDIAN_DATE_FORMAT_TOKEN_RE, (_m, escaped?: string) => {
    if (escaped === undefined) hasToken = true;
    return "";
  });
  if (!hasToken) return false;
  // Only punctuation/whitespace and ISO-8601 `T`/`Z` separators may remain.
  return !/[A-Za-z]/.test(remainder.replace(/[TZ]/g, ""));
}

function shiftDays(base: Date, deltaDays: number): Date {
  const d = new Date(base.getTime());
  d.setDate(d.getDate() + deltaDays);
  return d;
}

const OBSIDIAN_BUILTINS_RE =
  /\{\{\s*(date|today|time|yesterday|tomorrow|weekday|title)(?:\s*:\s*([^}]+?))?\s*\}\}/gi;

/**
 * Expands Obsidian built-in template tokens without touching interactive prompts:
 * - `{{date}}`, `{{today}}`, `{{date:FORMAT}}`
 * - `{{time}}`, `{{time:FORMAT}}`
 * - `{{yesterday}}`, `{{yesterday:FORMAT}}`
 * - `{{tomorrow}}`, `{{tomorrow:FORMAT}}`
 * - `{{weekday}}`, `{{title}}`
 */
export function expandTemplateTokens(
  text: string,
  ctx?: { title?: string; now?: Date },
): string {
  if (!text || !text.includes("{{")) return text;
  const now = ctx?.now ?? new Date();
  const today = isoDate(now);
  const yesterday = shiftDays(now, -1);
  const tomorrow = shiftDays(now, 1);
  const weekday = now.toLocaleDateString(undefined, { weekday: "long" });
  const title = ctx?.title ?? "";

  return text.replace(OBSIDIAN_BUILTINS_RE, (full, rawName: string, rawFmt?: string) => {
    const name = rawName.toLowerCase();
    const fmt = rawFmt?.trim();

    if (name === "date" || name === "today") {
      if (!fmt) return today;
      if (!isObsidianDateFormat(fmt)) return full;
      return formatObsidianDate(now, fmt);
    }
    if (name === "time") {
      return formatObsidianDate(now, fmt || "HH:mm");
    }
    if (name === "yesterday") {
      return fmt ? formatObsidianDate(yesterday, fmt) : isoDate(yesterday);
    }
    if (name === "tomorrow") {
      return fmt ? formatObsidianDate(tomorrow, fmt) : isoDate(tomorrow);
    }
    if (name === "weekday") {
      return fmt ? full : weekday;
    }
    if (name === "title") {
      return fmt ? full : title;
    }
    return full;
  });
}

/**
 * Extracts interactive template prompt tokens from a template's body and string
 * properties:
 * - `{{prompt:Client}}` or `{{prompt:Client|Acme}}`
 * - `{{choose:Priority|High,Medium,Low}}`
 * - `{{date:Due Date}}` or `{{date:Due Date|today}}`
 *
 * Obsidian format tokens (`{{date:YYYY-MM-DD}}`, `{{time:HH:mm}}`,
 * `{{yesterday:FORMAT}}`, `{{tomorrow:FORMAT}}`) are NOT treated as prompts.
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
      const arg = (m[3] ?? "").trim();
      const hasPipe = m[3] !== undefined;

      // Never treat Obsidian `{{date:FORMAT}}` as an interactive date prompt.
      if (rawKind === "date" && !hasPipe && isObsidianDateFormat(label)) {
        continue;
      }

      const key = label.toLowerCase();
      if (seen.has(key)) continue;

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
 * Substitutes interactive `{{prompt:...}}`, `{{choose:...}}`, `{{date:Label|default}}` tokens
 * plus Obsidian built-in `{{date}}`, `{{date:FORMAT}}`, `{{today}}`, `{{time}}`, `{{time:FORMAT}}`,
 * `{{yesterday}}`, `{{yesterday:FORMAT}}`, `{{tomorrow}}`, `{{tomorrow:FORMAT}}`,
 * `{{title}}`, and `{{weekday}}` placeholders.
 */
export function applyTemplatePromptValues(
  text: string,
  values: Record<string, string>,
  ctx?: { title?: string; now?: Date },
): string {
  if (!text || !text.includes("{{")) return text;
  const now = ctx?.now ?? new Date();
  const today = isoDate(now);

  const replacedPrompts = text.replace(
    TEMPLATE_PROMPT_RE,
    (full, rawKind: string, rawLabel: string, rawArg?: string) => {
      const kind = rawKind.toLowerCase();
      const label = rawLabel.trim();
      const hasPipe = rawArg !== undefined;
      // Preserve Obsidian `{{date:FORMAT}}` for `expandTemplateTokens`.
      if (kind === "date" && !hasPipe && isObsidianDateFormat(label)) {
        return full;
      }
      const key = label.toLowerCase();
      const provided = values[key];
      if (provided !== undefined && provided !== "") return provided;
      const arg = (rawArg ?? "").trim();
      if (kind === "choose") {
        return arg.split(",").map((s) => s.trim()).filter(Boolean)[0] ?? "";
      }
      if (kind === "date") {
        return !arg || arg.toLowerCase() === "today" ? today : arg;
      }
      return arg;
    },
  );

  return expandTemplateTokens(replacedPrompts, { title: ctx?.title, now });
}

export const OPEN_INSERT_TEMPLATE_EVENT = "trackr:open-insert-template";

export interface OpenInsertTemplateDetail {
  template: PageTemplate;
  targetNode?: TrackrNode;
  handled: boolean;
}

const TEMPLATE_EMBED_MARKER_RE = /:::trackr-(?:embed|row)\b|::block\[\d+\]/;

/**
 * Prepares a template for direct insertion (e.g. from `/template` slash commands):
 * expands all Obsidian tokens and prompt defaults into `body_md`, clearing `nodeId`
 * when the template has no embedded blocks and token expansion changed the body so
 * CodeMirror inserts the resolved text directly instead of raw `{{...}}` placeholders.
 */
export function resolveTemplateForSlashInsert(
  tpl: PageTemplate,
  opts?: { title?: string; now?: Date; promptValues?: Record<string, string> },
): { template: PageTemplate; prompts: TemplatePromptDef[]; changed: boolean } {
  const now = opts?.now ?? new Date();
  const prompts = extractTemplatePrompts(tpl, now);
  const rawBody = tpl.body_md || "";
  const resolvedBody =
    prompts.length > 0 || opts?.promptValues
      ? applyTemplatePromptValues(rawBody, opts?.promptValues ?? {}, { title: opts?.title, now })
      : expandTemplateTokens(rawBody, { title: opts?.title, now });
  const changed = resolvedBody !== rawBody;
  const hasEmbedMarkers = TEMPLATE_EMBED_MARKER_RE.test(rawBody);

  let effective: PageTemplate = tpl;
  if (!tpl.nodeId) {
    effective = changed ? { ...tpl, body_md: resolvedBody } : tpl;
  } else if (changed && !hasEmbedMarkers) {
    effective = { ...tpl, nodeId: undefined, body_md: resolvedBody };
  }

  return { template: effective, prompts, changed };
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
