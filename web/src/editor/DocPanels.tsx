import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type { BacklinkEntry, IncomingRelationGroup, TrackrNode } from "../api";
import { canEdit, currentUser } from "../app/access";
import type { extractDocumentHeadings } from "../markdownHelpers";
import {
  addPageComment,
  addPageCommentReply,
  deletePageComment,
  formatCommentTime,
  OPEN_INLINE_COMMENT_EVENT,
  PAGE_COMMENTS_PROP_KEY,
  parsePageComments,
  serializePageComments,
  toggleResolvePageComment,
  type OpenInlineCommentDetail,
  type PageComment,
} from "../pageComments";
import { pageIcon } from "../pageView";
import {
  computeMarkdownStats,
  extractOutgoingLinks,
  findUnlinkedMentions,
  hasOutgoingWikilinkTargets,
  linkUnlinkedMentionInBody,
} from "../vaultGraph";

/** Collapsible table of contents; shown when the document has 2+ headings. */
export function DocOutline(props: {
  compact?: boolean;
  headings: ReturnType<typeof extractDocumentHeadings>;
  onJump: (text: string, lineIdx: number) => void;
}) {
  const [outlineOpen, setOutlineOpen] = createSignal(false);
  return (
    <Show when={!props.compact && props.headings.length >= 2}>
      <div class="md-outline-bar">
        <button
          type="button"
          class={outlineOpen() ? "md-outline-toggle active" : "md-outline-toggle"}
          onClick={() => setOutlineOpen(!outlineOpen())}
        >
          <span>{outlineOpen() ? "▾" : "▸"}</span>
          <span>Outline</span>
          <span class="muted">({props.headings.length})</span>
        </button>
        <Show when={outlineOpen()}>
          <div class="md-outline-list">
            <For each={props.headings}>
              {(h) => (
                <button
                  type="button"
                  class={`md-outline-item md-outline-h${h.level}`}
                  onClick={() => props.onJump(h.text, h.lineIdx)}
                >
                  {h.text}
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  );
}

/** Structured Reverse / Two-Way Relations panel with attach, create, and unlink actions. */
export function ReverseRelationsPanel(props: {
  expanded?: boolean;
  groups?: IncomingRelationGroup[];
  onOpenNode?: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onLinkItem?: (group: IncomingRelationGroup, item: TrackrNode) => void;
  onUnlinkItem?: (group: IncomingRelationGroup, item: TrackrNode) => void;
  onCreateLinkedItem?: (group: IncomingRelationGroup, title: string) => Promise<void> | void;
}) {
  const [open, setOpen] = createSignal(false);
  const [attachingKey, setAttachingKey] = createSignal<string | null>(null);
  const [attachQuery, setAttachQuery] = createSignal("");
  const [creatingKey, setCreatingKey] = createSignal<string | null>(null);
  const [createDraft, setCreateDraft] = createSignal("");
  const [groupFilter, setGroupFilter] = createSignal<Record<string, string>>({});
  const [groupLimit, setGroupLimit] = createSignal<Record<string, number>>({});
  const INITIAL_REL_LIMIT = 24;
  const REL_PAGE_STEP = 48;

  const totalCount = createMemo(() =>
    (props.groups ?? []).reduce((sum, g) => sum + g.items.length, 0),
  );

  function openItem(node: TrackrNode, e: MouseEvent) {
    if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
      e.preventDefault();
      props.onOpenNodeNewTab(node);
    } else {
      props.onOpenNode?.(node);
    }
  }

  async function submitCreate(ev: SubmitEvent, grp: IncomingRelationGroup) {
    ev.preventDefault();
    const title = createDraft().trim();
    if (!title || !props.onCreateLinkedItem) return;
    setCreateDraft("");
    setCreatingKey(null);
    await props.onCreateLinkedItem(grp, title);
  }

  return (
    <Show when={props.expanded && (props.groups?.length ?? 0) > 0}>
      <div class="backlinks-panel reverse-relations-panel">
        <button
          type="button"
          class="backlinks-toggle"
          onClick={() => setOpen(!open())}
        >
          <span>{open() ? "▾" : "▸"}</span>
          <span>Linked Relations ({totalCount()})</span>
        </button>
        <Show when={open()}>
          <div class="reverse-rel-groups">
            <For each={props.groups ?? []}>
              {(grp) => {
                const filteredCandidates = createMemo(() => {
                  if (attachingKey() !== grp.key) return [];
                  const q = attachQuery().trim().toLowerCase();
                  const list = grp.candidates;
                  return q
                    ? list.filter((c) => (c.title || "").toLowerCase().includes(q)).slice(0, 12)
                    : list.slice(0, 12);
                });
                return (
                  <div class="reverse-rel-group">
                    <div class="reverse-rel-group-head">
                      <div class="reverse-rel-group-title">
                        <span class="base-view-icon">⇄</span>
                        <strong>{grp.sourceLabel}</strong>
                        <span class="muted">via {grp.fieldName}</span>
                        <span class="reverse-rel-count">{grp.items.length}</span>
                      </div>
                      <Show when={canEdit()}>
                        <div class="reverse-rel-actions">
                          <Show when={props.onLinkItem && grp.candidates.length > 0}>
                            <button
                              type="button"
                              class={attachingKey() === grp.key ? "ghost-pill active" : "ghost-pill"}
                              title={`Attach an existing ${grp.sourceLabel} item`}
                              onClick={() => {
                                setCreatingKey(null);
                                if (attachingKey() === grp.key) {
                                  setAttachingKey(null);
                                  setAttachQuery("");
                                } else {
                                  setAttachingKey(grp.key);
                                  setAttachQuery("");
                                }
                              }}
                            >
                              + Link
                            </button>
                          </Show>
                          <Show when={props.onCreateLinkedItem}>
                            <button
                              type="button"
                              class={creatingKey() === grp.key ? "ghost-pill active" : "ghost-pill"}
                              title={`Create a new ${grp.sourceLabel} item linked here`}
                              onClick={() => {
                                setAttachingKey(null);
                                if (creatingKey() === grp.key) {
                                  setCreatingKey(null);
                                  setCreateDraft("");
                                } else {
                                  setCreatingKey(grp.key);
                                  setCreateDraft("");
                                }
                              }}
                            >
                              + New
                            </button>
                          </Show>
                        </div>
                      </Show>
                    </div>

                    <Show when={attachingKey() === grp.key}>
                      <div class="reverse-rel-picker">
                        <input
                          type="search"
                          class="input compact"
                          value={attachQuery()}
                          onInput={(e) => setAttachQuery(e.currentTarget.value)}
                          placeholder={`Link existing ${grp.sourceLabel}…`}
                          autofocus
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.preventDefault();
                              setAttachingKey(null);
                              setAttachQuery("");
                            }
                          }}
                        />
                        <div class="reverse-rel-picker-list">
                          <Show
                            when={filteredCandidates().length > 0}
                            fallback={
                              <div class="muted" style="font-size: 11.5px; padding: 4px 6px">
                                No matching unlinked items
                              </div>
                            }
                          >
                            <For each={filteredCandidates()}>
                              {(cand) => (
                                <button
                                  type="button"
                                  class="reverse-rel-picker-item"
                                  onClick={() => {
                                    props.onLinkItem?.(grp, cand);
                                    setAttachQuery("");
                                    setAttachingKey(null);
                                  }}
                                >
                                  <span class="base-view-icon">{pageIcon(cand)}</span>
                                  <span>{cand.title || "Untitled"}</span>
                                </button>
                              )}
                            </For>
                          </Show>
                        </div>
                      </div>
                    </Show>

                    <Show when={creatingKey() === grp.key}>
                      <form
                        class="reverse-rel-create"
                        onSubmit={(e) => void submitCreate(e, grp)}
                      >
                        <input
                          type="text"
                          class="input compact"
                          value={createDraft()}
                          onInput={(e) => setCreateDraft(e.currentTarget.value)}
                          placeholder={`New ${grp.sourceLabel} title…`}
                          autofocus
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.preventDefault();
                              setCreatingKey(null);
                              setCreateDraft("");
                            }
                          }}
                        />
                        <button
                          type="submit"
                          class="btn compact primary"
                          disabled={!createDraft().trim()}
                        >
                          Add
                        </button>
                      </form>
                    </Show>

                    <Show
                      when={grp.items.length > 0}
                      fallback={
                        <div class="muted" style="font-size: 11.5px; padding: 2px 0">
                          No linked {grp.sourceLabel.toLowerCase()} yet.
                        </div>
                      }
                    >
                      {(() => {
                        const q = () => (groupFilter()[grp.key] ?? "").trim().toLowerCase();
                        const filtered = createMemo(() => {
                          const term = q();
                          return term
                            ? grp.items.filter((it) => (it.title || "").toLowerCase().includes(term))
                            : grp.items;
                        });
                        const limit = () => groupLimit()[grp.key] ?? INITIAL_REL_LIMIT;
                        const visible = createMemo(() => filtered().slice(0, limit()));
                        const remaining = () => Math.max(0, filtered().length - visible().length);
                        return (
                          <>
                            <Show when={grp.items.length > 16}>
                              <input
                                type="search"
                                class="input compact"
                                style="margin-bottom: 6px; max-width: 260px"
                                placeholder={`Filter ${grp.items.length} ${grp.sourceLabel.toLowerCase()}…`}
                                value={groupFilter()[grp.key] ?? ""}
                                onInput={(e) =>
                                  setGroupFilter((prev) => ({ ...prev, [grp.key]: e.currentTarget.value }))
                                }
                              />
                            </Show>
                            <div class="backlinks-list">
                              <For each={visible()}>
                                {(item) => {
                                  const statusVal = () => {
                                    const s = item.props.Status ?? item.props.status;
                                    return s !== undefined && s !== null && String(s).trim()
                                      ? String(s).trim()
                                      : "";
                                  };
                                  return (
                                    <span class="reverse-rel-chip-wrap">
                                      <button
                                        type="button"
                                        class="backlink-chip"
                                        data-preview-node-id={item.id}
                                        title="Click to open · Ctrl/⌘-click for new tab"
                                        onClick={(e) => openItem(item, e)}
                                        onAuxClick={(e) => {
                                          if (e.button === 1 && props.onOpenNodeNewTab) {
                                            e.preventDefault();
                                            props.onOpenNodeNewTab(item);
                                          }
                                        }}
                                      >
                                        <span class="base-view-icon">{pageIcon(item)}</span>
                                        <span>{item.title || "Untitled"}</span>
                                        <Show when={statusVal()}>
                                          <span class="muted" style="font-size: 10.5px">
                                            · {statusVal()}
                                          </span>
                                        </Show>
                                      </button>
                                      <Show when={canEdit() && props.onUnlinkItem}>
                                        <button
                                          type="button"
                                          class="reverse-rel-unlink"
                                          title={`Unlink ${item.title || "item"} from ${grp.fieldName}`}
                                          aria-label={`Unlink ${item.title || "item"}`}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            props.onUnlinkItem?.(grp, item);
                                          }}
                                        >
                                          ×
                                        </button>
                                      </Show>
                                    </span>
                                  );
                                }}
                              </For>
                            </div>
                            <Show when={remaining() > 0}>
                              <button
                                type="button"
                                class="ghost-pill"
                                style="margin-top: 6px"
                                onClick={() =>
                                  setGroupLimit((prev) => ({
                                    ...prev,
                                    [grp.key]: (prev[grp.key] ?? INITIAL_REL_LIMIT) + REL_PAGE_STEP,
                                  }))
                                }
                              >
                                Show {Math.min(REL_PAGE_STEP, remaining())} more ({remaining()} remaining)
                              </button>
                            </Show>
                          </>
                        );
                      })()}
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  );
}

