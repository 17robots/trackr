import {
  formulaExprOf,
  rollupSpecOf,
  type BaseFilter,
  type FormField,
  type ModelForm,
  type RollupSpec,
  type TrackrNode,
} from "./api";
import { todayIso } from "./dates";

export interface ComputedResult {
  display: string;
  numeric?: number;
  percent?: number;
  kind: "formula" | "rollup";
  error?: string;
}

export type FormulaVal = number | string | boolean | null;

type TokenKind =
  | "num"
  | "str"
  | "id"
  | "op"
  | "lparen"
  | "rparen"
  | "comma"
  | "eof";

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
      tokens.push({ kind: "id", value: out });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && i + 1 < src.length && /[0-9]/.test(src[i + 1]))) {
      let start = i;
      while (i < src.length && /[0-9.]/.test(src[i])) i++;
      tokens.push({ kind: "num", value: src.slice(start, i) });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let start = i;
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
      } else if (!isCall && low === "not") {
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
    if (
      two === "==" ||
      two === "!=" ||
      two === ">=" ||
      two === "<=" ||
      two === "&&" ||
      two === "||"
    ) {
      tokens.push({ kind: "op", value: two });
      i += 2;
      continue;
    }
    if ("+-*/%><!".includes(ch)) {
      tokens.push({ kind: "op", value: ch });
      i++;
      continue;
    }
    throw new Error(`Unexpected character "${ch}"`);
  }
  tokens.push({ kind: "eof", value: "" });
  return tokens;
}

function toNumber(v: FormulaVal): number {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === null || v === "") return NaN;
  return Number(v);
}

