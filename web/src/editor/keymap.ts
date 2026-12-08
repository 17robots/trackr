import { Prec } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { EMBED_MARKER_RE } from "../docEmbeds";
import type { EditorAutocomplete } from "./autocomplete";
import {
  duplicateLinesDown,
  handleSmartBackspace,
  handleSmartEnter,
  indentListLine,
  moveLinesVertically,
  toggleTaskLine,
  toggleWrapSelection,
  wrapAsLink,
} from "./commands";
import type { createEmbedSlots } from "./embedSlots";
import type { FindReplace } from "./findReplace";
import type { ObsidianEditorProps } from "./types";

/**
 * The editor's own key bindings, at Prec.highest so they run before Vim and
 * the default keymap: popup navigation, moving into and out of inline embeds,
 * smart list editing, formatting shortcuts, find, save and the reading-mode
 * toggle.
 */
export function createEditorKeymap(
  props: Pick<
    ObsidianEditorProps,
    | "embedBlockIds"
    | "mode"
    | "vimMode"
    | "onBlur"
    | "onExitUp"
    | "onExitDown"
    | "onModeChange"
    | "onSave"
  >,
  deps: {
    vimStatus: () => string;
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
  },
) {
  const { vimStatus, find, cancelPendingSave, markClean } = deps;
  const { enterEmbedSlot, focusAroundEmbed, focusAtBottomOfEditor } = deps.embeds;
  const {
    wikiSuggest,
    setWikiSuggest,
    wikiIdx,
    setWikiIdx,
    slashSuggest,
    setSlashSuggest,
    slashIdx,
    setSlashIdx,
    selectionBar,
    setSelectionBar,
    scrollSlashActiveIntoView,
    wikiMatches,
    slashMatches,
    insertSlashCommand,
    insertWikilink,
  } = deps.ac;
  return Prec.highest(
    keymap.of([
      {
        key: "Alt-ArrowDown",
        run: (view) => {
          const sel = view.state.selection.main;
          const doc = view.state.doc;
          const curLine = doc.lineAt(sel.head);
          if (curLine.number < doc.lines) {
            const nextLine = doc.line(curLine.number + 1);
            const em = nextLine.text.trim().match(EMBED_MARKER_RE);
            if (em && (props.embedBlockIds ?? []).includes(Number(em[1]))) {
              focusAroundEmbed(Number(em[1]), "below");
              return true;
            }
          }
          return moveLinesVertically(view, 1);
        },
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
          if (!props.vimMode || vimStatus() !== "NORMAL" || props.mode !== "live") return false;
          const sel = view.state.selection.main;
          if (!sel.empty) return false;
          const doc = view.state.doc;
          const curLine = doc.lineAt(sel.head);
          const curEm = curLine.text.trim().match(EMBED_MARKER_RE);
          if (curEm && (props.embedBlockIds ?? []).includes(Number(curEm[1]))) {
            enterEmbedSlot(Number(curEm[1]), "start");
            return true;
          }
          if (curLine.number < doc.lines) {
            const nextLine = doc.line(curLine.number + 1);
            const em = nextLine.text.trim().match(EMBED_MARKER_RE);
            if (em && (props.embedBlockIds ?? []).includes(Number(em[1]))) {
              enterEmbedSlot(Number(em[1]), "start");
              return true;
            }
          }
          return false;
        },
      },
      {
        key: "k",
        run: (view) => {
          if (!props.vimMode || vimStatus() !== "NORMAL" || props.mode !== "live") return false;
          const sel = view.state.selection.main;
          if (!sel.empty) return false;
          const doc = view.state.doc;
          const curLine = doc.lineAt(sel.head);
          const curEm = curLine.text.trim().match(EMBED_MARKER_RE);
          if (curEm && (props.embedBlockIds ?? []).includes(Number(curEm[1]))) {
            enterEmbedSlot(Number(curEm[1]), "end");
            return true;
          }
          if (curLine.number > 1) {
            const prevLine = doc.line(curLine.number - 1);
            const em = prevLine.text.trim().match(EMBED_MARKER_RE);
            if (em && (props.embedBlockIds ?? []).includes(Number(em[1]))) {
              enterEmbedSlot(Number(em[1]), "end");
              return true;
            }
          }
          return false;
        },
      },
      {
        key: "ArrowDown",
        run: (view) => {
          const m = wikiMatches();
          if (wikiSuggest() && m.length > 0) {
            setWikiIdx((wikiIdx() + 1) % m.length);
            return true;
          }
          const sm = slashMatches();
          if (slashSuggest() && sm.length > 0) {
            setSlashIdx((slashIdx() + 1) % sm.length);
            scrollSlashActiveIntoView();
            return true;
          }
          const sel = view.state.selection.main;
          if (sel.empty) {
            const doc = view.state.doc;
            const curLine = doc.lineAt(sel.head);
            if (props.mode === "live" && curLine.number < doc.lines) {
              const nextLine = doc.line(curLine.number + 1);
              const m = nextLine.text.trim().match(EMBED_MARKER_RE);
              if (m && (props.embedBlockIds ?? []).includes(Number(m[1]))) {
                enterEmbedSlot(Number(m[1]), "start");
                return true;
              }
            }
            if (props.onExitDown && curLine.number === doc.lines) {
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
          const m = wikiMatches();
          if (wikiSuggest() && m.length > 0) {
            setWikiIdx((wikiIdx() - 1 + m.length) % m.length);
            return true;
          }
          const sm = slashMatches();
          if (slashSuggest() && sm.length > 0) {
            setSlashIdx((slashIdx() - 1 + sm.length) % sm.length);
            scrollSlashActiveIntoView();
            return true;
          }
          const sel = view.state.selection.main;
          if (sel.empty) {
            const doc = view.state.doc;
            const curLine = doc.lineAt(sel.head);
            if (props.mode === "live" && curLine.number > 1) {
              const prevLine = doc.line(curLine.number - 1);
              const em = prevLine.text.trim().match(EMBED_MARKER_RE);
              if (em && (props.embedBlockIds ?? []).includes(Number(em[1]))) {
                enterEmbedSlot(Number(em[1]), "end");
                return true;
              }
            }
            if (props.onExitUp && curLine.number === 1) {
              view.contentDOM.blur();
              props.onExitUp();
              return true;
            }
          }
          return false;
        },
      },
      {
        key: "Enter",
        run: (view) => {
          const m = wikiMatches();
          if (wikiSuggest() && m.length > 0) {
            insertWikilink(m[wikiIdx()] ?? m[0]);
            return true;
          }
          const sm = slashMatches();
          if (slashSuggest() && sm.length > 0) {
            insertSlashCommand(sm[slashIdx()] ?? sm[0]);
            return true;
          }
          if (props.vimMode && vimStatus() !== "INSERT") return false;
          return handleSmartEnter(view);
        },
      },
      {
        key: "Backspace",
        run: (view) => {
          if (props.vimMode && vimStatus() !== "INSERT") return false;
          const sel = view.state.selection.main;
          if (sel.empty && props.mode === "live") {
            const doc = view.state.doc;
            const line = doc.lineAt(sel.head);
            if (sel.head === line.from && line.number > 1) {
              const prevLine = doc.line(line.number - 1);
              const em = prevLine.text.trim().match(EMBED_MARKER_RE);
              if (em && (props.embedBlockIds ?? []).includes(Number(em[1]))) {
                enterEmbedSlot(Number(em[1]), "end");
                return true;
              }
            }
          }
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
              const nextLine = doc.line(line.number + 1);
              const em = nextLine.text.trim().match(EMBED_MARKER_RE);
              if (em && (props.embedBlockIds ?? []).includes(Number(em[1]))) {
                enterEmbedSlot(Number(em[1]), "start");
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
          if (wikiSuggest() && m.length > 0) {
            insertWikilink(m[wikiIdx()] ?? m[0]);
            return true;
          }
          const sm = slashMatches();
          if (slashSuggest() && sm.length > 0) {
            insertSlashCommand(sm[slashIdx()] ?? sm[0]);
            return true;
          }
          if (props.vimMode && vimStatus() !== "INSERT") return false;
          return indentListLine(view, false);
        },
      },
      {
        key: "Shift-Tab",
        run: (view) => {
          if (props.vimMode && vimStatus() !== "INSERT") return false;
          return indentListLine(view, true);
        },
      },
      {
        key: "Escape",
        run: (view) => {
          if (wikiSuggest()) {
            setWikiSuggest(null);
            return true;
          }
          if (slashSuggest()) {
            setSlashSuggest(null);
            return true;
          }
          if (selectionBar()) {
            setSelectionBar(null);
            return true;
          }
          // In Vim mode, let @replit/codemirror-vim handle Escape in Insert/Visual mode;
          // pressing Escape while already in Normal mode cleanly exits the editor so Page shortcuts work.
          if (props.vimMode) {
            if (vimStatus() !== "NORMAL" || !view.state.selection.main.empty) return false;
          }
          view.contentDOM.blur();
          props.onBlur?.();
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
        key: "Alt-ArrowUp",
        run: (view) => moveLinesVertically(view, -1),
      },
      {
        key: "Alt-ArrowDown",
        run: (view) => moveLinesVertically(view, 1),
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
