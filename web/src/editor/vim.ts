import { Vim } from "@replit/codemirror-vim";
import { runVimWrite } from "./vimWrite";

export { setActiveVimWriteHandler } from "./vimWrite";

/* ============================================================================
 * CodeMirror 6 Vim Support (bundled inside lazy ObsidianEditor for synchronous frame-0 activation)
 * ============================================================================ */

let vimExRegistered = false;

export function ensureVimExCommands() {
  if (vimExRegistered) return;
  vimExRegistered = true;
  Vim.defineEx("write", "w", () => {
    runVimWrite();
  });
}
