// Safe expression evaluator, column summaries, and highlight rule evaluation for Trackr Mobile.
// Ported from web/src/formulas.ts and web/src/collection/highlightRules.ts.

import { matchesSavedFilters, parseDateExpr, systemClock } from "./filterEval";
import {
  parseCheckboxValue,
  todayIso,
  type BaseFilterOp,
  type PropValue,
  type TrackrNode,
} from "./types";

export type FormulaVal = number | string | boolean | null;

export type ColumnSummaryAgg =
  | "none"
  | "count"
  | "filled"
  | "empty"
  | "pct_filled"
  | "unique"
  | "sum"
  | "avg"
  | "min"
  | "max"
  | "checked"
  | "pct_checked";

export type ViewHighlightColor = "red" | "amber" | "green" | "blue" | "purple" | "gray";

export interface ViewHighlightRule {
  id: string;
  field: string;
  op: BaseFilterOp;
  value: string;
  color: ViewHighlightColor;
}

export interface FormulaContext {
  allNodes?: readonly TrackrNode[];
  currentUsername?: string;
  currencySymbol?: string;
}

export const HIGHLIGHT_COLOR_META: Record<
  ViewHighlightColor,
  { label: string; dot: string; darkBg: string; darkBorder: string; lightBg: string; lightBorder: string }
> = {
  red: {
    label: "Red",
    dot: "#e06c75",
    darkBg: "rgba(224, 108, 117, 0.14)",
    darkBorder: "rgba(224, 108, 117, 0.36)",
    lightBg: "rgba(220, 38, 38, 0.08)",
    lightBorder: "rgba(220, 38, 38, 0.28)",
  },
  amber: {
    label: "Amber",
    dot: "#e5b567",
    darkBg: "rgba(229, 181, 103, 0.14)",
    darkBorder: "rgba(229, 181, 103, 0.36)",
    lightBg: "rgba(217, 119, 6, 0.09)",
    lightBorder: "rgba(217, 119, 6, 0.28)",
  },
  green: {
    label: "Green",
    dot: "#7ec699",
    darkBg: "rgba(126, 198, 153, 0.14)",
    darkBorder: "rgba(126, 198, 153, 0.36)",
    lightBg: "rgba(5, 150, 105, 0.09)",
    lightBorder: "rgba(5, 150, 105, 0.28)",
  },
  blue: {
    label: "Blue",
    dot: "#6ca6f5",
    darkBg: "rgba(108, 166, 245, 0.14)",
    darkBorder: "rgba(108, 166, 245, 0.36)",
    lightBg: "rgba(37, 99, 235, 0.08)",
    lightBorder: "rgba(37, 99, 235, 0.26)",
  },
  purple: {
    label: "Purple",
    dot: "#b78bfa",
    darkBg: "rgba(183, 139, 250, 0.14)",
    darkBorder: "rgba(183, 139, 250, 0.36)",
    lightBg: "rgba(124, 58, 237, 0.08)",
    lightBorder: "rgba(124, 58, 237, 0.26)",
  },
  gray: {
    label: "Gray",
    dot: "#8c93a0",
    darkBg: "rgba(140, 147, 160, 0.14)",
    darkBorder: "rgba(140, 147, 160, 0.32)",
    lightBg: "rgba(100, 116, 139, 0.09)",
    lightBorder: "rgba(100, 116, 139, 0.26)",
  },
};

/* ---------------- Tokenizer ---------------- */

type TokenKind = "num" | "str" | "id" | "op" | "lparen" | "rparen" | "comma" | "eof";

