import "../styles/07-modals-lazy.css";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { computeBacklinks, type TrackrNode } from "../api";
import { isValidMergeTarget, type ExtractPlan } from "../editor/noteComposer";
import { IconX } from "../Icons";
import { fuzzyMatch } from "../paletteHelpers";
import { pageIcon } from "../pageView";
import { backdropCloser, scrollActiveItemIntoView, useDialogA11y } from "./backdropCloser";
import { createPointerHoverGuard } from "../pointerHoverGuard";

export type NoteComposerState =
  | { mode: "extract"; sourceNode: TrackrNode; plan: ExtractPlan; fromPeek?: boolean }
  | { mode: "merge"; sourceNode: TrackrNode; fromPeek?: boolean };

export interface NoteComposerModalProps {
  state: NoteComposerState;
  allNodes: TrackrNode[];
  onClose: () => void;
  onExtract: (opts: {
    sourceNode: TrackrNode;
    plan: ExtractPlan;
    title: string;
    asEmbed: boolean;
    openAfter: boolean;
    fromPeek?: boolean;
  }) => Promise<void>;
  onMerge: (opts: {
    sourceNode: TrackrNode;
    targetNode: TrackrNode;
    addHeading: boolean;
    rewriteLinks: boolean;
    fromPeek?: boolean;
  }) => Promise<void>;
}

