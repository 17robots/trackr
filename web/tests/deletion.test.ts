import { describe, expect, test } from "bun:test";
import { flush } from "solid-js";
import type { PageBlock, TrackrNode, TrashRestored, TrashStep } from "../src/api";
import { createDeletionActions, putBlocksBack } from "../src/app/deletion";
import { createFeedback } from "../src/app/feedback";
import { propsBack } from "../src/app/moveUndo";
import type { HistoryEntry } from "../src/app/modalState";
import type { WorkspaceTab } from "../src/workspacePrefs";

// A server answer the test lets go when it wants (an artificially slow server).
function gate<T>() {
  let open!: (v: T) => void;
  let fail!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    open = res;
    fail = rej;
  });
  return { promise, open, fail };
}

const page = (id: number, title: string, parent: number | null = null, props: Record<string, unknown> = {}) =>
  ({ id, workspace_id: 1, parent_id: parent, kind: "page", title, body_md: "", view_mode: "text", updated_at: "", models: [], props }) as unknown as TrackrNode;
const block = (id: number, container: number, kind: string, config: string) =>
  ({ id, workspace_id: 1, container_id: container, kind, config_dcf: config, x: 0, y: 0, w: 12, h: 2 }) as PageBlock;

function setup(nodes: TrackrNode[], blocks: PageBlock[]) {
  let raw = nodes;
  let all = blocks;
  let tabs: WorkspaceTab[] = [];
  const undo: HistoryEntry[] = [];
  const calls: string[] = [];
  const trashGates: ReturnType<typeof gate<TrashStep>>[] = [];
  const restored: TrashRestored[] = [];
  const settledFor: number[][] = [];
  const apply = <T,>(prev: T, v: T | ((p: T) => T)) => (typeof v === "function" ? (v as (p: T) => T)(prev) : v);
  const actions = createDeletionActions({
    workspace: () => ({ id: 1 }) as never,
    rawNodes: () => raw,
    allBlocks: () => all,
    tabs: () => tabs,
    setRawNodes: ((v: never) => (raw = apply(raw, v))) as never,
    setAllBlocks: ((v: never) => (all = apply(all, v))) as never,
    setTabs: ((v: never) => (tabs = apply(tabs, v))) as never,
    pruneNodeIdsFromHistory: () => {},
    client: () =>
      ({
        trashItems: (_ws: number, req: { nodeIds?: number[]; blockIds?: number[] }) => {
          calls.push(`trash nodes=${(req.nodeIds ?? []).join(",")} blocks=${(req.blockIds ?? []).join(",")}`);
          const g = gate<TrashStep>();
          trashGates.push(g);
          return g.promise;
        },
        restoreTrash: async (_ws: number, what: { stamp?: string; nodeId?: number }) => {
          calls.push(`restore ${what.stamp ?? what.nodeId}`);
          return restored.shift() ?? { blocks: [], hosts: [], nodes: [] };
        },
      }) as never,
    pushHistory: (e) => undo.push(e),
    dropHistory: (e) => undo.splice(undo.indexOf(e), 1),
    showToast: () => {},
    setGlobalError: (() => "") as never,
    nodes: () => raw.filter((n) => !n.props?._trashed),
    trashedNodes: () => raw.filter((n) => n.props?._trashed),
    askConfirm: async () => true,
    currentPage: () => null,
    bodiesSettled: async (ids) => {
      settledFor.push(Array.from(ids));
    },
    isBodyDirty: () => false,
  });
  return {
    actions, undo, calls, trashGates, restored, settledFor,
    raw: () => raw,
    all: () => all,
  };
}

const trashed = (n: TrackrNode | undefined) => n?.props?._trashed === "true";

