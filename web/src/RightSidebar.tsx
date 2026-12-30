import "./styles/02-right-sidebar.css";
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import {
  computeBacklinks,
  computeIncomingRelations,
  computeOutgoingUnlinkedMentions,
  linkOutgoingUnlinkedMentions,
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
import { bodyLinksVersion, resolveNodeBody, resolveNodeUpdatedAt } from "./app/nodeBodyStore";
import { ACTIVE_HEADING_EVENT, type ActiveHeadingDetail } from "./editor/editorCommands";
import { collectVaultTags } from "./editor/inlineSuggest";
import { hotkeyHint } from "./hotkeys";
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
import {
  collectVaultPropertyUsage,
  planVaultPropertyRename,
  previewVaultPropertyRename,
  type PropertyRenameCollisionPolicy,
} from "./vaultRefactor";
import {
  buildNestedTagTree,
  buildWorkspaceGraph,
  extractLocalSubgraph,
  extractOutgoingLinks,
  findUnlinkedMentions,
  linkUnlinkedMentionInBody,
  type NestedTagNode,
} from "./vaultGraph";
export { buildNestedTagTree, type NestedTagNode } from "./vaultGraph";
import {
  bookmarkMatchesKey,
  BOOKMARKS_CHANGE_EVENT,
  loadRootBookmarks,
  toggleRootBookmark,
  type BookmarkFolderItem,
} from "./workspacePrefs";

function renderSnippetHighlight(snippet: string, matchText?: string) {
  if (!matchText) return snippet;
  const idx = snippet.toLowerCase().indexOf(matchText.toLowerCase());
  if (idx < 0) return snippet;
  const before = snippet.slice(0, idx);
  const hit = snippet.slice(idx, idx + matchText.length);
  const after = snippet.slice(idx + matchText.length);
  return (
    <>
      {before}
      <mark class="right-link-mark">{hit}</mark>
      {after}
    </>
  );
}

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
  structuralNodes?: TrackrNode[];
  structuralNodesById?: Map<number, TrackrNode>;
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
  onLinkOutgoingMentions?: (node: TrackrNode, nextBody: string, count: number) => void;
  activeHeadingLine?: number | null;
  activeHeadingSlug?: string | null;
  onLinkRelationItem?: (group: IncomingRelationGroup, item: TrackrNode) => void;
  onUnlinkRelationItem?: (group: IncomingRelationGroup, item: TrackrNode) => void;
  onCreateRelationItem?: (group: IncomingRelationGroup, title: string) => Promise<void> | void;
  onSaveComments: (node: TrackrNode, nextJson: string) => void;
  onRenameProperty?: (
    edits: Array<{ node: TrackrNode; patch: Record<string, PropValue> }>,
    oldKey: string,
    newKey: string,
    opts?: { skippedCount?: number; collisionPolicy?: PropertyRenameCollisionPolicy },
  ) => Promise<void> | void;
  askConfirm?: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  onToast?: (msg: string, canUndo?: boolean, durationMs?: number) => void;
  onOpenFullGraph?: (node?: TrackrNode | null) => void;
  onLoadAiProviders?: () => Promise<AiProvidersResponse>;
  onAskVault?: (input: AiAskVaultInput) => Promise<AiResponse>;
  onInsertAiAnswer?: (markdown: string) => void;
  onCreateNoteFromAi?: (title: string, markdown: string) => Promise<void> | void;
  onOpenAiSettings?: () => void;
}

export type RightSidebarGroupId = "outline" | "links" | "ai" | "details";

export interface RightSidebarGroupSpec {
  id: RightSidebarGroupId;
  label: string;
  shortLabel: string;
  iconTab: RightSidebarTab;
  tabs: ReadonlyArray<{ id: RightSidebarTab; label: string }>;
}

export const RIGHT_SIDEBAR_GROUPS: readonly RightSidebarGroupSpec[] = [
  {
    id: "outline",
    label: "Outline",
    shortLabel: "Outline",
    iconTab: "outline",
    tabs: [{ id: "outline", label: "Outline" }],
  },
  {
    id: "links",
    label: "Links & Graph",
    shortLabel: "Links",
    iconTab: "backlinks",
    tabs: [
      { id: "backlinks", label: "Backlinks" },
      { id: "outgoing", label: "Outgoing" },
      { id: "graph", label: "Local Graph" },
    ],
  },
  {
    id: "ai",
    label: "Ask Vault",
    shortLabel: "Ask",
    iconTab: "ai",
    tabs: [{ id: "ai", label: "Ask Vault" }],
  },
  {
    id: "details",
    label: "Details",
    shortLabel: "Details",
    iconTab: "properties",
    tabs: [
      { id: "properties", label: "Properties" },
      { id: "tags", label: "Tags" },
      { id: "comments", label: "Comments" },
    ],
  },
];

