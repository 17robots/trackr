import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { memo, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Svg, {
  Circle,
  G,
  Line,
  Path,
  Polygon,
  Rect,
  Text as SvgText,
} from "react-native-svg";
import {
  IconAlertCircle,
  IconCheck,
  IconCheckSquare,
  IconChevronDown,
  IconChevronRight,
  IconCode,
  IconCopy,
  IconEye,
  IconFileText,
  IconLayers,
  IconShield,
  IconZap,
} from "./Icons";
import { useTheme } from "./theme";
import {
  isBackingList,
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  type TrackrNode,
} from "./types";

// ============================================================================
// 1. CalloutBlock (GitHub / Obsidian Callouts)
// ============================================================================

export type CalloutKind =
  | "note"
  | "tip"
  | "important"
  | "warning"
  | "caution"
  | "info"
  | "todo"
  | "quote";

export interface CalloutBlockProps {
  kind: CalloutKind | string;
  title?: string;
  body?: string;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  children?: React.ReactNode;
}

function normalizeCalloutKind(raw: string): CalloutKind {
  const k = (raw || "note").trim().toLowerCase();
  switch (k) {
    case "tip":
    case "hint":
    case "success":
    case "check":
      return "tip";
    case "important":
    case "abstract":
    case "summary":
      return "important";
    case "warning":
    case "attention":
    case "caution-warn":
      return "warning";
    case "caution":
    case "danger":
    case "error":
    case "bug":
    case "failure":
      return "caution";
    case "info":
      return "info";
    case "todo":
    case "task":
      return "todo";
    case "quote":
    case "cite":
      return "quote";
    default:
      return "note";
  }
}

function IconQuoteMark({ size = 14, color = "#9ca3af" }: { size?: number; color?: string }) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <Path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z" />
      <Path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z" />
    </Svg>
  );
}

export const CalloutBlock = memo(function CalloutBlock({
  kind,
  title,
  body,
  collapsible = true,
  defaultCollapsed = false,
  children,
}: CalloutBlockProps) {
  const { theme } = useTheme();
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const norm = normalizeCalloutKind(kind);

  const palette = useMemo(() => {
    switch (norm) {
      case "tip":
        return { border: theme.ok, bg: theme.okBg, fg: theme.ok };
      case "warning":
        return { border: theme.warn, bg: theme.warnBg, fg: theme.warn };
      case "caution":
        return { border: theme.err, bg: theme.errBg, fg: theme.err };
      case "important":
        return { border: "#9b6fe0", bg: "rgba(155, 111, 224, 0.14)", fg: "#b491f2" };
      case "info":
      case "note":
        return { border: theme.accent, bg: theme.accentBg, fg: theme.accent };
      case "todo":
        return { border: "#3da6b8", bg: "rgba(61, 166, 184, 0.14)", fg: "#3da6b8" };
      case "quote":
        return { border: theme.borderStrong, bg: theme.bgCard, fg: theme.textSoft };
    }
  }, [norm, theme]);

  const renderIcon = () => {
    switch (norm) {
      case "tip":
        return <IconZap size={14} color={palette.fg} />;
      case "warning":
        return <IconAlertCircle size={14} color={palette.fg} />;
      case "caution":
        return <IconShield size={14} color={palette.fg} />;
      case "important":
        return <IconLayers size={14} color={palette.fg} />;
      case "todo":
        return <IconCheckSquare size={14} color={palette.fg} />;
      case "quote":
        return <IconQuoteMark size={14} color={palette.fg} />;
      default:
        return <IconFileText size={14} color={palette.fg} />;
    }
  };

  const displayTitle = (title || norm.charAt(0).toUpperCase() + norm.slice(1)).trim();
  const hasBody = Boolean(children || (body && body.trim()));

  return (
    <View
      style={[
        styles.calloutBox,
        {
          borderLeftColor: palette.border,
          borderColor: theme.border,
          backgroundColor: palette.bg,
        },
      ]}
    >
      <Pressable
        disabled={!collapsible || !hasBody}
        onPress={() => {
          void Haptics.selectionAsync();
          setCollapsed((v) => !v);
        }}
        style={styles.calloutHeader}
      >
        {renderIcon()}
        <Text style={[styles.calloutTitle, { color: palette.fg }]} numberOfLines={2}>
          {displayTitle}
        </Text>
        {collapsible && hasBody ? (
          collapsed ? (
            <IconChevronRight size={14} color={palette.fg} />
          ) : (
            <IconChevronDown size={14} color={palette.fg} />
          )
        ) : null}
      </Pressable>
      {!collapsed && hasBody ? (
        <View style={styles.calloutBody}>
          {children ? (
            children
          ) : (
            <Text selectable style={[styles.calloutBodyText, { color: theme.textSoft }]}>
              {body}
            </Text>
          )}
        </View>
      ) : null}
    </View>
  );
});

// ============================================================================
// 2. MathBlock (LaTeX $$...$$ Display Math Renderer)
// ============================================================================