describe("Deleting goes to Trash on the server, with one undo step", () => {
  test("undo pressed before a slow server answers waits for the delete, then brings back the same ids", async () => {
    const t = setup(
      [page(1, "Host"), page(2, "Shown"), page(3, "Child", 2)],
      [block(10, 1, "page", "node_id = 2"), block(11, 1, "button", "label = Go")],
    );
    const deleting = t.actions.handleDeletePageNode(t.raw()[1]);
    await Promise.resolve();
    await Promise.resolve();
    // Shown at once: the page and its subpage are in Trash, the tile is gone, one undo entry is there.
    expect(trashed(t.raw().find((n) => n.id === 2)) && trashed(t.raw().find((n) => n.id === 3))).toBe(true);
    expect(t.all().map((b) => b.id)).toEqual([11]);
    expect(t.undo.length).toBe(1);
    expect(t.calls).toEqual(["trash nodes=2 blocks="]);
    expect(t.settledFor[0]).toEqual([1]);
    // Undo now: nothing is restored until the server has the delete.
    const undoing = t.undo[0].undo();
    await new Promise((r) => setTimeout(r, 5));
    expect(t.calls).toEqual(["trash nodes=2 blocks="]);
    t.restored.push({
      blocks: [block(10, 1, "page", "node_id = 2")],
      hosts: [1],
      nodes: [page(1, "Host"), page(2, "Shown"), page(3, "Child", 2)].map((n) => (n.id === 1 ? { ...n, body_md: ":::trackr-embed 10:::" } : n)),
    });
    t.trashGates[0].open({
      stamp: "S1",
      blocks: [10],
      hosts: [1],
      nodes: [page(2, "Shown", null, { _trashed: "true", _trashed_at: "S1" }), page(3, "Child", 2, { _trashed: "true", _trashed_at: "S1" }), page(1, "Host")],
    });
    await deleting;
    await undoing;
    expect(t.calls).toEqual(["trash nodes=2 blocks=", "restore S1"]);
    expect(t.raw().some(trashed)).toBe(false);
    expect(t.all().map((b) => b.id).sort()).toEqual([10, 11]);
    expect(t.raw().find((n) => n.id === 1)?.body_md).toBe(":::trackr-embed 10:::");
  });

  test("a delete the server refuses is put back and leaves no undo entry", async () => {
    const t = setup([page(1, "Host")], [block(11, 1, "button", "label = Go")]);
    const deleting = t.actions.handleDeleteBlock(11);
    await Promise.resolve();
    await Promise.resolve();
    expect(t.all()).toEqual([]);
    expect(t.undo.length).toBe(1);
    t.trashGates[0].fail(new Error("offline"));
    await deleting;
    expect(t.all().map((b) => b.id)).toEqual([11]);
    expect(t.undo.length).toBe(0);
  });

  test("bulk delete is one step for all the pages; undo and redo take the whole step", async () => {
    const t = setup([page(1, "A"), page(2, "B"), page(3, "Under B", 2)], []);
    const deleting = t.actions.handleBulkDeleteNodes([t.raw()[0], t.raw()[1]]);
    await Promise.resolve();
    await Promise.resolve();
    expect(t.raw().filter(trashed).map((n) => n.id)).toEqual([1, 2, 3]);
    t.trashGates[0].open({ stamp: "S2", blocks: [], hosts: [], nodes: [] });
    await deleting;
    expect(t.undo.length).toBe(1);
    t.restored.push({ blocks: [], hosts: [], nodes: [page(1, "A"), page(2, "B"), page(3, "Under B", 2)] });
    await t.undo[0].undo();
    expect(t.raw().some(trashed)).toBe(false);
    const redoing = t.undo[0].redo();
    await Promise.resolve();
    await Promise.resolve();
    t.trashGates[1].open({ stamp: "S3", blocks: [], hosts: [], nodes: [] });
    await redoing;
    expect(t.calls).toEqual(["trash nodes=1,2 blocks=", "restore S2", "trash nodes=1,2 blocks="]);
    await t.undo[0].undo();
    expect(t.calls[3]).toBe("restore S3");
  });

  test("a collection block asks the server to take its templates and owned pages with it", async () => {
    const t = setup(
      [page(1, "Host"), page(2, "Row", 1, { _collection: "tasks" }), page(3, "Row template", null, { _page_template: "true", _template_collection: "10" })],
      [block(10, 1, "collection", "title = Tasks\ncollection_tag = tasks"), block(12, 1, "button", "label = Add\nsource_collections = 10")],
    );
    let went: boolean | undefined;
    const deleting = t.actions.handleDeleteBlock(10, (removed) => {
      went = removed;
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(went).toBe(true);
    expect(t.calls[0]).toBe("trash nodes=2,3 blocks=10");
    t.trashGates[0].open({ stamp: "S4", blocks: [10], hosts: [1], nodes: [] });
    await deleting;
    t.restored.push({ blocks: [block(10, 1, "collection", "title = Tasks\ncollection_tag = tasks")], hosts: [], nodes: [] });
    await t.undo[0].undo();
    // Same id: the button naming it needs no fixing.
    expect(t.all().map((b) => b.id).sort()).toEqual([10, 12]);
  });
});

describe("Undo puts blocks back as they were", () => {
  const at = (id: number, container: number, x: number, y: number) => ({ ...block(id, container, "button", ""), x, y }) as PageBlock;

  test("blocks back from Trash go where the server lists them, not at the end", () => {
    const list = [at(1, 1, 0, 0), at(3, 1, 6, 0), at(4, 1, 0, 2), at(7, 2, 0, 0)];
    expect(putBlocksBack(list, [at(2, 1, 3, 0), at(5, 1, 0, 5), at(9, 3, 0, 0)]).map((b) => b.id)).toEqual([1, 2, 3, 4, 5, 7, 9]);
    // A block still listed is replaced in place.
    expect(putBlocksBack(list, [{ ...at(3, 1, 6, 0), h: 9 }]).map((b) => [b.id, b.h])).toEqual([[1, 2], [3, 9], [4, 2], [7, 2]]);
  });

  test("a delete's undo entry names the pages whose rows it changes", async () => {
    const t = setup([page(1, "Host"), page(2, "Shown")], [block(10, 1, "page", "node_id = 2"), block(11, 5, "button", "label = Go")]);
    const deleting = t.actions.handleDeletePageNode(t.raw()[1]);
    await Promise.resolve();
    expect(t.undo[0].pages).toEqual([1]);
    t.trashGates[0].open({ stamp: "S1", blocks: [10], hosts: [1], nodes: [] });
    await deleting;
  });

  test("a move's undo sets the props it added back to nothing", () => {
    expect(propsBack({ a: "1", _collection: "x", kept: "k" }, { a: "2", _collection: "y", kept: "k", added: "z" })).toEqual({ a: "1", _collection: "x", added: null });
  });
});

describe("The undo key in a page's editor", () => {
  const g = globalThis as unknown as { window?: unknown };
  g.window ??= globalThis;
  const history = () => {
    const done: string[] = [];
    const made = createFeedback({ setGlobalError: (() => "") as never });
    // Solid batches writes: each push is read after it lands, as between key presses.
    const fb = {
      ...made,
      pushHistory: (e: HistoryEntry) => {
        made.pushHistory(e);
        flush();
      },
      undoForEditor: (page: number, at: number) => {
        const took = made.undoForEditor(page, at);
        flush();
        return took;
      },
    };
    const entry = (label: string, more: Partial<HistoryEntry> = {}): HistoryEntry => ({
      label,
      undo: async () => {
        done.push(label);
      },
      redo: async () => {},
      ...more,
    });
    return { fb, done, entry };
  };

  test("takes back the app's newer change to that page's rows, passing over that editor's own saves", async () => {
    const { fb, done, entry } = history();
    fb.pushHistory(entry("older edit elsewhere"));
    fb.pushHistory(entry("delete", { pages: [1] }));
    const deletedAt = fb.undoStack()[1].at ?? 0;
    fb.pushHistory(entry("typed", { typed: 1 }));
    // The editor's own edit is newer: it is the editor's undo.
    expect(fb.undoForEditor(1, deletedAt + 5)).toBe(false);
    // Nothing newer in the editor: the delete is undone, and the typed save goes with it.
    expect(fb.undoForEditor(1, deletedAt - 5)).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    flush();
    expect(done).toEqual(["delete"]);
    expect(fb.undoStack().map((e) => e.label)).toEqual(["older edit elsewhere"]);
  });

  test("a save that waited for the server goes below the changes made after it was asked for", () => {
    const { fb, entry } = history();
    fb.pushHistory(entry("delete", { pages: [1] }));
    const deletedAt = fb.undoStack()[0].at ?? 0;
    fb.pushHistory(entry("typed before the delete", { typed: 1, at: deletedAt - 10 }));
    expect(fb.undoStack().map((e) => e.label)).toEqual(["typed before the delete", "delete"]);
  });

  test("leaves another page's changes and changes with no pages to the editor", () => {
    const { fb, entry } = history();
    fb.pushHistory(entry("delete on page 2", { pages: [2] }));
    expect(fb.undoForEditor(1, 0)).toBe(false);
    fb.pushHistory(entry("rename"));
    expect(fb.undoForEditor(2, 0)).toBe(false);
    fb.pushHistory(entry("typed on page 3", { typed: 3 }));
    expect(fb.undoForEditor(2, 0)).toBe(false);
    expect(fb.undoStack().length).toBe(3);
  });
});
