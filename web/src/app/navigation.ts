// Opening things: pages, collections and wikilinks in the current tab, a new
// tab or the split pane, the peek card, and back/forward jumps. A tab shows
// one page, so opening a page puts that page in the tab, whatever its view.

import { createMemo, createSignal, type Accessor, type Setter } from "solid-js";
import { encodeFlatDcf, getNodeTitleMap, parseFlatDcf, type PageBlock, type TrackrClient, type TrackrNode, type Workspace } from "../api";
import { parseWikilinkRef } from "../markdownHelpers";
import type { OpenDisplayMode } from "../NodePageView";
import type { ContainerTab, WorkspaceTab } from "../workspacePrefs";
import type { PeekState } from "./modalState";
import { buildTabSpecForNode, type NodesUpdate } from "./workspaceHelpers";
import { PAGE_TILE, pageTileTargetId } from "../pageTile";
import { isCollectionPage, isRow } from "../pageView";
import {
  markFreshNamedPage,
  mergeResolvedOptimisticNode,
  registerOptimisticCreate,
} from "./optimisticNodes";

export interface NavigationDeps {
  patchFocusedPaneTab: (patch: Partial<Omit<WorkspaceTab, "id">>) => void;
  openInNewTab: (opts: { containerId: number; containerTab?: ContainerTab; expandedBlockId?: number | null; graphFocusNodeId?: number | null; afterTabId?: string; }) => void;
  openTargetInSplit: (spec: Omit<WorkspaceTab, "id">, _replaceCurrentSplit?: boolean) => void;
  setPeekState: Setter<PeekState | null>;
  patchActiveTab: (patch: Partial<Omit<WorkspaceTab, "id">>) => void;
  recordRecent: (id: number) => void;
  splitTabId: Accessor<string | null>;
  activePane: Accessor<"primary" | "split">;
  workspace: Accessor<Workspace | null>;
  nodes: Accessor<TrackrNode[]>;
  client: () => TrackrClient;
  setNodes: (next: NodesUpdate) => void;
  commitBlock: (b: PageBlock, recordHistory?: boolean) => Promise<void>;
  peekState: Accessor<PeekState | null>;
  peekNode: () => TrackrNode | null;
  setPaletteOpen: (open: boolean) => void;
  activeTab: () => WorkspaceTab | null;
  focusedTab?: () => WorkspaceTab | null;
  setPendingHeadingTarget: Setter<{ nodeId: number; heading: string; } | null>;
  currentPage: Accessor<TrackrNode | null>;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: Setter<string>;
  setPeekReturnFocusEl: (el: HTMLElement) => void;
  takeOptimisticId?: () => number;
  reconcileOptimisticNodeId?: (oldId: number, newId: number) => void;
  markLocalMutation?: () => void;
  replaceNextHashUpdate?: () => void;
}