export function NoteComposerModal(props: NoteComposerModalProps) {
  let dialogRef: HTMLDivElement | undefined;
  let primaryInputEl: HTMLInputElement | undefined;
  let mergeListEl: HTMLDivElement | undefined;
  const hoverGuard = createPointerHoverGuard();

  const isExtract = () => props.state.mode === "extract";
  const initialTitle = () =>
    props.state.mode === "extract" ? props.state.plan.suggestedTitle : "";

  // Extract state
  const [title, setTitle] = createSignal(initialTitle());
  const [asEmbed, setAsEmbed] = createSignal(false);
  const [openAfter, setOpenAfter] = createSignal(false);

  // Merge state
  const [query, setQuery] = createSignal("");
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  const [addHeading, setAddHeading] = createSignal(true);
  const [rewriteLinks, setRewriteLinks] = createSignal(true);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");

  useDialogA11y(() => dialogRef, {
    initialFocus: () => primaryInputEl,
    onEscape: () => {
      if (!busy()) props.onClose();
    },
  });

  const incomingBacklinkCount = createMemo(() => {
    if (isExtract()) return 0;
    return computeBacklinks(props.state.sourceNode, props.allNodes, {}).filter(
      (b) => b.via === "wikilink" && b.node.id !== props.state.sourceNode.id,
    ).length;
  });

  const mergeCandidates = createMemo(() => {
    if (isExtract()) return [];
    const srcId = props.state.sourceNode.id;
    const active = props.allNodes.filter((n) => isValidMergeTarget(n, srcId));
    const q = query().trim();
    if (!q) return active.slice(0, 40);
    const scored: { node: TrackrNode; score: number }[] = [];
    for (const n of active) {
      const m = fuzzyMatch(q, n.title || "Untitled");
      if (m) scored.push({ node: n, score: m.score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 40).map((s) => s.node);
  });

  createEffect(
    () => mergeCandidates().length,
    (len) => {
      if (selectedIdx() >= len) setSelectedIdx(Math.max(0, len - 1));
    },
  );

  async function submitExtract(e?: Event) {
    e?.preventDefault();
    if (props.state.mode !== "extract" || busy()) return;
    const clean = title().trim();
    if (!clean) {
      setError("Enter a title for the new page.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await props.onExtract({
        sourceNode: props.state.sourceNode,
        plan: props.state.plan,
        title: clean,
        asEmbed: asEmbed(),
        openAfter: openAfter(),
        fromPeek: props.state.fromPeek,
      });
      props.onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  async function submitMerge(target: TrackrNode) {
    if (props.state.mode !== "merge" || busy()) return;
    setBusy(true);
    setError("");
    try {
      await props.onMerge({
        sourceNode: props.state.sourceNode,
        targetNode: target,
        addHeading: addHeading(),
        rewriteLinks: rewriteLinks(),
        fromPeek: props.state.fromPeek,
      });
      props.onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  const backdrop = backdropCloser(props.onClose);

  return (
    <div
      class="modal-backdrop"
      onPointerDown={backdrop.onPointerDown}
      onClick={backdrop.onClick}
    >
      <div
        ref={(el) => {
          dialogRef = el;
        }}
        class="modal composer-modal"
        role="dialog"
        aria-modal="true"
        aria-label={isExtract() ? "Extract to new page" : "Merge page into another"}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            props.onClose();
          }
        }}
      >
        <Show
          when={props.state.mode === "extract" ? props.state : null}
          fallback={
            <>
              <div class="modal-head">
                <div>
                  <h3 style="margin: 0">Merge "{props.state.sourceNode.title}" into…</h3>
                  <div class="muted" style="font-size: 12px; margin-top: 2px">
                    Appends content into the chosen page and moves the old page to Trash.
                  </div>
                </div>
                <button type="button" class="icon-btn" onClick={props.onClose} aria-label="Close">
                  <IconX size={14} />
                </button>
              </div>
              <div class="modal-body" style="display: flex; flex-direction: column; gap: 10px">
                <input
                  ref={(el) => {
                    primaryInputEl = el;
                  }}
                  type="text"
                  class="input"
                  placeholder="Search target page…"
                  value={query()}
                  onInput={(e) => {
                    hoverGuard.lock();
                    setQuery(e.currentTarget.value);
                    setSelectedIdx(0);
                  }}
                  onKeyDown={(e) => {
                    const list = mergeCandidates();
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      hoverGuard.lock();
                      setSelectedIdx((i) => Math.min(list.length - 1, i + 1));
                      queueMicrotask(() => scrollActiveItemIntoView(mergeListEl, ".composer-item.active"));
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      hoverGuard.lock();
                      setSelectedIdx((i) => Math.max(0, i - 1));
                      queueMicrotask(() => scrollActiveItemIntoView(mergeListEl, ".composer-item.active"));
                    } else if (e.key === "Enter" && list[selectedIdx()]) {
                      e.preventDefault();
                      void submitMerge(list[selectedIdx()]);
                    }
                  }}
                />
                <div class="composer-options">
                  <label class="composer-check">
                    <input
                      type="checkbox"
                      checked={addHeading()}
                      onChange={(e) => setAddHeading(e.currentTarget.checked)}
                    />
                    <span>Add <code>## {props.state.sourceNode.title}</code> heading</span>
                  </label>
                  <label class="composer-check">
                    <input
                      type="checkbox"
                      checked={rewriteLinks()}
                      onChange={(e) => setRewriteLinks(e.currentTarget.checked)}
                    />
                    <span>
                      Rewrite incoming <code>[[wikilinks]]</code>
                      {incomingBacklinkCount() > 0
                        ? ` (${incomingBacklinkCount()} page${incomingBacklinkCount() === 1 ? "" : "s"})`
                        : ""}
                    </span>
                  </label>
                </div>
                <div ref={(el) => { mergeListEl = el; }} class="composer-list" role="listbox">
                  <Show
                    when={mergeCandidates().length > 0}
                    fallback={
                      <div class="muted" style="padding: 12px; font-size: 12.5px">
                        No matching pages found.
                      </div>
                    }
                  >
                    <For each={mergeCandidates()}>
                      {(n, idx) => (
                        <button
                          type="button"
                          role="option"
                          aria-selected={idx() === selectedIdx() ? "true" : "false"}
                          class={idx() === selectedIdx() ? "composer-item active" : "composer-item"}
                          disabled={busy()}
                          onMouseMove={(e) => hoverGuard.onMove(e, () => setSelectedIdx(idx()))}
                          onClick={() => void submitMerge(n)}
                        >
                          <span class="base-view-icon">{pageIcon(n)}</span>
                          <span class="composer-item-title">{n.title || "Untitled"}</span>
                          <Show when={n.models.length > 0}>
                            <span class="pill">{n.models[0]}</span>
                          </Show>
                        </button>
                      )}
                    </For>
                  </Show>
                </div>
                <Show when={error()}>
                  <div class="error-text">{error()}</div>
                </Show>
              </div>
            </>
          }
        >
          {(st) => (
            <form onSubmit={(e) => void submitExtract(e)}>
              <div class="modal-head">
                <div>
                  <h3 style="margin: 0">
                    Extract {st().plan.kind === "heading" ? "Heading Section" : "Selection"} to New Page
                  </h3>
                  <div class="muted" style="font-size: 12px; margin-top: 2px">
                    Creates a child page under "{st().sourceNode.title}" and replaces the extracted text.
                  </div>
                </div>
                <button type="button" class="icon-btn" onClick={props.onClose} aria-label="Close">
                  <IconX size={14} />
                </button>
              </div>
              <div class="modal-body" style="display: flex; flex-direction: column; gap: 12px">
                <label class="field">
                  <span class="field-label">New page title</span>
                  <input
                    ref={(el) => {
                      primaryInputEl = el;
                    }}
                    type="text"
                    class="input"
                    value={title()}
                    placeholder="New page title…"
                    onInput={(e) => setTitle(e.currentTarget.value)}
                  />
                </label>

                <div class="composer-options">
                  <div class="composer-seg" role="radiogroup" aria-label="Replacement link style">
                    <button
                      type="button"
                      class={!asEmbed() ? "ghost-pill active" : "ghost-pill"}
                      onClick={() => setAsEmbed(false)}
                    >
                      Replace with <code>[[{title().trim() || "Page"}]]</code>
                    </button>
                    <button
                      type="button"
                      class={asEmbed() ? "ghost-pill active" : "ghost-pill"}
                      onClick={() => setAsEmbed(true)}
                    >
                      Transclude <code>![[{title().trim() || "Page"}]]</code>
                    </button>
                  </div>
                  <label class="composer-check">
                    <input
                      type="checkbox"
                      checked={openAfter()}
                      onChange={(e) => setOpenAfter(e.currentTarget.checked)}
                    />
                    <span>Open the new page after extracting</span>
                  </label>
                </div>

                <Show when={st().plan.extractedBody}>
                  <div class="composer-preview">
                    <div class="muted" style="font-size: 11px; margin-bottom: 4px">
                      Content preview ({st().plan.extractedBody.split(/\r?\n/).length} lines)
                    </div>
                    <pre class="composer-preview-body">
                      {st().plan.extractedBody.slice(0, 420)}
                      {st().plan.extractedBody.length > 420 ? "…" : ""}
                    </pre>
                  </div>
                </Show>

                <Show when={error()}>
                  <div class="error-text">{error()}</div>
                </Show>
              </div>
              <div class="modal-footer">
                <button type="button" class="btn" onClick={props.onClose} disabled={busy()}>
                  Cancel
                </button>
                <button type="submit" class="btn primary" disabled={busy() || !title().trim()}>
                  {busy() ? "Extracting…" : "Extract to Page"}
                </button>
              </div>
            </form>
          )}
        </Show>
      </div>
    </div>
  );
}