const LATEX_SYMBOLS: Array<[RegExp, string]> = [
  // Greek lowercase
  [/\\varepsilon\b/g, "ε"],
  [/\\varphi\b/g, "φ"],
  [/\\vartheta\b/g, "ϑ"],
  [/\\varrho\b/g, "ϱ"],
  [/\\alpha\b/g, "α"],
  [/\\beta\b/g, "β"],
  [/\\gamma\b/g, "γ"],
  [/\\delta\b/g, "δ"],
  [/\\epsilon\b/g, "ε"],
  [/\\zeta\b/g, "ζ"],
  [/\\eta\b/g, "η"],
  [/\\theta\b/g, "θ"],
  [/\\iota\b/g, "ι"],
  [/\\kappa\b/g, "κ"],
  [/\\lambda\b/g, "λ"],
  [/\\mu\b/g, "μ"],
  [/\\nu\b/g, "ν"],
  [/\\xi\b/g, "ξ"],
  [/\\pi\b/g, "π"],
  [/\\rho\b/g, "ρ"],
  [/\\sigma\b/g, "σ"],
  [/\\tau\b/g, "τ"],
  [/\\upsilon\b/g, "υ"],
  [/\\phi\b/g, "φ"],
  [/\\chi\b/g, "χ"],
  [/\\psi\b/g, "ψ"],
  [/\\omega\b/g, "ω"],
  // Greek uppercase
  [/\\Gamma\b/g, "Γ"],
  [/\\Delta\b/g, "Δ"],
  [/\\Theta\b/g, "Θ"],
  [/\\Lambda\b/g, "Λ"],
  [/\\Xi\b/g, "Ξ"],
  [/\\Pi\b/g, "Π"],
  [/\\Sigma\b/g, "Σ"],
  [/\\Upsilon\b/g, "Υ"],
  [/\\Phi\b/g, "Φ"],
  [/\\Psi\b/g, "Ψ"],
  [/\\Omega\b/g, "Ω"],
  // Calculus & Big operators
  [/\\sum\b/g, "∑"],
  [/\\prod\b/g, "∏"],
  [/\\coprod\b/g, "∐"],
  [/\\iiint\b/g, "∭"],
  [/\\iint\b/g, "∬"],
  [/\\oint\b/g, "∮"],
  [/\\int\b/g, "∫"],
  [/\\partial\b/g, "∂"],
  [/\\nabla\b/g, "∇"],
  [/\\infty\b/g, "∞"],
  // Relations
  [/\\leq?\b/g, "≤"],
  [/\\geq?\b/g, "≥"],
  [/\\neq?\b/g, "≠"],
  [/\\approx\b/g, "≈"],
  [/\\equiv\b/g, "≡"],
  [/\\cong\b/g, "≅"],
  [/\\simeq\b/g, "≃"],
  [/\\sim\b/g, "∼"],
  [/\\propto\b/g, "∝"],
  [/\\ll\b/g, "≪"],
  [/\\gg\b/g, "≫"],
  // Arrows
  [/\\Leftrightarrow\b|\\iff\b/g, "⇔"],
  [/\\Rightarrow\b|\\implies\b/g, "⇒"],
  [/\\Leftarrow\b/g, "⇐"],
  [/\\leftrightarrow\b/g, "↔"],
  [/\\rightarrow\b|\\to\b/g, "→"],
  [/\\leftarrow\b|\\gets\b/g, "←"],
  [/\\mapsto\b/g, "↦"],
  [/\\uparrow\b/g, "↑"],
  [/\\downarrow\b/g, "↓"],
  // Set & logic
  [/\\forall\b/g, "∀"],
  [/\\exists\b/g, "∃"],
  [/\\nexists\b/g, "∄"],
  [/\\notin\b/g, "∉"],
  [/\\in\b/g, "∈"],
  [/\\subseteq\b/g, "⊆"],
  [/\\supseteq\b/g, "⊇"],
  [/\\subset\b/g, "⊂"],
  [/\\supset\b/g, "⊃"],
  [/\\cup\b/g, "∪"],
  [/\\cap\b/g, "∩"],
  [/\\emptyset\b|\\varnothing\b/g, "∅"],
  [/\\neg\b|\\lnot\b/g, "¬"],
  [/\\land\b|\\wedge\b/g, "∧"],
  [/\\lor\b|\\vee\b/g, "∨"],
  [/\\therefore\b/g, "∴"],
  [/\\because\b/g, "∵"],
  // Arithmetic & misc
  [/\\pm\b/g, "±"],
  [/\\mp\b/g, "∓"],
  [/\\times\b/g, "×"],
  [/\\div\b/g, "÷"],
  [/\\cdot\b/g, "·"],
  [/\\circ\b/g, "∘"],
  [/\\bullet\b/g, "•"],
  [/\\oplus\b/g, "⊕"],
  [/\\otimes\b/g, "⊗"],
  [/\\angle\b/g, "∠"],
  [/\\perp\b/g, "⊥"],
  [/\\parallel\b/g, "∥"],
  [/\\degree\b/g, "°"],
  [/\\cdots\b/g, "⋯"],
  [/\\ldots\b|\\dots\b/g, "…"],
  [/\\mathbb\{R\}/g, "ℝ"],
  [/\\mathbb\{N\}/g, "ℕ"],
  [/\\mathbb\{Z\}/g, "ℤ"],
  [/\\mathbb\{Q\}/g, "ℚ"],
  [/\\mathbb\{C\}/g, "ℂ"],
];

const SUPERSCRIPT_MAP: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  "=": "⁼",
  "(": "⁽",
  ")": "⁾",
  n: "ⁿ",
  i: "ⁱ",
  a: "ᵃ",
  b: "ᵇ",
  c: "ᶜ",
  d: "ᵈ",
  e: "ᵉ",
  f: "ᶠ",
  g: "ᵍ",
  h: "ʰ",
  j: "ʲ",
  k: "ᵏ",
  l: "ˡ",
  m: "ᵐ",
  o: "ᵒ",
  p: "ᵖ",
  r: "ʳ",
  s: "ˢ",
  t: "ᵗ",
  u: "ᵘ",
  v: "ᵛ",
  w: "ʷ",
  x: "ˣ",
  y: "ʸ",
  z: "ᶻ",
  T: "ᵀ",
};

const SUBSCRIPT_MAP: Record<string, string> = {
  "0": "₀",
  "1": "₁",
  "2": "₂",
  "3": "₃",
  "4": "₄",
  "5": "₅",
  "6": "₆",
  "7": "₇",
  "8": "₈",
  "9": "₉",
  "+": "₊",
  "-": "₋",
  "=": "₌",
  "(": "₍",
  ")": "₎",
  a: "ₐ",
  e: "ₑ",
  h: "ₕ",
  i: "ᵢ",
  j: "ⱼ",
  k: "ₖ",
  l: "ₗ",
  m: "ₘ",
  n: "ₙ",
  o: "ₒ",
  p: "ₚ",
  r: "ᵣ",
  s: "ₛ",
  t: "ₜ",
  u: "ᵤ",
  v: "ᵥ",
  x: "ₓ",
};

function convertScript(raw: string, map: Record<string, string>, fallbackPrefix: string): string {
  const chars = Array.from(raw);
  if (chars.length > 0 && chars.every((ch) => ch in map)) {
    return chars.map((ch) => map[ch]).join("");
  }
  return `${fallbackPrefix}(${raw})`;
}

/** Extract `{...}` balanced group starting at `startIdx`, returning content and end index. */
function readBraceGroup(str: string, startIdx: number): { content: string; nextIdx: number } | null {
  if (str[startIdx] !== "{") return null;
  let depth = 0;
  for (let i = startIdx; i < str.length; i += 1) {
    if (str[i] === "{") depth += 1;
    else if (str[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return { content: str.slice(startIdx + 1, i), nextIdx: i + 1 };
      }
    }
  }
  return null;
}