export function createNavigationActions(deps: NavigationDeps) {
  const {
    patchFocusedPaneTab, openInNewTab, openTargetInSplit,
    setPeekState, patchActiveTab, recordRecent, splitTabId, activePane, workspace,
    nodes, client, setNodes,
    commitBlock, peekState, peekNode, setPaletteOpen,
    activeTab, focusedTab, setPendingHeadingTarget, currentPage, showToast,
    setGlobalError, setPeekReturnFocusEl,
    takeOptimisticId, reconcileOptimisticNodeId, markLocalMutation, replaceNextHashUpdate,
  } = deps;

  function openCollectionInCurrentTab(blk: PageBlock) {
    patchFocusedPaneTab({
      containerId: blk.container_id,
      containerTab: "page",
      expandedBlockId: blk.id,
      openNodeId: null,
    });
  }

  function openCollectionInNewTab(blk: PageBlock) {
    openInNewTab({
      containerId: blk.container_id,
      containerTab: "page",
      expandedBlockId: blk.id,
      afterTabId: activeTab()?.id,
    });
  }

  function openCollectionInSplit(blk: PageBlock, replaceCurrentSplit = false) {
    openTargetInSplit(
      {
        containerId: blk.container_id,
        containerTab: "page",
        expandedBlockId: blk.id,
        openNodeId: null,
      },
      replaceCurrentSplit,
    );
  }

  function openNodeInSplit(n: TrackrNode, replaceCurrentSplit = false) {
    openTargetInSplit(buildTabSpecForNode(n), replaceCurrentSplit);
  }

  // Back / forward history per pane (primary & split).
  const navStacks: Record<"primary" | "split", { stack: number[]; idx: number }> = {
    primary: { stack: [], idx: -1 },
    split: { stack: [], idx: -1 },
  };
  let navJumping = false;
  const [navRev, setNavRev] = createSignal(0);

  function activeNavPane(): "primary" | "split" {
    return splitTabId() && activePane() === "split" ? "split" : "primary";
  }

  function syncNavFlags() {
    setNavRev((r) => r + 1);
  }

  const canGoBack = createMemo(() => {
    navRev();
    return navStacks[activeNavPane()].idx > 0;
  });

  const canGoForward = createMemo(() => {
    navRev();
    const h = navStacks[activeNavPane()];
    return h.idx >= 0 && h.idx < h.stack.length - 1;
  });

  function replaceNavHistoryId(oldId: number, newId: number) {
    if (oldId === newId) return;
    navStacks.primary.stack = navStacks.primary.stack.map((id) => (id === oldId ? newId : id));
    navStacks.split.stack = navStacks.split.stack.map((id) => (id === oldId ? newId : id));
  }

  function recordNavJump(pageId: number, pane: "primary" | "split" = activeNavPane()) {
    if (navJumping) return;
    const h = navStacks[pane];
    if (h.stack[h.idx] === pageId) return;
    h.stack = [...h.stack.slice(0, h.idx + 1), pageId].slice(-50);
    h.idx = h.stack.length - 1;
    syncNavFlags();
  }

  function applyNavJump(pageId: number, pane: "primary" | "split") {
    navJumping = true;
    replaceNextHashUpdate?.();
    try {
      setPeekState(null);
      const patch = {
        containerId: pageId,
        expandedBlockId: null,
        containerTab: "page" as const,
      };
      if (pane === "split") patchFocusedPaneTab(patch);
      else patchActiveTab(patch);
    } finally {
      navJumping = false;
    }
  }

  function navJumpBack() {
    const pane = activeNavPane();
    const h = navStacks[pane];
    if (h.idx <= 0) return;
    h.idx -= 1;
    syncNavFlags();
    const target = h.stack[h.idx];
    if (target !== undefined) applyNavJump(target, pane);
  }

  function navJumpForward() {
    const pane = activeNavPane();
    const h = navStacks[pane];
    if (h.idx >= h.stack.length - 1) return;
    h.idx += 1;
    syncNavFlags();
    const target = h.stack[h.idx];
    if (target !== undefined) applyNavJump(target, pane);
  }

  function openNodeInNewTab(n: TrackrNode) {
    openInNewTab({
      containerId: n.id,
      containerTab: "page",
      expandedBlockId: null,
      afterTabId: activeTab()?.id,
    });
  }

  async function openDocTileAsPage(b: PageBlock, inNewTab = false) {
    const ws = workspace();
    if (!ws) return;
    const cfg = parseFlatDcf(b.config_dcf);
    let nodeId = pageTileTargetId(cfg);
    let targetNode = nodeId > 0 ? nodes().find((n) => n.id === nodeId) : undefined;
    if (!targetNode) {
      const created = await client().createNode(ws.id, {
        title: cfg.title || "Notes",
        parent_id: b.container_id,
        body_md: "",
      });
      setNodes((prev) => [...prev, created]);
      targetNode = created;
      cfg.node_id = String(created.id);
      await commitBlock({ ...b, kind: PAGE_TILE, config_dcf: encodeFlatDcf(cfg) }, false);
    }
    if (inNewTab) openNodeInNewTab(targetNode);
    else openNode(targetNode);
  }

  function openNodeFromCollection(
    node: TrackrNode,
    block: PageBlock,
    mode: OpenDisplayMode,
    rowOrder?: number[],
  ) {
    // Any page can show in a peek; "full" opens it in the tab.
    if (mode === "full") {
      setPeekState(null);
      openNode(node);
      return;
    }
    if (peekState() === null) {
      // Prefer the inline collection wrapper for `block.id` when opening from a collection
      // so closing Peek via Escape returns focus cleanly to that table/view instead of jumping
      // back to `.cm-content` or the top of the page.
      const colWrap = document.querySelector<HTMLElement>(
        `.base-wrap[data-collection-block-id="${block.id}"]`,
      );
      const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const retEl =
        (activeEl && colWrap && colWrap.contains(activeEl) ? activeEl : null) ??
        colWrap ??
        activeEl;
      if (retEl) setPeekReturnFocusEl(retEl);
    }
    setPeekState({ nodeId: node.id, mode, sourceBlockId: block.id, rowOrder });
  }

  function handleChangePeekMode(nextMode: OpenDisplayMode) {
    const ps = peekState();
    const pn = peekNode();
    if (!ps || !pn) return;
    if (nextMode === "full") {
      setPeekState(null);
      openNode(pn);
    } else {
      setPeekState((cur) => (cur ? { ...cur, mode: nextMode } : null));
    }
  }

  // Shows the page in the focused pane's tab (or opens an adjacent tab if the active tab is pinned).
  function openNode(n: TrackrNode, opts?: { skipNavRecord?: boolean }) {
    setPaletteOpen(false);
    setPeekState(null);
    recordRecent(n.id);
    const page = { containerId: n.id, containerTab: "page" as const, expandedBlockId: null };
    if (splitTabId() && activePane() === "split") {
      const prevSplit = focusedTab?.();
      if (!opts?.skipNavRecord && prevSplit && prevSplit.containerId && navStacks.split.stack.length === 0) {
        recordNavJump(prevSplit.containerId, "split");
      }
      patchFocusedPaneTab(page);
      if (!opts?.skipNavRecord) recordNavJump(n.id, "split");
      return;
    }
    const prevTab = activeTab();
    if (prevTab?.pinned && prevTab.containerId !== n.id) {
      openInNewTab({
        containerId: n.id,
        containerTab: "page",
        expandedBlockId: null,
        afterTabId: prevTab.id,
      });
      if (!opts?.skipNavRecord) recordNavJump(n.id, "primary");
      return;
    }
    if (!opts?.skipNavRecord && prevTab && navStacks.primary.stack.length === 0) {
      recordNavJump(prevTab.containerId, "primary");
    }
    patchActiveTab(page);
    if (!opts?.skipNavRecord) recordNavJump(n.id, "primary");
  }

  async function openWikilink(targetTitle: string, inNewTab = false) {
    const ref = parseWikilinkRef(targetTitle);
    const clean = ref.page.trim();
    if (!clean) return;
    const found =
      nodes().find((n) => n.title.trim().toLowerCase() === clean.toLowerCase()) ??
      getNodeTitleMap(nodes()).get(clean.toLowerCase());
    if (found) {
      if (ref.heading) {
        setPendingHeadingTarget({ nodeId: found.id, heading: ref.heading });
      } else {
        setPendingHeadingTarget(null);
      }
      if (inNewTab) openNodeInNewTab(found);
      else openNode(found);
      return;
    }
    const ws = workspace();
    const cur = currentPage();
    if (!ws) return;
    // Never parent a newly created wikilink page directly under a Collection page
    // or inside a Collection row (which would leak it into that collection's rows).
    let targetParentId: number | null = null;
    if (cur) {
      const byId = new Map(nodes().map((n) => [n.id, n]));
      let walk: TrackrNode | undefined = cur;
      let guard = 0;
      while (walk && guard < 32) {
        if (!isCollectionPage(walk) && !isRow(walk)) {
          targetParentId = walk.id;
          break;
        }
        walk = walk.parent_id !== null ? byId.get(walk.parent_id) : undefined;
        guard++;
      }
    }
    const initialBody = `# ${clean}\n\n`;
    if (takeOptimisticId) {
      const tempId = takeOptimisticId();
      const optimistic: TrackrNode = {
        id: tempId,
        workspace_id: ws.id,
        parent_id: targetParentId,
        kind: "page",
        title: clean,
        body_md: initialBody,
        view_mode: "",
        updated_at: new Date().toISOString(),
        models: [],
        props: {},
      };
      markFreshNamedPage(tempId);
      setNodes((prev) => [...prev, optimistic]);
      markLocalMutation?.();
      showToast(`Created [[${clean}]]`);
      if (inNewTab) openNodeInNewTab(optimistic);
      else openNode(optimistic);

      const createPromise = client()
        .createNode(ws.id, {
          title: clean,
          parent_id: targetParentId,
          body_md: initialBody,
        })
        .then((created) => {
          setNodes((prev) =>
            prev.map((n) => (n.id === tempId ? mergeResolvedOptimisticNode(n, optimistic, created) : n)),
          );
          reconcileOptimisticNodeId?.(tempId, created.id);
          return created.id;
        })
        .catch((e) => {
          setNodes((prev) => prev.filter((n) => n.id !== tempId));
          setGlobalError(e instanceof Error ? e.message : String(e));
          return null;
        });
      registerOptimisticCreate(tempId, createPromise);
      await createPromise;
      return;
    }
    try {
      const created = await client().createNode(ws.id, {
        title: clean,
        parent_id: targetParentId,
        body_md: initialBody,
      });
      markFreshNamedPage(created.id);
      setNodes((prev) => [...prev, created]);
      showToast(`Created [[${clean}]]`);
      if (inNewTab) openNodeInNewTab(created);
      else openNode(created);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  return {
    openCollectionInCurrentTab, openCollectionInNewTab, openCollectionInSplit, openNodeInSplit,
    navJumpBack, navJumpForward, canGoBack, canGoForward, replaceNavHistoryId,
    openNodeInNewTab, openDocTileAsPage,
    openNodeFromCollection, handleChangePeekMode, openNode, openWikilink,
  };
}
