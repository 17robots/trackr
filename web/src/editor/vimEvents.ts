/**
 * Zero-dependency Vim Ex command event constants and types.
 * Kept separate from `./vim` so App boot code never pulls CodeMirror or Vim chunks.
 */

export const VIM_EX_EVENT = "trackr:vim-ex";

export type VimExCommandName = "q" | "wq" | "sp" | "vsp";

export interface VimExEventDetail {
  command: VimExCommandName;
  args?: string[];
}

export function dispatchVimExEvent(command: VimExCommandName, args?: string[]) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<VimExEventDetail>(VIM_EX_EVENT, {
      detail: { command, ...(args && args.length > 0 ? { args } : {}) },
    }),
  );
}
