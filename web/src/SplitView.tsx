import "./styles/03-collections-views.css";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  type Element as SolidElement,
} from "solid-js";
import { tagColorForValue, type TagColor, type PropValue, type TrackrNode } from "./api";
import { isNodeBodyOmitted, resolveNodeBody } from "./app/nodeBodyStore";
import { leaveCollectionEdge, useCollectionViewBindings } from "./collection/viewKeys";
import { MarkdownPreview } from "./editor/ReadingView";
import { toggleMarkdownTaskLine } from "./markdownHelpers";

export interface SplitViewProps {
  nodes: TrackrNode[];
  allNodes?: TrackrNode[];
  visibleCols: string[];
  statusField?: string;
  statusColors?: Record<string, TagColor>;
  blobBaseUrl?: string;
  addLabel?: string;
  keyboardActive?: boolean;
  resetTick?: number;
  onExitUp?: () => void;
  onExitDown?: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenWikilink?: (target: string, inNewTab?: boolean) => void;
  onHydrateNode?: (nodeId: number) => void;
  onUpdateBody?: (node: TrackrNode, body: string) => void;
  onQuickRename?: (node: TrackrNode, title: string) => void;
  onQuickCreate?: (title: string, initialProps?: Record<string, PropValue>) => Promise<void>;
  onDeleteNode?: (node: TrackrNode) => void;
  renderPropBadge?: (node: TrackrNode, col: string) => SolidElement;
  renderPropCell?: (node: TrackrNode, col: string) => SolidElement;
  highlightClassFor?: (id: number) => string;
}

