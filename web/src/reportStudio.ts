import {
  isComputedField,
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  parseCollectionFields,
  parseFlatDcf,
  resolveCollectionNodes,
  type ContainerBlock,
  type ModelForm,
  type TrackrNode,
} from "./api";
import {
  compileFilterScript,
  evaluateExpr,
  formatCurrency,
  interpolateExpressions,
  readNodeField,
  toNumber,
  type ExprEnv,
  type ExprSources,
  type FormulaVal,
} from "./formulas";
import type { ContainerReportDef, ContainerReportKind, RenderedReportDoc } from "./reports";
import { escapeHtml } from "./escapeHtml";
import { csvCell, markdownToHtml } from "./exporting";
import { renderMathHtml } from "./mathRender";
import { isoDayPrefix, monthStartIso, todayIso } from "./dates";
import { listsInUntaggedCollection } from "./pageView";

export type ReportParamType = "text" | "date" | "number" | "select";

export interface ReportParamDef {
  id: string;
  key: string;
  label: string;
  type: ReportParamType;
  defaultValue?: string;
  /** Optional: populate select options dynamically from a field on a data source */
  sourceId?: string;
  sourceField?: string;
  /** Optional static comma-separated choices */
  choices?: string;
}

export interface ReportDataSource {
  id: string;
  name: string; // e.g. "work", "items"
  collectionBlockId?: number;
  collectionTag?: string;
  dateField?: string;
  startDateParam?: string; // param key, e.g. "start_date"
  endDateParam?: string; // param key, e.g. "end_date"
  filterField?: string;
  filterParam?: string; // param key, e.g. "customer"
  filterValue?: string; // static fallback when filterParam is not set
  filterScript?: string;
  sortField?: string;
  sortDir?: "asc" | "desc";
}

export type ReportDocTheme = "invoice" | "clean" | "executive" | "minimal" | "mono";
export type ReportFontFamily = "sans" | "serif" | "mono";
export type ReportMargins = "compact" | "normal" | "wide";
export type ReportValueFormat = "text" | "number" | "currency" | "percent" | "date";

interface ReportDocStyle {
  pageSize: "letter" | "a4" | "legal";
  orientation: "portrait" | "landscape";
  margins: ReportMargins;
  theme: ReportDocTheme;
  fontFamily: ReportFontFamily;
  fontSize: number; // pt (9..13)
  accentColor: string;
  currencySymbol: string;
  showPageNumbers: boolean;
  headerText?: string;
  footerText?: string;
}

export type ReportTableAgg = "none" | "sum" | "avg" | "count" | "min" | "max";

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
  key: string; // variable name exposed to subsequent calculations & {{key}}
  label: string;
  expr: string;
  format: ReportValueFormat;
  emphasize?: boolean;
}

interface ReportMetaPair {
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
      /** One section (or card) per row: title, chosen fields, optionally the page body. */
      id: string;
      kind: "items";
      heading?: string;
      sourceId: string;
      /** Comma-separated fields shown under each title; "*" = every property, empty = none. */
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

export type ReportRuntimeParams = Record<string, string>;

export function makeStudioId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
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

/** `prefix1`, `prefix2`, ...: the first one no existing name uses. */
export function firstUnusedName(prefix: string, existing: string[]): string {
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()));
  for (let i = 1; ; i += 1) {
    if (!taken.has(`${prefix}${i}`.toLowerCase())) return `${prefix}${i}`;
  }
}

export function resolveDefaultRuntimeParams(spec: ReportDocSpec): ReportRuntimeParams {
  const today = todayIso();
  const monthStart = monthStartIso();
  const out: ReportRuntimeParams = {};
  for (const p of spec.params) {
    let val = p.defaultValue ?? "";
    val = val
      .replace(/\{\{\s*today\s*\}\}/gi, today)
      .replace(/\{\{\s*month_start\s*\}\}/gi, monthStart);
    out[p.key] = val;
  }
  return out;
}

/* ---------------- Expressions (the shared language in formulas.ts) ---------------- */

type ExprVal = FormulaVal;

interface ReportEvalEnv {
  vars: Record<string, ExprVal>;
  sourcesByName: Record<string, TrackrNode[]>;
  currencySymbol: string;
  /** Lets row fields read formula/rollup fields of the items' models. */
  allNodes?: TrackrNode[];
  formsByModel?: Record<string, ModelForm>;
}

function lookupNodeField(node: TrackrNode, name: string, env?: Pick<ReportEvalEnv, "allNodes" | "formsByModel">): ExprVal {
  return readNodeField(node, name, env);
}

/** The formulas.ts environment for report-level expressions, or for one row when given. */
function studioExprEnv(env: ReportEvalEnv, row?: TrackrNode): ExprEnv {
  const byName = env.sourcesByName ?? {};
  const sources: ExprSources = {
    names: Object.keys(byName),
    rows: (name) => {
      const key = name.trim().toLowerCase();
      for (const [k, rows] of Object.entries(byName)) {
        if (k.toLowerCase() === key) return rows;
      }
      return undefined;
    },
    rowEnv: (r) => studioExprEnv(env, r),
  };
  return {
    node: row,
    sources,
    currencySymbol: env.currencySymbol,
    resolveVar: (name) => {
      // A row's own fields first ("container" stays the report's), then report variables.
      if (row && name.toLowerCase() !== "container") {
        const rv = lookupNodeField(row, name, env);
        if (rv !== null) return rv;
      }
      if (Object.prototype.hasOwnProperty.call(env.vars, name)) return env.vars[name];
      const low = name.toLowerCase();
      for (const [k, v] of Object.entries(env.vars)) {
        if (k.toLowerCase() === low) return v;
      }
      return null;
    },
  };
}

export function evalReportExpr(
  expr: string,
  env: ReportEvalEnv,
  row?: TrackrNode,
): { ok: true; value: ExprVal } | { ok: false; error: string } {
  return evaluateExpr(expr, studioExprEnv(env, row));
}

function interpolateTemplateExprs(text: string, env: ReportEvalEnv): string {
  return interpolateExpressions(text, studioExprEnv(env));
}

function formatReportValue(
  raw: ExprVal,
  format: ReportValueFormat,
  currencySymbol = "$",
): string {
  if (raw === null || raw === undefined || raw === "") {
    return format === "currency" ? formatCurrency(0, currencySymbol) : "";
  }
  if (format === "currency") {
    const n = toNumber(raw);
    return Number.isFinite(n) ? formatCurrency(n, currencySymbol) : String(raw);
  }
  if (format === "number") {
    const n = toNumber(raw);
    if (!Number.isFinite(n)) return String(raw);
    return Number.isInteger(n)
      ? n.toLocaleString()
      : n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
  if (format === "percent") {
    const n = toNumber(raw);
    if (!Number.isFinite(n)) return String(raw);
    return `${Number.isInteger(n) ? n : Math.round(n * 100) / 100}%`;
  }
  if (format === "date") {
    const s = String(raw).trim();
    const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : s;
  }
  if (typeof raw === "number") {
    return Number.isInteger(raw) ? String(raw) : String(Math.round(raw * 100) / 100);
  }
  if (typeof raw === "boolean") return raw ? "Yes" : "No";
  return String(raw);
}

/** A value for a CSV/JSON cell: numbers stay plain numbers for number-like formats. */
function rawReportValue(raw: ExprVal, format: ReportValueFormat, currencySymbol: string): string {
  if (format === "number" || format === "currency" || format === "percent") {
    const n = toNumber(raw);
    if (Number.isFinite(n)) return String(n);
  }
  return formatReportValue(raw, format === "currency" ? "text" : format, currencySymbol);
}

/* ---------------- Dynamic Data Source Resolution ---------------- */

/** Interpolates {{param}} into a source's filter script and compiles it. */
function compileSourceFilter(src: ReportDataSource, params: ReportRuntimeParams) {
  const interpolated = (src.filterScript ?? "").replace(/\{\{([^}]+)\}\}/g, (_, k: string) =>
    JSON.stringify(params[k.trim()] ?? ""),
  );
  return compileFilterScript(interpolated);
}

