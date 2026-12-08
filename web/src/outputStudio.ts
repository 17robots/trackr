import {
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
import { compileFilterScript } from "./formulas";
import type { ContainerOutputDef, ContainerOutputKind, RenderedOutputDoc } from "./reports";
import { escHtml, renderMathHtml } from "./mathRender";
import { isoDayPrefix, monthStartIso, todayIso } from "./dates";

export type OutputParamType = "text" | "date" | "number" | "select";

export interface OutputParamDef {
  id: string;
  key: string;
  label: string;
  type: OutputParamType;
  defaultValue?: string;
  /** Optional: populate select options dynamically from a field on a data source */
  sourceId?: string;
  sourceField?: string;
  /** Optional static comma-separated choices */
  choices?: string;
}

export interface OutputDataSource {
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

export type OutputDocTheme = "invoice" | "clean" | "executive" | "minimal" | "mono";
export type OutputFontFamily = "sans" | "serif" | "mono";
export type OutputMargins = "compact" | "normal" | "wide";
export type OutputValueFormat = "text" | "number" | "currency" | "percent" | "date";

interface OutputDocStyle {
  pageSize: "letter" | "a4" | "legal";
  orientation: "portrait" | "landscape";
  margins: OutputMargins;
  theme: OutputDocTheme;
  fontFamily: OutputFontFamily;
  fontSize: number; // pt (9..13)
  accentColor: string;
  currencySymbol: string;
  showPageNumbers: boolean;
  headerText?: string;
  footerText?: string;
}

export type OutputTableAgg = "none" | "sum" | "avg" | "count" | "min" | "max";

export interface OutputTableColumn {
  id: string;
  label: string;
  mode: "field" | "formula";
  field?: string;
  formula?: string;
  format: OutputValueFormat;
  align: "left" | "center" | "right";
  summary: OutputTableAgg;
}

export interface OutputCalcRow {
  id: string;
  key: string; // variable name exposed to subsequent calculations & {{key}}
  label: string;
  expr: string;
  format: OutputValueFormat;
  emphasize?: boolean;
}

interface OutputMetaPair {
  label: string;
  value: string;
}

export type OutputDocBlock =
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
      leftPairs: OutputMetaPair[];
      rightHeading?: string;
      rightPairs: OutputMetaPair[];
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
      columns: OutputTableColumn[];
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
      rows: OutputCalcRow[];
    }
  | {
      id: string;
      kind: "equation";
      label?: string;
      math: string;
      evalExpr?: string;
      format?: OutputValueFormat;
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

export interface OutputDocSpec {
  version: 2;
  params: OutputParamDef[];
  sources: OutputDataSource[];
  style: OutputDocStyle;
  blocks: OutputDocBlock[];
}

export type OutputRuntimeParams = Record<string, string>;

export function makeStudioId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function defaultDocStyle(): OutputDocStyle {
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
    footerText: "Generated from {{container}} · {{today}}",
  };
}

export function resolveDefaultRuntimeParams(spec: OutputDocSpec): OutputRuntimeParams {
  const today = todayIso();
  const monthStart = monthStartIso();
  const out: OutputRuntimeParams = {};
  for (const p of spec.params) {
    let val = p.defaultValue ?? "";
    val = val
      .replace(/\{\{\s*today\s*\}\}/gi, today)
      .replace(/\{\{\s*month_start\s*\}\}/gi, monthStart);
    out[p.key] = val;
  }
  return out;
}

/* ---------------- Safe Expression & Calculation Engine ---------------- */

type ExprVal = number | string | boolean | null;

type TokKind = "num" | "str" | "id" | "op" | "lparen" | "rparen" | "comma" | "eof";
interface Tok {
  kind: TokKind;
  value: string;
}

function tokenizeExpr(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "(") {
      out.push({ kind: "lparen", value: "(" });
      i++;
      continue;
    }
    if (ch === ")") {
      out.push({ kind: "rparen", value: ")" });
      i++;
      continue;
    }
    if (ch === ",") {
      out.push({ kind: "comma", value: "," });
      i++;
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
      if (i < src.length) i++;
      out.push({ kind: "str", value: s });
      continue;
    }
    if (ch === "`") {
      i++;
      let s = "";
      while (i < src.length && src[i] !== "`") {
        s += src[i];
        i++;
      }
      if (i < src.length) i++;
      out.push({ kind: "id", value: s });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && i + 1 < src.length && /[0-9]/.test(src[i + 1]))) {
      const start = i;
      while (i < src.length && /[0-9.]/.test(src[i])) i++;
      out.push({ kind: "num", value: src.slice(start, i) });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < src.length && /[A-Za-z0-9_.]/.test(src[i])) i++;
      const word = src.slice(start, i);
      const low = word.toLowerCase();
      let look = i;
      while (look < src.length && /\s/.test(src[look])) look++;
      const isCall = src[look] === "(";
      if (!isCall && low === "and") out.push({ kind: "op", value: "&&" });
      else if (!isCall && low === "or") out.push({ kind: "op", value: "||" });
      else if (!isCall && low === "not") out.push({ kind: "op", value: "!" });
      else out.push({ kind: "id", value: word });
      continue;
    }
    const three = src.slice(i, i + 3);
    if (three === "===" || three === "!==") {
      out.push({ kind: "op", value: three.slice(0, 2) });
      i += 3;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "==" || two === "!=" || two === ">=" || two === "<=" || two === "&&" || two === "||") {
      out.push({ kind: "op", value: two });
      i += 2;
      continue;
    }
    if ("+-*/%><!^".includes(ch)) {
      out.push({ kind: "op", value: ch });
      i++;
      continue;
    }
    throw new Error(`Unexpected "${ch}"`);
  }
  out.push({ kind: "eof", value: "" });
  return out;
}

