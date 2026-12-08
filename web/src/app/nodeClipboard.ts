import { createSignal, type Accessor } from "solid-js";
import {
  parseFlatDcf,
  type ContainerBlock,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import type { WorkspaceTab } from "../workspacePrefs";
import { writeClipboardText } from "../clipboardText";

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
    fireReactiveTriggers,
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
          models: nextModels,
          props: nextProps,
        },
      };
    });

    const tempIds = new Set(payloads.map((p) => p.tempId));
    const cutIds = clip.mode === "cut" ? new Set(clip.items.map((n) => n.id)) : new Set<number>();
    const prevNodes = nodes();
    const optimisticNodes: TrackrNode[] = payloads.map((p) => ({
      id: p.tempId,
      workspace_id: ws.id,
      parent_id: p.input.parent_id,
      kind: p.input.kind,
      title: p.input.title,
      body_md: p.input.body_md,
      view_mode: "grid",
      updated_at: nowIso,
      models: p.input.models,
      props: p.input.props,
    }));
    // Optimistic frame-0 paste!
    setNodes([...prevNodes.filter((n) => !cutIds.has(n.id)), ...optimisticNodes]);
    markLocalMutation();

    try {
      const createdList: TrackrNode[] = [];
      for (const p of payloads) {
        const created = await client().createNode(ws.id, p.input);
        createdList.push(created);
        fireReactiveTriggers("node.created", created);
      }

      if (clip.mode === "cut") {
        await client().batchDeleteNodes(
          ws.id,
          clip.items.map((n) => n.id),
        );
        setNodes([...nodes().filter((n) => !tempIds.has(n.id) && !cutIds.has(n.id)), ...createdList]);
        setItemClipboard(null);
        showToast(
          createdList.length === 1
            ? `Moved "${createdList[0].title}"`
            : `Moved ${createdList.length} items`,
        );
      } else {
        setNodes([...nodes().filter((n) => !tempIds.has(n.id)), ...createdList]);
        const pastedIds = createdList.map((n) => n.id);
        pushHistory({
          label:
            createdList.length === 1
              ? `Paste "${createdList[0].title}"`
              : `Paste ${createdList.length} items`,
          undo: async () => {
            const idSet = new Set(pastedIds);
            setNodes(nodes().filter((n) => !idSet.has(n.id)));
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
                models: orig.models,
                props: orig.props,
              });
              recreated.push(r);
            }
            setNodes([...nodes(), ...recreated]);
          },
        });
        showToast(
          createdList.length === 1
            ? `Pasted "${createdList[0].title}"`
            : `Pasted ${createdList.length} items`,
        );
      }
      return createdList;
    } catch (e) {
      setNodes(prevNodes);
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
        models: node.models,
        props: { ...node.props },
      });
      setNodes([...nodes(), created]);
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
      setRawNodes(rawNodes().map((n) => (n.id === updated.id ? updated : n)));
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

    setRawNodes(
      prevRaw.map((n) =>
        ids.has(n.id)
          ? { ...n, props: { ...n.props, _trashed: "true", _trashed_at: nowIso } }
          : n,
      ),
    );
    if (linkedIds.size > 0) {
      setAllBlocks(prevBlocks.filter((b) => !linkedIds.has(b.id)));
    }
    setTabs(prevTabs.map((t) => (t.openNodeId !== null && ids.has(t.openNodeId) ? { ...t, openNodeId: null } : t)));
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
            rawNodes().map((n) => {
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
            rawNodes().map((n) =>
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

export interface UndoEntry {
  label: string;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

export interface NodeClipboardDeps {
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  rawNodes: Accessor<TrackrNode[]>;
  setRawNodes: (next: TrackrNode[]) => void;
  nodes: Accessor<TrackrNode[]>;
  setNodes: (next: TrackrNode[]) => void;
  allBlocks: Accessor<ContainerBlock[]>;
  setAllBlocks: (next: ContainerBlock[]) => void;
  tabs: Accessor<WorkspaceTab[]>;
  setTabs: (next: WorkspaceTab[]) => void;
  activeContainer: Accessor<TrackrNode | null>;
  takeOptimisticId: () => number;
  fireReactiveTriggers: (
    kind: "node.created" | "prop.changed",
    node: TrackrNode,
    changedKey?: string,
    changedVal?: PropValue,
  ) => void;
  pushHistory: (entry: UndoEntry) => void;
  pruneNodeIdsFromHistory: (removedIds: Set<number>) => void;
  markLocalMutation: () => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: (msg: string) => void;
}