/** Lightweight page discussion / comment thread stored in `_comments_json`. */
export function PageCommentsPanel(props: {
  expanded?: boolean;
  currentNode?: TrackrNode;
  onSaveComments?: (node: TrackrNode, nextJson: string) => void;
}) {
  const comments = createMemo(() =>
    props.expanded && props.currentNode
      ? parsePageComments(props.currentNode.props[PAGE_COMMENTS_PROP_KEY])
      : [],
  );
  const openComments = createMemo(() => comments().filter((c) => !c.resolved));
  const resolvedComments = createMemo(() => comments().filter((c) => c.resolved));

  const [panelOpen, setPanelOpen] = createSignal(false);
  const [userToggled, setUserToggled] = createSignal(false);
  const [showResolved, setShowResolved] = createSignal(false);
  const [draft, setDraft] = createSignal("");
  const [replyingToId, setReplyingToId] = createSignal<string | null>(null);
  const [replyDraft, setReplyDraft] = createSignal("");
  const [focusedCommentId, setFocusedCommentId] = createSignal<string | null>(null);

  createEffect(
    () => props.currentNode?.id,
    (nodeId) => {
      if (!nodeId) return;
      const onOpenInline = (ev: Event) => {
        const detail = (ev as CustomEvent<OpenInlineCommentDetail>).detail;
        if (!detail || detail.nodeId !== nodeId) return;
        setUserToggled(true);
        setPanelOpen(true);
        if (detail.commentId) {
          setFocusedCommentId(detail.commentId);
          window.setTimeout(() => {
            setFocusedCommentId((cur) => (cur === detail.commentId ? null : cur));
          }, 2800);
        }
      };
      window.addEventListener(OPEN_INLINE_COMMENT_EVENT, onOpenInline);
      return () => window.removeEventListener(OPEN_INLINE_COMMENT_EVENT, onOpenInline);
    },
  );

  const isExpanded = () => (userToggled() ? panelOpen() : openComments().length > 0);
  const visibleComments = () => (showResolved() ? comments() : openComments());

  function commit(next: PageComment[]) {
    if (!props.currentNode || !props.onSaveComments) return;
    props.onSaveComments(props.currentNode, serializePageComments(next));
  }

  function submitComment(ev?: Event) {
    ev?.preventDefault();
    if (!canEdit() || !props.currentNode || !props.onSaveComments) return;
    const text = draft().trim();
    if (!text) return;
    const author = currentUser()?.username || "You";
    commit(addPageComment(comments(), author, text));
    setDraft("");
    setUserToggled(true);
    setPanelOpen(true);
  }

  function submitReply(parentId: string, ev?: Event) {
    ev?.preventDefault();
    if (!canEdit() || !props.currentNode || !props.onSaveComments) return;
    const text = replyDraft().trim();
    if (!text) return;
    const author = currentUser()?.username || "You";
    commit(addPageCommentReply(comments(), parentId, author, text));
    setReplyDraft("");
    setReplyingToId(null);
  }

  return (
    <Show when={props.expanded && props.currentNode && (comments().length > 0 || (canEdit() && props.onSaveComments))}>
      <div class="backlinks-panel page-comments-panel">
        <div class="row" style="align-items: center; justify-content: space-between; gap: 8px">
          <button
            type="button"
            class="backlinks-toggle"
            onClick={() => {
              const next = !isExpanded();
              setUserToggled(true);
              setPanelOpen(next);
            }}
          >
            <span>{isExpanded() ? "▾" : "▸"}</span>
            <span>
              Discussion{openComments().length > 0 ? ` (${openComments().length})` : ""}
            </span>
          </button>
          <Show when={isExpanded() && resolvedComments().length > 0}>
            <button
              type="button"
              class={showResolved() ? "ghost-pill active" : "ghost-pill"}
              onClick={() => setShowResolved(!showResolved())}
            >
              ✓ {resolvedComments().length} resolved
            </button>
          </Show>
        </div>
        <Show when={isExpanded()}>
          <div class="page-comments-body">
            <Show when={visibleComments().length > 0}>
              <div class="page-comments-list">
                <For each={visibleComments()}>
                  {(c) => (
                    <div
                      class={
                        (c.resolved ? "page-comment-card resolved" : "page-comment-card") +
                        (focusedCommentId() === c.id ? " is-focused" : "")
                      }
                    >
                      <Show when={c.quote}>
                        <div class="page-comment-quote">“{c.quote}”</div>
                      </Show>
                      <div class="page-comment-head">
                        <strong class="page-comment-author">{c.author}</strong>
                        <span class="muted page-comment-time">{formatCommentTime(c.createdAt)}</span>
                        <Show when={canEdit() && props.onSaveComments}>
                          <div class="page-comment-actions">
                            <button
                              type="button"
                              class="page-comment-act"
                              title="Reply to thread"
                              onClick={() => {
                                setReplyingToId((cur) => (cur === c.id ? null : c.id));
                                setReplyDraft("");
                              }}
                            >
                              Reply
                            </button>
                            <button
                              type="button"
                              class="page-comment-act"
                              title={c.resolved ? "Reopen comment" : "Mark resolved"}
                              onClick={() => commit(toggleResolvePageComment(comments(), c.id))}
                            >
                              {c.resolved ? "Reopen" : "✓ Resolve"}
                            </button>
                            <button
                              type="button"
                              class="page-comment-act danger"
                              title="Delete comment"
                              onClick={() => commit(deletePageComment(comments(), c.id))}
                            >
                              ×
                            </button>
                          </div>
                        </Show>
                      </div>
                      <div class="page-comment-text">{c.text}</div>
                      <Show when={(c.replies?.length ?? 0) > 0}>
                        <div class="page-comment-replies">
                          <For each={c.replies}>
                            {(r) => (
                              <div class="page-comment-reply">
                                <div class="page-comment-head">
                                  <strong class="page-comment-author">{r.author}</strong>
                                  <span class="muted page-comment-time">{formatCommentTime(r.createdAt)}</span>
                                </div>
                                <div class="page-comment-text">{r.text}</div>
                              </div>
                            )}
                          </For>
                        </div>
                      </Show>
                      <Show when={replyingToId() === c.id}>
                        <form class="page-comment-reply-form" onSubmit={(e) => submitReply(c.id, e)}>
                          <input
                            type="text"
                            class="input"
                            placeholder="Write a reply…"
                            value={replyDraft()}
                            onInput={(e) => setReplyDraft(e.currentTarget.value)}
                          />
                          <button type="submit" class="btn compact primary" disabled={!replyDraft().trim()}>
                            Reply
                          </button>
                        </form>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </Show>
            <Show when={canEdit() && props.onSaveComments}>
              <form class="page-comment-form" onSubmit={(e) => submitComment(e)}>
                <textarea
                  class="input page-comment-input"
                  rows={2}
                  value={draft()}
                  onInput={(e) => setDraft(e.currentTarget.value)}
                  placeholder="Add a comment or @mention… (⌘/Ctrl+Enter to post)"
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      submitComment();
                    }
                  }}
                />
                <div class="row" style="justify-content: flex-end">
                  <button type="submit" class="btn compact primary" disabled={!draft().trim()}>
                    Comment
                  </button>
                </div>
              </form>
            </Show>
          </div>
        </Show>
      </div>
    </Show>
  );
}

