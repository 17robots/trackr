/*
 * Where `:w` goes. Kept apart from vim.ts so the app's own `:` prompt (app/keyboard.ts)
 * can save without loading the CodeMirror Vim bundle.
 */

let activeVimWriteHandler: (() => void) | null = null;

/** The focused editor registers its save here so `:w` saves the right page. */
export function setActiveVimWriteHandler(handler: (() => void) | null) {
  activeVimWriteHandler = handler;
}

/** Run the last focused editor's save. False when no editor has registered one. */
export function runVimWrite(): boolean {
  if (!activeVimWriteHandler) return false;
  activeVimWriteHandler();
  return true;
}