function toNum(v: ExprVal): number {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === null || v === "") return NaN;
  const cleaned = String(v).replace(/[$,€£¥,\s%]/g, "");
  return cleaned === "" ? NaN : Number(cleaned);
}

function truthy(v: ExprVal): boolean {
  return !(v === null || v === false || v === 0 || v === "");
}

interface OutputEvalEnv {
  vars: Record<string, ExprVal>;
  sourcesByName: Record<string, TrackrNode[]>;
  currencySymbol: string;
  rowNode?: TrackrNode;
}

function lookupNodeField(node: TrackrNode, name: string): ExprVal {
  const low = name.toLowerCase();
  if (low === "title") return node.title;
  if (low === "body" || low === "body_md" || low === "notes") return node.body_md;
  if (low === "kind") return node.kind;
  if (low === "id") return node.id;
  if (low === "updated_at") return node.updated_at;
  if (Object.prototype.hasOwnProperty.call(node.props, name)) {
    const v = node.props[name];
    return v === undefined ? null : v;
  }
  const norm = low.replace(/_/g, " ");
  for (const [k, v] of Object.entries(node.props)) {
    const kl = k.toLowerCase();
    if (kl === low || kl === norm) return v === undefined ? null : v;
  }
  return null;
}

function formatCurrencyVal(n: number, sym: string): string {
  if (!Number.isFinite(n)) return `${sym}0.00`;
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  return `${sign}${sym}${abs.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatOutputValue(
  raw: ExprVal,
  format: OutputValueFormat,
  currencySymbol = "$",
): string {
  if (raw === null || raw === undefined || raw === "") {
    return format === "currency" ? formatCurrencyVal(0, currencySymbol) : "";
  }
  if (format === "currency") {
    const n = toNum(raw);
    return Number.isFinite(n) ? formatCurrencyVal(n, currencySymbol) : String(raw);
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
  if (typeof raw === "number") {
    return Number.isInteger(raw) ? String(raw) : String(Math.round(raw * 100) / 100);
  }
  if (typeof raw === "boolean") return raw ? "Yes" : "No";
  return String(raw);
}

class OutputExprParser {
  private pos = 0;

  constructor(
    private tokens: Tok[],
    private env: OutputEvalEnv,
  ) {}

  private peek(): Tok {
    return this.tokens[this.pos] ?? { kind: "eof", value: "" };
  }

  private next(): Tok {
    const t = this.peek();
    if (this.pos < this.tokens.length) this.pos++;
    return t;
  }

  parse(): ExprVal {
    const v = this.parseOr();
    if (this.peek().kind !== "eof") {
      throw new Error(`Unexpected "${this.peek().value}"`);
    }
    return v;
  }

  private parseOr(): ExprVal {
    let left = this.parseAnd();
    while (this.peek().kind === "op" && this.peek().value === "||") {
      this.next();
      const right = this.parseAnd();
      left = truthy(left) ? left : right;
    }
    return left;
  }

  private parseAnd(): ExprVal {
    let left = this.parseEq();
    while (this.peek().kind === "op" && this.peek().value === "&&") {
      this.next();
      const right = this.parseEq();
      left = truthy(left) ? right : left;
    }
    return left;
  }

  private parseEq(): ExprVal {
    let left = this.parseCmp();
    while (this.peek().kind === "op" && (this.peek().value === "==" || this.peek().value === "!=")) {
      const op = this.next().value;
      const right = this.parseCmp();
      const eq =
        left === right ||
        (left !== null && right !== null && String(left).toLowerCase() === String(right).toLowerCase());
      left = op === "==" ? eq : !eq;
    }
    return left;
  }

  private parseCmp(): ExprVal {
    let left = this.parseAdd();
    while (
      this.peek().kind === "op" &&
      (this.peek().value === ">" ||
        this.peek().value === ">=" ||
        this.peek().value === "<" ||
        this.peek().value === "<=")
    ) {
      const op = this.next().value;
      const right = this.parseAdd();
      const ln = toNum(left);
      const rn = toNum(right);
      if (Number.isFinite(ln) && Number.isFinite(rn)) {
        if (op === ">") left = ln > rn;
        else if (op === ">=") left = ln >= rn;
        else if (op === "<") left = ln < rn;
        else left = ln <= rn;
      } else {
        const ls = String(left ?? "");
        const rs = String(right ?? "");
        if (op === ">") left = ls > rs;
        else if (op === ">=") left = ls >= rs;
        else if (op === "<") left = ls < rs;
        else left = ls <= rs;
      }
    }
    return left;
  }

  private parseAdd(): ExprVal {
    let left = this.parseMul();
    while (this.peek().kind === "op" && (this.peek().value === "+" || this.peek().value === "-")) {
      const op = this.next().value;
      const right = this.parseMul();
      if (op === "+") {
        const ln = toNum(left);
        const rn = toNum(right);
        if (typeof left === "string" && typeof right === "string" && (!Number.isFinite(ln) || !Number.isFinite(rn))) {
          left = left + right;
        } else {
          left = (Number.isFinite(ln) ? ln : 0) + (Number.isFinite(rn) ? rn : 0);
        }
      } else {
        const ln = toNum(left);
        const rn = toNum(right);
        left = (Number.isFinite(ln) ? ln : 0) - (Number.isFinite(rn) ? rn : 0);
      }
    }
    return left;
  }

  private parseMul(): ExprVal {
    let left = this.parsePow();
    while (
      this.peek().kind === "op" &&
      (this.peek().value === "*" || this.peek().value === "/" || this.peek().value === "%")
    ) {
      const op = this.next().value;
      const right = this.parsePow();
      const ln = toNum(left);
      const rn = toNum(right);
      if (!Number.isFinite(ln) || !Number.isFinite(rn)) {
        left = 0;
      } else if (op === "*") {
        left = ln * rn;
      } else if (op === "/") {
        left = rn === 0 ? 0 : ln / rn;
      } else {
        left = rn === 0 ? 0 : ln % rn;
      }
    }
    return left;
  }

  private parsePow(): ExprVal {
    let left = this.parseUnary();
    while (this.peek().kind === "op" && this.peek().value === "^") {
      this.next();
      const right = this.parseUnary();
      const ln = toNum(left);
      const rn = toNum(right);
      left = Number.isFinite(ln) && Number.isFinite(rn) ? Math.pow(ln, rn) : 0;
    }
    return left;
  }

  private parseUnary(): ExprVal {
    if (this.peek().kind === "op" && this.peek().value === "-") {
      this.next();
      const n = toNum(this.parseUnary());
      return Number.isFinite(n) ? -n : 0;
    }
    if (this.peek().kind === "op" && this.peek().value === "!") {
      this.next();
      return !truthy(this.parseUnary());
    }
    return this.parsePrimary();
  }

  private resolveVar(name: string): ExprVal {
    if (this.env.rowNode) {
      const rv = lookupNodeField(this.env.rowNode, name);
      if (rv !== null) return rv;
    }
    if (Object.prototype.hasOwnProperty.call(this.env.vars, name)) {
      return this.env.vars[name];
    }
    const low = name.toLowerCase();
    for (const [k, v] of Object.entries(this.env.vars)) {
      if (k.toLowerCase() === low) return v;
    }
    return null;
  }

  private lookupSource(name: string): TrackrNode[] {
    const key = name.trim().toLowerCase();
    for (const [k, rows] of Object.entries(this.env.sourcesByName)) {
      if (k.toLowerCase() === key) return rows;
    }
    // Fallback to first source if user writes sum("Hours") with 1 arg!
    const all = Object.values(this.env.sourcesByName);
    return all[0] ?? [];
  }

  private callFn(name: string, args: ExprVal[]): ExprVal {
    const fn = name.toLowerCase();
    if (fn === "prop" || fn === "field") {
      return this.resolveVar(String(args[0] ?? ""));
    }
    if (fn === "today") return todayIso();
    if (fn === "num" || fn === "number") {
      const n = toNum(args[0] ?? null);
      return Number.isFinite(n) ? n : 0;
    }
    if (fn === "if") return truthy(args[0] ?? null) ? (args[1] ?? null) : (args[2] ?? null);
    if (fn === "round") {
      const n = toNum(args[0] ?? 0);
      const d = args[1] !== undefined ? Math.max(0, Math.min(6, Math.trunc(toNum(args[1])))) : 0;
      const f = 10 ** d;
      return Number.isFinite(n) ? Math.round(n * f) / f : 0;
    }
    if (fn === "abs") {
      const n = toNum(args[0] ?? 0);
      return Number.isFinite(n) ? Math.abs(n) : 0;
    }
    if (fn === "sqrt") {
      const n = toNum(args[0] ?? 0);
      return Number.isFinite(n) && n >= 0 ? Math.sqrt(n) : 0;
    }
    if (fn === "currency") {
      return formatCurrencyVal(toNum(args[0] ?? 0), this.env.currencySymbol);
    }
    if (fn === "fixed") {
      const n = toNum(args[0] ?? 0);
      const d = args[1] !== undefined ? Math.max(0, Math.min(6, Math.trunc(toNum(args[1])))) : 2;
      return Number.isFinite(n) ? n.toFixed(d) : "0";
    }
    if (fn === "percent") {
      const n = toNum(args[0] ?? 0);
      return Number.isFinite(n) ? `${Math.round(n * 100) / 100}%` : "0%";
    }
    if (fn === "concat") return args.map((a) => (a === null ? "" : String(a))).join("");
    if (fn === "upper") return String(args[0] ?? "").toUpperCase();
    if (fn === "lower") return String(args[0] ?? "").toLowerCase();
    if (fn === "len") return String(args[0] ?? "").length;
    if (fn === "empty") return args[0] === null || args[0] === undefined || args[0] === "";
    if (fn === "filled") return !(args[0] === null || args[0] === undefined || args[0] === "");

    // Dataset aggregation functions:
    // sum("source", "Hours * Rate") OR sum("Hours * Rate") (uses first source)
    if (fn === "sum" || fn === "avg" || fn === "min" || fn === "max") {
      // Allow scalar min/max when called with numeric args (e.g. max(0, total))
      if ((fn === "min" || fn === "max") && args.length >= 2 && typeof args[0] === "number") {
        const nums = args.map(toNum).filter(Number.isFinite);
        return nums.length === 0 ? 0 : fn === "min" ? Math.min(...nums) : Math.max(...nums);
      }
      const hasSource = args.length >= 2;
      const rows = hasSource
        ? this.lookupSource(String(args[0] ?? ""))
        : Object.values(this.env.sourcesByName)[0] ?? [];
      const rowExpr = String((hasSource ? args[1] : args[0]) ?? "").trim();
      if (!rowExpr || rows.length === 0) return 0;
      const vals: number[] = [];
      for (const r of rows) {
        const res = evalOutputExpr(rowExpr, { ...this.env, rowNode: r });
        if (res.ok) {
          const n = toNum(res.value);
          if (Number.isFinite(n)) vals.push(n);
        }
      }
      if (vals.length === 0) return 0;
      if (fn === "sum") return vals.reduce((a, b) => a + b, 0);
      if (fn === "avg") return vals.reduce((a, b) => a + b, 0) / vals.length;
      if (fn === "min") return Math.min(...vals);
      return Math.max(...vals);
    }

    if (fn === "count") {
      if (args.length === 0) {
        return (Object.values(this.env.sourcesByName)[0] ?? []).length;
      }
      const rows = this.lookupSource(String(args[0] ?? ""));
      if (args.length === 1) return rows.length;
      const condExpr = String(args[1] ?? "").trim();
      if (!condExpr) return rows.length;
      let c = 0;
      for (const r of rows) {
        const res = evalOutputExpr(condExpr, { ...this.env, rowNode: r });
        if (res.ok && truthy(res.value)) c++;
      }
      return c;
    }

    if (fn === "first" || fn === "last") {
      const hasSource = args.length >= 2;
      const rows = hasSource
        ? this.lookupSource(String(args[0] ?? ""))
        : Object.values(this.env.sourcesByName)[0] ?? [];
      const fld = String((hasSource ? args[1] : args[0]) ?? "").trim();
      if (rows.length === 0) return "";
      const target = fn === "first" ? rows[0] : rows[rows.length - 1];
      return lookupNodeField(target, fld) ?? "";
    }

    throw new Error(`Unknown function "${name}"`);
  }

  private parsePrimary(): ExprVal {
    const t = this.peek();
    if (t.kind === "num") {
      this.next();
      return Number(t.value);
    }
    if (t.kind === "str") {
      this.next();
      return t.value;
    }
    if (t.kind === "lparen") {
      this.next();
      const v = this.parseOr();
      if (this.peek().kind === "rparen") this.next();
      return v;
    }
    if (t.kind === "id") {
      this.next();
      if (this.peek().kind === "lparen") {
        this.next();
        const args: ExprVal[] = [];
        if (this.peek().kind !== "rparen") {
          args.push(this.parseOr());
          while (this.peek().kind === "comma") {
            this.next();
            args.push(this.parseOr());
          }
        }
        if (this.peek().kind === "rparen") this.next();
        return this.callFn(t.value, args);
      }
      if (t.value === "true") return true;
      if (t.value === "false") return false;
      if (t.value === "null") return null;
      return this.resolveVar(t.value);
    }
    throw new Error(`Unexpected "${t.value || "end"}"`);
  }
}

export function evalOutputExpr(
  expr: string,
  env: OutputEvalEnv,
): { ok: true; value: ExprVal } | { ok: false; error: string } {
  const trimmed = expr.trim();
  if (!trimmed) return { ok: true, value: "" };
  try {
    const tokens = tokenizeExpr(trimmed);
    const parser = new OutputExprParser(tokens, env);
    return { ok: true, value: parser.parse() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

function interpolateTemplateExprs(text: string, env: OutputEvalEnv): string {
  if (!text || !text.includes("{{")) return text;
  return text.replace(/\{\{([^}]+)\}\}/g, (_, inner: string) => {
    const res = evalOutputExpr(inner.trim(), env);
    if (!res.ok) return `[ERR: ${res.error}]`;
    if (res.value === null || res.value === undefined) return "";
    if (typeof res.value === "number") {
      return Number.isInteger(res.value)
        ? String(res.value)
        : String(Math.round(res.value * 100) / 100);
    }
    return String(res.value);
  });
}


/* ---------------- Dynamic Data Source Resolution ---------------- */

function resolveOutputSourceRows(
  src: OutputDataSource,
  container: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: ContainerBlock[],
  params: OutputRuntimeParams,
): TrackrNode[] {
  let rows: TrackrNode[] = [];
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
    rows = resolveCollectionNodes(colBlk, allNodes, allBlocks);
  } else {
    rows = allNodes.filter(
      (n) =>
        n.parent_id === container.id &&
        n.kind !== "container" &&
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
        const day = isoDayPrefix(lookupNodeField(n, df));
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
        const actual = String(lookupNodeField(n, ff) ?? "").trim().toLowerCase();
        return actual === expected;
      });
    }
  }

  // 3. Scriptable Filter (supports parameter interpolation {{param}} + full formulas.ts filter syntax!)
  if (src.filterScript?.trim()) {
    const interpolatedScript = src.filterScript.replace(/\{\{([^}]+)\}\}/g, (_, k: string) => {
      const val = params[k.trim()] ?? "";
      return JSON.stringify(val);
    });
    const compiled = compileFilterScript(interpolatedScript);
    if (compiled.ok && !compiled.empty) {
      rows = rows.filter((n) => compiled.test(n, { allNodes }));
    }
  }

  // 4. Sort
  if (src.sortField?.trim()) {
    const sf = src.sortField.trim();
    const mult = src.sortDir === "desc" ? -1 : 1;
    rows = [...rows].sort((a, b) => {
      const av = String(lookupNodeField(a, sf) ?? "").trim();
      const bv = String(lookupNodeField(b, sf) ?? "").trim();
      if (av === bv) return a.id - b.id;
      if (av === "") return 1;
      if (bv === "") return -1;
      const an = toNum(av);
      const bn = toNum(bv);
      if (Number.isFinite(an) && Number.isFinite(bn)) return (an - bn) * mult;
      return av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" }) * mult;
    });
  }

  return rows;
}

export function discoverSourceFields(
  src: OutputDataSource,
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

  const unfiltered = resolveOutputSourceRows(
    { ...src, dateField: undefined, filterField: undefined, filterScript: undefined },
    container,
    allNodes,
    allBlocks,
    {},
  );
  for (const n of unfiltered) {
    for (const k of Object.keys(n.props ?? {})) add(k);
  }
  add("updated_at");
  return fields;
}

export function distinctValuesForSourceField(
  src: OutputDataSource | undefined,
  field: string,
  container: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: ContainerBlock[],
): string[] {
  if (!src || !field.trim()) return [];
  const unfiltered = resolveOutputSourceRows(
    { ...src, dateField: undefined, filterField: undefined, filterScript: undefined },
    container,
    allNodes,
    allBlocks,
    {},
  );
  const vals = new Set<string>();
  for (const n of unfiltered) {
    const v = String(lookupNodeField(n, field) ?? "").trim();
    if (v) vals.add(v);
  }
  return Array.from(vals).sort((a, b) => a.localeCompare(b));
}

/* ---------------- Inline Markdown Renderer (for Text Blocks) ---------------- */

function renderMarkdownBlockHtml(md: string): string {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inUl = false;
  const closeUl = () => {
    if (inUl) {
      out.push("</ul>");
      inUl = false;
    }
  };
  const inline = (raw: string) => {
    let s = escHtml(raw);
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    s = s.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t: string, a?: string) => a || t);
    return s;
  };
  for (const line of lines) {
    const t = line.trim();
    if (!t) {
      closeUl();
      continue;
    }
    const h = t.match(/^(#{1,3})\s+(.+)$/);
    if (h) {
      closeUl();
      const lvl = Math.min(h[1].length + 1, 4);
      out.push(`<h${lvl}>${inline(h[2])}</h${lvl}>`);
      continue;
    }
    const li = t.match(/^[-*]\s+(.+)$/);
    if (li) {
      if (!inUl) {
        out.push("<ul>");
        inUl = true;
      }
      out.push(`<li>${inline(li[1])}</li>`);
      continue;
    }
    closeUl();
    out.push(`<p>${inline(t)}</p>`);
  }
  closeUl();
  return out.join("\n");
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
  env: OutputEvalEnv;
  sourcesById: Record<string, TrackrNode[]>;
  calcResults: Record<string, { value: ExprVal; formatted: string; error?: string }>;
  totalRows: number;
}

export function evaluateStudioSpec(
  spec: OutputDocSpec,
  outputName: string,
  container: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: ContainerBlock[],
  runtimeParams?: OutputRuntimeParams,
): EvaluatedStudioContext {
  const mergedParams: OutputRuntimeParams = {
    ...resolveDefaultRuntimeParams(spec),
    ...(runtimeParams ?? {}),
  };
  const sourcesById: Record<string, TrackrNode[]> = {};
  const sourcesByName: Record<string, TrackrNode[]> = {};
  // Items the report covers: each counted once, even when two sources share it.
  const covered = new Set<number>();

  for (const src of spec.sources) {
    const rows = resolveOutputSourceRows(src, container, allNodes, allBlocks, mergedParams);
    sourcesById[src.id] = rows;
    sourcesByName[src.name || src.id] = rows;
    for (const n of rows) covered.add(n.id);
  }
  const totalRows = covered.size;

  const vars: Record<string, ExprVal> = {
    today: todayIso(),
    month_start: monthStartIso(),
    container: container.title,
    output: outputName,
    count: totalRows,
  };
  for (const [k, v] of Object.entries(mergedParams)) {
    const num = Number(v);
    vars[k] = v.trim() !== "" && !Number.isNaN(num) && !/^\d{4}-\d{2}-\d{2}/.test(v) ? num : v;
  }

  const env: OutputEvalEnv = {
    vars,
    sourcesByName,
    currencySymbol: spec.style.currencySymbol || "$",
  };

  // Pre-evaluate all calculation blocks in order so chained variables are available across the whole doc!
  const calcResults: Record<string, { value: ExprVal; formatted: string; error?: string }> = {};
  for (const blk of spec.blocks) {
    if (blk.kind !== "calculations") continue;
    for (const row of blk.rows) {
      const res = evalOutputExpr(row.expr, env);
      if (res.ok) {
        const formatted = formatOutputValue(res.value, row.format, env.currencySymbol);
        calcResults[row.id] = { value: res.value, formatted };
        if (row.key.trim()) {
          env.vars[row.key.trim()] = res.value;
        }
      } else {
        calcResults[row.id] = { value: null, formatted: `ERR: ${res.error}`, error: res.error };
      }
    }
  }

  return { env, sourcesById, calcResults, totalRows };
}

function evalTableBlockData(
  blk: Extract<OutputDocBlock, { kind: "table" }>,
  ctx: EvaluatedStudioContext,
): {
  headers: string[];
  rows: { cells: string[]; rawVals: ExprVal[] }[];
  summaries: string[];
  hasSummary: boolean;
} {
  const sourceRows = ctx.sourcesById[blk.sourceId] ?? Object.values(ctx.sourcesById)[0] ?? [];
  const sym = ctx.env.currencySymbol;
  const headers = blk.columns.map((c) => c.label || c.field || "Column");
  const rows: { cells: string[]; rawVals: ExprVal[] }[] = [];

  for (const n of sourceRows) {
    const rawVals: ExprVal[] = [];
    const cells: string[] = [];
    for (const col of blk.columns) {
      let val: ExprVal = null;
      if (col.mode === "formula") {
        const res = evalOutputExpr(col.formula ?? "", { ...ctx.env, rowNode: n });
        val = res.ok ? res.value : `ERR`;
      } else {
        val = lookupNodeField(n, col.field ?? "title");
      }
      rawVals.push(val);
      cells.push(formatOutputValue(val, col.format, sym));
    }
    rows.push({ cells, rawVals });
  }

  const hasSummary = blk.columns.some((c) => c.summary && c.summary !== "none");
  const summaries = blk.columns.map((col, ci) => {
    if (!col.summary || col.summary === "none") return "";
    if (col.summary === "count") return `${rows.length}`;
    const nums = rows.map((r) => toNum(r.rawVals[ci])).filter(Number.isFinite);
    if (nums.length === 0) return "";
    let agg = 0;
    if (col.summary === "sum") agg = nums.reduce((a, b) => a + b, 0);
    else if (col.summary === "avg") agg = nums.reduce((a, b) => a + b, 0) / nums.length;
    else if (col.summary === "min") agg = Math.min(...nums);
    else if (col.summary === "max") agg = Math.max(...nums);
    const fmt = col.format === "text" || col.format === "date" ? "number" : col.format;
    return formatOutputValue(agg, fmt, sym);
  });

  return { headers, rows, summaries, hasSummary };
}

interface ItemsBlockRow {
  title: string;
  fields: { label: string; value: string }[];
  body: string;
}

function evalItemsBlockData(blk: Extract<OutputDocBlock, { kind: "items" }>, ctx: EvaluatedStudioContext): ItemsBlockRow[] {
  const sourceRows = ctx.sourcesById[blk.sourceId] ?? Object.values(ctx.sourcesById)[0] ?? [];
  const chosen = blk.fields
    .split(",")
    .map((f) => f.trim())
    .filter(Boolean);
  return sourceRows.map((n) => {
    const keys = chosen.includes("*") ? Object.keys(n.props).filter((k) => !isInternalPropKey(k)) : chosen;
    const fields: { label: string; value: string }[] = [];
    for (const k of keys) {
      const v = lookupNodeField(n, k);
      if (v === null || v === "") continue;
      fields.push({ label: k, value: typeof v === "boolean" ? (v ? "Yes" : "No") : String(v) });
    }
    return { title: n.title, fields, body: blk.showBody ? stripEmbedLines(n.body_md).trim() : "" };
  });
}

/** Page bodies can hold `:::trackr-embed N:::` placeholder lines; they mean nothing outside Trackr. */
function stripEmbedLines(md: string): string {
  return md.replace(/^:::trackr-embed[^\n]*:::[ \t]*$\n?/gm, "");
}

export function renderStudioDocument(
  out: ContainerOutputDef,
  spec: OutputDocSpec,
  container: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: ContainerBlock[],
  runtimeParams?: OutputRuntimeParams,
): RenderedOutputDoc {
  const ctx = evaluateStudioSpec(spec, out.name, container, allNodes, allBlocks, runtimeParams);
  const { env } = ctx;
  const baseSlug = slugifyName(out.name, slugifyName(container.title, "output"));

  // JSON export of the dynamic studio output
  if (out.kind === "json") {
    const tables = spec.blocks
      .filter((b): b is Extract<OutputDocBlock, { kind: "table" }> => b.kind === "table")
      .map((b) => {
        const td = evalTableBlockData(b, ctx);
        return {
          heading: b.heading || "Table",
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
      .filter((b): b is Extract<OutputDocBlock, { kind: "items" }> => b.kind === "items")
      .map((b) => ({
        heading: b.heading || "Items",
        items: evalItemsBlockData(b, ctx).map((r) => ({
          title: r.title,
          fields: Object.fromEntries(r.fields.map((f) => [f.label, f.value])),
          ...(b.showBody ? { body: r.body } : {}),
        })),
      }));
    const calculations = Object.fromEntries(
      spec.blocks
        .filter((b): b is Extract<OutputDocBlock, { kind: "calculations" }> => b.kind === "calculations")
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
          output: out.name,
          container: container.title,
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
      (b): b is Extract<OutputDocBlock, { kind: "table" }> => b.kind === "table",
    );
    const esc = (v: string) =>
      v.includes(",") || v.includes('"') || v.includes("\n")
        ? `"${v.replace(/"/g, '""')}"`
        : v;
    if (firstTable) {
      const td = evalTableBlockData(firstTable, ctx);
      const lines = [td.headers.map(esc).join(",")];
      for (const r of td.rows) lines.push(r.cells.map(esc).join(","));
      if (td.hasSummary) lines.push(td.summaries.map(esc).join(","));
      return {
        content: lines.join("\n"),
        mime: "text/csv;charset=utf-8",
        ext: "csv",
        filename: `${baseSlug}.csv`,
        itemCount: td.rows.length,
      };
    }
    const firstItems = spec.blocks.find((b): b is Extract<OutputDocBlock, { kind: "items" }> => b.kind === "items");
    if (firstItems) {
      const rows = evalItemsBlockData(firstItems, ctx);
      const cols: string[] = [];
      for (const r of rows) for (const f of r.fields) if (!cols.includes(f.label)) cols.push(f.label);
      const head = ["title", ...cols, ...(firstItems.showBody ? ["body"] : [])];
      const lines = [head.map(esc).join(",")];
      for (const r of rows) {
        const byLabel = Object.fromEntries(r.fields.map((f) => [f.label, f.value]));
        lines.push([r.title, ...cols.map((c) => byLabel[c] ?? ""), ...(firstItems.showBody ? [r.body] : [])].map(esc).join(","));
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
                const r = evalOutputExpr(blk.evalExpr, env);
                return r.ok
                  ? ` = ${formatOutputValue(r.value, blk.format ?? "number", env.currencySymbol)}`
                  : "";
              })()
            : "";
        parts.push(`> **${blk.label || "Formula"}:** \`${blk.math}${evalTxt}\``, "");
      } else if (blk.kind === "divider") {
        parts.push("---", "");
      } else if (blk.kind === "items") {
        if (blk.heading) parts.push(`## ${interpolateTemplateExprs(blk.heading, env)}`, "");
        const rows = evalItemsBlockData(blk, ctx);
        if (rows.length === 0) parts.push(`_${blk.emptyText || "No matching items."}_`, "");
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
      const title = escHtml(interpolateTemplateExprs(blk.title, env));
      const subtitle = blk.subtitle ? escHtml(interpolateTemplateExprs(blk.subtitle, env)) : "";
      const rightTitle = blk.rightTitle ? escHtml(interpolateTemplateExprs(blk.rightTitle, env)) : "";
      const rightLines = (blk.rightLines ?? "")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => `<div>${escHtml(interpolateTemplateExprs(l, env))}</div>`)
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
      const renderSide = (heading: string | undefined, pairs: OutputMetaPair[]) => {
        if (!heading && pairs.length === 0) return "";
        const rows = pairs
          .filter((p) => p.label.trim() || p.value.trim())
          .map(
            (p) =>
              `<div class="meta-row"><span class="meta-label">${escHtml(p.label)}</span><span class="meta-val">${escHtml(interpolateTemplateExprs(p.value, env))}</span></div>`,
          )
          .join("");
        return `<div class="meta-col">${heading ? `<div class="meta-heading">${escHtml(heading)}</div>` : ""}${rows}</div>`;
      };
      blocksHtml.push(`
        <section class="doc-meta-grid">
          ${renderSide(blk.leftHeading, blk.leftPairs)}
          ${renderSide(blk.rightHeading, blk.rightPairs)}
        </section>
      `);
    } else if (blk.kind === "text") {
      const heading = blk.heading
        ? `<h2 class="section-heading">${escHtml(interpolateTemplateExprs(blk.heading, env))}</h2>`
        : "";
      const body = renderMarkdownBlockHtml(interpolateTemplateExprs(blk.markdown, env));
      blocksHtml.push(`<section class="doc-text-block">${heading}<div class="prose">${body}</div></section>`);
    } else if (blk.kind === "table") {
      const td = evalTableBlockData(blk, ctx);
      const heading = blk.heading
        ? `<h2 class="section-heading">${escHtml(interpolateTemplateExprs(blk.heading, env))}</h2>`
        : "";
      if (td.rows.length === 0) {
        blocksHtml.push(
          `<section class="doc-table-block">${heading}<div class="empty-table">${escHtml(blk.emptyText || "No matching items for the selected filters.")}</div></section>`,
        );
      } else {
        const ths = blk.columns
          .map(
            (c, i) => `<th style="text-align:${c.align}">${escHtml(td.headers[i])}</th>`,
          )
          .join("");
        const trs = td.rows
          .map(
            (r) =>
              `<tr>${r.cells
                .map(
                  (cell, ci) =>
                    `<td style="text-align:${blk.columns[ci].align}">${escHtml(cell || "—")}</td>`,
                )
                .join("")}</tr>`,
          )
          .join("\n");
        const tfoot = td.hasSummary
          ? `<tfoot><tr>${td.summaries
              .map(
                (s, ci) =>
                  `<td style="text-align:${blk.columns[ci].align}">${escHtml(s)}</td>`,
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
        ? `<h2 class="section-heading">${escHtml(interpolateTemplateExprs(blk.heading, env))}</h2>`
        : "";
      if (blk.layout === "kpis") {
        const cards = blk.rows
          .map((r) => {
            const res = ctx.calcResults[r.id];
            return `<div class="kpi-card${r.emphasize ? " emph" : ""}">
              <div class="kpi-label">${escHtml(r.label)}</div>
              <div class="kpi-val${res?.error ? " err" : ""}">${escHtml(res?.formatted ?? "0")}</div>
            </div>`;
          })
          .join("");
        blocksHtml.push(`<section class="doc-calc-block">${heading}<div class="kpi-grid">${cards}</div></section>`);
      } else {
        const rows = blk.rows
          .map((r) => {
            const res = ctx.calcResults[r.id];
            return `<div class="totals-row${r.emphasize ? " emph" : ""}">
              <span class="totals-label">${escHtml(r.label)}</span>
              <span class="totals-val${res?.error ? " err" : ""}">${escHtml(res?.formatted ?? "0")}</span>
            </div>`;
          })
          .join("");
        blocksHtml.push(`<section class="doc-calc-block">${heading}<div class="totals-box">${rows}</div></section>`);
      }
    } else if (blk.kind === "equation") {
      let evalSpan = "";
      if (blk.showEvaluated && blk.evalExpr?.trim()) {
        const r = evalOutputExpr(blk.evalExpr, env);
        const formatted = r.ok
          ? formatOutputValue(r.value, blk.format ?? "number", env.currencySymbol)
          : `ERR: ${r.error}`;
        evalSpan = `<span class="eq-equals">=</span><span class="eq-result${r.ok ? "" : " err"}">${escHtml(formatted)}</span>`;
      }
      blocksHtml.push(`
        <section class="doc-eq-block">
          ${blk.label ? `<div class="eq-label">${escHtml(interpolateTemplateExprs(blk.label, env))}</div>` : ""}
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
        ? `<h2 class="section-heading">${escHtml(interpolateTemplateExprs(blk.heading, env))}</h2>`
        : "";
      const rows = evalItemsBlockData(blk, ctx);
      const body =
        rows.length === 0
          ? `<div class="empty-table">${escHtml(blk.emptyText || "No matching items.")}</div>`
          : rows
              .map((r) => {
                const fields = r.fields.length
                  ? `<div class="item-fields">${r.fields.map((f) => `<span><b>${escHtml(f.label)}</b> ${escHtml(f.value)}</span>`).join("")}</div>`
                  : "";
                const bodyHtml = r.body ? `<div class="prose">${renderMarkdownBlockHtml(r.body)}</div>` : "";
                return `<article class="item-entry"><h3>${escHtml(r.title)}</h3>${fields}${bodyHtml}</article>`;
              })
              .join("\n");
      blocksHtml.push(`<section class="doc-items-block layout-${blk.layout}">${heading}<div class="item-list">${body}</div></section>`);
    }
  }

  const runningHeader = st.headerText?.trim()
    ? `<div class="running-header">${escHtml(interpolateTemplateExprs(st.headerText.trim(), env))}</div>`
    : "";
  const runningFooter = st.footerText?.trim()
    ? `<footer class="running-footer"><span>${escHtml(interpolateTemplateExprs(st.footerText.trim(), env))}</span></footer>`
    : "";
  // Printed pages get "Page N of M" in the bottom margin (CSS page-margin boxes).
  const pageNumbersCss = st.showPageNumbers
    ? `@bottom-right { content: "Page " counter(page) " of " counter(pages); font-family: ${fontCss}; font-size: 8pt; color: #6b7280; }`
    : "";

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escHtml(out.name || container.title)}</title>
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
export function docSpecFromLegacy(out: ContainerOutputDef, container: TrackrNode, allNodes: TrackrNode[]): OutputDocSpec {
  const tag = out.sourceCollectionTag?.trim() ?? "";
  const src: OutputDataSource = { id: "src_items", name: "items", collectionTag: tag || undefined };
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
  const blocks: OutputDocBlock[] = [
    { id: "b_header", kind: "header", title: "{{output}}", subtitle: "{{container}} · {{count}} entries · {{today}}", align: "left", showAccentBar: true },
  ];
  if (out.headerText?.trim()) blocks.push({ id: "b_intro", kind: "text", markdown: out.headerText.trim() });
  const layout = out.layout ?? "table";
  if (layout === "table") {
    // v1 tables showed every property the items had; a Studio table lists its columns.
    let keys = chosen;
    if (keys.length === 0) {
      const seen = new Set<string>();
      for (const n of allNodes) {
        if (n.parent_id !== container.id || n.kind === "container") continue;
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
        ...keys.map((k, i): OutputTableColumn => ({ id: `col_${i}`, label: k, mode: "field", field: k, format: "text", align: "left", summary: "none" })),
      ],
      emptyText: "No entries matched this output definition.",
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
      emptyText: "No entries matched this output definition.",
    });
  }
  const style = defaultDocStyle();
  style.theme = "clean";
  style.pageSize = out.pageSize === "a4" ? "a4" : "letter";
  style.footerText = out.footerText?.trim() || "Generated from {{container}} · {{today}}";
  return { version: 2, params: [], sources: [src], style, blocks };
}

