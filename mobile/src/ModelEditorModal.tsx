import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  IconAlertCircle,
  IconArrowLeft,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCode,
  IconCopy,
  IconLayers,
  IconPlus,
  IconTrash,
} from "./Icons";
import { useTheme } from "./theme";
import { confirmDiscardChanges } from "./studioGuard";
import {
  formatModelDisplayName,
  isValidModelName,
  parseCsvStrings,
  type CollectionFieldType,
  type Model,
  type ModelForm,
  type TrackrNode,
} from "./types";

export interface ModelFieldRename {
  from: string;
  to: string;
}

export interface ModelEditorSavePayload {
  name: string;
  schema_dcf: string;
  scope_node_id: number | null;
  renames?: ModelFieldRename[];
}

export interface ModelEditorModalProps {
  visible: boolean;
  initial?: Model | null;
  initialName?: string;
  initialForm?: ModelForm | null;
  initialScopeNodeId?: number | null;
  existingModels?: Model[];
  allNodes?: TrackrNode[];
  onClose: () => void;
  onSave: (payload: ModelEditorSavePayload) => Promise<void> | void;
  onDelete?: (model: Model) => Promise<void> | void;
  /** Render inline inside an existing Modal (avoids iOS stacked-Modal freezes). */
  inline?: boolean;
  /** Optional hook to register an Android back handler when rendered inline. */
  onRegisterBackHandler?: (handler: (() => boolean) | null) => void;
}

export type ModelFieldType =
  | CollectionFieldType
  | "formula"
  | "rollup"
  | "datetime"
  | "duration"
  | "size"
  | "dcf";

export interface BuilderField {
  id: string;
  name: string;
  type: ModelFieldType;
  choicesCsv: string;
  relationTarget: string;
  currencySymbol: string;
  defaultValue: string;
  required: boolean;
  doc: string;
  formulaExpr?: string;
  rollupRelation?: string;
  rollupAgg?: "count" | "sum" | "avg" | "min" | "max" | "percent_done";
  rollupProp?: string;
  /** Preserves raw @colors(...) annotation if present in existing DCF. */
  colorsAnnotation?: string;
  /** Preserves raw @source(...) annotation if present in existing DCF. */
  sourceAnnotation?: string;
  /** Preserves original DCF primitive type (e.g. i64, u8, i32, f32) or raw type expression. */
  rawDcfType?: string;
  /** Preserves DCF field constraints (e.g. "min 0 max 100", 'pattern "^[A-Z]+$"'). */
  constraints?: string;
  /** Preserves custom rating scale N in @rating(N). */
  ratingMax?: number;
  /** True when parsed from a plain `[string]` tag list without `@multiselect(...)`. */
  plainTags?: boolean;
}

const FIELD_TYPES: { type: ModelFieldType; label: string; dcfHint: string }[] = [
  { type: "text", label: "Text", dcfHint: "string" },
  { type: "number", label: "Number", dcfHint: "f64" },
  { type: "currency", label: "Currency", dcfHint: "f64" },
  { type: "rating", label: "Rating", dcfHint: "i64" },
  { type: "progress", label: "Progress", dcfHint: "f64" },
  { type: "select", label: "Select", dcfHint: "a | b" },
  { type: "multiselect", label: "Multi-Select", dcfHint: "[string]" },
  { type: "checkbox", label: "Checkbox", dcfHint: "bool" },
  { type: "date", label: "Date", dcfHint: "format date" },
  { type: "datetime", label: "DateTime", dcfHint: "format rfc3339" },
  { type: "duration", label: "Duration", dcfHint: "duration" },
  { type: "size", label: "Size", dcfHint: "size" },
  { type: "url", label: "URL", dcfHint: "format url" },
  { type: "email", label: "Email", dcfHint: "format email" },
  { type: "relation", label: "Relation", dcfHint: "i64" },
  { type: "formula", label: "Formula", dcfHint: "@formula(...)" },
  { type: "rollup", label: "Rollup", dcfHint: "@rollup(...)" },
  { type: "dcf", label: "Structured Data (DCF)", dcfHint: "dcf" },
];

const MODEL_PRESETS: {
  id: string;
  label: string;
  defaultName: string;
  fields: Omit<BuilderField, "id">[];
}[] = [
  {
    id: "task",
    label: "Task",
    defaultName: "task",
    fields: [
      { name: "status", type: "select", choicesCsv: "todo, in_progress, done", relationTarget: "any", currencySymbol: "$", defaultValue: "todo", required: false, doc: "" },
      { name: "priority", type: "select", choicesCsv: "low, medium, high", relationTarget: "any", currencySymbol: "$", defaultValue: "medium", required: false, doc: "" },
      { name: "due", type: "date", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "", required: false, doc: "" },
      { name: "done", type: "checkbox", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "", required: false, doc: "" },
    ],
  },
  {
    id: "expense",
    label: "Expense",
    defaultName: "expense",
    fields: [
      { name: "date", type: "date", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "today", required: true, doc: "" },
      { name: "amount", type: "currency", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "", required: true, doc: "" },
      { name: "category", type: "select", choicesCsv: "software, travel, meals, office", relationTarget: "any", currencySymbol: "$", defaultValue: "", required: false, doc: "" },
      { name: "paid", type: "checkbox", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "", required: false, doc: "" },
    ],
  },
  {
    id: "contact",
    label: "Contact",
    defaultName: "contact",
    fields: [
      { name: "email", type: "email", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "", required: false, doc: "" },
      { name: "website", type: "url", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "", required: false, doc: "" },
      { name: "stage", type: "select", choicesCsv: "lead, active, customer", relationTarget: "any", currencySymbol: "$", defaultValue: "lead", required: false, doc: "" },
      { name: "tags", type: "multiselect", choicesCsv: "vip, partner, vendor", relationTarget: "any", currencySymbol: "$", defaultValue: "", required: false, doc: "" },
    ],
  },
  {
    id: "project",
    label: "Project",
    defaultName: "project",
    fields: [
      { name: "status", type: "select", choicesCsv: "planned, active, paused, done", relationTarget: "any", currencySymbol: "$", defaultValue: "planned", required: false, doc: "" },
      { name: "progress", type: "progress", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "0", required: false, doc: "" },
      { name: "budget", type: "currency", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "", required: false, doc: "" },
      { name: "rating", type: "rating", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "", required: false, doc: "" },
    ],
  },
  {
    id: "habit",
    label: "Habit",
    defaultName: "habit",
    fields: [
      { name: "cadence", type: "select", choicesCsv: "daily, weekdays, weekly", relationTarget: "any", currencySymbol: "$", defaultValue: "daily", required: false, doc: "" },
      { name: "target", type: "number", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "1", required: false, doc: "" },
      { name: "category", type: "select", choicesCsv: "health, focus, learning, mind", relationTarget: "any", currencySymbol: "$", defaultValue: "health", required: false, doc: "" },
      { name: "active", type: "checkbox", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "true", required: false, doc: "" },
    ],
  },
  {
    id: "bug",
    label: "Bug",
    defaultName: "bug",
    fields: [
      { name: "status", type: "select", choicesCsv: "triage, open, in_progress, fixed, wontfix", relationTarget: "any", currencySymbol: "$", defaultValue: "triage", required: false, doc: "" },
      { name: "severity", type: "select", choicesCsv: "low, medium, high, critical", relationTarget: "any", currencySymbol: "$", defaultValue: "medium", required: false, doc: "" },
      { name: "area", type: "text", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "", required: false, doc: "" },
      { name: "reported", type: "date", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "today", required: false, doc: "" },
    ],
  },
  {
    id: "work_entry",
    label: "Work Entry",
    defaultName: "work_entry",
    fields: [
      { name: "date", type: "date", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "today", required: true, doc: "" },
      { name: "hours", type: "number", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "1", required: true, doc: "" },
      { name: "rate", type: "currency", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "", required: false, doc: "" },
      { name: "billable", type: "checkbox", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "true", required: false, doc: "" },
      { name: "total", type: "formula", choicesCsv: "", relationTarget: "any", currencySymbol: "$", defaultValue: "", required: false, doc: "", formulaExpr: "hours * rate" },
    ],
  },
  {
    id: "blank",
    label: "Blank",
    defaultName: "item",
    fields: [],
  },
];

let fieldSeq = 0;
function nextFieldId(): string {
  fieldSeq += 1;
  return `mf_${Date.now().toString(36)}_${fieldSeq}`;
}

