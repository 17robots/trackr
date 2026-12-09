// Opening things: containers, pages, collections and wikilinks in the current
// tab, a new tab or the split pane, the peek card, and back/forward jumps.

import type { Accessor, Setter } from "solid-js";
import { encodeFlatDcf, parseFlatDcf, type ContainerBlock, type TrackrClient, type TrackrNode, type Workspace } from "../api";
import { parseWikilinkRef } from "../markdownHelpers";
import type { OpenDisplayMode } from "../NodePageView";
import { isCollectionPage, isHub } from "../pageView";
import { saveLastSession, type ContainerTab, type WorkspaceTab } from "../workspacePrefs";
import type { PeekState } from "./modalState";
import { buildTabSpecForNode, isSidebarContainer, type NodesUpdate } from "./workspaceHelpers";

export interface NavigationDeps {
  activeContainerId: () => number | null;
  rootContainers: Accessor<TrackrNode[]>;
  patchFocusedPaneTab: (patch: Partial<Omit<WorkspaceTab, "id">>) => void;
  openInNewTab: (opts: { containerId: number; containerTab?: ContainerTab; expandedBlockId?: number | null; openNodeId?: number | null; browseBaseModel?: string; graphFocusNodeId?: number | null; }) => void;
  openTargetInSplit: (spec: Omit<WorkspaceTab, "id">, _replaceCurrentSplit?: boolean) => void;
  setPeekState: Setter<PeekState | null>;
  patchActiveTab: (patch: Partial<Omit<WorkspaceTab, "id">>) => void;
  recordRecent: (id: number) => void;
  splitTabId: Accessor<string | null>;
  activePane: Accessor<"primary" | "split">;
  workspace: Accessor<Workspace | null>;
  ensureBlocksForSpace: (_wsId: number, _container: TrackrNode, _nodeList: TrackrNode[], _blockList: ContainerBlock[]) => Promise<void>;
  nodes: Accessor<TrackrNode[]>;
  allBlocks: Accessor<ContainerBlock[]>;
  activeUrl: Accessor<string>;
  setActiveContainerId: (cid: number | null) => void;
  client: () => TrackrClient;
  setNodes: (next: NodesUpdate) => void;
  commitBlock: (b: ContainerBlock, recordHistory?: boolean) => Promise<void>;
  isLayoutSurface: (n: TrackrNode, sourceBlockId?: number) => boolean;
  peekState: Accessor<PeekState | null>;
  peekNode: () => TrackrNode | null;
  setPaletteOpen: (open: boolean) => void;
  focusedTab: () => WorkspaceTab | null;
  nodesById: Accessor<Map<number, TrackrNode>>;
  activeTab: () => WorkspaceTab | null;
  setPendingHeadingTarget: Setter<{ nodeId: number; heading: string; } | null>;
  activeContainer: Accessor<TrackrNode | null>;
  blocks: Accessor<ContainerBlock[]>;
  setAllBlocks: Setter<ContainerBlock[]>;
  showToast: (msg: string, canUndo?: boolean) => void;
  setOpenNodeId: (next: number | null) => void;
  setGlobalError: Setter<string>;
  setPeekReturnFocusEl: (el: HTMLElement) => void;
}

