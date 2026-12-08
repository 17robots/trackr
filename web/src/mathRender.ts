/* ---------------- Print-Safe Math / Equation Typesetter ---------------- */

export function escHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const MATH_SYMBOLS: Record<string, string> = {
  "\\sum": "∑",
  "\\prod": "∏",
  "\\int": "∫",
  "\\times": "×",
  "\\cdot": "·",
  "\\div": "÷",
  "\\pm": "±",
  "\\mp": "∓",
  "\\le": "≤",
  "\\leq": "≤",
  "\\ge": "≥",
  "\\geq": "≥",
  "\\ne": "≠",
  "\\neq": "≠",
  "\\approx": "≈",
  "\\equiv": "≡",
  "\\infty": "∞",
  "\\pi": "π",
  "\\alpha": "α",
  "\\beta": "β",
  "\\gamma": "γ",
  "\\delta": "δ",
  "\\Delta": "Δ",
  "\\theta": "θ",
  "\\lambda": "λ",
  "\\mu": "μ",
  "\\sigma": "σ",
  "\\Sigma": "Σ",
  "\\Omega": "Ω",
  "\\rightarrow": "→",
  "\\to": "→",
  "\\Rightarrow": "⇒",
  "\\left": "",
  "\\right": "",
};

function readBraceGroup(src: string, idx: number): { content: string; nextIdx: number } {
  if (src[idx] !== "{") {
    return { content: src[idx] ?? "", nextIdx: Math.min(src.length, idx + 1) };
  }
  let depth = 0;
  let i = idx;
  let out = "";
  while (i < src.length) {
    const ch = src[i];
    if (ch === "{") {
      if (depth > 0) out += ch;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return { content: out, nextIdx: i + 1 };
      }
      out += ch;
    } else {
      out += ch;
    }
    i++;
  }
  return { content: out, nextIdx: i };
}

export function renderMathHtml(src: string): string {
  if (!src) return "";
  let out = "";
  let i = 0;
  while (i < src.length) {
    if (src.startsWith("\\frac", i)) {
      let j = i + 5;
      while (j < src.length && src[j] === " ") j++;
      const num = readBraceGroup(src, j);
      let k = num.nextIdx;
      while (k < src.length && src[k] === " ") k++;
      const den = readBraceGroup(src, k);
      out += `<span class="math-frac"><span class="math-num">${renderMathHtml(num.content)}</span><span class="math-den">${renderMathHtml(den.content)}</span></span>`;
      i = den.nextIdx;
      continue;
    }
    if (src.startsWith("\\text", i)) {
      let j = i + 5;
      while (j < src.length && src[j] === " ") j++;
      const grp = readBraceGroup(src, j);
      out += `<span style="font-style:normal;font-family:inherit">${escHtml(grp.content)}</span>`;
      i = grp.nextIdx;
      continue;
    }
    if (src.startsWith("\\sqrt", i)) {
      let j = i + 5;
      while (j < src.length && src[j] === " ") j++;
      const body = readBraceGroup(src, j);
      out += `<span class="math-sqrt"><span class="math-rad">√</span><span class="math-over">${renderMathHtml(body.content)}</span></span>`;
      i = body.nextIdx;
      continue;
    }
    if (src[i] === "\\") {
      let j = i + 1;
      while (j < src.length && /[A-Za-z]/.test(src[j])) j++;
      const cmd = src.slice(i, j);
      if (Object.prototype.hasOwnProperty.call(MATH_SYMBOLS, cmd)) {
        out += MATH_SYMBOLS[cmd];
        i = j;
        continue;
      }
    }
    if (src[i] === "^" && i + 1 < src.length) {
      const grp = readBraceGroup(src, i + 1);
      out += `<sup>${renderMathHtml(grp.content)}</sup>`;
      i = grp.nextIdx;
      continue;
    }
    if (src[i] === "_" && i + 1 < src.length) {
      const grp = readBraceGroup(src, i + 1);
      out += `<sub>${renderMathHtml(grp.content)}</sub>`;
      i = grp.nextIdx;
      continue;
    }
    out += escHtml(src[i]);
    i++;
  }
  return out;
}