/** Backlinks footer, shown in expanded docs when other pages link here. */
export function BacklinksPanel(props: {
  expanded?: boolean;
  backlinks?: BacklinkEntry[];
  onOpenNode?: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
}) {
  const [backlinksOpen, setBacklinksOpen] = createSignal(true);
  return (
    <Show when={props.expanded && (props.backlinks?.length ?? 0) > 0}>
      <div class="backlinks-panel">
        <button
          type="button"
          class="backlinks-toggle"
          onClick={() => setBacklinksOpen(!backlinksOpen())}
        >
          <span>{backlinksOpen() ? "▾" : "▸"}</span>
          <span>Backlinks ({props.backlinks!.length})</span>
        </button>
        <Show when={backlinksOpen()}>
          <div class="backlinks-list">
            <For each={props.backlinks!}>
              {(bl) => (
                <button
                  type="button"
                  class="backlink-chip"
                  data-target={bl.node.title}
                  title="Click to open · Ctrl/⌘-click for new tab"
                  onClick={(e) => {
                    if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
                      e.preventDefault();
                      props.onOpenNodeNewTab(bl.node);
                    } else {
                      props.onOpenNode?.(bl.node);
                    }
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1 && props.onOpenNodeNewTab) {
                      e.preventDefault();
                      props.onOpenNodeNewTab(bl.node);
                    }
                  }}
                >
                  <span class="base-view-icon">{bl.via === "relation" ? "⇄" : "↵"}</span>
                  <span>{bl.node.title}</span>
                  <span class="muted" style="font-size: 11px">
                    {bl.detail}
                  </span>
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  );
}

