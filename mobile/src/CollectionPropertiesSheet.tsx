import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { BottomSheet } from "./BottomSheet";
import { listSelectableTargetCollections } from "./databaseDepth";
import {
  compileFilterScript,
  docAnnotationForLocalComputedSpec,
  formulaExprOf,
  ROLLUP_AGG_DEFS,
  rollupSpecOf,
  type RollupAgg,
} from "./formulas";
import {
  IconArrowLeft,
  IconCalendar,
  IconCheck,
  IconCheckSquare,
  IconChevronDown,
  IconCode,
  IconDollarSign,
  IconEye,
  IconHash,
  IconLayers,
  IconLink,
  IconLock,
  IconMail,
  IconMoreHorizontal,
  IconMove,
  IconPercent,
  IconPhone,
  IconPlus,
  IconSigma,
  IconSquare,
  IconStar,
  IconTag,
  IconTrash,
  IconType,
  IconX,
} from "./Icons";
import { confirmDiscardChanges } from "./studioGuard";
import { MONO_FONT_FAMILY, useTheme } from "./theme";
import {
  todayIso,
  type CollectionFieldSpec,
  type CollectionFieldType,
  type Model,
  type ModelForm,
  type TagColor,
  type PageBlock,
  type SavedBaseView,
  type TrackrNode,
} from "./types";

/* ============================================================================
   Shared Property Types, Colors & Schema Helpers
   ============================================================================ */

export interface PropertyTypeDef {
  type: CollectionFieldType;
  label: string;
  glyph: string;
  category: "basic" | "advanced";
}

export const BASIC_PROPERTY_TYPES: PropertyTypeDef[] = [
  { type: "text", label: "Text", glyph: "Text", category: "basic" },
  { type: "number", label: "Number", glyph: "123", category: "basic" },
  { type: "select", label: "Select", glyph: "Tag", category: "basic" },
  { type: "multiselect", label: "Multi-select", glyph: "Tags", category: "basic" },
  { type: "date", label: "Date", glyph: "Date", category: "basic" },
  { type: "checkbox", label: "Checkbox", glyph: "Check", category: "basic" },
  { type: "url", label: "URL", glyph: "Link", category: "basic" },
];

export const ADVANCED_PROPERTY_TYPES: PropertyTypeDef[] = [
  { type: "currency", label: "Currency", glyph: "USD", category: "advanced" },
  { type: "rating", label: "Rating", glyph: "Star", category: "advanced" },
  { type: "progress", label: "Progress", glyph: "Pct", category: "advanced" },
  { type: "email", label: "Email", glyph: "Mail", category: "advanced" },
  { type: "phone", label: "Phone", glyph: "Call", category: "advanced" },
  { type: "relation", label: "Relation", glyph: "Rel", category: "advanced" },
  { type: "formula", label: "Formula", glyph: "fx", category: "advanced" },
  { type: "rollup", label: "Rollup", glyph: "Sum", category: "advanced" },
];

export const ALL_PROPERTY_TYPES: PropertyTypeDef[] = [
  ...BASIC_PROPERTY_TYPES,
  ...ADVANCED_PROPERTY_TYPES,
];

export function PropertyTypeIcon({
  type,
  size = 15,
  color,
}: {
  type: CollectionFieldType;
  size?: number;
  color: string;
}) {
  switch (type) {
    case "text":
      return <IconType size={size} color={color} />;
    case "number":
      return <IconHash size={size} color={color} />;
    case "select":
      return <IconTag size={size} color={color} />;
    case "multiselect":
      return <IconLayers size={size} color={color} />;
    case "date":
      return <IconCalendar size={size} color={color} />;
    case "checkbox":
      return <IconCheckSquare size={size} color={color} />;
    case "url":
      return <IconLink size={size} color={color} />;
    case "currency":
      return <IconDollarSign size={size} color={color} />;
    case "rating":
      return <IconStar size={size} color={color} />;
    case "progress":
      return <IconPercent size={size} color={color} />;
    case "email":
      return <IconMail size={size} color={color} />;
    case "phone":
      return <IconPhone size={size} color={color} />;
    case "relation":
      return <IconMove size={size} color={color} />;
    case "formula":
      return <IconCode size={size} color={color} />;
    case "rollup":
      return <IconSigma size={size} color={color} />;
    default:
      return <IconType size={size} color={color} />;
  }
}

export const ALL_TAG_COLORS: TagColor[] = [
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

const TAG_COLOR_HEX: Record<TagColor, { dot: string; darkBg: string; darkFg: string; darkBorder: string; lightBg: string; lightFg: string; lightBorder: string }> = {
  gray: {
    dot: "#94a3b8",
    darkBg: "rgba(148, 163, 184, 0.10)",
    darkFg: "#c7ced8",
    darkBorder: "rgba(148, 163, 184, 0.18)",
    lightBg: "rgba(100, 116, 139, 0.09)",
    lightFg: "#334155",
    lightBorder: "rgba(100, 116, 139, 0.20)",
  },
  brown: {
    dot: "#b48a64",
    darkBg: "rgba(180, 138, 100, 0.11)",
    darkFg: "#d5b69a",
    darkBorder: "rgba(180, 138, 100, 0.20)",
    lightBg: "rgba(146, 102, 66, 0.10)",
    lightFg: "#784924",
    lightBorder: "rgba(146, 102, 66, 0.22)",
  },
  orange: {
    dot: "#e09f5a",
    darkBg: "rgba(224, 159, 90, 0.11)",
    darkFg: "#e5b682",
    darkBorder: "rgba(224, 159, 90, 0.20)",
    lightBg: "rgba(234, 88, 12, 0.09)",
    lightFg: "#b4430e",
    lightBorder: "rgba(234, 88, 12, 0.22)",
  },
  yellow: {
    dot: "#d9b75c",
    darkBg: "rgba(217, 183, 92, 0.11)",
    darkFg: "#e4cc88",
    darkBorder: "rgba(217, 183, 92, 0.20)",
    lightBg: "rgba(202, 138, 4, 0.10)",
    lightFg: "#925a08",
    lightBorder: "rgba(202, 138, 4, 0.22)",
  },
  green: {
    dot: "#4dab7a",
    darkBg: "rgba(77, 171, 122, 0.11)",
    darkFg: "#7bc79e",
    darkBorder: "rgba(77, 171, 122, 0.22)",
    lightBg: "rgba(15, 123, 108, 0.09)",
    lightFg: "#0f7b6c",
    lightBorder: "rgba(15, 123, 108, 0.22)",
  },
  blue: {
    dot: "#7aa2e3",
    darkBg: "rgba(122, 162, 227, 0.11)",
    darkFg: "#9bbbe9",
    darkBorder: "rgba(122, 162, 227, 0.22)",
    lightBg: "rgba(35, 131, 226, 0.09)",
    lightFg: "#1e66b8",
    lightBorder: "rgba(35, 131, 226, 0.22)",
  },
  purple: {
    dot: "#b08ce6",
    darkBg: "rgba(176, 140, 230, 0.11)",
    darkFg: "#c8b0ec",
    darkBorder: "rgba(176, 140, 230, 0.22)",
    lightBg: "rgba(124, 58, 237, 0.09)",
    lightFg: "#6d28d9",
    lightBorder: "rgba(124, 58, 237, 0.22)",
  },
  pink: {
    dot: "#de82ae",
    darkBg: "rgba(222, 130, 174, 0.11)",
    darkFg: "#e7a5c5",
    darkBorder: "rgba(222, 130, 174, 0.22)",
    lightBg: "rgba(219, 39, 119, 0.09)",
    lightFg: "#b22060",
    lightBorder: "rgba(219, 39, 119, 0.22)",
  },
  red: {
    dot: "#e06c75",
    darkBg: "rgba(224, 108, 117, 0.12)",
    darkFg: "#e8989e",
    darkBorder: "rgba(224, 108, 117, 0.22)",
    lightBg: "rgba(220, 38, 38, 0.09)",
    lightFg: "#b91c1c",
    lightBorder: "rgba(220, 38, 38, 0.22)",
  },
};

const TAG_PALETTE_CYCLE: TagColor[] = [
  "blue",
  "purple",
  "green",
  "orange",
  "pink",
  "yellow",
  "brown",
  "red",
];

export function stripWikilinkBrackets(raw: string): string {
  if (!raw || !raw.includes("[[")) return raw;
  return raw.replace(/\[\[([^\[\]\n]+)\]\]/g, (_m, inner: string) => {
    const pipeIdx = inner.indexOf("|");
    const label = (pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : inner.split("#")[0]).trim();
    return label || inner;
  });
}

export function extractWikilinkTarget(raw: string): string | null {
  if (!raw || !raw.includes("[[")) return null;
  const m = raw.match(/\[\[([^\[\]\n]+)\]\]/);
  if (!m) return null;
  const inner = m[1];
  const target = inner.split("|")[0].split("#")[0].trim();
  return target || null;
}

function lookupChoiceColor(
  val: string,
  choiceColors?: Record<string, TagColor>,
): TagColor | undefined {
  if (!choiceColors) return undefined;
  const trimmed = (val || "").trim();
  const unwrapped = stripWikilinkBrackets(trimmed).trim();
  if (trimmed && choiceColors[trimmed] && TAG_COLOR_HEX[choiceColors[trimmed]]) {
    return choiceColors[trimmed];
  }
  if (unwrapped && choiceColors[unwrapped] && TAG_COLOR_HEX[choiceColors[unwrapped]]) {
    return choiceColors[unwrapped];
  }
  const lowerRaw = trimmed.toLowerCase();
  const lowerUnwrapped = unwrapped.toLowerCase();
  for (const [k, c] of Object.entries(choiceColors)) {
    if (!TAG_COLOR_HEX[c]) continue;
    const kLow = k.trim().toLowerCase();
    const kUnwrappedLow = stripWikilinkBrackets(k).trim().toLowerCase();
    if (
      (lowerRaw && (kLow === lowerRaw || kUnwrappedLow === lowerRaw)) ||
      (lowerUnwrapped && (kLow === lowerUnwrapped || kUnwrappedLow === lowerUnwrapped))
    ) {
      return c;
    }
  }
  return undefined;
}

export function tagDotHex(color: TagColor): string {
  return TAG_COLOR_HEX[color]?.dot ?? "#94a3b8";
}

export function pillColorsForOption(
  val: string,
  mode: "dark" | "light",
  choiceColors?: Record<string, TagColor>,
): { bg: string; fg: string; border: string } {
  const custom = lookupChoiceColor(val, choiceColors);
  const color = custom ?? defaultTagColorForValue(val);
  const p = TAG_COLOR_HEX[color] ?? TAG_COLOR_HEX.gray;
  return mode === "light"
    ? { bg: p.lightBg, fg: p.lightFg, border: p.lightBorder }
    : { bg: p.darkBg, fg: p.darkFg, border: p.darkBorder };
}

export function defaultTagColorForValue(val: string): TagColor {
  const unwrapped = stripWikilinkBrackets(val || "").trim();
  const s = unwrapped.toLowerCase().replace(/[\s-]+/g, "_");
  if (!s) return "gray";
  if (["done", "complete", "completed", "shipped", "approved", "active", "success", "published", "low", "resolved"].includes(s)) {
    return "green";
  }
  if (["in_progress", "doing", "working", "review", "in_review", "testing", "open", "next"].includes(s)) {
    return "blue";
  }
  if (["todo", "to_do", "backlog", "draft", "pending", "planned", "not_started", "unassigned", "archived"].includes(s)) {
    return "gray";
  }
  if (["medium", "waiting", "paused", "on_hold", "hold", "warning", "soon"].includes(s)) {
    return "yellow";
  }
  if (["high", "urgent", "critical", "blocked", "bug", "error", "failed", "cancelled", "canceled", "overdue"].includes(s)) {
    return "red";
  }
  if (["idea", "design", "research", "epic", "feature"].includes(s)) {
    return "purple";
  }
  if (["personal", "home", "health"].includes(s)) {
    return "pink";
  }
  if (["work", "finance", "ops"].includes(s)) {
    return "orange";
  }
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return TAG_PALETTE_CYCLE[Math.abs(h) % TAG_PALETTE_CYCLE.length] ?? "gray";
}

export interface ModelFieldDocAnnotations {
  isMultiSelect: boolean;
  multiSelectChoices: string[];
  relationTarget: string | null;
  relationReverse: string | null;
  sourceCollectionId: number | null;
  choiceColors: Record<string, TagColor>;
  isCurrency: boolean;
  currencySymbol: string;
  isRating: boolean;
  ratingMax: number;
  isProgress: boolean;
  formulaExpr: string | null;
  defaultValue: string | null;
}

function extractBalancedDocAnnotation(doc: string, tag: string): string | null {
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
      if (depth === 0) return doc.slice(at + tag.length + 1, i).trim();
    }
  }
  return null;
}