function resolveReportSourceRows(
  src: ReportDataSource,
  container: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: ContainerBlock[],
  params: ReportRuntimeParams,
  formsByModel?: Record<string, ModelForm>,
): { rows: TrackrNode[]; error?: string } {
  let rows: TrackrNode[] = [];
  const fieldCtx = { allNodes, formsByModel };
  const colBlk =
    src.collectionBlockId !== undefined
      ? allBlocks.find((b) => b.id === src.collectionBlockId)
      : src.collectionTag
        ? allBlocks.find(
            (b) =>
              b.kind === "collection" &&
              (parseFlatDcf(b.config_dcf).collection_tag || "").trim() === src.collectionTag!.trim(),
          )
        : undefined;

  if (src.collectionBlockId !== undefined && !colBlk) {
    return { rows: [], error: `The collection that source "${src.name}" reads was deleted; pick another in the Data tab.` };
  }
  if (colBlk) {
    rows = resolveCollectionNodes(colBlk, allNodes, allBlocks);
  } else {
    rows = allNodes.filter(
      (n) =>
        n.parent_id === container.id &&
        listsInUntaggedCollection(n) &&
        !isTemplateNode(n) &&
        !isTrashedNode(n),
    );
    if (src.collectionTag?.trim()) {
      const tag = src.collectionTag.trim();
      rows = rows.filter((n) => String(n.props._collection ?? "").trim() === tag);
    }
  }

  // 1. Date Period Filter (e.g. Work done between start_date and end_date!)
  if (src.dateField?.trim()) {
    const df = src.dateField.trim();
    const startVal = src.startDateParam ? (params[src.startDateParam] ?? "").trim() : "";
    const endVal = src.endDateParam ? (params[src.endDateParam] ?? "").trim() : "";
    const startIso = isoDayPrefix(startVal);
    const endIso = isoDayPrefix(endVal);
    if (startIso || endIso) {
      rows = rows.filter((n) => {
        const day = isoDayPrefix(lookupNodeField(n, df, fieldCtx));
        if (!day) return false;
        if (startIso && day < startIso) return false;
        if (endIso && day > endIso) return false;
        return true;
      });
    }
  }

  // 2. Field Equality Filter (e.g. Customer == {{customer}})
  if (src.filterField?.trim()) {
    const ff = src.filterField.trim();
    const expectedRaw = src.filterParam
      ? (params[src.filterParam] ?? "").trim()
      : (src.filterValue ?? "").trim();
    const expected = expectedRaw.toLowerCase();
    if (expected && expected !== "all" && expected !== "*") {
      rows = rows.filter((n) => {
        const actual = String(lookupNodeField(n, ff, fieldCtx) ?? "").trim().toLowerCase();
        return actual === expected;
      });
    }
  }

  // 3. Scriptable Filter (supports parameter interpolation {{param}} + full formulas.ts filter syntax!)
  if (src.filterScript?.trim()) {
    const compiled = compileSourceFilter(src, params);
    // A broken filter matches nothing rather than letting every row through.
    if (!compiled.ok) return { rows: [], error: `Filter script: ${compiled.error}` };
    if (!compiled.empty) {
      rows = rows.filter((n) => compiled.test(n, fieldCtx));
    }
  }

  // 4. Sort
  if (src.sortField?.trim()) {
    const sf = src.sortField.trim();
    const mult = src.sortDir === "desc" ? -1 : 1;
    rows = [...rows].sort((a, b) => {
      const av = String(lookupNodeField(a, sf, fieldCtx) ?? "").trim();
      const bv = String(lookupNodeField(b, sf, fieldCtx) ?? "").trim();
      if (av === bv) return a.id - b.id;
      if (av === "") return 1;
      if (bv === "") return -1;
      const an = toNumber(av);
      const bn = toNumber(bv);
      if (Number.isFinite(an) && Number.isFinite(bn)) return (an - bn) * mult;
      return av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" }) * mult;
    });
  }

  return { rows };
}

export function discoverSourceFields(
  src: ReportDataSource,
  container: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: ContainerBlock[],
  formsByModel?: Record<string, ModelForm>,
): string[] {
  const fields: string[] = ["title"];
  const seen = new Set<string>(fields);
  const add = (name: string) => {
    const clean = name.trim();
    if (clean && !clean.startsWith("_") && !seen.has(clean)) {
      seen.add(clean);
      fields.push(clean);
    }
  };
  const colBlk =
    src.collectionBlockId !== undefined
      ? allBlocks.find((b) => b.id === src.collectionBlockId)
      : src.collectionTag
        ? allBlocks.find(
            (b) =>
              b.kind === "collection" &&
              (parseFlatDcf(b.config_dcf).collection_tag || "").trim() === src.collectionTag!.trim(),
          )
        : undefined;

  if (colBlk) {
    const cfg = parseFlatDcf(colBlk.config_dcf);
    for (const f of parseCollectionFields(cfg)) add(f.name);
    const mName = (cfg.model || "").trim();
    if (mName && formsByModel?.[mName]) {
      for (const f of formsByModel[mName].fields) add(f.name);
    }
  }

  const unfiltered = resolveReportSourceRows(
    { ...src, dateField: undefined, filterField: undefined, filterScript: undefined },
    container,
    allNodes,
    allBlocks,
    {},
  ).rows;
  for (const n of unfiltered) {
    for (const k of Object.keys(n.props ?? {})) add(k);
  }
  add("updated_at");
  return fields;
}

export function distinctValuesForSourceField(
  src: ReportDataSource | undefined,
  field: string,
  container: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: ContainerBlock[],
): string[] {
  if (!src || !field.trim()) return [];
  const unfiltered = resolveReportSourceRows(
    { ...src, dateField: undefined, filterField: undefined, filterScript: undefined },
    container,
    allNodes,
    allBlocks,
    {},
  ).rows;
  const vals = new Set<string>();
  for (const n of unfiltered) {
    const v = String(lookupNodeField(n, field) ?? "").trim();
    if (v) vals.add(v);
  }
  return Array.from(vals).sort((a, b) => a.localeCompare(b));
}

/* ---------------- Studio Document Renderer (PDF / HTML / MD / CSV / JSON) ---------------- */

function slugifyName(name: string, fallback: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || fallback;
}

interface EvaluatedStudioContext {
  env: ReportEvalEnv;
  sourcesById: Record<string, TrackrNode[]>;
  calcResults: Record<string, { value: ExprVal; formatted: string; error?: string }>;
  /** Why a source has no rows: a broken filter script or a deleted collection. */
  sourceErrors: Record<string, string>;
  totalRows: number;
}

/** A param as an expression value: number params (and plain decimals like "12.5") become numbers. */
function paramValue(def: ReportParamDef | undefined, v: string): ExprVal {
  const t = v.trim();
  if (t === "") return v;
  if (def?.type === "number") {
    const n = Number(t);
    return Number.isFinite(n) ? n : v;
  }
  return /^-?(0|[1-9]\d*)(\.\d+)?$/.test(t) ? Number(t) : v;
}

export function evaluateStudioSpec(
  spec: ReportDocSpec,
  reportName: string,
  container: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: ContainerBlock[],
  runtimeParams?: ReportRuntimeParams,
  formsByModel?: Record<string, ModelForm>,
): EvaluatedStudioContext {
  const mergedParams: ReportRuntimeParams = {
    ...resolveDefaultRuntimeParams(spec),
    ...(runtimeParams ?? {}),
  };
  const sourcesById: Record<string, TrackrNode[]> = {};
  const sourcesByName: Record<string, TrackrNode[]> = {};
  // Items the report covers: each counted once, even when two sources share it.
  const covered = new Set<number>();
  const sourceErrors: Record<string, string> = {};

  for (const src of spec.sources) {
    const { rows, error } = resolveReportSourceRows(src, container, allNodes, allBlocks, mergedParams, formsByModel);
    if (error) sourceErrors[src.id] = error;
    sourcesById[src.id] = rows;
    sourcesByName[src.name || src.id] = rows;
    for (const n of rows) covered.add(n.id);
  }
  const totalRows = covered.size;

  const vars: Record<string, ExprVal> = {
    today: todayIso(),
    month_start: monthStartIso(),
    page: container.title,
    report: reportName,
    // Older names of the two above, still used by saved reports.
    container: container.title,
    output: reportName,
    count: totalRows,
  };
  for (const [k, v] of Object.entries(mergedParams)) {
    vars[k] = paramValue(spec.params.find((p) => p.key === k), v);
  }

  const env: ReportEvalEnv = {
    vars,
    sourcesByName,
    currencySymbol: spec.style.currencySymbol || "$",
    allNodes,
    formsByModel,
  };

  // Pre-evaluate all calculation blocks in order so chained variables are available across the whole doc!
  const calcResults: Record<string, { value: ExprVal; formatted: string; error?: string }> = {};
  for (const blk of spec.blocks) {
    if (blk.kind !== "calculations") continue;
    for (const row of blk.rows) {
      const res = evalReportExpr(row.expr, env);
      if (res.ok) {
        const formatted = formatReportValue(res.value, row.format, env.currencySymbol);
        calcResults[row.id] = { value: res.value, formatted };
        if (row.key.trim()) {
          env.vars[row.key.trim()] = res.value;
        }
      } else {
        calcResults[row.id] = { value: null, formatted: `ERR: ${res.error}`, error: res.error };
      }
    }
  }

  return { env, sourcesById, calcResults, sourceErrors, totalRows };
}

