import { createSignal, type Accessor, type Setter } from "solid-js";
import {
  isTrashedNode,
  parseFlatDcf,
  type ContainerBlock,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import type { WorkspaceTab } from "../workspacePrefs";
import { writeClipboardText } from "../clipboardText";
import type { HistoryEntry } from "./modalState";
import { descendantIdSet } from "./workspaceHelpers";

type NodePatch = {
  parent_id?: number | null;
  models?: string[];
  props?: Record<string, PropValue | null>;
};
import type { NodesUpdate } from "./workspaceHelpers";

// Copy / cut / paste, duplicate, move and bulk delete of pages and items.
// Extracted from App.tsx; App passes its state in.
export function createNodeClipboardActions(deps: NodeClipboardDeps) {
  const {
    workspace,
    client,
    rawNodes,
    setRawNodes,
    nodes,
    setNodes,
    allBlocks,
    setAllBlocks,
    tabs,
    setTabs,
    activeContainer,
    takeOptimisticId,
    pushHistory,
    pruneNodeIdsFromHistory,
    markLocalMutation,
    showToast,
    setGlobalError,
  } = deps;

  const [itemClipboard, setItemClipboard] = createSignal<{
    mode: "copy" | "cut";
    items: TrackrNode[];
  } | null>(null);

  function handleCopyNodes(list: TrackrNode[], mode: "copy" | "cut" = "copy") {
    if (list.length === 0) return;
    const liveById = new Map(nodes().map((n) => [n.id, n]));
    const liveList = list.map((n) => liveById.get(n.id) ?? n);
    setItemClipboard({ mode, items: liveList });
    try {
      // Titles also go to the system clipboard when the browser allows it.
      void writeClipboardText(liveList.map((n) => n.title).join("\n"));
    } catch {
      // Clipboard write may require focus/permissions; in-app clipboard still works
    }
    const verb = mode === "cut" ? "Cut" : "Copied";
    showToast(
      liveList.length === 1
        ? `${verb} "${liveList[0].title}"`
        : `${verb} ${liveList.length} items`,
    );
  }

  async function handlePasteNodes(opts: {
    parentId?: number;
    kind?: "container" | "doc" | "item";
    model?: string;
    collectionTag?: string;
    defaultProps?: Record<string, PropValue>;
    overrideProps?: Record<string, PropValue>;
  }): Promise<TrackrNode[]> {
    const ws = workspace();
    const clip = itemClipboard();
    if (!ws || !clip || clip.items.length === 0) return [];
    const targetParentId = opts.parentId ?? activeContainer()?.id ?? null;
    if (clip.mode === "cut") return moveCutNodes(ws, clip.items, targetParentId, opts);
    const nowIso = new Date().toISOString();
    const payloads = clip.items.map((src) => {
      const nextProps: Record<string, PropValue> = {
        ...(opts.defaultProps ?? {}),
        ...src.props,
      };
      delete nextProps._collection_template;
      delete nextProps._page_template;
      delete nextProps._collection;
      if (opts.overrideProps) {
        for (const [k, v] of Object.entries(opts.overrideProps)) {
          nextProps[k] = v;
        }
      }
      if (opts.collectionTag) {
        nextProps._collection = opts.collectionTag;
      }
      const nextKind: "container" | "doc" | "item" =
        opts.kind === "container" ? "container" : src.kind === "container" ? "item" : src.kind;
      const nextModels = opts.model ? [opts.model] : [...src.models];
      return {
        tempId: takeOptimisticId(),
        input: {
          title: src.title,
          kind: nextKind,
          parent_id: targetParentId,
          body_md: src.body_md,
          // A container pasted as an item takes the item default.
          view_mode: nextKind === src.kind ? src.view_mode : "",
          models: nextModels,
          props: nextProps,
        },
      };
    });

    const tempIds = new Set(payloads.map((p) => p.tempId));
    const optimisticNodes: TrackrNode[] = payloads.map((p) => ({
      id: p.tempId,
      workspace_id: ws.id,
      parent_id: p.input.parent_id,
      kind: p.input.kind,
      title: p.input.title,
      body_md: p.input.body_md,
      view_mode: p.input.view_mode,
      updated_at: nowIso,
      models: p.input.models,
      props: p.input.props,
    }));
    // Optimistic frame-0 paste!
    setNodes((prev) => [...prev, ...optimisticNodes]);
    markLocalMutation();

    try {
      const createdList: TrackrNode[] = [];
      for (const p of payloads) {
        const created = await client().createNode(ws.id, p.input);
        createdList.push(created);
      }

      setNodes((prev) => [...prev.filter((n) => !tempIds.has(n.id)), ...createdList]);
      const pastedIds = createdList.map((n) => n.id);
      pushHistory({
        label:
          createdList.length === 1
            ? `Paste "${createdList[0].title}"`
            : `Paste ${createdList.length} items`,
        undo: async () => {
          const idSet = new Set(pastedIds);
          setNodes((prev) => prev.filter((n) => !idSet.has(n.id)));
          await client().batchDeleteNodes(ws.id, pastedIds);
        },
        redo: async () => {
          const recreated: TrackrNode[] = [];
          for (const orig of createdList) {
            const r = await client().createNode(ws.id, {
              title: orig.title,
              kind: orig.kind,
              parent_id: orig.parent_id,
              body_md: orig.body_md,
              view_mode: orig.view_mode,
              models: orig.models,
              props: orig.props,
            });
            recreated.push(r);
          }
          setNodes((prev) => [...prev, ...recreated]);
        },
      });
      showToast(
        createdList.length === 1
          ? `Pasted "${createdList[0].title}"`
          : `Pasted ${createdList.length} items`,
      );
      return createdList;
    } catch (e) {
      setNodes((prev) => prev.filter((n) => !tempIds.has(n.id)));
      setGlobalError(e instanceof Error ? e.message : String(e));
      return [];
    }
  }

  // Paste after Cut moves the nodes themselves. Copy + delete would cascade
  // away their sub-pages and embedded blocks and break links to them.
  async function moveCutNodes(
    ws: Workspace,
    items: TrackrNode[],
    targetParentId: number | null,
    opts: {
      model?: string;
      collectionTag?: string;
      defaultProps?: Record<string, PropValue>;
      overrideProps?: Record<string, PropValue>;
    },
  ): Promise<TrackrNode[]> {
    const raw = rawNodes();
    const liveById = new Map(raw.map((n) => [n.id, n]));
    const moves: { before: TrackrNode; parentChanged: boolean; patch: NodePatch }[] = [];
    let skipped = 0;
    for (const item of items) {
      const before = liveById.get(item.id);
      if (!before || isTrashedNode(before)) continue;
      if (targetParentId !== null && descendantIdSet(before.id, raw).has(targetParentId)) {
        skipped += 1;
        continue;
      }
      const props: Record<string, PropValue | null> = {};
      for (const [k, v] of Object.entries(opts.defaultProps ?? {})) {
        if (String(before.props[k] ?? "").trim() === "") props[k] = v;
      }
      Object.assign(props, opts.overrideProps ?? {});
      props._collection = opts.collectionTag ? opts.collectionTag : null;
      props._unfiled = null;
      const parentChanged = before.parent_id !== targetParentId;
      const patch: NodePatch = { props };
      if (parentChanged) patch.parent_id = targetParentId;
      if (opts.model && !before.models.includes(opts.model)) {
        patch.models = [...before.models, opts.model];
      }
      moves.push({ before, parentChanged, patch });
    }
    if (skipped > 0) showToast("Cannot move a page inside itself or one of its sub-pages");
    if (moves.length === 0) return [];

    const applyPatch = (n: TrackrNode, patch: NodePatch): TrackrNode => {
      const props: Record<string, PropValue> = { ...n.props };
      for (const [k, v] of Object.entries(patch.props ?? {})) {
        if (v === null) delete props[k];
        else props[k] = v;
      }
      return {
        ...n,
        parent_id: patch.parent_id !== undefined ? patch.parent_id : n.parent_id,
        models: patch.models ?? n.models,
        props,
      };
    };
    const patchById = new Map(moves.map((m) => [m.before.id, m.patch]));
    setRawNodes((prev) => prev.map((n) => (patchById.has(n.id) ? applyPatch(n, patchById.get(n.id)!) : n)));
    markLocalMutation();

    // Doc tiles left on the old parent's canvas would point at a page that moved away.
    const staleTiles = allBlocks().filter((b) => {
      if (b.kind !== "doc") return false;
      const m = moves.find((x) => x.before.id === Number(parseFlatDcf(b.config_dcf).node_id || 0));
      return Boolean(m && m.parentChanged && b.container_id === m.before.parent_id);
    });
    const staleIds = new Set(staleTiles.map((b) => b.id));
    if (staleIds.size > 0) setAllBlocks((prev) => prev.filter((b) => !staleIds.has(b.id)));

    try {
      const moved = await Promise.all(moves.map((m) => client().updateNode(ws.id, m.before.id, m.patch)));
      const movedById = new Map(moved.map((n) => [n.id, n]));
      setRawNodes((prev) => prev.map((n) => movedById.get(n.id) ?? n));
      for (const b of staleTiles) {
        await client().deleteBlock(ws.id, b.container_id, b.id);
      }
      setItemClipboard(null);
      showToast(moved.length === 1 ? `Moved "${moved[0].title}"` : `Moved ${moved.length} items`);
      return moved;
    } catch (e) {
      const beforeById = new Map(moves.map((m) => [m.before.id, m.before]));
      setRawNodes((prev) => prev.map((n) => beforeById.get(n.id) ?? n));
      if (staleTiles.length > 0) {
        setAllBlocks((prev) => [...prev.filter((b) => !staleIds.has(b.id)), ...staleTiles]);
      }
      setGlobalError(e instanceof Error ? e.message : String(e));
      return [];
    }
  }

  async function handleDuplicateNode(node: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    try {
      const created = await client().createNode(ws.id, {
        title: `${node.title} (copy)`,
        kind: node.kind === "container" ? "item" : node.kind,
        parent_id: node.parent_id,
        body_md: node.body_md,
        view_mode: node.kind === "container" ? "" : node.view_mode,
        models: node.models,
        props: { ...node.props },
      });
      setNodes((prev) => [...prev, created]);
      showToast(`Duplicated "${node.title}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleMoveNode(node: TrackrNode, targetContainerId: number) {
    const ws = workspace();
    if (!ws || node.parent_id === targetContainerId) return;
    try {
      const updated = await client().updateNode(ws.id, node.id, {
        parent_id: targetContainerId,
        props: { _collection: "" },
      });
      setRawNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      const targetSpace = nodes().find((n) => n.id === targetContainerId);
      showToast(`Moved "${node.title}" to ${targetSpace?.title ?? "space"}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleBulkDeleteNodes(targets: TrackrNode[]) {
    const ws = workspace();
    if (!ws || targets.length === 0) return;
    const ids = new Set(targets.map((t) => t.id));
    const nowIso = new Date().toISOString();
    const prevRaw = rawNodes();
    const prevBlocks = allBlocks();
    const prevTabs = tabs();
    const linkedDocBlocks = prevBlocks.filter(
      (b) => b.kind === "doc" && ids.has(Number(parseFlatDcf(b.config_dcf).node_id || 0)),
    );
    const linkedIds = new Set(linkedDocBlocks.map((b) => b.id));

    setRawNodes((prev) =>
      prev.map((n) =>
        ids.has(n.id)
          ? { ...n, props: { ...n.props, _trashed: "true", _trashed_at: nowIso } }
          : n,
      ),
    );
    if (linkedIds.size > 0) {
      setAllBlocks((prev) => prev.filter((b) => !linkedIds.has(b.id)));
    }
    setTabs((prev) => prev.map((t) => (t.openNodeId !== null && ids.has(t.openNodeId) ? { ...t, openNodeId: null } : t)));
    pruneNodeIdsFromHistory(ids);
    try {
      await Promise.all(
        targets.map((t) =>
          client().updateNode(ws.id, t.id, {
            props: { _trashed: "true", _trashed_at: nowIso },
          }),
        ),
      );
      for (const blk of linkedDocBlocks) {
        await client().deleteBlock(ws.id, blk.container_id, blk.id);
      }
      pushHistory({
        label: `Delete ${targets.length} item${targets.length === 1 ? "" : "s"}`,
        undo: async () => {
          setRawNodes(
            (prev) => prev.map((n) => {
              if (!ids.has(n.id)) return n;
              const nextProps = { ...n.props };
              delete nextProps._trashed;
              delete nextProps._trashed_at;
              return { ...n, props: nextProps };
            }),
          );
          await Promise.all(
            targets.map((t) =>
              client().updateNode(ws.id, t.id, {
                props: { _trashed: "", _trashed_at: "" },
              }),
            ),
          );
        },
        redo: async () => {
          setRawNodes(
            (prev) => prev.map((n) =>
              ids.has(n.id)
                ? { ...n, props: { ...n.props, _trashed: "true", _trashed_at: nowIso } }
                : n,
            ),
          );
          await Promise.all(
            targets.map((t) =>
              client().updateNode(ws.id, t.id, {
                props: { _trashed: "true", _trashed_at: nowIso },
              }),
            ),
          );
        },
      });
      showToast(`Moved ${targets.length} item${targets.length === 1 ? "" : "s"} to Trash`, true);
    } catch (e) {
      setRawNodes(prevRaw);
      setAllBlocks(prevBlocks);
      setTabs(prevTabs);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }


  return {
    itemClipboard,
    handleCopyNodes,
    handlePasteNodes,
    handleDuplicateNode,
    handleMoveNode,
    handleBulkDeleteNodes,
  };
}

interface NodeClipboardDeps {
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  rawNodes: Accessor<TrackrNode[]>;
  setRawNodes: Setter<TrackrNode[]>;
  nodes: Accessor<TrackrNode[]>;
  setNodes: (next: NodesUpdate) => void;
  allBlocks: Accessor<ContainerBlock[]>;
  setAllBlocks: Setter<ContainerBlock[]>;
  tabs: Accessor<WorkspaceTab[]>;
  setTabs: Setter<WorkspaceTab[]>;
  activeContainer: Accessor<TrackrNode | null>;
  takeOptimisticId: () => number;
  pushHistory: (entry: HistoryEntry) => void;
  pruneNodeIdsFromHistory: (removedIds: Set<number>) => void;
  markLocalMutation: () => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: (msg: string) => void;
}
