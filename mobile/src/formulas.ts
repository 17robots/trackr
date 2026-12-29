// Safe expression evaluator, column summaries, and highlight rule evaluation for Trackr Mobile.
// Ported from web/src/formulas.ts and web/src/collection/highlightRules.ts.

import { matchesSavedFilters, PAGE_VIEW_LABELS, parseDateExpr, systemClock } from "./filterEval";
import {
  pad2,
  pageViewOf,
  parseCheckboxValue,
  todayIso,
  type BaseFilter,
  type BaseFilterOp,
  type FormField,
  type ModelForm,
  type PropValue,
  type RollupAgg,
  type TrackrNode,
} from "./types";

export type { RollupAgg } from "./types";

export type FormulaVal = number | string | boolean | null;

export const ROLLUP_AGG_DEFS: ReadonlyArray<{ agg: RollupAgg; label: string; needsProp: boolean }> = [
  { agg: "count", label: "Count", needsProp: false },
  { agg: "sum", label: "Sum", needsProp: true },
  { agg: "avg", label: "Average", needsProp: true },
  { agg: "min", label: "Min", needsProp: true },
  { agg: "max", label: "Max", needsProp: true },
  { agg: "percent_done", label: "% Done", needsProp: true },
  { agg: "show_original", label: "Show original", needsProp: true },
  { agg: "show_unique", label: "Show unique", needsProp: true },
  { agg: "count_empty", label: "Count empty", needsProp: true },
  { agg: "percent_checked", label: "% Checked", needsProp: true },
  { agg: "earliest_date", label: "Earliest date", needsProp: true },
  { agg: "latest_date", label: "Latest date", needsProp: true },
];

export interface RollupSpec {
  relation: string;
  agg: RollupAgg;
  prop?: string;
}

export interface ComputedResult {
  display: string;
  numeric?: number;
  percent?: number;
  kind: "formula" | "rollup";
  error?: string;
}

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
  nodesById?: Map<number, TrackrNode>;
  formsByModel?: Record<string, ModelForm>;
  collectionNameByNodeId?: ReadonlyMap<number, string>;
  currentUsername?: string;
  currencySymbol?: string;
  /** Internal cycle-detection stack for formula-to-formula / rollup references. */
  _visiting?: Set<string>;
}

const MAX_EXPR_DEPTH = 64;
const MAX_REGEX_PATTERN_LEN = 200;
const MAX_REGEX_INPUT_LEN = 4096;
const MAX_REGEX_QUANTIFIERS = 16;
const MAX_REGEX_BOUNDED_REPEAT = 64;

const PLAIN_LITERAL_BRANCH_RE = /^[A-Za-z0-9 _.,:@/-]+$/;

function areDisjointLiteralBranches(branches: string[]): boolean {
  if (branches.length < 2) return true;
  const lowered: string[] = [];
  for (const b of branches) {
    if (!b || !PLAIN_LITERAL_BRANCH_RE.test(b)) return false;
    lowered.push(b.toLowerCase());
  }
  // Prefix-free code check: if no literal branch is a prefix of any other branch,
  // at most one branch can match at any position (zero exponential backtracking).
  lowered.sort();
  for (let i = 0; i < lowered.length - 1; i++) {
    if (lowered[i + 1].startsWith(lowered[i])) return false;
  }
  return true;
}

/**
 * ReDoS guard (SEC-18 / MOB-SEC-07): rejects overly long patterns, backreferences,
 * nested quantifiers (including `?` and `{m,n}` inside quantified groups), quantified groups
 * with overlapping/ambiguous alternations (e.g. `(a|a)+`, `(a|ab)+`, `(?:a|ab)+`),
 * adjacent quantifiers, huge bounded repeats, and excessive total quantifier counts.
 */
