import { createMemo, createSignal, createUniqueId, For, onSettled, Show } from "solid-js";
import type { EventRecord, TrackrNode } from "../api";
import { renderUiIcon } from "../Icons";
import { backdropCloser, useDialogA11y } from "./backdropCloser";

export interface ActivityFeedModalProps {
  workspaceName: string;
  nodesById: Map<number, TrackrNode>;
  loadEvents: () => Promise<EventRecord[]>;
  onOpenNode: (node: TrackrNode) => void;
  onClose: () => void;
}

type EventCategory = "all" | "pages" | "blocks" | "sync" | "models";

function describeEvent(ev: EventRecord): { icon: string; label: string; category: EventCategory } {
  const t = ev.event_type || "";
  if (t === "node.created") return { icon: "+", label: "Created page", category: "pages" };
  if (t === "node.updated") return { icon: "pencil", label: "Edited page", category: "pages" };
  if (t === "node.deleted") return { icon: "✕", label: "Deleted page", category: "pages" };
  if (t === "node.trashed") return { icon: "⌫", label: "Moved to trash", category: "pages" };
  if (t === "node.restored") return { icon: "↺", label: "Restored page", category: "pages" };
  if (t === "node.moved") return { icon: "⇄", label: "Moved page", category: "pages" };
  if (t.startsWith("block.")) return { icon: "⊞", label: t.replace("block.", "Block "), category: "blocks" };
  if (t.startsWith("model.")) return { icon: "❖", label: t.replace("model.", "Model "), category: "models" };
  if (t.startsWith("sync.")) return { icon: "⇅", label: t.replace("sync.", "Sync "), category: "sync" };
  if (t.startsWith("workspace.")) return { icon: "settings", label: "Updated workspace settings", category: "pages" };
  return { icon: "•", label: t || "Event", category: "pages" };
}

function formatRelativeTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const diffSec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (diffSec < 45) return "just now";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 14) return `${days}d ago`;
  return iso.slice(0, 10);
}

export function ActivityFeedModal(props: ActivityFeedModalProps) {
  const [events, setEvents] = createSignal<EventRecord[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal("");
  const [filterCat, setFilterCat] = createSignal<EventCategory>("all");
  const [query, setQuery] = createSignal("");

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      const list = await props.loadEvents();
      setEvents(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  onSettled(() => {
    void refresh();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        props.onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const filtered = createMemo(() => {
    const cat = filterCat();
    const q = query().trim().toLowerCase();
    return events().filter((ev) => {
      const info = describeEvent(ev);
      if (cat !== "all" && info.category !== cat) return false;
      if (!q) return true;
      const node = ev.node_id ? props.nodesById.get(ev.node_id) : undefined;
      return (
        info.label.toLowerCase().includes(q) ||
        (ev.actor || "").toLowerCase().includes(q) ||
        (node?.title || "").toLowerCase().includes(q) ||
        ev.event_type.toLowerCase().includes(q)
      );
    });
  });

  const titleId = createUniqueId();
  let dialogRef: HTMLDivElement | undefined;
  useDialogA11y(() => dialogRef);

  return (
    <div class="modal-backdrop" {...backdropCloser(() => props.onClose())}>
      <div
        ref={dialogRef}
        class="modal activity-feed-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-header">
          <div>
            <h3 id={titleId}>Activity Feed</h3>
            <div class="muted" style="font-size: 12px; margin-top: 2px">
              Recent edits and sync events in <strong>{props.workspaceName}</strong>
            </div>
          </div>
          <div class="row" style="gap: 6px">
            <button type="button" class="btn compact" onClick={() => void refresh()} disabled={loading()}>
              {loading() ? "Loading…" : "↻ Refresh"}
            </button>
            <button type="button" class="icon-btn" onClick={props.onClose} aria-label="Close">
              ✕
            </button>
          </div>
        </div>

        <div class="activity-feed-controls">
          <div class="segmented" role="group" aria-label="Filter activity">
            {(["all", "pages", "blocks", "models", "sync"] as EventCategory[]).map((cat) => (
              <button
                type="button"
                class={filterCat() === cat ? "active" : ""}
                onClick={() => setFilterCat(cat)}
              >
                {cat === "all"
                  ? "All"
                  : cat === "pages"
                    ? "Pages"
                    : cat === "blocks"
                      ? "Blocks"
                      : cat === "models"
                        ? "Models"
                        : "Sync"}
              </button>
            ))}
          </div>
          <input
            type="search"
            class="activity-feed-search"
            placeholder="Filter by page or actor…"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
        </div>

        <div class="activity-feed-body">
          <Show when={error()}>
            <div class="error-banner">{error()}</div>
          </Show>
          <Show
            when={!loading() || events().length > 0}
            fallback={<div class="muted" style="padding: 20px; text-align: center">Loading activity…</div>}
          >
            <Show
              when={filtered().length > 0}
              fallback={
                <div class="muted" style="padding: 24px; text-align: center; font-size: 13px">
                  No matching activity events yet.
                </div>
              }
            >
              <div class="activity-feed-list">
                <For each={filtered()}>
                  {(ev) => {
                    const info = () => describeEvent(ev);
                    const targetNode = () => (ev.node_id ? props.nodesById.get(ev.node_id) ?? null : null);
                    return (
                      <div class="activity-row">
                        <span class="activity-icon" aria-hidden="true">{renderUiIcon(info().icon, 13)}</span>
                        <div class="activity-main">
                          <div class="activity-line">
                            <span class="activity-label">{info().label}</span>
                            <Show when={targetNode()}>
                              {(n) => (
                                <button
                                  type="button"
                                  class="activity-page-link"
                                  onClick={() => {
                                    props.onOpenNode(n());
                                    props.onClose();
                                  }}
                                >
                                  {n().title || "Untitled"}
                                </button>
                              )}
                            </Show>
                            <Show when={!targetNode() && ev.node_id}>
                              <span class="muted" style="font-size: 12px">#{ev.node_id}</span>
                            </Show>
                          </div>
                          <div class="activity-meta">
                            <span class="activity-actor">{ev.actor || "system"}</span>
                            <span>·</span>
                            <span title={ev.created_at}>{formatRelativeTime(ev.created_at)}</span>
                            <span>·</span>
                            <span class="muted">#{ev.seq}</span>
                          </div>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </Show>
        </div>
      </div>
    </div>
  );
}