/**
 * Parse DCF `f.doc` annotations (`@multiselect(...)`, `@relation(...)`, `@source(...)`,
 * `@colors(...)`, `@currency(...)`, `@rating`, `@progress`, `@formula(...)`, `@default(...)`),
 * matching `web/src/api/fields.ts`.
 */
export function parseModelFieldDocAnnotations(doc?: string): ModelFieldDocAnnotations {
  const s = doc || "";
  const multiMatch = s.match(/@multiselect\(([^)]*)\)/);
  const isMultiSelect = Boolean(multiMatch);
  const multiSelectChoices = multiMatch
    ? multiMatch[1]
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean)
    : [];

  const relMatch = s.match(/@relation\(([^)]+)\)/);
  let relationTarget: string | null = null;
  let relationReverse: string | null = null;
  if (relMatch) {
    const parts = relMatch[1].split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length > 0) relationTarget = parts[0] || null;
    for (let i = 1; i < parts.length; i++) {
      const m = parts[i].match(/^reverse\s*=\s*(.+)$/i);
      if (m && m[1].trim()) relationReverse = m[1].trim();
    }
  }

  const srcMatch = s.match(/@source\((\d+)\)/);
  const srcId = srcMatch ? Number(srcMatch[1]) : NaN;
  const sourceCollectionId = Number.isFinite(srcId) && srcId > 0 ? Math.trunc(srcId) : null;

  const choiceColors: Record<string, TagColor> = {};
  const colorsMatch = s.match(/@colors\(([^)]+)\)/);
  if (colorsMatch) {
    for (const part of colorsMatch[1].split(",")) {
      const colon = part.lastIndexOf(":");
      if (colon <= 0) continue;
      const key = part.slice(0, colon).trim();
      const col = part.slice(colon + 1).trim() as TagColor;
      if (key && ALL_TAG_COLORS.includes(col)) {
        choiceColors[key] = col;
      }
    }
  }

  const currMatch = s.match(/@currency\(([^)]*)\)/);
  const isCurrency = /@currency\b/.test(s);
  const currencySymbol = (currMatch?.[1] || "$").trim() || "$";

  const ratingMatch = s.match(/@rating(?:\((\d+)\))?\b/);
  const isRating = Boolean(ratingMatch);
  const parsedRatingMax = ratingMatch?.[1] ? Number(ratingMatch[1]) : 5;
  const ratingMax =
    Number.isFinite(parsedRatingMax) && parsedRatingMax >= 1 && parsedRatingMax <= 10
      ? Math.round(parsedRatingMax)
      : 5;

  const isProgress = /@progress\b/.test(s);
  const formulaExpr = extractBalancedDocAnnotation(s, "@formula");

  const defMatch = s.match(/@default\(([^)]+)\)/);
  const defaultValue = defMatch ? defMatch[1].trim() || null : null;

  return {
    isMultiSelect,
    multiSelectChoices,
    relationTarget,
    relationReverse,
    sourceCollectionId,
    choiceColors,
    isCurrency,
    currencySymbol,
    isRating,
    ratingMax,
    isProgress,
    formulaExpr,
    defaultValue,
  };
}

export function propertyTypeMeta(
  type: CollectionFieldType | string | undefined,
): PropertyTypeDef {
  return ALL_PROPERTY_TYPES.find((p) => p.type === type) ?? ALL_PROPERTY_TYPES[0];
}

