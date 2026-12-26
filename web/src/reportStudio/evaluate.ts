// Evaluates a Studio spec: resolves data sources, params and calculations,
// and turns table and item blocks into rows of display values.
import {
  isComputedField,
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  parseCollectionFields,
  parseDateRange,
  parseFlatDcf,
  resolveCollectionNodes,
  type PageBlock,
  type ModelForm,
  type TrackrNode,
} from "../api";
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
} from "../formulas";
import { isoDayPrefix, monthStartIso, todayIso } from "../dates";
import { parseDateExpr, parseMoment, systemClock } from "../filterEval";
import { stripAllEmbedMarkers } from "../docEmbeds";
import { listsInUntaggedCollection } from "../pageView";
import {
  resolveDefaultRuntimeParams,
  type ReportDataSource,
  type ReportDocBlock,
  type ReportDocSpec,
  type ReportParamDef,
  type ReportRuntimeParams,
  type ReportValueFormat,
} from "./spec";

/* ---------------- Expressions (the shared language in formulas.ts) ---------------- */

interface ReportEvalEnv {
  vars: Record<string, FormulaVal>;
  sourcesByName: Record<string, TrackrNode[]>;
  currencySymbol: string;
  /** Lets row fields read formula/rollup fields of the items' models. */
  allNodes?: TrackrNode[];
  formsByModel?: Record<string, ModelForm>;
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
      // A row's own fields first, then report variables.
      if (row) {
        const rv = readNodeField(row, name, env);
        if (rv !== null) return rv;
      }
      if (Object.prototype.hasOwnProperty.call(env.vars, name)) return env.vars[name];
      const low = name.toLowerCase();
      const norm = low.replace(/[\s_-]+/g, "");
      for (const [k, v] of Object.entries(env.vars)) {
        const kl = k.toLowerCase();
        if (kl === low || kl.replace(/[\s_-]+/g, "") === norm) return v;
      }
      return null;
    },
  };
}

export function evalReportExpr(
  expr: string,
  env: ReportEvalEnv,
  row?: TrackrNode,
): { ok: true; value: FormulaVal } | { ok: false; error: string } {
  return evaluateExpr(expr, studioExprEnv(env, row));
}

export function interpolateTemplateExprs(text: string, env: ReportEvalEnv): string {
  return interpolateExpressions(text, studioExprEnv(env));
}

export function formatReportValue(
  raw: FormulaVal,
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
export function rawReportValue(raw: FormulaVal, format: ReportValueFormat, currencySymbol: string): string {
  if (format === "number" || format === "currency" || format === "percent") {
    const n = toNumber(raw);
    if (Number.isFinite(n)) return String(n);
  }
  return formatReportValue(raw, format === "currency" ? "text" : format, currencySymbol);
}

/* ---------------- Dynamic Data Source Resolution ---------------- */

/** Interpolates {{param}} into a source's filter script and compiles it. */
function compileSourceFilter(src: ReportDataSource, params: ReportRuntimeParams) {
  const interpolated = (src.filterScript ?? "").replace(/\{\{([^}]+)\}\}/g, (_, k: string) => {
    const key = k.trim();
    const val = Object.prototype.hasOwnProperty.call(params, key) ? params[key] : "";
    return JSON.stringify(val ?? "");
  });
  return compileFilterScript(interpolated);
}

