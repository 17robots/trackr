import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import {
  computeBacklinks,
  computeIncomingRelations,
  type AiAskVaultInput,
  type AiProvidersResponse,
  type AiResponse,
  type IncomingRelationGroup,
  type ModelForm,
  type PageBlock,
  type PropValue,
  type TrackrNode,
} from "./api";
import { AskVaultPanel } from "./AskVaultPanel";
import { canEdit, currentUser } from "./app/access";
import { collectVaultTags } from "./editor/inlineSuggest";
import { extractDocumentHeadings, stripInlineColorMarkup } from "./markdownHelpers";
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
} from "./pageComments";
import { pageIcon } from "./pageView";
import { collectVaultPropertyUsage, planVaultPropertyRename } from "./vaultRefactor";
import {
  extractOutgoingLinks,
  findUnlinkedMentions,
  linkUnlinkedMentionInBody,
} from "./vaultGraph";

export type RightSidebarTab =
  | "outline"
  | "backlinks"
  | "outgoing"
  | "graph"
  | "ai"
  | "comments"
  | "tags"
  | "properties";

export interface RightSidebarProps {
  open: boolean;
  tab: RightSidebarTab;
  width: number;
  currentNode: TrackrNode | null;
  allNodes: TrackrNode[];
  allBlocks?: PageBlock[];
  formsByModel: Record<string, ModelForm>;
  onChangeTab: (tab: RightSidebarTab) => void;
  onClose: () => void;
  onResizeWidth: (nextWidth: number) => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab: (node: TrackrNode) => void;
  onOpenWikilink: (target: string, inNewTab?: boolean) => void;
  onJumpToHeading: (heading: string) => void;
  onClickTag: (tag: string) => void;
  onLinkUnlinkedMention: (sourceNode: TrackrNode, nextBody: string) => void;
  onLinkRelationItem?: (group: IncomingRelationGroup, item: TrackrNode) => void;
  onUnlinkRelationItem?: (group: IncomingRelationGroup, item: TrackrNode) => void;
  onCreateRelationItem?: (group: IncomingRelationGroup, title: string) => Promise<void> | void;
  onSaveComments: (node: TrackrNode, nextJson: string) => void;
  onRenameProperty?: (edits: Array<{ node: TrackrNode; patch: Record<string, PropValue> }>, oldKey: string, newKey: string) => Promise<void> | void;
  onOpenFullGraph?: (node?: TrackrNode | null) => void;
  onLoadAiProviders?: () => Promise<AiProvidersResponse>;
  onAskVault?: (input: AiAskVaultInput) => Promise<AiResponse>;
  onInsertAiAnswer?: (markdown: string) => void;
  onCreateNoteFromAi?: (title: string, markdown: string) => Promise<void> | void;
  onOpenAiSettings?: () => void;
}

const TAB_ITEMS: ReadonlyArray<{ id: RightSidebarTab; label: string }> = [
  { id: "outline", label: "Outline" },
  { id: "backlinks", label: "Backlinks" },
  { id: "outgoing", label: "Outgoing links" },
  { id: "graph", label: "Local graph" },
  { id: "ai", label: "Ask Vault" },
  { id: "comments", label: "Comments" },
  { id: "tags", label: "Tags" },
  { id: "properties", label: "All Properties" },
];

function renderInspectorIcon(id: RightSidebarTab) {
  switch (id) {
    case "outline":
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <line x1="4" y1="6" x2="20" y2="6" />
          <line x1="8" y1="12" x2="20" y2="12" />
          <line x1="8" y1="18" x2="17" y2="18" />
        </svg>
      );
    case "backlinks":
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="17" y1="7" x2="7" y2="17" />
          <polyline points="17 17 7 17 7 7" />
        </svg>
      );
    case "outgoing":
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="7" y1="17" x2="17" y2="7" />
          <polyline points="7 7 17 7 17 17" />
        </svg>
      );
    case "graph":
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="2.5" />
          <circle cx="5" cy="6" r="2" />
          <circle cx="19" cy="6" r="2" />
          <circle cx="18" cy="18" r="2" />
          <line x1="6.7" y1="7.3" x2="10.2" y2="10.4" />
          <line x1="17.3" y1="7.3" x2="13.8" y2="10.4" />
          <line x1="16.4" y1="16.4" x2="13.8" y2="13.8" />
        </svg>
      );
    case "ai":
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 3l1.9 5.3L19 10.2l-5.1 1.9L12 17.5l-1.9-5.4L5 10.2l5.1-1.9L12 3z" />
          <path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z" />
        </svg>
      );
    case "comments":
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      );
    case "tags":
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <line x1="4" y1="9" x2="20" y2="9" />
          <line x1="4" y1="15" x2="20" y2="15" />
          <line x1="10" y1="3" x2="8" y2="21" />
          <line x1="16" y1="3" x2="14" y2="21" />
        </svg>
      );
    case "properties":
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <line x1="3" y1="10" x2="21" y2="10" />
          <line x1="9" y1="4" x2="9" y2="20" />
        </svg>
      );
  }
}

