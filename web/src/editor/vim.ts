import { Vim } from "@replit/codemirror-vim";

/* ============================================================================
 * CodeMirror 6 Vim Support (bundled inside lazy ObsidianEditor for synchronous frame-0 activation)
 * ============================================================================ */

let vimExRegistered = false;
let activeVimWriteHandler: (() => void) | null = null;

export function ensureVimExCommands() {
  if (vimExRegistered) return;
  vimExRegistered = true;
  Vim.defineEx("write", "w", () => {
    activeVimWriteHandler?.();
  });
}

/** The focused editor registers its save here so `:w` saves the right page. */
export function setActiveVimWriteHandler(handler: (() => void) | null) {
  activeVimWriteHandler = handler;
}
