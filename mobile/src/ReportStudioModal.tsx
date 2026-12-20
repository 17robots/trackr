import * as Clipboard from "expo-clipboard";
import type { File } from "expo-file-system";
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
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { trackrApi } from "./api";
import { BottomSheet } from "./BottomSheet";
import { cleanupTempExportFile, writeTempExportFile } from "./cache";
import { isSafeRegexPattern } from "./formulas";
import {
  IconAlertCircle,
  IconArrowLeft,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCopy,
  IconDatabase,
  IconEye,
  IconFileText,
  IconLayers,
  IconPlay,
  IconPlus,
  IconShare,
  IconSliders,
  IconTrash,
} from "./Icons";
import { useTheme } from "./theme";
import {
  encodeFlatDcf,
  isCollectionBlock,
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  monthStartIso,
  parseCsvStrings,
  parseFlatDcf,
  todayIso,
  type PageBlock,
  type PropValue,
  type SavedServer,
  type TrackrNode,
} from "./types";

/* ==================== Wire-format Types (v2 parity with web/src/reportStudio/spec.ts) ==================== */

export type ReportKind = "pdf" | "html" | "markdown" | "csv" | "json";
export type ReportParamType = "text" | "date" | "number" | "select";
export type ReportSourceFilterOp =
  | "is"
  | "is_not"
  | "contains"
  | "not_contains"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "is_empty"
  | "is_not_empty";

export interface ReportParamDef {
  id: string;
  key: string;
  label: string;
  type: ReportParamType;
  defaultValue?: string;
  sourceId?: string;
  sourceField?: string;
  choices?: string;
}

export interface ReportSourceFilterRule {
  id: string;
  field: string;
  op: ReportSourceFilterOp;
  value?: string;
  param?: string;
}

export interface ReportDataSource {
  id: string;
  name: string;
  collectionBlockId?: number;
  collectionTag?: string;
  dateField?: string;
  startDateParam?: string;
  endDateParam?: string;
  filterField?: string;
  filterParam?: string;
  filterValue?: string;
  filterRules?: ReportSourceFilterRule[];
  filterScript?: string;
  sortField?: string;
  sortDir?: "asc" | "desc";
}

export type ReportDocTheme = "invoice" | "clean" | "executive" | "minimal" | "mono";
export type ReportFontFamily = "sans" | "serif" | "mono";
export type ReportMargins = "compact" | "normal" | "wide";
export type ReportValueFormat = "text" | "number" | "currency" | "percent" | "date";
export type ReportTableAgg = "none" | "sum" | "avg" | "count" | "min" | "max";

export interface ReportDocStyle {
  pageSize: "letter" | "a4" | "legal";
  orientation: "portrait" | "landscape";
  margins: ReportMargins;
  theme: ReportDocTheme;
  fontFamily: ReportFontFamily;
  fontSize: number;
  accentColor: string;
  currencySymbol: string;
  showPageNumbers: boolean;
  headerText?: string;
  footerText?: string;
}

export interface ReportTableColumn {
  id: string;
  label: string;
  mode: "field" | "formula";
  field?: string;
  formula?: string;
  format: ReportValueFormat;
  align: "left" | "center" | "right";
  summary: ReportTableAgg;
}

export interface ReportCalcRow {
  id: string;
  key: string;
  label: string;
  expr: string;
  format: ReportValueFormat;
  emphasize?: boolean;
}

export interface ReportMetaPair {
  label: string;
  value: string;
}

export type ReportDocBlock =
  | {
      id: string;
      kind: "header";
      title: string;
      subtitle?: string;
      rightTitle?: string;
      rightLines?: string;
      align: "split" | "left" | "center";
      showAccentBar?: boolean;
    }
  | {
      id: string;
      kind: "meta";
      leftHeading?: string;
      leftPairs: ReportMetaPair[];
      rightHeading?: string;
      rightPairs: ReportMetaPair[];
    }
  | {
      id: string;
      kind: "text";
      heading?: string;
      markdown: string;
    }
  | {
      id: string;
      kind: "table";
      heading?: string;
      sourceId: string;
      columns: ReportTableColumn[];
      striped?: boolean;
      bordered?: boolean;
      compact?: boolean;
      emptyText?: string;
    }
  | {
      id: string;
      kind: "calculations";
      heading?: string;
      layout: "totals" | "kpis";
      rows: ReportCalcRow[];
    }
  | {
      id: string;
      kind: "equation";
      label?: string;
      math: string;
      evalExpr?: string;
      format?: ReportValueFormat;
      showEvaluated?: boolean;
    }
  | {
      id: string;
      kind: "divider";
      style: "line" | "dashed" | "space";
    }
  | {
      id: string;
      kind: "items";
      heading?: string;
      sourceId: string;
      fields: string;
      showBody: boolean;
      layout: "sections" | "cards";
      emptyText?: string;
    };

export interface ReportDocSpec {
  version: 2;
  params: ReportParamDef[];
  sources: ReportDataSource[];
  style: ReportDocStyle;
  blocks: ReportDocBlock[];
}

export interface ReportStudioModalProps {
  visible: boolean;
  existingBlock?: PageBlock | null;
  page: TrackrNode | null;
  allNodes: TrackrNode[];
  allBlocks: PageBlock[];
  server?: SavedServer | null;
  workspaceId?: number | null;
  onClose: () => void;
  onSave: (configDcf: string, existingBlock?: PageBlock) => Promise<void> | void;
  onDelete?: (block: PageBlock) => Promise<void> | void;
}

type StudioTab = "setup" | "blocks" | "preview";

/* ==================== Constants & Defaults ==================== */

const REPORT_KINDS: { id: ReportKind; label: string }[] = [
  { id: "pdf", label: "PDF" },
  { id: "html", label: "HTML" },
  { id: "markdown", label: "Markdown" },
  { id: "csv", label: "CSV" },
  { id: "json", label: "JSON" },
];

const THEMES: ReportDocTheme[] = ["invoice", "clean", "executive", "minimal", "mono"];
const PAGE_SIZES: ("letter" | "a4" | "legal")[] = ["letter", "a4", "legal"];
const ORIENTATIONS: ("portrait" | "landscape")[] = ["portrait", "landscape"];
const MARGINS: ReportMargins[] = ["compact", "normal", "wide"];
const VALUE_FORMATS: ReportValueFormat[] = ["text", "number", "currency", "percent", "date"];
const TABLE_AGGS: ReportTableAgg[] = ["none", "sum", "avg", "count", "min", "max"];
const ACCENT_SWATCHES = ["#1d4ed8", "#0f766e", "#7c3aed", "#be123c", "#c2410c", "#1f2937"];

const BLOCK_KINDS: { kind: ReportDocBlock["kind"]; label: string }[] = [
  { kind: "header", label: "Header" },
  { kind: "meta", label: "Meta pairs" },
  { kind: "text", label: "Text" },
  { kind: "table", label: "Table" },
  { kind: "calculations", label: "Calculations" },
  { kind: "equation", label: "Equation" },
  { kind: "divider", label: "Divider" },
  { kind: "items", label: "Items" },
];