/** The spec a report renders and edits with: its own, or the converted v1 settings. */
export function specForOutput(out: ContainerOutputDef, container: TrackrNode, allNodes: TrackrNode[]): OutputDocSpec {
  return out.docSpec?.version === 2 ? out.docSpec : docSpecFromLegacy(out, container, allNodes);
}

export const REPORT_FORMATS: ContainerOutputKind[] = ["pdf", "html", "markdown", "csv", "json"];

/* ---------------- 1-Click Starter Blueprints ---------------- */

export type OutputBlueprintId = "invoice" | "report" | "timesheet" | "blank";

function pickMatchingField(fields: string[], patterns: RegExp[]): string | undefined {
  for (const pat of patterns) {
    const found = fields.find((f) => pat.test(f));
    if (found) return found;
  }
  return undefined;
}

export function buildOutputBlueprint(
  blueprint: OutputBlueprintId,
  container: TrackrNode,
  allBlocks: ContainerBlock[],
  allNodes: TrackrNode[],
  formsByModel?: Record<string, ModelForm>,
): { name: string; spec: OutputDocSpec } {
  const firstCol = allBlocks.find(
    (b) => b.container_id === container.id && b.kind === "collection",
  );
  const firstTag = firstCol ? (parseFlatDcf(firstCol.config_dcf).collection_tag || "").trim() : "";
  const srcId = makeStudioId("src");
  const baseSrc: OutputDataSource = {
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
    const src: OutputDataSource = {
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

    const cols: OutputTableColumn[] = [];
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
    const src: OutputDataSource = {
      ...baseSrc,
      dateField: dateFld,
      startDateParam: "start_date",
      endDateParam: "end_date",
      sortField: dateFld || "title",
      sortDir: "asc",
    };
    const cols: OutputTableColumn[] = [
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
            title: "{{container}} · Work Log",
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
    const cols: OutputTableColumn[] = [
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
        .map((f): OutputTableColumn => ({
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
                      format: (metricFld === rateFld ? "currency" : "number") as OutputValueFormat,
                    },
                    {
                      id: makeStudioId("c"),
                      key: "metric_avg",
                      label: `Average (${metricFld})`,
                      expr: `avg("work", ${JSON.stringify(metricFld)})`,
                      format: (metricFld === rateFld ? "currency" : "number") as OutputValueFormat,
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
          title: "{{output}}",
          subtitle: "{{container}} · {{today}}",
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
              .map((f): OutputTableColumn => ({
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