function resolveReportSourceRows(
  src: ReportDataSource,
  page: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: PageBlock[],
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
        n.parent_id === page.id &&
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
        const rawDate = readNodeField(n, df, fieldCtx);
        const span = parseDateRange(rawDate);
        const dayStart = span?.start ?? isoDayPrefix(rawDate);
        const dayEnd = span?.end || dayStart;
        if (!dayStart) return false;
        if (startIso && (dayEnd ?? dayStart) < startIso) return false;
        if (endIso && dayStart > endIso) return false;
        return true;
      });
    }
  }

  // 2. Field Equality Filter (legacy single-field match, e.g. Customer == {{customer}})
  if (src.filterField?.trim()) {
    const ff = src.filterField.trim();
    const expectedRaw = src.filterParam
      ? (params[src.filterParam] ?? "").trim()
      : (src.filterValue ?? "").trim();
    const expected = expectedRaw.toLowerCase();
    if (expected && expected !== "all" && expected !== "*") {
      rows = rows.filter((n) => {
        const actual = String(readNodeField(n, ff, fieldCtx) ?? "").trim().toLowerCase();
        return actual === expected;
      });
    }
  }

  // 2b. Visual Filter Rules (is / is_not / contains / not_contains / gt / lt / is_empty / is_not_empty)
  if (Array.isArray(src.filterRules) && src.filterRules.length > 0) {
    for (const rule of src.filterRules) {
      const rf = (rule.field || "").trim();
      if (!rf) continue;
      if (rule.op === "is_empty") {
        rows = rows.filter((n) => String(readNodeField(n, rf, fieldCtx) ?? "").trim() === "");
        continue;
      }
      if (rule.op === "is_not_empty") {
        rows = rows.filter((n) => String(readNodeField(n, rf, fieldCtx) ?? "").trim() !== "");
        continue;
      }
      const expectedRaw = rule.param
        ? (params[rule.param] ?? "").trim()
        : (rule.value ?? "").trim();
      const expectedLow = expectedRaw.toLowerCase();
      if (rule.param && (!expectedLow || expectedLow === "all" || expectedLow === "*")) {
        continue;
      }
      if (!rule.param && expectedRaw === "") {
        continue;
      }
      rows = rows.filter((n) => {
        const actualRaw = String(readNodeField(n, rf, fieldCtx) ?? "").trim();
        const actualLow = actualRaw.toLowerCase();
        if (rule.op === "is") return actualLow === expectedLow;
        if (rule.op === "is_not") return actualLow !== expectedLow;
        if (rule.op === "contains") return actualLow.includes(expectedLow);
        if (rule.op === "not_contains") return !actualLow.includes(expectedLow);
        if (rule.op === "gt" || rule.op === "gte" || rule.op === "lt" || rule.op === "lte") {
          if (!actualRaw) return false;
          const an = toNumber(actualRaw);
          const en = toNumber(expectedRaw);
          let cmp: number;
          if (Number.isFinite(an) && Number.isFinite(en)) {
            cmp = an - en;
          } else {
            const clk = systemClock();
            const span = parseDateRange(actualRaw);
            const actualDateText =
              span && span.end
                ? rule.op === "gt" || rule.op === "gte"
                  ? span.endTime
                    ? `${span.end}T${span.endTime}`
                    : span.end
                  : span.startTime
                    ? `${span.start}T${span.startTime}`
                    : span.start
                : actualRaw;
            const ma = parseMoment(actualDateText, clk);
            const mb = parseDateExpr(expectedRaw, clk);
            if (ma && mb) {
              cmp = ma.dateOnly || mb.dateOnly ? ma.day - mb.day : ma.at - mb.at;
            } else {
              cmp = actualRaw < expectedRaw ? -1 : actualRaw > expectedRaw ? 1 : 0;
            }
          }
          if (rule.op === "gt") return cmp > 0;
          if (rule.op === "gte") return cmp >= 0;
          if (rule.op === "lt") return cmp < 0;
          return cmp <= 0;
        }
        return true;
      });
    }
  }

  // 3. Scriptable Filter (supports bare param names, {{param}}, and full formulas.ts filter syntax!)
  if (src.filterScript?.trim()) {
    const compiled = compileSourceFilter(src, params);
    // A broken filter matches nothing rather than letting every row through.
    if (!compiled.ok) return { rows: [], error: `Filter script: ${compiled.error}` };
    if (!compiled.empty) {
      const resolveField = (node: TrackrNode, name: string): FormulaVal => {
        const rv = readNodeField(node, name, fieldCtx);
        if (rv !== null) return rv;
        if (Object.prototype.hasOwnProperty.call(params, name)) return params[name];
        const low = name.toLowerCase();
        const norm = low.replace(/[\s_-]+/g, "");
        for (const [k, v] of Object.entries(params)) {
          const kl = k.toLowerCase();
          if (kl === low || kl.replace(/[\s_-]+/g, "") === norm) return v;
        }
        return null;
      };
      rows = rows.filter((n) => compiled.test(n, { ...fieldCtx, resolveField }));
    }
  }

  // 4. Sort
  if (src.sortField?.trim()) {
    const sf = src.sortField.trim();
    const mult = src.sortDir === "desc" ? -1 : 1;
    const clk = systemClock();
    const momentForSort = (raw: string) => {
      const span = parseDateRange(raw);
      const text = span
        ? span.startTime
          ? `${span.start}T${span.startTime}`
          : span.start
        : raw;
      return parseMoment(text, clk);
    };
    rows = [...rows].sort((a, b) => {
      const av = String(readNodeField(a, sf, fieldCtx) ?? "").trim();
      const bv = String(readNodeField(b, sf, fieldCtx) ?? "").trim();
      if (av === bv) return a.id - b.id;
      if (av === "") return 1;
      if (bv === "") return -1;
      const an = toNumber(av);
      const bn = toNumber(bv);
      if (Number.isFinite(an) && Number.isFinite(bn)) return (an - bn) * mult;
      const ma = momentForSort(av);
      const mb = momentForSort(bv);
      if (ma && mb) {
        const cmp = ma.day !== mb.day ? ma.day - mb.day : ma.at - mb.at;
        if (cmp !== 0) return cmp * mult;
        return a.id - b.id;
      }
      return av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" }) * mult;
    });
  }

  return { rows };
}