function quoteDcfString(v: string): string {
  return `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function unquoteDcfString(v: string): string {
  const s = v.trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    let out = "";
    for (let i = 1; i < s.length - 1; i++) {
      if (s[i] === "\\" && i + 1 < s.length - 1) {
        const next = s[++i];
        if (next === "n") out += "\n";
        else if (next === "t") out += "\t";
        else out += next;
      } else {
        out += s[i];
      }
    }
    return out;
  }
  return s;
}

function splitDcfListLiteral(raw: string): string[] {
  const trimmed = raw.trim();
  const inner =
    trimmed.startsWith("[") && trimmed.endsWith("]")
      ? trimmed.slice(1, -1)
      : trimmed;
  const items: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '"' && inner[i - 1] !== "\\") {
      inQuotes = !inQuotes;
      cur += ch;
    } else if (ch === "," && !inQuotes) {
      const cleaned = unquoteDcfString(cur.trim());
      if (cleaned) items.push(cleaned);
      cur = "";
    } else {
      cur += ch;
    }
  }
  const last = unquoteDcfString(cur.trim());
  if (last) items.push(last);
  return items;
}

function splitUnionChoices(rawType: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < rawType.length; i++) {
    const ch = rawType[i];
    if (ch === '"' && rawType[i - 1] !== "\\") {
      inQuotes = !inQuotes;
      cur += ch;
    } else if (ch === "|" && !inQuotes) {
      const cleaned = unquoteDcfString(cur.trim());
      if (cleaned) parts.push(cleaned);
      cur = "";
    } else {
      cur += ch;
    }
  }
  const last = unquoteDcfString(cur.trim());
  if (last) parts.push(last);
  return parts;
}

const DCF_INT_TYPES = new Set(["i8", "i16", "i32", "i64", "u8", "u16", "u32", "u64"]);
const DCF_FLOAT_TYPES = new Set(["f32", "f64"]);
const DCF_NUMERIC_TYPES = new Set([...DCF_INT_TYPES, ...DCF_FLOAT_TYPES]);
const MANAGED_DCF_FORMATS = new Set(["date", "rfc3339", "url", "email"]);

function isComputedModelFieldType(type: ModelFieldType): boolean {
  return type === "formula" || type === "rollup";
}

function formatDcfDefault(
  type: ModelFieldType,
  val: string,
  validChoices?: string[],
): string {
  const v = val.trim();
  if (!v || isComputedModelFieldType(type)) return "";
  if (type === "checkbox") return v.toLowerCase() === "true" || v === "1" ? "true" : "";
  if (type === "number" || type === "currency" || type === "progress") {
    return /^-?\d+(\.\d+)?$/.test(v) ? v : "";
  }
  if (type === "rating") {
    return /^-?\d+$/.test(v) ? v : "";
  }
  if (type === "relation") {
    return /^\d+$/.test(v) ? v : "";
  }
  if (type === "date") {
    if (v.toLowerCase() === "today") return "";
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? quoteDcfString(v) : "";
  }
  if (type === "datetime" || type === "url" || type === "email") {
    return quoteDcfString(v);
  }
  if (type === "duration" || type === "size") {
    return v;
  }
  if (type === "multiselect") {
    const items = parseCsvStrings(v).filter(
      (x) => !validChoices || validChoices.length === 0 || validChoices.includes(x),
    );
    if (items.length === 0) return "";
    return `[${items.map(quoteDcfString).join(", ")}]`;
  }
  if (type === "select") {
    if (validChoices && validChoices.length > 0 && !validChoices.includes(v)) {
      return "";
    }
    return /^[A-Za-z0-9_.-]+$/.test(v) ? v : quoteDcfString(v);
  }
  return /^[A-Za-z0-9_.-]+$/.test(v) ? v : quoteDcfString(v);
}

/** Scans a single DCF literal token from the start of `s`, returning the literal and the remainder. */
function scanDcfLiteralPrefix(s: string): { literal: string; rest: string } {
  const trimmed = s.trim();
  if (!trimmed) return { literal: "", rest: "" };
  if (trimmed[0] === '"') {
    let i = 1;
    while (i < trimmed.length) {
      if (trimmed[i] === "\\" && i + 1 < trimmed.length) {
        i += 2;
        continue;
      }
      if (trimmed[i] === '"') {
        i += 1;
        break;
      }
      i += 1;
    }
    return { literal: trimmed.slice(0, i), rest: trimmed.slice(i).trim() };
  }
  if (trimmed[0] === "[") {
    let depth = 0;
    let inQuotes = false;
    let i = 0;
    for (; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (inQuotes) {
        if (ch === "\\" && i + 1 < trimmed.length) {
          i++;
          continue;
        }
        if (ch === '"') inQuotes = false;
        continue;
      }
      if (ch === '"') inQuotes = true;
      else if (ch === "[") depth++;
      else if (ch === "]") {
        depth--;
        if (depth === 0) {
          i++;
          break;
        }
      }
    }
    return { literal: trimmed.slice(0, i), rest: trimmed.slice(i).trim() };
  }
  const sp = trimmed.search(/\s/);
  if (sp < 0) return { literal: trimmed, rest: "" };
  return { literal: trimmed.slice(0, sp), rest: trimmed.slice(sp).trim() };
}

/** Returns true if `s` has a top-level `|` outside quotes and brackets. */
function hasTopLevelPipe(s: string): boolean {
  let inQuotes = false;
  let bracketDepth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === "\\" && i + 1 < s.length) {
        i++;
        continue;
      }
      if (ch === '"') inQuotes = false;
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === "[") bracketDepth++;
    else if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    else if (bracketDepth === 0 && ch === "|") return true;
  }
  return false;
}

/** Extracts `format <fmt>` outside quoted strings from a DCF constraint clause. */
function extractFormatFromConstraints(raw: string): { format: string; constraints: string } {
  if (!raw.trim()) return { format: "", constraints: "" };
  // Tokenize preserving quoted strings so `pattern "...format..."` is untouched.
  const tokens: string[] = [];
  let i = 0;
  while (i < raw.length) {
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (i >= raw.length) break;
    if (raw[i] === '"') {
      const start = i;
      i++;
      while (i < raw.length) {
        if (raw[i] === "\\" && i + 1 < raw.length) {
          i += 2;
          continue;
        }
        if (raw[i] === '"') {
          i++;
          break;
        }
        i++;
      }
      tokens.push(raw.slice(start, i));
    } else {
      const start = i;
      while (i < raw.length && !/\s/.test(raw[i])) i++;
      tokens.push(raw.slice(start, i));
    }
  }
  let format = "";
  const kept: string[] = [];
  for (let ti = 0; ti < tokens.length; ti++) {
    if (
      tokens[ti] === "format" &&
      ti + 1 < tokens.length &&
      /^[A-Za-z0-9_-]+$/.test(tokens[ti + 1])
    ) {
      const candidate = tokens[ti + 1].toLowerCase();
      if (!format && MANAGED_DCF_FORMATS.has(candidate)) {
        format = candidate;
        ti++;
        continue;
      }
    }
    kept.push(tokens[ti]);
  }
  return { format, constraints: kept.join(" ").trim() };
}

/** Splits the RHS of a DCF field declaration (`type [= default] [constraints...]`). */
function splitDcfFieldRest(rest: string): {
  rawType: string;
  rawDefault: string;
  format: string;
  constraints: string;
} {
  let beforeEq = rest.trim();
  let rawDefault = "";
  let afterDefConstraints = "";

  // Find top-level `=` outside quotes and brackets.
  let inQuotes = false;
  let bracketDepth = 0;
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];
    if (inQuotes) {
      if (ch === "\\" && i + 1 < rest.length) {
        i++;
        continue;
      }
      if (ch === '"') inQuotes = false;
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === "[") bracketDepth++;
    else if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    else if (bracketDepth === 0 && ch === "=") {
      beforeEq = rest.slice(0, i).trim();
      const scanned = scanDcfLiteralPrefix(rest.slice(i + 1));
      rawDefault = scanned.literal;
      afterDefConstraints = scanned.rest;
      break;
    }
  }

  let rawType = beforeEq;
  let beforeDefConstraints = "";
  if (!hasTopLevelPipe(beforeEq)) {
    const scannedType = scanDcfLiteralPrefix(beforeEq);
    rawType = scannedType.literal;
    beforeDefConstraints = scannedType.rest;
  }

  const combinedConstraints = [beforeDefConstraints, afterDefConstraints]
    .filter(Boolean)
    .join(" ")
    .trim();
  const { format, constraints } = extractFormatFromConstraints(combinedConstraints);
  return { rawType, rawDefault, format, constraints };
}

/** Extracts a balanced `@tag(...)` span (respecting nested parens and quoted strings). */
function extractBalancedTag(doc: string, tag: string): { expr: string; without: string } | null {
  const marker = `${tag}(`;
  const start = doc.indexOf(marker);
  if (start < 0) return null;
  let depth = 1;
  let inQuote: string | null = null;
  let idx = start + marker.length;
  for (; idx < doc.length; idx++) {
    const c = doc[idx];
    if (inQuote) {
      if (c === "\\" && idx + 1 < doc.length) {
        idx++;
        continue;
      }
      if (c === inQuote) inQuote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      inQuote = c;
    } else if (c === "(") {
      depth++;
    } else if (c === ")") {
      depth--;
      if (depth === 0) break;
    }
  }
  if (depth !== 0) return null;
  return {
    expr: doc.slice(start + marker.length, idx).trim(),
    without: doc.slice(0, start) + doc.slice(idx + 1),
  };
}

interface ParsedFieldAnnotations {
  formulaExpr: string | null;
  rollupSpec: { relation: string; agg: NonNullable<BuilderField["rollupAgg"]>; prop: string } | null;
  relationTarget: string | null;
  multiselectChoices: string[] | null;
  currencySymbol: string | null;
  colorsAnnotation?: string;
  sourceAnnotation?: string;
  defaultAnnotation: string | null;
  hasRating: boolean;
  ratingMax?: number;
  hasProgress: boolean;
  cleanedDoc: string;
}

const VALID_ROLLUP_AGGS = new Set<NonNullable<BuilderField["rollupAgg"]>>([
  "count",
  "sum",
  "avg",
  "min",
  "max",
  "percent_done",
]);

function parseFieldAnnotations(fullDoc: string): ParsedFieldAnnotations {
  const formulaParsed = extractBalancedTag(fullDoc, "@formula");
  const afterFormula = formulaParsed ? formulaParsed.without : fullDoc;
  const rollupParsed = extractBalancedTag(afterFormula, "@rollup");
  const docWithoutBalanced = rollupParsed ? rollupParsed.without : afterFormula;

  let rollupSpec: ParsedFieldAnnotations["rollupSpec"] = null;
  if (rollupParsed) {
    let relation = "";
    let agg: NonNullable<BuilderField["rollupAgg"]> = "count";
    let prop = "";
    for (const part of rollupParsed.expr.split(",")) {
      const eq = part.indexOf("=");
      if (eq <= 0) continue;
      const k = part.slice(0, eq).trim().toLowerCase();
      const v = part.slice(eq + 1).trim();
      if (k === "relation") relation = v;
      else if (k === "agg" && VALID_ROLLUP_AGGS.has(v as NonNullable<BuilderField["rollupAgg"]>)) {
        agg = v as NonNullable<BuilderField["rollupAgg"]>;
      } else if (k === "prop") prop = v;
    }
    rollupSpec = { relation, agg, prop };
  }

  const relMatch = docWithoutBalanced.match(/@relation\(([^)]*)\)/);
  const multiMatch = docWithoutBalanced.match(/@multiselect\(([^)]*)\)/);
  const curMatch = docWithoutBalanced.match(/@currency\(([^)]*)\)/);
  const colorsMatch = docWithoutBalanced.match(/@colors\([^)]*\)/);
  const sourceMatch = docWithoutBalanced.match(/@source\([^)]*\)/);
  const defAnnotMatch = docWithoutBalanced.match(/@default\(([^)]*)\)/);
  const ratingMatch = docWithoutBalanced.match(/@rating(?:\(([^)]*)\))?(?=\s|$)/);
  const hasProgress = /@progress(?=\s|$)/.test(docWithoutBalanced);

  let ratingMax: number | undefined;
  if (ratingMatch && ratingMatch[1] !== undefined) {
    const parsedMax = Number(ratingMatch[1].trim());
    if (Number.isFinite(parsedMax) && parsedMax >= 1) {
      ratingMax = Math.round(parsedMax);
    }
  }

  const cleanedDoc = docWithoutBalanced
    .replace(/@relation\([^)]*\)/g, "")
    .replace(/@multiselect\([^)]*\)/g, "")
    .replace(/@currency\([^)]*\)/g, "")
    .replace(/@colors\([^)]*\)/g, "")
    .replace(/@source\([^)]*\)/g, "")
    .replace(/@default\([^)]*\)/g, "")
    .replace(/@rating(?:\([^)]*\))?/g, "")
    .replace(/@progress(?=\s|$)/g, "")
    .replace(/\s+/g, " ")
    .trim();

  return {
    formulaExpr: formulaParsed ? formulaParsed.expr : null,
    rollupSpec,
    relationTarget: relMatch ? relMatch[1].trim() || "any" : null,
    multiselectChoices: multiMatch ? parseCsvStrings(multiMatch[1]) : null,
    currencySymbol: curMatch ? curMatch[1].trim() || "$" : null,
    colorsAnnotation: colorsMatch ? colorsMatch[0] : undefined,
    sourceAnnotation: sourceMatch ? sourceMatch[0] : undefined,
    defaultAnnotation: defAnnotMatch ? defAnnotMatch[1].trim() : null,
    hasRating: Boolean(ratingMatch),
    ratingMax,
    hasProgress,
    cleanedDoc,
  };
}

export function buildModelDcfSchema(extendModel: string, fields: BuilderField[]): string {
  const lines: string[] = [];
  if (extendModel.trim()) {
    lines.push(`extend ${extendModel.trim()}`);
  }
  for (const f of fields) {
    const cleanName = f.name.trim().replace(/[^A-Za-z0-9_]/g, "_");
    if (!cleanName) continue;

    const isComputed = isComputedModelFieldType(f.type);
    const opts =
      f.type === "select" || f.type === "multiselect"
        ? parseCsvStrings(f.choicesCsv)
        : [];

    const annotations: string[] = [];
    if (f.type === "formula") {
      annotations.push(`@formula(${(f.formulaExpr || "").trim() || "title"})`);
    }
    if (f.type === "rollup") {
      const agg = f.rollupAgg || "count";
      const rParts = [`relation=${(f.rollupRelation || "").trim() || "project"}`, `agg=${agg}`];
      if (agg !== "count" && f.rollupProp?.trim()) rParts.push(`prop=${f.rollupProp.trim()}`);
      annotations.push(`@rollup(${rParts.join(", ")})`);
    }
    if (f.type === "relation") {
      annotations.push(`@relation(${f.relationTarget.trim() || "any"})`);
    }
    if (f.type === "multiselect" && opts.length > 0) {
      annotations.push(`@multiselect(${opts.join(",")})`);
    }
    if (f.type === "currency") {
      annotations.push(`@currency(${(f.currencySymbol || "$").trim() || "$"})`);
    }
    if (f.type === "rating") {
      annotations.push(f.ratingMax ? `@rating(${f.ratingMax})` : "@rating");
    }
    if (f.type === "progress") {
      annotations.push("@progress");
    }
    if ((f.type === "select" || f.type === "multiselect") && f.colorsAnnotation) {
      annotations.push(f.colorsAnnotation);
    }
    if ((f.type === "select" || f.type === "multiselect") && f.sourceAnnotation) {
      annotations.push(f.sourceAnnotation);
    }
    if (f.type === "date" && f.defaultValue.trim().toLowerCase() === "today") {
      annotations.push("@default(today)");
    }
    if (f.doc.trim()) {
      annotations.push(f.doc.trim());
    }
    if (annotations.length > 0) {
      lines.push(`/// ${annotations.join(" ")}`);
    }

    let baseType = "string";
    let formatSuffix = "";
    switch (f.type) {
      case "select": {
        const formatted = opts.map((o) =>
          /^[A-Za-z0-9_.-]+$/.test(o) ? o : quoteDcfString(o),
        );
        baseType = formatted.length > 0 ? formatted.join(" | ") : "string";
        break;
      }
      case "multiselect":
        baseType = "[string]";
        break;
      case "relation":
        baseType = f.rawDcfType && DCF_INT_TYPES.has(f.rawDcfType) ? f.rawDcfType : "i64";
        break;
      case "date":
        baseType = "string";
        formatSuffix = " format date";
        break;
      case "datetime":
        baseType = "string";
        formatSuffix = " format rfc3339";
        break;
      case "duration":
        baseType = "duration";
        break;
      case "size":
        baseType = "size";
        break;
      case "dcf":
        baseType = f.rawDcfType?.trim() || "dcf";
        break;
      case "formula":
      case "rollup":
        baseType = "string";
        break;
      case "url":
        baseType = "string";
        formatSuffix = " format url";
        break;
      case "email":
        baseType = "string";
        formatSuffix = " format email";
        break;
      case "number":
        baseType = f.rawDcfType && DCF_NUMERIC_TYPES.has(f.rawDcfType) ? f.rawDcfType : "f64";
        break;
      case "currency":
      case "progress":
        baseType = f.rawDcfType && DCF_NUMERIC_TYPES.has(f.rawDcfType) ? f.rawDcfType : "f64";
        break;
      case "rating":
        baseType = f.rawDcfType && DCF_NUMERIC_TYPES.has(f.rawDcfType) ? f.rawDcfType : "i64";
        break;
      case "checkbox":
        baseType = "bool";
        break;
      default:
        baseType = f.rawDcfType?.trim() || "string";
    }

    const def = isComputed ? "" : formatDcfDefault(f.type, f.defaultValue, opts);
    const optMark = isComputed || (!f.required && !def) ? "?" : "";
    const defPart = def ? ` = ${def}` : "";
    const constraintPart = !isComputed && f.constraints?.trim() ? ` ${f.constraints.trim()}` : "";
    lines.push(`${cleanName}${optMark}: ${baseType}${defPart}${formatSuffix}${constraintPart}`);
  }
  return lines.join("\n");
}

