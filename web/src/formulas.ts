/*
 * The one expression language: formula fields, filter scripts and report
 * (Studio) calculations all compile and run through here.
 *
 * Values are numbers, text, booleans or null (blank). Arithmetic treats a blank
 * as 0 when the other side has a value and gives blank when both are blank;
 * text that is not a number makes the result blank. `+` adds when both sides
 * are numbers (numeric text such as "10" or "$1,200" counts) and joins them as
 * text otherwise. Comparisons with a blank are false. Report aggregates
 * (sum/avg/min/max/count/first/last over a named source) need the caller to
 * supply sources through ExprEnv.
 */
import {
  formulaExprOf,
  getVaultStructureIndex,
  isCurrencyField,
  isMultiSelectField,
  isProgressField,
  isRatingField,
  relationTargetOf,
  rollupSpecOf,
  structuralKeyOf,
  type BaseFilter,
  type FormField,
  type ModelForm,
  type RollupAgg,
  type RollupSpec,
  type TrackrNode,
} from "./api";
import { todayIso } from "./dates";
import { parseDateExpr, systemClock } from "./filterEval";

export interface CompiledFieldMeta {
  field: FormField;
  isComputed: boolean;
  isFormula: boolean;
  formulaExpr: string | null;
  isRollup: boolean;
  parsedRollupSpec: ExtendedRollupSpec | null;
  relationTarget: string | null;
  isRating: boolean;
  isProgress: boolean;
  isCurrency: boolean;
  isMultiSelect: boolean;
}

const formMetaCache = new WeakMap<ModelForm, Map<string, CompiledFieldMeta>>();

/** Precompiles field metadata (formula, rollup, relation, widget flags) once per `ModelForm` for O(1) lookup. */
export function getCompiledFormMeta(form: ModelForm): Map<string, CompiledFieldMeta> {
  const hit = formMetaCache.get(form);
  if (hit) return hit;
  const map = new Map<string, CompiledFieldMeta>();
  for (let i = 0; i < form.fields.length; i++) {
    const field = form.fields[i];
    const formulaExpr = formulaExprOf(field);
    const parsedRollupSpec = formulaExpr === null ? parseExtendedRollupSpec(field) : null;
    const isFormula = formulaExpr !== null;
    const isRollup = parsedRollupSpec !== null;
    map.set(field.name, {
      field,
      isComputed: isFormula || isRollup,
      isFormula,
      formulaExpr,
      isRollup,
      parsedRollupSpec,
      relationTarget: relationTargetOf(field),
      isRating: isRatingField(field),
      isProgress: isProgressField(field),
      isCurrency: isCurrencyField(field),
      isMultiSelect: isMultiSelectField(field),
    });
  }
  formMetaCache.set(form, map);
  return map;
}

const REGEX_LRU_MAX = 256;
const regexLruCache = new Map<string, RegExp | null>();

function getCachedRegex(pattern: string, flags: string): RegExp | null {
  const key = `${flags}\0${pattern}`;
  const hit = regexLruCache.get(key);
  if (hit !== undefined) {
    regexLruCache.delete(key);
    regexLruCache.set(key, hit);
    return hit;
  }
  let re: RegExp | null = null;
  try {
    re = new RegExp(pattern, flags);
  } catch {
    re = null;
  }
  if (regexLruCache.size >= REGEX_LRU_MAX) {
    const oldest = regexLruCache.keys().next().value;
    if (oldest !== undefined) regexLruCache.delete(oldest);
  }
  regexLruCache.set(key, re);
  return re;
}

export interface ComputedResult {
  display: string;
  numeric?: number;
  percent?: number;
  kind: "formula" | "rollup";
  error?: string;
}

export type FormulaVal = number | string | boolean | null;

/** Named row sets a report exposes to aggregates. */
export interface ExprSources {
  /** Source names in order; aggregates without a name use the only one. */
  names: string[];
  /** Rows of a source (name matched case-insensitively), or undefined if there is none. */
  rows: (name: string) => TrackrNode[] | undefined;
  /** The environment a per-row expression (e.g. sum("work", "Hours * Rate")) runs in. */
  rowEnv: (row: TrackrNode) => ExprEnv;
}

export interface ExprEnv {
  /** Value of a bare name or prop("Name"); null when unknown. */
  resolveVar: (name: string) => FormulaVal;
  /** The item the expression runs against, for has_tag(), has_model(), and rollup(). */
  node?: TrackrNode;
  /** All active workspace nodes, for inline rollup() and children_rollup(). */
  allNodes?: TrackrNode[];
  sources?: ExprSources;
  /** Symbol currency() prints; "$" by default. */
  currencySymbol?: string;
  /** Signed-in username for me() / user(). */
  currentUser?: string;
  /** Host page for self() / page() / self_id() / page_id(). */
  hostNode?: { id: number; title: string };
}

/* ---------------- Tokens ---------------- */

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
      // Natural boolean keyword aliases (unless called like a function)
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

/* ---------------- Values ---------------- */

const DECIMAL_RE = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

/**
 * A value as a number, or NaN. Text counts when it is a plain decimal, optionally
 * with a currency sign, thousands commas or a trailing % ("$1,200.50", "50%").
 */
export function toNumber(v: FormulaVal | undefined): number {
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
  if (v === null || v === false || v === 0 || v === "") return false;
  return true;
}

export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return "";
  if (Number.isInteger(n)) return String(n);
  return String(Math.round(n * 100) / 100);
}

