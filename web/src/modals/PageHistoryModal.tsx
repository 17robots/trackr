import "../styles/07-modals.css";
import "../styles/07-modals-lazy.css";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { TrackrNode } from "../api";
import { IconX } from "../Icons";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import {
  computeLineDiff,
  deletePageSnapshot,
  diffStats,
  formatRelativeTime,
  loadPageSnapshots,
  savePageSnapshot,
  type PageSnapshot,
} from "../pageHistory";

export interface PageHistoryModalProps {
  node: TrackrNode;
  currentTitle: string;
  currentBody: string;
  onRestore: (title: string, body_md: string) => void;
  onClose: () => void;
}

export function PageHistoryModal(props: PageHistoryModalProps) {
  let dialogRef: HTMLDivElement | undefined;
  useDialogA11y(() => dialogRef);
  const [snapshots, setSnapshots] = createSignal<PageSnapshot[]>(
    loadPageSnapshots(props.node.id),
  );
  const [selectedId, setSelectedId] = createSignal<string | null>(
    snapshots()[0]?.id ?? null,
  );
  const [viewMode, setViewMode] = createSignal<"diff" | "raw">("diff");

  const activeSnapshot = createMemo(() => {
    const list = snapshots();
    const id = selectedId();
    return list.find((s) => s.id === id) ?? list[0] ?? null;
  });

  // Memoize O(M*N) LCS diffs per (snapshot, currentBody) so each snapshot is diffed at most once
  // and switching active snapshots reuses the cached lines + summary stats.
  const diffCacheByBody = createMemo(() => {
    const currentBody = props.currentBody;
    const cache = new Map<
      string,
      { lines: ReturnType<typeof computeLineDiff>; stats: ReturnType<typeof diffStats> }
    >();
    return {
      get(snap: PageSnapshot) {
        const hit = cache.get(snap.id);
        if (hit) return hit;
        const entry =
          snap.body_md === currentBody
            ? { lines: [] as ReturnType<typeof computeLineDiff>, stats: { added: 0, removed: 0 } }
            : (() => {
                const lines = computeLineDiff(snap.body_md, currentBody);
                return { lines, stats: diffStats(lines) };
              })();
        cache.set(snap.id, entry);
        return entry;
      },
    };
  });

  const activeDiff = createMemo(() => {
    const snap = activeSnapshot();
    return snap ? diffCacheByBody().get(snap) : null;
  });

  const diffLines = () => activeDiff()?.lines ?? [];
  const stats = () => activeDiff()?.stats ?? { added: 0, removed: 0 };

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

  function handleSaveManualSnapshot() {
    const next = savePageSnapshot(props.node.id, props.currentTitle, props.currentBody, {
      force: true,
      label: "Manual snapshot",
    });
    setSnapshots(next);
    if (next[0]) setSelectedId(next[0].id);
  }

  function handleDelete(id: string) {
    const next = deletePageSnapshot(props.node.id, id);
    setSnapshots(next);
    if (selectedId() === id) setSelectedId(next[0]?.id ?? null);
  }

  function handleRestore(snap: PageSnapshot) {
    // Preserve current state before restoring so restore is always reversible
    savePageSnapshot(props.node.id, props.currentTitle, props.currentBody, {
      force: true,
      label: "Before restore",
    });
    props.onRestore(snap.title, snap.body_md);
    props.onClose();
  }

  return (
    <div class="modal-backdrop" {...backdropCloser(props.onClose)}>
      <div
        ref={dialogRef}
        class="modal history-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Page History for ${props.currentTitle}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-head">
          <div>
            <h3>Page History · {props.currentTitle}</h3>
            <div class="muted" style="font-size: 12px">
              Local snapshots stored in your browser (last 20 edits per page)
            </div>
          </div>
          <div class="row" style="gap: 6px">
            <button
              type="button"
              class="btn compact"
              onClick={handleSaveManualSnapshot}
            >
              + Save snapshot
            </button>
            <button type="button" class="icon-btn" title="Close (Esc)" onClick={props.onClose}><IconX size={14} /></button>
          </div>
        </div>

        <Show
          when={snapshots().length > 0}
          fallback={
            <div class="empty-state">
              <div>No snapshots saved for this page yet.</div>
              <div class="muted" style="font-size: 12px">
                Snapshots are saved automatically when you edit, or click "+ Save snapshot" above.
              </div>
            </div>
          }
        >
          <div class="history-split">
            <div class="history-list">
              <For each={snapshots()}>
                {(snap) => {
                  const isActive = () => activeSnapshot()?.id === snap.id;
                  const delta = createMemo(() => diffCacheByBody().get(snap).stats);
                  const lineCount = snap.body_md.split(/\r?\n/).length;
                  return (
                    <div
                      class={isActive() ? "history-item active" : "history-item"}
                      onClick={() => setSelectedId(snap.id)}
                    >
                      <div class="history-item-top">
                        <span class="history-item-time">{formatRelativeTime(snap.ts)}</span>
                        <button
                          type="button"
                          class="icon-btn danger-hover"
                          style="width: 20px; height: 20px; font-size: 12px"
                          title="Delete snapshot"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDelete(snap.id);
                          }}
                        ><IconX size={14} /></button>
                      </div>
                      <Show when={snap.label}>
                        <div class="subtle-tag" style="align-self: flex-start">
                          {snap.label}
                        </div>
                      </Show>
                      <div class="history-item-meta">
                        <span>{lineCount} lines</span>
                        <Show when={delta().added > 0 || delta().removed > 0} fallback={<span>identical</span>}>
                          <span class="history-delta-add">+{delta().added}</span>
                          <span class="history-delta-del">-{delta().removed}</span>
                        </Show>
                      </div>
                    </div>
                  );
                }}
              </For>
            </div>

            <div class="history-preview">
              <Show when={activeSnapshot()}>
                {(snap) => (
                  <>
                    <div class="history-preview-head">
                      <div class="row" style="gap: 8px">
                        <div class="segmented">
                          <button
                            type="button"
                            class={viewMode() === "diff" ? "active" : ""}
                            onClick={() => setViewMode("diff")}
                          >
                            Diff vs current
                          </button>
                          <button
                            type="button"
                            class={viewMode() === "raw" ? "active" : ""}
                            onClick={() => setViewMode("raw")}
                          >
                            Snapshot text
                          </button>
                        </div>
                        <Show when={viewMode() === "diff"}>
                          <span class="muted" style="font-size: 11.5px">
                            <span class="history-delta-add">+{stats().added}</span>{" "}
                            <span class="history-delta-del">-{stats().removed}</span>
                          </span>
                        </Show>
                      </div>
                      <button
                        type="button"
                        class="btn primary compact"
                        onClick={() => handleRestore(snap())}
                      >
                        Restore this version
                      </button>
                    </div>

                    <div class="history-diff-body">
                      <Show
                        when={viewMode() === "diff"}
                        fallback={<pre class="history-raw-pre">{snap().body_md || "(empty)"}</pre>}
                      >
                        <Show
                          when={stats().added > 0 || stats().removed > 0}
                          fallback={
                            <div class="muted" style="padding: 16px; text-align: center">
                              This snapshot matches your current document.
                            </div>
                          }
                        >
                          <For each={diffLines()}>
                            {(line) => (
                              <div class={`history-diff-line is-${line.kind}`}>
                                <span class="history-diff-gutter">
                                  {line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}
                                </span>
                                <span class="history-diff-text">{line.text || " "}</span>
                              </div>
                            )}
                          </For>
                        </Show>
                      </Show>
                    </div>
                  </>
                )}
              </Show>
            </div>
          </div>
        </Show>
      </div>
    </div>
  );
}
