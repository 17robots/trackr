// The app's one undo order, as the surfaces that edit see it.
//
// Every change the user makes is one entry on the app's undo stack
// (app/feedback.ts), in the order made, whatever surface made it: text typed
// in an editor, a delete, a move, props, a diagram. Ctrl/⌘+Z, Vim's u and the
// toast's Undo take back the newest; Ctrl/⌘+Shift+Z, Ctrl/⌘+Y and Vim's
// Ctrl+R redo it. Editors and the diagram hand their keys here instead of
// keeping a history of their own, and push an entry for each step they make.
// A step whose editor is still open is taken back there (so the text and
// cursor stay exact); one whose editor has gone is taken back in its page's
// text (restoreText), never over text that changed since.

import type { HistoryEntry } from "./app/modalState";

/** A text step's way back when its editor is gone: the page's text before and after it. */
export interface TextFallback {
  pageId: number;
  before: string;
  after: string;
}

export interface UndoHost {
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  /** Pushes an entry on the app's stack (newest). */
  push: (entry: HistoryEntry) => void;
  /** Whether `entry` is the newest entry (a text step may still grow). */
  isNewest: (entry: HistoryEntry) => boolean;
  /** Takes page `pageId`'s text from `from` to `to`, as long as nothing else changed it since (else merges, or says it can't). */
  restoreText: (pageId: number, from: string, to: string) => Promise<void>;
}

let host: UndoHost | null = null;

/** The app sets its undo once, as it starts. */
export function setUndoHost(h: UndoHost | null) {
  host = h;
}

export function undoHost(): UndoHost | null {
  return host;
}

/** The undo keys: Ctrl/⌘+Z undo; Ctrl/⌘+Shift+Z and Ctrl/⌘+Y redo. */
export function undoKeyOf(e: KeyboardEvent): "undo" | "redo" | null {
  const mod = e.metaKey || e.ctrlKey;
  if (!mod || e.altKey) return null;
  const low = e.key.toLowerCase();
  if (low === "z") return e.shiftKey ? "redo" : "undo";
  if (low === "y" && !e.shiftKey) return "redo";
  return null;
}
