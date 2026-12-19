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
