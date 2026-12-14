import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { TrackrNode } from "../api";
import { computeLineDiff, mergeConflictBodies, type ConflictInfo } from "../conflicts";

export interface ConflictDiffModalProps {
  conflict: ConflictInfo;
  onKeepOriginal: (original: TrackrNode, copy: TrackrNode) => void;
  onUseCopy: (original: TrackrNode, copy: TrackrNode) => void;
  onMergeBoth: (original: TrackrNode, copy: TrackrNode, mergedBody: string) => void;
  onOpenOther: (target: TrackrNode) => void;
  onClose: () => void;
}

export function ConflictDiffModal(props: ConflictDiffModalProps) {
  const [onlyChanges, setOnlyChanges] = createSignal(false);
  const original = () => props.conflict.original;
  const copy = () => props.conflict.copy;

  const diff = createMemo(() =>
    computeLineDiff(original()?.body_md ?? "", copy().body_md ?? ""),
  );
  const visibleLines = createMemo(() => {
    const all = diff().lines;
    if (!onlyChanges()) return all;
    return all.filter((l) => l.kind !== "same");
  });

  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        props.onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div
      class="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div class="modal conflict-diff-modal" role="dialog" aria-label="Resolve sync conflict">
        <div class="modal-header">
          <div>
            <h3>Resolve sync conflict</h3>
            <div class="muted" style="font-size: 12px; margin-top: 2px">
              Comparing <strong>{original()?.title ?? "Original"}</strong> against conflicted copy from{" "}
              <strong>{props.conflict.source}</strong>
            </div>
          </div>
          <button type="button" class="icon-btn" onClick={props.onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div class="conflict-diff-toolbar">
          <div class="conflict-diff-stats">
            <span class="conflict-stat-add">+{diff().added} added</span>
            <span class="conflict-stat-del">−{diff().removed} removed</span>
            <span class="muted">{diff().same} unchanged</span>
          </div>
          <label class="conflict-diff-toggle">
            <input
              type="checkbox"
              checked={onlyChanges()}
              onChange={(e) => setOnlyChanges(e.currentTarget.checked)}
            />
            <span>Changes only</span>
          </label>
        </div>

        <div class="conflict-diff-body">
          <Show
            when={visibleLines().length > 0}
            fallback={
              <div class="muted" style="padding: 18px; text-align: center; font-size: 13px">
                Both versions have identical text. You can safely keep the original and remove the conflicted copy.
              </div>
            }
          >
            <div class="conflict-diff-lines">
              <For each={visibleLines()}>
                {(line) => (
                  <div class={`conflict-diff-line is-${line.kind}`}>
                    <span class="conflict-diff-num">{line.leftNum ?? ""}</span>
                    <span class="conflict-diff-num">{line.rightNum ?? ""}</span>
                    <span class="conflict-diff-sig">
                      {line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}
                    </span>
                    <span class="conflict-diff-text">{line.text || "\u00a0"}</span>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>

        <div class="modal-footer conflict-diff-footer">
          <Show
            when={original()}
            fallback={
              <button type="button" class="btn primary" onClick={props.onClose}>
                Close
              </button>
            }
          >
            {(orig) => (
              <>
                <button
                  type="button"
                  class="btn"
                  onClick={() => {
                    const target = props.conflict.role === "copy" ? orig() : copy();
                    props.onClose();
                    props.onOpenOther(target);
                  }}
                >
                  Open {props.conflict.role === "copy" ? "original" : "copy"}
                </button>
                <div class="conflict-diff-actions">
                  <button
                    type="button"
                    class="btn"
                    onClick={() => {
                      props.onKeepOriginal(orig(), copy());
                      props.onClose();
                    }}
                  >
                    Keep original
                  </button>
                  <button
                    type="button"
                    class="btn"
                    onClick={() => {
                      const merged = mergeConflictBodies(
                        orig().body_md,
                        copy().body_md,
                        props.conflict.source,
                      );
                      props.onMergeBoth(orig(), copy(), merged);
                      props.onClose();
                    }}
                  >
                    Merge both
                  </button>
                  <button
                    type="button"
                    class="btn primary"
                    onClick={() => {
                      props.onUseCopy(orig(), copy());
                      props.onClose();
                    }}
                  >
                    Use copy from {props.conflict.source}
                  </button>
                </div>
              </>
            )}
          </Show>
        </div>
      </div>
    </div>
  );
}