export function isSafeRegexPattern(pat: string): boolean {
  if (!pat || pat.length > MAX_REGEX_PATTERN_LEN) return false;

  interface GroupFrame {
    hasQuantifier: boolean;
    hasUnsafeAlt: boolean;
    hasAlternation: boolean;
    currentBranch: string;
    branches: string[];
    branchOpaque: boolean;
  }

  const makeFrame = (): GroupFrame => ({
    hasQuantifier: false,
    hasUnsafeAlt: false,
    hasAlternation: false,
    currentBranch: "",
    branches: [],
    branchOpaque: false,
  });

  const stack: GroupFrame[] = [makeFrame()];
  let inClass = false;
  let totalQuantifiers = 0;
  let lastTokenWasQuantifier = false;
  let lastTokenWasLazy = false;

  const parseBraceQuantifier = (start: number): { end: number; maxRepeat: number } | null => {
    const close = pat.indexOf("}", start + 1);
    if (close <= start + 1) return null;
    const inner = pat.slice(start + 1, close);
    const m = /^(\d+)(?:,(\d*))?$/.exec(inner);
    if (!m) return null;
    const min = Number(m[1]);
    const max = m[2] === undefined ? min : m[2] === "" ? Infinity : Number(m[2]);
    if (!Number.isFinite(min) || min > MAX_REGEX_BOUNDED_REPEAT) return null;
    if (Number.isFinite(max) && (max > MAX_REGEX_BOUNDED_REPEAT || max < min)) return null;
    return { end: close, maxRepeat: max };
  };

  for (let i = 0; i < pat.length; i++) {
    const ch = pat[i];
    const top = stack[stack.length - 1];

    if (ch === "\\") {
      if (i + 1 >= pat.length) return false;
      const next = pat[i + 1];
      // Reject backreferences \1..\9 outside character classes
      if (!inClass && next >= "1" && next <= "9") return false;
      if (!inClass) {
        top.branchOpaque = true;
        lastTokenWasQuantifier = false;
        lastTokenWasLazy = false;
      }
      i++;
      continue;
    }

    if (inClass) {
      if (ch === "]") {
        inClass = false;
        lastTokenWasQuantifier = false;
        lastTokenWasLazy = false;
      }
      continue;
    }

    if (ch === "[") {
      inClass = true;
      top.branchOpaque = true;
      lastTokenWasQuantifier = false;
      lastTokenWasLazy = false;
      continue;
    }

    if (ch === "(") {
      if (stack.length > 16) return false;
      top.branchOpaque = true;
      stack.push(makeFrame());
      lastTokenWasQuantifier = false;
      lastTokenWasLazy = false;
      // Skip non-capturing / lookaround / named-group prefix like (?:, (?=, (?!, (?<=, (?<!, (?<name>
      if (pat[i + 1] === "?") {
        const p2 = pat[i + 2];
        if (p2 === ":" || p2 === "=" || p2 === "!") {
          i += 2;
        } else if (p2 === "<") {
          const p3 = pat[i + 3];
          if (p3 === "=" || p3 === "!") {
            i += 3;
          } else {
            const gt = pat.indexOf(">", i + 3);
            if (gt > i + 3) {
              i = gt;
            } else {
              return false;
            }
          }
        } else {
          return false;
        }
      }
      continue;
    }

    if (ch === "|") {
      top.hasAlternation = true;
      top.branches.push(top.branchOpaque ? "\0" : top.currentBranch);
      top.currentBranch = "";
      top.branchOpaque = false;
      lastTokenWasQuantifier = false;
      lastTokenWasLazy = false;
      continue;
    }

    if (ch === ")") {
      if (stack.length <= 1) return false;
      const closed = stack.pop()!;
      const parent = stack[stack.length - 1];

      let closedHasUnsafeAlt = closed.hasUnsafeAlt;
      if (closed.hasAlternation) {
        closed.branches.push(closed.branchOpaque ? "\0" : closed.currentBranch);
        if (!areDisjointLiteralBranches(closed.branches)) {
          closedHasUnsafeAlt = true;
        }
      }

      const next = pat[i + 1];
      let repeatingOuter = false;
      let optionalOuter = false;

      if (next === "+" || next === "*") {
        repeatingOuter = true;
      } else if (next === "?") {
        optionalOuter = true;
      } else if (next === "{") {
        const close = pat.indexOf("}", i + 2);
        if (close > i + 2 && /^\d+(?:,\d*)?$/.test(pat.slice(i + 2, close))) {
          const parsed = parseBraceQuantifier(i + 1);
          if (!parsed) return false;
          if (parsed.maxRepeat > 1) repeatingOuter = true;
          else optionalOuter = true;
        }
      }

      if (repeatingOuter) {
        if (closed.hasQuantifier || closedHasUnsafeAlt) return false;
      }

      if (closed.hasQuantifier || repeatingOuter || optionalOuter) {
        parent.hasQuantifier = true;
      }
      if (closedHasUnsafeAlt) {
        parent.hasUnsafeAlt = true;
      }

      lastTokenWasQuantifier = false;
      lastTokenWasLazy = false;
      continue;
    }

    if (ch === "+" || ch === "*") {
      if (lastTokenWasQuantifier || lastTokenWasLazy) return false;
      totalQuantifiers++;
      if (totalQuantifiers > MAX_REGEX_QUANTIFIERS) return false;
      top.hasQuantifier = true;
      top.branchOpaque = true;
      lastTokenWasQuantifier = true;
      lastTokenWasLazy = false;
      continue;
    }

    if (ch === "?") {
      if (lastTokenWasLazy) return false;
      if (lastTokenWasQuantifier) {
        // Lazy modifier after +, *, ?, or {...}
        lastTokenWasQuantifier = false;
        lastTokenWasLazy = true;
        continue;
      }
      // Quantifier `?` (0 or 1) counts as a quantifier inside groups
      totalQuantifiers++;
      if (totalQuantifiers > MAX_REGEX_QUANTIFIERS) return false;
      top.hasQuantifier = true;
      top.branchOpaque = true;
      lastTokenWasQuantifier = true;
      lastTokenWasLazy = false;
      continue;
    }

    if (ch === "{") {
      const close = pat.indexOf("}", i + 1);
      if (close > i + 1 && /^\d+(?:,\d*)?$/.test(pat.slice(i + 1, close))) {
        if (lastTokenWasQuantifier || lastTokenWasLazy) return false;
        const parsed = parseBraceQuantifier(i);
        if (!parsed) return false;
        totalQuantifiers++;
        if (totalQuantifiers > MAX_REGEX_QUANTIFIERS) return false;
        top.hasQuantifier = true;
        top.branchOpaque = true;
        lastTokenWasQuantifier = true;
        lastTokenWasLazy = false;
        i = parsed.end;
        continue;
      }
      top.branchOpaque = true;
      lastTokenWasQuantifier = false;
      lastTokenWasLazy = false;
      continue;
    }

    if (ch === "." || ch === "^" || ch === "$") {
      top.branchOpaque = true;
    } else if (!top.branchOpaque) {
      top.currentBranch += ch;
    }
    lastTokenWasQuantifier = false;
    lastTokenWasLazy = false;
  }

  return !inClass && stack.length === 1;
}