export function SplitView(props: SplitViewProps) {
  const [selectedId, setSelectedId] = createSignal<number | null>(null);
  const [editingBody, setEditingBody] = createSignal(false);
  const [draftBody, setDraftBody] = createSignal("");
  const [mobileDetailOpen, setMobileDetailOpen] = createSignal(false);
  const [quickTitle, setQuickTitle] = createSignal("");
  let rootRef: HTMLDivElement | undefined;
  let editorRef: HTMLTextAreaElement | undefined;
  let draftOwnerId: number | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  const activeNode = createMemo<TrackrNode | null>(() => {
    const id = selectedId();
    if (id !== null) {
      const hit = props.nodes.find((n) => n.id === id);
      if (hit) return hit;
    }
    return props.nodes[0] ?? null;
  });

  // Lazily hydrate the active item's full body immediately on initial mount and on switch,
  // because bootstrap / collection queries omit bodies for performance.
  createEffect(
    () => {
      const cur = activeNode();
      return cur && isNodeBodyOmitted(cur) ? cur.id : null;
    },
    (nodeId) => {
      if (nodeId !== null) props.onHydrateNode?.(nodeId);
    },
  );

  function flushDraft() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (draftOwnerId === null || !props.onUpdateBody) return;
    const owner =
      props.allNodes?.find((n) => n.id === draftOwnerId) ??
      props.nodes.find((n) => n.id === draftOwnerId);
    if (owner && draftBody() !== resolveNodeBody(owner)) {
      props.onUpdateBody(owner, draftBody());
    }
  }

  function selectNode(id: number, openOnMobile = false) {
    if (activeNode()?.id !== id) {
      flushDraft();
      setEditingBody(false);
      setSelectedId(id);
    }
    if (openOnMobile) setMobileDetailOpen(true);
    queueMicrotask(() => {
      rootRef
        ?.querySelector(`.split-list-item[data-item-id="${id}"]`)
        ?.scrollIntoView({ block: "nearest" });
    });
  }

  function startBodyEdit(node: TrackrNode) {
    if (!props.onUpdateBody || isNodeBodyOmitted(node)) return;
    draftOwnerId = node.id;
    setDraftBody(resolveNodeBody(node) ?? "");
    setEditingBody(true);
    queueMicrotask(() => editorRef?.focus());
  }

  function handleDraftInput(val: string) {
    setDraftBody(val);
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => flushDraft(), 450);
  }

  function dotColorFor(n: TrackrNode): string {
    const sf = props.statusField;
    if (sf && n.props[sf] !== undefined && n.props[sf] !== "") {
      return tagColorForValue(String(n.props[sf]), props.statusColors);
    }
    if (n.props.status) return tagColorForValue(String(n.props.status), props.statusColors);
    return tagColorForValue(n.models[0] ?? "item");
  }

  function leaveCollection(dir: 1 | -1): boolean {
    return leaveCollectionEdge(dir, props.onExitUp, props.onExitDown, () => {
      flushDraft();
      setEditingBody(false);
    });
  }

  createEffect(
    () => props.resetTick ?? 0,
    (tick, prev) => {
      if (prev === undefined || tick === prev) return;
      flushDraft();
      setEditingBody(false);
    },
  );

  useCollectionViewBindings({
    getRoot: () => rootRef,
    isKeyboardActive: () => Boolean(props.keyboardActive),
    onFocusItem: (nodeId) => selectNode(nodeId, false),
    onCleanup: () => flushDraft(),
    onKeyDown: (e) => {
      const list = props.nodes;
      const low = e.key.toLowerCase();
      if (e.key === "ArrowDown" || low === "j") {
        e.preventDefault();
        e.stopPropagation();
        if (list.length === 0) {
          leaveCollection(1);
          return;
        }
        const curIdx = list.findIndex((n) => n.id === activeNode()?.id);
        if (curIdx < 0) {
          selectNode(list[0].id);
          return;
        }
        if (curIdx >= list.length - 1) {
          leaveCollection(1);
          return;
        }
        selectNode(list[curIdx + 1].id);
      } else if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        e.stopPropagation();
        if (list.length === 0) {
          leaveCollection(-1);
          return;
        }
        const curIdx = list.findIndex((n) => n.id === activeNode()?.id);
        if (curIdx < 0) {
          if (!leaveCollection(-1)) selectNode(list[list.length - 1].id);
          return;
        }
        if (curIdx === 0) {
          leaveCollection(-1);
          return;
        }
        selectNode(list[curIdx - 1].id);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight" || low === "h" || low === "l") {
        e.preventDefault();
        e.stopPropagation();
      } else if (e.key === "Enter") {
        const cur = activeNode();
        if (cur) {
          e.preventDefault();
          e.stopPropagation();
          props.onOpenNode(cur);
        }
      } else if (low === "e" && !e.shiftKey) {
        const cur = activeNode();
        if (cur && props.onUpdateBody) {
          e.preventDefault();
          e.stopPropagation();
          startBodyEdit(cur);
        }
      } else if (e.key === "Delete" && props.onDeleteNode) {
        const cur = activeNode();
        if (cur) {
          e.preventDefault();
          e.stopPropagation();
          const idx = list.findIndex((n) => n.id === cur.id);
          const next = list[idx + 1] ?? list[idx - 1] ?? null;
          props.onDeleteNode(cur);
          if (next) setSelectedId(next.id);
        }
      }
    },
  });

  async function submitQuick(ev: SubmitEvent) {
    ev.preventDefault();
    const t = quickTitle().trim();
    if (!t || !props.onQuickCreate) return;
    const input = ev.currentTarget instanceof HTMLFormElement ? ev.currentTarget.querySelector("input") : null;
    setQuickTitle("");
    await props.onQuickCreate(t);
    queueMicrotask(() => {
      if (input instanceof HTMLInputElement && input.isConnected) {
        input.focus({ preventScroll: true });
      }
    });
  }

  const listCols = () => props.visibleCols.slice(0, 2);

  return (
    <div
      ref={rootRef}
      class={mobileDetailOpen() ? "split-view mobile-detail-open" : "split-view"}
    >
      <div class="split-list-pane">
        <Show
          when={props.nodes.length > 0}
          fallback={<div class="base-empty" style="padding: 18px 12px">No pages yet.</div>}
        >
          <div class="split-list-scroll">
            <For each={props.nodes}>
              {(n) => {
                const isSel = () => activeNode()?.id === n.id;
                return (
                  <button
                    type="button"
                    data-item-id={n.id}
                    class={[
                      "split-list-item",
                      isSel() ? "row-focused active" : "",
                      props.highlightClassFor?.(n.id) ?? "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    onClick={() => selectNode(n.id, true)}
                    onDblClick={() => props.onOpenNode(n)}
                  >
                    <div class="split-list-title">
                      <span class={`status-mini-dot ndot-${dotColorFor(n)}`} />
                      <span class="split-list-title-text">{n.title || "Untitled"}</span>
                    </div>
                    <Show when={listCols().length > 0 && props.renderPropBadge}>
                      <div class="split-list-meta">
                        <For each={listCols()}>{(col) => props.renderPropBadge!(n, col)}</For>
                      </div>
                    </Show>
                  </button>
                );
              }}
            </For>
          </div>
        </Show>

        <Show when={props.onQuickCreate}>
          <form class="inline-quick-add split-quick-add" onSubmit={(e) => void submitQuick(e)}>
            <span class="muted">+</span>
            <input
              value={quickTitle()}
              onInput={(e) => setQuickTitle(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  e.currentTarget.blur();
                  const wrap = rootRef?.closest(".base-wrap");
                  if (wrap instanceof HTMLElement) wrap.focus({ preventScroll: true });
                }
              }}
              placeholder={`New ${props.addLabel || "page"}…`}
            />
          </form>
        </Show>
      </div>

      <div class="split-detail-pane">
        <Show
          when={activeNode()}
          fallback={<div class="base-empty">Select a page to read or edit here.</div>}
        >
          {(node) => (
            <div class="split-detail-inner">
              <div class="split-detail-head">
                <button
                  type="button"
                  class="ghost-tool split-mobile-back"
                  onClick={() => setMobileDetailOpen(false)}
                >
                  ← List
                </button>
                <div class="split-detail-title">{node().title || "Untitled"}</div>
                <div class="split-detail-actions">
                  <Show when={props.onUpdateBody}>
                    <button
                      type="button"
                      class={editingBody() ? "ghost-tool active" : "ghost-tool"}
                      title="Toggle inline Markdown edit (e)"
                      onClick={() => {
                        if (editingBody()) {
                          flushDraft();
                          setEditingBody(false);
                        } else {
                          startBodyEdit(node());
                        }
                      }}
                    >
                      {editingBody() ? "Done" : "Edit"}
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="ghost-tool"
                    title="Open page (Enter)"
                    onClick={() => props.onOpenNode(node())}
                  >
                    Open ›
                  </button>
                  <Show when={props.onOpenNodeNewTab}>
                    <button
                      type="button"
                      class="ghost-tool"
                      title="Open in new tab"
                      onClick={() => props.onOpenNodeNewTab?.(node())}
                    >
                      ↗
                    </button>
                  </Show>
                  <Show when={props.onDeleteNode}>
                    <button
                      type="button"
                      class="ghost-tool danger-text"
                      title="Delete page"
                      onClick={() => props.onDeleteNode?.(node())}
                    >
                      ×
                    </button>
                  </Show>
                </div>
              </div>

              <Show when={props.visibleCols.length > 0 && (props.renderPropCell || props.renderPropBadge)}>
                <div class="split-detail-props">
                  <For each={props.visibleCols}>
                    {(col) => (
                      <div class="split-prop-chip">
                        <span class="split-prop-key">{col}</span>
                        {props.renderPropCell
                          ? props.renderPropCell(node(), col)
                          : props.renderPropBadge!(node(), col)}
                      </div>
                    )}
                  </For>
                </div>
              </Show>

              <div class="split-detail-body">
                <Show
                  when={editingBody()}
                  fallback={
                    <Show
                      when={!isNodeBodyOmitted(node()) || resolveNodeBody(node()).length > 0}
                      fallback={<div class="muted" style="padding: 12px 0; font-size: 13px">Loading page…</div>}
                    >
                      <MarkdownPreview
                        value={resolveNodeBody(node())}
                        readOnly={!props.onUpdateBody}
                        allNodes={props.allNodes ?? props.nodes}
                        blobBaseUrl={props.blobBaseUrl}
                        onModeChange={() => startBodyEdit(node())}
                        onOpenWikilink={props.onOpenWikilink}
                        onJumpToHeading={() => {}}
                        onOpenLightbox={() => {}}
                        onToggleTask={(lineIdx) => {
                          if (!props.onUpdateBody) return;
                          const curBody = resolveNodeBody(node());
                          const next = toggleMarkdownTaskLine(curBody, lineIdx);
                          if (next !== curBody) props.onUpdateBody(node(), next);
                        }}
                        onToggleCalloutFold={() => {}}
                      />
                    </Show>
                  }
                >
                  <textarea
                    ref={editorRef}
                    class="input split-md-editor"
                    value={draftBody()}
                    onInput={(e) => handleDraftInput(e.currentTarget.value)}
                    onBlur={() => flushDraft()}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        flushDraft();
                        setEditingBody(false);
                        const wrap = rootRef?.closest(".base-wrap");
                        if (wrap instanceof HTMLElement) wrap.focus({ preventScroll: true });
                      }
                    }}
                    placeholder="Write Markdown notes…"
                  />
                </Show>
              </div>
            </div>
          )}
        </Show>
      </div>
    </div>
  );
}
