// Folding a Markdown heading: a ▾ in the left margin beside each heading line
// folds everything up to the next heading of the same or a higher level (rows
// and blocks included), as lang-markdown's own heading fold reads it. Only
// headings get a toggle; Ctrl+Shift+[ and ] fold and unfold at the cursor.
// The page's own editor has it (the foldHeadings prop). The toggle is
// positioned outside the line, so the text and its measured heights stay as
// they were.

import { codeFolding, foldable, foldEffect, foldedRanges, foldKeymap, unfoldEffect } from "@codemirror/language";
import { RangeSetBuilder, type EditorState } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  keymap,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";

const HEADING = /^#{1,6}\s/;

/** The fold that starts at the end of a heading line, if it is folded. */
function foldedAt(state: EditorState, lineTo: number): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null;
  foldedRanges(state).between(lineTo, lineTo, (from, to) => {
    if (from === lineTo) found = { from, to };
  });
  return found;
}

/**
 * If 1-based line `lineNumber` is a currently folded heading, returns the 0-based
 * last line of its folded section; otherwise returns `null`.
 */
export function foldedHeadingEndLine(state: EditorState, lineNumber: number): number | null {
  if (lineNumber < 1 || lineNumber > state.doc.lines) return null;
  const line = state.doc.line(lineNumber);
  if (!HEADING.test(line.text)) return null;
  const folded = foldedAt(state, line.to);
  if (!folded || folded.to <= line.to) return null;
  return state.doc.lineAt(folded.to).number - 1;
}

class FoldToggle extends WidgetType {
  constructor(readonly open: boolean, readonly lineFrom: number) {
    super();
  }
  eq(other: FoldToggle) {
    return other.open === this.open && other.lineFrom === this.lineFrom;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = this.open ? "cm-heading-fold" : "cm-heading-fold folded";
    el.title = this.open ? "Fold this heading" : "Unfold this heading";
    el.setAttribute("aria-hidden", "true");
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleHeading(view, this.lineFrom);
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/** Folds or unfolds the heading on the line starting at `lineFrom`. */
function toggleHeading(view: EditorView, lineFrom: number): boolean {
  const state = view.state;
  const line = state.doc.lineAt(lineFrom);
  if (!HEADING.test(line.text)) return false;
  const folded = foldedAt(state, line.to);
  if (folded) {
    view.dispatch({ effects: unfoldEffect.of(folded) });
    return true;
  }
  const range = foldable(state, line.from, line.to);
  if (!range) return false;
  view.dispatch({ effects: foldEffect.of(range) });
  return true;
}

const FENCE_RE = /^\s*(`{3,}|~{3,})/;

/**
 * Folds or unfolds the Markdown heading at or enclosing the current cursor line
 * (skipping fenced code blocks). Moves the cursor to the heading end if folding
 * collapses the cursor's current line.
 */
export function toggleCurrentHeadingFold(view: EditorView): "folded" | "unfolded" | null {
  const state = view.state;
  const curLineNum = state.doc.lineAt(state.selection.main.head).number;
  // Walk top-down to track fenced code blocks accurately up to curLineNum.
  let inFence = false;
  let fenceChar = "";
  let headingLineNum = -1;
  for (let i = 1; i <= curLineNum; i++) {
    const text = state.doc.line(i).text;
    const fm = text.match(FENCE_RE);
    if (fm) {
      if (!inFence) {
        inFence = true;
        fenceChar = fm[1][0];
      } else if (fm[1][0] === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (!inFence && HEADING.test(text)) {
      headingLineNum = i;
    }
  }
  if (headingLineNum < 1) return null;
  const line = state.doc.line(headingLineNum);
  const folded = foldedAt(state, line.to);
  if (folded) {
    view.dispatch({ effects: unfoldEffect.of(folded) });
    return "unfolded";
  }
  const range = foldable(state, line.from, line.to);
  if (!range) return null;
  const head = state.selection.main.head;
  view.dispatch({
    effects: foldEffect.of(range),
    ...(head > range.from && head <= range.to ? { selection: { anchor: line.to } } : {}),
  });
  return "folded";
}

/** Folds every foldable Markdown heading in the document. Returns the number folded. */
export function foldAllHeadings(view: EditorView): number {
  const state = view.state;
  const effects = [];
  for (let i = 1; i <= state.doc.lines; i++) {
    const line = state.doc.line(i);
    if (!HEADING.test(line.text)) continue;
    if (foldedAt(state, line.to)) continue;
    const range = foldable(state, line.from, line.to);
    if (range) effects.push(foldEffect.of(range));
  }
  if (effects.length > 0) view.dispatch({ effects });
  return effects.length;
}

/** Unfolds every folded Markdown heading in the document. Returns the number unfolded. */
export function unfoldAllHeadings(view: EditorView): number {
  const state = view.state;
  const effects = [];
  for (let i = 1; i <= state.doc.lines; i++) {
    const line = state.doc.line(i);
    if (!HEADING.test(line.text)) continue;
    const folded = foldedAt(state, line.to);
    if (folded) effects.push(unfoldEffect.of(folded));
  }
  if (effects.length > 0) view.dispatch({ effects });
  return effects.length;
}

/** Toggles for the heading lines in view. */
function toggles(view: EditorView): DecorationSet {
  const state = view.state;
  const b = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = state.doc.lineAt(pos);
      if (HEADING.test(line.text)) {
        const open = !foldedAt(state, line.to);
        if (!open || foldable(state, line.from, line.to)) {
          b.add(line.from, line.from, Decoration.widget({ widget: new FoldToggle(open, line.from), side: -1 }));
        }
      }
      if (line.to + 1 > to) break;
      pos = line.to + 1;
    }
  }
  return b.finish();
}

const togglePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = toggles(view);
    }
    update(u: ViewUpdate) {
      const folds = u.transactions.some((t) => t.effects.some((e) => e.is(foldEffect) || e.is(unfoldEffect)));
      if (u.docChanged || u.viewportChanged || folds) this.decorations = toggles(u.view);
    }
  },
  { decorations: (p) => p.decorations },
);

export function headingFolding() {
  return [
    codeFolding({ placeholderText: "…" }),
    togglePlugin,
    keymap.of(foldKeymap),
    EditorView.baseTheme({
      ".cm-line:has(> .cm-heading-fold)": { position: "relative" },
      ".cm-heading-fold": {
        position: "absolute",
        left: "-18px",
        width: "14px",
        textAlign: "center",
        cursor: "pointer",
        color: "var(--muted)",
        fontSize: "11px",
        opacity: "0",
        transition: "opacity 120ms ease",
        userSelect: "none",
      },
      ".cm-heading-fold::before": { content: '"▾"' },
      ".cm-heading-fold.folded::before": { content: '"▸"' },
      ".cm-line:hover > .cm-heading-fold, .cm-heading-fold.folded": { opacity: "1" },
    }),
  ];
}
