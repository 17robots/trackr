// Lightweight pane-aware command bridge from Command Palette / global actions
// to the active page's editor surface (including when in Reading Mode where
// CodeMirror is unmounted).

import type { EditorView } from "@codemirror/view";
import type { BlockPlace, PageTemplate } from "../api";
import { utf8Offset } from "../docEmbeds";
import type { LinkAtPos } from "./editorHelpers";
import { safeTemplateInsertPos, type ExtractPlan } from "./noteComposer";

export type EditorCommand =
  | "mode:toggle"
  | "mode:live"
  | "mode:source"
  | "mode:preview"
  | "fold:all"
  | "unfold:all"
  | "fold:more"
  | "fold:less"
  | "fold:toggle-current"
  | "jump:next-task"
  | "jump:heading"
  | "insert:template"
  | "insert:date"
  | "insert:time"
  | "link:follow"
  | "link:follow-new-tab"
  | "link:follow-split"
  | "link:inspect"
  | "page:history"
  | "page:toggle-outline"
  | "page:toggle-width"
  | "page:toggle-title"
  | "page:toggle-props"
  | "page:add-prop"
  | "composer:extract"
  | "composer:apply-extract";

export interface EditorCommandPayload {
  heading?: string;
  template?: PageTemplate;
  extractReplace?: { from: number; to: number; replacement: string };
}

export interface EditorCommandDetail {
  command: EditorCommand;
  payload?: EditorCommandPayload;
  handled: boolean;
  message?: string;
  extractPlan?: ExtractPlan | null;
  linkHit?: LinkAtPos | null;
}

export const EDITOR_COMMAND_EVENT = "trackr:editor-command";
export const EDITOR_FOLD_EVENT = "trackr:editor-fold";
export const CURSOR_POS_EVENT = "trackr:cursor-pos";
export const ACTIVE_HEADING_EVENT = "trackr:active-heading";
export const OPEN_EXTRACT_EVENT = "trackr:open-extract";

export type EditorFoldAction = "more" | "less" | "all" | "unfoldAll" | "toggle";

export interface EditorFoldDetail {
  action: EditorFoldAction;
  handled?: boolean;
  message?: string;
}

export interface CursorPosDetail {
  line: number;
  col: number;
  pos?: number;
  anchor?: number;
  nodeId?: number | null;
  vimMode?: string | null;
}

export interface ActiveHeadingDetail {
  nodeId: number;
  lineIdx: number | null;
  text: string | null;
  slug: string | null;
}

export interface OpenExtractDetail {
  nodeId: number;
  plan: ExtractPlan;
  fromPeek: boolean;
}

/**
 * Dispatches an editor or page-level command to the currently active page
 * surface (peek modal, focused split pane, or primary pane). Targets
 * `.md-editor-wrap[data-main-editor="true"]` first so the editor handles
 * fold/jump/link/extract commands directly and mode/page commands bubble up
 * through `.page-body` to `.node-page-shell` / `.page-peek`.
 */
export function dispatchPaneEditorCommand(
  command: EditorCommand,
  fromPeek = false,
  payload?: EditorCommandPayload,
): {
  handled: boolean;
  message?: string;
  extractPlan?: ExtractPlan | null;
  linkHit?: LinkAtPos | null;
} {
  if (typeof document === "undefined") return { handled: false };
  const root: Element | Document = fromPeek
    ? (document.querySelector(".peek-backdrop") ?? document)
    : (document.querySelector(
        ".canvas-primary-pane.pane-active, .canvas-split-pane.pane-active",
      ) ?? document);
  const target =
    root.querySelector<HTMLElement>('.page-body .md-editor-wrap[data-main-editor="true"]') ??
    root.querySelector<HTMLElement>(".page-body") ??
    root.querySelector<HTMLElement>(".node-page-shell, .page-peek");
  if (!target) return { handled: false };
  const ev = new CustomEvent<EditorCommandDetail>(EDITOR_COMMAND_EVENT, {
    bubbles: true,
    detail: { command, payload, handled: false },
  });
  target.dispatchEvent(ev);
  return {
    handled: ev.detail.handled,
    message: ev.detail.message,
    extractPlan: ev.detail.extractPlan,
    linkHit: ev.detail.linkHit,
  };
}

/**
 * Shared insertion path for both `/` slash templates and `⌘P` Insert Template.
 * - Snaps `rawPos` past any `:::trackr-embed` / `:::trackr-row ... :::` block.
 * - For built-in templates (`!tpl.nodeId`), inserts non-empty `body_md` into
 *   CodeMirror (preserving native Undo) and then delegates any built-in blocks
 *   (collections, buttons, child page tiles) to `onInsertTemplate`.
 * - For saved Vault template pages (`tpl.nodeId`), delegates to the server
 *   (`core insert_template`) which splices both text and cloned blocks with
 *   freshly remapped block IDs at that offset.
 */
export function insertTemplateIntoView(
  view: EditorView,
  tpl: PageTemplate,
  rawPos: number,
  onInsertTemplate: (tpl: PageTemplate, place: BlockPlace) => Promise<boolean>,
): void {
  let pos = safeTemplateInsertPos(view.state.doc.toString(), rawPos);
  if (!tpl.nodeId) {
    const text = tpl.body_md.trimEnd();
    if (text.length > 0) {
      const line = view.state.doc.lineAt(pos);
      const before = pos > line.from ? "\n" : "";
      const after = pos < line.to ? "\n" : "";
      view.dispatch({
        changes: { from: pos, to: pos, insert: `${before}${text}${after}` },
        selection: { anchor: pos + before.length + text.length },
      });
      pos += before.length + text.length;
    }
  }
  void onInsertTemplate(tpl, { at_offset: utf8Offset(view.state.doc.toString(), pos) });
}