function replaceCommand2(
  input: string,
  cmd: string,
  format: (a: string, b: string) => string,
): string {
  let out = input;
  let guard = 0;
  while (guard < 40) {
    const idx = out.indexOf(cmd);
    if (idx < 0) break;
    guard += 1;
    let pos = idx + cmd.length;
    while (pos < out.length && out[pos] === " ") pos += 1;
    const g1 = readBraceGroup(out, pos);
    if (!g1) break;
    pos = g1.nextIdx;
    while (pos < out.length && out[pos] === " ") pos += 1;
    const g2 = readBraceGroup(out, pos);
    if (!g2) break;
    out = out.slice(0, idx) + format(g1.content, g2.content) + out.slice(g2.nextIdx);
  }
  return out;
}

function replaceCommand1(
  input: string,
  cmd: string,
  format: (a: string) => string,
): string {
  let out = input;
  let guard = 0;
  while (guard < 40) {
    const idx = out.indexOf(cmd);
    if (idx < 0) break;
    guard += 1;
    let pos = idx + cmd.length;
    while (pos < out.length && out[pos] === " ") pos += 1;
    const g1 = readBraceGroup(out, pos);
    if (!g1) break;
    out = out.slice(0, idx) + format(g1.content) + out.slice(g1.nextIdx);
  }
  return out;
}

/** Converts LaTeX math expressions into clean, readable Unicode mathematical notation. */
export function formatLatexMath(latex: string): string {
  let s = (latex || "").trim();
  // Strip outer $$ if passed directly
  s = s.replace(/^\$\$\s*/, "").replace(/\s*\$\$$/, "").trim();

  // Line breaks & spacing helpers
  s = s.replace(/\\\\/g, "\n");
  s = s.replace(/\\(left|right)\b/g, "");
  s = s.replace(/\\(quad|qquad)\b/g, "  ");
  s = s.replace(/\\[,;:!]/g, " ");
  s = s.replace(/\\(text|mathrm|mathbf|mathit|operatorname|mathcal)\{([^}]*)\}/g, "$2");
  s = s.replace(/\\begin\{[^}]*\}/g, "").replace(/\\end\{[^}]*\}/g, "");

  // Fractions & square roots (supports nested braces)
  s = replaceCommand2(s, "\\frac", (a, b) => {
    const na = a.trim();
    const nb = b.trim();
    const wrapA = /[+\-\s]/.test(na) ? `(${na})` : na;
    const wrapB = /[+\-\s]/.test(nb) ? `(${nb})` : nb;
    return `${wrapA} / ${wrapB}`;
  });
  s = replaceCommand2(s, "\\binom", (a, b) => `C(${a.trim()}, ${b.trim()})`);
  s = replaceCommand1(s, "\\sqrt", (a) => `√(${a.trim()})`);
  s = replaceCommand1(s, "\\hat", (a) => `${a.trim()}\u0302`);
  s = replaceCommand1(s, "\\bar", (a) => `${a.trim()}\u0304`);
  s = replaceCommand1(s, "\\vec", (a) => `${a.trim()}\u20D7`);

  // Symbol substitution
  for (const [re, sym] of LATEX_SYMBOLS) {
    s = s.replace(re, sym);
  }

  // Superscripts & subscripts (braced and single-char)
  s = s.replace(/\^\{([^{}]+)\}/g, (_m, inner: string) =>
    convertScript(inner.trim(), SUPERSCRIPT_MAP, "^"),
  );
  s = s.replace(/\^([0-9a-zA-Z+\-])/g, (_m, ch: string) =>
    SUPERSCRIPT_MAP[ch] ?? `^${ch}`,
  );
  s = s.replace(/_\{([^{}]+)\}/g, (_m, inner: string) =>
    convertScript(inner.trim(), SUBSCRIPT_MAP, "_"),
  );
  s = s.replace(/_([0-9a-zA-Z+\-])/g, (_m, ch: string) =>
    SUBSCRIPT_MAP[ch] ?? `_${ch}`,
  );

  // Clean stray braces used only for grouping
  s = s.replace(/\\\{/g, "{").replace(/\\\}/g, "}");
  s = s.replace(/[{}]/g, "");
  s = s.replace(/[ \t]{2,}/g, " ");
  return s.trim();
}

export interface MathBlockProps {
  latex: string;
  inline?: boolean;
}

export const MathBlock = memo(function MathBlock({ latex, inline = false }: MathBlockProps) {
  const { theme } = useTheme();
  const [showRaw, setShowRaw] = useState(false);
  const [copied, setCopied] = useState(false);

  const formatted = useMemo(() => formatLatexMath(latex), [latex]);

  if (inline) {
    return (
      <Text
        style={[
          styles.inlineMath,
          { backgroundColor: theme.bgCode, color: theme.text },
        ]}
      >
        {` ${formatted} `}
      </Text>
    );
  }

  const handleCopy = async () => {
    await Clipboard.setStringAsync(latex);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <View
      style={[
        styles.richCard,
        { backgroundColor: theme.bgCard, borderColor: theme.border },
      ]}
    >
      <View style={[styles.richCardHeader, { borderBottomColor: theme.border }]}>
        <Text style={[styles.richCardTag, { color: theme.textMuted }]}>MATH</Text>
        <View style={styles.richHeaderActions}>
          <Pressable
            onPress={() => setShowRaw((v) => !v)}
            hitSlop={8}
            style={styles.richActionBtn}
          >
            {showRaw ? (
              <IconEye size={12} color={theme.accent} />
            ) : (
              <IconCode size={12} color={theme.textSoft} />
            )}
            <Text style={[styles.richActionText, { color: showRaw ? theme.accent : theme.textSoft }]}>
              {showRaw ? "Rendered" : "LaTeX"}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => void handleCopy()}
            hitSlop={8}
            style={styles.richActionBtn}
          >
            {copied ? (
              <IconCheck size={12} color={theme.ok} />
            ) : (
              <IconCopy size={12} color={theme.textSoft} />
            )}
            <Text style={[styles.richActionText, { color: copied ? theme.ok : theme.textSoft }]}>
              {copied ? "Copied" : "Copy"}
            </Text>
          </Pressable>
        </View>
      </View>

      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.mathScrollInner}
      >
        {showRaw ? (
          <Text selectable style={[styles.monoSource, { color: theme.textSoft }]}>
            {latex.trim()}
          </Text>
        ) : (
          <Text selectable style={[styles.mathDisplayText, { color: theme.text }]}>
            {formatted}
          </Text>
        )}
      </ScrollView>
    </View>
  );
});

