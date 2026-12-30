// Note Composer & vault navigation actions extracted from App.tsx:
// Extract selection/heading to a new page, Merge page into another (with
// collection/block/child guards + incoming wikilink rewrite), and Reveal in sidebar.

import { createSignal, onSettled, type Accessor } from "solid-js";
import {
  isSidebarHidden,
  type PageBlock,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { canEdit, VIEW_ONLY_MESSAGE } from "./access";
import { parseWikilinkRef } from "../markdownLeaf";
import {
  dispatchPaneEditorCommand,
  OPEN_EXTRACT_EVENT,
  type OpenExtractDetail,
} from "../editor/editorCommands";
import {
  applyExtractReplacement,
  buildMergedBody,
  checkMergeSourceSafety,
  type ExtractPlan,
} from "../editor/noteComposer";
import type { NoteComposerState } from "../modals/NoteComposerModal";
import { isRow } from "../pageView";
import type { NodesUpdate } from "./workspaceHelpers";

export interface NoteComposerActionDeps {
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  nodes: Accessor<TrackrNode[]>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  allBlocks: Accessor<PageBlock[]>;
  setNodes: (next: NodesUpdate) => void;
  bodyOf: (nodeId: number) => string | undefined;
  sidebarCollapsed: Accessor<boolean>;
  setSidebarCollapsed: (next: boolean) => void;
  zenMode: Accessor<boolean>;
  setZenMode: (next: boolean) => void;
  expandAncestorsInSidebar: (nodeId: number | null) => void;
  markLocalMutation: () => void;
  openNode: (n: TrackrNode) => void;
  clearPeek: () => void;
  handleQuickBodyChange: (node: TrackrNode, body: string) => Promise<void>;
  handleDeletePageNode: (node: TrackrNode) => Promise<void>;
  rewriteIncomingWikilinks: (
    oldTitle: string,
    newTitle: string,
  ) => Promise<{ ids: number[]; links: number; skipped: number }>;
  showToast: (msg: string, canUndo?: boolean, durationMs?: number) => void;
}

export function createNoteComposerActions(deps: NoteComposerActionDeps) {
  const {
    workspace,
    client,
    nodes,
    nodesById,
    allBlocks,
    setNodes,
    bodyOf,
    sidebarCollapsed,
    setSidebarCollapsed,
    zenMode,
    setZenMode,
    expandAncestorsInSidebar,
    markLocalMutation,
    openNode,
    clearPeek,
    handleQuickBodyChange,
    handleDeletePageNode,
    rewriteIncomingWikilinks,
    showToast,
  } = deps;

  const [composerModal, setComposerModal] = createSignal<NoteComposerState | null>(null);
  const [openTasksOpen, setOpenTasksOpen] = createSignal(false);
  const [unresolvedLinksOpen, setUnresolvedLinksOpen] = createSignal(false);

  onSettled(() => {
    const onOpenExtract = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenExtractDetail>).detail;
      if (!detail || !detail.plan) return;
      const src = nodesById().get(detail.nodeId);
      if (!src) return;
      setComposerModal({
        mode: "extract",
        sourceNode: src,
        plan: detail.plan,
        fromPeek: detail.fromPeek,
      });
    };
    window.addEventListener(OPEN_EXTRACT_EVENT, onOpenExtract);
    return () => window.removeEventListener(OPEN_EXTRACT_EVENT, onOpenExtract);
  });

  function revealNodeInSidebar(node: TrackrNode) {
    const byId = nodesById();
    let target: TrackrNode | null = node;
    let guard = 0;
    while (target && (isRow(target) || isSidebarHidden(target)) && guard < 32) {
      target = target.parent_id !== null ? (byId.get(target.parent_id) ?? null) : null;
      guard++;
    }
    if (!target) {
      showToast(`"${node.title || "Untitled"}" is hidden from the sidebar`);
      return;
    }
    if (zenMode()) setZenMode(false);
    if (sidebarCollapsed()) setSidebarCollapsed(false);
    expandAncestorsInSidebar(target.parent_id);
    const targetId = target.id;
    const isParentFallback = target.id !== node.id;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(`[data-sidebar-node-id="${targetId}"]`);
        if (el) {
          el.scrollIntoView({ block: "center", behavior: "smooth" });
          el.classList.remove("sidebar-reveal-flash");
          void el.offsetWidth;
          el.classList.add("sidebar-reveal-flash");
          window.setTimeout(() => el.classList.remove("sidebar-reveal-flash"), 1200);
        }
      });
    });
    if (isParentFallback) {
      showToast(`Revealed parent "${target.title || "Untitled"}" in sidebar`);
    }
  }

  async function handleExtractToPage(opts: {
    sourceNode: TrackrNode;
    plan: ExtractPlan;
    title: string;
    asEmbed: boolean;
    openAfter: boolean;
    fromPeek?: boolean;
  }) {
    const ws = workspace();
    if (!ws) return;
    const cleanTitle = opts.title.trim();
    if (!cleanTitle) return;
    const created = await client().createNode(ws.id, {
      title: cleanTitle,
      parent_id: opts.sourceNode.id,
      body_md: opts.plan.extractedBody,
      models: [],
      props: {},
    });
    markLocalMutation();
    setNodes((prev) => [...prev, created]);
    expandAncestorsInSidebar(opts.sourceNode.id);

    const ref = opts.asEmbed ? `![[${cleanTitle}]]` : `[[${cleanTitle}]]`;
    const applied = dispatchPaneEditorCommand("composer:apply-extract", opts.fromPeek, {
      extractReplace: { from: opts.plan.from, to: opts.plan.to, replacement: ref },
    });
    if (!applied.handled) {
      const curBody = bodyOf(opts.sourceNode.id) ?? opts.sourceNode.body_md;
      const nextBody = applyExtractReplacement(curBody, opts.plan, cleanTitle, opts.asEmbed);
      void handleQuickBodyChange(opts.sourceNode, nextBody);
    }
    if (opts.openAfter) {
      if (opts.fromPeek) clearPeek();
      openNode(created);
    }
    showToast(`Extracted to "${created.title}"`);
  }

  async function handleMergeIntoPage(opts: {
    sourceNode: TrackrNode;
    targetNode: TrackrNode;
    addHeading: boolean;
    rewriteLinks: boolean;
    fromPeek?: boolean;
  }) {
    const ws = workspace();
    if (!ws) return;
    const safety = checkMergeSourceSafety(opts.sourceNode, nodes(), allBlocks());
    if (!safety.ok) {
      throw new Error(safety.reason);
    }
    let sourceBody = bodyOf(opts.sourceNode.id) ?? opts.sourceNode.body_md;
    let targetBody = bodyOf(opts.targetNode.id) ?? opts.targetNode.body_md;
    if (opts.sourceNode.body_omitted) {
      try {
        sourceBody = (await client().getNode(ws.id, opts.sourceNode.id)).body_md;
      } catch {
        // fall back to cached body
      }
    }
    if (opts.targetNode.body_omitted) {
      try {
        targetBody = (await client().getNode(ws.id, opts.targetNode.id)).body_md;
      } catch {
        // fall back to cached body
      }
    }
    const mergedBody = buildMergedBody(
      targetBody,
      opts.sourceNode.title,
      sourceBody,
      opts.addHeading,
    );
    await handleQuickBodyChange(opts.targetNode, mergedBody);
    let rewrittenCount = 0;
    if (opts.rewriteLinks && opts.sourceNode.title.trim()) {
      const res = await rewriteIncomingWikilinks(opts.sourceNode.title, opts.targetNode.title);
      rewrittenCount = res.links;
    }
    if (opts.fromPeek) clearPeek();
    openNode(opts.targetNode);
    await handleDeletePageNode(opts.sourceNode);
    showToast(
      rewrittenCount > 0
        ? `Merged "${opts.sourceNode.title}" into "${opts.targetNode.title}" · updated ${rewrittenCount} link${rewrittenCount === 1 ? "" : "s"}`
        : `Merged "${opts.sourceNode.title}" into "${opts.targetNode.title}"`,
    );
  }

  async function createStubNotes(
    items: { title: string; parentId: number | null; props?: Record<string, PropValue> }[],
    opts?: { openFirst?: boolean; quiet?: boolean },
  ): Promise<TrackrNode[]> {
    if (!canEdit()) {
      showToast(VIEW_ONLY_MESSAGE);
      return [];
    }
    const ws = workspace();
    if (!ws || items.length === 0) return [];

    const { hasMatchingVaultTitle, isValidWikilinkStubTitle } = await import("../vaultGraph");
    const existing = nodes();
    const seenKeys = new Set<string>();
    const created: TrackrNode[] = [];
    let skipped = 0;

    for (const item of items) {
      const clean = item.title.trim();
      const key = clean.toLowerCase();
      if (!isValidWikilinkStubTitle(clean) || seenKeys.has(key) || hasMatchingVaultTitle(clean, existing)) {
        skipped++;
        continue;
      }
      seenKeys.add(key);
      try {
        const node = await client().createNode(ws.id, {
          title: clean,
          parent_id: item.parentId,
          body_md: `# ${clean}\n\n`,
          ...(item.props && Object.keys(item.props).length > 0 ? { props: item.props } : {}),
        });
        created.push(node);
      } catch (e) {
        if (!opts?.quiet) {
          showToast(e instanceof Error ? e.message : `Failed to create [[${clean}]]`);
        }
      }
    }

    if (created.length > 0) {
      markLocalMutation();
      setNodes((prev) => [...prev, ...created]);
      if (opts?.openFirst) {
        clearPeek();
        openNode(created[0]);
      }
      if (!opts?.quiet) {
        if (created.length === 1) {
          showToast(`Created stub [[${created[0].title}]]`);
        } else {
          showToast(
            `Created ${created.length} stub notes${skipped > 0 ? ` (${skipped} already existed)` : ""}`,
          );
        }
      }
    } else if (!opts?.quiet && skipped > 0) {
      showToast(items.length === 1 ? `[[${items[0].title.trim()}]] already exists` : "All selected links already exist");
    }
    return created;
  }

  async function createStubFromCursor(sourceNode: TrackrNode, fromPeek: boolean) {
    if (!canEdit()) {
      showToast(VIEW_ONLY_MESSAGE);
      return;
    }
    const res = dispatchPaneEditorCommand("link:inspect", fromPeek);
    const hit = res.linkHit;
    if (!hit || hit.kind !== "wikilink") {
      showToast("Place the cursor on an unresolved [[wikilink]] first");
      return;
    }
    const ref = parseWikilinkRef(hit.target);
    const clean = ref.page.trim();
    const { hasMatchingVaultTitle, isValidWikilinkStubTitle, resolveSafeStubParentId } =
      await import("../vaultGraph");
    if (!isValidWikilinkStubTitle(clean)) {
      showToast("Link under cursor is not a page wikilink");
      return;
    }
    if (hasMatchingVaultTitle(clean, nodes())) {
      showToast(`[[${clean}]] already exists`);
      return;
    }
    const parentId = resolveSafeStubParentId(sourceNode, nodes());
    await createStubNotes([{ title: clean, parentId }]);
  }

  return {
    composerModal,
    setComposerModal,
    openTasksOpen,
    setOpenTasksOpen,
    unresolvedLinksOpen,
    setUnresolvedLinksOpen,
    revealNodeInSidebar,
    handleExtractToPage,
    handleMergeIntoPage,
    createStubNotes,
    createStubFromCursor,
  };
}
