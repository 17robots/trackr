import { describe, expect, test } from "bun:test";
import {
  collectReferencedBackingNodeIds,
  collectReferencedSourceBlockIds,
  encodeFlatDcf,
  isBackingListNodeEmpty,
  type ModelForm,
  type PageBlock,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../src/api";
import { createCollectionFieldActions } from "../src/app/collectionFields";

function makeNode(
  id: number,
  title: string,
  overrides: Partial<TrackrNode> = {},
): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title,
    body_md: "",
    view_mode: "text",
    updated_at: "2026-12-21T12:00:00Z",
    models: [],
    props: {},
    ...overrides,
  };
}

function makeCollectionBlock(
  id: number,
  container_id: number,
  cfg: Record<string, string> = {},
): PageBlock {
  return {
    id,
    workspace_id: 1,
    container_id,
    kind: "collection",
    config_dcf: encodeFlatDcf(cfg),
  };
}

describe("backing list reference & emptiness detection", () => {
  test("tracks active collection & model @source references while ignoring trashed hosts", () => {
    const hostA = makeNode(1, "CRM", { view_mode: "collection" });
    const hostTrashed = makeNode(2, "Old CRM", {
      view_mode: "collection",
      props: { _trashed: "true" },
    });
    const backing1 = makeNode(10, "Companies", {
      parent_id: 1,
      view_mode: "collection",
      props: { _sidebar_hidden: "true", _backing_list: "true" },
    });
    const backing2 = makeNode(11, "Orphaned", {
      parent_id: 1,
      view_mode: "collection",
      props: { _sidebar_hidden: "true", _backing_list: "true" },
    });
    const backing3 = makeNode(12, "Model-backed", {
      parent_id: 1,
      view_mode: "collection",
      props: { _sidebar_hidden: "true", _backing_list: "true" },
    });

    const blocks: PageBlock[] = [
      makeCollectionBlock(100, 1, {
        fields_json: JSON.stringify([
          { name: "Company", type: "select", sourceCollectionId: 201 },
        ]),
      }),
      makeCollectionBlock(101, 2, {
        fields_json: JSON.stringify([
          { name: "OldRef", type: "select", sourceCollectionId: 202 },
        ]),
      }),
      makeCollectionBlock(201, 10),
      makeCollectionBlock(202, 11),
      makeCollectionBlock(203, 12),
    ];

    const formsByModel: Record<string, ModelForm> = {
      Deal: {
        model: "Deal",
        version: 1,
        fields: [
          {
            name: "Owner",
            widget: "select",
            dcf_type: "string",
            format: "",
            required: false,
            default: "",
            min: "",
            max: "",
            choices: [],
            doc: "@source(203)",
          },
        ],
      },
    };

    const nodes = [hostA, hostTrashed, backing1, backing2, backing3];
    const refBlocks = collectReferencedSourceBlockIds(nodes, blocks, formsByModel);
    expect(refBlocks.has(201)).toBe(true);
    expect(refBlocks.has(202)).toBe(false);
    expect(refBlocks.has(203)).toBe(true);

    const refNodes = collectReferencedBackingNodeIds(nodes, blocks, formsByModel);
    expect(refNodes.has(10)).toBe(true);
    expect(refNodes.has(11)).toBe(false);
    expect(refNodes.has(12)).toBe(true);
  });

  test("isBackingListNodeEmpty checks items, children, extra blocks, and non-marker body", () => {
    const backing = makeNode(10, "Companies", {
      parent_id: 1,
      view_mode: "collection",
      props: { _sidebar_hidden: "true", _backing_list: "true" },
    });
    const srcBlock = makeCollectionBlock(201, 10);

    expect(isBackingListNodeEmpty(srcBlock, backing, [backing], [srcBlock])).toBe(true);

    // Block embed marker alone still counts as empty
    const withMarker = { ...backing, body_md: "  ::block[201]\n" };
    expect(isBackingListNodeEmpty(srcBlock, withMarker, [withMarker], [srcBlock])).toBe(true);

    // Written notes -> not empty
    const withNotes = { ...backing, body_md: "Important notes" };
    expect(isBackingListNodeEmpty(srcBlock, withNotes, [withNotes], [srcBlock])).toBe(false);

    // Active child item -> not empty
    const child = makeNode(11, "Acme", { parent_id: 10 });
    expect(isBackingListNodeEmpty(srcBlock, backing, [backing, child], [srcBlock])).toBe(false);

    // Trashed child item -> still empty
    const trashedChild = makeNode(12, "Deleted Acme", {
      parent_id: 10,
      props: { _trashed: "true" },
    });
    expect(isBackingListNodeEmpty(srcBlock, backing, [backing, trashedChild], [srcBlock])).toBe(true);

    // Extra block on backing page -> not empty
    const extraBlock: PageBlock = {
      id: 202,
      workspace_id: 1,
      container_id: 10,
      kind: "doc",
      config_dcf: "",
    };
    expect(isBackingListNodeEmpty(srcBlock, backing, [backing], [srcBlock, extraBlock])).toBe(false);
  });
});

