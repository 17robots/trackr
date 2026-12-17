// The Report Studio spec: the saved shape of a report document and its defaults.
import { monthStartIso, todayIso } from "../dates";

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

export interface ReportSourceFilterRule {
  id: string;
  field: string;
  op: ReportSourceFilterOp;
  value?: string;
  /** Optional report param key whose runtime value supplies the comparison target. */
  param?: string;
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
  filterRules?: ReportSourceFilterRule[];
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

/**
 * The spec of a report block whose settings hold no Studio document (none
 * should: the sweep at open converts older v1 reports): a header and a table
 * of the page's items by title.
 */
export function defaultReportSpec(): ReportDocSpec {
  return {
    version: 2,
    params: [],
    sources: [{ id: "src_items", name: "items" }],
    style: defaultDocStyle(),
    blocks: [
      { id: "b_header", kind: "header", title: "{{report}}", subtitle: "{{page}} · {{today}}", align: "left", showAccentBar: true },
      {
        id: "b_table",
        kind: "table",
        sourceId: "src_items",
        striped: true,
        columns: [{ id: "col_title", label: "Name", mode: "field", field: "title", format: "text", align: "left", summary: "none" }],
        emptyText: "No entries matched this report.",
      },
    ],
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

/**
 * Converts legacy dedicated `dateField`/`startDateParam`/`endDateParam` and
 * `filterField`/`filterParam`/`filterValue` properties on data sources into
 * standard `filterRules` so the editor only has one unified filter model.
 */
export function normalizeReportSpecFilters(spec: ReportDocSpec): ReportDocSpec {
  let changed = false;
  const sources = spec.sources.map((src) => {
    const df = src.dateField?.trim();
    const ff = src.filterField?.trim();
    if (!df && !ff) return src;
    changed = true;
    const migrated: ReportSourceFilterRule[] = [];
    if (df) {
      if (src.startDateParam?.trim()) {
        migrated.push({
          id: makeStudioId("rf"),
          field: df,
          op: "gte",
          param: src.startDateParam.trim(),
        });
      }
      if (src.endDateParam?.trim()) {
        migrated.push({
          id: makeStudioId("rf"),
          field: df,
          op: "lte",
          param: src.endDateParam.trim(),
        });
      }
    }
    if (ff) {
      const fp = src.filterParam?.trim();
      migrated.push({
        id: makeStudioId("rf"),
        field: ff,
        op: "is",
        param: fp || undefined,
        value: fp ? undefined : (src.filterValue ?? ""),
      });
    }
    const existing = Array.isArray(src.filterRules) ? src.filterRules : [];
    const nextRules = [...migrated, ...existing];
    const clean: ReportDataSource = { ...src };
    delete clean.dateField;
    delete clean.startDateParam;
    delete clean.endDateParam;
    delete clean.filterField;
    delete clean.filterParam;
    delete clean.filterValue;
    clean.filterRules = nextRules.length > 0 ? nextRules : undefined;
    return clean;
  });
  return changed ? { ...spec, sources } : spec;
}

/**
 * Updates parameter key references across data sources (filterRules and legacy
 * fields) when a parameter is renamed in Report Studio.
 */
export function renameSpecParamKey(
  spec: ReportDocSpec,
  oldKey: string,
  newKey: string,
): ReportDocSpec {
  if (!oldKey || oldKey === newKey) return spec;
  let changed = false;
  const sources = spec.sources.map((src) => {
    let srcChanged = false;
    const next: ReportDataSource = { ...src };
    if (next.startDateParam === oldKey) {
      next.startDateParam = newKey || undefined;
      srcChanged = true;
    }
    if (next.endDateParam === oldKey) {
      next.endDateParam = newKey || undefined;
      srcChanged = true;
    }
    if (next.filterParam === oldKey) {
      next.filterParam = newKey || undefined;
      srcChanged = true;
    }
    if (Array.isArray(next.filterRules) && next.filterRules.some((r) => r.param === oldKey)) {
      next.filterRules = next.filterRules.map((r) =>
        r.param === oldKey ? { ...r, param: newKey || undefined } : r,
      );
      srcChanged = true;
    }
    if (srcChanged) changed = true;
    return srcChanged ? next : src;
  });
  return changed ? { ...spec, sources } : spec;
}