function isTruthy(v: FormulaVal): boolean {
  if (v === null || v === false || v === 0 || v === "") return false;
  return true;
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

interface BuiltinCtx {
  resolveVar: (name: string) => FormulaVal;
  node?: TrackrNode;
}

function daysUntilVal(raw: FormulaVal): number | null {
  const targetMs = parseIsoDayMs(raw);
  if (targetMs === null) return null;
  const now = new Date();
  const todayMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((targetMs - todayMs) / 86400000);
}

function callBuiltin(name: string, args: FormulaVal[], ctx?: BuiltinCtx): FormulaVal {
  const fn = name.toLowerCase();
  if (fn === "prop" || fn === "field") {
    const key = args[0] === null || args[0] === undefined ? "" : String(args[0]);
    return ctx ? ctx.resolveVar(key) : null;
  }
  if (fn === "today") return todayIso();
  if (fn === "days_until") {
    return daysUntilVal(args[0] ?? null);
  }
  if (fn === "days_since") {
    const d = daysUntilVal(args[0] ?? null);
    return d === null ? null : -d;
  }
  if (fn === "is_today") {
    return daysUntilVal(args[0] ?? null) === 0;
  }
  if (fn === "is_overdue") {
    const d = daysUntilVal(args[0] ?? null);
    return d !== null && d < 0;
  }
  if (fn === "this_week") {
    const d = daysUntilVal(args[0] ?? null);
    return d !== null && d >= 0 && d <= 7;
  }
  if (fn === "contains" || fn === "includes") {
    const hay = String(args[0] ?? "").toLowerCase();
    const needle = String(args[1] ?? "").toLowerCase();
    return needle === "" ? true : hay.includes(needle);
  }
  if (fn === "starts_with" || fn === "startswith") {
    return String(args[0] ?? "")
      .toLowerCase()
      .startsWith(String(args[1] ?? "").toLowerCase());
  }
  if (fn === "ends_with" || fn === "endswith") {
    return String(args[0] ?? "")
      .toLowerCase()
      .endsWith(String(args[1] ?? "").toLowerCase());
  }
  if (fn === "matches" || fn === "regex") {
    const hay = String(args[0] ?? "");
    const pat = String(args[1] ?? "");
    if (!pat) return true;
    try {
      return new RegExp(pat, "i").test(hay);
    } catch {
      return false;
    }
  }
  if (fn === "in") {
    if (args.length < 2) return false;
    const target = String(args[0] ?? "").trim().toLowerCase();
    for (let i = 1; i < args.length; i++) {
      if (String(args[i] ?? "").trim().toLowerCase() === target) return true;
    }
    return false;
  }
  if (fn === "has_tag") {
    const tag = String(args[0] ?? "").replace(/^#/, "").trim().toLowerCase();
    if (!tag || !ctx?.node) return false;
    const bodyLow = (ctx.node.body_md ?? "").toLowerCase();
    if (new RegExp(`#${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9_-])`, "i").test(bodyLow)) {
      return true;
    }
    for (const [k, v] of Object.entries(ctx.node.props ?? {})) {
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
    const m = String(args[0] ?? "").trim().toLowerCase();
    if (!m || !ctx?.node) return false;
    return ctx.node.models.some((x) => x.toLowerCase() === m);
  }
  if (fn === "if") {
    return isTruthy(args[0] ?? null) ? (args[1] ?? null) : (args[2] ?? null);
  }
  if (fn === "round") {
    const n = toNumber(args[0] ?? null);
    if (!Number.isFinite(n)) return null;
    const digits = args[1] !== undefined ? Math.max(0, Math.min(6, Math.trunc(toNumber(args[1])))) : 0;
    const factor = 10 ** digits;
    return Math.round(n * factor) / factor;
  }
  if (fn === "abs") {
    const n = toNumber(args[0] ?? null);
    return Number.isFinite(n) ? Math.abs(n) : null;
  }
  if (fn === "min") {
    const nums = args.map(toNumber).filter((x) => Number.isFinite(x));
    return nums.length > 0 ? Math.min(...nums) : null;
  }
  if (fn === "max") {
    const nums = args.map(toNumber).filter((x) => Number.isFinite(x));
    return nums.length > 0 ? Math.max(...nums) : null;
  }
  if (fn === "concat") {
    return args.map((a) => (a === null ? "" : String(a))).join("");
  }
  if (fn === "upper") {
    return args[0] === null || args[0] === undefined ? "" : String(args[0]).toUpperCase();
  }
  if (fn === "lower") {
    return args[0] === null || args[0] === undefined ? "" : String(args[0]).toLowerCase();
  }
  if (fn === "trim") {
    return args[0] === null || args[0] === undefined ? "" : String(args[0]).trim();
  }
  if (fn === "len") {
    const a = args[0];
    if (a === null || a === undefined) return 0;
    return String(a).length;
  }
  if (fn === "empty") {
    const a = args[0];
    return a === null || a === undefined || a === "";
  }
  if (fn === "filled") {
    const a = args[0];
    return !(a === null || a === undefined || a === "");
  }
  if (fn === "num" || fn === "number") {
    const n = toNumber(args[0] ?? null);
    return Number.isFinite(n) ? n : 0;
  }
  throw new Error(`Unknown function "${name}"`);
}

class FormulaParser {
  private pos = 0;

  constructor(
    private tokens: Token[],
    private resolveVar: (name: string) => FormulaVal,
    private node?: TrackrNode,
  ) {}

  private peek(): Token {
    return this.tokens[this.pos] ?? { kind: "eof", value: "" };
  }

  private next(): Token {
    const t = this.peek();
    if (this.pos < this.tokens.length) this.pos++;
    return t;
  }

  parse(): FormulaVal {
    const val = this.parseOr();
    if (this.peek().kind !== "eof") {
      throw new Error(`Unexpected token "${this.peek().value}"`);
    }
    return val;
  }

  private parseOr(): FormulaVal {
    let left = this.parseAnd();
    while (this.peek().kind === "op" && this.peek().value === "||") {
      this.next();
      const right = this.parseAnd();
      left = isTruthy(left) ? left : right;
    }
    return left;
  }

  private parseAnd(): FormulaVal {
    let left = this.parseEquality();
    while (this.peek().kind === "op" && this.peek().value === "&&") {
      this.next();
      const right = this.parseEquality();
      left = isTruthy(left) ? right : left;
    }
    return left;
  }

  private parseEquality(): FormulaVal {
    let left = this.parseCompare();
    while (this.peek().kind === "op" && (this.peek().value === "==" || this.peek().value === "!=")) {
      const op = this.next().value;
      const right = this.parseCompare();
      const eq =
        left === right ||
        (left !== null && right !== null && String(left).toLowerCase() === String(right).toLowerCase());
      left = op === "==" ? eq : !eq;
    }
    return left;
  }

  private parseCompare(): FormulaVal {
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
      const ln = toNumber(left);
      const rn = toNumber(right);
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

  private parseAdd(): FormulaVal {
    let left = this.parseMul();
    while (this.peek().kind === "op" && (this.peek().value === "+" || this.peek().value === "-")) {
      const op = this.next().value;
      const right = this.parseMul();
      if (op === "+") {
        if (typeof left === "string" || typeof right === "string") {
          left = `${left ?? ""}${right ?? ""}`;
        } else {
          const ln = toNumber(left);
          const rn = toNumber(right);
          left = Number.isFinite(ln) && Number.isFinite(rn) ? ln + rn : null;
        }
      } else {
        const ln = toNumber(left);
        const rn = toNumber(right);
        left = Number.isFinite(ln) && Number.isFinite(rn) ? ln - rn : null;
      }
    }
    return left;
  }

  private parseMul(): FormulaVal {
    let left = this.parseUnary();
    while (
      this.peek().kind === "op" &&
      (this.peek().value === "*" || this.peek().value === "/" || this.peek().value === "%")
    ) {
      const op = this.next().value;
      const right = this.parseUnary();
      const ln = toNumber(left);
      const rn = toNumber(right);
      if (!Number.isFinite(ln) || !Number.isFinite(rn)) {
        left = null;
      } else if (op === "*") {
        left = ln * rn;
      } else if (op === "/") {
        left = rn === 0 ? null : ln / rn;
      } else {
        left = rn === 0 ? null : ln % rn;
      }
    }
    return left;
  }

  private parseUnary(): FormulaVal {
    if (this.peek().kind === "op" && this.peek().value === "-") {
      this.next();
      const n = toNumber(this.parseUnary());
      return Number.isFinite(n) ? -n : null;
    }
    if (this.peek().kind === "op" && this.peek().value === "!") {
      this.next();
      return !isTruthy(this.parseUnary());
    }
    return this.parsePrimary();
  }

  private parsePrimary(): FormulaVal {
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
      const val = this.parseOr();
      if (this.peek().kind === "rparen") this.next();
      return val;
    }
    if (t.kind === "id") {
      this.next();
      if (this.peek().kind === "lparen") {
        this.next();
        const args: FormulaVal[] = [];
        if (this.peek().kind !== "rparen") {
          args.push(this.parseOr());
          while (this.peek().kind === "comma") {
            this.next();
            args.push(this.parseOr());
          }
        }
        if (this.peek().kind === "rparen") this.next();
        return callBuiltin(t.value, args, { resolveVar: this.resolveVar, node: this.node });
      }
      if (t.value === "true") return true;
      if (t.value === "false") return false;
      if (t.value === "null") return null;
      return this.resolveVar(t.value);
    }
    throw new Error(`Unexpected token "${t.value || "end"}"`);
  }
}

function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return "";
  if (Number.isInteger(n)) return String(n);
  return String(Math.round(n * 100) / 100);
}

export function evaluateFormula(
  node: TrackrNode,
  expr: string,
  allNodes?: TrackrNode[],
): ComputedResult {
  const trimmed = expr.trim();
  if (!trimmed) return { display: "", kind: "formula" };

  try {
    const tokens = tokenize(trimmed);
    const parser = new FormulaParser(
      tokens,
      (name) => {
        if (name === "title") return node.title;
        if (name === "kind") return node.kind;
        if (name === "id") return node.id;
        if (name === "container") {
          if (node.parent_id === null || !allNodes) return "Root";
          return allNodes.find((x) => x.id === node.parent_id)?.title ?? "Workspace";
        }
        const raw = node.props[name];
        if (raw === undefined) return null;
        return raw;
      },
      node,
    );
    const result = parser.parse();
    if (result === null || result === undefined) {
      return { display: "", kind: "formula" };
    }
    if (typeof result === "number") {
      return { display: formatNumber(result), numeric: result, kind: "formula" };
    }
    if (typeof result === "boolean") {
      return { display: result ? "true" : "false", numeric: result ? 1 : 0, kind: "formula" };
    }
    const asNum = Number(result);
    return {
      display: result,
      numeric: result.trim() !== "" && Number.isFinite(asNum) ? asNum : undefined,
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

export function evaluateRollup(
  node: TrackrNode,
  spec: RollupSpec,
  allNodes: TrackrNode[],
  _formsByModel?: Record<string, ModelForm>,
): ComputedResult {
  const relKey = spec.relation.trim();
  if (!relKey) return { display: "0", numeric: 0, kind: "rollup" };

  // Find all items whose relation property points to this node's id
  const linked = allNodes.filter((n) => {
    if (n.id === node.id) return false;
    const raw = n.props[relKey];
    if (raw === undefined || raw === "" || typeof raw === "boolean") return false;
    return Number(raw) === node.id;
  });

  if (spec.agg === "count") {
    return {
      display: String(linked.length),
      numeric: linked.length,
      kind: "rollup",
    };
  }

  if (spec.agg === "percent_done") {
    const propKey = (spec.prop || "status").trim();
    let doneCount = 0;
    for (const item of linked) {
      const v = item.props[propKey];
      if (v === true) {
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
      return raw === undefined || raw === null || String(raw).trim() === "" ? NaN : Number(raw);
    })
    .filter((x) => Number.isFinite(x));

  if (nums.length === 0) {
    return { display: "0", numeric: 0, kind: "rollup" };
  }

  let val = 0;
  if (spec.agg === "sum") {
    val = nums.reduce((a, b) => a + b, 0);
  } else if (spec.agg === "avg") {
    val = nums.reduce((a, b) => a + b, 0) / nums.length;
  } else if (spec.agg === "min") {
    val = Math.min(...nums);
  } else if (spec.agg === "max") {
    val = Math.max(...nums);
  }
  return {
    display: formatNumber(val),
    numeric: val,
    kind: "rollup",
  };
}

export function evaluateComputedField(
  node: TrackrNode,
  field: FormField,
  allNodes: TrackrNode[],
  formsByModel?: Record<string, ModelForm>,
): ComputedResult | null {
  const fExpr = formulaExprOf(field);
  if (fExpr !== null) {
    return evaluateFormula(node, fExpr, allNodes);
  }
  const rSpec = rollupSpecOf(field);
  if (rSpec !== null) {
    return evaluateRollup(node, rSpec, allNodes, formsByModel);
  }
  return null;
}

interface FilterScriptContext {
  allNodes?: TrackrNode[];
  resolveField?: (node: TrackrNode, name: string) => FormulaVal;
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

function resolveFilterVar(
  node: TrackrNode,
  name: string,
  ctx?: FilterScriptContext,
): FormulaVal {
  const low = name.toLowerCase();
  if (low === "title") return node.title;
  if (low === "body" || low === "body_md" || low === "notes") return node.body_md;
  if (low === "kind") return node.kind;
  if (low === "id") return node.id;
  if (low === "updated_at") return node.updated_at;
  if (low === "models") return node.models.join(", ");
  if (low === "container") {
    if (node.parent_id === null || !ctx?.allNodes) return "Root";
    return ctx.allNodes.find((x) => x.id === node.parent_id)?.title ?? "Workspace";
  }
  if (ctx?.resolveField) {
    const custom = ctx.resolveField(node, name);
    if (custom !== null && custom !== undefined) return custom;
  }
  if (Object.prototype.hasOwnProperty.call(node.props, name)) {
    const v = node.props[name];
    return v === undefined ? null : v;
  }
  // Case-insensitive + underscore-to-space property lookup (e.g. due_date -> "Due Date")
  const normalized = low.replace(/_/g, " ");
  for (const [k, v] of Object.entries(node.props)) {
    const kl = k.toLowerCase();
    if (kl === low || kl === normalized) {
      return v === undefined ? null : v;
    }
  }
  return null;
}

export function compileFilterScript(rawScript: string): CompiledFilterScript {
  const cleaned = stripScriptComments(rawScript).trim();
  if (!cleaned) {
    return { ok: true, empty: true, test: () => true };
  }
  try {
    const tokens = tokenize(cleaned);
    // Dry-run parse once to surface syntax errors & unknown functions immediately
    const dryParser = new FormulaParser(tokens, () => null);
    dryParser.parse();
    return {
      ok: true,
      test: (node, ctx) => {
        try {
          const parser = new FormulaParser(
            tokens,
            (name) => resolveFilterVar(node, name, ctx),
            node,
          );
          return isTruthy(parser.parse());
        } catch {
          return false;
        }
      },
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

function formatFilterFieldRef(field: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(field) ? field : `prop(${JSON.stringify(field)})`;
}

export function filtersToScript(filters: BaseFilter[]): string {
  const parts: string[] = [];
  for (const f of filters) {
    if (f.disabled) continue;
    const ref = formatFilterFieldRef(f.field);
    const qVal = JSON.stringify(f.value ?? "");
    const numVal = Number(f.value);
    const isNum = f.value.trim() !== "" && Number.isFinite(numVal);
    if (f.op === "is_empty") parts.push(`empty(${ref})`);
    else if (f.op === "is_not_empty") parts.push(`filled(${ref})`);
    else if (f.op === "is_today") parts.push(`is_today(${ref})`);
    else if (f.op === "is_overdue") parts.push(`is_overdue(${ref})`);
    else if (f.op === "this_week") parts.push(`this_week(${ref})`);
    else if (f.op === "is") parts.push(`${ref} == ${isNum ? numVal : qVal}`);
    else if (f.op === "is_not") parts.push(`${ref} != ${isNum ? numVal : qVal}`);
    else if (f.op === "contains") parts.push(`contains(${ref}, ${qVal})`);
    else if (f.op === "gt") parts.push(`${ref} > ${isNum ? numVal : qVal}`);
    else if (f.op === "lt") parts.push(`${ref} < ${isNum ? numVal : qVal}`);
  }
  return parts.join(" && ");
}