describe("backing list cleanup on property delete / detach / cancel", () => {
  function setupHarness(initialNodes: TrackrNode[], initialBlocks: PageBlock[], forms: Record<string, ModelForm> = {}) {
    let nodesState = [...initialNodes];
    let blocksState = [...initialBlocks];
    const toasts: string[] = [];
    const trashedNodeIds: number[][] = [];
    const clearedPropCalls: { nodeId: number; keys: string[] }[] = [];

    const ws: Workspace = { id: 1, slug: "main", name: "Main", created_at: "2026-12-21T00:00:00Z" };
    const fakeClient = {
      updateNode: async (_wsId: number, nodeId: number, patch: { props?: Record<string, unknown> }) => {
        const cur = nodesState.find((n) => n.id === nodeId)!;
        const next = { ...cur, props: { ...cur.props, ...(patch.props as Record<string, string>) } };
        nodesState = nodesState.map((n) => (n.id === nodeId ? next : n));
        return next;
      },
    } as unknown as TrackrClient;

    const actions = createCollectionFieldActions({
      allBlocks: () => blocksState,
      formsByModel: () => forms,
      commitBlock: async (blk) => {
        blocksState = blocksState.map((b) => (b.id === blk.id ? blk : b));
      },
      workspace: () => ws,
      nodes: () => nodesState,
      setNodes: (next) => {
        nodesState = typeof next === "function" ? next(nodesState) : next;
      },
      client: () => fakeClient,
      showToast: (msg) => toasts.push(msg),
      deletePages: async (ids, _label, toast) => {
        trashedNodeIds.push(ids);
        toasts.push(toast);
        nodesState = nodesState.map((n) =>
          ids.includes(n.id) ? { ...n, props: { ...n.props, _trashed: "true" } } : n,
        );
        return true;
      },
      updateNodeClearProps: async (_wsId, nodeId, _patch, keys) => {
        clearedPropCalls.push({ nodeId, keys });
        const cur = nodesState.find((n) => n.id === nodeId)!;
        const nextProps = { ...cur.props };
        for (const k of keys) delete nextProps[k];
        const next = { ...cur, props: nextProps };
        nodesState = nodesState.map((n) => (n.id === nodeId ? next : n));
        return next;
      },
    });

    return {
      actions,
      getNodes: () => nodesState,
      getBlocks: () => blocksState,
      toasts,
      trashedNodeIds,
      clearedPropCalls,
    };
  }

  test("deleting a property auto-trashes its empty unreferenced private backing list", async () => {
    const host = makeNode(1, "CRM", { view_mode: "collection" });
    const backing = makeNode(10, "Companies", {
      parent_id: 1,
      view_mode: "collection",
      props: { _sidebar_hidden: "true", _backing_list: "true" },
    });
    const hostBlock = makeCollectionBlock(100, 1, {
      fields_json: JSON.stringify([
        { name: "Company", type: "select", sourceCollectionId: 201 },
      ]),
    });
    const backingBlock = makeCollectionBlock(201, 10);

    const h = setupHarness([host, backing], [hostBlock, backingBlock]);
    await h.actions.deleteExtraFieldOnBlock(hostBlock, "Company");

    expect(h.trashedNodeIds).toEqual([[10]]);
    expect(h.clearedPropCalls).toEqual([]);
    expect(h.toasts.at(-1)).toContain("moved to Trash");
  });

  test("deleting a property moves a non-empty private backing list into Hidden", async () => {
    const host = makeNode(1, "CRM", { view_mode: "collection" });
    const backing = makeNode(10, "Companies", {
      parent_id: 1,
      view_mode: "collection",
      props: { _sidebar_hidden: "true", _backing_list: "true" },
    });
    const item = makeNode(11, "Acme Corp", { parent_id: 10 });
    const hostBlock = makeCollectionBlock(100, 1, {
      fields_json: JSON.stringify([
        { name: "Company", type: "select", sourceCollectionId: 201 },
      ]),
    });
    const backingBlock = makeCollectionBlock(201, 10);

    const h = setupHarness([host, backing, item], [hostBlock, backingBlock]);
    await h.actions.deleteExtraFieldOnBlock(hostBlock, "Company");

    expect(h.trashedNodeIds).toEqual([]);
    expect(h.clearedPropCalls).toEqual([{ nodeId: 10, keys: ["_backing_list"] }]);
    const updatedBacking = h.getNodes().find((n) => n.id === 10)!;
    expect(updatedBacking.props._sidebar_hidden).toBe("true");
    expect(updatedBacking.props._backing_list).toBeUndefined();
    expect(h.toasts.at(-1)).toContain("moved to Hidden");
  });

  test("deleting a property leaves a private backing list untouched if another property still uses it", async () => {
    const host = makeNode(1, "CRM", { view_mode: "collection" });
    const backing = makeNode(10, "Companies", {
      parent_id: 1,
      view_mode: "collection",
      props: { _sidebar_hidden: "true", _backing_list: "true" },
    });
    const hostBlock = makeCollectionBlock(100, 1, {
      fields_json: JSON.stringify([
        { name: "Primary Company", type: "select", sourceCollectionId: 201 },
        { name: "Partner Company", type: "select", sourceCollectionId: 201 },
      ]),
    });
    const backingBlock = makeCollectionBlock(201, 10);

    const h = setupHarness([host, backing], [hostBlock, backingBlock]);
    await h.actions.deleteExtraFieldOnBlock(hostBlock, "Primary Company");

    expect(h.trashedNodeIds).toEqual([]);
    expect(h.clearedPropCalls).toEqual([]);
    expect(h.toasts.at(-1)).toBe('Deleted property "Primary Company"');
  });

  test("deleting a property leaves a visible (non-backing) collection untouched", async () => {
    const host = makeNode(1, "CRM", { view_mode: "collection" });
    const visibleCol = makeNode(10, "Companies", {
      parent_id: 1,
      view_mode: "collection",
      props: {},
    });
    const hostBlock = makeCollectionBlock(100, 1, {
      fields_json: JSON.stringify([
        { name: "Company", type: "select", sourceCollectionId: 201 },
      ]),
    });
    const colBlock = makeCollectionBlock(201, 10);

    const h = setupHarness([host, visibleCol], [hostBlock, colBlock]);
    await h.actions.deleteExtraFieldOnBlock(hostBlock, "Company");

    expect(h.trashedNodeIds).toEqual([]);
    expect(h.clearedPropCalls).toEqual([]);
  });

  test("switching a property off a private backing list cleans it up", async () => {
    const host = makeNode(1, "CRM", { view_mode: "collection" });
    const backing = makeNode(10, "Companies", {
      parent_id: 1,
      view_mode: "collection",
      props: { _sidebar_hidden: "true", _backing_list: "true" },
    });
    const hostBlock = makeCollectionBlock(100, 1, {
      fields_json: JSON.stringify([
        { name: "Company", type: "select", sourceCollectionId: 201 },
      ]),
    });
    const backingBlock = makeCollectionBlock(201, 10);

    const h = setupHarness([host, backing], [hostBlock, backingBlock]);
    await h.actions.upsertCollectionField(
      hostBlock,
      { name: "Company", type: "text" },
      "Company",
    );

    expect(h.trashedNodeIds).toEqual([[10]]);
  });

  test("discardUnusedBackingList auto-trashes an abandoned freshly created private list", async () => {
    const host = makeNode(1, "CRM", { view_mode: "collection" });
    const backing = makeNode(10, "Companies", {
      parent_id: 1,
      view_mode: "collection",
      props: { _sidebar_hidden: "true", _backing_list: "true" },
    });
    const hostBlock = makeCollectionBlock(100, 1);
    const backingBlock = makeCollectionBlock(201, 10);

    const h = setupHarness([host, backing], [hostBlock, backingBlock]);
    await h.actions.discardUnusedBackingList(201);

    expect(h.trashedNodeIds).toEqual([[10]]);
  });
});