let studioSeq = 0;
function makeStudioId(prefix: string): string {
  studioSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${studioSeq}`;
}

function defaultDocStyle(): ReportDocStyle {
  return {
    pageSize: "letter",
    orientation: "portrait",
    margins: "normal",
    theme: "clean",
    fontFamily: "sans",
    fontSize: 10,
    accentColor: "#1d4ed8",
    currencySymbol: "$",
    showPageNumbers: true,
    headerText: "",
    footerText: "Generated from {{page}} · {{today}}",
  };
}

function defaultReportSpec(): ReportDocSpec {
  return {
    version: 2,
    params: [],
    sources: [{ id: "src_items", name: "items" }],
    style: defaultDocStyle(),
    blocks: [
      {
        id: "b_header",
        kind: "header",
        title: "{{report}}",
        subtitle: "{{page}} · {{today}}",
        align: "left",
        showAccentBar: true,
      },
      {
        id: "b_table",
        kind: "table",
        sourceId: "src_items",
        striped: true,
        columns: [
          {
            id: "col_title",
            label: "Name",
            mode: "field",
            field: "title",
            format: "text",
            align: "left",
            summary: "none",
          },
        ],
        emptyText: "No entries matched this report.",
      },
    ],
  };
}

function blankBlock(kind: ReportDocBlock["kind"], defaultSourceId: string): ReportDocBlock {
  const id = makeStudioId("b");
  switch (kind) {
    case "header":
      return { id, kind, title: "{{report}}", subtitle: "{{today}}", align: "left", showAccentBar: true };
    case "meta":
      return {
        id,
        kind,
        leftHeading: "Details",
        leftPairs: [{ label: "Date", value: "{{today}}" }],
        rightHeading: "",
        rightPairs: [],
      };
    case "text":
      return { id, kind, heading: "Summary", markdown: "" };
    case "table":
      return {
        id,
        kind,
        heading: "Items",
        sourceId: defaultSourceId,
        striped: true,
        columns: [
          {
            id: makeStudioId("col"),
            label: "Name",
            mode: "field",
            field: "title",
            format: "text",
            align: "left",
            summary: "count",
          },
        ],
        emptyText: "No rows matched.",
      };
    case "calculations":
      return {
        id,
        kind,
        heading: "Totals",
        layout: "kpis",
        rows: [
          {
            id: makeStudioId("calc"),
            key: "total_items",
            label: "Total items",
            expr: "count",
            format: "number",
            emphasize: true,
          },
        ],
      };
    case "equation":
      return {
        id,
        kind,
        label: "Formula",
        math: "total = subtotal * (1 + tax)",
        evalExpr: "",
        format: "number",
        showEvaluated: true,
      };
    case "divider":
      return { id, kind, style: "line" };
    case "items":
      return {
        id,
        kind,
        heading: "Entries",
        sourceId: defaultSourceId,
        fields: "*",
        showBody: true,
        layout: "cards",
        emptyText: "No items matched.",
      };
  }
}

function parseReportBlockFull(block?: PageBlock | null): {
  name: string;
  kind: ReportKind;
  docSpec: ReportDocSpec;
} {
  if (block && block.kind === "report") {
    const cfg = parseFlatDcf(block.config_dcf);
    if (cfg.report_json) {
      try {
        const p = JSON.parse(cfg.report_json) as {
          name?: string;
          kind?: ReportKind;
          docSpec?: ReportDocSpec;
        };
        const kind: ReportKind = REPORT_KINDS.some((k) => k.id === p.kind)
          ? (p.kind as ReportKind)
          : "pdf";
        const spec =
          p.docSpec && p.docSpec.version === 2
            ? {
                ...defaultReportSpec(),
                ...p.docSpec,
                style: { ...defaultDocStyle(), ...(p.docSpec.style ?? {}) },
                params: Array.isArray(p.docSpec.params) ? p.docSpec.params : [],
                sources: Array.isArray(p.docSpec.sources) ? p.docSpec.sources : [],
                blocks: Array.isArray(p.docSpec.blocks) ? p.docSpec.blocks : [],
              }
            : defaultReportSpec();
        return { name: p.name || cfg.title || "Untitled report", kind, docSpec: spec };
      } catch {
        // fallback below
      }
    }
  }
  return { name: "New Report", kind: "pdf", docSpec: defaultReportSpec() };
}

/* ==================== Live Evaluation & Rendering Engine ==================== */

type EvalVal = string | number | boolean | null;

function toNum(v: EvalVal | undefined): number {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string") {
    const cleaned = v.trim().replace(/[$€£¥₹,\s%]/g, "");
    if (!cleaned) return NaN;
    return Number(cleaned);
  }
  return NaN;
}

function readNodeProp(node: TrackrNode, field: string): EvalVal {
  const f = field.trim();
  if (!f) return null;
  const low = f.toLowerCase();
  if (low === "title" || low === "name") return node.title;
  if (low === "id") return node.id;
  if (low === "updated_at") return node.updated_at;
  if (low === "body" || low === "body_md") return node.body_md;
  if (node.props && Object.prototype.hasOwnProperty.call(node.props, f)) {
    return node.props[f] as PropValue;
  }
  for (const [k, v] of Object.entries(node.props ?? {})) {
    if (k.toLowerCase() === low) return v;
  }
  return null;
}

function formatVal(raw: EvalVal, format: ReportValueFormat, sym = "$"): string {
  if (raw === null || raw === undefined || raw === "") {
    return format === "currency" ? `${sym}0.00` : "";
  }
  if (format === "currency") {
    const n = toNum(raw);
    if (!Number.isFinite(n)) return String(raw);
    const neg = n < 0 ? "-" : "";
    const abs = Math.abs(n).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return `${neg}${sym}${abs}`;
  }
  if (format === "number") {
    const n = toNum(raw);
    if (!Number.isFinite(n)) return String(raw);
    return Number.isInteger(n)
      ? n.toLocaleString()
      : n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
  if (format === "percent") {
    const n = toNum(raw);
    if (!Number.isFinite(n)) return String(raw);
    return `${Number.isInteger(n) ? n : Math.round(n * 100) / 100}%`;
  }
  if (format === "date") {
    const s = String(raw).trim();
    const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : s;
  }
  if (typeof raw === "boolean") return raw ? "Yes" : "No";
  if (typeof raw === "number") {
    return Number.isInteger(raw) ? String(raw) : String(Math.round(raw * 100) / 100);
  }
  return String(raw);
}

/** Safe recursive-descent expression evaluator for report formulas & calculations. */
function evalExpression(
  expr: string,
  vars: Record<string, EvalVal>,
  sourcesByName: Record<string, TrackrNode[]>,
  row?: TrackrNode,
): { ok: true; value: EvalVal } | { ok: false; error: string } {
  const src = expr.trim();
  if (!src) return { ok: true, value: "" };

  type Tok =
    | { t: "num"; v: number }
    | { t: "str"; v: string }
    | { t: "id"; v: string }
    | { t: "op"; v: string };

  const tokens: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      const n = Number(src.slice(i, j));
      if (!Number.isFinite(n)) return { ok: false, error: "Invalid number" };
      tokens.push({ t: "num", v: n });
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      i++;
      let s = "";
      while (i < src.length && src[i] !== q) {
        if (src[i] === "\\" && i + 1 < src.length) {
          i++;
          s += src[i];
        } else {
          s += src[i];
        }
        i++;
      }
      i++;
      tokens.push({ t: "str", v: s });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_.]/.test(src[j])) j++;
      tokens.push({ t: "id", v: src.slice(i, j) });
      i = j;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === ">=" || two === "<=" || two === "==" || two === "!=") {
      tokens.push({ t: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/%(),><".includes(ch)) {
      tokens.push({ t: "op", v: ch });
      i++;
      continue;
    }
    return { ok: false, error: `Unexpected "${ch}"` };
  }

  let pos = 0;
  let exprDepth = 0;
  const MAX_EXPR_DEPTH = 64;
  const enterDepth = () => {
    exprDepth += 1;
    if (exprDepth > MAX_EXPR_DEPTH) {
      throw new Error("Expression exceeds maximum nesting depth");
    }
  };
  const leaveDepth = () => {
    exprDepth = Math.max(0, exprDepth - 1);
  };
  const peek = (): Tok | undefined => tokens[pos];
  const consume = (): Tok | undefined => tokens[pos++];

  const lookupSource = (name: string): TrackrNode[] | undefined => {
    const low = name.trim().toLowerCase();
    for (const [k, rows] of Object.entries(sourcesByName)) {
      if (k.toLowerCase() === low) return rows;
    }
    return undefined;
  };

  const resolveIdent = (name: string): EvalVal => {
    if (row) {
      const rv = readNodeProp(row, name);
      if (rv !== null) return rv;
    }
    if (Object.prototype.hasOwnProperty.call(vars, name)) return vars[name];
    const low = name.toLowerCase();
    const norm = low.replace(/[\s_-]+/g, "");
    for (const [k, v] of Object.entries(vars)) {
      const kl = k.toLowerCase();
      if (kl === low || kl.replace(/[\s_-]+/g, "") === norm) return v;
    }
    return null;
  };

  const callFunc = (fnName: string, rawArgTokens: Tok[][]): EvalVal => {
    const fn = fnName.toLowerCase();
    const evalSub = (toks: Tok[]): EvalVal => {
      const savedPos = pos;
      const savedTokens = tokens.slice();
      tokens.length = 0;
      tokens.push(...toks);
      pos = 0;
      const val = parseCompare();
      tokens.length = 0;
      tokens.push(...savedTokens);
      pos = savedPos;
      return val;
    };

    if (fn === "sum" || fn === "avg" || fn === "min" || fn === "max" || fn === "count") {
      // Support sum(source.field) or sum(source, "field") or count(source)
      let rows: TrackrNode[] | undefined;
      let field = "";
      if (rawArgTokens.length === 1 && rawArgTokens[0].length === 1 && rawArgTokens[0][0].t === "id") {
        const parts = rawArgTokens[0][0].v.split(".");
        rows = lookupSource(parts[0]);
        field = parts.slice(1).join(".");
      } else if (rawArgTokens.length >= 2 && rawArgTokens[0].length === 1 && rawArgTokens[0][0].t === "id") {
        rows = lookupSource(rawArgTokens[0][0].v);
        const fTok = rawArgTokens[1];
        field =
          fTok.length === 1 && (fTok[0].t === "str" || fTok[0].t === "id")
            ? fTok[0].v
            : String(evalSub(fTok) ?? "");
      }
      if (rows) {
        if (fn === "count") {
          if (!field) return rows.length;
          return rows.filter((r) => {
            const v = readNodeProp(r, field);
            return v !== null && String(v).trim() !== "";
          }).length;
        }
        const nums = rows
          .map((r) => toNum(readNodeProp(r, field)))
          .filter(Number.isFinite);
        if (nums.length === 0) return 0;
        if (fn === "sum") return nums.reduce((a, b) => a + b, 0);
        if (fn === "avg") return nums.reduce((a, b) => a + b, 0) / nums.length;
        if (fn === "min") return Math.min(...nums);
        return Math.max(...nums);
      }
      const vals = rawArgTokens.map((a) => toNum(evalSub(a))).filter(Number.isFinite);
      if (fn === "count") return vals.length;
      if (vals.length === 0) return 0;
      if (fn === "sum") return vals.reduce((a, b) => a + b, 0);
      if (fn === "avg") return vals.reduce((a, b) => a + b, 0) / vals.length;
      if (fn === "min") return Math.min(...vals);
      return Math.max(...vals);
    }

    const args = rawArgTokens.map(evalSub);
    if (fn === "round") {
      const n = toNum(args[0]);
      // MOB-BUG-12: Clamp decimal places d to 0..10
      const d = Number.isFinite(toNum(args[1]))
        ? Math.min(10, Math.max(0, Math.round(toNum(args[1]))))
        : 0;
      const f = Math.pow(10, d);
      return Number.isFinite(n) ? Math.round(n * f) / f : 0;
    }
    if (fn === "regex" || fn === "matches") {
      // MOB-SEC-07: Guard regex against ReDoS
      const text = String(args[0] ?? "");
      const pat = String(args[1] ?? "");
      if (text.length > 4096 || !isSafeRegexPattern(pat)) return false;
      try {
        return new RegExp(pat, "i").test(text);
      } catch {
        return false;
      }
    }
    if (fn === "abs") {
      const n = toNum(args[0]);
      return Number.isFinite(n) ? Math.abs(n) : 0;
    }
    if (fn === "if") {
      return args[0] ? (args[1] ?? "") : (args[2] ?? "");
    }
    if (fn === "lower") return String(args[0] ?? "").toLowerCase();
    if (fn === "upper") return String(args[0] ?? "").toUpperCase();
    return 0;
  };

  function parseCompare(): EvalVal {
    enterDepth();
    try {
      let left = parseAddSub();
      while (
        peek()?.t === "op" &&
        ["==", "!=", ">", ">=", "<", "<="].includes((peek() as { t: "op"; v: string }).v)
      ) {
        const op = (consume() as { t: "op"; v: string }).v;
        const right = parseAddSub();
        const ln = toNum(left);
        const rn = toNum(right);
        const numeric = Number.isFinite(ln) && Number.isFinite(rn);
        if (op === "==") left = numeric ? ln === rn : String(left ?? "") === String(right ?? "");
        else if (op === "!=") left = numeric ? ln !== rn : String(left ?? "") !== String(right ?? "");
        else if (op === ">") left = numeric ? ln > rn : String(left ?? "") > String(right ?? "");
        else if (op === ">=") left = numeric ? ln >= rn : String(left ?? "") >= String(right ?? "");
        else if (op === "<") left = numeric ? ln < rn : String(left ?? "") < String(right ?? "");
        else left = numeric ? ln <= rn : String(left ?? "") <= String(right ?? "");
      }
      return left;
    } finally {
      leaveDepth();
    }
  }

  function parseAddSub(): EvalVal {
    let left = parseMulDiv();
    while (peek()?.t === "op" && ((peek() as { t: "op"; v: string }).v === "+" || (peek() as { t: "op"; v: string }).v === "-")) {
      const op = (consume() as { t: "op"; v: string }).v;
      const right = parseMulDiv();
      if (op === "+" && (typeof left === "string" || typeof right === "string") && (!Number.isFinite(toNum(left)) || !Number.isFinite(toNum(right)))) {
        left = `${left ?? ""}${right ?? ""}`;
      } else {
        const ln = toNum(left);
        const rn = toNum(right);
        left = op === "+" ? (Number.isFinite(ln) ? ln : 0) + (Number.isFinite(rn) ? rn : 0) : (Number.isFinite(ln) ? ln : 0) - (Number.isFinite(rn) ? rn : 0);
      }
    }
    return left;
  }

  function parseMulDiv(): EvalVal {
    let left = parseUnary();
    while (
      peek()?.t === "op" &&
      ["*", "/", "%"].includes((peek() as { t: "op"; v: string }).v)
    ) {
      const op = (consume() as { t: "op"; v: string }).v;
      const right = parseUnary();
      const ln = toNum(left);
      const rn = toNum(right);
      if (op === "*") left = (Number.isFinite(ln) ? ln : 0) * (Number.isFinite(rn) ? rn : 0);
      else if (op === "/") left = rn ? (Number.isFinite(ln) ? ln : 0) / rn : 0;
      else left = rn ? (Number.isFinite(ln) ? ln : 0) % rn : 0;
    }
    return left;
  }

  function parseUnary(): EvalVal {
    enterDepth();
    try {
      if (peek()?.t === "op" && (peek() as { t: "op"; v: string }).v === "-") {
        consume();
        const val = parseUnary();
        const n = toNum(val);
        return Number.isFinite(n) ? -n : 0;
      }
      if (peek()?.t === "op" && (peek() as { t: "op"; v: string }).v === "+") {
        consume();
        return parseUnary();
      }
      return parsePrimary();
    } finally {
      leaveDepth();
    }
  }

  function parsePrimary(): EvalVal {
    const tok = peek();
    if (!tok) return null;
    if (tok.t === "num") {
      consume();
      return tok.v;
    }
    if (tok.t === "str") {
      consume();
      return tok.v;
    }
    if (tok.t === "op" && tok.v === "(") {
      consume();
      const val = parseCompare();
      if (peek()?.t === "op" && (peek() as { t: "op"; v: string }).v === ")") consume();
      return val;
    }
    if (tok.t === "id") {
      consume();
      if (tok.v === "true") return true;
      if (tok.v === "false") return false;
      if (peek()?.t === "op" && (peek() as { t: "op"; v: string }).v === "(") {
        consume(); // '('
        const argGroups: Tok[][] = [];
        let cur: Tok[] = [];
        let depth = 0;
        while (peek()) {
          const t = consume()!;
          if (t.t === "op" && t.v === "(") {
            depth++;
            cur.push(t);
          } else if (t.t === "op" && t.v === ")") {
            if (depth === 0) {
              if (cur.length > 0) argGroups.push(cur);
              break;
            }
            depth--;
            cur.push(t);
          } else if (t.t === "op" && t.v === "," && depth === 0) {
            argGroups.push(cur);
            cur = [];
          } else {
            cur.push(t);
          }
        }
        return callFunc(tok.v, argGroups);
      }
      return resolveIdent(tok.v);
    }
    return null;
  }

  try {
    const value = parseCompare();
    return { ok: true, value };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Eval error" };
  }
}

function interpolateText(
  text: string,
  vars: Record<string, EvalVal>,
  sourcesByName: Record<string, TrackrNode[]>,
): string {
  return (text || "").replace(/\{\{([^}]+)\}\}/g, (_, rawExpr: string) => {
    const res = evalExpression(rawExpr, vars, sourcesByName);
    if (!res.ok || res.value === null || res.value === undefined) return "";
    return String(res.value);
  });
}

function resolveCollectionNodesMobile(
  colBlk: PageBlock,
  allNodes: TrackrNode[],
): TrackrNode[] {
  const cfg = parseFlatDcf(colBlk.config_dcf);
  const tag = (cfg.collection_tag || "").trim();
  const model = (cfg.model || "").trim();
  const scope = (cfg.scope || "").trim();

  const live = allNodes.filter((n) => !isTrashedNode(n) && !isTemplateNode(n));
  if (tag) {
    return live.filter((n) => String(n.props?._collection ?? "").trim() === tag);
  }
  if (scope === "global" && model) {
    return live.filter((n) => (n.models ?? []).includes(model));
  }
  const direct = live.filter((n) => n.parent_id === colBlk.container_id);
  if (model) {
    return direct.filter((n) => (n.models ?? []).includes(model));
  }
  return direct;
}

function resolveSourceRows(
  src: ReportDataSource,
  page: TrackrNode | null,
  allNodes: TrackrNode[],
  allBlocks: PageBlock[],
  params: Record<string, string>,
): { rows: TrackrNode[]; error?: string } {
  let rows: TrackrNode[] = [];
  const colBlk =
    src.collectionBlockId !== undefined
      ? allBlocks.find((b) => b.id === src.collectionBlockId)
      : src.collectionTag
        ? allBlocks.find(
            (b) =>
              isCollectionBlock(b) &&
              (parseFlatDcf(b.config_dcf).collection_tag || "").trim() === src.collectionTag!.trim(),
          )
        : undefined;

  if (src.collectionBlockId !== undefined && !colBlk) {
    return { rows: [], error: `Collection for source "${src.name}" was deleted.` };
  }
  if (colBlk) {
    rows = resolveCollectionNodesMobile(colBlk, allNodes);
  } else {
    rows = allNodes.filter(
      (n) =>
        (!page || n.parent_id === page.id) &&
        !isTemplateNode(n) &&
        !isTrashedNode(n),
    );
    if (src.collectionTag?.trim()) {
      const tag = src.collectionTag.trim();
      rows = rows.filter((n) => String(n.props?._collection ?? "").trim() === tag);
    }
  }

  // Date field filter
  if (src.dateField?.trim()) {
    const df = src.dateField.trim();
    const startVal = (src.startDateParam ? params[src.startDateParam] : "")?.trim().slice(0, 10) ?? "";
    const endVal = (src.endDateParam ? params[src.endDateParam] : "")?.trim().slice(0, 10) ?? "";
    if (startVal || endVal) {
      rows = rows.filter((n) => {
        const raw = String(readNodeProp(n, df) ?? "").trim().slice(0, 10);
        if (!raw) return false;
        if (startVal && raw < startVal) return false;
        if (endVal && raw > endVal) return false;
        return true;
      });
    }
  }

  // Single-field filter
  if (src.filterField?.trim()) {
    const ff = src.filterField.trim();
    const expectedRaw = src.filterParam
      ? (params[src.filterParam] ?? "").trim()
      : (src.filterValue ?? "").trim();
    const expected = expectedRaw.toLowerCase();
    if (expected && expected !== "all" && expected !== "*") {
      rows = rows.filter(
        (n) => String(readNodeProp(n, ff) ?? "").trim().toLowerCase() === expected,
      );
    }
  }

  // Filter rules
  if (Array.isArray(src.filterRules)) {
    for (const rule of src.filterRules) {
      const rf = (rule.field || "").trim();
      if (!rf) continue;
      if (rule.op === "is_empty") {
        rows = rows.filter((n) => String(readNodeProp(n, rf) ?? "").trim() === "");
        continue;
      }
      if (rule.op === "is_not_empty") {
        rows = rows.filter((n) => String(readNodeProp(n, rf) ?? "").trim() !== "");
        continue;
      }
      const expectedRaw = rule.param
        ? (params[rule.param] ?? "").trim()
        : (rule.value ?? "").trim();
      const expectedLow = expectedRaw.toLowerCase();
      if (!expectedRaw || (rule.param && (expectedLow === "all" || expectedLow === "*"))) continue;
      rows = rows.filter((n) => {
        const actualRaw = String(readNodeProp(n, rf) ?? "").trim();
        const actualLow = actualRaw.toLowerCase();
        if (rule.op === "is") return actualLow === expectedLow;
        if (rule.op === "is_not") return actualLow !== expectedLow;
        if (rule.op === "contains") return actualLow.includes(expectedLow);
        if (rule.op === "not_contains") return !actualLow.includes(expectedLow);
        const an = toNum(actualRaw);
        const en = toNum(expectedRaw);
        const cmp =
          Number.isFinite(an) && Number.isFinite(en)
            ? an - en
            : actualRaw.localeCompare(expectedRaw);
        if (rule.op === "gt") return cmp > 0;
        if (rule.op === "gte") return cmp >= 0;
        if (rule.op === "lt") return cmp < 0;
        return cmp <= 0;
      });
    }
  }

  // Sort
  if (src.sortField?.trim()) {
    const sf = src.sortField.trim();
    const mult = src.sortDir === "desc" ? -1 : 1;
    rows = [...rows].sort((a, b) => {
      const av = String(readNodeProp(a, sf) ?? "").trim();
      const bv = String(readNodeProp(b, sf) ?? "").trim();
      if (av === bv) return a.id - b.id;
      if (!av) return 1;
      if (!bv) return -1;
      const an = toNum(av);
      const bn = toNum(bv);
      if (Number.isFinite(an) && Number.isFinite(bn)) return (an - bn) * mult;
      return av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" }) * mult;
    });
  }

  return { rows };
}

interface EvaluatedContext {
  vars: Record<string, EvalVal>;
  sourcesById: Record<string, TrackrNode[]>;
  sourcesByName: Record<string, TrackrNode[]>;
  sourceErrors: Record<string, string>;
  calcResults: Record<string, { value: EvalVal; formatted: string; error?: string }>;
  currencySymbol: string;
  totalRows: number;
}

function evaluateSpec(
  spec: ReportDocSpec,
  reportName: string,
  page: TrackrNode | null,
  allNodes: TrackrNode[],
  allBlocks: PageBlock[],
  runtimeParams: Record<string, string>,
): EvaluatedContext {
  const sourcesById: Record<string, TrackrNode[]> = {};
  const sourcesByName: Record<string, TrackrNode[]> = {};
  const sourceErrors: Record<string, string> = {};
  const covered = new Set<number>();

  for (const src of spec.sources) {
    const { rows, error } = resolveSourceRows(src, page, allNodes, allBlocks, runtimeParams);
    if (error) sourceErrors[src.id] = error;
    sourcesById[src.id] = rows;
    sourcesByName[src.name || src.id] = rows;
    for (const r of rows) covered.add(r.id);
  }

  const vars: Record<string, EvalVal> = {
    today: todayIso(),
    month_start: monthStartIso(),
    page: page?.title ?? "Workspace",
    report: reportName,
    count: covered.size,
  };
  for (const [k, v] of Object.entries(runtimeParams)) {
    const t = v.trim();
    const def = spec.params.find((p) => p.key === k);
    if (def?.type === "number" && t && Number.isFinite(Number(t))) {
      vars[k] = Number(t);
    } else if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(t)) {
      vars[k] = Number(t);
    } else {
      vars[k] = v;
    }
  }

  const sym = spec.style.currencySymbol || "$";
  const calcResults: Record<string, { value: EvalVal; formatted: string; error?: string }> = {};

  for (const blk of spec.blocks) {
    if (blk.kind !== "calculations") continue;
    for (const row of blk.rows) {
      const res = evalExpression(row.expr, vars, sourcesByName);
      if (res.ok) {
        calcResults[row.id] = {
          value: res.value,
          formatted: formatVal(res.value, row.format, sym),
        };
        if (row.key.trim()) vars[row.key.trim()] = res.value;
      } else {
        calcResults[row.id] = { value: null, formatted: `ERR: ${res.error}`, error: res.error };
      }
    }
  }

  return {
    vars,
    sourcesById,
    sourcesByName,
    sourceErrors,
    calcResults,
    currencySymbol: sym,
    totalRows: covered.size,
  };
}

function evalTableBlock(
  blk: Extract<ReportDocBlock, { kind: "table" }>,
  ctx: EvaluatedContext,
) {
  const ids = Object.keys(ctx.sourcesById);
  const srcId = !blk.sourceId && ids.length === 1 ? ids[0] : blk.sourceId;
  const sourceRows = ctx.sourcesById[srcId] ?? [];
  const error = !ctx.sourcesById[srcId]
    ? "Select a valid data source for this table."
    : ctx.sourceErrors[srcId];
  const headers = blk.columns.map((c) => c.label || c.field || "Column");
  const rows: { cells: string[]; rawVals: EvalVal[] }[] = [];

  for (const n of sourceRows) {
    const rawVals: EvalVal[] = [];
    const cells: string[] = [];
    for (const col of blk.columns) {
      let val: EvalVal = null;
      if (col.mode === "formula") {
        const r = evalExpression(col.formula ?? "", ctx.vars, ctx.sourcesByName, n);
        val = r.ok ? r.value : "ERR";
      } else {
        val = readNodeProp(n, col.field ?? "title");
      }
      rawVals.push(val);
      cells.push(formatVal(val, col.format, ctx.currencySymbol));
    }
    rows.push({ cells, rawVals });
  }

  const hasSummary = blk.columns.some((c) => c.summary && c.summary !== "none");
  const summaries = blk.columns.map((col, ci) => {
    if (!col.summary || col.summary === "none") return "";
    if (col.summary === "count") return String(rows.length);
    const nums = rows
      .map((r) => toNum(r.rawVals[ci]))
      .filter(Number.isFinite);
    if (nums.length === 0) return "";
    let agg = 0;
    if (col.summary === "sum") agg = nums.reduce((a, b) => a + b, 0);
    else if (col.summary === "avg") agg = nums.reduce((a, b) => a + b, 0) / nums.length;
    else if (col.summary === "min") agg = Math.min(...nums);
    else agg = Math.max(...nums);
    const fmt = col.format === "text" || col.format === "date" ? "number" : col.format;
    return formatVal(agg, fmt, ctx.currencySymbol);
  });

  return { headers, rows, summaries, hasSummary, error };
}

function evalItemsBlock(
  blk: Extract<ReportDocBlock, { kind: "items" }>,
  ctx: EvaluatedContext,
) {
  const ids = Object.keys(ctx.sourcesById);
  const srcId = !blk.sourceId && ids.length === 1 ? ids[0] : blk.sourceId;
  const sourceRows = ctx.sourcesById[srcId] ?? [];
  const chosen = parseCsvStrings(blk.fields);

  return sourceRows.map((n) => {
    const keys = chosen.includes("*")
      ? Object.keys(n.props ?? {}).filter((k) => !isInternalPropKey(k))
      : chosen;
    const fields: { label: string; value: string }[] = [];
    for (const k of keys) {
      const v = readNodeProp(n, k);
      if (v === null || v === "") continue;
      fields.push({ label: k, value: typeof v === "boolean" ? (v ? "Yes" : "No") : String(v) });
    }
    return {
      title: n.title || `Page #${n.id}`,
      fields,
      body: blk.showBody ? (n.body_md || "").trim() : "",
    };
  });
}

