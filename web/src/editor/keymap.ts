import { Prec } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";
import type { EditorAutocomplete } from "./autocomplete";
import { handleAutoPairBackspace } from "./autoPairs";
import {
  duplicateLinesDown,
  handleSmartBackspace,
  handleSmartEnter,
  indentListLine,
  moveLinesVertically,
  toggleCommentLine,
  toggleTaskLine,
  toggleWrapSelection,
  wrapAsLink,
} from "./commands";
import { findLinkAtPos } from "./editorHelpers";
import { docRows, rowAtLine, rowEndingAt, rowStartingAt } from "./embedBlocks";
import type { createEmbedSlots } from "./embedSlots";
import type { FindReplace } from "./findReplace";
import { foldedHeadingEndLine } from "./headingFold";
import type { MarkdownEditorProps } from "./types";
import { exitVimInsertIfLoaded } from "./vim";

/**
 * The editor's own key bindings, at Prec.highest so they run before Vim and
 * the default keymap: popup navigation, moving into and out of inline embeds,
 * smart list editing, formatting shortcuts, find, save and the reading-mode
 * toggle.
 */
export function createEditorKeymap(
  props: Pick<
    MarkdownEditorProps,
    | "embedBlockIds"
    | "mode"
    | "vimMode"
    | "onBlur"
    | "onExitUp"
    | "onExitDown"
    | "onModeChange"
    | "onOpenWikilink"
    | "onSave"
    | "onEscape"
    | "onMoveTextSideways"
    | "onMoveTextVertically"
  >,
  deps: {
    vimStatus: () => string;
    isVimNormal?: (view: EditorView) => boolean;
    embeds: Pick<
      ReturnType<typeof createEmbedSlots>,
      "enterEmbedSlot" | "focusAroundEmbed" | "focusAtBottomOfEditor"
    >;
    ac: EditorAutocomplete;
    find: Pick<FindReplace, "openFindBar">;
    /** Mod-s: drop the pending debounced save; the binding then saves at once. */
    cancelPendingSave: () => void;
    /** Mod-e: mark the doc saved; the binding then saves and switches mode. */
    markClean: () => void;
    /** Flush any pending debounced onChange/save before navigating away (e.g. Alt+Enter wikilink). */
    flushBeforeNavigate?: () => void;
  },
) {
  const { vimStatus, find, cancelPendingSave, markClean, flushBeforeNavigate } = deps;
  const isNormal = (view: EditorView) =>
    props.vimMode
      ? deps.isVimNormal
        ? deps.isVimNormal(view)
        : vimStatus() === "NORMAL"
      : false;
  const isInsert = (view: EditorView) => !props.vimMode || !isNormal(view);
  // The rows in the text, and the one starting at, ending at or holding a line (1-based).
  const rowsIn = (view: EditorView) => docRows(view.state.doc, props.embedBlockIds ?? []);
  const leadStarting = (view: EditorView, ln: number) => rowStartingAt(rowsIn(view), ln)?.lead ?? null;
  const leadEnding = (view: EditorView, ln: number) => rowEndingAt(rowsIn(view), ln)?.lead ?? null;
  const leadAt = (view: EditorView, ln: number) => rowAtLine(rowsIn(view), ln)?.lead ?? null;
  // A row moved past as one piece by Alt+↑ / Alt+↓ on plain lines.
  const rowSpan = (view: EditorView) => (ln: number) => rowAtLine(rowsIn(view), ln);
  function moveTextSideways(view: EditorView, dir: -1 | 1, requireNormal = false): boolean {
    if (!props.onMoveTextSideways || props.mode === "preview") return false;
    if (requireNormal && props.vimMode && !isNormal(view)) return false;
    const sel = view.state.selection.main;
    const doc = view.state.doc;
    let line0: number;
    let col: number;
    let endLine0: number | undefined;
    if (!sel.empty) {
      const fromLine = doc.lineAt(sel.from);
      const toPos = sel.to > sel.from && doc.lineAt(sel.to).from === sel.to ? sel.to - 1 : sel.to;
      const toLine = doc.lineAt(toPos);
      line0 = fromLine.number - 1;
      col = sel.from - fromLine.from;
      if (toLine.number > fromLine.number) {
        endLine0 = toLine.number - 1;
      }
    } else {
      const at = doc.lineAt(sel.head);
      line0 = at.number - 1;
      col = sel.head - at.from;
      const foldedEnd = foldedHeadingEndLine(view.state, at.number);
      if (foldedEnd !== null) endLine0 = foldedEnd;
    }
    const moved = props.onMoveTextSideways(doc.toString(), line0, dir, col, endLine0);
    return moved !== false;
  }
  function moveTextVertically(view: EditorView, dir: -1 | 1, requireNormal = false): boolean {
    if (requireNormal && props.vimMode && !isNormal(view)) return false;
    if (moveLinesVertically(view, dir, rowSpan(view))) return true;
    if (!props.onMoveTextVertically || props.mode === "preview") return false;
    const head = view.state.selection.main.head;
    const at = view.state.doc.lineAt(head);
    const moved = props.onMoveTextVertically(view.state.doc.toString(), at.number - 1, dir, head - at.from);
    return moved !== false;
  }
  const { enterEmbedSlot, focusAtBottomOfEditor } = deps.embeds;
  const {
    wikiSuggest,
    wikiIdx,
    setWikiIdx,
    slashSuggest,
    slashIdx,
    setSlashIdx,
    tokenSuggest,
    tokenIdx,
    setTokenIdx,
    selectionBar,
    setSelectionBar,
    dismissWiki,
    dismissSlash,
    dismissToken,
    wikiCanCreate,
    wikiTotalCount,
    scrollSlashActiveIntoView,
    scrollWikiActiveIntoView,
    scrollTokenActiveIntoView,
    wikiMatches,
    slashMatches,
    tokenMatches,
    insertSlashCommand,
    insertWikilink,
    insertWikilinkTitle,
    insertTokenSuggestion,
  } = deps.ac;
  return Prec.highest(
    keymap.of([
      {
        key: "Alt-ArrowDown",
        run: (view) => moveTextVertically(view, 1),
      },
      {
        key: "Alt-j",
        run: (view) => moveTextVertically(view, 1, true),
      },
      {
        key: "Alt-k",
        run: (view) => moveTextVertically(view, -1, true),
      },
      {
        // Alt+h / Alt+l (Normal mode in Vim) and Alt+← / Alt+→ (always) on a paragraph:
        // moves it into a column beside the nearest row or neighboring text.
        key: "Alt-h",
        run: (view) => moveTextSideways(view, -1, true),
      },
      {
        key: "Alt-l",
        run: (view) => moveTextSideways(view, 1, true),
      },
      {
        key: "Alt-ArrowLeft",
        run: (view) => moveTextSideways(view, -1),
      },
      {
        key: "Alt-ArrowRight",
        run: (view) => moveTextSideways(view, 1),
      },
      {
        key: "Mod-End",
        run: () => {
          focusAtBottomOfEditor();
          return true;
        },
      },
      {
        key: "j",
        run: (view) => {
          if (!props.vimMode || !isNormal(view) || props.mode !== "live") return false;
          const sel = view.state.selection.main;
          if (!sel.empty) return false;
          const doc = view.state.doc;
          const curLine = doc.lineAt(sel.head);
          const curEm = leadAt(view, curLine.number);
          if (curEm !== null) {
            enterEmbedSlot(curEm, "start");
            return true;
          }
          if (curLine.number < doc.lines) {
            const em = leadStarting(view, curLine.number + 1);
            if (em !== null) {
              enterEmbedSlot(em, "start");
              return true;
            }
          }
          return false;
        },
      },
      {
        key: "k",
        run: (view) => {
          if (!props.vimMode || !isNormal(view) || props.mode !== "live") return false;
          const sel = view.state.selection.main;
          if (!sel.empty) return false;
          const doc = view.state.doc;
          const curLine = doc.lineAt(sel.head);
          const curEm = leadAt(view, curLine.number);
          if (curEm !== null) {
            enterEmbedSlot(curEm, "end");
            return true;
          }
          if (curLine.number > 1) {
            const em = leadEnding(view, curLine.number - 1);
            if (em !== null) {
              enterEmbedSlot(em, "end");
              return true;
            }
          }
          return false;
        },
      },
      {
        key: "h",
        run: (view) => {
          if (!props.vimMode || !isNormal(view) || props.mode !== "live") return false;
          const sel = view.state.selection.main;
          if (!sel.empty) return false;
          const curEm = leadAt(view, view.state.doc.lineAt(sel.head).number);
          if (curEm !== null) {
            enterEmbedSlot(curEm, "start");
            return true;
          }
          return false;
        },
      },
      {
        key: "l",
        run: (view) => {
          if (!props.vimMode || !isNormal(view) || props.mode !== "live") return false;
          const sel = view.state.selection.main;
          if (!sel.empty) return false;
          const curEm = leadAt(view, view.state.doc.lineAt(sel.head).number);
          if (curEm !== null) {
            enterEmbedSlot(curEm, "start");
            return true;
          }
          return false;
        },
      },
      {
        key: "ArrowDown",
        run: (view) => {
          const wt = wikiTotalCount();
          if (wikiSuggest() && wt > 0) {
            setWikiIdx((wikiIdx() + 1) % wt);
            scrollWikiActiveIntoView();
            return true;
          }
          const sm = slashMatches();
          if (slashSuggest() && sm.length > 0) {
            setSlashIdx((slashIdx() + 1) % sm.length);
            scrollSlashActiveIntoView();
            return true;
          }
          const tm = tokenMatches();
          if (tokenSuggest() && tm.length > 0) {
            setTokenIdx((tokenIdx() + 1) % tm.length);
            scrollTokenActiveIntoView();
            return true;
          }
          const sel = view.state.selection.main;
          if (sel.empty) {
            const doc = view.state.doc;
            const curLine = doc.lineAt(sel.head);
            if (props.mode === "live" && curLine.number < doc.lines) {
              const m = leadStarting(view, curLine.number + 1);
              if (m !== null) {
                enterEmbedSlot(m, "start");
                return true;
              }
            }
            if (props.onExitDown && curLine.number === doc.lines) {
              exitVimInsertIfLoaded(view);
              view.contentDOM.blur();
              props.onExitDown();
              return true;
            }
          }
          return false;
        },
      },
      {
        key: "ArrowUp",
        run: (view) => {
          const wt = wikiTotalCount();
          if (wikiSuggest() && wt > 0) {
            setWikiIdx((wikiIdx() - 1 + wt) % wt);
            scrollWikiActiveIntoView();
            return true;
          }
          const sm = slashMatches();
          if (slashSuggest() && sm.length > 0) {
            setSlashIdx((slashIdx() - 1 + sm.length) % sm.length);
            scrollSlashActiveIntoView();
            return true;
          }
          const tm = tokenMatches();
          if (tokenSuggest() && tm.length > 0) {
            setTokenIdx((tokenIdx() - 1 + tm.length) % tm.length);
            scrollTokenActiveIntoView();
            return true;
          }
          const sel = view.state.selection.main;
          if (sel.empty) {
            const doc = view.state.doc;
            const curLine = doc.lineAt(sel.head);
            if (props.mode === "live" && curLine.number > 1) {
              const em = leadEnding(view, curLine.number - 1);
              if (em !== null) {
                enterEmbedSlot(em, "end");
                return true;
              }
            }
            if (props.onExitUp && curLine.number === 1) {
              exitVimInsertIfLoaded(view);
              view.contentDOM.blur();
              props.onExitUp();
              return true;
            }
          }
          return false;
        },
      },
      {
        key: "Shift-Enter",
        run: () => {
          const ws = wikiSuggest();
          if (ws && ws.query.trim()) {
            insertWikilinkTitle(ws.query.trim());
            return true;
          }
          return false;
        },
      },
      {
        key: "Enter",
        run: (view) => {
          const m = wikiMatches();
          const ws = wikiSuggest();
          if (ws) {
            const idx = wikiIdx();
            if (wikiCanCreate() && (idx === m.length || m.length === 0)) {
              insertWikilinkTitle(ws.query.trim());
              return true;
            }
            if (m.length > 0) {
              insertWikilink(m[idx] ?? m[0]);
              return true;
            }
            if (ws.query.trim()) {
              insertWikilinkTitle(ws.query.trim());
              return true;
            }
          }
          const sm = slashMatches();
          if (slashSuggest() && sm.length > 0) {
            insertSlashCommand(sm[slashIdx()] ?? sm[0]);
            return true;
          }
          const tm = tokenMatches();
          if (tokenSuggest() && tm.length > 0) {
            insertTokenSuggestion(tm[tokenIdx()] ?? tm[0]);
            return true;
          }
          if (!isInsert(view)) return false;
          return handleSmartEnter(view);
        },
      },
      {
        key: "Backspace",
        run: (view) => {
          if (!isInsert(view)) return false;
          const sel = view.state.selection.main;
          if (sel.empty && props.mode === "live") {
            const doc = view.state.doc;
            const line = doc.lineAt(sel.head);
            if (sel.head === line.from && line.number > 1) {
              const em = leadEnding(view, line.number - 1);
              if (em !== null) {
                enterEmbedSlot(em, "end");
                return true;
              }
            }
          }
          if (handleAutoPairBackspace(view)) return true;
          return handleSmartBackspace(view);
        },
      },
      {
        key: "Delete",
        run: (view) => {
          const sel = view.state.selection.main;
          if (sel.empty && props.mode === "live") {
            const doc = view.state.doc;
            const line = doc.lineAt(sel.head);
            if (sel.head === line.to && line.number < doc.lines) {
              const em = leadStarting(view, line.number + 1);
              if (em !== null) {
                enterEmbedSlot(em, "start");
                return true;
              }
            }
          }
          return false;
        },
      },
      {
        key: "Tab",
        run: (view) => {
          const m = wikiMatches();
          const ws = wikiSuggest();
          if (ws) {
            const idx = wikiIdx();
            if (wikiCanCreate() && (idx === m.length || m.length === 0)) {
              insertWikilinkTitle(ws.query.trim());
              return true;
            }
            if (m.length > 0) {
              insertWikilink(m[idx] ?? m[0]);
              return true;
            }
            if (ws.query.trim()) {
              insertWikilinkTitle(ws.query.trim());
              return true;
            }
          }
          const sm = slashMatches();
          if (slashSuggest() && sm.length > 0) {
            insertSlashCommand(sm[slashIdx()] ?? sm[0]);
            return true;
          }
          const tm = tokenMatches();
          if (tokenSuggest() && tm.length > 0) {
            insertTokenSuggestion(tm[tokenIdx()] ?? tm[0]);
            return true;
          }
          if (!isInsert(view)) return false;
          return indentListLine(view, false);
        },
      },
      {
        key: "Shift-Tab",
        run: (view) => {
          if (!isInsert(view)) return false;
          return indentListLine(view, true);
        },
      },
      {
        key: "Escape",
        run: (view) => {
          if (wikiSuggest()) {
            dismissWiki();
            return true;
          }
          if (slashSuggest()) {
            dismissSlash();
            return true;
          }
          if (tokenSuggest()) {
            dismissToken();
            return true;
          }
          if (selectionBar()) {
            setSelectionBar(null);
            return true;
          }
          // In Vim mode, let @replit/codemirror-vim handle Escape in Insert/Visual mode;
          // pressing Escape while already in Normal mode cleanly exits the editor so Page shortcuts work.
          if (props.vimMode) {
            if (!isNormal(view) || !view.state.selection.main.empty) return false;
          }
          view.contentDOM.blur();
          props.onBlur?.();
          props.onEscape?.();
          return true;
        },
      },
      {
        key: "Mod-b",
        run: (view) => toggleWrapSelection(view, "**"),
      },
      {
        key: "Mod-i",
        run: (view) => toggleWrapSelection(view, "*"),
      },
      {
        key: "Mod-`",
        run: (view) => toggleWrapSelection(view, "`"),
      },
      {
        key: "Mod-Shift-x",
        run: (view) => toggleWrapSelection(view, "~~"),
      },
      {
        key: "Mod-Shift-h",
        run: (view) => toggleWrapSelection(view, "=="),
      },
      {
        key: "Mod-k",
        run: (view) => wrapAsLink(view),
      },
      {
        key: "Mod-Shift-k",
        run: (view) => wrapAsLink(view),
      },
      {
        key: "Mod-f",
        run: () => {
          find.openFindBar(false);
          return true;
        },
      },
      {
        key: "Mod-h",
        run: () => {
          find.openFindBar(true);
          return true;
        },
      },
      {
        key: "Mod-Alt-f",
        run: () => {
          find.openFindBar(true);
          return true;
        },
      },
      {
        key: "Mod-l",
        run: (view) => toggleTaskLine(view),
      },
      {
        key: "Mod-/",
        run: (view) => toggleCommentLine(view),
      },
      {
        key: "Alt-ArrowUp",
        run: (view) => moveTextVertically(view, -1),
      },
      {
        key: "Mod-Shift-d",
        run: (view) => duplicateLinesDown(view),
      },
      {
        key: "Alt-Shift-ArrowDown",
        run: (view) => duplicateLinesDown(view),
      },
      {
        key: "Mod-Enter",
        run: (view) => toggleTaskLine(view),
      },
      {
        key: "Alt-Enter",
        run: (view) => {
          const hit = findLinkAtPos(view.state.doc, view.state.selection.main.head);
          if (!hit) return false;
          if (hit.kind === "wikilink") {
            flushBeforeNavigate?.();
            props.onOpenWikilink?.(hit.target, false);
          } else {
            window.open(hit.url, "_blank", "noopener,noreferrer");
          }
          return true;
        },
      },
      {
        key: "Alt-Shift-Enter",
        run: (view) => {
          const hit = findLinkAtPos(view.state.doc, view.state.selection.main.head);
          if (!hit) return false;
          if (hit.kind === "wikilink") {
            flushBeforeNavigate?.();
            props.onOpenWikilink?.(hit.target, true);
          } else {
            window.open(hit.url, "_blank", "noopener,noreferrer");
          }
          return true;
        },
      },
      {
        key: "Mod-s",
        run: (view) => {
          cancelPendingSave();
          props.onSave(view.state.doc.toString());
          return true;
        },
      },
      {
        key: "Mod-e",
        run: (view) => {
          markClean();
          props.onSave(view.state.doc.toString());
          props.onModeChange(props.mode === "preview" ? "live" : "preview");
          return true;
        },
      },
    ])
  );
}