/** The rows a table/items block shows, or why it cannot show any. */
function blockSourceRows(sourceId: string, ctx: EvaluatedStudioContext): { rows: TrackrNode[]; error?: string } {
  const ids = Object.keys(ctx.sourcesById);
  // A block with no source picked uses the report's only source, never one of several.
  const id = !sourceId && ids.length === 1 ? ids[0] : sourceId;
  const rows = ctx.sourcesById[id];
  if (!rows) {
    return { rows: [], error: sourceId ? "This block's data source was deleted; pick another." : "Pick a data source for this block." };
  }
  return { rows, error: ctx.sourceErrors[id] };
}

function evalTableBlockData(
  blk: Extract<ReportDocBlock, { kind: "table" }>,
  ctx: EvaluatedStudioContext,
): {
  headers: string[];
  rows: { cells: string[]; rawVals: ExprVal[] }[];
  summaries: string[];
  /** Summary values for CSV/JSON: plain numbers where the column is number-like. */
  rawSummaries: string[];
  hasSummary: boolean;
  error?: string;
} {
  const { rows: sourceRows, error } = blockSourceRows(blk.sourceId, ctx);
  const sym = ctx.env.currencySymbol;
  const headers = blk.columns.map((c) => c.label || c.field || "Column");
  const rows: { cells: string[]; rawVals: ExprVal[] }[] = [];

  for (const n of sourceRows) {
    const rawVals: ExprVal[] = [];
    const cells: string[] = [];
    for (const col of blk.columns) {
      let val: ExprVal = null;
      if (col.mode === "formula") {
        const res = evalReportExpr(col.formula ?? "", ctx.env, n);
        val = res.ok ? res.value : `ERR`;
      } else {
        val = lookupNodeField(n, col.field ?? "title", ctx.env);
      }
      rawVals.push(val);
      cells.push(formatReportValue(val, col.format, sym));
    }
    rows.push({ cells, rawVals });
  }

  const hasSummary = blk.columns.some((c) => c.summary && c.summary !== "none");
  const aggs = blk.columns.map((col, ci): number | null => {
    if (!col.summary || col.summary === "none") return null;
    if (col.summary === "count") return rows.length;
    const nums = rows
      .map((r) => r.rawVals[ci])
      .filter((v) => v !== null && v !== "")
      .map(toNumber)
      .filter(Number.isFinite);
    if (nums.length === 0) return null;
    if (col.summary === "sum") return nums.reduce((a, b) => a + b, 0);
    if (col.summary === "avg") return nums.reduce((a, b) => a + b, 0) / nums.length;
    if (col.summary === "min") return Math.min(...nums);
    return Math.max(...nums);
  });
  const summaries = blk.columns.map((col, ci) => {
    const agg = aggs[ci];
    if (agg === null) return "";
    if (col.summary === "count") return `${agg}`;
    const fmt = col.format === "text" || col.format === "date" ? "number" : col.format;
    return formatReportValue(agg, fmt, sym);
  });
  const rawSummaries = aggs.map((agg) => (agg === null ? "" : String(agg)));

  return { headers, rows, summaries, rawSummaries, hasSummary, error };
}

interface ItemsBlockRow {
  title: string;
  fields: { label: string; value: string }[];
  body: string;
}

function evalItemsBlockData(
  blk: Extract<ReportDocBlock, { kind: "items" }>,
  ctx: EvaluatedStudioContext,
): { rows: ItemsBlockRow[]; error?: string } {
  const { rows: sourceRows, error } = blockSourceRows(blk.sourceId, ctx);
  const chosen = blk.fields
    .split(",")
    .map((f) => f.trim())
    .filter(Boolean);
  const forms = ctx.env.formsByModel ?? {};
  const rows = sourceRows.map((n) => {
    let keys = chosen;
    if (chosen.includes("*")) {
      // Every property, plus the formula/rollup fields of the item's models.
      const all = new Set(Object.keys(n.props).filter((k) => !isInternalPropKey(k)));
      for (const m of n.models) {
        for (const f of forms[m]?.fields ?? []) if (isComputedField(f)) all.add(f.name);
      }
      keys = [...all];
    }
    const fields: { label: string; value: string }[] = [];
    for (const k of keys) {
      const v = lookupNodeField(n, k, ctx.env);
      if (v === null || v === "") continue;
      fields.push({ label: k, value: typeof v === "boolean" ? (v ? "Yes" : "No") : String(v) });
    }
    return { title: n.title, fields, body: blk.showBody ? stripEmbedLines(n.body_md).trim() : "" };
  });
  return { rows, error };
}

/** Page bodies hold `:::trackr-embed N:::` and `:::trackr-row …:::` block lines; they mean nothing outside Trackr. */
function stripEmbedLines(md: string): string {
  return md.replace(/^:::trackr-(?:embed|row)\b[^\n]*:::[ \t]*$\n?/gm, "");
}