export function RightSidebar(props: RightSidebarProps) {
  const [showUnlinked, setShowUnlinked] = createSignal(false);
  const [showRelations, setShowRelations] = createSignal(true);
  const [relGroupFilter, setRelGroupFilter] = createSignal<Record<string, string>>({});
  const [relGroupLimit, setRelGroupLimit] = createSignal<Record<string, number>>({});
  const [relAttachingKey, setRelAttachingKey] = createSignal<string | null>(null);
  const [relAttachQuery, setRelAttachQuery] = createSignal("");
  const [relCreatingKey, setRelCreatingKey] = createSignal<string | null>(null);
  const [relCreateDraft, setRelCreateDraft] = createSignal("");
  const [backlinksLimit, setBacklinksLimit] = createSignal(40);
  const [backlinksFilter, setBacklinksFilter] = createSignal("");
  const [outgoingFilter, setOutgoingFilter] = createSignal("");
  const [commentDraft, setCommentDraft] = createSignal("");
  const [replyingToId, setReplyingToId] = createSignal<string | null>(null);
  const [replyDraft, setReplyDraft] = createSignal("");
  const [focusedCommentId, setFocusedCommentId] = createSignal<string | null>(null);
  const [showResolved, setShowResolved] = createSignal(false);
  const [tagFilter, setTagFilter] = createSignal("");
  const [propFilter, setPropFilter] = createSignal("");
  const [expandedPropKey, setExpandedPropKey] = createSignal<string | null>(null);
  const [renamingPropKey, setRenamingPropKey] = createSignal<string | null>(null);
  const [propRenameDraft, setPropRenameDraft] = createSignal("");
  const [propRenameBusy, setPropRenameBusy] = createSignal(false);

  createEffect(
    () => props.currentNode?.id,
    (nodeId) => {
      if (!nodeId) return;
      const onOpenInline = (ev: Event) => {
        const detail = (ev as CustomEvent<OpenInlineCommentDetail>).detail;
        if (!detail || detail.nodeId !== nodeId) return;
        if (detail.commentId) {
          setFocusedCommentId(detail.commentId);
          window.setTimeout(() => {
            setFocusedCommentId((cur) => (cur === detail.commentId ? null : cur));
          }, 3000);
        }
      };
      window.addEventListener(OPEN_INLINE_COMMENT_EVENT, onOpenInline);
      return () => window.removeEventListener(OPEN_INLINE_COMMENT_EVENT, onOpenInline);
    },
  );

  const headings = createMemo(() => {
    const n = props.currentNode;
    return n ? extractDocumentHeadings(n.body_md || "") : [];
  });
  const minHeadingLevel = createMemo(() =>
    headings().length > 0 ? Math.min(...headings().map((h) => h.level)) : 1,
  );

  const incomingRelations = createMemo(() => {
    const n = props.currentNode;
    if (!n || !props.open || props.tab !== "backlinks") return [];
    return computeIncomingRelations(n, props.allNodes, props.formsByModel, props.allBlocks ?? []);
  });

  const totalRelationsCount = createMemo(() =>
    incomingRelations().reduce((sum, g) => sum + g.items.length, 0),
  );

  const backlinks = createMemo(() => {
    const n = props.currentNode;
    if (!n || !props.open) return [];
    if (props.tab !== "backlinks" && props.tab !== "graph") return [];
    const raw = computeBacklinks(n, props.allNodes, props.formsByModel);
    if (props.tab !== "backlinks") return raw;
    const coveredRelIds = new Set<number>();
    for (const g of incomingRelations()) {
      for (const item of g.items) coveredRelIds.add(item.id);
    }
    return raw.filter((bl) => bl.via !== "relation" || !coveredRelIds.has(bl.node.id));
  });

  createEffect(
    () => props.currentNode?.id,
    () => {
      setBacklinksLimit(40);
      setBacklinksFilter("");
      setOutgoingFilter("");
      setRelGroupFilter({});
      setRelGroupLimit({});
      setRelAttachingKey(null);
      setRelCreatingKey(null);
    },
  );

  const filteredBacklinks = createMemo(() => {
    const q = backlinksFilter().trim().toLowerCase();
    const list = backlinks();
    if (!q) return list;
    return list.filter(
      (bl) =>
        (bl.node.title || "").toLowerCase().includes(q) ||
        (bl.detail || "").toLowerCase().includes(q),
    );
  });

  const filteredOutgoing = createMemo(() => {
    const q = outgoingFilter().trim().toLowerCase();
    const ol = outgoingLinks();
    if (!q) return ol;
    return {
      resolved: ol.resolved.filter((item) => (item.node.title || "").toLowerCase().includes(q)),
      unresolved: ol.unresolved.filter((t) => t.toLowerCase().includes(q)),
    };
  });

  const pageInfoStats = createMemo(() => {
    const n = props.currentNode;
    if (!n) return null;
    const text = (n.body_md || "").replace(/:::trackr-[^:]+:::/g, " ").trim();
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
    const chars = text.length;
    const mins = words > 0 ? Math.max(1, Math.round(words / 220)) : 0;
    const updated = n.updated_at ? n.updated_at.slice(0, 10) : "";
    return { words, chars, mins, updated };
  });

  const unlinkedMentions = createMemo(() => {
    const n = props.currentNode;
    if (!n || !props.open || props.tab !== "backlinks" || !showUnlinked()) return [];
    return findUnlinkedMentions(n, props.allNodes).slice(0, 30);
  });

  const outgoingLinks = createMemo(() => {
    const n = props.currentNode;
    if (!n || !props.open) return { resolved: [], unresolved: [] } as ReturnType<typeof extractOutgoingLinks>;
    if (props.tab !== "outgoing" && props.tab !== "graph") {
      return { resolved: [], unresolved: [] } as ReturnType<typeof extractOutgoingLinks>;
    }
    return extractOutgoingLinks(n, props.allNodes);
  });
  const outgoingTotal = createMemo(
    () => outgoingLinks().resolved.length + outgoingLinks().unresolved.length,
  );

  const comments = createMemo(() => {
    const n = props.currentNode;
    return n ? parsePageComments(n.props?.[PAGE_COMMENTS_PROP_KEY]) : [];
  });
  const openComments = createMemo(() => comments().filter((c) => !c.resolved));
  const resolvedComments = createMemo(() => comments().filter((c) => c.resolved));
  const visibleComments = () => (showResolved() ? comments() : openComments());

  const vaultTags = createMemo(() => {
    if (!props.open || props.tab !== "tags") return [];
    const q = tagFilter().trim().toLowerCase();
    return collectVaultTags(props.allNodes).filter((t) => !q || t.tag.toLowerCase().includes(q));
  });

  const vaultProperties = createMemo(() => {
    if (!props.open || props.tab !== "properties") return [];
    const q = propFilter().trim().toLowerCase();
    return collectVaultPropertyUsage(props.allNodes).filter(
      (p) => !q || p.key.toLowerCase().includes(q),
    );
  });

  async function submitPropertyRename(oldKey: string, nextKey: string) {
    const clean = nextKey.trim();
    if (!clean || clean === oldKey || !props.onRenameProperty || propRenameBusy()) return;
    const edits = planVaultPropertyRename(props.allNodes, oldKey, clean);
    if (edits.length === 0) {
      setRenamingPropKey(null);
      return;
    }
    setPropRenameBusy(true);
    try {
      await props.onRenameProperty(edits, oldKey, clean);
      setRenamingPropKey(null);
      setPropRenameDraft("");
      if (expandedPropKey() === oldKey) setExpandedPropKey(clean);
    } finally {
      setPropRenameBusy(false);
    }
  }

  // Mini radial SVG neighborhood for Local Graph tab
  const localGraphLayout = createMemo(() => {
    const center = props.currentNode;
    if (!center || !props.open || props.tab !== "graph") {
      return { neighbors: [] as Array<{ node: TrackrNode; x: number; y: number; kind: "in" | "out" | "both" }> };
    }
    const map = new Map<number, { node: TrackrNode; kind: "in" | "out" | "both" }>();
    for (const bl of backlinks()) {
      if (bl.node.id === center.id) continue;
      map.set(bl.node.id, { node: bl.node, kind: "in" });
    }
    for (const ol of outgoingLinks().resolved) {
      if (ol.node.id === center.id) continue;
      const existing = map.get(ol.node.id);
      if (existing) existing.kind = "both";
      else map.set(ol.node.id, { node: ol.node, kind: "out" });
    }
    const list = Array.from(map.values()).slice(0, 14);
    const cx = 120;
    const cy = 104;
    const rx = 86;
    const ry = 74;
    const neighbors = list.map((item, idx) => {
      const angle = (idx / Math.max(1, list.length)) * Math.PI * 2 - Math.PI / 2;
      return {
        ...item,
        x: Math.round(cx + Math.cos(angle) * rx),
        y: Math.round(cy + Math.sin(angle) * ry),
      };
    });
    return { neighbors };
  });

  function startResize(e: PointerEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = props.width;
    const onMove = (ev: PointerEvent) => {
      const next = Math.max(220, Math.min(460, Math.round(startW + (startX - ev.clientX))));
      props.onResizeWidth(next);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function commitComments(next: PageComment[]) {
    if (!props.currentNode) return;
    props.onSaveComments(props.currentNode, serializePageComments(next));
  }

  function submitComment(e?: Event) {
    e?.preventDefault();
    if (!canEdit() || !props.currentNode) return;
    const txt = commentDraft().trim();
    if (!txt) return;
    commitComments(addPageComment(comments(), currentUser()?.username || "You", txt));
    setCommentDraft("");
  }

  function submitReply(parentId: string, e?: Event) {
    e?.preventDefault();
    if (!canEdit() || !props.currentNode) return;
    const txt = replyDraft().trim();
    if (!txt) return;
    commitComments(addPageCommentReply(comments(), parentId, currentUser()?.username || "You", txt));
    setReplyDraft("");
    setReplyingToId(null);
  }

  return (
    <Show when={props.open}>
      <aside
        class="right-sidebar"
        style={{ width: `${props.width}px` }}
        aria-label="Inspector sidebar"
      >
        <div
          class="right-sidebar-resizer"
          title="Drag to resize inspector"
          onPointerDown={startResize}
        />
        <div class="right-sidebar-tabs">
          <For each={TAB_ITEMS}>
            {(item) => {
              const badge = () =>
                item.id === "comments" && openComments().length > 0
                  ? openComments().length
                  : null;
              return (
                <button
                  type="button"
                  class={props.tab === item.id ? "right-sidebar-tab active" : "right-sidebar-tab"}
                  title={item.label}
                  aria-label={item.label}
                  onClick={() => props.onChangeTab(item.id)}
                >
                  {renderInspectorIcon(item.id)}
                  <Show when={badge()}>
                    {(cnt) => <span class="right-sidebar-badge">{cnt()}</span>}
                  </Show>
                </button>
              );
            }}
          </For>
          <button
            type="button"
            class="right-sidebar-tab right-sidebar-close"
            title="Close right sidebar (⌘⇧\)"
            aria-label="Close right sidebar"
            onClick={() => props.onClose()}
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
              <line x1="4" y1="4" x2="12" y2="12" />
              <line x1="12" y1="4" x2="4" y2="12" />
            </svg>
          </button>
        </div>

        <div class="right-sidebar-body">
          {/* 1. OUTLINE */}
          <Show when={props.tab === "outline"}>
            <div class="right-sidebar-section-title">
              Outline {headings().length > 0 ? `(${headings().length})` : ""}
            </div>
            <Show
              when={headings().length > 0}
              fallback={<div class="right-sidebar-empty">No headings in this note yet.</div>}
            >
              <div class="right-sidebar-list">
                <For each={headings()}>
                  {(h) => (
                    <button
                      type="button"
                      class="right-outline-item"
                      style={{
                        "padding-left": `${Math.max(0, h.level - minHeadingLevel()) * 12 + 8}px`,
                      }}
                      onClick={() => props.onJumpToHeading(h.text)}
                    >
                      {stripInlineColorMarkup(h.text)}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </Show>

          {/* 2. BACKLINKS, LINKED RELATIONS & UNLINKED MENTIONS */}
          <Show when={props.tab === "backlinks"}>
            <Show when={incomingRelations().length > 0}>
              <button
                type="button"
                class="right-sidebar-section-toggle"
                style="margin-top: 0"
                onClick={() => setShowRelations((v) => !v)}
              >
                <span>{showRelations() ? "▾" : "▸"}</span>
                <span>Linked relations ({totalRelationsCount()})</span>
              </button>
              <Show when={showRelations()}>
                <div class="right-rel-groups">
                  <For each={incomingRelations()}>
                    {(grp) => {
                      const q = () => (relGroupFilter()[grp.key] ?? "").trim().toLowerCase();
                      const filtered = createMemo(() => {
                        const term = q();
                        return term
                          ? grp.items.filter((it) => (it.title || "").toLowerCase().includes(term))
                          : grp.items;
                      });
                      const limit = () => relGroupLimit()[grp.key] ?? 24;
                      const visible = createMemo(() => filtered().slice(0, limit()));
                      const remaining = () => Math.max(0, filtered().length - visible().length);
                      const filteredCandidates = createMemo(() => {
                        const cq = relAttachQuery().trim().toLowerCase();
                        return cq
                          ? grp.candidates.filter((c) => (c.title || "").toLowerCase().includes(cq)).slice(0, 10)
                          : grp.candidates.slice(0, 10);
                      });
                      return (
                        <div class="right-rel-group">
                          <div class="right-rel-head">
                            <span class="right-rel-label" title={`${grp.sourceLabel} via ${grp.fieldName}`}>
                              <strong>{grp.sourceLabel}</strong>
                              <span class="muted"> · {grp.fieldName} ({grp.items.length})</span>
                            </span>
                            <Show when={canEdit()}>
                              <span class="right-rel-actions">
                                <Show when={props.onLinkRelationItem && grp.candidates.length > 0}>
                                  <button
                                    type="button"
                                    class={relAttachingKey() === grp.key ? "ghost-pill active" : "ghost-pill"}
                                    title={`Link existing ${grp.sourceLabel}`}
                                    onClick={() => {
                                      setRelCreatingKey(null);
                                      setRelAttachQuery("");
                                      setRelAttachingKey(relAttachingKey() === grp.key ? null : grp.key);
                                    }}
                                  >
                                    + Link
                                  </button>
                                </Show>
                                <Show when={props.onCreateRelationItem}>
                                  <button
                                    type="button"
                                    class={relCreatingKey() === grp.key ? "ghost-pill active" : "ghost-pill"}
                                    title={`Create new ${grp.sourceLabel}`}
                                    onClick={() => {
                                      setRelAttachingKey(null);
                                      setRelCreateDraft("");
                                      setRelCreatingKey(relCreatingKey() === grp.key ? null : grp.key);
                                    }}
                                  >
                                    + New
                                  </button>
                                </Show>
                              </span>
                            </Show>
                          </div>

                          <Show when={relAttachingKey() === grp.key}>
                            <div class="right-rel-picker">
                              <input
                                type="search"
                                class="input compact"
                                placeholder={`Link ${grp.sourceLabel}…`}
                                value={relAttachQuery()}
                                onInput={(e) => setRelAttachQuery(e.currentTarget.value)}
                                autofocus
                              />
                              <div class="right-sidebar-list">
                                <For each={filteredCandidates()}>
                                  {(cand) => (
                                    <button
                                      type="button"
                                      class="right-rel-item-btn"
                                      onClick={() => {
                                        props.onLinkRelationItem?.(grp, cand);
                                        setRelAttachingKey(null);
                                        setRelAttachQuery("");
                                      }}
                                    >
                                      <span>{pageIcon(cand)}</span>
                                      <span class="right-link-title">{cand.title || "Untitled"}</span>
                                    </button>
                                  )}
                                </For>
                              </div>
                            </div>
                          </Show>

                          <Show when={relCreatingKey() === grp.key}>
                            <form
                              class="right-rel-create"
                              onSubmit={(e) => {
                                e.preventDefault();
                                const title = relCreateDraft().trim();
                                if (!title || !props.onCreateRelationItem) return;
                                setRelCreateDraft("");
                                setRelCreatingKey(null);
                                void props.onCreateRelationItem(grp, title);
                              }}
                            >
                              <input
                                type="text"
                                class="input compact"
                                placeholder={`New ${grp.sourceLabel}…`}
                                value={relCreateDraft()}
                                onInput={(e) => setRelCreateDraft(e.currentTarget.value)}
                                autofocus
                              />
                              <button type="submit" class="btn compact primary" disabled={!relCreateDraft().trim()}>
                                Add
                              </button>
                            </form>
                          </Show>

                          <Show when={grp.items.length > 12}>
                            <input
                              type="search"
                              class="input compact"
                              style="margin-bottom: 4px"
                              placeholder={`Filter ${grp.items.length} items…`}
                              value={relGroupFilter()[grp.key] ?? ""}
                              onInput={(e) =>
                                setRelGroupFilter((prev) => ({ ...prev, [grp.key]: e.currentTarget.value }))
                              }
                            />
                          </Show>

                          <Show
                            when={visible().length > 0}
                            fallback={
                              <div class="right-sidebar-empty">
                                {q() ? "No matching items." : `No linked ${grp.sourceLabel.toLowerCase()} yet.`}
                              </div>
                            }
                          >
                            <div class="right-sidebar-list">
                              <For each={visible()}>
                                {(item) => (
                                  <div class="right-rel-row">
                                    <button
                                      type="button"
                                      class="right-rel-item-btn"
                                      data-preview-node-id={item.id}
                                      title="Click to open · Ctrl/⌘-click for new tab"
                                      onClick={(e) => {
                                        if (e.metaKey || e.ctrlKey) props.onOpenNodeNewTab(item);
                                        else props.onOpenNode(item);
                                      }}
                                    >
                                      <span>{pageIcon(item)}</span>
                                      <span class="right-link-title">{item.title || "Untitled"}</span>
                                    </button>
                                    <Show when={canEdit() && props.onUnlinkRelationItem}>
                                      <button
                                        type="button"
                                        class="right-rel-unlink"
                                        title={`Unlink ${item.title || "item"}`}
                                        aria-label={`Unlink ${item.title || "item"}`}
                                        onClick={() => props.onUnlinkRelationItem?.(grp, item)}
                                      >
                                        ×
                                      </button>
                                    </Show>
                                  </div>
                                )}
                              </For>
                            </div>
                            <Show when={remaining() > 0}>
                              <button
                                type="button"
                                class="right-rel-more-btn"
                                onClick={() =>
                                  setRelGroupLimit((prev) => ({
                                    ...prev,
                                    [grp.key]: (prev[grp.key] ?? 24) + 40,
                                  }))
                                }
                              >
                                Show {Math.min(40, remaining())} more ({remaining()} remaining)
                              </button>
                            </Show>
                          </Show>
                        </div>
                      );
                    }}
                  </For>
                </div>
              </Show>
            </Show>

            <div class="right-sidebar-section-title" style={incomingRelations().length > 0 ? "margin-top: 12px" : undefined}>
              Linked mentions ({backlinks().length})
            </div>
            <Show when={backlinks().length > 5}>
              <input
                type="search"
                class="input compact right-sidebar-filter"
                placeholder="Filter backlinks…"
                value={backlinksFilter()}
                onInput={(e) => setBacklinksFilter(e.currentTarget.value)}
              />
            </Show>
            <Show
              when={filteredBacklinks().length > 0}
              fallback={
                <div class="right-sidebar-empty">
                  {backlinksFilter().trim() ? "No matching backlinks." : "No pages link here yet."}
                </div>
              }
            >
              <div class="right-sidebar-list">
                <For each={filteredBacklinks().slice(0, backlinksLimit())}>
                  {(bl) => (
                    <button
                      type="button"
                      class="right-link-card"
                      data-preview-node-id={bl.node.id}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey) props.onOpenNodeNewTab(bl.node);
                        else props.onOpenNode(bl.node);
                      }}
                    >
                      <div class="right-link-head">
                        <span>{pageIcon(bl.node)}</span>
                        <span class="right-link-title">{bl.node.title}</span>
                      </div>
                      <Show when={bl.detail}>
                        <div class="right-link-sub">{bl.detail}</div>
                      </Show>
                    </button>
                  )}
                </For>
              </div>
              <Show when={filteredBacklinks().length > backlinksLimit()}>
                <button
                  type="button"
                  class="right-rel-more-btn"
                  onClick={() => setBacklinksLimit((n) => n + 40)}
                >
                  Show {Math.min(40, filteredBacklinks().length - backlinksLimit())} more ({filteredBacklinks().length - backlinksLimit()} remaining)
                </button>
              </Show>
            </Show>

            <button
              type="button"
              class="right-sidebar-section-toggle"
              onClick={() => setShowUnlinked((v) => !v)}
            >
              <span>{showUnlinked() ? "▾" : "▸"}</span>
              <span>Unlinked mentions{showUnlinked() ? ` (${unlinkedMentions().length})` : ""}</span>
            </button>
            <Show when={showUnlinked()}>
              <Show
                when={unlinkedMentions().length > 0}
                fallback={<div class="right-sidebar-empty">No unlinked mentions found.</div>}
              >
                <div class="right-sidebar-list">
                  <For each={unlinkedMentions()}>
                    {(um) => (
                      <div class="right-link-card is-unlinked">
                        <div class="right-link-head">
                          <button
                            type="button"
                            class="right-link-title-btn"
                            data-preview-node-id={um.node.id}
                            onClick={() => props.onOpenNode(um.node)}
                          >
                            {pageIcon(um.node)} {um.node.title}
                          </button>
                          <Show when={canEdit() && props.currentNode}>
                            <button
                              type="button"
                              class="ghost-pill"
                              onClick={() => {
                                if (!props.currentNode) return;
                                const next = linkUnlinkedMentionInBody(
                                  um.node.body_md,
                                  um,
                                  props.currentNode.title,
                                );
                                if (next !== um.node.body_md) {
                                  props.onLinkUnlinkedMention(um.node, next);
                                }
                              }}
                            >
                              Link
                            </button>
                          </Show>
                        </div>
                        <Show when={um.snippet}>
                          <div class="right-link-sub">{um.snippet}</div>
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </Show>

          {/* 3. OUTGOING LINKS */}
          <Show when={props.tab === "outgoing"}>
            <div class="right-sidebar-section-title">
              Outgoing links ({outgoingTotal()})
            </div>
            <Show when={outgoingTotal() > 5}>
              <input
                type="search"
                class="input compact right-sidebar-filter"
                placeholder="Filter outgoing links…"
                value={outgoingFilter()}
                onInput={(e) => setOutgoingFilter(e.currentTarget.value)}
              />
            </Show>
            <Show
              when={filteredOutgoing().resolved.length + filteredOutgoing().unresolved.length > 0}
              fallback={
                <div class="right-sidebar-empty">
                  {outgoingFilter().trim() ? "No matching outgoing links." : "No outgoing [[wikilinks]] in this note."}
                </div>
              }
            >
              <div class="right-sidebar-list">
                <For each={filteredOutgoing().resolved}>
                  {(ol) => (
                    <button
                      type="button"
                      class="right-link-card"
                      data-preview-node-id={ol.node.id}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey) props.onOpenNodeNewTab(ol.node);
                        else props.onOpenNode(ol.node);
                      }}
                    >
                      <div class="right-link-head">
                        <span>{pageIcon(ol.node)}</span>
                        <span class="right-link-title">{ol.node.title}</span>
                      </div>
                    </button>
                  )}
                </For>
                <For each={filteredOutgoing().unresolved}>
                  {(target) => (
                    <button
                      type="button"
                      class="right-link-card is-missing"
                      onClick={(e) => props.onOpenWikilink(target, e.metaKey || e.ctrlKey)}
                    >
                      <div class="right-link-head">
                        <span>◌</span>
                        <span class="right-link-title">{target}</span>
                        <span class="muted" style="margin-left: auto; font-size: 11px">Create</span>
                      </div>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </Show>

          {/* 4. LOCAL GRAPH */}
          <Show when={props.tab === "graph"}>
            <div class="right-sidebar-section-head">
              <span class="right-sidebar-section-title" style="margin: 0">Local graph</span>
              <Show when={props.onOpenFullGraph}>
                <button
                  type="button"
                  class="ghost-pill"
                  onClick={() => props.onOpenFullGraph?.(props.currentNode)}
                >
                  Expand ↗
                </button>
              </Show>
            </div>
            <Show
              when={props.currentNode}
              fallback={<div class="right-sidebar-empty">Open a page to inspect its local graph.</div>}
            >
              {(center) => (
                <div class="right-local-graph-wrap">
                  <svg class="right-local-graph-svg" viewBox="0 0 240 208">
                    <For each={localGraphLayout().neighbors}>
                      {(nb) => (
                        <line
                          x1="120"
                          y1="104"
                          x2={nb.x}
                          y2={nb.y}
                          class={`right-graph-edge kind-${nb.kind}`}
                        />
                      )}
                    </For>
                    <For each={localGraphLayout().neighbors}>
                      {(nb) => (
                        <g
                          class="right-graph-node"
                          onClick={(e) => {
                            if (e.metaKey || e.ctrlKey) props.onOpenNodeNewTab(nb.node);
                            else props.onOpenNode(nb.node);
                          }}
                        >
                          <circle cx={nb.x} cy={nb.y} r="6" class={`right-graph-dot kind-${nb.kind}`} />
                          <text x={nb.x} y={nb.y + 15} text-anchor="middle" class="right-graph-label">
                            {nb.node.title.length > 14 ? `${nb.node.title.slice(0, 13)}…` : nb.node.title}
                          </text>
                        </g>
                      )}
                    </For>
                    <g class="right-graph-center">
                      <circle cx="120" cy="104" r="8.5" class="right-graph-dot is-center" />
                      <text x="120" y="123" text-anchor="middle" class="right-graph-label is-center">
                        {center().title.length > 18 ? `${center().title.slice(0, 17)}…` : center().title}
                      </text>
                    </g>
                  </svg>
                  <div class="right-graph-legend">
                    <span>● Current</span>
                    <span class="muted">{localGraphLayout().neighbors.length} connected</span>
                  </div>
                </div>
              )}
            </Show>
          </Show>

          {/* 5. COMMENTS (INLINE + PAGE THREADS) */}
          <Show when={props.tab === "comments"}>
            <div class="right-sidebar-section-head">
              <span class="right-sidebar-section-title" style="margin: 0">
                Comments ({openComments().length})
              </span>
              <Show when={resolvedComments().length > 0}>
                <button
                  type="button"
                  class={showResolved() ? "ghost-pill active" : "ghost-pill"}
                  onClick={() => setShowResolved((v) => !v)}
                >
                  ✓ {resolvedComments().length}
                </button>
              </Show>
            </div>
            <Show when={props.currentNode}>
              <div class="right-sidebar-list">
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
                        <Show when={canEdit()}>
                          <div class="page-comment-actions">
                            <button
                              type="button"
                              class="page-comment-act"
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
                              onClick={() => commitComments(toggleResolvePageComment(comments(), c.id))}
                            >
                              {c.resolved ? "Reopen" : "✓"}
                            </button>
                            <button
                              type="button"
                              class="page-comment-act danger"
                              onClick={() => commitComments(deletePageComment(comments(), c.id))}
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
                            Send
                          </button>
                        </form>
                      </Show>
                    </div>
                  )}
                </For>
                <Show when={visibleComments().length === 0}>
                  <div class="right-sidebar-empty">
                    Select text and click 💬 Comment, or start a page thread below.
                  </div>
                </Show>
              </div>
              <Show when={canEdit()}>
                <form class="page-comment-form" style="margin-top: 8px" onSubmit={submitComment}>
                  <textarea
                    class="input page-comment-input"
                    rows={2}
                    value={commentDraft()}
                    onInput={(e) => setCommentDraft(e.currentTarget.value)}
                    placeholder="Add a comment… (⌘Enter to post)"
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                        e.preventDefault();
                        submitComment();
                      }
                    }}
                  />
                  <button type="submit" class="btn compact primary" disabled={!commentDraft().trim()}>
                    Comment
                  </button>
                </form>
              </Show>
            </Show>
          </Show>

          {/* 6. VAULT TAGS */}
          <Show when={props.tab === "tags"}>
            <div class="right-sidebar-section-title">Tags ({vaultTags().length})</div>
            <input
              type="text"
              class="input"
              style="width: 100%; font-size: 12px; padding: 5px 8px; margin-bottom: 8px"
              placeholder="Filter tags…"
              value={tagFilter()}
              onInput={(e) => setTagFilter(e.currentTarget.value)}
            />
            <Show
              when={vaultTags().length > 0}
              fallback={<div class="right-sidebar-empty">No #tags in this vault yet.</div>}
            >
              <div class="right-sidebar-list">
                <For each={vaultTags()}>
                  {(t) => (
                    <button
                      type="button"
                      class="right-tag-row"
                      onClick={() => props.onClickTag(t.tag)}
                    >
                      <span>#{t.tag}</span>
                      <span class="right-tag-count">{t.count}</span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </Show>

          {/* 7. ALL PROPERTIES EXPLORER */}
          <Show when={props.tab === "properties"}>
            <div class="right-sidebar-section-title">
              All Properties ({vaultProperties().length})
            </div>
            <input
              type="text"
              class="input"
              style="width: 100%; font-size: 12px; padding: 5px 8px; margin-bottom: 8px"
              placeholder="Filter property keys…"
              value={propFilter()}
              onInput={(e) => setPropFilter(e.currentTarget.value)}
            />
            <Show
              when={vaultProperties().length > 0}
              fallback={<div class="right-sidebar-empty">No properties used in this vault yet.</div>}
            >
              <div class="right-sidebar-list">
                <For each={vaultProperties()}>
                  {(prop) => {
                    const isExpanded = () => expandedPropKey() === prop.key;
                    const isRenaming = () => renamingPropKey() === prop.key;
                    return (
                      <div class="right-prop-card">
                        <div class="right-prop-head">
                          <button
                            type="button"
                            class="right-prop-toggle"
                            onClick={() =>
                              setExpandedPropKey((cur) => (cur === prop.key ? null : prop.key))
                            }
                          >
                            <span class="muted" style="font-size: 10px">
                              {isExpanded() ? "▾" : "▸"}
                            </span>
                            <span class="right-prop-key">{prop.key}</span>
                            <span class="right-tag-count">{prop.pageCount}</span>
                          </button>
                          <Show when={canEdit() && props.onRenameProperty && !isRenaming()}>
                            <button
                              type="button"
                              class="right-prop-rename-btn"
                              title={`Rename or merge "${prop.key}" across all pages`}
                              onClick={() => {
                                setRenamingPropKey(prop.key);
                                setPropRenameDraft(prop.key);
                              }}
                            >
                              ✎
                            </button>
                          </Show>
                        </div>
                        <Show when={isRenaming()}>
                          <form
                            class="right-prop-rename-form"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void submitPropertyRename(prop.key, propRenameDraft());
                            }}
                          >
                            <input
                              type="text"
                              class="input compact"
                              style="flex: 1; font-size: 12px"
                              value={propRenameDraft()}
                              placeholder="New property key…"
                              onInput={(e) => setPropRenameDraft(e.currentTarget.value)}
                            />
                            <button
                              type="submit"
                              class="btn compact primary"
                              disabled={!propRenameDraft().trim() || propRenameDraft().trim() === prop.key || propRenameBusy()}
                            >
                              {propRenameBusy() ? "…" : "Apply"}
                            </button>
                            <button
                              type="button"
                              class="btn compact"
                              onClick={() => setRenamingPropKey(null)}
                            >
                              ×
                            </button>
                          </form>
                        </Show>
                        <Show when={isExpanded()}>
                          <Show when={prop.sampleValues.length > 0}>
                            <div class="right-prop-samples">
                              {prop.sampleValues.join(" · ")}
                            </div>
                          </Show>
                          <div class="right-prop-pages">
                            <For each={prop.pages.slice(0, 40)}>
                              {(pg) => (
                                <button
                                  type="button"
                                  class="right-prop-page-btn"
                                  data-preview-node-id={pg.id}
                                  onClick={(e) => {
                                    if (e.metaKey || e.ctrlKey) props.onOpenNodeNewTab(pg);
                                    else props.onOpenNode(pg);
                                  }}
                                >
                                  <span>{pageIcon(pg)}</span>
                                  <span class="right-prop-page-title">{pg.title}</span>
                                </button>
                              )}
                            </For>
                          </div>
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </Show>

          <Show when={props.tab === "ai" && props.onLoadAiProviders && props.onAskVault}>
            <AskVaultPanel
              currentNode={props.currentNode}
              allNodes={props.allNodes}
              onLoadProviders={props.onLoadAiProviders!}
              onAskVault={props.onAskVault!}
              onOpenNode={props.onOpenNode}
              onOpenWikilink={props.onOpenWikilink}
              onInsertIntoNote={props.onInsertAiAnswer}
              onCreateNoteFromAnswer={props.onCreateNoteFromAi}
              onOpenAiSettings={props.onOpenAiSettings}
            />
          </Show>
        </div>
        <Show when={pageInfoStats()}>
          {(st) => (
            <div class="right-sidebar-footer" title={`${st().words} words · ${st().chars} characters`}>
              <span>{st().words} {st().words === 1 ? "word" : "words"}</span>
              <Show when={st().mins > 0}>
                <span>· {st().mins} min read</span>
              </Show>
              <Show when={st().updated}>
                <span style="margin-left: auto">Updated {st().updated}</span>
              </Show>
            </div>
          )}
        </Show>
      </aside>
    </Show>
  );
}
