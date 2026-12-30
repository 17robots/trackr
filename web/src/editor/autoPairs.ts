import { Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

export const AUTO_CLOSE_PAIRS: Record<string, string> = {
  "(": ")",
  "[": "]",
  "{": "}",
  '"': '"',
  "`": "`",
};

const CLOSING_CHARS = new Set([")", "]", "}", '"', "`"]);
const ALLOWED_AFTER_RE = /^[\s)\]}"'.,;:!?]$/;

export type AutoPairAction =
  | { kind: "insert"; insert: string; caretOffset: number }
  | { kind: "skip" };

/**
 * Computes the smart auto-closing pair action for a single typed character when
 * selection is empty.
 * - Typing `(`, `[`, `{`, `"`, `` ` `` auto-inserts its closing partner when followed by
 *   whitespace, EOL, or closing punctuation (and `[[` completes cleanly to `[[]]`).
 * - Typing a closing char when the immediately following char matches skips over it.
 * - Triple backticks (```` ``` ````) work naturally without inserting an extra stray backtick.
 */
export function computeAutoPairAction(
  docBefore: string,
  docAfter: string,
  key: string,
): AutoPairAction | null {
  if (key.length !== 1) return null;
  const beforeChar = docBefore.length > 0 ? docBefore[docBefore.length - 1] : "";
  const afterChar = docAfter.length > 0 ? docAfter[0] : "";

  // 1. Skip over an existing closing partner immediately ahead of the caret
  if (CLOSING_CHARS.has(key) && afterChar === key && beforeChar !== "\\") {
    return { kind: "skip" };
  }

  // 2. Auto-insert opening + closing pair
  const close = AUTO_CLOSE_PAIRS[key];
  if (!close) return null;
  if (beforeChar === "\\") return null;

  // Must be followed by EOL/EOF, whitespace, or closing punctuation
  if (afterChar !== "" && !ALLOWED_AFTER_RE.test(afterChar)) return null;

  if (key === '"') {
    if (beforeChar && (/[\w"]/.test(beforeChar))) return null;
  } else if (key === "`") {
    if (beforeChar && /\w/.test(beforeChar)) return null;
    // Allow 3rd backtick to start a ``` code fence cleanly without inserting a 4th backtick
    if (docBefore.endsWith("``")) return null;
  }

  return { kind: "insert", insert: `${key}${close}`, caretOffset: 1 };
}

/**
 * Handles auto-closing pair insertion and closing-char skip-over on an empty selection.
 * Returns `true` if handled (caller should call `e.preventDefault()`).
 */
export function handleAutoPairKey(view: EditorView, key: string): boolean {
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const doc = view.state.doc;
  const pos = sel.head;
  const docBefore = doc.sliceString(Math.max(0, pos - 2), pos);
  const docAfter = pos < doc.length ? doc.sliceString(pos, pos + 1) : "";
  const action = computeAutoPairAction(docBefore, docAfter, key);
  if (!action) return false;

  if (action.kind === "skip") {
    view.dispatch({
      selection: { anchor: pos + 1 },
      annotations: Transaction.userEvent.of("input.type"),
    });
    return true;
  }

  view.dispatch({
    changes: { from: pos, to: pos, insert: action.insert },
    selection: { anchor: pos + action.caretOffset },
    annotations: Transaction.userEvent.of("input.type"),
  });
  return true;
}

/**
 * Deletes both characters when pressing `Backspace` directly between an empty
 * auto-closed pair (`()`, `[]`, `{}`, `""`, `` `` ``).
 */
export function handleAutoPairBackspace(view: EditorView): boolean {
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const doc = view.state.doc;
  const pos = sel.head;
  if (pos <= 0 || pos >= doc.length) return false;
  const before = doc.sliceString(pos - 1, pos);
  const after = doc.sliceString(pos, pos + 1);
  if (AUTO_CLOSE_PAIRS[before] !== after) return false;

  view.dispatch({
    changes: { from: pos - 1, to: pos + 1, insert: "" },
    selection: { anchor: pos - 1 },
    annotations: Transaction.userEvent.of("delete.backward"),
  });
  return true;
}