export function formatCurrency(n: number, sym = "$"): string {
  if (!Number.isFinite(n)) return `${sym}0.00`;
  const sign = n < 0 ? "-" : "";
  return `${sign}${sym}${Math.abs(n).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function textOf(v: FormulaVal): string {
  if (v === null) return "";
  if (typeof v === "number") return formatNumber(v);
  return String(v);
}

function addValues(l: FormulaVal, r: FormulaVal): FormulaVal {
  const lb = isBlank(l);
  const rb = isBlank(r);
  if (lb && rb) return null;
  const ln = lb ? 0 : toNumber(l);
  const rn = rb ? 0 : toNumber(r);
  if (Number.isFinite(ln) && Number.isFinite(rn)) return ln + rn;
  return textOf(l) + textOf(r);
}

function arith(op: string, l: FormulaVal, r: FormulaVal): FormulaVal {
  const lb = isBlank(l);
  const rb = isBlank(r);
  if (lb && rb) return null;
  if (op === "-" && !lb && !rb) {
    const lnRaw = toNumber(l);
    const rnRaw = toNumber(r);
    if (!Number.isFinite(lnRaw) || !Number.isFinite(rnRaw)) {
      const lMs = parseDateTimeMs(l);
      const rMs = parseDateTimeMs(r);
      if (lMs !== null && rMs !== null) {
        return (lMs - rMs) / 86400000;
      }
    }
  }
  const ln = lb ? 0 : toNumber(l);
  const rn = rb ? 0 : toNumber(r);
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
  // A blank never matches a comparison, so "Hours < 5" skips items without hours.
  if (isBlank(l) || isBlank(r)) return false;
  const ln = toNumber(l);
  const rn = toNumber(r);
  let cmp: number;
  if (Number.isFinite(ln) && Number.isFinite(rn)) {
    cmp = ln - rn;
  } else {
    const lRange = splitDateRangeRaw(l);
    const rRange = splitDateRangeRaw(r);
    const lTarget =
      lRange && !rRange ? (op === ">" || op === ">=" ? lRange[1] : lRange[0]) : l;
    const rTarget =
      rRange && !lRange ? (op === "<" || op === "<=" ? rRange[1] : rRange[0]) : r;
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

function cleanFloat(n: number): number {
  if (!Number.isFinite(n)) return n;
  const rounded = Math.round(n * 1e10) / 1e10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function splitDateRangeRaw(raw: FormulaVal): [string, string] | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  const m = s.match(
    /^(\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?)\s*(?:\.\.|->|→|—|–|to)\s*(\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?)$/i,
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
      // A single date (no end date/time) represents a 1-day event.
      daysDiff = 1;
    } else {
      const n = toNumber(a);
      if (Number.isFinite(n)) daysDiff = n;
    }
  } else {
    aMs = parseDateTimeMs(a);
    bMs = parseDateTimeMs(b);
    if (aMs !== null && bMs !== null) {
      daysDiff = (aMs - bMs) / 86400000;
    } else {
      const an = toNumber(a);
      const bn = toNumber(b);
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
  return v === undefined ? fallback : Math.max(0, Math.min(6, Math.trunc(toNumber(v)) || 0));
}

/** Formats a field name for safe insertion into a formula expression. */
export function formatFieldRef(name: string): string {
  const trimmed = name.trim();
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) return trimmed;
  return `[${trimmed}]`;
}

/* ---------------- Syntax tree ---------------- */

type ExprNode =
  | { t: "lit"; v: FormulaVal }
  | { t: "var"; name: string }
  | { t: "call"; name: string; args: ExprNode[] }
  | { t: "not"; e: ExprNode }
  | { t: "neg"; e: ExprNode }
  | { t: "bin"; op: string; l: ExprNode; r: ExprNode };

const FUNCTIONS = new Set([
  "prop", "field", "today", "me", "user", "self", "page", "self_id", "page_id", "days", "days_between", "date_diff", "datediff",
  "hours", "hours_between", "minutes", "weeks", "months", "years",
  "add_days", "date_add", "start_date", "end_date",
  "days_until", "days_since", "is_today", "is_overdue", "this_week", "this_month", "last_week", "last_month",
  "contains", "includes", "starts_with", "startswith", "ends_with", "endswith", "matches", "regex",
  "in", "has_tag", "has_model", "rollup", "children_rollup", "if", "coalesce", "if_blank",
  "round", "floor", "ceil", "abs", "sqrt", "min", "max", "concat", "upper",
  "lower", "trim", "len", "empty", "filled", "num", "number", "currency", "fixed", "percent",
  "sum", "avg", "count", "first", "last",
]);

const MAX_EXPR_DEPTH = 64;
const MAX_REGEX_LEN = 256;
const MAX_REGEX_QUANTIFIERS = 8;
const MAX_REGEX_REPEAT_BOUND = 100;
const MAX_EVAL_STEPS = 50_000;
const MAX_AGG_DEPTH = 3;

interface EvalBudget {
  steps: number;
  aggDepth: number;
}

/**
 * Checks whether a quantified alternation group like `(open|closed)+` is safe:
 * every top-level branch must be a non-empty plain literal with mutually disjoint
 * first characters (case-insensitive) so backtracking cannot explode.
 */
function isSafeQuantifiedAlternation(inner: string): boolean {
  const branches: string[] = [];
  let cur = "";
  let depth = 0;
  let inClass = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "\\") {
      // Any escape shorthand (\w, \d, \s, etc.) or escape inside quantified alternation -> reject
      return false;
    }
    if (inClass) {
      if (ch === "]") inClass = false;
      return false;
    }
    if (ch === "[") return false;
    if (ch === "(" || ch === ")") return false;
    if (ch === "|" && depth === 0) {
      branches.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  branches.push(cur);
  if (branches.length < 2) return false;
  const firstChars = new Set<string>();
  for (const b of branches) {
    if (!b || !/^[A-Za-z0-9 _./:-]+$/.test(b)) return false;
    const fc = b[0].toLowerCase();
    if (firstChars.has(fc)) return false;
    firstChars.add(fc);
  }
  return true;
}

/**
 * Rejects long patterns, nested quantifiers, quantified overlapping alternations,
 * excessive quantifiers, and adjacent variable-length overlapping quantified atoms (ReDoS).
 */
export function isSafeRegexPattern(pat: string): boolean {
  if (pat.length > MAX_REGEX_LEN) return false;
  let inClass = false;
  const groupStack: Array<{ contentStart: number; hasQuant: boolean; hasAlt: boolean }> = [
    { contentStart: 0, hasQuant: false, hasAlt: false },
  ];
  let quantifierCount = 0;
  let prevWasAtomQuant = false;
  // Track the immediately preceding atom and whether the previous atom had a variable-length quantifier.
  let currentAtom: string | null = null;
  let prevQuantAtom: string | null = null;

  const isBroadAtom = (atom: string) =>
    atom === "." ||
    atom === "[class]" ||
    atom === "(group)" ||
    /^\\[dswDSW]$/.test(atom);

  const registerQuantifier = (variableLength: boolean, isGroupClose: boolean): boolean => {
    quantifierCount += 1;
    if (quantifierCount > MAX_REGEX_QUANTIFIERS) return false;
    groupStack[groupStack.length - 1].hasQuant = true;
    if (variableLength) {
      const atom = isGroupClose ? "(group)" : currentAtom;
      if (prevQuantAtom && atom) {
        if (isBroadAtom(prevQuantAtom) || isBroadAtom(atom) || prevQuantAtom === atom) {
          return false;
        }
      }
      prevQuantAtom = atom ?? "(group)";
    } else {
      prevQuantAtom = null;
    }
    currentAtom = null;
    return true;
  };

  for (let i = 0; i < pat.length; i++) {
    const ch = pat[i];
    if (ch === "\\") {
      const next = pat[i + 1];
      if (!inClass && next && next >= "1" && next <= "9") return false;
      i++;
      if (!inClass) {
        if (currentAtom !== null) prevQuantAtom = null;
        currentAtom = next ? `\\${next}` : "\\";
        prevWasAtomQuant = false;
      }
      continue;
    }
    if (inClass) {
      if (ch === "]") {
        inClass = false;
        currentAtom = "[class]";
        prevWasAtomQuant = false;
      }
      continue;
    }
    if (ch === "[") {
      if (currentAtom !== null) prevQuantAtom = null;
      inClass = true;
      currentAtom = null;
      prevWasAtomQuant = false;
      continue;
    }
    if (ch === "(") {
      if (currentAtom !== null) prevQuantAtom = null;
      currentAtom = null;
      prevWasAtomQuant = false;
      let contentStart = i + 1;
      if (pat[i + 1] === "?") {
        const kind = pat[i + 2];
        if (kind === ":") {
          contentStart = i + 3;
          i += 2;
        } else if (kind === "=" || kind === "!" || kind === "<") {
          // Reject lookarounds in user formula regexes
          return false;
        }
      }
      groupStack.push({ contentStart, hasQuant: false, hasAlt: false });
      continue;
    }
    if (ch === "|") {
      groupStack[groupStack.length - 1].hasAlt = true;
      currentAtom = null;
      prevQuantAtom = null;
      prevWasAtomQuant = false;
      continue;
    }
    if (ch === ")") {
      const closed =
        groupStack.length > 1
          ? groupStack.pop()!
          : { contentStart: 0, hasQuant: false, hasAlt: false };
      const q = pat[i + 1];
      let hasRepeatQuant = false;
      let variableLength = false;
      let consumedEnd = i;
      if (q === "+" || q === "*") {
        hasRepeatQuant = true;
        variableLength = true;
        consumedEnd = i + 1;
        if (pat[consumedEnd + 1] === "?") consumedEnd += 1;
      } else if (q === "?") {
        // Optional group: not repeating itself, but counts as a quantifier inside outer groups
        quantifierCount += 1;
        if (quantifierCount > MAX_REGEX_QUANTIFIERS) return false;
        groupStack[groupStack.length - 1].hasQuant = true;
        consumedEnd = i + 1;
        if (pat[consumedEnd + 1] === "?") consumedEnd += 1;
        if (prevQuantAtom) return false;
        prevQuantAtom = "(group)";
        currentAtom = null;
        prevWasAtomQuant = true;
        i = consumedEnd;
        continue;
      } else if (q === "{") {
        const close = pat.indexOf("}", i + 2);
        const body = close > i + 2 ? pat.slice(i + 2, close) : "";
        const m = body.match(/^(\d+)(?:,(\d*))?$/);
        if (m) {
          const min = Number(m[1]);
          const max = m[2] === undefined ? min : m[2] === "" ? Infinity : Number(m[2]);
          if (min > MAX_REGEX_REPEAT_BOUND || (Number.isFinite(max) && max > MAX_REGEX_REPEAT_BOUND)) {
            return false;
          }
          if (max > 1) hasRepeatQuant = true;
          variableLength = min !== max;
          consumedEnd = close;
          if (pat[consumedEnd + 1] === "?") consumedEnd += 1;
        }
      }

      if (hasRepeatQuant) {
        if (closed.hasQuant) return false;
        if (closed.hasAlt) {
          const inner = pat.slice(closed.contentStart, i);
          if (!isSafeQuantifiedAlternation(inner)) return false;
        }
        if (!registerQuantifier(variableLength, true)) return false;
        prevWasAtomQuant = true;
        i = consumedEnd;
        continue;
      }

      if (closed.hasQuant) {
        groupStack[groupStack.length - 1].hasQuant = true;
      }
      if (consumedEnd > i) {
        if (!registerQuantifier(variableLength, true)) return false;
        prevWasAtomQuant = true;
        i = consumedEnd;
      } else {
        currentAtom = "(group)";
        prevWasAtomQuant = false;
      }
      continue;
    }
    if (ch === "+" || ch === "*") {
      if (prevWasAtomQuant) return false;
      if (!registerQuantifier(true, false)) return false;
      prevWasAtomQuant = true;
      if (pat[i + 1] === "?") i++;
      continue;
    }
    if (ch === "{") {
      const close = pat.indexOf("}", i + 1);
      const body = close > i + 1 ? pat.slice(i + 1, close) : "";
      const m = body.match(/^(\d+)(?:,(\d*))?$/);
      if (m) {
        if (prevWasAtomQuant) return false;
        const min = Number(m[1]);
        const max = m[2] === undefined ? min : m[2] === "" ? Infinity : Number(m[2]);
        if (min > MAX_REGEX_REPEAT_BOUND || (Number.isFinite(max) && max > MAX_REGEX_REPEAT_BOUND)) {
          return false;
        }
        if (!registerQuantifier(min !== max, false)) return false;
        prevWasAtomQuant = true;
        i = close;
        if (pat[i + 1] === "?") i++;
        continue;
      }
    }
    if (ch === "?") {
      if (prevWasAtomQuant) {
        // Lazy modifier after an already-counted quantifier
        prevWasAtomQuant = false;
        continue;
      }
      if (!registerQuantifier(true, false)) return false;
      prevWasAtomQuant = true;
      continue;
    }
    // Plain literal or anchor: if there was a previous unquantified atom, break adjacency.
    if (currentAtom !== null) prevQuantAtom = null;
    if (ch === "^" || ch === "$") {
      currentAtom = null;
      prevQuantAtom = null;
    } else {
      currentAtom = ch;
    }
    prevWasAtomQuant = false;
  }
  return true;
}

class ExprParser {
  private pos = 0;
  private depth = 0;

  constructor(private tokens: Token[]) {}

  private enterDepth(): void {
    this.depth++;
    if (this.depth > MAX_EXPR_DEPTH) {
      throw new Error("Expression nested too deeply");
    }
  }

  private exitDepth(): void {
    this.depth--;
  }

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
      this.enterDepth();
      try {
        return { t: "neg", e: this.parseUnary() };
      } finally {
        this.exitDepth();
      }
    }
    if (this.isOp("!")) {
      this.next();
      this.enterDepth();
      try {
        return { t: "not", e: this.parseUnary() };
      } finally {
        this.exitDepth();
      }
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
      this.enterDepth();
      try {
        const e = this.parseOr();
        if (this.peek().kind === "rparen") this.next();
        return e;
      } finally {
        this.exitDepth();
      }
    }
    if (t.kind === "id") {
      this.next();
      if (this.peek().kind === "lparen") {
        this.next();
        this.enterDepth();
        try {
          const args: ExprNode[] = [];
          if (this.peek().kind !== "rparen") {
            args.push(this.parseOr());
            while (this.peek().kind === "comma") {
              this.next();
              args.push(this.parseOr());
            }
          }
          if (this.peek().kind === "rparen") this.next();
          if (!FUNCTIONS.has(t.value.toLowerCase())) throw new Error(`Unknown function "${t.value}"`);
          return { t: "call", name: t.value.toLowerCase(), args };
        } finally {
          this.exitDepth();
        }
      }
      if (t.value === "true") return { t: "lit", v: true };
      if (t.value === "false") return { t: "lit", v: false };
      if (t.value === "null") return { t: "lit", v: null };
      return { t: "var", name: t.value };
    }
    throw new Error(`Unexpected token "${t.value || "end"}"`);
  }
}

/* ---------------- Evaluation ---------------- */

function evalNode(e: ExprNode, env: ExprEnv, budget: EvalBudget = { steps: 0, aggDepth: 0 }): FormulaVal {
  if (++budget.steps > MAX_EVAL_STEPS) {
    throw new Error("Expression exceeded evaluation limit");
  }
  switch (e.t) {
    case "lit":
      return e.v;
    case "var":
      return env.resolveVar(e.name) ?? null;
    case "not":
      return !isTruthy(evalNode(e.e, env, budget));
    case "neg": {
      const v = evalNode(e.e, env, budget);
      const n = toNumber(v);
      return isBlank(v) || !Number.isFinite(n) ? null : -n;
    }
    case "bin": {
      const l = evalNode(e.l, env, budget);
      if (e.op === "||") return isTruthy(l) ? l : evalNode(e.r, env, budget);
      if (e.op === "&&") return isTruthy(l) ? evalNode(e.r, env, budget) : l;
      const r = evalNode(e.r, env, budget);
      if (e.op === "==") return valuesEqual(l, r);
      if (e.op === "!=") return !valuesEqual(l, r);
      if (e.op === "+") return addValues(l, r);
      if (e.op === "-" || e.op === "*" || e.op === "/" || e.op === "%" || e.op === "^") return arith(e.op, l, r);
      return compareValues(e.op, l, r);
    }
    case "call":
      if (e.name === "if") {
        const cond = e.args[0] ? evalNode(e.args[0], env, budget) : null;
        const branch = isTruthy(cond) ? e.args[1] : e.args[2];
        return branch ? evalNode(branch, env, budget) : null;
      }
      return callFunction(
        e.name,
        e.args.map((a) => evalNode(a, env, budget)),
        env,
        budget,
      );
  }
}

/** Rows an aggregate runs over: the named source, or the only one when no name is given. */
function aggregateRows(fn: string, env: ExprEnv, name?: FormulaVal): TrackrNode[] {
  const src = env.sources;
  if (!src) throw new Error(`${fn}() over a source only works in reports`);
  if (name === undefined) {
    if (src.names.length === 1) return src.rows(src.names[0]) ?? [];
    if (src.names.length === 0) throw new Error(`${fn}(): this report has no data source`);
    throw new Error(`${fn}() needs a source name (${src.names.map((n) => JSON.stringify(n)).join(", ")})`);
  }
  const rows = src.rows(String(name ?? ""));
  if (!rows) throw new Error(`Unknown source "${String(name ?? "")}"`);
  return rows;
}

function rowValues(env: ExprEnv, rows: TrackrNode[], rowExpr: string, budget: EvalBudget): FormulaVal[] {
  if (budget.aggDepth >= MAX_AGG_DEPTH) {
    throw new Error("Nested aggregate expressions too deep");
  }
  const compiled = compileExprOrThrow(rowExpr);
  budget.aggDepth++;
  try {
    return rows.map((r) => evalNode(compiled, env.sources!.rowEnv(r), budget));
  } finally {
    budget.aggDepth--;
  }
}

function callFunction(fn: string, args: FormulaVal[], env: ExprEnv, budget: EvalBudget): FormulaVal {
  const a0 = args[0] ?? null;
  if (fn === "prop" || fn === "field") return env.resolveVar(isBlank(a0) ? "" : String(a0)) ?? null;
  if (fn === "today") return todayIso();
  if (fn === "me" || fn === "user") return env.currentUser ?? "";
  if (fn === "self" || fn === "page") return env.hostNode?.title ?? "";
  if (fn === "self_id" || fn === "page_id") return env.hostNode ? String(env.hostNode.id) : "";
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
    const delta = toNumber(args[1]);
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
  if (fn === "this_month" || fn === "last_week" || fn === "last_month") {
    const d = daysUntilVal(a0);
    if (d === null) return false;
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const target = new Date(todayStart.getTime() + d * 86400000);
    if (fn === "this_month") {
      return target.getFullYear() === todayStart.getFullYear() && target.getMonth() === todayStart.getMonth();
    }
    if (fn === "last_month") {
      const pm = todayStart.getMonth() === 0 ? 11 : todayStart.getMonth() - 1;
      const py = todayStart.getMonth() === 0 ? todayStart.getFullYear() - 1 : todayStart.getFullYear();
      return target.getFullYear() === py && target.getMonth() === pm;
    }
    const dowMon = (todayStart.getDay() + 6) % 7;
    const startOffset = -dowMon - 7;
    const endOffset = -dowMon - 1;
    return d >= startOffset && d <= endOffset;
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
    if (!isSafeRegexPattern(pat)) return false;
    const re = getCachedRegex(pat, "i");
    return re ? re.test(String(a0 ?? "")) : false;
  }
  if (fn === "in") {
    if (args.length < 2) return false;
    const target = String(a0 ?? "").trim().toLowerCase();
    return args.slice(1).some((x) => String(x ?? "").trim().toLowerCase() === target);
  }
  if (fn === "has_tag") {
    const tag = String(a0 ?? "").replace(/^#/, "").trim().toLowerCase();
    if (!tag || !env.node) return false;
    const body = env.node.body_md ?? "";
    if (body.includes("#")) {
      const re = getCachedRegex(`#${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9_-])`, "i");
      if (re?.test(body)) {
        return true;
      }
    }
    for (const [k, v] of Object.entries(env.node.props ?? {})) {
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
    if (!m || !env.node) return false;
    return env.node.models.some((x) => x.toLowerCase() === m);
  }
  if (fn === "rollup") {
    if (!env.node || !env.allNodes) return 0;
    const relKey = String(a0 ?? "").trim();
    if (!relKey) return 0;
    const linked = findRelatedNodes(env.node, relKey, env.allNodes);
    const hasThird = args.length >= 3 && !isBlank(args[2]);
    const propKey = hasThird ? String(args[1] ?? "").trim() : "";
    const agg = (hasThird ? String(args[2] ?? "") : String(args[1] ?? "count")).trim().toLowerCase();
    return aggregateNodes(linked, propKey, agg);
  }
  if (fn === "children_rollup") {
    if (!env.node || !env.allNodes) return 0;
    const children = getNodeTreeIndex(env.allNodes).byParent.get(env.node.id) ?? [];
    const hasSecond = args.length >= 2 && !isBlank(args[1]);
    const propKey = hasSecond ? String(args[0] ?? "").trim() : "";
    const agg = (hasSecond ? String(args[1] ?? "") : String(args[0] ?? "count")).trim().toLowerCase();
    return aggregateNodes(children, propKey, agg);
  }
  if (fn === "round") {
    const n = toNumber(a0);
    if (!Number.isFinite(n)) return null;
    const factor = 10 ** clampDigits(args[1], 0);
    return Math.round(n * factor) / factor;
  }
  if (fn === "floor") {
    const n = toNumber(a0);
    return Number.isFinite(n) ? Math.floor(n) : null;
  }
  if (fn === "ceil") {
    const n = toNumber(a0);
    return Number.isFinite(n) ? Math.ceil(n) : null;
  }
  if (fn === "abs") {
    const n = toNumber(a0);
    return Number.isFinite(n) ? Math.abs(n) : null;
  }
  if (fn === "sqrt") {
    const n = toNumber(a0);
    return Number.isFinite(n) && n >= 0 ? Math.sqrt(n) : null;
  }
  if (fn === "concat") return args.map(textOf).join("");
  if (fn === "upper") return textOf(a0).toUpperCase();
  if (fn === "lower") return textOf(a0).toLowerCase();
  if (fn === "trim") return textOf(a0).trim();
  if (fn === "len") return isBlank(a0) ? 0 : String(a0).length;
  if (fn === "empty") return isBlank(a0);
  if (fn === "filled") return !isBlank(a0);
  if (fn === "num" || fn === "number") {
    const n = toNumber(a0);
    return Number.isFinite(n) ? n : 0;
  }
  if (fn === "currency") return formatCurrency(toNumber(a0), env.currencySymbol || "$");
  if (fn === "fixed") {
    const n = toNumber(a0);
    return Number.isFinite(n) ? n.toFixed(clampDigits(args[1], 2)) : "0";
  }
  if (fn === "percent") {
    const n = toNumber(a0);
    return Number.isFinite(n) ? `${Math.round(n * 100) / 100}%` : "0%";
  }

  // min/max of values, or over a source when the first argument names one
  // (min("work", "Hours") or min("Hours") with a single source).
  if (fn === "min" || fn === "max") {
    const overSource =
      env.sources !== undefined && typeof a0 === "string" && a0.trim() !== "" && !Number.isFinite(toNumber(a0));
    let nums: number[];
    if (overSource) {
      const hasName = args.length >= 2;
      const rows = aggregateRows(fn, env, hasName ? a0 : undefined);
      const rowExpr = String((hasName ? args[1] : a0) ?? "").trim();
      nums = rowExpr ? rowValues(env, rows, rowExpr, budget).filter((v) => !isBlank(v)).map(toNumber) : [];
    } else {
      nums = args.filter((v) => !isBlank(v)).map(toNumber);
    }
    nums = nums.filter((x) => Number.isFinite(x));
    if (nums.length === 0) return overSource ? 0 : null;
    return fn === "min" ? Math.min(...nums) : Math.max(...nums);
  }
  if (fn === "sum" || fn === "avg") {
    const hasName = args.length >= 2;
    const rows = aggregateRows(fn, env, hasName ? a0 : undefined);
    const rowExpr = String((hasName ? args[1] : a0) ?? "").trim();
    if (!rowExpr) return 0;
    const nums = rowValues(env, rows, rowExpr, budget)
      .filter((v) => !isBlank(v))
      .map(toNumber)
      .filter((x) => Number.isFinite(x));
    if (nums.length === 0) return 0;
    const total = nums.reduce((s, x) => s + x, 0);
    return fn === "sum" ? total : total / nums.length;
  }
  if (fn === "count") {
    const rows = aggregateRows(fn, env, args.length >= 1 ? a0 : undefined);
    const cond = String(args[1] ?? "").trim();
    if (!cond) return rows.length;
    return rowValues(env, rows, cond, budget).filter(isTruthy).length;
  }
  if (fn === "first" || fn === "last") {
    const hasName = args.length >= 2;
    const rows = aggregateRows(fn, env, hasName ? a0 : undefined);
    const fld = String((hasName ? args[1] : a0) ?? "").trim();
    const target = fn === "first" ? rows[0] : rows[rows.length - 1];
    if (!target) return "";
    return env.sources!.rowEnv(target).resolveVar(fld) ?? "";
  }
  throw new Error(`Unknown function "${fn}"`);
}

