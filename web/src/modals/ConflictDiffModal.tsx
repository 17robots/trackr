import "../styles/07-modals.css";
import "../styles/07-modals-lazy.css";
import { createMemo, createSignal, For, Show } from "solid-js";
import type { TrackrNode } from "../api";
import { IconX } from "../Icons";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import {
  computeConflictHunks,
  computeLineDiff,
  computeNodeFieldDiffs,
  computeSideBySideDiff,
  defaultHunkChoice,
  mergeConflictBodies,
  resolveConflictFields,
  resolveConflictHunks,
  type ConflictInfo,
  type FieldChoice,
  type HunkChoice,
} from "../conflicts";

export interface ConflictResolvedPayload {
  body_md: string;
  title?: string;
  propsPatch: Record<string, unknown>;
}

export interface ConflictDiffModalProps {
  conflict: ConflictInfo;
  onKeepOriginal: (original: TrackrNode, copy: TrackrNode) => void;
  onUseCopy: (original: TrackrNode, copy: TrackrNode) => void;
  onMergeBoth: (original: TrackrNode, copy: TrackrNode, mergedBody: string) => void;
  /** Optional rich callback carrying resolved title/props alongside clean resolved body_md. */
  onApplyResolved?: (
    original: TrackrNode,
    copy: TrackrNode,
    resolved: ConflictResolvedPayload,
  ) => void;
  onOpenOther: (target: TrackrNode) => void;
  onClose: () => void;
  askConfirm?: (opts: {
    title: string;
    message: string;
    confirmLabel?: string;
    danger?: boolean;
  }) => Promise<boolean>;
}

