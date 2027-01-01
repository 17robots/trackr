import { clampDigits, formatUtcIsoDay, isSafeRegexPattern, parseIsoDayMs, stripScriptComments } from "../formulas";
import { expandReportParamTemplate } from "../RunReportModal";
import { descendantsOfPage, escapeHtml, isBackingList, isCollectionBlock, isInternalPropKey, isPageTile, isTemplateNode, isTrashedNode, monthStartIso, pageTileTargetId, parseCsvIds, parseCsvStrings, parseFlatDcf, todayIso, type PageBlock, type PropValue, type TrackrNode } from "../types";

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


/* ==================== Constants & Defaults ==================== */

export const REPORT_KINDS: { id: ReportKind; label: string }[] = [
  { id: "pdf", label: "PDF" },
  { id: "html", label: "HTML" },
  { id: "markdown", label: "Markdown" },
  { id: "csv", label: "CSV" },
  { id: "json", label: "JSON" },
];

export const THEMES: ReportDocTheme[] = ["invoice", "clean", "executive", "minimal", "mono"];
export const PAGE_SIZES: ("letter" | "a4" | "legal")[] = ["letter", "a4", "legal"];
export const ORIENTATIONS: ("portrait" | "landscape")[] = ["portrait", "landscape"];
export const MARGINS: ReportMargins[] = ["compact", "normal", "wide"];
export const VALUE_FORMATS: ReportValueFormat[] = ["text", "number", "currency", "percent", "date"];
export const TABLE_AGGS: ReportTableAgg[] = ["none", "sum", "avg", "count", "min", "max"];
export const ACCENT_SWATCHES = ["#1d4ed8", "#0f766e", "#7c3aed", "#be123c", "#c2410c", "#1f2937"];

