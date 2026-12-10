// Opening things: pages, collections and wikilinks in the current tab, a new
// tab or the split pane, the peek card, and back/forward jumps. A tab shows
// one page, so opening a page puts that page in the tab, whatever its view.

import type { Accessor, Setter } from "solid-js";
import { encodeFlatDcf, parseFlatDcf, type ContainerBlock, type TrackrClient, type TrackrNode, type Workspace } from "../api";
import { parseWikilinkRef } from "../markdownHelpers";
import type { OpenDisplayMode } from "../NodePageView";
import { isCollectionPage } from "../pageView";
import type { ContainerTab, WorkspaceTab } from "../workspacePrefs";
import type { PeekState } from "./modalState";
import { buildTabSpecForNode, type NodesUpdate } from "./workspaceHelpers";
import { PAGE_TILE, pageTileTargetId } from "../pageTile";

export interface NavigationDeps {
  patchFocusedPaneTab: (patch: Partial<Omit<WorkspaceTab, "id">>) => void;
  openInNewTab: (opts: { containerId: number; containerTab?: ContainerTab; expandedBlockId?: number | null; browseBaseModel?: string; graphFocusNodeId?: number | null; }) => void;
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
  commitBlock: (b: ContainerBlock, recordHistory?: boolean) => Promise<void>;
  isLayoutSurface: (n: TrackrNode, sourceBlockId?: number) => boolean;
  peekState: Accessor<PeekState | null>;
  peekNode: () => TrackrNode | null;
  setPaletteOpen: (open: boolean) => void;
  activeTab: () => WorkspaceTab | null;
  setPendingHeadingTarget: Setter<{ nodeId: number; heading: string; } | null>;
  currentPage: Accessor<TrackrNode | null>;
  canvasBlocksForNode: (nodeId: number) => ContainerBlock[];
  setAllBlocks: Setter<ContainerBlock[]>;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: Setter<string>;
  setPeekReturnFocusEl: (el: HTMLElement) => void;
}

export function createNavigationActions(deps: NavigationDeps) {
  const {
    patchFocusedPaneTab, openInNewTab, openTargetInSplit,
    setPeekState, patchActiveTab, recordRecent, splitTabId, activePane, workspace,
    nodes, client, setNodes,
    commitBlock, isLayoutSurface, peekState, peekNode, setPaletteOpen,
    activeTab, setPendingHeadingTarget, currentPage, canvasBlocksForNode, setAllBlocks, showToast,
    setGlobalError, setPeekReturnFocusEl,
  } = deps;

  function openCollectionInCurrentTab(blk: ContainerBlock) {
    patchFocusedPaneTab({
      containerId: blk.container_id,
      containerTab: "layout",
      expandedBlockId: blk.id,
      openNodeId: null,
    });
  }

  function openCollectionInNewTab(blk: ContainerBlock) {
    openInNewTab({
      containerId: blk.container_id,
      containerTab: "layout",
      expandedBlockId: blk.id,
    });
  }

  function openCollectionInSplit(blk: ContainerBlock, replaceCurrentSplit = false) {
    openTargetInSplit(
      {
        containerId: blk.container_id,
        containerTab: "layout",
        expandedBlockId: blk.id,
        openNodeId: null,
        browseBaseModel: "",
      },
      replaceCurrentSplit,
    );
  }

  function openNodeInSplit(n: TrackrNode, replaceCurrentSplit = false) {
    openTargetInSplit(buildTabSpecForNode(n), replaceCurrentSplit);
  }

  // Back / forward history of the pages the primary tab showed.
  let navHistory: number[] = [];
  let navHistoryIdx = -1;
  let navJumping = false;

  function recordNavJump(pageId: number) {
    if (navJumping) return;
    if (navHistory[navHistoryIdx] === pageId) return;
    navHistory = [...navHistory.slice(0, navHistoryIdx + 1), pageId].slice(-50);
    navHistoryIdx = navHistory.length - 1;
  }

  function applyNavJump(pageId: number) {
    navJumping = true;
    try {
      setPeekState(null);
      patchActiveTab({
        containerId: pageId,
        expandedBlockId: null,
        containerTab: "layout",
      });
    } finally {
      navJumping = false;
    }
  }

  function navJumpBack() {
    if (navHistoryIdx <= 0) return;
    navHistoryIdx -= 1;
    const target = navHistory[navHistoryIdx];
    if (target !== undefined) applyNavJump(target);
  }

  function navJumpForward() {
    if (navHistoryIdx >= navHistory.length - 1) return;
    navHistoryIdx += 1;
    const target = navHistory[navHistoryIdx];
    if (target !== undefined) applyNavJump(target);
  }

  function openNodeInNewTab(n: TrackrNode) {
    openInNewTab({
      containerId: n.id,
      containerTab: "layout",
      expandedBlockId: null,
    });
  }

  async function openDocTileAsPage(b: ContainerBlock, inNewTab = false) {
    const ws = workspace();
    if (!ws) return;
    const cfg = parseFlatDcf(b.config_dcf);
    let nodeId = pageTileTargetId(cfg);
    let targetNode = nodeId > 0 ? nodes().find((n) => n.id === nodeId) : undefined;
    if (!targetNode) {
      const created = await client().createNode(ws.id, {
        title: cfg.title || "Notes",
        kind: "doc",
        parent_id: b.container_id,
        body_md: cfg.body || "",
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
    block: ContainerBlock,
    mode: OpenDisplayMode,
    rowOrder?: number[],
  ) {
    // Any page can show in a peek; "full" opens it in the tab.
    if (mode === "full") {
      setPeekState(null);
      openNode(node);
      return;
    }
    if (peekState() === null && document.activeElement instanceof HTMLElement) {
      setPeekReturnFocusEl(document.activeElement);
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
      setPeekState({ ...ps, mode: nextMode });
    }
  }

  // Shows the page in the focused pane's tab.
  function openNode(n: TrackrNode) {
    setPaletteOpen(false);
    setPeekState(null);
    recordRecent(n.id);
    const page = { containerId: n.id, containerTab: "layout" as const, expandedBlockId: null };
    if (splitTabId() && activePane() === "split") {
      patchFocusedPaneTab(page);
      return;
    }
    const prevTab = activeTab();
    if (prevTab && navHistory.length === 0) recordNavJump(prevTab.containerId);
    patchActiveTab(page);
    recordNavJump(n.id);
  }

  async function openWikilink(targetTitle: string, inNewTab = false) {
    const ref = parseWikilinkRef(targetTitle);
    const clean = ref.page.trim();
    if (!clean) return;
    const found = nodes().find((n) => n.title.trim().toLowerCase() === clean.toLowerCase());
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
    try {
      const created = await client().createNode(ws.id, {
        title: clean,
        kind: "doc",
        parent_id: cur?.id ?? null,
        body_md: `# ${clean}\n\n`,
      });
      // Only a layout page has a grid to put the new page's tile on.
      if (cur && isLayoutSurface(cur) && !isCollectionPage(cur)) {
        const nextRowY = canvasBlocksForNode(cur.id).reduce((acc, b) => Math.max(acc, b.y + 1), 0);
        const docBlock = await client().upsertBlock(ws.id, cur.id, {
          kind: PAGE_TILE,
          config_dcf: encodeFlatDcf({ title: clean, node_id: String(created.id) }),
          x: 0,
          y: nextRowY,
          w: 12,
          h: 2,
        });
        setAllBlocks((prev) => [...prev, docBlock]);
      }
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
    navJumpBack, navJumpForward, openNodeInNewTab, openDocTileAsPage,
    openNodeFromCollection, handleChangePeekMode, openNode, openWikilink,
  };
}