function extractBalancedAnnotation(doc: string, tag: string): string | null {
  if (!doc) return null;
  const idx = doc.indexOf(`${tag}(`);
  if (idx < 0) return null;
  let start = idx + tag.length + 1;
  let depth = 1;
  let inQuote: string | null = null;
  for (let i = start; i < doc.length; i++) {
    const ch = doc[i];
    if (inQuote) {
      if (ch === "\\" && i + 1 < doc.length) {
        i++;
      } else if (ch === inQuote) {
        inQuote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inQuote = ch;
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return doc.slice(start, i).trim();
    }
  }
  return null;
}

const FORMULA_DOC_CACHE_MAX = 512;
const formulaExprDocCache = new Map<string, string | null>();
const rollupSpecDocCache = new Map<string, RollupSpec | null>();

export function formulaExprOf(field: Pick<FormField, "doc">): string | null {
  const doc = field.doc || "";
  if (!doc) return null;
  const hit = formulaExprDocCache.get(doc);
  if (hit !== undefined) return hit;
  const parsed = extractBalancedAnnotation(doc, "@formula");
  if (formulaExprDocCache.size >= FORMULA_DOC_CACHE_MAX) {
    formulaExprDocCache.clear();
  }
  formulaExprDocCache.set(doc, parsed);
  return parsed;
}

const VALID_ROLLUP_AGGS: RollupAgg[] = [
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

export function rollupSpecOf(field: Pick<FormField, "doc">): RollupSpec | null {
  const doc = field.doc || "";
  if (!doc) return null;
  const hit = rollupSpecDocCache.get(doc);
  if (hit !== undefined) return hit;
  const raw = extractBalancedAnnotation(doc, "@rollup");
  if (raw === null) {
    if (rollupSpecDocCache.size >= FORMULA_DOC_CACHE_MAX) {
      rollupSpecDocCache.clear();
    }
    rollupSpecDocCache.set(doc, null);
    return null;
  }
  let relation = "";
  let agg: RollupAgg = "count";
  let prop: string | undefined;
  for (const part of raw.split(",")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim().toLowerCase();
    const v = part.slice(eq + 1).trim();
    if (k === "relation") relation = v;
    else if (k === "agg" && VALID_ROLLUP_AGGS.includes(v as RollupAgg)) agg = v as RollupAgg;
    else if (k === "prop") prop = v;
  }
  const parsed: RollupSpec = { relation, agg, prop };
  if (rollupSpecDocCache.size >= FORMULA_DOC_CACHE_MAX) {
    rollupSpecDocCache.clear();
  }
  rollupSpecDocCache.set(doc, parsed);
  return parsed;
}

export function isComputedField(field: Pick<FormField, "doc">): boolean {
  return formulaExprOf(field) !== null || rollupSpecOf(field) !== null;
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
    /^(\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?)\s*(?:\.\.|->|→|—|–|to)\s*(\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?)$/i,
  );
  if (!m) return null;
  return [m[1].trim(), m[2].trim()];
}

export function parseIsoDayMs(raw: FormulaVal | undefined): number | null {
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

export function formatUtcIsoDay(ms: number): string {
  const dt = new Date(ms);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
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

export function clampDigits(v: FormulaVal | undefined, fallback: number, max = 6): number {
  if (v === undefined) return fallback;
  const n = toFormulaNumber(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(max, Math.trunc(n)));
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
  "rollup",
  "children_rollup",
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
  private depth = 0;

  constructor(private tokens: Token[]) {}

  private enterDepth(): void {
    this.depth++;
    if (this.depth > MAX_EXPR_DEPTH) {
      throw new Error("Expression exceeds maximum nesting depth");
    }
  }

  private leaveDepth(): void {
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
        this.leaveDepth();
      }
    }
    if (this.isOp("!")) {
      this.next();
      this.enterDepth();
      try {
        return { t: "not", e: this.parseUnary() };
      } finally {
        this.leaveDepth();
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
        this.leaveDepth();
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
          if (!FUNCTIONS.has(t.value.toLowerCase())) {
            throw new Error(`Unknown function "${t.value}"`);
          }
          return { t: "call", name: t.value.toLowerCase(), args };
        } finally {
          this.leaveDepth();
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

interface NodeTreeIndex {
  byId: Map<number, TrackrNode>;
  byParent: Map<number, TrackrNode[]>;
  reverseRelByKey: Map<string, Map<number, TrackrNode[]>>;
}

const nodeTreeIndexCache = new WeakMap<readonly TrackrNode[], NodeTreeIndex>();

export function getNodeTreeIndex(allNodes: readonly TrackrNode[]): NodeTreeIndex {
  const hit = nodeTreeIndexCache.get(allNodes);
  if (hit) return hit;
  const byId = new Map<number, TrackrNode>();
  const byParent = new Map<number, TrackrNode[]>();
  for (const n of allNodes) {
    byId.set(n.id, n);
    if (n.parent_id !== null) {
      let kids = byParent.get(n.parent_id);
      if (!kids) {
        kids = [];
        byParent.set(n.parent_id, kids);
      }
      kids.push(n);
    }
  }
  const idx: NodeTreeIndex = { byId, byParent, reverseRelByKey: new Map() };
  nodeTreeIndexCache.set(allNodes, idx);
  return idx;
}

function parseIdListProp(raw: unknown): number[] {
  if (raw === undefined || raw === null || raw === "" || typeof raw === "boolean") return [];
  if (typeof raw === "number") return Number.isFinite(raw) ? [raw] : [];
  return String(raw)
    .split(/[,\s]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
}

function getReverseRelationMap(allNodes: readonly TrackrNode[], relKey: string): Map<number, TrackrNode[]> {
  const idx = getNodeTreeIndex(allNodes);
  let rev = idx.reverseRelByKey.get(relKey);
  if (rev) return rev;
  rev = new Map<number, TrackrNode[]>();
  for (const n of allNodes) {
    const raw = n.props?.[relKey];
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

function findRelatedNodes(node: TrackrNode, relKey: string, allNodes: readonly TrackrNode[]): TrackrNode[] {
  const seen = new Set<number>();
  const out: TrackrNode[] = [];
  const { byId } = getNodeTreeIndex(allNodes);

  for (const targetId of parseIdListProp(node.props?.[relKey])) {
    if (targetId === node.id || seen.has(targetId)) continue;
    const hit = byId.get(targetId);
    if (hit) {
      seen.add(hit.id);
      out.push(hit);
    }
  }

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

const ROLLUP_DONE_VALUES = new Set([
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

function isDonePropValue(v: unknown): boolean {
  if (v === true) return true;
  if (v === undefined || v === null || v === false) return false;
  return ROLLUP_DONE_VALUES.has(String(v).trim().toLowerCase());
}

function aggregateNodes(items: TrackrNode[], propKey: string, aggRaw: string): FormulaVal {
  const agg = aggRaw || "count";
  if (agg === "count") return items.length;
  if (agg === "count_values") {
    const key = propKey || "title";
    let c = 0;
    for (const item of items) {
      const v = key === "title" ? item.title : item.props?.[key];
      if (v !== undefined && v !== null && String(v).trim() !== "") c++;
    }
    return c;
  }
  if (agg === "count_done" || agg === "count_checked") {
    const key = propKey || "status";
    let done = 0;
    for (const item of items) {
      if (isDonePropValue(item.props?.[key])) done++;
    }
    return done;
  }
  if (agg === "percent_done" || agg === "percent_checked") {
    if (items.length === 0) return 0;
    const key = propKey || "status";
    let done = 0;
    for (const item of items) {
      if (isDonePropValue(item.props?.[key])) done++;
    }
    return Math.round((done / items.length) * 100);
  }
  if (agg === "join" || agg === "values") {
    const key = propKey || "title";
    return items
      .map((item) => (key === "title" ? item.title : String(item.props?.[key] ?? "").trim()))
      .filter(Boolean)
      .join(", ");
  }
  const nums = items
    .map((item) => {
      const raw = item.props?.[propKey];
      return raw === undefined || raw === null || String(raw).trim() === "" ? NaN : toFormulaNumber(raw);
    })
    .filter((x) => Number.isFinite(x));
  if (nums.length === 0) return 0;
  if (agg === "sum") return nums.reduce((a, b) => a + b, 0);
  if (agg === "avg") return nums.reduce((a, b) => a + b, 0) / nums.length;
  if (agg === "min") return Math.min(...nums);
  if (agg === "max") return Math.max(...nums);
  return items.length;
}

export function readNodeField(node: TrackrNode, name: string, ctx?: FormulaContext): FormulaVal {
  const low = name.toLowerCase();
  if (low === "title") return node.title;
  if (low === "body" || low === "body_md" || low === "notes") return node.body_md;
  if (low === "kind") return node.kind;
  if (low === "id") return node.id;
  if (low === "updated_at") return node.updated_at;
  if (low === "models") return node.models.join(", ");
  if (low === "view") return PAGE_VIEW_LABELS[pageViewOf(node)];
  if (low === "page") {
    if (node.parent_id === null) return "Root";
    if (ctx?.nodesById) return ctx.nodesById.get(node.parent_id)?.title ?? "Workspace";
    if (!ctx?.allNodes) return "Root";
    return getNodeTreeIndex(ctx.allNodes).byId.get(node.parent_id)?.title ?? "Workspace";
  }
  if (low === "collection") {
    const colName = ctx?.collectionNameByNodeId?.get(node.id);
    if (colName !== undefined) return colName;
    if (node.parent_id !== null) {
      if (ctx?.nodesById) return ctx.nodesById.get(node.parent_id)?.title ?? "Workspace";
      if (ctx?.allNodes) return getNodeTreeIndex(ctx.allNodes).byId.get(node.parent_id)?.title ?? "Workspace";
    }
    const tag = typeof node.props?._collection === "string" ? node.props._collection.trim() : "";
    return tag || "Root";
  }
  if (ctx?.formsByModel) {
    const computed = computedFieldValue(
      node,
      name,
      ctx.allNodes ?? [],
      ctx.formsByModel,
      ctx.currentUsername,
      ctx._visiting,
    );
    if (computed !== undefined) return computed;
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

function evalNode(e: ExprNode, node: TrackrNode, ctx?: FormulaContext, depth = 0): FormulaVal {
  if (depth > MAX_EXPR_DEPTH) {
    throw new Error("Expression evaluation depth limit exceeded");
  }
  switch (e.t) {
    case "lit":
      return e.v;
    case "var":
      return readNodeField(node, e.name, ctx);
    case "not":
      return !isTruthy(evalNode(e.e, node, ctx, depth + 1));
    case "neg": {
      const v = evalNode(e.e, node, ctx, depth + 1);
      const n = toFormulaNumber(v);
      return isBlank(v) || !Number.isFinite(n) ? null : -n;
    }
    case "bin": {
      const l = evalNode(e.l, node, ctx, depth + 1);
      if (e.op === "||") return isTruthy(l) ? l : evalNode(e.r, node, ctx, depth + 1);
      if (e.op === "&&") return isTruthy(l) ? evalNode(e.r, node, ctx, depth + 1) : l;
      const r = evalNode(e.r, node, ctx, depth + 1);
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
        const cond = e.args[0] ? evalNode(e.args[0], node, ctx, depth + 1) : null;
        const branch = isTruthy(cond) ? e.args[1] : e.args[2];
        return branch ? evalNode(branch, node, ctx, depth + 1) : null;
      }
      const args = e.args.map((a) => evalNode(a, node, ctx, depth + 1));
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
    if (!isSafeRegexPattern(pat)) return false;
    const input = String(a0 ?? "").slice(0, MAX_REGEX_INPUT_LEN);
    try {
      return new RegExp(pat, "i").test(input);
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
  if (fn === "rollup") {
    if (!ctx?.allNodes) return 0;
    const relKey = String(a0 ?? "").trim();
    if (!relKey) return 0;
    const linked = findRelatedNodes(node, relKey, ctx.allNodes);
    const hasThird = args.length >= 3 && !isBlank(args[2]);
    const propKey = hasThird ? String(args[1] ?? "").trim() : "";
    const agg = (hasThird ? String(args[2] ?? "") : String(args[1] ?? "count")).trim().toLowerCase();
    return aggregateNodes(linked, propKey, agg);
  }
  if (fn === "children_rollup") {
    if (!ctx?.allNodes) return 0;
    const children = getNodeTreeIndex(ctx.allNodes).byParent.get(node.id) ?? [];
    const hasSecond = args.length >= 2 && !isBlank(args[1]);
    const propKey = hasSecond ? String(args[0] ?? "").trim() : "";
    const agg = (hasSecond ? String(args[1] ?? "") : String(args[0] ?? "count")).trim().toLowerCase();
    return aggregateNodes(children, propKey, agg);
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

/* ---------------- Column Summaries ---------------- */

export interface ColumnSummaryOptions {
  allNodes?: readonly TrackrNode[];
  formsByModel?: Record<string, ModelForm>;
  currentUsername?: string;
}

function readSummaryRaw(
  node: TrackrNode,
  field: string,
  opts?: ColumnSummaryOptions,
): PropValue | undefined {
  if (field === "title") return node.title;
  if (field === "updated_at") return node.updated_at;
  if (opts?.formsByModel) {
    for (const m of node.models) {
      const f = opts.formsByModel[m]?.fields.find((fld) => fld.name === field);
      if (!f || !isComputedField(f)) continue;
      const res = evaluateComputedField(
        node,
        f,
        opts.allNodes ?? [],
        opts.formsByModel,
        opts.currentUsername,
      );
      if (!res || res.error || res.display === "") return undefined;
      if (
        res.numeric !== undefined &&
        res.percent === undefined &&
        res.display === formatFormulaNumber(res.numeric)
      ) {
        return res.numeric;
      }
      return res.display;
    }
  }
  return node.props?.[field];
}

/** Parses numbers, currency/percent strings, and human durations ("2h 30m" -> 2.5, "90m" -> 1.5, "1.5h" -> 1.5). */
function parseColumnSummaryNumber(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return NaN;
  const cleaned = trimmed.replace(/[$€£¥,%\s]/g, "");
  if (cleaned !== "") {
    const plain = Number(cleaned);
    if (Number.isFinite(plain)) return plain;
  }
  const hm =
    /^(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?(?:\s*(\d+(?:\.\d+)?)\s*m(?:ins?|inutes?)?)?$/i.exec(
      trimmed,
    );
  if (hm) {
    const hrs = Number(hm[1]);
    const mins = hm[2] ? Number(hm[2]) : 0;
    if (Number.isFinite(hrs) && Number.isFinite(mins)) return hrs + mins / 60;
  }
  const mm = /^(\d+(?:\.\d+)?)\s*m(?:ins?|inutes?)?$/i.exec(trimmed);
  if (mm) {
    const mins = Number(mm[1]);
    if (Number.isFinite(mins)) return mins / 60;
  }
  return NaN;
}

export function computeColumnSummary(
  rows: TrackrNode[],
  field: string,
  agg: ColumnSummaryAgg,
  opts?: ColumnSummaryOptions,
): string {
  if (agg === "none") return "";
  if (agg === "count") return `${rows.length}`;

  const rawVals = rows.map((n) => readSummaryRaw(n, field, opts));
  const vals = rawVals.map((raw) => (raw === undefined || raw === null ? "" : String(raw).trim()));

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
    const checked = rawVals.filter((raw) => parseCheckboxValue(raw)).length;
    if (agg === "checked") return `${checked}/${rows.length} checked`;
    const pct = rows.length > 0 ? Math.round((checked / rows.length) * 100) : 0;
    return `${pct}% checked`;
  }

  const nums = vals.map(parseColumnSummaryNumber).filter((n) => Number.isFinite(n));

  if (nums.length === 0) return "--";
  if (agg === "sum") {
    const s = nums.reduce((a, b) => a + b, 0);
    return `Sum ${Number.isInteger(s) ? s : s.toFixed(2)}`;
  }
  if (agg === "avg") {
    const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
    return `Avg ${avg.toFixed(1)}`;
  }
  if (agg === "min") {
    const mn = Math.min(...nums);
    return `Min ${Number.isInteger(mn) ? mn : Number(mn.toFixed(2))}`;
  }
  if (agg === "max") {
    const mx = Math.max(...nums);
    return `Max ${Number.isInteger(mx) ? mx : Number(mx.toFixed(2))}`;
  }
  return "";
}

export function evaluateRollup(
  node: TrackrNode,
  spec: RollupSpec,
  allNodes: readonly TrackrNode[],
  formsByModel?: Record<string, ModelForm>,
  currentUsername?: string,
  _visiting?: Set<string>,
): ComputedResult {
  const relKey = spec.relation.trim();
  if (!relKey) return { display: "0", numeric: 0, kind: "rollup" };

  const linked = findRelatedNodes(node, relKey, allNodes);

  if (spec.agg === "count") {
    return {
      display: String(linked.length),
      numeric: linked.length,
      kind: "rollup",
    };
  }

  const readLinkedVal = (item: TrackrNode, propKey: string): FormulaVal | undefined => {
    if (formsByModel && propKey) {
      const comp = computedFieldValue(
        item,
        propKey,
        allNodes,
        formsByModel,
        currentUsername,
        _visiting,
      );
      if (comp !== undefined) return comp;
    }
    const raw = item.props?.[propKey];
    return raw === undefined ? undefined : raw;
  };

  if (spec.agg === "percent_done") {
    const propKey = (spec.prop || "status").trim();
    let doneCount = 0;
    for (const item of linked) {
      if (isDonePropValue(readLinkedVal(item, propKey))) doneCount++;
    }
    const pct = linked.length === 0 ? 0 : Math.round((doneCount / linked.length) * 100);
    return {
      display: `${pct}%`,
      numeric: pct,
      percent: pct,
      kind: "rollup",
    };
  }

  if (spec.agg === "percent_checked") {
    const propKey = (spec.prop || "done").trim();
    let checkedCount = 0;
    for (const item of linked) {
      const raw = readLinkedVal(item, propKey);
      if (parseCheckboxValue(raw === null ? undefined : raw)) checkedCount++;
    }
    const pct = linked.length === 0 ? 0 : Math.round((checkedCount / linked.length) * 100);
    return {
      display: `${pct}%`,
      numeric: pct,
      percent: pct,
      kind: "rollup",
    };
  }

  if (spec.agg === "show_original" || spec.agg === "show_unique") {
    const propKey = (spec.prop || "").trim();
    const vals: string[] = [];
    const seen = new Set<string>();
    for (const item of linked) {
      const raw = propKey && propKey !== "title" ? readLinkedVal(item, propKey) : item.title;
      const text = raw === undefined || raw === null ? "" : String(raw).trim();
      if (!text) continue;
      if (spec.agg === "show_unique") {
        const key = text.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
      }
      vals.push(text);
    }
    return {
      display: vals.join(", "),
      numeric: vals.length,
      kind: "rollup",
    };
  }

  if (spec.agg === "count_empty") {
    const propKey = (spec.prop || "").trim();
    let emptyCount = 0;
    for (const item of linked) {
      const raw = propKey && propKey !== "title" ? readLinkedVal(item, propKey) : item.title;
      const text = raw === undefined || raw === null ? "" : String(raw).trim();
      if (!text) emptyCount++;
    }
    return {
      display: String(emptyCount),
      numeric: emptyCount,
      kind: "rollup",
    };
  }

  if (spec.agg === "earliest_date" || spec.agg === "latest_date") {
    const propKey = (spec.prop || "").trim();
    const dates: string[] = [];
    for (const item of linked) {
      const raw =
        propKey === "updated_at"
          ? item.updated_at
          : propKey
            ? readLinkedVal(item, propKey)
            : undefined;
      if (raw === undefined || raw === null) continue;
      const m = String(raw).trim().match(/(\d{4}-\d{2}-\d{2})/);
      if (m) dates.push(m[1]);
    }
    if (dates.length === 0) {
      return { display: "", kind: "rollup" };
    }
    dates.sort();
    const chosen = spec.agg === "earliest_date" ? dates[0] : dates[dates.length - 1];
    return {
      display: chosen,
      kind: "rollup",
    };
  }

  const propKey = (spec.prop || "").trim();
  const nums = linked
    .map((item) => {
      const raw = readLinkedVal(item, propKey);
      return raw === undefined || raw === null || String(raw).trim() === "" ? NaN : toFormulaNumber(raw);
    })
    .filter((x) => Number.isFinite(x));

  if (nums.length === 0) {
    return { display: "0", numeric: 0, kind: "rollup" };
  }

  let val = 0;
  if (spec.agg === "sum") val = nums.reduce((a, b) => a + b, 0);
  else if (spec.agg === "avg") val = nums.reduce((a, b) => a + b, 0) / nums.length;
  else if (spec.agg === "min") val = Math.min(...nums);
  else if (spec.agg === "max") val = Math.max(...nums);

  return {
    display: formatFormulaNumber(val),
    numeric: val,
    kind: "rollup",
  };
}

const computedResultCache = new WeakMap<
  readonly TrackrNode[],
  WeakMap<TrackrNode, Map<string, ComputedResult | null>>
>();
const formsIdentityIds = new WeakMap<Record<string, ModelForm>, number>();
let nextFormsIdentityId = 1;

function getFormsIdentityKey(formsByModel?: Record<string, ModelForm>): number {
  if (!formsByModel) return 0;
  let id = formsIdentityIds.get(formsByModel);
  if (id === undefined) {
    id = nextFormsIdentityId++;
    formsIdentityIds.set(formsByModel, id);
  }
  return id;
}

export function evaluateComputedField(
  node: TrackrNode,
  field: Pick<FormField, "doc"> & { name?: string },
  allNodes: readonly TrackrNode[],
  formsByModel?: Record<string, ModelForm>,
  currentUsername?: string,
  _visiting?: Set<string>,
): ComputedResult | null {
  const visitKey = field.name ? `${node.id}:${field.name}` : null;
  if (visitKey && _visiting?.has(visitKey)) {
    return { display: "ERR", kind: "formula", error: "Circular formula reference" };
  }

  const doc = field.doc || "";
  const canCache = (!_visiting || _visiting.size === 0) && !/\bnow\s*\(/i.test(doc);
  let nodeCache: Map<string, ComputedResult | null> | undefined;
  let cacheKey = "";
  if (canCache) {
    let byNode = computedResultCache.get(allNodes);
    if (!byNode) {
      byNode = new WeakMap<TrackrNode, Map<string, ComputedResult | null>>();
      computedResultCache.set(allNodes, byNode);
    }
    nodeCache = byNode.get(node);
    if (!nodeCache) {
      nodeCache = new Map<string, ComputedResult | null>();
      byNode.set(node, nodeCache);
    }
    cacheKey = `${field.name || ""}\0${doc}\0${getFormsIdentityKey(formsByModel)}\0${currentUsername || ""}`;
    if (nodeCache.has(cacheKey)) {
      return nodeCache.get(cacheKey) ?? null;
    }
  }

  const nextVisiting = new Set(_visiting);
  if (visitKey) nextVisiting.add(visitKey);

  let computed: ComputedResult | null = null;
  const fExpr = formulaExprOf(field);
  if (fExpr !== null) {
    const trimmed = fExpr.trim();
    if (!trimmed) {
      computed = { display: "", kind: "formula" };
    } else {
      try {
        const result = evalNode(compileExprOrThrow(trimmed), node, {
          allNodes,
          formsByModel,
          currentUsername,
          _visiting: nextVisiting,
        });
        if (result === null || result === undefined) {
          computed = { display: "", kind: "formula" };
        } else if (typeof result === "number") {
          computed = { display: formatFormulaNumber(result), numeric: result, kind: "formula" };
        } else if (typeof result === "boolean") {
          computed = {
            display: result ? "true" : "false",
            numeric: result ? 1 : 0,
            kind: "formula",
          };
        } else {
          const asNum = toFormulaNumber(result);
          computed = {
            display: result,
            numeric: Number.isFinite(asNum) ? asNum : undefined,
            kind: "formula",
          };
        }
      } catch (e) {
        computed = {
          display: "ERR",
          kind: "formula",
          error: e instanceof Error ? e.message : String(e),
        };
      }
    }
  } else {
    const rSpec = rollupSpecOf(field);
    if (rSpec !== null) {
      computed = evaluateRollup(node, rSpec, allNodes, formsByModel, currentUsername, nextVisiting);
    }
  }

  if (canCache && nodeCache) {
    nodeCache.set(cacheKey, computed);
  }
  return computed;
}

export interface LocalComputedFieldSpecLike {
  name: string;
  type: string;
  formulaExpr?: string;
  rollupRelation?: string;
  rollupProp?: string;
  rollupAgg?: RollupAgg;
}

const localSpecDocCache = new WeakMap<object, { sig: string; doc: string | null }>();

/** Synthesize a `@formula(...)` or `@rollup(...)` doc annotation string from a collection-local field spec. */
export function docAnnotationForLocalComputedSpec(
  spec: Pick<LocalComputedFieldSpecLike, "type" | "formulaExpr" | "rollupRelation" | "rollupProp" | "rollupAgg">,
): string | null {
  const sig = `${spec.type}\0${spec.formulaExpr ?? ""}\0${spec.rollupRelation ?? ""}\0${spec.rollupProp ?? ""}\0${spec.rollupAgg ?? ""}`;
  const cached = localSpecDocCache.get(spec);
  if (cached && cached.sig === sig) return cached.doc;

  let doc: string | null = null;
  if (spec.type === "formula" && spec.formulaExpr?.trim()) {
    doc = `@formula(${spec.formulaExpr.trim()})`;
  } else if (spec.type === "rollup" && spec.rollupRelation?.trim()) {
    const parts = [
      `relation=${spec.rollupRelation.trim()}`,
      `agg=${spec.rollupAgg || "count"}`,
    ];
    if (spec.rollupProp?.trim()) {
      parts.push(`prop=${spec.rollupProp.trim()}`);
    }
    doc = `@rollup(${parts.join(", ")})`;
  }
  localSpecDocCache.set(spec, { sig, doc });
  return doc;
}

/** Evaluate a collection-local `formula` or `rollup` field spec on a node. */
export function evaluateLocalFieldSpec(
  node: TrackrNode,
  spec: LocalComputedFieldSpecLike,
  allNodes: readonly TrackrNode[],
  formsByModel?: Record<string, ModelForm>,
  currentUsername?: string,
): ComputedResult | null {
  const doc = docAnnotationForLocalComputedSpec(spec);
  if (!doc) return null;
  return evaluateComputedField(
    node,
    { name: spec.name, doc },
    allNodes,
    formsByModel,
    currentUsername,
  );
}

export function computedFieldValue(
  node: TrackrNode,
  name: string,
  allNodes: readonly TrackrNode[],
  formsByModel: Record<string, ModelForm>,
  currentUsername?: string,
  _visiting?: Set<string>,
): FormulaVal | undefined {
  for (const m of node.models) {
    const field = formsByModel[m]?.fields.find((f) => f.name === name);
    if (!field || !isComputedField(field)) continue;
    const visitKey = `${node.id}:${field.name}`;
    if (_visiting?.has(visitKey)) {
      throw new Error(`Circular formula reference: ${field.name}`);
    }
    const res = evaluateComputedField(
      node,
      field,
      allNodes,
      formsByModel,
      currentUsername,
      _visiting,
    );
    if (!res) return null;
    if (res.error) {
      if (res.error.includes("Circular formula reference")) {
        throw new Error(res.error);
      }
      return null;
    }
    if (res.display === "") return null;
    return res.numeric !== undefined && res.percent === undefined && res.display === formatFormulaNumber(res.numeric)
      ? res.numeric
      : res.display;
  }
  return undefined;
}

export interface CollectionFieldEvalContext {
  allNodes?: readonly TrackrNode[];
  nodesById?: Map<number, TrackrNode>;
  modelForm?: ModelForm | null;
  formsByModel?: Record<string, ModelForm>;
  relationFields?: ReadonlySet<string>;
  collectionNameByNodeId?: ReadonlyMap<number, string>;
  currentUsername?: string;
}

function findModelFieldForNode(
  node: TrackrNode,
  field: string,
  ctx?: CollectionFieldEvalContext,
): FormField | undefined {
  const fromPrimary = ctx?.modelForm?.fields.find((f) => f.name === field);
  if (fromPrimary) return fromPrimary;
  if (ctx?.formsByModel) {
    for (const m of node.models) {
      const f = ctx.formsByModel[m]?.fields.find((x) => x.name === field);
      if (f) return f;
    }
  }
  return undefined;
}

/**
 * Resolves virtual (`view`, `page`, `collection`), computed (`@formula` / `@rollup`),
 * and relation fields to their display value for saved filters, highlight rules,
 * status labels, grouping, and charts. Returns `undefined` for ordinary raw props
 * so callers can fall back to standard raw prop handling.
 */
export function resolveFieldValueForFilter(
  node: TrackrNode,
  field: string,
  ctx?: CollectionFieldEvalContext,
): { raw: string; has: boolean } | undefined {
  if (field === "view") {
    return { raw: PAGE_VIEW_LABELS[pageViewOf(node)], has: true };
  }
  if (field === "page" || field === "_source") {
    if (node.parent_id === null) return { raw: "Root", has: true };
    const byId = ctx?.nodesById ?? (ctx?.allNodes ? getNodeTreeIndex(ctx.allNodes).byId : undefined);
    return { raw: byId?.get(node.parent_id)?.title ?? "Workspace", has: true };
  }
  if (field === "collection") {
    const colName = ctx?.collectionNameByNodeId?.get(node.id);
    if (colName !== undefined) return { raw: colName, has: true };
    if (node.parent_id !== null) {
      const byId = ctx?.nodesById ?? (ctx?.allNodes ? getNodeTreeIndex(ctx.allNodes).byId : undefined);
      const pTitle = byId?.get(node.parent_id)?.title;
      if (pTitle) return { raw: pTitle, has: true };
    }
    const tag = typeof node.props?._collection === "string" ? node.props._collection.trim() : "";
    return { raw: tag || "Root", has: true };
  }

  const f = findModelFieldForNode(node, field, ctx);
  if (f && isComputedField(f)) {
    const res = evaluateComputedField(
      node,
      f,
      ctx?.allNodes ?? [],
      ctx?.formsByModel,
      ctx?.currentUsername,
    );
    return { raw: res ? res.display : "", has: true };
  }

  const isRelation =
    Boolean(ctx?.relationFields?.has(field)) ||
    Boolean(f && /@relation\b/i.test(f.doc || ""));
  if (isRelation) {
    const props = node.props ?? {};
    const hasProp = Object.prototype.hasOwnProperty.call(props, field);
    const v = props[field];
    if (v === undefined || v === null || v === "") {
      return { raw: "", has: hasProp };
    }
    const byId = ctx?.nodesById ?? (ctx?.allNodes ? getNodeTreeIndex(ctx.allNodes).byId : undefined);
    if (byId) {
      const ids = parseIdListProp(v);
      const titles = ids
        .map((id) => byId.get(id)?.title)
        .filter((t): t is string => Boolean(t && t.trim()));
      if (titles.length > 0) {
        return { raw: titles.join(", "), has: true };
      }
    }
    return { raw: String(v), has: true };
  }

  return undefined;
}

export interface FilterScriptContext {
  allNodes?: readonly TrackrNode[];
  nodesById?: Map<number, TrackrNode>;
  formsByModel?: Record<string, ModelForm>;
  collectionNameByNodeId?: ReadonlyMap<number, string>;
  currentUsername?: string;
}

export type CompiledFilterScript =
  | { ok: true; empty?: boolean; test: (node: TrackrNode, ctx?: FilterScriptContext) => boolean }
  | { ok: false; error: string };

export function stripScriptComments(raw: string): string {
  let out = "";
  let inQuote: string | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inQuote) {
      out += ch;
      if (ch === "\\" && i + 1 < raw.length) out += raw[++i];
      else if (ch === inQuote) inQuote = null;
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

export function compileFilterScript(rawScript: string): CompiledFilterScript {
  const cleaned = stripScriptComments(rawScript || "").trim();
  if (!cleaned) {
    return { ok: true, empty: true, test: () => true };
  }
  let tree: ExprNode;
  try {
    tree = compileExprOrThrow(cleaned);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  return {
    ok: true,
    test: (node, ctx) => {
      try {
        return isTruthy(
          evalNode(tree, node, {
            allNodes: ctx?.allNodes,
            nodesById: ctx?.nodesById,
            formsByModel: ctx?.formsByModel,
            collectionNameByNodeId: ctx?.collectionNameByNodeId,
            currentUsername: ctx?.currentUsername,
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

export function filtersToScript(filters: readonly BaseFilter[]): string {
  const parts: string[] = [];
  for (const f of filters) {
    if (f.disabled) continue;
    const ref = formatFilterFieldRef(f.field);
    const qVal = JSON.stringify(f.value ?? "");
    const numVal = Number(f.value);
    const isNum = (f.value ?? "").trim() !== "" && Number.isFinite(numVal);
    const isTodayLit = (f.value ?? "").trim().toLowerCase() === "today";
    const isUserLit = /^\{\{\s*user\s*\}\}$/i.test((f.value ?? "").trim());
    const cmpRhs = isNum ? numVal : isTodayLit ? "today()" : isUserLit ? "me()" : qVal;
    if (f.op === "is_empty") parts.push(`empty(${ref})`);
    else if (f.op === "is_not_empty") parts.push(`filled(${ref})`);
    else if (f.op === "is_today") parts.push(`is_today(${ref})`);
    else if (f.op === "is_overdue") parts.push(`is_overdue(${ref})`);
    else if (f.op === "this_week") parts.push(`this_week(${ref})`);
    else if (f.op === "is") parts.push(`${ref} == ${cmpRhs}`);
    else if (f.op === "is_not") parts.push(`${ref} != ${cmpRhs}`);
    else if (f.op === "contains") parts.push(`contains(${ref}, ${qVal})`);
    else if ((f.op as string) === "does_not_contain") parts.push(`!contains(${ref}, ${qVal})`);
    else if (f.op === "gt" || f.op === "after") parts.push(`${ref} > ${cmpRhs}`);
    else if (f.op === "lt" || f.op === "before") parts.push(`${ref} < ${cmpRhs}`);
    else if ((f.op as string) === ">=" || (f.op as string) === "gte") parts.push(`${ref} >= ${cmpRhs}`);
    else if ((f.op as string) === "<=" || (f.op as string) === "lte") parts.push(`${ref} <= ${cmpRhs}`);
  }
  return parts.join(" && ");
}

/* ---------------- Conditional Highlight Rules ---------------- */

export function evaluateHighlightRules(
  node: TrackrNode,
  rules: ViewHighlightRule[] | undefined,
  ctx: CollectionFieldEvalContext & {
    resolveFieldValue?: (
      node: TrackrNode,
      field: string,
    ) => { raw: string; has: boolean } | undefined;
  } = {},
): ViewHighlightColor | null {
  if (!rules || rules.length === 0) return null;
  const resolveFieldValue =
    ctx.resolveFieldValue ?? ((n: TrackrNode, f: string) => resolveFieldValueForFilter(n, f, ctx));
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
        nodesById: ctx.nodesById,
        collectionNameByNodeId: ctx.collectionNameByNodeId,
        currentUsername: ctx.currentUsername,
        resolveFieldValue,
      },
    );
    if (matched) return rule.color;
  }
  return null;
}
