import type { EditorView } from "@codemirror/view";
import { runVimWrite } from "./vimWrite";
import {
  dispatchVimExEvent,
  VIM_EX_EVENT,
  type VimExCommandName,
  type VimExEventDetail,
} from "./vimEvents";

export { setActiveVimWriteHandler } from "./vimWrite";
export {
  dispatchVimExEvent,
  VIM_EX_EVENT,
  type VimExCommandName,
  type VimExEventDetail,
};

/* ============================================================================
 * Lazy CodeMirror 6 Vim Runtime
 * Keeps the @replit/codemirror-vim bundle completely off mobile/non-Vim
 * devices while still allowing desktop Vim users to preload it on demand.
 * ============================================================================ */

export type VimRuntime = typeof import("@replit/codemirror-vim");

type HeadingFoldModule = typeof import("./headingFold");

let cachedVim: VimRuntime | null = null;
let loadingVim: Promise<VimRuntime> | null = null;
let cachedFold: HeadingFoldModule | null = null;
let loadingFold: Promise<HeadingFoldModule> | null = null;
const registeredVimObjects = new WeakSet<object>();

function loadHeadingFold(): Promise<HeadingFoldModule> {
  if (cachedFold) return Promise.resolve(cachedFold);
  if (!loadingFold) {
    loadingFold = import("./headingFold").then((mod) => {
      cachedFold = mod;
      return mod;
    });
  }
  return loadingFold;
}

function runFoldAction(
  cm: { cm6?: unknown } | undefined,
  action: "toggleFoldAtCursor" | "openFoldAtCursor" | "closeFoldAtCursor" | "foldAll" | "unfoldAll",
) {
  const view = cm?.cm6 as EditorView | undefined;
  if (!view) return;
  if (cachedFold) {
    cachedFold[action](view);
    return;
  }
  void loadHeadingFold().then((mod) => mod[action](view));
}

export function getLoadedVim(): VimRuntime | null {
  return cachedVim;
}

export function ensureVimExCommands(mod?: VimRuntime | null) {
  const runtime = mod ?? cachedVim;
  if (!runtime || registeredVimObjects.has(runtime.Vim)) return;
  registeredVimObjects.add(runtime.Vim);

  // Ex commands: :w, :q, :wq, :x, :sp, :vsp
  runtime.Vim.defineEx("write", "w", () => {
    runVimWrite();
  });
  runtime.Vim.defineEx("quit", "q", (_cm, params) => {
    dispatchVimExEvent("q", params?.args);
  });
  runtime.Vim.defineEx("wq", "wq", (_cm, params) => {
    runVimWrite();
    dispatchVimExEvent("wq", params?.args);
  });
  runtime.Vim.defineEx("x", "x", (_cm, params) => {
    runVimWrite();
    dispatchVimExEvent("wq", params?.args);
  });
  runtime.Vim.defineEx("split", "sp", (_cm, params) => {
    dispatchVimExEvent("sp", params?.args);
  });
  runtime.Vim.defineEx("vsplit", "vsp", (_cm, params) => {
    dispatchVimExEvent("vsp", params?.args);
  });

  // Normal-mode fold motions: za, zo, zc, zM, zR
  if (
    typeof runtime.Vim.defineAction === "function" &&
    typeof runtime.Vim.mapCommand === "function"
  ) {
    runtime.Vim.defineAction("trackrFoldToggle", (cm) => {
      runFoldAction(cm, "toggleFoldAtCursor");
    });
    runtime.Vim.defineAction("trackrFoldOpen", (cm) => {
      runFoldAction(cm, "openFoldAtCursor");
    });
    runtime.Vim.defineAction("trackrFoldClose", (cm) => {
      runFoldAction(cm, "closeFoldAtCursor");
    });
    runtime.Vim.defineAction("trackrFoldAll", (cm) => {
      runFoldAction(cm, "foldAll");
    });
    runtime.Vim.defineAction("trackrUnfoldAll", (cm) => {
      runFoldAction(cm, "unfoldAll");
    });

    runtime.Vim.mapCommand("za", "action", "trackrFoldToggle", {}, { context: "normal" });
    runtime.Vim.mapCommand("zo", "action", "trackrFoldOpen", {}, { context: "normal" });
    runtime.Vim.mapCommand("zc", "action", "trackrFoldClose", {}, { context: "normal" });
    runtime.Vim.mapCommand("zM", "action", "trackrFoldAll", {}, { context: "normal" });
    runtime.Vim.mapCommand("zR", "action", "trackrUnfoldAll", {}, { context: "normal" });
  }
}

export function loadVimRuntime(): Promise<VimRuntime> {
  if (cachedVim) return Promise.resolve(cachedVim);
  if (!loadingVim) {
    loadingVim = Promise.all([import("@replit/codemirror-vim"), loadHeadingFold()]).then(([mod]) => {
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