interface Token {
  kind: TokenKind;
  value: string;
}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen", value: "(" });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen", value: ")" });
      i++;
      continue;
    }
    if (ch === ",") {
      tokens.push({ kind: "comma", value: "," });
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let out = "";
      while (i < src.length && src[i] !== quote) {
        if (src[i] === "\\" && i + 1 < src.length) {
          i++;
          const esc = src[i];
          if (esc === "n") out += "\n";
          else if (esc === "t") out += "\t";
          else out += esc;
        } else {
          out += src[i];
        }
        i++;
      }
      if (i < src.length) i++;
      tokens.push({ kind: "str", value: out });
      continue;
    }
    if (ch === "`") {
      i++;
      let out = "";
      while (i < src.length && src[i] !== "`") {
        out += src[i];
        i++;
      }
      if (i < src.length) i++;
      tokens.push({ kind: "id", value: out.trim() });
      continue;
    }
    if (ch === "[") {
      i++;
      let out = "";
      while (i < src.length && src[i] !== "]") {
        out += src[i];
        i++;
      }
      if (i < src.length) i++;
      tokens.push({ kind: "id", value: out.trim() });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && i + 1 < src.length && /[0-9]/.test(src[i + 1]))) {
      const start = i;
      while (i < src.length && /[0-9.]/.test(src[i])) i++;
      tokens.push({ kind: "num", value: src.slice(start, i) });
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
      if (!isCall && low === "and") {
        tokens.push({ kind: "op", value: "&&" });
      } else if (!isCall && low === "or") {
        tokens.push({ kind: "op", value: "||" });
      } else if (low === "not") {
        tokens.push({ kind: "op", value: "!" });
      } else {
        tokens.push({ kind: "id", value: word });
      }
      continue;
    }
    const three = src.slice(i, i + 3);
    if (three === "===" || three === "!==") {
      tokens.push({ kind: "op", value: three.slice(0, 2) });
      i += 3;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "==" || two === "!=" || two === ">=" || two === "<=" || two === "&&" || two === "||") {
      tokens.push({ kind: "op", value: two });
      i += 2;
      continue;
    }
    if ("+-*/%^><!".includes(ch)) {
      tokens.push({ kind: "op", value: ch });
      i++;
      continue;
    }
    throw new Error(`Unexpected character "${ch}"`);
  }
  tokens.push({ kind: "eof", value: "" });
  return tokens;
}

/* ---------------- Value Helpers ---------------- */

const DECIMAL_RE = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

export function toFormulaNumber(v: FormulaVal | undefined): number {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === null || v === undefined) return NaN;
  const s = v
    .trim()
    .replace(/^([-+]?)\s*[$€£¥]\s*/, "$1")
    .replace(/\s*%$/, "")
    .replace(/(\d),(?=\d{3}(\D|$))/g, "$1");
  return DECIMAL_RE.test(s) ? Number(s) : NaN;
}

function isBlank(v: FormulaVal | undefined): boolean {
  return v === null || v === undefined || v === "";
}

function isTruthy(v: FormulaVal): boolean {
  return !(v === null || v === false || v === 0 || v === "");
}