export function renderStudioDocument(
  out: ContainerReportDef,
  spec: ReportDocSpec,
  container: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: ContainerBlock[],
  runtimeParams?: ReportRuntimeParams,
  formsByModel?: Record<string, ModelForm>,
): RenderedReportDoc {
  const ctx = evaluateStudioSpec(spec, out.name, container, allNodes, allBlocks, runtimeParams, formsByModel);
  const { env } = ctx;
  const baseSlug = slugifyName(out.name, slugifyName(container.title, "report"));

  // JSON export of the dynamic studio output
  if (out.kind === "json") {
    const tables = spec.blocks
      .filter((b): b is Extract<ReportDocBlock, { kind: "table" }> => b.kind === "table")
      .map((b) => {
        const td = evalTableBlockData(b, ctx);
        return {
          heading: b.heading || "Table",
          ...(td.error ? { error: td.error } : {}),
          columns: td.headers,
          rows: td.rows.map((r) =>
            Object.fromEntries(td.headers.map((h, i) => [h, r.rawVals[i]])),
          ),
          summary: td.hasSummary
            ? Object.fromEntries(td.headers.map((h, i) => [h, td.summaries[i]]))
            : undefined,
        };
      });
    const itemLists = spec.blocks
      .filter((b): b is Extract<ReportDocBlock, { kind: "items" }> => b.kind === "items")
      .map((b) => {
        const data = evalItemsBlockData(b, ctx);
        return {
          heading: b.heading || "Items",
          ...(data.error ? { error: data.error } : {}),
          items: data.rows.map((r) => ({
            title: r.title,
            fields: Object.fromEntries(r.fields.map((f) => [f.label, f.value])),
            ...(b.showBody ? { body: r.body } : {}),
          })),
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
    return {
      content: JSON.stringify(
        {
          report: out.name,
          page: container.title,
          generated_at: new Date().toISOString(),
          params: runtimeParams ?? resolveDefaultRuntimeParams(spec),
          tables,
          items: itemLists.length > 0 ? itemLists : undefined,
          calculations,
        },
        null,
        2,
      ),
      mime: "application/json;charset=utf-8",
      ext: "json",
      filename: `${baseSlug}.json`,
      itemCount: ctx.totalRows,
    };
  }

  // CSV export (exports the primary table block with calculated columns!)
  if (out.kind === "csv") {
    const firstTable = spec.blocks.find(
      (b): b is Extract<ReportDocBlock, { kind: "table" }> => b.kind === "table",
    );
    if (firstTable) {
      const td = evalTableBlockData(firstTable, ctx);
      const sym = ctx.env.currencySymbol;
      // Spreadsheets get plain numbers ("1234.5"), not display text ("$1,234.50").
      const lines = [td.headers.map(csvCell).join(",")];
      for (const r of td.rows) {
        lines.push(r.rawVals.map((v, ci) => csvCell(rawReportValue(v, firstTable.columns[ci].format, sym))).join(","));
      }
      if (td.hasSummary) lines.push(td.rawSummaries.map(csvCell).join(","));
      return {
        content: td.error ? `Error: ${td.error}` : lines.join("\n"),
        mime: "text/csv;charset=utf-8",
        ext: "csv",
        filename: `${baseSlug}.csv`,
        itemCount: td.rows.length,
      };
    }
    const firstItems = spec.blocks.find((b): b is Extract<ReportDocBlock, { kind: "items" }> => b.kind === "items");
    if (firstItems) {
      const { rows, error } = evalItemsBlockData(firstItems, ctx);
      if (error) {
        return { content: `Error: ${error}`, mime: "text/csv;charset=utf-8", ext: "csv", filename: `${baseSlug}.csv`, itemCount: 0 };
      }
      const cols: string[] = [];
      for (const r of rows) for (const f of r.fields) if (!cols.includes(f.label)) cols.push(f.label);
      const head = ["title", ...cols, ...(firstItems.showBody ? ["body"] : [])];
      const lines = [head.map(csvCell).join(",")];
      for (const r of rows) {
        const byLabel = Object.fromEntries(r.fields.map((f) => [f.label, f.value]));
        lines.push([r.title, ...cols.map((c) => byLabel[c] ?? ""), ...(firstItems.showBody ? [r.body] : [])].map(csvCell).join(","));
      }
      return { content: lines.join("\n"), mime: "text/csv;charset=utf-8", ext: "csv", filename: `${baseSlug}.csv`, itemCount: rows.length };
    }
    return {
      content: "No table block configured",
      mime: "text/csv;charset=utf-8",
      ext: "csv",
      filename: `${baseSlug}.csv`,
      itemCount: 0,
    };
  }

  // Markdown export
  if (out.kind === "markdown") {
    const parts: string[] = [];
    for (const blk of spec.blocks) {
      if (blk.kind === "header") {
        parts.push(`# ${interpolateTemplateExprs(blk.title, env)}`);
        if (blk.subtitle) parts.push(`_${interpolateTemplateExprs(blk.subtitle, env)}_`);
        parts.push("");
      } else if (blk.kind === "meta") {
        for (const p of [...blk.leftPairs, ...blk.rightPairs]) {
          parts.push(`- **${p.label}:** ${interpolateTemplateExprs(p.value, env)}`);
        }
        parts.push("");
      } else if (blk.kind === "text") {
        if (blk.heading) parts.push(`## ${interpolateTemplateExprs(blk.heading, env)}`);
        parts.push(interpolateTemplateExprs(blk.markdown, env), "");
      } else if (blk.kind === "table") {
        if (blk.heading) parts.push(`## ${interpolateTemplateExprs(blk.heading, env)}`);
        const td = evalTableBlockData(blk, ctx);
        if (td.error) {
          parts.push(`_Error: ${td.error}_`, "");
          continue;
        }
        const c = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
        parts.push(`| ${td.headers.map(c).join(" | ")} |`);
        parts.push(`| ${td.headers.map(() => "---").join(" | ")} |`);
        for (const r of td.rows) parts.push(`| ${r.cells.map(c).join(" | ")} |`);
        if (td.hasSummary) parts.push(`| ${td.summaries.map((s) => (s ? `**${c(s)}**` : "")).join(" | ")} |`);
        parts.push("");
      } else if (blk.kind === "calculations") {
        if (blk.heading) parts.push(`## ${interpolateTemplateExprs(blk.heading, env)}`);
        for (const r of blk.rows) {
          const val = ctx.calcResults[r.id]?.formatted ?? "";
          parts.push(r.emphasize ? `- **${r.label}: ${val}**` : `- ${r.label}: ${val}`);
        }
        parts.push("");
      } else if (blk.kind === "equation") {
        const evalTxt =
          blk.showEvaluated && blk.evalExpr
            ? (() => {
                const r = evalReportExpr(blk.evalExpr, env);
                return r.ok
                  ? ` = ${formatReportValue(r.value, blk.format ?? "number", env.currencySymbol)}`
                  : "";
              })()
            : "";
        parts.push(`> **${blk.label || "Formula"}:** \`${blk.math}${evalTxt}\``, "");
      } else if (blk.kind === "divider") {
        parts.push("---", "");
      } else if (blk.kind === "items") {
        if (blk.heading) parts.push(`## ${interpolateTemplateExprs(blk.heading, env)}`, "");
        const { rows, error } = evalItemsBlockData(blk, ctx);
        if (error) parts.push(`_Error: ${error}_`, "");
        else if (rows.length === 0) parts.push(`_${blk.emptyText || "No matching items."}_`, "");
        for (const r of rows) {
          parts.push(`### ${r.title}`);
          for (const f of r.fields) parts.push(`- **${f.label}:** ${f.value}`);
          if (r.body) parts.push("", r.body);
          parts.push("");
        }
      }
    }
    return {
      content: parts.join("\n"),
      mime: "text/markdown;charset=utf-8",
      ext: "md",
      filename: `${baseSlug}.md`,
      itemCount: ctx.totalRows,
    };
  }

  // Vector HTML / Print-Ready PDF!
  const st = spec.style;
  const pageSizeCss = `${st.pageSize === "a4" ? "A4" : st.pageSize === "legal" ? "legal" : "letter"} ${st.orientation}`;
  const marginCss = st.margins === "compact" ? "11mm" : st.margins === "wide" ? "24mm" : "17mm";
  const fontCss =
    st.fontFamily === "serif"
      ? '"Georgia", "Times New Roman", serif'
      : st.fontFamily === "mono"
        ? 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
        : '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif';
  const accent = /^#[0-9a-fA-F]{3,8}$/.test(st.accentColor || "") ? st.accentColor : "#1d4ed8";

  const blocksHtml: string[] = [];
  for (const blk of spec.blocks) {
    if (blk.kind === "header") {
      const title = escapeHtml(interpolateTemplateExprs(blk.title, env));
      const subtitle = blk.subtitle ? escapeHtml(interpolateTemplateExprs(blk.subtitle, env)) : "";
      const rightTitle = blk.rightTitle ? escapeHtml(interpolateTemplateExprs(blk.rightTitle, env)) : "";
      const rightLines = (blk.rightLines ?? "")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => `<div>${escapeHtml(interpolateTemplateExprs(l, env))}</div>`)
        .join("");
      blocksHtml.push(`
        <header class="doc-header align-${blk.align}${blk.showAccentBar ? " has-accent-bar" : ""}">
          <div class="doc-header-left">
            <h1 class="doc-title">${title}</h1>
            ${subtitle ? `<div class="doc-subtitle">${subtitle}</div>` : ""}
          </div>
          ${
            rightTitle || rightLines
              ? `<div class="doc-header-right">${rightTitle ? `<div class="doc-brand">${rightTitle}</div>` : ""}${rightLines}</div>`
              : ""
          }
        </header>
      `);
    } else if (blk.kind === "meta") {
      const renderSide = (heading: string | undefined, pairs: ReportMetaPair[]) => {
        if (!heading && pairs.length === 0) return "";
        const rows = pairs
          .filter((p) => p.label.trim() || p.value.trim())
          .map(
            (p) =>
              `<div class="meta-row"><span class="meta-label">${escapeHtml(p.label)}</span><span class="meta-val">${escapeHtml(interpolateTemplateExprs(p.value, env))}</span></div>`,
          )
          .join("");
        return `<div class="meta-col">${heading ? `<div class="meta-heading">${escapeHtml(heading)}</div>` : ""}${rows}</div>`;
      };
      blocksHtml.push(`
        <section class="doc-meta-grid">
          ${renderSide(blk.leftHeading, blk.leftPairs)}
          ${renderSide(blk.rightHeading, blk.rightPairs)}
        </section>
      `);
    } else if (blk.kind === "text") {
      const heading = blk.heading
        ? `<h2 class="section-heading">${escapeHtml(interpolateTemplateExprs(blk.heading, env))}</h2>`
        : "";
      const body = markdownToHtml(interpolateTemplateExprs(blk.markdown, env), 1);
      blocksHtml.push(`<section class="doc-text-block">${heading}<div class="prose">${body}</div></section>`);
    } else if (blk.kind === "table") {
      const td = evalTableBlockData(blk, ctx);
      const heading = blk.heading
        ? `<h2 class="section-heading">${escapeHtml(interpolateTemplateExprs(blk.heading, env))}</h2>`
        : "";
      if (td.error || td.rows.length === 0) {
        const msg = td.error ? `Error: ${td.error}` : blk.emptyText || "No matching items for the selected filters.";
        blocksHtml.push(
          `<section class="doc-table-block">${heading}<div class="empty-table${td.error ? " err" : ""}">${escapeHtml(msg)}</div></section>`,
        );
      } else {
        const ths = blk.columns
          .map(
            (c, i) => `<th style="text-align:${c.align}">${escapeHtml(td.headers[i])}</th>`,
          )
          .join("");
        const trs = td.rows
          .map(
            (r) =>
              `<tr>${r.cells
                .map(
                  (cell, ci) =>
                    `<td style="text-align:${blk.columns[ci].align}">${escapeHtml(cell || "—")}</td>`,
                )
                .join("")}</tr>`,
          )
          .join("\n");
        const tfoot = td.hasSummary
          ? `<tfoot><tr>${td.summaries
              .map(
                (s, ci) =>
                  `<td style="text-align:${blk.columns[ci].align}">${escapeHtml(s)}</td>`,
              )
              .join("")}</tr></tfoot>`
          : "";
        const tblCls = [
          "studio-table",
          blk.striped ? "striped" : "",
          blk.bordered ? "bordered" : "",
          blk.compact ? "compact" : "",
        ]
          .filter(Boolean)
          .join(" ");
        blocksHtml.push(`
          <section class="doc-table-block">
            ${heading}
            <table class="${tblCls}">
              <thead><tr>${ths}</tr></thead>
              <tbody>${trs}</tbody>
              ${tfoot}
            </table>
          </section>
        `);
      }
    } else if (blk.kind === "calculations") {
      const heading = blk.heading
        ? `<h2 class="section-heading">${escapeHtml(interpolateTemplateExprs(blk.heading, env))}</h2>`
        : "";
      if (blk.layout === "kpis") {
        const cards = blk.rows
          .map((r) => {
            const res = ctx.calcResults[r.id];
            return `<div class="kpi-card${r.emphasize ? " emph" : ""}">
              <div class="kpi-label">${escapeHtml(r.label)}</div>
              <div class="kpi-val${res?.error ? " err" : ""}">${escapeHtml(res?.formatted ?? "0")}</div>
            </div>`;
          })
          .join("");
        blocksHtml.push(`<section class="doc-calc-block">${heading}<div class="kpi-grid">${cards}</div></section>`);
      } else {
        const rows = blk.rows
          .map((r) => {
            const res = ctx.calcResults[r.id];
            return `<div class="totals-row${r.emphasize ? " emph" : ""}">
              <span class="totals-label">${escapeHtml(r.label)}</span>
              <span class="totals-val${res?.error ? " err" : ""}">${escapeHtml(res?.formatted ?? "0")}</span>
            </div>`;
          })
          .join("");
        blocksHtml.push(`<section class="doc-calc-block">${heading}<div class="totals-box">${rows}</div></section>`);
      }
    } else if (blk.kind === "equation") {
      let evalSpan = "";
      if (blk.showEvaluated && blk.evalExpr?.trim()) {
        const r = evalReportExpr(blk.evalExpr, env);
        const formatted = r.ok
          ? formatReportValue(r.value, blk.format ?? "number", env.currencySymbol)
          : `ERR: ${r.error}`;
        evalSpan = `<span class="eq-equals">=</span><span class="eq-result${r.ok ? "" : " err"}">${escapeHtml(formatted)}</span>`;
      }
      blocksHtml.push(`
        <section class="doc-eq-block">
          ${blk.label ? `<div class="eq-label">${escapeHtml(interpolateTemplateExprs(blk.label, env))}</div>` : ""}
          <div class="eq-display">
            <span class="eq-math">${renderMathHtml(blk.math)}</span>
            ${evalSpan}
          </div>
        </section>
      `);
    } else if (blk.kind === "divider") {
      blocksHtml.push(`<div class="doc-divider style-${blk.style}"></div>`);
    } else if (blk.kind === "items") {
      const heading = blk.heading
        ? `<h2 class="section-heading">${escapeHtml(interpolateTemplateExprs(blk.heading, env))}</h2>`
        : "";
      const { rows, error } = evalItemsBlockData(blk, ctx);
      const body = error
        ? `<div class="empty-table err">${escapeHtml(`Error: ${error}`)}</div>`
        : rows.length === 0
          ? `<div class="empty-table">${escapeHtml(blk.emptyText || "No matching items.")}</div>`
          : rows
              .map((r) => {
                const fields = r.fields.length
                  ? `<div class="item-fields">${r.fields.map((f) => `<span><b>${escapeHtml(f.label)}</b> ${escapeHtml(f.value)}</span>`).join("")}</div>`
                  : "";
                const bodyHtml = r.body ? `<div class="prose">${markdownToHtml(r.body, 2)}</div>` : "";
                return `<article class="item-entry"><h3>${escapeHtml(r.title)}</h3>${fields}${bodyHtml}</article>`;
              })
              .join("\n");
      blocksHtml.push(`<section class="doc-items-block layout-${blk.layout}">${heading}<div class="item-list">${body}</div></section>`);
    }
  }

  const runningHeader = st.headerText?.trim()
    ? `<div class="running-header">${escapeHtml(interpolateTemplateExprs(st.headerText.trim(), env))}</div>`
    : "";
  const runningFooter = st.footerText?.trim()
    ? `<footer class="running-footer"><span>${escapeHtml(interpolateTemplateExprs(st.footerText.trim(), env))}</span></footer>`
    : "";
  // Printed pages get "Page N of M" in the bottom margin (CSS page-margin boxes).
  const pageNumbersCss = st.showPageNumbers
    ? `@bottom-right { content: "Page " counter(page) " of " counter(pages); font-family: ${fontCss}; font-size: 8pt; color: #6b7280; }`
    : "";

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(out.name || container.title)}</title>
<style>
  @page { size: ${pageSizeCss}; margin: ${marginCss}; ${pageNumbersCss} }
  * { box-sizing: border-box; }
  :root {
    --accent: ${accent};
    --ink: #111827;
    --ink-soft: #374151;
    --muted: #6b7280;
    --line: #e5e7eb;
    --line-strong: #d1d5db;
    --tint: #f9fafb;
  }
  body {
    margin: 0;
    padding: 26px 32px 36px;
    font-family: ${fontCss};
    font-size: ${st.fontSize}pt;
    line-height: 1.5;
    color: var(--ink);
    background: #ffffff;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  @media print {
    body { padding: 0; }
  }
  .page-sheet { max-width: ${st.orientation === "landscape" ? "1060px" : "800px"}; margin: 0 auto; }
  .running-header {
    font-size: 8.5pt;
    color: var(--muted);
    padding-bottom: 10px;
    margin-bottom: 14px;
    border-bottom: 1px solid var(--line);
  }
  .doc-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 20px;
    margin-bottom: 20px;
    padding-bottom: 14px;
    border-bottom: 1.5px solid var(--line);
  }
  .doc-header.has-accent-bar { border-bottom: 3px solid var(--accent); }
  .doc-header.align-center { flex-direction: column; align-items: center; text-align: center; }
  .doc-header.align-left { flex-direction: column; align-items: flex-start; }
  .doc-title {
    margin: 0;
    font-size: ${st.theme === "invoice" ? "24pt" : st.theme === "executive" ? "21pt" : "19pt"};
    font-weight: 700;
    letter-spacing: ${st.theme === "invoice" ? "0.04em" : "-0.02em"};
    color: ${st.theme === "minimal" || st.theme === "mono" ? "var(--ink)" : "var(--accent)"};
  }
  .doc-subtitle { margin-top: 4px; font-size: 10pt; color: var(--muted); }
  .doc-header-right { text-align: right; font-size: 9pt; color: var(--ink-soft); line-height: 1.5; }
  .doc-brand { font-weight: 700; font-size: 11pt; color: var(--ink); margin-bottom: 2px; }
  .section-heading {
    margin: 18px 0 8px;
    font-size: 10.5pt;
    font-weight: 700;
    text-transform: ${st.theme === "invoice" || st.theme === "executive" ? "uppercase" : "none"};
    letter-spacing: ${st.theme === "invoice" || st.theme === "executive" ? "0.05em" : "-0.01em"};
    color: ${st.theme === "minimal" ? "var(--ink)" : "var(--ink-soft)"};
  }
  .doc-meta-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 18px;
    margin: 0 0 18px;
    padding: ${st.theme === "minimal" ? "4px 0" : "12px 14px"};
    background: ${st.theme === "minimal" ? "transparent" : "var(--tint)"};
    border: ${st.theme === "minimal" ? "none" : "1px solid var(--line)"};
    border-radius: 6px;
  }
  .meta-heading {
    font-size: 8pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
    margin-bottom: 6px;
  }
  .meta-row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    font-size: 9.5pt;
    padding: 2px 0;
  }
  .meta-label { color: var(--muted); }
  .meta-val { font-weight: 600; color: var(--ink); text-align: right; }
  .studio-table {
    width: 100%;
    border-collapse: collapse;
    margin: 6px 0 16px;
    font-size: 9.5pt;
  }
  .studio-table th {
    padding: 8px 10px;
    font-size: 8.5pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: ${st.theme === "executive" ? "#ffffff" : "var(--ink-soft)"};
    background: ${st.theme === "executive" ? "var(--accent)" : "var(--tint)"};
    border-bottom: 1.5px solid ${st.theme === "executive" ? "var(--accent)" : "var(--line-strong)"};
  }
  .studio-table td {
    padding: 8px 10px;
    border-bottom: 1px solid var(--line);
    vertical-align: top;
  }
  .studio-table.compact th, .studio-table.compact td { padding: 5px 8px; }
  .studio-table.striped tbody tr:nth-child(even) { background: var(--tint); }
  .studio-table.bordered th, .studio-table.bordered td { border: 1px solid var(--line); }
  .studio-table tfoot td {
    font-weight: 700;
    background: var(--tint);
    border-top: 1.5px solid var(--line-strong);
    border-bottom: 1.5px solid var(--line-strong);
  }
  .empty-table {
    padding: 14px;
    border: 1px dashed var(--line-strong);
    border-radius: 6px;
    color: var(--muted);
    text-align: center;
    font-size: 9.5pt;
    margin-bottom: 14px;
  }
  .totals-box {
    margin: 12px 0 16px auto;
    width: 290px;
    max-width: 100%;
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 8px 14px;
    background: var(--tint);
    page-break-inside: avoid;
  }
  .totals-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
    padding: 5px 0;
    font-size: 9.5pt;
    border-bottom: 1px solid var(--line);
  }
  .totals-row:last-child { border-bottom: none; }
  .totals-row.emph {
    margin-top: 4px;
    padding-top: 8px;
    border-top: 2px solid var(--accent);
    font-size: 11.5pt;
    font-weight: 700;
    color: var(--accent);
  }
  .totals-label { color: var(--ink-soft); }
  .totals-row.emph .totals-label { color: var(--ink); }
  .totals-val { font-variant-numeric: tabular-nums; font-weight: 600; }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
    gap: 10px;
    margin: 8px 0 16px;
    page-break-inside: avoid;
  }
  .kpi-card {
    padding: 10px 12px;
    border: 1px solid var(--line);
    border-radius: 7px;
    background: var(--tint);
  }
  .kpi-card.emph {
    border-color: var(--accent);
    background: #ffffff;
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .kpi-label { font-size: 8pt; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
  .kpi-val { margin-top: 4px; font-size: 15pt; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--ink); }
  .kpi-card.emph .kpi-val { color: var(--accent); }
  .doc-eq-block {
    margin: 12px 0 16px;
    padding: 12px 16px;
    border: 1px solid var(--line);
    border-left: 3px solid var(--accent);
    border-radius: 6px;
    background: var(--tint);
    page-break-inside: avoid;
  }
  .eq-label { font-size: 8pt; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); margin-bottom: 6px; }
  .eq-display {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: 10px;
    font-family: "Georgia", "Times New Roman", serif;
    font-size: 12.5pt;
    color: var(--ink);
  }
  .math-frac {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    vertical-align: middle;
    margin: 0 3px;
    font-size: 0.9em;
    line-height: 1.15;
  }
  .math-num { padding: 0 4px 2px; border-bottom: 1px solid var(--ink); }
  .math-den { padding: 2px 4px 0; }
  .math-sqrt { display: inline-flex; align-items: baseline; }
  .math-rad { font-size: 1.15em; margin-right: 1px; }
  .math-over { border-top: 1px solid var(--ink); padding: 0 2px; }
  .eq-equals { color: var(--muted); font-family: ${fontCss}; font-size: 11pt; }
  .eq-result { font-family: ${fontCss}; font-weight: 700; color: var(--accent); font-size: 12pt; }
  .err { color: #dc2626 !important; }
  .doc-text-block { margin: 10px 0 14px; }
  .doc-items-block { margin: 10px 0 14px; }
  .item-list { display: flex; flex-direction: column; gap: 12px; }
  .layout-cards .item-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .item-entry { break-inside: avoid; }
  .layout-cards .item-entry { border: 1px solid var(--line); border-radius: 6px; padding: 10px 12px; }
  .layout-sections .item-entry + .item-entry { border-top: 1px solid var(--line); padding-top: 12px; }
  .item-entry h3 { margin: 0 0 4px; font-size: 1.05em; color: var(--ink); }
  .item-fields { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 0.88em; color: var(--muted); margin-bottom: 6px; }
  .item-fields b { font-weight: 600; color: var(--ink-soft); }
  .prose p { margin: 0 0 8px; color: var(--ink-soft); }
  .prose ul { margin: 4px 0 8px 18px; padding: 0; color: var(--ink-soft); }
  .prose .bullet, .prose .ordered, .prose .task { margin: 2px 0; color: var(--ink-soft); }
  .prose .task.done { color: var(--muted); text-decoration: line-through; }
  .prose blockquote { margin: 6px 0; padding-left: 10px; border-left: 3px solid var(--line-strong); color: var(--muted); }
  .prose .callout { margin: 8px 0; padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--tint); }
  .prose .callout-title { font-weight: 600; margin-bottom: 2px; color: var(--ink); }
  .prose pre { padding: 8px 10px; background: var(--tint); border: 1px solid var(--line); border-radius: 6px; overflow-x: auto; }
  .prose pre .code-lang { font-size: 0.75em; color: var(--muted); margin-bottom: 4px; }
  .prose table { border-collapse: collapse; margin: 6px 0; }
  .prose th, .prose td { border: 1px solid var(--line); padding: 3px 8px; }
  .prose code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.9em;
    padding: 1px 4px;
    background: var(--tint);
    border: 1px solid var(--line);
    border-radius: 3px;
  }
  .doc-divider.style-line { height: 1px; background: var(--line); margin: 14px 0; }
  .doc-divider.style-dashed { border-top: 1px dashed var(--line-strong); margin: 14px 0; }
  .doc-divider.style-space { height: 18px; }
  .running-footer {
    margin-top: 26px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
    display: flex;
    justify-content: space-between;
    font-size: 8.5pt;
    color: var(--muted);
  }