export function discoverSourceFields(
  src: ReportDataSource,
  page: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: PageBlock[],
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
    { ...src, dateField: undefined, filterField: undefined, filterRules: undefined, filterScript: undefined },
    page,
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

/**
 * Returns the set of field names on `src` that hold dates (based on collection
 * field definitions, model schemas, date-like names, or ISO date values).
 */
export function discoverSourceDateFields(
  src: ReportDataSource,
  page: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: PageBlock[],
  formsByModel?: Record<string, ModelForm>,
): Set<string> {
  const out = new Set<string>(["updated_at", "created_at"]);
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
    for (const f of parseCollectionFields(cfg)) {
      if (f.type === "date") out.add(f.name.trim());
    }
    const mName = (cfg.model || "").trim();
    if (mName && formsByModel?.[mName]) {
      for (const f of formsByModel[mName].fields) {
        if (f.widget === "date" || f.widget === "datetime") out.add(f.name.trim());
      }
    }
  }

  const unfiltered = resolveReportSourceRows(
    { ...src, dateField: undefined, filterField: undefined, filterRules: undefined, filterScript: undefined },
    page,
    allNodes,
    allBlocks,
    {},
  ).rows;
  for (const n of unfiltered) {
    for (const mName of n.models ?? []) {
      const form = formsByModel?.[mName];
      if (!form) continue;
      for (const f of form.fields) {
        if (f.widget === "date" || f.widget === "datetime") out.add(f.name.trim());
      }
    }
    for (const [k, v] of Object.entries(n.props ?? {})) {
      const clean = k.trim();
      if (!clean || clean.startsWith("_")) continue;
      if (/date|due|deadline|updated_at|created_at/i.test(clean)) {
        out.add(clean);
      } else if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}(?:$|[T\s]| -> )/.test(v.trim())) {
        out.add(clean);
      }
    }
  }
  return out;
}

export function distinctValuesForSourceField(
  src: ReportDataSource | undefined,
  field: string,
  page: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: PageBlock[],
): string[] {
  if (!src || !field.trim()) return [];
  const unfiltered = resolveReportSourceRows(
    { ...src, dateField: undefined, filterField: undefined, filterScript: undefined },
    page,
    allNodes,
    allBlocks,
    {},
  ).rows;
  const vals = new Set<string>();
  for (const n of unfiltered) {
    const v = String(readNodeField(n, field) ?? "").trim();
    if (v) vals.add(v);
  }
  return Array.from(vals).sort((a, b) => a.localeCompare(b));
}

export interface EvaluatedStudioContext {
  env: ReportEvalEnv;
  sourcesById: Record<string, TrackrNode[]>;
  calcResults: Record<string, { value: FormulaVal; formatted: string; error?: string }>;
  /** Why a source has no rows: a broken filter script or a deleted collection. */
  sourceErrors: Record<string, string>;
  totalRows: number;
}