/** Unlinked mentions footer; the search only runs while it is open. */
export function UnlinkedMentionsPanel(props: {
  expanded?: boolean;
  currentNode?: TrackrNode;
  allNodes?: TrackrNode[];
  onOpenNode?: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onLinkUnlinkedMention?: (sourceNode: TrackrNode, nextBody: string) => void;
}) {
  const [unlinkedOpen, setUnlinkedOpen] = createSignal(false);
  const unlinkedMentions = createMemo(() => {
    if (!unlinkedOpen() || !props.expanded || !props.currentNode || !props.allNodes) return [];
    return findUnlinkedMentions(props.currentNode, props.allNodes, 20);
  });
  return (
    <Show
      when={
        props.expanded &&
        Boolean(props.currentNode && props.currentNode.title.trim().length >= 3) &&
        (props.allNodes?.length ?? 0) > 1
      }
    >
      <div class="backlinks-panel unlinked-panel">
        <div class="row" style="align-items: center; justify-content: space-between; gap: 8px">
          <button
            type="button"
            class="backlinks-toggle"
            onClick={() => setUnlinkedOpen(!unlinkedOpen())}
          >
            <span>{unlinkedOpen() ? "▾" : "▸"}</span>
            <span>
              Unlinked Mentions{unlinkedOpen() ? ` (${unlinkedMentions().length})` : ""}
            </span>
          </button>
          <Show
            when={
              unlinkedOpen() &&
              unlinkedMentions().length > 1 &&
              props.onLinkUnlinkedMention &&
              props.currentNode
            }
          >
            <button
              type="button"
              class="ghost-pill"
              title={`Link all ${unlinkedMentions().length} mentions to [[${props.currentNode!.title}]]`}
              onClick={() => {
                const targetTitle = props.currentNode!.title;
                const bySource = new Map<number, { node: TrackrNode; body: string }>();
                for (const um of unlinkedMentions()) {
                  const prev = bySource.get(um.node.id) ?? { node: um.node, body: um.node.body_md };
                  const nextBody = linkUnlinkedMentionInBody(prev.body, um, targetTitle);
                  bySource.set(um.node.id, { node: um.node, body: nextBody });
                }
                for (const entry of bySource.values()) {
                  if (entry.body !== entry.node.body_md) {
                    props.onLinkUnlinkedMention!(entry.node, entry.body);
                  }
                }
              }}
            >
              Link all ({unlinkedMentions().length})
            </button>
          </Show>
        </div>
        <Show when={unlinkedOpen()}>
          <Show
            when={unlinkedMentions().length > 0}
            fallback={
              <div class="muted" style="font-size: 12px; padding: 6px 2px">
                No unlinked mentions found.
              </div>
            }
          >
          <div class="unlinked-list">
            <For each={unlinkedMentions()}>
              {(um) => (
                <div class="unlinked-row">
                  <div class="unlinked-row-main">
                    <button
                      type="button"
                      class="unlinked-title-btn"
                      onClick={(e) => {
                        if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
                          props.onOpenNodeNewTab(um.node);
                        } else {
                          props.onOpenNode?.(um.node);
                        }
                      }}
                    >
                      {um.node.title}
                    </button>
                    <span class="unlinked-snippet">{um.snippet}</span>
                  </div>
                  <Show when={props.onLinkUnlinkedMention && props.currentNode}>
                    <button
                      type="button"
                      class="ghost-tool"
                      title={`Wrap "${um.matchText}" in [[${props.currentNode!.title}]]`}
                      onClick={() => {
                        const nextBody = linkUnlinkedMentionInBody(
                          um.node.body_md,
                          um,
                          props.currentNode!.title,
                        );
                        if (nextBody !== um.node.body_md) {
                          props.onLinkUnlinkedMention!(um.node, nextBody);
                        }
                      }}
                    >
                      Link
                    </button>
                  </Show>
                </div>
              )}
            </For>
          </div>
          </Show>
        </Show>
      </div>
    </Show>
  );
}

