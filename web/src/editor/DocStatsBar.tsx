import { createEffect, createMemo, createSignal, onCleanup, Show } from "solid-js";
import type { TrackrNode } from "../api";
import { canEdit } from "../app/access";
import { computeMarkdownStats } from "../markdownStats";

/** Quiet word, character, reading-time, and optional per-page word target bar at the bottom of expanded text notes. */
export function DocStatsBar(props: {
  visible?: boolean;
  text: string;
  selectionText?: string;
  currentNode?: TrackrNode;
  onSetWordGoal?: (node: TrackrNode, goal: number | "") => void;
}) {
  const [editingGoal, setEditingGoal] = createSignal(false);
  const [goalDraft, setGoalDraft] = createSignal("");
  const [debouncedText, setDebouncedText] = createSignal(props.visible ? props.text : "");
  let statsTimer: number | undefined;
  let lastNodeId: number | undefined = props.currentNode?.id;
  let wasVisible = Boolean(props.visible);

  createEffect(
    () => ({ text: props.text, nodeId: props.currentNode?.id, visible: Boolean(props.visible) }),
    ({ text, nodeId, visible }) => {
      if (statsTimer !== undefined) {
        window.clearTimeout(statsTimer);
        statsTimer = undefined;
      }
      if (!visible) {
        wasVisible = false;
        return;
      }
      if (nodeId !== lastNodeId || !wasVisible) {
        lastNodeId = nodeId;
        wasVisible = true;
        setDebouncedText(text);
        return;
      }
      statsTimer = window.setTimeout(() => {
        statsTimer = undefined;
        setDebouncedText(text);
      }, 280);
    },
  );
  onCleanup(() => {
    if (statsTimer !== undefined) {
      window.clearTimeout(statsTimer);
      statsTimer = undefined;
    }
  });

  const stats = createMemo(() =>
    props.visible ? computeMarkdownStats(debouncedText()) : { words: 0, chars: 0, readingMinutes: 0 },
  );
  const selStats = createMemo(() => {
    if (!props.visible || !props.selectionText) return null;
    const s = computeMarkdownStats(props.selectionText);
    return s.words > 0 || s.chars > 0 ? s : null;
  });

  const wordGoal = createMemo(() => {
    const raw = props.currentNode?.props?._word_goal;
    if (raw === undefined || raw === null || raw === "") return 0;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  });

  const goalPct = createMemo(() => {
    const g = wordGoal();
    if (g <= 0) return 0;
    return Math.min(100, Math.round((stats().words / g) * 100));
  });

  function startEditGoal() {
    setGoalDraft(wordGoal() > 0 ? String(wordGoal()) : "500");
    setEditingGoal(true);
  }

  function commitGoal(ev: SubmitEvent) {
    ev.preventDefault();
    if (!props.currentNode || !props.onSetWordGoal) {
      setEditingGoal(false);
      return;
    }
    const raw = goalDraft().trim();
    if (!raw || Number(raw) <= 0) {
      props.onSetWordGoal(props.currentNode, "");
    } else {
      const n = Math.round(Number(raw));
      if (Number.isFinite(n) && n > 0) props.onSetWordGoal(props.currentNode, n);
    }
    setEditingGoal(false);
  }

  return (
    <Show when={props.visible && (stats().words > 0 || stats().chars > 0 || wordGoal() > 0 || editingGoal())}>
      <div class="doc-stats-bar" aria-label="Document statistics">
        <Show
          when={selStats()}
          fallback={
            <>
              <span>
                {stats().words.toLocaleString()}
                <Show when={wordGoal() > 0}>
                  {" / "}{wordGoal().toLocaleString()}
                </Show>{" "}
                {stats().words === 1 && wordGoal() === 0 ? "word" : "words"}
              </span>
              <Show when={wordGoal() > 0}>
                <span class="doc-goal-meter" title={`${goalPct()}% of ${wordGoal().toLocaleString()}-word target`}>
                  <span
                    class={goalPct() >= 100 ? "doc-goal-fill is-done" : "doc-goal-fill"}
                    style={{ width: `${goalPct()}%` }}
                  />
                </span>
                <span class={goalPct() >= 100 ? "doc-goal-pct is-done" : "doc-goal-pct"}>
                  {goalPct()}%
                </span>
              </Show>
              <span class="doc-stats-sep">·</span>
              <span>
                {stats().chars.toLocaleString()} {stats().chars === 1 ? "char" : "chars"}
              </span>
              <Show when={stats().readingMinutes > 0}>
                <span class="doc-stats-sep">·</span>
                <span>{stats().readingMinutes} min read</span>
              </Show>
              <Show when={canEdit() && props.currentNode && props.onSetWordGoal}>
                <span class="doc-stats-sep">·</span>
                <Show
                  when={editingGoal()}
                  fallback={
                    <button
                      type="button"
                      class="doc-goal-btn"
                      title={wordGoal() > 0 ? "Edit or clear word target" : "Set a word target for this page"}
                      onClick={startEditGoal}
                    >
                      {wordGoal() > 0 ? "Edit target" : "Set target"}
                    </button>
                  }
                >
                  <form class="doc-goal-form" onSubmit={commitGoal}>
                    <input
                      type="number"
                      min="0"
                      step="50"
                      class="doc-goal-input"
                      value={goalDraft()}
                      placeholder="words"
                      autofocus
                      onInput={(e) => setGoalDraft(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          setEditingGoal(false);
                        }
                      }}
                    />
                    <button type="submit" class="doc-goal-btn active">Save</button>
                    <Show when={wordGoal() > 0}>
                      <button
                        type="button"
                        class="doc-goal-btn"
                        onClick={() => {
                          if (props.currentNode) props.onSetWordGoal?.(props.currentNode, "");
                          setEditingGoal(false);
                        }}
                      >
                        Clear
                      </button>
                    </Show>
                  </form>
                </Show>
              </Show>
            </>
          }
        >
          {(sel) => (
            <>
              <span>
                {sel().words.toLocaleString()} / {stats().words.toLocaleString()} words selected
              </span>
              <span class="doc-stats-sep">·</span>
              <span>{sel().chars.toLocaleString()} chars</span>
            </>
          )}
        </Show>
      </div>
    </Show>
  );
}