export function inferCollectionFieldType(
  colName: string,
  spec: CollectionFieldSpec | undefined,
  modelForm: ModelForm | null | undefined,
  rows: TrackrNode[],
): CollectionFieldType {
  if (spec?.type) return spec.type;
  const mf = modelForm?.fields.find((f) => f.name === colName);
  if (mf) {
    if (formulaExprOf(mf) !== null) return "formula";
    if (rollupSpecOf(mf) !== null) return "rollup";
    const ann = parseModelFieldDocAnnotations(mf.doc);
    if (ann.isMultiSelect || mf.widget === "tags") return "multiselect";
    if (mf.widget === "relation" || Boolean(mf.relation_model) || Boolean(ann.relationTarget)) {
      return "relation";
    }
    if (mf.format === "currency" || ann.isCurrency) return "currency";
    if (mf.format === "rating" || ann.isRating) return "rating";
    if (mf.format === "progress" || ann.isProgress) return "progress";
    if (mf.format === "phone" || mf.format === "tel") return "phone";
    if (mf.widget === "checkbox") return "checkbox";
    if (mf.widget === "select") return "select";
    if (mf.widget === "url") return "url";
    if (mf.widget === "email") return "email";
    if (mf.widget === "date" || mf.widget === "datetime") return "date";
    if (mf.widget === "number") return "number";
    return "text";
  }
  for (const r of rows) {
    const v = r.props?.[colName];
    if (v === undefined || v === null || v === "") continue;
    if (typeof v === "boolean") return "checkbox";
    if (typeof v === "number") return "number";
    if (typeof v === "string") {
      if (/^\d{4}-\d{2}-\d{2}/.test(v)) return "date";
      if (/^https?:\/\//i.test(v)) return "url";
    }
  }
  if (/date|due|sched|deadline/i.test(colName)) return "date";
  if (/status|state|stage|priority|category|type/i.test(colName)) return "select";
  if (/done|completed/i.test(colName)) return "checkbox";
  if (/^phone$|mobile|tel$/i.test(colName)) return "phone";
  return "text";
}

export function renameFieldInSavedViews(
  views: SavedBaseView[],
  oldName: string,
  newName: string,
): SavedBaseView[] {
  if (!oldName || !newName || oldName === newName) return views;
  const swap = (val: string | undefined): string | undefined =>
    val === oldName ? newName : val;
  return views.map((v) => {
    const next: SavedBaseView = {
      ...v,
      sortField: swap(v.sortField),
      groupBy: swap(v.groupBy),
      tableSubItemField: swap(v.tableSubItemField),
      boardSwimlaneBy: swap(v.boardSwimlaneBy),
      dependsOnField: swap(v.dependsOnField),
      dateField: swap(v.dateField),
      startDateField: swap(v.startDateField),
      endDateField: swap(v.endDateField),
      chronicleDateField: swap(v.chronicleDateField),
      chronicleLabelField: swap(v.chronicleLabelField),
      chronicleEraField: swap(v.chronicleEraField),
      chronicleSummaryField: swap(v.chronicleSummaryField),
      chartGroupBy: swap(v.chartGroupBy),
      chartSplitBy: swap(v.chartSplitBy),
      chartValueField: swap(v.chartValueField),
      atlasXField: swap(v.atlasXField),
      atlasYField: swap(v.atlasYField),
      atlasColorField: swap(v.atlasColorField),
      atlasLodField: swap(v.atlasLodField),
      calendarSummaryCol: swap(v.calendarSummaryCol),
      matrixRowField: swap(v.matrixRowField),
      matrixColField: swap(v.matrixColField),
      matrixValueField: swap(v.matrixValueField),
      treeParentField: swap(v.treeParentField),
      graphEdgeField: swap(v.graphEdgeField),
      graphColorField: swap(v.graphColorField),
      heatmapDateField: swap(v.heatmapDateField),
      heatmapValueField: swap(v.heatmapValueField),
      lightboxImageField: swap(v.lightboxImageField),
      filters: v.filters?.map((f) => (f.field === oldName ? { ...f, field: newName } : f)),
      sorts: v.sorts?.map((s) => (s.field === oldName ? { ...s, field: newName } : s)),
      hiddenCols: v.hiddenCols?.map((c) => (c === oldName ? newName : c)),
      colOrder: v.colOrder?.map((c) => (c === oldName ? newName : c)),
    };
    const ext = next as SavedBaseView & {
      colSummaries?: Record<string, string>;
      colWidths?: Record<string, number>;
      highlightRules?: Array<{ id: string; field: string; op: string; value: string; color: string }>;
    };
    if (ext.colSummaries && oldName in ext.colSummaries) {
      const copy = { ...ext.colSummaries };
      copy[newName] = copy[oldName];
      delete copy[oldName];
      ext.colSummaries = copy;
    }
    if (ext.colWidths && oldName in ext.colWidths) {
      const copy = { ...ext.colWidths };
      copy[newName] = copy[oldName];
      delete copy[oldName];
      ext.colWidths = copy;
    }
    if (ext.highlightRules) {
      ext.highlightRules = ext.highlightRules.map((r) =>
        r.field === oldName ? { ...r, field: newName } : r,
      );
    }
    return next;
  });
}

export function removeFieldFromSavedViews(
  views: SavedBaseView[],
  fieldName: string,
): SavedBaseView[] {
  if (!fieldName) return views;
  const clear = (val: string | undefined): string | undefined =>
    val === fieldName ? undefined : val;
  return views.map((v) => {
    const next: SavedBaseView = {
      ...v,
      sortField: clear(v.sortField),
      groupBy: clear(v.groupBy),
      tableSubItemField: clear(v.tableSubItemField),
      boardSwimlaneBy: clear(v.boardSwimlaneBy),
      dependsOnField: clear(v.dependsOnField),
      dateField: clear(v.dateField),
      startDateField: clear(v.startDateField),
      endDateField: clear(v.endDateField),
      chronicleDateField: clear(v.chronicleDateField),
      chronicleLabelField: clear(v.chronicleLabelField),
      chronicleEraField: clear(v.chronicleEraField),
      chronicleSummaryField: clear(v.chronicleSummaryField),
      chartGroupBy: clear(v.chartGroupBy),
      chartSplitBy: clear(v.chartSplitBy),
      chartValueField: clear(v.chartValueField),
      atlasXField: clear(v.atlasXField),
      atlasYField: clear(v.atlasYField),
      atlasColorField: clear(v.atlasColorField),
      atlasLodField: clear(v.atlasLodField),
      calendarSummaryCol: clear(v.calendarSummaryCol),
      matrixRowField: clear(v.matrixRowField),
      matrixColField: clear(v.matrixColField),
      matrixValueField: clear(v.matrixValueField),
      treeParentField: clear(v.treeParentField),
      graphEdgeField: clear(v.graphEdgeField),
      graphColorField: clear(v.graphColorField),
      heatmapDateField: clear(v.heatmapDateField),
      heatmapValueField: clear(v.heatmapValueField),
      lightboxImageField: clear(v.lightboxImageField),
      filters: v.filters?.filter((f) => f.field !== fieldName),
      sorts: v.sorts?.filter((s) => s.field !== fieldName),
      hiddenCols: v.hiddenCols?.filter((c) => c !== fieldName),
      colOrder: v.colOrder?.filter((c) => c !== fieldName),
    };
    const ext = next as SavedBaseView & {
      colSummaries?: Record<string, string>;
      colWidths?: Record<string, number>;
      highlightRules?: Array<{ id: string; field: string; op: string; value: string; color: string }>;
    };
    if (ext.colSummaries && fieldName in ext.colSummaries) {
      const copy = { ...ext.colSummaries };
      delete copy[fieldName];
      ext.colSummaries = Object.keys(copy).length > 0 ? copy : undefined;
    }
    if (ext.colWidths && fieldName in ext.colWidths) {
      const copy = { ...ext.colWidths };
      delete copy[fieldName];
      ext.colWidths = Object.keys(copy).length > 0 ? copy : undefined;
    }
    if (ext.highlightRules) {
      const rem = ext.highlightRules.filter((r) => r.field !== fieldName);
      ext.highlightRules = rem.length > 0 ? rem : undefined;
    }
    return next;
  });
}

/* ============================================================================
   Reusable Property Schema Editor Form (Add & Edit)
   ============================================================================ */

interface OptionDraft {
  id: string;
  origLabel?: string;
  label: string;
  color: TagColor;
}

let optSeq = 0;
function nextOptId(): string {
  optSeq += 1;
  return `opt_${Date.now().toString(36)}_${optSeq}`;
}

function makeOptionDrafts(
  choices: string[],
  customColors?: Record<string, TagColor>,
): OptionDraft[] {
  const seen = new Set<string>();
  const out: OptionDraft[] = [];
  for (const raw of choices) {
    const label = raw.trim();
    if (!label || seen.has(label)) continue;
    seen.add(label);
    out.push({
      id: nextOptId(),
      origLabel: label,
      label,
      color: lookupChoiceColor(label, customColors) ?? defaultTagColorForValue(label),
    });
  }
  return out;
}

export interface CollectionPropertyEditorFormProps {
  mode: "create" | "edit";
  initialSpec?: CollectionFieldSpec;
  existingChoices?: string[];
  existingRelationFields?: string[];
  availableModels?: Model[];
  allNodes?: TrackrNode[];
  allBlocks?: PageBlock[];
  currentBlockId?: number;
  currentCollectionTitle?: string;
  submitLabel?: string;
  onSubmit: (
    spec: CollectionFieldSpec,
    previousName?: string,
    choiceRenames?: Record<string, string>,
  ) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onCancel?: () => void;
  onDelete?: () => void;
}

export function CollectionPropertyEditorForm({
  mode,
  initialSpec,
  existingChoices = [],
  existingRelationFields = [],
  availableModels = [],
  allNodes,
  allBlocks,
  currentBlockId,
  currentCollectionTitle,
  submitLabel,
  onSubmit,
  onDirtyChange,
  onCancel,
  onDelete,
}: CollectionPropertyEditorFormProps) {
  const { theme } = useTheme();
  const prevName = mode === "edit" ? initialSpec?.name : undefined;

  const [name, setName] = useState(initialSpec?.name ?? "");
  const [propType, setPropType] = useState<CollectionFieldType>(initialSpec?.type ?? "text");
  const [options, setOptions] = useState<OptionDraft[]>(() => {
    const seed =
      initialSpec?.choices && initialSpec.choices.length > 0
        ? initialSpec.choices
        : existingChoices;
    return makeOptionDrafts(seed, initialSpec?.choiceColors);
  });
  const [newOptionText, setNewOptionText] = useState("");
  const [colorPickerOptId, setColorPickerOptId] = useState<string | null>(null);
  const [currencySymbol, setCurrencySymbol] = useState(initialSpec?.currencySymbol || "$");
  const [relationTarget, setRelationTarget] = useState(initialSpec?.relationTarget || "any");
  const [sourceCollectionId, setSourceCollectionId] = useState<number | null>(
    typeof initialSpec?.sourceCollectionId === "number" &&
      Number.isFinite(initialSpec.sourceCollectionId) &&
      initialSpec.sourceCollectionId > 0
      ? Math.trunc(initialSpec.sourceCollectionId)
      : null,
  );
  const [twoWay, setTwoWay] = useState(Boolean(initialSpec?.twoWay || initialSpec?.reverseField));
  const [reverseBlockId, setReverseBlockId] = useState<number | null>(
    initialSpec?.reverseBlockId ?? null,
  );
  const [reverseField, setReverseField] = useState(initialSpec?.reverseField ?? "");
  const [formulaExpr, setFormulaExpr] = useState(initialSpec?.formulaExpr ?? "");
  const [rollupRelation, setRollupRelation] = useState(
    initialSpec?.rollupRelation ?? existingRelationFields[0] ?? "",
  );
  const [rollupProp, setRollupProp] = useState(initialSpec?.rollupProp ?? "");
  const [rollupAgg, setRollupAgg] = useState<RollupAgg>(initialSpec?.rollupAgg ?? "count");
  const [defaultValue, setDefaultValue] = useState(initialSpec?.defaultValue ?? "");
  const [advancedTypesOpen, setAdvancedTypesOpen] = useState(() =>
    ADVANCED_PROPERTY_TYPES.some((pt) => pt.type === (initialSpec?.type ?? "text")),
  );

  const initialSnapshot = useMemo(() => {
    const seed =
      initialSpec?.choices && initialSpec.choices.length > 0
        ? initialSpec.choices
        : existingChoices;
    const initOpts = makeOptionDrafts(seed, initialSpec?.choiceColors).map((o) => ({
      label: o.label,
      color: o.color,
    }));
    return JSON.stringify({
      name: initialSpec?.name ?? "",
      propType: initialSpec?.type ?? "text",
      options: initOpts,
      currencySymbol: initialSpec?.currencySymbol || "$",
      relationTarget: initialSpec?.relationTarget || "any",
      sourceCollectionId:
        typeof initialSpec?.sourceCollectionId === "number" &&
        Number.isFinite(initialSpec.sourceCollectionId) &&
        initialSpec.sourceCollectionId > 0
          ? Math.trunc(initialSpec.sourceCollectionId)
          : null,
      twoWay: Boolean(initialSpec?.twoWay || initialSpec?.reverseField),
      reverseBlockId: initialSpec?.reverseBlockId ?? null,
      reverseField: initialSpec?.reverseField ?? "",
      formulaExpr: initialSpec?.formulaExpr ?? "",
      rollupRelation: initialSpec?.rollupRelation ?? existingRelationFields[0] ?? "",
      rollupProp: initialSpec?.rollupProp ?? "",
      rollupAgg: initialSpec?.rollupAgg ?? "count",
      defaultValue: initialSpec?.defaultValue ?? "",
    });
  }, [initialSpec?.name, mode]);

  const currentSnapshot = useMemo(
    () =>
      JSON.stringify({
        name,
        propType,
        options: options.map((o) => ({ label: o.label, color: o.color })),
        currencySymbol,
        relationTarget,
        sourceCollectionId,
        twoWay,
        reverseBlockId,
        reverseField,
        formulaExpr,
        rollupRelation,
        rollupProp,
        rollupAgg,
        defaultValue,
      }),
    [
      name,
      propType,
      options,
      currencySymbol,
      relationTarget,
      sourceCollectionId,
      twoWay,
      reverseBlockId,
      reverseField,
      formulaExpr,
      rollupRelation,
      rollupProp,
      rollupAgg,
      defaultValue,
    ],
  );

  const formIsDirty = currentSnapshot !== initialSnapshot || newOptionText.trim().length > 0;
  useEffect(() => {
    onDirtyChange?.(formIsDirty);
  }, [formIsDirty, onDirtyChange]);

  useEffect(() => {
    setName(initialSpec?.name ?? "");
    setPropType(initialSpec?.type ?? "text");
    const seed =
      initialSpec?.choices && initialSpec.choices.length > 0
        ? initialSpec.choices
        : existingChoices;
    setOptions(makeOptionDrafts(seed, initialSpec?.choiceColors));
    setNewOptionText("");
    setColorPickerOptId(null);
    setCurrencySymbol(initialSpec?.currencySymbol || "$");
    setRelationTarget(initialSpec?.relationTarget || "any");
    setSourceCollectionId(
      typeof initialSpec?.sourceCollectionId === "number" &&
        Number.isFinite(initialSpec.sourceCollectionId) &&
        initialSpec.sourceCollectionId > 0
        ? Math.trunc(initialSpec.sourceCollectionId)
        : null,
    );
    setTwoWay(Boolean(initialSpec?.twoWay || initialSpec?.reverseField));
    setReverseBlockId(initialSpec?.reverseBlockId ?? null);
    setReverseField(initialSpec?.reverseField ?? "");
    setFormulaExpr(initialSpec?.formulaExpr ?? "");
    setRollupRelation(initialSpec?.rollupRelation ?? existingRelationFields[0] ?? "");
    setRollupProp(initialSpec?.rollupProp ?? "");
    setRollupAgg(initialSpec?.rollupAgg ?? "count");
    setDefaultValue(initialSpec?.defaultValue ?? "");
  }, [initialSpec?.name, mode]);

  const addOptionDraft = () => {
    const raw = newOptionText.trim();
    if (!raw) return;
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) {
      setNewOptionText("");
      return;
    }
    const existing = new Set(options.map((x) => x.label.trim().toLowerCase()));
    const additions: OptionDraft[] = [];
    for (const part of parts) {
      if (existing.has(part.toLowerCase())) continue;
      existing.add(part.toLowerCase());
      additions.push({
        id: nextOptId(),
        label: part,
        color: defaultTagColorForValue(part),
      });
    }
    if (additions.length > 0) {
      void Haptics.selectionAsync();
      setOptions((prev) => [...prev, ...additions]);
    }
    setNewOptionText("");
  };

  const moveOption = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= options.length) return;
    void Haptics.selectionAsync();
    setOptions((prev) => {
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const handleSubmit = () => {
    const cleanName = name.trim().replace(/,/g, "");
    if (!cleanName) {
      Alert.alert("Property name required", "Enter a name for this property.");
      return;
    }
    let choices: string[] | undefined;
    let choiceColors: Record<string, TagColor> | undefined;
    let choiceRenames: Record<string, string> | undefined;

    if (propType === "select" || propType === "multiselect") {
      const seen = new Set<string>();
      const outChoices: string[] = [];
      const outColors: Record<string, TagColor> = {};
      const outRenames: Record<string, string> = {};
      const keptOrig = new Set<string>();

      for (const d of options) {
        const clean = d.label.trim().replace(/,/g, "");
        if (!clean || seen.has(clean)) continue;
        seen.add(clean);
        outChoices.push(clean);
        outColors[clean] = d.color;
        if (d.origLabel) {
          keptOrig.add(d.origLabel);
          if (d.origLabel !== clean) outRenames[d.origLabel] = clean;
        }
      }
      // Track deleted original choices so existing row values get cleaned
      const origChoices = initialSpec?.choices ?? [];
      for (const orig of origChoices) {
        if (orig && !keptOrig.has(orig) && !(orig in outRenames)) {
          outRenames[orig] = "";
        }
      }
      choices = outChoices;
      choiceColors = outColors;
      choiceRenames = Object.keys(outRenames).length > 0 ? outRenames : undefined;
    }

    const cleanDef = defaultValue.trim();
    const effectiveSourceId =
      propType === "relation"
        ? sourceCollectionId && sourceCollectionId > 0
          ? Math.trunc(sourceCollectionId)
          : undefined
        : (propType === "select" || propType === "multiselect") &&
            typeof initialSpec?.sourceCollectionId === "number" &&
            Number.isFinite(initialSpec.sourceCollectionId) &&
            initialSpec.sourceCollectionId > 0
          ? Math.trunc(initialSpec.sourceCollectionId)
          : undefined;
    const cleanRev = reverseField.trim().replace(/,/g, "");
    const enableTwoWay = propType === "relation" && twoWay && cleanRev.length > 0;
    const cleanFormula = formulaExpr.trim();
    const cleanRollupRel = rollupRelation.trim();
    const cleanRollupProp = rollupProp.trim();
    if (propType === "formula" && !cleanFormula) {
      Alert.alert("Formula required", "Enter a formula expression (e.g. Price * Qty).");
      return;
    }
    if (propType === "rollup" && !cleanRollupRel) {
      Alert.alert("Relation required", "Pick or enter the relation field to roll up.");
      return;
    }
    const spec: CollectionFieldSpec = {
      name: cleanName,
      type: propType,
      ...(choices !== undefined ? { choices, choiceColors } : {}),
      ...(effectiveSourceId !== undefined ? { sourceCollectionId: effectiveSourceId } : {}),
      ...(propType === "currency" ? { currencySymbol: currencySymbol || "$" } : {}),
      ...(propType === "relation"
        ? {
            relationTarget: relationTarget || "any",
            ...(enableTwoWay
              ? {
                  twoWay: true,
                  reverseField: cleanRev,
                  ...(reverseBlockId ? { reverseBlockId } : {}),
                }
              : {}),
          }
        : {}),
      ...(propType === "formula" ? { formulaExpr: cleanFormula } : {}),
      ...(propType === "rollup"
        ? {
            rollupRelation: cleanRollupRel,
            rollupAgg,
            ...(cleanRollupProp ? { rollupProp: cleanRollupProp } : {}),
          }
        : {}),
      ...(cleanDef && propType !== "formula" && propType !== "rollup"
        ? { defaultValue: cleanDef }
        : {}),
    };

    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onSubmit(spec, prevName, choiceRenames);
  };

  const relOptions: Array<{ value: string; label: string }> = useMemo(() => {
    const out = [{ value: "any", label: "Any page" }];
    for (const m of availableModels) {
      out.push({ value: m.name, label: `Model: ${m.name}` });
    }
    return out;
  }, [availableModels]);

  const targetCollections = useMemo(
    () => listSelectableTargetCollections(allNodes, allBlocks, currentBlockId),
    [allNodes, allBlocks, currentBlockId],
  );

  return (
    <View style={styles.formStack}>
      {/* Property Name */}
      <View style={styles.fieldGroup}>
        <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Property Name</Text>
        <TextInput
          style={[
            styles.textInput,
            {
              backgroundColor: theme.bgInput,
              borderColor: theme.borderStrong,
              color: theme.text,
            },
          ]}
          value={name}
          onChangeText={setName}
          placeholder="e.g. Status, Era, Date, Priority..."
          placeholderTextColor={theme.textDim}
          autoFocus={mode === "create"}
          returnKeyType="done"
          keyboardAppearance={theme.mode}
        />
      </View>

      {/* Property Type Picker: Basic vs Advanced */}
      <View style={styles.fieldGroup}>
        <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Basic Types</Text>
        <View style={styles.typeGrid}>
          {BASIC_PROPERTY_TYPES.map((pt) => {
            const active = propType === pt.type;
            return (
              <Pressable
                key={pt.type}
                accessibilityRole="button"
                accessibilityLabel={pt.label}
                accessibilityState={{ selected: active }}
                style={[
                  styles.typeChip,
                  {
                    backgroundColor: active ? theme.accentBg : theme.bgElevated,
                    borderColor: active ? theme.accent : theme.border,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setPropType(pt.type);
                  if (
                    (pt.type === "select" || pt.type === "multiselect") &&
                    options.length === 0 &&
                    existingChoices.length > 0
                  ) {
                    setOptions(makeOptionDrafts(existingChoices, initialSpec?.choiceColors));
                  }
                }}
              >
                <PropertyTypeIcon
                  type={pt.type}
                  size={15}
                  color={active ? theme.accent : theme.textMuted}
                />
                <Text
                  style={[
                    styles.typeLabel,
                    { color: active ? theme.accent : theme.textSoft, fontWeight: active ? "600" : "500" },
                  ]}
                  numberOfLines={1}
                >
                  {pt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Advanced property types (${ADVANCED_PROPERTY_TYPES.length})`}
          style={styles.advancedDisclosureBtn}
          onPress={() => {
            void Haptics.selectionAsync();
            setAdvancedTypesOpen((v) => !v);
          }}
        >
          <Text style={[styles.fieldLabel, { color: theme.accent }]}>
            Advanced Types ({ADVANCED_PROPERTY_TYPES.length})
          </Text>
          <View style={{ transform: [{ rotate: advancedTypesOpen ? "180deg" : "0deg" }] }}>
            <IconChevronDown size={14} color={theme.accent} />
          </View>
        </Pressable>

        {(advancedTypesOpen || ADVANCED_PROPERTY_TYPES.some((pt) => pt.type === propType)) && (
          <View style={styles.typeGrid}>
            {ADVANCED_PROPERTY_TYPES.map((pt) => {
              const active = propType === pt.type;
              return (
                <Pressable
                  key={pt.type}
                  accessibilityRole="button"
                  accessibilityLabel={pt.label}
                  accessibilityState={{ selected: active }}
                  style={[
                    styles.typeChip,
                    {
                      backgroundColor: active ? theme.accentBg : theme.bgElevated,
                      borderColor: active ? theme.accent : theme.border,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setPropType(pt.type);
                  }}
                >
                  <PropertyTypeIcon
                    type={pt.type}
                    size={15}
                    color={active ? theme.accent : theme.textMuted}
                  />
                  <Text
                    style={[
                      styles.typeLabel,
                      { color: active ? theme.accent : theme.textSoft, fontWeight: active ? "600" : "500" },
                    ]}
                    numberOfLines={1}
                  >
                    {pt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>

      {/* Select / Multi-Select Options Editor */}
      {(propType === "select" || propType === "multiselect") && (
        <View
          style={[
            styles.subCard,
            { backgroundColor: theme.bgElevated, borderColor: theme.border },
          ]}
        >
          <View style={styles.subCardHead}>
            <Text style={[styles.fieldLabel, { color: theme.textMuted, marginBottom: 0 }]}>
              Options ({options.length})
            </Text>
            <Text style={[styles.subHint, { color: theme.textDim }]}>
              Tap dot for color
            </Text>
          </View>

          {options.length > 0 && (
            <View style={{ gap: 6 }}>
              {options.map((item, idx) => {
                const pickerOpen = colorPickerOptId === item.id;
                const c = pillColorsForOption(item.label || "Option", theme.mode, {
                  [item.label || "Option"]: item.color,
                });
                return (
                  <View key={item.id} style={{ gap: 6 }}>
                    <View style={styles.optRow}>
                      <Pressable
                        hitSlop={6}
                        style={[
                          styles.colorTrigger,
                          { backgroundColor: c.bg, borderColor: c.border },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setColorPickerOptId(pickerOpen ? null : item.id);
                        }}
                      >
                        <View
                          style={[
                            styles.colorDot,
                            { backgroundColor: tagDotHex(item.color) },
                          ]}
                        />
                      </Pressable>
                      <TextInput
                        style={[
                          styles.optInput,
                          {
                            backgroundColor: theme.bgInput,
                            borderColor: theme.border,
                            color: theme.text,
                          },
                        ]}
                        value={item.label}
                        placeholder="Option label"
                        placeholderTextColor={theme.textDim}
                        onChangeText={(txt) =>
                          setOptions((prev) =>
                            prev.map((x) => (x.id === item.id ? { ...x, label: txt } : x)),
                          )
                        }
                        keyboardAppearance={theme.mode}
                      />
                      {options.length > 1 && (
                        <>
                          <Pressable
                            disabled={idx === 0}
                            style={[
                              styles.miniBtn,
                              { borderColor: theme.border, opacity: idx === 0 ? 0.3 : 1 },
                            ]}
                            onPress={() => moveOption(idx, -1)}
                          >
                            <View style={{ transform: [{ rotate: "180deg" }] }}>
                              <IconChevronDown size={12} color={theme.textSoft} />
                            </View>
                          </Pressable>
                          <Pressable
                            disabled={idx === options.length - 1}
                            style={[
                              styles.miniBtn,
                              {
                                borderColor: theme.border,
                                opacity: idx === options.length - 1 ? 0.3 : 1,
                              },
                            ]}
                            onPress={() => moveOption(idx, 1)}
                          >
                            <IconChevronDown size={12} color={theme.textSoft} />
                          </Pressable>
                        </>
                      )}
                      <Pressable
                        style={[styles.miniBtn, { borderColor: theme.border }]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          if (colorPickerOptId === item.id) setColorPickerOptId(null);
                          setOptions((prev) => prev.filter((x) => x.id !== item.id));
                        }}
                      >
                        <IconX size={12} color={theme.err} />
                      </Pressable>
                    </View>

                    {pickerOpen && (
                      <View
                        style={[
                          styles.swatchRow,
                          { backgroundColor: theme.bgInput, borderColor: theme.border },
                        ]}
                      >
                        {ALL_TAG_COLORS.map((nc) => {
                          const active = item.color === nc;
                          return (
                            <Pressable
                              key={nc}
                              style={[
                                styles.swatchBtn,
                                {
                                  backgroundColor: tagDotHex(nc),
                                  borderColor: active ? theme.text : "transparent",
                                  transform: [{ scale: active ? 1.15 : 1 }],
                                },
                              ]}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                setOptions((prev) =>
                                  prev.map((x) => (x.id === item.id ? { ...x, color: nc } : x)),
                                );
                                setColorPickerOptId(null);
                              }}
                            />
                          );
                        })}
                      </View>
                    )}
                  </View>
                );
              })}
            </View>
          )}

          <View style={styles.optAddRow}>
            <TextInput
              style={[
                styles.optInput,
                {
                  flex: 1,
                  backgroundColor: theme.bgInput,
                  borderColor: theme.borderStrong,
                  color: theme.text,
                },
              ]}
              value={newOptionText}
              onChangeText={setNewOptionText}
              placeholder="Add option (comma-separated)..."
              placeholderTextColor={theme.textDim}
              returnKeyType="done"
              onSubmitEditing={addOptionDraft}
              keyboardAppearance={theme.mode}
            />
            <Pressable
              style={[
                styles.addOptBtn,
                {
                  backgroundColor: newOptionText.trim() ? theme.accent : theme.bgInput,
                  borderColor: newOptionText.trim() ? theme.accent : theme.border,
                },
              ]}
              onPress={addOptionDraft}
            >
              <IconPlus
                size={14}
                color={newOptionText.trim() ? theme.accentText : theme.textMuted}
                strokeWidth={2.4}
              />
            </Pressable>
          </View>
        </View>
      )}

      {/* Currency Symbol */}
      {propType === "currency" && (
        <View style={styles.fieldGroup}>
          <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Currency Symbol</Text>
          <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
            {(["$", "€", "£", "¥"] as const).map((sym) => {
              const active = currencySymbol === sym;
              return (
                <Pressable
                  key={sym}
                  style={[
                    styles.segBtn,
                    active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setCurrencySymbol(sym);
                  }}
                >
                  <Text
                    style={[
                      styles.segBtnTxt,
                      { color: active ? theme.accent : theme.textSoft, fontWeight: active ? "700" : "500" },
                    ]}
                  >
                    {sym}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}

      {/* Relation Target & Two-Way Sync */}
      {propType === "relation" && (
        <View style={{ gap: 10 }}>
          <View style={styles.fieldGroup}>
            <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Link Target</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 6 }}
            >
              {relOptions.map((opt) => {
                const active = relationTarget === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    style={[
                      styles.chipPill,
                      {
                        backgroundColor: active ? theme.accentBg : theme.bgInput,
                        borderColor: active ? theme.accentBorder : theme.border,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setRelationTarget(opt.value);
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12.5,
                        fontWeight: active ? "600" : "500",
                        color: active ? theme.accent : theme.textSoft,
                      }}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          {/* Source Collection Picker for Relation Fields */}
          {targetCollections.length > 0 && (
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                Source Database (optional)
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6 }}
              >
                <Pressable
                  style={[
                    styles.chipPill,
                    {
                      backgroundColor: sourceCollectionId === null ? theme.accentBg : theme.bgInput,
                      borderColor: sourceCollectionId === null ? theme.accentBorder : theme.border,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setSourceCollectionId(null);
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: sourceCollectionId === null ? "600" : "500",
                      color: sourceCollectionId === null ? theme.accent : theme.textSoft,
                    }}
                  >
                    Any database
                  </Text>
                </Pressable>
                {targetCollections.map((c) => {
                  const active = sourceCollectionId === c.blockId;
                  return (
                    <Pressable
                      key={c.blockId}
                      style={[
                        styles.chipPill,
                        {
                          backgroundColor: active ? theme.accentBg : theme.bgInput,
                          borderColor: active ? theme.accentBorder : theme.border,
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setSourceCollectionId(c.blockId);
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: active ? "600" : "500",
                          color: active ? theme.accent : theme.textSoft,
                        }}
                      >
                        ⊞ {c.label} ({c.itemCount})
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          )}

          <View
            style={{
              borderRadius: 10,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: twoWay ? theme.accentBorder : theme.border,
              backgroundColor: twoWay ? theme.accentBg : theme.bgElevated,
              padding: 10,
              gap: 9,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 13, fontWeight: "600", color: theme.text }}>
                  ⇄ Two-way relation
                </Text>
                <Text style={{ fontSize: 11.5, color: theme.textMuted, marginTop: 1 }}>
                  Mirror links automatically on the target database
                </Text>
              </View>
              <Switch
                value={twoWay}
                onValueChange={(next) => {
                  void Haptics.selectionAsync();
                  setTwoWay(next);
                  if (next) {
                    if (!reverseBlockId && targetCollections.length > 0) {
                      setReverseBlockId(targetCollections[0].blockId);
                    }
                    if (!reverseField.trim()) {
                      setReverseField(currentCollectionTitle?.trim() || "Related");
                    }
                  }
                }}
                trackColor={{ false: theme.borderStrong, true: theme.accent }}
              />
            </View>

            {twoWay && (
              <View style={{ gap: 8 }}>
                {targetCollections.length > 0 && (
                  <View style={{ gap: 5 }}>
                    <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                      Target Database (auto-creates reciprocal column)
                    </Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={{ gap: 6 }}
                    >
                      <Pressable
                        style={[
                          styles.chipPill,
                          {
                            backgroundColor: reverseBlockId === null ? theme.accentBg : theme.bgInput,
                            borderColor: reverseBlockId === null ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setReverseBlockId(null);
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: reverseBlockId === null ? "600" : "500",
                            color: reverseBlockId === null ? theme.accent : theme.textMuted,
                          }}
                        >
                          None (sync only)
                        </Text>
                      </Pressable>
                      {targetCollections.map((c) => {
                        const active = reverseBlockId === c.blockId;
                        return (
                          <Pressable
                            key={c.blockId}
                            style={[
                              styles.chipPill,
                              {
                                backgroundColor: active ? theme.accentBg : theme.bgInput,
                                borderColor: active ? theme.accentBorder : theme.border,
                              },
                            ]}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              setReverseBlockId(c.blockId);
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 12,
                                fontWeight: active ? "600" : "500",
                                color: active ? theme.accent : theme.textSoft,
                              }}
                            >
                              ⊞ {c.label} ({c.itemCount})
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  </View>
                )}
                <View style={{ gap: 4 }}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                    Reverse Property Name on Target DB
                  </Text>
                  <TextInput
                    style={[
                      styles.textInput,
                      {
                        backgroundColor: theme.bgInput,
                        borderColor: theme.borderStrong,
                        color: theme.text,
                      },
                    ]}
                    value={reverseField}
                    onChangeText={setReverseField}
                    placeholder="e.g. Tasks, Projects, Related..."
                    placeholderTextColor={theme.textDim}
                    returnKeyType="done"
                    keyboardAppearance={theme.mode}
                  />
                </View>
              </View>
            )}
          </View>
        </View>
      )}

      {/* Collection-Local Formula Editor */}
      {propType === "formula" && (
        <View
          style={[
            styles.subCard,
            { backgroundColor: theme.bgElevated, borderColor: theme.border },
          ]}
        >
          <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
            Formula Expression
          </Text>
          <TextInput
            style={[
              styles.textInput,
              {
                minHeight: 68,
                textAlignVertical: "top",
                fontFamily: MONO_FONT_FAMILY,
                backgroundColor: theme.bgInput,
                borderColor: theme.borderStrong,
                color: theme.text,
              },
            ]}
            multiline
            value={formulaExpr}
            onChangeText={setFormulaExpr}
            placeholder='e.g. Price * Qty  or  if(done, "Complete", "Open")'
            placeholderTextColor={theme.textDim}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardAppearance={theme.mode}
          />
          {formulaExpr.trim().length > 0 && (() => {
            const check = compileFilterScript(formulaExpr);
            return (
              <Text style={{ fontSize: 11.5, color: check.ok ? theme.ok : theme.err }}>
                {check.ok ? "Valid formula expression" : `Syntax error: ${check.error}`}
              </Text>
            );
          })()}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {[
              { label: 'prop("...")', snip: 'prop("")' },
              { label: "if(a, b, c)", snip: 'if(status == "Done", 1, 0)' },
              { label: "round(x, 2)", snip: "round(x, 2)" },
              { label: "days_until(...)", snip: 'days_until(prop("Due"))' },
            ].map((item) => (
              <Pressable
                key={item.label}
                style={[
                  styles.chipPill,
                  { backgroundColor: theme.bgInput, borderColor: theme.border, paddingVertical: 5 },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setFormulaExpr((prev) => (prev.trim() ? `${prev} ${item.snip}` : item.snip));
                }}
              >
                <Text style={{ fontSize: 11.5, fontFamily: MONO_FONT_FAMILY, color: theme.textSoft }}>
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}

      {/* Collection-Local Rollup Editor */}
      {propType === "rollup" && (
        <View
          style={[
            styles.subCard,
            { backgroundColor: theme.bgElevated, borderColor: theme.border, gap: 10 },
          ]}
        >
          <View style={styles.fieldGroup}>
            <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
              Relation Property
            </Text>
            {existingRelationFields.length > 0 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6 }}
              >
                {existingRelationFields.map((rf) => {
                  const active = rollupRelation === rf;
                  return (
                    <Pressable
                      key={rf}
                      style={[
                        styles.chipPill,
                        {
                          backgroundColor: active ? theme.accentBg : theme.bgInput,
                          borderColor: active ? theme.accentBorder : theme.border,
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setRollupRelation(rf);
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: active ? "600" : "500",
                          color: active ? theme.accent : theme.textSoft,
                        }}
                      >
                        {rf}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
            <TextInput
              style={[
                styles.textInput,
                {
                  backgroundColor: theme.bgInput,
                  borderColor: theme.borderStrong,
                  color: theme.text,
                },
              ]}
              value={rollupRelation}
              onChangeText={setRollupRelation}
              placeholder="Relation field name (e.g. Tasks, Project)"
              placeholderTextColor={theme.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardAppearance={theme.mode}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
              Calculation (12 Aggregations)
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {ROLLUP_AGG_DEFS.map((def) => {
                const active = rollupAgg === def.agg;
                return (
                  <Pressable
                    key={def.agg}
                    style={[
                      styles.chipPill,
                      {
                        paddingVertical: 5,
                        paddingHorizontal: 9,
                        backgroundColor: active ? theme.accentBg : theme.bgInput,
                        borderColor: active ? theme.accentBorder : theme.border,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setRollupAgg(def.agg);
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 11.5,
                        fontWeight: active ? "600" : "500",
                        color: active ? theme.accent : theme.textSoft,
                      }}
                    >
                      {def.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {ROLLUP_AGG_DEFS.find((d) => d.agg === rollupAgg)?.needsProp && (
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                Target Property on Linked Pages
              </Text>
              <TextInput
                style={[
                  styles.textInput,
                  {
                    backgroundColor: theme.bgInput,
                    borderColor: theme.borderStrong,
                    color: theme.text,
                  },
                ]}
                value={rollupProp}
                onChangeText={setRollupProp}
                placeholder="e.g. Status, Done, Budget, Due, title"
                placeholderTextColor={theme.textDim}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardAppearance={theme.mode}
              />
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {["title", "status", "done", "date"].map((preset) => (
                  <Pressable
                    key={preset}
                    style={[
                      styles.chipPill,
                      {
                        paddingVertical: 4,
                        paddingHorizontal: 8,
                        backgroundColor: rollupProp === preset ? theme.accentBg : theme.bgInput,
                        borderColor: rollupProp === preset ? theme.accentBorder : theme.border,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setRollupProp(preset);
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 11.5,
                        color: rollupProp === preset ? theme.accent : theme.textSoft,
                      }}
                    >
                      {preset}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}
        </View>
      )}

      {/* Default Value */}
      {propType !== "formula" && propType !== "rollup" && (
      <View style={styles.fieldGroup}>
        <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
          Default Value (optional)
        </Text>
        {propType === "checkbox" ? (
          <Pressable
            style={[
              styles.defaultCheckBtn,
              { backgroundColor: theme.bgInput, borderColor: theme.border },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              setDefaultValue(defaultValue === "true" ? "" : "true");
            }}
          >
            {defaultValue === "true" ? (
              <IconCheckSquare size={16} color={theme.ok} />
            ) : (
              <IconSquare size={16} color={theme.textMuted} />
            )}
            <Text style={{ fontSize: 13, color: theme.text }}>
              {defaultValue === "true" ? "Checked by default" : "Unchecked by default"}
            </Text>
          </Pressable>
        ) : propType === "select" && options.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6 }}
          >
            <Pressable
              style={[
                styles.chipPill,
                {
                  backgroundColor: !defaultValue ? theme.accentBg : theme.bgInput,
                  borderColor: !defaultValue ? theme.accentBorder : theme.border,
                },
              ]}
              onPress={() => setDefaultValue("")}
            >
              <Text style={{ fontSize: 12, color: !defaultValue ? theme.accent : theme.textMuted }}>
                None
              </Text>
            </Pressable>
            {options
              .map((o) => o.label.trim())
              .filter(Boolean)
              .map((lbl) => {
                const active = defaultValue === lbl;
                return (
                  <Pressable
                    key={lbl}
                    style={[
                      styles.chipPill,
                      {
                        backgroundColor: active ? theme.accentBg : theme.bgInput,
                        borderColor: active ? theme.accentBorder : theme.border,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setDefaultValue(active ? "" : lbl);
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: active ? "600" : "500",
                        color: active ? theme.accent : theme.textSoft,
                      }}
                    >
                      {lbl}
                    </Text>
                  </Pressable>
                );
              })}
          </ScrollView>
        ) : propType === "date" ? (
          <View style={styles.optAddRow}>
            <TextInput
              style={[
                styles.textInput,
                {
                  flex: 1,
                  backgroundColor: theme.bgInput,
                  borderColor: theme.borderStrong,
                  color: theme.text,
                },
              ]}
              value={defaultValue}
              onChangeText={setDefaultValue}
              placeholder="YYYY-MM-DD or today"
              placeholderTextColor={theme.textDim}
              keyboardAppearance={theme.mode}
            />
            <Pressable
              style={[
                styles.chipPill,
                { backgroundColor: theme.bgElevated, borderColor: theme.borderStrong },
              ]}
              onPress={() => setDefaultValue(todayIso())}
            >
              <Text style={{ fontSize: 12, color: theme.accent, fontWeight: "600" }}>Today</Text>
            </Pressable>
          </View>
        ) : (
          <TextInput
            style={[
              styles.textInput,
              {
                backgroundColor: theme.bgInput,
                borderColor: theme.borderStrong,
                color: theme.text,
              },
            ]}
            value={defaultValue}
            onChangeText={setDefaultValue}
            keyboardType={
              propType === "number" ||
              propType === "currency" ||
              propType === "rating" ||
              propType === "progress"
                ? "numeric"
                : propType === "phone"
                  ? "phone-pad"
                  : "default"
            }
            placeholder={
              propType === "rating"
                ? "0 - 5"
                : propType === "progress"
                  ? "0 - 100"
                  : propType === "phone"
                    ? "+1 (555) 123-4567"
                    : "Default value for new items..."
            }
            placeholderTextColor={theme.textDim}
            keyboardAppearance={theme.mode}
          />
        )}
      </View>
      )}

      {/* Action Buttons */}
      <View style={styles.formActionsRow}>
        {onCancel && (
          <Pressable
            style={[styles.secondaryBtn, { borderColor: theme.borderStrong }]}
            onPress={onCancel}
          >
            <Text style={[styles.secondaryBtnTxt, { color: theme.textSoft }]}>Cancel</Text>
          </Pressable>
        )}
        <Pressable
          style={[
            styles.primaryBtn,
            {
              flex: 1,
              backgroundColor: name.trim() ? theme.accent : theme.bgElevated,
              opacity: name.trim() ? 1 : 0.55,
            },
          ]}
          onPress={handleSubmit}
        >
          <IconCheck
            size={14}
            color={name.trim() ? theme.accentText : theme.textMuted}
            strokeWidth={2.4}
          />
          <Text
            style={[
              styles.primaryBtnTxt,
              { color: name.trim() ? theme.accentText : theme.textMuted },
            ]}
          >
            {submitLabel ?? (mode === "edit" ? "Save Property" : "Add Property")}
          </Text>
        </Pressable>
      </View>

      {mode === "edit" && onDelete && (
        <Pressable
          style={[
            styles.dangerOutlineBtn,
            { borderColor: theme.err, backgroundColor: theme.errBg },
          ]}
          onPress={onDelete}
        >
          <IconTrash size={14} color={theme.err} />
          <Text style={[styles.dangerBtnTxt, { color: theme.err }]}>Delete Property</Text>
        </Pressable>
      )}
    </View>
  );
}

/* ============================================================================
   Collection Properties Bottom Sheet (View, Toggle, Reorder, Add, Edit, Delete)
   ============================================================================ */

export interface CollectionPropertiesSheetProps {
  visible: boolean;
  allColumns: string[];
  hiddenCols: string[];
  colOrder: string[];
  fieldSpecs: CollectionFieldSpec[];
  modelForm?: ModelForm | null;
  rows: TrackrNode[];
  allNodes?: TrackrNode[];
  allBlocks?: PageBlock[];
  currentBlockId?: number;
  currentCollectionTitle?: string;
  availableModels?: Model[];
  canMutateSchema: boolean;
  locked?: boolean;
  onToggleLock?: () => void;
  initialMode?: "list" | "add" | { editCol: string };
  onClose: () => void;
  onToggleColumn: (col: string) => void;
  onShowAllColumns: () => void;
  onMoveColumn: (col: string, delta: -1 | 1) => void;
  onSaveFieldSpec: (
    spec: CollectionFieldSpec,
    previousName?: string,
    choiceRenames?: Record<string, string>,
  ) => void;
  onDeleteFieldSpec: (name: string) => void;
  onSaveSchemaAsModel?: (name: string, schemaDcf: string) => Promise<void> | void;
}

export function CollectionPropertiesSheet({
  visible,
  allColumns,
  hiddenCols,
  colOrder,
  fieldSpecs,
  modelForm,
  rows,
  allNodes,
  allBlocks,
  currentBlockId,
  currentCollectionTitle,
  availableModels = [],
  canMutateSchema,
  locked = false,
  onToggleLock,
  initialMode = "list",
  onClose,
  onToggleColumn,
  onShowAllColumns,
  onMoveColumn,
  onSaveFieldSpec,
  onDeleteFieldSpec,
  onSaveSchemaAsModel,
}: CollectionPropertiesSheetProps) {
  const { theme } = useTheme();
  const [screen, setScreen] = useState<"list" | "add" | "graduate" | { editCol: string }>("list");
  const [gradModelName, setGradModelName] = useState("");
  const [gradSaving, setGradSaving] = useState(false);
  const [formDirty, setFormDirty] = useState(false);

  const effectiveCanMutate = canMutateSchema && !locked;

  const existingRelationFields = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const fs of fieldSpecs) {
      if (fs.type === "relation" && fs.name && !seen.has(fs.name)) {
        seen.add(fs.name);
        out.push(fs.name);
      }
    }
    for (const mf of modelForm?.fields ?? []) {
      const isRel =
        mf.widget === "relation" ||
        Boolean(mf.relation_model) ||
        /@relation\b/i.test(mf.doc || "");
      if (isRel && mf.name && !seen.has(mf.name)) {
        seen.add(mf.name);
        out.push(mf.name);
      }
    }
    return out;
  }, [fieldSpecs, modelForm]);

  const buildGraduatedDcf = (): string => {
    const lines: string[] = [];
    for (const col of orderedColumns) {
      if (col === "page" || col === "collection" || sharedModelCols.has(col)) continue;
      const cleanName = col.trim().replace(/[^A-Za-z0-9_]/g, "_");
      if (!cleanName) continue;
      const spec = specByName.get(col);
      const ftype = inferCollectionFieldType(col, spec, modelForm, rows);
      const choices = spec?.choices?.length ? spec.choices : existingChoicesFor(col);
      const annots: string[] = [];
      if (ftype === "relation") {
        const rev = spec?.twoWay && spec.reverseField?.trim() ? `, reverse=${spec.reverseField.trim()}` : "";
        annots.push(`@relation(${spec?.relationTarget || "any"}${rev})`);
        if (
          typeof spec?.sourceCollectionId === "number" &&
          Number.isFinite(spec.sourceCollectionId) &&
          spec.sourceCollectionId > 0
        ) {
          annots.push(`@source(${Math.trunc(spec.sourceCollectionId)})`);
        }
      }
      if (ftype === "formula" || ftype === "rollup") {
        const compDoc = spec ? docAnnotationForLocalComputedSpec(spec) : null;
        if (compDoc) annots.push(compDoc);
      }
      if (ftype === "multiselect") annots.push(`@multiselect(${choices.join(",")})`);
      if (ftype === "select" || ftype === "multiselect") {
        const colorEntries = Object.entries(spec?.choiceColors ?? {}).filter(
          ([k, v]) => k.trim() && ALL_TAG_COLORS.includes(v),
        );
        if (colorEntries.length > 0) {
          annots.push(`@colors(${colorEntries.map(([k, v]) => `${k.trim()}:${v}`).join(",")})`);
        }
        if (
          typeof spec?.sourceCollectionId === "number" &&
          Number.isFinite(spec.sourceCollectionId) &&
          spec.sourceCollectionId > 0
        ) {
          annots.push(`@source(${Math.trunc(spec.sourceCollectionId)})`);
        }
      }
      if (ftype === "currency") annots.push(`@currency(${spec?.currencySymbol || "$"})`);
      if (ftype === "rating") annots.push("@rating");
      if (ftype === "progress") annots.push("@progress");
      if (annots.length > 0) lines.push(`/// ${annots.join(" ")}`);
      if (ftype === "select" && choices.length > 0) {
        const union = choices.map((c) => (/^[A-Za-z0-9_.-]+$/.test(c) ? c : JSON.stringify(c))).join(" | ");
        lines.push(`${cleanName}?: ${union}`);
      } else if (ftype === "multiselect") lines.push(`${cleanName}?: [string]`);
      else if (ftype === "checkbox") lines.push(`${cleanName}?: bool`);
      else if (ftype === "number" || ftype === "currency" || ftype === "progress") lines.push(`${cleanName}?: f64`);
      else if (ftype === "rating" || ftype === "relation") lines.push(`${cleanName}?: i64`);
      else if (ftype === "date") lines.push(`${cleanName}?: string format date`);
      else if (ftype === "url") lines.push(`${cleanName}?: string format url`);
      else if (ftype === "email") lines.push(`${cleanName}?: string format email`);
      else lines.push(`${cleanName}?: string`);
    }
    return lines.join("\n");
  };

  useEffect(() => {
    if (visible) {
      setScreen(initialMode);
      setFormDirty(false);
    }
  }, [visible, initialMode]);

  const sharedModelCols = useMemo(
    () => new Set((modelForm?.fields ?? []).map((f) => f.name)),
    [modelForm],
  );

  const specByName = useMemo(() => {
    const map = new Map<string, CollectionFieldSpec>();
    for (const fs of fieldSpecs) map.set(fs.name, fs);
    return map;
  }, [fieldSpecs]);

  const hiddenSet = useMemo(() => new Set(hiddenCols), [hiddenCols]);

  const orderedColumns = useMemo(() => {
    const cleanSet = new Set<string>();
    const pool: string[] = [];
    for (const c of allColumns) {
      const t = c.trim();
      if (t && !cleanSet.has(t)) {
        cleanSet.add(t);
        pool.push(t);
      }
    }
    for (const fs of fieldSpecs) {
      if (fs.name && !cleanSet.has(fs.name)) {
        cleanSet.add(fs.name);
        pool.push(fs.name);
      }
    }
    const out: string[] = [];
    const seen = new Set<string>();
    for (const c of colOrder) {
      if (cleanSet.has(c) && !seen.has(c)) {
        seen.add(c);
        out.push(c);
      }
    }
    for (const c of pool) {
      if (!seen.has(c)) {
        seen.add(c);
        out.push(c);
      }
    }
    return out;
  }, [allColumns, fieldSpecs, colOrder]);

  const existingChoicesFor = (col: string): string[] => {
    const spec = specByName.get(col);
    const set = new Set<string>(spec?.choices ?? []);
    for (const r of rows) {
      const raw = r.props?.[col];
      if (raw === undefined || raw === null || raw === "") continue;
      for (const tok of String(raw)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)) {
        set.add(tok);
      }
    }
    return Array.from(set);
  };

  const confirmDelete = (col: string) => {
    Alert.alert(
      `Delete "${col}"?`,
      "This removes the property from this collection, its views, and all items in this collection.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            onDeleteFieldSpec(col);
            setScreen("list");
          },
        },
      ],
    );
  };

  const isAdd = screen === "add";
  const isGraduate = screen === "graduate";
  const editingCol = typeof screen === "object" ? screen.editCol : null;
  const editingInitialSpec: CollectionFieldSpec | undefined = useMemo(() => {
    if (!editingCol) return undefined;
    const existing = specByName.get(editingCol);
    if (existing) return existing;
    return {
      name: editingCol,
      type: inferCollectionFieldType(editingCol, undefined, modelForm, rows),
      choices: existingChoicesFor(editingCol),
    };
  }, [editingCol, specByName, modelForm, rows]);

  const hasUnsavedDraft =
    (isAdd || Boolean(editingCol)) ? formDirty : isGraduate ? gradModelName.trim().length > 0 : false;

  const handleAttemptBackToList = () => {
    confirmDiscardChanges(
      hasUnsavedDraft,
      () => {
        setFormDirty(false);
        setGradModelName("");
        setScreen("list");
      },
      editingCol ? `property "${editingCol}"` : "this property",
    );
  };

  const handleAttemptClose = () => {
    confirmDiscardChanges(
      hasUnsavedDraft,
      () => {
        setFormDirty(false);
        setGradModelName("");
        onClose();
      },
      editingCol ? `property "${editingCol}"` : "this property",
    );
  };

  const openPropertyActions = (col: string, idx: number, isHidden: boolean, canEditLocal: boolean) => {
    void Haptics.selectionAsync();
    const buttons: Array<{ text: string; style?: "default" | "cancel" | "destructive"; onPress?: () => void }> = [];
    if (canEditLocal) {
      buttons.push({
        text: "Edit Property",
        onPress: () => {
          setFormDirty(false);
          setScreen({ editCol: col });
        },
      });
    }
    if (!locked) {
      buttons.push({
        text: isHidden ? "Show in View" : "Hide from View",
        onPress: () => onToggleColumn(col),
      });
      if (idx > 0) {
        buttons.push({
          text: "Move Up",
          onPress: () => onMoveColumn(col, -1),
        });
      }
      if (idx < orderedColumns.length - 1) {
        buttons.push({
          text: "Move Down",
          onPress: () => onMoveColumn(col, 1),
        });
      }
    }
    if (canEditLocal) {
      buttons.push({
        text: "Delete Property",
        style: "destructive",
        onPress: () => confirmDelete(col),
      });
    }
    buttons.push({ text: "Cancel", style: "cancel" });
    Alert.alert(col, "Choose an action for this property.", buttons);
  };

  const sheetTitle = isAdd
    ? "New Property"
    : isGraduate
      ? "Save Fields as Model"
      : editingCol
        ? `Edit "${editingCol}"`
        : "Properties";

  return (
    <BottomSheet
      visible={visible}
      onClose={handleAttemptClose}
      title={sheetTitle}
      heightFraction={0.86}
      headerRight={
        <View style={styles.headerActions}>
          {screen !== "list" ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to all properties"
              hitSlop={6}
              style={[styles.backBtn, { borderColor: theme.borderStrong }]}
              onPress={() => {
                void Haptics.selectionAsync();
                handleAttemptBackToList();
              }}
            >
              <IconArrowLeft size={13} color={theme.textSoft} />
              <Text style={[styles.backBtnTxt, { color: theme.textSoft }]}>All</Text>
            </Pressable>
          ) : effectiveCanMutate ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add property"
              hitSlop={6}
              style={[
                styles.headerAddBtn,
                { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setFormDirty(false);
                setScreen("add");
              }}
            >
              <IconPlus size={13} color={theme.accent} strokeWidth={2.4} />
              <Text style={[styles.headerAddTxt, { color: theme.accent }]}>Add</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close properties"
            style={styles.closeBtn}
            onPress={handleAttemptClose}
            hitSlop={10}
          >
            <IconX size={18} color={theme.textMuted} />
          </Pressable>
        </View>
      }
    >
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={styles.scrollBody}
        keyboardShouldPersistTaps="handled"
      >
        {isGraduate ? (
          <View style={{ gap: 12 }}>
            <Text style={{ fontSize: 13, color: theme.textMuted, lineHeight: 19 }}>
              Save this collection&apos;s custom properties as a reusable Model so other collections and pages can share the same fields.
            </Text>
            <TextInput
              style={{
                height: 40,
                borderRadius: 9,
                borderWidth: 1,
                borderColor: theme.borderStrong,
                backgroundColor: theme.bgInput,
                color: theme.text,
                paddingHorizontal: 12,
                fontSize: 14,
              }}
              value={gradModelName}
              onChangeText={setGradModelName}
              placeholder="Model name (e.g. invoice, book, sprint)"
              placeholderTextColor={theme.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              keyboardAppearance={theme.mode}
            />
            <Pressable
              disabled={!gradModelName.trim() || gradSaving}
              style={[
                styles.fullAddBtn,
                {
                  backgroundColor: theme.accent,
                  borderColor: theme.accent,
                  opacity: !gradModelName.trim() || gradSaving ? 0.5 : 1,
                },
              ]}
              onPress={() => {
                const clean = gradModelName.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, "_");
                if (!clean || !onSaveSchemaAsModel) return;
                const dcf = buildGraduatedDcf();
                if (!dcf.trim()) {
                  Alert.alert("No fields to save", "Add at least one property first.");
                  return;
                }
                setGradSaving(true);
                void Promise.resolve(onSaveSchemaAsModel(clean, dcf))
                  .then(() => {
                    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                    setGradModelName("");
                    setScreen("list");
                  })
                  .catch((err) =>
                    Alert.alert("Save Model Failed", err instanceof Error ? err.message : String(err)),
                  )
                  .finally(() => setGradSaving(false));
              }}
            >
              <Text style={[styles.fullAddBtnTxt, { color: theme.accentText }]}>
                {gradSaving ? "Saving Model..." : "Save as Reusable Model"}
              </Text>
            </Pressable>
          </View>
        ) : isAdd && effectiveCanMutate ? (
          <CollectionPropertyEditorForm
            mode="create"
            existingRelationFields={existingRelationFields}
            availableModels={availableModels}
            allNodes={allNodes}
            allBlocks={allBlocks}
            currentBlockId={currentBlockId}
            currentCollectionTitle={currentCollectionTitle}
            onDirtyChange={setFormDirty}
            onSubmit={(spec) => {
              onSaveFieldSpec(spec);
              setFormDirty(false);
              setScreen("list");
            }}
            onCancel={handleAttemptBackToList}
          />
        ) : editingCol && editingInitialSpec && effectiveCanMutate ? (
          <CollectionPropertyEditorForm
            mode="edit"
            initialSpec={editingInitialSpec}
            existingChoices={existingChoicesFor(editingCol)}
            existingRelationFields={existingRelationFields}
            availableModels={availableModels}
            allNodes={allNodes}
            allBlocks={allBlocks}
            currentBlockId={currentBlockId}
            currentCollectionTitle={currentCollectionTitle}
            onDirtyChange={setFormDirty}
            onSubmit={(spec, prevName, choiceRenames) => {
              onSaveFieldSpec(spec, prevName, choiceRenames);
              setFormDirty(false);
              setScreen("list");
            }}
            onCancel={handleAttemptBackToList}
            onDelete={() => confirmDelete(editingCol)}
          />
        ) : (
          <View style={styles.listStack}>
            {locked && (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  borderRadius: 9,
                  borderWidth: 1,
                  borderColor: theme.borderStrong,
                  backgroundColor: theme.warnBg,
                }}
              >
                <IconLock size={14} color={theme.warn} />
                <Text style={{ flex: 1, fontSize: 12, color: theme.text }}>
                  View is locked. Unlock to change column visibility, order, or properties.
                </Text>
                {onToggleLock && (
                  <Pressable
                    style={[
                      styles.showAllBtn,
                      { backgroundColor: theme.bgElevated, borderColor: theme.borderStrong },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onToggleLock();
                    }}
                  >
                    <Text style={[styles.showAllTxt, { color: theme.accent }]}>Unlock</Text>
                  </Pressable>
                )}
              </View>
            )}
            <View style={styles.listSubHead}>
              <Text style={[styles.listHelper, { color: theme.textMuted }]}>
                Toggle visibility, reorder, add, or edit collection properties.
              </Text>
              {hiddenCols.length > 0 && !locked && (
                <Pressable
                  style={[
                    styles.showAllBtn,
                    { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onShowAllColumns();
                  }}
                >
                  <Text style={[styles.showAllTxt, { color: theme.accent }]}>Show all</Text>
                </Pressable>
              )}
            </View>

            {orderedColumns.length === 0 ? (
              <View
                style={[
                  styles.emptyBox,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                ]}
              >
                <IconTag size={22} color={theme.textDim} />
                <Text style={[styles.emptyTitle, { color: theme.text }]}>No properties yet</Text>
                <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                  Add properties like Status, Date, Era, Priority, or Tags to structure items in this collection.
                </Text>
              </View>
            ) : (
              orderedColumns.map((col, idx) => {
                const isHidden = hiddenSet.has(col);
                const isShared = sharedModelCols.has(col);
                const spec = specByName.get(col);
                const ftype = inferCollectionFieldType(col, spec, modelForm, rows);
                const tMeta = propertyTypeMeta(ftype);
                const canEditLocal =
                  effectiveCanMutate && !isShared && col !== "page" && col !== "collection";
                const optCount =
                  spec?.choices && spec.choices.length > 0 ? spec.choices.length : 0;

                return (
                  <View
                    key={col}
                    style={[
                      styles.propRowCard,
                      {
                        backgroundColor: theme.bgElevated,
                        borderColor: theme.border,
                        opacity: isHidden ? 0.56 : locked ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Pressable
                      disabled={locked}
                      style={styles.propRowMain}
                      onPress={() => {
                        if (locked) return;
                        void Haptics.selectionAsync();
                        onToggleColumn(col);
                      }}
                    >
                      {isHidden ? (
                        <IconSquare size={16} color={theme.textDim} />
                      ) : (
                        <IconEye size={16} color={theme.accent} />
                      )}
                      <View
                        style={[
                          styles.glyphBadge,
                          { backgroundColor: theme.bgInput, borderColor: theme.border },
                        ]}
                      >
                        <PropertyTypeIcon type={ftype} size={14} color={theme.textMuted} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          style={[styles.propRowName, { color: theme.text }]}
                          numberOfLines={1}
                        >
                          {ftype === "relation" && (spec?.twoWay || spec?.reverseField) ? "⇄ " : ""}
                          {col}
                        </Text>
                        <Text
                          style={[styles.propRowMeta, { color: theme.textMuted }]}
                          numberOfLines={1}
                        >
                          {tMeta.label}
                          {ftype === "relation" && spec?.twoWay && spec?.reverseField
                            ? ` · ⇄ ${spec.reverseField}`
                            : ""}
                          {optCount > 0 ? ` · ${optCount} options` : ""}
                          {isShared && modelForm?.model ? ` · ${modelForm.model}` : ""}
                          {isHidden ? " · Hidden" : ""}
                        </Text>
                      </View>
                    </Pressable>

                    {(!locked || canEditLocal) && (
                      <View style={styles.propRowActions}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Actions for ${col}`}
                          hitSlop={6}
                          style={({ pressed }) => [
                            styles.rowActionMenuBtn,
                            {
                              borderColor: theme.border,
                              backgroundColor: pressed ? theme.surfaceHover : theme.bgInput,
                            },
                          ]}
                          onPress={() => openPropertyActions(col, idx, isHidden, canEditLocal)}
                        >
                          <IconMoreHorizontal size={16} color={theme.textSoft} />
                        </Pressable>
                      </View>
                    )}
                  </View>
                );
              })
            )}

            {effectiveCanMutate && (
              <View style={{ gap: 8 }}>
                <Pressable
                  style={[
                    styles.fullAddBtn,
                    { backgroundColor: theme.bgElevated, borderColor: theme.borderStrong },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setScreen("add");
                  }}
                >
                  <IconPlus size={14} color={theme.accent} strokeWidth={2.4} />
                  <Text style={[styles.fullAddBtnTxt, { color: theme.accent }]}>Add property</Text>
                </Pressable>
                {onSaveSchemaAsModel && orderedColumns.length > 0 && (
                  <Pressable
                    style={[
                      styles.fullAddBtn,
                      { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setGradModelName("");
                      setScreen("graduate");
                    }}
                  >
                    <IconTag size={14} color={theme.accent} />
                    <Text style={[styles.fullAddBtnTxt, { color: theme.accent }]}>
                      Save schema as Model…
                    </Text>
                  </Pressable>
                )}
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerAddBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  headerAddTxt: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  backBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  backBtnTxt: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  closeBtn: {
    padding: 4,
  },
  scrollBody: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 34,
  },
  listStack: {
    gap: 8,
  },
  listSubHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    marginBottom: 4,
  },
  listHelper: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 17,
  },
  showAllBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1,
  },
  showAllTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  emptyBox: {
    alignItems: "center",
    gap: 6,
    paddingVertical: 26,
    paddingHorizontal: 18,
    borderRadius: 12,
    borderWidth: 1,
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  emptySub: {
    fontSize: 12.5,
    textAlign: "center",
    lineHeight: 18,
  },
  propRowCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
  },
  propRowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
  },
  glyphBadge: {
    width: 28,
    height: 24,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  glyphBadgeTxt: {
    fontSize: 10.5,
    fontWeight: "700",
  },
  propRowName: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  propRowMeta: {
    fontSize: 11.5,
    marginTop: 1,
  },
  propRowActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  rowActionMenuBtn: {
    minWidth: 40,
    minHeight: 40,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  miniBtn: {
    minWidth: 36,
    minHeight: 36,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  advancedDisclosureBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 40,
    paddingVertical: 6,
    marginTop: 4,
  },
  fullAddBtn: {
    marginTop: 6,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
  },
  fullAddBtnTxt: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  formStack: {
    gap: 14,
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 11.5,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  textInput: {
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  typeGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  typeChip: {
    width: "23.5%",
    minWidth: 74,
    flexGrow: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  typeGlyph: {
    fontSize: 11.5,
    fontWeight: "700",
  },
  typeLabel: {
    fontSize: 11.5,
  },
  subCard: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 8,
  },
  subCardHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  subHint: {
    fontSize: 11,
  },
  optRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  colorTrigger: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  colorDot: {
    width: 11,
    height: 11,
    borderRadius: 6,
  },
  optInput: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13,
  },
  swatchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  swatchBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
  },
  optAddRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  addOptBtn: {
    width: 36,
    height: 36,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  segRow: {
    flexDirection: "row",
    borderWidth: 1,
    borderRadius: 9,
    padding: 3,
    gap: 4,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: "transparent",
    alignItems: "center",
  },
  segBtnTxt: {
    fontSize: 14,
  },
  chipPill: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  defaultCheckBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 9,
    borderWidth: 1,
  },
  formActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
  },
  secondaryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryBtnTxt: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 11,
    paddingHorizontal: 16,
    borderRadius: 10,
  },
  primaryBtnTxt: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  dangerOutlineBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  dangerBtnTxt: {
    fontSize: 13,
    fontWeight: "600",
  },
});
