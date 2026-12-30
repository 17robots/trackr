import { describe, expect, test } from "bun:test";
import { createRoot, createSignal, flush } from "solid-js";
import { getVaultStructureIndex, resolveCollectionNodes, type PageBlock, type TrackrNode } from "../src/api";
import { createFeedback } from "../src/app/feedback";
import {
  mergeResolvedOptimisticNode,
  registerOptimisticCreate,
  resetOptimisticNodesForTests,
  waitForRealNodeId,
} from "../src/app/optimisticNodes";
import {
  invalidateAttachmentCache,
  isNodeKnownAttachmentFree,
  markNodeHasAttachments,
  resetViewStateMemoryForTests,
  setKnownAttachmentNodeIds,
} from "../src/app/viewStateMemory";
import { createWorkspaceData } from "../src/app/workspaceData";

function mkNode(id: number, title: string, overrides: Partial<TrackrNode> = {}): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title,
    body_md: "",
    view_mode: "",
    updated_at: "2026-12-29T00:00:00Z",
    models: [],
    props: {},
    ...overrides,
  };
}

describe("Pass 3 core regressions", () => {
  test("mergeResolvedOptimisticNode preserves in-flight title, body, view_mode, models, and props edits", () => {
    const optimistic = mkNode(-5, "Draft", {
      body_md: "",
      models: ["task"],
      props: { status: "Todo", priority: "Low" },
    });
    const local = {
      ...optimistic,
      title: "Draft Edited",
      body_md: "Typed while POST in flight",
      view_mode: "canvas",
      models: ["task", "urgent"],
      props: { status: "Done", priority: "Low", icon: "🚀" },
    };
    const created = mkNode(42, "Draft", {
      body_md: "",
      models: ["task"],
      props: { status: "Todo", priority: "Low", server_default: "ok" },
    });

    const merged = mergeResolvedOptimisticNode(local, optimistic, created);
    expect(merged.id).toBe(42);
    expect(merged.title).toBe("Draft Edited");
    expect(merged.body_md).toBe("Typed while POST in flight");
    expect(merged.view_mode).toBe("canvas");
    expect(merged.models).toEqual(["task", "urgent"]);
    expect(merged.props).toEqual({
      status: "Done",
      priority: "Low",
      server_default: "ok",
      icon: "🚀",
    });
  });

  test("waitForRealNodeId resolves optimistic temp IDs once POST settles", async () => {
    resetOptimisticNodesForTests();
    let resolvePost!: (id: number | null) => void;
    const postPromise = new Promise<number | null>((r) => {
      resolvePost = r;
    });
    registerOptimisticCreate(-77, postPromise);
    const waiting = waitForRealNodeId(-77);
    resolvePost(901);
    expect(await waiting).toBe(901);
    expect(await waitForRealNodeId(-77)).toBe(901);
    resetOptimisticNodesForTests();
  });

  test("structuralNodes stays stable on non-structural prop edits while resolveCollectionNodes overlays fresh props", () => {
    const dispose = createRoot((d) => {
      const [sidebarOrder] = createSignal<number[]>([]);
      const ws = createWorkspaceData({ sidebarOrder });
      const parent = mkNode(1, "Tasks", { view_mode: "collection" });
      const row = mkNode(2, "Ship Pass 3", {
        parent_id: 1,
        props: { status: "Todo", done: false },
      });
      const colBlock: PageBlock = {
        id: 10,
        workspace_id: 1,
        container_id: 1,
        kind: "collection",
        config_dcf: "view: table\n",
      };
      ws.setAllBlocks([colBlock]);
      ws.setRawNodes([parent, row]);
      flush();

      const structBefore = ws.structuralNodes();
      const idxBefore = getVaultStructureIndex(structBefore);
      const colBefore = resolveCollectionNodes(colBlock, ws.nodes(), ws.allBlocks());
      expect(colBefore.map((n) => n.props.status)).toEqual(["Todo"]);

      // Non-structural property edit (status/done): structuralNodes & VaultStructureIndex stay identical!
      ws.setNodes((prev) =>
        prev.map((n) => (n.id === 2 ? { ...n, props: { ...n.props, status: "Done", done: true } } : n)),
      );
      flush();
      expect(ws.structuralNodes()).toBe(structBefore);
      expect(getVaultStructureIndex(ws.structuralNodes())).toBe(idxBefore);
      // Collection overlay still reflects the fresh edited property immediately.
      const colAfter = resolveCollectionNodes(colBlock, ws.nodes(), ws.allBlocks());
      expect(colAfter.map((n) => n.props.status)).toEqual(["Done"]);
      expect(colAfter.map((n) => n.props.done)).toEqual([true]);

      // Structural property edit (icon / aliases / _collection): structuralNodes DOES invalidate.
      ws.setNodes((prev) =>
        prev.map((n) => (n.id === 2 ? { ...n, props: { ...n.props, icon: "✨" } } : n)),
      );
      flush();
      expect(ws.structuralNodes()).not.toBe(structBefore);

      return d;
    });
    dispose();
  });

  test("runHistoryGroup collapses multiple child pushHistory calls into 1 atomic Undo/Redo entry", async () => {
    const dispose = createRoot((d) => {
      const [, setGlobalError] = createSignal("");
      const fb = createFeedback({ setGlobalError });
      const log: string[] = [];

      const run = async () => {
        await fb.runHistoryGroup("Bulk set priority", async () => {
          fb.pushHistory({
            label: "Item 1",
            undo: async () => {
              log.push("undo-1");
            },
            redo: async () => {
              log.push("redo-1");
            },
          });
          fb.pushHistory({
            label: "Item 2",
            undo: async () => {
              log.push("undo-2");
            },
            redo: async () => {
              log.push("redo-2");
            },
          });
          fb.pushHistory({
            label: "Item 3",
            undo: async () => {
              log.push("undo-3");
            },
            redo: async () => {
              log.push("redo-3");
            },
          });
        });
        expect(fb.undoStack().length).toBe(1);
        expect(fb.undoStack()[0].label).toBe("Bulk set priority");

        await fb.performUndo();
        expect(log).toEqual(["undo-3", "undo-2", "undo-1"]);
        expect(fb.undoStack().length).toBe(0);

        await fb.performRedo();
        expect(log).toEqual(["undo-3", "undo-2", "undo-1", "redo-1", "redo-2", "redo-3"]);
        expect(fb.undoStack().length).toBe(1);
      };
      return { d, run };
    });
    try {
      await dispose.run();
    } finally {
      dispose.d();
    }
  });

  test("knownAttachmentNodeIds skips 0-attachment fetches and invalidates on upload/SSE", () => {
    resetViewStateMemoryForTests();
    // Before bootstrap seeds the set, never assume attachment-free
    expect(isNodeKnownAttachmentFree(10)).toBe(false);

    setKnownAttachmentNodeIds([2, 5]);
    expect(isNodeKnownAttachmentFree(2)).toBe(false);
    expect(isNodeKnownAttachmentFree(5)).toBe(false);
    expect(isNodeKnownAttachmentFree(10)).toBe(true);

    // Uploading or invalidating marks the node as potentially having attachments
    markNodeHasAttachments(10);
    expect(isNodeKnownAttachmentFree(10)).toBe(false);

    expect(isNodeKnownAttachmentFree(11)).toBe(true);
    invalidateAttachmentCache(11);
    expect(isNodeKnownAttachmentFree(11)).toBe(false);

    resetViewStateMemoryForTests();
  });
});
