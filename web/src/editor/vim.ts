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
  if (!cm?.state?.vim?.insertMode) return;
  try {
    runtime.Vim.exitInsertMode(cm as Parameters<typeof runtime.Vim.exitInsertMode>[0]);
  } catch {
    // Vim not ready: nothing to end.
  }
}
