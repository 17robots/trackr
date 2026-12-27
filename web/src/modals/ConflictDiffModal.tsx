import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { TrackrNode } from "../api";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import {
  computeLineDiff,
  computeNodeFieldDiffs,
  computeSideBySideDiff,
  mergeConflictBodies,
  type ConflictInfo,
} from "../conflicts";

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
  const [viewMode, setViewMode] = createSignal<"unified" | "split">("unified");
  let dialogRef: HTMLDivElement | undefined;
  useDialogA11y(() => dialogRef);
  const original = () => props.conflict.original;
  const copy = () => props.conflict.copy;
  const isOfflineConflict = () =>
    Boolean(props.conflict.isOffline) || (original() !== null && original()!.id === copy().id);

  const fieldDiffs = createMemo(() => computeNodeFieldDiffs(original(), copy()));
  const diff = createMemo(() =>
    computeLineDiff(original()?.body_md ?? "", copy().body_md ?? ""),
  );
  const bodyHasChanges = createMemo(() => diff().added > 0 || diff().removed > 0);
  const visibleLines = createMemo(() => {
    const all = diff().lines;
    if (!onlyChanges()) return all;
    return all.filter((l) => l.kind !== "same");
  });
  const splitRows = createMemo(() => {
    const all = computeSideBySideDiff(diff());
    if (!onlyChanges()) return all;
    return all.filter((r) => r.leftKind !== "same" || r.rightKind !== "same");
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
    <div class="modal-backdrop" {...backdropCloser(props.onClose)}>
      <div
        ref={dialogRef}
        class="modal conflict-diff-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Resolve sync conflict"
        style={viewMode() === "split" ? "width: min(1040px, 96vw)" : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-header">
          <div>
            <h3>Resolve sync conflict</h3>
            <div class="muted" style="font-size: 12px; margin-top: 2px">
              Comparing <strong>{original()?.title ?? "Original"}</strong> against{" "}
              {isOfflineConflict() ? "unsynced edit from" : "conflicted copy from"}{" "}
              <strong>{props.conflict.source}</strong>
            </div>
          </div>
          <button type="button" class="icon-btn" onClick={props.onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div class="conflict-diff-toolbar">
          <div class="conflict-diff-stats">
            <Show when={fieldDiffs().length > 0}>
              <span style="font-weight: 600; color: var(--accent)">
                {fieldDiffs().length} field{fieldDiffs().length === 1 ? "" : "s"} changed
              </span>
            </Show>
            <span class="conflict-stat-add">+{diff().added} added</span>
            <span class="conflict-stat-del">−{diff().removed} removed</span>
            <span class="muted">{diff().same} unchanged</span>
          </div>
          <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap">
            <div
              role="group"
              aria-label="Diff view mode"
              style="display: inline-flex; border: 1px solid var(--border); border-radius: 6px; overflow: hidden"
            >
              <button
                type="button"
                class="ghost-tool"
                aria-pressed={viewMode() === "unified" ? "true" : "false"}
                style={`padding: 2px 8px; font-size: 11.5px; border-radius: 0; ${
                  viewMode() === "unified"
                    ? "background: var(--subtle-bg); color: var(--text); font-weight: 600"
                    : "color: var(--text-muted)"
                }`}
                onClick={() => setViewMode("unified")}
              >
                Unified
              </button>
              <button
                type="button"
                class="ghost-tool"
                aria-pressed={viewMode() === "split" ? "true" : "false"}
                style={`padding: 2px 8px; font-size: 11.5px; border-radius: 0; border-left: 1px solid var(--border); ${
                  viewMode() === "split"
                    ? "background: var(--subtle-bg); color: var(--text); font-weight: 600"
                    : "color: var(--text-muted)"
                }`}
                onClick={() => setViewMode("split")}
              >
                Side-by-Side
              </button>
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
        </div>

        <div class="conflict-diff-body">
          <Show when={fieldDiffs().length > 0}>
            <div
              class="conflict-field-diffs"
              style="padding: 10px 14px; border-bottom: 1px solid var(--border); background: var(--subtle-bg)"
            >
              <div
                class="muted"
                style="font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 6px"
              >
                Changed Fields
              </div>
              <div style="display: flex; flex-direction: column; gap: 5px; font-size: 12px">
                <For each={fieldDiffs()}>
                  {(fd) => (
                    <div
                      style="display: grid; grid-template-columns: minmax(84px, 130px) minmax(0, 1fr) minmax(0, 1fr); gap: 8px; align-items: baseline"
                    >
                      <span style="font-weight: 600; color: var(--text-soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                        {fd.label}
                      </span>
                      <span
                        title={`Original: ${fd.left}`}
                        style="padding: 2px 6px; border-radius: 4px; background: rgba(248, 113, 113, 0.13); font-family: var(--font-mono); font-size: 11.5px; overflow-wrap: anywhere"
                      >
                        − {fd.left}
                      </span>
                      <span
                        title={`${props.conflict.source}: ${fd.right}`}
                        style="padding: 2px 6px; border-radius: 4px; background: rgba(74, 222, 128, 0.12); font-family: var(--font-mono); font-size: 11.5px; overflow-wrap: anywhere"
                      >
                        + {fd.right}
                      </span>
                    </div>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <Show
            when={bodyHasChanges() || (!onlyChanges() && visibleLines().length > 0)}
            fallback={
              <div class="muted" style="padding: 18px; text-align: center; font-size: 13px">
                <Show
                  when={fieldDiffs().length === 0}
                  fallback="Body text is identical — only the metadata fields above differ."
                >
                  Both versions have identical text and fields. You can safely keep the original and remove the conflicted copy.
                </Show>
              </div>
            }
          >
            <Show
              when={viewMode() === "split"}
              fallback={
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
              }
            >
              <div class="conflict-diff-split" style="font-family: var(--font-mono); font-size: 12.5px; line-height: 1.5">
                <div
                  style="display: grid; grid-template-columns: 1fr 1fr; border-bottom: 1px solid var(--border); font-family: var(--font-sans, inherit); font-size: 11px; font-weight: 600; color: var(--text-muted); background: var(--subtle-bg)"
                >
                  <div style="padding: 4px 10px; border-right: 1px solid var(--border)">
                    Original ({original()?.title ?? "Server"})
                  </div>
                  <div style="padding: 4px 10px">
                    {isOfflineConflict() ? "This device (offline)" : `Copy from ${props.conflict.source}`}
                  </div>
                </div>
                <For each={splitRows()}>
                  {(row) => (
                    <div style="display: grid; grid-template-columns: 1fr 1fr; border-bottom: 1px solid rgba(127,127,127,0.06)">
                      <div
                        style={`display: grid; grid-template-columns: 34px minmax(0, 1fr); padding: 1px 10px 1px 4px; border-right: 1px solid var(--border); white-space: pre-wrap; word-break: break-word; ${
                          row.leftKind === "del"
                            ? "background: rgba(248, 113, 113, 0.13)"
                            : row.leftKind === "empty"
                              ? "background: var(--subtle-bg); opacity: 0.45"
                              : ""
                        }`}
                      >
                        <span class="conflict-diff-num">{row.leftNum ?? ""}</span>
                        <span>{row.leftText !== undefined ? (row.leftText || "\u00a0") : "\u00a0"}</span>
                      </div>
                      <div
                        style={`display: grid; grid-template-columns: 34px minmax(0, 1fr); padding: 1px 10px 1px 4px; white-space: pre-wrap; word-break: break-word; ${
                          row.rightKind === "add"
                            ? "background: rgba(74, 222, 128, 0.12)"
                            : row.rightKind === "empty"
                              ? "background: var(--subtle-bg); opacity: 0.45"
                              : ""
                        }`}
                      >
                        <span class="conflict-diff-num">{row.rightNum ?? ""}</span>
                        <span>{row.rightText !== undefined ? (row.rightText || "\u00a0") : "\u00a0"}</span>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </Show>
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
                    const target = isOfflineConflict()
                      ? orig()
                      : props.conflict.role === "copy"
                        ? orig()
                        : copy();
                    props.onClose();
                    props.onOpenOther(target);
                  }}
                >
                  {isOfflineConflict()
                    ? "Open server page"
                    : `Open ${props.conflict.role === "copy" ? "original" : "copy"}`}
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
                        props.conflict.baseBody,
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