// ============================================================================
// 3. MermaidBlock (Flowchart/Graph + SequenceDiagram Native SVG Renderer)
// ============================================================================

type FlowShape = "rect" | "round" | "stadium" | "circle" | "diamond" | "subroutine" | "cylinder";

interface FlowNode {
  id: string;
  label: string;
  shape: FlowShape;
}

interface FlowEdge {
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
  thick?: boolean;
  arrow?: boolean;
}

interface ParsedFlowchart {
  kind: "flowchart";
  direction: "TD" | "TB" | "BT" | "LR" | "RL";
  nodes: FlowNode[];
  edges: FlowEdge[];
}

interface SequenceMessage {
  kind: "msg";
  from: string;
  to: string;
  text: string;
  dashed: boolean;
  arrow: boolean;
}

interface SequenceNote {
  kind: "note";
  actors: string[];
  text: string;
}

interface ParsedSequence {
  kind: "sequence";
  participants: Array<{ id: string; label: string }>;
  items: Array<SequenceMessage | SequenceNote>;
}

type ParsedMermaid = ParsedFlowchart | ParsedSequence | { kind: "unsupported"; header: string };

function parseFlowNodeToken(raw: string): FlowNode | null {
  const s = raw.trim();
  if (!s) return null;

  const patterns: Array<{ re: RegExp; shape: FlowShape }> = [
    { re: /^([A-Za-z0-9_-]+)\s*\(\[([^\]]+)\]\)$/, shape: "stadium" },
    { re: /^([A-Za-z0-9_-]+)\s*\(\(([^)]+)\)\)$/, shape: "circle" },
    { re: /^([A-Za-z0-9_-]+)\s*\[\(([^)]+)\)\]$/, shape: "cylinder" },
    { re: /^([A-Za-z0-9_-]+)\s*\[\[([^\]]+)\]\]$/, shape: "subroutine" },
    { re: /^([A-Za-z0-9_-]+)\s*\{([^}]+)\}$/, shape: "diamond" },
    { re: /^([A-Za-z0-9_-]+)\s*\(([^)]+)\)$/, shape: "round" },
    { re: /^([A-Za-z0-9_-]+)\s*\[([^\]]+)\]$/, shape: "rect" },
    { re: /^([A-Za-z0-9_-]+)$/, shape: "rect" },
  ];

  for (const p of patterns) {
    const m = p.re.exec(s);
    if (m) {
      const id = m[1];
      const rawLbl = (m[2] ?? id).trim().replace(/^"(.*)"$/, "$1");
      return { id, label: rawLbl || id, shape: p.shape };
    }
  }
  return null;
}

function parseMermaidCode(code: string): ParsedMermaid {
  const rawLines = (code || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("%%"));

  if (rawLines.length === 0) return { kind: "unsupported", header: "empty" };

  const first = rawLines[0];

  // 1. Sequence Diagram
  if (/^sequenceDiagram\b/i.test(first)) {
    const partMap = new Map<string, string>();
    const partOrder: string[] = [];
    const items: Array<SequenceMessage | SequenceNote> = [];

    const ensurePart = (id: string, label?: string) => {
      const cleanId = id.trim();
      if (!cleanId) return;
      if (!partMap.has(cleanId)) {
        partOrder.push(cleanId);
        partMap.set(cleanId, (label || cleanId).trim());
      } else if (label) {
        partMap.set(cleanId, label.trim());
      }
    };

    for (let i = 1; i < rawLines.length; i += 1) {
      const line = rawLines[i];
      const pMatch = /^(?:participant|actor)\s+([^\s]+)(?:\s+as\s+(.+))?$/i.exec(line);
      if (pMatch) {
        ensurePart(pMatch[1], pMatch[2]);
        continue;
      }

      const noteMatch = /^Note\s+(?:over|left of|right of)\s+([^:]+):\s*(.*)$/i.exec(line);
      if (noteMatch) {
        const actors = noteMatch[1]
          .split(",")
          .map((a) => a.trim())
          .filter(Boolean);
        for (const a of actors) ensurePart(a);
        items.push({ kind: "note", actors, text: noteMatch[2].trim() });
        continue;
      }

      const msgMatch = /^([^\s-]+)\s*(-->>|->>|-->|->|-x|--x)\s*[+-]?([^\s:]+)\s*:\s*(.*)$/.exec(line);
      if (msgMatch) {
        const from = msgMatch[1].trim();
        const op = msgMatch[2];
        const to = msgMatch[3].trim();
        const text = msgMatch[4].trim();
        ensurePart(from);
        ensurePart(to);
        items.push({
          kind: "msg",
          from,
          to,
          text,
          dashed: op.startsWith("--"),
          arrow: !op.endsWith("x"),
        });
      }
    }

    return {
      kind: "sequence",
      participants: partOrder.map((id) => ({ id, label: partMap.get(id) ?? id })),
      items,
    };
  }

  // 2. Flowchart / Graph
  const flowHead = /^(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)\b/i.exec(first);
  if (flowHead || /^(?:flowchart|graph)\b/i.test(first)) {
    const direction = (flowHead ? flowHead[1].toUpperCase() : "TD") as ParsedFlowchart["direction"];
    const nodeMap = new Map<string, FlowNode>();
    const nodeOrder: string[] = [];
    const edges: FlowEdge[] = [];

    const upsertNode = (n: FlowNode) => {
      if (!nodeMap.has(n.id)) {
        nodeOrder.push(n.id);
        nodeMap.set(n.id, n);
      } else {
        const existing = nodeMap.get(n.id)!;
        // Prefer richer label/shape when explicitly declared
        if (n.label !== n.id || n.shape !== "rect") {
          nodeMap.set(n.id, { ...existing, label: n.label, shape: n.shape });
        }
      }
    };

    const connectorRe =
      /\s*(?:-->\|([^|]+)\||-\.->\|([^|]+)\||==>\|([^|]+)\||--\s+([^->\n]+?)\s+-->|-\.\s+([^.\n]+?)\s+\.->|(-->|-\.->|==>|---))\s*/g;

    for (let i = 1; i < rawLines.length; i += 1) {
      const line = rawLines[i].replace(/;$/, "").trim();
      if (
        !line ||
        /^(?:subgraph|end|classDef|class|style|linkStyle|click|direction)\b/i.test(line)
      ) {
        continue;
      }

      // Split line into node segments and connectors
      connectorRe.lastIndex = 0;
      const matches: Array<{
        index: number;
        length: number;
        label?: string;
        dashed: boolean;
        thick: boolean;
        arrow: boolean;
      }> = [];
      let m: RegExpExecArray | null;
      while ((m = connectorRe.exec(line)) !== null) {
        const rawConn = m[0].trim();
        const label = (m[1] || m[2] || m[3] || m[4] || m[5] || "").trim() || undefined;
        matches.push({
          index: m.index,
          length: m[0].length,
          label,
          dashed: rawConn.includes("-."),
          thick: rawConn.includes("=="),
          arrow: !rawConn.startsWith("---"),
        });
      }

      if (matches.length === 0) {
        const standalone = parseFlowNodeToken(line);
        if (standalone) upsertNode(standalone);
        continue;
      }

      const segs: string[] = [];
      let cursor = 0;
      for (const cm of matches) {
        segs.push(line.slice(cursor, cm.index).trim());
        cursor = cm.index + cm.length;
      }
      segs.push(line.slice(cursor).trim());

      for (let sIdx = 0; sIdx < matches.length; sIdx += 1) {
        const left = parseFlowNodeToken(segs[sIdx]);
        const right = parseFlowNodeToken(segs[sIdx + 1]);
        if (!left || !right) continue;
        upsertNode(left);
        upsertNode(right);
        edges.push({
          from: left.id,
          to: right.id,
          label: matches[sIdx].label,
          dashed: matches[sIdx].dashed,
          thick: matches[sIdx].thick,
          arrow: matches[sIdx].arrow,
        });
      }
    }

    return {
      kind: "flowchart",
      direction,
      nodes: nodeOrder.map((id) => nodeMap.get(id)!),
      edges,
    };
  }

  return { kind: "unsupported", header: first.split(/\s+/)[0] || "mermaid" };
}