function cleanFloat(n: number): number {
  if (!Number.isFinite(n)) return n;
  const rounded = Math.round(n * 1e10) / 1e10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function formatFormulaNumber(n: number): string {
  if (!Number.isFinite(n)) return "";
  if (Number.isInteger(n)) return String(n);
  return String(Math.round(n * 100) / 100);
}

export function formatFormulaCurrency(n: number, sym = "$"): string {
  if (!Number.isFinite(n)) return `${sym}0.00`;
  const sign = n < 0 ? "-" : "";
  return `${sign}${sym}${Math.abs(n).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function textOf(v: FormulaVal): string {
  if (v === null) return "";
  if (typeof v === "number") return formatFormulaNumber(v);
  return String(v);
}

function splitDateRangeRaw(raw: FormulaVal): [string, string] | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  const m = s.match(
    /^(\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?)\s*(?:\.\.|->|to)\s*(\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?)$/i,
  );
  if (!m) return null;
  return [m[1].trim(), m[2].trim()];
}

function parseIsoDayMs(raw: FormulaVal): number | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const s = String(raw).trim();
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const dt = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(dt) ? dt : null;
}

function parseDateComparable(raw: FormulaVal): { ms: number; dayMs: number; dateOnly: boolean } | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;
  if (/^(today|now)(?:$|\s|[+-])/i.test(s)) {
    const clk = systemClock();
    const m = parseDateExpr(s, clk);
    if (m) {
      const dayMs = m.day * 86400000;
      const ms = m.dateOnly ? dayMs : (m.at + clk.offset(m.at)) * 1000;
      return { ms, dayMs, dateOnly: m.dateOnly };
    }
  }
  const dtMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?/);
  if (!dtMatch) return null;
  const y = Number(dtMatch[1]);
  const mo = Number(dtMatch[2]) - 1;
  const d = Number(dtMatch[3]);
  const dateOnly = dtMatch[4] === undefined;
  const hh = dateOnly ? 0 : Number(dtMatch[4]);
  const mm = dateOnly ? 0 : Number(dtMatch[5]);
  const ss = dtMatch[6] !== undefined ? Number(dtMatch[6]) : 0;
  const dayMs = Date.UTC(y, mo, d);
  const ms = Date.UTC(y, mo, d, hh, mm, ss);
  if (!Number.isFinite(ms) || !Number.isFinite(dayMs)) return null;
  return { ms, dayMs, dateOnly };
}

function parseDateTimeMs(raw: FormulaVal): number | null {
  return parseDateComparable(raw)?.ms ?? null;
}

function formatUtcIsoDay(ms: number): string {
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function diffInUnit(a: FormulaVal, b: FormulaVal | undefined, unit: string): number | null {
  const u = unit.trim().toLowerCase();
  let daysDiff: number | null = null;
  let aMs: number | null = null;
  let bMs: number | null = null;

  if (b === undefined) {
    const range = splitDateRangeRaw(a);
    if (range) {
      bMs = parseDateTimeMs(range[0]);
      aMs = parseDateTimeMs(range[1]);
      if (aMs !== null && bMs !== null) daysDiff = (aMs - bMs) / 86400000;
    } else if (parseDateTimeMs(a) !== null) {
      daysDiff = 1;
    } else {
      const n = toFormulaNumber(a);
      if (Number.isFinite(n)) daysDiff = n;
    }
  } else {
    aMs = parseDateTimeMs(a);
    bMs = parseDateTimeMs(b);
    if (aMs !== null && bMs !== null) {
      daysDiff = (aMs - bMs) / 86400000;
    } else {
      const an = toFormulaNumber(a);
      const bn = toFormulaNumber(b);
      if (Number.isFinite(an) && Number.isFinite(bn)) daysDiff = an - bn;
    }
  }
  if (daysDiff === null) return null;

  if (u === "d" || u === "day" || u === "days" || u === "") return cleanFloat(daysDiff);
  if (u === "h" || u === "hr" || u === "hour" || u === "hours") return cleanFloat(daysDiff * 24);
  if (u === "m" || u === "min" || u === "minute" || u === "minutes") return cleanFloat(daysDiff * 1440);
  if (u === "w" || u === "wk" || u === "week" || u === "weeks") return cleanFloat(daysDiff / 7);
  if (u === "mo" || u === "month" || u === "months") {
    if (aMs !== null && bMs !== null) {
      const da = new Date(aMs);
      const db = new Date(bMs);
      const rawMonths =
        (da.getUTCFullYear() - db.getUTCFullYear()) * 12 +
        (da.getUTCMonth() - db.getUTCMonth()) +
        (da.getUTCDate() - db.getUTCDate()) / 30;
      return cleanFloat(rawMonths);
    }
    return cleanFloat(daysDiff / 30.4375);
  }
  if (u === "y" || u === "yr" || u === "year" || u === "years") {
    if (aMs !== null && bMs !== null) {
      const da = new Date(aMs);
      const db = new Date(bMs);
      if (da.getUTCMonth() === db.getUTCMonth() && da.getUTCDate() === db.getUTCDate()) {
        return da.getUTCFullYear() - db.getUTCFullYear();
      }
    }
    return cleanFloat(daysDiff / 365.25);
  }
  return cleanFloat(daysDiff);
}

function daysUntilVal(raw: FormulaVal): number | null {
  const targetMs = parseIsoDayMs(raw);
  if (targetMs === null) return null;
  const now = new Date();
  const todayMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((targetMs - todayMs) / 86400000);
}

function clampDigits(v: FormulaVal | undefined, fallback: number): number {
  return v === undefined ? fallback : Math.max(0, Math.min(6, Math.trunc(toFormulaNumber(v)) || 0));
}

function addValues(l: FormulaVal, r: FormulaVal): FormulaVal {
  const lb = isBlank(l);
  const rb = isBlank(r);
  if (lb && rb) return null;
  const ln = lb ? 0 : toFormulaNumber(l);
  const rn = rb ? 0 : toFormulaNumber(r);
  if (Number.isFinite(ln) && Number.isFinite(rn)) return ln + rn;
  return textOf(l) + textOf(r);
}

function arith(op: string, l: FormulaVal, r: FormulaVal): FormulaVal {
  const lb = isBlank(l);
  const rb = isBlank(r);
  if (lb && rb) return null;
  if (op === "-" && !lb && !rb) {
    const lnRaw = toFormulaNumber(l);
    const rnRaw = toFormulaNumber(r);
    if (!Number.isFinite(lnRaw) || !Number.isFinite(rnRaw)) {
      const lMs = parseDateTimeMs(l);
      const rMs = parseDateTimeMs(r);
      if (lMs !== null && rMs !== null) {
        return (lMs - rMs) / 86400000;
      }
    }
  }
  const ln = lb ? 0 : toFormulaNumber(l);
  const rn = rb ? 0 : toFormulaNumber(r);
  if (!Number.isFinite(ln) || !Number.isFinite(rn)) return null;
  if (op === "-") return ln - rn;
  if (op === "*") return ln * rn;
  if (op === "/") return rn === 0 ? null : ln / rn;
  if (op === "%") return rn === 0 ? null : ln % rn;
  const p = Math.pow(ln, rn);
  return Number.isFinite(p) ? p : null;
}

function valuesEqual(l: FormulaVal, r: FormulaVal): boolean {
  return l === r || (l !== null && r !== null && String(l).toLowerCase() === String(r).toLowerCase());
}

function compareValues(op: string, l: FormulaVal, r: FormulaVal): boolean {
  if (isBlank(l) || isBlank(r)) return false;
  const ln = toFormulaNumber(l);
  const rn = toFormulaNumber(r);
  let cmp: number;
  if (Number.isFinite(ln) && Number.isFinite(rn)) {
    cmp = ln - rn;
  } else {
    const lRange = splitDateRangeRaw(l);
    const rRange = splitDateRangeRaw(r);
    const lTarget = lRange && !rRange ? (op === ">" || op === ">=" ? lRange[1] : lRange[0]) : l;
    const rTarget = rRange && !lRange ? (op === "<" || op === "<=" ? rRange[1] : rRange[0]) : r;
    const lc = parseDateComparable(lTarget);
    const rc = parseDateComparable(rTarget);
    if (lc && rc) {
      cmp = lc.dateOnly || rc.dateOnly ? lc.dayMs - rc.dayMs : lc.ms - rc.ms;
    } else {
      const ls = String(l);
      const rs = String(r);
      cmp = ls < rs ? -1 : ls > rs ? 1 : 0;
    }
  }
  if (op === ">") return cmp > 0;
  if (op === ">=") return cmp >= 0;
  if (op === "<") return cmp < 0;
  return cmp <= 0;
}

/* ---------------- Parser ---------------- */

type ExprNode =
  | { t: "lit"; v: FormulaVal }
  | { t: "var"; name: string }
  | { t: "call"; name: string; args: ExprNode[] }
  | { t: "not"; e: ExprNode }
  | { t: "neg"; e: ExprNode }
  | { t: "bin"; op: string; l: ExprNode; r: ExprNode };

const FUNCTIONS = new Set([
  "prop",
  "field",
  "today",
  "me",
  "user",
  "days",
  "days_between",
  "date_diff",
  "datediff",
  "hours",
  "hours_between",
  "minutes",
  "weeks",
  "months",
  "years",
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
  "if",
  "coalesce",
  "if_blank",
  "round",
  "floor",
  "ceil",
  "abs",
  "sqrt",
  "min",
  "max",
  "concat",
  "upper",
  "lower",
  "trim",
  "len",
  "empty",
  "filled",
  "num",
  "number",
  "currency",
  "fixed",
  "percent",
]);

class ExprParser {
  private pos = 0;

  constructor(private tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.pos] ?? { kind: "eof", value: "" };
  }

  private next(): Token {
    const t = this.peek();
    if (this.pos < this.tokens.length) this.pos++;
    return t;
  }

  private isOp(...ops: string[]): boolean {
    const t = this.peek();
    return t.kind === "op" && ops.includes(t.value);
  }

  parse(): ExprNode {
    const e = this.parseOr();
    if (this.peek().kind !== "eof") {
      throw new Error(`Unexpected token "${this.peek().value}"`);
    }
    return e;
  }

  private binary(next: () => ExprNode, ops: string[]): ExprNode {
    let left = next();
    while (this.isOp(...ops)) {
      const op = this.next().value;
      left = { t: "bin", op, l: left, r: next() };
    }
    return left;
  }

  private parseOr(): ExprNode {
    return this.binary(() => this.parseAnd(), ["||"]);
  }

  private parseAnd(): ExprNode {
    return this.binary(() => this.parseEquality(), ["&&"]);
  }

  private parseEquality(): ExprNode {
    return this.binary(() => this.parseCompare(), ["==", "!="]);
  }

  private parseCompare(): ExprNode {
    return this.binary(() => this.parseAdd(), [">", ">=", "<", "<="]);
  }

  private parseAdd(): ExprNode {
    return this.binary(() => this.parseMul(), ["+", "-"]);
  }

  private parseMul(): ExprNode {
    return this.binary(() => this.parsePow(), ["*", "/", "%"]);
  }

  private parsePow(): ExprNode {
    return this.binary(() => this.parseUnary(), ["^"]);
  }

  private parseUnary(): ExprNode {
    if (this.isOp("-")) {
      this.next();
      return { t: "neg", e: this.parseUnary() };
    }
    if (this.isOp("!")) {
      this.next();
      return { t: "not", e: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): ExprNode {
    const t = this.peek();
    if (t.kind === "num") {
      this.next();
      return { t: "lit", v: Number(t.value) };
    }
    if (t.kind === "str") {
      this.next();
      return { t: "lit", v: t.value };
    }
    if (t.kind === "lparen") {
      this.next();
      const e = this.parseOr();
      if (this.peek().kind === "rparen") this.next();
      return e;
    }
    if (t.kind === "id") {
      this.next();
      if (this.peek().kind === "lparen") {
        this.next();
        const args: ExprNode[] = [];
        if (this.peek().kind !== "rparen") {
          args.push(this.parseOr());
          while (this.peek().kind === "comma") {
            this.next();
            args.push(this.parseOr());
          }
        }
        if (this.peek().kind === "rparen") this.next();
        if (!FUNCTIONS.has(t.value.toLowerCase())) {
          throw new Error(`Unknown function "${t.value}"`);
        }
        return { t: "call", name: t.value.toLowerCase(), args };
      }
      if (t.value === "true") return { t: "lit", v: true };
      if (t.value === "false") return { t: "lit", v: false };
      if (t.value === "null") return { t: "lit", v: null };
      return { t: "var", name: t.value };
    }
    throw new Error(`Unexpected token "${t.value || "end"}"`);
  }
}

/* ---------------- Evaluator ---------------- */

const compileCache = new Map<string, ExprNode>();

function compileExprOrThrow(src: string): ExprNode {
  const key = src.trim();
  const hit = compileCache.get(key);
  if (hit) return hit;
  const tree = new ExprParser(tokenize(key)).parse();
  if (compileCache.size > 500) compileCache.clear();
  compileCache.set(key, tree);
  return tree;
}

export function readNodeField(node: TrackrNode, name: string, ctx?: FormulaContext): FormulaVal {
  const low = name.toLowerCase();
  if (low === "title") return node.title;
  if (low === "body" || low === "body_md" || low === "notes") return node.body_md;
  if (low === "kind") return node.kind;
  if (low === "id") return node.id;
  if (low === "updated_at") return node.updated_at;
  if (low === "models") return node.models.join(", ");
  if (low === "page") {
    if (node.parent_id === null || !ctx?.allNodes) return "Root";
    return ctx.allNodes.find((n) => n.id === node.parent_id)?.title ?? "Workspace";
  }
  const props = node.props ?? {};
  if (Object.prototype.hasOwnProperty.call(props, name)) {
    const v = props[name];
    return v === undefined ? null : v;
  }
  const normalized = low.replace(/[\s_-]+/g, " ").trim();
  for (const [k, v] of Object.entries(props)) {
    const kl = k.toLowerCase();
    if (kl === low || kl === normalized || kl.replace(/[\s_-]+/g, " ").trim() === normalized) {
      return v === undefined ? null : v;
    }
  }
  return null;
}

function evalNode(e: ExprNode, node: TrackrNode, ctx?: FormulaContext): FormulaVal {
  switch (e.t) {
    case "lit":
      return e.v;
    case "var":
      return readNodeField(node, e.name, ctx);
    case "not":
      return !isTruthy(evalNode(e.e, node, ctx));
    case "neg": {
      const v = evalNode(e.e, node, ctx);
      const n = toFormulaNumber(v);
      return isBlank(v) || !Number.isFinite(n) ? null : -n;
    }
    case "bin": {
      const l = evalNode(e.l, node, ctx);
      if (e.op === "||") return isTruthy(l) ? l : evalNode(e.r, node, ctx);
      if (e.op === "&&") return isTruthy(l) ? evalNode(e.r, node, ctx) : l;
      const r = evalNode(e.r, node, ctx);
      if (e.op === "==") return valuesEqual(l, r);
      if (e.op === "!=") return !valuesEqual(l, r);
      if (e.op === "+") return addValues(l, r);
      if (e.op === "-" || e.op === "*" || e.op === "/" || e.op === "%" || e.op === "^") {
        return arith(e.op, l, r);
      }
      return compareValues(e.op, l, r);
    }
    case "call": {
      if (e.name === "if") {
        const cond = e.args[0] ? evalNode(e.args[0], node, ctx) : null;
        const branch = isTruthy(cond) ? e.args[1] : e.args[2];
        return branch ? evalNode(branch, node, ctx) : null;
      }
      const args = e.args.map((a) => evalNode(a, node, ctx));
      return callFunction(e.name, args, node, ctx);
    }
  }
}

function callFunction(
  fn: string,
  args: FormulaVal[],
  node: TrackrNode,
  ctx?: FormulaContext,
): FormulaVal {
  const a0 = args[0] ?? null;
  if (fn === "prop" || fn === "field") {
    return readNodeField(node, isBlank(a0) ? "" : String(a0), ctx);
  }
  if (fn === "today") return todayIso();
  if (fn === "me" || fn === "user") return ctx?.currentUsername ?? "";
  if (fn === "days" || fn === "days_between") {
    return diffInUnit(a0, args.length >= 2 ? args[1] : undefined, "days");
  }
  if (fn === "hours" || fn === "hours_between") {
    return diffInUnit(a0, args.length >= 2 ? args[1] : undefined, "hours");
  }
  if (fn === "minutes") {
    return diffInUnit(a0, args.length >= 2 ? args[1] : undefined, "minutes");
  }
  if (fn === "weeks") {
    return diffInUnit(a0, args.length >= 2 ? args[1] : undefined, "weeks");
  }
  if (fn === "months") {
    return diffInUnit(a0, args.length >= 2 ? args[1] : undefined, "months");
  }
  if (fn === "years") {
    return diffInUnit(a0, args.length >= 2 ? args[1] : undefined, "years");
  }
  if (fn === "date_diff" || fn === "datediff") {
    const unit = args[2] !== undefined && !isBlank(args[2]) ? String(args[2]) : "days";
    return diffInUnit(a0, args.length >= 2 ? args[1] : undefined, unit);
  }
  if (fn === "add_days" || fn === "date_add") {
    const baseMs = parseIsoDayMs(a0);
    const delta = toFormulaNumber(args[1]);
    if (baseMs === null || !Number.isFinite(delta)) return null;
    return formatUtcIsoDay(baseMs + Math.round(delta) * 86400000);
  }
  if (fn === "start_date") {
    const range = splitDateRangeRaw(a0);
    if (range) return range[0].slice(0, 10);
    const ms = parseIsoDayMs(a0);
    return ms !== null ? formatUtcIsoDay(ms) : null;
  }
  if (fn === "end_date") {
    const range = splitDateRangeRaw(a0);
    if (range) return range[1].slice(0, 10);
    const ms = parseIsoDayMs(a0);
    return ms !== null ? formatUtcIsoDay(ms) : null;
  }
  if (fn === "coalesce" || fn === "if_blank") {
    for (const a of args) {
      if (!isBlank(a)) return a;
    }
    return null;
  }
  if (fn === "days_until") return daysUntilVal(a0);
  if (fn === "days_since") {
    const d = daysUntilVal(a0);
    return d === null ? null : -d;
  }
  if (fn === "is_today") return daysUntilVal(a0) === 0;
  if (fn === "is_overdue") {
    const d = daysUntilVal(a0);
    return d !== null && d < 0;
  }
  if (fn === "this_week") {
    const d = daysUntilVal(a0);
    return d !== null && d >= 0 && d <= 7;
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
  if (fn === "matches" || fn === "regex") {
    const pat = String(args[1] ?? "");
    if (!pat) return true;
    try {
      return new RegExp(pat, "i").test(String(a0 ?? ""));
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
    if (!tag) return false;
    const bodyLow = (node.body_md ?? "").toLowerCase();
    if (new RegExp(`#${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9_-])`, "i").test(bodyLow)) {
      return true;
    }
    for (const [k, v] of Object.entries(node.props ?? {})) {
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
    if (!m) return false;
    return node.models.some((x) => x.toLowerCase() === m);
  }
  if (fn === "round") {
    const n = toFormulaNumber(a0);
    if (!Number.isFinite(n)) return null;
    const factor = 10 ** clampDigits(args[1], 0);
    return Math.round(n * factor) / factor;
  }
  if (fn === "floor") {
    const n = toFormulaNumber(a0);
    return Number.isFinite(n) ? Math.floor(n) : null;
  }
  if (fn === "ceil") {
    const n = toFormulaNumber(a0);
    return Number.isFinite(n) ? Math.ceil(n) : null;
  }
  if (fn === "abs") {
    const n = toFormulaNumber(a0);
    return Number.isFinite(n) ? Math.abs(n) : null;
  }
  if (fn === "sqrt") {
    const n = toFormulaNumber(a0);
    return Number.isFinite(n) && n >= 0 ? Math.sqrt(n) : null;
  }
  if (fn === "min" || fn === "max") {
    const nums = args
      .filter((v) => !isBlank(v))
      .map(toFormulaNumber)
      .filter((x) => Number.isFinite(x));
    if (nums.length === 0) return null;
    return fn === "min" ? Math.min(...nums) : Math.max(...nums);
  }
  if (fn === "concat") return args.map(textOf).join("");
  if (fn === "upper") return textOf(a0).toUpperCase();
  if (fn === "lower") return textOf(a0).toLowerCase();
  if (fn === "trim") return textOf(a0).trim();
  if (fn === "len") return isBlank(a0) ? 0 : String(a0).length;
  if (fn === "empty") return isBlank(a0);
  if (fn === "filled") return !isBlank(a0);
  if (fn === "num" || fn === "number") {
    const n = toFormulaNumber(a0);
    return Number.isFinite(n) ? n : 0;
  }
  if (fn === "currency") {
    const sym = args[1] !== undefined && !isBlank(args[1]) ? String(args[1]) : ctx?.currencySymbol || "$";
    return formatFormulaCurrency(toFormulaNumber(a0), sym);
  }
  if (fn === "fixed") {
    const n = toFormulaNumber(a0);
    return Number.isFinite(n) ? n.toFixed(clampDigits(args[1], 2)) : "0";
  }
  if (fn === "percent") {
    const n = toFormulaNumber(a0);
    return Number.isFinite(n) ? `${Math.round(n * 100) / 100}%` : "0%";
  }
  throw new Error(`Unknown function "${fn}"`);
}

