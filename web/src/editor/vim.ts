import type { EditorView } from "@codemirror/view";
import { runVimWrite } from "./vimWrite";

export { setActiveVimWriteHandler } from "./vimWrite";

/* ============================================================================
 * Lazy CodeMirror 6 Vim Runtime
 * Keeps the 424 kB @replit/codemirror-vim bundle completely off mobile/non-Vim
 * devices while still allowing desktop Vim users to preload it immediately.
 * ============================================================================ */

export type VimRuntime = typeof import("@replit/codemirror-vim");

let cachedVim: VimRuntime | null = null;
let loadingVim: Promise<VimRuntime> | null = null;
let vimExRegistered = false;

export function getLoadedVim(): VimRuntime | null {
  return cachedVim;
}

export function ensureVimExCommands(mod?: VimRuntime | null) {
  const runtime = mod ?? cachedVim;
  if (!runtime || vimExRegistered) return;
  vimExRegistered = true;
  runtime.Vim.defineEx("write", "w", () => {
    runVimWrite();
  });
}

export function loadVimRuntime(): Promise<VimRuntime> {
  if (cachedVim) return Promise.resolve(cachedVim);
  if (!loadingVim) {
    loadingVim = import("@replit/codemirror-vim").then((mod) => {
      cachedVim = mod;
      ensureVimExCommands(mod);
      return mod;
    });
  }
  return loadingVim;
}

export function exitVimInsertIfLoaded(view: EditorView) {
  const runtime = cachedVim;
  if (!runtime) return;
  const cm = runtime.getCM(view);
  const vim = cm?.state?.vim as
    | {
        insertMode?: boolean;
        visualMode?: boolean;
        inputState?: { operator?: unknown; motion?: unknown; prefixRepeat?: unknown[] };
      }
    | undefined;
  if (!cm || !vim) return;
  try {
    if (vim.insertMode) {
      runtime.Vim.exitInsertMode(cm as Parameters<typeof runtime.Vim.exitInsertMode>[0]);
    }
    if (vim.visualMode) {
      runtime.Vim.exitVisualMode(cm as Parameters<typeof runtime.Vim.exitVisualMode>[0], false);
    }
    const inp = vim.inputState;
    if (inp?.operator || inp?.motion || (Array.isArray(inp?.prefixRepeat) && inp.prefixRepeat.length > 0)) {
      runtime.Vim.handleKey(cm as Parameters<typeof runtime.Vim.handleKey>[0], "<Esc>", "user");
    }
  } catch {
    // Vim not ready: nothing to end.
  }
}