function isRawTypeUnion(rawType: string): boolean {
  // Detect DCF type unions like `string min 1 | i64` vs select enums like `todo | in_progress | done`.
  const branches = splitUnionChoices(rawType);
  if (branches.length < 2) return false;
  return branches.some((b) =>
    /^(?:string|bool|duration|size|dcf|i8|i16|i32|i64|u8|u16|u32|u64|f32|f64|\[.+\])(?:\s+(?:min|max|format|pattern)\b|$)/.test(
      b.trim(),
    ),
  );
}

export function parseModelDcfSchema(dcf: string): {
  extendBase: string;
  fields: BuilderField[];
} {
  let extendBase = "";
  const fields: BuilderField[] = [];
  let pendingDocLines: string[] = [];

  for (const rawLine of (dcf || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const ext = line.match(/^extend\s+([A-Za-z0-9_./-]+)$/);
    if (ext) {
      extendBase = ext[1];
      pendingDocLines = [];
      continue;
    }
    if (line.startsWith("///")) {
      pendingDocLines.push(line.replace(/^\/\/\/\s?/, "").trim());
      continue;
    }
    if (line.startsWith("//") || line.startsWith("#")) {
      continue;
    }

    // Parse field line: name[?]: type [= default] [format fmt] [constraints...]
    const fm = line.match(/^([A-Za-z_][A-Za-z0-9_]*)(\?)?\s*:\s*(.+)$/);
    if (!fm) {
      pendingDocLines = [];
      continue;
    }
    const name = fm[1];
    const isOptionalMark = Boolean(fm[2]);
    const { rawType, rawDefault, format, constraints } = splitDcfFieldRest(fm[3].trim());

    const fullDoc = pendingDocLines.join(" ").trim();
    pendingDocLines = [];

    const ann = parseFieldAnnotations(fullDoc);

    let type: ModelFieldType = "text";
    let choicesCsv = "";
    let relationTarget = "any";
    let currencySymbol = "$";
    let formulaExpr = "";
    let rollupRelation = "";
    let rollupAgg: BuilderField["rollupAgg"] = "count";
    let rollupProp = "";
    let rawDcfType: string | undefined;
    let plainTags: boolean | undefined;

    if (ann.formulaExpr !== null) {
      type = "formula";
      formulaExpr = ann.formulaExpr;
    } else if (ann.rollupSpec !== null) {
      type = "rollup";
      rollupRelation = ann.rollupSpec.relation;
      rollupAgg = ann.rollupSpec.agg;
      rollupProp = ann.rollupSpec.prop;
    } else if (ann.relationTarget !== null) {
      type = "relation";
      relationTarget = ann.relationTarget;
      if (DCF_INT_TYPES.has(rawType)) rawDcfType = rawType;
    } else if (ann.multiselectChoices !== null) {
      type = "multiselect";
      choicesCsv = ann.multiselectChoices.join(", ");
    } else if (hasTopLevelPipe(rawType)) {
      if (isRawTypeUnion(rawType)) {
        type = "dcf";
        rawDcfType = rawType;
      } else {
        type = "select";
        choicesCsv = splitUnionChoices(rawType).join(", ");
      }
    } else if (rawType === "[string]") {
      type = "multiselect";
      plainTags = true;
    } else if (rawType === "bool") {
      type = "checkbox";
    } else if (rawType === "duration") {
      type = "duration";
    } else if (rawType === "size") {
      type = "size";
    } else if (rawType === "dcf") {
      type = "dcf";
    } else if (format === "rfc3339") {
      type = "datetime";
    } else if (format === "date") {
      type = "date";
    } else if (format === "url") {
      type = "url";
    } else if (format === "email") {
      type = "email";
    } else if (ann.currencySymbol !== null) {
      type = "currency";
      currencySymbol = ann.currencySymbol;
      if (DCF_NUMERIC_TYPES.has(rawType)) rawDcfType = rawType;
    } else if (ann.hasRating) {
      type = "rating";
      if (DCF_NUMERIC_TYPES.has(rawType)) rawDcfType = rawType;
    } else if (ann.hasProgress) {
      type = "progress";
      if (DCF_NUMERIC_TYPES.has(rawType)) rawDcfType = rawType;
    } else if (DCF_NUMERIC_TYPES.has(rawType)) {
      type = "number";
      rawDcfType = rawType;
    } else if (rawType === "string") {
      type = "text";
    } else {
      type = "text";
      if (rawType) rawDcfType = rawType;
    }

    let defaultValue = "";
    if (rawDefault && !isComputedModelFieldType(type)) {
      if (type === "multiselect") {
        defaultValue = splitDcfListLiteral(rawDefault).join(", ");
      } else {
        defaultValue = unquoteDcfString(rawDefault);
      }
    } else if (type === "date" && ann.defaultAnnotation) {
      defaultValue = ann.defaultAnnotation;
    }

    fields.push({
      id: nextFieldId(),
      name,
      type,
      choicesCsv,
      relationTarget,
      currencySymbol,
      formulaExpr: formulaExpr || undefined,
      rollupRelation: rollupRelation || undefined,
      rollupAgg: type === "rollup" ? rollupAgg : undefined,
      rollupProp: rollupProp || undefined,
      defaultValue,
      required: isComputedModelFieldType(type) ? false : !isOptionalMark && !rawDefault,
      doc: ann.cleanedDoc,
      colorsAnnotation: ann.colorsAnnotation,
      sourceAnnotation: ann.sourceAnnotation,
      rawDcfType,
      constraints: constraints || undefined,
      ratingMax: ann.ratingMax,
      plainTags,
    });
  }

  return { extendBase, fields };
}

export function formFieldsToBuilder(form: ModelForm): BuilderField[] {
  return form.fields.map((f) => {
    const ann = parseFieldAnnotations(f.doc || "");
    const fmt = (f.format || "").toLowerCase();
    const rawDcf = (f.dcf_type || "").trim();
    const normalizedNumType =
      DCF_NUMERIC_TYPES.has(rawDcf)
        ? rawDcf
        : rawDcf === "int"
          ? "i64"
          : rawDcf === "float"
            ? "f64"
            : undefined;

    let type: ModelFieldType = "text";
    let choicesCsv = (f.choices ?? []).join(", ");
    let relationTarget = f.relation_model || ann.relationTarget || "any";
    let currencySymbol = ann.currencySymbol || "$";
    let rawDcfType: string | undefined;
    let plainTags: boolean | undefined;

    if (ann.formulaExpr !== null) {
      type = "formula";
    } else if (ann.rollupSpec !== null) {
      type = "rollup";
    } else if (f.relation_model || ann.relationTarget !== null || f.widget === "relation") {
      type = "relation";
      if (normalizedNumType && DCF_INT_TYPES.has(normalizedNumType)) rawDcfType = normalizedNumType;
    } else if (ann.multiselectChoices !== null) {
      type = "multiselect";
      choicesCsv = ann.multiselectChoices.join(", ");
    } else if (f.widget === "select") {
      type = "select";
    } else if (f.widget === "tags") {
      type = "multiselect";
      plainTags = true;
    } else if (f.widget === "checkbox") {
      type = "checkbox";
    } else if (f.widget === "datetime" || fmt === "rfc3339") {
      type = "datetime";
    } else if (f.widget === "date" || fmt === "date") {
      type = "date";
    } else if (f.widget === "duration") {
      type = "duration";
    } else if (f.widget === "size") {
      type = "size";
    } else if (f.widget === "dcf") {
      type = "dcf";
    } else if (f.widget === "url" || fmt === "url") {
      type = "url";
    } else if (f.widget === "email" || fmt === "email") {
      type = "email";
    } else if (ann.currencySymbol !== null || fmt === "currency") {
      type = "currency";
      if (normalizedNumType) rawDcfType = normalizedNumType;
    } else if (ann.hasRating || fmt === "rating") {
      type = "rating";
      if (normalizedNumType) rawDcfType = normalizedNumType;
    } else if (ann.hasProgress || fmt === "progress") {
      type = "progress";
      if (normalizedNumType) rawDcfType = normalizedNumType;
    } else if (f.widget === "number") {
      type = "number";
      rawDcfType = normalizedNumType;
    }

    const constraintParts: string[] = [];
    if (f.min && f.min.trim()) constraintParts.push(`min ${f.min.trim()}`);
    if (f.max && f.max.trim()) constraintParts.push(`max ${f.max.trim()}`);

    let defaultValue = f.default || "";
    if (!defaultValue && type === "date" && ann.defaultAnnotation) {
      defaultValue = ann.defaultAnnotation;
    } else if (type === "multiselect" && defaultValue) {
      defaultValue = splitDcfListLiteral(defaultValue).join(", ");
    }

    const isComp = isComputedModelFieldType(type);
    return {
      id: nextFieldId(),
      name: f.name,
      type,
      choicesCsv,
      relationTarget,
      currencySymbol,
      formulaExpr: ann.formulaExpr ?? undefined,
      rollupRelation: ann.rollupSpec?.relation || undefined,
      rollupAgg: type === "rollup" ? (ann.rollupSpec?.agg ?? "count") : undefined,
      rollupProp: ann.rollupSpec?.prop || undefined,
      defaultValue: isComp ? "" : defaultValue,
      required: isComp ? false : Boolean(f.required),
      doc: ann.cleanedDoc,
      colorsAnnotation: ann.colorsAnnotation,
      sourceAnnotation: ann.sourceAnnotation,
      rawDcfType,
      constraints: constraintParts.length > 0 ? constraintParts.join(" ") : undefined,
      ratingMax: ann.ratingMax,
      plainTags,
    };
  });
}

function inferFieldTypeFromName(rawName: string): ModelFieldType {
  const n = rawName.trim().toLowerCase();
  if (!n) return "text";
  if (/^(due|date|start_date|end_date|deadline|birthday|scheduled)/.test(n) || /_date$/.test(n)) {
    return "date";
  }
  if (/^(price|amount|cost|total|budget|salary|revenue|fee|rate)/.test(n)) {
    return "currency";
  }
  if (/^(rating|stars|score)/.test(n)) return "rating";
  if (/^(progress|completion|percent)/.test(n)) return "progress";
  if (/^(hours|qty|quantity|count|points|age|weight)/.test(n)) return "number";
  if (/^(status|priority|stage|category|type|severity|kind|state)/.test(n)) return "select";
  if (/^(tags|labels|categories)/.test(n)) return "multiselect";
  if (/^(done|paid|active|completed|archived|verified|published|is_|has_)/.test(n)) return "checkbox";
  if (/^(email|mail)/.test(n)) return "email";
  if (/^(url|link|website|href)/.test(n)) return "url";
  return "text";
}

export function ModelEditorModal({
  visible,
  initial,
  initialName,
  initialForm,
  initialScopeNodeId,
  existingModels = [],
  allNodes = [],
  onClose,
  onSave,
  onDelete,
  inline = false,
  onRegisterBackHandler,
}: ModelEditorModalProps) {
  const { theme } = useTheme();
  const [tab, setTab] = useState<"visual" | "dcf">("visual");
  const [name, setName] = useState("");
  const [extendBase, setExtendBase] = useState("");
  const [fields, setFields] = useState<BuilderField[]>([]);
  const [rawDcf, setRawDcf] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [quickName, setQuickName] = useState("");
  const [quickType, setQuickType] = useState<ModelFieldType>("text");
  const [quickTypePinned, setQuickTypePinned] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedSnapshot, setSavedSnapshot] = useState("");
  const [copiedNotice, setCopiedNotice] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initKeyRef = useRef<string>("");
  const originalFieldNameByIdRef = useRef<Map<string, string>>(new Map());
  const initialRef = useRef(initial);
  initialRef.current = initial;
  const initialFormRef = useRef(initialForm);
  initialFormRef.current = initialForm;
  const isDirtyRef = useRef(false);
  const savingRef = useRef(false);
  savingRef.current = saving;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const currentSnapshot = useMemo(() => {
    if (!visible) return "";
    const effectiveDcf = tab === "dcf" ? rawDcf : buildModelDcfSchema(extendBase, fields);
    const emptyFieldCount =
      tab === "visual" ? fields.filter((f) => !f.name.trim()).length : 0;
    return JSON.stringify({
      name: name.trim(),
      extendBase,
      dcf: effectiveDcf,
      emptyFieldCount,
      quickName: quickName.trim(),
    });
  }, [visible, tab, rawDcf, extendBase, fields, name, quickName]);
  const isDirty = Boolean(savedSnapshot) && currentSnapshot !== savedSnapshot;
  isDirtyRef.current = isDirty;

  const handleAttemptClose = () => {
    confirmDiscardChanges(
      isDirtyRef.current && !savingRef.current,
      () => onCloseRef.current(),
      "this model",
    );
  };

  useEffect(
    () => () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!inline || !visible || !onRegisterBackHandler) return;
    onRegisterBackHandler(() => {
      if (isDirtyRef.current && !savingRef.current) {
        confirmDiscardChanges(true, () => onCloseRef.current(), "this model");
        return true;
      }
      return false;
    });
    return () => onRegisterBackHandler(null);
  }, [inline, visible, onRegisterBackHandler]);

  useEffect(() => {
    if (!visible) {
      initKeyRef.current = "";
      setSavedSnapshot("");
      return;
    }
    const nextKey = initial?.id !== undefined ? `edit:${initial.id}` : `new:${initialName ?? ""}`;
    if (initKeyRef.current === nextKey) return;
    initKeyRef.current = nextKey;

    const curInitial = initialRef.current;
    const curForm = initialFormRef.current;

    const initModelName = curInitial?.name ?? initialName ?? "";
    setTab("visual");
    setError("");
    setSaving(false);
    setExpandedId(null);
    setQuickName("");
    setQuickType("text");
    setQuickTypePinned(false);
    setName(initModelName);
    const origMap = new Map<string, string>();
    let initExtendBase = "";
    let initFields: BuilderField[] = [];
    if (curInitial?.schema_dcf) {
      const parsed = parseModelDcfSchema(curInitial.schema_dcf);
      const loadedFields =
        parsed.fields.length > 0 || !curForm || curForm.fields.length === 0
          ? parsed.fields
          : formFieldsToBuilder(curForm);
      initExtendBase = parsed.extendBase;
      initFields = loadedFields;
      setExtendBase(parsed.extendBase);
      setFields(loadedFields);
      for (const f of loadedFields) {
        if (f.name.trim()) origMap.set(f.id, f.name.trim());
      }
      setRawDcf(curInitial.schema_dcf);
    } else if (curForm && curForm.fields.length > 0) {
      const flds = formFieldsToBuilder(curForm);
      initExtendBase = "";
      initFields = flds;
      setExtendBase("");
      setFields(flds);
      for (const f of flds) {
        if (f.name.trim()) origMap.set(f.id, f.name.trim());
      }
      setRawDcf(buildModelDcfSchema("", flds));
    } else {
      setExtendBase("");
      setFields([]);
      setRawDcf("");
    }
    originalFieldNameByIdRef.current = origMap;
    setSavedSnapshot(
      JSON.stringify({
        name: initModelName.trim(),
        extendBase: initExtendBase,
        dcf: buildModelDcfSchema(initExtendBase, initFields),
        emptyFieldCount: initFields.filter((f) => !f.name.trim()).length,
        quickName: "",
      }),
    );
  }, [visible, initial?.id, initialName]);

  const otherModels = useMemo(
    () => existingModels.filter((m) => m.name !== name.trim()),
    [existingModels, name],
  );

  const switchTab = (next: "visual" | "dcf") => {
    if (next === tab) return;
    if (next === "dcf") {
      setRawDcf(buildModelDcfSchema(extendBase, fields));
    } else {
      const parsed = parseModelDcfSchema(rawDcf);
      setExtendBase(parsed.extendBase);
      setFields(parsed.fields);
    }
    setTab(next);
  };

  const applyPreset = (presetId: string) => {
    const preset = MODEL_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    void Haptics.selectionAsync();
    if (!name.trim()) setName(preset.defaultName);
    const nextFields = preset.fields.map((f) => ({ ...f, id: nextFieldId() }));
    setFields(nextFields);
    setRawDcf(buildModelDcfSchema(extendBase, nextFields));
    setExpandedId(null);
  };

  const handleQuickAdd = () => {
    const clean = quickName.trim();
    if (!clean) return;
    void Haptics.selectionAsync();
    const defaultChoices =
      quickType === "select" && clean.toLowerCase() === "status"
        ? "todo, in_progress, done"
        : quickType === "select" && clean.toLowerCase() === "priority"
          ? "low, medium, high"
          : "";
    const created: BuilderField = {
      id: nextFieldId(),
      name: clean,
      type: quickType,
      choicesCsv: defaultChoices,
      relationTarget: "any",
      currencySymbol: "$",
      defaultValue: "",
      required: false,
      doc: "",
    };
    const next = [...fields, created];
    setFields(next);
    setQuickName("");
    setQuickType("text");
    setQuickTypePinned(false);
    if (
      created.type === "select" ||
      created.type === "multiselect" ||
      created.type === "relation" ||
      created.type === "currency"
    ) {
      setExpandedId(created.id);
    }
  };

  const updateField = (id: string, patch: Partial<BuilderField>) => {
    setFields((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  };

  const moveField = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= fields.length) return;
    void Haptics.selectionAsync();
    setFields((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const removeField = (id: string) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setFields((prev) => prev.filter((f) => f.id !== id));
    if (expandedId === id) setExpandedId(null);
  };

  const handleSave = async () => {
    const cleanName = name.trim();
    if (!cleanName) {
      setError("Give the model a name (e.g. task, work/task, contact).");
      return;
    }
    if (!isValidModelName(cleanName)) {
      setError('Use plain names like "task" or namespaced names like "work/task".');
      return;
    }
    let nextFields = fields;
    let addedQuickField = false;
    if (tab === "visual" && quickName.trim()) {
      const pending: BuilderField = {
        id: nextFieldId(),
        name: quickName.trim(),
        type: quickType,
        choicesCsv: "",
        relationTarget: "any",
        currencySymbol: "$",
        defaultValue: "",
        required: false,
        doc: "",
      };
      nextFields = [...fields, pending];
      addedQuickField = true;
    }
    if (tab === "visual") {
      const seenFields = new Set<string>();
      const duplicates: string[] = [];
      for (const f of nextFields) {
        const cleanField = f.name.trim().replace(/[^A-Za-z0-9_]/g, "_");
        if (!cleanField) continue;
        const key = cleanField.toLowerCase();
        if (seenFields.has(key)) {
          if (!duplicates.includes(cleanField)) duplicates.push(cleanField);
        } else {
          seenFields.add(key);
        }
      }
      if (duplicates.length > 0) {
        setError(
          `Duplicate field name${duplicates.length > 1 ? "s" : ""}: ${duplicates.join(", ")}. Rename or remove duplicate fields before saving.`,
        );
        return;
      }
    }
    if (addedQuickField) {
      setFields(nextFields);
      setQuickName("");
    }
    const renames: ModelFieldRename[] = [];
    if (initial && tab === "visual") {
      for (const f of nextFields) {
        const orig = originalFieldNameByIdRef.current.get(f.id);
        const next = f.name.trim().replace(/[^A-Za-z0-9_]/g, "_");
        if (orig && next && orig !== next) {
          renames.push({ from: orig, to: next });
        }
      }
    }
    const finalDcf = tab === "visual" ? buildModelDcfSchema(extendBase, nextFields) : rawDcf;
    setError("");
    setSaving(true);
    try {
      await onSave({
        name: cleanName,
        schema_dcf: finalDcf,
        scope_node_id: null,
        ...(renames.length > 0 ? { renames } : {}),
      });
      setSavedSnapshot(currentSnapshot);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = () => {
    if (!initial || !onDelete) return;
    Alert.alert(
      `Delete "${initial.name}"?`,
      "Existing pages keep their properties, but this schema definition will be removed.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void (async () => {
              setSaving(true);
              try {
                await onDelete(initial);
                onClose();
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              } finally {
                setSaving(false);
              }
            })();
          },
        },
      ],
    );
  };

  const handleCopyDcf = async () => {
    const text = tab === "visual" ? buildModelDcfSchema(extendBase, fields) : rawDcf;
    await Clipboard.setStringAsync(text);
    setCopiedNotice(true);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => {
      copiedTimerRef.current = null;
      setCopiedNotice(false);
    }, 1600);
  };

  if (inline && !visible) return null;

  const content = (
      <SafeAreaView style={[styles.root, { backgroundColor: theme.bg }]} edges={["top", "bottom", "left", "right"]}>
        {/* Header */}
        <View style={[styles.header, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
          <Pressable
            onPress={handleAttemptClose}
            style={styles.headerBtn}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Close Model Editor"
          >
            <IconArrowLeft size={20} color={theme.textSoft} />
          </Pressable>
          <View style={styles.headerTitleWrap}>
            <Text style={[styles.headerTitle, { color: theme.text }]} numberOfLines={1}>
              {initial ? `Edit ${initial.name}` : "New Model"}
            </Text>
            {name.trim() ? (
              <Text style={[styles.headerSub, { color: theme.textMuted }]} numberOfLines={1}>
                {name.trim()}.dcf
              </Text>
            ) : null}
          </View>
          {initial && onDelete ? (
            <Pressable onPress={handleDelete} disabled={saving} style={styles.headerBtn} hitSlop={8}>
              <IconTrash size={17} color={theme.err} />
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => void handleSave()}
            disabled={saving}
            style={[styles.saveBtn, { backgroundColor: theme.accent, opacity: saving ? 0.6 : 1 }]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={theme.accentText} />
            ) : (
              <>
                <IconCheck size={14} color={theme.accentText} />
                <Text style={[styles.saveBtnTxt, { color: theme.accentText }]}>Save</Text>
              </>
            )}
          </Pressable>
        </View>

        {/* Segmented Mode Tabs */}
        <View style={[styles.tabBar, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
          <View style={[styles.segmented, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
            <Pressable
              style={[styles.segBtn, tab === "visual" && { backgroundColor: theme.accent }]}
              onPress={() => switchTab("visual")}
            >
              <IconLayers size={14} color={tab === "visual" ? theme.accentText : theme.textSoft} />
              <Text style={[styles.segTxt, { color: tab === "visual" ? theme.accentText : theme.textSoft }]}>
                Visual Builder
              </Text>
            </Pressable>
            <Pressable
              style={[styles.segBtn, tab === "dcf" && { backgroundColor: theme.accent }]}
              onPress={() => switchTab("dcf")}
            >
              <IconCode size={14} color={tab === "dcf" ? theme.accentText : theme.textSoft} />
              <Text style={[styles.segTxt, { color: tab === "dcf" ? theme.accentText : theme.textSoft }]}>
                Schema Code (DCF)
              </Text>
            </Pressable>
          </View>
        </View>

        {error ? (
          <View style={[styles.errorBar, { backgroundColor: theme.errBg, borderBottomColor: theme.err }]}>
            <IconAlertCircle size={15} color={theme.err} />
            <Text style={[styles.errorTxt, { color: theme.err }]}>{error}</Text>
          </View>
        ) : null}

        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* Identity Card */}
            <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
              <Text style={[styles.label, { color: theme.textMuted }]}>MODEL NAME</Text>
              <TextInput
                keyboardAppearance={theme.mode}
                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                value={name}
                onChangeText={setName}
                placeholder="e.g. task, work/task, personal/task"
                placeholderTextColor={theme.textDim}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Text style={{ fontSize: 11.5, color: theme.textMuted, marginTop: 6 }}>
                Workspace-global schema. Use a / prefix (like work/task) to keep multiple models with the same short name.
              </Text>

              {/* Extends parent model */}
              {tab === "visual" && otherModels.length > 0 ? (
                <>
                  <Text style={[styles.label, { color: theme.textMuted, marginTop: 10 }]}>
                    EXTENDS (OPTIONAL)
                  </Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillRow}>
                    <Pressable
                      style={[
                        styles.choicePill,
                        {
                          backgroundColor: !extendBase ? theme.accentBg : theme.bgInput,
                          borderColor: !extendBase ? theme.accent : theme.border,
                        },
                      ]}
                      onPress={() => setExtendBase("")}
                    >
                      <Text style={[styles.choicePillTxt, { color: !extendBase ? theme.accent : theme.textSoft }]}>
                        None
                      </Text>
                    </Pressable>
                    {otherModels.map((m) => (
                      <Pressable
                        key={m.id}
                        style={[
                          styles.choicePill,
                          {
                            backgroundColor: extendBase === m.name ? theme.accentBg : theme.bgInput,
                            borderColor: extendBase === m.name ? theme.accent : theme.border,
                          },
                        ]}
                        onPress={() => setExtendBase(m.name)}
                      >
                        <Text
                          style={[
                            styles.choicePillTxt,
                            { color: extendBase === m.name ? theme.accent : theme.textSoft },
                          ]}
                        >
                          {formatModelDisplayName(m.name)}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </>
              ) : null}
            </View>

            {/* ================= VISUAL BUILDER TAB ================= */}
            {tab === "visual" ? (
              <>
                {/* Starter Presets for New Models */}
                {!initial ? (
                  <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                    <Text style={[styles.label, { color: theme.textMuted }]}>STARTER TEMPLATES</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillRow}>
                      {MODEL_PRESETS.map((p) => (
                        <Pressable
                          key={p.id}
                          style={[styles.choicePill, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                          onPress={() => applyPreset(p.id)}
                        >
                          <Text style={[styles.choicePillTxt, { color: theme.text }]}>{p.label}</Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  </View>
                ) : null}

                {/* Quick Add Field Bar */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                  <Text style={[styles.label, { color: theme.textMuted }]}>ADD FIELD</Text>
                  <View style={styles.quickAddRow}>
                    <TextInput
                      keyboardAppearance={theme.mode}
                      style={[
                        styles.input,
                        { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                      ]}
                      value={quickName}
                      onChangeText={(txt) => {
                        setQuickName(txt);
                        if (!quickTypePinned) setQuickType(inferFieldTypeFromName(txt));
                      }}
                      placeholder="Field name (e.g. status, due, amount)"
                      placeholderTextColor={theme.textDim}
                      autoCapitalize="none"
                      autoCorrect={false}
                      onSubmitEditing={handleQuickAdd}
                    />
                    <Pressable
                      onPress={handleQuickAdd}
                      disabled={!quickName.trim()}
                      style={[
                        styles.addFieldBtn,
                        { backgroundColor: quickName.trim() ? theme.accent : theme.bgElevated },
                      ]}
                    >
                      <IconPlus size={16} color={quickName.trim() ? theme.accentText : theme.textMuted} />
                      <Text
                        style={[
                          styles.addFieldBtnTxt,
                          { color: quickName.trim() ? theme.accentText : theme.textMuted },
                        ]}
                      >
                        Add
                      </Text>
                    </Pressable>
                  </View>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={[styles.pillRow, { marginTop: 8 }]}
                  >
                    {FIELD_TYPES.map((ft) => {
                      const active = quickType === ft.type;
                      return (
                        <Pressable
                          key={ft.type}
                          style={[
                            styles.typeChip,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accent : theme.border,
                            },
                          ]}
                          onPress={() => {
                            setQuickType(ft.type);
                            setQuickTypePinned(true);
                          }}
                        >
                          <Text style={[styles.typeChipTxt, { color: active ? theme.accent : theme.textSoft }]}>
                            {ft.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>

                {/* Field List */}
                <View style={styles.sectionHeader}>
                  <Text style={[styles.label, { color: theme.textMuted }]}>
                    FIELDS ({fields.length})
                  </Text>
                </View>

                {fields.length === 0 ? (
                  <View style={[styles.emptyCard, { borderColor: theme.border }]}>
                    <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                      No fields yet. Add one above or pick a starter template.
                    </Text>
                  </View>
                ) : (
                  fields.map((field, idx) => {
                    const isOpen = expandedId === field.id;
                    const typeMeta = FIELD_TYPES.find((t) => t.type === field.type) ?? FIELD_TYPES[0];
                    return (
                      <View
                        key={field.id}
                        style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}
                      >
                        {/* Field Row Summary */}
                        <View style={styles.fieldRowTop}>
                          <Pressable
                            style={styles.fieldToggleMain}
                            onPress={() => setExpandedId(isOpen ? null : field.id)}
                          >
                            {isOpen ? (
                              <IconChevronDown size={15} color={theme.textMuted} />
                            ) : (
                              <IconChevronRight size={15} color={theme.textMuted} />
                            )}
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <View style={styles.fieldTitleLine}>
                                <Text style={[styles.fieldNameTxt, { color: theme.text }]} numberOfLines={1}>
                                  {field.name || "(unnamed)"}
                                </Text>
                                {field.required && !isComputedModelFieldType(field.type) ? (
                                  <View style={[styles.reqBadge, { backgroundColor: theme.warnBg, borderColor: theme.warn }]}>
                                    <Text style={[styles.reqBadgeTxt, { color: theme.warn }]}>Required</Text>
                                  </View>
                                ) : null}
                              </View>
                              <Text style={[styles.hintTxt, { color: theme.textMuted }]} numberOfLines={1}>
                                {typeMeta.label} ({field.rawDcfType || typeMeta.dcfHint})
                                {field.constraints ? ` · ${field.constraints}` : ""}
                                {field.defaultValue ? ` · default ${field.defaultValue}` : ""}
                                {field.type === "relation" ? ` · -> ${field.relationTarget || "any"}` : ""}
                              </Text>
                            </View>
                          </Pressable>

                          <View style={styles.reorderGroup}>
                            <Pressable
                              disabled={idx === 0}
                              onPress={() => moveField(idx, -1)}
                              style={[styles.smallIconBtn, { borderColor: theme.border, opacity: idx === 0 ? 0.35 : 1 }]}
                            >
                              <Text style={[styles.smallBtnTxt, { color: theme.textSoft }]}>Up</Text>
                            </Pressable>
                            <Pressable
                              disabled={idx === fields.length - 1}
                              onPress={() => moveField(idx, 1)}
                              style={[
                                styles.smallIconBtn,
                                { borderColor: theme.border, opacity: idx === fields.length - 1 ? 0.35 : 1 },
                              ]}
                            >
                              <Text style={[styles.smallBtnTxt, { color: theme.textSoft }]}>Dn</Text>
                            </Pressable>
                            <Pressable
                              onPress={() => removeField(field.id)}
                              style={[styles.smallIconBtn, { borderColor: theme.border }]}
                              hitSlop={4}
                            >
                              <IconTrash size={13} color={theme.err} />
                            </Pressable>
                          </View>
                        </View>

                        {/* Expanded Field Editor */}
                        {isOpen ? (
                          <View style={[styles.expandedBox, { borderTopColor: theme.border }]}>
                            <Text style={[styles.label, { color: theme.textMuted }]}>FIELD NAME</Text>
                            <TextInput
                              keyboardAppearance={theme.mode}
                              style={[
                                styles.input,
                                { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                              ]}
                              value={field.name}
                              onChangeText={(v) => updateField(field.id, { name: v })}
                              placeholder="field_name"
                              placeholderTextColor={theme.textDim}
                              autoCapitalize="none"
                              autoCorrect={false}
                            />

                            <Text style={[styles.label, { color: theme.textMuted, marginTop: 10 }]}>TYPE</Text>
                            <View style={styles.typeGrid}>
                              {FIELD_TYPES.map((ft) => {
                                const active = field.type === ft.type;
                                return (
                                  <Pressable
                                    key={ft.type}
                                    style={[
                                      styles.typeChip,
                                      {
                                        backgroundColor: active ? theme.accentBg : theme.bgInput,
                                        borderColor: active ? theme.accent : theme.border,
                                      },
                                    ]}
                                    onPress={() => {
                                      if (ft.type === field.type) return;
                                      const isComp = isComputedModelFieldType(ft.type);
                                      updateField(field.id, {
                                        type: ft.type,
                                        rawDcfType: undefined,
                                        constraints: undefined,
                                        ratingMax: undefined,
                                        plainTags: undefined,
                                        ...(isComp ? { required: false, defaultValue: "" } : {}),
                                      });
                                    }}
                                  >
                                    <Text style={[styles.typeChipTxt, { color: active ? theme.accent : theme.textSoft }]}>
                                      {ft.label}
                                    </Text>
                                  </Pressable>
                                );
                              })}
                            </View>

                            {/* Formula expression */}
                            {field.type === "formula" ? (
                              <>
                                <Text style={[styles.label, { color: theme.textMuted, marginTop: 10 }]}>
                                  FORMULA EXPRESSION
                                </Text>
                                <TextInput
                                  keyboardAppearance={theme.mode}
                                  style={[
                                    styles.input,
                                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                  ]}
                                  value={field.formulaExpr ?? ""}
                                  onChangeText={(v) => updateField(field.id, { formulaExpr: v })}
                                  placeholder="e.g. hours * rate or days_until(due)"
                                  placeholderTextColor={theme.textDim}
                                  autoCapitalize="none"
                                  autoCorrect={false}
                                />
                              </>
                            ) : null}

                            {/* Rollup configuration */}
                            {field.type === "rollup" ? (
                              <>
                                <Text style={[styles.label, { color: theme.textMuted, marginTop: 10 }]}>
                                  ROLLUP RELATION FIELD
                                </Text>
                                <TextInput
                                  keyboardAppearance={theme.mode}
                                  style={[
                                    styles.input,
                                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                  ]}
                                  value={field.rollupRelation ?? ""}
                                  onChangeText={(v) => updateField(field.id, { rollupRelation: v })}
                                  placeholder="e.g. project"
                                  placeholderTextColor={theme.textDim}
                                  autoCapitalize="none"
                                />
                                <Text style={[styles.label, { color: theme.textMuted, marginTop: 8 }]}>
                                  AGGREGATION
                                </Text>
                                <View style={styles.typeGrid}>
                                  {(["count", "sum", "avg", "min", "max", "percent_done"] as const).map((agg) => {
                                    const active = (field.rollupAgg || "count") === agg;
                                    return (
                                      <Pressable
                                        key={agg}
                                        style={[
                                          styles.typeChip,
                                          {
                                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                                            borderColor: active ? theme.accent : theme.border,
                                          },
                                        ]}
                                        onPress={() => updateField(field.id, { rollupAgg: agg })}
                                      >
                                        <Text style={[styles.typeChipTxt, { color: active ? theme.accent : theme.textSoft }]}>
                                          {agg}
                                        </Text>
                                      </Pressable>
                                    );
                                  })}
                                </View>
                                {(field.rollupAgg || "count") !== "count" && (
                                  <>
                                    <Text style={[styles.label, { color: theme.textMuted, marginTop: 8 }]}>
                                      TARGET PROPERTY
                                    </Text>
                                    <TextInput
                                      keyboardAppearance={theme.mode}
                                      style={[
                                        styles.input,
                                        { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                      ]}
                                      value={field.rollupProp ?? ""}
                                      onChangeText={(v) => updateField(field.id, { rollupProp: v })}
                                      placeholder="e.g. status or amount"
                                      placeholderTextColor={theme.textDim}
                                      autoCapitalize="none"
                                    />
                                  </>
                                )}
                              </>
                            ) : null}

                            {/* Choices CSV for select / multiselect */}
                            {(field.type === "select" || field.type === "multiselect") ? (
                              <>
                                <Text style={[styles.label, { color: theme.textMuted, marginTop: 10 }]}>
                                  CHOICES (COMMA-SEPARATED)
                                </Text>
                                <TextInput
                                  keyboardAppearance={theme.mode}
                                  style={[
                                    styles.input,
                                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                  ]}
                                  value={field.choicesCsv}
                                  onChangeText={(v) => updateField(field.id, { choicesCsv: v })}
                                  placeholder="todo, in_progress, done"
                                  placeholderTextColor={theme.textDim}
                                  autoCapitalize="none"
                                />
                              </>
                            ) : null}

                            {/* Relation target */}
                            {field.type === "relation" ? (
                              <>
                                <Text style={[styles.label, { color: theme.textMuted, marginTop: 10 }]}>
                                  TARGET MODEL
                                </Text>
                                <ScrollView
                                  horizontal
                                  showsHorizontalScrollIndicator={false}
                                  contentContainerStyle={[styles.pillRow, { marginBottom: 6 }]}
                                >
                                  {["any", ...existingModels.map((m) => m.name)].map((target) => {
                                    const active = (field.relationTarget || "any") === target;
                                    return (
                                      <Pressable
                                        key={target}
                                        style={[
                                          styles.choicePill,
                                          {
                                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                                            borderColor: active ? theme.accent : theme.border,
                                          },
                                        ]}
                                        onPress={() => updateField(field.id, { relationTarget: target })}
                                      >
                                        <Text
                                          style={[
                                            styles.choicePillTxt,
                                            { color: active ? theme.accent : theme.textSoft },
                                          ]}
                                        >
                                          {target === "any" ? "Any page" : target}
                                        </Text>
                                      </Pressable>
                                    );
                                  })}
                                </ScrollView>
                                <TextInput
                                  keyboardAppearance={theme.mode}
                                  style={[
                                    styles.input,
                                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                  ]}
                                  value={field.relationTarget}
                                  onChangeText={(v) => updateField(field.id, { relationTarget: v })}
                                  placeholder="any or model name"
                                  placeholderTextColor={theme.textDim}
                                  autoCapitalize="none"
                                />
                              </>
                            ) : null}

                            {/* Currency symbol */}
                            {field.type === "currency" ? (
                              <>
                                <Text style={[styles.label, { color: theme.textMuted, marginTop: 10 }]}>
                                  CURRENCY SYMBOL
                                </Text>
                                <View style={styles.pillRow}>
                                  {["$", "€", "£", "¥", "₹"].map((sym) => {
                                    const active = (field.currencySymbol || "$") === sym;
                                    return (
                                      <Pressable
                                        key={sym}
                                        style={[
                                          styles.choicePill,
                                          {
                                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                                            borderColor: active ? theme.accent : theme.border,
                                          },
                                        ]}
                                        onPress={() => updateField(field.id, { currencySymbol: sym })}
                                      >
                                        <Text
                                          style={[
                                            styles.choicePillTxt,
                                            { color: active ? theme.accent : theme.textSoft },
                                          ]}
                                        >
                                          {sym}
                                        </Text>
                                      </Pressable>
                                    );
                                  })}
                                  <TextInput
                                    keyboardAppearance={theme.mode}
                                    style={[
                                      styles.input,
                                      {
                                        width: 72,
                                        backgroundColor: theme.bgInput,
                                        borderColor: theme.border,
                                        color: theme.text,
                                      },
                                    ]}
                                    value={field.currencySymbol}
                                    onChangeText={(v) => updateField(field.id, { currencySymbol: v })}
                                    placeholder="$"
                                    placeholderTextColor={theme.textDim}
                                  />
                                </View>
                              </>
                            ) : null}

                            {/* Default Value */}
                            {!isComputedModelFieldType(field.type) ? (
                              <>
                            <Text style={[styles.label, { color: theme.textMuted, marginTop: 10 }]}>
                              DEFAULT VALUE
                            </Text>
                            {field.type === "checkbox" ? (
                              <View style={styles.switchRow}>
                                <Text style={[styles.switchLabel, { color: theme.textSoft }]}>
                                  Checked by default
                                </Text>
                                <Switch
                                  value={field.defaultValue === "true"}
                                  onValueChange={(v) => updateField(field.id, { defaultValue: v ? "true" : "" })}
                                  trackColor={{ false: theme.borderStrong, true: theme.accent }}
                                />
                              </View>
                            ) : (
                              <View style={styles.quickAddRow}>
                                <TextInput
                                  keyboardAppearance={theme.mode}
                                  style={[
                                    styles.input,
                                    {
                                      flex: 1,
                                      backgroundColor: theme.bgInput,
                                      borderColor: theme.border,
                                      color: theme.text,
                                    },
                                  ]}
                                  value={field.defaultValue}
                                  onChangeText={(v) => updateField(field.id, { defaultValue: v })}
                                  placeholder={
                                    field.type === "date"
                                      ? "today or YYYY-MM-DD"
                                      : field.type === "multiselect"
                                        ? "val1, val2"
                                        : "Optional default"
                                  }
                                  placeholderTextColor={theme.textDim}
                                  autoCapitalize="none"
                                />
                                {field.type === "date" ? (
                                  <Pressable
                                    style={[
                                      styles.choicePill,
                                      {
                                        backgroundColor:
                                          field.defaultValue.toLowerCase() === "today"
                                            ? theme.accentBg
                                            : theme.bgElevated,
                                        borderColor:
                                          field.defaultValue.toLowerCase() === "today"
                                            ? theme.accent
                                            : theme.border,
                                      },
                                    ]}
                                    onPress={() =>
                                      updateField(field.id, {
                                        defaultValue:
                                          field.defaultValue.toLowerCase() === "today" ? "" : "today",
                                      })
                                    }
                                  >
                                    <Text
                                      style={[
                                        styles.choicePillTxt,
                                        {
                                          color:
                                            field.defaultValue.toLowerCase() === "today"
                                              ? theme.accent
                                              : theme.textSoft,
                                        },
                                      ]}
                                    >
                                      today
                                    </Text>
                                  </Pressable>
                                ) : null}
                              </View>
                            )}

                            {/* Required Toggle */}
                            <View style={[styles.switchRow, { marginTop: 10 }]}>
                              <View style={{ flex: 1 }}>
                                <Text style={[styles.switchLabel, { color: theme.text }]}>Required field</Text>
                                <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                                  Omits the optional "?" mark in DCF schema
                                </Text>
                              </View>
                              <Switch
                                value={field.required}
                                onValueChange={(v) => updateField(field.id, { required: v })}
                                trackColor={{ false: theme.borderStrong, true: theme.accent }}
                              />
                            </View>
                              </>
                            ) : (
                              <Text style={[styles.hintTxt, { color: theme.textMuted, marginTop: 10 }]}>
                                Computed fields are always optional in DCF schemas.
                              </Text>
                            )}

                            {/* Doc / Help Text */}
                            <Text style={[styles.label, { color: theme.textMuted, marginTop: 10 }]}>
                              HELP TEXT / DOC
                            </Text>
                            <TextInput
                              keyboardAppearance={theme.mode}
                              style={[
                                styles.input,
                                { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                              ]}
                              value={field.doc}
                              onChangeText={(v) => updateField(field.id, { doc: v })}
                              placeholder="Optional description shown in forms"
                              placeholderTextColor={theme.textDim}
                            />
                          </View>
                        ) : null}
                      </View>
                    );
                  })
                )}
              </>
            ) : (
              /* ================= RAW DCF TAB ================= */
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.dcfHeader}>
                  <Text style={[styles.label, { color: theme.textMuted }]}>SCHEMA DEFINITION (DCF)</Text>
                  <Pressable
                    style={[styles.choicePill, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                    onPress={() => void handleCopyDcf()}
                  >
                    <IconCopy size={13} color={theme.textSoft} />
                    <Text style={[styles.choicePillTxt, { color: theme.textSoft }]}>
                      {copiedNotice ? "Copied" : "Copy"}
                    </Text>
                  </Pressable>
                </View>
                <TextInput
                  keyboardAppearance={theme.mode}
                  style={[
                    styles.dcfInput,
                    { backgroundColor: theme.bgCode, borderColor: theme.border, color: theme.text },
                  ]}
                  value={rawDcf}
                  onChangeText={setRawDcf}
                  multiline
                  textAlignVertical="top"
                  autoCapitalize="none"
                  autoCorrect={false}
                  spellCheck={false}
                  placeholder={"status: todo | in_progress | done = todo\ndue?: string format date"}
                  placeholderTextColor={theme.textDim}
                />
                <Text style={[styles.hintTxt, { color: theme.textMuted, marginTop: 6 }]}>
                  Switching back to Visual Builder turns this schema text into editable field cards automatically.
                </Text>
              </View>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
  );

  if (inline) {
    return (
      <View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: theme.bg, zIndex: 50, elevation: 16 },
        ]}
      >
        {content}
      </View>
    );
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={handleAttemptClose}>
      {content}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitleWrap: { flex: 1, minWidth: 0 },
  headerTitle: { fontSize: 16, fontWeight: "600" },
  headerSub: { fontSize: 11.5, marginTop: 1 },
  saveBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 9,
  },
  saveBtnTxt: { fontSize: 13.5, fontWeight: "600" },
  tabBar: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  segmented: {
    flexDirection: "row",
    padding: 3,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  segBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 7,
    borderRadius: 7,
  },
  segTxt: { fontSize: 13, fontWeight: "600" },
  errorBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  errorTxt: { flex: 1, fontSize: 12.5, fontWeight: "500" },
  scrollContent: { padding: 14, gap: 12, paddingBottom: 40 },
  card: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 13,
  },
  emptyCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: "dashed",
    padding: 18,
    alignItems: "center",
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 2,
  },
  label: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.4,
    marginBottom: 6,
  },
  hintTxt: { fontSize: 12, lineHeight: 17 },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 14,
  },
  quickAddRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  addFieldBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 9,
  },
  addFieldBtnTxt: { fontSize: 13.5, fontWeight: "600" },
  pillRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  choicePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  choicePillTxt: { fontSize: 12.5, fontWeight: "500" },
  typeGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  typeChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  typeChipTxt: { fontSize: 12, fontWeight: "500" },
  fieldRowTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  fieldToggleMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  fieldTitleLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  fieldNameTxt: { fontSize: 14.5, fontWeight: "600" },
  reqBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
  },
  reqBadgeTxt: { fontSize: 10.5, fontWeight: "600" },
  reorderGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  smallIconBtn: {
    paddingHorizontal: 7,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  smallBtnTxt: { fontSize: 11, fontWeight: "600" },
  expandedBox: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  switchLabel: { fontSize: 13.5, fontWeight: "500" },
  dcfHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  dcfInput: {
    minHeight: 280,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    padding: 12,
    fontSize: 13,
    lineHeight: 19,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
});