function FlowchartSvg({ data }: { data: ParsedFlowchart }) {
  const { theme } = useTheme();
  const isHorizontal = data.direction === "LR" || data.direction === "RL";
  const isReversed = data.direction === "BT" || data.direction === "RL";

  // MOB-PERF-07: Cap node count (60) and clamp SVG dimensions (2400px) to prevent native texture OOM
  const cappedNodes = useMemo(() => data.nodes.slice(0, 60), [data.nodes]);
  const truncatedCount = Math.max(0, data.nodes.length - cappedNodes.length);
  const cappedEdges = useMemo(() => {
    const allowed = new Set(cappedNodes.map((n) => n.id));
    return data.edges.filter((e) => allowed.has(e.from) && allowed.has(e.to));
  }, [cappedNodes, data.edges]);

  const layout = useMemo(() => {
    const ranks = new Map<string, number>();
    const inDeg = new Map<string, number>();
    const adj = new Map<string, string[]>();
    for (const n of cappedNodes) {
      ranks.set(n.id, 0);
      inDeg.set(n.id, 0);
      adj.set(n.id, []);
    }
    for (const e of cappedEdges) {
      if (e.from !== e.to) {
        adj.get(e.from)?.push(e.to);
        inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
      }
    }

    // BFS topological ranking with cycle guard
    const queue: string[] = [];
    for (const n of cappedNodes) {
      if ((inDeg.get(n.id) ?? 0) === 0) queue.push(n.id);
    }
    if (queue.length === 0 && cappedNodes.length > 0) queue.push(cappedNodes[0].id);

    const visitedCount = new Map<string, number>();
    while (queue.length > 0) {
      const u = queue.shift()!;
      const uRank = ranks.get(u) ?? 0;
      for (const v of adj.get(u) ?? []) {
        const visits = (visitedCount.get(v) ?? 0) + 1;
        visitedCount.set(v, visits);
        if (visits > cappedNodes.length) continue;
        if (uRank + 1 > (ranks.get(v) ?? 0)) {
          ranks.set(v, uRank + 1);
          queue.push(v);
        }
      }
    }

    // Group by rank
    const levels = new Map<number, FlowNode[]>();
    let maxRank = 0;
    for (const n of cappedNodes) {
      const r = ranks.get(n.id) ?? 0;
      if (r > maxRank) maxRank = r;
      const arr = levels.get(r) ?? [];
      arr.push(n);
      levels.set(r, arr);
    }

    const nodeW = 128;
    const nodeH = 44;
    const gapMain = isHorizontal ? 62 : 52;
    const gapCross = isHorizontal ? 26 : 24;
    const pad = 24;

    let maxCrossCount = 1;
    levels.forEach((arr) => {
      if (arr.length > maxCrossCount) maxCrossCount = arr.length;
    });

    const totalMain = (maxRank + 1) * (isHorizontal ? nodeW : nodeH) + maxRank * gapMain + pad * 2;
    const totalCross =
      maxCrossCount * (isHorizontal ? nodeH : nodeW) + (maxCrossCount - 1) * gapCross + pad * 2;

    const width = Math.min(2400, Math.max(280, isHorizontal ? totalMain : totalCross));
    const height = Math.min(2400, Math.max(150, isHorizontal ? totalCross : totalMain));

    const pos = new Map<string, { x: number; y: number; w: number; h: number; node: FlowNode }>();
    levels.forEach((arr, rawRank) => {
      const rank = isReversed ? maxRank - rawRank : rawRank;
      const count = arr.length;
      const span =
        count * (isHorizontal ? nodeH : nodeW) + Math.max(0, count - 1) * gapCross;
      const startCross = ((isHorizontal ? height : width) - span) / 2;

      arr.forEach((node, idx) => {
        const mainPos = pad + rank * ((isHorizontal ? nodeW : nodeH) + gapMain);
        const crossPos = startCross + idx * ((isHorizontal ? nodeH : nodeW) + gapCross);
        pos.set(node.id, {
          x: isHorizontal ? mainPos : crossPos,
          y: isHorizontal ? crossPos : mainPos,
          w: nodeW,
          h: nodeH,
          node,
        });
      });
    });

    return { width, height, pos };
  }, [cappedNodes, cappedEdges, isHorizontal, isReversed]);

  const edgeStroke = theme.mode === "light" ? "rgba(55, 53, 47, 0.55)" : "rgba(255, 255, 255, 0.45)";

  return (
    <View>
      <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false}>
        <Svg width={layout.width} height={layout.height}>
          {/* Edges */}
          {cappedEdges.map((e, idx) => {
          const a = layout.pos.get(e.from);
          const b = layout.pos.get(e.to);
          if (!a || !b) return null;

          let x1: number;
          let y1: number;
          let x2: number;
          let y2: number;
          if (isHorizontal) {
            const forward = b.x >= a.x;
            x1 = forward ? a.x + a.w : a.x;
            y1 = a.y + a.h / 2;
            x2 = forward ? b.x : b.x + b.w;
            y2 = b.y + b.h / 2;
          } else {
            const forward = b.y >= a.y;
            x1 = a.x + a.w / 2;
            y1 = forward ? a.y + a.h : a.y;
            x2 = b.x + b.w / 2;
            y2 = forward ? b.y : b.y + b.h;
          }

          const mx = (x1 + x2) / 2;
          const my = (y1 + y2) / 2;
          const d = isHorizontal
            ? `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`
            : `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
          const angle = isHorizontal
            ? Math.atan2(y2 - y2, x2 - mx)
            : Math.atan2(y2 - my, x2 - x2);
          const arrowLen = 8;
          const arrowHalf = 4;
          const bx = x2 - Math.cos(angle) * arrowLen;
          const by = y2 - Math.sin(angle) * arrowLen;
          const pts = `${x2},${y2} ${bx - Math.sin(angle) * arrowHalf},${by + Math.cos(angle) * arrowHalf} ${bx + Math.sin(angle) * arrowHalf},${by - Math.cos(angle) * arrowHalf}`;

          return (
            <G key={idx}>
              <Path
                d={d}
                stroke={e.thick ? theme.accent : edgeStroke}
                strokeWidth={e.thick ? 2.4 : 1.5}
                strokeDasharray={e.dashed ? "5,4" : undefined}
                fill="none"
              />
              {e.arrow !== false ? (
                <Polygon points={pts} fill={e.thick ? theme.accent : edgeStroke} />
              ) : null}
              {e.label ? (
                <G>
                  <Rect
                    x={mx - Math.max(18, e.label.length * 3.5 + 8)}
                    y={my - 9}
                    width={Math.max(36, e.label.length * 7 + 16)}
                    height={18}
                    rx={9}
                    fill={theme.bgElevated}
                    stroke={theme.borderStrong}
                    strokeWidth={0.8}
                  />
                  <SvgText
                    x={mx}
                    y={my + 3.5}
                    fontSize={10}
                    fontWeight="600"
                    fill={theme.textSoft}
                    textAnchor="middle"
                  >
                    {e.label.slice(0, 18)}
                  </SvgText>
                </G>
              ) : null}
            </G>
          );
        })}

        {/* Nodes */}
        {Array.from(layout.pos.values()).map(({ x, y, w, h, node }) => {
          const cx = x + w / 2;
          const cy = y + h / 2;
          const label = node.label.length > 18 ? `${node.label.slice(0, 17)}…` : node.label;
          return (
            <G key={node.id}>
              {node.shape === "diamond" ? (
                <Polygon
                  points={`${cx},${y - 4} ${x + w + 4},${cy} ${cx},${y + h + 4} ${x - 4},${cy}`}
                  fill={theme.accentBg}
                  stroke={theme.accent}
                  strokeWidth={1.4}
                />
              ) : node.shape === "circle" ? (
                <Circle
                  cx={cx}
                  cy={cy}
                  r={Math.min(w, h) / 2 + 4}
                  fill={theme.bgElevated}
                  stroke={theme.accent}
                  strokeWidth={1.4}
                />
              ) : (
                <Rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  rx={node.shape === "stadium" ? h / 2 : node.shape === "round" ? 12 : 6}
                  fill={theme.bgElevated}
                  stroke={node.shape === "subroutine" ? theme.accent : theme.borderStrong}
                  strokeWidth={1.3}
                />
              )}
              <SvgText
                x={cx}
                y={cy + 4}
                fontSize={11.5}
                fontWeight="600"
                fill={theme.text}
                textAnchor="middle"
              >
                {label}
              </SvgText>
            </G>
          );
        })}
      </Svg>
      </ScrollView>
      {truncatedCount > 0 ? (
        <Text style={{ fontSize: 11, color: theme.textMuted, paddingHorizontal: 8, paddingTop: 4 }}>
          Showing first 60 of {data.nodes.length} diagram nodes.
        </Text>
      ) : null}
    </View>
  );
}

function SequenceSvg({ data }: { data: ParsedSequence }) {
  const { theme } = useTheme();
  const colW = 122;
  const padX = 24;
  const headerH = 34;
  const rowH = 44;
  const count = Math.max(1, data.participants.length);
  const width = Math.max(280, padX * 2 + count * colW);
  const bodyH = Math.max(1, data.items.length) * rowH + 22;
  const height = headerH * 2 + bodyH + 28;

  const xByActor = new Map<string, number>();
  data.participants.forEach((p, idx) => {
    xByActor.set(p.id, padX + idx * colW + colW / 2);
  });

  const lifelineColor = theme.borderStrong;

  return (
    <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false}>
      <Svg width={width} height={height}>
        {/* Lifelines & Participant Headers/Footers */}
        {data.participants.map((p) => {
          const x = xByActor.get(p.id)!;
          const boxW = Math.min(106, colW - 14);
          return (
            <G key={p.id}>
              <Line
                x1={x}
                y1={14 + headerH}
                x2={x}
                y2={height - 14 - headerH}
                stroke={lifelineColor}
                strokeWidth={1.2}
                strokeDasharray="4,4"
              />
              {/* Top box */}
              <Rect
                x={x - boxW / 2}
                y={14}
                width={boxW}
                height={headerH}
                rx={7}
                fill={theme.bgElevated}
                stroke={theme.accentBorder}
                strokeWidth={1.3}
              />
              <SvgText
                x={x}
                y={14 + headerH / 2 + 4}
                fontSize={11.5}
                fontWeight="700"
                fill={theme.text}
                textAnchor="middle"
              >
                {p.label.slice(0, 14)}
              </SvgText>
              {/* Bottom box */}
              <Rect
                x={x - boxW / 2}
                y={height - 14 - headerH}
                width={boxW}
                height={headerH}
                rx={7}
                fill={theme.bgElevated}
                stroke={theme.borderStrong}
                strokeWidth={1.1}
              />
              <SvgText
                x={x}
                y={height - 14 - headerH / 2 + 4}
                fontSize={11}
                fontWeight="600"
                fill={theme.textSoft}
                textAnchor="middle"
              >
                {p.label.slice(0, 14)}
              </SvgText>
            </G>
          );
        })}

        {/* Messages & Notes */}
        {data.items.map((item, idx) => {
          const y = 14 + headerH + 28 + idx * rowH;
          if (item.kind === "note") {
            const xs = item.actors
              .map((a) => xByActor.get(a))
              .filter((v): v is number => v !== undefined);
            const cx = xs.length > 0 ? xs.reduce((s, v) => s + v, 0) / xs.length : width / 2;
            const nw = Math.min(200, Math.max(90, item.text.length * 6.5 + 18));
            return (
              <G key={idx}>
                <Rect
                  x={cx - nw / 2}
                  y={y - 13}
                  width={nw}
                  height={24}
                  rx={6}
                  fill={theme.warnBg}
                  stroke={theme.warn}
                  strokeWidth={1}
                />
                <SvgText
                  x={cx}
                  y={y + 3}
                  fontSize={10.5}
                  fontWeight="600"
                  fill={theme.warn}
                  textAnchor="middle"
                >
                  {item.text.slice(0, 28)}
                </SvgText>
              </G>
            );
          }

          const x1 = xByActor.get(item.from) ?? padX + colW / 2;
          const x2 = xByActor.get(item.to) ?? x1;

          if (x1 === x2) {
            // Self-message loop
            const loopW = 34;
            const d = `M ${x1} ${y - 8} L ${x1 + loopW} ${y - 8} L ${x1 + loopW} ${y + 10} L ${x1} ${y + 10}`;
            return (
              <G key={idx}>
                <Path
                  d={d}
                  stroke={theme.accent}
                  strokeWidth={1.5}
                  strokeDasharray={item.dashed ? "5,3" : undefined}
                  fill="none"
                />
                <Polygon
                  points={`${x1},${y + 10} ${x1 + 7},${y + 6} ${x1 + 7},${y + 14}`}
                  fill={theme.accent}
                />
                <SvgText
                  x={x1 + loopW + 6}
                  y={y + 4}
                  fontSize={10.5}
                  fill={theme.textSoft}
                  textAnchor="start"
                >
                  {item.text.slice(0, 22)}
                </SvgText>
              </G>
            );
          }

          const dir = x2 > x1 ? 1 : -1;
          const mx = (x1 + x2) / 2;
          return (
            <G key={idx}>
              <Line
                x1={x1}
                y1={y}
                x2={x2}
                y2={y}
                stroke={theme.accent}
                strokeWidth={1.6}
                strokeDasharray={item.dashed ? "5,3" : undefined}
              />
              {item.arrow ? (
                <Polygon
                  points={`${x2},${y} ${x2 - dir * 8},${y - 4.2} ${x2 - dir * 8},${y + 4.2}`}
                  fill={theme.accent}
                />
              ) : null}
              {item.text ? (
                <SvgText
                  x={mx}
                  y={y - 7}
                  fontSize={10.5}
                  fontWeight="600"
                  fill={theme.text}
                  textAnchor="middle"
                >
                  {item.text.slice(0, 28)}
                </SvgText>
              ) : null}
            </G>
          );
        })}
      </Svg>
    </ScrollView>
  );
}

export interface MermaidBlockProps {
  code: string;
}

export const MermaidBlock = memo(function MermaidBlock({ code }: MermaidBlockProps) {
  const { theme } = useTheme();
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);

  const parsed = useMemo(() => parseMermaidCode(code), [code]);

  const handleCopy = async () => {
    await Clipboard.setStringAsync(code);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const badgeLabel =
    parsed.kind === "flowchart"
      ? `MERMAID · FLOWCHART (${parsed.direction})`
      : parsed.kind === "sequence"
        ? "MERMAID · SEQUENCE"
        : "MERMAID";

  const canRenderDiagram =
    (parsed.kind === "flowchart" && parsed.nodes.length > 0) ||
    (parsed.kind === "sequence" && parsed.participants.length > 0);

  return (
    <View
      style={[
        styles.richCard,
        { backgroundColor: theme.bgCard, borderColor: theme.border },
      ]}
    >
      <View style={[styles.richCardHeader, { borderBottomColor: theme.border }]}>
        <Text style={[styles.richCardTag, { color: theme.textMuted }]}>{badgeLabel}</Text>
        <View style={styles.richHeaderActions}>
          {canRenderDiagram ? (
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setShowSource((v) => !v);
              }}
              hitSlop={8}
              style={styles.richActionBtn}
            >
              {showSource ? (
                <IconEye size={12} color={theme.accent} />
              ) : (
                <IconCode size={12} color={theme.textSoft} />
              )}
              <Text style={[styles.richActionText, { color: showSource ? theme.accent : theme.textSoft }]}>
                {showSource ? "Diagram" : "Source"}
              </Text>
            </Pressable>
          ) : null}
          <Pressable onPress={() => void handleCopy()} hitSlop={8} style={styles.richActionBtn}>
            {copied ? (
              <IconCheck size={12} color={theme.ok} />
            ) : (
              <IconCopy size={12} color={theme.textSoft} />
            )}
            <Text style={[styles.richActionText, { color: copied ? theme.ok : theme.textSoft }]}>
              {copied ? "Copied" : "Copy"}
            </Text>
          </Pressable>
        </View>
      </View>

      {showSource || !canRenderDiagram ? (
        <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false}>
          <Text selectable style={[styles.monoSource, { color: theme.textSoft, padding: 12 }]}>
            {code.trim()}
          </Text>
        </ScrollView>
      ) : parsed.kind === "flowchart" ? (
        <View style={styles.diagramBody}>
          <FlowchartSvg data={parsed} />
        </View>
      ) : (
        <View style={styles.diagramBody}>
          <SequenceSvg data={parsed} />
        </View>
      )}
    </View>
  );
});

// ============================================================================
// 4. TransclusionCard (![[Target Page]] Inline Embed)
// ============================================================================

export interface TransclusionCardProps {
  target: string;
  allNodes: TrackrNode[];
  onOpenNode?: (node: TrackrNode) => void;
  onOpenWikilink?: (target: string) => void;
}

function stripMarkdownToExcerpt(md: string): string {
  return (md || "")
    .replace(/```[\s\S]*?```/g, "[code]")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, a: string, b?: string) => b || a)
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~`>]/g, "")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function extractHeadingSection(md: string, heading: string): string {
  const targetLower = heading.trim().toLowerCase();
  if (!targetLower) return md;
  const lines = (md || "").replace(/\r\n/g, "\n").split("\n");
  let start = -1;
  let startLevel = 7;
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^(#{1,6})\s+(.+?)(?:\s+#+)?$/.exec(lines[i].trim());
    if (m && m[2].trim().toLowerCase() === targetLower) {
      start = i + 1;
      startLevel = m[1].length;
      break;
    }
  }
  if (start < 0) return md;
  const buf: string[] = [];
  for (let i = start; i < lines.length; i += 1) {
    const m = /^(#{1,6})\s+/.exec(lines[i].trim());
    if (m && m[1].length <= startLevel) break;
    buf.push(lines[i]);
  }
  return buf.join("\n").trim() || md;
}

export const TransclusionCard = memo(function TransclusionCard({
  target,
  allNodes,
  onOpenNode,
  onOpenWikilink,
}: TransclusionCardProps) {
  const { theme } = useTheme();

  const { pageName, subpath, matched } = useMemo(() => {
    const cleaned = (target || "").split("|")[0].trim();
    const hashIdx = cleaned.indexOf("#");
    const name = (hashIdx >= 0 ? cleaned.slice(0, hashIdx) : cleaned).trim();
    const sub = hashIdx >= 0 ? cleaned.slice(hashIdx + 1).trim() : "";
    const lower = name.toLowerCase();
    const numericId = /^\d+$/.test(name) ? Number(name) : -1;

    const found =
      allNodes.find(
        (n) =>
          !isTrashedNode(n) &&
          !isTemplateNode(n) &&
          !isBackingList(n) &&
          (n.title.trim().toLowerCase() === lower || (numericId > 0 && n.id === numericId)),
      ) ?? null;

    return { pageName: name, subpath: sub, matched: found };
  }, [allNodes, target]);

  if (!matched) {
    return (
      <Pressable
        onPress={() => {
          void Haptics.selectionAsync();
          onOpenWikilink?.(pageName || target);
        }}
        style={[
          styles.unresolvedCard,
          { backgroundColor: theme.bgCard, borderColor: theme.borderStrong },
        ]}
      >
        <IconFileText size={14} color={theme.textDim} />
        <Text style={{ fontSize: 13, color: theme.textMuted, flex: 1 }} numberOfLines={1}>
          Embed not found: {pageName || target}
        </Text>
        <Text style={{ fontSize: 12, fontWeight: "600", color: theme.accent }}>Open</Text>
      </Pressable>
    );
  }

  const propEntries = Object.entries(matched.props || {})
    .filter(([k, v]) => !isInternalPropKey(k) && v !== undefined && v !== null && String(v).trim() !== "")
    .slice(0, 4);

  const rawBody = subpath ? extractHeadingSection(matched.body_md || "", subpath) : matched.body_md || "";
  const excerpt = stripMarkdownToExcerpt(rawBody);
  const pageIcon = typeof matched.props?.icon === "string" ? matched.props.icon.trim() : "";

  return (
    <Pressable
      onPress={() => {
        void Haptics.selectionAsync();
        if (onOpenNode) onOpenNode(matched);
        else onOpenWikilink?.(matched.title);
      }}
      style={[
        styles.transclusionCard,
        {
          backgroundColor: theme.bgCard,
          borderColor: theme.border,
          borderLeftColor: theme.accent,
        },
      ]}
    >
      <View style={styles.transclusionHead}>
        {pageIcon ? (
          <View style={[styles.miniIconBadge, { backgroundColor: theme.accentBg }]}>
            <Text style={{ fontSize: 11, fontWeight: "700", color: theme.accent }}>
              {pageIcon.slice(0, 3)}
            </Text>
          </View>
        ) : (
          <IconFileText size={14} color={theme.accent} />
        )}
        <Text style={[styles.transclusionTitle, { color: theme.text }]} numberOfLines={1}>
          {matched.title || "Untitled"}
        </Text>
        {subpath ? (
          <View style={[styles.subpathPill, { backgroundColor: theme.pillBg }]}>
            <Text style={{ fontSize: 10.5, fontWeight: "600", color: theme.textMuted }} numberOfLines={1}>
              #{subpath}
            </Text>
          </View>
        ) : null}
        <IconChevronRight size={14} color={theme.textDim} />
      </View>

      {propEntries.length > 0 ? (
        <View style={styles.transclusionProps}>
          {propEntries.map(([k, v]) => (
            <View
              key={k}
              style={[
                styles.propChip,
                { backgroundColor: theme.pillBg, borderColor: theme.border },
              ]}
            >
              <Text style={{ fontSize: 11, color: theme.textMuted }}>{k}: </Text>
              <Text style={{ fontSize: 11, fontWeight: "600", color: theme.textSoft }} numberOfLines={1}>
                {String(v).slice(0, 24)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {excerpt ? (
        <Text style={[styles.transclusionExcerpt, { color: theme.textSoft }]} numberOfLines={4}>
          {excerpt}
        </Text>
      ) : (
        <Text style={{ fontSize: 12.5, color: theme.textDim, fontStyle: "italic" }}>
          Empty page
        </Text>
      )}
    </Pressable>
  );
});

// ============================================================================
// Styles
// ============================================================================

const styles = StyleSheet.create({
  calloutBox: {
    borderLeftWidth: 3.5,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    overflow: "hidden",
  },
  calloutHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  calloutTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  calloutBody: {
    paddingHorizontal: 12,
    paddingBottom: 11,
  },
  calloutBodyText: {
    fontSize: 14.5,
    lineHeight: 21,
  },
  inlineMath: {
    fontFamily: "serif",
    fontSize: 14.5,
    borderRadius: 4,
  },
  richCard: {
    borderRadius: 11,
    borderWidth: 1,
    overflow: "hidden",
  },
  richCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  richCardTag: {
    fontSize: 10.5,
    fontFamily: "monospace",
    fontWeight: "700",
    letterSpacing: 0.4,
  },
  richHeaderActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  richActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  richActionText: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  mathScrollInner: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    minWidth: "100%",
    justifyContent: "center",
  },
  mathDisplayText: {
    fontFamily: "serif",
    fontSize: 18,
    lineHeight: 28,
    textAlign: "center",
  },
  monoSource: {
    fontFamily: "monospace",
    fontSize: 12.5,
    lineHeight: 19,
  },
  diagramBody: {
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  unresolvedCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 9,
    borderWidth: 1,
    borderStyle: "dashed",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  transclusionCard: {
    borderRadius: 10,
    borderWidth: 1,
    borderLeftWidth: 3.5,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 7,
  },
  transclusionHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  miniIconBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  transclusionTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: "700",
  },
  subpathPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    maxWidth: 110,
  },
  transclusionProps: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 5,
  },
  propChip: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  transclusionExcerpt: {
    fontSize: 13.5,
    lineHeight: 19.5,
  },
});