/**
 * Safely evaluates a desktop-compatible formula expression against a TrackrNode.
 * Never throws; returns "" for blank/null/invalid expressions.
 */
export function evaluateFormula(
  expr: string,
  node: TrackrNode,
  ctx?: FormulaContext,
): string | number | boolean {
  const trimmed = (expr || "").trim();
  if (!trimmed) return "";
  try {
    const result = evalNode(compileExprOrThrow(trimmed), node, ctx);
    if (result === null || result === undefined) return "";
    if (typeof result === "number") {
      return Number.isFinite(result) ? cleanFloat(result) : "";
    }
    if (typeof result === "boolean") return result;
    return result;
  } catch {
    return "";
  }
}

/* ---------------- Column Summaries ---------------- */

function readSummaryRaw(node: TrackrNode, field: string): PropValue | undefined {
  if (field === "title") return node.title;
  if (field === "updated_at") return node.updated_at;
  return node.props?.[field];
}

export function computeColumnSummary(
  rows: TrackrNode[],
  field: string,
  agg: ColumnSummaryAgg,
): string {
  if (agg === "none") return "";
  if (agg === "count") return `${rows.length}`;

  const vals = rows.map((n) => {
    const raw = readSummaryRaw(n, field);
    return raw === undefined || raw === null ? "" : String(raw).trim();
  });

  if (agg === "filled") return `${vals.filter((v) => v !== "").length} filled`;
  if (agg === "empty") return `${vals.filter((v) => v === "").length} empty`;
  if (agg === "pct_filled") {
    const filledCount = vals.filter((v) => v !== "").length;
    const pct = rows.length > 0 ? Math.round((filledCount / rows.length) * 100) : 0;
    return `${pct}% filled`;
  }
  if (agg === "unique") {
    const uniq = new Set(vals.filter((v) => v !== "")).size;
    return `${uniq} unique`;
  }
  if (agg === "checked" || agg === "pct_checked") {
    const checked = rows.filter((n) => parseCheckboxValue(readSummaryRaw(n, field))).length;
    if (agg === "checked") return `${checked}/${rows.length} checked`;
    const pct = rows.length > 0 ? Math.round((checked / rows.length) * 100) : 0;
    return `${pct}% checked`;
  }

  const nums = vals
    .map((v) => v.replace(/[$€£¥,%\s]/g, ""))
    .filter((v) => v !== "")
    .map(Number)
    .filter((n) => Number.isFinite(n));

  if (nums.length === 0) return "--";
  if (agg === "sum") {
    const s = nums.reduce((a, b) => a + b, 0);
    return `Sum ${Number.isInteger(s) ? s : s.toFixed(2)}`;
  }
  if (agg === "avg") {
    const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
    return `Avg ${avg.toFixed(1)}`;
  }
  if (agg === "min") return `Min ${Math.min(...nums)}`;
  if (agg === "max") return `Max ${Math.max(...nums)}`;
  return "";
}

/* ---------------- Conditional Highlight Rules ---------------- */

export function evaluateHighlightRules(
  node: TrackrNode,
  rules: ViewHighlightRule[] | undefined,
  ctx: { allNodes?: TrackrNode[]; currentUsername?: string } = {},
): ViewHighlightColor | null {
  if (!rules || rules.length === 0) return null;
  for (const rule of rules) {
    if (!rule || !rule.field?.trim() || !rule.op?.trim()) continue;
    const matched = matchesSavedFilters(
      node,
      [
        {
          id: rule.id,
          field: rule.field,
          op: rule.op,
          value: rule.value ?? "",
        },
      ],
      {
        allNodes: ctx.allNodes,
        currentUsername: ctx.currentUsername,
      },
    );
    if (matched) return rule.color;
  }
  return null;
}