export function createNavigationActions(deps: NavigationDeps) {
  const {
    activeContainerId, rootContainers, patchFocusedPaneTab, openInNewTab, openTargetInSplit,
    setPeekState, patchActiveTab, recordRecent, splitTabId, activePane, workspace,
    ensureBlocksForSpace, nodes, allBlocks, activeUrl, setActiveContainerId, client, setNodes,
    commitBlock, isLayoutSurface, peekState, peekNode, setPaletteOpen, focusedTab, nodesById,
    activeTab, setPendingHeadingTarget, activeContainer, blocks, setAllBlocks, showToast,
    setOpenNodeId, setGlobalError, setPeekReturnFocusEl,
  } = deps;

  function tabSpecForNode(n: TrackrNode): Omit<WorkspaceTab, "id"> {
    return buildTabSpecForNode(n, activeContainerId() ?? rootContainers()[0]?.id ?? n.id);
  }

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
      openNodeId: null,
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
    openTargetInSplit(tabSpecForNode(n), replaceCurrentSplit);
  }

  type NavJumpEntry = { containerId: number | null; openNodeId: number | null };
  let navHistory: NavJumpEntry[] = [];
  let navHistoryIdx = -1;
  let navJumping = false;

  function recordNavJump(entry: NavJumpEntry) {
    if (navJumping) return;
    const cur = navHistory[navHistoryIdx];
    if (cur && cur.containerId === entry.containerId && cur.openNodeId === entry.openNodeId) {
      return;
    }
    navHistory = [...navHistory.slice(0, navHistoryIdx + 1), entry].slice(-50);
    navHistoryIdx = navHistory.length - 1;
  }

  function applyNavJump(entry: NavJumpEntry) {
    navJumping = true;
    try {
      setPeekState(null);
      patchActiveTab({
        ...(entry.containerId !== null ? { containerId: entry.containerId } : {}),
        openNodeId: entry.openNodeId,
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
    if (target) applyNavJump(target);
  }

  function navJumpForward() {
    if (navHistoryIdx >= navHistory.length - 1) return;
    navHistoryIdx += 1;
    const target = navHistory[navHistoryIdx];
    if (target) applyNavJump(target);
  }

  // Actions — instant 0ms container switch (pane-aware when Split View is active!)
  function openContainer(c: TrackrNode) {
    recordRecent(c.id);
    if (splitTabId() && activePane() === "split") {
      patchFocusedPaneTab({
        containerId: c.id,
        containerTab: "layout",
        expandedBlockId: null,
        openNodeId: null,
      });
      const ws = workspace();
      if (ws) void ensureBlocksForSpace(ws.id, c, nodes(), allBlocks());
      return;
    }
    saveLastSession({
      url: activeUrl(),
      workspaceId: workspace()?.id,
      containerId: c.id,
    });
    setActiveContainerId(c.id);
    patchActiveTab({
      containerId: c.id,
      containerTab: "layout",
      expandedBlockId: null,
      openNodeId: null,
    });
    const ws = workspace();
    if (ws) void ensureBlocksForSpace(ws.id, c, nodes(), allBlocks());
  }

  function openNodeInNewTab(n: TrackrNode) {
    if (isSidebarContainer(n)) {
      openInNewTab({
        containerId: n.id,
        containerTab: "layout",
        expandedBlockId: null,
        openNodeId: null,
      });
      return;
    }
    const hostContainerId =
      n.parent_id ?? activeContainerId() ?? rootContainers()[0]?.id ?? n.id;
    openInNewTab({
      containerId: hostContainerId,
      containerTab: "layout",
      expandedBlockId: null,
      openNodeId: n.id,
    });
  }

  async function openDocTileAsPage(b: ContainerBlock, inNewTab = false) {
    const ws = workspace();
    if (!ws) return;
    const cfg = parseFlatDcf(b.config_dcf);
    let nodeId = Number(cfg.node_id || 0);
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
      await commitBlock({ ...b, config_dcf: encodeFlatDcf(cfg) }, false);
    }
    if (inNewTab) {
      openInNewTab({
        containerId: b.container_id,
        containerTab: "layout",
        expandedBlockId: null,
        openNodeId: targetNode.id,
      });
    } else {
      patchActiveTab({
        containerTab: "layout",
        expandedBlockId: null,
        openNodeId: targetNode.id,
      });
    }
  }

  function openNodeFromCollection(
    node: TrackrNode,
    block: ContainerBlock,
    mode: OpenDisplayMode,
  ) {
    if (isHub(node) || isLayoutSurface(node, block.id) || mode === "full") {
      setPeekState(null);
      openNode(node);
      return;
    }
    if (peekState() === null && document.activeElement instanceof HTMLElement) {
      setPeekReturnFocusEl(document.activeElement);
    }
    setPeekState({ nodeId: node.id, mode, sourceBlockId: block.id });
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

  function openNode(n: TrackrNode) {
    setPaletteOpen(false);
    setPeekState(null);
    if (isSidebarContainer(n)) {
      void openContainer(n);
      return;
    }
    recordRecent(n.id);
    if (splitTabId() && activePane() === "split") {
      const ft = focusedTab();
      const curCid = ft?.containerId ?? activeContainerId();
      const resolvedCid =
        curCid && nodesById().has(curCid)
          ? curCid
          : (n.parent_id ?? rootContainers()[0]?.id ?? n.id);
      patchFocusedPaneTab({
        containerId: resolvedCid,
        containerTab: "layout",
        expandedBlockId: null,
        openNodeId: n.id,
      });
      return;
    }
    const prevTab = activeTab();
    if (prevTab && navHistory.length === 0) {
      recordNavJump({ containerId: prevTab.containerId, openNodeId: prevTab.openNodeId });
    }
    // Every Item and Document opens seamlessly in the unified full-page Notion × Obsidian view!
    const curCid = activeContainerId();
    const resolvedCid =
      curCid && nodesById().has(curCid)
        ? curCid
        : (n.parent_id ?? rootContainers()[0]?.id ?? n.id);
    patchActiveTab({
      containerId: resolvedCid,
      containerTab: "layout",
      expandedBlockId: null,
      openNodeId: n.id,
    });
    recordNavJump({ containerId: activeTab()?.containerId ?? null, openNodeId: n.id });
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
    const cur = activeContainer();
    if (!ws) return;
    try {
      const created = await client().createNode(ws.id, {
        title: clean,
        kind: "doc",
        parent_id: cur?.id ?? null,
        body_md: `# ${clean}\n\n`,
      });
      if (cur && !isCollectionPage(cur)) {
        const nextRowY = blocks().reduce((acc, b) => Math.max(acc, b.y + 1), 0);
        const docBlock = await client().upsertBlock(ws.id, cur.id, {
          kind: "doc",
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
      else setOpenNodeId(created.id);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  return {
    openCollectionInCurrentTab, openCollectionInNewTab, openCollectionInSplit, openNodeInSplit,
    navJumpBack, navJumpForward, openContainer, openNodeInNewTab, openDocTileAsPage,
    openNodeFromCollection, handleChangePeekMode, openNode, openWikilink,
  };
}
