// What the app tells the user and lets them take back: the toast, the
// undo/redo history it offers, and the confirm dialog.

import { createSignal, type Setter } from "solid-js";
import type { HistoryEntry } from "./modalState";

export interface ConfirmDialogState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  resolve: (ok: boolean) => void;
}

export interface FeedbackDeps {
  setGlobalError: Setter<string>;
}

export function createFeedback(deps: FeedbackDeps) {
  const { setGlobalError } = deps;

  const [undoStack, setUndoStack] = createSignal<HistoryEntry[]>([]);
  const [redoStack, setRedoStack] = createSignal<HistoryEntry[]>([]);
  const [toastMsg, setToastMsg] = createSignal("");
  const [toastCanUndo, setToastCanUndo] = createSignal(false);
  let toastTimer: number | undefined;

  const [confirmDialog, setConfirmDialog] = createSignal<ConfirmDialogState | null>(null);

  function askConfirm(opts: {
    title: string;
    message: string;
    confirmLabel?: string;
    danger?: boolean;
  }): Promise<boolean> {
    return new Promise((resolve) => {
      setConfirmDialog({
        title: opts.title,
        message: opts.message,
        confirmLabel: opts.confirmLabel ?? "Confirm",
        danger: opts.danger,
        resolve,
      });
    });
  }

  function showToast(msg: string, canUndo?: boolean) {
    const offerUndo =
      canUndo ?? (/⌘Z|undo/i.test(msg) && !/^Undid:/i.test(msg) && undoStack().length > 0);
    setToastMsg(msg);
    setToastCanUndo(offerUndo);
    if (toastTimer !== undefined) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(
      () => {
        setToastMsg("");
        setToastCanUndo(false);
      },
      offerUndo ? 4200 : 2400,
    );
  }

  // An entry that says when its change was asked for (`at`: a save that waited
  // for the server) goes below the entries pushed since, in the order the
  // changes were made.
  function pushHistory(entry: HistoryEntry) {
    const at = entry.at ?? Date.now();
    entry.at = at;
    setUndoStack((prev) => {
      let i = prev.length;
      while (i > 0 && (prev[i - 1].at ?? 0) > at) i -= 1;
      return [...prev.slice(0, i), entry, ...prev.slice(i)].slice(-40);
    });
    setRedoStack([]);
  }

  /**
   * The undo key in page `pageId`'s editor, whose newest edit it can undo was
   * made at `editorEditAt` (0: none). The app's newest change to that page's
   * text from outside the editor (a delete, a move) is taken back when it is
   * newer; saves of text typed in that editor are passed over (the editor
   * undoes those itself) and go with it. Else the editor undoes (false).
   */
  function undoForEditor(pageId: number, editorEditAt: number): boolean {
    const stack = undoStack();
    let i = stack.length - 1;
    while (i >= 0 && stack[i].typed === pageId) i -= 1;
    if (i < 0) return false;
    const entry = stack[i];
    if (!entry.pages?.includes(pageId) || (entry.at ?? 0) <= editorEditAt) return false;
    setUndoStack((prev) => prev.slice(0, i));
    void (async () => {
      try {
        await entry.undo();
        setRedoStack((prev) => [...prev.slice(-39), entry]);
        showToast(`Undid: ${entry.label}`);
      } catch (e) {
        setGlobalError(e instanceof Error ? e.message : String(e));
      }
    })();
    return true;
  }

  /** Takes an entry off the stacks: its change never happened (it failed on the server). */
  function dropHistory(entry: HistoryEntry) {
    setUndoStack((prev) => prev.filter((e) => e !== entry));
    setRedoStack((prev) => prev.filter((e) => e !== entry));
  }

  async function performUndo() {
    const stack = undoStack();
    if (stack.length === 0) return;
    const entry = stack[stack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    try {
      await entry.undo();
      setRedoStack((prev) => [...prev.slice(-39), entry]);
      showToast(`Undid: ${entry.label}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function performRedo() {
    const stack = redoStack();
    if (stack.length === 0) return;
    const entry = stack[stack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    try {
      await entry.redo();
      entry.at = Date.now();
      setUndoStack((prev) => [...prev.slice(-39), entry]);
      showToast(`Redid: ${entry.label}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  return {
    undoStack, toastMsg, setToastMsg, toastCanUndo, setToastCanUndo, confirmDialog,
    setConfirmDialog, askConfirm, showToast, pushHistory, dropHistory, performUndo, performRedo, undoForEditor,
  };
}