export function groupForRightSidebarTab(tab: RightSidebarTab): RightSidebarGroupSpec {
  return (
    RIGHT_SIDEBAR_GROUPS.find((g) => g.tabs.some((t) => t.id === tab)) ?? RIGHT_SIDEBAR_GROUPS[0]
  );
}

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
  const [showOutgoingUnlinked, setShowOutgoingUnlinked] = createSignal(false);
  const [showRelations, setShowRelations] = createSignal(true);
  const [collapsedBacklinks, setCollapsedBacklinks] = createSignal<Set<string>>(new Set());
  const [outlineFilter, setOutlineFilter] = createSignal("");
  const [spyHeading, setSpyHeading] = createSignal<{ lineIdx: number | null; slug: string | null } | null>(null);
  const [collapsedTags, setCollapsedTags] = createSignal<Set<string>>(new Set());
  const [localGraphDepth, setLocalGraphDepth] = createSignal<1 | 2 | 3 | 4>(1);
  const [rootBookmarks, setRootBookmarks] = createSignal<BookmarkFolderItem[]>(loadRootBookmarks());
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
  const [propRenameCollision, setPropRenameCollision] = createSignal<PropertyRenameCollisionPolicy>("skip");
  const [propRenameBusy, setPropRenameBusy] = createSignal(false);
  const [lastSubTabByGroup, setLastSubTabByGroup] = createSignal<Record<RightSidebarGroupId, RightSidebarTab>>({
    outline: "outline",
    links: "backlinks",
    ai: "ai",
    details: "properties",
  });

  const activeGroup = createMemo(() => groupForRightSidebarTab(props.tab));

  createEffect(
    () => props.tab,
    (t) => {
      const g = groupForRightSidebarTab(t);
      setLastSubTabByGroup((prev) => (prev[g.id] === t ? prev : { ...prev, [g.id]: t }));
    },
  );

  function selectGroup(g: RightSidebarGroupSpec) {
    if (activeGroup().id === g.id) return;
    const remembered = lastSubTabByGroup()[g.id];
    const target = g.tabs.some((t) => t.id === remembered) ? remembered : g.tabs[0].id;
    props.onChangeTab(target);
  }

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

  if (typeof window !== "undefined") {
    const onActiveHeading = (ev: Event) => {
      const detail = (ev as CustomEvent<ActiveHeadingDetail>).detail;
      if (!detail || detail.nodeId !== props.currentNode?.id) return;
      setSpyHeading({ lineIdx: detail.lineIdx, slug: detail.slug });
    };
    const onBookmarksChange = () => setRootBookmarks(loadRootBookmarks());
    window.addEventListener(ACTIVE_HEADING_EVENT, onActiveHeading);
    window.addEventListener(BOOKMARKS_CHANGE_EVENT, onBookmarksChange);
    onCleanup(() => {
      window.removeEventListener(ACTIVE_HEADING_EVENT, onActiveHeading);
      window.removeEventListener(BOOKMARKS_CHANGE_EVENT, onBookmarksChange);
    });
  }

  const headings = createMemo(() => {
    const n = props.currentNode;
    if (!n || !props.open || props.tab !== "outline") return [];
    return extractDocumentHeadings(resolveNodeBody(n));
  });
  const filteredHeadings = createMemo(() => {
    const q = outlineFilter().trim().toLowerCase();
    const list = headings();
    if (!q) return list;
    return list.filter((h) => stripInlineColorMarkup(h.text).toLowerCase().includes(q));
  });
  const effectiveActiveHeadingLine = () =>
    props.activeHeadingLine !== undefined ? props.activeHeadingLine : (spyHeading()?.lineIdx ?? null);
  const effectiveActiveHeadingSlug = () =>
    props.activeHeadingSlug !== undefined ? props.activeHeadingSlug : (spyHeading()?.slug ?? null);
  const minHeadingLevel = createMemo(() =>
    headings().length > 0 ? Math.min(...headings().map((h) => h.level)) : 1,
  );

  const structNodes = () => props.structuralNodes ?? props.allNodes;

  const incomingRelations = createMemo(() => {
    const n = props.currentNode;
    if (!n || !props.open || props.tab !== "backlinks") return [];
    return computeIncomingRelations(n, props.allNodes, props.formsByModel, props.allBlocks ?? [], {
      sortCandidates: false,
    });
  });

  const totalRelationsCount = createMemo(() =>
    incomingRelations().reduce((sum, g) => sum + g.items.length, 0),
  );

  const backlinks = createMemo(() => {
    const n = props.currentNode;
    if (!n || !props.open) return [];
    if (props.tab !== "backlinks" && props.tab !== "graph") return [];
    bodyLinksVersion();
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
      setOutlineFilter("");
      setSpyHeading(null);
      setCollapsedBacklinks(new Set<string>());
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
    if (!n || !props.open) return null;
    const text = resolveNodeBody(n).replace(/:::trackr-[^:]+:::/g, " ").trim();
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
    const chars = text.length;
    const mins = words > 0 ? Math.max(1, Math.round(words / 220)) : 0;
    const updatedAt = resolveNodeUpdatedAt(n);
    const updated = updatedAt ? updatedAt.slice(0, 10) : "";
    return { words, chars, mins, updated };
  });

  const unlinkedMentions = createMemo(() => {
    const n = props.currentNode;
    if (!n || !props.open || props.tab !== "backlinks" || !showUnlinked()) return [];
    return findUnlinkedMentions(n, props.allNodes).slice(0, 30);
  });

  const outgoingUnlinkedMentions = createMemo(() => {
    const n = props.currentNode;
    if (!n || !props.open || props.tab !== "outgoing" || !showOutgoingUnlinked()) return [];
    resolveNodeBody(n);
    return computeOutgoingUnlinkedMentions(n, props.allNodes, 40);
  });

  function linkAllIncomingUnlinked() {
    const target = props.currentNode;
    if (!target || !canEdit()) return;
    const list = unlinkedMentions();
    if (list.length === 0) return;
    for (const um of list) {
      const next = linkUnlinkedMentionInBody(um.node.body_md, um, target.title);
      if (next !== um.node.body_md) {
        props.onLinkUnlinkedMention(um.node, next);
      }
    }
  }

  function applyOutgoingLinks(mentions: ReturnType<typeof computeOutgoingUnlinkedMentions>) {
    const cur = props.currentNode;
    if (!cur || !canEdit() || mentions.length === 0) return;
    const next = linkOutgoingUnlinkedMentions(cur.body_md || "", mentions);
    if (next === (cur.body_md || "")) return;
    if (props.onLinkOutgoingMentions) {
      props.onLinkOutgoingMentions(cur, next, mentions.length);
    } else {
      props.onLinkUnlinkedMention(cur, next);
    }
  }

  function toggleBacklinkCollapsed(key: string) {
    setCollapsedBacklinks((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleTagCollapsed(fullTag: string) {
    setCollapsedTags((prev) => {
      const next = new Set(prev);
      const low = fullTag.toLowerCase();
      if (next.has(low)) next.delete(low);
      else next.add(low);
      return next;
    });
  }

  const outgoingLinks = createMemo(() => {
    const n = props.currentNode;
    if (!n || !props.open) return { resolved: [], unresolved: [] } as ReturnType<typeof extractOutgoingLinks>;
    if (props.tab !== "outgoing" && props.tab !== "graph") {
      return { resolved: [], unresolved: [] } as ReturnType<typeof extractOutgoingLinks>;
    }
    bodyLinksVersion();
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

  const allVaultTags = createMemo(() => {
    if (!props.open || props.tab !== "tags") return [];
    return collectVaultTags(props.allNodes);
  });

  const vaultTags = createMemo(() => {
    const list = allVaultTags();
    const q = tagFilter().trim().toLowerCase().replace(/^#/, "");
    return q ? list.filter((t) => t.tag.toLowerCase().includes(q)) : list;
  });

  const nestedTagTree = createMemo(() => buildNestedTagTree(vaultTags()));

  const allVaultProperties = createMemo(() => {
    if (!props.open || props.tab !== "properties") return [];
    return collectVaultPropertyUsage(structNodes());
  });

  const vaultProperties = createMemo(() => {
    const list = allVaultProperties();
    const q = propFilter().trim().toLowerCase();
    return q ? list.filter((p) => p.key.toLowerCase().includes(q)) : list;
  });

  async function handleDeleteComment(c: PageComment) {
    const replyCount = c.replies?.length ?? 0;
    const message =
      replyCount > 0
        ? `Delete this comment thread and its ${replyCount} ${replyCount === 1 ? "reply" : "replies"}?`
        : "Delete this comment thread?";
    if (props.askConfirm) {
      const ok = await props.askConfirm({
        title: "Delete comment thread?",
        message,
        confirmLabel: "Delete",
        danger: true,
      });
      if (!ok) return;
    } else if (typeof window !== "undefined" && typeof window.confirm === "function") {
      if (!window.confirm(message)) return;
    }
    commitComments(deletePageComment(comments(), c.id));
    props.onToast?.(
      replyCount > 0
        ? `Deleted comment thread (${replyCount} ${replyCount === 1 ? "reply" : "replies"})`
        : "Deleted comment thread",
      true,
      4000,
    );
  }

  async function submitPropertyRename(oldKey: string, nextKey: string) {
    const clean = nextKey.trim();
    if (!clean || clean === oldKey || !props.onRenameProperty || propRenameBusy()) return;
    const preview = previewVaultPropertyRename(props.allNodes, oldKey, clean);
    if (preview.affectedCount === 0) {
      setRenamingPropKey(null);
      return;
    }
    const policy = propRenameCollision();
    const edits = planVaultPropertyRename(props.allNodes, oldKey, clean, policy);
    if (edits.length === 0) {
      props.onToast?.(
        `All ${preview.collisionCount} ${preview.collisionCount === 1 ? "page already has" : "pages already have"} "${clean}" — choose Overwrite to replace existing values`,
        false,
        4000,
      );
      return;
    }
    const skippedCount = preview.affectedCount - edits.length;
    const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const message =
      preview.collisionCount === 0
        ? `Rename "${oldKey}" to "${clean}" on ${plural(edits.length, "page", "pages")}?`
        : policy === "skip"
          ? `Rename "${oldKey}" to "${clean}" on ${edits.length} of ${plural(preview.affectedCount, "affected page", "affected pages")}? ${plural(preview.collisionCount, "colliding page already has", "colliding pages already have")} "${clean}" and will be skipped so no values are lost.`
          : `Rename "${oldKey}" to "${clean}" on ${plural(edits.length, "affected page", "affected pages")}? ${plural(preview.collisionCount, "colliding page already has", "colliding pages already have")} "${clean}" — existing "${clean}" values on those pages will be overwritten.`;
    if (props.askConfirm) {
      const ok = await props.askConfirm({
        title: `Rename property "${oldKey}" → "${clean}"?`,
        message,
        confirmLabel:
          preview.collisionCount > 0 && policy === "overwrite"
            ? "Rename & Overwrite"
            : "Rename property",
        danger: preview.collisionCount > 0 && policy === "overwrite",
      });
      if (!ok) return;
    } else if (typeof window !== "undefined" && typeof window.confirm === "function") {
      if (!window.confirm(message)) return;
    }
    setPropRenameBusy(true);
    try {
      await props.onRenameProperty(edits, oldKey, clean, {
        skippedCount,
        collisionPolicy: policy,
      });
      setRenamingPropKey(null);
      setPropRenameDraft("");
      setPropRenameCollision("skip");
      if (expandedPropKey() === oldKey) setExpandedPropKey(clean);
    } finally {
      setPropRenameBusy(false);
    }
  }

  // Mini concentric SVG neighborhood for Local Graph tab (1–4 hop depth)
  const localGraphLayout = createMemo(() => {
    const center = props.currentNode;
    if (!center || !props.open || props.tab !== "graph") {
      return {
        nodes: [] as Array<{ id: number; node: TrackrNode; x: number; y: number; hop: number; kind: "in" | "out" | "both" | "hop" }>,
        edges: [] as Array<{ x1: number; y1: number; x2: number; y2: number; hop: number; kind: string }>,
      };
    }
    const depth = localGraphDepth();
    bodyLinksVersion();
    const full = buildWorkspaceGraph(props.allNodes, props.formsByModel);
    const sub = extractLocalSubgraph(full, center.id, depth);
    const nodeById = props.structuralNodesById ?? new Map(structNodes().map((n) => [n.id, n]));

    // BFS hop distances from center
    const hopMap = new Map<number, number>([[center.id, 0]]);
    const adj = new Map<number, number[]>();
    for (const e of sub.edges) {
      if (!adj.has(e.source)) adj.set(e.source, []);
      if (!adj.has(e.target)) adj.set(e.target, []);
      adj.get(e.source)!.push(e.target);
      adj.get(e.target)!.push(e.source);
    }
    const queue = [center.id];
    for (let i = 0; i < queue.length; i++) {
      const cur = queue[i];
      const curHop = hopMap.get(cur) ?? 0;
      for (const nb of adj.get(cur) ?? []) {
        if (!hopMap.has(nb)) {
          hopMap.set(nb, curHop + 1);
          queue.push(nb);
        }
      }
    }

    const inIds = new Set(backlinks().map((b) => b.node.id));
    const outIds = new Set(outgoingLinks().resolved.map((o) => o.node.id));

    const cx = 120;
    const cy = 104;
    const posMap = new Map<number, { x: number; y: number }>([[center.id, { x: cx, y: cy }]]);
    const layoutNodes: Array<{ id: number; node: TrackrNode; x: number; y: number; hop: number; kind: "in" | "out" | "both" | "hop" }> = [];

    const byHop = new Map<number, TrackrNode[]>();
    for (const v of sub.vertices) {
      if (v.id === center.id) continue;
      const nd = nodeById.get(v.id);
      if (!nd) continue;
      const hop = hopMap.get(v.id) ?? 1;
      const bucket = byHop.get(hop) ?? [];
      bucket.push(nd);
      byHop.set(hop, bucket);
    }

    const maxHopPresent = Math.max(1, ...Array.from(byHop.keys()));
    let remainingBudget = 28;
    for (let h = 1; h <= depth && remainingBudget > 0; h++) {
      const ring = (byHop.get(h) ?? []).slice(0, Math.min(remainingBudget, h === 1 ? 12 : 10));
      remainingBudget -= ring.length;
      const frac = maxHopPresent === 1 ? 1 : 0.48 + ((h - 1) / Math.max(1, maxHopPresent - 1)) * 0.48;
      const rx = Math.round(88 * frac);
      const ry = Math.round(76 * frac);
      const angleOffset = (h - 1) * 0.42;
      ring.forEach((nd, idx) => {
        const angle = (idx / Math.max(1, ring.length)) * Math.PI * 2 - Math.PI / 2 + angleOffset;
        const x = Math.round(cx + Math.cos(angle) * rx);
        const y = Math.round(cy + Math.sin(angle) * ry);
        posMap.set(nd.id, { x, y });
        const isIn = inIds.has(nd.id);
        const isOut = outIds.has(nd.id);
        const kind: "in" | "out" | "both" | "hop" =
          h > 1 ? "hop" : isIn && isOut ? "both" : isIn ? "in" : "out";
        layoutNodes.push({ id: nd.id, node: nd, x, y, hop: h, kind });
      });
    }

    const layoutEdges: Array<{ x1: number; y1: number; x2: number; y2: number; hop: number; kind: string }> = [];
    for (const e of sub.edges) {
      const p1 = posMap.get(e.source);
      const p2 = posMap.get(e.target);
      if (!p1 || !p2) continue;
      const maxH = Math.max(hopMap.get(e.source) ?? 1, hopMap.get(e.target) ?? 1);
      const isDirectBoth =
        (e.source === center.id && inIds.has(e.target) && outIds.has(e.target)) ||
        (e.target === center.id && inIds.has(e.source) && outIds.has(e.source));
      layoutEdges.push({
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
        hop: maxH,
        kind: isDirectBoth ? "both" : maxH > 1 ? "hop" : "direct",
      });
    }

    return { nodes: layoutNodes, edges: layoutEdges };
  });

  let activeResizeCleanup: (() => void) | null = null;
  onCleanup(() => {
    activeResizeCleanup?.();
    activeResizeCleanup = null;
  });

  function startResize(e: PointerEvent) {
    e.preventDefault();
    activeResizeCleanup?.();
    const startX = e.clientX;
    const startW = props.width;
    const onMove = (ev: PointerEvent) => {
      const next = Math.max(220, Math.min(460, Math.round(startW + (startX - ev.clientX))));
      props.onResizeWidth(next);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (activeResizeCleanup === cleanup) activeResizeCleanup = null;
    };
    const onUp = () => cleanup();
    activeResizeCleanup = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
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
        <div class="right-sidebar-tabs" role="tablist" aria-label="Inspector sections">
          <For each={RIGHT_SIDEBAR_GROUPS}>
            {(group) => {
              const isGroupActive = () => activeGroup().id === group.id;
              const badge = () =>
                group.id === "details" && openComments().length > 0
                  ? openComments().length
                  : null;
              return (
                <button
                  type="button"
                  role="tab"
                  aria-selected={isGroupActive() ? "true" : "false"}
                  class={isGroupActive() ? "right-sidebar-tab right-sidebar-group-tab active" : "right-sidebar-tab right-sidebar-group-tab"}
                  title={group.label}
                  aria-label={group.label}
                  onClick={() => selectGroup(group)}
                >
                  {renderInspectorIcon(group.iconTab)}
                  <span class="right-sidebar-group-label">{group.shortLabel}</span>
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
            title={`Close right sidebar (${hotkeyHint("toggleRightSidebar")})`}
            aria-label="Close right sidebar"
            onClick={() => props.onClose()}
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
              <line x1="4" y1="4" x2="12" y2="12" />
              <line x1="12" y1="4" x2="4" y2="12" />
            </svg>
          </button>
        </div>

        <Show when={activeGroup().tabs.length > 1}>
          <div class="right-sidebar-subtabs" role="tablist" aria-label={`${activeGroup().label} views`}>
            <For each={activeGroup().tabs}>
              {(sub) => {
                const subBadge = () =>
                  sub.id === "comments" && openComments().length > 0
                    ? openComments().length
                    : null;
                return (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={props.tab === sub.id ? "true" : "false"}
                    class={props.tab === sub.id ? "right-sidebar-subtab active" : "right-sidebar-subtab"}
                    onClick={() => props.onChangeTab(sub.id)}
                  >
                    <span>{sub.label}</span>
                    <Show when={subBadge()}>
                      {(cnt) => <span class="right-sidebar-subtab-count">{cnt()}</span>}
                    </Show>
                  </button>
                );
              }}
            </For>
          </div>
        </Show>

        <div class="right-sidebar-body">
          {/* 1. OUTLINE */}
          <Show when={props.tab === "outline"}>
            <div class="right-sidebar-section-title">
              Outline {headings().length > 0 ? `(${headings().length})` : ""}
            </div>
            <Show when={headings().length > 0}>
              <input
                type="search"
                class="input compact right-sidebar-filter"
                placeholder="Filter headings…"
                aria-label="Filter outline headings"
                value={outlineFilter()}
                onInput={(e) => setOutlineFilter(e.currentTarget.value)}
              />
            </Show>
            <Show
              when={filteredHeadings().length > 0}
              fallback={
                <div class="right-sidebar-empty">
                  {outlineFilter().trim() ? "No matching headings." : "No headings in this note yet."}
                </div>
              }
            >
              <div class="right-sidebar-list">
                <For each={filteredHeadings()}>
                  {(h) => {
                    const cleanText = () => stripInlineColorMarkup(h.text);
                    const isActive = () => {
                      const actLine = effectiveActiveHeadingLine();
                      if (actLine !== null) return actLine === h.lineIdx;
                      const actSlug = effectiveActiveHeadingSlug();
                      return actSlug !== null && actSlug === h.slug;
                    };
                    const isBookmarked = () => {
                      const nid = props.currentNode?.id;
                      if (!nid) return false;
                      const subpath = `#${h.text.trim()}`;
                      return rootBookmarks().some((b) =>
                        bookmarkMatchesKey(b, { kind: "heading", nodeId: nid, subpath }),
                      );
                    };
                    return (
                      <div class={isActive() ? "right-outline-row is-active" : "right-outline-row"}>
                        <button
                          type="button"
                          class={isActive() ? "right-outline-item is-active" : "right-outline-item"}
                          style={{
                            "padding-left": `${Math.max(0, h.level - minHeadingLevel()) * 12 + 8}px`,
                          }}
                          aria-current={isActive() ? "location" : undefined}
                          onClick={() => props.onJumpToHeading(h.text)}
                        >
                          {cleanText()}
                        </button>
                        <Show when={props.currentNode}>
                          {(cur) => (
                            <button
                              type="button"
                              class={isBookmarked() ? "right-outline-bm active" : "right-outline-bm"}
                              title={isBookmarked() ? "Remove heading bookmark" : "Bookmark this heading"}
                              aria-label={isBookmarked() ? `Remove bookmark for ${cleanText()}` : `Bookmark heading ${cleanText()}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleRootBookmark({
                                  kind: "heading",
                                  nodeId: cur().id,
                                  subpath: `#${h.text.trim()}`,
                                  label: cleanText(),
                                });
                              }}
                            >
                              {isBookmarked() ? "★" : "☆"}
                            </button>
                          )}
                        </Show>
                      </div>
                    );
                  }}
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
                        if (relAttachingKey() !== grp.key) return [];
                        const cq = relAttachQuery().trim().toLowerCase();
                        const matched = cq
                          ? grp.candidates.filter((c) => (c.title || "").toLowerCase().includes(cq))
                          : grp.candidates.slice();
                        matched.sort((a, b) =>
                          (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" }),
                        );
                        return matched.slice(0, 10);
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
                  {(bl) => {
                    const cardKey = `${bl.node.id}:${bl.via}:${bl.detail}`;
                    const snippetList = () => {
                      if (bl.snippets && bl.snippets.length > 0) return bl.snippets;
                      if (bl.snippet) return [{ snippet: bl.snippet, line: 0, matchedText: bl.detail }];
                      return [];
                    };
                    const isCollapsed = () => collapsedBacklinks().has(cardKey);
                    return (
                      <div class="right-link-card is-backlink" data-preview-node-id={bl.node.id}>
                        <div class="right-link-head">
                          <Show when={snippetList().length > 0}>
                            <button
                              type="button"
                              class="right-link-caret"
                              aria-label={isCollapsed() ? "Expand mentions" : "Collapse mentions"}
                              aria-expanded={!isCollapsed() ? "true" : "false"}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleBacklinkCollapsed(cardKey);
                              }}
                            >
                              {isCollapsed() ? "▸" : "▾"}
                            </button>
                          </Show>
                          <button
                            type="button"
                            class="right-link-title-btn"
                            onClick={(e) => {
                              if (e.metaKey || e.ctrlKey) props.onOpenNodeNewTab(bl.node);
                              else props.onOpenNode(bl.node);
                            }}
                          >
                            <span>{pageIcon(bl.node)}</span>{" "}
                            <span>{bl.node.title}</span>
                          </button>
                          <Show when={snippetList().length > 1}>
                            <span class="right-tag-count">{snippetList().length}</span>
                          </Show>
                        </div>
                        <Show when={snippetList().length > 0 && !isCollapsed()}>
                          <div class="right-link-snippets">
                            <For each={snippetList().slice(0, 5)}>
                              {(sn) => (
                                <button
                                  type="button"
                                  class="right-link-snippet-btn"
                                  onClick={(e) => {
                                    if (e.metaKey || e.ctrlKey) props.onOpenNodeNewTab(bl.node);
                                    else props.onOpenNode(bl.node);
                                  }}
                                >
                                  {renderSnippetHighlight(sn.snippet, sn.matchedText)}
                                </button>
                              )}
                            </For>
                            <Show when={snippetList().length > 5}>
                              <div class="right-link-sub">+{snippetList().length - 5} more in this note</div>
                            </Show>
                          </div>
                        </Show>
                        <Show when={snippetList().length === 0 && bl.detail}>
                          <div class="right-link-sub">{bl.detail}</div>
                        </Show>
                      </div>
                    );
                  }}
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

            <div class="right-sidebar-section-head" style="margin-top: 6px; margin-bottom: 2px">
              <button
                type="button"
                class="right-sidebar-section-toggle"
                style="margin-top: 0; padding: 4px 2px"
                onClick={() => setShowUnlinked((v) => !v)}
              >
                <span>{showUnlinked() ? "▾" : "▸"}</span>
                <span>Unlinked mentions{showUnlinked() ? ` (${unlinkedMentions().length})` : ""}</span>
              </button>
              <Show when={showUnlinked() && canEdit() && unlinkedMentions().length > 0}>
                <button
                  type="button"
                  class="ghost-pill"
                  title="Link all unlinked mentions to this page"
                  onClick={linkAllIncomingUnlinked}
                >
                  Link all
                </button>
              </Show>
            </div>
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
                          <div class="right-link-sub">
                            {renderSnippetHighlight(um.snippet, um.matchText)}
                          </div>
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

            {/* Outgoing Unlinked Mentions */}
            <div class="right-sidebar-section-head" style="margin-top: 8px; margin-bottom: 2px">
              <button
                type="button"
                class="right-sidebar-section-toggle"
                style="margin-top: 0; padding: 4px 2px"
                onClick={() => setShowOutgoingUnlinked((v) => !v)}
              >
                <span>{showOutgoingUnlinked() ? "▾" : "▸"}</span>
                <span>
                  Unlinked mentions
                  {showOutgoingUnlinked() ? ` (${outgoingUnlinkedMentions().length})` : ""}
                </span>
              </button>
              <Show when={showOutgoingUnlinked() && canEdit() && outgoingUnlinkedMentions().length > 0}>
                <button
                  type="button"
                  class="ghost-pill"
                  title="Convert all outgoing unlinked mentions in this note into [[wikilinks]]"
                  onClick={() => applyOutgoingLinks(outgoingUnlinkedMentions())}
                >
                  Link all
                </button>
              </Show>
            </div>
            <Show when={showOutgoingUnlinked()}>
              <Show
                when={outgoingUnlinkedMentions().length > 0}
                fallback={
                  <div class="right-sidebar-empty">
                    No unlinked mentions of other notes in this page.
                  </div>
                }
              >
                <div class="right-sidebar-list">
                  <For each={outgoingUnlinkedMentions()}>
                    {(om) => (
                      <div class="right-link-card is-unlinked">
                        <div class="right-link-head">
                          <button
                            type="button"
                            class="right-link-title-btn"
                            data-preview-node-id={om.targetNode.id}
                            onClick={(e) => {
                              if (e.metaKey || e.ctrlKey) props.onOpenNodeNewTab(om.targetNode);
                              else props.onOpenNode(om.targetNode);
                            }}
                          >
                            {pageIcon(om.targetNode)} {om.targetNode.title}
                          </button>
                          <Show when={canEdit()}>
                            <button
                              type="button"
                              class="ghost-pill"
                              title={`Link "${om.matchedText}" to [[${om.targetNode.title}]]`}
                              onClick={() => applyOutgoingLinks([om])}
                            >
                              Link
                            </button>
                          </Show>
                        </div>
                        <Show when={om.snippet}>
                          <div class="right-link-sub">
                            {renderSnippetHighlight(om.snippet, om.matchedText)}
                          </div>
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </Show>

          {/* 4. LOCAL GRAPH */}
          <Show when={props.tab === "graph"}>
            <div class="right-sidebar-section-head">
              <span class="right-sidebar-section-title" style="margin: 0">Local graph</span>
              <div class="row" style="gap: 4px; align-items: center">
                <div class="right-graph-depth" role="group" aria-label="Local graph depth">
                  <For each={[1, 2, 3, 4] as const}>
                    {(d) => (
                      <button
                        type="button"
                        class={localGraphDepth() === d ? "right-depth-btn active" : "right-depth-btn"}
                        title={`${d} ${d === 1 ? "hop" : "hops"}`}
                        onClick={() => setLocalGraphDepth(d)}
                      >
                        {d}
                      </button>
                    )}
                  </For>
                </div>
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
            </div>
            <Show
              when={props.currentNode}
              fallback={<div class="right-sidebar-empty">Open a page to inspect its local graph.</div>}
            >
              {(center) => (
                <div class="right-local-graph-wrap">
                  <svg class="right-local-graph-svg" viewBox="0 0 240 208">
                    <For each={localGraphLayout().edges}>
                      {(edge) => (
                        <line
                          x1={edge.x1}
                          y1={edge.y1}
                          x2={edge.x2}
                          y2={edge.y2}
                          class={`right-graph-edge kind-${edge.kind}`}
                          style={edge.hop > 1 ? { opacity: Math.max(0.28, 0.72 - edge.hop * 0.14) } : undefined}
                        />
                      )}
                    </For>
                    <For each={localGraphLayout().nodes}>
                      {(nb) => (
                        <g
                          class="right-graph-node"
                          onClick={(e) => {
                            if (e.metaKey || e.ctrlKey) props.onOpenNodeNewTab(nb.node);
                            else props.onOpenNode(nb.node);
                          }}
                        >
                          <circle
                            cx={nb.x}
                            cy={nb.y}
                            r={nb.hop === 1 ? 6 : Math.max(3.5, 6 - nb.hop * 0.8)}
                            class={`right-graph-dot kind-${nb.kind}`}
                            style={nb.hop > 1 ? { opacity: Math.max(0.48, 1 - nb.hop * 0.15) } : undefined}
                          />
                          <Show when={nb.hop <= 2 || localGraphLayout().nodes.length <= 16}>
                            <text x={nb.x} y={nb.y + 14} text-anchor="middle" class="right-graph-label">
                              {nb.node.title.length > 13 ? `${nb.node.title.slice(0, 12)}…` : nb.node.title}
                            </text>
                          </Show>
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
                    <span>● Current · {localGraphDepth()} {localGraphDepth() === 1 ? "hop" : "hops"}</span>
                    <span class="muted">{localGraphLayout().nodes.length} connected</span>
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
                              title="Delete comment"
                              aria-label="Delete comment"
                              onClick={() => void handleDeleteComment(c)}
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

          {/* 6. VAULT TAGS (Nested #parent/child tree) */}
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
              when={nestedTagTree().length > 0}
              fallback={<div class="right-sidebar-empty">No #tags in this vault yet.</div>}
            >
              {(() => {
                const renderTagNode = (node: NestedTagNode, depth: number) => {
                  const hasChildren = node.children.length > 0;
                  const isFiltering = () => tagFilter().trim().length > 0;
                  const isCollapsed = () =>
                    !isFiltering() && collapsedTags().has(node.fullTag.toLowerCase());
                  return (
                    <div class="right-tag-branch">
                      <div
                        class="right-tag-tree-row"
                        style={{ "padding-left": `${depth * 12 + 2}px` }}
                      >
                        <Show
                          when={hasChildren}
                          fallback={<span class="right-tag-caret-spacer" aria-hidden="true" />}
                        >
                          <button
                            type="button"
                            class="right-tag-caret"
                            aria-label={isCollapsed() ? `Expand #${node.fullTag}` : `Collapse #${node.fullTag}`}
                            aria-expanded={!isCollapsed() ? "true" : "false"}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleTagCollapsed(node.fullTag);
                            }}
                          >
                            {isCollapsed() ? "▸" : "▾"}
                          </button>
                        </Show>
                        <button
                          type="button"
                          class="right-tag-row"
                          title={`Search #${node.fullTag}${hasChildren ? ` (${node.totalCount} total)` : ""}`}
                          onClick={() => props.onClickTag(node.fullTag)}
                        >
                          <span class="right-tag-name">
                            {depth === 0 ? `#${node.segment}` : node.segment}
                          </span>
                          <span class="right-tag-count">{node.totalCount}</span>
                        </button>
                      </div>
                      <Show when={hasChildren && !isCollapsed()}>
                        <div class="right-tag-children">
                          <For each={node.children}>
                            {(child) => renderTagNode(child, depth + 1)}
                          </For>
                        </div>
                      </Show>
                    </div>
                  );
                };
                return (
                  <div class="right-sidebar-list right-tag-tree">
                    <For each={nestedTagTree()}>{(node) => renderTagNode(node, 0)}</For>
                  </div>
                );
              })()}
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
                                setPropRenameCollision("skip");
                              }}
                            >
                              ✎
                            </button>
                          </Show>
                        </div>
                        <Show when={isRenaming()}>
                          {(() => {
                            const draftClean = () => propRenameDraft().trim();
                            const preview = createMemo(() =>
                              draftClean() && draftClean() !== prop.key
                                ? previewVaultPropertyRename(props.allNodes, prop.key, draftClean())
                                : null,
                            );
                            return (
                              <form
                                class="right-prop-rename-form"
                                style="flex-direction: column; align-items: stretch; gap: 6px"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void submitPropertyRename(prop.key, propRenameDraft());
                                }}
                              >
                                <div class="row" style="gap: 4px; align-items: center">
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
                                    disabled={!draftClean() || draftClean() === prop.key || propRenameBusy()}
                                  >
                                    {propRenameBusy() ? "…" : "Apply"}
                                  </button>
                                  <button
                                    type="button"
                                    class="btn compact"
                                    aria-label="Cancel rename"
                                    onClick={() => setRenamingPropKey(null)}
                                  >
                                    ×
                                  </button>
                                </div>
                                <Show when={preview()}>
                                  {(pv) => (
                                    <div class="right-prop-rename-preview" style="display: flex; flex-direction: column; gap: 4px; font-size: 11.5px">
                                      <div class="muted">
                                        Affects {pv().affectedCount} {pv().affectedCount === 1 ? "page" : "pages"}
                                        <Show when={pv().collisionCount > 0}>
                                          {" · "}
                                          <strong style="color: var(--danger, #e5484d)">
                                            {pv().collisionCount} already {pv().collisionCount === 1 ? "has" : "have"} &ldquo;{draftClean()}&rdquo;
                                          </strong>
                                        </Show>
                                      </div>
                                      <Show when={pv().collisionCount > 0}>
                                        <label class="row" style="gap: 6px; align-items: center">
                                          <span class="muted">On collision:</span>
                                          <select
                                            class="input compact"
                                            style="flex: 1; font-size: 11.5px; padding: 2px 6px"
                                            value={propRenameCollision()}
                                            onChange={(e) =>
                                              setPropRenameCollision(
                                                e.currentTarget.value as PropertyRenameCollisionPolicy,
                                              )
                                            }
                                          >
                                            <option value="skip">Skip colliding (keep both values)</option>
                                            <option value="overwrite">Overwrite existing &ldquo;{draftClean()}&rdquo;</option>
                                          </select>
                                        </label>
                                      </Show>
                                    </div>
                                  )}
                                </Show>
                              </form>
                            );
                          })()}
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
