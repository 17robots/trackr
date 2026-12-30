// What the app tells the user and lets them take back: the toast, the
// undo/redo history it offers (the app's one undo order: undoHost.ts), and
// the confirm dialog.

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

  const [confirmDialog, setConfirmDialogRaw] = createSignal<ConfirmDialogState | null>(null);
  let activeConfirmResolve: ((ok: boolean) => void) | null = null;

  const setConfirmDialog: Setter<ConfirmDialogState | null> = ((next: unknown) => {
    const val = typeof next === "function" ? (next as (prev: ConfirmDialogState | null) => ConfirmDialogState | null)(confirmDialog()) : (next as ConfirmDialogState | null);
    activeConfirmResolve = val ? val.resolve : null;
    return setConfirmDialogRaw(val);
  }) as Setter<ConfirmDialogState | null>;

  function askConfirm(opts: {
    title: string;
    message: string;
    confirmLabel?: string;
    danger?: boolean;
  }): Promise<boolean> {
    return new Promise((resolve) => {
      const prevResolve = activeConfirmResolve ?? confirmDialog()?.resolve;
      if (prevResolve) {
        activeConfirmResolve = null;
        prevResolve(false);
      }
      activeConfirmResolve = resolve;
      setConfirmDialogRaw({
        title: opts.title,
        message: opts.message,
        confirmLabel: opts.confirmLabel ?? "Confirm",
        danger: opts.danger,
        resolve,
      });
    });
  }

  function showToast(msg: string, canUndo?: boolean, durationMs?: number) {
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
      durationMs ?? (offerUndo ? 4200 : 2400),
    );
  }

  const activeGroups: HistoryEntry[][] = [];

  // An entry that says when its change was asked for (`at`: a save that waited
  // for the server) goes below the entries pushed since, in the order the
  // changes were made.
  function pushHistory(entry: HistoryEntry) {
    const at = entry.at ?? Date.now();
    entry.at = at;
    if (activeGroups.length > 0) {
      activeGroups[activeGroups.length - 1].push(entry);
      return;
    }
    setUndoStack((prev) => {
      let i = prev.length;
      while (i > 0 && (prev[i - 1].at ?? 0) > at) i -= 1;
      return [...prev.slice(0, i), entry, ...prev.slice(i)].slice(-40);
    });
    setRedoStack([]);
  }

  /**
   * Runs `fn` and collapses every `pushHistory` call made inside it into a single
   * atomic composite undo/redo entry (reversing child undos on Ctrl/⌘+Z).
   */
  async function runHistoryGroup<T>(label: string, fn: () => Promise<T>): Promise<T> {
    const bucket: HistoryEntry[] = [];
    const startedAt = Date.now();
    activeGroups.push(bucket);
    try {
      return await fn();
    } finally {
      const idx = activeGroups.lastIndexOf(bucket);
      if (idx >= 0) activeGroups.splice(idx, 1);
      if (bucket.length === 1) {
        pushHistory({ ...bucket[0], label: label || bucket[0].label });
      } else if (bucket.length > 1) {
        const snapshot = bucket.slice();
        pushHistory({
          label,
          at: startedAt,
          undo: async () => {
            for (let i = snapshot.length - 1; i >= 0; i--) {
              await snapshot[i].undo();
            }
          },
          redo: async () => {
            for (let i = 0; i < snapshot.length; i++) {
              await snapshot[i].redo();
            }
          },
        });
      }
    }
  }

  /** Whether `entry` is the newest change on the undo stack (a text step may still grow). */
  function isNewestHistory(entry: HistoryEntry): boolean {
    const stack = undoStack();
    return stack.length > 0 && stack[stack.length - 1] === entry;
  }
  const canUndo = () => undoStack().length > 0;
  const canRedo = () => redoStack().length > 0;

  /** Takes an entry off the stacks: its change never happened (it failed on the server). */
  function dropHistory(entry: HistoryEntry) {
    for (const bucket of activeGroups) {
      const i = bucket.indexOf(entry);
      if (i >= 0) bucket.splice(i, 1);
    }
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
    setConfirmDialog, askConfirm, showToast, pushHistory, runHistoryGroup, dropHistory, performUndo, performRedo, isNewestHistory,
    canUndo, canRedo,
  };
}