export function ConflictDiffModal(props: ConflictDiffModalProps) {
  const [onlyChanges, setOnlyChanges] = createSignal(false);
  const [viewMode, setViewMode] = createSignal<"resolve" | "unified" | "split" | "preview">("resolve");
  const [hunkChoices, setHunkChoices] = createSignal<Record<number, HunkChoice>>({});
  const [fieldChoices, setFieldChoices] = createSignal<Record<string, FieldChoice>>({});
  let dialogRef: HTMLDivElement | undefined;
  const isDirty = () =>
    Object.keys(hunkChoices()).length > 0 || Object.keys(fieldChoices()).length > 0;
  let closingPrompt = false;
  async function requestClose() {
    if (closingPrompt) return;
    if (isDirty() && props.askConfirm) {
      closingPrompt = true;
      try {
        const ok = await props.askConfirm({
          title: "Discard conflict resolution?",
          message: "You have unsaved merge selections in this conflict. Discard them and close?",
          confirmLabel: "Discard",
          danger: true,
        });
        if (!ok) return;
      } finally {
        closingPrompt = false;
      }
    }
    props.onClose();
  }
  useDialogA11y(() => dialogRef, { onEscape: () => void requestClose() });
  const original = () => props.conflict.original;
  const copy = () => props.conflict.copy;
  const isOfflineConflict = () =>
    Boolean(props.conflict.isOffline) || (original() !== null && original()!.id === copy().id);

  const serverLabel = () => (isOfflineConflict() ? "Server" : "Original");
  const localLabel = () => (isOfflineConflict() ? "Local" : props.conflict.source);

  const fieldDiffs = createMemo(() => computeNodeFieldDiffs(original(), copy()));
  const diff = createMemo(() =>
    computeLineDiff(original()?.body_md ?? "", copy().body_md ?? ""),
  );
  const hunks = createMemo(() =>
    computeConflictHunks(
      original()?.body_md ?? "",
      copy().body_md ?? "",
      props.conflict.baseBody,
    ),
  );
  const conflictHunks = createMemo(() => hunks().filter((h) => h.kind === "conflict"));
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

  const resolvedBody = createMemo(() =>
    resolveConflictHunks(hunks(), hunkChoices(), {
      originalLabel: serverLabel(),
      copyLabel: localLabel(),
    }),
  );

  const resolvedFields = createMemo(() =>
    resolveConflictFields(original(), copy(), fieldDiffs(), fieldChoices()),
  );

  function choiceForHunk(hunkId: number): HunkChoice {
    const explicit = hunkChoices()[hunkId];
    if (explicit) return explicit;
    const h = hunks().find((x) => x.id === hunkId);
    return h ? defaultHunkChoice(h) : "both";
  }

  function setHunkChoice(hunkId: number, choice: HunkChoice) {
    setHunkChoices((prev) => ({ ...prev, [hunkId]: choice }));
  }

  function setAllHunksChoice(choice: HunkChoice) {
    const next: Record<number, HunkChoice> = {};
    for (const h of conflictHunks()) next[h.id] = choice;
    setHunkChoices(next);
  }

  function setFieldChoice(key: string, choice: FieldChoice) {
    setFieldChoices((prev) => ({ ...prev, [key]: choice }));
  }

  function applyCleanMerge(orig: TrackrNode) {
    const body = resolvedBody();
    const fields = resolvedFields();
    if (props.onApplyResolved) {
      props.onApplyResolved(orig, copy(), {
        body_md: body,
        title: fields.title,
        propsPatch: fields.propsPatch,
      });
    } else {
      props.onMergeBoth(orig, copy(), body);
    }
    props.onClose();
  }

  return (
    <div class="modal-backdrop" {...backdropCloser(() => void requestClose())}>
      <div
        ref={dialogRef}
        class="modal conflict-diff-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Resolve sync conflict"
        style={viewMode() === "split" || viewMode() === "resolve" ? "width: min(980px, 96vw)" : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-head">
          <div>
            <h3>Resolve sync conflict</h3>
            <div class="muted" style="font-size: 12px; margin-top: 2px">
              Comparing <strong>{original()?.title ?? "Original"}</strong> against{" "}
              {isOfflineConflict() ? "unsynced edit from" : "conflicted copy from"}{" "}
              <strong>{props.conflict.source}</strong>
            </div>
          </div>
          <button type="button" class="icon-btn" onClick={() => void requestClose()} aria-label="Close">
            <IconX size={14} />
          </button>
        </div>

        <div class="conflict-diff-toolbar">
          <div class="conflict-diff-stats">
            <Show when={fieldDiffs().length > 0}>
              <span style="font-weight: 600; color: var(--accent)">
                {fieldDiffs().length} field{fieldDiffs().length === 1 ? "" : "s"} changed
              </span>
            </Show>
            <Show when={conflictHunks().length > 0}>
              <span class="muted">
                {conflictHunks().length} conflict{conflictHunks().length === 1 ? "" : "s"}
              </span>
            </Show>
            <span class="conflict-stat-add">+{diff().added} added</span>
            <span class="conflict-stat-del">−{diff().removed} removed</span>
            <span class="muted">{diff().same} unchanged</span>
          </div>
          <div class="row" style="gap: 10px">
            <div class="segmented" role="group" aria-label="Diff view mode">
              <button
                type="button"
                class={viewMode() === "resolve" ? "active" : ""}
                aria-pressed={viewMode() === "resolve" ? "true" : "false"}
                onClick={() => setViewMode("resolve")}
              >
                Resolve
              </button>
              <button
                type="button"
                class={viewMode() === "preview" ? "active" : ""}
                aria-pressed={viewMode() === "preview" ? "true" : "false"}
                onClick={() => setViewMode("preview")}
              >
                Preview
              </button>
              <button
                type="button"
                class={viewMode() === "unified" ? "active" : ""}
                aria-pressed={viewMode() === "unified" ? "true" : "false"}
                onClick={() => setViewMode("unified")}
              >
                Unified
              </button>
              <button
                type="button"
                class={viewMode() === "split" ? "active" : ""}
                aria-pressed={viewMode() === "split" ? "true" : "false"}
                onClick={() => setViewMode("split")}
              >
                Side-by-Side
              </button>
            </div>
            <Show when={viewMode() === "unified" || viewMode() === "split"}>
              <label class="conflict-diff-toggle">
                <input
                  type="checkbox"
                  checked={onlyChanges()}
                  onChange={(e) => setOnlyChanges(e.currentTarget.checked)}
                />
                <span>Changes only</span>
              </label>
            </Show>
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
              <div style="display: flex; flex-direction: column; gap: 6px; font-size: 12px">
                <For each={fieldDiffs()}>
                  {(fd) => {
                    const picked = () => fieldChoices()[fd.key] ?? "original";
                    return (
                      <div class="conflict-field-row">
                        <span style="font-weight: 600; color: var(--text-soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                          {fd.label}
                        </span>
                        <span
                          title={`${serverLabel()}: ${fd.left}`}
                          class={picked() === "original" ? "conflict-field-val is-del is-picked" : "conflict-field-val is-del is-dim"}
                        >
                          − {fd.left}
                        </span>
                        <span
                          title={`${localLabel()}: ${fd.right}`}
                          class={picked() === "copy" ? "conflict-field-val is-add is-picked" : "conflict-field-val is-add is-dim"}
                        >
                          + {fd.right}
                        </span>
                        <div class="segmented conflict-mini-seg" role="group" aria-label={`Choose ${fd.label}`}>
                          <button
                            type="button"
                            class={picked() === "original" ? "active" : ""}
                            onClick={() => setFieldChoice(fd.key, "original")}
                          >
                            Keep {serverLabel()}
                          </button>
                          <button
                            type="button"
                            class={picked() === "copy" ? "active" : ""}
                            onClick={() => setFieldChoice(fd.key, "copy")}
                          >
                            Use {localLabel()}
                          </button>
                        </div>
                      </div>
                    );
                  }}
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
            <Show when={viewMode() === "resolve"}>
              <div class="conflict-resolve-shell">
                <div class="conflict-resolve-hunks">
                  <Show when={conflictHunks().length > 1}>
                    <div class="conflict-bulk-hunks-bar">
                      <span class="muted">Set all {conflictHunks().length} sections:</span>
                      <button
                        type="button"
                        class="btn compact"
                        onClick={() => setAllHunksChoice("original")}
                      >
                        All {serverLabel()}
                      </button>
                      <button
                        type="button"
                        class="btn compact"
                        onClick={() => setAllHunksChoice("copy")}
                      >
                        All {localLabel()}
                      </button>
                      <button
                        type="button"
                        class="btn compact"
                        onClick={() => setAllHunksChoice("both")}
                      >
                        Keep Both
                      </button>
                    </div>
                  </Show>
                  <For each={hunks()}>
                    {(hunk) => (
                      <Show
                        when={hunk.kind === "conflict"}
                        fallback={
                          <div class="conflict-hunk-context">
                            <For each={hunk.lines.slice(0, 3)}>
                              {(line) => <div class="conflict-hunk-context-line">{line || "\u00a0"}</div>}
                            </For>
                            <Show when={hunk.lines.length > 6}>
                              <div class="conflict-hunk-collapsed">
                                ··· {hunk.lines.length - 6} unchanged lines ···
                              </div>
                            </Show>
                            <Show when={hunk.lines.length > 3}>
                              <For each={hunk.lines.slice(Math.max(3, hunk.lines.length - 3))}>
                                {(line) => <div class="conflict-hunk-context-line">{line || "\u00a0"}</div>}
                              </For>
                            </Show>
                          </div>
                        }
                      >
                        {(() => {
                          const picked = () => choiceForHunk(hunk.id);
                          const conflictOrdinal = () =>
                            conflictHunks().findIndex((x) => x.id === hunk.id) + 1;
                          return (
                            <div class="conflict-hunk-card">
                              <div class="conflict-hunk-head">
                                <span class="conflict-hunk-title">
                                  Change #{conflictOrdinal()}
                                  <Show when={hunk.leftStartLine !== undefined}>
                                    <span class="muted"> · line {hunk.leftStartLine}</span>
                                  </Show>
                                </span>
                                <div class="segmented conflict-mini-seg" role="group" aria-label={`Resolve change ${conflictOrdinal()}`}>
                                  <button
                                    type="button"
                                    class={picked() === "original" ? "active" : ""}
                                    onClick={() => setHunkChoice(hunk.id, "original")}
                                  >
                                    Keep {serverLabel()}
                                  </button>
                                  <button
                                    type="button"
                                    class={picked() === "copy" ? "active" : ""}
                                    onClick={() => setHunkChoice(hunk.id, "copy")}
                                  >
                                    Use {localLabel()}
                                  </button>
                                  <button
                                    type="button"
                                    class={picked() === "both" ? "active" : ""}
                                    onClick={() => setHunkChoice(hunk.id, "both")}
                                  >
                                    Keep Both
                                  </button>
                                </div>
                              </div>
                              <div class="conflict-hunk-sides">
                                <div
                                  class={
                                    picked() === "original" || picked() === "both"
                                      ? "conflict-hunk-side is-server is-selected"
                                      : "conflict-hunk-side is-server is-dim"
                                  }
                                >
                                  <div class="conflict-hunk-side-label">{serverLabel()}</div>
                                  <Show
                                    when={hunk.originalLines.length > 0}
                                    fallback={<div class="muted" style="font-style: italic">(removed / empty)</div>}
                                  >
                                    <For each={hunk.originalLines}>
                                      {(line) => <div class="conflict-hunk-code">{line || "\u00a0"}</div>}
                                    </For>
                                  </Show>
                                </div>
                                <div
                                  class={
                                    picked() === "copy" || picked() === "both"
                                      ? "conflict-hunk-side is-local is-selected"
                                      : "conflict-hunk-side is-local is-dim"
                                  }
                                >
                                  <div class="conflict-hunk-side-label">{localLabel()}</div>
                                  <Show
                                    when={hunk.copyLines.length > 0}
                                    fallback={<div class="muted" style="font-style: italic">(removed / empty)</div>}
                                  >
                                    <For each={hunk.copyLines}>
                                      {(line) => <div class="conflict-hunk-code">{line || "\u00a0"}</div>}
                                    </For>
                                  </Show>
                                </div>
                              </div>
                            </div>
                          );
                        })()}
                      </Show>
                    )}
                  </For>
                </div>
                <div class="conflict-live-preview">
                  <div class="conflict-live-preview-head">
                    <span>Merged Preview (clean Markdown)</span>
                  </div>
                  <pre class="conflict-live-preview-body">{resolvedBody() || "(empty)"}</pre>
                </div>
              </div>
            </Show>

            <Show when={viewMode() === "preview"}>
              <div class="conflict-live-preview is-full">
                <div class="conflict-live-preview-head">
                  <span>Resolved Markdown Preview</span>
                </div>
                <pre class="conflict-live-preview-body">{resolvedBody() || "(empty)"}</pre>
              </div>
            </Show>

            <Show when={viewMode() === "unified"}>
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

            <Show when={viewMode() === "split"}>
              <div class="conflict-diff-split" style="font-family: var(--font-mono); font-size: 12.5px; line-height: 1.5">
                <div
                  style="display: grid; grid-template-columns: 1fr 1fr; border-bottom: 1px solid var(--border); font-family: var(--font-sans, inherit); font-size: 11px; font-weight: 600; color: var(--muted); background: var(--subtle-bg)"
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
                    <div style="display: grid; grid-template-columns: 1fr 1fr; border-bottom: 1px solid var(--row-sep)">
                      <div
                        style={`display: grid; grid-template-columns: 34px minmax(0, 1fr); padding: 1px 10px 1px 4px; border-right: 1px solid var(--border); white-space: pre-wrap; word-break: break-word; ${
                          row.leftKind === "del"
                            ? "background: var(--n-red-bg)"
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
                            ? "background: var(--n-green-bg)"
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
              <button type="button" class="btn primary" onClick={() => void requestClose()}>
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
                  <Show when={conflictHunks().length > 0}>
                    <button
                      type="button"
                      class="popover-ghost"
                      title="Fallback: save raw <<<<<<< / ======= / >>>>>>> conflict markers into Markdown"
                      onClick={() => {
                        const withMarkers = mergeConflictBodies(
                          orig().body_md,
                          copy().body_md,
                          props.conflict.source,
                          props.conflict.baseBody,
                        );
                        props.onMergeBoth(orig(), copy(), withMarkers);
                        props.onClose();
                      }}
                    >
                      Insert conflict markers
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="btn"
                    onClick={() => {
                      props.onKeepOriginal(orig(), copy());
                      props.onClose();
                    }}
                  >
                    Keep {serverLabel()}
                  </button>
                  <button
                    type="button"
                    class="btn"
                    onClick={() => {
                      props.onUseCopy(orig(), copy());
                      props.onClose();
                    }}
                  >
                    Use {isOfflineConflict() ? "Local" : `copy from ${props.conflict.source}`}
                  </button>
                  <button
                    type="button"
                    class="btn primary"
                    onClick={() => applyCleanMerge(orig())}
                  >
                    Apply resolved merge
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