/** A param as an expression value: number params (and plain decimals like "12.5") become numbers. */
function paramValue(def: ReportParamDef | undefined, v: string): FormulaVal {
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
  page: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: PageBlock[],
  runtimeParams?: ReportRuntimeParams,
  formsByModel?: Record<string, ModelForm>,
): EvaluatedStudioContext {
  const mergedParams: ReportRuntimeParams = {
    ...resolveDefaultRuntimeParams(spec),
    ...(runtimeParams ?? {}),
  };
  const sourcesById: Record<string, TrackrNode[]> = Object.create(null);
  const sourcesByName: Record<string, TrackrNode[]> = Object.create(null);
  // Items the report covers: each counted once, even when two sources share it.
  const covered = new Set<number>();
  const sourceErrors: Record<string, string> = Object.create(null);

  for (const src of spec.sources) {
    const { rows, error } = resolveReportSourceRows(src, page, allNodes, allBlocks, mergedParams, formsByModel);
    if (error) sourceErrors[src.id] = error;
    sourcesById[src.id] = rows;
    sourcesByName[src.name || src.id] = rows;
    for (const n of rows) covered.add(n.id);
  }
  const totalRows = covered.size;

  const vars: Record<string, FormulaVal> = Object.assign(Object.create(null), {
    today: todayIso(),
    month_start: monthStartIso(),
    page: page.title,
    report: reportName,
    count: totalRows,
  });
  for (const [k, v] of Object.entries(mergedParams)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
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
  const calcResults: Record<string, { value: FormulaVal; formatted: string; error?: string }> = Object.create(null);
  for (const blk of spec.blocks) {
    if (blk.kind !== "calculations") continue;
    for (const row of blk.rows) {
      const res = evalReportExpr(row.expr, env);
      if (res.ok) {
        const formatted = formatReportValue(res.value, row.format, env.currencySymbol);
        calcResults[row.id] = { value: res.value, formatted };
        const varKey = row.key.trim();
        if (varKey && varKey !== "__proto__" && varKey !== "constructor" && varKey !== "prototype") {
          env.vars[varKey] = res.value;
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
  const rows = Object.prototype.hasOwnProperty.call(ctx.sourcesById, id) ? ctx.sourcesById[id] : undefined;
  if (!rows) {
    return { rows: [], error: sourceId ? "This block's data source was deleted; pick another." : "Pick a data source for this block." };
  }
  const err = Object.prototype.hasOwnProperty.call(ctx.sourceErrors, id) ? ctx.sourceErrors[id] : undefined;
  return { rows, error: err };
}

export function evalTableBlockData(
  blk: Extract<ReportDocBlock, { kind: "table" }>,
  ctx: EvaluatedStudioContext,
): {
  headers: string[];
  rows: { cells: string[]; rawVals: FormulaVal[] }[];
  summaries: string[];
  /** Summary values for CSV/JSON: plain numbers where the column is number-like. */
  rawSummaries: string[];
  hasSummary: boolean;
  error?: string;
} {
  const { rows: sourceRows, error } = blockSourceRows(blk.sourceId, ctx);
  const sym = ctx.env.currencySymbol;
  const headers = blk.columns.map((c) => c.label || c.field || "Column");
  const rows: { cells: string[]; rawVals: FormulaVal[] }[] = [];

  for (const n of sourceRows) {
    const rawVals: FormulaVal[] = [];
    const cells: string[] = [];
    for (const col of blk.columns) {
      let val: FormulaVal = null;
      if (col.mode === "formula") {
        const res = evalReportExpr(col.formula ?? "", ctx.env, n);
        val = res.ok ? res.value : `ERR`;
      } else {
        val = readNodeField(n, col.field ?? "title", ctx.env);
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

export function evalItemsBlockData(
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
      const v = readNodeField(n, k, ctx.env);
      if (v === null || v === "") continue;
      fields.push({ label: k, value: typeof v === "boolean" ? (v ? "Yes" : "No") : String(v) });
    }
    return { title: n.title, fields, body: blk.showBody ? stripEmbedLines(n.body_md).trim() : "" };
  });
  return { rows, error };
}

/** Page bodies hold `:::trackr-embed N:::` and `:::trackr-row …` block lines; they mean
 * nothing outside Trackr. A row's text cells stay, as paragraphs. */
function stripEmbedLines(md: string): string {
  return stripAllEmbedMarkers(md);
}

/* ---------------- Batched Body Hydration for Large Vaults ---------------- */

export type BatchBodyFetcher = (wsId: number, ids: readonly number[]) => Promise<Map<number, string>>;

let registeredBodyFetcher: BatchBodyFetcher | null = null;

/** Registers the workspace batched node-body loader (using `client.getNodeBodies`) for Report Studio & Chronicle. */
export function setNodeBodyFetcher(fn: BatchBodyFetcher | null): void {
  registeredBodyFetcher = fn;
}

export function getNodeBodyFetcher(): BatchBodyFetcher | null {
  return registeredBodyFetcher;
}

const BODY_FIELD_RE = /^(?:body|body_md)$/i;
const BODY_EXPR_RE = /\bbody(?:_md)?\b/i;

/** Whether a Report Studio spec reads page bodies (Items showBody, body/body_md columns, or body filters/formulas). */
export function reportSpecNeedsBodies(spec: ReportDocSpec): boolean {
  for (const blk of spec.blocks) {
    if (blk.kind === "items" && (blk.showBody || BODY_EXPR_RE.test(blk.fields ?? ""))) {
      return true;
    }
    if (
      blk.kind === "table" &&
      blk.columns.some((c) => BODY_FIELD_RE.test((c.field ?? "").trim()) || BODY_EXPR_RE.test(c.formula ?? ""))
    ) {
      return true;
    }
    if (blk.kind === "calculations" && blk.rows.some((r) => BODY_EXPR_RE.test(r.expr ?? ""))) {
      return true;
    }
    if (blk.kind === "equation" && BODY_EXPR_RE.test(blk.evalExpr ?? "")) {
      return true;
    }
  }
  for (const src of spec.sources) {
    if (src.filterScript && BODY_EXPR_RE.test(src.filterScript)) return true;
    if (src.filterField && BODY_FIELD_RE.test(src.filterField.trim())) return true;
    if ((src.filterRules ?? []).some((r) => BODY_FIELD_RE.test((r.field ?? "").trim()))) return true;
  }
  return false;
}

/** Collects unique node IDs across a report's candidate sources whose `body_omitted` flag is set. */
export function collectReportOmittedBodyIds(
  spec: ReportDocSpec,
  container: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: PageBlock[],
  formsByModel?: Record<string, ModelForm>,
): number[] {
  if (!reportSpecNeedsBodies(spec)) return [];
  const ids = new Set<number>();
  for (const src of spec.sources) {
    const unfiltered = resolveReportSourceRows(
      {
        ...src,
        dateField: undefined,
        filterField: undefined,
        filterRules: undefined,
        filterScript: undefined,
      },
      container,
      allNodes,
      allBlocks,
      {},
      formsByModel,
    ).rows;
    for (const n of unfiltered) {
      if (n.body_omitted) ids.add(n.id);
    }
  }
  return Array.from(ids);
}

/** Returns a node list with hydrated bodies overlaid onto any matching `body_omitted` nodes. */
export function mergeHydratedNodeBodies(
  allNodes: readonly TrackrNode[],
  bodyById: ReadonlyMap<number, string>,
): TrackrNode[] {
  if (bodyById.size === 0) return allNodes as TrackrNode[];
  let changed = false;
  const out = allNodes.map((n) => {
    const body = bodyById.get(n.id);
    if (body === undefined) return n;
    if (!n.body_omitted && n.body_md === body) return n;
    changed = true;
    return { ...n, body_md: body, body_omitted: false };
  });
  return changed ? out : (allNodes as TrackrNode[]);
}

/** Hydrates any `body_omitted` source nodes needed by `spec` via a batched fetcher before evaluating or exporting. */
export async function hydrateReportNodes(
  spec: ReportDocSpec,
  container: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: PageBlock[],
  fetchBodies?: ((ids: readonly number[]) => Promise<Map<number, string>>) | null,
  formsByModel?: Record<string, ModelForm>,
): Promise<TrackrNode[]> {
  const omittedIds = collectReportOmittedBodyIds(spec, container, allNodes, allBlocks, formsByModel);
  if (omittedIds.length === 0) return allNodes;
  const loader =
    fetchBodies ??
    (registeredBodyFetcher && container.workspace_id > 0
      ? (ids: readonly number[]) => registeredBodyFetcher!(container.workspace_id, ids)
      : null);
  if (!loader) return allNodes;
  try {
    const bodyMap = await loader(omittedIds);
    return mergeHydratedNodeBodies(allNodes, bodyMap);
  } catch {
    return allNodes;
  }
}