/** Outgoing links footer: resolved vault links & unresolved phantom [[targets]]. */
export function OutgoingLinksPanel(props: {
  expanded?: boolean;
  currentNode?: TrackrNode;
  allNodes?: TrackrNode[];
  onOpenNode?: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenWikilink?: (target: string, newTab?: boolean) => void;
}) {
  const [open, setOpen] = createSignal(false);

  // Cheap per-node cached check so collapsed OutgoingLinksPanel does zero vault-wide work on autosave.
  const hasPotentialOutgoing = createMemo(() => {
    if (!props.expanded || !props.currentNode) return false;
    return hasOutgoingWikilinkTargets(props.currentNode);
  });

  const outgoing = createMemo(() => {
    if (!open() || !props.expanded || !props.currentNode || !props.allNodes) {
      return { resolved: [], unresolved: [] };
    }
    return extractOutgoingLinks(props.currentNode, props.allNodes);
  });
  const totalCount = () => outgoing().resolved.length + outgoing().unresolved.length;

  return (
    <Show when={props.expanded && hasPotentialOutgoing()}>
      <div class="backlinks-panel outgoing-panel">
        <button
          type="button"
          class="backlinks-toggle"
          onClick={() => setOpen(!open())}
        >
          <span>{open() ? "▾" : "▸"}</span>
          <span>Outgoing Links{open() ? ` (${totalCount()})` : ""}</span>
          <Show when={open() && outgoing().unresolved.length > 0}>
            <span class="muted" style="text-transform: none; letter-spacing: 0">
              · {outgoing().unresolved.length} unresolved
            </span>
          </Show>
        </button>
        <Show when={open()}>
          <Show
            when={totalCount() > 0}
            fallback={
              <div class="muted" style="font-size: 12px; padding: 6px 2px">
                No outgoing page links found.
              </div>
            }
          >
            <div class="backlinks-list">
              <For each={outgoing().resolved}>
                {(item) => (
                  <button
                    type="button"
                    class="backlink-chip"
                    data-target={item.node.title}
                    title="Click to open · Ctrl/⌘-click for new tab"
                    onClick={(e) => {
                      if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
                        e.preventDefault();
                        props.onOpenNodeNewTab(item.node);
                      } else {
                        props.onOpenNode?.(item.node);
                      }
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1 && props.onOpenNodeNewTab) {
                        e.preventDefault();
                        props.onOpenNodeNewTab(item.node);
                      }
                    }}
                  >
                    <span class="base-view-icon">↗</span>
                    <span>{item.node.title}</span>
                  </button>
                )}
              </For>
              <For each={outgoing().unresolved}>
                {(target) => (
                  <button
                    type="button"
                    class="backlink-chip backlink-chip-unresolved"
                    title={`Create & open "${target}"`}
                    onClick={(e) => {
                      props.onOpenWikilink?.(target, e.ctrlKey || e.metaKey);
                    }}
                  >
                    <span class="base-view-icon">+</span>
                    <span>{target}</span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </Show>
      </div>
    </Show>
  );
}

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

  const stats = createMemo(() => (props.visible ? computeMarkdownStats(props.text) : { words: 0, chars: 0, readingMinutes: 0 }));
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
