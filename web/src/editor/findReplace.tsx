import { type Extension, type Range, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { findAllMatchesInText } from "../markdownHelpers";

interface FindHighlightState {
  matches: readonly { from: number; to: number }[];
  active: number;
}

const setFindHighlightsEffect = StateEffect.define<FindHighlightState | null>();

const findHighlightField = StateField.define<FindHighlightState | null>({
  create: () => null,
  update(value, tr) {
    for (let i = 0; i < tr.effects.length; i++) {
      const ef = tr.effects[i];
      if (ef.is(setFindHighlightsEffect)) return ef.value;
    }
    if (tr.docChanged && value) {
      // Clear stale positions until the reactive sync effect dispatches fresh matches.
      return null;
    }
    return value;
  },
});

const findMatchMark = Decoration.mark({ class: "cm-find-match" });
const findMatchActiveMark = Decoration.mark({ class: "cm-find-match cm-find-match-active" });

function buildVisibleFindDecorations(view: EditorView): DecorationSet {
  const state = view.state.field(findHighlightField, false);
  if (!state || state.matches.length === 0) return Decoration.none;
  const { matches, active } = state;
  const docLen = view.state.doc.length;
  const ranges: Range<Decoration>[] = [];
  for (const vis of view.visibleRanges) {
    // Binary search for the first match whose end >= vis.from.
    let lo = 0;
    let hi = matches.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (matches[mid].to < vis.from) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < matches.length; i++) {
      const m = matches[i];
      if (m.from > vis.to) break;
      if (m.from < m.to && m.to <= docLen) {
        ranges.push((i === active ? findMatchActiveMark : findMatchMark).range(m.from, m.to));
      }
    }
  }
  return Decoration.set(ranges, true);
}

const findHighlightPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildVisibleFindDecorations(view);
    }
    update(update: ViewUpdate) {
      const hasEffect = update.transactions.some((tr) =>
        tr.effects.some((ef) => ef.is(setFindHighlightsEffect)),
      );
      if (hasEffect || update.viewportChanged || update.docChanged) {
        this.decorations = buildVisibleFindDecorations(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

const findHighlightExtension: Extension = [findHighlightField, findHighlightPlugin];

/**
 * In-page Find & Replace (Ctrl+F / Ctrl+H): query state, match list, and the
 * CodeMirror extension that highlights only visible matches without reconfiguring
 * compartments on every keystroke. Each function reads the current view through
 * getView() when it runs.
 */
export function createFindReplace(
  props: { readonly value: string },
  getView: () => EditorView | undefined,
) {
  const [findOpen, setFindOpen] = createSignal(false);
  const [replaceOpen, setReplaceOpen] = createSignal(false);
  const [findQuery, setFindQuery] = createSignal("");
  const [replaceQuery, setReplaceQuery] = createSignal("");
  const [findCaseSensitive, setFindCaseSensitive] = createSignal(false);
  const [findIdx, setFindIdx] = createSignal(0);
  const [docTick, setDocTick] = createSignal(0);
  let findInputEl: HTMLInputElement | undefined;
  let replaceInputEl: HTMLInputElement | undefined;

  const findMatches = createMemo(() => {
    const cmView = getView();
    void docTick();
    if (!findOpen() || !findQuery()) return [];
    const text = cmView ? cmView.state.doc.toString() : props.value;
    return findAllMatchesInText(text, findQuery(), findCaseSensitive());
  });

  function syncFindHighlights() {
    const cmView = getView();
    if (!cmView) return;
    const matches = findMatches();
    if (!findOpen() || matches.length === 0) {
      if (cmView.state.field(findHighlightField, false) !== null) {
        cmView.dispatch({ effects: setFindHighlightsEffect.of(null) });
      }
      return;
    }
    const active = ((findIdx() % matches.length) + matches.length) % matches.length;
    cmView.dispatch({
      effects: setFindHighlightsEffect.of({ matches, active }),
    });
  }

  createEffect(
    () => [findOpen(), findQuery(), findCaseSensitive(), findIdx(), docTick()] as const,
    () => {
      syncFindHighlights();
    },
  );

  function openFindBar(withReplace: boolean) {
    const cmView = getView();
    if (cmView) {
      const sel = cmView.state.selection.main;
      if (!sel.empty) {
        const selected = cmView.state.doc.sliceString(sel.from, sel.to);
        if (selected && !selected.includes("\n") && selected.length <= 120) {
          setFindQuery(selected);
        }
      }
    }
    setFindOpen(true);
    if (withReplace) setReplaceOpen(true);
    setDocTick((n) => n + 1);
    queueMicrotask(() => {
      const el = withReplace && findQuery() ? replaceInputEl ?? findInputEl : findInputEl;
      el?.focus();
      el?.select();
    });
  }

  function closeFindBar(returnFocus = true) {
    const cmView = getView();
    const matches = findMatches();
    const active = matches.length > 0 ? matches[((findIdx() % matches.length) + matches.length) % matches.length] : null;
    setFindOpen(false);
    setReplaceOpen(false);
    if (cmView) {
      cmView.dispatch({ effects: setFindHighlightsEffect.of(null) });
      if (returnFocus) {
        if (active && active.to <= cmView.state.doc.length) {
          cmView.dispatch({
            selection: { anchor: active.from, head: active.to },
            scrollIntoView: true,
          });
        }
        cmView.focus();
      }
    }
  }

  function stepFindMatch(delta: -1 | 1) {
    const cmView = getView();
    const matches = findMatches();
    if (matches.length === 0) return;
    const next = ((findIdx() + delta) % matches.length + matches.length) % matches.length;
    setFindIdx(next);
    const hit = matches[next];
    if (cmView && hit && hit.to <= cmView.state.doc.length) {
      cmView.dispatch({
        selection: { anchor: hit.from, head: hit.to },
        effects: EditorView.scrollIntoView(hit.from, { y: "center" }),
      });
    }
  }

  function replaceCurrentMatch() {
    const cmView = getView();
    const matches = findMatches();
    if (!cmView || matches.length === 0) return;
    const cur = ((findIdx() % matches.length) + matches.length) % matches.length;
    const hit = matches[cur];
    if (!hit || hit.to > cmView.state.doc.length) return;
    const rep = replaceQuery();
    cmView.dispatch({
      changes: { from: hit.from, to: hit.to, insert: rep },
      selection: { anchor: hit.from + rep.length },
      scrollIntoView: true,
    });
    setDocTick((n) => n + 1);
    queueMicrotask(() => {
      const cmView = getView();
      const nextList = findMatches();
      if (nextList.length > 0) {
        const clamped = cur % nextList.length;
        setFindIdx(clamped);
        const target = nextList[clamped];
        if (cmView && target && target.to <= cmView.state.doc.length) {
          cmView.dispatch({
            effects: EditorView.scrollIntoView(target.from, { y: "center" }),
          });
        }
      }
    });
  }

  function replaceAllMatches() {
    const cmView = getView();
    const matches = findMatches();
    if (!cmView || matches.length === 0) return;
    const rep = replaceQuery();
    cmView.dispatch({
      changes: matches.map((m) => ({ from: m.from, to: m.to, insert: rep })),
    });
    setFindIdx(0);
    setDocTick((n) => n + 1);
  }

  return {
    extension: findHighlightExtension,
    findOpen,
    replaceOpen,
    setReplaceOpen,
    findQuery,
    setFindQuery,
    replaceQuery,
    setReplaceQuery,
    findCaseSensitive,
    setFindCaseSensitive,
    findIdx,
    setFindIdx,
    setDocTick,
    findMatches,
    openFindBar,
    closeFindBar,
    stepFindMatch,
    replaceCurrentMatch,
    replaceAllMatches,
    setFindInputEl: (el: HTMLInputElement) => {
      findInputEl = el;
    },
    setReplaceInputEl: (el: HTMLInputElement) => {
      replaceInputEl = el;
    },
  };
}

export type FindReplace = ReturnType<typeof createFindReplace>;

export function FindReplaceBar(props: { find: FindReplace }) {
  const {
    findOpen,
    replaceOpen,
    setReplaceOpen,
    findQuery,
    setFindQuery,
    replaceQuery,
    setReplaceQuery,
    findCaseSensitive,
    setFindCaseSensitive,
    findIdx,
    setFindIdx,
    findMatches,
    openFindBar,
    closeFindBar,
    stepFindMatch,
    replaceCurrentMatch,
    replaceAllMatches,
    setFindInputEl,
    setReplaceInputEl,
  } = props.find;
  return (
    <Show when={findOpen()}>
      <div
        class="editor-find-bar"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            closeFindBar(true);
            return;
          }
          if ((e.metaKey || e.ctrlKey) && !e.shiftKey) {
            const low = e.key.toLowerCase();
            if (low === "f" && !e.altKey) {
              e.preventDefault();
              e.stopPropagation();
              openFindBar(false);
            } else if ((low === "h" && !e.altKey) || (low === "f" && e.altKey)) {
              e.preventDefault();
              e.stopPropagation();
              openFindBar(true);
            }
          }
        }}
      >
        <div class="editor-find-row">
          <button
            type="button"
            class="editor-find-toggle"
            title={replaceOpen() ? "Hide Replace" : "Show Replace (Ctrl+H)"}
            onClick={() => setReplaceOpen(!replaceOpen())}
          >
            {replaceOpen() ? "▾" : "▸"}
          </button>
          <input
            ref={(el) => {
              setFindInputEl(el);
            }}
            class="editor-find-input"
            type="text"
            placeholder="Find in page…"
            value={findQuery()}
            onInput={(e) => {
              setFindQuery(e.currentTarget.value);
              setFindIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                stepFindMatch(e.shiftKey ? -1 : 1);
              }
            }}
          />
          <span class="editor-find-count">
            {findQuery()
              ? findMatches().length > 0
                ? `${((findIdx() % findMatches().length) + findMatches().length) % findMatches().length + 1} / ${findMatches().length}`
                : "0 / 0"
              : ""}
          </span>
          <button
            type="button"
            class={findCaseSensitive() ? "editor-find-btn active" : "editor-find-btn"}
            title="Match case"
            onClick={() => {
              setFindCaseSensitive(!findCaseSensitive());
              setFindIdx(0);
            }}
          >
            Aa
          </button>
          <button
            type="button"
            class="editor-find-btn"
            title="Previous match (Shift+Enter)"
            disabled={findMatches().length === 0}
            onClick={() => stepFindMatch(-1)}
          >
            ↑
          </button>
          <button
            type="button"
            class="editor-find-btn"
            title="Next match (Enter)"
            disabled={findMatches().length === 0}
            onClick={() => stepFindMatch(1)}
          >
            ↓
          </button>
          <button
            type="button"
            class="editor-find-btn"
            title="Close Find (Esc)"
            onClick={() => closeFindBar(true)}
          >
            ×
          </button>
        </div>
        <Show when={replaceOpen()}>
          <div class="editor-find-row">
            <span style="width: 20px; flex-shrink: 0" />
            <input
              ref={(el) => {
                setReplaceInputEl(el);
              }}
              class="editor-find-input"
              type="text"
              placeholder="Replace with…"
              value={replaceQuery()}
              onInput={(e) => setReplaceQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (e.metaKey || e.ctrlKey || e.altKey) replaceAllMatches();
                  else replaceCurrentMatch();
                }
              }}
            />
            <button
              type="button"
              class="editor-find-btn text-btn"
              title="Replace current match (Enter)"
              disabled={findMatches().length === 0}
              onClick={replaceCurrentMatch}
            >
              Replace
            </button>
            <button
              type="button"
              class="editor-find-btn text-btn"
              title="Replace all matches"
              disabled={findMatches().length === 0}
              onClick={replaceAllMatches}
            >
              All
            </button>
          </div>
        </Show>
      </div>
    </Show>
  );
}