/* ---------------- Public entry points ---------------- */

export interface CompiledExpr {
  run: (env: ExprEnv) => FormulaVal;
}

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

/** Parses an expression once; syntax errors and unknown functions are reported here. */
export function compileExpr(src: string): { ok: true; expr: CompiledExpr } | { ok: false; error: string } {
  try {
    const tree = compileExprOrThrow(src);
    return { ok: true, expr: { run: (env) => evalNode(tree, env, { steps: 0, aggDepth: 0 }) } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Evaluates an expression; a blank expression is "". */
export function evaluateExpr(
  src: string,
  env: ExprEnv,
): { ok: true; value: FormulaVal } | { ok: false; error: string } {
  if (!src.trim()) return { ok: true, value: "" };
  try {
    return { ok: true, value: evalNode(compileExprOrThrow(src), env, { steps: 0, aggDepth: 0 }) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Replaces each {{expression}} in text with its value (numbers to 2 decimals). */
export function interpolateExpressions(text: string, env: ExprEnv): string {
  if (!text || !text.includes("{{")) return text;
  return text.replace(/\{\{([^}]+)\}\}/g, (_, inner: string) => {
    const res = evaluateExpr(inner.trim(), env);
    if (!res.ok) return `[ERR: ${res.error}]`;
    return textOf(res.value);
  });
}

/**
 * Reads a field of an item the way expressions see it: built-in fields, then a
 * formula/rollup field of one of its models, then props (exact name, then
 * case-insensitive with _ for spaces).
 */
export function readNodeField(
  node: TrackrNode,
  name: string,
  ctx?: { allNodes?: TrackrNode[]; formsByModel?: Record<string, ModelForm> },
): FormulaVal {
  const low = name.toLowerCase();
  if (low === "title") return node.title;
  if (low === "body" || low === "body_md" || low === "notes") return node.body_md;
  if (low === "kind") return node.kind;
  if (low === "id") return node.id;
  if (low === "updated_at") return node.updated_at;
  if (low === "models") return node.models.join(", ");
  if (low === "page") {
    if (node.parent_id === null || !ctx?.allNodes) return "Root";
    return getNodeTreeIndex(ctx.allNodes).byId.get(node.parent_id)?.title ?? "Workspace";
  }
  if (ctx?.formsByModel) {
    const computed = computedFieldValue(node, name, ctx.allNodes ?? [], ctx.formsByModel);
    if (computed !== undefined) return computed;
  }
  if (Object.prototype.hasOwnProperty.call(node.props, name)) {
    const v = node.props[name];
    return v === undefined ? null : v;
  }
  const normalized = low.replace(/[\s_-]+/g, " ").trim();
  for (const [k, v] of Object.entries(node.props)) {
    const kl = k.toLowerCase();
    if (kl === low || kl === normalized || kl.replace(/[\s_-]+/g, " ").trim() === normalized) {
      return v === undefined ? null : v;
    }
  }
  return null;
}

/** The value of a formula/rollup field named `name` on one of the item's models; undefined when none. */
export function computedFieldValue(
  node: TrackrNode,
  name: string,
  allNodes: TrackrNode[],
  formsByModel: Record<string, ModelForm>,
): FormulaVal | undefined {
  for (const m of node.models) {
    const form = formsByModel[m];
    if (!form) continue;
    const meta = getCompiledFormMeta(form).get(name);
    if (!meta || !meta.isComputed) continue;
    const res = evaluateComputedField(node, meta.field, allNodes, formsByModel, meta);
    if (!res || res.error || res.display === "") return null;
    // Keep full precision for plain numbers; "50%" and "true" stay as shown.
    return res.numeric !== undefined && res.percent === undefined && res.display === formatNumber(res.numeric)
      ? res.numeric
      : res.display;
  }
  return undefined;
}

export function evaluateFormula(
  node: TrackrNode,
  expr: string,
  allNodes?: TrackrNode[],
  formsByModel?: Record<string, ModelForm>,
): ComputedResult {
  const trimmed = expr.trim();
  if (!trimmed) return { display: "", kind: "formula" };

  try {
    const result = evalNode(compileExprOrThrow(trimmed), {
      node,
      allNodes,
      resolveVar: (name) => readNodeField(node, name, { allNodes, formsByModel }),
    });
    if (result === null || result === undefined) {
      return { display: "", kind: "formula" };
    }
    if (typeof result === "number") {
      return { display: formatNumber(result), numeric: result, kind: "formula" };
    }
    if (typeof result === "boolean") {
      return { display: result ? "true" : "false", numeric: result ? 1 : 0, kind: "formula" };
    }
    const asNum = toNumber(result);
    return {
      display: result,
      numeric: Number.isFinite(asNum) ? asNum : undefined,
      kind: "formula",
    };
  } catch (e) {
    return {
      display: "ERR",
      kind: "formula",
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

const DONE_VALUES = new Set([
  "done",
  "complete",
  "completed",
  "shipped",
  "resolved",
  "closed",
  "approved",
  "published",
  "true",
]);

function parseIdListProp(raw: unknown): number[] {
  if (raw === undefined || raw === null || raw === "" || typeof raw === "boolean") return [];
  if (typeof raw === "number") return Number.isFinite(raw) ? [raw] : [];
  return String(raw)
    .split(/[,\s]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
}

/** Finds both reverse-linked pages (whose prop[relKey] points here) and forward-linked pages (referenced by node.props[relKey]). */
interface NodeTreeIndex {
  byId: Map<number, TrackrNode>;
  byParent: Map<number | null, TrackrNode[]>;
  reverseRelByKey: Map<string, Map<number, TrackrNode[]>>;
}

const nodeTreeIndexCache = new WeakMap<readonly TrackrNode[], NodeTreeIndex>();

/** Cached O(1) lookup tables sharing `byId` and `byParent` directly from `getVaultStructureIndex`. */
export function getNodeTreeIndex(allNodes: readonly TrackrNode[]): NodeTreeIndex {
  const key = structuralKeyOf(allNodes);
  const hit = nodeTreeIndexCache.get(key);
  if (hit) return hit;
  const shared = getVaultStructureIndex(key);
  const idx: NodeTreeIndex = {
    byId: shared.byId,
    byParent: shared.byParent,
    reverseRelByKey: new Map(),
  };
  nodeTreeIndexCache.set(key, idx);
  return idx;
}

function getReverseRelationMap(allNodes: TrackrNode[], relKey: string): Map<number, TrackrNode[]> {
  const idx = getNodeTreeIndex(allNodes);
  let rev = idx.reverseRelByKey.get(relKey);
  if (rev) return rev;
  rev = new Map<number, TrackrNode[]>();
  for (const n of allNodes) {
    const raw = n.props[relKey];
    if (raw === undefined || raw === null || raw === "") continue;
    for (const targetId of parseIdListProp(raw)) {
      if (targetId === n.id) continue;
      let list = rev.get(targetId);
      if (!list) {
        list = [];
        rev.set(targetId, list);
      }
      list.push(n);
    }
  }
  idx.reverseRelByKey.set(relKey, rev);
  return rev;
}

function findRelatedNodes(node: TrackrNode, relKey: string, allNodes: TrackrNode[]): TrackrNode[] {
  const seen = new Set<number>();
  const out: TrackrNode[] = [];
  const { byId } = getNodeTreeIndex(allNodes);

  // Forward links stored on this node (single id or comma-separated ids)
  for (const targetId of parseIdListProp(node.props[relKey])) {
    if (targetId === node.id || seen.has(targetId)) continue;
    const hit = byId.get(targetId);
    if (hit) {
      seen.add(hit.id);
      out.push(hit);
    }
  }

  // Reverse links: cached O(1) lookup of other nodes whose props[relKey] references this node
  const rev = getReverseRelationMap(allNodes, relKey).get(node.id);
  if (rev) {
    for (const n of rev) {
      if (n.id === node.id || seen.has(n.id)) continue;
      seen.add(n.id);
      out.push(n);
    }
  }
  return out;
}

function isDonePropValue(v: unknown): boolean {
  if (v === true) return true;
  if (v === undefined || v === null || v === false) return false;
  return DONE_VALUES.has(String(v).trim().toLowerCase());
}

export type ExtendedRollupAgg =
  | RollupAgg
  | "show_original"
  | "show_unique"
  | "count_empty"
  | "percent_checked"
  | "earliest_date"
  | "latest_date";

export interface ExtendedRollupSpec {
  relation: string;
  agg: ExtendedRollupAgg;
  prop?: string;
}

export const EXTENDED_ROLLUP_AGGS: readonly ExtendedRollupAgg[] = [
  "count",
  "sum",
  "avg",
  "min",
  "max",
  "percent_done",
  "show_original",
  "show_unique",
  "count_empty",
  "percent_checked",
  "earliest_date",
  "latest_date",
];

function extractRollupAnnotationRaw(doc: string): string | null {
  const at = doc.indexOf("@rollup(");
  if (at < 0) return null;
  let depth = 0;
  let inQuote: string | null = null;
  for (let i = at + 7; i < doc.length; i++) {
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
      if (depth === 0) return doc.slice(at + 8, i).trim();
    }
  }
  return null;
}

export function parseExtendedRollupSpec(field: FormField): ExtendedRollupSpec | null {
  const raw = extractRollupAnnotationRaw(field.doc || "");
  if (raw === null) {
    const base = rollupSpecOf(field);
    return base ? { ...base } : null;
  }
  let relation = "";
  let agg: ExtendedRollupAgg = "count";
  let prop: string | undefined;
  for (const part of raw.split(",")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim().toLowerCase();
    const v = part.slice(eq + 1).trim();
    if (k === "relation") relation = v;
    else if (k === "agg" && EXTENDED_ROLLUP_AGGS.includes(v as ExtendedRollupAgg)) {
      agg = v as ExtendedRollupAgg;
    } else if (k === "prop") prop = v;
  }
  return { relation, agg, prop };
}

function isCheckedPropValue(v: unknown): boolean {
  if (v === true) return true;
  if (v === undefined || v === null || v === false) return false;
  const s = String(v).trim().toLowerCase();
  return s === "true" || s === "yes" || s === "checked" || s === "1";
}

function extractDateCandidates(raw: unknown, edge: "earliest" | "latest"): { ms: number; iso: string } | null {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const range = splitDateRangeRaw(s);
  const target = range ? (edge === "earliest" ? range[0] : range[1]) : s;
  const ms = parseIsoDayMs(target);
  if (ms === null) return null;
  return { ms, iso: formatUtcIsoDay(ms) };
}

function aggregateNodes(items: TrackrNode[], propKey: string, aggRaw: string): FormulaVal {
  const agg = aggRaw || "count";
  if (agg === "count") return items.length;
  if (agg === "count_values") {
    const key = propKey || "title";
    let c = 0;
    for (const item of items) {
      const v = key === "title" ? item.title : item.props[key];
      if (v !== undefined && v !== null && String(v).trim() !== "") c++;
    }
    return c;
  }
  if (agg === "count_empty") {
    const key = propKey || "title";
    let empty = 0;
    for (const item of items) {
      const v = key === "title" ? item.title : item.props[key];
      if (v === undefined || v === null || String(v).trim() === "") empty++;
    }
    return empty;
  }
  if (agg === "count_done" || agg === "count_checked") {
    const key = propKey || "status";
    let done = 0;
    for (const item of items) {
      if (agg === "count_checked" ? isCheckedPropValue(item.props[key]) : isDonePropValue(item.props[key])) done++;
    }
    return done;
  }
  if (agg === "percent_done" || agg === "percent_checked") {
    if (items.length === 0) return 0;
    const key = propKey || (agg === "percent_checked" ? "done" : "status");
    let done = 0;
    for (const item of items) {
      if (agg === "percent_checked" ? isCheckedPropValue(item.props[key]) : isDonePropValue(item.props[key])) done++;
    }
    return Math.round((done / items.length) * 100);
  }
  if (agg === "join" || agg === "values" || agg === "show_original") {
    const key = propKey || "title";
    return items
      .map((item) => (key === "title" ? item.title : String(item.props[key] ?? "").trim()))
      .filter(Boolean)
      .join(", ");
  }
  if (agg === "show_unique") {
    const key = propKey || "title";
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of items) {
      const val = (key === "title" ? item.title : String(item.props[key] ?? "")).trim();
      if (!val) continue;
      const low = val.toLowerCase();
      if (seen.has(low)) continue;
      seen.add(low);
      out.push(val);
    }
    return out.join(", ");
  }
  if (agg === "earliest_date" || agg === "latest_date") {
    const key = propKey || "due";
    const edge = agg === "earliest_date" ? "earliest" : "latest";
    let best: { ms: number; iso: string } | null = null;
    for (const item of items) {
      const raw = key === "updated_at" ? item.updated_at : item.props[key];
      const cand = extractDateCandidates(raw, edge);
      if (!cand) continue;
      if (!best || (edge === "earliest" ? cand.ms < best.ms : cand.ms > best.ms)) {
        best = cand;
      }
    }
    return best ? best.iso : "";
  }
  const nums = items
    .map((item) => {
      const raw = item.props[propKey];
      return raw === undefined || raw === null || String(raw).trim() === "" ? NaN : toNumber(raw);
    })
    .filter((x) => Number.isFinite(x));
  if (nums.length === 0) return 0;
  if (agg === "sum") return nums.reduce((a, b) => a + b, 0);
  if (agg === "avg") return nums.reduce((a, b) => a + b, 0) / nums.length;
  if (agg === "min") return Math.min(...nums);
  if (agg === "max") return Math.max(...nums);
  return items.length;
}

export function evaluateRollup(
  node: TrackrNode,
  spec: RollupSpec | ExtendedRollupSpec,
  allNodes: TrackrNode[],
  _formsByModel?: Record<string, ModelForm>,
): ComputedResult {
  const relKey = spec.relation.trim();
  if (!relKey) return { display: "0", numeric: 0, kind: "rollup" };

  const linked = findRelatedNodes(node, relKey, allNodes);
  const agg = spec.agg as ExtendedRollupAgg;

  if (agg === "count") {
    return {
      display: String(linked.length),
      numeric: linked.length,
      kind: "rollup",
    };
  }

  if (agg === "count_empty") {
    const key = (spec.prop || "title").trim();
    let empty = 0;
    for (const item of linked) {
      const v = key === "title" ? item.title : item.props[key];
      if (v === undefined || v === null || String(v).trim() === "") empty++;
    }
    return {
      display: String(empty),
      numeric: empty,
      kind: "rollup",
    };
  }

  if (agg === "show_original") {
    const key = (spec.prop || "title").trim();
    const joined = linked
      .map((item) => (key === "title" ? item.title : String(item.props[key] ?? "").trim()))
      .filter(Boolean)
      .join(", ");
    return {
      display: joined,
      kind: "rollup",
    };
  }

  if (agg === "show_unique") {
    const key = (spec.prop || "title").trim();
    const seen = new Set<string>();
    const vals: string[] = [];
    for (const item of linked) {
      const val = (key === "title" ? item.title : String(item.props[key] ?? "")).trim();
      if (!val) continue;
      const low = val.toLowerCase();
      if (seen.has(low)) continue;
      seen.add(low);
      vals.push(val);
    }
    return {
      display: vals.join(", "),
      kind: "rollup",
    };
  }

  if (agg === "earliest_date" || agg === "latest_date") {
    const key = (spec.prop || "due").trim();
    const edge = agg === "earliest_date" ? "earliest" : "latest";
    let best: { ms: number; iso: string } | null = null;
    for (const item of linked) {
      const raw = key === "updated_at" ? item.updated_at : item.props[key];
      const cand = extractDateCandidates(raw, edge);
      if (!cand) continue;
      if (!best || (edge === "earliest" ? cand.ms < best.ms : cand.ms > best.ms)) {
        best = cand;
      }
    }
    return {
      display: best ? best.iso : "",
      kind: "rollup",
    };
  }

  if (agg === "percent_done" || agg === "percent_checked") {
    const propKey = (spec.prop || (agg === "percent_checked" ? "done" : "status")).trim();
    let doneCount = 0;
    for (const item of linked) {
      const v = item.props[propKey];
      if (agg === "percent_checked") {
        if (isCheckedPropValue(v)) doneCount++;
      } else if (v === true) {
        doneCount++;
      } else if (v !== undefined && DONE_VALUES.has(String(v).trim().toLowerCase())) {
        doneCount++;
      }
    }
    const pct = linked.length === 0 ? 0 : Math.round((doneCount / linked.length) * 100);
    return {
      display: `${pct}%`,
      numeric: pct,
      percent: pct,
      kind: "rollup",
    };
  }

  const propKey = (spec.prop || "").trim();
  // Blank values are skipped rather than counted as 0.
  const nums = linked
    .map((item) => {
      const raw = item.props[propKey];
      return raw === undefined || raw === null || String(raw).trim() === "" ? NaN : toNumber(raw);
    })
    .filter((x) => Number.isFinite(x));

  if (nums.length === 0) {
    return { display: "0", numeric: 0, kind: "rollup" };
  }

  let val = 0;
  if (agg === "sum") {
    val = nums.reduce((a, b) => a + b, 0);
  } else if (agg === "avg") {
    val = nums.reduce((a, b) => a + b, 0) / nums.length;
  } else if (agg === "min") {
    val = Math.min(...nums);
  } else if (agg === "max") {
    val = Math.max(...nums);
  }
  return {
    display: formatNumber(val),
    numeric: val,
    kind: "rollup",
  };
}

const computedResultCache = new WeakMap<
  readonly TrackrNode[],
  WeakMap<TrackrNode, Map<string, ComputedResult | null>>
>();
const activeComputedCycleGuard = new Set<string>();

export function evaluateComputedField(
  node: TrackrNode,
  field: FormField,
  allNodes: TrackrNode[],
  formsByModel?: Record<string, ModelForm>,
  compiledMeta?: CompiledFieldMeta,
): ComputedResult | null {
  const cacheKey = `${field.name}\0${field.doc ?? ""}`;
  let byNode = computedResultCache.get(allNodes);
  let byField = byNode?.get(node);
  if (byField && byField.has(cacheKey)) {
    return byField.get(cacheKey) ?? null;
  }

  const cycleKey = `${node.id}:${field.name}`;
  if (activeComputedCycleGuard.has(cycleKey)) {
    return { display: "", error: "Circular formula reference", kind: "formula" };
  }

  activeComputedCycleGuard.add(cycleKey);
  let res: ComputedResult | null = null;
  try {
    const fExpr = compiledMeta !== undefined ? compiledMeta.formulaExpr : formulaExprOf(field);
    if (fExpr !== null) {
      res = evaluateFormula(node, fExpr, allNodes, formsByModel);
    } else {
      const rSpec =
        compiledMeta !== undefined ? compiledMeta.parsedRollupSpec : parseExtendedRollupSpec(field);
      if (rSpec !== null) {
        res = evaluateRollup(node, rSpec, allNodes, formsByModel);
      }
    }
  } finally {
    activeComputedCycleGuard.delete(cycleKey);
  }

  if (!byNode) {
    byNode = new WeakMap();
    computedResultCache.set(allNodes, byNode);
  }
  if (!byField) {
    byField = new Map();
    byNode.set(node, byField);
  }
  byField.set(cacheKey, res);
  return res;
}

interface FilterScriptContext {
  allNodes?: TrackrNode[];
  /** Lets scripts read formula/rollup fields of the items' models. */
  formsByModel?: Record<string, ModelForm>;
  resolveField?: (node: TrackrNode, name: string) => FormulaVal;
  /** Signed-in username for me() / user(). */
  currentUser?: string;
  /** Host page for self() / page() / self_id() / page_id(). */
  hostNode?: { id: number; title: string };
}

type CompiledFilterScript =
  | { ok: true; empty?: boolean; test: (node: TrackrNode, ctx?: FilterScriptContext) => boolean }
  | { ok: false; error: string };

function stripScriptComments(raw: string): string {
  // Remove // line comments outside string literals
  let out = "";
  let inQuote: string | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inQuote) {
      out += ch;
      if (ch === "\\" && i + 1 < raw.length) {
        out += raw[++i];
      } else if (ch === inQuote) {
        inQuote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inQuote = ch;
      out += ch;
      continue;
    }
    if (ch === "/" && raw[i + 1] === "/") {
      while (i < raw.length && raw[i] !== "\n") i++;
      if (i < raw.length) out += "\n";
      continue;
    }
    out += ch;
  }
  return out;
}

const BUILTIN_FIELDS = new Set(["title", "body", "body_md", "notes", "kind", "id", "updated_at", "models", "page"]);

function resolveFilterVar(
  node: TrackrNode,
  name: string,
  ctx?: FilterScriptContext,
): FormulaVal {
  if (ctx?.resolveField && !BUILTIN_FIELDS.has(name.toLowerCase())) {
    const custom = ctx.resolveField(node, name);
    if (custom !== null && custom !== undefined) return custom;
  }
  return readNodeField(node, name, ctx);
}

export function compileFilterScript(rawScript: string): CompiledFilterScript {
  const cleaned = stripScriptComments(rawScript).trim();
  if (!cleaned) {
    return { ok: true, empty: true, test: () => true };
  }
  const compiled = compileExpr(cleaned);
  if (!compiled.ok) return { ok: false, error: compiled.error };
  // Dry-run once with blank fields so errors such as a report-only sum() show up now.
  try {
    compiled.expr.run({ resolveVar: () => null });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  return {
    ok: true,
    test: (node, ctx) => {
      try {
        return isTruthy(
          compiled.expr.run({
            node,
            allNodes: ctx?.allNodes,
            currentUser: ctx?.currentUser,
            hostNode: ctx?.hostNode,
            resolveVar: (name) => resolveFilterVar(node, name, ctx),
          }),
        );
      } catch {
        return false;
      }
    },
  };
}

function formatFilterFieldRef(field: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(field) ? field : `prop(${JSON.stringify(field)})`;
}

export function filtersToScript(filters: BaseFilter[]): string {
  const groups: string[][] = [];
  let cur: string[] = [];
  for (const f of filters) {
    if (f.disabled) continue;
    if (cur.length > 0 && f.join === "or") {
      groups.push(cur);
      cur = [];
    }
    const ref = formatFilterFieldRef(f.field);
    const trimmed = (f.value ?? "").trim();
    const qVal = JSON.stringify(f.value ?? "");
    const numVal = Number(f.value);
    const isNum = trimmed !== "" && Number.isFinite(numVal);
    const isTodayLit = trimmed.toLowerCase() === "today";
    const isUserLit = /^\{\{\s*user\s*\}\}$/i.test(trimmed);
    const isSelfLit = /^\{\{\s*(?:self|page)\s*\}\}$/i.test(trimmed);
    const isSelfIdLit = /^\{\{\s*(?:self|page)\.id\s*\}\}$/i.test(trimmed);
    const cmpRhs = isNum
      ? numVal
      : isTodayLit
        ? "today()"
        : isUserLit
          ? "me()"
          : isSelfLit
            ? "self()"
            : isSelfIdLit
              ? "self_id()"
              : qVal;
    if (f.op === "is_empty") cur.push(`empty(${ref})`);
    else if (f.op === "is_not_empty") cur.push(`filled(${ref})`);
    else if (f.op === "is_today") cur.push(`is_today(${ref})`);
    else if (f.op === "is_overdue") cur.push(`is_overdue(${ref})`);
    else if (f.op === "is_today_or_overdue") cur.push(`(is_today(${ref}) || is_overdue(${ref}))`);
    else if (f.op === "this_week") cur.push(`this_week(${ref})`);
    else if (f.op === "this_month") cur.push(`this_month(${ref})`);
    else if (f.op === "last_week") cur.push(`last_week(${ref})`);
    else if (f.op === "last_month") cur.push(`last_month(${ref})`);
    else if (f.op === "is") cur.push(`${ref} == ${cmpRhs}`);
    else if (f.op === "is_not") cur.push(`${ref} != ${cmpRhs}`);
    else if (f.op === "is_any_of" || f.op === "is_none_of") {
      const vals = (f.value ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (vals.length > 0) {
        const op = f.op === "is_any_of" ? "==" : "!=";
        const joiner = f.op === "is_any_of" ? " || " : " && ";
        const expr = vals.map((v) => `${ref} ${op} ${JSON.stringify(v)}`).join(joiner);
        cur.push(vals.length > 1 ? `(${expr})` : expr);
      }
    } else if (f.op === "contains") cur.push(`contains(${ref}, ${qVal})`);
    else if ((f.op as string) === "does_not_contain") cur.push(`!contains(${ref}, ${qVal})`);
    else if (f.op === "gt" || f.op === "after") cur.push(`${ref} > ${cmpRhs}`);
    else if (f.op === "lt" || f.op === "before") cur.push(`${ref} < ${cmpRhs}`);
    else if ((f.op as string) === "gte" || (f.op as string) === ">=") cur.push(`${ref} >= ${cmpRhs}`);
    else if ((f.op as string) === "lte" || (f.op as string) === "<=") cur.push(`${ref} <= ${cmpRhs}`);
  }
  if (cur.length > 0) groups.push(cur);
  return groups.map((g) => (g.length > 1 && groups.length > 1 ? `(${g.join(" && ")})` : g.join(" && "))).join(" || ");
}
