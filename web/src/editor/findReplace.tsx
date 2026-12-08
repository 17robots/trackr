import { Compartment, type Range } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { findAllMatchesInText } from "../markdownHelpers";

/**
 * In-page Find & Replace (Ctrl+F / Ctrl+H): query state, match list, and the
 * CodeMirror compartment that highlights matches. Each function reads the
 * current view through getView() when it runs.
 */
export function createFindReplace(
  props: { readonly value: string },
  getView: () => EditorView | undefined,
) {
  const findCompartment = new Compartment();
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
      cmView.dispatch({ effects: findCompartment.reconfigure([]) });
      return;
    }
    const active = ((findIdx() % matches.length) + matches.length) % matches.length;
    const docLen = cmView.state.doc.length;
    const ranges: Range<Decoration>[] = [];
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      if (m.from < m.to && m.to <= docLen) {
        ranges.push(
          Decoration.mark({
            class: i === active ? "cm-find-match cm-find-match-active" : "cm-find-match",
          }).range(m.from, m.to),
        );
      }
    }
    cmView.dispatch({
      effects: findCompartment.reconfigure(EditorView.decorations.of(Decoration.set(ranges, true))),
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
      cmView.dispatch({ effects: findCompartment.reconfigure([]) });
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
    compartment: findCompartment,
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
