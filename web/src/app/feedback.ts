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

  function pushHistory(entry: HistoryEntry) {
    setUndoStack((prev) => [...prev.slice(-39), entry]);
    setRedoStack([]);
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
      setUndoStack((prev) => [...prev.slice(-39), entry]);
      showToast(`Redid: ${entry.label}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  return {
    undoStack, toastMsg, setToastMsg, toastCanUndo, setToastCanUndo, confirmDialog,
    setConfirmDialog, askConfirm, showToast, pushHistory, dropHistory, performUndo, performRedo,
  };
}