</style>
</head>
<body>
  <div class="page-sheet">
    ${runningHeader}
    ${blocksHtml.join("\n")}
    ${runningFooter}
  </div>
</body>
</html>`;

  return {
    content: html,
    mime: "text/html;charset=utf-8",
    ext: "html",
    filename: `${baseSlug}.html`,
    itemCount: ctx.totalRows,
  };
}

/* ---------------- Older (v1) outputs ---------------- */

/**
 * The Studio spec equivalent to an older v1 output (layout table / cards /
 * document with optional bodies, header and footer text, a collection tag and
 * a "field is set / equals" filter). Reports always render and edit through
 * this, so opening an old output in the Studio keeps its settings.
 */
export function docSpecFromLegacy(out: ContainerReportDef, container: TrackrNode, allNodes: TrackrNode[]): ReportDocSpec {
  const tag = out.sourceCollectionTag?.trim() ?? "";
  const src: ReportDataSource = { id: "src_items", name: "items", collectionTag: tag || undefined };
  const ff = out.filterField?.trim() ?? "";
  if (ff && out.filterEquals?.trim()) {
    src.filterField = ff;
    src.filterValue = out.filterEquals.trim();
  } else if (ff) {
    src.filterScript = `filled(prop(${JSON.stringify(ff)}))`;
  }
  const chosen = (out.includeProps ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const includeBody = out.includeBody !== false;
  const blocks: ReportDocBlock[] = [
    { id: "b_header", kind: "header", title: "{{report}}", subtitle: "{{page}} · {{count}} entries · {{today}}", align: "left", showAccentBar: true },
  ];
  if (out.headerText?.trim()) blocks.push({ id: "b_intro", kind: "text", markdown: out.headerText.trim() });
  const layout = out.layout ?? "table";
  if (layout === "table") {
    // v1 tables showed every property the items had; a Studio table lists its columns.
    let keys = chosen;
    if (keys.length === 0) {
      const seen = new Set<string>();
      for (const n of allNodes) {
        if (n.parent_id !== container.id || !listsInUntaggedCollection(n)) continue;
        if (tag && String(n.props._collection ?? "") !== tag) continue;
        for (const k of Object.keys(n.props)) if (!isInternalPropKey(k)) seen.add(k);
      }
      keys = [...seen];
    }
    blocks.push({
      id: "b_table",
      kind: "table",
      sourceId: src.id,
      striped: true,
      columns: [
        { id: "col_title", label: "Name", mode: "field", field: "title", format: "text", align: "left", summary: "none" },
        ...keys.map((k, i): ReportTableColumn => ({ id: `col_${i}`, label: k, mode: "field", field: k, format: "text", align: "left", summary: "none" })),
      ],
      emptyText: "No entries matched this report.",
    });
    if (includeBody) blocks.push({ id: "b_notes", kind: "items", heading: "Notes", sourceId: src.id, fields: "", showBody: true, layout: "sections" });
  } else {
    blocks.push({
      id: "b_items",
      kind: "items",
      sourceId: src.id,
      fields: chosen.length > 0 ? chosen.join(", ") : "*",
      showBody: includeBody,
      layout: layout === "cards" ? "cards" : "sections",
      emptyText: "No entries matched this report.",
    });
  }
  const style = defaultDocStyle();
  style.theme = "clean";
  style.pageSize = out.pageSize === "a4" ? "a4" : "letter";
  style.footerText = out.footerText?.trim() || "Generated from {{page}} · {{today}}";
  return { version: 2, params: [], sources: [src], style, blocks };
}

/** The spec a report renders and edits with: its own, or the converted v1 settings. */
export function specForReport(out: ContainerReportDef, container: TrackrNode, allNodes: TrackrNode[]): ReportDocSpec {
  return out.docSpec?.version === 2 ? out.docSpec : docSpecFromLegacy(out, container, allNodes);
}

export const REPORT_FORMATS: ContainerReportKind[] = ["pdf", "html", "markdown", "csv", "json"];

/* ---------------- 1-Click Starter Blueprints ---------------- */

export type ReportBlueprintId = "invoice" | "report" | "timesheet" | "blank";

function pickMatchingField(fields: string[], patterns: RegExp[]): string | undefined {
  for (const pat of patterns) {
    const found = fields.find((f) => pat.test(f));
    if (found) return found;
  }
  return undefined;
}

export function buildReportBlueprint(
  blueprint: ReportBlueprintId,
  container: TrackrNode,
  allBlocks: ContainerBlock[],
  allNodes: TrackrNode[],
  formsByModel?: Record<string, ModelForm>,
): { name: string; spec: ReportDocSpec } {
  const firstCol = allBlocks.find(
    (b) => b.container_id === container.id && b.kind === "collection",
  );
  const firstTag = firstCol ? (parseFlatDcf(firstCol.config_dcf).collection_tag || "").trim() : "";
  const srcId = makeStudioId("src");
  const baseSrc: ReportDataSource = {
    id: srcId,
    name: "work",
    collectionBlockId: firstCol?.id,
    collectionTag: firstTag || undefined,
    sortDir: "asc",
  };
  const fields = discoverSourceFields(baseSrc, container, allNodes, allBlocks, formsByModel);
  const dateFld = pickMatchingField(fields, [/^date$/i, /date/i, /due/i, /updated_at/i]);
  const customerFld = pickMatchingField(fields, [/customer/i, /client/i, /account/i, /company/i]);
  const hoursFld = pickMatchingField(fields, [/hour/i, /qty/i, /quantity/i, /units/i]);
  const rateFld = pickMatchingField(fields, [/rate/i, /price/i, /cost/i, /amount/i]);
  const statusFld = pickMatchingField(fields, [/status/i, /stage/i, /state/i]);

  if (blueprint === "invoice") {
    const src: ReportDataSource = {
      ...baseSrc,
      dateField: dateFld,
      startDateParam: "start_date",
      endDateParam: "end_date",
      filterField: customerFld,
      filterParam: customerFld ? "customer" : undefined,
      sortField: dateFld || "title",
      sortDir: "asc",
    };
    const amountExpr =
      hoursFld && rateFld
        ? `\`${hoursFld}\` * \`${rateFld}\``
        : rateFld
          ? `num(\`${rateFld}\`)`
          : hoursFld
            ? `num(\`${hoursFld}\`) * 100`
            : "100";

    const cols: ReportTableColumn[] = [];
    if (dateFld) {
      cols.push({
        id: makeStudioId("col"),
        label: "Date",
        mode: "field",
        field: dateFld,
        format: "date",
        align: "left",
        summary: "none",
      });
    }
    cols.push({
      id: makeStudioId("col"),
      label: "Description",
      mode: "field",
      field: "title",
      format: "text",
      align: "left",
      summary: "count",
    });
    if (hoursFld) {
      cols.push({
        id: makeStudioId("col"),
        label: hoursFld,
        mode: "field",
        field: hoursFld,
        format: "number",
        align: "right",
        summary: "sum",
      });
    }
    if (rateFld) {
      cols.push({
        id: makeStudioId("col"),
        label: rateFld,
        mode: "field",
        field: rateFld,
        format: "currency",
        align: "right",
        summary: "none",
      });
    }
    cols.push({
      id: makeStudioId("col"),
      label: "Amount",
      mode: "formula",
      formula: amountExpr,
      format: "currency",
      align: "right",
      summary: "sum",
    });

    return {
      name: "Customer Invoice",
      spec: {
        version: 2,
        params: [
          {
            id: makeStudioId("p"),
            key: "customer",
            label: "Customer",
            type: customerFld ? "select" : "text",
            defaultValue: "",
            sourceId: customerFld ? srcId : undefined,
            sourceField: customerFld,
          },
          {
            id: makeStudioId("p"),
            key: "start_date",
            label: "Period Start",
            type: "date",
            defaultValue: "{{month_start}}",
          },
          {
            id: makeStudioId("p"),
            key: "end_date",
            label: "Period End",
            type: "date",
            defaultValue: "{{today}}",
          },
          {
            id: makeStudioId("p"),
            key: "tax_rate",
            label: "Tax Rate (%)",
            type: "number",
            defaultValue: "8.25",
          },
          {
            id: makeStudioId("p"),
            key: "invoice_no",
            label: "Invoice #",
            type: "text",
            defaultValue: "INV-{{today}}",
          },
        ],
        sources: [src],
        style: {
          ...defaultDocStyle(),
          theme: "invoice",
          accentColor: "#1d4ed8",
          footerText: "Thank you for your business · {{invoice_no}}",
        },
        blocks: [
          {
            id: makeStudioId("b"),
            kind: "header",
            title: "INVOICE",
            subtitle: "{{invoice_no}}",
            rightTitle: container.title,
            rightLines: "Issue Date: {{today}}\nBilling Period: {{start_date}} to {{end_date}}",
            align: "split",
            showAccentBar: true,
          },
          {
            id: makeStudioId("b"),
            kind: "meta",
            leftHeading: "Bill To",
            leftPairs: [
              { label: "Customer", value: "{{if(filled(customer), customer, 'All Customers')}}" },
              { label: "Work Items", value: "{{count('work')}}" },
            ],
            rightHeading: "Invoice Details",
            rightPairs: [
              { label: "Period", value: "{{start_date}} – {{end_date}}" },
              { label: "Tax Rate", value: "{{tax_rate}}%" },
            ],
          },
          {
            id: makeStudioId("b"),
            kind: "table",
            heading: "Line Items",
            sourceId: srcId,
            columns: cols,
            striped: true,
            emptyText: "No billable work items matched the selected customer and date range.",
          },
          {
            id: makeStudioId("b"),
            kind: "calculations",
            layout: "totals",
            rows: [
              {
                id: makeStudioId("c"),
                key: "subtotal",
                label: "Subtotal",
                expr: `sum("work", ${JSON.stringify(amountExpr)})`,
                format: "currency",
              },
              {
                id: makeStudioId("c"),
                key: "tax",
                label: "Tax",
                expr: "subtotal * (num(tax_rate) / 100)",
                format: "currency",
              },
              {
                id: makeStudioId("c"),
                key: "total",
                label: "Total Due",
                expr: "subtotal + tax",
                format: "currency",
                emphasize: true,
              },
            ],
          },
          {
            id: makeStudioId("b"),
            kind: "text",
            heading: "Payment Terms & Notes",
            markdown: "Payment due within **30 days** of issue date. Total due: **{{currency(total)}}**.",
          },
        ],
      },
    };
  }

  if (blueprint === "timesheet") {
    const src: ReportDataSource = {
      ...baseSrc,
      dateField: dateFld,
      startDateParam: "start_date",
      endDateParam: "end_date",
      sortField: dateFld || "title",
      sortDir: "asc",
    };
    const cols: ReportTableColumn[] = [
      ...(dateFld
        ? [
            {
              id: makeStudioId("col"),
              label: "Date",
              mode: "field" as const,
              field: dateFld,
              format: "date" as const,
              align: "left" as const,
              summary: "none" as const,
            },
          ]
        : []),
      {
        id: makeStudioId("col"),
        label: "Task / Entry",
        mode: "field",
        field: "title",
        format: "text",
        align: "left",
        summary: "count",
      },
      ...(statusFld
        ? [
            {
              id: makeStudioId("col"),
              label: statusFld,
              mode: "field" as const,
              field: statusFld,
              format: "text" as const,
              align: "left" as const,
              summary: "none" as const,
            },
          ]
        : []),
      ...(hoursFld
        ? [
            {
              id: makeStudioId("col"),
              label: hoursFld,
              mode: "field" as const,
              field: hoursFld,
              format: "number" as const,
              align: "right" as const,
              summary: "sum" as const,
            },
          ]
        : []),
    ];
    return {
      name: "Period Work Log",
      spec: {
        version: 2,
        params: [
          { id: makeStudioId("p"), key: "start_date", label: "From", type: "date", defaultValue: "{{month_start}}" },
          { id: makeStudioId("p"), key: "end_date", label: "To", type: "date", defaultValue: "{{today}}" },
        ],
        sources: [src],
        style: { ...defaultDocStyle(), theme: "clean", accentColor: "#0f766e" },
        blocks: [
          {
            id: makeStudioId("b"),
            kind: "header",
            title: "{{page}} · Work Log",
            subtitle: "Period: {{start_date}} to {{end_date}}",
            align: "split",
            showAccentBar: true,
          },
          {
            id: makeStudioId("b"),
            kind: "calculations",
            layout: "kpis",
            rows: [
              { id: makeStudioId("c"), key: "entries", label: "Entries", expr: `count("work")`, format: "number" },
              ...(hoursFld
                ? [
                    {
                      id: makeStudioId("c"),
                      key: "total_hours",
                      label: `Total ${hoursFld}`,
                      expr: `sum("work", ${JSON.stringify(hoursFld)})`,
                      format: "number" as const,
                      emphasize: true,
                    },
                    {
                      id: makeStudioId("c"),
                      key: "avg_hours",
                      label: `Avg ${hoursFld}`,
                      expr: `avg("work", ${JSON.stringify(hoursFld)})`,
                      format: "number" as const,
                    },
                  ]
                : []),
            ],
          },
          {
            id: makeStudioId("b"),
            kind: "table",
            heading: "Completed Work",
            sourceId: srcId,
            columns: cols,
            striped: true,
          },
        ],
      },
    };
  }

  if (blueprint === "report") {
    const metricFld = rateFld || hoursFld;
    const cols: ReportTableColumn[] = [
      {
        id: makeStudioId("col"),
        label: "Item",
        mode: "field",
        field: "title",
        format: "text",
        align: "left",
        summary: "count",
      },
      ...fields
        .filter((f) => f !== "title" && f !== "updated_at")
        .slice(0, 4)
        .map((f): ReportTableColumn => ({
          id: makeStudioId("col"),
          label: f,
          mode: "field",
          field: f,
          format: f === rateFld ? "currency" : f === hoursFld ? "number" : "text",
          align: f === rateFld || f === hoursFld ? "right" : "left",
          summary: f === rateFld || f === hoursFld ? "sum" : "none",
        })),
    ];
    return {
      name: `${container.title} Executive Report`,
      spec: {
        version: 2,
        params: [],
        sources: [baseSrc],
        style: { ...defaultDocStyle(), theme: "executive", accentColor: "#111827" },
        blocks: [
          {
            id: makeStudioId("b"),
            kind: "header",
            title: `${container.title} Report`,
            subtitle: "Generated {{today}}",
            align: "split",
            showAccentBar: true,
          },
          {
            id: makeStudioId("b"),
            kind: "calculations",
            layout: "kpis",
            rows: [
              { id: makeStudioId("c"), key: "total_items", label: "Total Records", expr: `count("work")`, format: "number", emphasize: true },
              ...(metricFld
                ? [
                    {
                      id: makeStudioId("c"),
                      key: "metric_sum",
                      label: `Sum (${metricFld})`,
                      expr: `sum("work", ${JSON.stringify(metricFld)})`,
                      format: (metricFld === rateFld ? "currency" : "number") as ReportValueFormat,
                    },
                    {
                      id: makeStudioId("c"),
                      key: "metric_avg",
                      label: `Average (${metricFld})`,
                      expr: `avg("work", ${JSON.stringify(metricFld)})`,
                      format: (metricFld === rateFld ? "currency" : "number") as ReportValueFormat,
                    },
                  ]
                : []),
            ],
          },
          {
            id: makeStudioId("b"),
            kind: "table",
            heading: "Data Breakdown",
            sourceId: srcId,
            columns: cols,
            striped: true,
          },
          {
            id: makeStudioId("b"),
            kind: "equation",
            label: "Average Per Record",
            math: metricFld
              ? `\\bar{x} = \\frac{\\sum ${metricFld}}{n}`
              : `n = \\text{count}(work)`,
            evalExpr: metricFld
              ? `avg("work", ${JSON.stringify(metricFld)})`
              : `count("work")`,
            format: metricFld === rateFld ? "currency" : "number",
            showEvaluated: true,
          },
        ],
      },
    };
  }

  // Blank starter
  return {
    name: `${container.title} report`,
    spec: {
      version: 2,
      params: [],
      sources: [baseSrc],
      style: defaultDocStyle(),
      blocks: [
        {
          id: makeStudioId("b"),
          kind: "header",
          title: "{{report}}",
          subtitle: "{{page}} · {{today}}",
          align: "split",
          showAccentBar: true,
        },
        {
          id: makeStudioId("b"),
          kind: "table",
          sourceId: srcId,
          columns: [
            {
              id: makeStudioId("col"),
              label: "Title",
              mode: "field",
              field: "title",
              format: "text",
              align: "left",
              summary: "count",
            },
            ...fields
              .filter((f) => f !== "title" && f !== "updated_at")
              .slice(0, 3)
              .map((f): ReportTableColumn => ({
                id: makeStudioId("col"),
                label: f,
                mode: "field",
                field: f,
                format: "text",
                align: "left",
                summary: "none",
              })),
          ],
          striped: true,
        },
      ],
    },
  };
}
