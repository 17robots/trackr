// Saving layout blocks: per-block ordered saves that drop stale server
// replies, single and batch commits with undo, and doc tile body saves.

import type { Accessor, Setter } from "solid-js";
import { encodeFlatDcf, parseFlatDcf, type ContainerBlock, type TrackrClient, type TrackrNode, type Workspace } from "../api";
import type { HistoryEntry } from "./modalState";
import type { NodesUpdate } from "./workspaceHelpers";
import { PAGE_TILE, pageTileTargetId } from "../pageTile";

export interface BlockCommitDeps {
  client: () => TrackrClient;
  setAllBlocks: Setter<ContainerBlock[]>;
  allBlocks: Accessor<ContainerBlock[]>;
  workspace: Accessor<Workspace | null>;
  activeLayoutHostNode: Accessor<TrackrNode | null>;
  currentPage: Accessor<TrackrNode | null>;
  pushHistory: (entry: HistoryEntry) => void;
  setGlobalError: Setter<string>;
  refreshContainerBlocks: (wsId: number, containerId: number) => Promise<void>;
  nodes: Accessor<TrackrNode[]>;
  setNodes: (next: NodesUpdate) => void;
}

export function createBlockCommitActions(deps: BlockCommitDeps) {
  const {
    client, setAllBlocks, allBlocks, workspace, activeLayoutHostNode, currentPage, pushHistory,
    setGlobalError, refreshContainerBlocks, nodes, setNodes,
  } = deps;

  // Block saves go out one at a time per block, and a server response is only
  // applied when no newer local edit of that block exists. Otherwise an older
  // response overwrites a newer optimistic config, and the next edit (which
  // reads the live block) builds on the reverted one and loses the change.
  const blockSaveSeq = new Map<number, number>();
  const blockSaveChain = new Map<number, Promise<unknown>>();
  function saveBlockInOrder(wsId: number, containerId: number, b: ContainerBlock) {
    const seq = (blockSaveSeq.get(b.id) ?? 0) + 1;
    blockSaveSeq.set(b.id, seq);
    const before = blockSaveChain.get(b.id) ?? Promise.resolve();
    const done = before
      .catch(() => undefined)
      .then(() =>
        client().upsertBlock(wsId, b.container_id || containerId, {
          id: b.id,
          kind: b.kind,
          config_dcf: b.config_dcf,
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
        }),
      );
    blockSaveChain.set(b.id, done);
    void done.finally(() => {
      if (blockSaveChain.get(b.id) === done) blockSaveChain.delete(b.id);
    }).catch(() => undefined);
    return { seq, done };
  }

  function blockDiffers(cur: ContainerBlock | undefined, saved: ContainerBlock): boolean {
    return (
      !cur ||
      cur.container_id !== saved.container_id ||
      cur.x !== saved.x ||
      cur.y !== saved.y ||
      cur.w !== saved.w ||
      cur.h !== saved.h ||
      cur.config_dcf !== saved.config_dcf ||
      cur.kind !== saved.kind
    );
  }

  async function applyBlockState(wsId: number, containerId: number, b: ContainerBlock) {
    setAllBlocks((prev) => prev.map((x) => (x.id === b.id ? b : x)));
    const { seq, done } = saveBlockInOrder(wsId, containerId, b);
    const saved = await done;
    if (blockSaveSeq.get(saved.id) !== seq) return;
    if (blockDiffers(allBlocks().find((x) => x.id === saved.id), saved)) {
      setAllBlocks((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
    }
  }

  async function applyBlocksState(
    wsId: number,
    fallbackContainerId: number,
    updates: ContainerBlock[],
  ) {
    const byId = new Map(updates.map((b) => [b.id, b]));
    setAllBlocks((prev) => prev.map((x) => byId.get(x.id) ?? x));
    const pending = updates.map((b) => saveBlockInOrder(wsId, fallbackContainerId, b));
    const saved = await Promise.all(pending.map((p) => p.done));
    const curMap = new Map(allBlocks().map((x) => [x.id, x]));
    const savedMap = new Map<number, ContainerBlock>();
    saved.forEach((s, i) => {
      if (blockSaveSeq.get(s.id) === pending[i].seq && blockDiffers(curMap.get(s.id), s)) {
        savedMap.set(s.id, s);
      }
    });
    if (savedMap.size > 0) {
      setAllBlocks((prev) => prev.map((x) => savedMap.get(x.id) ?? x));
    }
  }

  async function commitBlocks(updates: ContainerBlock[], label = "Rearrange layout") {
    const ws = workspace();
    const fallbackHostId =
      updates[0]?.container_id || activeLayoutHostNode()?.id || currentPage()?.id || 0;
    if (!ws || !fallbackHostId || updates.length === 0) return;
    const prevSnaps = updates
      .map((u) => allBlocks().find((x) => x.id === u.id))
      .filter((x): x is ContainerBlock => Boolean(x))
      .map((x) => ({ ...x }));
    const nextSnaps = updates.map((x) => ({ ...x }));
    try {
      await applyBlocksState(ws.id, fallbackHostId, nextSnaps);
      if (prevSnaps.length > 0) {
        pushHistory({
          label,
          undo: () => applyBlocksState(ws.id, fallbackHostId, prevSnaps),
          redo: () => applyBlocksState(ws.id, fallbackHostId, nextSnaps),
        });
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      await refreshContainerBlocks(ws.id, fallbackHostId);
    }
  }

  async function commitBlock(b: ContainerBlock, recordHistory = true) {
    const ws = workspace();
    const hostId = b.container_id || activeLayoutHostNode()?.id || currentPage()?.id || 0;
    if (!ws || !hostId) return;
    const before = allBlocks().find((x) => x.id === b.id);
    try {
      await applyBlockState(ws.id, hostId, b);
      if (recordHistory && before) {
        const prevSnap = { ...before };
        const nextSnap = { ...b };
        const moved = prevSnap.x !== nextSnap.x || prevSnap.y !== nextSnap.y;
        const resized = prevSnap.w !== nextSnap.w || prevSnap.h !== nextSnap.h;
        const label = moved ? "Move block" : resized ? "Resize block" : "Update block";
        pushHistory({
          label,
          undo: () => applyBlockState(ws.id, hostId, prevSnap),
          redo: () => applyBlockState(ws.id, hostId, nextSnap),
        });
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      await refreshContainerBlocks(ws.id, hostId);
    }
  }

  async function handleSaveDocBlock(b: ContainerBlock, body: string) {
    const ws = workspace();
    const hostId = b.container_id || activeLayoutHostNode()?.id || currentPage()?.id || 0;
    if (!ws || !hostId) return;
    const cfg = parseFlatDcf(b.config_dcf);
    const nodeId = pageTileTargetId(cfg);
    try {
      if (nodeId > 0) {
        const existing = nodes().find((n) => n.id === nodeId);
        const prevBody = existing?.body_md ?? "";
        if (prevBody === body) return;
        // Optimistic update
        setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, body_md: body } : n)));
        const updated = await client().updateNode(ws.id, nodeId, { body_md: body });
        setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        pushHistory({
          label: `Edit "${cfg.title || "Page"}"`,
          undo: async () => {
            setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, body_md: prevBody } : n)));
            const r = await client().updateNode(ws.id, nodeId, { body_md: prevBody });
            setNodes((prev) => prev.map((n) => (n.id === r.id ? r : n)));
          },
          redo: async () => {
            setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, body_md: body } : n)));
            const r = await client().updateNode(ws.id, nodeId, { body_md: body });
            setNodes((prev) => prev.map((n) => (n.id === r.id ? r : n)));
          },
        });
      } else {
        const created = await client().createNode(ws.id, {
          title: cfg.title || "Notes",
          kind: "doc",
          parent_id: hostId,
          body_md: body,
        });
        setNodes((prev) => [...prev, created]);
        cfg.node_id = String(created.id);
        await commitBlock({ ...b, kind: PAGE_TILE, config_dcf: encodeFlatDcf(cfg) }, false);
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  return {
    commitBlocks, commitBlock, handleSaveDocBlock,
  };
}