export const BLOCK_KINDS: { kind: ReportDocBlock["kind"]; label: string }[] = [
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
export function makeStudioId(prefix: string): string {
  studioSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${studioSeq}`;
}

export function defaultDocStyle(): ReportDocStyle {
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

export function defaultReportSpec(): ReportDocSpec {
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

export function blankBlock(kind: ReportDocBlock["kind"], defaultSourceId: string): ReportDocBlock {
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

export function parseReportBlockFull(block?: PageBlock | null): {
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

export type EvalVal = string | number | boolean | null;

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

function isBlankVal(v: EvalVal | undefined): boolean {
  return v === null || v === undefined || (typeof v === "string" && v.trim() === "");
}

function isTruthyVal(v: EvalVal | undefined): boolean {
  if (v === null || v === undefined || v === false) return false;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0 && !Number.isNaN(v);
  const s = String(v).trim().toLowerCase();
  return s !== "" && s !== "false" && s !== "0";
}

function cleanFloatVal(n: number): number {
  return Math.abs(n) < 1e-12 ? 0 : Math.round(n * 1e10) / 1e10;
}

function textOfVal(v: EvalVal | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") {
    return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
  }
  return String(v);
}

function splitDateRangeText(raw: EvalVal | undefined): [string, string] | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  const m = s.match(
    /^(\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?)\s*(?:\.\.|->|→|to|–|—)\s*(\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?)$/i,
  );
  if (!m) return null;
  return [m[1].trim(), m[2].trim()];
}

function parseDateTimeUtcMs(raw: EvalVal | undefined): number | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const hh = m[4] !== undefined ? Number(m[4]) : 0;
  const mm = m[5] !== undefined ? Number(m[5]) : 0;
  const ss = m[6] !== undefined ? Number(m[6]) : 0;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hh, mm, ss);
  return Number.isFinite(ms) ? ms : null;
}

function daysUntilDate(raw: EvalVal | undefined): number | null {
  const target = parseIsoDayMs(raw);
  const todayMs = parseIsoDayMs(todayIso());
  if (target === null || todayMs === null) return null;
  return Math.round((target - todayMs) / 86_400_000);
}

function diffDateUnit(
  a: EvalVal | undefined,
  b: EvalVal | undefined,
  unit: string,
): number | null {
  const u = unit.trim().toLowerCase();
  let daysDiff: number | null = null;
  let aMs: number | null = null;
  let bMs: number | null = null;

  if (b === undefined) {
    const range = splitDateRangeText(a);
    if (range) {
      bMs = parseDateTimeUtcMs(range[0]);
      aMs = parseDateTimeUtcMs(range[1]);
      if (aMs !== null && bMs !== null) daysDiff = (aMs - bMs) / 86_400_000;
    } else if (parseDateTimeUtcMs(a) !== null) {
      daysDiff = 1;
    } else {
      const n = toNum(a);
      if (Number.isFinite(n)) daysDiff = n;
    }
  } else {
    aMs = parseDateTimeUtcMs(a);
    bMs = parseDateTimeUtcMs(b);
    if (aMs !== null && bMs !== null) {
      daysDiff = (aMs - bMs) / 86_400_000;
    } else {
      const an = toNum(a);
      const bn = toNum(b);
      if (Number.isFinite(an) && Number.isFinite(bn)) daysDiff = an - bn;
    }
  }
  if (daysDiff === null) return null;

  if (u === "d" || u === "day" || u === "days" || u === "") return cleanFloatVal(daysDiff);
  if (u === "h" || u === "hr" || u === "hour" || u === "hours") return cleanFloatVal(daysDiff * 24);
  if (u === "m" || u === "min" || u === "minute" || u === "minutes") return cleanFloatVal(daysDiff * 1440);
  if (u === "w" || u === "wk" || u === "week" || u === "weeks") return cleanFloatVal(daysDiff / 7);
  if (u === "mo" || u === "month" || u === "months") {
    if (aMs !== null && bMs !== null) {
      const da = new Date(aMs);
      const db = new Date(bMs);
      return cleanFloatVal(
        (da.getUTCFullYear() - db.getUTCFullYear()) * 12 +
          (da.getUTCMonth() - db.getUTCMonth()) +
          (da.getUTCDate() - db.getUTCDate()) / 30,
      );
    }
    return cleanFloatVal(daysDiff / 30.4375);
  }
  if (u === "y" || u === "yr" || u === "year" || u === "years") return cleanFloatVal(daysDiff / 365.25);
  return cleanFloatVal(daysDiff);
}

function readNodeProp(node: TrackrNode, field: string): EvalVal {
  const f = field.trim();
  if (!f) return null;
  const low = f.toLowerCase();
  if (low === "title") return node.title;
  if (low === "id") return node.id;
  if (low === "kind") return node.kind;
  if (low === "updated_at") return node.updated_at;
  if (low === "body" || low === "body_md" || low === "notes") return node.body_md;
  if (low === "models") return (node.models ?? []).join(", ");
  if (node.props && Object.prototype.hasOwnProperty.call(node.props, f)) {
    return node.props[f] as PropValue;
  }
  const norm = low.replace(/[\s_-]+/g, "");
  for (const [k, v] of Object.entries(node.props ?? {})) {
    const kl = k.toLowerCase();
    if (kl === low || kl.replace(/[\s_-]+/g, "") === norm) return v;
  }
  if (low === "name") return node.title;
  return null;
}

export function formatVal(raw: EvalVal, format: ReportValueFormat, sym = "$"): string {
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

/* ---------------- Desktop-parity AST Expression Engine ---------------- */

type ExprTok =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "id"; v: string }
  | { t: "op"; v: string }
  | { t: "eof"; v: "" };

type ExprAst =
  | { t: "lit"; v: EvalVal }
  | { t: "var"; name: string }
  | { t: "neg"; e: ExprAst }
  | { t: "not"; e: ExprAst }
  | { t: "bin"; op: string; l: ExprAst; r: ExprAst }
  | { t: "call"; name: string; args: ExprAst[] };

const MAX_REPORT_EXPR_DEPTH = 64;
const MAX_REPORT_EVAL_STEPS = 50_000;
const MAX_REPORT_AGG_DEPTH = 4;

const REPORT_FUNCTIONS = new Set([
  "sum",
  "avg",
  "min",
  "max",
  "count",
  "first",
  "last",
  "if",
  "coalesce",
  "if_blank",
  "round",
  "floor",
  "ceil",
  "abs",
  "sqrt",
  "currency",
  "fixed",
  "percent",
  "concat",
  "upper",
  "lower",
  "trim",
  "len",
  "empty",
  "filled",
  "num",
  "number",
  "prop",
  "field",
  "today",
  "days",
  "days_between",
  "hours",
  "hours_between",
  "minutes",
  "weeks",
  "months",
  "years",
  "date_diff",
  "datediff",
  "add_days",
  "date_add",
  "start_date",
  "end_date",
  "days_until",
  "days_since",
  "is_today",
  "is_overdue",
  "this_week",
  "contains",
  "includes",
  "starts_with",
  "startswith",
  "ends_with",
  "endswith",
  "matches",
  "regex",
  "in",
  "has_tag",
  "has_model",
]);

function tokenizeReportExpr(src: string): ExprTok[] {
  const tokens: ExprTok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && i + 1 < src.length && /[0-9]/.test(src[i + 1]))) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      const n = Number(src.slice(i, j));
      if (!Number.isFinite(n)) throw new Error(`Invalid number "${src.slice(i, j)}"`);
      tokens.push({ t: "num", v: n });
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      i++;
      let s = "";
      let closed = false;
      while (i < src.length) {
        if (src[i] === "\\" && i + 1 < src.length) {
          i++;
          const esc = src[i];
          if (esc === "n") s += "\n";
          else if (esc === "t") s += "\t";
          else s += esc;
          i++;
          continue;
        }
        if (src[i] === q) {
          closed = true;
          i++;
          break;
        }
        s += src[i];
        i++;
      }
      if (!closed) throw new Error("Unterminated string literal");
      tokens.push({ t: "str", v: s });
      continue;
    }
    if (ch === "[" || ch === "`") {
      const closeCh = ch === "[" ? "]" : "`";
      i++;
      let name = "";
      let closed = false;
      while (i < src.length) {
        if (src[i] === "\\" && i + 1 < src.length) {
          i++;
          name += src[i];
          i++;
          continue;
        }
        if (src[i] === closeCh) {
          closed = true;
          i++;
          break;
        }
        name += src[i];
        i++;
      }
      if (!closed) throw new Error(`Unterminated field reference (${ch}...${closeCh})`);
      tokens.push({ t: "id", v: name.trim() });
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
    if (two === ">=" || two === "<=" || two === "==" || two === "!=" || two === "&&" || two === "||") {
      tokens.push({ t: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/%^(),><!".includes(ch)) {
      tokens.push({ t: "op", v: ch });
      i++;
      continue;
    }
    throw new Error(`Unexpected "${ch}"`);
  }
  tokens.push({ t: "eof", v: "" });
  return tokens;
}

const reportAstCache = new Map<string, ExprAst>();

function parseReportExprAst(src: string): ExprAst {
  const key = src.trim();
  const cached = reportAstCache.get(key);
  if (cached) return cached;

  const tokens = tokenizeReportExpr(key);
  let pos = 0;
  let depth = 0;

  const enter = () => {
    depth++;
    if (depth > MAX_REPORT_EXPR_DEPTH) throw new Error("Expression exceeds maximum nesting depth");
  };
  const leave = () => {
    depth = Math.max(0, depth - 1);
  };
  const peek = (): ExprTok => tokens[pos] ?? { t: "eof", v: "" };
  const next = (): ExprTok => {
    const tok = peek();
    if (pos < tokens.length) pos++;
    return tok;
  };
  const isOp = (...ops: string[]) => {
    const tok = peek();
    return tok.t === "op" && ops.includes(tok.v);
  };

  const binary = (sub: () => ExprAst, ops: string[]): ExprAst => {
    let left = sub();
    while (isOp(...ops)) {
      const op = (next() as { t: "op"; v: string }).v;
      left = { t: "bin", op, l: left, r: sub() };
    }
    return left;
  };

  const parseOr = (): ExprAst => binary(parseAnd, ["||"]);
  const parseAnd = (): ExprAst => binary(parseEquality, ["&&"]);
  const parseEquality = (): ExprAst => binary(parseCompare, ["==", "!="]);
  const parseCompare = (): ExprAst => binary(parseAdd, [">", ">=", "<", "<="]);
  const parseAdd = (): ExprAst => binary(parseMul, ["+", "-"]);
  const parseMul = (): ExprAst => binary(parsePow, ["*", "/", "%"]);
  const parsePow = (): ExprAst => binary(parseUnary, ["^"]);

  const parseUnary = (): ExprAst => {
    if (isOp("-")) {
      next();
      enter();
      try {
        return { t: "neg", e: parseUnary() };
      } finally {
        leave();
      }
    }
    if (isOp("!")) {
      next();
      enter();
      try {
        return { t: "not", e: parseUnary() };
      } finally {
        leave();
      }
    }
    if (isOp("+")) {
      next();
      enter();
      try {
        return parseUnary();
      } finally {
        leave();
      }
    }
    return parsePrimary();
  };

  const parsePrimary = (): ExprAst => {
    const tok = peek();
    if (tok.t === "num") {
      next();
      return { t: "lit", v: tok.v };
    }
    if (tok.t === "str") {
      next();
      return { t: "lit", v: tok.v };
    }
    if (tok.t === "op" && tok.v === "(") {
      next();
      enter();
      try {
        const inner = parseOr();
        if (isOp(")")) next();
        return inner;
      } finally {
        leave();
      }
    }
    if (tok.t === "id") {
      next();
      if (isOp("(")) {
        next();
        enter();
        try {
          const args: ExprAst[] = [];
          if (!isOp(")") && peek().t !== "eof") {
            args.push(parseOr());
            while (isOp(",")) {
              next();
              args.push(parseOr());
            }
          }
          if (isOp(")")) next();
          const fn = tok.v.toLowerCase();
          if (!REPORT_FUNCTIONS.has(fn)) {
            throw new Error(`Unknown function "${tok.v}"`);
          }
          return { t: "call", name: fn, args };
        } finally {
          leave();
        }
      }
      if (tok.v === "true") return { t: "lit", v: true };
      if (tok.v === "false") return { t: "lit", v: false };
      if (tok.v === "null") return { t: "lit", v: null };
      return { t: "var", name: tok.v };
    }
    throw new Error(`Unexpected token "${tok.v || "end"}"`);
  };

  const ast = parseOr();
  if (peek().t !== "eof") {
    throw new Error(`Unexpected token "${peek().v}"`);
  }
  if (reportAstCache.size > 400) reportAstCache.clear();
  reportAstCache.set(key, ast);
  return ast;
}

interface ReportEvalBudget {
  steps: number;
  aggDepth: number;
}

function valuesEqualReport(l: EvalVal, r: EvalVal): boolean {
  if (isBlankVal(l) && isBlankVal(r)) return true;
  if (typeof l === "boolean" || typeof r === "boolean") {
    if (isBlankVal(l) || isBlankVal(r)) return false;
    return isTruthyVal(l) === isTruthyVal(r);
  }
  const ln = toNum(l);
  const rn = toNum(r);
  if (!isBlankVal(l) && !isBlankVal(r) && Number.isFinite(ln) && Number.isFinite(rn)) {
    return Math.abs(ln - rn) < 1e-9;
  }
  return String(l ?? "").trim().toLowerCase() === String(r ?? "").trim().toLowerCase();
}

function compareValuesReport(op: string, l: EvalVal, r: EvalVal): boolean {
  if (isBlankVal(l) || isBlankVal(r)) return false;
  const ln = toNum(l);
  const rn = toNum(r);
  let cmp: number;
  if (Number.isFinite(ln) && Number.isFinite(rn)) {
    cmp = ln - rn;
  } else {
    const ls = String(l).trim();
    const rs = String(r).trim();
    cmp = ls < rs ? -1 : ls > rs ? 1 : 0;
  }
  if (op === ">") return cmp > 0;
  if (op === ">=") return cmp >= 0;
  if (op === "<") return cmp < 0;
  return cmp <= 0;
}

function evalReportAst(
  ast: ExprAst,
  vars: Record<string, EvalVal>,
  sourcesByName: Record<string, TrackrNode[]>,
  row: TrackrNode | undefined,
  currencySymbol: string,
  budget: ReportEvalBudget,
): EvalVal {
  if (++budget.steps > MAX_REPORT_EVAL_STEPS) {
    throw new Error("Expression exceeded evaluation limit");
  }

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

  const sourceNames = Object.keys(sourcesByName);

  const resolveSourceRowsForAgg = (fn: string, name?: EvalVal): TrackrNode[] => {
    if (name === undefined) {
      if (sourceNames.length === 1) return sourcesByName[sourceNames[0]] ?? [];
      if (sourceNames.length === 0) throw new Error(`${fn}(): this report has no data source`);
      throw new Error(
        `${fn}() needs a source name (${sourceNames.map((n) => JSON.stringify(n)).join(", ")})`,
      );
    }
    const rows = lookupSource(String(name ?? ""));
    if (!rows) throw new Error(`Unknown source "${String(name ?? "")}"`);
    return rows;
  };

  const evalRowValues = (rows: TrackrNode[], rowExpr: string): EvalVal[] => {
    if (budget.aggDepth >= MAX_REPORT_AGG_DEPTH) {
      throw new Error("Nested aggregate expressions too deep");
    }
    const compiled = parseReportExprAst(rowExpr);
    budget.aggDepth++;
    try {
      return rows.map((r) => evalReportAst(compiled, vars, sourcesByName, r, currencySymbol, budget));
    } finally {
      budget.aggDepth--;
    }
  };

  switch (ast.t) {
    case "lit":
      return ast.v;
    case "var":
      return resolveIdent(ast.name);
    case "not":
      return !isTruthyVal(evalReportAst(ast.e, vars, sourcesByName, row, currencySymbol, budget));
    case "neg": {
      const v = evalReportAst(ast.e, vars, sourcesByName, row, currencySymbol, budget);
      const n = toNum(v);
      return isBlankVal(v) || !Number.isFinite(n) ? null : -n;
    }
    case "bin": {
      const l = evalReportAst(ast.l, vars, sourcesByName, row, currencySymbol, budget);
      if (ast.op === "||") {
        return isTruthyVal(l)
          ? l
          : evalReportAst(ast.r, vars, sourcesByName, row, currencySymbol, budget);
      }
      if (ast.op === "&&") {
        return isTruthyVal(l)
          ? evalReportAst(ast.r, vars, sourcesByName, row, currencySymbol, budget)
          : l;
      }
      const r = evalReportAst(ast.r, vars, sourcesByName, row, currencySymbol, budget);
      if (ast.op === "==") return valuesEqualReport(l, r);
      if (ast.op === "!=") return !valuesEqualReport(l, r);
      if (ast.op === "+") {
        if (
          (typeof l === "string" || typeof r === "string") &&
          (isBlankVal(l) || isBlankVal(r) || !Number.isFinite(toNum(l)) || !Number.isFinite(toNum(r)))
        ) {
          return `${textOfVal(l)}${textOfVal(r)}`;
        }
        const ln = toNum(l);
        const rn = toNum(r);
        return cleanFloatVal((Number.isFinite(ln) ? ln : 0) + (Number.isFinite(rn) ? rn : 0));
      }
      if (ast.op === "-" || ast.op === "*" || ast.op === "/" || ast.op === "%" || ast.op === "^") {
        const ln = toNum(l);
        const rn = toNum(r);
        const a = Number.isFinite(ln) ? ln : 0;
        const b = Number.isFinite(rn) ? rn : 0;
        if (ast.op === "-") return cleanFloatVal(a - b);
        if (ast.op === "*") return cleanFloatVal(a * b);
        if (ast.op === "/") return b === 0 ? 0 : cleanFloatVal(a / b);
        if (ast.op === "%") return b === 0 ? 0 : cleanFloatVal(a % b);
        return cleanFloatVal(Math.pow(a, b));
      }
      return compareValuesReport(ast.op, l, r);
    }
    case "call": {
      const fn = ast.name;
      if (fn === "if") {
        const cond = ast.args[0]
          ? evalReportAst(ast.args[0], vars, sourcesByName, row, currencySymbol, budget)
          : null;
        const branch = isTruthyVal(cond) ? ast.args[1] : ast.args[2];
        return branch
          ? evalReportAst(branch, vars, sourcesByName, row, currencySymbol, budget)
          : null;
      }

      // Source aggregate functions: support BOTH desktop quoted syntax
      // (`sum("work", "Hours * Rate")`, `sum("Hours")`, `count("work", "Status == 'Done'")`)
      // AND legacy unquoted syntax (`sum(work.Hours)`, `sum(work, "Hours")`, `count(work)`).
      if (
        fn === "sum" ||
        fn === "avg" ||
        fn === "min" ||
        fn === "max" ||
        fn === "count" ||
        fn === "first" ||
        fn === "last"
      ) {
        let legacyRows: TrackrNode[] | undefined;
        let legacyRowExpr = "";

        if (ast.args.length === 1 && ast.args[0].t === "var") {
          const vName = ast.args[0].name;
          if (vName.includes(".")) {
            const parts = vName.split(".");
            const found = lookupSource(parts[0]);
            if (found) {
              legacyRows = found;
              legacyRowExpr = parts.slice(1).join(".");
            }
          } else if (fn === "count") {
            const found = lookupSource(vName);
            if (found) {
              legacyRows = found;
              legacyRowExpr = "";
            }
          }
        } else if (ast.args.length >= 2 && ast.args[0].t === "var") {
          const found = lookupSource(ast.args[0].name);
          if (found) {
            legacyRows = found;
            const second = ast.args[1];
            legacyRowExpr =
              second.t === "var"
                ? second.name
                : String(
                    evalReportAst(second, vars, sourcesByName, row, currencySymbol, budget) ?? "",
                  ).trim();
          }
        }

        if (legacyRows !== undefined) {
          if (fn === "count") {
            if (!legacyRowExpr) return legacyRows.length;
            return evalRowValues(legacyRows, legacyRowExpr).filter(isTruthyVal).length;
          }
          if (fn === "first" || fn === "last") {
            const target = fn === "first" ? legacyRows[0] : legacyRows[legacyRows.length - 1];
            if (!target) return "";
            if (!legacyRowExpr) return target.title ?? "";
            const compiled = parseReportExprAst(legacyRowExpr);
            return evalReportAst(compiled, vars, sourcesByName, target, currencySymbol, budget) ?? "";
          }
          if (!legacyRowExpr) return 0;
          const nums = evalRowValues(legacyRows, legacyRowExpr)
            .filter((v) => !isBlankVal(v))
            .map(toNum)
            .filter(Number.isFinite);
          if (nums.length === 0) return 0;
          if (fn === "sum") return cleanFloatVal(nums.reduce((a, b) => a + b, 0));
          if (fn === "avg") return cleanFloatVal(nums.reduce((a, b) => a + b, 0) / nums.length);
          if (fn === "min") return Math.min(...nums);
          return Math.max(...nums);
        }

        const args = ast.args.map((a) =>
          evalReportAst(a, vars, sourcesByName, row, currencySymbol, budget),
        );
        const a0 = args[0] ?? null;

        if (fn === "count") {
          const rows = resolveSourceRowsForAgg(fn, args.length >= 1 ? a0 : undefined);
          const cond = String(args[1] ?? "").trim();
          if (!cond) return rows.length;
          return evalRowValues(rows, cond).filter(isTruthyVal).length;
        }

        if (fn === "first" || fn === "last") {
          const hasName = args.length >= 2;
          const rows = resolveSourceRowsForAgg(fn, hasName ? a0 : undefined);
          const fld = String((hasName ? args[1] : a0) ?? "").trim();
          const target = fn === "first" ? rows[0] : rows[rows.length - 1];
          if (!target) return "";
          if (!fld) return target.title ?? "";
          const direct = readNodeProp(target, fld);
          if (direct !== null) return direct;
          const compiled = parseReportExprAst(fld);
          return evalReportAst(compiled, vars, sourcesByName, target, currencySymbol, budget) ?? "";
        }

        if (fn === "min" || fn === "max") {
          const overSource =
            sourceNames.length > 0 &&
            typeof a0 === "string" &&
            a0.trim() !== "" &&
            !Number.isFinite(toNum(a0));
          let nums: number[];
          if (overSource) {
            const hasName = args.length >= 2;
            const rows = resolveSourceRowsForAgg(fn, hasName ? a0 : undefined);
            const rowExpr = String((hasName ? args[1] : a0) ?? "").trim();
            nums = rowExpr
              ? evalRowValues(rows, rowExpr)
                  .filter((v) => !isBlankVal(v))
                  .map(toNum)
                  .filter(Number.isFinite)
              : [];
          } else {
            nums = args
              .filter((v) => !isBlankVal(v))
              .map(toNum)
              .filter(Number.isFinite);
          }
          if (nums.length === 0) return overSource ? 0 : null;
          return fn === "min" ? Math.min(...nums) : Math.max(...nums);
        }

        // sum / avg
        if (
          args.length >= 1 &&
          typeof a0 === "string" &&
          a0.trim() !== "" &&
          !Number.isFinite(toNum(a0))
        ) {
          const hasName = args.length >= 2;
          const rows = resolveSourceRowsForAgg(fn, hasName ? a0 : undefined);
          const rowExpr = String((hasName ? args[1] : a0) ?? "").trim();
          if (!rowExpr) return 0;
          const nums = evalRowValues(rows, rowExpr)
            .filter((v) => !isBlankVal(v))
            .map(toNum)
            .filter(Number.isFinite);
          if (nums.length === 0) return 0;
          const total = nums.reduce((s, x) => s + x, 0);
          return cleanFloatVal(fn === "sum" ? total : total / nums.length);
        }

        // Fallback: numeric literal sum/avg e.g. sum(1, 2, 3)
        const nums = args
          .filter((v) => !isBlankVal(v))
          .map(toNum)
          .filter(Number.isFinite);
        if (nums.length === 0) return 0;
        const total = nums.reduce((s, x) => s + x, 0);
        return cleanFloatVal(fn === "sum" ? total : total / nums.length);
      }

      const args = ast.args.map((a) =>
        evalReportAst(a, vars, sourcesByName, row, currencySymbol, budget),
      );
      const a0 = args[0] ?? null;

      if (fn === "prop" || fn === "field") {
        return resolveIdent(isBlankVal(a0) ? "" : String(a0));
      }
      if (fn === "today") return todayIso();
      if (fn === "coalesce" || fn === "if_blank") {
        for (const a of args) {
          if (!isBlankVal(a)) return a;
        }
        return null;
      }
      if (fn === "days" || fn === "days_between") {
        return diffDateUnit(a0, args.length >= 2 ? args[1] : undefined, "days");
      }
      if (fn === "hours" || fn === "hours_between") {
        return diffDateUnit(a0, args.length >= 2 ? args[1] : undefined, "hours");
      }
      if (fn === "minutes") {
        return diffDateUnit(a0, args.length >= 2 ? args[1] : undefined, "minutes");
      }
      if (fn === "weeks") {
        return diffDateUnit(a0, args.length >= 2 ? args[1] : undefined, "weeks");
      }
      if (fn === "months") {
        return diffDateUnit(a0, args.length >= 2 ? args[1] : undefined, "months");
      }
      if (fn === "years") {
        return diffDateUnit(a0, args.length >= 2 ? args[1] : undefined, "years");
      }
      if (fn === "date_diff" || fn === "datediff") {
        const unit = args[2] !== undefined && !isBlankVal(args[2]) ? String(args[2]) : "days";
        return diffDateUnit(a0, args.length >= 2 ? args[1] : undefined, unit);
      }
      if (fn === "add_days" || fn === "date_add") {
        const baseMs = parseIsoDayMs(a0);
        const delta = toNum(args[1]);
        if (baseMs === null || !Number.isFinite(delta)) return null;
        return formatUtcIsoDay(baseMs + Math.round(delta) * 86_400_000);
      }
      if (fn === "start_date") {
        const range = splitDateRangeText(a0);
        if (range) return range[0].slice(0, 10);
        const ms = parseIsoDayMs(a0);
        return ms !== null ? formatUtcIsoDay(ms) : null;
      }
      if (fn === "end_date") {
        const range = splitDateRangeText(a0);
        if (range) return range[1].slice(0, 10);
        const ms = parseIsoDayMs(a0);
        return ms !== null ? formatUtcIsoDay(ms) : null;
      }
      if (fn === "days_until") return daysUntilDate(a0);
      if (fn === "days_since") {
        const d = daysUntilDate(a0);
        return d === null ? null : -d;
      }
      if (fn === "is_today") return daysUntilDate(a0) === 0;
      if (fn === "is_overdue") {
        const d = daysUntilDate(a0);
        return d !== null && d < 0;
      }
      if (fn === "this_week") {
        const d = daysUntilDate(a0);
        return d !== null && d >= 0 && d <= 7;
      }
      if (fn === "round") {
        const n = toNum(a0);
        if (!Number.isFinite(n)) return null;
        const factor = Math.pow(10, clampDigits(args[1], 0, 10));
        return Math.round(n * factor) / factor;
      }
      if (fn === "floor") {
        const n = toNum(a0);
        return Number.isFinite(n) ? Math.floor(n) : null;
      }
      if (fn === "ceil") {
        const n = toNum(a0);
        return Number.isFinite(n) ? Math.ceil(n) : null;
      }
      if (fn === "abs") {
        const n = toNum(a0);
        return Number.isFinite(n) ? Math.abs(n) : null;
      }
      if (fn === "sqrt") {
        const n = toNum(a0);
        return Number.isFinite(n) && n >= 0 ? Math.sqrt(n) : null;
      }
      if (fn === "currency") {
        const sym =
          args[1] !== undefined && !isBlankVal(args[1]) ? String(args[1]) : currencySymbol || "$";
        const n = toNum(a0);
        return formatVal(Number.isFinite(n) ? n : 0, "currency", sym);
      }
      if (fn === "fixed") {
        const n = toNum(a0);
        return Number.isFinite(n) ? n.toFixed(clampDigits(args[1], 2, 10)) : "0";
      }
      if (fn === "percent") {
        const n = toNum(a0);
        return Number.isFinite(n) ? `${Math.round(n * 100) / 100}%` : "0%";
      }
      if (fn === "concat") return args.map(textOfVal).join("");
      if (fn === "upper") return textOfVal(a0).toUpperCase();
      if (fn === "lower") return textOfVal(a0).toLowerCase();
      if (fn === "trim") return textOfVal(a0).trim();
      if (fn === "len") return isBlankVal(a0) ? 0 : String(a0).length;
      if (fn === "empty") return isBlankVal(a0);
      if (fn === "filled") return !isBlankVal(a0);
      if (fn === "num" || fn === "number") {
        const n = toNum(a0);
        return Number.isFinite(n) ? n : 0;
      }
      if (fn === "contains" || fn === "includes") {
        const needle = String(args[1] ?? "").toLowerCase();
        return needle === "" ? true : String(a0 ?? "").toLowerCase().includes(needle);
      }
      if (fn === "starts_with" || fn === "startswith") {
        return String(a0 ?? "").toLowerCase().startsWith(String(args[1] ?? "").toLowerCase());
      }
      if (fn === "ends_with" || fn === "endswith") {
        return String(a0 ?? "").toLowerCase().endsWith(String(args[1] ?? "").toLowerCase());
      }
      if (fn === "regex" || fn === "matches") {
        // MOB-SEC-07: Guard regex against ReDoS
        const text = String(a0 ?? "");
        const pat = String(args[1] ?? "");
        if (!pat) return true;
        if (text.length > 4096 || !isSafeRegexPattern(pat)) return false;
        try {
          return new RegExp(pat, "i").test(text);
        } catch {
          return false;
        }
      }
      if (fn === "in") {
        if (args.length < 2) return false;
        const target = String(a0 ?? "").trim().toLowerCase();
        return args.slice(1).some((x) => String(x ?? "").trim().toLowerCase() === target);
      }
      if (fn === "has_tag") {
        const tag = String(a0 ?? "").replace(/^#/, "").trim().toLowerCase();
        if (!tag || !row) return false;
        const bodyLow = (row.body_md ?? "").toLowerCase();
        if (
          new RegExp(`#${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9_-])`, "i").test(
            bodyLow,
          )
        ) {
          return true;
        }
        for (const [k, v] of Object.entries(row.props ?? {})) {
          if (k.toLowerCase() === "tags" || k.toLowerCase() === "tag") {
            const parts = String(v ?? "")
              .toLowerCase()
              .split(/[,\s]+/)
              .map((s) => s.replace(/^#/, "").trim());
            if (parts.includes(tag)) return true;
          }
        }
        return false;
      }
      if (fn === "has_model") {
        const m = String(a0 ?? "").trim().toLowerCase();
        if (!m || !row) return false;
        return (row.models ?? []).some((x) => x.toLowerCase() === m);
      }
      throw new Error(`Unknown function "${fn}"`);
    }
  }
}

/** Safe AST expression evaluator for report formulas, calculations & filter scripts. */
export function evalExpression(
  expr: string,
  vars: Record<string, EvalVal>,
  sourcesByName: Record<string, TrackrNode[]>,
  row?: TrackrNode,
  currencySymbol = "$",
): { ok: true; value: EvalVal } | { ok: false; error: string } {
  const src = (expr || "").trim();
  if (!src) return { ok: true, value: "" };
  try {
    const ast = parseReportExprAst(src);
    const value = evalReportAst(ast, vars, sourcesByName, row, currencySymbol, {
      steps: 0,
      aggDepth: 0,
    });
    return { ok: true, value };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Eval error" };
  }
}

export function interpolateText(
  text: string,
  vars: Record<string, EvalVal>,
  sourcesByName: Record<string, TrackrNode[]>,
  currencySymbol = "$",
): string {
  return (text || "").replace(/\{\{([^}]+)\}\}/g, (_, rawExpr: string) => {
    const res = evalExpression(rawExpr, vars, sourcesByName, undefined, currencySymbol);
    if (!res.ok || res.value === null || res.value === undefined) return "";
    return textOfVal(res.value);
  });
}

export function resolveCollectionNodesMobile(
  colBlk: PageBlock,
  allNodes: TrackrNode[],
  allBlocks: PageBlock[] = [],
  visited = new Set<number>(),
): TrackrNode[] {
  if (visited.has(colBlk.id)) return [];
  visited.add(colBlk.id);

  const cfg = parseFlatDcf(colBlk.config_dcf);
  const byId = new Map<number, TrackrNode>();

  const blocksById = new Map<number, PageBlock>();
  const pinnedDocIds = new Set<number>();
  for (const blk of allBlocks) {
    blocksById.set(blk.id, blk);
    if (isPageTile(blk)) {
      const nid = pageTileTargetId(parseFlatDcf(blk.config_dcf));
      if (nid > 0) pinnedDocIds.add(nid);
    }
  }

  // 1. Pull in items from any tied-in Collection blocks (cycle-safe union)
  const linkedBlockIds = parseCsvIds(cfg.source_collections);
  for (const bid of linkedBlockIds) {
    const srcBlock = blocksById.get(bid);
    if (!srcBlock) continue;
    const subNodes = resolveCollectionNodesMobile(
      srcBlock,
      allNodes,
      allBlocks,
      new Set(visited),
    );
    for (const n of subNodes) byId.set(n.id, n);
  }

  // 2. Own source query (if no linked collections OR own scope/source pages explicitly set)
  const explicitPages = parseCsvIds(cfg.source_containers || cfg.source_ids);
  const scope = (cfg.scope || "local").trim();
  const hasOwnQuery =
    linkedBlockIds.length === 0 || explicitPages.length > 0 || scope !== "none";

  if (hasOwnQuery && (linkedBlockIds.length === 0 || cfg.include_own !== "false")) {
    let list: TrackrNode[];
    if (explicitPages.length > 0) {
      const includeSubs = cfg.include_subtrees === "true";
      const gathered = new Map<number, TrackrNode>();
      for (const cid of explicitPages) {
        const subset = includeSubs
          ? descendantsOfPage(allNodes, cid)
          : allNodes.filter((n) => n.parent_id === cid);
        for (const n of subset) gathered.set(n.id, n);
      }
      list = Array.from(gathered.values());
    } else if (scope === "global") {
      list = allNodes;
    } else if (scope === "subtree") {
      list = descendantsOfPage(allNodes, colBlk.container_id);
    } else {
      list = allNodes.filter((n) => n.parent_id === colBlk.container_id);
    }

    const models = parseCsvStrings(cfg.models || cfg.model);
    const collectionTag = (cfg.collection_tag || "").trim();

    list = list.filter(
      (n) =>
        !isTrashedNode(n) &&
        !isTemplateNode(n) &&
        !isBackingList(n) &&
        !pinnedDocIds.has(n.id),
    );

    if (models.length > 0) {
      list = list.filter((n) => models.some((m) => (n.models ?? []).includes(m)));
    }

    if (collectionTag && scope === "local" && explicitPages.length === 0) {
      list = list.filter((n) => String(n.props?._collection ?? "").trim() === collectionTag);
    }

    for (const n of list) byId.set(n.id, n);
  }

  return Array.from(byId.values());
}

export function resolveSourceRows(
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
    rows = resolveCollectionNodesMobile(colBlk, allNodes, allBlocks);
  } else {
    rows = allNodes.filter(
      (n) =>
        (!page || n.parent_id === page.id) &&
        !isTemplateNode(n) &&
        !isTrashedNode(n) &&
        !isBackingList(n),
    );
    if (src.collectionTag?.trim()) {
      const tag = src.collectionTag.trim();
      rows = rows.filter((n) => String(n.props?._collection ?? "").trim() === tag);
    }
  }

  // Date field filter (supports single ISO dates & inline date ranges)
  if (src.dateField?.trim()) {
    const df = src.dateField.trim();
    const startVal = (src.startDateParam ? params[src.startDateParam] : "")?.trim().slice(0, 10) ?? "";
    const endVal = (src.endDateParam ? params[src.endDateParam] : "")?.trim().slice(0, 10) ?? "";
    if (startVal || endVal) {
      rows = rows.filter((n) => {
        const rawVal = readNodeProp(n, df);
        const span = splitDateRangeText(rawVal);
        const dayStart = span ? span[0].slice(0, 10) : String(rawVal ?? "").trim().slice(0, 10);
        const dayEnd = span ? span[1].slice(0, 10) : dayStart;
        if (!dayStart) return false;
        if (startVal && dayEnd < startVal) return false;
        if (endVal && dayStart > endVal) return false;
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

  // Scriptable Filter (supports bare param names, {{param}}, and full expression syntax)
  if (src.filterScript?.trim()) {
    const interpolated = src.filterScript.replace(/\{\{([^}]+)\}\}/g, (_, k: string) => {
      const key = k.trim();
      const val = Object.prototype.hasOwnProperty.call(params, key)
        ? params[key]
        : expandReportParamTemplate(`{{${key}}}`);
      const resolved = val === `{{${key}}}` ? "" : val;
      return JSON.stringify(resolved ?? "");
    });
    const cleanedScript = stripScriptComments(interpolated).trim();
    if (cleanedScript) {
      let scriptAst: ExprAst;
      try {
        scriptAst = parseReportExprAst(cleanedScript);
      } catch (e) {
        return {
          rows: [],
          error: `Filter script: ${e instanceof Error ? e.message : String(e)}`,
        };
      }
      const scriptVars: Record<string, EvalVal> = {
        today: todayIso(),
        month_start: monthStartIso(),
        ...params,
      };
      rows = rows.filter((n) => {
        try {
          const val = evalReportAst(scriptAst, scriptVars, {}, n, "$", {
            steps: 0,
            aggDepth: 0,
          });
          return isTruthyVal(val);
        } catch {
          return false;
        }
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

export interface EvaluatedContext {
  vars: Record<string, EvalVal>;
  sourcesById: Record<string, TrackrNode[]>;
  sourcesByName: Record<string, TrackrNode[]>;
  sourceErrors: Record<string, string>;
  calcResults: Record<string, { value: EvalVal; formatted: string; error?: string }>;
  currencySymbol: string;
  totalRows: number;
}

export function evaluateSpec(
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
      const res = evalExpression(row.expr, vars, sourcesByName, undefined, sym);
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

export function evalTableBlock(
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
        const r = evalExpression(
          col.formula ?? "",
          ctx.vars,
          ctx.sourcesByName,
          n,
          ctx.currencySymbol,
        );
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

export function evalItemsBlock(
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

/** Returns true if evaluating or exporting this report spec depends on node body text. */
export function specNeedsNodeBodies(spec: ReportDocSpec): boolean {
  const isBodyField = (raw?: string) => {
    const low = (raw || "").trim().toLowerCase();
    return low === "body" || low === "body_md" || low === "notes";
  };
  for (const s of spec.sources) {
    if (s.filterScript && s.filterScript.trim()) return true;
    if (isBodyField(s.filterField)) return true;
    if (s.filterRules?.some((r) => isBodyField(r.field))) return true;
  }
  for (const b of spec.blocks) {
    if (b.kind === "items") {
      if (b.showBody) return true;
      if (parseCsvStrings(b.fields).some((f) => isBodyField(f))) return true;
    } else if (b.kind === "table") {
      for (const c of b.columns) {
        if (isBodyField(c.field)) return true;
        if (c.formula && /\b(body|body_md|notes|has_tag)\b/i.test(c.formula)) return true;
      }
    }
  }
  return false;
}

export function renderExportOutput(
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
        parts.push(`# ${interpolateText(blk.title, ctx.vars, ctx.sourcesByName, ctx.currencySymbol)}`);
        if (blk.subtitle) parts.push(`_${interpolateText(blk.subtitle, ctx.vars, ctx.sourcesByName, ctx.currencySymbol)}_`);
        parts.push("");
      } else if (blk.kind === "meta") {
        for (const p of [...blk.leftPairs, ...blk.rightPairs]) {
          parts.push(`- **${p.label}:** ${interpolateText(p.value, ctx.vars, ctx.sourcesByName, ctx.currencySymbol)}`);
        }
        parts.push("");
      } else if (blk.kind === "text") {
        if (blk.heading) parts.push(`## ${interpolateText(blk.heading, ctx.vars, ctx.sourcesByName, ctx.currencySymbol)}`);
        parts.push(interpolateText(blk.markdown, ctx.vars, ctx.sourcesByName, ctx.currencySymbol), "");
      } else if (blk.kind === "table") {
        if (blk.heading) parts.push(`## ${interpolateText(blk.heading, ctx.vars, ctx.sourcesByName, ctx.currencySymbol)}`);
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
        if (blk.heading) parts.push(`## ${interpolateText(blk.heading, ctx.vars, ctx.sourcesByName, ctx.currencySymbol)}`);
        for (const r of blk.rows) {
          const val = ctx.calcResults[r.id]?.formatted ?? "";
          parts.push(r.emphasize ? `- **${r.label}: ${val}**` : `- ${r.label}: ${val}`);
        }
        parts.push("");
      } else if (blk.kind === "equation") {
        const evalSuffix =
          blk.showEvaluated && blk.evalExpr
            ? (() => {
                const ev = evalExpression(
                  blk.evalExpr,
                  ctx.vars,
                  ctx.sourcesByName,
                  undefined,
                  ctx.currencySymbol,
                );
                return ev.ok
                  ? ` = ${formatVal(ev.value, blk.format ?? "number", ctx.currencySymbol)}`
                  : "";
              })()
            : "";
        parts.push(`> **${blk.label || "Formula"}:** \`${blk.math}${evalSuffix}\``, "");
      } else if (blk.kind === "divider") {
        parts.push("---", "");
      } else if (blk.kind === "items") {
        if (blk.heading) parts.push(`## ${interpolateText(blk.heading, ctx.vars, ctx.sourcesByName, ctx.currencySymbol)}`);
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

  // HTML (used for both html and pdf) — applies spec.style (theme, margins, orientation, accent, header/footer)
  const st = spec.style;
  const rawAccent = (st.accentColor || "").trim();
  const accent = /^#[0-9a-fA-F]{3,8}$/.test(rawAccent) ? rawAccent : "#1d4ed8";
  const pageSizeCss = `${st.pageSize === "a4" ? "A4" : st.pageSize === "legal" ? "legal" : "letter"} ${st.orientation === "landscape" ? "landscape" : "portrait"}`;
  const marginCss = st.margins === "compact" ? "11mm" : st.margins === "wide" ? "24mm" : "17mm";
  const fontCss =
    st.fontFamily === "serif"
      ? '"Georgia", "Times New Roman", serif'
      : st.fontFamily === "mono"
        ? 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
        : '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif';
  const fontSizePt = Math.max(7, Math.min(20, Number(st.fontSize) || 10));
  const maxWidthCss = st.orientation === "landscape" ? "1060px" : "800px";
  const pageNumbersCss = st.showPageNumbers
    ? '@bottom-right { content: "Page " counter(page) " of " counter(pages); font-size: 8.5pt; color: #6b7280; }'
    : "";
  const titleSizeCss =
    st.theme === "invoice" ? "24pt" : st.theme === "executive" ? "21pt" : "19pt";
  const titleLetterSpacingCss = st.theme === "invoice" ? "0.04em" : "-0.02em";
  const titleColorCss =
    st.theme === "minimal" || st.theme === "mono" ? "var(--ink)" : "var(--accent)";
  const headingTransformCss =
    st.theme === "invoice" || st.theme === "executive" ? "uppercase" : "none";
  const headingSpacingCss =
    st.theme === "invoice" || st.theme === "executive" ? "0.05em" : "-0.01em";
  const thColorCss = st.theme === "executive" ? "#ffffff" : "var(--ink-soft)";
  const thBgCss = st.theme === "executive" ? "var(--accent)" : "var(--tint)";
  const thBorderCss = st.theme === "executive" ? "var(--accent)" : "var(--line-strong)";

  const runningHeaderHtml = st.headerText?.trim()
    ? `<div class="running-header">${escapeHtml(
        interpolateText(st.headerText, ctx.vars, ctx.sourcesByName, ctx.currencySymbol),
      )}</div>`
    : "";
  const runningFooterHtml = st.footerText?.trim()
    ? `<footer class="running-footer">${escapeHtml(
        interpolateText(st.footerText, ctx.vars, ctx.sourcesByName, ctx.currencySymbol),
      )}</footer>`
    : "";

  const bodyParts: string[] = [];
  for (const blk of spec.blocks) {
    if (blk.kind === "header") {
      const title = escapeHtml(interpolateText(blk.title, ctx.vars, ctx.sourcesByName, ctx.currencySymbol));
      const subtitle = blk.subtitle
        ? escapeHtml(interpolateText(blk.subtitle, ctx.vars, ctx.sourcesByName, ctx.currencySymbol))
        : "";
      const rightTitle = blk.rightTitle
        ? escapeHtml(interpolateText(blk.rightTitle, ctx.vars, ctx.sourcesByName, ctx.currencySymbol))
        : "";
      const rightLines = (blk.rightLines ?? "")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => `<div>${escapeHtml(interpolateText(l, ctx.vars, ctx.sourcesByName, ctx.currencySymbol))}</div>`)
        .join("");
      const alignCls = blk.align === "center" ? "align-center" : blk.align === "left" ? "align-left" : "align-split";
      bodyParts.push(
        `<header class="doc-header ${alignCls}${blk.showAccentBar ? " has-accent-bar" : ""}"><div class="doc-header-left"><h1 class="doc-title">${title}</h1>${
          subtitle ? `<div class="doc-subtitle">${subtitle}</div>` : ""
        }</div>${
          rightTitle || rightLines
            ? `<div class="doc-header-right">${rightTitle ? `<div class="doc-brand">${rightTitle}</div>` : ""}${rightLines}</div>`
            : ""
        }</header>`,
      );
    } else if (blk.kind === "meta") {
      const renderSide = (heading: string | undefined, pairs: ReportMetaPair[]) => {
        if (!heading && pairs.length === 0) return "";
        const rows = pairs
          .filter((p) => p.label.trim() || p.value.trim())
          .map(
            (p) =>
              `<div class="meta-row"><span class="meta-label">${escapeHtml(p.label)}</span><span class="meta-val">${escapeHtml(
                interpolateText(p.value, ctx.vars, ctx.sourcesByName, ctx.currencySymbol),
              )}</span></div>`,
          )
          .join("");
        return `<div class="meta-col">${heading ? `<div class="meta-heading">${escapeHtml(heading)}</div>` : ""}${rows}</div>`;
      };
      bodyParts.push(
        `<section class="doc-meta-grid">${renderSide(blk.leftHeading, blk.leftPairs)}${renderSide(blk.rightHeading, blk.rightPairs)}</section>`,
      );
    } else if (blk.kind === "text") {
      bodyParts.push(
        `<section class="doc-text-block">${
          blk.heading ? `<h2 class="section-heading">${escapeHtml(interpolateText(blk.heading, ctx.vars, ctx.sourcesByName, ctx.currencySymbol))}</h2>` : ""
        }<p class="prose">${escapeHtml(interpolateText(blk.markdown, ctx.vars, ctx.sourcesByName, ctx.currencySymbol)).replace(/\n/g, "<br/>")}</p></section>`,
      );
    } else if (blk.kind === "table") {
      const td = evalTableBlock(blk, ctx);
      const tblCls = [
        "studio-table",
        blk.striped ? "striped" : "",
        blk.bordered ? "bordered" : "",
        blk.compact ? "compact" : "",
      ]
        .filter(Boolean)
        .join(" ");
      const th = td.headers
        .map((h, i) => `<th style="text-align:${blk.columns[i]?.align ?? "left"}">${escapeHtml(h)}</th>`)
        .join("");
      const trs = td.rows
        .map(
          (r) =>
            `<tr>${r.cells
              .map((c, ci) => `<td style="text-align:${blk.columns[ci]?.align ?? "left"}">${escapeHtml(c || "—")}</td>`)
              .join("")}</tr>`,
        )
        .join("");
      const tfoot = td.hasSummary
        ? `<tfoot><tr>${td.summaries
            .map((s, ci) => `<td style="text-align:${blk.columns[ci]?.align ?? "left"}">${escapeHtml(s)}</td>`)
            .join("")}</tr></tfoot>`
        : "";
      bodyParts.push(
        `<section class="doc-table-block">${
          blk.heading ? `<h2 class="section-heading">${escapeHtml(interpolateText(blk.heading, ctx.vars, ctx.sourcesByName, ctx.currencySymbol))}</h2>` : ""
        }<table class="${tblCls}"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody>${tfoot}</table></section>`,
      );
    } else if (blk.kind === "calculations") {
      const heading = blk.heading
        ? `<h2 class="section-heading">${escapeHtml(interpolateText(blk.heading, ctx.vars, ctx.sourcesByName, ctx.currencySymbol))}</h2>`
        : "";
      if (blk.layout === "kpis") {
        const cards = blk.rows
          .map(
            (r) =>
              `<div class="kpi-card${r.emphasize ? " emph" : ""}"><div class="kpi-label">${escapeHtml(r.label)}</div><div class="kpi-val">${escapeHtml(
                ctx.calcResults[r.id]?.formatted ?? "",
              )}</div></div>`,
          )
          .join("");
        bodyParts.push(`<section class="doc-calc-block">${heading}<div class="kpi-grid">${cards}</div></section>`);
      } else {
        const rowsHtml = blk.rows
          .map(
            (r) =>
              `<div class="total-row${r.emphasize ? " emph" : ""}"><span>${escapeHtml(r.label)}</span><span>${escapeHtml(
                ctx.calcResults[r.id]?.formatted ?? "",
              )}</span></div>`,
          )
          .join("");
        bodyParts.push(`<section class="doc-calc-block">${heading}<div class="totals-box">${rowsHtml}</div></section>`);
      }
    } else if (blk.kind === "equation") {
      const evalSuffix =
        blk.showEvaluated && blk.evalExpr
          ? (() => {
              const ev = evalExpression(
                blk.evalExpr,
                ctx.vars,
                ctx.sourcesByName,
                undefined,
                ctx.currencySymbol,
              );
              return ev.ok
                ? ` = ${formatVal(ev.value, blk.format ?? "number", ctx.currencySymbol)}`
                : "";
            })()
          : "";
      bodyParts.push(
        `<blockquote class="doc-equation"><strong>${escapeHtml(
          blk.label || "Formula",
        )}:</strong> <code>${escapeHtml(`${blk.math}${evalSuffix}`)}</code></blockquote>`,
      );
    } else if (blk.kind === "divider") {
      if (blk.style === "space") {
        bodyParts.push(`<div class="doc-spacer"></div>`);
      } else {
        bodyParts.push(`<hr class="doc-divider${blk.style === "dashed" ? " dashed" : ""}"/>`);
      }
    } else if (blk.kind === "items") {
      const items = evalItemsBlock(blk, ctx)
        .map(
          (it) =>
            `<article class="doc-item${blk.layout === "cards" ? " card" : ""}"><h3>${escapeHtml(it.title)}</h3>${it.fields
              .map((f) => `<div class="item-field"><strong>${escapeHtml(f.label)}:</strong> ${escapeHtml(f.value)}</div>`)
              .join("")}${it.body ? `<p class="item-body">${escapeHtml(it.body).replace(/\n/g, "<br/>")}</p>` : ""}</article>`,
        )
        .join("");
      bodyParts.push(
        `<section class="doc-items-block">${
          blk.heading ? `<h2 class="section-heading">${escapeHtml(interpolateText(blk.heading, ctx.vars, ctx.sourcesByName, ctx.currencySymbol))}</h2>` : ""
        }<div class="items-wrap${blk.layout === "cards" ? " cards" : ""}">${items}</div></section>`,
      );
    }
  }
  return `<!doctype html>
<html data-theme="${escapeHtml(st.theme)}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(name)}</title>
<style>
  @page { size: ${pageSizeCss}; margin: ${marginCss}; ${pageNumbersCss} }
  * { box-sizing: border-box; }
  :root {
    --accent: ${escapeHtml(accent)};
    --ink: #111827;
    --ink-soft: #374151;
    --muted: #6b7280;
    --line: #e5e7eb;
    --line-strong: #d1d5db;
    --tint: #f9fafb;
  }
  body {
    margin: 0;
    padding: ${st.margins === "compact" ? "16px 20px" : st.margins === "wide" ? "34px 42px" : "24px 30px"};
    font-family: ${fontCss};
    font-size: ${fontSizePt}pt;
    line-height: 1.5;
    color: var(--ink);
    background: #ffffff;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  @media print { body { padding: 0; } }
  .page-sheet { max-width: ${maxWidthCss}; margin: 0 auto; }
  .running-header { font-size: 8.5pt; color: var(--muted); padding-bottom: 10px; margin-bottom: 14px; border-bottom: 1px solid var(--line); }
  .running-footer { font-size: 8.5pt; color: var(--muted); padding-top: 10px; margin-top: 22px; border-top: 1px solid var(--line); }
  .doc-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 18px; margin-bottom: 18px; padding-bottom: 12px; border-bottom: 1.5px solid var(--line); }
  .doc-header.has-accent-bar { border-bottom: 3px solid var(--accent); }
  .doc-header.align-center { flex-direction: column; align-items: center; text-align: center; }
  .doc-header.align-left { flex-direction: column; align-items: flex-start; }
  .doc-title { margin: 0; font-size: ${titleSizeCss}; font-weight: 700; letter-spacing: ${titleLetterSpacingCss}; color: ${titleColorCss}; }
  .doc-subtitle { margin-top: 4px; font-size: 10pt; color: var(--muted); }
  .doc-header-right { text-align: right; font-size: 9pt; color: var(--ink-soft); }
  .doc-brand { font-weight: 700; font-size: 11pt; color: var(--ink); margin-bottom: 2px; }
  .section-heading { margin: 18px 0 8px; font-size: 10.5pt; font-weight: 700; text-transform: ${headingTransformCss}; letter-spacing: ${headingSpacingCss}; color: ${st.theme === "minimal" ? "var(--ink)" : "var(--ink-soft)"}; }
  .doc-meta-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; margin-bottom: 16px; padding: ${st.theme === "minimal" ? "4px 0" : "12px 14px"}; background: ${st.theme === "minimal" ? "transparent" : "var(--tint)"}; border: ${st.theme === "minimal" ? "none" : "1px solid var(--line)"}; border-radius: 6px; }
  .meta-heading { font-size: 8pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin-bottom: 5px; }
  .meta-row { display: flex; justify-content: space-between; gap: 10px; font-size: 9.5pt; padding: 2px 0; }
  .meta-label { color: var(--muted); }
  .meta-val { font-weight: 600; color: var(--ink); text-align: right; }
  .studio-table { width: 100%; border-collapse: collapse; margin: 6px 0 16px; font-size: 9.5pt; }
  .studio-table th { padding: 8px 10px; font-size: 8.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: ${thColorCss}; background: ${thBgCss}; border-bottom: 1.5px solid ${thBorderCss}; }
  .studio-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
  .studio-table.compact th, .studio-table.compact td { padding: 5px 8px; }
  .studio-table.striped tbody tr:nth-child(even) { background: var(--tint); }
  .studio-table.bordered th, .studio-table.bordered td { border: 1px solid var(--line); }
  .studio-table tfoot td { font-weight: 700; border-top: 1.5px solid var(--line-strong); }
  .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-bottom: 16px; }
  .kpi-card { padding: 10px 12px; border: 1px solid var(--line); border-radius: 6px; background: var(--tint); }
  .kpi-card.emph { border-color: var(--accent); }
  .kpi-label { font-size: 8.5pt; color: var(--muted); }
  .kpi-val { font-size: 14pt; font-weight: 700; color: var(--ink); margin-top: 2px; }
  .totals-box { margin-bottom: 16px; }
  .total-row { display: flex; justify-content: space-between; padding: 4px 0; border-bottom: 1px solid var(--line); }
  .total-row.emph { font-weight: 700; color: var(--accent); border-top: 1.5px solid var(--accent); border-bottom: none; padding-top: 8px; }
  .doc-equation { border-left: 3px solid var(--accent); padding-left: 10px; margin: 12px 0; }
  .doc-divider { border: none; border-top: 1px solid var(--line-strong); margin: 16px 0; }
  .doc-divider.dashed { border-top-style: dashed; }
  .doc-spacer { height: 18px; }
  .items-wrap.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
  .doc-item { margin-bottom: 12px; }
  .doc-item.card { padding: 10px 12px; border: 1px solid var(--line); border-radius: 6px; background: var(--tint); margin-bottom: 0; }
  .doc-item h3 { margin: 0 0 4px; font-size: 11pt; }
  .item-field { font-size: 9.5pt; }
  .item-body { margin: 6px 0 0; font-size: 9.5pt; color: var(--ink-soft); }
</style>
</head>
<body>
<div class="page-sheet">
${runningHeaderHtml}${bodyParts.join("")}${runningFooterHtml}
</div>
</body>
</html>`;
}

