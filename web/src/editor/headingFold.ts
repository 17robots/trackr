// Folding Markdown headings and nested lists: a ▾ in the left margin beside
// each foldable heading or parent list item folds its section or indented
// children. Ctrl+Shift+[ and ] (or Vim za/zo/zc/zM/zR) fold and unfold at the
// cursor. The toggle is positioned outside the line, so text and measured
// heights stay as they were.

import {
  codeFolding,
  foldable,
  foldEffect,
  foldedRanges,
  foldKeymap,
  foldService,
  unfoldEffect,
} from "@codemirror/language";
import { RangeSetBuilder, StateField, type EditorState, type Extension, type Text, type Transaction } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  keymap,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";

const HEADING_RE = /^(#{1,6})\s/;
const LIST_ITEM_RE = /^(\s*)(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+)/;
const FENCE_RE = /^\s*(`{3,}|~{3,})/;

function indentWidth(leading: string): number {
  let cols = 0;
  for (let i = 0; i < leading.length; i++) {
    cols += leading.charCodeAt(i) === 9 ? 2 : 1;
  }
  return cols;
}

function leadingIndentWidth(text: string): number {
  const m = text.match(/^(\s*)/);
  return m ? indentWidth(m[1]) : 0;
}

// 0 = outside code fence, 1 = inside code fence, 2 = fence delimiter line (open or close).
const fenceMapCache = new WeakMap<Text, Uint8Array>();

/**
 * Single O(L) top-down pass computing code-fence state for every 1-based line in `doc`.
 * 0 = outside fence, 1 = inside fence, 2 = fence delimiter line.
 */
export function buildCodeFenceMap(doc: Text): Uint8Array {
  const map = new Uint8Array(doc.lines + 1);
  let inFence = false;
  let fenceChar = "";
  for (let i = 1; i <= doc.lines; i++) {
    const text = doc.line(i).text;
    const fm = FENCE_RE.exec(text);
    if (fm) {
      if (!inFence) {
        inFence = true;
        fenceChar = fm[1][0];
      } else if (fm[1][0] === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      map[i] = 2;
    } else if (inFence) {
      map[i] = 1;
    }
  }
  return map;
}

/** Returns the cached O(1)-lookup code-fence map for `doc` (computing once per immutable `Text`). */
export function getCodeFenceMap(doc: Text): Uint8Array {
  let cached = fenceMapCache.get(doc);
  if (!cached) {
    cached = buildCodeFenceMap(doc);
    fenceMapCache.set(doc, cached);
  }
  return cached;
}

function updateCodeFenceMap(prev: Uint8Array, tr: Transaction): Uint8Array {
  if (!tr.docChanged) return prev;
  const oldDoc = tr.startState.doc;
  const newDoc = tr.state.doc;
  if (prev.length !== oldDoc.lines + 1) {
    return getCodeFenceMap(newDoc);
  }

  let touchedFence = false;
  let hunkCount = 0;
  let singleStartLineA = 0;
  let singleEndLineA = 0;
  let singleStartLineB = 0;
  let singleEndLineB = 0;

  tr.changes.iterChanges((fromA, toA, fromB, toB) => {
    if (touchedFence) return;
    hunkCount++;
    const sA = oldDoc.lineAt(fromA).number;
    const eA = oldDoc.lineAt(toA).number;
    const sB = newDoc.lineAt(fromB).number;
    const eB = newDoc.lineAt(toB).number;
    singleStartLineA = sA;
    singleEndLineA = eA;
    singleStartLineB = sB;
    singleEndLineB = eB;
    for (let ln = sA; ln <= eA; ln++) {
      if (prev[ln] === 2 || FENCE_RE.test(oldDoc.line(ln).text)) {
        touchedFence = true;
        return;
      }
    }
    for (let ln = sB; ln <= eB; ln++) {
      if (FENCE_RE.test(newDoc.line(ln).text)) {
        touchedFence = true;
        return;
      }
    }
  });

  if (!touchedFence) {
    // Same line count and no fence markers touched -> fence state per line is completely unchanged (O(1)).
    if (newDoc.lines === oldDoc.lines) {
      fenceMapCache.set(newDoc, prev);
      return prev;
    }
    // Single-hunk line insert/delete outside fence delimiters -> fast typed-array splice.
    if (hunkCount === 1) {
      const stateVal = prev[singleStartLineA]; // guaranteed 0 or 1 (not 2)
      const next = new Uint8Array(newDoc.lines + 1);
      if (singleStartLineA > 1) {
        next.set(prev.subarray(1, singleStartLineA), 1);
      }
      next.fill(stateVal, singleStartLineB, singleEndLineB + 1);
      const tailOldStart = singleEndLineA + 1;
      const tailNewStart = singleEndLineB + 1;
      if (tailOldStart <= oldDoc.lines) {
        next.set(prev.subarray(tailOldStart, oldDoc.lines + 1), tailNewStart);
      }
      fenceMapCache.set(newDoc, next);
      return next;
    }
  }

  return getCodeFenceMap(newDoc);
}

export const codeFenceMapField = StateField.define<Uint8Array>({
  create(state) {
    return getCodeFenceMap(state.doc);
  },
  update(prev, tr) {
    return updateCodeFenceMap(prev, tr);
  },
});

/** O(1) lookup returning true when 1-based `targetLine` sits inside (or is) a fenced code block. */
export function isLineInCodeFence(doc: Text, targetLine: number, fenceMap?: Uint8Array): boolean {
  if (targetLine < 1 || targetLine > doc.lines) return false;
  const map = fenceMap ?? getCodeFenceMap(doc);
  return map[targetLine] !== 0;
}

/**
 * Computes the fold range for a Markdown heading on 1-based `lineNumber`
 * (folding through the last non-blank line before the next heading of the
 * same or higher level, respecting fenced code blocks).
 */
export function computeHeadingFoldRange(
  doc: Text,
  lineNumber: number,
  fenceMap?: Uint8Array,
): { from: number; to: number } | null {
  if (lineNumber < 1 || lineNumber >= doc.lines) return null;
  const line = doc.line(lineNumber);
  const hm = line.text.match(HEADING_RE);
  if (!hm) return null;
  const fMap = fenceMap ?? getCodeFenceMap(doc);
  if (isLineInCodeFence(doc, lineNumber, fMap)) return null;

  const level = hm[1].length;
  let lastContentLine = lineNumber;

  for (let i = lineNumber + 1; i <= doc.lines; i++) {
    const fState = fMap[i];
    if (fState !== 0) {
      lastContentLine = i;
      continue;
    }
    const cur = doc.line(i);
    const nextH = cur.text.match(HEADING_RE);
    if (nextH && nextH[1].length <= level) break;
    if (cur.text.trim().length > 0) {
      lastContentLine = i;
    }
  }

  if (lastContentLine <= lineNumber) return null;
  return { from: line.to, to: doc.line(lastContentLine).to };
}

/**
 * Computes the fold range for a Markdown list item (bullet, numbered, or task)
 * on 1-based `lineNumber` that has more-indented child lines beneath it.
 */
export function computeListFoldRange(
  doc: Text,
  lineNumber: number,
  fenceMap?: Uint8Array,
): { from: number; to: number } | null {
  if (lineNumber < 1 || lineNumber >= doc.lines) return null;
  const line = doc.line(lineNumber);
  const lm = line.text.match(LIST_ITEM_RE);
  if (!lm) return null;
  const fMap = fenceMap ?? getCodeFenceMap(doc);
  if (isLineInCodeFence(doc, lineNumber, fMap)) return null;

  const baseIndent = indentWidth(lm[1]);
  let lastChildLine = lineNumber;
  let prevWasInFence = false;

  for (let i = lineNumber + 1; i <= doc.lines; i++) {
    const fState = fMap[i];
    if (fState === 1 || (fState === 2 && prevWasInFence)) {
      if (fState === 2) prevWasInFence = false;
      lastChildLine = i;
      continue;
    }

    const cur = doc.line(i);
    const text = cur.text;
    const trimmed = text.trim();

    if (trimmed.length === 0) {
      // Blank lines only remain inside the fold if followed by a more-indented child line.
      continue;
    }

    if (HEADING_RE.test(text)) break;
    const nextIndent = leadingIndentWidth(text);
    if (nextIndent <= baseIndent) break;

    if (fState === 2) {
      prevWasInFence = true;
    }
    lastChildLine = i;
  }

  if (lastChildLine <= lineNumber) return null;
  return { from: line.to, to: doc.line(lastChildLine).to };
}

const markdownFoldService = foldService.of((state, lineStart) => {
  const line = state.doc.lineAt(lineStart);
  const fMap = state.field(codeFenceMapField, false) ?? getCodeFenceMap(state.doc);
  if (HEADING_RE.test(line.text)) {
    return computeHeadingFoldRange(state.doc, line.number, fMap);
  }
  if (LIST_ITEM_RE.test(line.text)) {
    return computeListFoldRange(state.doc, line.number, fMap);
  }
  return null;
});

function isFoldableAnchorText(text: string): boolean {
  return HEADING_RE.test(text) || LIST_ITEM_RE.test(text);
}

/** Fold depth for incremental foldMore / foldLess (headings: 1..6, lists: 7 + indent). */
function foldDepthOfLine(text: string): number | null {
  const hm = text.match(HEADING_RE);
  if (hm) return hm[1].length;
  const lm = text.match(LIST_ITEM_RE);
  if (lm) return 7 + Math.floor(indentWidth(lm[1]) / 2);
  return null;
}

/** The fold that starts at the end of a line, if it is folded. */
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
  if (!HEADING_RE.test(line.text)) return null;
  const folded = foldedAt(state, line.to);
  if (!folded || folded.to <= line.to) return null;
  return state.doc.lineAt(folded.to).number - 1;
}

class FoldToggle extends WidgetType {
  constructor(
    readonly open: boolean,
    readonly lineFrom: number,
    readonly kind: "heading" | "list",
  ) {
    super();
  }
  eq(other: FoldToggle) {
    return other.open === this.open && other.lineFrom === this.lineFrom && other.kind === this.kind;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = this.open ? "cm-heading-fold" : "cm-heading-fold folded";
    const noun = this.kind === "heading" ? "heading" : "list";
    el.title = this.open ? `Fold this ${noun}` : `Unfold this ${noun}`;
    el.setAttribute("aria-hidden", "true");
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleFoldLine(view, this.lineFrom);
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/** Folds or unfolds the heading or list item on the line starting at `lineFrom`. */
function toggleFoldLine(view: EditorView, lineFrom: number): boolean {
  const state = view.state;
  const line = state.doc.lineAt(lineFrom);
  if (!isFoldableAnchorText(line.text)) return false;
  const folded = foldedAt(state, line.to);
  if (folded) {
    view.dispatch({ effects: unfoldEffect.of(folded) });
    return true;
  }
  const range = foldable(state, line.from, line.to);
  if (!range) return false;
  const head = state.selection.main.head;
  view.dispatch({
    effects: foldEffect.of(range),
    ...(head > range.from && head <= range.to ? { selection: { anchor: line.to } } : {}),
  });
  return true;
}

/**
 * Finds the 1-based line number of the nearest foldable target at or enclosing
 * the cursor (current line if foldable/folded, otherwise enclosing parent list
 * item or heading).
 */
function findTargetFoldLineAtCursor(state: EditorState): number | null {
  const doc = state.doc;
  const curLineNum = doc.lineAt(state.selection.main.head).number;
  const curLine = doc.line(curLineNum);

  if (foldedAt(state, curLine.to) || foldable(state, curLine.from, curLine.to)) {
    return curLineNum;
  }

  // Walk upward to find the nearest enclosing list parent or heading whose range contains curLine.
  const curIndent = leadingIndentWidth(curLine.text);
  for (let i = curLineNum - 1; i >= 1; i--) {
    const line = doc.line(i);
    if (LIST_ITEM_RE.test(line.text)) {
      const m = line.text.match(LIST_ITEM_RE);
      if (m && indentWidth(m[1]) < curIndent) {
        const range = foldedAt(state, line.to) ?? foldable(state, line.from, line.to);
        if (range && range.to >= curLine.from) return i;
      }
    }
    if (HEADING_RE.test(line.text)) {
      const range = foldedAt(state, line.to) ?? foldable(state, line.from, line.to);
      if (range && range.to >= curLine.from) return i;
    }
  }
  return null;
}

/**
 * Folds or unfolds the heading or list item at or enclosing the current cursor line.
 * Moves the cursor to the fold line end if folding collapses the cursor's current line.
 */
export function toggleFoldAtCursor(view: EditorView): "folded" | "unfolded" | null {
  const state = view.state;
  const targetLineNum = findTargetFoldLineAtCursor(state);
  if (targetLineNum === null) return null;
  const line = state.doc.line(targetLineNum);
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

/** Opens the fold at or enclosing the cursor (`zo` in Vim). Returns true if unfolded. */
export function openFoldAtCursor(view: EditorView): boolean {
  const state = view.state;
  const curLine = state.doc.lineAt(state.selection.main.head);
  const direct = foldedAt(state, curLine.to);
  if (direct) {
    view.dispatch({ effects: unfoldEffect.of(direct) });
    return true;
  }
  let enclosing: { from: number; to: number } | null = null;
  foldedRanges(state).between(0, state.doc.length, (from, to) => {
    if (curLine.from >= from && curLine.from <= to) {
      enclosing = { from, to };
    }
  });
  if (enclosing) {
    view.dispatch({ effects: unfoldEffect.of(enclosing) });
    return true;
  }
  return false;
}

/** Closes the fold at or enclosing the cursor (`zc` in Vim). Returns true if folded. */
export function closeFoldAtCursor(view: EditorView): boolean {
  const state = view.state;
  const targetLineNum = findTargetFoldLineAtCursor(state);
  if (targetLineNum === null) return false;
  const line = state.doc.line(targetLineNum);
  if (foldedAt(state, line.to)) return false;
  const range = foldable(state, line.from, line.to);
  if (!range) return false;
  const head = state.selection.main.head;
  view.dispatch({
    effects: foldEffect.of(range),
    ...(head > range.from && head <= range.to ? { selection: { anchor: line.to } } : {}),
  });
  return true;
}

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
    if (!inFence && HEADING_RE.test(text)) {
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
    if (!HEADING_RE.test(line.text)) continue;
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
    if (!HEADING_RE.test(line.text)) continue;
    const folded = foldedAt(state, line.to);
    if (folded) effects.push(unfoldEffect.of(folded));
  }
  if (effects.length > 0) view.dispatch({ effects });
  return effects.length;
}

/** Folds every foldable heading and list block in the document (`zM` in Vim). */
export function foldAll(view: EditorView): number {
  const state = view.state;
  const effects = [];
  for (let i = 1; i <= state.doc.lines; i++) {
    const line = state.doc.line(i);
    if (!isFoldableAnchorText(line.text)) continue;
    if (foldedAt(state, line.to)) continue;
    const range = foldable(state, line.from, line.to);
    if (range) effects.push(foldEffect.of(range));
  }
  if (effects.length > 0) view.dispatch({ effects });
  return effects.length;
}

/** Unfolds every folded range in the document (`zR` in Vim). */
export function unfoldAll(view: EditorView): number {
  const state = view.state;
  const effects: ReturnType<typeof unfoldEffect.of>[] = [];
  foldedRanges(state).between(0, state.doc.length, (from, to) => {
    effects.push(unfoldEffect.of({ from, to }));
  });
  if (effects.length > 0) view.dispatch({ effects });
  return effects.length;
}

/**
 * Incrementally folds one level deeper: finds the deepest currently-unfolded
 * heading/list depth across the document and folds all foldable lines at that depth.
 */
export function foldMore(view: EditorView): number {
  const state = view.state;
  const candidates: Array<{ depth: number; range: { from: number; to: number } }> = [];
  let maxDepth = -1;

  for (let i = 1; i <= state.doc.lines; i++) {
    const line = state.doc.line(i);
    const depth = foldDepthOfLine(line.text);
    if (depth === null) continue;
    if (foldedAt(state, line.to)) continue;
    const range = foldable(state, line.from, line.to);
    if (!range) continue;
    candidates.push({ depth, range });
    if (depth > maxDepth) maxDepth = depth;
  }

  if (maxDepth < 0) return 0;
  const effects = candidates
    .filter((c) => c.depth === maxDepth)
    .map((c) => foldEffect.of(c.range));
  if (effects.length > 0) view.dispatch({ effects });
  return effects.length;
}

/**
 * Incrementally unfolds one level shallower: finds the shallowest currently-folded
 * heading/list depth across the document and unfolds all folded lines at that depth.
 */
export function foldLess(view: EditorView): number {
  const state = view.state;
  const candidates: Array<{ depth: number; range: { from: number; to: number } }> = [];
  let minDepth = Infinity;

  foldedRanges(state).between(0, state.doc.length, (from, to) => {
    const line = state.doc.lineAt(from);
    const depth = foldDepthOfLine(line.text) ?? 99;
    candidates.push({ depth, range: { from, to } });
    if (depth < minDepth) minDepth = depth;
  });

  if (!Number.isFinite(minDepth)) return 0;
  const effects = candidates
    .filter((c) => c.depth === minDepth)
    .map((c) => unfoldEffect.of(c.range));
  if (effects.length > 0) view.dispatch({ effects });
  return effects.length;
}

/* ============================================================================
 * Persisted Fold State (`localStorage` keyed by node ID)
 * ============================================================================ */

export const FOLD_STATE_STORAGE_PREFIX = "trackr:folds:";

function foldStorageKey(nodeId: string | number): string {
  return `${FOLD_STATE_STORAGE_PREFIX}${nodeId}`;
}

/** Persists folded 1-based line numbers for `nodeId` in `localStorage`. */
export function saveFoldState(nodeId: string | number, foldedLines: number[]): void {
  if (typeof localStorage === "undefined") return;
  const clean = Array.from(
    new Set(foldedLines.filter((n) => Number.isInteger(n) && n >= 1)),
  ).sort((a, b) => a - b);
  try {
    const key = foldStorageKey(nodeId);
    if (clean.length === 0) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(clean));
    }
  } catch {
    // ignore storage quota / privacy errors
  }
}

/** Loads persisted folded 1-based line numbers for `nodeId` from `localStorage`. */
export function loadFoldState(nodeId: string | number): number[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(foldStorageKey(nodeId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(parsed.filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1)),
    ).sort((a, b) => a - b);
  } catch {
    return [];
  }
}

/** Returns sorted unique 1-based line numbers of all currently folded ranges in `state`. */
export function getFoldedLineNumbers(state: EditorState): number[] {
  const lines = new Set<number>();
  foldedRanges(state).between(0, state.doc.length, (from) => {
    lines.add(state.doc.lineAt(from).number);
  });
  return Array.from(lines).sort((a, b) => a - b);
}

/**
 * CodeMirror extension that restores persisted folds for `nodeId` on mount
 * and persists fold/unfold changes back to `localStorage`.
 */
export function createPersistedFoldExtension(nodeId: string | number): Extension {
  if (nodeId === undefined || nodeId === null || nodeId === "") return [];
  return ViewPlugin.fromClass(
    class {
      private destroyed = false;
      constructor(view: EditorView) {
        const saved = loadFoldState(nodeId);
        if (saved.length === 0) return;
        queueMicrotask(() => {
          if (this.destroyed) return;
          const state = view.state;
          const effects = [];
          for (const lineNum of saved) {
            if (lineNum < 1 || lineNum > state.doc.lines) continue;
            const line = state.doc.line(lineNum);
            if (foldedAt(state, line.to)) continue;
            const range = foldable(state, line.from, line.to);
            if (range) effects.push(foldEffect.of(range));
          }
          if (effects.length > 0) {
            view.dispatch({ effects });
          }
        });
      }
      update(u: ViewUpdate) {
        const hasFoldChange = u.transactions.some((t) =>
          t.effects.some((e) => e.is(foldEffect) || e.is(unfoldEffect)),
        );
        if (hasFoldChange) {
          saveFoldState(nodeId, getFoldedLineNumbers(u.state));
        }
      }
      destroy() {
        this.destroyed = true;
      }
    },
  );
}

/** Toggles for the foldable heading and list lines in view. */
function toggles(view: EditorView): DecorationSet {
  const state = view.state;
  const b = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = state.doc.lineAt(pos);
      const isHeading = HEADING_RE.test(line.text);
      const isList = !isHeading && LIST_ITEM_RE.test(line.text);
      if (isHeading || isList) {
        const open = !foldedAt(state, line.to);
        if (!open || foldable(state, line.from, line.to)) {
          b.add(
            line.from,
            line.from,
            Decoration.widget({
              widget: new FoldToggle(open, line.from, isHeading ? "heading" : "list"),
              side: -1,
            }),
          );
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
    codeFenceMapField,
    codeFolding({ placeholderText: "…" }),
    markdownFoldService,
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