function csvCell(v: string): string {
  // MOB-SEC-08: Neutralize CSV formula prefixes to prevent spreadsheet formula injection
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  if (/[",\n\r]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
  return safe;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderExportOutput(
  kind: ReportKind,
  name: string,
  spec: ReportDocSpec,
  page: TrackrNode | null,
  ctx: EvaluatedContext,
  runtimeParams: Record<string, string>,
): string {
  if (kind === "json") {
    const tables = spec.blocks
      .filter((b): b is Extract<ReportDocBlock, { kind: "table" }> => b.kind === "table")
      .map((b) => {
        const td = evalTableBlock(b, ctx);
        return {
          heading: b.heading || "Table",
          columns: td.headers,
          rows: td.rows.map((r) =>
            Object.fromEntries(td.headers.map((h, i) => [h, r.rawVals[i]])),
          ),
          ...(td.hasSummary
            ? { summary: Object.fromEntries(td.headers.map((h, i) => [h, td.summaries[i]])) }
            : {}),
        };
      });
    const calculations = Object.fromEntries(
      spec.blocks
        .filter((b): b is Extract<ReportDocBlock, { kind: "calculations" }> => b.kind === "calculations")
        .flatMap((b) =>
          b.rows.map((r) => [
            r.key || r.label,
            { label: r.label, value: ctx.calcResults[r.id]?.value, formatted: ctx.calcResults[r.id]?.formatted },
          ]),
        ),
    );
    return JSON.stringify(
      {
        report: name,
        page: page?.title ?? "",
        generated_at: new Date().toISOString(),
        params: runtimeParams,
        tables,
        calculations,
      },
      null,
      2,
    );
  }

  if (kind === "csv") {
    const firstTable = spec.blocks.find(
      (b): b is Extract<ReportDocBlock, { kind: "table" }> => b.kind === "table",
    );
    if (firstTable) {
      const td = evalTableBlock(firstTable, ctx);
      const lines = [td.headers.map(csvCell).join(",")];
      for (const r of td.rows) lines.push(r.cells.map(csvCell).join(","));
      if (td.hasSummary) lines.push(td.summaries.map(csvCell).join(","));
      return lines.join("\n");
    }
    return "No table block configured";
  }

  if (kind === "markdown") {
    const parts: string[] = [];
    for (const blk of spec.blocks) {
      if (blk.kind === "header") {
        parts.push(`# ${interpolateText(blk.title, ctx.vars, ctx.sourcesByName)}`);
        if (blk.subtitle) parts.push(`_${interpolateText(blk.subtitle, ctx.vars, ctx.sourcesByName)}_`);
        parts.push("");
      } else if (blk.kind === "meta") {
        for (const p of [...blk.leftPairs, ...blk.rightPairs]) {
          parts.push(`- **${p.label}:** ${interpolateText(p.value, ctx.vars, ctx.sourcesByName)}`);
        }
        parts.push("");
      } else if (blk.kind === "text") {
        if (blk.heading) parts.push(`## ${interpolateText(blk.heading, ctx.vars, ctx.sourcesByName)}`);
        parts.push(interpolateText(blk.markdown, ctx.vars, ctx.sourcesByName), "");
      } else if (blk.kind === "table") {
        if (blk.heading) parts.push(`## ${interpolateText(blk.heading, ctx.vars, ctx.sourcesByName)}`);
        const td = evalTableBlock(blk, ctx);
        const clean = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
        parts.push(`| ${td.headers.map(clean).join(" | ")} |`);
        parts.push(`| ${td.headers.map(() => "---").join(" | ")} |`);
        for (const r of td.rows) parts.push(`| ${r.cells.map(clean).join(" | ")} |`);
        if (td.hasSummary) {
          parts.push(`| ${td.summaries.map((s) => (s ? `**${clean(s)}**` : "")).join(" | ")} |`);
        }
        parts.push("");
      } else if (blk.kind === "calculations") {
        if (blk.heading) parts.push(`## ${interpolateText(blk.heading, ctx.vars, ctx.sourcesByName)}`);
        for (const r of blk.rows) {
          const val = ctx.calcResults[r.id]?.formatted ?? "";
          parts.push(r.emphasize ? `- **${r.label}: ${val}**` : `- ${r.label}: ${val}`);
        }
        parts.push("");
      } else if (blk.kind === "equation") {
        const evalSuffix =
          blk.showEvaluated && blk.evalExpr
            ? (() => {
                const ev = evalExpression(blk.evalExpr, ctx.vars, ctx.sourcesByName);
                return ev.ok
                  ? ` = ${formatVal(ev.value, blk.format ?? "number", ctx.currencySymbol)}`
                  : "";
              })()
            : "";
        parts.push(`> **${blk.label || "Formula"}:** \`${blk.math}${evalSuffix}\``, "");
      } else if (blk.kind === "divider") {
        parts.push("---", "");
      } else if (blk.kind === "items") {
        if (blk.heading) parts.push(`## ${interpolateText(blk.heading, ctx.vars, ctx.sourcesByName)}`);
        const items = evalItemsBlock(blk, ctx);
        for (const it of items) {
          parts.push(`### ${it.title}`);
          for (const f of it.fields) parts.push(`- **${f.label}:** ${f.value}`);
          if (it.body) parts.push("", it.body);
          parts.push("");
        }
      }
    }
    return parts.join("\n");
  }

  // HTML (used for both html and pdf)
  // MOB-SEC-08: Validate accentColor as strict hex before interpolating into CSS
  const rawAccent = (spec.style.accentColor || "").trim();
  const accent = /^#[0-9a-fA-F]{3,8}$/.test(rawAccent) ? rawAccent : "#1d4ed8";
  const bodyParts: string[] = [];
  for (const blk of spec.blocks) {
    if (blk.kind === "header") {
      bodyParts.push(
        `<header style="border-bottom:2px solid ${escapeHtml(accent)};padding-bottom:12px;margin-bottom:16px"><h1>${escapeHtml(
          interpolateText(blk.title, ctx.vars, ctx.sourcesByName),
        )}</h1>${
          blk.subtitle
            ? `<p style="color:#666">${escapeHtml(interpolateText(blk.subtitle, ctx.vars, ctx.sourcesByName))}</p>`
            : ""
        }</header>`,
      );
    } else if (blk.kind === "meta") {
      const pairs = [...blk.leftPairs, ...blk.rightPairs]
        .map(
          (p) =>
            `<div><strong>${escapeHtml(p.label)}:</strong> ${escapeHtml(
              interpolateText(p.value, ctx.vars, ctx.sourcesByName),
            )}</div>`,
        )
        .join("");
      bodyParts.push(`<section style="margin-bottom:16px">${pairs}</section>`);
    } else if (blk.kind === "text") {
      bodyParts.push(
        `<section style="margin-bottom:16px">${
          blk.heading ? `<h2>${escapeHtml(interpolateText(blk.heading, ctx.vars, ctx.sourcesByName))}</h2>` : ""
        }<p>${escapeHtml(interpolateText(blk.markdown, ctx.vars, ctx.sourcesByName)).replace(/\n/g, "<br/>")}</p></section>`,
      );
    } else if (blk.kind === "table") {
      const td = evalTableBlock(blk, ctx);
      const th = td.headers.map((h) => `<th style="text-align:left;padding:6px 8px;border-bottom:2px solid ${escapeHtml(accent)}">${escapeHtml(h)}</th>`).join("");
      const trs = td.rows
        .map(
          (r) =>
            `<tr>${r.cells.map((c) => `<td style="padding:6px 8px;border-bottom:1px solid #e5e7eb">${escapeHtml(c)}</td>`).join("")}</tr>`,
        )
        .join("");
      const tfoot = td.hasSummary
        ? `<tfoot><tr>${td.summaries.map((s) => `<td style="padding:6px 8px;font-weight:700">${escapeHtml(s)}</td>`).join("")}</tr></tfoot>`
        : "";
      bodyParts.push(
        `<section style="margin-bottom:18px">${
          blk.heading ? `<h2>${escapeHtml(interpolateText(blk.heading, ctx.vars, ctx.sourcesByName))}</h2>` : ""
        }<table style="width:100%;border-collapse:collapse"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody>${tfoot}</table></section>`,
      );
    } else if (blk.kind === "calculations") {
      const rowsHtml = blk.rows
        .map(
          (r) =>
            `<div style="display:flex;justify-content:space-between;padding:4px 0;font-weight:${r.emphasize ? "700" : "400"}"><span>${escapeHtml(
              r.label,
            )}</span><span>${escapeHtml(ctx.calcResults[r.id]?.formatted ?? "")}</span></div>`,
        )
        .join("");
      bodyParts.push(
        `<section style="margin-bottom:16px">${
          blk.heading ? `<h2>${escapeHtml(interpolateText(blk.heading, ctx.vars, ctx.sourcesByName))}</h2>` : ""
        }${rowsHtml}</section>`,
      );
    } else if (blk.kind === "equation") {
      bodyParts.push(
        `<blockquote style="border-left:3px solid ${escapeHtml(accent)};padding-left:10px;margin:12px 0"><strong>${escapeHtml(
          blk.label || "Formula",
        )}:</strong> <code>${escapeHtml(blk.math)}</code></blockquote>`,
      );
    } else if (blk.kind === "divider") {
      bodyParts.push(`<hr style="border:none;border-top:1px ${blk.style === "dashed" ? "dashed" : "solid"} #d1d5db;margin:16px 0"/>`);
    } else if (blk.kind === "items") {
      const items = evalItemsBlock(blk, ctx)
        .map(
          (it) =>
            `<article style="margin-bottom:12px"><h3>${escapeHtml(it.title)}</h3>${it.fields
              .map((f) => `<div><strong>${escapeHtml(f.label)}:</strong> ${escapeHtml(f.value)}</div>`)
              .join("")}${it.body ? `<p>${escapeHtml(it.body)}</p>` : ""}</article>`,
        )
        .join("");
      bodyParts.push(
        `<section style="margin-bottom:16px">${
          blk.heading ? `<h2>${escapeHtml(interpolateText(blk.heading, ctx.vars, ctx.sourcesByName))}</h2>` : ""
        }${items}</section>`,
      );
    }
  }
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(name)}</title></head><body style="font-family:system-ui,sans-serif;max-width:800px;margin:24px auto;padding:0 16px;color:#111">${bodyParts.join("")}</body></html>`;
}

/* ==================== Component ==================== */

export function ReportStudioModal({
  visible,
  existingBlock,
  page,
  allNodes,
  allBlocks,
  server,
  workspaceId,
  onClose,
  onSave,
  onDelete,
}: ReportStudioModalProps) {
  const { theme } = useTheme();
  const [tab, setTab] = useState<StudioTab>("setup");
  const [name, setName] = useState("New Report");
  const [kind, setKind] = useState<ReportKind>("pdf");
  const [spec, setSpec] = useState<ReportDocSpec>(defaultReportSpec);
  const [expandedBlockId, setExpandedBlockId] = useState<string | null>(null);
  const [runtimeParams, setRuntimeParams] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [renderingServer, setRenderingServer] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 3-step Quick Report Wizard state
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [wizSourceBlockId, setWizSourceBlockId] = useState<string>("");
  const [wizKind, setWizKind] = useState<ReportKind>("pdf");
  const [wizColsCsv, setWizColsCsv] = useState("title, status, updated_at");
  const [wizSummaryCol, setWizSummaryCol] = useState("");
  const [wizName, setWizName] = useState("");

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const [pickerState, setPickerState] = useState<{
    title: string;
    options: { value: string; label: string; sub?: string }[];
    selected: string;
    onPick: (val: string) => void;
  } | null>(null);

  useEffect(() => {
    if (!visible) return;
    const parsed = parseReportBlockFull(existingBlock);
    setTab("setup");
    setName(parsed.name);
    setKind(parsed.kind);
    setSpec(parsed.docSpec);
    setExpandedBlockId(parsed.docSpec.blocks[0]?.id ?? null);
    setError("");
    setSaving(false);

    const today = todayIso();
    const mStart = monthStartIso();
    const defaults: Record<string, string> = {};
    for (const p of parsed.docSpec.params) {
      defaults[p.key] = (p.defaultValue ?? "")
        .replace(/\{\{\s*today\s*\}\}/gi, today)
        .replace(/\{\{\s*month_start\s*\}\}/gi, mStart);
    }
    setRuntimeParams(defaults);
  }, [visible, existingBlock]);

  const pageTitleById = useMemo(() => {
    const map = new Map<number, string>();
    if (!visible) return map;
    for (const n of allNodes) map.set(n.id, n.title || `Page #${n.id}`);
    return map;
  }, [visible, allNodes]);

  const collectionOptions = useMemo(() => {
    if (!visible) return [];
    return allBlocks
      .filter((b) => isCollectionBlock(b))
      .map((b) => {
        const cfg = parseFlatDcf(b.config_dcf);
        return {
          value: String(b.id),
          label: cfg.title || cfg.collection_tag || `Collection #${b.id}`,
          sub: pageTitleById.get(b.container_id)
            ? `on ${pageTitleById.get(b.container_id)}`
            : undefined,
        };
      });
  }, [visible, allBlocks, pageTitleById]);

  const evaluated = useMemo(() => {
    if (!visible) {
      return {
        vars: {},
        sourcesById: {},
        sourcesByName: {},
        sourceErrors: {},
        calcResults: {},
        currencySymbol: "$",
        totalRows: 0,
      };
    }
    const merged: Record<string, string> = {};
    const today = todayIso();
    const mStart = monthStartIso();
    for (const p of spec.params) {
      const def = (p.defaultValue ?? "")
        .replace(/\{\{\s*today\s*\}\}/gi, today)
        .replace(/\{\{\s*month_start\s*\}\}/gi, mStart);
      merged[p.key] = runtimeParams[p.key] !== undefined ? runtimeParams[p.key] : def;
    }
    return evaluateSpec(spec, name || "Report", page, allNodes, allBlocks, merged);
  }, [visible, spec, name, page, allNodes, allBlocks, runtimeParams]);

  // MOB-PERF-05: Memoize evaluated preview table blocks so typing doesn't recompute everything
  const previewTableById = useMemo(() => {
    const map: Record<string, ReturnType<typeof evalTableBlock>> = {};
    if (!visible || tab !== "preview") return map;
    for (const blk of spec.blocks) {
      if (blk.kind === "table") {
        map[blk.id] = evalTableBlock(blk, evaluated);
      }
    }
    return map;
  }, [visible, tab, spec.blocks, evaluated]);

  const updateBlock = (id: string, updater: (b: ReportDocBlock) => ReportDocBlock) => {
    setSpec((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b) => (b.id === id ? updater(b) : b)),
    }));
  };

  const moveBlock = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= spec.blocks.length) return;
    void Haptics.selectionAsync();
    setSpec((prev) => {
      const next = [...prev.blocks];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return { ...prev, blocks: next };
    });
  };

  const handleSave = async () => {
    const cleanName = name.trim();
    if (!cleanName) {
      setError("Give this report a name.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      const configDcf = encodeFlatDcf({
        title: cleanName,
        report_json: JSON.stringify({ name: cleanName, kind, docSpec: spec }),
      });
      await onSave(configDcf, existingBlock ?? undefined);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = () => {
    if (!existingBlock || !onDelete) return;
    Alert.alert(
      `Delete "${name || "report"}"?`,
      "This report block will be moved to Trash.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void (async () => {
              setSaving(true);
              try {
                await onDelete(existingBlock);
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

  const handleCopyOutput = async () => {
    const output = renderExportOutput(kind, name || "Report", spec, page, evaluated, runtimeParams);
    await Clipboard.setStringAsync(output);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setCopiedNotice(true);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => setCopiedNotice(false), 1800);
  };

  const handleServerRender = async () => {
    if (!server || !workspaceId || !existingBlock || renderingServer) return;
    setRenderingServer(true);
    setError("");
    let out: File | null = null;
    try {
      const res = await trackrApi.renderReport(server, workspaceId, existingBlock.id, {
        params: runtimeParams,
      });
      out = await writeTempExportFile(
        "studio",
        res.filename || `${name || "report"}.${kind}`,
        res.bytes,
      );
      await Share.share({ url: out.uri, title: res.filename });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Server render failed");
    } finally {
      cleanupTempExportFile(out);
      setRenderingServer(false);
    }
  };

  const applyQuickWizard = () => {
    const cols = parseCsvStrings(wizColsCsv);
    const chosenCols = cols.length > 0 ? cols : ["title", "updated_at"];
    const sumField = wizSummaryCol.trim().toLowerCase();
    const srcId = "src_items";
    const srcBlockNum = wizSourceBlockId ? Number(wizSourceBlockId) : undefined;
    const nextSpec: ReportDocSpec = {
      ...defaultReportSpec(),
      sources: [
        {
          id: srcId,
          name: "items",
          collectionBlockId: Number.isFinite(srcBlockNum) ? srcBlockNum : undefined,
        },
      ],
      blocks: [
        {
          id: makeStudioId("b_hdr"),
          kind: "header",
          title: "{{report}}",
          subtitle: "{{page}} · {{today}}",
          align: "left",
          showAccentBar: true,
        },
        {
          id: makeStudioId("b_tbl"),
          kind: "table",
          sourceId: srcId,
          heading: "Items",
          striped: true,
          columns: chosenCols.map((c) => ({
            id: makeStudioId("col"),
            label: c,
            mode: "field" as const,
            field: c,
            format: sumField && c.toLowerCase() === sumField ? ("number" as const) : ("text" as const),
            align: (sumField && c.toLowerCase() === sumField ? "right" : "left") as "left" | "center" | "right",
            summary: sumField && c.toLowerCase() === sumField ? ("sum" as const) : ("none" as const),
          })),
        },
      ],
    };
    if (wizName.trim()) setName(wizName.trim());
    setKind(wizKind);
    setSpec(nextSpec);
    setWizardOpen(false);
    setTab("preview");
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  const handleShareOutput = async () => {
    const output = renderExportOutput(kind, name || "Report", spec, page, evaluated, runtimeParams);
    try {
      await Share.share({
        title: `${name || "Report"} (${kind.toUpperCase()})`,
        message: output,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const accent = spec.style.accentColor || theme.accent;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <SafeAreaView style={[styles.root, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
        {/* Header */}
        <View style={[styles.header, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
          <Pressable onPress={onClose} style={styles.headerBtn} hitSlop={8}>
            <IconArrowLeft size={20} color={theme.textSoft} />
          </Pressable>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.headerTitle, { color: theme.text }]} numberOfLines={1}>
              {existingBlock ? "Report Studio" : "New Report"}
            </Text>
            <Text style={[styles.headerSub, { color: theme.textMuted }]} numberOfLines={1}>
              {kind.toUpperCase()} · {spec.blocks.length} blocks · {evaluated.totalRows} rows
            </Text>
          </View>
          {existingBlock && onDelete ? (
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

        {/* Sub-Tabs */}
        <View style={[styles.tabBar, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
          <View style={[styles.segmented, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
            {(
              [
                { id: "setup", label: "Setup", icon: IconSliders },
                { id: "blocks", label: `Blocks (${spec.blocks.length})`, icon: IconLayers },
                { id: "preview", label: "Run & Preview", icon: IconEye },
              ] as const
            ).map((t) => {
              const active = tab === t.id;
              const IconComp = t.icon;
              return (
                <Pressable
                  key={t.id}
                  style={[styles.segBtn, active && { backgroundColor: theme.accent }]}
                  onPress={() => setTab(t.id)}
                >
                  <IconComp size={13} color={active ? theme.accentText : theme.textSoft} />
                  <Text style={[styles.segTxt, { color: active ? theme.accentText : theme.textSoft }]}>
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}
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
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* ================= TAB 1: SETUP ================= */}
            {tab === "setup" ? (
              <>
                {/* 3-Step Quick Report Wizard Banner */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.accentBorder, gap: 8 }]}>
                  <View style={styles.rowBetween}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.label, { color: theme.accent, marginBottom: 2 }]}>
                        QUICK REPORT WIZARD
                      </Text>
                      <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                        Build a ready-to-export report in 3 quick steps.
                      </Text>
                    </View>
                    <Pressable
                      style={[
                        styles.choicePill,
                        { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                      ]}
                      onPress={() => {
                        setWizardStep(1);
                        setWizName(name || "Quick Report");
                        setWizKind(kind);
                        setWizSourceBlockId(collectionOptions[0]?.value ?? "");
                        setWizardOpen((v) => !v);
                      }}
                    >
                      <Text style={[styles.choicePillTxt, { color: theme.accent }]}>
                        {wizardOpen ? "Hide Wizard" : "Start Wizard"}
                      </Text>
                    </Pressable>
                  </View>
                  {wizardOpen && (
                    <View style={{ gap: 10, paddingTop: 6 }}>
                      <Text style={[styles.smallLabel, { color: theme.textSoft }]}>
                        Step {wizardStep} of 3:{" "}
                        {wizardStep === 1
                          ? "Pick Source & Format"
                          : wizardStep === 2
                            ? "Columns & Summary"
                            : "Name & Generate"}
                      </Text>
                      {wizardStep === 1 && (
                        <>
                          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                            <Pressable
                              onPress={() => setWizSourceBlockId("")}
                              style={[
                                styles.choicePill,
                                {
                                  backgroundColor: !wizSourceBlockId ? theme.accentBg : theme.bgInput,
                                  borderColor: !wizSourceBlockId ? theme.accent : theme.border,
                                },
                              ]}
                            >
                              <Text style={[styles.choicePillTxt, { color: !wizSourceBlockId ? theme.accent : theme.textSoft }]}>
                                This page&apos;s items
                              </Text>
                            </Pressable>
                            {collectionOptions.map((c) => (
                              <Pressable
                                key={c.value}
                                onPress={() => setWizSourceBlockId(c.value)}
                                style={[
                                  styles.choicePill,
                                  {
                                    backgroundColor: wizSourceBlockId === c.value ? theme.accentBg : theme.bgInput,
                                    borderColor: wizSourceBlockId === c.value ? theme.accent : theme.border,
                                  },
                                ]}
                              >
                                <Text style={[styles.choicePillTxt, { color: wizSourceBlockId === c.value ? theme.accent : theme.textSoft }]}>
                                  {c.label}
                                </Text>
                              </Pressable>
                            ))}
                          </ScrollView>
                          <View style={styles.pillRow}>
                            {REPORT_KINDS.map((rk) => (
                              <Pressable
                                key={rk.id}
                                onPress={() => setWizKind(rk.id)}
                                style={[
                                  styles.choicePill,
                                  {
                                    backgroundColor: wizKind === rk.id ? theme.accentBg : theme.bgInput,
                                    borderColor: wizKind === rk.id ? theme.accent : theme.border,
                                  },
                                ]}
                              >
                                <Text style={[styles.choicePillTxt, { color: wizKind === rk.id ? theme.accent : theme.textSoft }]}>
                                  {rk.label}
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                        </>
                      )}
                      {wizardStep === 2 && (
                        <>
                          <TextInput
                            style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                            value={wizColsCsv}
                            onChangeText={setWizColsCsv}
                            placeholder="Columns CSV (e.g. title, status, hours)"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                          <TextInput
                            style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                            value={wizSummaryCol}
                            onChangeText={setWizSummaryCol}
                            placeholder="Optional numeric column to SUM (e.g. hours)"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                        </>
                      )}
                      {wizardStep === 3 && (
                        <TextInput
                          style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                          value={wizName}
                          onChangeText={setWizName}
                          placeholder="Report name"
                          placeholderTextColor={theme.textDim}
                        />
                      )}
                      <View style={styles.rowBetween}>
                        <Pressable
                          disabled={wizardStep === 1}
                          onPress={() => setWizardStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3) : 1))}
                          style={[styles.choicePill, { borderColor: theme.border, opacity: wizardStep === 1 ? 0.4 : 1 }]}
                        >
                          <Text style={[styles.choicePillTxt, { color: theme.textSoft }]}>Back</Text>
                        </Pressable>
                        {wizardStep < 3 ? (
                          <Pressable
                            onPress={() => setWizardStep((s) => (s < 3 ? ((s + 1) as 1 | 2 | 3) : 3))}
                            style={[styles.choicePill, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                          >
                            <Text style={[styles.choicePillTxt, { color: theme.accentText }]}>Next →</Text>
                          </Pressable>
                        ) : (
                          <Pressable
                            onPress={applyQuickWizard}
                            style={[styles.choicePill, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                          >
                            <Text style={[styles.choicePillTxt, { color: theme.accentText }]}>Build & Preview</Text>
                          </Pressable>
                        )}
                      </View>
                    </View>
                  )}
                </View>

                {/* Report Name & Output Kind */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, gap: 10 }]}>
                  <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                    REPORT NAME & OUTPUT FORMAT
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                    ]}
                    value={name}
                    onChangeText={setName}
                    placeholder="e.g. Monthly Client Invoice"
                    placeholderTextColor={theme.textDim}
                  />
                  <View style={styles.pillRow}>
                    {REPORT_KINDS.map((rk) => {
                      const active = kind === rk.id;
                      return (
                        <Pressable
                          key={rk.id}
                          style={[
                            styles.choicePill,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accent : theme.border,
                            },
                          ]}
                          onPress={() => setKind(rk.id)}
                        >
                          <IconFileText size={12} color={active ? theme.accent : theme.textSoft} />
                          <Text
                            style={[
                              styles.choicePillTxt,
                              { color: active ? theme.accent : theme.textSoft },
                            ]}
                          >
                            {rk.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                {/* Parameters */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, gap: 10 }]}>
                  <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                    PARAMETERS ({spec.params.length})
                  </Text>
                  {spec.params.map((p) => (
                    <View
                      key={p.id}
                      style={[styles.subCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                    >
                      <View style={styles.rowBetween}>
                        <Text style={[styles.smallLabel, { color: theme.text }]}>
                          {`{{${p.key || "param"}}}`}
                        </Text>
                        <Pressable
                          onPress={() =>
                            setSpec((prev) => ({
                              ...prev,
                              params: prev.params.filter((x) => x.id !== p.id),
                            }))
                          }
                          hitSlop={6}
                        >
                          <IconTrash size={14} color={theme.err} />
                        </Pressable>
                      </View>
                      <View style={styles.rowGap}>
                        <TextInput
                          style={[
                            styles.input,
                            { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                          ]}
                          value={p.key}
                          onChangeText={(v) =>
                            setSpec((prev) => ({
                              ...prev,
                              params: prev.params.map((x) => (x.id === p.id ? { ...x, key: v } : x)),
                            }))
                          }
                          placeholder="key (e.g. start_date)"
                          placeholderTextColor={theme.textDim}
                          autoCapitalize="none"
                        />
                        <TextInput
                          style={[
                            styles.input,
                            { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                          ]}
                          value={p.label}
                          onChangeText={(v) =>
                            setSpec((prev) => ({
                              ...prev,
                              params: prev.params.map((x) => (x.id === p.id ? { ...x, label: v } : x)),
                            }))
                          }
                          placeholder="Label"
                          placeholderTextColor={theme.textDim}
                        />
                      </View>
                      <View style={styles.pillRow}>
                        {(["text", "date", "number", "select"] as ReportParamType[]).map((pt) => {
                          const active = p.type === pt;
                          return (
                            <Pressable
                              key={pt}
                              style={[
                                styles.choicePill,
                                {
                                  backgroundColor: active ? theme.accentBg : theme.bgInput,
                                  borderColor: active ? theme.accent : theme.border,
                                },
                              ]}
                              onPress={() =>
                                setSpec((prev) => ({
                                  ...prev,
                                  params: prev.params.map((x) => (x.id === p.id ? { ...x, type: pt } : x)),
                                }))
                              }
                            >
                              <Text style={[styles.choicePillTxt, { color: active ? theme.accent : theme.textSoft }]}>
                                {pt}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                      <TextInput
                        style={[
                          styles.input,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        value={p.defaultValue ?? ""}
                        onChangeText={(v) =>
                          setSpec((prev) => ({
                            ...prev,
                            params: prev.params.map((x) => (x.id === p.id ? { ...x, defaultValue: v } : x)),
                          }))
                        }
                        placeholder={p.type === "date" ? "{{month_start}} or {{today}}" : "Default value"}
                        placeholderTextColor={theme.textDim}
                      />
                      {p.type === "select" ? (
                        <TextInput
                          style={[
                            styles.input,
                            { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                          ]}
                          value={p.choices ?? ""}
                          onChangeText={(v) =>
                            setSpec((prev) => ({
                              ...prev,
                              params: prev.params.map((x) => (x.id === p.id ? { ...x, choices: v } : x)),
                            }))
                          }
                          placeholder="Choices CSV (e.g. Open, Closed, All)"
                          placeholderTextColor={theme.textDim}
                        />
                      ) : null}
                    </View>
                  ))}
                  <Pressable
                    style={[styles.dashedBtn, { borderColor: theme.borderStrong }]}
                    onPress={() =>
                      setSpec((prev) => ({
                        ...prev,
                        params: [
                          ...prev.params,
                          {
                            id: makeStudioId("p"),
                            key: `param_${prev.params.length + 1}`,
                            label: `Param ${prev.params.length + 1}`,
                            type: "text",
                            defaultValue: "",
                          },
                        ],
                      }))
                    }
                  >
                    <IconPlus size={14} color={theme.accent} />
                    <Text style={[styles.dashedBtnTxt, { color: theme.accent }]}>Add parameter</Text>
                  </Pressable>
                </View>

                {/* Data Sources */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, gap: 10 }]}>
                  <View style={styles.rowGap}>
                    <IconDatabase size={14} color={theme.accent} />
                    <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                      DATA SOURCES ({spec.sources.length})
                    </Text>
                  </View>
                  {spec.sources.map((src) => {
                    const rowCount = evaluated.sourcesById[src.id]?.length ?? 0;
                    return (
                      <View
                        key={src.id}
                        style={[styles.subCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                      >
                        <View style={styles.rowBetween}>
                          <Text style={[styles.smallLabel, { color: theme.text }]}>
                            {src.name || src.id} · {rowCount} rows
                          </Text>
                          {spec.sources.length > 1 ? (
                            <Pressable
                              onPress={() =>
                                setSpec((prev) => ({
                                  ...prev,
                                  sources: prev.sources.filter((x) => x.id !== src.id),
                                }))
                              }
                              hitSlop={6}
                            >
                              <IconTrash size={14} color={theme.err} />
                            </Pressable>
                          ) : null}
                        </View>

                        <TextInput
                          style={[
                            styles.input,
                            { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                          ]}
                          value={src.name}
                          onChangeText={(v) =>
                            setSpec((prev) => ({
                              ...prev,
                              sources: prev.sources.map((x) => (x.id === src.id ? { ...x, name: v } : x)),
                            }))
                          }
                          placeholder="Source name (e.g. items, expenses)"
                          placeholderTextColor={theme.textDim}
                          autoCapitalize="none"
                        />

                        <Pressable
                          style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                          onPress={() =>
                            setPickerState({
                              title: "Collection Block",
                              options: [
                                { value: "", label: "Current page children" },
                                ...collectionOptions,
                              ],
                              selected: String(src.collectionBlockId ?? ""),
                              onPick: (val) =>
                                setSpec((prev) => ({
                                  ...prev,
                                  sources: prev.sources.map((x) =>
                                    x.id === src.id
                                      ? { ...x, collectionBlockId: val ? Number(val) : undefined }
                                      : x,
                                  ),
                                })),
                            })
                          }
                        >
                          <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                            {src.collectionBlockId
                              ? collectionOptions.find(
                                  (c) => c.value === String(src.collectionBlockId),
                                )?.label ?? `Collection #${src.collectionBlockId}`
                              : "Current page children"}
                          </Text>
                          <IconChevronDown size={14} color={theme.textMuted} />
                        </Pressable>

                        <View style={styles.rowGap}>
                          <TextInput
                            style={[
                              styles.input,
                              { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={src.collectionTag ?? ""}
                            onChangeText={(v) =>
                              setSpec((prev) => ({
                                ...prev,
                                sources: prev.sources.map((x) =>
                                  x.id === src.id ? { ...x, collectionTag: v || undefined } : x,
                                ),
                              }))
                            }
                            placeholder="Collection tag (optional)"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                          <TextInput
                            style={[
                              styles.input,
                              { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={src.dateField ?? ""}
                            onChangeText={(v) =>
                              setSpec((prev) => ({
                                ...prev,
                                sources: prev.sources.map((x) =>
                                  x.id === src.id ? { ...x, dateField: v || undefined } : x,
                                ),
                              }))
                            }
                            placeholder="Date field"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                        </View>

                        <View style={styles.rowGap}>
                          <TextInput
                            style={[
                              styles.input,
                              { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={src.filterField ?? ""}
                            onChangeText={(v) =>
                              setSpec((prev) => ({
                                ...prev,
                                sources: prev.sources.map((x) =>
                                  x.id === src.id ? { ...x, filterField: v || undefined } : x,
                                ),
                              }))
                            }
                            placeholder="Filter field"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                          <TextInput
                            style={[
                              styles.input,
                              { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={src.filterValue ?? ""}
                            onChangeText={(v) =>
                              setSpec((prev) => ({
                                ...prev,
                                sources: prev.sources.map((x) =>
                                  x.id === src.id ? { ...x, filterValue: v || undefined } : x,
                                ),
                              }))
                            }
                            placeholder="Filter value"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                        </View>

                        <View style={styles.rowGap}>
                          <TextInput
                            style={[
                              styles.input,
                              { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={src.sortField ?? ""}
                            onChangeText={(v) =>
                              setSpec((prev) => ({
                                ...prev,
                                sources: prev.sources.map((x) =>
                                  x.id === src.id ? { ...x, sortField: v || undefined } : x,
                                ),
                              }))
                            }
                            placeholder="Sort field (e.g. date)"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                          <Pressable
                            style={[styles.choicePill, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                            onPress={() =>
                              setSpec((prev) => ({
                                ...prev,
                                sources: prev.sources.map((x) =>
                                  x.id === src.id
                                    ? { ...x, sortDir: x.sortDir === "desc" ? "asc" : "desc" }
                                    : x,
                                ),
                              }))
                            }
                          >
                            <Text style={[styles.choicePillTxt, { color: theme.text }]}>
                              {(src.sortDir ?? "asc").toUpperCase()}
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    );
                  })}
                  <Pressable
                    style={[styles.dashedBtn, { borderColor: theme.borderStrong }]}
                    onPress={() =>
                      setSpec((prev) => ({
                        ...prev,
                        sources: [
                          ...prev.sources,
                          { id: makeStudioId("src"), name: `source${prev.sources.length + 1}` },
                        ],
                      }))
                    }
                  >
                    <IconPlus size={14} color={theme.accent} />
                    <Text style={[styles.dashedBtnTxt, { color: theme.accent }]}>Add data source</Text>
                  </Pressable>
                </View>

                {/* Style */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, gap: 10 }]}>
                  <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                    DOCUMENT STYLE
                  </Text>

                  <Text style={[styles.smallLabel, { color: theme.textMuted }]}>THEME</Text>
                  <View style={styles.pillRow}>
                    {THEMES.map((th) => {
                      const active = spec.style.theme === th;
                      return (
                        <Pressable
                          key={th}
                          style={[
                            styles.choicePill,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accent : theme.border,
                            },
                          ]}
                          onPress={() =>
                            setSpec((prev) => ({ ...prev, style: { ...prev.style, theme: th } }))
                          }
                        >
                          <Text style={[styles.choicePillTxt, { color: active ? theme.accent : theme.textSoft }]}>
                            {th}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={[styles.smallLabel, { color: theme.textMuted }]}>PAGE SIZE & ORIENTATION</Text>
                  <View style={styles.pillRow}>
                    {PAGE_SIZES.map((ps) => {
                      const active = spec.style.pageSize === ps;
                      return (
                        <Pressable
                          key={ps}
                          style={[
                            styles.choicePill,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accent : theme.border,
                            },
                          ]}
                          onPress={() =>
                            setSpec((prev) => ({ ...prev, style: { ...prev.style, pageSize: ps } }))
                          }
                        >
                          <Text style={[styles.choicePillTxt, { color: active ? theme.accent : theme.textSoft }]}>
                            {ps.toUpperCase()}
                          </Text>
                        </Pressable>
                      );
                    })}
                    {ORIENTATIONS.map((ori) => {
                      const active = spec.style.orientation === ori;
                      return (
                        <Pressable
                          key={ori}
                          style={[
                            styles.choicePill,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accent : theme.border,
                            },
                          ]}
                          onPress={() =>
                            setSpec((prev) => ({ ...prev, style: { ...prev.style, orientation: ori } }))
                          }
                        >
                          <Text style={[styles.choicePillTxt, { color: active ? theme.accent : theme.textSoft }]}>
                            {ori}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={[styles.smallLabel, { color: theme.textMuted }]}>MARGINS</Text>
                  <View style={styles.pillRow}>
                    {MARGINS.map((mg) => {
                      const active = spec.style.margins === mg;
                      return (
                        <Pressable
                          key={mg}
                          style={[
                            styles.choicePill,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accent : theme.border,
                            },
                          ]}
                          onPress={() =>
                            setSpec((prev) => ({ ...prev, style: { ...prev.style, margins: mg } }))
                          }
                        >
                          <Text style={[styles.choicePillTxt, { color: active ? theme.accent : theme.textSoft }]}>
                            {mg}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <View style={styles.rowGap}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.smallLabel, { color: theme.textMuted, marginBottom: 4 }]}>
                        ACCENT COLOR
                      </Text>
                      <View style={[styles.pillRow, { marginBottom: 6 }]}>
                        {ACCENT_SWATCHES.map((col) => (
                          <Pressable
                            key={col}
                            style={[
                              styles.colorSwatch,
                              {
                                backgroundColor: col,
                                borderColor: spec.style.accentColor === col ? theme.text : "transparent",
                              },
                            ]}
                            onPress={() =>
                              setSpec((prev) => ({
                                ...prev,
                                style: { ...prev.style, accentColor: col },
                              }))
                            }
                          />
                        ))}
                      </View>
                      <TextInput
                        style={[
                          styles.input,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        value={spec.style.accentColor}
                        onChangeText={(v) =>
                          setSpec((prev) => ({ ...prev, style: { ...prev.style, accentColor: v } }))
                        }
                        placeholder="#1d4ed8"
                        placeholderTextColor={theme.textDim}
                        autoCapitalize="none"
                      />
                    </View>
                    <View style={{ width: 96 }}>
                      <Text style={[styles.smallLabel, { color: theme.textMuted, marginBottom: 4 }]}>
                        CURRENCY
                      </Text>
                      <TextInput
                        style={[
                          styles.input,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        value={spec.style.currencySymbol}
                        onChangeText={(v) =>
                          setSpec((prev) => ({
                            ...prev,
                            style: { ...prev.style, currencySymbol: v },
                          }))
                        }
                        placeholder="$"
                        placeholderTextColor={theme.textDim}
                      />
                    </View>
                  </View>

                  <Text style={[styles.smallLabel, { color: theme.textMuted }]}>HEADER TEXT</Text>
                  <TextInput
                    style={[
                      styles.input,
                      { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                    ]}
                    value={spec.style.headerText ?? ""}
                    onChangeText={(v) =>
                      setSpec((prev) => ({ ...prev, style: { ...prev.style, headerText: v } }))
                    }
                    placeholder="Optional running page header"
                    placeholderTextColor={theme.textDim}
                  />

                  <Text style={[styles.smallLabel, { color: theme.textMuted }]}>FOOTER TEXT</Text>
                  <TextInput
                    style={[
                      styles.input,
                      { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                    ]}
                    value={spec.style.footerText ?? ""}
                    onChangeText={(v) =>
                      setSpec((prev) => ({ ...prev, style: { ...prev.style, footerText: v } }))
                    }
                    placeholder="Generated from {{page}} · {{today}}"
                    placeholderTextColor={theme.textDim}
                  />
                </View>
              </>
            ) : null}

            {/* ================= TAB 2: BLOCKS ================= */}
            {tab === "blocks" ? (
              <>
                {spec.blocks.map((blk, idx) => {
                  const isOpen = expandedBlockId === blk.id;
                  const meta = BLOCK_KINDS.find((k) => k.kind === blk.kind);
                  return (
                    <View
                      key={blk.id}
                      style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}
                    >
                      <View style={styles.fieldRowTop}>
                        <Pressable
                          style={styles.fieldToggleMain}
                          onPress={() => setExpandedBlockId(isOpen ? null : blk.id)}
                        >
                          {isOpen ? (
                            <IconChevronDown size={15} color={theme.textMuted} />
                          ) : (
                            <IconChevronRight size={15} color={theme.textMuted} />
                          )}
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                              {idx + 1}. {meta?.label ?? blk.kind}
                            </Text>
                            <Text style={[styles.hintTxt, { color: theme.textMuted }]} numberOfLines={1}>
                              {"title" in blk && blk.title
                                ? blk.title
                                : "heading" in blk && blk.heading
                                  ? blk.heading
                                  : "label" in blk && blk.label
                                    ? blk.label
                                    : blk.kind}
                            </Text>
                          </View>
                        </Pressable>
                        <View style={styles.reorderGroup}>
                          <Pressable
                            disabled={idx === 0}
                            onPress={() => moveBlock(idx, -1)}
                            style={[styles.smallIconBtn, { borderColor: theme.border, opacity: idx === 0 ? 0.35 : 1 }]}
                          >
                            <Text style={[styles.smallBtnTxt, { color: theme.textSoft }]}>Up</Text>
                          </Pressable>
                          <Pressable
                            disabled={idx === spec.blocks.length - 1}
                            onPress={() => moveBlock(idx, 1)}
                            style={[
                              styles.smallIconBtn,
                              { borderColor: theme.border, opacity: idx === spec.blocks.length - 1 ? 0.35 : 1 },
                            ]}
                          >
                            <Text style={[styles.smallBtnTxt, { color: theme.textSoft }]}>Dn</Text>
                          </Pressable>
                          <Pressable
                            onPress={() =>
                              setSpec((prev) => ({
                                ...prev,
                                blocks: prev.blocks.filter((b) => b.id !== blk.id),
                              }))
                            }
                            style={[styles.smallIconBtn, { borderColor: theme.border }]}
                          >
                            <IconTrash size={13} color={theme.err} />
                          </Pressable>
                        </View>
                      </View>

                      {isOpen ? (
                        <View style={[styles.expandedBox, { borderTopColor: theme.border, gap: 10 }]}>
                          {/* 1. header */}
                          {blk.kind === "header" ? (
                            <>
                              <TextInput
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.title}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "header" ? { ...b, title: v } : b))}
                                placeholder="Header title"
                                placeholderTextColor={theme.textDim}
                              />
                              <TextInput
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.subtitle ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "header" ? { ...b, subtitle: v } : b))}
                                placeholder="Subtitle (optional)"
                                placeholderTextColor={theme.textDim}
                              />
                              <TextInput
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.rightTitle ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "header" ? { ...b, rightTitle: v } : b))}
                                placeholder="Right title (for split layout)"
                                placeholderTextColor={theme.textDim}
                              />
                              <View style={styles.pillRow}>
                                {(["left", "split", "center"] as const).map((al) => (
                                  <Pressable
                                    key={al}
                                    style={[
                                      styles.choicePill,
                                      {
                                        backgroundColor: blk.align === al ? theme.accentBg : theme.bgInput,
                                        borderColor: blk.align === al ? theme.accent : theme.border,
                                      },
                                    ]}
                                    onPress={() => updateBlock(blk.id, (b) => (b.kind === "header" ? { ...b, align: al } : b))}
                                  >
                                    <Text style={[styles.choicePillTxt, { color: blk.align === al ? theme.accent : theme.textSoft }]}>
                                      {al}
                                    </Text>
                                  </Pressable>
                                ))}
                              </View>
                              <View style={styles.switchRow}>
                                <Text style={[styles.switchLabel, { color: theme.text }]}>Show accent bar</Text>
                                <Switch
                                  value={Boolean(blk.showAccentBar)}
                                  onValueChange={(v) => updateBlock(blk.id, (b) => (b.kind === "header" ? { ...b, showAccentBar: v } : b))}
                                  trackColor={{ false: theme.borderStrong, true: theme.accent }}
                                />
                              </View>
                            </>
                          ) : null}

                          {/* 2. meta */}
                          {blk.kind === "meta" ? (
                            <>
                              <TextInput
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.leftHeading ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "meta" ? { ...b, leftHeading: v } : b))}
                                placeholder="Left section heading"
                                placeholderTextColor={theme.textDim}
                              />
                              {blk.leftPairs.map((pair, pi) => (
                                <View key={pi} style={styles.rowGap}>
                                  <TextInput
                                    style={[styles.input, { flex: 0.9, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                    value={pair.label}
                                    onChangeText={(v) =>
                                      updateBlock(blk.id, (b) =>
                                        b.kind === "meta"
                                          ? { ...b, leftPairs: b.leftPairs.map((x, i) => (i === pi ? { ...x, label: v } : x)) }
                                          : b,
                                      )
                                    }
                                    placeholder="Label"
                                    placeholderTextColor={theme.textDim}
                                  />
                                  <TextInput
                                    style={[styles.input, { flex: 1.2, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                    value={pair.value}
                                    onChangeText={(v) =>
                                      updateBlock(blk.id, (b) =>
                                        b.kind === "meta"
                                          ? { ...b, leftPairs: b.leftPairs.map((x, i) => (i === pi ? { ...x, value: v } : x)) }
                                          : b,
                                      )
                                    }
                                    placeholder="Value or {{param}}"
                                    placeholderTextColor={theme.textDim}
                                  />
                                  <Pressable
                                    onPress={() =>
                                      updateBlock(blk.id, (b) =>
                                        b.kind === "meta"
                                          ? { ...b, leftPairs: b.leftPairs.filter((_, i) => i !== pi) }
                                          : b,
                                      )
                                    }
                                  >
                                    <IconTrash size={14} color={theme.err} />
                                  </Pressable>
                                </View>
                              ))}
                              <Pressable
                                style={[styles.dashedBtn, { borderColor: theme.borderStrong }]}
                                onPress={() =>
                                  updateBlock(blk.id, (b) =>
                                    b.kind === "meta"
                                      ? { ...b, leftPairs: [...b.leftPairs, { label: "", value: "" }] }
                                      : b,
                                  )
                                }
                              >
                                <IconPlus size={13} color={theme.accent} />
                                <Text style={[styles.dashedBtnTxt, { color: theme.accent }]}>Add meta pair</Text>
                              </Pressable>
                            </>
                          ) : null}

                          {/* 3. text */}
                          {blk.kind === "text" ? (
                            <>
                              <TextInput
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.heading ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "text" ? { ...b, heading: v } : b))}
                                placeholder="Section heading (optional)"
                                placeholderTextColor={theme.textDim}
                              />
                              <TextInput
                                style={[styles.textArea, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                multiline
                                textAlignVertical="top"
                                value={blk.markdown}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "text" ? { ...b, markdown: v } : b))}
                                placeholder="Markdown text with {{variables}}..."
                                placeholderTextColor={theme.textDim}
                              />
                            </>
                          ) : null}

                          {/* 4. table */}
                          {blk.kind === "table" ? (
                            <>
                              <TextInput
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.heading ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "table" ? { ...b, heading: v } : b))}
                                placeholder="Table heading"
                                placeholderTextColor={theme.textDim}
                              />
                              <Pressable
                                style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                                onPress={() =>
                                  setPickerState({
                                    title: "Table Data Source",
                                    options: spec.sources.map((s) => ({ value: s.id, label: s.name || s.id })),
                                    selected: blk.sourceId,
                                    onPick: (val) =>
                                      updateBlock(blk.id, (b) => (b.kind === "table" ? { ...b, sourceId: val } : b)),
                                  })
                                }
                              >
                                <Text style={[styles.selectTxt, { color: theme.text }]}>
                                  Source: {spec.sources.find((s) => s.id === blk.sourceId)?.name ?? blk.sourceId}
                                </Text>
                                <IconChevronDown size={14} color={theme.textMuted} />
                              </Pressable>

                              <Text style={[styles.smallLabel, { color: theme.textMuted }]}>
                                COLUMNS ({blk.columns.length})
                              </Text>
                              {blk.columns.map((col, ci) => (
                                <View
                                  key={col.id}
                                  style={[styles.subCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                                >
                                  <View style={styles.rowBetween}>
                                    <Text style={[styles.smallLabel, { color: theme.text }]}>
                                      Column #{ci + 1}
                                    </Text>
                                    <Pressable
                                      onPress={() =>
                                        updateBlock(blk.id, (b) =>
                                          b.kind === "table"
                                            ? { ...b, columns: b.columns.filter((c) => c.id !== col.id) }
                                            : b,
                                        )
                                      }
                                    >
                                      <IconTrash size={14} color={theme.err} />
                                    </Pressable>
                                  </View>
                                  <View style={styles.rowGap}>
                                    <TextInput
                                      style={[styles.input, { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                      value={col.label}
                                      onChangeText={(v) =>
                                        updateBlock(blk.id, (b) =>
                                          b.kind === "table"
                                            ? { ...b, columns: b.columns.map((c) => (c.id === col.id ? { ...c, label: v } : c)) }
                                            : b,
                                        )
                                      }
                                      placeholder="Header label"
                                      placeholderTextColor={theme.textDim}
                                    />
                                    <Pressable
                                      style={[styles.choicePill, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                                      onPress={() =>
                                        updateBlock(blk.id, (b) =>
                                          b.kind === "table"
                                            ? {
                                                ...b,
                                                columns: b.columns.map((c) =>
                                                  c.id === col.id
                                                    ? { ...c, mode: c.mode === "field" ? "formula" : "field" }
                                                    : c,
                                                ),
                                              }
                                            : b,
                                        )
                                      }
                                    >
                                      <Text style={[styles.choicePillTxt, { color: theme.accent }]}>
                                        {col.mode}
                                      </Text>
                                    </Pressable>
                                  </View>
                                  <TextInput
                                    style={[styles.monoInput, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                    value={col.mode === "formula" ? (col.formula ?? "") : (col.field ?? "")}
                                    onChangeText={(v) =>
                                      updateBlock(blk.id, (b) =>
                                        b.kind === "table"
                                          ? {
                                              ...b,
                                              columns: b.columns.map((c) =>
                                                c.id === col.id
                                                  ? col.mode === "formula"
                                                    ? { ...c, formula: v }
                                                    : { ...c, field: v }
                                                  : c,
                                              ),
                                            }
                                          : b,
                                      )
                                    }
                                    placeholder={col.mode === "formula" ? "hours * rate" : "title, amount, status"}
                                    placeholderTextColor={theme.textDim}
                                    autoCapitalize="none"
                                  />
                                  <View style={styles.pillRow}>
                                    {VALUE_FORMATS.map((fmt) => (
                                      <Pressable
                                        key={fmt}
                                        style={[
                                          styles.choicePill,
                                          {
                                            backgroundColor: col.format === fmt ? theme.accentBg : theme.bgInput,
                                            borderColor: col.format === fmt ? theme.accent : theme.border,
                                          },
                                        ]}
                                        onPress={() =>
                                          updateBlock(blk.id, (b) =>
                                            b.kind === "table"
                                              ? {
                                                  ...b,
                                                  columns: b.columns.map((c) =>
                                                    c.id === col.id ? { ...c, format: fmt } : c,
                                                  ),
                                                }
                                              : b,
                                          )
                                        }
                                      >
                                        <Text style={[styles.choicePillTxt, { color: col.format === fmt ? theme.accent : theme.textSoft }]}>
                                          {fmt}
                                        </Text>
                                      </Pressable>
                                    ))}
                                  </View>
                                  <View style={styles.pillRow}>
                                    {TABLE_AGGS.map((agg) => (
                                      <Pressable
                                        key={agg}
                                        style={[
                                          styles.choicePill,
                                          {
                                            backgroundColor: col.summary === agg ? theme.accentBg : theme.bgInput,
                                            borderColor: col.summary === agg ? theme.accent : theme.border,
                                          },
                                        ]}
                                        onPress={() =>
                                          updateBlock(blk.id, (b) =>
                                            b.kind === "table"
                                              ? {
                                                  ...b,
                                                  columns: b.columns.map((c) =>
                                                    c.id === col.id ? { ...c, summary: agg } : c,
                                                  ),
                                                }
                                              : b,
                                          )
                                        }
                                      >
                                        <Text style={[styles.choicePillTxt, { color: col.summary === agg ? theme.accent : theme.textSoft }]}>
                                          agg: {agg}
                                        </Text>
                                      </Pressable>
                                    ))}
                                  </View>
                                </View>
                              ))}

                              <Pressable
                                style={[styles.dashedBtn, { borderColor: theme.borderStrong }]}
                                onPress={() =>
                                  updateBlock(blk.id, (b) =>
                                    b.kind === "table"
                                      ? {
                                          ...b,
                                          columns: [
                                            ...b.columns,
                                            {
                                              id: makeStudioId("col"),
                                              label: "Field",
                                              mode: "field",
                                              field: "",
                                              format: "text",
                                              align: "left",
                                              summary: "none",
                                            },
                                          ],
                                        }
                                      : b,
                                  )
                                }
                              >
                                <IconPlus size={13} color={theme.accent} />
                                <Text style={[styles.dashedBtnTxt, { color: theme.accent }]}>Add column</Text>
                              </Pressable>
                            </>
                          ) : null}

                          {/* 5. calculations */}
                          {blk.kind === "calculations" ? (
                            <>
                              <TextInput
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.heading ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "calculations" ? { ...b, heading: v } : b))}
                                placeholder="Heading (e.g. Financial Summary)"
                                placeholderTextColor={theme.textDim}
                              />
                              <View style={styles.pillRow}>
                                {(["kpis", "totals"] as const).map((ly) => (
                                  <Pressable
                                    key={ly}
                                    style={[
                                      styles.choicePill,
                                      {
                                        backgroundColor: blk.layout === ly ? theme.accentBg : theme.bgInput,
                                        borderColor: blk.layout === ly ? theme.accent : theme.border,
                                      },
                                    ]}
                                    onPress={() => updateBlock(blk.id, (b) => (b.kind === "calculations" ? { ...b, layout: ly } : b))}
                                  >
                                    <Text style={[styles.choicePillTxt, { color: blk.layout === ly ? theme.accent : theme.textSoft }]}>
                                      {ly}
                                    </Text>
                                  </Pressable>
                                ))}
                              </View>
                              {blk.rows.map((row) => (
                                <View
                                  key={row.id}
                                  style={[styles.subCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                                >
                                  <View style={styles.rowBetween}>
                                    <Text style={[styles.smallLabel, { color: theme.text }]}>
                                      {row.label || row.key || "Calculation"}
                                    </Text>
                                    <Pressable
                                      onPress={() =>
                                        updateBlock(blk.id, (b) =>
                                          b.kind === "calculations"
                                            ? { ...b, rows: b.rows.filter((r) => r.id !== row.id) }
                                            : b,
                                        )
                                      }
                                    >
                                      <IconTrash size={14} color={theme.err} />
                                    </Pressable>
                                  </View>
                                  <View style={styles.rowGap}>
                                    <TextInput
                                      style={[styles.input, { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                      value={row.key}
                                      onChangeText={(v) =>
                                        updateBlock(blk.id, (b) =>
                                          b.kind === "calculations"
                                            ? { ...b, rows: b.rows.map((r) => (r.id === row.id ? { ...r, key: v } : r)) }
                                            : b,
                                        )
                                      }
                                      placeholder="var key"
                                      placeholderTextColor={theme.textDim}
                                      autoCapitalize="none"
                                    />
                                    <TextInput
                                      style={[styles.input, { flex: 1.2, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                      value={row.label}
                                      onChangeText={(v) =>
                                        updateBlock(blk.id, (b) =>
                                          b.kind === "calculations"
                                            ? { ...b, rows: b.rows.map((r) => (r.id === row.id ? { ...r, label: v } : r)) }
                                            : b,
                                        )
                                      }
                                      placeholder="Display label"
                                      placeholderTextColor={theme.textDim}
                                    />
                                  </View>
                                  <TextInput
                                    style={[styles.monoInput, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                    value={row.expr}
                                    onChangeText={(v) =>
                                      updateBlock(blk.id, (b) =>
                                        b.kind === "calculations"
                                          ? { ...b, rows: b.rows.map((r) => (r.id === row.id ? { ...r, expr: v } : r)) }
                                          : b,
                                      )
                                    }
                                    placeholder="sum(items.amount) or subtotal * 1.1"
                                    placeholderTextColor={theme.textDim}
                                    autoCapitalize="none"
                                  />
                                  <View style={styles.pillRow}>
                                    {VALUE_FORMATS.map((fmt) => (
                                      <Pressable
                                        key={fmt}
                                        style={[
                                          styles.choicePill,
                                          {
                                            backgroundColor: row.format === fmt ? theme.accentBg : theme.bgInput,
                                            borderColor: row.format === fmt ? theme.accent : theme.border,
                                          },
                                        ]}
                                        onPress={() =>
                                          updateBlock(blk.id, (b) =>
                                            b.kind === "calculations"
                                              ? { ...b, rows: b.rows.map((r) => (r.id === row.id ? { ...r, format: fmt } : r)) }
                                              : b,
                                          )
                                        }
                                      >
                                        <Text style={[styles.choicePillTxt, { color: row.format === fmt ? theme.accent : theme.textSoft }]}>
                                          {fmt}
                                        </Text>
                                      </Pressable>
                                    ))}
                                  </View>
                                </View>
                              ))}
                              <Pressable
                                style={[styles.dashedBtn, { borderColor: theme.borderStrong }]}
                                onPress={() =>
                                  updateBlock(blk.id, (b) =>
                                    b.kind === "calculations"
                                      ? {
                                          ...b,
                                          rows: [
                                            ...b.rows,
                                            {
                                              id: makeStudioId("calc"),
                                              key: `calc_${b.rows.length + 1}`,
                                              label: "Total",
                                              expr: "count",
                                              format: "number",
                                            },
                                          ],
                                        }
                                      : b,
                                  )
                                }
                              >
                                <IconPlus size={13} color={theme.accent} />
                                <Text style={[styles.dashedBtnTxt, { color: theme.accent }]}>Add calculation row</Text>
                              </Pressable>
                            </>
                          ) : null}

                          {/* 6. equation */}
                          {blk.kind === "equation" ? (
                            <>
                              <TextInput
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.label ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "equation" ? { ...b, label: v } : b))}
                                placeholder="Equation label"
                                placeholderTextColor={theme.textDim}
                              />
                              <TextInput
                                style={[styles.monoInput, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.math}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "equation" ? { ...b, math: v } : b))}
                                placeholder="Display math (e.g. Margin = (Rev - Cost) / Rev)"
                                placeholderTextColor={theme.textDim}
                                autoCapitalize="none"
                              />
                              <TextInput
                                style={[styles.monoInput, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.evalExpr ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "equation" ? { ...b, evalExpr: v } : b))}
                                placeholder="Optional evaluable expression"
                                placeholderTextColor={theme.textDim}
                                autoCapitalize="none"
                              />
                            </>
                          ) : null}

                          {/* 7. divider */}
                          {blk.kind === "divider" ? (
                            <View style={styles.pillRow}>
                              {(["line", "dashed", "space"] as const).map((st) => (
                                <Pressable
                                  key={st}
                                  style={[
                                    styles.choicePill,
                                    {
                                      backgroundColor: blk.style === st ? theme.accentBg : theme.bgInput,
                                      borderColor: blk.style === st ? theme.accent : theme.border,
                                    },
                                  ]}
                                  onPress={() => updateBlock(blk.id, (b) => (b.kind === "divider" ? { ...b, style: st } : b))}
                                >
                                  <Text style={[styles.choicePillTxt, { color: blk.style === st ? theme.accent : theme.textSoft }]}>
                                    {st}
                                  </Text>
                                </Pressable>
                              ))}
                            </View>
                          ) : null}

                          {/* 8. items */}
                          {blk.kind === "items" ? (
                            <>
                              <TextInput
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.heading ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "items" ? { ...b, heading: v } : b))}
                                placeholder="Heading"
                                placeholderTextColor={theme.textDim}
                              />
                              <Pressable
                                style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                                onPress={() =>
                                  setPickerState({
                                    title: "Items Data Source",
                                    options: spec.sources.map((s) => ({ value: s.id, label: s.name || s.id })),
                                    selected: blk.sourceId,
                                    onPick: (val) =>
                                      updateBlock(blk.id, (b) => (b.kind === "items" ? { ...b, sourceId: val } : b)),
                                  })
                                }
                              >
                                <Text style={[styles.selectTxt, { color: theme.text }]}>
                                  Source: {spec.sources.find((s) => s.id === blk.sourceId)?.name ?? blk.sourceId}
                                </Text>
                                <IconChevronDown size={14} color={theme.textMuted} />
                              </Pressable>
                              <TextInput
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.fields}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "items" ? { ...b, fields: v } : b))}
                                placeholder="Fields CSV or * for all"
                                placeholderTextColor={theme.textDim}
                                autoCapitalize="none"
                              />
                              <View style={styles.pillRow}>
                                {(["sections", "cards"] as const).map((ly) => (
                                  <Pressable
                                    key={ly}
                                    style={[
                                      styles.choicePill,
                                      {
                                        backgroundColor: blk.layout === ly ? theme.accentBg : theme.bgInput,
                                        borderColor: blk.layout === ly ? theme.accent : theme.border,
                                      },
                                    ]}
                                    onPress={() => updateBlock(blk.id, (b) => (b.kind === "items" ? { ...b, layout: ly } : b))}
                                  >
                                    <Text style={[styles.choicePillTxt, { color: blk.layout === ly ? theme.accent : theme.textSoft }]}>
                                      {ly}
                                    </Text>
                                  </Pressable>
                                ))}
                              </View>
                              <View style={styles.switchRow}>
                                <Text style={[styles.switchLabel, { color: theme.text }]}>Include page body</Text>
                                <Switch
                                  value={blk.showBody}
                                  onValueChange={(v) => updateBlock(blk.id, (b) => (b.kind === "items" ? { ...b, showBody: v } : b))}
                                  trackColor={{ false: theme.borderStrong, true: theme.accent }}
                                />
                              </View>
                            </>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  );
                })}

                {/* Add Block Palette */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                  <Text style={[styles.label, { color: theme.textMuted }]}>ADD BLOCK</Text>
                  <View style={styles.pillRow}>
                    {BLOCK_KINDS.map((bk) => (
                      <Pressable
                        key={bk.kind}
                        style={[styles.choicePill, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          const created = blankBlock(bk.kind, spec.sources[0]?.id ?? "src_items");
                          setSpec((prev) => ({ ...prev, blocks: [...prev.blocks, created] }));
                          setExpandedBlockId(created.id);
                        }}
                      >
                        <IconPlus size={12} color={theme.accent} />
                        <Text style={[styles.choicePillTxt, { color: theme.text }]}>{bk.label}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              </>
            ) : null}

            {/* ================= TAB 3: RUN & PREVIEW ================= */}
            {tab === "preview" ? (
              <>
                {/* Runtime Parameters */}
                {spec.params.length > 0 ? (
                  <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, gap: 10 }]}>
                    <View style={styles.rowGap}>
                      <IconPlay size={14} color={theme.accent} />
                      <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                        RUNTIME PARAMETERS
                      </Text>
                    </View>
                    {spec.params.map((p) => {
                      const val = runtimeParams[p.key] ?? "";
                      const choices = parseCsvStrings(p.choices);
                      return (
                        <View key={p.id} style={{ gap: 4 }}>
                          <Text style={[styles.smallLabel, { color: theme.textSoft }]}>
                            {p.label || p.key}
                          </Text>
                          {p.type === "select" && choices.length > 0 ? (
                            <View style={styles.pillRow}>
                              {choices.map((ch) => (
                                <Pressable
                                  key={ch}
                                  style={[
                                    styles.choicePill,
                                    {
                                      backgroundColor: val === ch ? theme.accentBg : theme.bgInput,
                                      borderColor: val === ch ? theme.accent : theme.border,
                                    },
                                  ]}
                                  onPress={() => setRuntimeParams((prev) => ({ ...prev, [p.key]: ch }))}
                                >
                                  <Text style={[styles.choicePillTxt, { color: val === ch ? theme.accent : theme.textSoft }]}>
                                    {ch}
                                  </Text>
                                </Pressable>
                              ))}
                            </View>
                          ) : (
                            <TextInput
                              style={[
                                styles.input,
                                { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                              ]}
                              keyboardType={p.type === "number" ? "numeric" : "default"}
                              value={val}
                              onChangeText={(v) => setRuntimeParams((prev) => ({ ...prev, [p.key]: v }))}
                              placeholder={p.defaultValue || p.key}
                              placeholderTextColor={theme.textDim}
                            />
                          )}
                        </View>
                      );
                    })}
                  </View>
                ) : null}

                {/* Export Actions Bar */}
                <View style={styles.rowGap}>
                  <Pressable
                    style={[styles.exportBtn, { flex: 1, backgroundColor: theme.bgCard, borderColor: theme.borderStrong }]}
                    onPress={() => void handleCopyOutput()}
                  >
                    <IconCopy size={15} color={theme.accent} />
                    <Text style={[styles.exportBtnTxt, { color: theme.text }]}>
                      {copiedNotice ? "Copied!" : `Copy ${kind.toUpperCase()}`}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.exportBtn, { flex: 1, backgroundColor: theme.accent, borderColor: theme.accent }]}
                    onPress={() => void handleShareOutput()}
                  >
                    <IconShare size={15} color={theme.accentText} />
                    <Text style={[styles.exportBtnTxt, { color: theme.accentText }]}>Share / Export</Text>
                  </Pressable>
                </View>
                {existingBlock && server && workspaceId ? (
                  <Pressable
                    disabled={renderingServer}
                    style={[
                      styles.exportBtn,
                      {
                        backgroundColor: theme.accentBg,
                        borderColor: theme.accentBorder,
                        opacity: renderingServer ? 0.6 : 1,
                      },
                    ]}
                    onPress={() => void handleServerRender()}
                  >
                    {renderingServer ? (
                      <ActivityIndicator size={14} color={theme.accent} />
                    ) : (
                      <IconFileText size={15} color={theme.accent} />
                    )}
                    <Text style={[styles.exportBtnTxt, { color: theme.accent }]}>
                      {renderingServer ? "Rendering on server..." : `Render ${kind.toUpperCase()} on Server`}
                    </Text>
                  </Pressable>
                ) : null}

                {/* Native Rendered Document Preview */}
                <View style={[styles.previewSheet, { backgroundColor: theme.bgCard, borderColor: theme.borderStrong }]}>
                  {spec.style.headerText ? (
                    <Text style={[styles.runningText, { color: theme.textMuted }]}>
                      {interpolateText(spec.style.headerText, evaluated.vars, evaluated.sourcesByName)}
                    </Text>
                  ) : null}

                  {spec.blocks.map((blk) => {
                    if (blk.kind === "header") {
                      return (
                        <View
                          key={blk.id}
                          style={[
                            styles.pvHeader,
                            blk.showAccentBar && { borderBottomWidth: 2, borderBottomColor: accent },
                          ]}
                        >
                          <Text
                            style={[
                              styles.pvTitle,
                              { color: theme.text, textAlign: blk.align === "center" ? "center" : "left" },
                            ]}
                          >
                            {interpolateText(blk.title, evaluated.vars, evaluated.sourcesByName)}
                          </Text>
                          {blk.subtitle ? (
                            <Text
                              style={[
                                styles.pvSub,
                                { color: theme.textMuted, textAlign: blk.align === "center" ? "center" : "left" },
                              ]}
                            >
                              {interpolateText(blk.subtitle, evaluated.vars, evaluated.sourcesByName)}
                            </Text>
                          ) : null}
                          {blk.rightTitle ? (
                            <Text style={[styles.pvRightTitle, { color: accent }]}>
                              {interpolateText(blk.rightTitle, evaluated.vars, evaluated.sourcesByName)}
                            </Text>
                          ) : null}
                        </View>
                      );
                    }

                    if (blk.kind === "meta") {
                      const allPairs = [...blk.leftPairs, ...blk.rightPairs];
                      return (
                        <View key={blk.id} style={styles.pvSection}>
                          {blk.leftHeading ? (
                            <Text style={[styles.pvSectionHead, { color: accent }]}>{blk.leftHeading}</Text>
                          ) : null}
                          {allPairs.map((pair, pi) => (
                            <View key={pi} style={styles.rowBetween}>
                              <Text style={[styles.hintTxt, { color: theme.textMuted }]}>{pair.label}</Text>
                              <Text style={[styles.pvMetaVal, { color: theme.text }]}>
                                {interpolateText(pair.value, evaluated.vars, evaluated.sourcesByName)}
                              </Text>
                            </View>
                          ))}
                        </View>
                      );
                    }

                    if (blk.kind === "text") {
                      return (
                        <View key={blk.id} style={styles.pvSection}>
                          {blk.heading ? (
                            <Text style={[styles.pvSectionHead, { color: theme.text }]}>
                              {interpolateText(blk.heading, evaluated.vars, evaluated.sourcesByName)}
                            </Text>
                          ) : null}
                          <Text style={[styles.pvBody, { color: theme.textSoft }]}>
                            {interpolateText(blk.markdown, evaluated.vars, evaluated.sourcesByName)}
                          </Text>
                        </View>
                      );
                    }

                    if (blk.kind === "table") {
                      const td = previewTableById[blk.id] ?? evalTableBlock(blk, evaluated);
                      return (
                        <View key={blk.id} style={styles.pvSection}>
                          {blk.heading ? (
                            <Text style={[styles.pvSectionHead, { color: theme.text }]}>
                              {interpolateText(blk.heading, evaluated.vars, evaluated.sourcesByName)}
                            </Text>
                          ) : null}
                          {td.error ? (
                            <Text style={[styles.hintTxt, { color: theme.err }]}>{td.error}</Text>
                          ) : td.rows.length === 0 ? (
                            <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                              {blk.emptyText || "No rows matched."}
                            </Text>
                          ) : (
                            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                              <View style={[styles.pvTable, { borderColor: theme.border }]}>
                                <View style={[styles.pvTr, { borderBottomColor: accent, borderBottomWidth: 1.5 }]}>
                                  {td.headers.map((h, hi) => (
                                    <Text key={hi} style={[styles.pvTh, { color: theme.text }]} numberOfLines={1}>
                                      {h}
                                    </Text>
                                  ))}
                                </View>
                                {td.rows.map((r, ri) => (
                                  <View
                                    key={ri}
                                    style={[
                                      styles.pvTr,
                                      {
                                        borderBottomColor: theme.rowSep,
                                        backgroundColor:
                                          blk.striped && ri % 2 === 1 ? theme.surfaceHover : "transparent",
                                      },
                                    ]}
                                  >
                                    {r.cells.map((c, ci) => (
                                      <Text key={ci} style={[styles.pvTd, { color: theme.textSoft }]} numberOfLines={2}>
                                        {c}
                                      </Text>
                                    ))}
                                  </View>
                                ))}
                                {td.hasSummary ? (
                                  <View style={[styles.pvTr, { backgroundColor: theme.bgElevated }]}>
                                    {td.summaries.map((s, si) => (
                                      <Text key={si} style={[styles.pvTdBold, { color: theme.text }]} numberOfLines={1}>
                                        {s}
                                      </Text>
                                    ))}
                                  </View>
                                ) : null}
                              </View>
                            </ScrollView>
                          )}
                        </View>
                      );
                    }

                    if (blk.kind === "calculations") {
                      return (
                        <View key={blk.id} style={styles.pvSection}>
                          {blk.heading ? (
                            <Text style={[styles.pvSectionHead, { color: theme.text }]}>
                              {interpolateText(blk.heading, evaluated.vars, evaluated.sourcesByName)}
                            </Text>
                          ) : null}
                          {blk.layout === "kpis" ? (
                            <View style={styles.kpiGrid}>
                              {blk.rows.map((r) => (
                                <View
                                  key={r.id}
                                  style={[styles.kpiCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                                >
                                  <Text style={[styles.hintTxt, { color: theme.textMuted }]} numberOfLines={1}>
                                    {r.label}
                                  </Text>
                                  <Text style={[styles.kpiVal, { color: r.emphasize ? accent : theme.text }]}>
                                    {evaluated.calcResults[r.id]?.formatted ?? "—"}
                                  </Text>
                                </View>
                              ))}
                            </View>
                          ) : (
                            <View style={{ gap: 6 }}>
                              {blk.rows.map((r) => (
                                <View key={r.id} style={styles.rowBetween}>
                                  <Text
                                    style={[
                                      styles.pvBody,
                                      { color: theme.textSoft, fontWeight: r.emphasize ? "700" : "400" },
                                    ]}
                                  >
                                    {r.label}
                                  </Text>
                                  <Text
                                    style={[
                                      styles.pvBody,
                                      { color: r.emphasize ? accent : theme.text, fontWeight: r.emphasize ? "700" : "600" },
                                    ]}
                                  >
                                    {evaluated.calcResults[r.id]?.formatted ?? "—"}
                                  </Text>
                                </View>
                              ))}
                            </View>
                          )}
                        </View>
                      );
                    }

                    if (blk.kind === "equation") {
                      const ev =
                        blk.showEvaluated && blk.evalExpr
                          ? evalExpression(blk.evalExpr, evaluated.vars, evaluated.sourcesByName)
                          : null;
                      return (
                        <View
                          key={blk.id}
                          style={[styles.pvEq, { borderLeftColor: accent, backgroundColor: theme.bgCode }]}
                        >
                          <Text style={[styles.smallLabel, { color: theme.textMuted }]}>
                            {blk.label || "Formula"}
                          </Text>
                          <Text style={[styles.monoChipTxt, { color: theme.text }]}>
                            {blk.math}
                            {ev && ev.ok
                              ? ` = ${formatVal(ev.value, blk.format ?? "number", evaluated.currencySymbol)}`
                              : ""}
                          </Text>
                        </View>
                      );
                    }

                    if (blk.kind === "divider") {
                      return (
                        <View
                          key={blk.id}
                          style={{
                            height: blk.style === "space" ? 16 : 1,
                            borderTopWidth: blk.style === "space" ? 0 : 1,
                            borderStyle: blk.style === "dashed" ? "dashed" : "solid",
                            borderColor: theme.borderStrong,
                            marginVertical: 8,
                          }}
                        />
                      );
                    }

                    // items block
                    const items = evalItemsBlock(blk, evaluated);
                    return (
                      <View key={blk.id} style={styles.pvSection}>
                        {blk.heading ? (
                          <Text style={[styles.pvSectionHead, { color: theme.text }]}>
                            {interpolateText(blk.heading, evaluated.vars, evaluated.sourcesByName)}
                          </Text>
                        ) : null}
                        {items.length === 0 ? (
                          <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                            {blk.emptyText || "No items matched."}
                          </Text>
                        ) : (
                          items.map((it, ii) => (
                            <View
                              key={ii}
                              style={[
                                styles.subCard,
                                {
                                  backgroundColor:
                                    blk.layout === "cards" ? theme.bgElevated : "transparent",
                                  borderColor: theme.border,
                                },
                              ]}
                            >
                              <Text style={[styles.cardTitle, { color: theme.text }]}>{it.title}</Text>
                              {it.fields.map((f, fi) => (
                                <Text key={fi} style={[styles.hintTxt, { color: theme.textSoft }]}>
                                  {f.label}: {f.value}
                                </Text>
                              ))}
                              {it.body ? (
                                <Text style={[styles.pvBody, { color: theme.textMuted }]} numberOfLines={5}>
                                  {it.body}
                                </Text>
                              ) : null}
                            </View>
                          ))
                        )}
                      </View>
                    );
                  })}

                  {spec.style.footerText ? (
                    <Text style={[styles.runningText, { color: theme.textMuted, marginTop: 8 }]}>
                      {interpolateText(spec.style.footerText, evaluated.vars, evaluated.sourcesByName)}
                    </Text>
                  ) : null}
                </View>
              </>
            ) : null}
          </ScrollView>
        </KeyboardAvoidingView>

        {/* Picker BottomSheet */}
        <BottomSheet
          visible={Boolean(pickerState)}
          onClose={() => setPickerState(null)}
          title={pickerState?.title ?? "Select"}
          heightFraction={0.6}
        >
          <ScrollView style={{ flex: 1, paddingHorizontal: 14 }}>
            {(pickerState?.options ?? []).map((opt) => {
              const active = pickerState?.selected === opt.value;
              return (
                <Pressable
                  key={`${opt.value}_${opt.label}`}
                  style={[
                    styles.pickerRow,
                    {
                      borderBottomColor: theme.rowSep,
                      backgroundColor: active ? theme.accentBg : "transparent",
                    },
                  ]}
                  onPress={() => {
                    pickerState?.onPick(opt.value);
                    setPickerState(null);
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.pickerRowTitle, { color: active ? theme.accent : theme.text }]}>
                      {opt.label}
                    </Text>
                    {opt.sub ? (
                      <Text style={[styles.hintTxt, { color: theme.textMuted }]}>{opt.sub}</Text>
                    ) : null}
                  </View>
                  {active ? <IconCheck size={15} color={theme.accent} /> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </BottomSheet>
      </SafeAreaView>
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
    gap: 5,
    paddingVertical: 7,
    borderRadius: 7,
  },
  segTxt: { fontSize: 12.5, fontWeight: "600" },
  errorBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  errorTxt: { flex: 1, fontSize: 12.5, fontWeight: "500" },
  scrollContent: { padding: 14, gap: 12, paddingBottom: 42 },
  card: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 13,
  },
  subCard: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    gap: 8,
  },
  cardTitle: { fontSize: 14.5, fontWeight: "600" },
  label: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.4,
    marginBottom: 6,
  },
  smallLabel: { fontSize: 11, fontWeight: "600" },
  hintTxt: { fontSize: 12, lineHeight: 17 },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 14,
  },
  monoInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 13,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
  textArea: {
    minHeight: 84,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 13.5,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  rowGap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  pillRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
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
  selectRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 10,
  },
  selectTxt: { flex: 1, fontSize: 13.5 },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  switchLabel: { fontSize: 13.5, fontWeight: "500" },
  dashedBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 9,
    borderRadius: 9,
    borderWidth: 1,
    borderStyle: "dashed",
  },
  dashedBtnTxt: { fontSize: 13, fontWeight: "600" },
  colorSwatch: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
  },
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
  exportBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  exportBtnTxt: { fontSize: 13.5, fontWeight: "600" },
  previewSheet: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    gap: 14,
  },
  runningText: {
    fontSize: 11,
    textAlign: "center",
  },
  pvHeader: {
    paddingBottom: 10,
    gap: 4,
  },
  pvTitle: { fontSize: 20, fontWeight: "700" },
  pvSub: { fontSize: 13 },
  pvRightTitle: { fontSize: 13, fontWeight: "600", marginTop: 2 },
  pvSection: { gap: 8 },
  pvSectionHead: { fontSize: 15, fontWeight: "700" },
  pvMetaVal: { fontSize: 13, fontWeight: "600" },
  pvBody: { fontSize: 13.5, lineHeight: 20 },
  pvTable: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    overflow: "hidden",
  },
  pvTr: {
    flexDirection: "row",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pvTh: {
    width: 112,
    paddingHorizontal: 9,
    paddingVertical: 8,
    fontSize: 12,
    fontWeight: "700",
  },
  pvTd: {
    width: 112,
    paddingHorizontal: 9,
    paddingVertical: 7,
    fontSize: 12.5,
  },
  pvTdBold: {
    width: 112,
    paddingHorizontal: 9,
    paddingVertical: 8,
    fontSize: 12.5,
    fontWeight: "700",
  },
  kpiGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  kpiCard: {
    minWidth: "46%",
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    padding: 10,
    gap: 3,
  },
  kpiVal: { fontSize: 18, fontWeight: "700" },
  pvEq: {
    borderLeftWidth: 3,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 6,
    gap: 3,
  },
  monoChipTxt: {
    fontSize: 12.5,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
  pickerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerRowTitle: { fontSize: 14, fontWeight: "500" },
});
